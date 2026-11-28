"""TTP sozlugu: teknik/taktik uclari ve yanitlara eklenen Turkce alanlar.

Calistirma:  .venv/bin/python -m pytest tests/test_techniques_api.py -q
"""
import pytest
from fastapi.testclient import TestClient

from core import adversary
from profiling import db as pdb
from training import campaign

H = {"X-Satranc": "1"}


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    database = pdb.Database(str(tmp_path_factory.mktemp("db") / "ttp.db"))
    pdb.set_db(database)
    from web.app import app
    with TestClient(app) as c:
        yield c
    pdb.set_db(None)


def test_technique_endpoint(client):
    r = client.get("/api/techniques/t1566.001")  # kucuk harf de kabul
    assert r.status_code == 200
    t = r.json()
    assert t["id"] == "T1566.001" and t["name_en"] == "Spearphishing Attachment"
    assert t["summary_tr"] and t["explain_tr"] and t["detect_tr"] and t["summary_en"] and t["url"].startswith("https://")
    assert t["tactics"] == ["initial-access"]
    assert t["tactics_info"] == [{"shortname": "initial-access", "id": "TA0001", "name_en": "Initial Access",
                                  "name_tr": "İlk erişim", "url": "https://attack.mitre.org/tactics/TA0001"}]
    assert t["parent_info"]["id"] == "T1566" and t["parent_info"]["summary_tr"]
    assert any(g["id"] == "G0007" for g in t["used_by"]) and t["used_by_count"] == len(t["used_by"])
    top = client.get("/api/techniques/T1566").json()
    assert top["parent"] is None and top["parent_info"] is None
    missing = client.get("/api/techniques/T9999")
    assert missing.status_code == 404 and missing.json()["detail"] == "Bu kimlikle bir ATT&CK tekniği bulunamadı."


def test_tactic_endpoints(client):
    by_id = client.get("/api/tactics/TA0001").json()
    by_name = client.get("/api/tactics/initial-access").json()
    assert by_id == by_name and by_id["name_tr"] == "İlk erişim" and by_id["summary_tr"] and by_id["explain_tr"]
    assert by_id["roster_technique_count"] > 0
    missing = client.get("/api/tactics/yok-boyle")
    assert missing.status_code == 404 and missing.json()["detail"] == "Bu kimlikle bir ATT&CK taktiği bulunamadı."
    listed = client.get("/api/tactics").json()["tactics"]
    assert [t["shortname"] for t in listed] == [t["shortname"] for t in adversary.tactics()]
    assert all(t["name_tr"] and t["summary_tr"] and t["id"].startswith("TA") for t in listed)


def test_adversary_responses_carry_turkish_fields(client):
    items = client.get("/api/adversaries/G0007/techniques").json()["techniques"]
    assert items and all(i["summary_tr"] for i in items if i.get("known", True))
    assert all(len(i["tactics_info"]) == len(i["tactics"]) and all(x["name_tr"] for x in i["tactics_info"])
               for i in items if i["tactics"])
    assert all({"id", "name", "tactics", "url"} <= set(i) for i in items)  # eski alanlar duruyor

    dossier = client.get("/api/adversaries/G0007").json()
    sig = (dossier.get("dossier") or {}).get("signature_techniques") or []
    assert sig and all(s["summary_tr"] and s["id"] and s.get("name") for s in sig)
    profile = dossier["facts"]["tactic_profile_info"]
    assert [p["shortname"] for p in profile] == list(dossier["facts"]["tactic_profile"])
    assert all(p["name_tr"] and p["count"] == dossier["facts"]["tactic_profile"][p["shortname"]] for p in profile)

    style = client.get("/api/adversaries/G0007/style").json()
    assert set(style["tactics_info"]) == set(style["tactic_profile"])
    assert all(v["name_tr"] for v in style["tactics_info"].values()) and style["tactic_labels"]


def test_campaign_intel_and_debrief_carry_turkish_fields(client, tmp_path):
    r = client.post("/api/profiles", json={"name": "Sözlük Analisti", "rating_estimate": 1500}, headers=H)
    ph = {**H, "X-Profile-Id": str(r.json()["profile"]["id"])}
    key = campaign.chapters()[1]["main"][0]
    detail = client.get(f"/api/campaign/missions/{key}", headers=ph).json()
    techniques = detail["intel"]["techniques"]
    assert techniques and all(t["summary_tr"] and t["id"] and t["name"] for t in techniques)
    for t in techniques:
        if t.get("tactics"):
            assert all(x["name_tr"] for x in t["tactics_info"])
    # Teknigi kayitli olmayan grup icin uydurma yok.
    assert campaign.intel_note("G0017")["techniques"] == []

    database = pdb.Database(str(tmp_path / "d.db"))
    try:
        m = campaign.mission(key)
        report = campaign.debrief(database, {"id": 1, "player_id": 1, "result": "1-0", "user_color": "white",
                                             "forecasts": [{"grade": "exact"}]}, m, "win")
        top = report["top_tactic"]
        assert top["key"] == top["shortname"] and top["label"] and top["name_tr"] and top["id"].startswith("TA")
        assert all(t["summary_tr"] for t in report["techniques"])
    finally:
        database.close()

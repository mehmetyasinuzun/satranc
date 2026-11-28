"""Vaka sorulari API'si: siradaki vaka, sunucuda notlama, puan donusumu, brifing vakasi.

Calistirma:  .venv/bin/python -m pytest tests/test_cases_api.py -q
"""
import copy
import time

import pytest
from fastapi.testclient import TestClient

from profiling import db as pdb
from training import campaign, cases

H = {"X-Satranc": "1"}


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "cases.db"
    database = pdb.Database(str(path))
    pdb.set_db(database)
    yield database
    pdb.set_db(None)


@pytest.fixture(scope="module")
def client(database):
    from web.app import app
    with TestClient(app) as c:
        yield c


def _profile(client, name):
    r = client.post("/api/profiles", json={"name": name, "rating_estimate": 1500}, headers=H)
    assert r.status_code == 200, r.text
    return {**H, "X-Profile-Id": str(r.json()["profile"]["id"])}, r.json()["profile"]["id"]


def _right(question):
    """Dogru secenek: sunucudaki saf notlayiciyla bulunur (yan etkisiz)."""
    return next(o["id"] for o in question["options"] if cases.grade(question, o["id"])["correct"])


def _wrong(question):
    return next(o["id"] for o in question["options"] if not cases.grade(question, o["id"])["correct"])


def test_next_answer_and_points(client, database):
    ph, pid = _profile(client, "Vaka Analisti")
    got = client.get("/api/cases/next", headers=ph).json()
    question = got["case"]
    assert got["due"] is False and question["options"] and question["prompt"] and question["difficulty"] == 1
    assert "answer" not in question and "subject" not in question  # cevap istemciye gitmez

    answered = client.post("/api/cases/answer", json={"question": question, "choice": _right(question)},
                           headers=ph).json()
    assert answered["correct"] is True and answered["points"] >= 100
    assert answered["intel_delta"] == campaign.case_intel(answered["points"]) > 0
    assert answered["balance"] == 20 + answered["intel_delta"]
    assert answered["card"]["key"] == answered["card_key"] and answered["card"]["next_in"]
    assert answered["elapsed_ms"] is not None and answered["explanation"]["text"]
    again = client.post("/api/cases/answer", json={"question": question, "choice": _right(question)}, headers=ph)
    assert again.status_code == 409  # bir soru bir kez

    second = client.get("/api/cases/next", headers=ph).json()["case"]
    assert second["id"] != question["id"]
    wrong = client.post("/api/cases/answer", json={"question": second, "choice": _wrong(second)}, headers=ph).json()
    assert wrong["correct"] is False and wrong["points"] < 0 and wrong["intel_delta"] < 0
    ledger = campaign.ledger(database, pid, 10)
    assert [r["kind"] for r in ledger[:2]] == ["case", "case"]


def test_tampered_or_foreign_questions_refused(client):
    ph, _ = _profile(client, "Vaka Sahtekarı")
    question = client.get("/api/cases/next", headers=ph).json()["case"]
    tampered = copy.deepcopy(question)
    tampered["options"][0]["label"] = "Uydurma grup"
    bad = client.post("/api/cases/answer", json={"question": tampered, "choice": tampered["options"][0]["id"]},
                      headers=ph)
    assert bad.status_code == 400 and "değiştirilmiş" in bad.json()["detail"]
    missing = client.post("/api/cases/answer", json={"question": question, "choice": "yok-boyle-secenek"},
                          headers=ph)
    assert missing.status_code == 400
    # Duzgun soru hala cevaplanabilir: sahte deneme soruyu yakmaz.
    ok = client.post("/api/cases/answer", json={"question": question, "choice": _right(question)}, headers=ph)
    assert ok.status_code == 200
    foreign = cases.generate(seed="baskasinin-sorusu", difficulty=2)
    assert client.post("/api/cases/answer", json={"question": foreign, "choice": foreign["options"][0]["id"]},
                       headers=ph).status_code == 409


def test_due_cards_first_and_difficulty_follows_accuracy(client, database):
    ph, pid = _profile(client, "Vaka Tekrarcısı")
    first = client.get("/api/cases/next", headers=ph).json()["case"]
    graded = client.post("/api/cases/answer", json={"question": first, "choice": _wrong(first)}, headers=ph).json()
    database.execute("UPDATE case_cards SET due_at = ?, data = json_set(data, '$.due_at', ?) "
                     "WHERE player_id = ? AND card_key = ?", (time.time() - 60, time.time() - 60, pid, graded["card_key"]))
    due = client.get("/api/cases/next", headers=ph).json()
    assert due["due"] is True and due["card"]["key"] == graded["card_key"]
    assert due["case"]["kind"] == graded["kind"] and due["case"]["params"]["pool"] == [graded["subject"]]
    client.post("/api/cases/answer", json={"question": due["case"], "choice": _right(due["case"])}, headers=ph)

    for _ in range(6):
        q = client.get("/api/cases/next", headers=ph).json()["case"]
        client.post("/api/cases/answer", json={"question": q, "choice": _right(q)}, headers=ph)
    summary = client.get("/api/cases/summary", headers=ph).json()
    assert summary["difficulty"] == 3 and summary["answered"] == 8 and summary["overall"]["n"] == 8
    assert summary["by_kind"] and summary["recent"] and summary["cards"] >= 1
    assert client.get("/api/cases/next", headers=ph).json()["case"]["difficulty"] == 3

    catalog = client.get("/api/cases/catalog", headers=ph).json()
    assert catalog["total"] and set(catalog["kinds"]) == set(cases.KINDS) and catalog["kinds_tr"]["incident"] == "Olay"


def test_daily_cap(client, database):
    ph, pid = _profile(client, "Vaka Avcısı")
    campaign.post(database, pid, campaign.case_daily_cap() - 1, "test: tavana yakın", "case")
    q = client.get("/api/cases/next", headers=ph).json()["case"]
    out = client.post("/api/cases/answer", json={"question": q, "choice": _right(q)}, headers=ph).json()
    assert out["intel_capped"] is True and out["intel_delta"] == 1
    q = client.get("/api/cases/next", headers=ph).json()["case"]
    out = client.post("/api/cases/answer", json={"question": q, "choice": _right(q)}, headers=ph).json()
    assert out["intel_capped"] is True and out["intel_delta"] == 0 and out["correct"] is True


def test_mission_briefing_case(client, database):
    ph, pid = _profile(client, "Brifing Analisti")
    m = campaign.regions()[0]["missions"][1]
    got = client.get(f"/api/campaign/missions/{m['key']}/case", headers=ph).json()
    question = got["case"]
    assert got["adversary"] == m["adversary"] and got["answered"] is False
    assert question["params"]["pool"] == [m["adversary"]] and question["origin"] == "briefing"
    same = client.get(f"/api/campaign/missions/{m['key']}/case", headers=ph).json()["case"]
    assert same["id"] == question["id"]  # ayni gorev, ayni soru
    out = client.post("/api/cases/answer", json={"question": question, "choice": _right(question)}, headers=ph).json()
    assert out["mission_key"] == m["key"] and out["subject"] == m["adversary"]
    assert campaign.ledger(database, pid, 1)[0]["mission_key"] == m["key"]
    assert client.get(f"/api/campaign/missions/{m['key']}/case", headers=ph).json()["answered"] is True
    assert client.get("/api/campaign/missions/yok-01/case", headers=ph).status_code == 404


# ---------------------------------------------------------------- #14: sure ekranda gorunmeden islemesin


def _backdate(database, pid, qid, column, seconds):
    database.execute(f"UPDATE case_issued SET {column} = {column} - ? WHERE player_id = ? AND question_id = ?",
                     (seconds, pid, qid))


def test_slow_display_does_not_cost_bonus(client, database):
    ph, pid = _profile(client, "Yavaş Telefon")
    full = cases.speed_bonus(1, 0)
    # Kontrol: gorunme bildirimi yok, soru 9 sn sonra ekrana geldi; sure verilisten olculur (eski davranis).
    q = client.get("/api/cases/next", headers=ph).json()["case"]
    _backdate(database, pid, q["id"], "issued_at", 9)
    late = client.post("/api/cases/answer", json={"question": q, "choice": _right(q)}, headers=ph).json()
    assert late["timing"]["from"] == "issued" and late["elapsed_ms"] >= 9000 and late["speed_bonus"] < full * 0.6
    # Duzeltme: ayni gecikme, ama kart gorununce bildirildi; bonus tam.
    q = client.get("/api/cases/next", headers=ph).json()["case"]
    _backdate(database, pid, q["id"], "issued_at", 9)
    shown = client.post(f"/api/cases/{q['id']}/shown", json={}, headers=ph).json()
    assert shown["recorded"] is True and shown["from"] == "shown" and shown["elapsed_ms"] < 1000
    assert 8500 <= shown["display_gap_ms"] <= 10_000
    fast = client.post("/api/cases/answer", json={"question": q, "choice": _right(q)}, headers=ph).json()
    assert fast["timing"]["from"] == "shown" and fast["elapsed_ms"] < 1500
    assert fast["speed_bonus"] >= full - 3 and fast["points"] > late["points"]


def test_shown_cannot_be_backdated_or_reused(client, database):
    ph, pid = _profile(client, "Sayaç Sıfırlayıcı")
    q = client.get("/api/cases/next", headers=ph).json()["case"]
    issued = database.query_one("SELECT issued_at FROM case_issued WHERE player_id = ? AND question_id = ?",
                                (pid, q["id"]))["issued_at"]
    # Istemcinin gonderdigi zaman alanlari yok sayilir; an sunucu saatidir ve verilisten once olamaz.
    first = client.post(f"/api/cases/{q['id']}/shown", json={"shown_at": 0, "elapsed_ms": 0, "started_at": 1},
                        headers=ph).json()
    assert first["recorded"] is True and first["shown_at"] >= issued and first["started_at"] >= issued
    # Zaman gecti (6 sn); ikinci bildirim sayaci sifirlamaz.
    _backdate(database, pid, q["id"], "shown_at", 6)
    again = client.post(f"/api/cases/{q['id']}/shown", json={}, headers=ph).json()
    assert again["recorded"] is False and again["elapsed_ms"] >= 6000
    out = client.post("/api/cases/answer", json={"question": q, "choice": _right(q)}, headers=ph).json()
    assert out["elapsed_ms"] >= 6000 and out["timing"]["from"] == "shown"
    assert out["speed_bonus"] < cases.speed_bonus(1, 0)
    after = client.post(f"/api/cases/{q['id']}/shown", json={}, headers=ph).json()
    assert after["answered"] is True and after["recorded"] is False

    # Cok gec bildirim (sinir 30 sn): sayac en gec verilis + 30 sn'den baslar, bildirimden degil.
    q = client.get("/api/cases/next", headers=ph).json()["case"]
    _backdate(database, pid, q["id"], "issued_at", 100)
    late = client.post(f"/api/cases/{q['id']}/shown", json={}, headers=ph).json()
    assert late["from"] == "capped" and 69_000 <= late["elapsed_ms"] <= 71_000
    assert client.post("/api/cases/case-yok/shown", json={}, headers=ph).status_code == 404


def test_briefing_case_timer_starts_when_shown(client, database):
    ph, pid = _profile(client, "Brifing Sayacı")
    m = campaign.regions()[0]["missions"][1]
    q = client.get(f"/api/campaign/missions/{m['key']}/case", headers=ph).json()["case"]
    assert q["shown"] is False
    # Brifing gunler sonra yeniden acildi, henuz gosterilmedi: verilis ani yenilenir.
    _backdate(database, pid, q["id"], "issued_at", 3 * 86400)
    again = client.get(f"/api/campaign/missions/{m['key']}/case", headers=ph).json()["case"]
    row = database.query_one("SELECT issued_at FROM case_issued WHERE player_id = ? AND question_id = ?",
                             (pid, q["id"]))
    assert again["id"] == q["id"] and time.time() - row["issued_at"] < 5
    shown = client.post(f"/api/cases/{q['id']}/shown", json={}, headers=ph).json()
    assert shown["from"] == "shown" and shown["elapsed_ms"] < 1000
    # Gosterildikten sonra yeniden istemek sayaci geri almaz.
    _backdate(database, pid, q["id"], "shown_at", 7)
    client.get(f"/api/campaign/missions/{m['key']}/case", headers=ph)
    out = client.post("/api/cases/answer", json={"question": q, "choice": _right(q)}, headers=ph).json()
    assert out["elapsed_ms"] >= 7000 and out["mission_key"] == m["key"]


def test_catalog_endpoint_is_fast(client):
    """#24: katalog istegi soruyu bekletmesin (onceden hesaplanmis dosya)."""
    cases._catalog_cache = None
    started = time.time()
    out = client.get("/api/cases/catalog").json()
    assert time.time() - started < 2.0
    assert out["total"] == {str(k): v for k, v in cases._precomputed()["total"].items()} and out["kinds_tr"]

"""Seferin anlati katmani: bolum acilisi, gorev ayrintisi, degerlendirme ve sema 7 ilerlemesinin tasinmasi.

Calistirma:  .venv/bin/python -m pytest tests/test_campaign_story.py -q
"""
import os
import sqlite3

import chess
import pytest
from fastapi.testclient import TestClient

from core import engine
from profiling import db as pdb
from training import campaign

H = {"X-Satranc": "1"}
FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "campaign_v7.sql")
needs_engine = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")


def _load_v7(tmp_path):
    """f67a5d7 koduyla uretilmis gercek bir surum 7 veritabanini dosyaya acar."""
    path = tmp_path / "v7.db"
    conn = sqlite3.connect(path)
    with open(FIXTURE, encoding="utf-8") as fh:
        conn.executescript(fh.read())
    conn.commit()
    conn.close()
    return path


def test_v7_progress_moves_into_chapters(tmp_path):
    path = _load_v7(tmp_path)
    raw = sqlite3.connect(path)
    assert raw.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone() == ("7",)
    old_ledger = raw.execute("SELECT id, delta, balance, reason, kind, live_id FROM campaign_ledger ORDER BY id").fetchall()
    old_progress = dict(((k, (w, l)) for k, w, l in raw.execute("SELECT mission_key, wins, losses FROM campaign_progress")))
    old_results = raw.execute("SELECT live_id, outcome, delta FROM campaign_results ORDER BY live_id").fetchall()
    raw.close()
    assert "ae-01-g0038" in old_progress and "atfedilmemis-01-g0017" in old_progress

    database = pdb.Database(str(path))
    try:
        assert database.get_meta("schema_version") == str(pdb.SCHEMA_VERSION)
        pid = 1
        moved = campaign.ensure_layout(database)
        assert moved["migrated"] == 2
        assert campaign.ensure_layout(database) == {"migrated": 0}  # bir kez
        assert database.get_meta("campaign_layout") == campaign.layout_version()

        # Defter: satirlar silinmedi, bakiye ve tutarlar ayni; yalnizca gorev anahtari tasindi.
        new_ledger = [(r["id"], r["delta"], r["balance"], r["reason"], r["kind"], r["live_id"])
                      for r in database.query("SELECT * FROM campaign_ledger ORDER BY id")]
        assert new_ledger == [tuple(r) for r in old_ledger]
        assert campaign.balance(database, pid) == old_ledger[-1][2]

        stealth = next(m for m in campaign.missions_by_key().values() if m["adversary"] == "G0038")
        dragonok = next(m for m in campaign.missions_by_key().values() if m["adversary"] == "G0017")
        assert dragonok["key"] == "dosya-g0017" and dragonok["line"] == "case"
        prog = campaign.progress(database, pid)
        for key in ("tr-01-g1041", "tr-02-g0055", "tr-03-g0052", "tr-04-g0056", "tr-05-g1009"):
            assert (prog[key]["wins"], prog[key]["losses"]) == old_progress[key]  # us anahtarlari degismez
        assert prog[stealth["key"]]["wins"] == 1 and "ae-01-g0038" in prog[stealth["key"]]["legacy_keys"]
        assert prog[dragonok["key"]]["wins"] == 1
        assert not any(k.startswith("ae-") or k.startswith("atfedilmemis-") for k in prog)
        results = database.query("SELECT live_id, outcome, delta, mission_key FROM campaign_results ORDER BY live_id")
        assert [(r["live_id"], r["outcome"], r["delta"]) for r in results] == [tuple(r) for r in old_results]
        assert all(campaign.mission(r["mission_key"]) for r in results)

        # Yarim kalan gorev yeni anahtarla surer.
        active = database.query("SELECT id, campaign_mission FROM live_games WHERE status = 'active' "
                                "AND campaign_mission IS NOT NULL")
        assert [r["campaign_mission"] for r in active] == [stealth["key"]]
        block = campaign.live_block(database, database.get_live_game(int(active[0]["id"])))
        assert block["mission"] == stealth["key"] and block["chapter"] == stealth["chapter"]

        st = campaign.state(database, pid)
        chapters = {c["key"]: c for c in st["chapters"]}
        assert chapters["us"]["status"] == "cleared" and chapters["b1"]["status"] == "open"
        won = {m["key"] for c in st["chapters"] for m in c["main"] + c["optional"] if m["status"] == "won"}
        won |= {m["key"] for m in st["cases_board"]["missions"] if m["status"] == "won"}
        assert stealth["key"] in won and dragonok["key"] in won  # kilitli bolumde olsa da kazanilmis
        assert st["balance"] == old_ledger[-1][2]
    finally:
        database.close()


def test_debrief_links_board_to_ttps_as_analogy(tmp_path):
    database = pdb.Database(str(tmp_path / "d.db"))
    try:
        m = campaign.mission(campaign.chapters()[1]["main"][0])
        live = {"id": 1, "player_id": 1, "result": "1-0", "termination": "Mat", "user_color": "white",
                "forecasts": [{"grade": "exact"}, {"grade": "miss"}, {"grade": "skip"}],
                "alarms": [{"kind": "mate", "solved": True, "in_time": True, "solution_san": "Ra8#"}],
                "adherence": [{"fits": True}, {"fits": False}, {"fits": None}]}
        report = campaign.debrief(database, live, m, "win")
        kinds = [(line["kind"], line["analogy"]) for line in report["lines"]]
        assert kinds[0] == ("outcome", False)
        assert ("forecast", False) in kinds and ("forecast", True) in kinds
        assert ("alarm", False) in kinds and ("alarm", True) in kinds and ("plan", False) in kinds
        texts = " ".join(line["text"] for line in report["lines"])
        assert "2 sorudan 1 tanesinde" in texts and "Ra8#" in texts and "1/2" in texts
        assert report["top_tactic"]["label"] and "benzetme" in report["note"].lower()
        empty = campaign.debrief(database, {**live, "forecasts": [], "alarms": [], "adherence": []}, m, "loss")
        assert any(line["text"] == campaign.story()["debrief"]["forecast_none"] for line in empty["lines"])
    finally:
        database.close()


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "story.db"
    database = pdb.Database(str(path))
    pdb.set_db(database)
    yield database
    pdb.set_db(None)


@pytest.fixture(scope="module")
def client(database):
    from web.app import app
    with TestClient(app) as c:
        yield c


def _win(client, ph, database, key):
    game = client.post(f"/api/campaign/missions/{key}/start", headers=ph).json()
    lid = game["live_id"]
    database.update_live_game(lid, **{"white_ms" if game["user_color"] == "black" else "black_ms": 0})
    uci = next(iter(chess.Board(game["board"]["fen"]).legal_moves)).uci()
    out = client.post(f"/api/play/{lid}/move", json={"uci": uci}, headers=ph).json()
    if (out.get("mission") or {}).get("forecast_pending"):
        out = client.post(f"/api/play/{lid}/forecast", json={"skip": True}, headers=ph).json()
    assert out["campaign"]["result"]["outcome"] == "win"
    return lid


@needs_engine
def test_chapter_unlocks_through_the_api(client, database):
    r = client.post("/api/profiles", json={"name": "Anlatı Analisti", "rating_estimate": 1500}, headers=H)
    ph = {**H, "X-Profile-Id": str(r.json()["profile"]["id"])}
    st = client.get("/api/campaign", headers=ph).json()
    assert st["layout"] == campaign.layout_version() and st["chapter"] == "us"
    first = st["chapters"][1]
    assert first["status"] == "locked" and "Üs: Türkiye" in first["requirement"] and first["facts"]
    assert all(m["status"] == "locked" for m in first["main"] + first["optional"])
    assert st["cases_board"]["unlocked"] == 0 and st["cases_board"]["total"] == 81

    detail = client.get(f"/api/campaign/missions/{first['main'][0]['key']}", headers=ph).json()
    assert detail["intel"]["facts"] and detail["scenario"]["fiction"] is True and detail["chapter_title"] == first["title"]
    assert client.get("/api/campaign/missions/yok-boyle", headers=ph).status_code == 404

    lid = None
    for m in st["chapters"][0]["main"]:
        lid = _win(client, ph, database, m["key"])
    result = client.get(f"/api/campaign/result/{lid}", headers=ph).json()["result"]
    assert {"type": "chapter", "key": "b1", "name": first["title"]} in result["unlocked"]
    st = client.get("/api/campaign", headers=ph).json()
    first = st["chapters"][1]
    assert first["status"] == "open" and st["chapter"] == "b1" and st["current"] == first["main"][0]["key"]
    assert [m["status"] for m in first["main"]] == ["available"] + ["locked"] * (len(first["main"]) - 1)
    assert all(m["status"] == "available" for m in first["optional"])  # yan gorevler hemen acik
    assert st["cases_board"]["unlocked"] == len(first["cases"]) and st["chapters"][2]["status"] == "locked"
    # Yan gorev oder ama sonraki bolumu acmaz.
    side = first["optional"][0]
    _win(client, ph, database, side["key"])
    st = client.get("/api/campaign", headers=ph).json()
    assert st["chapters"][1]["optional_won"] == 1 and st["chapters"][2]["status"] == "locked"
    game = client.post(f"/api/campaign/missions/{first['main'][0]['key']}/start", headers=ph).json()
    assert game["campaign"]["chapter"] == "b1" and game["campaign"]["scenario"]["fiction"] is True
    client.post(f"/api/play/{game['live_id']}/resign", headers=ph)

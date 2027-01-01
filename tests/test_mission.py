"""Gorev kipi, plan beyani, acilis agaci, teknik matrisi ve suresiz devam (gercek Stockfish).

Calistirma:  .venv/bin/python -m pytest tests/test_mission.py -q
"""
import sqlite3
import time

import chess
import pytest
from fastapi.testclient import TestClient

from core import engine
from profiling import db as pdb

pytestmark = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")

H = {"X-Satranc": "1"}
#: Beyaz Ra2 oynayinca siyahin tek hamlede mati (Re1#) var: soru her zaman "mate".
BACK_RANK = "4r1k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"
#: 2.Vg4?? vezir korumasiz: soru "hanging".
HANGING = "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
#: Teori disi orta oyun, beyaz oynar: plan beyani hemen beklenir.
MIDDLE = "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8"


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "mission.db"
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


@pytest.fixture(scope="module")
def ph(client):
    return _profile(client, "Görev Analisti")[0]


def wait_job(client, headers, job_id, timeout=240):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}", headers=headers).json()
        if job["status"] in ("done", "error", "cancelled"):
            return job
        time.sleep(0.5)
    raise AssertionError("is zaman asimi")


def new(client, ph, **body):
    r = client.post("/api/play/new", json={"color": "white", "movetime_ms": 80, **body}, headers=ph)
    assert r.status_code == 200, r.text
    return r.json()


def move(client, ph, lid, uci):
    """Hamle yapar; tahmin sorusu gelirse gecer (akisi bozmayan yardimci)."""
    r = client.post(f"/api/play/{lid}/move", json={"uci": uci}, headers=ph)
    assert r.status_code == 200, r.text
    state = r.json()
    if (state.get("mission") or {}).get("forecast_pending"):
        state = client.post(f"/api/play/{lid}/forecast", json={"skip": True}, headers=ph).json()
    return state


def any_legal(state):
    return next(iter(chess.Board(state["board"]["fen"]).legal_moves)).uci()


# ---------------------------------------------------------------- tahmin


def _pending_mate(client, ph):
    st = new(client, ph, mode="mission", start_fen=BACK_RANK, elo=None, base_sec=300)
    assert st["mode"] == "mission" and st["mission"]["forecast_pending"] is None
    st = client.post(f"/api/play/{st['live_id']}/move", json={"uci": "a1a2"}, headers=ph).json()
    return st


def test_forecast_prompt_persists_and_blocks(client, ph):
    st = _pending_mate(client, ph)
    lid = st["live_id"]
    prompt = st["mission"]["forecast_pending"]
    assert prompt["reason"] == "mate" and prompt["text"] and "e8" in prompt["legal"]
    assert st["forecast_prompt"]["reason"] == "mate"
    assert st["engine_move"] is None and st["uci"] == ["a1a2"]
    assert st["clocks"]["running"] is None  # soru beklerken iki saat de durur

    again = client.get(f"/api/play/{lid}", headers=ph).json()
    assert again["mission"]["forecast_pending"] == prompt
    assert again["uci"] == ["a1a2"] and again["clocks"]["running"] is None

    blocked = client.post(f"/api/play/{lid}/move", json={"uci": "g1f1"}, headers=ph)
    assert blocked.status_code == 409 and "tahmin" in blocked.json()["detail"]
    assert client.post(f"/api/play/{lid}/hint", headers=ph).status_code == 400
    bad = client.post(f"/api/play/{lid}/forecast", json={"uci": "e8e9"}, headers=ph)
    assert bad.status_code == 400
    illegal = client.post(f"/api/play/{lid}/forecast", json={"uci": "a2a3"}, headers=ph)
    assert illegal.status_code == 400
    assert client.get(f"/api/play/{lid}", headers=ph).json()["mission"]["forecast_pending"] == prompt

    done = client.post(f"/api/play/{lid}/forecast", json={"uci": "e8e1"}, headers=ph).json()
    assert done["engine_move"] == "e8e1"
    assert done["forecast_result"]["grade"] == "exact"
    assert done["status"] == "finished" and done["result"] == "0-1"
    assert done["mission"]["forecast_pending"] is None
    assert [r["grade"] for r in done["mission"]["forecasts"]] == ["exact"]
    summary = done["mission"]["summary"]
    assert summary["forecast"]["n"] == 1 and summary["forecast"]["grades"]["exact"]["k"] == 1
    assert summary["matrix"] is None  # analiz edilmeden matris yok
    assert client.post(f"/api/play/{lid}/forecast", json={"skip": True}, headers=ph).status_code == 400


def test_forecast_miss_and_skip(client, ph):
    miss = _pending_mate(client, ph)
    out = client.post(f"/api/play/{miss['live_id']}/forecast", json={"uci": "h7h6"}, headers=ph).json()
    assert out["forecast_result"]["grade"] == "miss"
    assert out["forecast_result"]["actual"] == "e8e1"

    skip = _pending_mate(client, ph)
    out = client.post(f"/api/play/{skip['live_id']}/forecast", json={"skip": True}, headers=ph).json()
    assert out["forecast_result"]["grade"] == "skip" and out["engine_move"] == "e8e1"
    records = client.get(f"/api/play/{skip['live_id']}", headers=ph).json()["mission"]["forecasts"]
    assert [r["grade"] for r in records] == ["skip"]


def test_takeback_and_resign_clear_pending_forecast(client, ph):
    st = _pending_mate(client, ph)
    lid = st["live_id"]
    back = client.post(f"/api/play/{lid}/takeback", headers=ph).json()
    assert back["uci"] == [] and back["mission"]["forecast_pending"] is None
    assert back["board"]["turn"] == "white"
    st = client.post(f"/api/play/{lid}/move", json={"uci": "a1a2"}, headers=ph).json()
    assert st["mission"]["forecast_pending"]
    resigned = client.post(f"/api/play/{lid}/resign", headers=ph).json()
    assert resigned["status"] == "finished" and resigned["mission"]["forecast_pending"] is None


def test_forecast_line_graded_after_it_is_played(client, ph):
    st = new(client, ph, mode="mission", start_fen=HANGING, elo=None)
    lid = st["live_id"]
    st = client.post(f"/api/play/{lid}/move", json={"uci": "d1g4"}, headers=ph).json()
    assert st["mission"]["forecast_pending"]["reason"] == "hanging"
    too_long = client.post(f"/api/play/{lid}/forecast",
                           json={"line": ["c8g4", "g1f3", "b8c6", "f3e5", "c6e5"]}, headers=ph)
    assert too_long.status_code == 422
    st = client.post(f"/api/play/{lid}/forecast", json={"line": ["c8g4", "g1f3", "b8c6"]}, headers=ph).json()
    first = st["forecast_result"]
    assert first["kind"] == "line" and first["line_pending"] is True
    assert st["mission"]["forecast_line"]["predicted"] == ["c8g4", "g1f3", "b8c6"]
    assert st["mission"]["forecasts"] == []
    reply = "g1f3" if chess.Move.from_uci("g1f3") in chess.Board(st["board"]["fen"]).legal_moves else any_legal(st)
    st = move(client, ph, lid, reply)
    line = st.get("forecast_line_result") or st["mission"]["forecasts"][-1]
    assert line["kind"] == "line" and line["predicted_length"] == 3
    assert line["grade"] in ("exact", "candidate", "miss")
    assert st["mission"]["forecast_line"] is None
    client.delete(f"/api/play/{lid}", headers=ph)


def test_free_mode_has_no_mission_block(client, ph):
    st = new(client, ph, start_fen=BACK_RANK, elo=None)
    assert "mission" not in st
    st = client.post(f"/api/play/{st['live_id']}/move", json={"uci": "a1a2"}, headers=ph).json()
    assert st["engine_move"] == "e8e1" and "forecast_prompt" not in st
    assert client.get(f"/api/play/{st['live_id']}/intent/options", headers=ph).status_code == 400


# ---------------------------------------------------------------- plan beyani


def test_declare_intent_then_adherence(client, ph):
    st = new(client, ph, mode="mission", start_fen=MIDDLE, elo=1320)
    lid = st["live_id"]
    status = st["mission"]["intent"]
    assert status["due"] is True and status["due_reason"]
    assert status["declared"]["short"] is None

    options = client.get(f"/api/play/{lid}/intent/options", headers=ph).json()
    assert options["side"] == "white" and (options["short"] or options["long"])
    short = options["short"][0] if options["short"] else None
    long_ = options["long"][0] if options["long"] else None

    wrong = dict(short or long_, side="black")
    key = "short" if short else "long"
    assert client.post(f"/api/play/{lid}/intent", json={key: wrong}, headers=ph).status_code == 400
    assert client.post(f"/api/play/{lid}/intent", json={}, headers=ph).status_code == 400

    st = client.post(f"/api/play/{lid}/intent", json={"short": short, "long": long_}, headers=ph).json()
    assert st["declared"] is True
    declared = st["mission"]["intent"]["declared"]
    assert declared["short"] == short and declared["long"] == long_

    r = client.post(f"/api/play/{lid}/move", json={"uci": any_legal(st)}, headers=ph)
    assert r.status_code == 200, r.text
    st = r.json()
    horizons = sorted(m["horizon"] for m in st["adherence"])
    assert horizons == sorted(h for h, item in (("short", short), ("long", long_)) if item)
    for mark in st["adherence"]:
        assert mark["fits"] in (True, False, None) and mark["reason"]
    assert len(st["mission"]["adherence"]) == len(st["adherence"])
    if st["mission"]["forecast_pending"]:
        st = client.post(f"/api/play/{lid}/forecast", json={"skip": True}, headers=ph).json()
    if st["status"] == "active":
        st = move(client, ph, lid, any_legal(st))
    if st["status"] == "active":
        st = client.post(f"/api/play/{lid}/resign", headers=ph).json()
    intent_summary = st["mission"]["summary"]["intent"]
    assert intent_summary["all"]["n"] + intent_summary["all"]["neutral"] >= 1 and intent_summary["text"]

    fin = client.post(f"/api/play/{lid}/finish", headers=ph).json()
    job = wait_job(client, ph, fin["job"]["id"])
    assert job["status"] == "done", job
    report = job["result"]["mission"]
    assert set(report) >= {"forecast", "intent", "matrix", "forecasts", "adherence"}
    assert report["matrix"]["game_id"] == job["result"]["game_id"] and report["matrix"]["cells"]
    final = client.get(f"/api/play/{lid}", headers=ph).json()["mission"]["summary"]
    assert final["matrix"]["game_id"] == job["result"]["game_id"]


# ---------------------------------------------------------------- acilis agaci ve matris


def test_opening_tree_endpoints(client, ph):
    tree = client.post("/api/analyze/opening-tree", json={"moves": ["e2e4", "e7e5"]}, headers=H).json()
    assert tree["path"] == ["e4", "e5"] and tree["children"] and "gambits" in tree
    assert client.post("/api/analyze/opening-tree", json={"moves": ["e2e5"]}, headers=H).status_code == 400
    assert client.post("/api/analyze/opening-tree", json={"fen": "bozuk"}, headers=H).status_code == 400
    start = client.post("/api/analyze/opening-tree", json={}, headers=H).json()
    assert start["path"] == [] and start["children"]

    st = new(client, ph, elo=1320)
    live = client.get(f"/api/play/{st['live_id']}/opening-tree?depth=1", headers=ph).json()
    assert live["path"] == [] and live["children"] and "gambits" in live
    client.delete(f"/api/play/{st['live_id']}", headers=ph)


# ---------------------------------------------------------------- uzatma


def _timeout(database, client, ph, lid):
    """Kullanicinin saatini gecmise ceker; siradaki hamle sureden kaybettirir."""
    database.update_live_game(lid, turn_started=str(int(time.time() * 1000) - 10 * 60 * 1000))


def test_timeout_continue_and_profile_exclusion(client, database):
    ph, pid = _profile(client, "Uzatma Analisti")
    st = new(client, ph, elo=1320, base_sec=60)
    lid = st["live_id"]
    for _ in range(2):
        st = move(client, ph, lid, any_legal(st))
    assert len(st["uci"]) == 4 and st["status"] == "active"
    _timeout(database, client, ph, lid)
    st = client.post(f"/api/play/{lid}/move", json={"uci": any_legal(st)}, headers=ph).json()
    assert st["flagged"] is True and st["status"] == "finished"
    assert st["result"] == "0-1" and st["termination"] == "Süre bitti"
    assert st["can_continue"] is True and st["overtime"] is False

    fin = client.post(f"/api/play/{lid}/finish", headers=ph).json()
    job = wait_job(client, ph, fin["job"]["id"])
    assert job["status"] == "done", job
    game_id = job["result"]["game_id"]
    first_plies = database.get_game(game_id, pid)["ply_count"]

    st = client.post(f"/api/play/{lid}/continue", headers=ph).json()
    assert st["continued"] is True and st["status"] == "active" and st["overtime"] is True
    assert st["clocks"] is None and st["result"] == "0-1" and st["termination"] == "Süre bitti"
    assert st["overtime_ply"] == 5 and st["can_continue"] is False
    assert client.post(f"/api/play/{lid}/continue", headers=ph).status_code == 400
    assert client.post(f"/api/play/{lid}/takeback", headers=ph).status_code == 400

    for _ in range(2):
        if st["status"] != "active":
            break
        st = move(client, ph, lid, any_legal(st))
    assert st["result"] == "0-1" and st["termination"] == "Süre bitti"
    assert len(st["uci"]) > 4

    fin = client.post(f"/api/play/{lid}/finish", headers=ph).json()
    job = wait_job(client, ph, fin["job"]["id"])
    assert job["status"] == "done", job
    assert job["result"]["game_id"] == game_id  # yerinde yeniden analiz

    game = database.get_game(game_id, pid)
    assert game["result"] == "0-1" and game["overtime_ply"] == 5
    assert game["ply_count"] > first_plies
    final = client.get(f"/api/play/{lid}", headers=ph).json()
    assert final["status"] == "finished" and final["result"] == "0-1"
    assert final["overtime_termination"] == "Yarıda bırakıldı" or final["overtime_result"]

    stored = database.get_game_moves(game_id)
    assert all(bool(m["overtime"]) == (m["ply"] >= 5) for m in stored)
    profile_moves = [m for m in database.user_moves(pid) if m["game_id"] == game_id]
    assert profile_moves and all(m["ply"] < 5 for m in profile_moves)
    puzzle_pool = [m for m in database.user_moves(pid, include_assisted=True) if m["game_id"] == game_id]
    assert any(m["ply"] >= 5 for m in puzzle_pool)

    matrix = client.get(f"/api/games/{game_id}/matrix", headers=ph).json()
    assert matrix["game_id"] == game_id and matrix["cells"] and matrix["totals"]["moves"] == game["ply_count"]
    history = client.get("/api/profile/matrix", headers=ph).json()
    assert history["totals"]["games"] == 1 and history["totals"]["moves"] < game["ply_count"]
    assert client.get("/api/games/999999/matrix", headers=ph).status_code == 404


def test_flag_endpoint_continue_then_resign_keeps_official_result(client, database, ph):
    st = new(client, ph, elo=1320, base_sec=60)
    lid = st["live_id"]
    st = move(client, ph, lid, "e2e4")
    _timeout(database, client, ph, lid)
    st = client.post(f"/api/play/{lid}/flag", headers=ph).json()
    assert st["status"] == "finished" and st["termination"] == "Süre bitti"
    assert st["clocks"]["white_ms"] == 0 and st["can_continue"] is True
    st = client.post(f"/api/play/{lid}/continue", headers=ph).json()
    assert st["status"] == "active" and st["clocks"] is None
    st = client.post(f"/api/play/{lid}/resign", headers=ph).json()
    assert st["status"] == "finished" and st["result"] == "0-1" and st["termination"] == "Süre bitti"
    assert st["overtime_result"] == "0-1" and st["overtime_termination"] == "Terk"


def test_mission_game_can_continue_untimed(client, database, ph):
    st = new(client, ph, mode="mission", start_fen=MIDDLE, elo=1320, base_sec=60)
    lid = st["live_id"]
    _timeout(database, client, ph, lid)
    st = client.post(f"/api/play/{lid}/move", json={"uci": any_legal(st)}, headers=ph).json()
    assert st["flagged"] is True and st["can_continue"] is True
    st = client.post(f"/api/play/{lid}/continue", headers=ph).json()
    st = move(client, ph, lid, any_legal(st))
    assert st["overtime"] is True and st["clocks"] is None and st["result"] == "0-1"
    client.delete(f"/api/play/{lid}", headers=ph)
    gone = client.get(f"/api/play/{lid}", headers=ph).json()
    assert gone["status"] == "finished" and gone["termination"] == "Süre bitti"


def test_engine_timeout_unchanged(client, database, ph):
    st = new(client, ph, elo=1320, base_sec=60)
    lid = st["live_id"]
    database.update_live_game(lid, black_ms=1)
    st = client.post(f"/api/play/{lid}/move", json={"uci": "e2e4"}, headers=ph).json()
    assert st["engine_flagged"] is True and st["result"] == "1-0" and st["termination"] == "Süre bitti"
    assert st["uci"] == ["e2e4"] and st["can_continue"] is False
    assert client.post(f"/api/play/{lid}/continue", headers=ph).status_code == 400


# ---------------------------------------------------------------- sema


def test_version_3_database_opens_under_current_schema(tmp_path):
    path = tmp_path / "v3.db"
    conn = sqlite3.connect(path)
    conn.executescript(pdb.BASE_SCHEMA)
    for version, columns in pdb.MIGRATIONS:
        if version > 3:
            continue
        for table, column, definition in columns:
            existing = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
            if column not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    conn.execute("INSERT INTO meta(key, value) VALUES ('schema_version', '3')")
    conn.execute("INSERT INTO players(name, created_at, slug) VALUES ('Eski', '2026-01-01', 'eski')")
    conn.execute("INSERT INTO games(player_id, source, user_color, result) VALUES (1, 'pgn', 'white', '1-0')")
    conn.execute("INSERT INTO moves(game_id, player_id, ply, color, is_user, san, uci) "
                 "VALUES (1, 1, 1, 'white', 1, 'e4', 'e2e4')")
    conn.execute("INSERT INTO live_games(player_id, created_at, user_color, moves_uci, move_times, hints, "
                 "termination) VALUES (1, '2026-01-01', 'white', 'e2e4 e7e5', '[]', '[3]', 'Süre bitti')")
    conn.commit()
    conn.close()

    upgraded = pdb.Database(str(path))
    try:
        assert upgraded.get_meta("schema_version") == str(pdb.SCHEMA_VERSION)
        live = upgraded.get_live_game(1)
        assert live["moves_uci"] == "e2e4 e7e5" and live["hints"] == [3] and live["termination"] == "Süre bitti"
        assert live["forecast_pending"] is None and live["forecasts"] == [] and live["adherence"] == []
        assert live["intent"] is None and live["overtime_ply"] is None and live["adversary_id"] is None
        assert upgraded.get_game(1)["result"] == "1-0" and upgraded.get_game(1)["overtime_ply"] is None
        moves = upgraded.user_moves(1)
        assert [m["uci"] for m in moves] == ["e2e4"]
        upgraded.update_live_game(1, forecasts=[{"grade": "skip"}])
        assert upgraded.get_live_game(1)["forecasts"] == [{"grade": "skip"}]
    finally:
        upgraded.close()


# ---------------------------------------------------------------- alarm

MATE_IN_ONE = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"          # Ra8#
QUEEN_HANGS = "rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"  # Nxh4


def test_alarm_mate_found_in_time_pays(client, ph):
    st = new(client, ph, mode="mission", start_fen=MATE_IN_ONE, elo=1320)
    lid = st["live_id"]
    alarm = st["alarm"]
    assert alarm["kind"] == "mate" and "Olağan dışı hareket sezildi" in alarm["text"]
    assert alarm["deadline_ms"] == 30_000 and 0 < alarm["remaining_ms"] <= 30_000 and alarm["expired"] is False
    assert "solutions" not in alarm and "best_san" not in alarm  # cevap gizli
    reloaded = client.get(f"/api/play/{lid}", headers=ph).json()["alarm"]
    assert reloaded["raised_at"] == alarm["raised_at"] and reloaded["remaining_ms"] <= alarm["remaining_ms"]
    pdb.get_db().update_live_game(lid, campaign_mission="tr-01-g1041")  # puan yalnizca seferde
    st = client.post(f"/api/play/{lid}/move", json={"uci": "a1a8"}, headers=ph).json()
    result = st["alarm_result"]
    assert result["solved"] is True and result["in_time"] is True and result["detail"] == "mate1"
    assert result["intel_delta"] >= 4 and "Ra8#" in result["explanation"]
    assert st["status"] == "finished" and st["alarm"] is None


def test_alarm_missed_costs_and_rate_limit(client, ph):
    st = new(client, ph, mode="mission", start_fen=QUEEN_HANGS, elo=1320)
    lid = st["live_id"]
    assert st["alarm"]["kind"] == "material"
    st = client.post(f"/api/play/{lid}/move", json={"uci": "b1c3"}, headers=ph).json()
    result = st["alarm_result"]
    assert result["solved"] is False and result["intel_delta"] is None and "Nxh4" in result["explanation"]
    if st["mission"]["forecast_pending"]:
        st = client.post(f"/api/play/{lid}/forecast", json={"skip": True}, headers=ph).json()
    # Iki alarm arka arkaya gelmez: en az 8 oyuncu hamlesi araligi.
    assert st["alarm"] is None
    live = pdb.get_db().get_live_game(lid)
    assert len(live["alarms"]) == 1 and live["alarms"][0]["solved"] is False

    # Geri alma: alarm kaydi silinir, ayni konuma donulunce alarm yeniden kurulur.
    back = client.post(f"/api/play/{lid}/takeback", headers=ph).json()
    assert back["uci"] == [] and back["alarm"] and back["alarm"]["kind"] == "material"
    assert pdb.get_db().get_live_game(lid)["alarms"] == []
    st = client.post(f"/api/play/{lid}/move", json={"uci": "f3h4"}, headers=ph).json()
    assert st["alarm_result"]["solved"] is True
    client.delete(f"/api/play/{lid}", headers=ph)


def test_alarm_due_rules():
    from web.routes import mission as m
    board = chess.Board(QUEEN_HANGS)
    live = {"mode": "mission", "status": "active", "user_color": "white", "alarms": []}
    assert m.alarm_due(live, board)
    assert not m.alarm_due({**live, "mode": "free"}, board)
    assert not m.alarm_due({**live, "forecast_pending": {"index": 0}}, board)
    assert not m.alarm_due({**live, "alarm": {"index": 0}}, board)
    assert not m.alarm_due({**live, "user_color": "black"}, board)
    probe = chess.Board()
    for f in "abcdefgh":  # 16 yari hamle (tekrarsiz): 8 oyuncu hamlesi
        probe.push_uci(f"{f}2{f}3")
        probe.push_uci(f"{f}7{f}6")
    assert not m.alarm_due({**live, "alarms": [{"index": len(probe.move_stack) - 14}]}, probe)
    assert m.alarm_due({**live, "alarms": [{"index": len(probe.move_stack) - 16}]}, probe)


def test_alarm_cleared_on_timeout_continue(client, database, ph):
    st = new(client, ph, mode="mission", start_fen=QUEEN_HANGS, elo=1320, base_sec=60)
    lid = st["live_id"]
    assert st["alarm"]
    database.update_live_game(lid, turn_started=str(int(time.time() * 1000) - 10 * 60 * 1000))
    st = client.post(f"/api/play/{lid}/flag", headers=ph).json()
    assert st["status"] == "finished" and st["alarm"] is None
    st = client.post(f"/api/play/{lid}/continue", headers=ph).json()
    assert st["overtime"] is True and st["alarm"] is None
    client.delete(f"/api/play/{lid}", headers=ph)


# ---------------------------------------------------------------- P27: tekrarlanabilir kararlar

import io  # noqa: E402
import os  # noqa: E402

import chess.pgn  # noqa: E402

DEMO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "demo", "demo_games.pgn")
E2E_FEN = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"  # e2e: 2.Fa6 tahmin sorusu getirir


def _fixed_game(plies=40):
    with open(DEMO, encoding="utf-8") as fh:
        game = chess.pgn.read_game(io.StringIO(fh.read()))
    return list(game.mainline_moves())[:plies]


def _replay(live_id, moves):
    """Sabit bir oyunu gorev kipinde kullanici beyazken oynatir; soru ve alarm kararlarini toplar."""
    from core.engine import interactive_pool
    from web.routes import mission as m
    live = {"id": live_id, "created_at": "2026-11-29T10:00:00", "mode": "mission", "status": "active",
            "user_color": "white", "forecasts": [], "alarms": []}
    board = chess.Board()
    prompts, alarms = [], []
    for move in moves:
        board.push(move)
        if board.turn == chess.BLACK:  # kullanici oynadi: tahmin sorusu?
            prompt = m.ask(live, board, interactive_pool())
            if prompt:
                prompts.append((board.ply(), prompt["reason"]))
                live["forecasts"].append({"grade": "skip", "ply": prompt["ply"], "index": prompt["index"]})
        else:  # sira kullanicida: alarm?
            alarm = m.detect_alarm(live, board, interactive_pool(), 0)
            if alarm:
                alarms.append((board.ply(), alarm["detail"], tuple(alarm["solutions"])))
                live["alarms"].append({"index": alarm["index"], "kind": alarm["kind"], "solved": False})
    return prompts, alarms


def test_same_game_same_moves_same_decisions():
    moves = _fixed_game()
    first = _replay(77, moves)
    again = _replay(77, moves)
    assert first == again  # ayni oyun, ayni hamleler: ayni sorular ve alarmlar
    assert first[0], "sabit oyunda en az bir tahmin sorusu bekleniyordu"


def test_skip_seed_varies_between_games_not_within():
    from web.routes import mission as m
    live = {"id": 5, "created_at": "2026-11-29T10:00:00"}
    assert all(m._seeded(live, ply, "tahmin") == m._seeded(dict(live), ply, "tahmin") for ply in range(40))
    per_game = [tuple(m._seeded({"id": i, "created_at": "x"}, ply, "tahmin") < m.FORECAST_SKIP_SHARE
                      for ply in range(10, 60, 2)) for i in range(12)]
    assert len(set(per_game)) > 1  # hangi anin atlanacagi oyundan oyuna degisir
    rate = sum(sum(g) for g in per_game) / sum(len(g) for g in per_game)
    assert 0.05 < rate < 0.4


def test_decision_engine_is_repeatable():
    from web.routes import mission as m
    engine = m.DecisionEngine()
    for fen in (MIDDLE, MATE_IN_ONE, QUEEN_HANGS):
        board = chess.Board(fen)
        runs = {tuple((line.move.uci(), line.cp_white, line.mate) for line in engine.evaluate(board, "scan", 3).lines)
                for _ in range(3)}
        assert len(runs) == 1, fen


def test_e2e_position_always_prompts(client, ph):
    """e2e/04-mission: 1.e4 e5 2.Fa6 her oyunda tahmin sorusu getirir (ilk kritik an hic atlanmaz)."""
    for _ in range(3):
        st = new(client, ph, mode="mission", start_fen=E2E_FEN, elo=1500)
        st = client.post(f"/api/play/{st['live_id']}/move", json={"uci": "f1a6"}, headers=ph).json()
        assert st["mission"]["forecast_pending"]["reason"] == "hanging"
        client.delete(f"/api/play/{st['live_id']}", headers=ph)


def test_same_capture_counts_as_engine_confirmation():
    """Ayni tasi iki tasla almak mumkunse motorun hangisini sectigi soruyu degistirmez."""
    from core import forecast
    from core.engine import EngineLine, PositionEval
    board = chess.Board(E2E_FEN)
    board.push_uci("f1a6")
    rule = forecast._rules(board)
    assert rule[0] == "hanging"
    other = next(m for m in board.legal_moves if m.to_square == chess.A6 and m != rule[1])

    class Fixed:
        def evaluate(self, b, profile=None, multipv=3):
            ev = PositionEval(fen=b.fen(), turn=b.turn, depth=8)
            ev.lines = [EngineLine(rank=1, cp_white=-700, pv=[other], depth=8),
                        EngineLine(rank=2, cp_white=-690, pv=[rule[1]], depth=8)]
            return ev
    assert forecast.should_ask(board, "white", pool=Fixed())["reason"] == "hanging"


#: Karar motorunun bugunku dugum butcesiyle yakalamasi gereken alarmlar (P27): (FEN, tur, cozum).
ALARM_CASES = {
    "mat1_arka_sira": ("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "mate1", "Ra8#"),
    "mat2_vezir_sah": ("7k/8/5K2/8/8/8/8/1Q6 w - - 0 1", "mate2", None),
    "mat2_kale_merdiveni": ("7k/8/8/8/8/8/R7/1R4K1 w - - 0 1", "mate2", None),
    "mat2_saptirma": ("3r2k1/5ppp/8/8/8/4R3/5PPP/4Q1K1 w - - 0 1", "mate2", "Re8+"),
    "materyal_vezir": (QUEEN_HANGS, "material", "Nxh4"),
    "materyal_kale": ("4k3/pp3ppp/8/8/3r4/8/PP3PPP/3RK3 w - - 0 1", "material", "Rxd4"),
    "materyal_catal": ("2q3k1/5ppp/8/3N4/8/8/5PPP/6K1 w - - 0 1", "material", "Ne7+"),
    "materyal_acmaz": ("4k3/3q4/8/8/P7/8/1P6/4KB2 w - - 0 1", "material", "Bb5"),
}


def _mates_in(board, n):
    """Kaba kuvvet: hamle sirasindaki taraf en fazla n hamlede zorunlu mat yapabiliyor mu."""
    for move in list(board.legal_moves):
        board.push(move)
        if board.is_checkmate() or (n > 1 and not board.is_game_over() and all(
                _after(board, reply, n - 1) for reply in list(board.legal_moves))):
            board.pop()
            return True
        board.pop()
    return False


def _after(board, reply, n):
    board.push(reply)
    ok = _mates_in(board, n)
    board.pop()
    return ok


@pytest.mark.parametrize("name", sorted(ALARM_CASES))
def test_alarm_found_with_decision_budget(name):
    from web.routes import mission as m
    fen, detail, solution = ALARM_CASES[name]
    board = chess.Board(fen)
    if detail == "mate2":  # konum gercekten iki hamlede mat, bir hamlede degil
        assert not _mates_in(board.copy(), 1) and _mates_in(board.copy(), 2)
    live = {"mode": "mission", "status": "active", "user_color": "white", "alarms": []}
    alarm = m.detect_alarm(live, board, object(), 0)
    assert alarm is not None and alarm["detail"] == detail, (name, m.DECISION_NODES, alarm)
    if solution:
        assert alarm["best_san"] == solution
    assert alarm == m.detect_alarm(live, chess.Board(fen), object(), 0)  # tekrarlanabilir

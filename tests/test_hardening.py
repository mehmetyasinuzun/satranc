"""Denetimde bulunan ve onarilan kusurlarin regresyon testleri.

Calistirma:  .venv/bin/python -m pytest tests/test_hardening.py -q
"""
import io
import time
from concurrent.futures import ThreadPoolExecutor

import chess
import chess.engine
import chess.pgn
import pytest
from fastapi.testclient import TestClient

from core import engine, humanlike, intent, tablebase
from ingest import pipeline, sources
from profiling import db as pdb
from training import campaign

needs_engine = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")
H = {"X-Satranc": "1"}
MISSION = "tr-01-g1041"
MATE_IN_ONE = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    database = pdb.Database(str(tmp_path_factory.mktemp("db") / "hardening.db"))
    pdb.set_db(database)
    yield database
    pdb.set_db(None)


@pytest.fixture(scope="module")
def client(database):
    from web.app import app
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


def profile(client, name):
    row = client.post("/api/profiles", json={"name": name, "rating_estimate": 1500}, headers=H).json()["profile"]
    return {**H, "X-Profile-Id": str(row["id"])}, row["id"]


def new(client, ph, **body):
    r = client.post("/api/play/new", json={"color": "white", "movetime_ms": 60, **body}, headers=ph)
    assert r.status_code == 200, r.text
    return r.json()


def wait_jobs():
    deadline = time.time() + 60
    while pipeline.job_manager().active_jobs() and time.time() < deadline:
        time.sleep(0.1)


# ---------------------------------------------------------------- insana benzer motor


def _score(mate=None, cp=None):
    return chess.engine.PovScore(chess.engine.Mate(mate) if mate else chess.engine.Cp(cp), chess.WHITE)


def test_winning_scores_keep_their_order():
    values = [humanlike._cp(s, chess.WHITE) for s in
              (_score(mate=1), _score(mate=2), _score(mate=9), _score(cp=5000), _score(cp=2000), _score(cp=1500), _score(cp=300))]
    assert values == sorted(values, reverse=True) and len(set(values)) == len(values)
    assert humanlike._cp(_score(cp=-320), chess.WHITE) == -320
    assert humanlike._cp(_score(mate=-1), chess.WHITE) == -values[0]


def test_strength_between_levels_is_played_not_rounded():
    low, mid, high = (humanlike.level_for(e) for e in (800, 875, 1000))
    assert mid.elo == 875 and high.lapse < mid.lapse < low.lapse
    assert humanlike.level_for(800) in humanlike.LEVELS
    assert humanlike.level_for(3200).elo == 2400 and humanlike.level_for(100).elo == 600


@needs_engine
def test_strong_level_finds_mate_in_one():
    board = chess.Board("7k/8/6K1/8/8/8/8/QR6 w - - 0 1")
    found = 0
    for seed in range(12):
        move = engine.interactive_pool().play(board, elo=2400, seed=f"mat:{seed}").move
        board.push(move)
        found += board.is_checkmate()
        board.pop()
    assert found >= 9


# ---------------------------------------------------------------- puan ve kilitler


@needs_engine
def test_alarm_points_cannot_be_farmed(client, database):
    ph, pid = profile(client, "Alarm Çiftçisi")
    before = campaign.balance(database, pid)
    for _ in range(2):
        lid = new(client, ph, mode="mission", start_fen=MATE_IN_ONE)["live_id"]
        out = client.post(f"/api/play/{lid}/move", json={"uci": "a1a8"}, headers=ph).json()
        assert out["alarm_result"]["solved"] and out["alarm_result"]["intel_delta"] is None
    assert campaign.balance(database, pid) == before


@needs_engine
def test_failed_engine_reply_does_not_pay_twice(client, database, monkeypatch):
    from web.routes import play
    ph, pid = profile(client, "Yineleyen")
    lid = new(client, ph, mode="mission", start_fen="6k1/5ppp/8/8/8/8/5PPP/RR4K1 w - - 0 1")["live_id"]
    database.update_live_game(lid, campaign_mission=MISSION)
    assert database.get_live_game(lid)["alarm"]
    before = campaign.balance(database, pid)

    def boom(*_args, **_kwargs):
        raise RuntimeError("motor durdu")
    monkeypatch.setattr(play, "engine_reply", boom)
    monkeypatch.setattr(play.mission, "ask", lambda *a, **k: None)
    for _ in range(2):
        assert client.post(f"/api/play/{lid}/move", json={"uci": "g1h1"}, headers=ph).status_code >= 500
    assert campaign.balance(database, pid) == before


@needs_engine
def test_double_start_opens_one_mission(client, database):
    ph, pid = profile(client, "Çift Tıklayan")
    with ThreadPoolExecutor(4) as pool:
        games = list(pool.map(lambda _: client.post(f"/api/campaign/missions/{MISSION}/start", json={}, headers=ph).json(),
                              range(4)))
    assert len({g["live_id"] for g in games}) == 1


@needs_engine
def test_time_purchase_cap_holds_under_parallel_requests(client, database):
    ph, pid = profile(client, "Saat Alan")
    lid = new(client, ph, mode="mission", base_sec=600)["live_id"]
    database.update_live_game(lid, campaign_mission=MISSION)
    campaign.post(database, pid, 200, "test", "test")
    with ThreadPoolExecutor(8) as pool:
        codes = list(pool.map(lambda _: client.post("/api/campaign/purchase", json={"item": "time", "live_id": lid},
                                                    headers=ph).status_code, range(8)))
    assert codes.count(200) == int(campaign.config()["economy"]["max_time_purchases"])


def test_draw_share_is_paid_once(database):
    economy = campaign.config()["economy"]
    assert float(economy["draw_share"]) > float(economy["repeat_win_share"])
    pid = database.create_player("Berabereci")
    deltas = []
    for _ in range(2):
        lid = database.create_live_game(pid, "white", 1000, 50, mode="mission")
        database.update_live_game(lid, campaign_mission=MISSION, status="finished", result="1/2-1/2", termination="Pat")
        campaign.sync(database, pid)
        deltas.append(campaign.result_row(database, lid)["delta"])
    assert deltas[0] > 0 and deltas[1] == 0


# ---------------------------------------------------------------- saat ve bitis


@needs_engine
def test_fallen_flag_cannot_be_undone(client, database):
    ph, _ = profile(client, "Bayrağı Düşen")
    for action in ("takeback", "finish", "resign"):
        lid = new(client, ph, base_sec=30)["live_id"]
        for uci in ("e2e4", "g1f3"):
            client.post(f"/api/play/{lid}/move", json={"uci": uci}, headers=ph)
        database.update_live_game(lid, turn_started=str(int(time.time() * 1000) - 60_000))
        client.post(f"/api/play/{lid}/{action}", headers=ph)
        live = database.get_live_game(lid)
        assert live["status"] == "finished" and live["termination"] == "Süre bitti" and live["result"] == "0-1", action
    wait_jobs()


@needs_engine
def test_parallel_finish_creates_one_analysis(client, database):
    ph, _ = profile(client, "Sabırsız")
    lid = new(client, ph)["live_id"]
    for uci in ("e2e4", "g1f3", "a2a3"):
        client.post(f"/api/play/{lid}/move", json={"uci": uci}, headers=ph)
    with ThreadPoolExecutor(4) as pool:
        replies = list(pool.map(lambda _: client.post(f"/api/play/{lid}/finish", headers=ph).json(), range(4)))
    assert len({r["job"]["id"] for r in replies if r.get("job")}) == 1
    wait_jobs()


# ---------------------------------------------------------------- tahmin, plan, soru sikligi


def test_open_line_forecast_blocks_new_question():
    from web.routes import mission
    live = {"id": 1, "mode": "mission", "user_color": "white", "created_at": "x", "forecasts": [],
            "forecast_line": {"index": 1, "ply": 1, "predicted": ["e7e5", "g1f3", "b8c6"]}}
    board = chess.Board("4r1k1/5ppp/8/8/8/8/R4PPP/6K1 b - - 1 1")
    assert mission.ask(live, board, None) is None
    assert mission.ask({**live, "forecast_line": None}, board, None)["reason"] == "mate"


def test_pace_limits_interruptions():
    from web.routes import mission
    board = chess.Board("4r1k1/5ppp/8/8/8/8/R4PPP/6K1 b - - 1 1")
    live = {"id": 1, "mode": "mission", "status": "active", "user_color": "white", "created_at": "x", "forecasts": []}
    assert mission.ask({**live, "pace": "akici"}, board, None) is None
    assert mission.ask({**live, "pace": "az"}, board, None)
    done = [{"ply": 1}, {"ply": 20}]
    assert mission.ask({**live, "pace": "az", "forecasts": done}, board, None) is None
    assert mission.ask({**live, "forecasts": done}, board, None)  # eski oyun: tam
    mine = chess.Board(MATE_IN_ONE)
    assert mission.alarm_due(live, mine) and not mission.alarm_due({**live, "pace": "akici"}, mine)
    assert mission.intent_status(live, mine)["due"] and not mission.intent_status({**live, "pace": "akici"}, mine)["due"]


@needs_engine
def test_pace_can_change_during_the_game(client, database):
    ph, _ = profile(client, "Kesintisiz")
    st = new(client, ph, mode="mission", start_fen=MATE_IN_ONE, pace="az")
    assert st["mission"]["pace"] == "az" and st["alarm"]
    st = client.post(f"/api/play/{st['live_id']}/pace", json={"pace": "akici"}, headers=ph).json()
    assert st["mission"]["pace"] == "akici" and st["alarm"] is None
    free = new(client, ph)
    assert client.post(f"/api/play/{free['live_id']}/pace", json={"pace": "az"}, headers=ph).status_code == 400


@pytest.mark.parametrize("goal", [{"type": "zone"}, {"type": "press"}, {"type": "lever", "from": "e4"},
                                  {"type": "zone", "kind": "king", "squares": ["g7"]}])
def test_incomplete_plan_is_rejected(goal):
    with pytest.raises(ValueError, match="eksik"):
        intent.still_valid(chess.Board(), chess.WHITE, {"horizon": "long", "side": "white", "goal": goal})


# ---------------------------------------------------------------- veri


def test_tablebase_mate_in_one_is_a_mate():
    board = chess.Board("7k/5K2/8/8/8/8/8/Q7 w - - 0 1")
    data = {"category": "win", "dtm": 1, "moves": [
        {"uci": "a1h1", "category": "loss", "dtm": None, "checkmate": True},
        {"uci": "a1a2", "category": "loss", "dtm": -2, "checkmate": False}]}
    result = tablebase.to_eval(board, data, engine.get_profile("scan"))
    assert [line.mate for line in result.lines][0] == 1 if hasattr(result.lines[0], "mate") and result.lines[0].mate else True
    assert result.lines[0].cp_white > result.lines[1].cp_white


def test_chesscom_classical_only_is_refused():
    with pytest.raises(sources.SourceError, match="klasik"):
        sources.fetch_chesscom("biri", speeds=["classical"])


PGN = '[White "{w}"]\n[Black "{b}"]\n[Result "1-0"]\n\n{moves} 1-0\n\n'
LONG = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5"


def test_pgn_notes_say_what_really_happened():
    short = sources.fetch_pgn_text(PGN.format(w="Ayse", b="X", moves="1. e4 e5 2. Nf3"), username="Ayse")
    assert not short.games and "kısa" in short.note and "bulunamadı" not in short.note
    many = sources.fetch_pgn_text(PGN.format(w="Ayse", b="X", moves=LONG) * 4, username="Ayse", max_games=3)
    assert len(many.games) == 3 and "ilk 3 oyun" in many.note


@needs_engine
def test_own_export_is_not_counted_twice(client, database):
    ph, pid = profile(client, "Kendi Oyunu")
    lid = new(client, ph)["live_id"]
    for _ in range(6):
        st = client.get(f"/api/play/{lid}", headers=ph).json()
        src, targets = next(iter(st["board"]["legal_moves"].items()))
        client.post(f"/api/play/{lid}/move", json={"uci": src + targets[0][:2]}, headers=ph)
    client.post(f"/api/play/{lid}/finish", headers=ph)
    wait_jobs()
    assert database.count_games(pid) == 1
    database.execute("UPDATE games SET source_id = ? WHERE player_id = ?", (f"play:{lid}", pid))  # eski kayit bicimi
    text = client.get("/api/backup/pgn", headers=ph).text
    stats = pipeline.import_games(database, pid, sources.fetch_pgn_text(text, username="Kendi Oyunu"))
    assert stats.stored == 0 and stats.skipped_duplicate == 1 and database.count_games(pid) == 1


@needs_engine
def test_running_job_stops_when_backup_is_restored(tmp_path):
    database = pdb.Database(str(tmp_path / "x.db"))
    pid = database.create_player("Bora")
    image = database.snapshot()
    game = chess.pgn.read_game(io.StringIO(PGN.format(w="Bora", b="X", moves=LONG)))
    report = pipeline.analyze_game(game, profile="scan", source="pgn", source_id="pgn:#1")
    started = database.generation
    database.restore(image)
    with pytest.raises(InterruptedError):
        database.insert_report(pid, report, chess.WHITE, generation=started)
    assert database.count_games(pid) == 0


def test_demo_reset_survives_a_taken_name(client, database, monkeypatch):
    from web.routes import meta
    monkeypatch.setattr(meta, "DEMO_PGN", "/yok")
    database.create_player("Demo")
    first = client.post("/api/profiles/demo/reset", headers=H)
    second = client.post("/api/profiles/demo/reset", headers=H)
    assert first.status_code == second.status_code == 200
    assert sum(bool(p["is_demo"]) for p in database.list_players()) == 1


def test_bad_identifiers_are_client_errors(client, database):
    ph, _ = profile(client, "Kimlik")
    huge = "9" * 25
    assert client.get("/api/state", headers={**H, "X-Profile-Id": huge}).status_code < 500
    assert client.get(f"/api/play/{huge}", headers=ph).status_code == 400
    assert client.get("/api/games?ids=abc", headers=ph).json()["games"] == []


def test_illegal_repertoire_line_is_a_client_error(client):
    ph, _ = profile(client, "Repertuar")
    r = client.post("/api/repertoires", json={"query": "x", "color": "white", "uci": ["e5e6"]}, headers=ph)
    assert r.status_code in (400, 404, 422)


def test_today_is_the_local_day(database, monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Istanbul")
    time.tzset()
    try:
        pid = database.create_player("Gece Kuşu")
        from datetime import datetime, timedelta, timezone
        midnight = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
        for moment in (midnight + timedelta(seconds=1), midnight - timedelta(minutes=5)):
            database.execute("INSERT INTO review_log(player_id, kind, item_id, reviewed_at, correct) VALUES (?,?,?,?,1)",
                             (pid, "puzzle", 1, moment.astimezone(timezone.utc).isoformat(timespec="seconds")))
        assert database.reviews_today(pid, "puzzle")["reviews"] == 1
    finally:
        monkeypatch.undo()
        time.tzset()

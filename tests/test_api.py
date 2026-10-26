"""API uctan uca testleri (gercek Stockfish, gecici veritabani).

Calistirma:  .venv/bin/python -m pytest tests/test_api.py -q
"""
import os
import time

import chess
import pytest
from fastapi.testclient import TestClient

from core import engine
from profiling import db as pdb

pytestmark = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")

H = {"X-Satranc": "1"}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "test.db"
    pdb.set_db(pdb.Database(str(path)))
    from web.app import app
    with TestClient(app) as c:
        yield c
    pdb.set_db(None)


@pytest.fixture(scope="module")
def profile(client):
    r = client.post("/api/profiles", json={"name": "Test Analist", "rating_estimate": 1600}, headers=H)
    assert r.status_code == 200, r.text
    return r.json()["profile"]["id"]


def ph(pid):
    return {**H, "X-Profile-Id": str(pid)}


def wait_job(client, pid, job_id, timeout=240):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}", headers=ph(pid)).json()
        if job["status"] in ("done", "error", "cancelled"):
            return job
        time.sleep(0.5)
    raise AssertionError("is zaman asimi")


def test_onboarding_state(client):
    state = client.get("/api/state").json()
    assert state["needs_onboarding"] is True
    assert state["engine"]["available"] is True


def test_csrf_and_host_guards(client):
    assert client.post("/api/profiles", json={"name": "x"}).status_code == 403
    assert client.get("/api/state", headers={"Host": "evil.example"}).status_code == 400


def test_profile_isolation(client, profile):
    other = client.post("/api/profiles", json={"name": "Başka Kişi"}, headers=H).json()["profile"]
    assert other["slug"] == "baska-kisi"
    assert client.get("/api/games", headers=ph(other["id"])).json()["total"] == 0


def test_import_pgn_and_analysis(client, profile):
    with open(os.path.join(ROOT, "data", "demo", "demo_games.pgn"), encoding="utf-8") as fh:
        text = fh.read()
    sample = "\n\n".join(["[Event " + g for g in text.split("[Event ")[1:4]])
    r = client.post("/api/import/pgn", json={"pgn": sample, "username": "Demo"}, headers=ph(profile))
    assert r.status_code == 200, r.text
    job = wait_job(client, profile, r.json()["id"])
    assert job["status"] == "done", job
    assert job["result"]["stats"]["stored"] == 3
    # Tekrar aktarim: hepsi tekrar sayilir (kararli parmak izi)
    r2 = client.post("/api/import/pgn", json={"pgn": sample, "username": "Demo"}, headers=ph(profile))
    job2 = wait_job(client, profile, r2.json()["id"])
    assert job2["result"]["stats"]["stored"] == 0
    assert job2["result"]["stats"]["skipped_duplicate"] == 3


def test_game_detail_pgn_and_review(client, profile):
    games = client.get("/api/games", headers=ph(profile)).json()["games"]
    assert games and games[0]["codename"]
    gid = games[0]["id"]
    detail = client.get(f"/api/games/{gid}", headers=ph(profile)).json()
    assert detail["moves"] and "comment" in detail["moves"][0]
    assert len(detail["eval_curve"]) == len(detail["moves"]) + 1
    pgn = client.get(f"/api/games/{gid}/pgn", headers=ph(profile)).text
    assert "[%eval" in pgn and "Annotator" in pgn
    review = client.get(f"/api/games/{gid}/review", headers=ph(profile)).json()
    if review["exercises"]:
        ex = review["exercises"][0]
        best = next(m for m in detail["moves"] if m["ply"] == ex["ply"])["best_uci"]
        answer = client.post(f"/api/games/{gid}/review/{ex['ply']}", json={"uci": best},
                             headers=ph(profile)).json()
        assert answer["correct"] is True


def test_profile_filters_do_not_break(client, profile):
    for query in ("", "?window=2", "?window=2&color=white", "?window=2&speed=blitz", "?color=black"):
        r = client.get(f"/api/profile{query}", headers=ph(profile))
        assert r.status_code == 200, (query, r.text)
    data = client.get("/api/profile", headers=ph(profile)).json()
    assert data["profile"]["games"] == 3
    # 3 oyunla hicbir boyut "guvenilir" olmamali (guven oyunla olculur)
    assert not any(m["reliable"] for m in data["profile"]["chess"].values())


def test_play_flow_with_clock_and_opening(client, profile):
    r = client.post("/api/play/new", json={"color": "white", "elo": 1500, "movetime_ms": 80,
                                           "mode": "opening", "opening_query": "Italian Game",
                                           "base_sec": 180, "inc_sec": 2}, headers=ph(profile))
    assert r.status_code == 200, r.text
    state = r.json()
    lid = state["live_id"]
    assert state["clocks"]["base_ms"] == 180000
    for uci in ("e2e4", "g1f3", "f1c4"):
        state = client.post(f"/api/play/{lid}/move", json={"uci": uci}, headers=ph(profile)).json()
        assert state["book_feedback"]["on_target"] is True, state["book_feedback"]
    assert state["san"][:6] == ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]
    # Yasadisi hamle
    assert client.post(f"/api/play/{lid}/move", json={"uci": "a1a8"}, headers=ph(profile)).status_code == 400
    hint = client.post(f"/api/play/{lid}/hint", headers=ph(profile)).json()
    assert hint["uci"] and hint["hints_used"] == 1
    back = client.post(f"/api/play/{lid}/takeback", headers=ph(profile)).json()
    assert back["assisted"] is True and len(back["san"]) == 4
    client.post(f"/api/play/{lid}/move", json={"uci": "d2d3"}, headers=ph(profile))
    fin = client.post(f"/api/play/{lid}/finish", headers=ph(profile)).json()
    job = wait_job(client, profile, fin["job"]["id"])
    assert job["status"] == "done", job
    gid = job["result"]["game_id"]
    game = client.get(f"/api/games/{gid}", headers=ph(profile)).json()
    assert game["game"]["assisted"] is True
    assert "%clk" in game["pgn"]
    # Biten oyun terk edilemez
    assert client.post(f"/api/play/{lid}/resign", headers=ph(profile)).status_code == 400


def test_draw_not_declared_before_repetition():
    from web.presenters import game_outcome
    board = chess.Board()
    for uci in ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1"]:
        board.push(chess.Move.from_uci(uci))
    assert game_outcome(board) is None          # ikinci tekrar henuz olusmadi
    board.push(chess.Move.from_uci("f6g8"))
    assert game_outcome(board) is not None      # simdi uc kez


def test_puzzles_and_srs_idempotency(client, profile):
    r = client.post("/api/puzzles/generate", json={"limit": 4, "profile": "standard"}, headers=ph(profile))
    job = wait_job(client, profile, r.json()["job"]["id"])
    assert job["status"] == "done", job
    nxt = client.get("/api/puzzles/next", headers=ph(profile)).json()
    if not nxt["puzzle"]:
        pytest.skip("Bu orneklemde bulmaca uretilemedi")
    puzzle = nxt["puzzle"]
    assert "solution_uci" not in puzzle            # spoiler yok
    reveal = client.post(f"/api/puzzles/{puzzle['id']}/reveal", headers=ph(profile)).json()
    assert reveal["recorded"] is True
    again = client.post(f"/api/puzzles/{puzzle['id']}/reveal", headers=ph(profile)).json()
    assert again["recorded"] is False             # ikinci kayit SRS'i bozamaz


def test_repertoire_and_drill(client, profile):
    found = client.get("/api/repertoire/search?q=Caro%20Kann", headers=ph(profile)).json()["results"]
    entry = found[0]
    r = client.post("/api/repertoire", json={"uci": entry["uci"], "color": "black", "max_depth": 12,
                                             "max_lines": 6}, headers=ph(profile))
    assert r.status_code == 200, r.text
    rep = r.json()
    assert rep["cards"] > 0
    lines = client.get(f"/api/repertoire/{rep['repertoire_id']}/lines", headers=ph(profile)).json()
    assert lines["lines"]
    card = client.get(f"/api/repertoire/drill/next?repertoire_id={rep['repertoire_id']}",
                      headers=ph(profile)).json()["card"]
    first = client.post(f"/api/repertoire/drill/{card['id']}/answer", json={"uci": "a7a6"},
                        headers=ph(profile)).json()
    assert first["recorded"] is True
    second = client.post(f"/api/repertoire/drill/{card['id']}/reveal", headers=ph(profile)).json()
    assert second["recorded"] is False


def test_explore(client):
    r = client.post("/api/analyze/position", json={"fen": chess.STARTING_FEN, "profile": "scan"}, headers=H)
    data = r.json()
    assert data["lines"] and "intel" in data["board"]
    r = client.post("/api/analyze/apply", json={"fen": chess.STARTING_FEN, "uci": "e2e4", "profile": "scan"},
                    headers=H)
    assert r.json()["san"] == "e4"
    bad = client.post("/api/analyze/position", json={"fen": "8/8/8/8/8/8/8/8 w - - 0 1"}, headers=H)
    assert bad.status_code == 400


def test_cache_headers_and_frontend_modules(client):
    # Kod dosyalari her acilista dogrulanir; API cevaplari onbellege alinmaz.
    r = client.get("/static/js/main.js")
    assert r.status_code == 200 and r.headers["cache-control"] == "no-cache"
    assert client.get("/api/meta").headers["cache-control"] == "no-store"
    assert "max-age" in client.get("/static/pieces/wK.svg").headers["cache-control"]
    # Yonlendiricinin yukledigi her gorunum modulu sunuluyor olmali.
    for view in ("home", "play", "review", "puzzles", "repertoire", "explore", "import", "dossier",
                 "settings", "onboarding", "common", "intel"):
        assert client.get(f"/static/js/views/{view}.js").status_code == 200, view
    assert client.get("/static/css/views.css").status_code == 200



def test_intel_report_and_game_report(client, profile):
    r = client.get("/api/profile/intel", headers=ph(profile))
    assert r.status_code == 200, r.text
    data = r.json()
    intel = data["intel"]
    assert intel["games"] >= 1 and intel["bluf"]
    for section in ("indicators", "exploitation", "chains", "ttps", "attribution", "ach", "sensors"):
        assert section in intel, section
    # CTI boyutlari dogrudan olcum: olay sayisi ve aralik tasir, satranc karisimi degil.
    for metric in data["cti"].values():
        assert {"k", "n", "ci", "measure"} <= set(metric["detail"])
        assert metric["confidence_label"] in ("düşük güven", "orta güven", "yüksek güven")
    gid = next(iter(data["games"]))
    g = client.get(f"/api/games/{gid}/intel", headers=ph(profile)).json()
    assert g["bluf"] and g["outcome"] in ("win", "loss", "draw", "open")


def test_strategy_planner_and_catalog(client, profile):
    # Planlayici hamle onermez; plan kartlari, sah raporu ve cizim sekilleri doner.
    fen = "r4rk1/pp3ppp/2n1b3/q2pP3/3P4/P1PB1N2/2Q2PPP/R4RK1 w - - 0 15"
    r = client.post("/api/analyze/plan", json={"fen": fen, "engine": False}, headers=H)
    assert r.status_code == 200, r.text
    plan = r.json()
    assert plan["side"] == "white" and plan["king"]["square"] == "g8"
    assert plan["plans"] and all({"title", "score", "why", "steps", "shapes"} <= set(p) for p in plan["plans"])
    assert any(h["square"] == "d6" for h in plan["holes"])
    black = client.post("/api/analyze/plan", json={"fen": fen, "color": "black", "engine": False}, headers=H).json()
    assert black["king"]["square"] == "g1"
    cat = client.get("/api/repertoire/catalog").json()["families"]
    names = {f["family"] for f in cat}
    assert {"Sicilian Defense", "French Defense", "Italian Game"} <= names
    assert len(cat) > 40 and all(f["root"]["uci"] for f in cat)


def test_play_plan_counts_as_hint(client, profile):
    state = client.post("/api/play/new", json={"color": "white", "elo": 1320, "movetime_ms": 50}, headers=ph(profile)).json()
    live = state["live_id"]
    r = client.post(f"/api/play/{live}/plan", headers=ph(profile))
    assert r.status_code == 200, r.text
    assert r.json()["plans"] is not None and r.json()["hints_used"] == 1
    assert client.get(f"/api/play/{live}", headers=ph(profile)).json()["hints_used"] == 1
    client.delete(f"/api/play/{live}", headers=ph(profile))


def test_training_path_flow(client, profile):
    over = client.get("/api/path", headers=ph(profile)).json()
    assert over["totals"]["lessons"] >= 25 and over["next"]
    first = over["units"][0]["lessons"]
    assert not first[0]["locked"] and first[1]["locked"]
    key = first[0]["key"]
    lesson = client.get(f"/api/path/{key}", headers=ph(profile)).json()
    assert len(lesson["steps"]) >= 8 and all(s["explain"] for s in lesson["steps"])
    r = client.post(f"/api/path/{key}/progress", json={"step": "learn"}, headers=ph(profile))
    assert r.status_code == 200 and r.json()["progress"]["learn"] == 1
    client.post(f"/api/path/{key}/progress", json={"step": "recall", "mistakes": 0}, headers=ph(profile))
    over = client.get("/api/path", headers=ph(profile)).json()
    first = over["units"][0]["lessons"]
    assert first[0]["stars"] == 2 and not first[1]["locked"]
    assert client.post(f"/api/path/{key}/progress", json={"step": "bogus"}, headers=ph(profile)).status_code == 422


def test_gambit_awareness():
    import chess
    from core import gambit
    qg = gambit.judge(chess.Board("rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2"),
                      chess.Move.from_uci("c2c4"), wp_after=52.0)
    assert qg and qg["verdict"] == "sound" and qg["square"] == "c4"
    # Takas ortasi (al-geri al) gambit sayilmaz.
    assert gambit.offer(chess.Board("rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"),
                        chess.Move.from_uci("e4d5")) is None
    hang = gambit.judge(chess.Board("rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2"),
                        chess.Move.from_uci("d8g5"), wp_after=4.0)
    assert hang["verdict"] == "unsound"


def test_takeback_as_black_never_stalls(client, profile):
    st = client.post("/api/play/new", json={"color": "black", "elo": 1320, "movetime_ms": 50}, headers=ph(profile)).json()
    live = st["live_id"]
    assert st["board"]["turn"] == "black" and len(st["uci"]) == 1
    tb = client.post(f"/api/play/{live}/takeback", headers=ph(profile)).json()
    # Geri alinca sira yine motora gecer ve motor hemen oynar: oyun kilitlenmez.
    assert tb["board"]["turn"] == "black" and len(tb["uci"]) == 1
    mv = list(tb["board"]["legal_moves"].items())[0]
    r = client.post(f"/api/play/{live}/move", json={"uci": mv[0] + mv[1][0]}, headers=ph(profile))
    assert r.status_code == 200, r.text
    client.delete(f"/api/play/{live}", headers=ph(profile))


def test_play_input_validation(client, profile):
    mate = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"
    assert client.post("/api/play/new", json={"start_fen": mate}, headers=ph(profile)).status_code == 400
    bad_line = {"mode": "opening", "opening_uci": ["e2e5", "e7e5"]}
    assert client.post("/api/play/new", json=bad_line, headers=ph(profile)).status_code == 400
    # Bilinmeyen profil kimligi baska bir profile dusmez.
    assert client.get("/api/play/active", headers={**H, "X-Profile-Id": "99999"}).status_code == 409

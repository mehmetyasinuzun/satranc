"""Dusman kadrosu API'si ve dusman tarziyla oynayan motor (gercek Stockfish).

Calistirma:  .venv/bin/python -m pytest tests/test_adversaries_api.py -q
"""
import sqlite3
import time

import chess
import pytest
from fastapi.testclient import TestClient

from core import engine, style
from profiling import db as pdb

pytestmark = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")

H = {"X-Satranc": "1"}
#: Tarz secimi icin sabit orta oyun konumlari (teori disi).
POSITIONS = [
    "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8",
    "r2q1rk1/ppp2ppp/2np1n2/2b1p1B1/2B1P1b1/2NP1N2/PPP2PPP/R2Q1RK1 w - - 0 8",
    "r1bqr1k1/pp3ppp/2n2n2/2bpp3/8/1BPP1N2/PP1N1PPP/R1BQR1K1 b - - 0 10",
    "2rq1rk1/pb2bppp/1pn1pn2/2pp4/3P4/1PN1PN2/PBQ1BPPP/2R2RK1 w - - 0 12",
    "r3k2r/pp1nbppp/2p1pn2/q7/2BP4/2N1BN2/PP3PPP/R2Q1RK1 b kq - 0 11",
    "r1b2rk1/pp1nqppp/2p1pn2/3p4/2PP4/2NBPN2/PPQ2PPP/R3K2R w KQ - 0 9",
    "rnbq1rk1/pp2ppbp/3p1np1/2p5/2PPP3/2N2N2/PP2BPPP/R1BQK2R w KQ - 0 7",
    "r2qkb1r/pp1n1ppp/2p1pn2/5b2/2BP4/2N1PN2/PP3PPP/R1BQ1RK1 w kq - 0 8",
]


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "adversaries.db"
    database = pdb.Database(str(path))
    pdb.set_db(database)
    yield database
    pdb.set_db(None)


@pytest.fixture(scope="module")
def client(database):
    from web.app import app
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def ph(client):
    r = client.post("/api/profiles", json={"name": "Düşman Analisti", "rating_estimate": 1500}, headers=H)
    assert r.status_code == 200, r.text
    return {**H, "X-Profile-Id": str(r.json()["profile"]["id"])}


def wait_job(client, headers, job_id, timeout=240):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}", headers=headers).json()
        if job["status"] in ("done", "error", "cancelled"):
            return job
        time.sleep(0.5)
    raise AssertionError("is zaman asimi")


def any_legal(state):
    return next(iter(chess.Board(state["board"]["fen"]).legal_moves)).uci()


# ---------------------------------------------------------------- kadro


def test_roster_list_and_filters(client):
    everything = client.get("/api/adversaries?limit=500").json()
    assert everything["total"] >= 184 and len(everything["adversaries"]) == everything["total"]
    first = everything["adversaries"][0]
    assert {"id", "name", "kind", "kind_tr", "country", "country_tr", "has_dossier", "aliases"} <= set(first)

    russia = client.get("/api/adversaries?country=RU").json()["adversaries"]
    assert russia and all(r["country"] == "RU" for r in russia)
    unknown = client.get("/api/adversaries?country=unknown").json()["adversaries"]
    assert unknown and all(r["country"] is None for r in unknown)
    commands = client.get("/api/adversaries?kind=state-cyber-command").json()
    assert commands["total"] == 4 and all(r["kind_tr"] == "Devlet siber komutanlığı" for r in commands["adversaries"])
    with_dossier = client.get("/api/adversaries?dossier=true").json()["adversaries"]
    assert with_dossier and all(r["has_dossier"] for r in with_dossier)
    found = client.get("/api/adversaries", params={"q": "fancy bear"}).json()["adversaries"]
    assert found[0]["id"] == "G0007"
    page = client.get("/api/adversaries?limit=5&offset=5").json()
    assert [r["id"] for r in page["adversaries"]] == [r["id"] for r in everything["adversaries"][5:10]]

    countries = client.get("/api/adversaries/countries").json()["countries"]
    assert countries[-1]["code"] == "unknown" and countries[-1]["name_tr"] == "Bilinmiyor"
    assert any(c["code"] == "CN" and c["name_tr"] == "Çin" for c in countries)
    total = sum(c["count"] for c in countries)
    assert total == everything["total"]


def test_dossier_alias_unknown_and_extra(client):
    by_alias = client.get("/api/adversaries/Fancy Bear").json()
    by_id = client.get("/api/adversaries/g0007").json()
    assert by_alias["id"] == by_id["id"] == "G0007"
    assert by_alias["source"] in ("dossier-tr", "attack-facts") and by_alias["kind"] == "attack-group"
    if by_alias["source"] == "attack-facts":
        assert by_alias["facts"]["description_en"]

    missing = client.get("/api/adversaries/ZZ-yok-boyle-biri")
    assert missing.status_code == 404 and "düşman bulunamadı" in missing.json()["detail"]
    for sub in ("sources", "style", "techniques"):
        assert client.get(f"/api/adversaries/ZZ-yok/{sub}").status_code == 404

    extra = client.get("/api/adversaries/X0001").json()
    assert extra["source"] == "extra-actor" and extra["kind_tr"] == "Devlet istihbarat birimi"
    assert extra["actor"]["name"]

    sources = client.get("/api/adversaries/G0007/sources").json()
    assert sources["sources"][0]["name"] == "MITRE ATT&CK" and sources["sources"][0]["url"]
    techniques = client.get("/api/adversaries/G0007/techniques").json()["techniques"]
    assert techniques and {"id", "name", "tactics"} <= set(techniques[0])

    attribution = client.get("/api/adversaries/attribution").json()
    assert attribution["copyright"] and attribution["license"] and "ATT&CK" in attribution["dataset"]


def test_style_endpoint_explains_the_analogy(client):
    data = client.get("/api/adversaries/G0007/style").json()
    assert data["label"] and data["describe"]["label"] == data["label"]
    assert data["neutral"] is False and data["analogy_note"] == style.ANALOGY_NOTE
    assert set(data["weights"]) == set(style.AXES) and data["axis_labels"]["king_attack"]
    assert data["reasoning"]["drivers"] and data["reasoning"]["relative"] is True
    assert sum(data["tactic_profile"].values()) > 0
    # Teknigi olmayan devlet birimi notr oynar.
    neutral = client.get("/api/adversaries/X0001/style").json()
    assert neutral["neutral"] is True and neutral["label"] == "Dengeli"


# ---------------------------------------------------------------- oyun


def test_game_with_adversary_carries_it_to_saved_game(client, ph, database):
    bad = client.post("/api/play/new", json={"adversary": "yok-boyle-dusman"}, headers=ph)
    assert bad.status_code == 404 and "düşman" in bad.json()["detail"]

    st = client.post("/api/play/new", json={"color": "white", "elo": 1500, "movetime_ms": 60,
                                            "adversary": "Fancy Bear"}, headers=ph).json()
    lid = st["live_id"]
    actor = st["adversary"]
    assert actor["id"] == "G0007" and actor["name"] == "APT28"
    assert actor["country"] == "RU" and actor["country_tr"] == "Rusya"
    assert actor["kind"] == "attack-group" and actor["style_label"] and actor["neutral"] is False
    assert isinstance(actor["has_dossier"], bool)
    assert client.get(f"/api/play/{lid}", headers=ph).json()["adversary"] == actor
    assert any(g["id"] == lid and g["adversary_id"] == "G0007"
               for g in client.get("/api/play/active", headers=ph).json()["games"])

    st = client.post(f"/api/play/{lid}/move", json={"uci": "e2e4"}, headers=ph).json()
    assert st["engine_source"] == "book" and st["engine_style"]["book"] is True
    st = client.post(f"/api/play/{lid}/move", json={"uci": any_legal(st)}, headers=ph).json()
    assert len(st["uci"]) == 4
    pgn = client.get(f"/api/play/{lid}/pgn", headers=ph).json()["pgn"]
    assert '[Black "APT28"]' in pgn and '[AdversaryId "G0007"]' in pgn

    fin = client.post(f"/api/play/{lid}/finish", headers=ph).json()
    job = wait_job(client, ph, fin["job"]["id"])
    assert job["status"] == "done", job
    game = database.get_game(job["result"]["game_id"])
    assert game["adversary_id"] == "G0007" and game["black"] == "APT28"
    # Yerinde yeniden analiz (ingest.pipeline.reanalyze_game) dusmani silmez.
    from ingest import pipeline
    assert pipeline.reanalyze_game(database, game["id"], game["player_id"], profile="scan") == game["id"]
    assert database.get_game(game["id"])["adversary_id"] == "G0007"


def test_middlegame_reply_in_style_respects_anchor(client, ph):
    st = client.post("/api/play/new", json={"color": "white", "elo": 1500, "movetime_ms": 80,
                                            "start_fen": POSITIONS[0], "adversary": "G0008"}, headers=ph).json()
    lid = st["live_id"]
    for _ in range(3):
        if st["status"] != "active":
            break
        st = client.post(f"/api/play/{lid}/move", json={"uci": any_legal(st)}, headers=ph).json()
        info = st["engine_style"]
        if st["engine_move"] is None:
            break
        assert info and info["anchor_uci"] and info["uci"] == st["engine_move"]
        assert st["engine_source"] == ("style" if info["styled"] else "engine")
        if info["drift_wp"] is not None:
            assert abs(info["drift_wp"]) <= style.DEFAULT_MARGIN_WP + 1e-6
    client.delete(f"/api/play/{lid}", headers=ph)


def test_game_without_adversary_unchanged(client, ph):
    st = client.post("/api/play/new", json={"color": "white", "elo": 1500, "movetime_ms": 60,
                                            "start_fen": POSITIONS[0]}, headers=ph).json()
    assert st["adversary"] is None
    st = client.post(f"/api/play/{st['live_id']}/move", json={"uci": any_legal(st)}, headers=ph).json()
    assert st["engine_source"] == "engine" and st["engine_style"] is None
    neutral = client.post("/api/play/new", json={"color": "white", "elo": 1500, "movetime_ms": 60,
                                                 "start_fen": POSITIONS[0], "adversary": "X0001"}, headers=ph).json()
    assert neutral["adversary"]["neutral"] is True and neutral["adversary"]["kind"] == "state-intelligence-unit"
    nst = client.post(f"/api/play/{neutral['live_id']}/move", json={"uci": any_legal(neutral)}, headers=ph).json()
    assert nst["engine_source"] == "engine" and nst["engine_style"] is None


# ---------------------------------------------------------------- tarz secimi


@pytest.fixture(scope="module")
def measured(client):
    """Her konum icin bir kez: guc sinirli capa ve olculen aday hatlar (sonra hep ayni girdi)."""
    from web.routes import play
    out = []
    for fen in POSITIONS:
        board = chess.Board(fen)
        anchor = engine.interactive_pool().play(board, elo=1500, movetime_ms=150).move
        out.append((board, anchor, play.style_lines(board, anchor)))
    return out


def test_styles_differ_between_adversaries_and_repeat_exactly(measured):
    from web.routes import adversaries, play
    picks = {}
    for actor in ("G0004", "G0008"):
        weights = adversaries.style_for(actor)["weights"]
        first = [play.styled_choice(b, a, lines, weights, 7)["uci"] for b, a, lines in measured]
        again = [play.styled_choice(b, a, lines, weights, 7)["uci"] for b, a, lines in measured]
        assert first == again
        picks[actor] = first
    assert adversaries.style_for("G0004")["describe"]["label"] != adversaries.style_for("G0008")["describe"]["label"]
    assert picks["G0004"] != picks["G0008"]


def test_strength_anchor_respected(measured):
    from web.routes import adversaries, play
    weights = adversaries.style_for("G0008")["weights"]
    for board, anchor, lines in measured:
        assert any(line.pv and line.pv[0] == anchor for line in lines)  # capa her zaman olculur
        pick = play.styled_choice(board, anchor, lines, weights, 1)
        assert pick["anchor_uci"] == anchor.uci() and pick["drift_wp"] is not None
        assert abs(pick["drift_wp"]) <= style.DEFAULT_MARGIN_WP + 1e-6
        # Capa olculmemisse tarz devre disi: capa oynanir.
        unmeasured = [line for line in lines if not line.pv or line.pv[0] != anchor]
        assert play.styled_choice(board, anchor, unmeasured, weights, 1)["uci"] == anchor.uci()


def test_book_moves_follow_style_deterministically():
    from web.routes import play
    board = chess.Board()
    board.push_uci("e2e4")
    live = {"id": 3, "mode": "free", "adversary_id": "G0008", "engine_elo": 1500, "movetime_ms": 60}
    info = {}
    first = play.engine_reply(board, live, info=info)
    assert first[1] == "book" and info["style"]["book"] is True
    assert play.engine_reply(board, live) == first
    # Acilis antrenmaninda motor hedef hatta is birligi yapar; dusman tarzi karismaz.
    training = {**live, "mode": "opening", "goal_uci": "e2e4 c7c5"}
    assert play.engine_reply(board, training) == (chess.Move.from_uci("c7c5"), "target")


def test_version_4_database_upgrades_to_5(tmp_path):
    path = tmp_path / "v4.db"
    conn = sqlite3.connect(path)
    conn.executescript(pdb.BASE_SCHEMA)
    for version, columns in pdb.MIGRATIONS:
        if version > 4:
            continue
        for table, column, definition in columns:
            existing = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
            if column not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    conn.execute("INSERT INTO meta(key, value) VALUES ('schema_version', '4')")
    conn.execute("INSERT INTO players(name, created_at, slug) VALUES ('Eski', '2026-01-01', 'eski')")
    conn.execute("INSERT INTO live_games(player_id, created_at, user_color, moves_uci, overtime_ply) "
                 "VALUES (1, '2026-01-01', 'white', 'e2e4', 3)")
    conn.commit()
    conn.close()
    upgraded = pdb.Database(str(path))
    try:
        assert upgraded.get_meta("schema_version") == str(pdb.SCHEMA_VERSION)
        live = upgraded.get_live_game(1)
        assert live["overtime_ply"] == 3 and live["adversary_id"] is None and live["style_balance"] == 0
    finally:
        upgraded.close()

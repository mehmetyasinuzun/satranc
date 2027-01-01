"""Sefer: bolge turetme, eksik tasli baslangic, puan defteri ve gorev dongusu (gercek Stockfish).

Calistirma:  .venv/bin/python -m pytest tests/test_campaign.py -q
"""
import sqlite3
import time

import chess
import pytest
from fastapi.testclient import TestClient

from core import adversary, engine
from profiling import db as pdb
from training import campaign

H = {"X-Satranc": "1"}
needs_engine = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")


# ---------------------------------------------------------------- model (motorsuz)


def test_regions_derived_from_roster():
    """Eski ekranlar icin ulke gorunumu: her grup tam bir bolgeye yerlesik, us bolgesi ilk."""
    regions = campaign.regions()
    assert regions[0]["code"] == "TR" and regions[0]["kind"] == "start"
    side = [r for r in regions if r["kind"] == "unattributed"]
    assert len(side) == 1 and side[0]["name"] == "Atfedilmemiş" and side[-1] is regions[-1]
    assert all(m["attribution"].startswith("Atıf yok") for m in side[0]["missions"])
    groups = [g for g in adversary.all_groups() if g["kind"] == adversary.KIND_ATTACK]
    placed = [gid for r in regions for gid in r["groups"]]
    assert sorted(placed) == sorted(g["id"] for g in groups)  # her grup tam bir bolgeye yerlesik
    home_of = {gid: r["key"] for r in regions for gid in r["groups"]}
    for region in regions:
        countries = {g["country"] for g in groups if g["id"] in region["groups"]}
        assert countries == {region["code"]}
        assert all(m["home_region"] == home_of[m["adversary"]] for m in region["missions"])
        if region["kind"] != "start":
            assert {m["adversary"] for m in region["missions"]} == set(region["groups"]) and not region["visitors"]


def _run(keys):
    regions = [campaign.mission(k)["region"] for k in keys]
    best = run = 1 if regions else 0
    for a, b in zip(regions, regions[1:]):
        run = run + 1 if a == b else 1
        best = max(best, run)
    return best


def test_chapters_follow_the_sourced_timeline():
    chapters = campaign.chapters()
    story = campaign.story()
    assert chapters[0]["key"] == "us" and chapters[0]["number"] == 0 and len(chapters) == len(story["chapters"]) + 1
    periods = [c["period"] for c in chapters[1:]]
    assert periods == sorted(periods, key=lambda p: p["from"]) and all(p["from"] <= p["to"] for p in periods)
    groups = [g for g in adversary.all_groups() if g["kind"] == adversary.KIND_ATTACK]
    non_home = [m for m in campaign.missions_by_key().values() if m["chapter"] != "us"]
    # Her grup (us ulkesininki haric) us disinda tam bir gorevde; us ulkesininki tatbikatta.
    assert sorted(m["adversary"] for m in non_home) == sorted(g["id"] for g in groups if g["country"] != "TR")
    for ch in chapters[1:]:
        assert 3 <= len(ch["main"]) <= 6, ch["key"]
        assert _run(ch["main"]) == 1  # ana hatta ayni ulke arka arkaya gelmez
        assert ch["groups"] and ch["regions"] and ch["lesson"]["title"] and ch["briefing"]
        for key in ch["main"] + ch["optional"] + ch["cases"]:
            m = campaign.mission(key)
            year = m["timeline"]["year"]
            clamp = max(periods[0]["from"], min(periods[-1]["to"], year))
            assert ch["period"]["from"] <= clamp <= ch["period"]["to"], (key, year)
            assert m["timeline"]["basis"] in ("active_since", "campaign", "first_report")
            assert m["timeline"]["source"]["url"].startswith("http")
        assert all(campaign.mission(k)["line"] == "case" and campaign.mission(k)["region"] == "atfedilmemis"
                   for k in ch["cases"])
        assert all(campaign.mission(k)["region"] != "atfedilmemis" for k in ch["main"] + ch["optional"])
        main = [campaign.mission(k) for k in ch["main"]]
        assert main[-1]["final"] and main[-1]["kind"] == "saldiri" and main[-1]["title"].startswith("Bölüm operasyonu")
    # Buyuk bolgeler duvar degil: bir bolumun ana hattinda bir ulkeden en fazla iki gorev.
    for ch in chapters[1:]:
        counts = {}
        for k in ch["main"]:
            counts[campaign.mission(k)["region"]] = counts.get(campaign.mission(k)["region"], 0) + 1
        assert max(counts.values()) <= 2
    main_elos = [campaign.mission(k)["elo"] for ch in chapters for k in ch["main"]]
    assert main_elos == sorted(main_elos) and main_elos[0] == 900 and main_elos[-1] == 2400
    assert len(campaign.missions_by_key()) == len(groups) + len(chapters[0]["main"]) - 1


def test_fiction_and_facts_are_separate():
    for m in campaign.missions_by_key().values():
        sc = m["scenario"]
        assert sc["fiction"] is True and "SENARYO" in sc["label"] and "kurgu" in sc["disclaimer"]
        assert m["adversary_name"] not in sc["text"] or m["exercise"]  # kurgu gercek gruba eylem yuklemez
        assert "benzetme" in sc["analogy"].lower()
    for gid in ("G0007", "G0006", "G0017", "G1041"):
        note = campaign.intel_note(gid)
        record = adversary.get(gid)
        assert 1 <= len(note["facts"]) <= 3
        assert bool(note["techniques"]) == bool(record["techniques"])  # teknigi kayitli olmayan grup icin uydurma yok
        for fact in note["facts"]:
            assert fact["sources"] and all(s["url"].startswith("http") for s in fact["sources"])
            if fact.get("quote"):
                sentences = {t["sentence"] for t in record["extracted"]["targets"]}
                since = record["extracted"]["active_since"]
                assert fact["quote"] in sentences | ({since["sentence"]} if since else set())
        for t in note["techniques"]:
            assert t["id"] in record["techniques"] or t["id"].split(".")[0] in {x.split(".")[0] for x in record["techniques"]}
    for ch in campaign.chapters()[1:]:
        for fact in campaign.chapter_facts(ch):
            assert fact["text"] and fact["sources"]


def test_home_base_defends_against_groups_that_targeted_turkiye():
    home = campaign.regions()[0]
    own = [g["id"] for g in adversary.all_groups() if g["country"] == "TR"]
    assert home["groups"] == sorted(own)
    exercises = [m for m in home["missions"] if m["kind"] == "tatbikat"]
    assert [m["adversary"] for m in exercises] == own and home["missions"][0]["kind"] == "tatbikat"
    for m in exercises:
        assert m["exercise"] and m["placed"] and "tatbikat" in m["brief"].lower() and m["title"].startswith("Tatbikat")
        assert m["handicap"]["deficit"] == 0 and m["user_color"] == "white" and m["attribution"].startswith("Atıf: Türkiye")
    defences = [m for m in home["missions"] if m["kind"] != "tatbikat"]
    assert len(defences) >= campaign.config()["min_ladder"] and all(m["kind"] == "savunma" for m in defences)
    assert defences[-1]["final"] and defences[-1]["title"].startswith("Üs savunması")
    for m in defences:
        # Kaynakli hedef: grubun kaydinda Turkiye hedef olarak geciyor; brifing cumleyi alintiliyor.
        record = adversary.get(m["adversary"])
        sentences = [t["sentence"] for t in record["extracted"]["targets"] if t.get("value") == "TR"]
        assert m["evidence"]["sentence"] in sentences and m["evidence"]["sentence"] in m["brief"]
        assert not m["placed"] and m["home_region"] != "tr" and record["country"] != "TR"
        # Ayni grup kendi bolgesinde ayrica bir gorev olarak durur.
        own_region = next(r for r in campaign.regions() if r["key"] == m["home_region"])
        assert m["adversary"] in own_region["groups"]
        assert any(x["adversary"] == m["adversary"] for x in own_region["missions"])
    assert sorted(home["visitors"]) == sorted({m["adversary"] for m in defences})


def test_mission_definitions_are_playable():
    for m in campaign.missions_by_key().values():
        board = chess.Board(m["start_fen"])
        assert board.is_valid() and not board.is_game_over()
        assert m["user_color"] == ("black" if m["kind"] == "savunma" else "white")
        assert m["handicap"]["side"] == {"saldiri": "enemy", "savunma": "user", "tatbikat": None}[m["kind"]]
        low = 0 if m["kind"] == "tatbikat" else 1
        assert low <= m["handicap"]["deficit"] <= campaign.config()["max_handicap"]
        for removed in m["handicap"]["removed"]:
            assert board.piece_at(chess.parse_square(removed["square"])) is None
        assert m["time_control"]["base_sec"] > 0 and m["reward"] > 0
        assert m["title"] and "düşman" in m["brief"].replace("D", "d")


def test_handicap_positions():
    a = campaign.build_position("black", ["N", "P"], seed="x")
    b = campaign.build_position("black", ["N", "P"], seed="x")
    assert a == b  # deterministik
    board = chess.Board(a["fen"])
    assert board.is_valid() and [r["piece"] for r in a["removed"]] == ["N", "P"]
    seeds = {campaign.build_position("white", ["P"], seed=s)["removed"][0]["square"] for s in range(12)}
    assert len(seeds) > 1 and "f2" not in seeds  # f piyonu ilk tercih degil

    rook = campaign.build_position("black", squares=["h8"])
    assert chess.Board(rook["fen"]).castling_rights == chess.Board(rook["fen"]).clean_castling_rights()
    assert rook["fen"].split()[2] == "KQq"
    assert campaign.build_position("white", squares=["a1"])["fen"].split()[2] == "Kkq"
    assert campaign.build_position("white", squares=["h1"])["fen"].split()[2] == "Qkq"
    with pytest.raises(ValueError):  # iki kale: 10 piyon degeri, baslamadan karar
        campaign.build_position("white", squares=["a1", "h1"])

    for bad in (dict(pieces=["K"]), dict(squares=["e8"]), dict(pieces=["Q"]), dict(pieces=["R", "N"]),
                dict(squares=["e4"]), dict(squares=["e2"]), dict(pieces=["X"])):
        with pytest.raises(ValueError):
            campaign.build_position("black", **bad)
    with pytest.raises(ValueError):
        campaign.build_position("mavi", ["P"])

    restored, back = campaign.restored_position(a["removed"])
    assert back["piece"] == "N" and [r["piece"] for r in restored["removed"]] == ["P"]


# ---------------------------------------------------------------- API


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "campaign.db"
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


def _move(client, ph, lid, state):
    """Siradaki yasal hamleyi oynar; tahmin sorusu gelirse gecer."""
    uci = next(iter(chess.Board(state["board"]["fen"]).legal_moves)).uci()
    r = client.post(f"/api/play/{lid}/move", json={"uci": uci}, headers=ph)
    assert r.status_code == 200, r.text
    st = r.json()
    if (st.get("mission") or {}).get("forecast_pending"):
        st = client.post(f"/api/play/{lid}/forecast", json={"skip": True}, headers=ph).json()
    return st


def _engine_out_of_time(database, lid, state):
    key = "white_ms" if state["user_color"] == "black" else "black_ms"
    database.update_live_game(lid, **{key: 0})  # kitap hamlesi ~0 ms surse de sure biter


def _win(client, ph, database, key):
    """Gorevi dusmanin suresini bitirerek kazanir (ilk hamleden sonra motor sureden duser)."""
    game = client.post(f"/api/campaign/missions/{key}/start", headers=ph).json()
    lid = game["live_id"]
    _engine_out_of_time(database, lid, game)
    won = _move(client, ph, lid, game)
    assert won["engine_flagged"] is True and won["campaign"]["result"]["outcome"] == "win", won.get("campaign")
    return lid


@needs_engine
def test_full_mission_cycle(client, database):
    ph, pid = _profile(client, "Sefer Analisti")
    st = client.get("/api/campaign", headers=ph).json()
    assert st["balance"] == 20 and st["current"] == "tr-01-g1041"
    assert st["ledger"][0]["kind"] == "start" and st["regions"][0]["status"] == "open"
    first = st["regions"][0]["missions"][0]
    assert first["status"] == "available" and first["engine_elo"] == first["elo"] == 900 and first["exercise"]
    second = st["regions"][0]["missions"][1]
    assert second["status"] == "locked" and first["title"] in second["requirement"]
    assert st["regions"][1]["status"] == "locked" and "Türkiye" in st["regions"][1]["requirement"]
    assert next(r for r in st["regions"] if r["key"] == "atfedilmemis")["status"] == "locked"

    locked = client.post(f"/api/campaign/missions/{second['key']}/start", headers=ph)
    assert locked.status_code == 409
    assert client.post("/api/campaign/missions/yok-01/start", headers=ph).status_code == 404

    # 1. deneme: kayip (terk). Puan duser, gorev acik kalir, motor zayiflar.
    game = client.post(f"/api/campaign/missions/{first['key']}/start", json={}, headers=ph).json()
    lid = game["live_id"]
    assert game["mode"] == "mission" and game["user_color"] == "white" and game["adversary"]["id"] == "G1041"
    assert game["clocks"]["base_ms"] == 600_000 and game["uci"] == []
    assert game["campaign"]["mission"] == first["key"] and game["campaign"]["kind"] == "tatbikat"
    assert chess.Board(game["fens"][0]).board_fen() == chess.Board().board_fen()
    again = client.post(f"/api/campaign/missions/{first['key']}/start", headers=ph).json()
    assert again["resumed"] is True and again["live_id"] == lid
    game = _move(client, ph, lid, game)
    assert client.post(f"/api/play/{lid}/takeback", headers=ph).status_code == 409
    assert client.post(f"/api/play/{lid}/hint", headers=ph).status_code == 409
    assert client.post(f"/api/play/{lid}/plan", headers=ph).status_code == 409
    lost = client.post(f"/api/play/{lid}/resign", headers=ph).json()
    assert lost["campaign"]["result"]["outcome"] == "loss"
    result = client.get(f"/api/campaign/result/{lid}", headers=ph).json()
    assert result["result"]["outcome"] == "loss" and result["result"]["delta"] == -3
    assert [p["kind"] for p in result["points"] if p["kind"] == "mission"] == ["mission"]
    balance = result["balance"]
    st = client.get("/api/campaign", headers=ph).json()
    first = st["regions"][0]["missions"][0]
    assert first["status"] == "available" and first["losses"] == 1 and first["engine_elo"] == 825

    # 2. deneme: dusmanin suresi biter, gorev kazanilir; sonraki gorev acilir.
    lid = _win(client, ph, database, first["key"])
    result = client.get(f"/api/campaign/result/{lid}", headers=ph).json()
    assert result["result"]["delta"] == 15 and result["balance"] == balance + 15
    assert {"type": "mission", "key": second["key"], "title": second["title"], "line": "main"} in result["result"]["unlocked"]
    debrief = result["result"]["debrief"]
    assert debrief["lines"][0]["kind"] == "outcome" and any(line["analogy"] for line in debrief["lines"])
    assert "benzetme" in debrief["note"].lower()
    assert result["summary"] is not None and result["mission"]["key"] == first["key"]
    st = client.get("/api/campaign", headers=ph).json()
    assert [m["status"] for m in st["regions"][0]["missions"]] == ["won", "available", "locked", "locked", "locked"]
    assert st["current"] == second["key"]
    # Ev savunmasi: oyuncu siyah, eksik piyonla, ilk hamle dusmanin.
    game = client.post(f"/api/campaign/missions/{second['key']}/start", headers=ph).json()
    assert game["user_color"] == "black" and len(game["uci"]) == 1 and game["campaign"]["kind"] == "savunma"
    client.post(f"/api/play/{game['live_id']}/resign", headers=ph)
    # Kazanilan gorev tekrar oynanabilir; tekrar zafer yalnizca %25 oder.
    rlid = _win(client, ph, database, first["key"])
    assert client.get(f"/api/campaign/result/{rlid}", headers=ph).json()["result"]["delta"] == 4
    # Sonuc bir kez kaydedilir.
    assert campaign.sync(database, pid) == []


@needs_engine
def test_purchases_take_effect_and_balance_never_negative(client, database):
    ph, pid = _profile(client, "Sefer Tüccarı")
    _win(client, ph, database, "tr-01-g1041")
    key = campaign.regions()[0]["missions"][1]["key"]  # ilk ev savunmasi (eksik piyon)
    balance = client.get("/api/campaign", headers=ph).json()["balance"]
    # Eksik tasi geri almak: baslangic konumu tam olur, 6 puan.
    game = client.post(f"/api/campaign/missions/{key}/start", json={"restore": True}, headers=ph).json()
    lid = game["live_id"]
    assert game["mission_start"]["restored"] is True and game["mission_start"]["removed"] == []
    assert chess.Board(game["fens"][0]).board_fen() == chess.Board().board_fen()
    assert game["campaign"]["restored"] is True and game["campaign"]["balance"] == balance - 6
    balance -= 6

    # Ipucu: 8 puan, motorun onerisi gelir ve ipucu sayilir.
    bought = client.post("/api/campaign/purchase", json={"item": "hint", "live_id": lid}, headers=ph).json()
    assert bought["balance"] == balance - 8 and bought["effect"]["uci"]
    balance -= 8
    assert chess.Move.from_uci(bought["effect"]["uci"]) in chess.Board(game["board"]["fen"]).legal_moves
    assert client.get(f"/api/play/{lid}", headers=ph).json()["hints_used"] == 1

    # Ek sure: oyuncunun saatine +60 sn, 5 puan; en fazla uc kez.
    for left in (2, 1, 0):
        before = database.get_live_game(lid)["black_ms"]
        bought = client.post("/api/campaign/purchase", json={"item": "time", "live_id": lid}, headers=ph).json()
        balance -= 5
        assert bought["balance"] == balance and database.get_live_game(lid)["black_ms"] == before + 60_000
        assert bought["state"]["campaign"]["time_purchases_left"] == left
    assert client.post("/api/campaign/purchase", json={"item": "time", "live_id": lid}, headers=ph).status_code == 409

    # Bakiyeyi harcayip yetmeyen satin almayi dene: reddedilir, bakiye degismez.
    # Ayni konumda ikinci ipucu yeniden odetilmez (sayfa yenilendi).
    again = client.post("/api/campaign/purchase", json={"item": "hint", "live_id": lid}, headers=ph).json()
    assert again["balance"] == balance and again["ledger"] is None and again["effect"]["uci"]
    campaign.post(database, pid, -(balance - 3), "test: bakiye 3", "test")
    balance = 3
    poor = client.post("/api/campaign/purchase", json={"item": "plan", "live_id": lid}, headers=ph)
    assert poor.status_code == 402 and "puanın yetmiyor" in poor.json()["detail"]
    assert client.get("/api/campaign", headers=ph).json()["balance"] == balance
    # Kayip cezasi bakiyeyi sifirin altina indirmez.
    campaign.post(database, pid, -balance + 1, "test: bakiye 1", "test")
    client.post(f"/api/play/{lid}/resign", headers=ph)
    result = client.get(f"/api/campaign/result/{lid}", headers=ph).json()
    assert result["balance"] == 0 and result["result"]["delta"] == -1
    restore = client.post(f"/api/campaign/missions/{key}/start", json={"restore": True}, headers=ph)
    assert restore.status_code == 402
    for _ in range(3):
        campaign.post(database, pid, -5, "test cezasi", "test")
    rows = campaign.ledger(database, pid, 500)
    assert all(r["balance"] >= 0 for r in rows) and rows[0]["balance"] == 0
    with pytest.raises(campaign.InsufficientPoints):
        campaign.post(database, pid, -1, "satin alma", "hint", purchase=True)
    with pytest.raises(sqlite3.IntegrityError):  # sema da eksi bakiyeyi kabul etmez
        database.execute("INSERT INTO campaign_ledger(player_id, created_at, delta, balance, reason, kind) "
                         "VALUES (?, 'x', -1, -1, 'x', 'x')", (pid,))
    # Tatbikatta geri alinacak oyuncu tasi yok.
    exercise = client.post("/api/campaign/missions/tr-01-g1041/start", json={"restore": True}, headers=ph)
    assert exercise.status_code == 400


def test_forecast_points_and_case_seam(database):
    pid = database.create_player("Tahminci")
    live = {"id": 999, "player_id": pid, "campaign_mission": "tr-01-g1041"}
    assert campaign.forecast_points(database, live, {"grade": "exact", "kind": "move"})["delta"] == 3
    assert campaign.forecast_points(database, live, {"grade": "candidate"})["delta"] == 1
    assert campaign.forecast_points(database, live, {"grade": "miss"})["delta"] == -2
    assert campaign.forecast_points(database, live, {"grade": "skip"}) is None
    assert campaign.forecast_points(database, {**live, "campaign_mission": None}, {"grade": "exact"}) is None
    assert campaign.balance(database, pid) == 22
    # Vaka puani -> istihbarat: 100 -> 2, 150 -> 3, 300 -> 6; yanlis -25 -> -1, -50 -> -2.
    assert [campaign.case_intel(p) for p in (100, 150, 200, 300, -25, -38, -50, 0)] == [2, 3, 4, 6, -1, -2, -2, 0]
    assert campaign.award_case_answer(database, pid, 150, "Vaka: doğru")["delta"] == 3
    assert campaign.award_case_answer(database, pid, -38, "Vaka: yanlış")["balance"] == 23
    assert campaign.award_case_answer(database, pid, 0, "Vaka: notr") is None


@needs_engine
def test_timeout_records_official_result_then_continue(client, database):
    ph, _ = _profile(client, "Sefer Uzatma")
    game = client.post("/api/campaign/missions/tr-01-g1041/start", headers=ph).json()
    lid = game["live_id"]
    database.update_live_game(lid, turn_started=str(int(time.time() * 1000) - 20 * 60 * 1000))
    st = client.post(f"/api/play/{lid}/flag", headers=ph).json()
    assert st["termination"] == "Süre bitti" and st["can_continue"] is True
    assert st["campaign"]["result"]["outcome"] == "loss"
    st = client.post(f"/api/play/{lid}/continue", headers=ph).json()
    assert st["status"] == "active" and st["overtime"] is True
    st = _move(client, ph, lid, st)
    client.post(f"/api/play/{lid}/resign", headers=ph)
    result = client.get(f"/api/campaign/result/{lid}", headers=ph).json()
    assert result["result"]["outcome"] == "loss" and result["result"]["termination"] == "Süre bitti"
    assert [p["kind"] for p in result["points"]] == ["mission"]


@needs_engine
def test_ordinary_game_unchanged(client):
    ph, _ = _profile(client, "Sıradan Oyuncu")
    st = client.post("/api/play/new", json={"color": "white", "elo": 1320, "movetime_ms": 50}, headers=ph).json()
    assert "campaign" not in st and st["assisted"] is False
    assert client.post(f"/api/play/{st['live_id']}/hint", headers=ph).status_code == 200
    assert client.post("/api/campaign/purchase", json={"item": "hint", "live_id": st["live_id"]},
                       headers=ph).status_code == 400
    assert client.get(f"/api/campaign/result/{st['live_id']}", headers=ph).status_code == 400
    client.delete(f"/api/play/{st['live_id']}", headers=ph)


def test_version_5_database_opens_under_current_schema(tmp_path):
    path = tmp_path / "v5.db"
    conn = sqlite3.connect(path)
    conn.executescript(pdb.BASE_SCHEMA.split("CREATE TABLE IF NOT EXISTS campaign_progress")[0])
    for version, columns in pdb.MIGRATIONS:
        if version > 5:
            continue
        for table, column, definition in columns:
            existing = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
            if column not in existing:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    conn.execute("INSERT INTO meta(key, value) VALUES ('schema_version', '5')")
    conn.execute("INSERT INTO players(name, created_at, slug) VALUES ('Eski', '2026-01-01', 'eski')")
    conn.execute("INSERT INTO live_games(player_id, created_at, user_color, moves_uci, adversary_id) "
                 "VALUES (1, '2026-01-01', 'white', 'e2e4', 'G0007')")
    conn.commit()
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "campaign_ledger" not in tables
    conn.close()
    upgraded = pdb.Database(str(path))
    try:
        assert upgraded.get_meta("schema_version") == str(pdb.SCHEMA_VERSION)
        live = upgraded.get_live_game(1)
        assert live["adversary_id"] == "G0007" and live["moves_uci"] == "e2e4" and live["campaign_mission"] is None
        tables = {r["name"] for r in upgraded.query("SELECT name FROM sqlite_master WHERE type='table'")}
        assert {"campaign_ledger", "campaign_progress", "campaign_results",
                "case_cards", "case_issued", "case_results"} <= tables
        assert live["alarm"] is None and live["alarms"] == []
        assert campaign.balance(upgraded, 1) == 20
    finally:
        upgraded.close()

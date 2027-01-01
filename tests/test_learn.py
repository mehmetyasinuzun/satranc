"""Ogrenme hikayesi: veri butunlugu, notlama, aralikli tekrar, karakter ve uclar.

Calistirma:  .venv/bin/python -m pytest tests/test_learn.py -q
"""
import json
import re

import pytest
from fastapi.testclient import TestClient

from core import adversary
from profiling import db as pdb
from training import academy, campaign
from web.routes import learn

H = {"X-Satranc": "1"}
CARDS = [(c["key"], card) for c in academy.story()["chapters"] for card in c["cards"]]
TYPES = {"choice", "tf", "sort", "order", "spot", "match", "build"}


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    database = pdb.Database(str(tmp_path_factory.mktemp("db") / "learn.db"))
    pdb.set_db(database)
    yield database
    pdb.set_db(None)


@pytest.fixture(scope="module")
def client(database):
    from web.app import app
    with TestClient(app) as c:
        yield c


def profile(client, name):
    row = client.post("/api/profiles", json={"name": name, "rating_estimate": 1200}, headers=H).json()["profile"]
    return {**H, "X-Profile-Id": str(row["id"])}, row["id"]


def right_answer(card_id, seen=0):
    ask = academy._ask(card_id, seen)
    kind = ask["type"]
    if kind == "choice":
        return next(i for i, o in enumerate(ask["options"]) if o["ok"])
    if kind == "tf":
        return ask["ok"]
    if kind == "sort":
        return {i: item["b"] for i, item in enumerate(ask["items"])}
    if kind == "order":
        return list(range(len(ask["items"])))
    if kind == "spot":
        return [i for i, line in enumerate(ask["lines"]) if line["bad"]]
    if kind == "match":
        return {i: i for i in range(len(ask["pairs"]))}
    return list(range(len(ask["need"])))


# ---------------------------------------------------------------- veri


@pytest.mark.parametrize("key,card", CARDS, ids=[c["id"] for _, c in CARDS])
def test_card_is_short_sourced_and_answerable(key, card):
    assert len(card["text"].split()) <= 48, "kart 15-20 saniyede okunmali"
    assert card["lens"] in ("temel", "kirmizi", "mavi", "istihbarat")
    ask = card["ask"]
    assert ask["type"] in TYPES and ask["q"]
    if ask["type"] == "choice":
        assert sum(o["ok"] for o in ask["options"]) == 1 and all(o["why"] for o in ask["options"])
    if ask["type"] == "sort":
        assert {i["b"] for i in ask["items"]} <= set(range(len(ask["buckets"])))
    if ask["type"] == "spot":
        assert any(x["bad"] for x in ask["lines"]) and any(not x["bad"] for x in ask["lines"])
    if ask["type"] == "match":
        rights = [p["b"] for p in ask["pairs"]]
        assert len(set(rights)) == len(rights)
    for tid in card.get("ttp", []):
        assert adversary.technique_info(tid), tid
    for ref in card.get("src", []):
        assert academy.story()["sources"][ref]["url"].startswith("https://")
    for name in card.get("tool", []):
        assert academy.tool(name)
    assert academy.grade(card["id"], right_answer(card["id"]))["correct"] is True


def test_ids_are_unique_and_scenes_complete():
    ids = [c["id"] for _, c in CARDS]
    assert len(ids) == len(set(ids)) >= 160
    acts = [a["key"] for a in academy.story()["acts"]]
    order = [acts.index(c["act"]) for c in academy.story()["chapters"]]
    assert order == sorted(order) and set(order) == set(range(len(acts)))
    for item in academy.story()["chapters"]:
        assert 6 <= len(item["cards"]) <= 9
        options = item["decision"]["options"]
        assert [o["hat"] for o in options] == list(academy.HATS)
        for o in options:
            assert o["out"] and o["attacker"] and o["defence"] and set(o["effect"]) == {"itibar", "para", "iz"}
            assert adversary.technique_info(o["ttp"]), o["ttp"]
        if item["group"]:
            assert adversary.get(item["group"]), item["group"]


def test_tools_are_described_not_weaponised():
    jobs = {j["id"] for j in academy.tools()["jobs"]}
    for tool in academy.tools()["tools"]:
        assert tool["job"] in jobs and tool["what"] and tool["why"] and tool["trace"]
        if tool.get("ttp"):
            assert adversary.technique_info(tool["ttp"]), tool["id"]
    # Saldiri tarafinda ne, neden ve iz anlatilir; calistirilacak komut satiri verilmez.
    text = json.dumps([academy.story()["chapters"], academy.tools()], ensure_ascii=False)
    assert not re.search(r"sekurlsa|lsadump|msfconsole|msfvenom|Invoke-\w+|nmap\s+-|hashcat\s+-|rclone\s+(copy|sync)\s", text)


def test_fiction_uses_reserved_names_and_addresses():
    text = json.dumps(academy.story()["chapters"], ensure_ascii=False)
    for ip in set(re.findall(r"\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b", text)) - {"8.8.8.8"}:
        assert ip.startswith(("203.0.113.", "198.51.100.", "192.0.2.")), ip


def test_public_card_never_contains_the_answer():
    for _, card in CARDS:
        ask = academy.public_card(card["id"])["ask"]
        raw = json.dumps(ask, ensure_ascii=False)
        assert '"ok"' not in raw and '"bad"' not in raw and '"why"' not in raw and '"b":' not in raw


# ---------------------------------------------------------------- notlama ve akis


def test_wrong_answers_explain_and_bad_shapes_are_rejected():
    out = academy.grade("dns", 1)
    assert out["correct"] is False and "Adres öğrenilmeden" in out["why"]
    for card, bad in (("dns", 99), ("dns", "x"), ("ip", "evet"), ("port", [1]), ("log", {"a": 1}), ("dusunmek", "1")):
        with pytest.raises(ValueError):
            academy.grade(card, bad)
    assert academy.grade("log", [1])["correct"] is False


def test_spacing_grows_and_mistakes_come_back_soon():
    now, row, gaps = 1_000_000.0, None, []
    for _ in range(4):
        row = academy.advance(row, True, now)
        gaps.append(row["interval_days"])
        now = row["due_at"]
    assert gaps == sorted(gaps) and gaps[0] == 1.0 and gaps[-1] > 5
    row = academy.advance(row, False, now)
    assert row["due_at"] - now < 3600 and row["lapses"] == 1


def test_flow_mixes_old_with_new():
    now = 1_000_000.0
    rows = {"ip": {"seen": 1, "due_at": now - 1, "interval_days": 1}, "dns": {"seen": 1, "due_at": now + 9e5}}
    assert academy.next_item(rows, [], now, new_today=2, reviews_today=0)["card"] == "ip"
    fresh = academy.next_item(rows, [], now, new_today=0, reviews_today=0)
    assert fresh["kind"] == "new" and fresh["card"] == "url"
    assert academy.next_item({}, [], now, mode="tekrar") == {"kind": "rest"}


def test_character_paths_reach_different_endings():
    keys = [c["key"] for c in academy.story()["chapters"]]
    full = {card["id"]: {"seen": 1} for _, card in CARDS}

    def play(hats, rows=full):
        choices = [{"chapter": k, "hat": h} for k, h in zip(keys, hats, strict=True)]
        state = academy.character(choices, rows)
        return academy.ending(choices, state)["key"], state

    n = len(keys)
    assert play(["beyaz"] * n)[0] == "lider"
    assert play(["beyaz"] * n, rows={})[0] == "kor", "siyahın yöntemini bilmeyen beyaz eksik kalır"
    assert play(["gri"] * n)[0] == "golge"
    assert play(["siyah"] * n)[0] == "yakalandi"
    assert play(["siyah"] * 3 + ["beyaz"] * (n - 3))[0] == "donen"
    assert academy.ending([{"chapter": keys[0], "hat": "beyaz"}], academy.character([], {})) is None
    state = academy.character([{"chapter": k, "hat": "siyah"} for k in keys[:4]], {})
    assert state["iz"] >= academy.HEAT_LIMIT and academy.inquiry_open([], state)


# ---------------------------------------------------------------- uclar


def test_first_chapter_end_to_end(client, database):
    ph, pid = profile(client, "Sıfırdan")
    start = client.get("/api/learn", headers=ph).json()
    assert start["learned"] == 0 and start["current"] == "ilk-gun" and start["character"]["hat"] is None
    first = client.get("/api/learn/next", headers=ph).json()
    assert first["kind"] == "new" and first["opening"] and first["card"]["text"]
    while first["kind"] == "new":
        r = client.post("/api/learn/answer", json={"card": first["card"]["id"], "answer": right_answer(first["card"]["id"])},
                        headers=ph).json()
        assert r["correct"] and r["next_in"] == "yarın" and not r["practice"]
        first = client.get("/api/learn/next", headers=ph).json()
    assert first["kind"] == "drill" and first["drill"]["key"] == "ilk-gun"
    client.post("/api/learn/drills/ilk-gun/skip", headers=ph)
    first = client.get("/api/learn/next", headers=ph).json()
    assert first["kind"] == "decision" and {o["hat"] for o in first["decision"]["options"]} == set(academy.HATS)
    before = campaign.balance(database, pid)
    done = client.post("/api/learn/decide", json={"chapter": "ilk-gun", "hat": "beyaz"}, headers=ph).json()
    assert done["reward"]["delta"] == learn.CHAPTER_REWARD and campaign.balance(database, pid) == before + learn.CHAPTER_REWARD
    assert done["character"]["itibar"] == 60 and len(done["others"]) == 2
    assert client.post("/api/learn/decide", json={"chapter": "ilk-gun", "hat": "siyah"}, headers=ph).status_code == 409
    notes = client.get("/api/learn/notes", headers=ph).json()["chapters"]
    assert len(notes) == 1 and len(notes[0]["cards"]) == notes[0]["total"]
    # Kararlar sifirlaninca kartlar kalir, odul yinelenmez.
    again = client.post("/api/learn/restart", headers=ph).json()
    assert again["learned"] == notes[0]["total"] and again["chapters"][0]["hat"] is None
    assert client.post("/api/learn/decide", json={"chapter": "ilk-gun", "hat": "gri"}, headers=ph).json()["reward"] is None


def test_review_hides_text_until_answered_and_early_practice_keeps_schedule(client, database):
    ph, pid = profile(client, "Tekrarcı")
    client.post("/api/learn/answer", json={"card": "nmap", "answer": right_answer("nmap")}, headers=ph)
    due = database.query_one("SELECT due_at FROM learn_cards WHERE player_id = ? AND card_id = 'nmap'", (pid,))["due_at"]
    early = client.post("/api/learn/answer", json={"card": "nmap", "answer": right_answer("nmap")}, headers=ph).json()
    assert early["practice"] is True
    row = database.query_one("SELECT * FROM learn_cards WHERE player_id = ? AND card_id = 'nmap'", (pid,))
    assert row["due_at"] == due and row["seen"] == 1
    assert client.get("/api/learn/next?mode=tekrar", headers=ph).json()["kind"] == "rest"
    database.execute("UPDATE learn_cards SET due_at = 1 WHERE player_id = ? AND card_id = 'nmap'", (pid,))
    item = client.get("/api/learn/next?mode=tekrar", headers=ph).json()
    assert item["kind"] == "review" and item["card"]["text"] is None
    back = client.post("/api/learn/answer", json={"card": "nmap", "answer": right_answer("nmap")}, headers=ph).json()
    assert back["text"] and back["sources"]
    # Alet sorusu, kart ogrenildikten sonra siraya girer.
    database.execute("UPDATE learn_cards SET due_at = 2 WHERE player_id = ? AND card_id = 'alet:nmap'", (pid,))
    tool = client.get("/api/learn/next?mode=tekrar", headers=ph).json()["card"]
    assert tool["id"] == "alet:nmap" and len(tool["ask"]["options"]) == 4
    done = client.post("/api/learn/answer", json={"card": "alet:nmap", "answer": 0}, headers=ph).json()
    assert done["correct"] and done["tool"]["name"] == "Nmap" and done["tool"]["technique"]["id"] == "T1046"


def test_inquiry_appears_when_too_much_trace(client):
    ph, _ = profile(client, "İz Bırakan")
    for key in [c["key"] for c in academy.story()["chapters"]][:4]:
        last = client.post("/api/learn/decide", json={"chapter": key, "hat": "siyah"}, headers=ph).json()
    assert last["inquiry"] is True
    item = client.get("/api/learn/next", headers=ph).json()
    assert item["kind"] == "decision" and item["chapter"]["key"] == academy.INQUIRY
    out = client.post("/api/learn/decide", json={"chapter": academy.INQUIRY, "hat": "beyaz"}, headers=ph).json()
    assert out["character"]["para"] == 0 and out["inquiry"] is False
    assert client.post("/api/learn/decide", json={"chapter": "yok", "hat": "beyaz"}, headers=ph).status_code == 404


def test_cabinet_and_input_validation(client):
    ph, _ = profile(client, "Alet Meraklısı")
    data = client.get("/api/learn/tools", headers=ph).json()
    assert len(data["tools"]) >= 50 and all(t["known"] is False for t in data["tools"])
    assert next(t for t in data["tools"] if t["id"] == "mimikatz")["attack_url"].endswith("/S0002/")
    assert client.post("/api/learn/answer", json={"card": "yok", "answer": 1}, headers=ph).status_code == 404
    assert client.post("/api/learn/answer", json={"card": "dns", "answer": {"x": "y"}}, headers=ph).status_code == 400
    assert client.get("/api/learn/next?chapter=yok", headers=ph).status_code == 404

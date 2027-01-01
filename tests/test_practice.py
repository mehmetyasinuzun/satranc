"""Uygulama: tahta gorevleri, dosya masasi, basamaklar, olcum ve rakiple bag.

Calistirma:  .venv/bin/python -m pytest tests/test_practice.py -q
"""
import ipaddress
import json
import re
import time

import chess
import pytest
from fastapi.testclient import TestClient

from core import adversary
from profiling import db as pdb
from training import academy, asks, drills, field, labs, progress

H = {"X-Satranc": "1"}
STEPS = [(lab, i) for lab in labs.everything() for i in range(len(lab["steps"]))]


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    database = pdb.Database(str(tmp_path_factory.mktemp("db") / "practice.db"))
    pdb.set_db(database)
    from web.app import app
    with TestClient(app) as c:
        yield c
    pdb.set_db(None)


def profile(client, name):
    row = client.post("/api/profiles", json={"name": name, "rating_estimate": 1200}, headers=H).json()["profile"]
    return {**H, "X-Profile-Id": str(row["id"])}, row["id"]


def right(ask):
    kind = ask["type"]
    if kind == "choice":
        return next(i for i, o in enumerate(ask["options"]) if o["ok"])
    if kind == "sort":
        return {i: item["b"] for i, item in enumerate(ask["items"])}
    if kind == "order":
        return list(range(len(ask["items"])))
    if kind == "match":
        return {i: i for i in range(len(ask["pairs"]))}
    if kind == "build":
        return list(range(len(ask["need"])))
    return ask["need"] if kind == "lines" else ask["accept"][0]


# ---------------------------------------------------------------- tahta


def test_every_chapter_has_a_board_drill():
    assert set(drills.keys()) == {c["key"] for c in academy.story()["chapters"]}


@pytest.mark.parametrize("key", drills.keys())
def test_drill_is_legal_solvable_and_explained(key):
    drill = drills.get(key)
    board = chess.Board(drill["fen"])
    assert board.is_valid() and len(drill["line"]) % 2 == 1
    assert drill["board"] and drill["cyber"] and drill["hint"] and drill["goal"]
    for trap in drill["trap"]:
        assert chess.Move.from_uci(trap) in board.legal_moves and trap not in drill["ok"][0]
    for i, uci in enumerate(drill["line"]):
        if i % 2 == 0:
            accepted = drill["ok"][i // 2]
            assert accepted[0] == uci and all(chess.Move.from_uci(u) in board.legal_moves for u in accepted)
            # Ara hamlede tek kabul: yoksa sunucunun hazir yaniti konuma uymaz.
            assert i == len(drill["line"]) - 1 or len(accepted) == 1
        board.push_uci(uci)
    mine = drill["line"][::2]
    for n in range(1, len(mine) + 1):
        out = drills.play(key, mine[:n])
        assert out["status"] == ("solved" if n == len(mine) else "next")
    public = json.dumps(drills.public(key))
    assert '"ok"' not in public and '"line"' not in public and '"trap"' not in public
    if "mat" in re.findall(r"\w+", drill["goal"]):
        assert board.is_checkmate()


def test_drill_wrong_moves_teach_and_illegal_moves_fail():
    out = drills.play("garip-eposta", ["g4d1"])
    assert out["status"] == "wrong" and out["trap"] and "Yem" in out["note"] and out["fen"] == drills.get("garip-eposta")["fen"]
    assert not drills.play("ilk-gun", ["d1d2"])["trap"]
    for moves in (["d1e8"], ["zz"], []):
        with pytest.raises(ValueError):
            drills.play("ilk-gun", moves)


# ---------------------------------------------------------------- dosya masasi


def test_labs_cover_every_act_and_are_long_enough():
    acts = {academy.chapter(lab["chapter"])["act"] for lab in labs.everything()}
    assert acts == {a["key"] for a in academy.story()["acts"]}
    for lab in labs.everything():
        assert len(lab["steps"]) >= 7 and sum(len(f["lines"]) for f in lab["files"]) >= 14
        assert {"lines", "value"} <= {s["ask"]["type"] for s in lab["steps"]}


@pytest.mark.parametrize("lab,i", STEPS, ids=[f"{lab['key']}-{i}" for lab, i in STEPS])
def test_lab_step_is_answerable_and_hides_the_answer(lab, i):
    step = lab["steps"][i]
    files = {f["key"]: f for f in lab["files"]}
    assert step["file"] in files and step["fact"] and (lab.get("final") or step["hint"])
    assert step["why"] or step["ask"]["type"] == "choice"
    if step.get("ttp"):
        assert adversary.technique_info(step["ttp"]), step["ttp"]
    if step["ask"]["type"] == "lines":
        assert step["ask"]["need"] and all(0 <= n < len(files[step["file"]]["lines"]) for n in step["ask"]["need"])
    if step["ask"]["type"] == "choice":
        assert sum(o["ok"] for o in step["ask"]["options"]) == 1 and all(o["why"] for o in step["ask"]["options"])
    sent = json.dumps(labs.question(lab, i), ensure_ascii=False)
    assert '"ok"' not in sent and '"why"' not in sent and '"accept"' not in sent and '"b":' not in sent and step["fact"] not in sent
    assert asks.grade(step["ask"], right(step["ask"]))["correct"] is True


def test_lab_evidence_uses_reserved_names_and_addresses():
    text = json.dumps(labs.everything(), ensure_ascii=False)
    nets = [ipaddress.ip_network(n) for n in ("203.0.113.0/24", "198.51.100.0/24", "192.0.2.0/24", "10.0.0.0/8")]
    for ip in set(re.findall(r"(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])", text)):
        assert any(ipaddress.ip_address(ip) in n for n in nets), ip
    for host in re.findall(r"https?://([\w.-]+)", text):
        assert host.endswith(".example"), host
    assert not re.search(r"sekurlsa|lsadump|msfconsole|msfvenom|Invoke-\w+|nmap\s+-|hashcat\s+-", text)


def test_value_answers_forgive_spelling_not_content():
    ask = {"type": "value", "accept": ["giris.poyraz1iman.example"]}
    for given in (" GIRIS.poyraz1iman.example. ", "hxxps://giris[.]poyraz1iman[.]example", "giris.poyraz1iman.example"):
        assert asks.grade(ask, given)["correct"], given
    assert not asks.grade(ask, "giris.poyrazliman.example")["correct"]
    for bad in ("", 5, None, "x" * 300):
        with pytest.raises(ValueError):
            asks.grade(ask, bad)


def play_lab(client, head, lab, miss=()):
    out = client.post(f"/api/learn/labs/{lab['key']}/restart", headers=head).json()
    for i, step in enumerate(lab["steps"]):
        wrong = [0] if step["ask"]["type"] == "lines" else "yok" if step["ask"]["type"] == "value" else None
        if i in miss and wrong is not None:
            out = client.post(f"/api/learn/labs/{lab['key']}/answer", json={"step": i, "answer": wrong}, headers=head).json()
            assert out["retry"] and "solution" not in out and out["hint"]
        out = client.post(f"/api/learn/labs/{lab['key']}/answer", json={"step": i, "answer": right(step["ask"])}, headers=head).json()
        assert out["correct"], (lab["key"], i)
    return out


def test_lab_is_scored_saved_and_rewarded_once(client):
    head, _ = profile(client, "Dosyaci")
    lab = labs.get("posta")
    opened = client.get("/api/learn/labs/posta", headers=head).json()
    assert opened["at"] == 0 and opened["question"]["step"] == 0 and not opened["facts"]
    assert client.post("/api/learn/labs/posta/answer", json={"step": 3, "answer": []}, headers=head).status_code == 409
    end = play_lab(client, head, lab, miss={0, 1})
    assert end["report"]["score"] == round(100 * (2 * 7 - 2) / 14) and end["report"]["passed"] and end["reward"]["delta"] == 15
    assert play_lab(client, head, lab)["reward"] is None
    again = client.get("/api/learn/labs/posta", headers=head).json()
    assert again["best"] == 100 and again["report"]["first_try"] == 7 and len(again["facts"]) == 7
    assert client.post("/api/learn/labs/posta/answer", json={"step": 7, "answer": 1}, headers=head).status_code in (400, 422)
    assert client.get("/api/learn/labs/yok", headers=head).status_code == 404


def test_two_misses_show_the_answer_and_move_on():
    lab = labs.get("posta")
    state, first = labs.answer(lab, labs.fresh(), [3])
    assert first["retry"] and first["progress"].startswith("3 satırdan 1")
    state, second = labs.answer(lab, state, [0])
    assert not second["retry"] and second["solution"] == [3, 4, 6] and state["results"] == [0] and second["points"] == 0


# ---------------------------------------------------------------- basamak, olcum, bag


def test_ranks_need_every_kind_of_work():
    everything = {c["id"]: {"seen": 1} for item in academy.story()["chapters"] for c in item["cards"]}
    choices = [{"chapter": c["key"], "hat": "beyaz"} for c in academy.story()["chapters"]]
    best = {lab["key"]: 60 for lab in labs.everything()}
    assert progress.ranks({}, [], [], {})["now"]["key"] == "aday"
    assert progress.ranks(everything, choices, drills.keys(), best)["now"]["key"] == "sef"
    assert progress.ranks(everything, choices, drills.keys(), {**best, "posta": 59})["now"]["key"] == "aday"
    missing = [k for k in drills.keys() if k != "buzdagi"]
    assert progress.ranks(everything, choices, missing, best)["now"]["key"] == "cirak"


def test_measurement_has_two_equal_forms_and_gives_nothing_away(client):
    for form in "ab":
        items = [q for q in progress.questions() if q["form"] == form]
        assert len(items) == 10 and {q["topic"] for q in items} == {t["key"] for t in progress.topics()}
        assert all(len(set(q["wrong"]) | {q["right"]}) == 4 for q in items)
    head, _ = profile(client, "Olcen")
    first = client.get("/api/learn/test", headers=head).json()
    assert '"right"' not in json.dumps(first)
    out = client.post("/api/learn/test", json={"form": first["form"], "answers": {}}, headers=head).json()
    assert out["tests"][0]["score"] == 0
    assert client.post("/api/learn/test", json={"form": first["form"], "answers": {}}, headers=head).status_code == 409
    second = client.get("/api/learn/test", headers=head).json()
    assert second["form"] != first["form"]
    answers = {q["id"]: q["right"] for q in progress.questions()}
    done = client.post("/api/learn/test", json={"form": second["form"], "answers": answers}, headers=head).json()
    assert [t["score"] for t in done["tests"]] == [0, 10]


def test_recall_counts_only_delayed_answers():
    out = progress.recall([{"correct": 1, "gap_days": None}, {"correct": 1, "gap_days": 0.2}, {"correct": 1, "gap_days": 1.5},
                           {"correct": 0, "gap_days": 4}, {"correct": 1, "gap_days": 12}])
    assert (out["total"], out["right"], out["rate"]) == (3, 2, 67) and progress.recall([])["rate"] is None


def test_answers_are_logged_with_their_gap(client):
    head, pid = profile(client, "Hatirlayan")
    card = academy.story()["chapters"][0]["cards"][0]["id"]
    client.post("/api/learn/answer", json={"card": card, "answer": right(academy._ask(card, 0)) if academy._ask(card, 0)["type"] != "tf" else True}, headers=head)
    pdb.get_db().execute("UPDATE learn_cards SET last_at = ?, due_at = ? WHERE player_id = ?", (time.time() - 3 * 86400, time.time() - 1, pid))
    ask = academy._ask(card, 1)
    client.post("/api/learn/answer", json={"card": card, "answer": ask["ok"] if ask["type"] == "tf" else right(ask)}, headers=head)
    recall = client.get("/api/learn/measure", headers=head).json()["recall"]
    assert recall["total"] == 1 and recall["rate"] == 100


def test_field_link_is_backed_by_the_record(client):
    for item in academy.story()["chapters"]:
        rival = field.rival(item["key"])
        if rival:
            used = {t["id"] for t in adversary.techniques(rival["id"])}
            assert rival["techniques"] and set(rival["techniques"]) <= used
    head, _ = profile(client, "Sahaci")
    rival = field.rival("parola")
    assert client.get(f"/api/learn/field/{rival['id']}", headers=head).json()["techniques"] == []
    for card in academy.chapter("parola")["cards"]:
        ask = academy._ask(card["id"], 0)
        client.post("/api/learn/answer", json={"card": card["id"], "answer": ask["ok"] if ask["type"] == "tf" else
                    [i for i, x in enumerate(ask["lines"]) if x["bad"]] if ask["type"] == "spot" else right(ask)}, headers=head)
    out = client.get(f"/api/learn/field/{rival['id']}", headers=head).json()
    assert {t["id"] for t in out["techniques"]} >= set(rival["techniques"]) and out["card"]["text"] is None


def test_flow_puts_the_drill_between_cards_and_decision(client):
    head, _ = profile(client, "Akisci")
    for card in academy.chapter("ilk-gun")["cards"]:
        ask = academy._ask(card["id"], 0)
        client.post("/api/learn/answer", json={"card": card["id"], "answer": ask["ok"] if ask["type"] == "tf" else
                    [i for i, x in enumerate(ask["lines"]) if x["bad"]] if ask["type"] == "spot" else right(ask)}, headers=head)
    step = client.get("/api/learn/next?chapter=ilk-gun", headers=head).json()
    assert step["kind"] == "drill" and step["drill"]["key"] == "ilk-gun"
    assert client.post("/api/learn/drills/ilk-gun/skip", headers=head).json()["sans"] == ["Rd8#"]
    assert client.get("/api/learn/next?chapter=ilk-gun", headers=head).json()["kind"] == "decision"
    solved = client.post("/api/learn/drills/ilk-gun/play", json={"moves": ["d1d8"]}, headers=head).json()
    assert solved["status"] == "solved"
    client.post("/api/learn/drills/ilk-gun/skip", headers=head)
    assert client.get("/api/learn/measure", headers=head).json()["drills"]["solved"] == 1
    client.post("/api/learn/decide", json={"chapter": "insan", "hat": "beyaz"}, headers=head)
    hub = client.get("/api/learn", headers=head).json()
    assert hub["rank"]["now"]["key"] == "aday" and hub["chapters"][0]["drill"] is True

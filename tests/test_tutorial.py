"""Ilk gorev rehberi ve 'Nasil oynanir' verisi: bicim, arayuzdeki capalar ve sayilarin kaynaga uymasi."""

import json
import os
import re

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TUTORIAL = os.path.join(ROOT, "data", "tutorial")
JS = os.path.join(ROOT, "web", "static", "js")
TURKISH = re.compile(r"[çğıöşüÇĞİÖŞÜ]")
DONE_TYPES = {"next", "route", "state", "click"}


def _load(name):
    with open(os.path.join(TUTORIAL, name), encoding="utf-8") as fh:
        return json.load(fh)


def _js_text():
    parts = []
    for base, _, files in os.walk(JS):
        for name in files:
            if name.endswith(".js"):
                with open(os.path.join(base, name), encoding="utf-8") as fh:
                    parts.append(fh.read())
    return "\n".join(parts)


def _views():
    with open(os.path.join(JS, "core", "router.js"), encoding="utf-8") as fh:
        return set(re.findall(r"^\s+(\w+): \(\) => import\(", fh.read(), re.M))


def _tokens(selector):
    """Seciciden arayuz kaynaginda gecmesi gereken parcalar: siniflar, kimlikler, nitelik adlari ve degerleri."""
    out = re.findall(r"\.([A-Za-z][\w-]*)", selector) + re.findall(r"#([A-Za-z][\w-]*)", selector)
    for name, value in re.findall(r"\[([\w-]+)(?:=\"([^\"]*)\")?\]", selector):
        out.append(name)
        if value:
            out.append(value)
    return out


ANCHORS = _load("anchors.json")
MISSION = _load("first-mission.json")
GUIDE = _load("how-to-play.json")


def _sentences(text):
    return len(re.findall(r"[.!?](?:\s|$)", text))


def test_step_shape_and_language():
    views = _views()
    steps = MISSION["steps"]
    assert steps and len({s["id"] for s in steps}) == len(steps)
    for s in steps:
        assert re.fullmatch(r"[a-z0-9-]+", s["id"]), s["id"]
        assert s["screen"] in views, s
        assert s["route"].startswith("#/") and s["route"][2:].split("/")[0] == s["screen"], s
        assert s["anchor"] is None or s["anchor"] in ANCHORS["anchors"], s
        if "when" in s:
            assert s["when"] in ANCHORS["states"], s
        done = s["done"]
        assert done["type"] in DONE_TYPES, s
        if done["type"] == "route":
            assert done["value"].startswith("#/") and done["value"][2:].split("/")[0] in views
        if done["type"] == "state":
            assert done["value"] in ANCHORS["states"], s
        if "try" in s:
            assert s["try"]["action"] == "click" and s["try"]["label"]
        assert 0 < len(s["title"]) <= 60 and TURKISH.search(s["title"] + s["text"]), s["id"]
        assert 1 <= _sentences(s["text"]) <= 2 and len(s["text"]) <= 260, s["id"]


def test_missing_hooks_are_declared():
    anchors, states = ANCHORS["anchors"], ANCHORS["states"]
    for s in MISSION["steps"]:
        missing = (s["anchor"] and anchors[s["anchor"]]["status"] == "missing") or \
                  (s["done"]["type"] == "state" and states[s["done"]["value"]]["status"] == "missing") or \
                  ("when" in s and states[s["when"]]["status"] == "missing")
        assert bool(s.get("needs_hook")) == bool(missing), s["id"]


def test_existing_anchors_are_in_the_interface():
    js = _js_text()
    for name, a in ANCHORS["anchors"].items():
        assert a["status"] in {"exists", "missing"}, name
        if a["status"] == "missing":
            assert a.get("proposal", "").startswith("data-tour="), name
            continue
        for token in _tokens(a["selector"]):
            assert token in js, (name, token)
        path, _, line = a["source"].partition(":")
        with open(os.path.join(ROOT, path), encoding="utf-8") as fh:
            lines = fh.read().splitlines()
        window = "\n".join(lines[max(0, int(line) - 12): int(line) + 12])
        assert any(t in window for t in _tokens(a["selector"])), (name, a["source"])


def test_states_are_documented():
    for name, st in ANCHORS["states"].items():
        assert st["status"] in {"exists", "missing"} and st["source"], name
        if st["status"] == "missing":
            assert st.get("note"), name


def test_guide_sections():
    views = _views()
    ids = [s["id"] for s in GUIDE["sections"]]
    assert len(ids) == len(set(ids))
    for sec in GUIDE["sections"]:
        assert sec["screen"] in views and sec["paragraphs"] and sec["sources"], sec["id"]
        assert all(a in ANCHORS["anchors"] for a in sec["anchors"]), sec["id"]
        for p in sec["paragraphs"]:
            assert TURKISH.search(p) and _sentences(p) <= 3, (sec["id"], p)
        table = sec.get("table")
        if table:
            assert all(len(r) == len(table["columns"]) for r in table["rows"]), sec["id"]


def test_numbers_match_the_rules():
    with open(os.path.join(ROOT, "data", "campaign", "campaign.json"), encoding="utf-8") as fh:
        cfg = json.load(fh)
    eco = cfg["economy"]
    text = json.dumps([MISSION, GUIDE], ensure_ascii=False)
    assert f"{eco['start_balance']} puanla" in text
    prices = eco["prices"]
    assert f"ipucu ve plan {prices['hint']} puan" in text and f"ek süre {prices['time']} puan" in text
    assert prices["hint"] == prices["plan"]
    r = prices["restore"]
    assert f"Piyon {r['P']}, at ve fil {r['N']}, kale {r['R']} puan" in text and r["N"] == r["B"]
    assert f"{min(eco['win'].values())} ile {max(eco['win'].values())} puan" in text
    assert f"kayıp {eco['loss']} puan" in text
    f = eco["forecast"]
    assert f"Tam isabet {f['exact']} puan, Yakın {f['candidate']} puan" in text and f"tutmayan tahmin {-f['miss']} puan" in text
    assert f"en fazla {eco['case']['daily_cap']} puan" in text
    assert f"en az {['sıfır','bir','iki','üç','dört','beş','altı','yedi','sekiz'][cfg['alarm']['min_player_moves_between']]} hamlen" in text
    d = cfg["alarm"]["deadline_ms"]
    assert f"mat 1 için {d['mate1'] // 1000}, mat 2 için {d['mate2'] // 1000}, materyal için {d['material'] // 1000} saniye" in text
    s = cfg["strength"]
    assert f"{s['main_from']}'den {s['main_to']}'e" in text and f"{s['loss_relief']} derece" in text and f"{s['floor']}'ün altına" in text
    times = {k: f"{v['base_sec'] // 60} dk + {v['inc_sec']} sn" for k, v in cfg["time_controls"].items()}
    rows = next(sec for sec in GUIDE["sections"] if sec["id"] == "gorev-turleri")["table"]["rows"]
    names = {"P": "Piyon", "N": "At", "B": "Fil", "R": "Kale"}
    for row in rows:
        assert row[4] == times[row[0]], row
        assert row[2] == " ve ".join(names[p] for p in cfg["handicap"]["savunma"][row[0]]), row
        assert row[3].lower() == " ve ".join(names[p] for p in cfg["handicap"]["saldiri"][row[0]]).lower(), row


def test_strength_table_matches_model():
    from core import humanlike
    rows = next(sec for sec in GUIDE["sections"] if sec["id"] == "dusman-gucu")["table"]["rows"]
    assert [(int(e), label) for e, label in rows] == [(lv.elo, lv.label) for lv in humanlike.LEVELS]


def test_human_guide_matches_data():
    with open(os.path.join(ROOT, "docs", "oyun-rehberi.md"), encoding="utf-8") as fh:
        doc = fh.read()
    for sec in GUIDE["sections"]:
        assert f"## {sec['title']}" in doc, sec["id"]
        for p in sec["paragraphs"]:
            assert p in doc, (sec["id"], p[:40])
    for s in MISSION["steps"]:
        assert s["text"] in doc, s["id"]


@pytest.mark.parametrize("name", ["anchors.json", "first-mission.json", "how-to-play.json"])
def test_files_are_valid_utf8_json(name):
    with open(os.path.join(TUTORIAL, name), encoding="utf-8") as fh:
        json.load(fh)


# Arayuzun okudugu kopyalar (tools/sync-tutorial.py) kaynakla birebir ayni olmali.
@pytest.mark.parametrize("name", ["anchors.json", "first-mission.json", "how-to-play.json"])
def test_static_copies_match_source(name):
    static = os.path.join(ROOT, "web", "static", "data", "tutorial", name)
    with open(os.path.join(TUTORIAL, name), encoding="utf-8") as a, open(static, encoding="utf-8") as b:
        assert json.load(a) == json.load(b), f"{name}: python3 tools/sync-tutorial.py calistir"


# Gorsel tarafin dosyalarindaki tum kancalar eklendi. Eksik kalan tek capa oyun tarafindadir
# (oyun sonu degerlendirmesi, campaignPlay.js); ekran iscisi ekleyince bu kume bosalir.
PLAY_SIDE_MISSING = {"end-debrief"}


def test_missing_anchors_are_only_play_side():
    missing = {n for n, a in ANCHORS["anchors"].items() if a["status"] == "missing"}
    assert missing <= PLAY_SIDE_MISSING, sorted(missing - PLAY_SIDE_MISSING)
    for name in missing:
        assert "campaignPlay.js" in ANCHORS["anchors"][name]["source"], name
    assert not [n for n, s in ANCHORS["states"].items() if s["status"] == "missing"]
    js = _js_text()
    for hook in ("data-tour", "next-mission", "mission-start", "tour-start", "rehber.ilkGorev"):
        assert hook in js, hook

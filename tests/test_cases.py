"""Vaka sorulari: tek dogru cevap verinin kendisiyle sinanir, puan, kurcalama, tekrar, ozet."""

import copy
import json
import re
import unicodedata

import pytest

from core import adversary
from training import cases


# --------------------------------------------------------------------------
# Bagimsiz veri okuyuculari: modulun kendi dizinine degil, core.adversary'ye bakar
# --------------------------------------------------------------------------
def _norm(text):
    lowered = text.casefold().replace("ı", "i")
    decomposed = unicodedata.normalize("NFKD", lowered)
    return re.sub(r"[^0-9a-z$@]+", "", "".join(c for c in decomposed if not unicodedata.combining(c)))


def _techs(gid):
    return {t["id"] for t in adversary.techniques(gid) if t["known"]}


def _has_family(techs, tid):
    if tid in techs:
        return True
    if "." in tid:
        return tid.split(".")[0] in techs
    return any(t.startswith(tid + ".") for t in techs)


def _names(gid):
    rec = adversary.get(gid)
    names = {rec["name"], *[a["alias"] if isinstance(a, dict) else a for a in rec.get("aliases", [])]}
    hand = adversary.dossier(gid).get("dossier") or {}
    names |= {a["alias"] for a in hand.get("aliases", [])}
    return {_norm(n) for n in names}


def _events(gid):
    rec = adversary.get(gid)
    out = [(c["name"], int(c["first_seen"][:4])) for c in rec.get("campaigns", []) if c.get("first_seen")]
    hand = adversary.dossier(gid).get("dossier") or {}
    out += [(o["name"], o["year"]) for o in hand.get("operations", []) if isinstance(o.get("year"), int)]
    return out


def _graded(q):
    return {o["id"]: cases.grade(q, o["id"]) for o in q["options"]}


def _check_against_data(q, results):
    correct = [oid for oid, r in results.items() if r["correct"]]
    assert len(correct) == 1, q
    ans = correct[0]
    wrong = [oid for oid in results if oid != ans]
    subject = results[ans]["subject"]
    sub = q["subform"]
    clue_techs = [c["id"] for c in q["clues"] if c["type"] == "technique"]
    if sub == "incident":
        assert ans == subject
        techs = _techs(ans)
        assert clue_techs and all(t in techs for t in clue_techs)
        ext = adversary.get(ans)["extracted"]
        for c in q["clues"]:
            if c["type"] == "sector":
                assert c["value"] in {s["value"] for s in ext["sectors"]}
            elif c["type"] == "target":
                assert c["value"] in {t["value"] for t in ext["targets"]}
            elif c["type"] == "motivation":
                assert c["value"] in {m["value"] for m in ext["motivations"]}
            elif c["type"] == "since":
                assert c["year"] == ext["active_since"]["value"]
        for gid in wrong:
            other = _techs(gid)
            assert any(not _has_family(other, t) for t in clue_techs), (q["id"], gid)
    elif sub == "alias":
        alias = q["clues"][0]["value"]
        assert _norm(alias) in _names(ans)
        assert adversary.get(alias)["id"] == ans
        for gid in wrong:
            assert _norm(alias) not in _names(gid)
    elif sub == "alias_reverse":
        labels = {o["id"]: o["label"] for o in q["options"]}
        assert _norm(labels[ans]) in _names(subject)
        for oid in wrong:
            assert _norm(labels[oid]) not in _names(subject)
            assert adversary.get(labels[oid])["id"] != subject
    elif sub == "attribution":
        rec = adversary.get(subject)
        assert rec["country"] is not None and ans == rec["country"]
        attributed = {c["value"] for c in rec.get("extracted", {}).get("countries", [])} | {rec["country"]}
        assert not attributed & set(wrong)
    elif sub == "technique":
        techs = _techs(subject)
        assert ans in techs
        assert all(not _has_family(techs, t) for t in wrong)
    elif sub == "technique_reverse":
        (tid,) = clue_techs
        assert tid in _techs(ans)
        assert all(not _has_family(_techs(gid), tid) for gid in wrong)
    elif sub == "since":
        year = adversary.get(subject)["extracted"]["active_since"]["value"]
        assert int(ans) == year and all(int(y) != year for y in wrong)
    elif sub == "event_year":
        name = q["clues"][0]["value"]
        years = {y for n, y in _events(subject) if n == name}
        assert int(ans) in years and not {int(y) for y in wrong} & years
    elif sub == "event_actor":
        name, year = q["clues"][0]["value"], q["clues"][0]["year"]
        assert (name, year) in _events(ans)
        for gid in wrong:
            assert all(n != name and y != year for n, y in _events(gid))
    else:
        raise AssertionError(sub)
    return ans


# --------------------------------------------------------------------------
# Tek dogru cevap, 300+ soru
# --------------------------------------------------------------------------
@pytest.mark.parametrize("kind", cases.KINDS)
def test_exactly_one_option_is_correct_checked_against_data(kind):
    seen_subforms = set()
    count = 0
    for d in cases.DIFFICULTIES:
        for seed in range(24):
            q = cases.generate(kind, d, seed=seed)
            assert len(q["options"]) == 4 and len({o["id"] for o in q["options"]}) == 4
            results = _graded(q)
            _check_against_data(q, results)
            seen_subforms.add(q["subform"])
            for r in results.values():
                srcs = r["explanation"]["sources"]
                assert srcs and all(s["url"].startswith("http") for s in srcs)
                assert "Kaynaklar:" in r["explanation"]["text"]
            count += 1
    assert count == 72  # 5 tur x 72 = 360 soru
    assert seen_subforms == set(cases.SUBFORMS[kind])


def test_question_hides_the_answer_and_is_deterministic():
    for kind in cases.KINDS:
        for d in cases.DIFFICULTIES:
            a = cases.generate(kind, d, seed="tohum")
            b = cases.generate(kind, d, seed="tohum")
            assert a == b and a["id"] == b["id"]
            text = json.dumps(a, ensure_ascii=False)
            for key in ("answer", "why_not", "fit", "subject", "groups"):
                assert f'"{key}"' not in text
    ids = {cases.generate("incident", 2, seed=s)["id"] for s in range(30)}
    assert len(ids) == 30


def test_kind_none_picks_a_kind_deterministically():
    qs = [cases.generate(None, 2, seed=s) for s in range(40)]
    assert {q["kind"] for q in qs} == set(cases.KINDS)
    assert qs[3] == cases.generate(None, 2, seed=3)


def test_difficulty_one_uses_dossier_groups_and_obvious_distractors():
    dossier_ids = {g["id"] for g in adversary.all_groups() if g["has_dossier"]}
    for seed in range(20):
        q = cases.generate("incident", 1, seed=seed)
        groups = [o["id"] for o in q["options"]]
        assert set(groups) <= dossier_ids
        ans = next(r for r in _graded(q).values() if r["correct"])["subject"]
        country = adversary.get(ans)["country"]
        assert all(adversary.get(g)["country"] != country for g in groups if g != ans)


def test_hard_incident_distractors_are_near_neighbours():
    same = 0
    for seed in range(20):
        q = cases.generate("incident", 3, seed=seed)
        ans = next(r for r in _graded(q).values() if r["correct"])["subject"]
        country = adversary.get(ans)["country"]
        same += sum(1 for o in q["options"] if o["id"] != ans and country
                    and adversary.get(o["id"])["country"] == country)
    assert same >= 10


def test_no_attribution_without_country_and_extras_kept_out_of_technique_questions():
    extras = {a["id"] for a in adversary.extra_actors()}
    for d in cases.DIFFICULTIES:
        for item in cases._items("attribution", d):
            assert adversary.get(item[1])["country"]
        for kind in ("technique", "incident"):
            assert not any(item[1] in extras for item in cases._items(kind, d))
    for seed in range(40):
        for kind in ("technique", "incident"):
            q = cases.generate(kind, 2, seed=seed)
            assert not {o["id"] for o in q["options"]} & extras
    unknown = [g["id"] for g in adversary.by_country(None)]
    with pytest.raises(LookupError):
        cases.generate("attribution", 2, seed=1, pool=unknown)


def test_attribution_explanation_quotes_evidence_wording():
    q = cases.generate("attribution", 2, seed=0, pool=["G1009"])  # Moses Staff: "suspected Iranian"
    r = cases.grade(q, "IR")
    assert r["correct"]
    text = r["explanation"]["text"]
    assert "suspected" in text and "ihtiyatlı" in text
    assert "https://attack.mitre.org/groups/G1009" in text


def test_state_unit_attribution_uses_sourced_parent():
    q = cases.generate("attribution", 2, seed=0, pool=["X0001"])
    r = cases.grade(q, "IL")
    assert r["correct"]
    assert "Military Intelligence Directorate" in r["explanation"]["text"]
    assert all(s["url"].startswith("https://") for s in r["explanation"]["sources"])


def test_pool_and_exclude():
    q = cases.generate("alias", 2, seed=5, pool=["g0007"])
    assert next(r for r in _graded(q).values() if r["correct"])["subject"] == "G0007"
    for seed in range(15):
        q = cases.generate("attribution", 1, seed=seed, exclude=["G0007", "G0016"])
        assert next(r for r in _graded(q).values())["subject"] not in {"G0007", "G0016"}


# --------------------------------------------------------------------------
# Puanlama ve kurcalama
# --------------------------------------------------------------------------
def test_grade_works_from_serialized_question_and_rejects_tampering():
    q = cases.generate("incident", 2, seed=11)
    client = json.loads(json.dumps(q))
    results = {o["id"]: cases.grade(client, o["id"]) for o in client["options"]}
    assert sum(r["correct"] for r in results.values()) == 1

    def tampered(fn):
        bad = copy.deepcopy(client)
        fn(bad)
        with pytest.raises(ValueError):
            cases.grade(bad, bad["options"][0]["id"])

    tampered(lambda b: b["options"][0].update(label="APT28"))
    tampered(lambda b: b.update(prompt=b["prompt"] + "!"))
    tampered(lambda b: b["clues"].pop())
    tampered(lambda b: b["options"].reverse())
    tampered(lambda b: b["params"].update(seed=12))
    tampered(lambda b: b.update(id="case-0000"))
    tampered(lambda b: b.pop("params"))
    with pytest.raises(ValueError):
        cases.grade(client, "G9999")


def test_points_speed_bonus_and_penalty():
    for d in cases.DIFFICULTIES:
        bonuses = [cases.speed_bonus(d, ms) for ms in range(0, 120_001, 500)]
        assert all(a >= b for a, b in zip(bonuses, bonuses[1:]))
        assert bonuses[0] == cases.BASE_POINTS[d] * cases.SPEED_BONUS_SHARE
        assert cases.speed_bonus(d, None) == 0 and cases.speed_bonus(d, -5) == bonuses[0]
    q = cases.generate("timeline", 3, seed=2)
    results = {oid: cases.grade(q, oid, elapsed_ms=4000) for oid in (o["id"] for o in q["options"])}
    right = next(r for r in results.values() if r["correct"])
    assert right["points"] == cases.BASE_POINTS[3] + cases.speed_bonus(3, 4000) > 0
    slow = cases.grade(q, right["chosen"]["id"], elapsed_ms=10**9)
    assert slow["points"] == cases.BASE_POINTS[3]
    for r in results.values():
        if not r["correct"]:
            assert r["points"] == -cases.wrong_penalty(3) == -50
            assert r["explanation"]["chosen_ruled_out"]
            assert "neden uymuyor" in r["explanation"]["text"]


# --------------------------------------------------------------------------
# Aralikli tekrar
# --------------------------------------------------------------------------
def test_wrong_answer_brings_group_back_sooner():
    now = 1_700_000_000.0
    card = cases.new_card("G0007", "incident")
    right = cases.review(card, True, now, elapsed_ms=5000)
    wrong = cases.review(card, False, now)
    assert wrong["due_at"] < right["due_at"]
    assert wrong["lapses"] == 1 and right["reps"] == 1
    # Iki dogru sonrasi bir yanlis: aralik sifirlanir.
    later = cases.review(cases.review(right, True, right["due_at"]), False, now + 10 * 86400)
    assert later["due_at"] - (now + 10 * 86400) < 86400
    cards = {c["key"]: c for c in (right, wrong)}
    due = cases.next_due(cards, now + 3600)
    assert [c["key"] for c in due] == [wrong["key"]]
    assert {c["key"] for c in cases.next_due(cards.values(), now + 3 * 86400)} == set(cards)
    assert card["reps"] == 0  # girdi degismez


def test_review_card_drives_generation_for_that_group():
    card = cases.review(cases.new_card("G0034", "attribution"), False, 0.0)
    q = cases.generate(card["kind"], 2, seed=card["lapses"], pool=[card["group"]])
    r = cases.grade(q, "RU")
    assert r["correct"] and r["card_key"] == card["key"]


# --------------------------------------------------------------------------
# Ozet ve katalog
# --------------------------------------------------------------------------
def test_summary_rates_and_confusions():
    history = []
    for seed in range(30):
        q = cases.generate("incident", 3, seed=seed)
        results = _graded(q)
        pick = next(r for r in results.values() if r["correct"] == (seed % 3 == 0))
        history.append(pick)
    s = cases.summary(history)
    assert s["overall"]["n"] == 30 and s["overall"]["correct"] == 10
    lo, hi = s["overall"]["ci"]
    assert lo < 10 / 30 < hi
    assert s["by_kind"]["incident"]["n"] == 30
    assert sum(v["n"] for v in s["by_country"].values()) == 30
    assert s["confused"] and s["confused"][0]["count"] >= 1
    assert all(len(c["groups"]) == 2 for c in s["confused"])
    assert cases.summary([])["overall"]["accuracy"] is None


def test_catalog_counts_are_honest():
    cat = cases.catalog()
    for kind in cases.KINDS:
        for d in cases.DIFFICULTIES:
            assert cat["kinds"][kind][d] > 0
            assert cat["kinds"][kind][d] == sum(cat["subforms"][s][d] for s in cases.SUBFORMS[kind])
            assert cat["kinds"][kind][d] <= len(cases._items(kind, d))
    with_country = [g for g in adversary.all_groups(include_extra=True) if g["country"]]
    assert cat["kinds"]["attribution"][2] == len(with_country)
    assert cat["kinds"]["attribution"][1] == len([g for g in with_country if g["has_dossier"]])
    cat["kinds"]["incident"][1] = -1
    assert cases.catalog()["kinds"]["incident"][1] > 0


# --------------------------------------------------------------------------
# Teknik sozlugu: Turkce ozet ipucunda, ogretici aciklama puanlamada
# --------------------------------------------------------------------------
TURKISH_LETTERS = re.compile(r"[çğıöşüÇĞİÖŞÜ]")
TECH_SUBFORMS = {"incident", "technique", "technique_reverse"}


def _tech_questions():
    for kind in ("incident", "technique"):
        for d in cases.DIFFICULTIES:
            for seed in range(8):
                yield cases.generate(kind, d, seed=seed)


def test_technique_clues_and_options_carry_turkish_summary():
    seen = set()
    for q in _tech_questions():
        seen.add(q["subform"])
        items = [c for c in q["clues"] if c["type"] == "technique"]
        if q["subform"] == "technique":
            items += q["options"]
        assert items, q["id"]
        for item in items:
            info = adversary.technique_info(item["id"])
            assert item["label"].startswith(item["id"] + " ")  # Ingilizce kimlik ve ad etikette kalir
            assert item["summary_tr"] == info["summary_tr"] and TURKISH_LETTERS.search(item["summary_tr"])
            assert item["attack_url"] == info["url"]
    assert seen == TECH_SUBFORMS


def test_explanation_teaches_each_technique_in_turkish_with_attack_link():
    for q in _tech_questions():
        answer = next(r for r in _graded(q).values() if r["correct"])
        wrong = next(r for r in _graded(q).values() if not r["correct"])
        clue_techs = [c["id"] for c in q["clues"] if c["type"] == "technique"]
        expected = clue_techs if q["subform"] != "technique" else [answer["answer"]["id"]]
        for r in (answer, wrong):
            ex = r["explanation"]
            assert [t["id"] for t in ex["techniques"]] == expected
            for t in ex["techniques"]:
                info = adversary.technique_info(t["id"])
                assert t["explain_tr"] == info["explain_tr"] and t["detect_tr"] == info["detect_tr"]
                assert t["url"] == info["url"] and t["url"] in ex["text"]
                assert info["detect_tr"] in ex["text"] and info["summary_tr"] in ex["text"]
            assert "Savunma nasıl fark eder:" in ex["text"] and "Teknikleri tanı:" in ex["text"]
            # Neden-uyar satirlari (arayuzun gosterdigi) Turkce ozeti tasir.
            assert any(adversary.technique_info(expected[0])["summary_tr"] in line for line in ex["answer_fits"])


def test_questions_issued_before_glossary_fields_still_grade():
    """Gosterim alanlari eklenmeden once veritabanina yazilmis sorular ayni sonucla puanlanir."""
    for q in _tech_questions():
        old = json.loads(json.dumps(q))
        for item in old["clues"] + old["options"]:
            for key in cases.DISPLAY_KEYS:
                item.pop(key, None)
        assert json.dumps(old, ensure_ascii=False).count("summary_tr") == 0
        for o in q["options"]:
            a, b = cases.grade(q, o["id"]), cases.grade(old, o["id"])
            assert a["correct"] == b["correct"] and a["answer"] == b["answer"] and a["explanation"] == b["explanation"]


def test_glossary_text_edits_do_not_invalidate_issued_questions():
    q = cases.generate("technique", 2, seed=5)
    issued = copy.deepcopy(q)
    for item in issued["clues"] + issued["options"]:
        if "summary_tr" in item:
            item["summary_tr"] = "eski metin"  # sozluk metni sonradan duzeltilmis olabilir
    results = [cases.grade(issued, o["id"])["correct"] for o in issued["options"]]
    assert sum(results) == 1
    # Etiketler hala korumada: gosterim alani disindaki degisiklik reddedilir.
    bad = copy.deepcopy(q)
    bad["options"][0]["label"] = "T0000 Uydurma"
    with pytest.raises(ValueError):
        cases.grade(bad, bad["options"][0]["id"])


# ---------------------------------------------------------------- #24: katalog onceden hesaplanir


def test_precomputed_catalog_is_fresh():
    """Parmak izi tutmuyorsa: `.venv/bin/python tools/build-case-catalog.py` ile yenileyin."""
    with open(cases.CATALOG_PATH, encoding="utf-8") as fh:
        data = json.load(fh)
    assert data["fingerprint"] == cases.catalog_fingerprint(), \
        "training/case_catalog.json eskimis: tools/build-case-catalog.py ile yeniden uretin"
    pre = cases._precomputed()
    assert pre is not None and set(pre["kinds"]) == set(cases.KINDS)
    assert all(set(v) == set(cases.DIFFICULTIES) for v in pre["kinds"].values())
    assert pre["total"] == {d: sum(pre["kinds"][k][d] for k in cases.KINDS) for d in cases.DIFFICULTIES}
    for kind, subs in cases.SUBFORMS.items():
        for d in cases.DIFFICULTIES:
            assert pre["kinds"][kind][d] == sum(pre["subforms"][s][d] for s in subs)


def test_catalog_uses_file_and_falls_back_when_stale(monkeypatch):
    monkeypatch.setattr(cases, "_catalog_cache", None)
    monkeypatch.setattr(cases, "count_catalog", lambda: pytest.fail("dosya tazeyken canli sayim yapilmamali"))
    assert cases.catalog() == cases._precomputed()
    # Parmak izi tutmazsa (kaynak ya da veri degisti) eski davranis: canli sayim.
    monkeypatch.setattr(cases, "_catalog_cache", None)
    monkeypatch.setattr(cases, "catalog_fingerprint", lambda: "baska")
    sentinel = {"version": cases.VERSION, "kinds": {}, "subforms": {}, "total": {}}
    monkeypatch.setattr(cases, "count_catalog", lambda: sentinel)
    assert cases.catalog() == sentinel
    monkeypatch.setattr(cases, "_catalog_cache", None)

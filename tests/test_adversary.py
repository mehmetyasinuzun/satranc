"""Dusman kadrosu: ATT&CK verisi, cikarimlarin kanitlari, Turkce dosyalar, katalog disi aktorler."""

import importlib.util
import json
import os
import re
import subprocess
import sys

import pytest

from core import adversary

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "adversaries")
BUILDER = os.path.join(ROOT, "tools", "build-adversaries.py")


def _raw():
    with open(adversary.GROUPS_PATH, encoding="utf-8") as fh:
        return json.load(fh)


def _builder():
    spec = importlib.util.spec_from_file_location("build_adversaries", BUILDER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# --------------------------------------------------------------------------
# Yukleme ve arama
# --------------------------------------------------------------------------
def test_all_178_groups_load():
    groups = adversary.all_groups()
    assert len(groups) == 178
    assert len({g["id"] for g in groups}) == 178
    assert all(re.fullmatch(r"G\d{4}", g["id"]) for g in groups)
    assert all(g["kind"] == adversary.KIND_ATTACK for g in groups)


def test_get_by_id_and_any_alias():
    a, b, c = adversary.get("APT35"), adversary.get("Charming Kitten"), adversary.get("G0059")
    assert a["id"] == b["id"] == c["id"] == "G0059"
    assert adversary.get("charming kitten")["id"] == "G0059"
    assert adversary.get("g0059")["name"] == "Magic Hound"
    assert adversary.get("fancy bear")["id"] == "G0007"
    assert adversary.get("no such group") is None


def test_name_wins_over_other_groups_alias():
    # "Thrip" hem G0076'nin adi hem G0030'un takma adi.
    assert adversary.get("Thrip")["id"] == "G0076"
    assert adversary.get("LuminousMoth")["id"] == "G1014"


def test_search_ranks_exact_first():
    hits = adversary.search("apt28")
    assert hits[0]["id"] == "G0007"
    assert any(h["id"] == "G1041" for h in adversary.search("Türkiye"))
    assert adversary.search("") == []


def test_countries_has_unknown_bucket_and_adds_up():
    rows = adversary.countries()
    assert rows[-1]["code"] == adversary.UNKNOWN
    assert sum(r["count"] for r in rows) == 178
    by_code = {r["code"]: r["count"] for r in rows}
    assert by_code["CN"] == len(adversary.by_country("CN"))
    assert by_code[adversary.UNKNOWN] == len(adversary.by_country(None))
    assert all(g["country"] == "RU" for g in adversary.by_country("ru"))


def test_techniques_and_tactic_profile():
    techs = adversary.techniques("APT28")
    assert techs and all(t["name"] and t["tactics"] for t in techs)
    subs = [t for t in techs if t["parent"]]
    assert subs and all(t["id"].startswith(t["parent"] + ".") and t["parent_name"] for t in subs)
    profile = adversary.tactic_profile("G0007")
    assert list(profile)[:3] == ["reconnaissance", "resource-development", "initial-access"]
    assert sum(profile.values()) >= len(techs)
    assert sum(profile.values()) == sum(len(t["tactics"]) for t in techs)


def test_attribution_has_mitre_copyright_and_license():
    info = adversary.attribution()
    assert "The MITRE Corporation" in info["copyright"]
    assert "hereby grants you a non-exclusive, royalty-free license" in info["license"]
    assert "reproduced and distributed with the permission of The MITRE Corporation" in info["license"]


# --------------------------------------------------------------------------
# Kanitli cikarimlar
# --------------------------------------------------------------------------
def test_every_extracted_value_carries_its_evidence_sentence():
    for g in _raw()["groups"]:
        ex = g["extracted"]
        items = [*ex["countries"], *ex["sectors"], *ex["targets"], *ex["motivations"]]
        items += [x for x in (ex["country"], ex["active_since"], ex["region_origin"], ex["sponsor"]) if x]
        for item in items:
            assert item["sentence"] and item["sentence"] in g["description"], (g["id"], item)
        for item in [*ex["countries"], *([ex["region_origin"]] if ex["region_origin"] else [])]:
            assert item["wording"], (g["id"], item)
            assert item["matched"].replace("'", "’") in item["sentence"] or item["matched"] in item["sentence"]
        if ex["active_since"]:
            assert str(ex["active_since"]["value"]) in ex["active_since"]["sentence"]
            assert ex["active_since"]["wording"]
        if ex["sponsor"]:
            assert ex["sponsor"]["text"] in ex["sponsor"]["sentence"]


# Elle kontrol edilmis ornek: (grup, beklenen atif, aciklamada yalnizca hedef olarak gecen ulkeler)
HAND_CHECKED = [
    ("G0007", "RU", ["US"]),        # APT28: ABD hedef
    ("G0016", "RU", ["europe", "nato"]),  # APT29: Avrupa ve NATO hedef
    ("G0047", "RU", ["UA"]),        # Gamaredon: Ukrayna hedef
    ("G0059", "IR", ["US"]),        # Magic Hound
    ("G0052", "IR", ["TR", "IL", "SA"]),  # CopyKittens: Turkiye hedef
    ("G1009", "IR", ["TR", "IL"]),  # Moses Staff: Turkiye hedef
    ("G1041", "TR", []),            # Sea Turtle: Turkiye ile baglantili
    ("G0134", "PK", ["IN", "AF"]),  # Transparent Tribe: Hindistan hedef
    ("G1005", "LB", ["IL"]),        # POLONIUM: Israil hedef
    ("G0062", "CN", ["RU", "BY", "MN"]),  # TA459
    ("G0128", "CN", ["US"]),        # ZIRCONIUM: ABD secimi hedef
    ("G0012", "KR", []),            # Darkhotel
    ("G0050", "VN", []),            # APT32
    ("G0032", "KP", []),            # Lazarus
    ("G0038", "AE", []),            # Stealth Falcon: dogrulanmamis baglanti, ihtiyat ifadesiyle
    ("G0041", None, ["RU", "CN", "IR", "SE", "BE", "RW"]),  # Strider: yalnizca hedefler
    ("G0055", None, ["TR"]),        # NEODYMIUM: Turk kurbanlar
    ("G0056", None, ["TR"]),        # PROMETHIUM: Turk hedefler
    ("G0137", None, ["IR"]),        # Ferocious Kitten: Iran'daki kisiler hedef
    ("G0020", None, []),            # Equation: atif yok
]


@pytest.mark.parametrize("gid,country,target_only", HAND_CHECKED)
def test_target_country_never_becomes_attribution(gid, country, target_only):
    g = adversary.get(gid)
    ex = g["extracted"]
    assert g["country"] == country
    attributed = {c["value"] for c in ex["countries"]}
    targets = {t["value"] for t in ex["targets"]}
    for code in target_only:
        assert code not in attributed, (gid, code)
        assert code in targets, (gid, code)
    if country:
        assert ex["country"]["wording"]
        assert ex["country"]["matched"] in ex["country"]["sentence"].replace("’", "'")


def test_hedged_attributions_keep_their_wording():
    assert "suspected" in adversary.get("G0049")["extracted"]["country"]["wording"]  # OilRig
    assert "could" in adversary.get("G0038")["extracted"]["country"]["wording"]  # Stealth Falcon
    assert adversary.get("G0007")["extracted"]["country"]["wording"] == ["attributed to"]
    assert adversary.get("G0007")["extracted"]["active_since"]["value"] == 2004
    # APT29 aciklamasinda ABD ve Birlesik Krallik atfi yapan hukumetler; ne atif ne hedef.
    apt29 = adversary.get("G0016")["extracted"]
    assert {c["value"] for c in apt29["countries"]} == {"RU"}
    assert {"US", "GB"}.isdisjoint(t["value"] for t in apt29["targets"])


def test_speaking_is_not_attribution():
    for gid in ("G0021", "G0033", "G0095", "G1015"):  # Arapca, Portekizce, Ispanyolca, Ingilizce konusan
        assert adversary.get(gid)["country"] is None


# --------------------------------------------------------------------------
# Boyut ve deterministik cikti
# --------------------------------------------------------------------------
def test_generated_data_is_small():
    total = sum(os.path.getsize(os.path.join(DATA, f)) for f in os.listdir(DATA))
    assert total < 3 * 1024 * 1024


def test_serialization_is_stable():
    with open(adversary.GROUPS_PATH, encoding="utf-8") as fh:
        text = fh.read()
    assert _builder().serialize(json.loads(text)) == text


STIX = os.environ.get("ATTACK_STIX", "")


@pytest.mark.skipif(not os.path.isfile(STIX), reason="ATTACK_STIX ile STIX dosyasinin yolu verilmedi")
def test_rebuild_is_byte_identical(tmp_path):
    out = tmp_path / "groups.json"
    subprocess.run([sys.executable, "-I", BUILDER, STIX, "--out", str(out)], check=True, capture_output=True)
    with open(adversary.GROUPS_PATH, "rb") as fh:
        assert out.read_bytes() == fh.read()


# --------------------------------------------------------------------------
# Turkce dosyalar
# --------------------------------------------------------------------------
def _dossiers():
    with open(adversary.DOSSIERS_PATH, encoding="utf-8") as fh:
        return json.load(fh)["dossiers"]


def _cites(d):
    for key in ("history", "mission", "targets", "operations", "signature_techniques", "aliases", "relations"):
        for item in d[key]:
            yield key, item["cite"]
    yield "summary", d["summary"]["cite"]


def test_every_group_has_a_dossier_and_every_statement_is_traceable():
    dossiers = _dossiers()
    assert set(dossiers) == {g["id"] for g in _raw()["groups"]}
    raw = {g["id"]: g for g in _raw()["groups"]}
    techniques = _raw()["techniques"]
    for gid, d in dossiers.items():
        g = raw[gid]
        refs = {r["name"]: r["url"] for r in g["references"]}
        campaigns = {c["id"] for c in g["campaigns"]}
        sources = {s["name"]: s["url"] for s in d["sources"]}
        assert sources.get("attack") == g["url"], gid
        cited = set()
        for where, cites in _cites(d):
            assert cites, (gid, where)
            for c in cites:
                if c == "attack":
                    continue
                if c.startswith("attack:"):
                    assert c[7:] in campaigns, (gid, c)
                    continue
                assert c in refs, (gid, where, c)
                cited.add(c)
        for c in cited:
            assert sources.get(c) == refs[c], (gid, c)
        assert set(sources) - {"attack"} == cited, gid
        for t in d["signature_techniques"]:
            assert t["id"] in g["techniques"] and t["name"] == techniques[t["id"]]["name"], (gid, t["id"])
        names = set(g["aliases"]) | {g["name"]}
        assert all(a["alias"] in names for a in d["aliases"]), gid
        assert d["summary"]["text"] and d["history"] and d["mission"] and d["targets"]
        assert d["name"] == g["name"], gid
        assert min(3, len(g["techniques"])) <= len(d["signature_techniques"]) <= 10, gid
        for r in d["relations"]:
            assert r["group"] in raw and r["group"] != gid and r["text"], (gid, r)


def test_dossier_flag_says_which_text_is_returned(monkeypatch):
    tr = adversary.dossier("APT28")
    assert tr["source"] == "dossier-tr" and tr["lang"] == "tr" and tr["dossier"]["name"] == "APT28"
    # Turkce dosyasi olmayan bir grup (artik hepsinde var): yapisal bilgiler ve Ingilizce aciklama doner.
    monkeypatch.delitem(adversary._data().dossiers, "G0002")
    plain = adversary.dossier("G0002")
    assert plain["source"] == "attack-facts" and plain["lang"] == "en" and plain["dossier"] is None
    assert plain["facts"]["description_en"].startswith("Moafee")
    assert adversary.sources("G0007")[0]["url"] == "https://attack.mitre.org/groups/G0007"


# --------------------------------------------------------------------------
# Katalog disi aktorler
# --------------------------------------------------------------------------
def test_extra_actors_are_labelled_and_sourced():
    extras = adversary.extra_actors()
    assert 1 <= len(extras) <= 6
    assert any(a["name"] == "Unit 8200" for a in extras)
    assert len({a["country"] for a in extras}) == len(extras)
    for a in extras:
        assert a["kind"] != adversary.KIND_ATTACK
        assert re.fullmatch(r"X\d{4}", a["id"])
        assert a["facts"]
        for fact in a["facts"]:
            assert fact["source_url"].startswith("https://"), (a["id"], fact)
            assert "wikipedia.org" not in fact["source_url"]
            assert fact["text_tr"]
        for key in ("parent", "established"):
            if a.get(key):
                assert a[key]["source_url"].startswith("https://")
        assert a["summary_tr"]
        if a.get("parent"):
            assert a["parent"]["text_tr"]
        assert adversary.get(a["name"])["id"] == a["id"]
        assert adversary.dossier(a["id"])["source"] == "extra-actor"
        assert adversary.sources(a["id"])
    assert len(adversary.all_groups(include_extra=True)) == 178 + len(extras)


def test_techniques_and_profile_never_raise_for_any_actor():
    known = _raw()["techniques"]
    for g in adversary.all_groups(include_extra=True):
        techs = adversary.techniques(g["id"])
        profile = adversary.tactic_profile(g["id"])
        assert sum(profile.values()) == sum(len(t["tactics"]) for t in techs)
        for t in techs:
            assert t["known"] == (t["id"] in known)
            if t["known"]:
                assert t["name"] == known[t["id"]]["name"]
    # NSA TAO'nun kaynakli teknigi veri setinde var ve cozumleniyor.
    tao = {t["id"]: t for t in adversary.techniques("X0002")}
    assert tao["T1195.003"]["known"] and tao["T1195.003"]["name"]
    assert sum(adversary.tactic_profile("X0002").values()) >= 1


def test_unknown_technique_id_is_marked_not_invented(monkeypatch):
    roster = adversary._data()
    fake = dict(roster.by_id["X0002"], techniques=["T9999.999"])
    monkeypatch.setitem(roster.by_id, "X0002", fake)
    [t] = adversary.techniques("X0002")
    assert t == {"id": "T9999.999", "name": None, "tactics": [], "parent": None, "parent_name": None,
                 "url": None, "known": False}
    assert sum(adversary.tactic_profile("X0002").values()) == 0


# --------------------------------------------------------------------------
# Teknik ve taktik sozlugu
# --------------------------------------------------------------------------
TURKISH_LETTERS = re.compile(r"[çğıöşüÇĞİÖŞÜ]")


def _glossary_raw():
    with open(adversary.TECHNIQUES_TR_PATH, encoding="utf-8") as fh:
        return json.load(fh)


def _tool():
    spec = importlib.util.spec_from_file_location("techniques_tr", os.path.join(ROOT, "tools", "techniques-tr.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_glossary_covers_every_used_technique_and_all_tactics():
    raw = _raw()
    used = {t for g in raw["groups"] for t in g["techniques"]}
    used |= {t for a in adversary.extra_actors() for t in a["techniques"]}
    need = used | {raw["techniques"][t]["parent"] for t in used if raw["techniques"][t]["parent"]}
    glossary = _glossary_raw()
    assert set(glossary["techniques"]) == need
    assert set(glossary["tactics"]) == set(raw["tactic_order"])  # sira attack-groups.json'daki tactic_order'da
    assert set(glossary["techniques"]) <= set(raw["techniques"])  # bilinmeyen kimlik yok
    for g in adversary.all_groups(include_extra=True):
        for t in adversary.techniques(g["id"]):
            assert adversary.technique_info(t["id"]) is not None, (g["id"], t["id"])


def test_glossary_texts_are_turkish_and_complete():
    glossary = _glossary_raw()
    table = _raw()["techniques"]
    for tid, e in glossary["techniques"].items():
        assert e["id"] == tid and e["name_en"] == table[tid]["name"] and e["tactics"] == table[tid]["tactics"]
        assert e["url"].startswith("https://attack.mitre.org/techniques/") and e["summary_en"]
        for key in ("summary_tr", "explain_tr", "detect_tr"):
            assert e[key].strip() and TURKISH_LETTERS.search(e[key]), (tid, key)
        assert "\n" not in e["summary_tr"] and len(e["summary_tr"]) <= 120, tid
        assert e["detection"] and all(re.fullmatch(r"DET\d{4}", d) for d in e["detection"])
    for short, e in glossary["tactics"].items():
        assert e["url"].startswith("https://attack.mitre.org/tactics/TA")
        for key in ("name_tr", "summary_tr", "explain_tr"):
            assert e[key].strip(), (short, key)
        assert len(e["summary_tr"]) <= 120, short
        assert TURKISH_LETTERS.search(e["summary_tr"] + e["explain_tr"])


def test_glossary_validator_passes():
    assert _tool().check() == []


def test_technique_and_tactic_info_api():
    info = adversary.technique_info("t1566.001")
    assert info["name_en"] == "Spearphishing Attachment" and info["parent"] == "T1566"
    assert info["url"] == "https://attack.mitre.org/techniques/T1566/001"
    assert info["summary_tr"] and info["explain_tr"] and info["detect_tr"] and info["summary_en"]
    assert adversary.technique_info("T9999") is None and adversary.technique_info("") is None
    tactic = adversary.tactic_info("initial-access")
    assert tactic["name_en"] == "Initial Access" and tactic["name_tr"] and tactic["id"] == "TA0001"
    assert adversary.tactic_info("TA0001") == tactic
    assert adversary.tactic_info("no-such-tactic") is None
    info["summary_tr"] = "degisti"
    assert adversary.technique_info("T1566.001")["summary_tr"] != "degisti"  # kopya doner


@pytest.mark.skipif(not os.path.isfile(STIX), reason="ATTACK_STIX ile STIX dosyasinin yolu verilmedi")
def test_glossary_derived_fields_match_stix():
    assert _tool().check(STIX) == []

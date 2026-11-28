"""ATT&CK teknik ve taktik sozlugu (``data/adversaries/techniques-tr.json``) icin esitleyici ve denetleyici.

Kullanim::

    python -I tools/techniques-tr.py check [--stix enterprise-attack.json]
    python -I tools/techniques-tr.py sync --stix enterprise-attack.json

Turkce alanlar (``summary_tr``, ``explain_tr``, ``detect_tr``, taktiklerde ``name_tr``)
elle yazilir; ``sync`` yalnizca STIX'ten turetilen alanlari (Ingilizce ad, url,
taktikler, ust teknik, Ingilizce ilk cumle, tespit stratejisi kimlikleri)
yeniden yazar ve kapsamaya yeni giren teknikler icin bos Turkce alanli kayit
acar. Cikti deterministiktir. ``check`` su kurallari denetler:

* kadrodaki gruplarin ve katalog disi aktorlerin kullandigi her teknik ve
  bunlarin ust teknikleri ile tum taktikler kayitli;
* her kimlik veri setinde var, fazladan kayit yok;
* her Turkce metin dolu ve Turkce;
* ``--stix`` verilirse turetilen alanlar STIX ile birebir ayni.

Hicbir sey indirmez.
"""

from __future__ import annotations

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "adversaries")
PATH = os.path.join(DATA, "techniques-tr.json")
GROUPS = os.path.join(DATA, "attack-groups.json")
EXTRA = os.path.join(DATA, "extra-actors.json")

FORMAT_VERSION = 1
TURKISH = re.compile(r"[çğıöşüÇĞİÖŞÜ]")
TECH_TR = ("summary_tr", "explain_tr", "detect_tr")
TACTIC_TR = ("name_tr", "summary_tr", "explain_tr")
#: Tek satirlik ozetin ust siniri (arayuzde ipucu satirina sigmasi icin).
SUMMARY_MAX = 120


def _load(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def serialize(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, sort_keys=True, indent=1) + "\n"


def required_ids() -> tuple[list[str], list[str]]:
    """Kapsanmasi gereken teknikler (kullanilanlar + ust teknikleri) ve taktik kisa adlari."""
    built = _load(GROUPS)
    used = {t for g in built["groups"] for t in g["techniques"]}
    if os.path.exists(EXTRA):
        used |= {t for a in _load(EXTRA).get("actors", []) for t in a.get("techniques", [])}
    table = built["techniques"]
    need = set(used)
    need |= {table[t]["parent"] for t in used if t in table and table[t]["parent"]}
    return sorted(need), list(built["tactic_order"])


def _clean(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)", r"\1", text or "")
    text = re.sub(r"\s*\(Citation:[^)]*\)", "", text)
    return re.sub(r"</?code>", "", text).strip()


def _first_sentence(text: str) -> str:
    first = _clean(text).split("\n")[0]
    m = re.match(r"(.+?[.!?])(?:\s|$)", first)
    return (m.group(1) if m else first).strip()


def derived(stix_path: str) -> tuple[dict, dict, str]:
    """STIX'ten turetilen alanlar: teknikler, taktikler, veri seti surumu."""
    objects = _load(stix_path)["objects"]
    by_id = {o["id"]: o for o in objects}

    def live(o: dict) -> bool:
        return not o.get("revoked") and not o.get("x_mitre_deprecated")

    def attack_id(o: dict) -> tuple[str | None, str | None]:
        for ref in o.get("external_references", []):
            if ref.get("source_name") == "mitre-attack":
                return ref.get("external_id"), ref.get("url")
        return None, None

    version = next(o for o in objects if o["type"] == "x-mitre-collection").get("x_mitre_version")
    detections: dict[str, set[str]] = {}
    for r in objects:
        if r["type"] == "relationship" and r["relationship_type"] == "detects" and live(r):
            src, dst = by_id.get(r["source_ref"]), by_id.get(r["target_ref"])
            if src and dst and live(src) and dst["type"] == "attack-pattern":
                detections.setdefault(attack_id(dst)[0], set()).add(attack_id(src)[0])
    techniques, tactics = {}, {}
    for o in objects:
        if not live(o):
            continue
        if o["type"] == "attack-pattern":
            tid, url = attack_id(o)
            techniques[tid] = {
                "name_en": o["name"],
                "url": url,
                "summary_en": _first_sentence(o.get("description", "")),
                "detection": sorted(detections.get(tid, ())),
            }
        elif o["type"] == "x-mitre-tactic":
            tid, url = attack_id(o)
            tactics[o["x_mitre_shortname"]] = {
                "id": tid,
                "name_en": o["name"],
                "url": url,
                "summary_en": _first_sentence(o.get("description", "")),
            }
    return techniques, tactics, version


def sync(stix_path: str) -> dict:
    current = _load(PATH) if os.path.exists(PATH) else {}
    techniques_d, tactics_d, version = derived(stix_path)
    table = _load(GROUPS)["techniques"]
    need, tactic_order = required_ids()
    out_t, out_a = {}, {}
    for tid in need:
        old = current.get("techniques", {}).get(tid, {})
        out_t[tid] = {
            "id": tid,
            **techniques_d[tid],
            "tactics": list(table[tid]["tactics"]),
            "parent": table[tid]["parent"],
            **{k: old.get(k, "") for k in TECH_TR},
        }
    for short in tactic_order:
        old = current.get("tactics", {}).get(short, {})
        out_a[short] = {"shortname": short, **tactics_d[short], **{k: old.get(k, "") for k in TACTIC_TR}}
    return {
        "format": FORMAT_VERSION,
        "dataset_version": version,
        "note": current.get("note", ""),
        "tactics": out_a,
        "techniques": out_t,
    }


def check(stix_path: str | None = None) -> list[str]:
    problems: list[str] = []
    data = _load(PATH)
    table = _load(GROUPS)["techniques"]
    need, tactic_order = required_ids()
    have = data.get("techniques", {})
    for tid in need:
        if tid not in have:
            problems.append(f"{tid}: kullanilan teknigin kaydi yok")
    for tid, entry in have.items():
        if tid not in table:
            problems.append(f"{tid}: veri setinde boyle bir teknik yok")
        elif tid not in need:
            problems.append(f"{tid}: kadroda kullanilmayan fazladan kayit")
        if entry.get("id") != tid:
            problems.append(f"{tid}: id alani uyusmuyor")
        for key in TECH_TR:
            text = (entry.get(key) or "").strip()
            if not text:
                problems.append(f"{tid}: {key} bos")
            elif not TURKISH.search(text):
                problems.append(f"{tid}: {key} Turkce gorunmuyor")
        summary = entry.get("summary_tr") or ""
        if "\n" in summary or len(summary) > SUMMARY_MAX:
            problems.append(f"{tid}: summary_tr tek satir ve en fazla {SUMMARY_MAX} karakter olmali")
    if set(data.get("tactics", {})) != set(tactic_order):
        problems.append("taktik listesi ATT&CK taktikleriyle ayni degil")
    for short, entry in data.get("tactics", {}).items():
        for key in TACTIC_TR:
            text = (entry.get(key) or "").strip()
            if not text:
                problems.append(f"{short}: {key} bos")
            elif key != "name_tr" and not TURKISH.search(text):
                problems.append(f"{short}: {key} Turkce gorunmuyor")
    if stix_path:
        expected = sync(stix_path)
        if serialize(expected) != serialize(data):
            problems.append("STIX'ten turetilen alanlar dosyayla ayni degil (sync calistirin)")
    return problems


def main(argv: list[str]) -> int:
    args = argv[1:]
    stix = None
    if "--stix" in args:
        i = args.index("--stix")
        stix = args[i + 1]
        del args[i: i + 2]
    if args == ["sync"] and stix:
        text = serialize(sync(stix))
        with open(PATH, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        print(f"{PATH}: {len(text.encode('utf-8')) / 1024:.0f} KB")
        return 0
    if args == ["check"]:
        problems = check(stix)
        for p in problems:
            print(p)
        need, tactics = required_ids()
        print("OK" if not problems else f"{len(problems)} sorun", f"({len(need)} teknik, {len(tactics)} taktik)")
        return 1 if problems else 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))

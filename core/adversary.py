"""Dusman kadrosu: MITRE ATT&CK tehdit gruplari ve katalog disi devlet birimleri.

Veri kaynaklari (``data/adversaries/``):

* ``attack-groups.json``  : ``tools/build-adversaries.py`` ile ATT&CK Enterprise
  STIX paketinden uretilir. Gruplar, teknikler, taktikler, yazilimlar ve
  aciklamadan kanit cumlesiyle cikarilmis ulke / yil / sektor bilgisi.
* ``dossiers-tr.json``    : elle yazilmis Turkce dosyalar. Her ifade grubun
  ATT&CK sayfasina ya da kaynak listesindeki bir rapora atif yapar.
* ``extra-actors.json``   : ATT&CK'te olmayan devlet birimleri (ornegin Unit
  8200). ``kind`` alaniyla ATT&CK gruplarindan ayrilir; her bilgi kaynakli.
* ``LICENSE-MITRE-ATTACK.txt`` : MITRE telif satiri ve lisans metni.

Veri ilk kullanimda yuklenir ve onbellekte tutulur; calisma aninda ag erisimi
yoktur. Disariya verilen sozlukler kopyadir, cagiran degistirebilir.
"""

from __future__ import annotations

import copy
import json
import os
import re
import threading
import unicodedata
from typing import Any, Optional

DATA_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "adversaries"
)
GROUPS_PATH = os.path.join(DATA_DIR, "attack-groups.json")
DOSSIERS_PATH = os.path.join(DATA_DIR, "dossiers-tr.json")
EXTRA_PATH = os.path.join(DATA_DIR, "extra-actors.json")
LICENSE_PATH = os.path.join(DATA_DIR, "LICENSE-MITRE-ATTACK.txt")
TECHNIQUES_TR_PATH = os.path.join(DATA_DIR, "techniques-tr.json")

#: ``by_country`` ve ``countries`` icin atfi bilinmeyen gruplarin kovasi.
UNKNOWN = "unknown"

#: ATT&CK gruplari ile katalog disi aktorleri ayiran tur etiketi.
KIND_ATTACK = "attack-group"

COUNTRY_TR: dict[str, str] = {
    "AE": "Birleşik Arap Emirlikleri", "AF": "Afganistan", "AL": "Arnavutluk", "AM": "Ermenistan",
    "AR": "Arjantin", "AT": "Avusturya", "AU": "Avustralya", "AZ": "Azerbaycan", "BD": "Bangladeş",
    "BE": "Belçika", "BH": "Bahreyn", "BR": "Brezilya", "BY": "Belarus", "CA": "Kanada", "CH": "İsviçre",
    "CL": "Şili", "CN": "Çin", "CO": "Kolombiya", "CY": "Kıbrıs", "CZ": "Çekya", "DE": "Almanya",
    "DK": "Danimarka", "EC": "Ekvador", "EG": "Mısır", "ES": "İspanya", "FI": "Finlandiya", "FR": "Fransa",
    "GB": "Birleşik Krallık", "GE": "Gürcistan", "GR": "Yunanistan", "GU": "Guam", "HK": "Hong Kong",
    "ID": "Endonezya", "IL": "İsrail", "IN": "Hindistan", "IQ": "Irak", "IR": "İran", "IT": "İtalya",
    "JO": "Ürdün", "JP": "Japonya", "KG": "Kırgızistan", "KH": "Kamboçya", "KP": "Kuzey Kore",
    "KR": "Güney Kore", "KW": "Kuveyt", "KZ": "Kazakistan", "LB": "Lübnan", "LK": "Sri Lanka",
    "MM": "Myanmar", "MN": "Moğolistan", "MX": "Meksika", "MY": "Malezya", "MZ": "Mozambik",
    "NG": "Nijerya", "NL": "Hollanda", "NO": "Norveç", "NP": "Nepal", "NZ": "Yeni Zelanda", "OM": "Umman",
    "PH": "Filipinler", "PK": "Pakistan", "PL": "Polonya", "PS": "Filistin", "PT": "Portekiz",
    "QA": "Katar", "RO": "Romanya", "RU": "Rusya", "RW": "Ruanda", "SA": "Suudi Arabistan", "SE": "İsveç",
    "SG": "Singapur", "SY": "Suriye", "TH": "Tayland", "TJ": "Tacikistan", "TR": "Türkiye", "TW": "Tayvan",
    "UA": "Ukrayna", "US": "ABD", "UZ": "Özbekistan", "VE": "Venezuela", "VN": "Vietnam", "YE": "Yemen",
    "ZA": "Güney Afrika",
    UNKNOWN: "Bilinmiyor",
}

REGION_TR: dict[str, str] = {
    "africa": "Afrika", "asia": "Asya", "asia-pacific": "Asya-Pasifik", "caribbean": "Karayipler",
    "central-america": "Orta Amerika", "central-asia": "Orta Asya", "east-asia": "Doğu Asya",
    "eastern-europe": "Doğu Avrupa", "europe": "Avrupa", "latin-america": "Latin Amerika",
    "middle-east": "Orta Doğu", "nato": "NATO ülkeleri", "north-africa": "Kuzey Afrika",
    "north-america": "Kuzey Amerika", "south-america": "Güney Amerika", "south-asia": "Güney Asya",
    "southeast-asia": "Güneydoğu Asya", "western-europe": "Batı Avrupa",
}

SECTOR_TR: dict[str, str] = {
    "aerospace": "Havacılık ve uzay", "chemical": "Kimya", "civil-society": "Sivil toplum ve aktivistler",
    "construction": "İnşaat", "critical-infrastructure": "Kritik altyapı", "cryptocurrency": "Kripto para",
    "defense": "Savunma ve ordu", "diplomatic": "Diplomasi", "education": "Eğitim ve araştırma",
    "energy": "Enerji", "engineering": "Mühendislik", "entertainment": "Eğlence ve oyun",
    "financial": "Finans", "government": "Kamu", "healthcare": "Sağlık", "hospitality": "Konaklama",
    "legal": "Hukuk", "law-enforcement": "Kolluk ve yargı", "manufacturing": "İmalat", "media": "Medya",
    "political": "Siyaset ve seçimler", "retail": "Perakende", "technology": "Teknoloji",
    "telecommunications": "Telekomünikasyon", "think-tanks": "Düşünce kuruluşları",
    "transportation": "Ulaştırma",
}

MOTIVATION_TR: dict[str, str] = {
    "espionage": "Casusluk",
    "financial": "Maddi kazanç",
    "destructive": "Yıkıcı saldırı",
    "influence": "Etki operasyonu",
}


# --------------------------------------------------------------------------
# Yukleme ve dizin
# --------------------------------------------------------------------------
class _Roster:
    def __init__(self) -> None:
        with open(GROUPS_PATH, encoding="utf-8") as fh:
            data = json.load(fh)
        self.dataset: dict[str, Any] = data["dataset"]
        self.tactic_order: list[str] = data["tactic_order"]
        self.tactics: dict[str, dict] = data["tactics"]
        self.techniques: dict[str, dict] = data["techniques"]
        self.software: dict[str, dict] = data["software"]
        self.groups: list[dict] = data["groups"]
        for g in self.groups:
            g["kind"] = KIND_ATTACK
        self.dossiers: dict[str, dict] = _read_optional(DOSSIERS_PATH, {}).get("dossiers", {})
        self.extras: list[dict] = _read_optional(EXTRA_PATH, {}).get("actors", [])
        self.by_id: dict[str, dict] = {}
        self.by_alias: dict[str, str] = {}
        records = [*self.groups, *self.extras]
        for record in records:
            self.by_id[record["id"].upper()] = record
            self.by_alias.setdefault(_normalize(record["name"]), record["id"])
        # Bir ad baska grubun takma adi da olabilir (ATT&CK'te "Thrip", "LuminousMoth"):
        # once asil adlar dizinlenir; ayni takma adi tasiyan gruplarda kimligi kucuk olan kazanir.
        for record in records:
            for key in _names_of(record):
                self.by_alias.setdefault(_normalize(key), record["id"])


def _read_optional(path: str, default: Any) -> Any:
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def _names_of(record: dict) -> list[str]:
    names = [record["id"], record["name"]]
    for alias in record.get("aliases", []):
        names.append(alias["alias"] if isinstance(alias, dict) else alias)
    return names


_roster: Optional[_Roster] = None
_roster_lock = threading.Lock()


def _data() -> _Roster:
    global _roster
    with _roster_lock:
        if _roster is None:
            _roster = _Roster()
        return _roster


def _normalize(text: str) -> str:
    """Arama icin sadelestirme: buyuk/kucuk harf, aksan, noktalama farki yok sayilir."""
    lowered = text.casefold().replace("ı", "i")
    decomposed = unicodedata.normalize("NFKD", lowered)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return re.sub(r"[^0-9a-z$@]+", "", stripped)


def _require(id_or_alias: str) -> dict:
    record = _lookup(id_or_alias)
    if record is None:
        raise KeyError(id_or_alias)
    return record


def _lookup(id_or_alias: str) -> Optional[dict]:
    if not id_or_alias:
        return None
    roster = _data()
    record = roster.by_id.get(id_or_alias.strip().upper())
    if record is not None:
        return record
    gid = roster.by_alias.get(_normalize(id_or_alias))
    return roster.by_id.get(gid.upper()) if gid else None


def _country_of(record: dict) -> Optional[str]:
    if record.get("kind") == KIND_ATTACK:
        country = record["extracted"]["country"]
        return country["value"] if country else None
    return record.get("country")


def _summary(record: dict) -> dict[str, Any]:
    """Liste gorunumleri icin kisa kayit."""
    roster = _data()
    code = _country_of(record)
    out: dict[str, Any] = {
        "id": record["id"],
        "name": record["name"],
        "kind": record["kind"],
        "aliases": [a["alias"] if isinstance(a, dict) else a for a in record.get("aliases", [])],
        "country": code,
        "country_tr": COUNTRY_TR.get(code or UNKNOWN, code),
        "has_dossier": record["id"] in roster.dossiers,
    }
    if record["kind"] == KIND_ATTACK:
        since = record["extracted"]["active_since"]
        out.update({
            "url": record["url"],
            "active_since": since["value"] if since else None,
            "technique_count": len(record["techniques"]),
            "software_count": len(record["software"]),
            "motivations": [m["value"] for m in record["extracted"]["motivations"]],
        })
    return out


# --------------------------------------------------------------------------
# Genel API
# --------------------------------------------------------------------------
def all_groups(include_extra: bool = False) -> list[dict[str, Any]]:
    """ATT&CK gruplarinin kisa kayitlari, kimlik sirasiyla. ``include_extra`` katalog disi aktorleri de ekler."""
    roster = _data()
    records = [*roster.groups, *(roster.extras if include_extra else [])]
    return [_summary(r) for r in records]


def extra_actors() -> list[dict[str, Any]]:
    """Katalog disi aktorlerin (Unit 8200 vb.) tam kayitlari."""
    return copy.deepcopy(_data().extras)


def get(id_or_alias: str) -> Optional[dict[str, Any]]:
    """Kimlik (G0059, X0001) ya da herhangi bir takma adla tam kayit; bulunamazsa None."""
    record = _lookup(id_or_alias)
    if record is None:
        return None
    out = copy.deepcopy(record)
    out["country"] = _country_of(record)
    out["country_tr"] = COUNTRY_TR.get(out["country"] or UNKNOWN, out["country"])
    out["has_dossier"] = record["id"] in _data().dossiers
    return out


def search(query: str, limit: int = 20) -> list[dict[str, Any]]:
    """Ad, takma ad, kimlik ve ulke adi icinde arar. Tam eslesme > on ek > icerme."""
    q = _normalize(query or "")
    if not q:
        return []
    roster = _data()
    scored: list[tuple[int, int, dict]] = []
    for order, record in enumerate([*roster.groups, *roster.extras]):
        best = None
        for name in _names_of(record):
            n = _normalize(name)
            rank = 0 if n == q else 1 if n.startswith(q) else 2 if q in n else None
            if rank is not None and (best is None or rank < best):
                best = rank
        code = _country_of(record)
        if best is None and code and len(q) >= 3:
            if q in _normalize(COUNTRY_TR.get(code, "")):
                best = 3
        if best is not None:
            scored.append((best, order, record))
    scored.sort(key=lambda t: (t[0], t[1]))
    return [_summary(r) for _, _, r in scored[:limit]]


def by_country(code: Optional[str]) -> list[dict[str, Any]]:
    """Belirtilen ulkeye atfedilen gruplar. ``"unknown"`` / None: atfi bilinmeyenler."""
    roster = _data()
    want = None if code in (None, "", UNKNOWN) else code.upper()
    return [_summary(r) for r in [*roster.groups, *roster.extras] if _country_of(r) == want]


def countries(include_extra: bool = False) -> list[dict[str, Any]]:
    """Atfedilen ulkeler ve grup sayilari (cok olandan aza); en sonda ``unknown`` kovasi."""
    roster = _data()
    counts: dict[str, int] = {}
    for record in [*roster.groups, *(roster.extras if include_extra else [])]:
        key = _country_of(record) or UNKNOWN
        counts[key] = counts.get(key, 0) + 1
    unknown = counts.pop(UNKNOWN, 0)
    rows = [{"code": c, "name_tr": COUNTRY_TR.get(c, c), "count": n}
            for c, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
    rows.append({"code": UNKNOWN, "name_tr": COUNTRY_TR[UNKNOWN], "count": unknown})
    return rows


def techniques(group_id: str) -> list[dict[str, Any]]:
    """Grubun ATT&CK teknikleri: kimlik, ad, taktikler, ust teknik."""
    record = _require(group_id)
    roster = _data()
    out = []
    for tid in record.get("techniques", []):
        t = roster.techniques.get(tid)
        if t is None:
            # Veri setinde olmayan kimlik: uydurma ad ya da taktik verilmez, bilinmiyor olarak isaretlenir.
            out.append({"id": tid, "name": None, "tactics": [], "parent": None, "parent_name": None,
                        "url": None, "known": False})
            continue
        parent = t["parent"]
        out.append({
            "id": tid,
            "name": t["name"],
            "tactics": list(t["tactics"]),
            "parent": parent,
            "parent_name": roster.techniques[parent]["name"] if parent in roster.techniques else None,
            "url": t["url"],
            "known": True,
        })
    return out


def tactic_profile(group_id: str) -> dict[str, int]:
    """Her ATT&CK taktigine (kisa ad) dusen teknik sayisi, matris sirasiyla; birden cok taktikli teknik her birine sayilir."""
    record = _require(group_id)
    roster = _data()
    profile = {name: 0 for name in roster.tactic_order}
    for tid in record.get("techniques", []):
        for tactic in roster.techniques.get(tid, {}).get("tactics", []):
            profile[tactic] = profile.get(tactic, 0) + 1
    return profile


def tactics() -> list[dict[str, Any]]:
    """ATT&CK taktik tablosu, matris sirasiyla."""
    roster = _data()
    return [{"shortname": s, **roster.tactics[s]} for s in roster.tactic_order]


def dossier(group_id: str) -> dict[str, Any]:
    """Turkce dosya varsa onu, yoksa yapisal bilgileri ve Ingilizce aciklamayi dondurur.

    ``source`` alani hangisi oldugunu soyler: ``"dossier-tr"`` elle yazilmis Turkce
    dosya, ``"attack-facts"`` ATT&CK'ten otomatik bilgiler (aciklama Ingilizce),
    ``"extra-actor"`` katalog disi aktorun kaynakli bilgileri.
    """
    record = _require(group_id)
    roster = _data()
    base = _summary(record)
    if record["kind"] != KIND_ATTACK:
        return {"source": "extra-actor", "lang": "tr", "group": base, "actor": copy.deepcopy(record)}
    extracted = copy.deepcopy(record["extracted"])
    facts = {
        "description_en": record["description"],
        "extracted": extracted,
        "campaigns": copy.deepcopy(record["campaigns"]),
        "software": [{"id": s, **roster.software[s]} for s in record["software"]],
        "tactic_profile": tactic_profile(record["id"]),
    }
    hand = roster.dossiers.get(record["id"])
    if hand is not None:
        return {"source": "dossier-tr", "lang": "tr", "group": base, "dossier": copy.deepcopy(hand), "facts": facts}
    return {"source": "attack-facts", "lang": "en", "group": base, "dossier": None, "facts": facts}


def sources(group_id: str) -> list[dict[str, str]]:
    """Kayittaki bilgilerin kaynaklari: ATT&CK sayfasi, Turkce dosyanin kaynaklari, ATT&CK kaynak listesi."""
    record = _require(group_id)
    roster = _data()
    out: list[dict[str, str]] = []
    seen: set[str] = set()

    def add(name: str, url: Optional[str], title: str = "") -> None:
        if url and url not in seen:
            seen.add(url)
            out.append({"name": name, "url": url, "title": title})

    if record["kind"] != KIND_ATTACK:
        for fact in record.get("facts", []):
            add(fact.get("source_name") or "", fact.get("source_url"))
        for key in ("parent", "established"):
            if record.get(key):
                add(key, record[key].get("source_url"))
        for alias in record.get("aliases", []):
            add(alias.get("alias", ""), alias.get("source_url"))
        return out
    add("MITRE ATT&CK", record["url"], f"{record['name']} ({record['id']})")
    for src in (roster.dossiers.get(record["id"]) or {}).get("sources", []):
        add(src["name"], src["url"])
    for ref in record["references"]:
        add(ref["name"], ref["url"], ref.get("title", ""))
    return out


def attribution() -> dict[str, str]:
    """Arayuzde gosterilecek MITRE telif satiri ve lisans metni."""
    roster = _data()
    with open(LICENSE_PATH, encoding="utf-8") as fh:
        license_text = fh.read()
    return {
        "copyright": roster.dataset.get("copyright") or "",
        "license": license_text,
        "dataset": f"{roster.dataset.get('name')} v{roster.dataset.get('version')}",
        "url": "https://attack.mitre.org/",
    }


def country_name(code: Optional[str]) -> str:
    """ISO kodunun Turkce adi; bilinmiyorsa 'Bilinmiyor'."""
    return COUNTRY_TR.get(code or UNKNOWN, code or COUNTRY_TR[UNKNOWN])


# --------------------------------------------------------------------------
# Teknik ve taktik sozlugu (Turkce aciklamalar)
# --------------------------------------------------------------------------
_glossary: Optional[dict[str, Any]] = None
_glossary_lock = threading.Lock()


def _techniques_tr() -> dict[str, Any]:
    """``techniques-tr.json``: kadronun kullandigi teknikler ve tum taktikler; ilk kullanimda yuklenir."""
    global _glossary
    with _glossary_lock:
        if _glossary is None:
            data = _read_optional(TECHNIQUES_TR_PATH, {})
            tactics = data.get("tactics", {})
            _glossary = {
                "techniques": data.get("techniques", {}),
                "tactics": tactics,
                "tactic_ids": {t["id"].upper(): short for short, t in tactics.items() if t.get("id")},
            }
        return _glossary


def technique_ids() -> list[str]:
    """Sozlukteki butun teknik kimlikleri."""
    return list(_techniques_tr()["techniques"])


def technique_info(tid: str) -> Optional[dict[str, Any]]:
    """Teknigin Ingilizce adi ve url'si ile Turkce ozeti, aciklamasi ve tespit notu; sozlukte yoksa None.

    Donen alanlar: ``id``, ``name_en``, ``url``, ``tactics``, ``parent``,
    ``summary_en`` (ATT&CK aciklamasinin ilk cumlesi), ``detection`` (ATT&CK tespit
    stratejisi kimlikleri), ``summary_tr``, ``explain_tr``, ``detect_tr``.
    """
    entry = _techniques_tr()["techniques"].get((tid or "").strip().upper())
    return copy.deepcopy(entry) if entry else None


def tactic_info(shortname: str) -> Optional[dict[str, Any]]:
    """Taktigin Ingilizce ve Turkce adi, url'si, ozeti ve aciklamasi; kisa ad ("initial-access") ya da TA kimligi kabul edilir."""
    glossary = _techniques_tr()
    key = (shortname or "").strip()
    short = key.lower() if key.lower() in glossary["tactics"] else glossary["tactic_ids"].get(key.upper())
    entry = glossary["tactics"].get(short) if short else None
    return copy.deepcopy(entry) if entry else None

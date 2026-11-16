"""MITRE ATT&CK Enterprise STIX paketinden dusman (tehdit grubu) verisini uretir.

Kullanim::

    python -I tools/build-adversaries.py /yol/enterprise-attack.json [--out cikti.json]

Hicbir sey indirmez; yalnizca verilen dosyayi okur ve (``--out`` verilmezse)
``data/adversaries/attack-groups.json`` dosyasini yazar. Cikti deterministiktir:
ayni girdiyle yeniden calistirmak bayt bayt ayni dosyayi uretir.

Grup basina: ATT&CK kimligi, ad, takma adlar (ve her takma adin kaynagi),
alinti isaretlerinden temizlenmis Ingilizce aciklama, teknikler, yazilimlar,
kampanyalar, kaynak listesi. Ek olarak aciklamadan kural tabanli cikarimlar:
atfedilen ulke, sponsor ifadesi, faaliyet baslangic yili, hedef sektorler ve
bolgeler, motivasyon. Her cikarim kanit cumlesini ve kullanilan ihtiyat
ifadesini ("attributed to", "suspected", "-based" ...) tasir; eslesme yoksa
deger ``null`` / bos liste kalir.
"""

from __future__ import annotations

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, "data", "adversaries", "attack-groups.json")

#: Cikti bicimi degistiginde artir.
FORMAT_VERSION = 1

# --------------------------------------------------------------------------
# Ulke ve bolge sozlugu. Anahtar ISO 3166-1 alpha-2 kodu, deger metinde
# gecebilecek ad ve sifatlar. Uzun adlar once denenir.
# --------------------------------------------------------------------------
COUNTRIES: dict[str, tuple[str, ...]] = {
    "AE": ("United Arab Emirates", "UAE", "Emirati"),
    "AF": ("Afghanistan", "Afghan", "Afghani"),
    "AL": ("Albania", "Albanian"),
    "AM": ("Armenia", "Armenian"),
    "AR": ("Argentina", "Argentinian"),
    "AT": ("Austria", "Austrian"),
    "AU": ("Australia", "Australian"),
    "AZ": ("Azerbaijan", "Azerbaijani"),
    "BD": ("Bangladesh", "Bangladeshi"),
    "BE": ("Belgium", "Belgian"),
    "BH": ("Bahrain", "Bahraini"),
    "BR": ("Brazil", "Brazilian"),
    "BY": ("Belarus", "Belarusian", "Belorussian"),
    "CA": ("Canada", "Canadian"),
    "CH": ("Switzerland", "Swiss"),
    "CL": ("Chile", "Chilean"),
    "CN": ("People's Republic of China", "PRC", "China", "Chinese"),
    "CO": ("Colombia", "Colombian"),
    "CY": ("Cyprus",),
    "CZ": ("Czech Republic", "Czechia"),
    "DE": ("Germany", "German"),
    "DK": ("Denmark", "Danish"),
    "EC": ("Ecuador", "Ecuadorian"),
    "EG": ("Egypt", "Egyptian"),
    "ES": ("Spain",),
    "FI": ("Finland", "Finnish"),
    "FR": ("France", "French"),
    "GB": ("United Kingdom", "U.K.", "UK", "British"),
    "GE": ("Georgia",),
    "GR": ("Greece", "Greek"),
    "GU": ("Guam",),
    "HK": ("Hong Kong",),
    "ID": ("Indonesia", "Indonesian"),
    "IL": ("Israel", "Israeli"),
    "IN": ("India", "Indian"),
    "IQ": ("Iraq", "Iraqi"),
    "IR": ("Iran", "Iranian"),
    "IT": ("Italy", "Italian"),
    "JO": ("Jordan", "Jordanian"),
    "JP": ("Japan", "Japanese"),
    "KG": ("Kyrgyzstan",),
    "KH": ("Cambodia", "Cambodian"),
    "KP": (
        "Democratic People's Republic of Korea",
        "DPRK",
        "North Korea",
        "North Korean",
    ),
    "KR": ("Republic of Korea", "South Korea", "South Korean"),
    "KW": ("Kuwait", "Kuwaiti"),
    "KZ": ("Kazakhstan",),
    "LB": ("Lebanon", "Lebanese"),
    "LK": ("Sri Lanka",),
    "MM": ("Myanmar",),
    "MN": ("Mongolia", "Mongolian"),
    "MX": ("Mexico", "Mexican"),
    "MY": ("Malaysia", "Malaysian"),
    "MZ": ("Mozambique",),
    "NG": ("Nigeria", "Nigerian"),
    "NL": ("Netherlands", "Dutch"),
    "NO": ("Norway", "Norwegian"),
    "NP": ("Nepal",),
    "NZ": ("New Zealand",),
    "OM": ("Oman",),
    "PH": ("Philippines", "Filipino"),
    "PK": ("Pakistan", "Pakistani"),
    "PL": ("Poland", "Polish"),
    "PS": ("Palestinian Territories", "Palestine", "Palestinian", "Gaza"),
    "PT": ("Portugal",),
    "QA": ("Qatar", "Qatari"),
    "RO": ("Romania", "Romanian"),
    "RU": ("Russian Federation", "Russia", "Russian"),
    "RW": ("Rwanda",),
    "SA": ("Saudi Arabia", "Saudi"),
    "SE": ("Sweden", "Swedish"),
    "SG": ("Singapore",),
    "SY": ("Syria", "Syrian"),
    "TH": ("Thailand", "Thai"),
    "TJ": ("Tajikistan",),
    "TR": ("Türkiye", "Turkey", "Turkish"),
    "TW": ("Taiwan", "Taiwanese"),
    "UA": ("Ukraine", "Ukrainian"),
    "US": ("United States", "U.S.", "US", "USA"),
    "UZ": ("Uzbekistan",),
    "VE": ("Venezuela", "Venezuelan"),
    "VN": ("Vietnam", "Vietnamese", "Viet Nam"),
    "YE": ("Yemen", "Yemeni"),
    "ZA": ("South Africa",),
}

#: Ulke olmayan bolge adlari: yalnizca hedef ya da "bolgesel koken" olarak.
REGIONS: dict[str, tuple[str, ...]] = {
    "africa": ("Africa", "African"),
    "asia": ("Asia", "Asian"),
    "asia-pacific": ("Asia-Pacific", "Asia Pacific", "APAC", "Asia-Pacific-Japan"),
    "caribbean": ("the Caribbean", "Caribbean"),
    "central-america": ("Central America", "Central American"),
    "central-asia": ("Central Asia", "Central Asian"),
    "east-asia": ("East Asia", "East Asian"),
    "eastern-europe": ("Eastern Europe", "Eastern European"),
    "europe": ("Europe", "European"),
    "latin-america": ("Latin America", "Latin American"),
    "middle-east": ("Middle East", "Middle Eastern"),
    "nato": ("NATO",),
    "north-africa": ("North Africa", "North African"),
    "north-america": ("North America", "North American"),
    "south-america": ("South America", "South American"),
    "south-asia": ("South Asia", "South Asian"),
    "southeast-asia": ("Southeast Asia", "South East Asia", "Southeast Asian"),
    "western-europe": ("Western Europe", "Western European"),
}

SECTORS: dict[str, str] = {
    "aerospace": r"aerospace|aviation|airlines?|airline industry|satellite",
    "chemical": r"chemicals?",
    "civil-society": r"NGOs?|non-governmental|non-profit|human rights|activists?|dissidents?|minority rights",
    "construction": r"construction",
    "critical-infrastructure": r"critical infrastructure",
    "cryptocurrency": r"cryptocurrenc\w*",
    "defense": r"defen[cs]e|military|armed forces",
    "diplomatic": r"diplomat\w*|embass\w*|foreign ministr\w*|foreign affairs",
    "education": r"education\w*|universit\w*|academ\w*|research institut\w*",
    "energy": r"energy|oil|gas|electric\w*|utilit\w*|nuclear|petro\w*",
    "engineering": r"engineering",
    "entertainment": r"entertainment|gaming|video game\w*|casinos?",
    "financial": r"financ\w*|banks?|banking|insurance|payment card\w*|point.of.sale",
    "government": r"government\w*|ministr\w*|public sector|municipal\w*",
    "healthcare": r"health\w*|medical|pharma\w*|hospitals?",
    "hospitality": r"hospitality|hotels?|restaurants?",
    "legal": r"legal|law firms?",
    "law-enforcement": r"law enforcement|judiciary|police",
    "manufacturing": r"manufactur\w*|industrial",
    "media": r"media|journalists?|news\w*|broadcast\w*",
    "political": r"political parties|election\w*|campaign committee|politicians?",
    "retail": r"retail\w*",
    "technology": r"technology|high.tech|IT service\w*|software|semiconductor\w*|internet service|managed service providers?",
    "telecommunications": r"telecom\w*",
    "think-tanks": r"think tanks?",
    "transportation": r"transportation|shipping|maritime|logistics",
}

MOTIVATIONS: dict[str, str] = {
    "espionage": r"espionage|intelligence collection|surveillance",
    "financial": r"financially[- ]motivated|cyber ?crim\w*|ransomware|financial gain|for profit",
    "destructive": r"destructive|wipers?|sabotage",
    "influence": r"influence operations?|hack-and-leak|information operations?|influence group",
}

HEDGES = (
    "suspected",
    "likely",
    "believed",
    "assessed",
    "alleged",
    "possibly",
    "probably",
    "reportedly",
    "thought",
    "appears",
    "not definite",
    "could",
    "not been confirmed",
)

TARGET_WORDS = re.compile(
    r"\b(target\w*|against|victims?|compromis\w*|attack\w*|focus\w*|interested in|"
    r"intrusions?|operations? in|spearphish\w*|breach\w*)\b",
    re.I,
)

ABBREVIATIONS = ("U.S", "U.K", "e.g", "i.e", "Inc", "Ltd", "Corp", "Co", "No", "St", "vs", "Jr", "Dr", "Mr")


# --------------------------------------------------------------------------
# Metin temizligi ve cumlelere bolme
# --------------------------------------------------------------------------
_LINK = re.compile(r"\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)")
_CITATION = re.compile(r"\s*\(Citation:[^)]*\)")
_TAG = re.compile(r"</?code>")


def clean(text: str) -> str:
    text = _LINK.sub(r"\1", text or "")
    text = _CITATION.sub("", text)
    text = _TAG.sub("", text)
    paragraphs = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n\s*\n", text)]
    return "\n\n".join(p for p in paragraphs if p)


def citations(text: str) -> list[str]:
    return [m.strip() for m in re.findall(r"\(Citation:\s*([^)]*)\)", text or "")]


def sentences(text: str) -> list[str]:
    out: list[str] = []
    for paragraph in text.split("\n\n"):
        parts = re.split(r"(?<=[.!?])\s+(?=[A-Z\"“(])", paragraph)
        buf = ""
        for part in parts:
            buf = f"{buf} {part}" if buf else part
            if any(buf.endswith(a + ".") for a in ABBREVIATIONS):
                continue
            out.append(buf.strip())
            buf = ""
        if buf:
            out.append(buf.strip())
    return out


def _names_regex(table: dict[str, tuple[str, ...]]) -> tuple[re.Pattern[str], dict[str, str]]:
    lookup: dict[str, str] = {}
    for code, names in table.items():
        for name in names:
            lookup[name] = code
    ordered = sorted(lookup, key=lambda n: (-len(n), n))
    pattern = r"(?<![\w-])(" + "|".join(re.escape(n) for n in ordered) + r")(?:'s)?(?![\w])"
    return re.compile(pattern), lookup


COUNTRY_RE, COUNTRY_LOOKUP = _names_regex(COUNTRIES)
REGION_RE, REGION_LOOKUP = _names_regex(REGIONS)

# Sifattan sonra gelen ve kokeni bildiren ekler: "China-based", "Iranian-sponsored".
_SUFFIX = re.compile(
    r"^\s?(?:\([A-Z]{2,5}\))?\s?(?:[-–]\s?|\s)(based|sponsored|nexus|linked|aligned|related|backed|affiliated|"
    r"state[- ]sponsored|state[- ]backed|origins?)\b"
)
# Ulke adindan once gelip kokeni bildiren ifadeler.
_PREFIX_WORDS = (
    r"attributed to|in association with|associated with|on behalf of|linked to|nexus to|affiliated with|"
    r"conducted by|operated by|element within|sponsored by|backed by|originating (?:in|from)|based in|"
    r"operat\w* (?:out of|from)|origins? in|link between this group and"
)
#: Kokeni baskasina ait olan nesneler: "malware attributed to", "other actors affiliated with".
_OTHER_SUBJECT = re.compile(
    r"\b(?:(?:other|multiple|several)\s+(?:[\w-]+\s+)?(?:actors|groups)|malware|tools?|software|intrusions?|"
    r"individuals|people|organizations|entities|targets|victims)\s+$"
)
_PREFIX = re.compile(
    r"(" + _PREFIX_WORDS + r")\s+(?:the\s+)?(?:(?:actors|elements|personnel) operating out of\s+)?"
    r"((?:[\w'’-]+\s+){0,4}?)$"
)
_SUBJECT = re.compile(r"\b(?:is|are|was|were|be|been|being|as|have)\b(?!.*\b(?:is|are|was|were|be|been|being|as|have)\b)")
_ADJECTIVES = {
    "a", "an", "one", "of", "the", "suspected", "likely", "alleged", "possible", "probable", "sophisticated",
    "long-standing", "destructive", "native", "with", "to", "have", "state", "apparently", "reportedly",
}


def _hedge(pre: str) -> list[str]:
    low = pre.lower()
    return [h for h in HEDGES if re.search(r"\b" + re.escape(h) + r"\b", low)]


def _attribution(sentence: str, start: int, end: int) -> str | None:
    """Ulke gecisi koken bildiriyorsa kullanilan ifadeyi, degilse None dondurur."""
    norm = sentence.replace("’", "'")
    pre, post = norm[:start], norm[end:]
    if re.match(r"^\s?[-–]?\s?speaking", post):
        return None
    subject = None
    for subject in _SUBJECT.finditer(pre):
        pass
    m = _PREFIX.search(pre)
    if m:
        lead = pre[subject.end() if subject and subject.end() <= m.start() else 0: m.start()]
        if not TARGET_WORDS.search(m.group(2)) and not TARGET_WORDS.search(lead) and not _OTHER_SUBJECT.search(lead):
            return m.group(1)
        return None
    suffix = _SUFFIX.match(post)
    if suffix:
        word = suffix.group(1).replace(" ", "-")
        if word.startswith("origin") or word == "nexus":
            tail = pre[subject.end():] if subject else pre[-40:]
            if not TARGET_WORDS.search(tail):
                return word
            return None
        tail = pre[subject.end():] if subject else pre
        if subject is not None and not TARGET_WORDS.search(tail) and len(tail) < 60:
            return word if word.startswith("state") else "-" + word
        return None
    # "X is a (suspected) Chinese threat group"
    if subject is not None:
        tail = pre[subject.end():].strip()
        words = [w for w in tail.split() if w]
        if words and all(w.lower().strip(",") in _ADJECTIVES for w in words):
            if re.match(
                r"^\s(?:[\w-]+\s){0,3}?(?:cyber|threat|group|actor|APT|espionage|state|cybercriminal|"
                r"criminal|activity|intelligence|hack)",
                post,
            ):
                return "is a"
    return None


def _target_context(sentence: str, m: re.Match[str]) -> bool:
    """Hedef sozcugu adin onunde ("targeted ... Japan") ya da hemen ardinda ("Turkish targets") mi?"""
    if TARGET_WORDS.search(sentence[: m.start()]):
        return True
    return bool(re.match(r"^\s+(?:[\w-]+\s+)?(?:targets?|victims?)\b", sentence[m.end():]))


def extract(name: str, description: str) -> dict[str, object]:
    sents = sentences(description)
    attributed: list[dict[str, object]] = []
    targets: dict[str, dict[str, object]] = {}
    region_origin = None
    seen_attr: set[str] = set()

    for sentence in sents:
        norm = sentence.replace("’", "'")
        is_target_sentence = bool(TARGET_WORDS.search(sentence))
        attr_spans: list[tuple[int, int]] = []
        for m in COUNTRY_RE.finditer(norm):
            code = COUNTRY_LOOKUP[m.group(1)]
            how = _attribution(sentence, m.start(), m.end())
            if how:
                attr_spans.append((m.start(), m.end()))
                if code not in seen_attr:
                    seen_attr.add(code)
                    wording = _hedge(norm[: m.start()]) + [how]
                    attributed.append({"value": code, "sentence": sentence, "wording": wording, "matched": m.group(0)})
            elif is_target_sentence and code not in targets and _target_context(norm, m):
                if not re.match(r"^\s?[-–]?\s?speaking", norm[m.end():]):
                    targets[code] = {"value": code, "kind": "country", "sentence": sentence, "matched": m.group(0)}
        for m in REGION_RE.finditer(norm):
            if any(s <= m.start() < e for s, e in attr_spans):
                continue
            code = REGION_LOOKUP[m.group(1)]
            how = _attribution(sentence, m.start(), m.end())
            if how and region_origin is None and not attributed:
                region_origin = {"value": code, "sentence": sentence, "wording": _hedge(norm[: m.start()]) + [how],
                                 "matched": m.group(0)}
            elif not how and is_target_sentence and code not in targets and _target_context(norm, m):
                targets[code] = {"value": code, "kind": "region", "sentence": sentence, "matched": m.group(0)}

    # Atfedilen ulke ayni zamanda hedefse hedef listesinde yalnizca baska bir cumlede hedef olarak gectiyse kalir.
    for item in attributed:
        t = targets.get(item["value"])
        if t and t["sentence"] == item["sentence"]:
            del targets[item["value"]]

    sponsor = _sponsor(name, sents, attributed)

    active_since = None
    year_re = re.compile(
        r"\b((?:has been |have been |been |was |were )?(?:active|operating|operated|operational|observed)?\s*"
        r"(?:since|as early as|first observed in|first seen in)\s+(?:at least\s+)?(?:as early as\s+)?"
        r"(?:(?:early|late|mid)[- ]?)?(?:(?:January|February|March|April|May|June|July|August|September|October|"
        r"November|December)\s+)?((?:19|20)\d{2}))\b"
    )
    for sentence in sents:
        m = year_re.search(sentence)
        if m:
            phrase = m.group(1).strip()
            wording = re.sub(r"\s*(?:(?:early|late|mid)[- ]?)?(?:[A-Z][a-z]+\s+)?(?:19|20)\d{2}$", "", phrase)
            active_since = {"value": int(m.group(2)), "sentence": sentence, "wording": wording.strip()}
            break

    sectors: list[dict[str, object]] = []
    for key, pattern in SECTORS.items():
        rx = re.compile(r"\b(?:" + pattern + r")\b", re.I)
        for sentence in sents:
            if TARGET_WORDS.search(sentence):
                m = rx.search(sentence)
                if m and not _sector_is_self(sentence, m):
                    sectors.append({"value": key, "sentence": sentence, "matched": m.group(0)})
                    break

    motivations: list[dict[str, object]] = []
    for key, pattern in MOTIVATIONS.items():
        rx = re.compile(r"\b(?:" + pattern + r")\b", re.I)
        for sentence in sents:
            m = rx.search(sentence)
            if m:
                motivations.append({"value": key, "sentence": sentence, "matched": m.group(0)})
                break

    return {
        "country": attributed[0] if attributed else None,
        "countries": attributed,
        "region_origin": region_origin,
        "sponsor": sponsor,
        "active_since": active_since,
        "sectors": sectors,
        "targets": sorted(targets.values(), key=lambda t: (t["kind"], t["value"])),
        "motivations": motivations,
    }


_ORGAN = re.compile(
    r"(?:" + _PREFIX_WORDS + r")\s+(?:the\s+)?(?:(?!\b(?:since|target\w*|that|active)\b)[^.;])*?(?:Ministry|General Staff|Federal Security|Foreign Intelligence|"
    r"Revolutionary Guard|Liberation Army|PLA|Reconnaissance General Bureau|General Directorate|government|"
    r"Regime|intelligence service|Intelligence Service|Unit \d+|GRU|FSB|SVR|MSS|MOIS|IRGC)[^.;]*?"
    r"(?=\s+(?:and (?:is|has)|that has|since|through the|and an affiliated|based on|but)\b|[.;,]|$)"
)


def _sponsor(name: str, sents: list[str], attributed: list[dict[str, object]]) -> dict[str, object] | None:
    """Devlet kurumu ya da 'state-sponsored' ifadesi; kanit cumlesiyle birlikte."""
    for sentence in sents:
        norm = sentence.replace("’", "'")
        for m in _ORGAN.finditer(norm):
            subject = None
            for subject in _SUBJECT.finditer(norm[: m.start()]):
                pass
            lead = norm[subject.end() if subject else 0: m.start()]
            if TARGET_WORDS.search(lead) or _OTHER_SUBJECT.search(lead) or re.search(r"\bnot\b", norm[max(0, m.start() - 40): m.start()]):
                continue
            keyword = re.match(_PREFIX_WORDS, m.group(0)).group(0)
            return {"text": sentence[m.start(): m.end()].strip(), "sentence": sentence,
                    "wording": _hedge(norm[: m.start()]) + [keyword]}
    for item in attributed:
        sentence = item["sentence"]
        m = re.search(re.escape(item["matched"].replace("'", "’") if item["matched"] not in sentence else item["matched"])
                      + r"(?:\s*\([A-Z]+\))?[\s–-]*(?:state[- ])?(?:sponsored|backed)", sentence)
        if m:
            return {"text": m.group(0), "sentence": sentence,
                    "wording": _hedge(sentence[: m.start()]) + ["state-sponsored" if "state" in m.group(0) else "-sponsored"]}
    for sentence in sents:
        if not re.match(re.escape(name) + r" (?:is|are)\b", sentence):
            continue
        m = re.search(r"(?:(?:likely|suspected)\s+)?state[- ](?:sponsored|backed)|[A-Z]\w+-affiliated", sentence)
        if m:
            return {"text": m.group(0), "sentence": sentence,
                    "wording": _hedge(sentence[: m.start()]) + (["-affiliated"] if "affiliated" in m.group(0) else ["state-sponsored"])}
    return None


def _sector_is_self(sentence: str, m: re.Match[str]) -> bool:
    """'Iranian government', 'financially motivated' gibi grubun kendisini anlatan gecisler sektor degildir."""
    before = sentence[max(0, m.start() - 40): m.start()]
    after = sentence[m.end(): m.end() + 20]
    word = m.group(0).lower()
    if word.startswith("financ") and re.match(r"^\w*[- ]motivated", sentence[m.start():]):
        return True
    if word.startswith("financ") and re.match(r"^ly", after):
        return True
    if word.startswith("government") or word.startswith("ministr") or word in ("military",):
        if re.search(r"(attributed to|on behalf of|associated with|nexus to|element within|conducted by|linked to|"
                     r"sponsored by|of the|by the)\s+(?:the\s+)?[\w'’ -]{0,40}$", before):
            return True
        if re.search(r"(Iranian|Chinese|Russian|North Korean|Iran's|China's|Russia's|Lebanese)\s+$", before):
            return True
    if word.startswith("intelligence"):
        return True
    return False


# --------------------------------------------------------------------------
# STIX okuma
# --------------------------------------------------------------------------
def _live(obj: dict) -> bool:
    return not obj.get("revoked") and not obj.get("x_mitre_deprecated")


def _attack_id(obj: dict) -> tuple[str | None, str | None]:
    for ref in obj.get("external_references", []):
        if ref.get("source_name") == "mitre-attack":
            return ref.get("external_id"), ref.get("url")
    return None, None


def _date(value: str | None) -> str | None:
    return value[:10] if value else None


def build(stix_path: str) -> dict[str, object]:
    with open(stix_path, encoding="utf-8") as fh:
        bundle = json.load(fh)
    objects = bundle["objects"]
    by_id = {o["id"]: o for o in objects}

    collection = next(o for o in objects if o["type"] == "x-mitre-collection")
    marking = next(
        (o for o in objects if o["type"] == "marking-definition" and o.get("definition_type") == "statement"), None
    )
    dataset_version = collection.get("x_mitre_version")

    tactics: dict[str, dict[str, object]] = {}
    for o in objects:
        if o["type"] == "x-mitre-tactic" and _live(o):
            tid, url = _attack_id(o)
            tactics[o["x_mitre_shortname"]] = {"id": tid, "name": o["name"], "url": url}
    matrix = next(o for o in objects if o["type"] == "x-mitre-matrix")
    tactic_order = [by_id[ref]["x_mitre_shortname"] for ref in matrix.get("tactic_refs", []) if ref in by_id]

    techniques_all: dict[str, dict[str, object]] = {}
    stix_to_tech: dict[str, str] = {}
    for o in objects:
        if o["type"] == "attack-pattern" and _live(o):
            tid, url = _attack_id(o)
            if not tid:
                continue
            stix_to_tech[o["id"]] = tid
            techniques_all[tid] = {
                "name": o["name"],
                "tactics": sorted(
                    {p["phase_name"] for p in o.get("kill_chain_phases", []) if p.get("kill_chain_name") == "mitre-attack"},
                    key=lambda s: tactic_order.index(s) if s in tactic_order else 99,
                ),
                "parent": tid.split(".")[0] if o.get("x_mitre_is_subtechnique") else None,
                "url": url,
            }

    software_all: dict[str, dict[str, object]] = {}
    stix_to_sw: dict[str, str] = {}
    for o in objects:
        if o["type"] in ("malware", "tool") and _live(o):
            sid, _ = _attack_id(o)
            if sid:
                stix_to_sw[o["id"]] = sid
                software_all[sid] = {"name": o["name"], "type": o["type"]}

    groups_raw = {o["id"]: o for o in objects if o["type"] == "intrusion-set" and _live(o)}
    campaigns_raw = {o["id"]: o for o in objects if o["type"] == "campaign" and _live(o)}

    g_tech: dict[str, set[str]] = {k: set() for k in groups_raw}
    g_sw: dict[str, set[str]] = {k: set() for k in groups_raw}
    g_camp: dict[str, set[str]] = {k: set() for k in groups_raw}
    for r in objects:
        if r["type"] != "relationship" or not _live(r):
            continue
        src, dst, kind = r["source_ref"], r["target_ref"], r["relationship_type"]
        if kind == "uses" and src in groups_raw:
            if dst in stix_to_tech:
                g_tech[src].add(stix_to_tech[dst])
            elif dst in stix_to_sw:
                g_sw[src].add(stix_to_sw[dst])
        elif kind == "attributed-to" and dst in groups_raw and src in campaigns_raw:
            g_camp[dst].add(src)

    used_tech: set[str] = set()
    used_sw: set[str] = set()
    groups: list[dict[str, object]] = []
    for stix_id, o in groups_raw.items():
        gid, url = _attack_id(o)
        aliases = [a for a in o.get("aliases", []) if a != o["name"]]
        alias_refs: dict[str, list[str]] = {}
        references: dict[str, dict[str, str]] = {}
        for ref in o.get("external_references", []):
            src = ref.get("source_name")
            if src == "mitre-attack":
                continue
            if ref.get("url"):
                references[src] = {"name": src, "url": ref["url"], "title": ref.get("description", "")}
            elif src in o.get("aliases", []):
                alias_refs[src] = citations(ref.get("description", ""))
        techs = sorted(g_tech[stix_id])
        used_tech.update(techs)
        sws = sorted(g_sw[stix_id], key=lambda s: int(s[1:]))
        used_sw.update(sws)
        camps = []
        for cid in g_camp[stix_id]:
            c = campaigns_raw[cid]
            cam_id, cam_url = _attack_id(c)
            camps.append({
                "id": cam_id,
                "name": c["name"],
                "first_seen": _date(c.get("first_seen")),
                "last_seen": _date(c.get("last_seen")),
                "url": cam_url,
                "description": clean(c.get("description", "")),
            })
        camps.sort(key=lambda c: (c["first_seen"] or "", c["id"]))
        description = clean(o.get("description", ""))
        groups.append({
            "id": gid,
            "name": o["name"],
            "aliases": aliases,
            "alias_refs": alias_refs,
            "url": url,
            "description": description,
            "techniques": techs,
            "software": sws,
            "campaigns": camps,
            "references": sorted(references.values(), key=lambda r: r["name"].lower()),
            "extracted": extract(o["name"], description),
            "modified": _date(o.get("modified")),
            "dataset_version": dataset_version,
        })
    groups.sort(key=lambda g: int(g["id"][1:]))

    # Tablo veri setindeki tum canli teknikleri tasir: katalog disi aktorler de grup
    # kullanmasa bile gercek bir ATT&CK kimligine atif yapabilsin.
    techniques = {k: techniques_all[k] for k in sorted(techniques_all)}
    software = {k: software_all[k] for k in sorted(used_sw, key=lambda s: int(s[1:]))}

    return {
        "format": FORMAT_VERSION,
        "dataset": {
            "name": collection.get("name"),
            "version": dataset_version,
            "modified": _date(collection.get("modified")),
            "copyright": (marking or {}).get("definition", {}).get("statement"),
        },
        "tactic_order": tactic_order,
        "tactics": tactics,
        "techniques": techniques,
        "software": software,
        "groups": groups,
    }


def serialize(data: dict[str, object]) -> str:
    return json.dumps(data, ensure_ascii=False, sort_keys=True, indent=1) + "\n"


def main(argv: list[str]) -> int:
    args = argv[1:]
    out_path = OUT_PATH
    if len(args) == 3 and args[1] == "--out":
        out_path = args[2]
    elif len(args) != 1:
        print("kullanim: python -I tools/build-adversaries.py <enterprise-attack.json> [--out <cikti.json>]",
              file=sys.stderr)
        return 2
    data = build(args[0])
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    text = serialize(data)
    with open(out_path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    groups = data["groups"]
    ex = [g["extracted"] for g in groups]
    print(f"{len(groups)} grup, {len(data['techniques'])} teknik, {len(data['software'])} yazilim -> {out_path}")
    print(f"  {len(text.encode('utf-8')) / 1024:.0f} KB")
    print(f"  ulke: {sum(1 for e in ex if e['country'])}, bolgesel koken: {sum(1 for e in ex if e['region_origin'])}, "
          f"sponsor: {sum(1 for e in ex if e['sponsor'])}, yil: {sum(1 for e in ex if e['active_since'])}, "
          f"sektor: {sum(1 for e in ex if e['sectors'])}, hedef: {sum(1 for e in ex if e['targets'])}, "
          f"motivasyon: {sum(1 for e in ex if e['motivations'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))

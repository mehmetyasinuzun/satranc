"""Vaka sorulari: dusman kadrosundan dedektif sorulari uretir, puanlar, tekrar planlar.

Oyuncu bir olayin izlerine (teknikler, hedefler, donem) bakip arkasindaki
dusmani bulur; takma ad, ulke atfi, teknik ve zaman cizelgesi sorulari da
ayni kadrodan cikar. Kural: **uydurma yok**. Bir soru yalnizca verinin
cevabi tasidigi yerde sorulur ve her secenek veriyle sinanir:

* ``incident``    : teknik + hedef ipuclari -> dusman. Dogru grup her ipucuna
  uyar; her celdirici en az bir teknik ipucunu karsilamaz. Eleyen ipucu her
  zaman tekniktir: sektor/hedef bilgisi aciklamadan cikarildigi icin "kayitta
  gecmiyor" onlar icin cok zayif bir kanit olurdu, baglam olarak verilir.
  Teknik ailesi gozetilir: ipucu T1566.001 ise T1566 kaydi olan grup elenmez.
* ``alias``       : takma ad -> dusman (``alias``) ve dusman -> takma ad
  (``alias_reverse``). Yalnizca kadroda tek sahibi olan adlar sorulur.
* ``attribution`` : dusman -> ulke. Yalnizca atfedilmis ulkesi olan kayitlar;
  aciklama kanit cumlesini ve ifadeyi ("suspected", "-sponsored") alintilar.
* ``technique``   : dusman -> kayitli teknik (``technique``) ve teknik ->
  dusman (``technique_reverse``, yalnizca az grupta gorulen teknikler).
* ``timeline``    : "en az su yildan beri" yili (``since``), operasyon /
  kampanya yili (``event_year``), operasyon -> dusman (``event_actor``).

Zorluk: 1 = 24 Turkce dosyali grup, celdiriciler belirgin farkli (baska
ulke, baska amac); 2 = tum kadro, rastgele celdiriciler; 3 = tum kadro,
yakin komsular (ayni ulke, ortusen teknikler).

Soru sozlugu cevabi tasimaz. ``grade`` soruyu ``params`` alanindan yeniden
uretir, gelen sozlukle karsilastirir (degistirilmisse ``ValueError``) ve cevabi
oradan hesaplar; istemcide gizli cevap saklamak gerekmez.

Teknik ipuclari ve teknik secenekleri Turkce sozlukten (``core.adversary.technique_info``)
tek satirlik bir ozet (``summary_tr``) ve ATT&CK sayfasi (``attack_url``) tasir.
Bunlar yalnizca gosterim icindir: karsilastirmada yok sayilir, boylece bu alanlar
eklenmeden once verilmis sorular da, sozluk metni sonradan duzeltildiginde verilmis
sorular da puanlanabilir. Puanlama aciklamasi teknigi Turkce anlatir: ne oldugu,
neden bu dusmana uydugu, savunmanin onu nasil fark ettigi ve ATT&CK baglantisi.

Aralikli tekrar ``training.srs`` (SM-2) ile, kart basina bir dusman + soru
turu. Fonksiyonlar duz sozlukler uzerinde calisir; saklamak cagirana kalir.
Zaman damgalari Unix saniyesidir.
"""

from __future__ import annotations

import copy
import hashlib
import json
import os
import random
import re
import threading
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Iterable, Optional

from core import adversary
from profiling.intel import wilson
from training import srs

VERSION = 1

KINDS = ("incident", "alias", "attribution", "technique", "timeline")
DIFFICULTIES = (1, 2, 3)

KIND_TR = {
    "incident": "Olay",
    "alias": "Takma ad",
    "attribution": "Ülke atfı",
    "technique": "Teknik",
    "timeline": "Zaman çizelgesi",
}

#: Dogru cevabin taban puani, zorluga gore.
BASE_POINTS = {1: 100, 2: 150, 3: 200}
#: Hiz bonusunun tavani, taban puanin orani olarak (aninda cevapta tam bonus).
SPEED_BONUS_SHARE = 0.5
#: Hiz bonusu bu sure gectikce yariya iner (ms).
SPEED_HALF_LIFE_MS = 10_000
#: Yanlis cevabin cezasi, taban puanin orani olarak (puan bu kadar duser).
WRONG_PENALTY_SHARE = 0.25

#: ``technique_reverse`` icin bir teknik en fazla bu kadar grupta kayitliysa sorulur.
RARE_TECHNIQUE_MAX = 6

#: Kesin olmayan atif ifadeleri.
HEDGES = ("suspected", "likely", "assessed", "believed", "appears", "could")

#: Yalnizca gosterim icin olan alanlar: soru dogrulanirken ipucu ve seceneklerden cikarilir.
DISPLAY_KEYS = ("summary_tr", "attack_url")

NOTE_ABSENCE = ("Not: Bir tekniğin kayıtta olmaması, düşmanın onu hiç kullanmadığını değil, "
                "bu kullanımın raporlanmadığını gösterir.")

_OPAQUE_CAMPAIGN = re.compile(r"^C\d{4}$")


# --------------------------------------------------------------------------
# Dizin
# --------------------------------------------------------------------------
@dataclass
class _Actor:
    id: str
    name: str
    kind: str
    url: Optional[str]
    names: list[str]
    aliases: list[dict]
    country: Optional[str] = None
    countries: set = field(default_factory=set)
    country_ev: Optional[dict] = None
    motivations: dict = field(default_factory=dict)
    sectors: dict = field(default_factory=dict)
    targets: dict = field(default_factory=dict)
    since: Optional[dict] = None
    techniques: set = field(default_factory=set)
    sub_roots: set = field(default_factory=set)
    events: list = field(default_factory=list)
    signature: dict = field(default_factory=dict)
    has_dossier: bool = False

    @property
    def is_attack(self) -> bool:
        return self.kind == adversary.KIND_ATTACK


def _norm(text: str) -> str:
    lowered = (text or "").casefold().replace("ı", "i")
    decomposed = unicodedata.normalize("NFKD", lowered)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return re.sub(r"[^0-9a-z$@]+", "", stripped)


def _root(tid: str) -> str:
    return tid.split(".")[0]


def _has_family(actor: _Actor, tid: str) -> bool:
    """Grup bu teknigi, ust teknigini (ipucu alt teknikse) ya da bir alt teknigini (ipucu ust teknikse) kaydetmis mi."""
    if tid in actor.techniques:
        return True
    if "." in tid:
        return _root(tid) in actor.techniques
    return tid in actor.sub_roots


class _Index:
    def __init__(self) -> None:
        roster = adversary.all_groups(include_extra=True)
        self.dataset = adversary.attribution()["dataset"]
        self.tech: dict[str, dict] = {}
        self.actors: list[_Actor] = []
        for row in roster:
            if row["kind"] == adversary.KIND_ATTACK:
                self.actors.append(self._attack(row["id"]))
            else:
                self.actors.append(self._extra(row["id"]))
        self.by_id = {a.id: a for a in self.actors}
        self.attack = [a for a in self.actors if a.is_attack]
        self.dossier_ids = {a.id for a in self.attack if a.has_dossier}
        self.usage: Counter = Counter(t for a in self.attack for t in a.techniques)
        self.owners: dict[str, set] = {}
        for a in self.actors:
            for name in a.names:
                n = _norm(name)
                if n:
                    self.owners.setdefault(n, set()).add(a.id)
        self.country_count: Counter = Counter(a.country for a in self.attack if a.country)
        event_owners: Counter = Counter()
        for a in self.actors:
            for ev in a.events:
                if ev.get("campaign_id"):
                    event_owners[ev["campaign_id"]] += 1
        self.shared_campaigns = {c for c, n in event_owners.items() if n > 1}
        years = [e["year"] for a in self.actors for e in a.events] + [a.since["year"] for a in self.attack if a.since]
        self.max_year = max(years)

    def _attack(self, gid: str) -> _Actor:
        # Kadro kayitlari salt okunur kullanilir: ``adversary.get``/``dossier`` her cagrida
        # derin kopya uretir ve indeksin kurulus suresinin cogu buydu (#24). Indeks bu
        # kayitlari degistirmez; tuttugu her yapi burada yeniden kurulur.
        rec = adversary._lookup(gid)
        refs = {r["name"]: r["url"] for r in rec.get("references", []) if r.get("url")}
        page = {"name": f"MITRE ATT&CK {gid}", "url": rec["url"]}
        hand = adversary._data().dossiers.get(gid)
        dsrc = {s["name"]: s["url"] for s in (hand or {}).get("sources", [])}

        def cite(names: Iterable[str]) -> list[dict]:
            out = []
            for n in names:
                if n == "attack":
                    out.append(page)
                elif n in dsrc:
                    out.append({"name": n, "url": dsrc[n]})
                elif n in refs:
                    out.append({"name": n, "url": refs[n]})
            return out

        aliases: dict[str, dict] = {}
        for alias in rec.get("aliases", []):
            src = [page] + cite(rec.get("alias_refs", {}).get(alias, []))
            aliases[alias] = {"alias": alias, "sources": src}
        for alias in (hand or {}).get("aliases", []):
            entry = aliases.setdefault(alias["alias"], {"alias": alias["alias"], "sources": []})
            entry["sources"] = _dedupe(entry["sources"] + cite(alias.get("cite", [])))
        ext = rec["extracted"]
        actor = _Actor(
            id=gid, name=rec["name"], kind=adversary.KIND_ATTACK, url=rec["url"],
            names=[rec["name"], *aliases], aliases=list(aliases.values()), has_dossier=hand is not None,
        )
        if ext.get("country"):
            c = ext["country"]
            actor.country = c["value"]
            actor.countries = {x["value"] for x in ext.get("countries", [])} | {c["value"]}
            actor.country_ev = {"quote": c["sentence"], "wording": list(c.get("wording", [])),
                                "matched": c.get("matched"), "sources": [page]}
        for m in ext.get("motivations", []):
            actor.motivations.setdefault(m["value"], m["sentence"])
        for s in ext.get("sectors", []):
            actor.sectors.setdefault(s["value"], s["sentence"])
        for t in ext.get("targets", []):
            actor.targets.setdefault(t["value"], (t["kind"], t["sentence"]))
        if ext.get("active_since"):
            s = ext["active_since"]
            actor.since = {"year": int(s["value"]), "sentence": s["sentence"], "wording": s.get("wording", "")}
        for t in adversary.techniques(gid):
            if not t["known"]:
                continue
            actor.techniques.add(t["id"])
            if t["parent"]:
                actor.sub_roots.add(t["parent"])
            if t["id"] not in self.tech:
                gloss = adversary._techniques_tr()["techniques"].get(t["id"]) or {}
                self.tech[t["id"]] = {"name": t["name"], "tactics": t["tactics"], "url": t["url"],
                                      "summary_tr": gloss.get("summary_tr", ""),
                                      "explain_tr": gloss.get("explain_tr", ""),
                                      "detect_tr": gloss.get("detect_tr", "")}
        for sig in (hand or {}).get("signature_techniques", []):
            if sig["id"] in actor.techniques:
                actor.signature[sig["id"]] = {"why": sig["why"], "sources": cite(sig.get("cite", []))}
        seen: set[str] = set()
        for camp in rec.get("campaigns", []):
            if not camp.get("first_seen"):
                continue
            seen.add(_norm(camp["name"]))
            actor.events.append({
                "name": camp["name"], "year": int(camp["first_seen"][:4]), "origin": "campaign",
                "campaign_id": camp["id"], "first_seen": camp["first_seen"], "last_seen": camp.get("last_seen"),
                "sources": [{"name": f"MITRE ATT&CK {camp['id']}", "url": camp["url"]}],
            })
        for op in (hand or {}).get("operations", []):
            if not isinstance(op.get("year"), int) or _norm(op["name"]) in seen:
                continue
            seen.add(_norm(op["name"]))
            actor.events.append({"name": op["name"], "year": op["year"], "origin": "dossier",
                                 "text": op["text"], "sources": cite(op.get("cite", []))})
        return actor

    def _extra(self, xid: str) -> _Actor:
        rec = adversary.get(xid)
        aliases = [{"alias": a["alias"], "sources": [{"name": a["alias"], "url": a["source_url"]}]}
                   for a in rec.get("aliases", []) if a.get("source_url")]
        actor = _Actor(id=xid, name=rec["name"], kind=rec["kind"], url=None,
                       names=[rec["name"], *[a["alias"] for a in rec.get("aliases", [])]], aliases=aliases)
        parent = rec.get("parent") or {}
        if rec.get("country") and parent.get("source_url"):
            source_name = next((f.get("source_name") for f in rec.get("facts", [])
                                if f.get("source_url") == parent["source_url"] and f.get("source_name")), None)
            actor.country = rec["country"]
            actor.countries = {rec["country"]}
            actor.country_ev = {"parent": parent["text"], "wording": [],
                                "sources": [{"name": source_name or "Kaynak", "url": parent["source_url"]}]}
        # Katalog disi birimler teknik ve olay sorularina girmez: kaynakli teknik listeleri
        # bir iki kayittan ibaret, "kayitta yok" onlar icin anlamsiz olur.
        return actor


def _dedupe(sources: Iterable[dict]) -> list[dict]:
    out, seen = [], set()
    for s in sources:
        if s.get("url") and s["url"] not in seen:
            seen.add(s["url"])
            out.append({"name": s["name"], "url": s["url"]})
    return out


_index: Optional[_Index] = None
_items_cache: dict[tuple[str, int], list[tuple]] = {}
_catalog_cache: Optional[dict] = None
_lock = threading.RLock()


def _ix() -> _Index:
    global _index
    with _lock:
        if _index is None:
            _index = _Index()
        return _index


# --------------------------------------------------------------------------
# Yardimcilar
# --------------------------------------------------------------------------
def _page(actor: _Actor) -> dict:
    return {"name": f"MITRE ATT&CK {actor.id}", "url": actor.url}


def _tech_label(tid: str) -> str:
    return f"{tid} {_ix().tech[tid]['name']}"


def _tech_clue(tid: str) -> dict:
    """Teknik ipucu: Ingilizce kimlik ve ad etikette; Turkce ozet ve ATT&CK sayfasi gosterim alanlarinda."""
    info = _ix().tech[tid]
    return {"type": "technique", "id": tid, "name": info["name"], "tactics": list(info["tactics"]),
            "label": f"{tid} {info['name']}", "summary_tr": info["summary_tr"], "attack_url": info["url"]}


def _tech_fit(tid: str, subject: _Actor) -> str:
    """Teknigin bu dusmana neden uydugu, Turkce ozetiyle."""
    line = f"{_tech_label(tid)}: {subject.name} için ATT&CK kaydında var."
    summary = _ix().tech[tid]["summary_tr"]
    return f"{line} Kısaca: {summary}" if summary else line


def _teach(tid: str, subject: _Actor) -> dict:
    """Aciklamada teknigi ogreten kayit: ne oldugu, neden uydugu, nasil fark edildigi, ATT&CK sayfasi."""
    info = _ix().tech[tid]
    out = {"id": tid, "name": info["name"], "url": info["url"], "summary_tr": info["summary_tr"],
           "explain_tr": info["explain_tr"], "detect_tr": info["detect_tr"],
           "fits": f"{subject.name} için ATT&CK kaydında var."}
    if tid in subject.signature:
        out["dossier_note"] = subject.signature[tid]["why"]
    return out


def _alias_ok(actor: _Actor, alias: str) -> bool:
    """Takma ad soruya uygun mu: kadroda tek sahibi var, grubun adini ele vermiyor."""
    n, own = _norm(alias), _norm(actor.name)
    if len(n) < 3 or _ix().owners.get(n) != {actor.id}:
        return False
    return n not in own and own not in n and _norm(actor.id) not in n


def _sample_names(ids: Iterable[str], limit: int = 3) -> str:
    ix = _ix()
    ordered = sorted(ids, key=lambda g: (g not in ix.dossier_ids, g))
    return ", ".join(ix.by_id[g].name for g in ordered[:limit])


def _similarity(a: _Actor, b: _Actor) -> float:
    same = 1.0 if a.country and a.country == b.country else 0.0
    union = a.techniques | b.techniques
    jac = len(a.techniques & b.techniques) / len(union) if union else 0.0
    return same + jac


def _candidates(subject: _Actor, difficulty: int, rng: random.Random, *, attack_only: bool,
                need=None) -> list[_Actor]:
    """Celdirici dusman adaylari, zorluga gore siralanmis."""
    ix = _ix()
    pool = ix.attack if attack_only or difficulty == 1 else ix.actors
    cands = [a for a in pool if a.id != subject.id and (need is None or need(a))]
    if difficulty == 1:
        first = [a for a in cands if a.id in ix.dossier_ids and a.country != subject.country]
        rng.shuffle(first)
        # Amaci da farkli olanlar once: "belirgin farkli" celdirici.
        first.sort(key=lambda a: bool(set(a.motivations) & set(subject.motivations)))
        rest = [a for a in cands if a not in first and a.country != subject.country]
        rng.shuffle(rest)
        return first + rest
    if difficulty == 2:
        rng.shuffle(cands)
        return cands
    jitter = {a.id: rng.random() for a in cands}
    cands.sort(key=lambda a: (-_similarity(subject, a), jitter[a.id]))
    head = cands[:12]
    rng.shuffle(head)
    return head + cands[12:]


def _finish(rng: random.Random, sub: str, subject: _Actor, prompt: str, clues: list[dict],
            answer: dict, wrong: list[dict], fit: list[str], sources: list[dict],
            note: Optional[str] = None, teach: Optional[list[dict]] = None) -> dict:
    """Secenekleri karistirir, ic soru kaydini olusturur."""
    options = [answer, *wrong]
    rng.shuffle(options)
    public_options = []
    for o in options:
        opt = {"id": o["id"], "label": o["label"]}
        opt.update({k: o[k] for k in DISPLAY_KEYS if o.get(k)})
        public_options.append(opt)
    return {
        "sub": sub, "subject": subject.id, "prompt": prompt, "clues": clues,
        "options": public_options,
        "answer": answer["id"], "fit": fit,
        "why_not": {o["id"]: o["why"] for o in wrong},
        "groups": {o["id"]: o.get("group") for o in options},
        "sources": _dedupe(sources), "note": note, "teach": teach or [],
    }


def _year_options(answer: int, difficulty: int, rng: random.Random) -> list[int]:
    gap = {1: 4, 2: 2, 3: 1}[difficulty]
    pool = [y for y in range(1996, _ix().max_year + 1) if abs(y - answer) >= gap]
    near = sorted(pool, key=lambda y: (abs(y - answer), y))[: 6 if difficulty == 3 else 14]
    rng.shuffle(near)
    picked: list[int] = []
    for y in near:
        if all(abs(y - p) >= gap for p in picked):
            picked.append(y)
        if len(picked) == 3:
            break
    return picked


# --------------------------------------------------------------------------
# Soru kurucular: her biri ya ic soru kaydi ya da None dondurur
# --------------------------------------------------------------------------
def _context_fit(context: list[tuple[str, str]]) -> list[str]:
    """Ayni kanit cumlesine dayanan baglam ipuclarini tek satirda toplar."""
    by_sentence: dict[str, list[str]] = {}
    for label, sentence in context:
        by_sentence.setdefault(sentence, []).append(label)
    out = []
    for sentence, labels in by_sentence.items():
        head = labels[0] if len(labels) == 1 else ", ".join(labels[:-1]) + " ve " + labels[-1]
        out.append(f"{head[0].upper()}{head[1:]}: ATT&CK açıklamasında geçiyor: “{sentence}”")
    return out


def _build_incident(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    ix = _ix()
    subject = ix.by_id[item[1]]
    techs = sorted(subject.techniques)
    if len(techs) < 4 or not (subject.sectors or subject.targets):
        return None

    def prefer(tid: str) -> tuple:
        if difficulty == 1:
            return (tid not in subject.signature, ix.usage[tid], tid)
        if difficulty == 2:
            return (ix.usage[tid], tid)
        return (-ix.usage[tid], tid)

    ordered = sorted(techs, key=prefer)

    def cover(distractors: list[_Actor], limit: int = 4) -> Optional[list[str]]:
        uncovered = {d.id for d in distractors}
        picked: list[str] = []
        while uncovered:
            best, best_cov = None, set()
            for tid in ordered:
                if tid in picked:
                    continue
                cov = {d.id for d in distractors if d.id in uncovered and not _has_family(d, tid)}
                if len(cov) > len(best_cov):
                    best, best_cov = tid, cov
            if best is None or len(picked) >= limit:
                return None
            picked.append(best)
            uncovered -= best_cov
        return picked

    chosen: list[_Actor] = []
    for cand in _candidates(subject, difficulty, rng, attack_only=True, need=lambda a: bool(a.techniques)):
        if cover(chosen + [cand]) is not None:
            chosen.append(cand)
        if len(chosen) == 3:
            break
    if len(chosen) < 3:
        return None
    clue_techs = cover(chosen) or []
    want = 3
    extra = [t for t in ordered if t not in clue_techs]
    if difficulty > 1:
        rng.shuffle(extra)
    clue_techs += extra[: max(0, want - len(clue_techs))]
    clue_techs.sort()

    clues: list[dict] = []
    context: list[tuple[str, str]] = []
    sources = [_page(subject)]
    if subject.targets:
        value = rng.choice(sorted(subject.targets))
        tkind, sentence = subject.targets[value]
        label = adversary.COUNTRY_TR.get(value) if tkind == "country" else adversary.REGION_TR.get(value, value)
        clues.append({"type": "target", "value": value, "target_kind": tkind, "label": f"Hedef: {label}"})
        context.append((f"hedef ({label})", sentence))
    if subject.sectors:
        value = rng.choice(sorted(subject.sectors))
        label = adversary.SECTOR_TR.get(value, value)
        clues.append({"type": "sector", "value": value, "label": f"Hedef sektör: {label}"})
        context.append((f"hedef sektör ({label})", subject.sectors[value]))
    if difficulty == 1 and subject.motivations:
        value = rng.choice(sorted(subject.motivations))
        label = adversary.MOTIVATION_TR.get(value, value)
        clues.append({"type": "motivation", "value": value, "label": f"Amaç: {label}"})
        context.append((f"amaç ({label})", subject.motivations[value]))
    if subject.since and difficulty < 3:
        year = subject.since["year"]
        clues.append({"type": "since", "year": year, "label": f"Bilinen en erken etkinlik yılı: {year}"})
        context.append((f"etkinlik yılı ({year})", subject.since["sentence"]))
    fit = _context_fit(context)
    for tid in clue_techs:
        info = ix.tech[tid]
        clues.append(_tech_clue(tid))
        line = _tech_fit(tid, subject)
        if tid in subject.signature:
            line += f" Türkçe dosyadaki not: {subject.signature[tid]['why']}"
            sources += subject.signature[tid]["sources"]
        fit.append(line)
        sources.append({"name": tid, "url": info["url"]})
    wrong = []
    for d in chosen:
        missing = [t for t in clue_techs if not _has_family(d, t)]
        why = [f"ATT&CK kaydında {', '.join(_tech_label(t) for t in missing)} yok; "
               f"ipuçlarının hepsine uymadığı için elenir."]
        wrong.append({"id": d.id, "label": d.name, "group": d.id, "why": why})
        sources.append(_page(d))
    prompt = ("Bir olay incelemesinde aşağıdaki izler toplandı. ATT&CK kayıtlarına göre "
              "bu izlerin hepsine uyan düşman hangisi?")
    return _finish(rng, "incident", subject, prompt, clues,
                   {"id": subject.id, "label": subject.name, "group": subject.id}, wrong, fit, sources,
                   NOTE_ABSENCE, [_teach(t, subject) for t in clue_techs])


def _build_alias(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    ix = _ix()
    subject = ix.by_id[item[1]]
    entry = next(a for a in subject.aliases if a["alias"] == item[2])
    alias = entry["alias"]
    picked: list[_Actor] = []
    for cand in _candidates(subject, difficulty, rng, attack_only=False):
        if _norm(alias) in {_norm(n) for n in cand.names}:
            continue
        picked.append(cand)
        if len(picked) == 3:
            break
    if len(picked) < 3:
        return None
    wrong = []
    for d in picked:
        known = [a["alias"] for a in d.aliases if _norm(a["alias"]) != _norm(d.name)][:3]
        tail = f" Kayıtlı takma adlarından bazıları: {', '.join(known)}." if known else " Kayıtlı bir takma adı yok."
        wrong.append({"id": d.id, "label": d.name, "group": d.id,
                      "why": [f"Kayıtlı adları arasında “{alias}” yok.{tail}"]})
    fit = [f"“{alias}”, {subject.name} için kayıtlı takma adlardan biri "
           f"(kaynak: {', '.join(s['name'] for s in entry['sources'])})."]
    prompt = f"“{alias}” adı hangi düşmanın takma adlarından biri?"
    clues = [{"type": "alias", "value": alias, "label": f"Takma ad: {alias}"}]
    return _finish(rng, "alias", subject, prompt, clues,
                   {"id": subject.id, "label": subject.name, "group": subject.id}, wrong, fit,
                   entry["sources"])


def _alias_option_id(alias: str) -> str:
    return "a" + hashlib.sha1(alias.encode("utf-8")).hexdigest()[:10]


def _build_alias_reverse(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    ix = _ix()
    subject = ix.by_id[item[1]]
    entry = next(a for a in subject.aliases if a["alias"] == item[2])
    own = _norm(subject.name)
    wrong, sources = [], list(entry["sources"])
    for cand in _candidates(subject, difficulty, rng, attack_only=False):
        usable = [a for a in cand.aliases if _alias_ok(cand, a["alias"]) and own not in _norm(a["alias"])]
        if not usable:
            continue
        other = rng.choice(usable)
        wrong.append({"id": _alias_option_id(other["alias"]), "label": other["alias"], "group": cand.id,
                      "why": [f"{cand.name} için kayıtlı bir takma ad."]})
        sources += other["sources"][:1]
        if len(wrong) == 3:
            break
    if len(wrong) < 3:
        return None
    fit = [f"“{entry['alias']}”, {subject.name} için kayıtlı takma adlardan biri "
           f"(kaynak: {', '.join(s['name'] for s in entry['sources'])})."]
    prompt = f"Aşağıdakilerden hangisi {subject.name} için kullanılan takma adlardan biri?"
    clues = [{"type": "actor", "value": subject.id, "label": f"Düşman: {subject.name}"}]
    return _finish(rng, "alias_reverse", subject, prompt, clues,
                   {"id": _alias_option_id(entry["alias"]), "label": entry["alias"], "group": subject.id},
                   wrong, fit, sources)


def _wording_note(words: list[str]) -> str:
    if not words:
        return ""
    quoted = ", ".join(f"“{w}”" for w in words)
    if any(w in HEDGES for w in words):
        return (f"Kaynak atfı ihtiyatlı bir dille veriyor ({quoted}); bu kesinleşmiş bir hüküm değil, "
                f"bir değerlendirme.")
    return f"Kaynak atfı açık bir dille veriyor ({quoted})."


def _build_attribution(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    ix = _ix()
    subject = ix.by_id[item[1]]
    if not subject.country or not subject.country_ev:
        return None
    codes = [c for c, _ in sorted(ix.country_count.items(), key=lambda kv: (-kv[1], kv[0]))
             if c not in subject.countries]
    if difficulty == 1:
        pool = [c for c in codes if ix.country_count[c] >= 3]
    elif difficulty == 2:
        pool = list(codes)
    else:
        pool = codes[:6]
    rng.shuffle(pool)
    if len(pool) < 3:
        return None
    wrong = []
    for code in pool[:3]:
        name = adversary.country_name(code)
        owners = [a.id for a in ix.attack if a.country == code]
        wrong.append({"id": code, "label": name, "group": None, "why": [
            f"Kayıtta {subject.name} ile {name} arasında bir atıf bağı kurulmuyor. "
            f"{name} ile ilişkilendirilen düşmanlardan bazıları: {_sample_names(owners)}."]})
    ev = subject.country_ev
    if "parent" in ev:
        fit = [f"Bağlı olduğu kurum (kaynakta): “{ev['parent']}”."]
    else:
        fit = [f"Kanıt cümlesi: “{ev['quote']}”"]
        note = _wording_note(ev["wording"])
        if note:
            fit.append(note)
    answer_name = adversary.country_name(subject.country)
    prompt = f"{subject.name} hangi ülkeye atfediliyor?"
    clues = [{"type": "actor", "value": subject.id, "label": f"Düşman: {subject.name}"}]
    return _finish(rng, "attribution", subject, prompt, clues,
                   {"id": subject.country, "label": answer_name, "group": None}, wrong, fit, ev["sources"])


def _build_technique(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    ix = _ix()
    subject, answer = ix.by_id[item[1]], item[2]
    a_tactics = set(ix.tech[answer]["tactics"])
    universe = sorted(t for t in ix.usage if not _has_family(subject, t))
    rng.shuffle(universe)
    if difficulty == 1:
        universe.sort(key=lambda t: bool(set(ix.tech[t]["tactics"]) & a_tactics))
    elif difficulty == 3:
        # Ayni taktikte ve yaygin kullanilan teknikler: en inandirici celdiriciler.
        universe.sort(key=lambda t: (not (set(ix.tech[t]["tactics"]) & a_tactics), -ix.usage[t]))
        head = universe[:15]
        rng.shuffle(head)
        universe = head + universe[15:]
    picked: list[str] = []
    roots = {_root(answer)}
    for t in universe:
        if difficulty < 3 and _root(t) in roots:
            continue
        if t in picked:
            continue
        picked.append(t)
        roots.add(_root(t))
        if len(picked) == 3:
            break
    if len(picked) < 3:
        return None
    wrong = []
    sources = [_page(subject), {"name": answer, "url": ix.tech[answer]["url"]}]
    for t in picked:
        users = [a.id for a in ix.attack if t in a.techniques]
        wrong.append({"id": t, "label": _tech_label(t), "group": None,
                      "summary_tr": ix.tech[t]["summary_tr"], "attack_url": ix.tech[t]["url"], "why": [
            f"{subject.name} için ATT&CK kaydında yok. "
            f"Bu tekniğin kayıtlı olduğu düşmanlardan bazıları: {_sample_names(users)}."]})
        sources.append({"name": t, "url": ix.tech[t]["url"]})
    fit = [_tech_fit(answer, subject)]
    if answer in subject.signature:
        fit.append(f"Türkçe dosyadaki not: {subject.signature[answer]['why']}")
        sources += subject.signature[answer]["sources"]
    prompt = f"Aşağıdaki tekniklerden hangisi {subject.name} için ATT&CK kaydında yer alıyor?"
    clues = [{"type": "actor", "value": subject.id, "label": f"Düşman: {subject.name}"}]
    return _finish(rng, "technique", subject, prompt, clues,
                   {"id": answer, "label": _tech_label(answer), "group": None,
                    "summary_tr": ix.tech[answer]["summary_tr"], "attack_url": ix.tech[answer]["url"]},
                   wrong, fit, sources, NOTE_ABSENCE, [_teach(answer, subject)])


def _build_technique_reverse(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    ix = _ix()
    subject, tid = ix.by_id[item[1]], item[2]
    picked: list[_Actor] = []
    for cand in _candidates(subject, difficulty, rng, attack_only=True,
                            need=lambda a: bool(a.techniques) and not _has_family(a, tid)):
        picked.append(cand)
        if len(picked) == 3:
            break
    if len(picked) < 3:
        return None
    users = ix.usage[tid]
    wrong = [{"id": d.id, "label": d.name, "group": d.id, "why": [
        f"ATT&CK kaydında {tid} yok; bu tekniğin üst ya da alt tekniği de kayıtlı değil."]}
        for d in picked]
    fit = [f"{_tech_fit(tid, subject)} Kadroda bu tekniğin kayıtlı olduğu düşman sayısı: {users}."]
    sources = [_page(subject), {"name": tid, "url": ix.tech[tid]["url"]}]
    if tid in subject.signature:
        fit.append(f"Türkçe dosyadaki not: {subject.signature[tid]['why']}")
        sources += subject.signature[tid]["sources"]
    sources += [_page(d) for d in picked]
    prompt = f"{_tech_label(tid)} tekniği aşağıdaki düşmanlardan hangisinin ATT&CK kaydında yer alıyor?"
    clues = [_tech_clue(tid)]
    return _finish(rng, "technique_reverse", subject, prompt, clues,
                   {"id": subject.id, "label": subject.name, "group": subject.id}, wrong, fit, sources,
                   NOTE_ABSENCE, [_teach(tid, subject)])


def _build_since(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    subject = _ix().by_id[item[1]]
    if not subject.since:
        return None
    year = subject.since["year"]
    years = _year_options(year, difficulty, rng)
    if len(years) < 3:
        return None
    wrong = [{"id": str(y), "label": str(y), "group": None,
              "why": [f"Kaynağın verdiği yıl {y} değil, {year}."]} for y in years]
    fit = [f"ATT&CK açıklaması: “{subject.since['sentence']}”",
           "“Since at least” (en az şu yıldan beri) ifadesi, etkinliğin daha da eskiye gidebileceğini "
           "ama kaynağın bu yıldan önceye dair kanıt sunmadığını anlatır."]
    prompt = f"ATT&CK açıklamasına göre {subject.name} en az hangi yıldan beri etkin?"
    clues = [{"type": "actor", "value": subject.id, "label": f"Düşman: {subject.name}"}]
    return _finish(rng, "since", subject, prompt, clues, {"id": str(year), "label": str(year), "group": None},
                   wrong, fit, [_page(subject)])


def _event_fit(subject: _Actor, ev: dict) -> list[str]:
    if ev["origin"] == "campaign":
        span = ev["first_seen"] + (f" – {ev['last_seen']}" if ev.get("last_seen") else "")
        return [f"ATT&CK kampanya kaydı {ev['campaign_id']} “{ev['name']}”: {subject.name} ile "
                f"ilişkilendiriliyor; görülme aralığı {span}."]
    return [f"Türkçe dosyaya göre ({ev['year']}): {ev['text']}"]


def _build_event_year(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    subject = _ix().by_id[item[1]]
    ev = subject.events[item[2]]
    years = _year_options(ev["year"], difficulty, rng)
    if len(years) < 3:
        return None
    wrong = [{"id": str(y), "label": str(y), "group": None,
              "why": [f"Kayıttaki yıl {y} değil, {ev['year']}."]} for y in years]
    if ev["origin"] == "campaign":
        prompt = f"{subject.name} ile ilişkilendirilen “{ev['name']}” kampanyası ilk olarak hangi yıl görüldü?"
    else:
        prompt = f"{subject.name} ile ilişkilendirilen “{ev['name']}” hangi yıla ait?"
    clues = [{"type": "event", "value": ev["name"], "label": f"Operasyon: {ev['name']}"}]
    return _finish(rng, "event_year", subject, prompt, clues,
                   {"id": str(ev["year"]), "label": str(ev["year"]), "group": None}, wrong,
                   _event_fit(subject, ev), ev["sources"])


def _event_ok(subject: _Actor, ev: dict) -> bool:
    if _OPAQUE_CAMPAIGN.match(ev["name"]) or ev.get("campaign_id") in _ix().shared_campaigns:
        return False
    n = _norm(ev["name"])
    return not any(len(_norm(x)) >= 4 and _norm(x) in n for x in subject.names)


def _build_event_actor(item: tuple, difficulty: int, rng: random.Random) -> Optional[dict]:
    subject = _ix().by_id[item[1]]
    ev = subject.events[item[2]]
    if not _event_ok(subject, ev):
        return None
    n = _norm(ev["name"])

    def free(a: _Actor) -> bool:
        if any(e["year"] == ev["year"] or _norm(e["name"]) == n for e in a.events):
            return False
        return not any(len(_norm(x)) >= 4 and _norm(x) in n for x in a.names)

    picked: list[_Actor] = []
    for cand in _candidates(subject, difficulty, rng, attack_only=True, need=free):
        picked.append(cand)
        if len(picked) == 3:
            break
    if len(picked) < 3:
        return None
    wrong = []
    for d in picked:
        tail = ""
        if d.events:
            tail = " Kayıtlı operasyonları: " + ", ".join(f"{e['name']} ({e['year']})" for e in d.events[:3]) + "."
        wrong.append({"id": d.id, "label": d.name, "group": d.id,
                      "why": [f"Kayıtlarda {ev['year']} yılına ait bir kampanya ya da operasyon yok.{tail}"]})
    prompt = f"“{ev['name']}” ({ev['year']}) hangi düşmanla ilişkilendiriliyor?"
    clues = [{"type": "event", "value": ev["name"], "year": ev["year"], "label": f"Operasyon: {ev['name']} ({ev['year']})"}]
    sources = list(ev["sources"]) + [_page(d) for d in picked]
    return _finish(rng, "event_actor", subject, prompt, clues,
                   {"id": subject.id, "label": subject.name, "group": subject.id}, wrong,
                   _event_fit(subject, ev), sources)


_BUILDERS = {
    "incident": _build_incident, "alias": _build_alias, "alias_reverse": _build_alias_reverse,
    "attribution": _build_attribution, "technique": _build_technique,
    "technique_reverse": _build_technique_reverse, "since": _build_since,
    "event_year": _build_event_year, "event_actor": _build_event_actor,
}

#: Soru turu -> alt bicimler.
SUBFORMS = {
    "incident": ("incident",),
    "alias": ("alias", "alias_reverse"),
    "attribution": ("attribution",),
    "technique": ("technique", "technique_reverse"),
    "timeline": ("since", "event_year", "event_actor"),
}
_KIND_OF = {sub: kind for kind, subs in SUBFORMS.items() for sub in subs}


def _items(kind: str, difficulty: int) -> list[tuple]:
    """Bir tur ve zorluktaki aday soru maddeleri: (alt bicim, konu dusman, cevap anahtari)."""
    key = (kind, difficulty)
    with _lock:
        if key in _items_cache:
            return _items_cache[key]
        ix = _ix()
        if difficulty == 1:
            subjects = [a for a in ix.attack if a.has_dossier]
        else:
            subjects = list(ix.actors)
        attack = [a for a in subjects if a.is_attack]
        out: list[tuple] = []
        if kind == "incident":
            out = [("incident", a.id) for a in attack if len(a.techniques) >= 4 and (a.sectors or a.targets)]
        elif kind == "alias":
            for sub in ("alias", "alias_reverse"):
                out += [(sub, a.id, e["alias"]) for a in subjects for e in a.aliases if _alias_ok(a, e["alias"])]
        elif kind == "attribution":
            out = [("attribution", a.id) for a in subjects if a.country and a.country_ev]
        elif kind == "technique":
            for a in attack:
                if len(a.techniques) < 5:
                    continue
                answers = sorted(a.signature) if difficulty == 1 else sorted(a.techniques)
                out += [("technique", a.id, t) for t in answers]
            for a in attack:
                if difficulty == 1:
                    rev = sorted(a.signature)
                else:
                    rev = sorted(t for t in a.techniques if ix.usage[t] <= RARE_TECHNIQUE_MAX)
                out += [("technique_reverse", a.id, t) for t in rev]
        elif kind == "timeline":
            out = [("since", a.id) for a in attack if a.since]
            for a in attack:
                out += [("event_year", a.id, i) for i, _ in enumerate(a.events)]
                out += [("event_actor", a.id, i) for i, ev in enumerate(a.events) if _event_ok(a, ev)]
        _items_cache[key] = out
        return out


# --------------------------------------------------------------------------
# Uretim ve puanlama
# --------------------------------------------------------------------------
_PUBLIC_KEYS = ("id", "version", "kind", "subform", "difficulty", "prompt", "clues", "options", "params")


def _canon(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _params(kind, difficulty, seed, pool, exclude) -> dict:
    if kind is not None and kind not in KINDS:
        raise ValueError(f"bilinmeyen soru türü: {kind}")
    if difficulty not in DIFFICULTIES:
        raise ValueError(f"zorluk 1, 2 ya da 3 olmalı: {difficulty}")
    if not isinstance(seed, (int, str)) or isinstance(seed, bool):
        raise ValueError("seed tamsayı ya da metin olmalı")
    return {"kind": kind, "difficulty": difficulty, "seed": seed,
            "pool": sorted({str(g).upper() for g in pool}) if pool is not None else None,
            "exclude": sorted({str(g).upper() for g in exclude})}


def _make(params: dict) -> tuple[dict, dict]:
    """Parametrelerden (genel soru, ic kayit) cifti; ayni parametre her zaman ayni soruyu verir."""
    d = params["difficulty"]
    rng = random.Random(f"cases|v{VERSION}|{params['kind']}|{d}|{params['seed']}|"
                        f"{_canon(params['pool'])}|{_canon(params['exclude'])}")
    pool = set(params["pool"]) if params["pool"] is not None else None
    excl = set(params["exclude"])
    kinds = [params["kind"]] if params["kind"] else list(KINDS)
    if not params["kind"]:
        rng.shuffle(kinds)
    for kind in kinds:
        items = [it for it in _items(kind, d) if it[1] not in excl and (pool is None or it[1] in pool)]
        if not items:
            continue
        start = rng.randrange(len(items))
        for k in range(len(items)):
            item = items[(start + k) % len(items)]
            item_rng = random.Random(f"{rng.random()!r}|{_canon(list(item))}")
            built = _BUILDERS[item[0]](item, d, item_rng)
            if built is None:
                continue
            qid = "case-" + hashlib.sha256(
                _canon({"v": VERSION, "data": _ix().dataset, "params": params}).encode("utf-8")).hexdigest()[:16]
            public = {
                "id": qid, "version": VERSION, "kind": kind, "subform": built["sub"],
                "kind_tr": KIND_TR[kind], "difficulty": d, "prompt": built["prompt"],
                "clues": built["clues"], "options": built["options"], "params": params,
            }
            return public, built
    raise LookupError("bu ölçütlere uyan soru üretilemedi")


def generate(kind: Optional[str] = None, difficulty: int = 1, seed: int | str = 0,
             pool: Optional[Iterable[str]] = None, exclude: Iterable[str] = ()) -> dict:
    """Bir vaka sorusu uretir.

    * ``kind``: ``KINDS``'tan biri; None ise tohumla secilir.
    * ``pool``: konu dusmanlari bu kimliklerle sinirlar (ornegin tekrar zamani gelen
      grup). Celdiriciler yine zorluk kuralina gore tum kadrodan secilir.
    * ``exclude``: konu olarak kullanilmayacak dusman kimlikleri (yakinda sorulanlar).

    Donen sozluk cevabi tasimaz; ``grade`` icin oldugu gibi geri verilmelidir.
    Uygun soru yoksa ``LookupError``.
    """
    public, _ = _make(_params(kind, difficulty, seed, pool if pool is not None else None, exclude))
    return public


def speed_bonus(difficulty: int, elapsed_ms: Optional[float]) -> int:
    """Hiz bonusu: aninda cevapta taban puanin yarisi, her ``SPEED_HALF_LIFE_MS``'de yariya iner; sure yoksa 0."""
    if elapsed_ms is None:
        return 0
    cap = BASE_POINTS[difficulty] * SPEED_BONUS_SHARE
    return int(round(cap * 0.5 ** (max(0.0, float(elapsed_ms)) / SPEED_HALF_LIFE_MS)))


def wrong_penalty(difficulty: int) -> int:
    """Yanlis cevabin cezasi (pozitif sayi; puana eksi olarak yansir)."""
    return int(round(BASE_POINTS[difficulty] * WRONG_PENALTY_SHARE))


def _comparable(question: dict) -> dict:
    """Dogrulamada karsilastirilan gorunum: gosterim alanlari (``DISPLAY_KEYS``) ipucu ve seceneklerden cikarilir."""
    view = {k: question.get(k) for k in _PUBLIC_KEYS}
    for key in ("clues", "options"):
        if isinstance(view.get(key), list):
            view[key] = [{k: v for k, v in item.items() if k not in DISPLAY_KEYS} if isinstance(item, dict) else item
                         for item in view[key]]
    return view


def _verify(question: dict) -> tuple[dict, dict]:
    if not isinstance(question, dict) or not isinstance(question.get("params"), dict):
        raise ValueError("geçersiz soru")
    p = question["params"]
    try:
        params = _params(p.get("kind"), p.get("difficulty"), p.get("seed"), p.get("pool"), p.get("exclude") or ())
    except (TypeError, AttributeError) as exc:
        raise ValueError("geçersiz soru parametreleri") from exc
    public, built = _make(params)
    given = _comparable(question)
    expect = _comparable(public)
    if _canon(given) != _canon(expect):
        raise ValueError("soru değiştirilmiş: içerik parametrelerle uyuşmuyor")
    return public, built


def grade(question: dict, chosen_id: str, elapsed_ms: Optional[float] = None) -> dict:
    """Cevabi puanlar ve ogretici aciklamayi kurar.

    Soru ``params``'tan yeniden uretilir; sozluk degistirilmisse ya da secenek
    soruda yoksa ``ValueError``. Puan: dogruysa ``BASE_POINTS[zorluk] +
    speed_bonus``; yanlissa ``-wrong_penalty(zorluk)``.
    """
    public, built = _verify(question)
    labels = {o["id"]: o["label"] for o in public["options"]}
    if chosen_id not in labels:
        raise ValueError(f"seçenek soruda yok: {chosen_id}")
    d = public["difficulty"]
    correct = chosen_id == built["answer"]
    bonus = speed_bonus(d, elapsed_ms) if correct else 0
    penalty = 0 if correct else wrong_penalty(d)
    points = BASE_POINTS[d] + bonus if correct else -penalty
    subject = _ix().by_id[built["subject"]]
    return {
        "id": public["id"], "kind": public["kind"], "subform": public["subform"], "difficulty": d,
        "correct": correct,
        "answer": {"id": built["answer"], "label": labels[built["answer"]]},
        "chosen": {"id": chosen_id, "label": labels[chosen_id]},
        "points": points, "base": BASE_POINTS[d] if correct else 0, "speed_bonus": bonus, "penalty": penalty,
        "elapsed_ms": elapsed_ms,
        "subject": subject.id, "subject_name": subject.name, "subject_country": subject.country,
        "answer_group": built["groups"].get(built["answer"]), "chosen_group": built["groups"].get(chosen_id),
        "card_key": card_key(subject.id, public["kind"]),
        "explanation": _explain(built, labels, chosen_id, correct),
    }


def _explain(built: dict, labels: dict, chosen_id: str, correct: bool) -> dict:
    answer = labels[built["answer"]]
    lines = [f"Doğru: {answer}." if correct else f"Yanlış. Doğru cevap: {answer}.", f"Neden {answer}:"]
    lines += [f"• {line}" for line in built["fit"]]
    ruled_out = built["why_not"].get(chosen_id, [])
    if not correct:
        lines.append(f"Seçtiğin {labels[chosen_id]} neden uymuyor:")
        lines += [f"• {line}" for line in ruled_out]
    others = {oid: why for oid, why in built["why_not"].items() if oid != chosen_id}
    if others:
        lines.append("Öteki seçenekler:")
        lines += [f"• {labels[oid]}: {why[0]}" for oid, why in others.items()]
    teach = built.get("teach") or []
    if teach:
        lines.append("Teknikleri tanı:")
        for t in teach:
            # Ozet ve "neden uyuyor" yukaridaki satirlarda; burada teknik anlatilir.
            lines.append(f"• {t['id']} {t['name']}")
            if t["explain_tr"]:
                lines.append(f"  Nedir, neden kullanılır: {t['explain_tr']}")
            if t["detect_tr"]:
                lines.append(f"  Savunma nasıl fark eder: {t['detect_tr']}")
            lines.append(f"  ATT&CK: {t['url']}")
    if built.get("note"):
        lines.append(built["note"])
    if built["sources"]:
        lines.append("Kaynaklar: " + "; ".join(f"{s['name']} <{s['url']}>" for s in built["sources"]))
    return {"text": "\n".join(lines), "answer_fits": list(built["fit"]), "chosen_ruled_out": list(ruled_out),
            "others": {labels[k]: v for k, v in others.items()}, "note": built.get("note"),
            "techniques": copy.deepcopy(teach), "sources": list(built["sources"])}


# --------------------------------------------------------------------------
# Aralikli tekrar
# --------------------------------------------------------------------------
def card_key(group_id: str, kind: str) -> str:
    return f"{group_id}|{kind}"


def new_card(group_id: str, kind: str) -> dict:
    return {"key": card_key(group_id, kind), "group": group_id, "kind": kind, "reps": 0, "lapses": 0,
            "ease": srs.EASE_DEFAULT, "interval_days": 0.0, "due_at": None, "last_at": None,
            "seen": 0, "correct": 0}


def review(card: dict, correct: bool, now: float, elapsed_ms: Optional[float] = None) -> dict:
    """Karti SM-2 ile ilerletir; yanlis cevap karti dakikalar icinde, dogru cevap gunler sonra geri getirir."""
    out = {**new_card(card["group"], card["kind"]), **card}
    s = srs.review(int(out["reps"]), int(out["lapses"]), float(out["ease"]), float(out["interval_days"]),
                   bool(correct), ms_spent=None if elapsed_ms is None else int(elapsed_ms))
    out.update({
        "reps": s.reps, "lapses": s.lapses, "ease": round(s.ease, 3), "interval_days": round(s.interval_days, 5),
        "due_at": float(now) + s.interval_days * 86400.0, "last_at": float(now),
        "seen": int(out["seen"]) + 1, "correct": int(out["correct"]) + (1 if correct else 0),
        "next_in": srs.describe_interval(s.interval_days),
    })
    return out


def next_due(history: Iterable[dict] | dict, now: float, limit: Optional[int] = None) -> list[dict]:
    """Zamani gelmis kartlar, en cok geciken once (esitlikte cok yanilan once)."""
    cards = history.values() if isinstance(history, dict) else history
    due = [dict(c) for c in cards if c.get("due_at") is not None and c["due_at"] <= now]
    due.sort(key=lambda c: (c["due_at"], -int(c.get("lapses", 0)), c.get("key", "")))
    for c in due:
        c["overdue_s"] = float(now) - c["due_at"]
    return due[:limit] if limit is not None else due


# --------------------------------------------------------------------------
# Ozet ve katalog
# --------------------------------------------------------------------------
def _rate(k: int, n: int) -> dict:
    lo, hi = wilson(k, n)
    return {"n": n, "correct": k, "accuracy": round(k / n, 4) if n else None, "ci": [round(lo, 4), round(hi, 4)]}


def summary(history: Iterable[dict]) -> dict:
    """``grade`` sonuclarindan isabet (Wilson araligiyla): genel, ture gore, atfedilen ulkeye gore; en cok karistirilan gruplar."""
    rows = list(history)
    ix = _ix()
    by_kind: dict[str, list[int]] = {}
    by_country: dict[str, list[int]] = {}
    pairs: Counter = Counter()
    for r in rows:
        ok = 1 if r.get("correct") else 0
        by_kind.setdefault(r.get("kind") or "?", [0, 0])
        by_kind[r.get("kind") or "?"][0] += ok
        by_kind[r.get("kind") or "?"][1] += 1
        code = r.get("subject_country") or adversary.UNKNOWN
        by_country.setdefault(code, [0, 0])
        by_country[code][0] += ok
        by_country[code][1] += 1
        a, b = r.get("answer_group"), r.get("chosen_group")
        if not ok and a and b and a != b:
            pairs[tuple(sorted((a, b)))] += 1
    total = sum(1 for r in rows if r.get("correct"))
    confused = []
    for (a, b), n in sorted(pairs.items(), key=lambda kv: (-kv[1], kv[0]))[:10]:
        confused.append({"groups": [{"id": g, "name": ix.by_id[g].name if g in ix.by_id else g} for g in (a, b)],
                         "count": n})
    return {
        "overall": _rate(total, len(rows)),
        "by_kind": {k: {**_rate(*v), "label": KIND_TR.get(k, k)} for k, v in sorted(by_kind.items())},
        "by_country": {c: {**_rate(*v), "label": adversary.country_name(c)}
                       for c, v in sorted(by_country.items(), key=lambda kv: (-kv[1][1], kv[0]))},
        "confused": confused,
    }


#: Onceden hesaplanmis katalog (``tools/build-case-catalog.py``). Katalogu canli saymak her
#: kurulabilir soru maddesini kurmak demektir (yerelde ~50 sn, tarayicida dakikalar; #24).
CATALOG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "case_catalog.json")


def catalog_fingerprint() -> str:
    """Katalogun dayandigi her girdinin parmak izi: bu modulun kaynagi ve kadro veri dosyalari.

    Biri degisirse onceden hesaplanmis dosya kullanilmaz; katalog canli sayilir (eski davranis)
    ve ``tests/test_cases.py`` dosyanin yenilenmesini ister.
    """
    digest = hashlib.sha256(f"cases-catalog|v{VERSION}".encode())
    for path in (os.path.abspath(__file__), adversary.GROUPS_PATH, adversary.DOSSIERS_PATH,
                 adversary.EXTRA_PATH, adversary.TECHNIQUES_TR_PATH):
        digest.update(os.path.basename(path).encode())
        if os.path.exists(path):
            with open(path, "rb") as fh:
                digest.update(fh.read())
    return digest.hexdigest()


def _int_keys(d: dict) -> dict:
    return {int(k): v for k, v in d.items()}


def _precomputed() -> Optional[dict]:
    if not os.path.exists(CATALOG_PATH):
        return None
    try:
        with open(CATALOG_PATH, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return None
    if data.get("fingerprint") != catalog_fingerprint():
        return None
    c = data["catalog"]
    return {"version": c["version"],
            "kinds": {k: _int_keys(v) for k, v in c["kinds"].items()},
            "subforms": {k: _int_keys(v) for k, v in c["subforms"].items()},
            "total": _int_keys(c["total"])}


def count_catalog() -> dict:
    """Katalogu canli sayar (yavas): her madde gercekten kurulabiliyor mu diye denenir."""
    kinds: dict[str, dict] = {}
    subs: dict[str, dict] = {}
    for kind in KINDS:
        kinds[kind] = {}
        for d in DIFFICULTIES:
            count = Counter()
            for item in _items(kind, d):
                rng = random.Random(f"catalog|{_canon(list(item))}|{d}")
                if _BUILDERS[item[0]](item, d, rng) is not None:
                    count[item[0]] += 1
            kinds[kind][d] = sum(count.values())
            for sub in SUBFORMS[kind]:
                subs.setdefault(sub, {})[d] = count[sub]
    return {"version": VERSION, "kinds": kinds, "subforms": subs,
            "total": {d: sum(kinds[k][d] for k in KINDS) for d in DIFFICULTIES}}


def catalog() -> dict:
    """Her tur, alt bicim ve zorlukta uretilebilen ayri soru sayisi.

    Bir soru maddesi (alt bicim, konu dusman, cevap) gercekten kurulabiliyorsa
    sayilir; celdirici ve ipucu secimi tohuma gore degistigi icin ayni madde
    farkli tohumlarla farkli seceneklerle gelebilir, bu cesitlilik sayilmaz.

    Parmak izi tutan onceden hesaplanmis dosya varsa ondan okunur (aninda); yoksa
    canli sayilir ve sonuc oturum boyunca saklanir.
    """
    global _catalog_cache
    with _lock:
        if _catalog_cache is None:
            _catalog_cache = _precomputed() or count_catalog()
        return copy.deepcopy(_catalog_cache)

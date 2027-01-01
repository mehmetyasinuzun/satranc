"""Sefer: kaynakli bir zaman cizelgesinde bolum bolum ilerleyen gorev zinciri.

Kurallar (sayilar ``data/campaign/campaign.json``, anlati ``data/campaign/story.json``):

* **Bolumler kayitli tarihlerden.** Her grubun yili ``core.adversary`` kaydindan okunur
  ("en az su yildan beri" cumlesi, kampanyanin ilk gorulmesi ya da kaynak listesindeki
  en eski rapor; ``timeline_year``). Bolumler donemlere gore dolar; once us bolumu
  (tatbikat + Turkiye'yi hedef aldigi kaynakli gruplara karsi savunmalar).
* **Kisa ana hat, istege bagli yan gorevler.** Her bolumun 3-6 gorevlik ana hatti
  ulkeler arasinda sirayla secilir; geri kalan gruplar yan gorevdir. Sonraki bolum ana
  hat bitince acilir; yan gorevler acik kalir ve oder. Atfedilmemis gruplar "acik
  dosyalar" panosunda kendi donemlerinin bolumuyle acilir. Katalog disi devlet birimleri
  seferde yok.
* **Kurgu ile bilgi ayri.** Her gorevin ``scenario`` alani acikca kurgudur; gercek
  bilgiler ``intel_note`` ile kadrodan, kaynaklariyla gelir. Gorev sonu degerlendirmesi
  (``debrief``) tahtadakini grubun kayitli davranisina bir benzetme olarak baglar.
* **Gorev:** savunma (siyahsin, eksik taslarla baslarsin), saldiri (beyazsin, dusman
  eksik baslar) ya da tatbikat (esit); zorluk motor gucunden; saat zorluktan.
* **Kaybetmek cikmaz sokak degildir:** gorev acik kalir, her kayip motoru biraz
  zayiflatir (``loss_relief``), puan bakiyesi hicbir zaman eksiye dusmez.
* **Puan defteri:** her kazanc ve harcama bir satir. Ceza bakiyeyi sifirin altina
  indiremez; satin alma bakiye yetmiyorsa reddedilir.
* **Eski ilerleme:** sema 7'nin bolge merdiveni anahtarlari ``ensure_layout`` ile bir kez
  bolum gorevlerine tasinir (zaferler, defter ve bakiye korunur).

Olcum: sefer oyunlari eksik tasla basladigi icin ``assisted`` sayilir; profil
metriklerine girmez, hatalardan bulmaca uretimi onlari yine kullanir. Sefer kendi
sonucunu ``campaign_results`` tablosuna yazar (resmi sonuc; sure bitiminden sonraki
suresiz devam sonucu degistirmez).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
from collections import defaultdict
from typing import Any, Optional, Sequence

import chess

from core import adversary, style

CONFIG_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                           "data", "campaign", "campaign.json")
UNATTRIBUTED = "atfedilmemis"
PIECE_TR = {"P": "piyon", "N": "at", "B": "fil", "R": "kale", "Q": "vezir", "K": "şah"}
VALUES = {"P": 1, "N": 3, "B": 3, "R": 5, "Q": 9}
KIND_TR = {"savunma": "Savunma", "saldiri": "Saldırı", "tatbikat": "Tatbikat"}
OUTCOME_TR = {"win": "Kazandın", "draw": "Berabere", "loss": "Kaybettin"}

_cache: dict[str, Any] = {}
_cache_lock = threading.Lock()


class InsufficientPoints(ValueError):
    """Satin alma icin bakiye yetmiyor."""


# ---------------------------------------------------------------- ayarlar


def config() -> dict[str, Any]:
    with _cache_lock:
        if "config" not in _cache:
            with open(CONFIG_PATH, encoding="utf-8") as fh:
                _cache["config"] = json.load(fh)
        return _cache["config"]


def _hash(*parts: Any) -> str:
    return hashlib.sha256(":".join(str(p) for p in parts).encode()).hexdigest()


def difficulty_for(elo: int) -> int:
    bands = config()["difficulty_bands"]
    return 1 + sum(1 for b in bands if elo >= b)


# ---------------------------------------------------------------- tasli baslangic


def build_position(color: chess.Color | str, pieces: Sequence[str] = (), squares: Sequence[str] = (),
                   seed: Any = "") -> dict[str, Any]:
    """Baslangic konumundan ``color`` tarafinin taslarini cikarir.

    ``pieces``: tas harfleri (``"P"``, ``"N"``, ``"B"``, ``"R"``); hangi tasin cikacagi
    ``seed`` ile belirlenir (ayni girdi ayni kare). ``squares``: dogrudan kareler.
    Sah cikarilamaz; cikan kalenin rok hakki silinir; toplam eksik ``max_handicap``
    piyon degerini asarsa ya da konum gecersiz / bitmisse ``ValueError``.
    """
    if isinstance(color, str):
        if color not in ("white", "black"):
            raise ValueError("Taraf 'white' ya da 'black' olmalı.")
        color = chess.WHITE if color == "white" else chess.BLACK
    board = chess.Board()
    removed: list[dict[str, str]] = []

    def take(square: int) -> None:
        piece = board.piece_at(square)
        if piece is None or piece.color != color:
            raise ValueError(f"{chess.square_name(square)} karesinde bu tarafın taşı yok.")
        if piece.piece_type == chess.KING:
            raise ValueError("Şah çıkarılamaz.")
        board.remove_piece_at(square)
        removed.append({"square": chess.square_name(square), "piece": piece.symbol().upper(),
                        "color": "white" if color == chess.WHITE else "black"})

    for name in squares:
        try:
            square = chess.parse_square(str(name))
        except ValueError:
            raise ValueError(f"Kare okunamadı: {name}") from None
        take(square)
    for index, letter in enumerate(pieces):
        letter = str(letter).upper()
        if letter == "K":
            raise ValueError("Şah çıkarılamaz.")
        if letter not in VALUES:
            raise ValueError(f"Bilinmeyen taş: {letter}")
        piece_type = chess.Piece.from_symbol(letter).piece_type
        options = sorted(board.pieces(piece_type, color))
        if piece_type == chess.PAWN:
            # f piyonu sahin onunu acar; tek eksiklik konumu karar verilmis hale getirmesin.
            options = [s for s in options if chess.square_file(s) != 5] or options
        if not options:
            raise ValueError(f"Çıkarılacak {PIECE_TR[letter]} kalmadı.")
        options.sort(key=lambda s: _hash(seed, index, letter, chess.square_name(s)))
        take(options[0])

    deficit = sum(VALUES[r["piece"]] for r in removed)
    if deficit > int(config()["max_handicap"]):
        raise ValueError(f"Eksik materyal çok fazla ({deficit} piyon değeri): oyun başlamadan karara bağlanır.")
    board.castling_rights = board.clean_castling_rights()
    if not board.is_valid():
        raise ValueError("Bu eksiklerle konum kurallara aykırı.")
    if board.is_game_over(claim_draw=False):
        raise ValueError("Bu eksiklerle oyun başlamadan bitmiş oluyor.")
    return {"fen": board.fen(), "removed": removed, "deficit": deficit}


def describe_removed(removed: Sequence[dict[str, str]]) -> str:
    if not removed:
        return "yok"
    return ", ".join(f"{PIECE_TR[r['piece']]} ({r['square']})" for r in removed)


def restored_position(removed: Sequence[dict[str, str]]) -> tuple[dict[str, Any], Optional[dict[str, str]]]:
    """Bir eksik tasi (en degerlisini) geri koyulmus baslangic konumu."""
    back = restore_choice(removed)
    rest = [r for r in removed if r is not back]
    color = removed[0]["color"] if removed else "black"
    return build_position(color, squares=[r["square"] for r in rest]), back


def restore_choice(removed: Sequence[dict[str, str]]) -> Optional[dict[str, str]]:
    """Geri alinacak tas: en degerlisi (esitlikte kare sirasi)."""
    if not removed:
        return None
    return sorted(removed, key=lambda r: (-VALUES[r["piece"]], r["square"]))[0]


# ---------------------------------------------------------------- anlati: bolumler ve gorevler
#
# Sefer, kaynakli bir zaman cizelgesinde ilerleyen bolumlerden olusur. Her grubun
# tarihi kadrodaki kayittan okunur (``timeline_year``); bolumler ``story.json``'daki
# donemlere gore dolar. Her bolumun kisa bir ana hatti (3-6 gorev, ulkeler sirayla
# karisik) ve istege bagli yan gorevleri vardir; atfedilmemis gruplar "acik dosyalar"
# panosunda kendi donemlerinin bolumuyle acilir. Us bolumu (tatbikat + Turkiye'yi
# hedef aldigi kaynakli gruplara karsi savunmalar) her zaman ilk bolumdur.

STORY_PATH = os.path.join(os.path.dirname(CONFIG_PATH), "story.json")
HOME_CHAPTER = "us"
LINE_TR = {"main": "Ana hat", "optional": "Yan görev", "case": "Açık dosya"}
_REF_YEAR = re.compile(r"\((\d{4})[,)]")


def story() -> dict[str, Any]:
    with _cache_lock:
        if "story" not in _cache:
            with open(STORY_PATH, encoding="utf-8") as fh:
                _cache["story"] = json.load(fh)
        return _cache["story"]


def layout_version() -> str:
    return str(story()["layout"])


def _groups() -> list[dict[str, Any]]:
    return [g for g in adversary.all_groups() if g["kind"] == adversary.KIND_ATTACK]


def _attack_source(record: dict[str, Any]) -> dict[str, str]:
    return {"name": "MITRE ATT&CK", "url": record["url"], "title": f"{record['name']} ({record['id']})"}


def timeline_year(group_id: str) -> dict[str, Any]:
    """Grubun zaman cizelgesindeki yili ve dayanagi (hepsi kaynakli, hicbiri tahmin degil).

    Oncelik: ATT&CK aciklamasindaki "en az su yildan beri" cumlesi ya da kayitli bir
    kampanyanin ilk gorulme tarihi (hangisi erkense); ikisi de yoksa kaynak
    listesindeki en eski raporun yili ("ilk kamuya acik rapor").
    """
    record = adversary.get(group_id) or {}
    options: list[dict[str, Any]] = []
    since = (record.get("extracted") or {}).get("active_since")
    if since:
        options.append({"year": int(since["value"]), "basis": "active_since", "quote": since.get("sentence"),
                        "source": _attack_source(record)})
    for camp in record.get("campaigns") or []:
        if camp.get("first_seen"):
            options.append({"year": int(camp["first_seen"][:4]), "basis": "campaign", "campaign": camp["name"],
                            "first_seen": camp["first_seen"], "last_seen": camp.get("last_seen"),
                            "source": {"name": "MITRE ATT&CK", "url": camp.get("url") or record.get("url"),
                                       "title": camp["name"]}})
    if options:
        return min(options, key=lambda o: (o["year"], o["basis"] != "active_since"))
    reports = []
    for ref in record.get("references") or []:
        found = _REF_YEAR.search(ref.get("title") or "")
        if found and ref.get("url"):
            reports.append((int(found.group(1)), ref))
    if reports:
        year, ref = min(reports, key=lambda r: (r[0], r[1]["name"]))
        return {"year": year, "basis": "first_report", "report": ref["name"],
                "source": {"name": ref["name"], "url": ref["url"], "title": ref.get("title", "")}}
    return {"year": None, "basis": None, "source": _attack_source(record)}


def _chapter_index(year: Optional[int], chapters: list[dict[str, Any]]) -> int:
    if year is None:
        return len(chapters) - 1
    for i, ch in enumerate(chapters):
        if ch["from"] <= year <= ch["to"]:
            return i
    return 0 if year < chapters[0]["from"] else len(chapters) - 1


def _targets_of(group_id: str, code: str) -> Optional[dict[str, Any]]:
    """Grubun kaydinda ``code`` ulkesini hedef aldigini soyleyen ilk kanit (cumle ve eslesen ifade)."""
    record = adversary.get(group_id) or {}
    for target in (record.get("extracted") or {}).get("targets") or []:
        if target.get("kind") == "country" and target.get("value") == code and target.get("sentence"):
            return {"sentence": target["sentence"], "matched": target.get("matched")}
    return None


def _by_techniques(groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(groups, key=lambda g: (g.get("technique_count") or 0, g["id"]))


def _home_plan(start: str, own: list[dict[str, Any]], groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Us bolumu: once tatbikat (us ulkesine atfedilen grup kirmizi takim olur), sonra
    kaydinda us ulkesini hedef aldigi yazan gruplara karsi savunmalar.

    Savunmalardaki gruplar baska yerlere yerlesiktir (``placed: False``) ve kendi
    donemlerinin bolumunde ayrica bir gorev olarak durur; buradaki zafer onu saymaz.
    """
    cfg = config()
    plan = [{"group": g, "kind": "tatbikat", "placed": True} for g in _by_techniques(own)]
    visitors = []
    for g in _by_techniques([g for g in groups if g["country"] != start]):
        evidence = _targets_of(g["id"], start)
        if evidence:
            visitors.append({"group": g, "kind": "savunma", "placed": False, "evidence": evidence, "home": True})
    if visitors:
        size = max(len(visitors), int(cfg["min_ladder"]))
        plan += [dict(visitors[i % len(visitors)]) for i in range(size)]
    plan[-1]["final"] = True
    return plan


def _main_size(n: int) -> int:
    rule = story()["main_size"]
    size = int(rule["base"]) + sum(1 for step in rule["steps"] if n >= int(step))
    return max(1, min(n, size, int(rule["max"])))


def _spread(groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Ayni ulkeden gorevler arka arkaya gelmesin (mumkunse); son siradaki sabit kalir."""
    out = list(groups)
    for i in range(1, len(out) - 1):
        if out[i]["country"] == out[i - 1]["country"]:
            for j in range(i + 1, len(out) - 1):
                if out[j]["country"] != out[i - 1]["country"]:
                    out[i], out[j] = out[j], out[i]
                    break
    return out


def _chapter_plan(groups: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(ana hat, yan gorevler). Ana hat ulkeler arasinda sirayla secilir: Turkce dosyasi
    olan ve teknigi cok olan gruplar once; sira kolaydan zora, en zor grup bolum operasyonu."""
    ranked = sorted(groups, key=lambda g: (not g.get("has_dossier"), -(g.get("technique_count") or 0), g["id"]))
    queues: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in ranked:
        queues[g["country"] or ""].append(g)
    order = sorted(queues, key=lambda c: (-len(queues[c]), c))
    size = _main_size(len(groups))
    picked: list[dict[str, Any]] = []
    while len(picked) < size:
        for code in order:
            if queues[code] and len(picked) < size:
                picked.append(queues[code].pop(0))
    main = _spread(_by_techniques(picked))
    chosen = {g["id"] for g in main}
    optional = _by_techniques([g for g in groups if g["id"] not in chosen])
    return main, optional


def _build() -> dict[str, Any]:
    with _cache_lock:
        if "built" in _cache:
            return _cache["built"]
    cfg, st = config(), story()
    groups = _groups()
    start = cfg["start_region"]
    own = [g for g in groups if g["country"] == start]
    if not own:
        raise ValueError(f"Başlangıç bölgesine ({start}) atfedilen grup yok.")
    chapters_cfg = st["chapters"]
    per_chapter: list[list[dict[str, Any]]] = [[] for _ in chapters_cfg]
    cases: list[list[dict[str, Any]]] = [[] for _ in chapters_cfg]
    years: dict[str, dict[str, Any]] = {}
    for g in groups:
        if g["country"] == start:
            continue  # us ulkesinin grubu tatbikatta (yerlesik); dusman bolumlerine girmez
        years[g["id"]] = timeline_year(g["id"])
        idx = _chapter_index(years[g["id"]]["year"], chapters_cfg)
        (per_chapter if g["country"] else cases)[idx].append(g)

    plans = [_chapter_plan(gs) for gs in per_chapter]
    home = _home_plan(start, own, groups)
    main_total = len(home) + sum(len(main) for main, _ in plans)
    s = cfg["strength"]

    def main_elo(i: int) -> int:
        step = i / (main_total - 1) if main_total > 1 else 0.0
        return int(round((s["main_from"] + (s["main_to"] - s["main_from"]) * step) / 10.0) * 10)

    chapters: list[dict[str, Any]] = []
    missions: dict[str, dict[str, Any]] = {}
    counter = 0
    home_ch = {"key": HOME_CHAPTER, "number": 0, "title": st["home"]["title"], "period": None,
               "lesson": st["home"]["lesson"], "briefing": st["home"]["briefing"], "opens_after": None,
               "main": [], "optional": [], "cases": []}
    for i, entry in enumerate(home):
        key = f"tr-{i + 1:02d}-{entry['group']['id'].lower()}"  # sema 7 anahtarlari aynen korunur
        m = _mission(key, entry, home_ch, "main", i, main_elo(counter), region_key=start.lower())
        counter += 1
        missions[key] = m
        home_ch["main"].append(key)
    chapters.append(home_ch)
    for n, (ch_cfg, (main, optional)) in enumerate(zip(chapters_cfg, plans), start=1):
        ch = {"key": ch_cfg["key"], "number": n, "title": ch_cfg["title"],
              "period": {"from": ch_cfg["from"], "to": ch_cfg["to"]}, "lesson": ch_cfg["lesson"],
              "briefing": ch_cfg["briefing"], "fact_kind": ch_cfg["fact"],
              "opens_after": chapters[-1]["key"], "main": [], "optional": [], "cases": []}
        elos = []
        for i, g in enumerate(main):
            final = i == len(main) - 1
            kind = "saldiri" if final or i % 2 == 1 else "savunma"
            key = f"{ch['key']}-a{i + 1:02d}-{g['id'].lower()}"
            elo = main_elo(counter)
            counter += 1
            elos.append(elo)
            missions[key] = _mission(key, {"group": g, "kind": kind, "placed": True, "final": final},
                                     ch, "main", i, elo, year=years[g["id"]])
            ch["main"].append(key)
        mid = elos[len(elos) // 2] if elos else int(s["main_from"])
        for i, g in enumerate(optional):
            kind = "saldiri" if i % 2 == 1 else "savunma"
            key = f"{ch['key']}-y{i + 1:02d}-{g['id'].lower()}"
            missions[key] = _mission(key, {"group": g, "kind": kind, "placed": True}, ch, "optional", i, mid,
                                     year=years[g["id"]])
            ch["optional"].append(key)
        step = (n - 1) / (len(chapters_cfg) - 1) if len(chapters_cfg) > 1 else 0.0
        case_elo = int(round((s["side_from"] + (s["side_to"] - s["side_from"]) * step) / 10.0) * 10)
        for i, g in enumerate(_by_techniques(cases[n - 1])):
            key = f"dosya-{g['id'].lower()}"
            missions[key] = _mission(key, {"group": g, "kind": "saldiri" if i % 2 else "savunma", "placed": True},
                                     ch, "case", i, case_elo, year=years[g["id"]], region_key=UNATTRIBUTED)
            ch["cases"].append(key)
        ch["groups"] = sorted({missions[k]["adversary"] for k in ch["main"] + ch["optional"] + ch["cases"]})
        ch["regions"] = sorted({missions[k]["region"] for k in ch["main"] + ch["optional"] + ch["cases"]})
        chapters.append(ch)
    home_ch["groups"] = sorted({missions[k]["adversary"] for k in home_ch["main"]})
    home_ch["regions"] = sorted({missions[k]["region"] for k in home_ch["main"]})
    placed_in = {m["adversary"]: m["region"] for m in missions.values() if m["placed"]}
    for m in missions.values():
        m["home_region"] = placed_in.get(m["adversary"])
    built = {"chapters": chapters, "missions": missions}
    with _cache_lock:
        _cache["built"] = built
    return built


def _mission(key: str, entry: dict[str, Any], chapter: dict[str, Any], line: str, index: int, elo: int,
             year: Optional[dict[str, Any]] = None, region_key: Optional[str] = None) -> dict[str, Any]:
    cfg, st = config(), story()
    text = cfg["text"]
    group, kind, final = entry["group"], entry["kind"], bool(entry.get("final"))
    difficulty = difficulty_for(elo)
    user_white = kind != "savunma"
    # Eksik taraf hep siyah: savunmada oyuncu (siyah, ilk hamle dusmanin), saldiride dusman.
    position = build_position(chess.BLACK, cfg["handicap"][kind][str(difficulty)], seed=key)
    country = group["country"]
    missing = describe_removed(position["removed"])
    evidence = entry.get("evidence")
    if kind == "tatbikat":
        title, brief, pool = text["tatbikat_title"], text["tatbikat_brief"], "tatbikat"
    elif entry.get("home"):
        title = text["home_final_title"] if final else text["savunma_title"]
        brief, pool = text["home_defense_brief"], "home"
    elif line == "case":
        title, brief, pool = "Açık dosya: {group}", text[f"{kind}_brief"], "case"
    else:
        title = ("Bölüm operasyonu: {group}" if final else text[f"{kind}_title"])
        brief, pool = text[f"{kind}_brief"], "final" if final else kind
    fill = {"group": group["name"], "missing": missing, "evidence": evidence["sentence"] if evidence else ""}
    options = st["scenarios"][pool]
    scenario_text = options[int(_hash("senaryo", key), 16) % len(options)]
    labels = st["labels"]
    return {
        "key": key, "chapter": chapter["key"], "chapter_number": chapter["number"], "line": line,
        "line_tr": LINE_TR[line], "index": index, "final": final,
        "region": region_key or (country.lower() if country else UNATTRIBUTED),
        "adversary": group["id"], "adversary_name": group["name"],
        "kind": kind, "kind_tr": KIND_TR[kind], "exercise": kind == "tatbikat",
        "placed": bool(entry["placed"]), "evidence": evidence,
        "timeline": year,
        "user_color": "white" if user_white else "black",
        "difficulty": difficulty, "elo": elo,
        "time_control": dict(cfg["time_controls"][str(difficulty)]),
        "handicap": {"side": "user" if kind == "savunma" else "enemy" if kind == "saldiri" else None,
                     "removed": position["removed"], "deficit": position["deficit"]},
        "start_fen": position["fen"],
        "reward": int(cfg["economy"]["win"][str(difficulty)]),
        "title": title.format(**fill),
        "brief": brief.format(**fill),
        "scenario": {"label": labels["scenario"], "text": scenario_text.format(**fill),
                     "analogy": labels["analogy"].format(**fill), "disclaimer": labels["scenario_disclaimer"],
                     "fiction": True},
        "attribution": (text["attribution"].format(country=adversary.country_name(country))
                        if country else text["unattributed"]),
    }


def chapters() -> list[dict[str, Any]]:
    return _build()["chapters"]


def missions_by_key() -> dict[str, dict[str, Any]]:
    return _build()["missions"]


def mission(key: str) -> Optional[dict[str, Any]]:
    return missions_by_key().get(key)


def regions() -> list[dict[str, Any]]:
    """Eski ekranlar icin ulke gorunumu: her bolge, oraya yerlesik grubun gorevleri (bolum sirasiyla).

    ``groups``: bolgeye yerlesik gruplar (her grup tam bir bolgede); ``visitors``: us
    bolgesindeki savunmalarin baska yere yerlesik dusmanlari.
    """
    with _cache_lock:
        if "regions" in _cache:
            return _cache["regions"]
    cfg = config()
    start = cfg["start_region"].lower()
    by_region: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for m in missions_by_key().values():
        by_region[m["region"]].append(m)
    first_chapter = {key: min(m["chapter_number"] for m in ms) for key, ms in by_region.items()}
    order = sorted(by_region, key=lambda k: (k != start, k == UNATTRIBUTED, first_chapter[k], k))
    out = []
    groups = _groups()
    for i, key in enumerate(order):
        ms = sorted(by_region[key], key=lambda m: (m["chapter_number"], ["main", "optional", "case"].index(m["line"]),
                                                     m["index"]))
        code = None if key == UNATTRIBUTED else key.upper()
        if key == start:
            kind, description, name = "start", cfg["text"]["region_start"], adversary.country_name(code)
        elif code is None:
            kind, description, name = "unattributed", cfg["text"]["region_unattributed"], "Atfedilmemiş"
        else:
            kind, name = "attributed", adversary.country_name(code)
            description = cfg["text"]["region_attributed"].format(country=name)
        placed = sorted(g["id"] for g in groups if (g["country"] or "").lower() == key
                        or (code is None and not g["country"]))
        out.append({"key": key, "code": code, "name": name, "track": "side" if code is None else "main",
                    "order": i, "kind": kind, "description": description, "opens_after": None,
                    "groups": placed, "visitors": sorted({m["adversary"] for m in ms if not m["placed"]}),
                    "missions": ms, "chapters": sorted({m["chapter"] for m in ms},
                                                       key=lambda c: next(x["number"] for x in chapters() if x["key"] == c))})
    with _cache_lock:
        _cache["regions"] = out
    return out


def effective_elo(m: dict[str, Any], losses: int) -> int:
    """Her kayip motoru biraz zayiflatir (en fazla ``max_relief_losses`` kayip kadar)."""
    s = config()["strength"]
    return max(int(s["floor"]), int(m["elo"]) - int(s["loss_relief"]) * min(int(losses), int(s["max_relief_losses"])))


# ---------------------------------------------------------------- istihbarat notu (kaynakli bilgi)


def _cite(record: dict[str, Any], keys: Sequence[str], dossier_sources: Sequence[dict[str, Any]]) -> list[dict[str, str]]:
    """Turkce dosyadaki ``cite`` anahtarlarini kaynaklara cevirir (dosyalardaki kuralla ayni)."""
    refs = {r["name"]: r for r in record.get("references") or []}
    own = {s["name"]: s for s in dossier_sources or []}
    camps = {c["id"]: c for c in record.get("campaigns") or []}
    out = []
    for key in keys or []:
        if key == "attack":
            out.append(_attack_source(record))
        elif key.startswith("attack:") and key[7:] in camps:
            camp = camps[key[7:]]
            out.append({"name": "MITRE ATT&CK", "url": camp.get("url") or record["url"], "title": camp["name"]})
        elif key in own:
            out.append({"name": key, "url": own[key].get("url", ""), "title": own[key].get("title", "")})
        elif key in refs:
            out.append({"name": key, "url": refs[key].get("url", ""), "title": refs[key].get("title", "")})
    return out


def _rarity() -> dict[str, int]:
    with _cache_lock:
        if "rarity" in _cache:
            return _cache["rarity"]
    count: dict[str, int] = defaultdict(int)
    for g in _groups():
        for tid in (adversary.get(g["id"]) or {}).get("techniques") or []:
            count[tid] += 1
    with _cache_lock:
        _cache["rarity"] = dict(count)
    return _cache["rarity"]


def _tactic_tr(key: Optional[str]) -> dict[str, Any]:
    """Taktigin sozlukteki kaydi (kimlik, Ingilizce ve Turkce ad, url); yoksa adlar None."""
    info = adversary.tactic_info(key or "") if key else None
    return {k: (info or {}).get(k) for k in ("id", "name_en", "name_tr", "url")} | {"shortname": key}


def _summary_tr(tid: Optional[str]) -> Optional[str]:
    info = adversary.technique_info(tid or "") if tid else None
    return info.get("summary_tr") if info else None


def intel_note(group_id: str) -> dict[str, Any]:
    """Gorev brifingi icin 2-3 kaynakli bilgi ve imza teknikleri. Hicbir cumle uydurulmaz:
    Turkce dosya varsa onun ozeti (kendi atiflariyla), yoksa ATT&CK aciklamasindan alintilar."""
    record = adversary.get(group_id)
    if record is None:
        return {"facts": [], "techniques": []}
    labels = story()["labels"]
    dossier = adversary.dossier(group_id)
    hand = dossier.get("dossier") if dossier.get("source") == "dossier-tr" else None
    facts: list[dict[str, Any]] = []
    if hand and (hand.get("summary") or {}).get("text"):
        facts.append({"kind": "summary", "text": hand["summary"]["text"],
                      "sources": _cite(record, hand["summary"].get("cite") or [], hand.get("sources") or [])})
    when = timeline_year(group_id)
    if when.get("basis") == "active_since":
        facts.append({"kind": "since", "text": f"ATT&CK açıklaması grubun etkinliğini {when['year']} yılına kadar götürüyor:",
                      "quote": when.get("quote"), "sources": [when["source"]]})
    elif when.get("basis") == "campaign":
        facts.append({"kind": "campaign", "text": f"ATT&CK'te kayıtlı kampanya: {when['campaign']} "
                      f"({when['first_seen'][:7]} – {(when.get('last_seen') or '?')[:7]}).", "sources": [when["source"]]})
    elif when.get("basis") == "first_report":
        facts.append({"kind": "first_report", "text": f"Kaynak listesindeki en eski rapor: {when['report']} ({when['year']}).",
                      "sources": [when["source"]]})
    target = next((t for t in (record.get("extracted") or {}).get("targets") or [] if t.get("sentence")), None)
    if target and all(f.get("quote") != target["sentence"] for f in facts):
        facts.append({"kind": "targets", "text": "ATT&CK açıklamasında hedeflerle ilgili cümle:",
                      "quote": target["sentence"], "sources": [_attack_source(record)]})
    if len(facts) < 3 and record.get("campaigns"):
        camp = max(record["campaigns"], key=lambda c: (c.get("last_seen") or "", c["id"]))
        if not any(f["kind"] == "campaign" for f in facts):
            facts.append({"kind": "campaign", "text": f"ATT&CK'te kayıtlı kampanya: {camp['name']} "
                          f"({(camp.get('first_seen') or '?')[:7]} – {(camp.get('last_seen') or '?')[:7]}).",
                          "sources": [{"name": "MITRE ATT&CK", "url": camp.get("url") or record["url"], "title": camp["name"]}]})
    if not facts:
        facts.append({"kind": "record", "text": f"{record['name']} MITRE ATT&CK'te {group_id} kimliğiyle kayıtlı.",
                      "sources": [_attack_source(record)]})
    techniques = []
    if hand and hand.get("signature_techniques"):
        for t in hand["signature_techniques"][:3]:
            techniques.append({"id": t["id"], "name": t.get("name"), "why": t.get("why"),
                               "summary_tr": _summary_tr(t["id"]),
                               "url": f"https://attack.mitre.org/techniques/{t['id'].replace('.', '/')}",
                               "sources": _cite(record, t.get("cite") or [], hand.get("sources") or [])})
    else:
        rarity = _rarity()
        try:
            listed = adversary.techniques(group_id)
        except KeyError:
            listed = []
        for t in sorted(listed, key=lambda t: (rarity.get(t["id"], 0), t["id"]))[:3]:
            techniques.append({"id": t["id"], "name": t["name"], "why": None, "url": t["url"],
                               "summary_tr": _summary_tr(t["id"]), "tactics": t["tactics"],
                               "tactics_info": [_tactic_tr(k) for k in t["tactics"]],
                               "sources": [_attack_source(record)]})
    return {"label": labels["intel"], "note": labels["intel_note"], "facts": facts[:3], "techniques": techniques,
            "attribution": (config()["text"]["attribution"].format(country=adversary.country_name(record["country"]))
                            if record.get("country") else config()["text"]["unattributed"]),
            "dossier": dossier.get("source")}


def chapter_facts(chapter: dict[str, Any]) -> list[dict[str, Any]]:
    """Bolum brifingine eklenen sayisal ve alintili bilgiler (hepsi kadrodan, kaynakli)."""
    if chapter["key"] == HOME_CHAPTER:
        return []
    with _cache_lock:
        cached = _cache.setdefault("chapter_facts", {}).get(chapter["key"])
    if cached is not None:
        return cached
    groups = [adversary.get(g) for g in chapter["groups"]]
    attributed = [g for g in groups if g.get("country")]
    countries = sorted({g["country"] for g in attributed}, key=lambda c: (-sum(1 for g in attributed if g["country"] == c), c))
    attack = {"name": "MITRE ATT&CK", "url": "https://attack.mitre.org/groups/", "title": "ATT&CK grup kayıtları"}
    facts = [{"kind": "count", "text": f"Bu bölümde {len(groups)} grup var; {len(attributed)} tanesi ATT&CK'te bir ülkeye "
              f"atfediliyor ({', '.join(adversary.country_name(c) for c in countries)}), {len(groups) - len(attributed)} tanesi atfedilmemiş.",
              "sources": [attack]}]
    kind = chapter.get("fact_kind") or ""
    if kind == "since_wording":
        quoted = [(timeline_year(g["id"]), g) for g in groups]
        quoted = [(w, g) for w, g in quoted if w.get("basis") == "active_since"]
        if quoted:
            w, g = min(quoted, key=lambda x: (x[0]["year"], x[1]["id"]))
            facts.append({"kind": "since", "text": f"Bölümün en eski kayıtlı izi: {g['name']}.", "quote": w["quote"],
                          "sources": [w["source"]]})
    elif kind.startswith("tactic:"):
        tactic = kind.split(":", 1)[1]
        with_tactic = [g for g in groups if adversary.tactic_profile(g["id"]).get(tactic)] if groups else []
        facts.append({"kind": "tactic", "text": f"Bu bölümdeki {len(groups)} grubun {len(with_tactic)} tanesinin kaydında "
                      f"'{style.TACTIC_LABELS.get(tactic, tactic)}' taktiğine düşen en az bir teknik var.", "sources": [attack]})
    elif kind == "aliases":
        g = max(groups, key=lambda g: (len(g.get("aliases") or []), g["id"]))
        names = [a["alias"] if isinstance(a, dict) else a for a in g.get("aliases") or []]
        facts.append({"kind": "aliases", "text": f"{g['name']} için ATT&CK kaydında {len(names)} farklı ad var: "
                      f"{', '.join(names[:6])}{'…' if len(names) > 6 else ''}.", "sources": [_attack_source(g)]})
    elif kind == "campaigns":
        n = sum(len(g.get("campaigns") or []) for g in groups)
        with_camp = sum(1 for g in groups if g.get("campaigns"))
        facts.append({"kind": "campaigns", "text": f"Bu bölümdeki grupların {with_camp} tanesi için ATT&CK'te toplam {n} "
                      f"kampanya kaydı var.", "sources": [attack]})
    elif kind == "shared_software":
        users: dict[str, set[str]] = defaultdict(set)
        for g in groups:
            for sid in g.get("software") or []:
                users[sid].add(g["id"])
        shared = sorted(((sid, ids) for sid, ids in users.items() if len(ids) > 1), key=lambda x: (-len(x[1]), x[0]))
        if shared:
            sid, ids = shared[0]
            name = adversary._data().software.get(sid, {}).get("name", sid)
            facts.append({"kind": "software", "text": f"{name} yazılımı bu bölümdeki {len(ids)} grubun ATT&CK kaydında geçiyor: "
                          f"{', '.join(sorted(adversary.get(i)['name'] for i in ids))}.", "sources": [attack]})
    elif kind == "latest_campaign":
        camps = [(c, g) for g in groups for c in g.get("campaigns") or [] if c.get("last_seen")]
        if camps:
            c, g = max(camps, key=lambda x: (x[0]["last_seen"], x[0]["id"]))
            facts.append({"kind": "latest", "text": f"Bölümün en yeni kampanya kaydı: {c['name']} ({g['name']}), "
                          f"son görülme {c['last_seen'][:7]}.",
                          "sources": [{"name": "MITRE ATT&CK", "url": c.get("url") or g["url"], "title": c["name"]}]})
    with _cache_lock:
        _cache["chapter_facts"][chapter["key"]] = facts
    return facts


# ---------------------------------------------------------------- gorev sonu degerlendirmesi (benzetme)


def debrief(database: Any, live: dict[str, Any], m: dict[str, Any], outcome: str) -> dict[str, Any]:
    """Tahtada olanlari (tahmin, alarm, plan, matris) grubun kayitli davranisiyla bir benzetme olarak baglar."""
    st = story()
    t = st["debrief"]
    lines: list[dict[str, Any]] = []
    termination = live.get("termination")
    lines.append({"kind": "outcome", "analogy": False, "text": t["outcome"].format(
        outcome=OUTCOME_TR[outcome], result=live.get("result") or "*", termination=f" ({termination})" if termination else "")})
    try:
        profile = adversary.tactic_profile(m["adversary"])
    except KeyError:
        profile = {}
    top = max(profile.items(), key=lambda kv: (kv[1], kv[0]))[0] if any(profile.values()) else None
    forecasts = [r for r in live.get("forecasts") or [] if r.get("grade") in ("exact", "candidate", "miss")]
    if forecasts:
        hits = sum(1 for r in forecasts if r["grade"] != "miss")
        lines.append({"kind": "forecast", "analogy": False, "text": t["forecast"].format(n=len(forecasts), hits=hits)})
        if top:
            lines.append({"kind": "forecast", "analogy": True, "text": t["forecast_analogy"].format(
                tactic=style.TACTIC_LABELS.get(top, top))})
    else:
        lines.append({"kind": "forecast", "analogy": False, "text": t["forecast_none"]})
    for a in live.get("alarms") or []:
        label = "mat fırsatı" if a.get("kind") == "mate" else "materyal fırsatı"
        key = "alarm_solved" if a.get("solved") and a.get("in_time") else "alarm_missed"
        lines.append({"kind": "alarm", "analogy": False, "text": t[key].format(kind=label, solution=a.get("solution_san") or "?")})
    if live.get("alarms"):
        lines.append({"kind": "alarm", "analogy": True, "text": t["alarm_analogy"]})
    marks = [r for r in live.get("adherence") or [] if r.get("fits") in (True, False)]
    if marks:
        lines.append({"kind": "plan", "analogy": False, "text": t["plan"].format(
            fits=sum(1 for r in marks if r["fits"]), n=len(marks))})
    if live.get("game_id"):
        from profiling import matrix
        rows = database.user_moves(int(live["player_id"]), include_opponent=True, include_assisted=True,
                                   game_id=int(live["game_id"]))
        if rows:
            report = matrix.for_game(rows)
            red = report["totals"]["by_technique"]
            best = max(red.items(), key=lambda kv: (kv[1]["red"], kv[0]))
            if best[1]["red"]:
                label = next(x["label"] for x in matrix.TECHNIQUES if x["key"] == best[0])
                lines.append({"kind": "board", "analogy": False, "text": t["board"].format(technique=label)})
    techniques = intel_note(m["adversary"])["techniques"]
    if techniques:
        lines.append({"kind": "techniques", "analogy": True, "text": t["techniques"].format(
            list=", ".join(f"{x['id']} {x['name']}" for x in techniques))})
    return {"label": st["labels"]["debrief"], "lines": lines, "note": st["labels"]["debrief_note"],
            "techniques": techniques,
            "top_tactic": top and {"key": top, "label": style.TACTIC_LABELS.get(top, top), **_tactic_tr(top)}}


# ---------------------------------------------------------------- sema 7 ilerlemesini bolumlere tasima

_OLD_KEY = re.compile(r"^[a-z]+-\d{2}-(g\d{4})$")


def _new_key_for(old: str) -> Optional[str]:
    if old in missions_by_key():
        return old
    found = _OLD_KEY.match(old or "")
    if not found:
        return None
    gid = found.group(1).upper()
    targets = [m["key"] for m in missions_by_key().values() if m["adversary"] == gid and m["chapter"] != HOME_CHAPTER]
    return targets[0] if len(targets) == 1 else None


def ensure_layout(database: Any) -> dict[str, Any]:
    """Eski (bolge merdiveni) gorev anahtarlarini bolum gorevlerine tasir; bir kez calisir.

    Ayni grubun eski gorevleri (kucuk bolgelerde tekrar eden merdiven) tek gorevde
    toplanir: zafer, kayip, beraberlik sayilari eklenir, eski anahtarlar
    ``legacy_keys`` sutununda saklanir. Defter satirlari silinmez; yalnizca
    ``mission_key`` yeni anahtara cevrilir, bakiye degismez.
    """
    want = layout_version()
    if database.get_meta("campaign_layout") == want:
        return {"migrated": 0}
    moved = 0
    with database.tx() as conn:
        if conn.execute("SELECT value FROM meta WHERE key='campaign_layout'").fetchone() == (want,):
            return {"migrated": 0}
        mapping: dict[str, str] = {}
        for table in ("campaign_progress", "campaign_results", "campaign_ledger", "live_games", "case_issued", "case_results"):
            column = "campaign_mission" if table == "live_games" else "mission_key"
            for (key,) in conn.execute(f"SELECT DISTINCT {column} FROM {table} WHERE {column} IS NOT NULL").fetchall():
                new = _new_key_for(key)
                if new and new != key:
                    mapping[key] = new
        rows = conn.execute("SELECT * FROM campaign_progress").fetchall()
        merged: dict[tuple[int, str], dict[str, Any]] = {}
        for r in rows:
            r = dict(r)
            new = mapping.get(r["mission_key"], r["mission_key"])
            slot = merged.setdefault((r["player_id"], new), {"wins": 0, "draws": 0, "losses": 0, "last_result": None,
                                                              "last_live_id": None, "updated_at": "", "legacy": []})
            for col in ("wins", "draws", "losses"):
                slot[col] += int(r.get(col) or 0)
            if (r.get("updated_at") or "") >= slot["updated_at"]:
                slot.update(last_result=r.get("last_result"), last_live_id=r.get("last_live_id"),
                            updated_at=r.get("updated_at") or "")
            if r["mission_key"] != new:
                slot["legacy"].append(r["mission_key"])
                moved += 1
            slot["legacy"].extend(json.loads(r.get("legacy_keys") or "[]"))
        conn.execute("DELETE FROM campaign_progress")
        for (pid, key), s in merged.items():
            conn.execute("INSERT INTO campaign_progress(player_id, mission_key, wins, draws, losses, last_result, "
                         "last_live_id, updated_at, legacy_keys) VALUES (?,?,?,?,?,?,?,?,?)",
                         (pid, key, s["wins"], s["draws"], s["losses"], s["last_result"], s["last_live_id"],
                          s["updated_at"] or None, json.dumps(sorted(set(s["legacy"]))) if s["legacy"] else None))
        for old, new in mapping.items():
            for table in ("campaign_results", "campaign_ledger", "case_issued", "case_results"):
                conn.execute(f"UPDATE {table} SET mission_key = ? WHERE mission_key = ?", (new, old))
            conn.execute("UPDATE live_games SET campaign_mission = ? WHERE campaign_mission = ?", (new, old))
        conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('campaign_layout', ?)", (want,))
    return {"migrated": moved, "keys": len(mapping)}


# ---------------------------------------------------------------- defter


def _last_balance(conn: Any, player_id: int) -> Optional[int]:
    row = conn.execute("SELECT balance FROM campaign_ledger WHERE player_id = ? ORDER BY id DESC LIMIT 1",
                       (player_id,)).fetchone()
    return None if row is None else int(row[0])


def _insert(conn: Any, player_id: int, delta: int, balance: int, reason: str, kind: str,
            mission_key: Optional[str], live_id: Optional[int]) -> dict[str, Any]:
    from profiling.db import utcnow
    created = utcnow()
    cur = conn.execute(
        "INSERT INTO campaign_ledger(player_id, created_at, delta, balance, reason, kind, mission_key, live_id) "
        "VALUES (?,?,?,?,?,?,?,?)", (player_id, created, delta, balance, reason, kind, mission_key, live_id))
    return {"id": int(cur.lastrowid), "created_at": created, "delta": delta, "balance": balance,
            "reason": reason, "kind": kind, "mission_key": mission_key, "live_id": live_id}


def post(database: Any, player_id: int, delta: int, reason: str, kind: str, *,
         mission_key: Optional[str] = None, live_id: Optional[int] = None,
         purchase: bool = False) -> dict[str, Any]:
    """Deftere bir satir yazar ve yeni bakiyeyi dondurur.

    Ceza (``purchase=False``) bakiyeyi en fazla sifira indirir; satin alma
    (``purchase=True``) bakiye yetmiyorsa ``InsufficientPoints`` firlatir.
    """
    with database.tx() as conn:
        current = _last_balance(conn, player_id)
        if current is None:
            start = int(config()["economy"]["start_balance"])
            _insert(conn, player_id, start, start, "Sefer başlangıç ödeneği", "start", None, None)
            current = start
        delta = int(delta)
        if delta < 0 and current + delta < 0:
            if purchase:
                raise InsufficientPoints(f"İstihbarat puanın yetmiyor: {-delta} puan gerekiyor, bakiyen {current}.")
            delta = -current
        return _insert(conn, player_id, delta, current + delta, reason, kind, mission_key, live_id)


def balance(database: Any, player_id: int) -> int:
    row = database.query_one("SELECT balance FROM campaign_ledger WHERE player_id = ? ORDER BY id DESC LIMIT 1",
                             (player_id,))
    if row is None:
        return _start(database, player_id)
    return int(row["balance"])


def _start(database: Any, player_id: int) -> int:
    with database.tx() as conn:
        current = _last_balance(conn, player_id)
        if current is not None:
            return current
        start = int(config()["economy"]["start_balance"])
        _insert(conn, player_id, start, start, "Sefer başlangıç ödeneği", "start", None, None)
        return start


def ledger(database: Any, player_id: int, limit: int = 20, live_id: Optional[int] = None) -> list[dict[str, Any]]:
    if live_id is not None:
        rows = database.query("SELECT * FROM campaign_ledger WHERE player_id = ? AND live_id = ? ORDER BY id",
                              (player_id, live_id))
    else:
        rows = database.query("SELECT * FROM campaign_ledger WHERE player_id = ? ORDER BY id DESC LIMIT ?",
                              (player_id, limit))
    return [dict(r) for r in rows]


def price(item: str, piece: Optional[str] = None) -> int:
    prices = config()["economy"]["prices"]
    if item == "restore":
        return int(prices["restore"][piece or "P"])
    return int(prices[item])


def forecast_points(database: Any, live: dict[str, Any], result: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """Sefer gorevinde notlanmis tahmin puan kazandirir ya da kaybettirir."""
    if not live.get("campaign_mission") or not result:
        return None
    grade = result.get("grade")
    table = config()["economy"]["forecast"]
    if grade not in table or not table[grade]:
        return None
    label = {"exact": "tam isabet", "candidate": "yakın", "miss": "tutmadı"}.get(grade, grade)
    what = "Hat tahmini" if result.get("kind") == "line" else "Tahmin"
    return post(database, int(live["player_id"]), int(table[grade]), f"{what}: {label}", "forecast",
                mission_key=live["campaign_mission"], live_id=int(live["id"]))


def case_intel(points: int) -> int:
    """Vaka motorunun puanini (dogru 100-300, yanlis -25/-38/-50) istihbarat puanina cevirir.

    Dogru: ``points / points_per_intel`` (en az ``min_intel``); yanlis: ``-penalty /
    penalty_per_intel`` (en az ``min_intel``). Varsayilanla dogru cevap +2..+6, yanlis
    -1..-2: bir vaka bir tahmin kadar eder (tam isabet +3, iska -2), bir gorev kadar degil.
    """
    table = config()["economy"]["case"]
    floor = int(table["min_intel"])
    if points > 0:
        return max(floor, int(points / float(table["points_per_intel"]) + 0.5))
    if points < 0:
        return -max(floor, int(-points / float(table["penalty_per_intel"]) + 0.5))
    return 0


def case_daily_cap() -> int:
    """Vaka cevaplarindan bir gunde kazanilabilecek en fazla istihbarat puani (sinirsiz alistirma ekonomiyi bozmasin)."""
    return int(config()["economy"]["case"]["daily_cap"])


def case_earned_today(database: Any, player_id: int) -> int:
    from profiling.db import utcnow
    row = database.query_one("SELECT COALESCE(SUM(delta), 0) AS n FROM campaign_ledger WHERE player_id = ? "
                             "AND kind = 'case' AND delta > 0 AND created_at LIKE ?", (player_id, utcnow()[:10] + "%"))
    return int(row["n"]) if row else 0


def award_case_answer(database: Any, player_id: int, points: int, reason: str,
                      live_id: Optional[int] = None, mission_key: Optional[str] = None) -> Optional[dict[str, Any]]:
    """Notlanmis vaka cevabini (``training.cases.grade`` puani) deftere yazar."""
    delta = case_intel(int(points))
    if not delta:
        return None
    return post(database, player_id, delta, reason, "case", mission_key=mission_key, live_id=live_id)


def alarm_intel(kind: str, solved: bool, in_time: bool, elapsed_ms: Optional[float]) -> int:
    """Alarm puani: zamaninda bulunan kazandiran hamle taban + hiz bonusu; kacirilan alarm kucuk ceza."""
    table = config()["economy"]["alarm"]
    if not solved:
        return int(table["miss"])
    if not in_time:
        return 0
    bonus = float(table["speed_bonus_max"]) * 0.5 ** (max(0.0, float(elapsed_ms or 0)) / float(table["speed_half_life_ms"]))
    return int(table[kind]) + int(bonus + 0.5)


# ---------------------------------------------------------------- ilerleme


def progress(database: Any, player_id: int) -> dict[str, dict[str, Any]]:
    rows = database.query("SELECT * FROM campaign_progress WHERE player_id = ?", (player_id,))
    return {r["mission_key"]: dict(r) for r in rows}


def statuses(prog: dict[str, dict[str, Any]]) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    """(bolge, gorev, bolum) durumlari.

    Bolum: ``locked`` / ``open`` / ``cleared`` (ana hattin tumu kazanildi). Ilk bolum
    acik; sonraki, oncekinin ana hatti bitince acilir. Gorev: ``won`` (bolum kilitli
    olsa bile kazanilmis gorev kazanilmis gorunur), ``available``, ``locked``. Ana hat
    sirayla; yan gorevler ve acik dosyalar bolumu acilinca hepsi acik.
    """
    won = {k for k, p in prog.items() if int(p.get("wins") or 0) > 0}
    chapter_status: dict[str, str] = {}
    mission_status: dict[str, str] = {}
    previous_cleared = True
    for ch in chapters():
        is_open = previous_cleared
        main_won = all(k in won for k in ch["main"])
        chapter_status[ch["key"]] = "cleared" if is_open and main_won else "open" if is_open else "locked"
        prev = True
        for key in ch["main"]:
            mission_status[key] = "won" if key in won else "available" if is_open and prev else "locked"
            prev = key in won
        for key in ch["optional"] + ch["cases"]:
            mission_status[key] = "won" if key in won else "available" if is_open else "locked"
        previous_cleared = is_open and main_won
    region_status: dict[str, str] = {}
    for region in regions():
        states = [mission_status[m["key"]] for m in region["missions"]]
        region_status[region["key"]] = ("cleared" if all(s == "won" for s in states)
                                        else "open" if any(s != "locked" for s in states) else "locked")
    return region_status, mission_status, chapter_status


def _chapter(key: str) -> dict[str, Any]:
    return next(ch for ch in chapters() if ch["key"] == key)


def _requirement(m: dict[str, Any], mission_status: dict[str, str], chapter_status: dict[str, str]) -> Optional[str]:
    if mission_status[m["key"]] != "locked":
        return None
    ch = _chapter(m["chapter"])
    if chapter_status[ch["key"]] == "locked":
        before = _chapter(ch["opens_after"])
        return f"\"{ch['title']}\" bölümüyle açılır: önce \"{before['title']}\" bölümünün ana hattını tamamla."
    previous = mission(ch["main"][m["index"] - 1])
    return f"Önce \"{previous['title']}\" görevini kazan."


def outcome_for(result: Optional[str], user_color: str) -> str:
    if result == "1/2-1/2":
        return "draw"
    if (result == "1-0" and user_color == "white") or (result == "0-1" and user_color == "black"):
        return "win"
    return "loss"


def _official(live: dict[str, Any]) -> bool:
    if live.get("status") == "abandoned":
        return True
    return live.get("result") is not None and (live.get("status") == "finished" or live.get("overtime_ply") is not None)


def settle(database: Any, live: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Bitmis sefer oyununu bir kez kaydeder: sonuc, puan, ilerleme, acilan gorevler, degerlendirme."""
    ensure_layout(database)
    key = live.get("campaign_mission")
    m = mission(key) if key else None
    if m is None or not _official(live):
        return None
    from profiling.db import utcnow
    pid, live_id = int(live["player_id"]), int(live["id"])
    result = live.get("result") if live.get("status") != "abandoned" else "*"
    outcome = outcome_for(result, live["user_color"])
    with database.tx() as conn:
        cur = conn.execute(
            "INSERT OR IGNORE INTO campaign_results(live_id, player_id, mission_key, outcome, result, termination, "
            "delta, unlocked, created_at) VALUES (?,?,?,?,?,?,0,'[]',?)",
            (live_id, pid, key, outcome, result, live.get("termination") or ("Terk edildi" if result == "*" else None),
             utcnow()))
        if cur.rowcount == 0:
            return None
    before = statuses(progress(database, pid))
    previous = progress(database, pid).get(key) or {}
    first_win = outcome == "win" and not int(previous.get("wins") or 0)
    column = {"win": "wins", "draw": "draws", "loss": "losses"}[outcome]
    database.execute(
        "INSERT INTO campaign_progress(player_id, mission_key, wins, draws, losses, last_result, last_live_id, updated_at) "
        "VALUES (?,?,0,0,0,?,?,?) ON CONFLICT(player_id, mission_key) DO NOTHING",
        (pid, key, outcome, live_id, utcnow()))
    database.execute(
        f"UPDATE campaign_progress SET {column} = {column} + 1, last_result = ?, last_live_id = ?, updated_at = ? "
        "WHERE player_id = ? AND mission_key = ?", (outcome, live_id, utcnow(), pid, key))
    economy = config()["economy"]
    reward = int(m["reward"])
    if outcome == "win":
        delta = reward if first_win else int(round(reward * float(economy["repeat_win_share"])))
        reason = f"{m['title']}: zafer" + ("" if first_win else " (tekrar)")
    elif outcome == "draw":
        delta = int(round(reward * float(economy["draw_share"]))) if not int(previous.get("wins") or 0) and not int(previous.get("draws") or 0) else 0
        # Beraberlik payi gorev basina bir kez: ust uste beraberlik, tekrar kazanmaktan karli olmasin.
        reason = f"{m['title']}: berabere"
    else:
        delta = -int(economy["loss"])
        reason = f"{m['title']}: kayıp"
    row = post(database, pid, delta, reason, "mission", mission_key=key, live_id=live_id) if delta else None
    after = statuses(progress(database, pid))
    unlocked = [{"type": "mission", "key": k, "title": mission(k)["title"], "line": mission(k)["line"]}
                for k, s in after[1].items() if s == "available" and before[1].get(k) == "locked"]
    unlocked += [{"type": "chapter", "key": ch["key"], "name": ch["title"]} for ch in chapters()
                 if after[2][ch["key"]] != "locked" and before[2][ch["key"]] == "locked"]
    unlocked += [{"type": "region", "key": r["key"], "name": r["name"]} for r in regions()
                 if after[0][r["key"]] != "locked" and before[0][r["key"]] == "locked"]
    report = debrief(database, live, m, outcome)
    database.execute("UPDATE campaign_results SET delta = ?, unlocked = ?, debrief = ? WHERE live_id = ?",
                     (row["delta"] if row else 0, json.dumps(unlocked, ensure_ascii=False),
                      json.dumps(report, ensure_ascii=False), live_id))
    return result_row(database, live_id)


def result_row(database: Any, live_id: int) -> Optional[dict[str, Any]]:
    row = database.query_one("SELECT * FROM campaign_results WHERE live_id = ?", (live_id,))
    if row is None:
        return None
    data = dict(row)
    data["unlocked"] = json.loads(data.get("unlocked") or "[]")
    data["debrief"] = json.loads(data["debrief"]) if data.get("debrief") else None
    data["outcome_tr"] = OUTCOME_TR[data["outcome"]]
    return data


def sync(database: Any, player_id: int) -> list[dict[str, Any]]:
    """Kaydedilmemis bitmis sefer oyunlarini kaydeder (resmi sonuc ilk bitiste belli olur)."""
    ensure_layout(database)
    rows = database.query(
        "SELECT id FROM live_games WHERE player_id = ? AND campaign_mission IS NOT NULL "
        "AND id NOT IN (SELECT live_id FROM campaign_results) "
        "AND (status IN ('finished', 'abandoned') OR overtime_ply IS NOT NULL)", (player_id,))
    out = []
    for r in rows:
        live = database.get_live_game(int(r["id"]), player_id)
        settled = settle(database, live) if live else None
        if settled:
            out.append(settled)
    return out


def mission_view(m: dict[str, Any], status: str, prog: Optional[dict[str, Any]],
                 requirement: Optional[str]) -> dict[str, Any]:
    p = prog or {}
    losses = int(p.get("losses") or 0)
    view = {k: v for k, v in m.items() if k != "start_fen"}
    view.update({"status": status, "requirement": requirement, "wins": int(p.get("wins") or 0),
                 "losses": losses, "draws": int(p.get("draws") or 0),
                 "engine_elo": effective_elo(m, losses), "last_result": p.get("last_result")})
    return view


def mission_detail(database: Any, player_id: int, key: str) -> Optional[dict[str, Any]]:
    """Tek gorev: brifing, senaryo, istihbarat notu, son degerlendirme."""
    ensure_layout(database)
    m = mission(key)
    if m is None:
        return None
    prog = progress(database, player_id)
    _, mission_status, chapter_status = statuses(prog)
    view = mission_view(m, mission_status[key], prog.get(key), _requirement(m, mission_status, chapter_status))
    view["intel"] = intel_note(m["adversary"])
    last = database.query_one("SELECT live_id FROM campaign_results WHERE player_id = ? AND mission_key = ? "
                              "ORDER BY created_at DESC, live_id DESC LIMIT 1", (player_id, key))
    view["last_debrief"] = (result_row(database, int(last["live_id"])) or {}).get("debrief") if last else None
    ch = _chapter(m["chapter"])
    view["chapter_title"] = ch["title"]
    return view


def state(database: Any, player_id: int, active: Sequence[dict[str, Any]] = ()) -> dict[str, Any]:
    sync(database, player_id)
    bal = balance(database, player_id)
    prog = progress(database, player_id)
    region_status, mission_status, chapter_status = statuses(prog)

    def view(key: str) -> dict[str, Any]:
        m = mission(key)
        return mission_view(m, mission_status[key], prog.get(key), _requirement(m, mission_status, chapter_status))

    out_chapters = []
    for ch in chapters():
        main = [view(k) for k in ch["main"]]
        optional = [view(k) for k in ch["optional"]]
        before = _chapter(ch["opens_after"]) if ch["opens_after"] else None
        out_chapters.append({
            "key": ch["key"], "number": ch["number"], "title": ch["title"], "period": ch["period"],
            "lesson": ch["lesson"], "briefing": ch["briefing"], "facts": chapter_facts(ch),
            "status": chapter_status[ch["key"]], "regions": ch["regions"], "groups": ch["groups"],
            "requirement": (None if chapter_status[ch["key"]] != "locked"
                            else f"Önce \"{before['title']}\" bölümünün ana hattını tamamla."),
            "main": main, "optional": optional, "cases": [k for k in ch["cases"]],
            "main_total": len(main), "main_won": sum(1 for x in main if x["status"] == "won"),
            "optional_total": len(optional), "optional_won": sum(1 for x in optional if x["status"] == "won"),
        })
    board_missions = [view(k) for ch in chapters() for k in ch["cases"]]
    out_regions = []
    for region in regions():
        missions = [view(m["key"]) for m in region["missions"]]
        won = sum(1 for m in missions if m["status"] == "won")
        beaten = len({m["adversary"] for m in missions if m["status"] == "won" and m["placed"]})
        first_locked = next((m for m in missions if m["status"] == "locked"), None)
        out_regions.append({**{k: v for k, v in region.items() if k != "missions"},
                            "status": region_status[region["key"]], "missions": missions,
                            "won": won, "total": len(missions), "groups_beaten": beaten,
                            "requirement": (first_locked["requirement"] if region_status[region["key"]] == "locked"
                                            and first_locked else None)})
    current = next((m for ch in out_chapters for m in ch["main"] if m["status"] == "available"), None)
    current = current or next((m for ch in out_chapters for m in ch["optional"] if m["status"] == "available"), None)
    open_chapter = next((ch for ch in out_chapters if ch["status"] == "open"), None)
    economy = config()["economy"]
    st = story()
    return {
        "layout": layout_version(),
        "balance": bal,
        "chapters": out_chapters,
        "chapter": open_chapter["key"] if open_chapter else None,
        "cases_board": {"title": st["cases"]["title"], "text": st["cases"]["text"],
                        "total": len(board_missions),
                        "unlocked": sum(1 for m in board_missions if m["status"] != "locked"),
                        "won": sum(1 for m in board_missions if m["status"] == "won"),
                        "missions": board_missions},
        "regions": out_regions,
        "current": current["key"] if current else None,
        "ledger": ledger(database, player_id, 20),
        "prices": {"hint": price("hint"), "plan": price("plan"), "time": price("time"),
                   "restore": dict(economy["prices"]["restore"]),
                   "extra_time_sec": int(economy["extra_time_sec"]),
                   "max_time_purchases": int(economy["max_time_purchases"])},
        "rewards": {"forecast": dict(economy["forecast"]), "case": dict(economy["case"]),
                    "alarm": dict(economy["alarm"]),
                    "win": dict(economy["win"]), "loss": int(economy["loss"]),
                    "repeat_win_share": economy["repeat_win_share"], "draw_share": economy["draw_share"]},
        "active": list(active),
    }


def time_purchases(database: Any, player_id: int, live_id: int) -> int:
    row = database.query_one("SELECT COUNT(*) AS n FROM campaign_ledger WHERE player_id = ? AND live_id = ? "
                             "AND kind = 'time'", (player_id, live_id))
    return int(row["n"]) if row else 0


def live_block(database: Any, live: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Oyun durumundaki ``campaign`` blogu."""
    ensure_layout(database)
    key = live.get("campaign_mission")
    if key and mission(key) is None:
        live = database.get_live_game(int(live["id"])) or live  # tasinmis anahtar
        key = live.get("campaign_mission")
    m = mission(key) if key else None
    if m is None:
        return None
    pid, live_id = int(live["player_id"]), int(live["id"])
    if _official(live):
        settle(database, live)  # bir kez; resmi sonuc ilk bitiste kaydedilir
    used = time_purchases(database, pid, live_id)
    limit = int(config()["economy"]["max_time_purchases"])
    restored = database.query_one(
        "SELECT reason FROM campaign_ledger WHERE player_id = ? AND live_id = ? AND kind = 'restore'", (pid, live_id))
    return {
        "mission": m["key"], "title": m["title"], "kind": m["kind"], "kind_tr": m["kind_tr"],
        "region": m["region"], "chapter": m["chapter"], "chapter_title": _chapter(m["chapter"])["title"],
        "line": m["line"], "difficulty": m["difficulty"], "brief": m["brief"], "scenario": m["scenario"],
        "attribution": m["attribution"], "handicap": m["handicap"], "restored": bool(restored),
        "balance": balance(database, pid),
        "prices": {"hint": price("hint"), "plan": price("plan"), "time": price("time")},
        "time_purchases_left": max(0, limit - used) if live.get("base_ms") else 0,
        "result": result_row(database, live_id),
    }

"""Sefer: tehdit gruplarina karsi bolge bolge ilerleyen gorev zinciri.

Kurallar (sayilar ve metinler ``data/campaign/campaign.json``):

* **Bolgeler kadrodan turetilir.** ``core.adversary`` ATT&CK gruplarinin atfedildigi
  her ulke bir bolgedir; baslangic Turkiye, ana hatta sonra grup sayisi az olandan
  coga dogru (esitlikte ulke kodu). Atfedilmemis gruplar ayri bir yan cephedir;
  baslangic bolgesi temizlenince acilir. Katalog disi devlet birimleri seferde yok.
* **Her bolge bir merdivendir.** Gruplar teknik sayisina gore (azdan coga) siralanir;
  en az ``min_ladder`` gorev olur (tek gruplu bolgede ayni grup farkli gorevlerle
  doner). Gorevler sirayla acilir; bolgenin tum gorevleri kazanilinca sonraki acilir.
* **Gorev:** savunma (siyahsin, eksik taslarla baslarsin) ya da saldiri (beyazsin,
  dusman eksik taslarla baslar); zorluk motor gucunden; saat zorluktan.
* **Kaybetmek cikmaz sokak degildir:** gorev acik kalir, her kayip motoru biraz
  zayiflatir (``loss_relief``), puan bakiyesi hicbir zaman eksiye dusmez.
* **Puan defteri:** her kazanc ve harcama bir satir. Ceza bakiyeyi sifirin altina
  indiremez; satin alma bakiye yetmiyorsa reddedilir.

Olcum: sefer oyunlari eksik tasla basladigi icin ``assisted`` sayilir; profil
metriklerine girmez, hatalardan bulmaca uretimi onlari yine kullanir. Sefer kendi
sonucunu ``campaign_results`` tablosuna yazar (resmi sonuc; sure bitiminden sonraki
suresiz devam sonucu degistirmez).
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
from collections import defaultdict
from typing import Any, Optional, Sequence

import chess

from core import adversary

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


# ---------------------------------------------------------------- bolgeler ve gorevler


def _groups() -> list[dict[str, Any]]:
    return [g for g in adversary.all_groups() if g["kind"] == adversary.KIND_ATTACK]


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
    """Us bolgesi: once tatbikat (us ulkesine atfedilen grup kirmizi takim olur), sonra
    kaydinda us ulkesini hedef aldigi yazan gruplara karsi savunmalar.

    Savunmalardaki gruplar kendi bolgelerine yerlesik kalir (``placed: False``); burada
    yenilmeleri o bolgedeki gorevi saymaz. Kaynakli hedef uc grubu bulmazsa savunmalar
    tekrar eder (zorluk sira ile artar), baglanti uydurulmaz.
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


def _region_plan(groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Sefer bolgesi: savunma ve saldiri sirayla, son gorev bolge operasyonu (saldiri)."""
    groups = _by_techniques(groups)
    size = max(len(groups), int(config()["min_ladder"]))
    plan = []
    for i in range(size):
        final = i == size - 1
        plan.append({"group": groups[i % len(groups)], "kind": "saldiri" if final or i % 2 == 1 else "savunma",
                     "placed": True, "final": final})
    return plan


def regions() -> list[dict[str, Any]]:
    """Bolgeler, ana hat sirasiyla; en sonda atfedilmemis yan cephe. Her biri gorevleriyle.

    ``groups``: bolgeye **yerlesik** gruplar (her grup tam bir bolgede). Us bolgesindeki
    savunma gorevlerinin dusmanlari baska bolgelere yerlesiktir (``visitors``).
    """
    with _cache_lock:
        if "regions" in _cache:
            return _cache["regions"]
    cfg = config()
    groups = _groups()
    by_country: dict[Optional[str], list[dict[str, Any]]] = defaultdict(list)
    for group in groups:
        by_country[group["country"]].append(group)
    start = cfg["start_region"]
    if start not in by_country:
        raise ValueError(f"Başlangıç bölgesine ({start}) atfedilen grup yok.")
    others = sorted((c for c in by_country if c and c != start), key=lambda c: (len(by_country[c]), c))
    main = [start, *others]
    plans = {code: (_home_plan(start, by_country[code], groups) if code == start else _region_plan(by_country[code]))
             for code in main}

    out: list[dict[str, Any]] = []
    main_total = sum(len(p) for p in plans.values())
    index = 0
    for order, code in enumerate(main):
        name = adversary.country_name(code)
        text = cfg["text"]["region_start"] if code == start else cfg["text"]["region_attributed"].format(country=name)
        region = {"key": code.lower(), "code": code, "name": name, "track": "main", "order": order,
                  "kind": "start" if code == start else "attributed", "description": text,
                  "opens_after": main[order - 1].lower() if order else None,
                  "groups": sorted(g["id"] for g in by_country[code])}
        region["missions"] = _ladder(region, plans[code], index, main_total,
                                     cfg["strength"]["main_from"], cfg["strength"]["main_to"])
        index += len(region["missions"])
        out.append(region)
    if by_country.get(None):
        plan = _region_plan(by_country[None])
        region = {"key": UNATTRIBUTED, "code": None, "name": "Atfedilmemiş", "track": "side",
                  "order": len(out), "kind": "unattributed", "description": cfg["text"]["region_unattributed"],
                  "opens_after": start.lower(), "groups": sorted(g["id"] for g in by_country[None])}
        region["missions"] = _ladder(region, plan, 0, len(plan),
                                     cfg["strength"]["side_from"], cfg["strength"]["side_to"])
        out.append(region)
    home_of = {gid: r["key"] for r in out for gid in r["groups"]}
    for region in out:
        region["visitors"] = sorted({m["adversary"] for m in region["missions"] if not m["placed"]})
        for m in region["missions"]:
            m["home_region"] = home_of.get(m["adversary"])
    with _cache_lock:
        _cache["regions"] = out
    return out


def _ladder(region: dict[str, Any], plan: list[dict[str, Any]], first: int, total: int,
            elo_from: int, elo_to: int) -> list[dict[str, Any]]:
    cfg = config()
    text = cfg["text"]
    missions = []
    for i, entry in enumerate(plan):
        group, kind, final = entry["group"], entry["kind"], bool(entry.get("final"))
        step = (first + i) / (total - 1) if total > 1 else 0.0
        elo = int(round((elo_from + (elo_to - elo_from) * step) / 10.0) * 10)
        difficulty = difficulty_for(elo)
        key = f"{region['key']}-{i + 1:02d}-{group['id'].lower()}"
        user_white = kind != "savunma"
        # Eksik taraf hep siyah: savunmada oyuncu (siyah, ilk hamle dusmanin), saldiride dusman.
        # Tatbikat esit materyalle oynanir.
        position = build_position(chess.BLACK, cfg["handicap"][kind][str(difficulty)], seed=key)
        country = group["country"]
        missing = describe_removed(position["removed"])
        evidence = entry.get("evidence")
        if kind == "tatbikat":
            title, brief = text["tatbikat_title"], text["tatbikat_brief"]
        elif entry.get("home"):
            title = text["home_final_title"] if final else text["savunma_title"]
            brief = text["home_defense_brief"]
        else:
            title = text["final_title"] if final else text[f"{kind}_title"]
            brief = text[f"{kind}_brief"]
        fill = {"group": group["name"], "missing": missing,
                "evidence": evidence["sentence"] if evidence else ""}
        missions.append({
            "key": key, "region": region["key"], "index": i, "final": final,
            "adversary": group["id"], "adversary_name": group["name"],
            "kind": kind, "kind_tr": KIND_TR[kind], "exercise": kind == "tatbikat",
            "placed": bool(entry["placed"]), "evidence": evidence,
            "user_color": "white" if user_white else "black",
            "difficulty": difficulty, "elo": elo,
            "time_control": dict(cfg["time_controls"][str(difficulty)]),
            "handicap": {"side": "user" if kind == "savunma" else "enemy" if kind == "saldiri" else None,
                         "removed": position["removed"], "deficit": position["deficit"]},
            "start_fen": position["fen"],
            "reward": int(cfg["economy"]["win"][str(difficulty)]),
            "title": title.format(**fill),
            "brief": brief.format(**fill),
            "attribution": (text["attribution"].format(country=adversary.country_name(country))
                            if country else text["unattributed"]),
        })
    return missions


def missions_by_key() -> dict[str, dict[str, Any]]:
    with _cache_lock:
        cached = _cache.get("by_key")
    if cached is None:
        cached = {m["key"]: m for r in regions() for m in r["missions"]}
        with _cache_lock:
            _cache["by_key"] = cached
    return cached


def mission(key: str) -> Optional[dict[str, Any]]:
    return missions_by_key().get(key)


def effective_elo(m: dict[str, Any], losses: int) -> int:
    """Her kayip motoru biraz zayiflatir (en fazla ``max_relief_losses`` kayip kadar)."""
    s = config()["strength"]
    return max(int(s["floor"]), int(m["elo"]) - int(s["loss_relief"]) * min(int(losses), int(s["max_relief_losses"])))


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


def statuses(prog: dict[str, dict[str, Any]]) -> tuple[dict[str, str], dict[str, str]]:
    """(bolge durumu, gorev durumu): locked / open / cleared ve locked / available / won."""
    region_status: dict[str, str] = {}
    mission_status: dict[str, str] = {}
    cleared: dict[str, bool] = {}
    for region in regions():
        after = region["opens_after"]
        is_open = after is None or cleared.get(after, False)
        prev_won = True
        all_won = True
        for m in region["missions"]:
            won = int((prog.get(m["key"]) or {}).get("wins") or 0) > 0
            if not is_open:
                mission_status[m["key"]] = "locked"
            elif won:
                mission_status[m["key"]] = "won"
            elif prev_won:
                mission_status[m["key"]] = "available"
            else:
                mission_status[m["key"]] = "locked"
            prev_won = won
            all_won = all_won and won
        cleared[region["key"]] = is_open and all_won
        region_status[region["key"]] = "cleared" if cleared[region["key"]] else "open" if is_open else "locked"
    return region_status, mission_status


def _requirement(region: dict[str, Any], m: dict[str, Any], region_status: dict[str, str],
                 mission_status: dict[str, str]) -> Optional[str]:
    if mission_status[m["key"]] != "locked":
        return None
    if region_status[region["key"]] == "locked":
        before = next(r for r in regions() if r["key"] == region["opens_after"])
        return f"Önce {before['name']} bölgesindeki tüm görevleri kazan."
    previous = region["missions"][m["index"] - 1]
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
    """Bitmis sefer oyununu bir kez kaydeder: sonuc, puan, ilerleme, acilan gorevler."""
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
    before_regions, before_missions = statuses(progress(database, pid))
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
        delta = int(round(reward * float(economy["draw_share"]))) if not int(previous.get("wins") or 0) else 0
        reason = f"{m['title']}: berabere"
    else:
        delta = -int(economy["loss"])
        reason = f"{m['title']}: kayıp"
    row = post(database, pid, delta, reason, "mission", mission_key=key, live_id=live_id) if delta else None
    after_regions, after_missions = statuses(progress(database, pid))
    unlocked = [{"type": "mission", "key": k, "title": mission(k)["title"]}
                for k, s in after_missions.items() if s == "available" and before_missions.get(k) == "locked"]
    unlocked += [{"type": "region", "key": r["key"], "name": r["name"]} for r in regions()
                 if after_regions[r["key"]] != "locked" and before_regions[r["key"]] == "locked"]
    database.execute("UPDATE campaign_results SET delta = ?, unlocked = ? WHERE live_id = ?",
                     (row["delta"] if row else 0, json.dumps(unlocked, ensure_ascii=False), live_id))
    return result_row(database, live_id)


def result_row(database: Any, live_id: int) -> Optional[dict[str, Any]]:
    row = database.query_one("SELECT * FROM campaign_results WHERE live_id = ?", (live_id,))
    if row is None:
        return None
    data = dict(row)
    data["unlocked"] = json.loads(data.get("unlocked") or "[]")
    data["outcome_tr"] = OUTCOME_TR[data["outcome"]]
    return data


def sync(database: Any, player_id: int) -> list[dict[str, Any]]:
    """Kaydedilmemis bitmis sefer oyunlarini kaydeder (resmi sonuc ilk bitiste belli olur)."""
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


def state(database: Any, player_id: int, active: Sequence[dict[str, Any]] = ()) -> dict[str, Any]:
    sync(database, player_id)
    bal = balance(database, player_id)
    prog = progress(database, player_id)
    region_status, mission_status = statuses(prog)
    out_regions = []
    for region in regions():
        missions = [mission_view(m, mission_status[m["key"]], prog.get(m["key"]),
                                 _requirement(region, m, region_status, mission_status))
                    for m in region["missions"]]
        won = sum(1 for m in missions if m["status"] == "won")
        beaten = len({m["adversary"] for m in missions if m["status"] == "won"})
        out_regions.append({**{k: v for k, v in region.items() if k != "missions"},
                            "status": region_status[region["key"]], "missions": missions,
                            "won": won, "total": len(missions), "groups_beaten": beaten,
                            "requirement": (None if region_status[region["key"]] != "locked" else
                                            _requirement(region, region["missions"][0], region_status, mission_status))})
    current = next((m for r in out_regions for m in r["missions"] if m["status"] == "available"), None)
    economy = config()["economy"]
    return {
        "balance": bal,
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
        "region": m["region"], "difficulty": m["difficulty"], "brief": m["brief"],
        "attribution": m["attribution"], "handicap": m["handicap"], "restored": bool(restored),
        "balance": balance(database, pid),
        "prices": {"hint": price("hint"), "plan": price("plan"), "time": price("time")},
        "time_purchases_left": max(0, limit - used) if live.get("base_ms") else 0,
        "result": result_row(database, live_id),
    }

"""Istihbarat urunu: oyunlardan CTI tarzi cikarimlar.

Bu modul satranc skorlarini yeniden adlandirmaz; dogrudan hamle verisinden
olcer. Her yargi iki ayri eksende verilir (ICD 203 yaklasimi):

* **Olasilik** -- iddianin dogru olma olasiligi (etki buyuklugu ve orneklemden).
* **Guven**    -- dayanagin saglamligi (olay sayisi, atif kapsami).

Bilesenler:
    indicators   oncu gostergeler: hangi kosullar hatalarindan once geliyor
    exploitation istismar dengesi: kim kimin acigini cezalandiriyor
    chains       saldiri zinciri: ilk kirilma -> istismar -> yayilma -> etki
    ttps         TTP katalogu: seni yenen taktik teknikler, durumlari
    attribution  atif kapsami: nedeni saptanamayan hatalar
    ach          rakip hipotezler analizi: "neden kaybediyorum?"
    sensors      sensor kapsami: uyari olmadan gelen kirilmalar, tehdit bekleme suresi
    judgments    temel yargilar (KY-n) ve BLUF

Tum esikler bu dosyada; hicbir metin serbest uretilmez, sablondan kurulur.
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from typing import Any, Callable, Optional, Sequence

from core.turkish import decimal, pct_case

# ---------------------------------------------------------------------------
# Istatistik ve tahmin dili
# ---------------------------------------------------------------------------

LIVE_LOW, LIVE_HIGH = 10.0, 90.0       # karar verilmemis pozisyon bandi (kazanma %)
EXPLOIT_TOLERANCE = 5.0                # cezalandiran hamle en cok bu kadar kaybedebilir


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n <= 0:
        return 0.0, 1.0
    p = k / n
    denom = 1.0 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return max(0.0, centre - half), min(1.0, centre + half)


def _phi(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def prob_greater(k1: int, n1: int, k0: int, n0: int) -> float:
    """P(oran1 > oran0) icin normal yaklasim (Jeffreys duzeltmeli)."""
    if n1 <= 0 or n0 <= 0:
        return 0.5
    p1 = (k1 + 0.5) / (n1 + 1.0)
    p0 = (k0 + 0.5) / (n0 + 1.0)
    se = math.sqrt(p1 * (1 - p1) / (n1 + 1.0) + p0 * (1 - p0) / (n0 + 1.0))
    return _phi((p1 - p0) / se) if se > 0 else 0.5


LIKELIHOOD_TERMS = (
    (0.05, "neredeyse hiç"),
    (0.20, "çok düşük olasılıkla"),
    (0.45, "düşük olasılıkla"),
    (0.55, "yaklaşık eşit olasılıkla"),
    (0.80, "muhtemelen"),
    (0.95, "kuvvetle muhtemel"),
    (1.01, "neredeyse kesin"),
)


def likelihood_term(p: float) -> str:
    for limit, term in LIKELIHOOD_TERMS:
        if p < limit:
            return term
    return "neredeyse kesin"


def confidence_level(events: int, n: int, coverage: float = 1.0) -> str:
    """Analitik guven: olay sayisi + dayanak kapsami (oyun sayisindan degil)."""
    level = 0 if events < 5 or n < 15 else 1 if events < 15 or n < 40 else 2
    if coverage < 0.7:
        level = max(0, level - 1)
    return ("low", "medium", "high")[level]


CONFIDENCE_LABEL = {"low": "düşük güven", "medium": "orta güven", "high": "yüksek güven"}


def _rate(k: int, n: int) -> dict[str, Any]:
    lo, hi = wilson(k, n)
    return {"k": k, "n": n, "rate": round(k / n, 3) if n else None, "ci": [round(lo, 3), round(hi, 3)]}


def _pct(x: float) -> str:
    return f"%{x * 100:.0f}"


# ---------------------------------------------------------------------------
# Hamle yardimcilari
# ---------------------------------------------------------------------------

ERROR = ("inaccuracy", "mistake", "blunder")
BAD = ("mistake", "blunder")

#: TTP sayilmayan anahtarlar: kendisi bir teknik degil (geri alma, genel kazanc, sah).
NON_TTP = {"recapture", "check", "pin_static", "material_win"}

TTP_CODE = {
    "mate": "MAT", "mate_threat": "MTT", "back_rank": "ARK", "fork": "ÇTL", "skewer": "ŞİŞ",
    "pin": "BAĞ", "discovered_attack": "AÇK", "double_attack": "ÇFT", "trapped_piece": "KPN",
    "hanging_piece": "ASL", "promotion": "TRF", "king_attack": "ŞHS", "sacrifice": "FDA",
}
TTP_LABEL = {
    "mate": "mat", "mate_threat": "mat tehdidi", "back_rank": "arka sıra", "fork": "çatal",
    "skewer": "şiş", "pin": "bağlama", "discovered_attack": "açarak saldırı",
    "double_attack": "çifte saldırı", "trapped_piece": "kapana kısılan taş",
    "hanging_piece": "korumasız taş", "promotion": "terfi", "king_attack": "şah saldırısı",
    "sacrifice": "feda",
}


def _bad(m: dict[str, Any]) -> bool:
    return m.get("class") in BAD


def _err(m: dict[str, Any]) -> bool:
    return m.get("class") in ERROR


def _live(m: dict[str, Any]) -> bool:
    wp = m.get("wp_before")
    return wp is not None and LIVE_LOW <= float(wp) <= LIVE_HIGH


def _book(m: dict[str, Any]) -> bool:
    return bool(m.get("in_book") or m.get("is_book") or m.get("class") == "book")


def _kind(m: dict[str, Any]) -> str:
    return str((m.get("cause") or {}).get("kind") or ("positional" if _err(m) else "none"))


def _tactical_keys(motifs: Optional[list[dict[str, Any]]]) -> list[str]:
    return [mo["key"] for mo in (motifs or []) if mo.get("tactical") and mo.get("key") not in NON_TTP]


def _sound_sacrifice(m: dict[str, Any]) -> bool:
    return (m.get("sacrifice_loss") or 0) >= 150 and not _err(m)


class GameView:
    """Bir oyunun iki tarafli hamle akisi ve kullanici hamlelerinin baglami."""

    def __init__(self, gid: int, moves: list[dict[str, Any]]) -> None:
        self.id = gid
        self.moves = sorted(moves, key=lambda m: int(m["ply"]))
        self.by_ply = {int(m["ply"]): m for m in self.moves}
        self.user = [m for m in self.moves if m.get("is_user")]
        first = self.user[0] if self.user else self.moves[0]
        self.score = first.get("user_score")
        self.date = str(first.get("game_date") or "")
        self.book_exit = int(first.get("book_exit_ply") or 0)
        self.opp_elo = first.get("opp_elo")
        self.user_color = first.get("user_color") or ("white" if first.get("color") == "white" else "black")
        self.opponent = (first.get("game_black") if self.user_color == "white" else first.get("game_white")) or "Düşman"
        self.user_elo = first.get("user_elo")
        self.base_sec = first.get("base_sec")

    def prev(self, m: dict[str, Any]) -> Optional[dict[str, Any]]:
        return self.by_ply.get(int(m["ply"]) - 1)

    def next(self, m: dict[str, Any]) -> Optional[dict[str, Any]]:
        return self.by_ply.get(int(m["ply"]) + 1)

    def prev_own(self, m: dict[str, Any]) -> Optional[dict[str, Any]]:
        return self.by_ply.get(int(m["ply"]) - 2)

    def opp_threatened(self, m: dict[str, Any]) -> bool:
        """Rakibin bir onceki hamlesi tehdit kurdu mu (kullanicinin uyarisi)."""
        p = self.prev(m)
        if p is None or p.get("is_user"):
            return False
        return bool(p.get("created_threat") or _tactical_keys(p.get("motifs_played")))


def _games(moves: Sequence[dict[str, Any]]) -> list[GameView]:
    grouped: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for m in moves:
        grouped[int(m["game_id"])].append(m)
    views = [GameView(gid, mv) for gid, mv in grouped.items()]
    views = [g for g in views if g.user]
    views.sort(key=lambda g: (g.date, g.id))
    return views


# ---------------------------------------------------------------------------
# 1. Oncu gostergeler
# ---------------------------------------------------------------------------

Condition = Callable[[GameView, dict[str, Any]], Optional[bool]]


def _conditions(has_clock: bool) -> list[tuple[str, str, Condition]]:
    conds: list[tuple[str, str, Condition]] = [
        ("critical", "Tek doğru hamlenin olduğu kritik an",
         lambda g, m: bool(m.get("is_critical"))),
        ("narrow", "Seçeneklerin dar olduğu pozisyon (ikinci en iyi hamle ≥%10 geride)",
         lambda g, m: (m.get("second_best_gap") or 0) >= 10),
        ("opp_threat", "Düşman bir önceki hamlede tehdit kurdu",
         lambda g, m: g.opp_threatened(m)),
        ("under_threat", "Şah ya da korumasız taş baskısı",
         lambda g, m: bool(m.get("was_under_threat"))),
        ("multi", "Aynı anda birden fazla tehdit",
         lambda g, m: bool(m.get("multi_threat"))),
        ("king_exposed", "Kendi şahın açıkta (güvenlik < 50)",
         lambda g, m: m.get("king_safety_own") is not None and float(m["king_safety_own"]) < 50),
        ("after_error", "Bir önceki hamlende hata vardı (zincirleme)",
         lambda g, m: bool(g.prev_own(m) and _err(g.prev_own(m)))),
        ("behind", "Geride olduğun pozisyon (kazanma şansı < %35)",
         lambda g, m: float(m.get("wp_before") or 50) < 35),
        ("ahead", "Önde olduğun pozisyon (kazanma şansı > %65)",
         lambda g, m: float(m.get("wp_before") or 50) > 65),
        ("book_exit", "Teoriden çıktıktan sonraki ilk 3 hamle",
         lambda g, m: g.book_exit > 0 and g.book_exit <= int(m["ply"]) <= g.book_exit + 5),
        ("own_attack", "Kendi saldırı hamlen (tehdit kuran)",
         lambda g, m: bool(m.get("created_threat"))),
        ("endgame", "Final evresi", lambda g, m: m.get("phase") == "endgame"),
        ("opening", "Açılış evresi (kitap dışı)", lambda g, m: m.get("phase") == "opening"),
    ]
    if has_clock:
        def pressure(g: GameView, m: dict[str, Any]) -> Optional[bool]:
            if not g.base_sec or m.get("clock_ms") is None:
                return None
            return float(m["clock_ms"]) < 0.15 * float(g.base_sec) * 1000.0
        conds.append(("time_pressure", "Süre baskısı (kalan süre %15 altında)", pressure))
    return conds


def indicators(games: list[GameView]) -> dict[str, Any]:
    pool = [(g, m) for g in games for m in g.user if _live(m) and not _book(m)]
    base_k = sum(1 for _, m in pool if _bad(m))
    base_n = len(pool)
    has_clock = any(m.get("clock_ms") is not None for _, m in pool)
    rows = []
    for key, label, cond in _conditions(has_clock):
        inside, outside = [], []
        for g, m in pool:
            value = cond(g, m)
            if value is None:
                continue
            (inside if value else outside).append(m)
        n, k = len(inside), sum(1 for m in inside if _bad(m))
        n0, k0 = len(outside), sum(1 for m in outside if _bad(m))
        if n == 0:
            continue
        rate = k / n
        base = base_k / base_n if base_n else 0.0
        lift = rate / base if base > 0 else None
        p_up = prob_greater(k, n, k0, n0)
        lo, hi = wilson(k, n)
        if n >= 10 and k >= 3 and lo > base:
            status = "indicator"
        elif n >= 10 and hi < base:
            status = "protective"
        elif n >= 8 and lift and lift >= 1.5 and k >= 2:
            status = "weak_signal"
        else:
            status = "inconclusive"
        rows.append({
            "key": key, "label": label, **_rate(k, n), "lift": round(lift, 2) if lift else None,
            "outside_rate": round(k0 / n0, 3) if n0 else None, "p_higher": round(p_up, 3),
            "likelihood": likelihood_term(p_up), "status": status,
            "confidence": confidence_level(k, n),
        })
    order = {"indicator": 0, "weak_signal": 1, "inconclusive": 2, "protective": 3}
    rows.sort(key=lambda r: (order[r["status"]], -(r["lift"] or 0)))
    return {"base": _rate(base_k, base_n), "rows": rows, "has_clock": has_clock,
            "note": "Yalnızca sonucu belli olmamış (kazanma şansı %10–90) ve kitap dışı hamleler; 'kötü' = hata veya ciddi hata."}


# ---------------------------------------------------------------------------
# 2. Istismar dengesi
# ---------------------------------------------------------------------------

def exploitation(games: list[GameView]) -> dict[str, Any]:
    ours_k = ours_n = theirs_k = theirs_n = 0
    missed_punish: list[dict[str, Any]] = []
    for g in games:
        for m in g.moves:
            if not _bad(m) or float(m.get("wp_before") or 0) < LIVE_LOW:
                continue
            reply = g.next(m)
            if reply is None:
                continue
            punished = float(reply.get("wp_loss") or 0) <= EXPLOIT_TOLERANCE or \
                (m.get("refutation_san") and reply.get("san") == m.get("refutation_san"))
            if m.get("is_user"):
                ours_n += 1
                ours_k += int(bool(punished))
            else:
                theirs_n += 1
                theirs_k += int(bool(punished))
                if not punished and len(missed_punish) < 6:
                    missed_punish.append({"game_id": g.id, "ply": int(reply["ply"]), "san": reply.get("san"),
                                          "best_san": reply.get("best_san"), "fen": reply.get("fen_before"),
                                          "color": reply.get("color"), "uci": reply.get("uci"),
                                          "best_uci": reply.get("best_uci"),
                                          "wp_loss": round(float(reply.get("wp_loss") or 0), 1)})
    p_gap = prob_greater(ours_k, ours_n, theirs_k, theirs_n)
    return {
        "opponent_exploits": _rate(ours_k, ours_n),   # rakip SENIN hatalarini cezalandirdi
        "you_exploit": _rate(theirs_k, theirs_n),     # sen RAKIBIN hatalarini cezalandirdin
        "p_opponent_better": round(p_gap, 3),
        "likelihood": likelihood_term(p_gap),
        "confidence": confidence_level(min(ours_n, theirs_n), ours_n + theirs_n),
        "missed_punishments": missed_punish,
    }


# ---------------------------------------------------------------------------
# 3. Saldiri zinciri (kill chain)
# ---------------------------------------------------------------------------

STAGES = (
    ("breach", "İlk kırılma", "dengede ya da öndeyken ilk ciddi hata"),
    ("exploit", "İstismar", "düşman bir sonraki hamlede açığı kullandı"),
    ("spread", "Yayılma", "sonraki 3 hamlende yeni hata"),
    ("impact", "Etki", "kazanma şansın %20'nin altına düştü"),
    ("loss", "Sonuç", "oyun kaybedildi"),
)


def _chain(g: GameView) -> Optional[dict[str, Any]]:
    breach = next((m for m in g.user if _bad(m) and float(m.get("wp_before") or 0) >= 35), None)
    if breach is None:
        return None
    reply = g.next(breach)
    exploited = bool(reply and float(reply.get("wp_loss") or 0) <= EXPLOIT_TOLERANCE)
    after = [m for m in g.user if int(m["ply"]) > int(breach["ply"])]
    spread = any(_bad(m) for m in after[:3])
    impact_move = next((m for m in after if float(m.get("wp_before") or 100) < 20), None)
    lost = g.score is not None and float(g.score) == 0.0
    return {
        "game_id": g.id, "ply": int(breach["ply"]), "san": breach.get("san"), "phase": breach.get("phase"),
        "kind": _kind(breach), "wp_before": round(float(breach.get("wp_before") or 0), 1),
        "wp_after": round(float(breach.get("wp_after") or 0), 1),
        "in_opening_window": int(breach["ply"]) <= g.book_exit + 10 if g.book_exit else breach.get("phase") == "opening",
        "stages": {"breach": True, "exploit": exploited, "spread": spread,
                   "impact": impact_move is not None, "loss": lost},
        "impact_ply": int(impact_move["ply"]) if impact_move else None,
        "score": g.score,
    }


def chains(games: list[GameView]) -> dict[str, Any]:
    items = [c for c in (_chain(g) for g in games) if c]
    funnel = {key: sum(1 for c in items if c["stages"][key]) for key, _, _ in STAGES}
    lost_chains = [c for c in items if c["stages"]["loss"]]
    phase_counts = Counter(c["phase"] for c in lost_chains)
    clean = len(games) - len(items)
    return {
        "stages": [{"key": k, "label": l, "detail": d, "count": funnel[k]} for k, l, d in STAGES],
        "games": len(games), "breached": len(items), "clean": clean,
        "lost_breach_phase": dict(phase_counts),
        "spread_rate": _rate(funnel["spread"], len(items)),
        "items": items,
    }


# ---------------------------------------------------------------------------
# 4. TTP katalogu
# ---------------------------------------------------------------------------

def _ttp_event_keys(g: GameView, m: dict[str, Any]) -> list[str]:
    """Kullanicinin hatasinda karsi tarafin kullandigi (ya da kullanabilecegi) teknik."""
    kind = _kind(m)
    if kind == "mate_allowed":
        return ["mate"]
    keys = _tactical_keys(m.get("motifs_allowed")) if kind in ("allowed", "both") else []
    if not keys:
        reply = g.next(m)
        if reply is not None:
            keys = _tactical_keys(reply.get("motifs_played"))
    return keys[:1]


def ttps(games: list[GameView]) -> dict[str, Any]:
    half = len(games) // 2
    early_ids = {g.id for g in games[:half]}
    early_moves = sum(len(g.user) for g in games[:half]) or 1
    late_moves = sum(len(g.user) for g in games[half:]) or 1
    events: dict[str, list[dict[str, Any]]] = defaultdict(list)
    missed: Counter = Counter()
    for g in games:
        for m in g.user:
            if not _bad(m):
                continue
            for key in _ttp_event_keys(g, m):
                events[key].append({"game_id": g.id, "ply": int(m["ply"]), "date": g.date,
                                    "early": g.id in early_ids})
            if _kind(m) in ("missed", "both", "mate_missed"):
                for key in _tactical_keys(m.get("motifs_missed"))[:1] or (["mate"] if _kind(m) == "mate_missed" else []):
                    missed[key] += 1
    rows = []
    for key, evs in events.items():
        e = sum(1 for x in evs if x["early"])
        l = len(evs) - e
        er, lr = e / early_moves * 100.0, l / late_moves * 100.0
        if len(games) < 6 or len(evs) < 3:
            status = "watch"
        elif e == 0 and l > 0:
            status = "new"
        elif lr <= 0.4 * er:
            status = "closing"
        elif lr >= 0.8 * er:
            status = "persistent"
        else:
            status = "declining"
        rows.append({
            "key": key, "code": f"T-{TTP_CODE.get(key, key[:3].upper())}", "label": TTP_LABEL.get(key, key),
            "count": len(evs), "games": len({x["game_id"] for x in evs}), "early": e, "late": l,
            "early_per_100": round(er, 2), "late_per_100": round(lr, 2), "status": status,
            "first": evs[0], "last": evs[-1], "missed_by_you": missed.get(key, 0),
            "events": evs[-6:],
        })
    rows.sort(key=lambda r: (-r["count"], r["key"]))
    blue = [{"key": k, "code": f"T-{TTP_CODE.get(k, k[:3].upper())}", "label": TTP_LABEL.get(k, k), "count": n}
            for k, n in missed.most_common(8)]
    return {"rows": rows, "blue": blue, "early_games": half, "late_games": len(games) - half}


# ---------------------------------------------------------------------------
# 5. Atif kapsami
# ---------------------------------------------------------------------------

def attribution(games: list[GameView]) -> dict[str, Any]:
    total = unattributed = rescued = 0
    examples = []
    for g in games:
        for m in g.user:
            if not _bad(m):
                continue
            total += 1
            cause = m.get("cause") or {}
            if _kind(m) != "positional" or cause.get("reasons"):
                continue
            reply = g.next(m)
            if reply is not None and _tactical_keys(reply.get("motifs_played")):
                rescued += 1
                continue
            unattributed += 1
            if len(examples) < 4:
                examples.append({"game_id": g.id, "ply": int(m["ply"]), "san": m.get("san"),
                                 "wp_loss": round(float(m.get("wp_loss") or 0), 1)})
    coverage = 1.0 - unattributed / total if total else 1.0
    return {"bad_moves": total, "unattributed": unattributed, "rescued_by_reply": rescued,
            "coverage": round(coverage, 3), "examples": examples}


# ---------------------------------------------------------------------------
# 6. Rakip hipotezler analizi (ACH)
# ---------------------------------------------------------------------------

HYPOTHESES = (
    ("H1", "Taktik körlük", "İlk kırılma düşmana taktik vermekten (izin verilen motif / mat)."),
    ("H2", "Kazanılmış oyunu bitirememe", "Kazanma şansın %80'i geçti ama oyunu alamadın."),
    ("H3", "Açılış kırılması", "İlk kırılma teoriden çıkıştan sonraki 5 hamle içinde."),
    ("H4", "Zincirleme hata", "İlk hatadan sonraki 3 hamlede yeni hata geldi."),
    ("H5", "Süre baskısı", "Kırılma anında kalan süre başlangıcın %15'inin altında."),
    ("H6", "Güç farkı", "Düşmanın Elo'su seninkinden en az 200 yüksek."),
    ("H7", "Plansız oyun", "Kaybın yarısından fazlası taktik olmayan hamlelerden geliyor."),
)


def ach(games: list[GameView], chain_items: list[dict[str, Any]]) -> dict[str, Any]:
    by_game = {c["game_id"]: c for c in chain_items}
    subjects = [g for g in games if g.score is not None and float(g.score) < 1.0
                and any(float(m.get("wp_before") or 0) >= 40 for m in g.user)]
    gaps = [(float(g.opp_elo) - float(g.user_elo)) for g in subjects if g.opp_elo and g.user_elo]
    elo_varies = len(set(round(x, -1) for x in gaps)) > 1

    def judge(code: str, g: GameView) -> str:
        c = by_game.get(g.id)
        if code == "H1":
            if not c:
                return "na"
            return "c" if c["kind"] in ("allowed", "both", "mate_allowed") else "i"
        if code == "H2":
            return "c" if any(float(m.get("wp_before") or 0) >= 80 for m in g.user) else "i"
        if code == "H3":
            if not c:
                return "na"
            return "c" if c["in_opening_window"] else "i"
        if code == "H4":
            if not c:
                return "na"
            return "c" if c["stages"]["spread"] else "i"
        if code == "H5":
            if not c or not g.base_sec:
                return "na"
            m = g.by_ply.get(c["ply"])
            if not m or m.get("clock_ms") is None:
                return "na"
            return "c" if float(m["clock_ms"]) < 0.15 * float(g.base_sec) * 1000.0 else "i"
        if code == "H6":
            if not g.opp_elo or not g.user_elo or not elo_varies:
                return "na"
            gap = float(g.opp_elo) - float(g.user_elo)
            return "c" if gap >= 200 else "i" if gap <= 50 else "na"
        if code == "H7":
            losses = [float(m.get("wp_loss") or 0) for m in g.user if _err(m)]
            positional = [float(m.get("wp_loss") or 0) for m in g.user if _err(m) and _kind(m) == "positional"]
            if not losses:
                return "na"
            return "c" if sum(positional) > 0.5 * sum(losses) else "i"
        return "na"

    matrix = []
    for code, name, rule in HYPOTHESES:
        cells = {g.id: judge(code, g) for g in subjects}
        counts = Counter(cells.values())
        tested = counts["c"] + counts["i"]
        matrix.append({"code": code, "name": name, "rule": rule, "cells": cells,
                       "consistent": counts["c"], "inconsistent": counts["i"], "na": counts["na"],
                       "testable": tested > 0,
                       "untestable_reason": None if tested else (
                           "saat verisi yok" if code == "H5" else
                           "düşman gücü oyunlar arasında değişmiyor" if code == "H6" else "veri yok")})
    # ACH ilkesi: en az celisen hipotez onde; esitlikte daha cok tutarli olan.
    ranked = sorted([h for h in matrix if h["testable"]],
                    key=lambda h: (h["inconsistent"] / max(1, h["consistent"] + h["inconsistent"]), -h["consistent"]))
    return {"games": [g.id for g in subjects], "matrix": matrix,
            "ranking": [h["code"] for h in ranked],
            "note": "Hücreler: T = tutarlı, Ç = çelişkili, – = test edilemez. Sıralama en az çelişkiye göre (ACH)."}


# ---------------------------------------------------------------------------
# 7. Sensor kapsami ve tehdit bekleme suresi
# ---------------------------------------------------------------------------

def sensors(games: list[GameView]) -> dict[str, Any]:
    warned = silent = 0
    silent_examples = []
    dwell_runs: list[int] = []
    for g in games:
        run = 0
        for m in g.user:
            if _bad(m):
                flag = bool(m.get("was_under_threat") or m.get("multi_threat") or m.get("is_critical")
                            or g.opp_threatened(m))
                if flag:
                    warned += 1
                else:
                    silent += 1
                    if len(silent_examples) < 4:
                        silent_examples.append({"game_id": g.id, "ply": int(m["ply"]), "san": m.get("san"),
                                                "wp_loss": round(float(m.get("wp_loss") or 0), 1)})
            if m.get("left_threat") and not _sound_sacrifice(m):
                run += 1
            elif run:
                dwell_runs.append(run)
                run = 0
        if run:
            dwell_runs.append(run)
    dwell_runs.sort()
    median = dwell_runs[len(dwell_runs) // 2] if dwell_runs else None
    return {"warned": warned, "silent": silent, "silent_share": _rate(silent, warned + silent),
            "silent_examples": silent_examples,
            "dwell": {"episodes": len(dwell_runs), "median": median, "max": max(dwell_runs) if dwell_runs else None,
                      "long": sum(1 for r in dwell_runs if r >= 2)}}


# ---------------------------------------------------------------------------
# 8. Hasim dosyalari (tehdit aktoru profilleri)
# ---------------------------------------------------------------------------

def _actor_key(g: GameView) -> tuple[str, str]:
    """Ayni rakip = ayni ad (motor icin ad + guc). Ad icindeki Elo sayisi ayrica gruplanmaz."""
    name = re.sub(r"\s+", " ", str(g.opponent)).strip()
    if g.opp_elo and str(g.opp_elo) not in name and "stockfish" in name.lower():
        name = f"{name} {g.opp_elo}"
    return name.lower(), name


def dossiers(games: list[GameView]) -> list[dict[str, Any]]:
    groups: dict[str, list[GameView]] = defaultdict(list)
    names: dict[str, str] = {}
    for g in games:
        key, name = _actor_key(g)
        groups[key].append(g)
        names[key] = name
    out = []
    for key, gs in groups.items():
        scores = [float(g.score) for g in gs if g.score is not None]
        chain_items = [c for c in (_chain(g) for g in gs) if c]
        phases = Counter(c["phase"] for c in chain_items if c["stages"]["loss"])
        ttp_counter: Counter = Counter()
        for g in gs:
            for m in g.user:
                if _bad(m):
                    for k in _ttp_event_keys(g, m):
                        ttp_counter[k] += 1
        exp = exploitation(gs)
        elos = [g.opp_elo for g in gs if g.opp_elo]
        acc = [float(m.get("accuracy")) for g in gs for m in g.user if m.get("accuracy") is not None]
        rate = sum(scores) / len(scores) if scores else None
        level = None if rate is None else "high" if rate < 0.35 else "medium" if rate < 0.65 else "low"
        signature = ttp_counter.most_common(1)
        out.append({
            "key": key, "name": names[key], "games": len(gs), "elo": round(sum(elos) / len(elos)) if elos else None,
            "wins": sum(1 for s in scores if s == 1.0), "draws": sum(1 for s in scores if s == 0.5),
            "losses": sum(1 for s in scores if s == 0.0), "score_rate": round(rate, 3) if rate is not None else None,
            "threat": level, "your_accuracy": round(sum(acc) / len(acc), 1) if acc else None,
            "breach_phase": phases.most_common(1)[0][0] if phases else None,
            "ttps": [{"key": k, "code": f"T-{TTP_CODE.get(k, k[:3].upper())}", "label": TTP_LABEL.get(k, k), "count": n}
                     for k, n in ttp_counter.most_common(4)],
            "signature": TTP_LABEL.get(signature[0][0], signature[0][0]) if signature else None,
            "exploits_you": exp["opponent_exploits"], "you_exploit": exp["you_exploit"],
            "last_game": gs[-1].id, "game_ids": [g.id for g in gs][-12:],
        })
    out.sort(key=lambda d: (-d["games"], d["name"]))
    return out


# ---------------------------------------------------------------------------
# 9. Temel yargilar ve BLUF
# ---------------------------------------------------------------------------

PHASE_TR = {"opening": "açılışta", "middlegame": "orta oyunda", "endgame": "finalde"}


CONF_WEIGHT = {"low": 0.6, "medium": 1.0, "high": 1.4}


def _judgment(kid: str, topic: str, text: str, p: float, conf: str, evidence: list[str],
              link: Optional[dict[str, Any]] = None, weight: float = 0.0) -> dict[str, Any]:
    """``weight`` = etki buyuklugu (0-2); siralama etki x guven ile yapilir."""
    return {"id": kid, "topic": topic, "text": text, "probability": round(p, 3),
            "likelihood": likelihood_term(p), "confidence": conf, "confidence_label": CONFIDENCE_LABEL[conf],
            "evidence": evidence, "link": link, "weight": round(min(2.0, weight) * CONF_WEIGHT[conf], 3)}


def _pa(rate: Optional[float], case: str) -> str:
    return pct_case((rate or 0) * 100, case)


def judgments(report: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    ind, exp, ch, tt, att, ac, sen = (report[k] for k in
                                      ("indicators", "exploitation", "chains", "ttps", "attribution", "ach", "sensors"))
    coverage = att["coverage"]

    top = [r for r in ind["rows"] if r["status"] == "indicator"]
    if top:
        r = top[0]
        out.append(_judgment(
            "", "Öncü gösterge",
            f"Hatalarının en güçlü öncüsü: {r['label'].lower()}. Bu koşulda ciddi hata olasılığın "
            f"{_pct(r['rate'])}; tabanın ({_pct(ind['base']['rate'] or 0)}) yaklaşık {decimal(r['lift'])} katı.",
            r["p_higher"], confidence_level(r["k"], r["n"]),
            [f"{r['k']}/{r['n']} hamle, %95 aralık {_pct(r['ci'][0])}–{_pct(r['ci'][1])}"]
            + [f"Ayrıca: {x['label'].lower()} ({decimal(x['lift'])}×)" for x in top[1:3]],
            {"section": "indicators"}, weight=(r["lift"] or 1) - 1))
    protective = [r for r in ind["rows"] if r["status"] == "protective" and r["key"] in ("under_threat", "opp_threat")]
    if protective:
        r = protective[0]
        out.append(_judgment(
            "", "Sensör", f"{r['label']} senin için bir risk değil: bu durumlarda hata oranın tabanın altında "
            f"({_pct(r['rate'])}). Açık tehditleri görüyorsun; kırılmalar başka yerden geliyor.",
            1 - r["p_higher"], confidence_level(r["n"] - r["k"], r["n"]),
            [f"{r['k']}/{r['n']} hamle"], {"section": "indicators"}, weight=0.5))

    oe, ye = exp["opponent_exploits"], exp["you_exploit"]
    if oe["n"] >= 6 and ye["n"] >= 6:
        gap = (oe["rate"] or 0) - (ye["rate"] or 0)
        if abs(gap) >= 0.1:
            better = gap > 0
            out.append(_judgment(
                "", "Hata cezalandırma dengesi",
                (f"Düşmanların açık yakalamada senden üstün: senin ciddi hatalarının {_pa(oe['rate'], 'acc')} "
                 f"bir sonraki hamlede cezalandırdılar, sen onlarınkinin yalnızca {_pa(ye['rate'], 'acc')}. "
                 "Düşmanın hatasını yakalamak (fırsat tespiti) en net gelişim alanın."
                 if better else
                 f"Düşmanın açıklarını iyi değerlendiriyorsun: onların hatalarının {_pa(ye['rate'], 'acc')} cezalandırdın, "
                 f"onlar seninkinin {_pa(oe['rate'], 'acc')}."),
                exp["p_opponent_better"] if better else 1 - exp["p_opponent_better"], exp["confidence"],
                [f"Senin hataların: {oe['k']}/{oe['n']} cezalandırıldı", f"Düşman hataları: {ye['k']}/{ye['n']} cezalandırıldı"],
                {"section": "exploitation"}, weight=abs(gap) * 5))

    lost = sum(ch["lost_breach_phase"].values())
    if lost >= 3:
        phase, n = Counter(ch["lost_breach_phase"]).most_common(1)[0]
        share = n / lost
        out.append(_judgment(
            "", "Saldırı zinciri",
            f"Kaybedilen oyunlarda ilk kırılma çoğunlukla {PHASE_TR.get(phase, phase)} geliyor ({n}/{lost}).",
            min(0.97, 0.5 + share / 2) if share > 0.4 else 0.5, confidence_level(n, lost * 4),
            [f"{PHASE_TR.get(k, k)}: {v}" for k, v in ch["lost_breach_phase"].items()],
            {"section": "chains"}, weight=share * 2))
    sr = ch["spread_rate"]
    if sr["n"] >= 4:
        p = 1 - _phi(((sr["rate"] or 0) - 0.3) / max(0.05, math.sqrt(0.21 / sr["n"]))) if sr["rate"] < 0.3 else \
            _phi(((sr["rate"] or 0) - 0.3) / max(0.05, math.sqrt(0.21 / sr["n"])))
        heavy = (sr["rate"] or 0) >= 0.3
        out.append(_judgment(
            "", "Yayılma",
            (f"İlk kırılmadan sonra hatalar zincirleniyor: kırılmaların {_pa(sr['rate'], 'loc')} sonraki 3 hamlede yeni hata var."
             if heavy else
             f"Kırılma sonrası toparlanıyorsun: kırılmaların yalnızca {_pa(sr['rate'], 'loc')} zincirleme hata var."),
            p, confidence_level(sr["k"], sr["n"] * 3), [f"{sr['k']}/{sr['n']} kırılma"], {"section": "chains"},
            weight=(sr["rate"] or 0) * 2 if heavy else 0.3))

    if tt["rows"]:
        r = tt["rows"][0]
        if r["count"] >= 3:
            status_text = {"new": "son oyunlarda ortaya çıkan yeni bir teknik",
                           "persistent": "dönem boyunca aynı sıklıkta süren bir teknik",
                           "closing": "giderek azalan bir teknik (dosya kapanıyor)",
                           "declining": "azalmakta olan bir teknik",
                           "watch": "izlemeye alınmış bir teknik"}[r["status"]]
            out.append(_judgment(
                "", "TTP", f"Seni en çok yenen teknik: {r['label']} ({r['count']} olay, {r['games']} oyun); {status_text}.",
                min(0.95, 0.55 + 0.05 * r["count"]), confidence_level(r["count"], r["count"] * 5),
                [f"Her 100 hamlede: ilk dönem {decimal(r['early_per_100'], 1)} → son dönem {decimal(r['late_per_100'], 1)} olay"],
                {"section": "ttps", "key": r["key"]}, weight=r["count"] / 3))

    ranked = [h for code in ac["ranking"] for h in ac["matrix"] if h["code"] == code]
    if ranked and len(ac["games"]) >= 3:
        h = ranked[0]
        tested = h["consistent"] + h["inconsistent"]
        untested = [x for x in ac["matrix"] if not x["testable"]]
        out.append(_judgment(
            "", "Rakip hipotezler",
            f"'Neden kaybediyorum?' sorusunda en az çelişen hipotez {h['code']} {h['name'].lower()} "
            f"({h['consistent']}/{tested} oyunla tutarlı).",
            min(0.9, 0.5 + 0.4 * h["consistent"] / max(1, tested)) if tested else 0.5,
            confidence_level(h["consistent"], len(ac["games"]) * 4),
            [f"{x['code']} {x['name']}: {x['consistent']} T / {x['inconsistent']} Ç" for x in ranked[1:3]]
            + [f"Test edilemeyen: {x['code']} ({x['untestable_reason']})" for x in untested],
            {"section": "ach"}, weight=1.0))

    if att["bad_moves"] >= 5 and coverage < 0.7:
        out.append(_judgment(
            "", "Atıf", f"Ciddi hatalarının {_pa(1 - coverage, 'poss')} belirli bir nedene bağlanamadı; "
            "'pozisyonel zayıflık' gibi genel hükümler bu yüzden temkinli okunmalı.",
            0.9, "medium", [f"{att['unattributed']}/{att['bad_moves']} hata atfedilemedi"],
            {"section": "attribution"}, weight=0.8))

    ss = sen["silent_share"]
    if ss["n"] >= 6 and (ss["rate"] or 0) >= 0.5:
        out.append(_judgment(
            "", "Sensör kapsamı",
            f"Ciddi hatalarının {_pa(ss['rate'], 'poss')} hiçbir uyarı işareti (tehdit, kritik an) olmadan geliyor: "
            "sessiz kırılmalar. Klasik 'tehdit var mı' kontrolü bunları yakalamaz.",
            _phi(((ss["rate"] or 0) - 0.5) / max(0.05, math.sqrt(0.25 / ss["n"]))),
            confidence_level(ss["k"], ss["n"]), [f"{ss['k']}/{ss['n']} hata uyarısız"],
            {"section": "sensors"}, weight=0.9))

    out.sort(key=lambda j: (-j["weight"], -j["probability"]))
    for i, j in enumerate(out, start=1):
        j["id"] = f"KY-{i}"
    return out


def bluf(items: list[dict[str, Any]], games: int) -> list[str]:
    if not items:
        return [f"{games} oyunda henüz istihbarat yargısı üretecek kadar olay yok. "
                "Birkaç oyun daha oyna; göstergeler en az 10 örnekle devreye girer."]
    lines = []
    for j in items[:3]:
        # Iki eksen ayri adlandirilir: "neredeyse kesin, dusuk guven" celiski gibi okunmasin.
        basis = {"low": "az veri", "medium": "orta veri", "high": "bol veri"}.get(j.get("confidence"), "")
        lines.append(f"{j['text']} (olasılık: {j['likelihood']} · dayanak: {basis})")
    return lines


# ---------------------------------------------------------------------------
# Rapor
# ---------------------------------------------------------------------------

def build(moves: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Iki tarafli hamle listesinden (``include_opponent=True``) istihbarat raporu."""
    games = _games(moves)
    if not games:
        return {"games": 0, "judgments": [], "bluf": bluf([], 0)}
    report: dict[str, Any] = {"games": len(games), "user_moves": sum(len(g.user) for g in games)}
    report["indicators"] = indicators(games)
    report["exploitation"] = exploitation(games)
    report["chains"] = chains(games)
    report["ttps"] = ttps(games)
    report["attribution"] = attribution(games)
    report["ach"] = ach(games, report["chains"]["items"])
    report["sensors"] = sensors(games)
    report["dossiers"] = dossiers(games)
    report["judgments"] = judgments(report)
    report["bluf"] = bluf(report["judgments"], len(games))
    report["game_ids"] = [g.id for g in games]
    return report


def game_report(moves: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Tek oyunun operasyon raporu (inceleme ekrani icin)."""
    games = _games(moves)
    if not games:
        return {}
    g = games[0]
    chain = _chain(g)
    user = g.user
    live = [m for m in user if _live(m) and not _book(m)]
    created = sum(1 for m in user if m.get("created_threat"))
    left = sum(1 for m in user if m.get("left_threat") and not _sound_sacrifice(m))
    warned_errors = [m for m in user if _bad(m) and (m.get("was_under_threat") or m.get("multi_threat")
                                                      or m.get("is_critical") or g.opp_threatened(m))]
    bad = [m for m in user if _bad(m)]
    exp = exploitation([g])
    ttp_hits = [{"ply": int(m["ply"]), "san": m.get("san"), "keys": _ttp_event_keys(g, m)} for m in bad]
    ttp_hits = [t for t in ttp_hits if t["keys"]]
    outcome = "win" if g.score == 1 else "loss" if g.score == 0 else "draw" if g.score is not None else "open"
    peak = max((float(m.get("wp_before") or 0) for m in user), default=0)
    lines: list[str] = []
    verdict = {"win": "Harekât senin lehine kapandı.", "loss": "Harekât düşman lehine kapandı.",
               "draw": "Harekât berabere kapandı.", "open": "Harekât sürüyor."}[outcome]
    if chain:
        lines.append(f"{verdict} İlk kırılma {PHASE_TR.get(chain['phase'], '')} {chain['san']} "
                     f"(kazanma şansı %{chain['wp_before']:.0f} → %{chain['wp_after']:.0f}).")
        cause = {"allowed": "düşmana taktik verildi", "both": "taktik hem kaçırıldı hem verildi",
                 "missed": "taktik fırsat kaçırıldı", "mate_allowed": "mat yolu açıldı",
                 "mate_missed": "mat kaçırıldı", "positional": "taktik değil, plan/konum"}.get(chain["kind"], chain["kind"])
        stages = chain["stages"]
        lines.append(f"Kök neden: {cause}. Düşman {'açığı hemen kullandı' if stages['exploit'] else 'açığı hemen kullanamadı'}"
                     f"{'; ardından zincirleme hata geldi' if stages['spread'] else ''}.")
    else:
        lines.append(f"{verdict} Dengede ya da öndeyken yapılmış ciddi bir hata yok.")
    if outcome in ("loss", "draw") and peak >= 80:
        lines.append(f"Oyunda kazanma şansın en yüksek %{peak:.0f} oldu ama sonuca çevrilmedi.")
    lines.append(f"{len(user)} hamlede {created} tehdit kuruldu, {left} hamlede tehdit karşılanmadan bırakıldı.")
    return {
        "game_id": g.id, "outcome": outcome, "bluf": lines, "chain": chain,
        "stats": {"moves": len(user), "live_moves": len(live), "threats_created": created, "threats_left": left,
                  "bad_moves": len(bad), "warned_bad": len(warned_errors), "peak_wp": round(peak, 1)},
        "exploitation": {"opponent_exploits": exp["opponent_exploits"], "you_exploit": exp["you_exploit"]},
        "ttp_hits": [{**t, "labels": [f"T-{TTP_CODE.get(k, k[:3].upper())} {TTP_LABEL.get(k, k)}" for k in t["keys"]]}
                     for t in ttp_hits],
        "confidence": "low", "confidence_label": "düşük güven (tek oyun)",
    }

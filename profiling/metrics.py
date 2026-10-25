"""Oyuncu profilleme: beceri boyutlarini olcer.

Ilkeler (kod incelemesinden cikan dersler):

* **Guven oyunla olculur, hamleyle degil.** Tek bir oyunun 40 hamlesi 40
  bagimsiz gozlem degildir. ``confidence = oyun / full_confidence_games``.
* **Kucuk orneklem onsele cekilir.** Ham skor, ``prior_strength`` sanal oyunla
  ortalama (55) seviyesine buzulur; az veride asiri uclar olusmaz. Ham deger
  ``detail.raw_score`` olarak saklanir.
* **Bir hata tek bir nedene yazilir.** Hamlenin ``cause.kind`` alani belirler:
  kacirilan taktik -> taktik gorus; izin verilen -> taktik dikkat; ikisi birden
  ise ikisine; taktik yoksa -> konumsal.
* **Uclarda centipawn kullanilir.** Kazanma olasiligi egrisi +6'da da -6'da da
  duzlestigi icin kazanan/kaybeden pozisyonlardaki hamle kalitesi cp kaybiyla
  olculur.
* **Sonuc, beklentiye gore olculur.** Ham galibiyet orani yerine "o anki
  kazanma olasiligina gore kazanilan/birakilan puan".

Yeni bir boyut eklemek: ``@scorer("anahtar")`` ile ``Context -> Measure``
donduren bir fonksiyon yazmak ve ``core.skills.DIMENSIONS``'a tanimini eklemek.
"""

from __future__ import annotations

import math
import statistics
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Optional, Sequence

from core import config
from core.skills import CTI_DIMENSIONS, DIMENSIONS
from profiling.db import Database

BANDS: tuple[tuple[float, str, str], ...] = (
    (85.0, "strong", "güçlü"),
    (70.0, "solid", "iyi"),
    (55.0, "average", "ortalama"),
    (40.0, "weak", "zayıf"),
    (0.0, "critical", "kritik zayıf"),
)

PRIOR_SCORE = 55.0


def _cfg(key: str, default: float) -> float:
    return float(config.get(f"profile.{key}") or default)


RELIABLE_GAMES = _cfg("reliable_games", 8)
FULL_CONFIDENCE_GAMES = _cfg("full_confidence_games", 20)
PRIOR_STRENGTH = _cfg("prior_strength", 6)
CONFIDENCE_LOW = RELIABLE_GAMES / FULL_CONFIDENCE_GAMES


def decay_score(value: float, half: float) -> float:
    """Dusuk = iyi olan bir olcuyu 0-100'e cevirir; ``half``'ta 50."""
    if value <= 0:
        return 100.0
    if half <= 0:
        return 0.0
    return max(0.0, min(100.0, 100.0 * math.exp(-math.log(2.0) * value / half)))


def rate_score(successes: float, trials: float, target: float = 0.75) -> Optional[float]:
    """Yuksek = iyi olan bir orani 0-100'e cevirir; ``target``'ta 80."""
    if trials <= 0:
        return None
    rate = successes / trials
    if rate >= target:
        return 80.0 + 20.0 * (rate - target) / max(1e-9, 1.0 - target)
    return 80.0 * rate / target


def expectation_score(delta: float) -> float:
    """Beklentiye gore puan farki (-1..+1) -> 0-100 (0 fark = 50)."""
    return max(0.0, min(100.0, 50.0 + 100.0 * delta))


def band(score: Optional[float]) -> tuple[str, str]:
    if score is None:
        return "unknown", "veri yok"
    for threshold, key, label in BANDS:
        if score >= threshold:
            return key, label
    return "critical", "kritik zayıf"


def shrink(raw: float, games: int) -> float:
    """Ham skoru oyun sayisina gore ortalamaya (55) dogru buzer."""
    return (raw * games + PRIOR_SCORE * PRIOR_STRENGTH) / (games + PRIOR_STRENGTH)


def estimative(confidence: float) -> str:
    """Istihbarat tahmin dili."""
    if confidence >= 0.9:
        return "neredeyse kesin"
    if confidence >= 0.7:
        return "yüksek güven"
    if confidence >= CONFIDENCE_LOW:
        return "orta güven"
    return "düşük güven"


# ---------------------------------------------------------------------------
# Sonuc kaplari
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class MetricResult:
    key: str
    name: str
    short: str
    score: Optional[float]
    samples: int
    confidence: float
    games: int = 0
    detail: dict[str, Any] = field(default_factory=dict)
    verdict: str = ""
    trend: Optional[float] = None
    layer: str = "chess"

    @property
    def band_key(self) -> str:
        return band(self.score)[0]

    @property
    def band_label(self) -> str:
        return band(self.score)[1]

    @property
    def reliable(self) -> bool:
        return self.score is not None and self.confidence >= CONFIDENCE_LOW

    def to_dict(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "name": self.name,
            "short": self.short,
            "score": round(self.score, 1) if self.score is not None else None,
            "samples": self.samples,
            "games": self.games,
            "confidence": round(self.confidence, 2),
            "confidence_label": estimative(self.confidence),
            "reliable": self.reliable,
            "band": self.band_key,
            "band_label": self.band_label,
            "verdict": self.verdict,
            "trend": round(self.trend, 1) if self.trend is not None else None,
            "detail": self.detail,
            "layer": self.layer,
        }


@dataclass(slots=True)
class ProfileSnapshot:
    player_id: int
    games: int
    user_moves: int
    window: Optional[int]
    filter_key: str = ""
    chess: dict[str, MetricResult] = field(default_factory=dict)
    cti: dict[str, MetricResult] = field(default_factory=dict)
    phases: dict[str, dict[str, Any]] = field(default_factory=dict)
    openings: list[dict[str, Any]] = field(default_factory=list)
    motifs: dict[str, Any] = field(default_factory=dict)
    blindspots: dict[str, Any] = field(default_factory=dict)
    overall: Optional[float] = None
    accuracy: Optional[float] = None
    acpl: Optional[float] = None
    saved_at: Optional[str] = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "player_id": self.player_id,
            "games": self.games,
            "user_moves": self.user_moves,
            "window": self.window,
            "filter_key": self.filter_key,
            "overall": round(self.overall, 1) if self.overall is not None else None,
            "accuracy": round(self.accuracy, 1) if self.accuracy is not None else None,
            "acpl": round(self.acpl, 1) if self.acpl is not None else None,
            "chess": {k: v.to_dict() for k, v in self.chess.items()},
            "cti": {k: v.to_dict() for k, v in self.cti.items()},
            "phases": self.phases,
            "openings": self.openings,
            "motifs": self.motifs,
            "blindspots": self.blindspots,
            "saved_at": self.saved_at,
            "low_data": self.games < int(FULL_CONFIDENCE_GAMES * 0.75),
        }

    def weakest(self, limit: int = 3, reliable_only: bool = True) -> list[MetricResult]:
        items = [m for m in self.chess.values()
                 if m.score is not None and (m.reliable or not reliable_only)]
        items.sort(key=lambda m: m.score or 0.0)
        return items[:limit]

    def strongest(self, limit: int = 3) -> list[MetricResult]:
        items = [m for m in self.chess.values() if m.score is not None and m.reliable]
        items.sort(key=lambda m: -(m.score or 0.0))
        return items[:limit]


# ---------------------------------------------------------------------------
# Baglam
# ---------------------------------------------------------------------------


def _is_error(m: dict[str, Any]) -> bool:
    return m.get("class") in ("inaccuracy", "mistake", "blunder")


def _is_bad(m: dict[str, Any]) -> bool:
    return m.get("class") in ("mistake", "blunder")


def _kind(m: dict[str, Any]) -> str:
    cause = m.get("cause") or {}
    kind = cause.get("kind")
    if kind:
        return kind
    # Eski kayitlar icin geri donus: motif listelerinden cikar.
    if not _is_error(m):
        return "none"
    missed, allowed = bool(m.get("motifs_missed")), bool(m.get("motifs_allowed"))
    if missed and allowed:
        return "both"
    if missed:
        return "missed"
    if allowed:
        return "allowed"
    return "positional"


def _cp_pov(m: dict[str, Any], key: str, clamp: int = 1000) -> float:
    value = m.get(key)
    if value is None:
        return 0.0
    value = max(-clamp, min(clamp, float(value)))
    return value if m.get("color") == "white" else -value


def _cp_loss(m: dict[str, Any]) -> float:
    return max(0.0, _cp_pov(m, "cp_before") - _cp_pov(m, "cp_after"))


def _mean(values: Iterable[float]) -> Optional[float]:
    items = [v for v in values if v is not None]
    return statistics.fmean(items) if items else None


@dataclass
class Game:
    id: int
    moves: list[dict[str, Any]]

    @property
    def score(self) -> Optional[float]:
        value = self.moves[0].get("user_score") if self.moves else None
        return None if value is None else float(value)


class Context:
    def __init__(self, moves: Sequence[dict[str, Any]]) -> None:
        self.moves = list(moves)
        grouped: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for m in self.moves:
            grouped[int(m["game_id"])].append(m)
        self.games = [Game(gid, mv) for gid, mv in grouped.items()]
        self.game_count = len(self.games)

    def games_with(self, items: Iterable[dict[str, Any]]) -> int:
        return len({int(m["game_id"]) for m in items})


@dataclass(slots=True)
class Measure:
    raw: Optional[float]
    samples: int
    games: int
    detail: dict[str, Any] = field(default_factory=dict)
    verdict: str = ""


Scorer = Callable[[Context], Measure]
SCORERS: dict[str, Scorer] = {}


def scorer(key: str) -> Callable[[Scorer], Scorer]:
    def wrap(fn: Scorer) -> Scorer:
        SCORERS[key] = fn
        return fn
    return wrap


# ---------------------------------------------------------------------------
# Boyutlar
# ---------------------------------------------------------------------------


@scorer("opening")
def _opening(ctx: Context) -> Measure:
    opening = [m for m in ctx.moves if m.get("phase") == "opening"]
    out_of_book = [m for m in opening if not m.get("is_book")]
    if not out_of_book:
        return Measure(None, 0, 0, {}, "Açılış fazında teoriden çıkılan hamle yok.")
    loss = _mean(m["wp_loss"] for m in out_of_book) or 0.0
    # Kitap derinligi yalnizca teoriden ilk cikan kullaniciysa sayilir.
    depths = []
    for game in ctx.games:
        exit_ply = game.moves[0].get("book_exit_ply") or 0
        if not exit_ply:
            continue
        user_color = game.moves[0].get("user_color")
        exit_mover = "white" if exit_ply % 2 == 1 else "black"
        if exit_mover == user_color:
            depths.append(sum(1 for m in game.moves if m.get("is_book")))
    depth = _mean(depths) or 0.0
    raw = min(100.0, decay_score(loss, half=6.0) + min(8.0, depth * 1.0))
    return Measure(
        raw, len(out_of_book), ctx.games_with(out_of_book),
        {
            "avg_wp_loss_out_of_book": round(loss, 2),
            "avg_book_depth_moves": round(depth, 1),
            "games_user_left_book": len(depths),
            "out_of_book_moves": len(out_of_book),
            "errors": sum(1 for m in out_of_book if _is_error(m)),
            "blunders": sum(1 for m in out_of_book if m.get("class") == "blunder"),
        },
        f"Teoriden kendin çıktığın oyunlarda ortalama {depth:.0f} hamle kitaptasın; "
        f"teori sonrası açılış hamlelerinde ortalama kayıp {loss:.1f} puan.",
    )


@scorer("tactics_offense")
def _tactics_offense(ctx: Context) -> Measure:
    if not ctx.moves:
        return Measure(None, 0, 0)
    missed = [m for m in ctx.moves if _kind(m) in ("missed", "both", "mate_missed")]
    rate = len(missed) / len(ctx.moves) * 100.0
    critical = [m for m in ctx.moves if m.get("is_critical")]
    hits = sum(1 for m in critical if m.get("best_uci") == m.get("uci"))
    raw = decay_score(rate, half=6.0)
    if len(critical) >= 6:
        raw = 0.6 * raw + 0.4 * (hits / len(critical) * 100.0)
    motifs = Counter(mo.get("label", mo.get("key"))
                     for m in missed for mo in (m.get("motifs_missed") or [])[:1])
    mates = sum(1 for m in missed if _kind(m) == "mate_missed")
    return Measure(
        raw, len(ctx.moves), ctx.game_count,
        {
            "missed_tactics": len(missed),
            "missed_mates": mates,
            "missed_per_100_moves": round(rate, 2),
            "top_missed_motifs": dict(motifs.most_common(5)),
            "critical_moments": len(critical),
            "critical_hits": hits,
            "critical_rate": round(hits / len(critical), 3) if critical else None,
        },
        f"100 hamlede {rate:.1f} kez kazançlı bir taktiği kaçırıyorsun"
        + (f" ({mates} kaçırılmış mat dahil)" if mates else "")
        + (f"; kritik anlarda isabet %{hits / len(critical) * 100:.0f}." if critical else "."),
    )


@scorer("tactics_defense")
def _tactics_defense(ctx: Context) -> Measure:
    if not ctx.moves:
        return Measure(None, 0, 0)
    allowed = [m for m in ctx.moves if _kind(m) in ("allowed", "both", "mate_allowed")]
    rate = len(allowed) / len(ctx.moves) * 100.0
    motifs = Counter(mo.get("label", mo.get("key"))
                     for m in allowed for mo in (m.get("motifs_allowed") or [])[:1])
    mates = sum(1 for m in allowed if _kind(m) == "mate_allowed")
    return Measure(
        decay_score(rate, half=6.0), len(ctx.moves), ctx.game_count,
        {
            "allowed_tactics": len(allowed),
            "allowed_mates": mates,
            "allowed_per_100_moves": round(rate, 2),
            "top_allowed_motifs": dict(motifs.most_common(5)),
            "threats_left_standing": sum(1 for m in ctx.moves if m.get("left_threat")),
        },
        f"100 hamlede {rate:.1f} kez rakibe taktik veriyorsun"
        + (f" ({mates} kez mata izin verdin)." if mates else "."),
    )


def _runs(moves: list[dict[str, Any]], predicate: Callable[[dict[str, Any]], bool],
          length: int) -> Optional[int]:
    """Kosulun ``length`` ardisik hamle saglandigi ilk indeks."""
    run = 0
    for index, move in enumerate(moves):
        run = run + 1 if predicate(move) else 0
        if run >= length:
            return index - length + 1
    return None


@scorer("attack")
def _attack(ctx: Context) -> Measure:
    def pressing(m: dict[str, Any]) -> bool:
        safety = m.get("king_safety_opp")
        return (safety is not None and safety <= 45 and (m.get("attackers_on_opp_king") or 0) >= 2
                and (m.get("wp_before") or 0) >= 50 and m.get("phase") != "endgame")

    attack_moves: list[dict[str, Any]] = []
    deltas: list[float] = []
    for game in ctx.games:
        start = _runs(game.moves, pressing, 3)
        if start is None:
            continue
        segment = [m for m in game.moves[start:] if pressing(m)]
        attack_moves.extend(segment)
        if game.score is not None:
            deltas.append(game.score - (game.moves[start].get("wp_before") or 50) / 100.0)
    if not attack_moves:
        return Measure(None, 0, 0, {}, "Henüz sürekli bir şah saldırısı örneği yok.")
    quality = decay_score(_mean(_cp_loss(m) for m in attack_moves) or 0.0, half=70.0)
    raw = quality
    if len(deltas) >= 3:
        raw = 0.6 * quality + 0.4 * expectation_score(_mean(deltas) or 0.0)
    return Measure(
        raw, len(attack_moves), len(deltas) or ctx.games_with(attack_moves),
        {
            "attacking_moves": len(attack_moves),
            "avg_cp_loss_while_attacking": round(_mean(_cp_loss(m) for m in attack_moves) or 0, 1),
            "games_with_attack": len(deltas),
            "points_vs_expected": round(sum(deltas), 2),
        },
        f"Sürekli baskı kurduğun {len(deltas)} oyunda beklentiye göre "
        f"{sum(deltas):+.1f} puan topladın.".replace(".", ",", 1) if deltas
        else "Baskı kurduğun pozisyonlarda hamle kalitesi ölçüldü.",
    )


@scorer("defense")
def _defense(ctx: Context) -> Measure:
    worse = [m for m in ctx.moves if 3.0 <= (m.get("wp_before") or 50) <= 35.0]
    if not worse:
        return Measure(None, 0, 0, {}, "Henüz dezavantajlı pozisyon örneği yok.")
    quality = decay_score(_mean(_cp_loss(m) for m in worse) or 0.0, half=80.0)
    deltas: list[float] = []
    for game in ctx.games:
        start = _runs(game.moves, lambda m: (m.get("wp_before") or 50) <= 25.0, 2)
        if start is None or game.score is None:
            continue
        deltas.append(game.score - (game.moves[start].get("wp_before") or 0) / 100.0)
    raw = quality if len(deltas) < 3 else 0.7 * quality + 0.3 * expectation_score(_mean(deltas) or 0.0)
    saved = sum(1 for d in deltas if d > 0.25)
    return Measure(
        raw, len(worse), ctx.games_with(worse),
        {
            "moves_while_worse": len(worse),
            "avg_cp_loss_while_worse": round(_mean(_cp_loss(m) for m in worse) or 0, 1),
            "losing_games": len(deltas),
            "rescued": saved,
            "points_vs_expected": round(sum(deltas), 2),
        },
        f"Kötü duruma düştüğün {len(deltas)} oyunun {saved} tanesinde beklenenden "
        f"fazla puan kurtardın." if deltas else
        "Dezavantajlı pozisyonlardaki hamle kalitesi ölçüldü.",
    )


@scorer("positional")
def _positional(ctx: Context) -> Measure:
    quiet = [m for m in ctx.moves if not m.get("is_capture") and not m.get("is_check")
             and not m.get("is_book") and 10 <= (m.get("wp_before") or 50) <= 90]
    if not quiet:
        return Measure(None, 0, 0)
    errors = [m for m in quiet if _is_error(m) and _kind(m) == "positional"]
    rate = len(errors) / len(quiet) * 100.0
    reasons = Counter(r.get("text", "").split(" (")[0]
                      for m in errors for r in ((m.get("cause") or {}).get("reasons") or [])[:1])
    return Measure(
        decay_score(rate, half=5.0), len(quiet), ctx.games_with(quiet),
        {
            "positional_errors": len(errors),
            "quiet_moves": len(quiet),
            "rate_per_100_quiet_moves": round(rate, 2),
            "top_reasons": dict(reasons.most_common(4)),
        },
        f"Sessiz hamlelerinin %{rate:.1f}'inde taktik olmayan bir değer kaybı var"
        + (f"; en sık: {next(iter(reasons))}." if reasons else "."),
    )


@scorer("conversion")
def _conversion(ctx: Context) -> Measure:
    moves_after: list[dict[str, Any]] = []
    points: list[float] = []
    expected: list[float] = []
    thrown: list[int] = []
    for game in ctx.games:
        start = _runs(game.moves, lambda m: (m.get("wp_before") or 0) >= 80.0, 2)
        if start is None:
            continue
        moves_after.extend(m for m in game.moves[start:] if (m.get("wp_before") or 0) >= 60)
        if game.score is not None:
            points.append(game.score)
            expected.append((game.moves[start].get("wp_before") or 80) / 100.0)
            if game.score < 1.0:
                thrown.append(game.id)
    if not moves_after:
        return Measure(None, 0, 0, {}, "Henüz belirgin kazanç avantajı yakalamadın.")
    quality = decay_score(_mean(_cp_loss(m) for m in moves_after) or 0.0, half=60.0)
    raw = quality
    if len(points) >= 3:
        outcome = rate_score(sum(points), len(points), target=0.85) or 0.0
        raw = (quality + 2 * outcome) / 3.0
    won = sum(1 for p in points if p >= 1.0)
    return Measure(
        raw, len(moves_after), len(points) or ctx.games_with(moves_after),
        {
            "moves_while_winning": len(moves_after),
            "avg_cp_loss_while_winning": round(_mean(_cp_loss(m) for m in moves_after) or 0, 1),
            "winning_games": len(points),
            "converted": won,
            "points": round(sum(points), 1),
            "expected_points": round(sum(expected), 1),
            "conversion_rate": round(won / len(points), 3) if points else None,
            "thrown_game_ids": thrown[:10],
        },
        f"Kazanan konuma (%80+) geçtiğin {len(points)} oyunun {won} tanesini kazandın; "
        f"beklenen {sum(expected):.1f}, alınan {sum(points):.1f} puan." if points
        else "Kazanan pozisyonlardaki hamle kalitesi ölçüldü.",
    )


@scorer("endgame")
def _endgame(ctx: Context) -> Measure:
    moves = [m for m in ctx.moves if m.get("phase") == "endgame"
             and 8 <= (m.get("wp_before") or 50) <= 92]
    if not moves:
        return Measure(None, 0, 0, {}, "Henüz dengeli bir finale yeterince ulaşmadın.")
    loss = _mean(m["wp_loss"] for m in moves) or 0.0
    return Measure(
        decay_score(loss, half=6.0), len(moves), ctx.games_with(moves),
        {
            "endgame_moves": len(moves),
            "avg_wp_loss": round(loss, 2),
            "errors": sum(1 for m in moves if _is_error(m)),
            "blunders": sum(1 for m in moves if m.get("class") == "blunder"),
        },
        f"Karar verilmemiş finallerde hamle başına ortalama {loss:.1f} puan kayıp.",
    )


@scorer("initiative")
def _initiative(ctx: Context) -> Measure:
    sacrifices = [m for m in ctx.moves if (m.get("sacrifice_loss") or 0) >= 150
                  and (m.get("is_check") or m.get("created_threat"))]
    sound = [m for m in sacrifices if not _is_error(m)]
    gambit_games: list[Game] = []
    for game in ctx.games:
        early = [m for m in game.moves if m.get("ply", 99) <= 24]
        # Kullanici erken asamada materyal geride oynadiysa gambit kendisinindir.
        if early and min((m.get("material_diff") or 0) for m in early) <= -80 and \
                any(m.get("is_book") for m in early):
            gambit_games.append(game)
    deltas = []
    for game in gambit_games:
        if game.score is None:
            continue
        exit_move = next((m for m in game.moves if not m.get("is_book")), game.moves[0])
        deltas.append(game.score - (exit_move.get("wp_before") or 50) / 100.0)
    parts: list[float] = []
    if len(sacrifices) >= 3:
        parts.append(rate_score(len(sound), len(sacrifices), target=0.6) or 0.0)
    if len(deltas) >= 3:
        parts.append(expectation_score(_mean(deltas) or 0.0))
    raw = _mean(parts) if parts else None
    return Measure(
        raw, len(sacrifices) + len(gambit_games),
        ctx.games_with(sacrifices) + len(gambit_games),
        {
            "sacrifices": len(sacrifices),
            "sound_sacrifices": len(sound),
            "gambit_games": len(gambit_games),
            "gambit_points_vs_expected": round(sum(deltas), 2),
        },
        (f"Bilinçli {len(sacrifices)} fedanın {len(sound)} tanesi sağlamdı"
         if sacrifices else "Henüz bilinçli feda örneği yok")
        + (f"; kendi oynadığın {len(gambit_games)} gambit oyunu var." if gambit_games else "."),
    )


@scorer("time")
def _time(ctx: Context) -> Measure:
    timed = [m for m in ctx.moves if m.get("time_spent_ms")]
    games = ctx.games_with(timed)
    if len(timed) < 20 or games < 3:
        return Measure(None, len(timed), games, {"timed_moves": len(timed)},
                       "Saat verisi olan yeterli oyun yok (uygulama içi saatli oyunlar bu veriyi üretir).")
    by_phase: dict[str, list[float]] = defaultdict(list)
    for m in timed:
        by_phase[str(m.get("phase"))].append(m["time_spent_ms"] / 1000.0)
    avg = {p: statistics.fmean(v) for p, v in by_phase.items()}
    overall = statistics.fmean(m["time_spent_ms"] / 1000.0 for m in timed)

    def pressured(m: dict[str, Any]) -> bool:
        clock, base = m.get("clock_ms"), m.get("base_sec")
        return bool(clock and base and clock < 0.15 * base * 1000)

    pressure = [m for m in timed if pressured(m)]
    calm = [m for m in timed if not pressured(m)]
    p_rate = sum(1 for m in pressure if _is_bad(m)) / len(pressure) if len(pressure) >= 6 else None
    c_rate = sum(1 for m in calm if _is_bad(m)) / len(calm) if calm else None
    penalty = 0.0
    ratio = (avg.get("opening", overall) / overall) if overall else 1.0
    if ratio > 0.8:
        penalty += min(30.0, (ratio - 0.8) * 50.0)
    if p_rate is not None and c_rate is not None and p_rate > c_rate:
        penalty += min(40.0, (p_rate - c_rate) * 120.0)
    # Kritik anlarda (gap) hizli oynayip hata yapmak
    hasty = [m for m in timed if m.get("is_critical") and m["time_spent_ms"] < 0.5 * overall * 1000
             and _is_bad(m)]
    penalty += min(20.0, len(hasty) * 4.0)
    return Measure(
        max(0.0, 100.0 - penalty), len(timed), games,
        {
            "timed_moves": len(timed),
            "avg_seconds_by_phase": {k: round(v, 1) for k, v in avg.items()},
            "opening_vs_average": round(ratio, 2),
            "pressure_moves": len(pressure),
            "pressure_error_rate": round(p_rate, 3) if p_rate is not None else None,
            "calm_error_rate": round(c_rate, 3) if c_rate is not None else None,
            "hasty_critical_errors": len(hasty),
        },
        f"Açılışta hamle başına ortalamanın {ratio:.1f} katı süre harcıyorsun"
        + (f"; zaman baskısında ciddi hata oranın %{p_rate * 100:.0f} (rahatken %{c_rate * 100:.0f})."
           if p_rate is not None and c_rate is not None else "."),
    )


def compute_chess_metrics(moves: Sequence[dict[str, Any]]) -> dict[str, MetricResult]:
    ctx = Context(moves)
    results: dict[str, MetricResult] = {}
    for key, dim in DIMENSIONS.items():
        fn = SCORERS.get(key)
        measure = fn(ctx) if fn else Measure(None, 0, 0)
        score = None
        if measure.raw is not None:
            score = shrink(measure.raw, measure.games)
            measure.detail["raw_score"] = round(measure.raw, 1)
        enough = measure.samples >= dim.min_samples
        confidence = min(1.0, measure.games / FULL_CONFIDENCE_GAMES) if enough else \
            min(1.0, measure.games / FULL_CONFIDENCE_GAMES) * 0.5
        results[key] = MetricResult(
            key=key, name=dim.name, short=dim.short, score=score,
            samples=measure.samples, games=measure.games, confidence=confidence,
            detail=measure.detail, verdict=measure.verdict,
        )
    return results


# ---------------------------------------------------------------------------
# CTI katmani
# ---------------------------------------------------------------------------


def learning_index(moves: Sequence[dict[str, Any]]) -> tuple[Optional[float], dict[str, Any]]:
    """Izin verilen motiflerin zaman icinde azalip azalmadigi (0-100, 50 = degisim yok).

    Motifler **tum donemdeki** toplam sikliga gore secilir (erken yariya gore
    degil); boylece ortalamaya donus yanliligi olusmaz. Degisim olmayan bir
    oyuncu beklenen olarak 50 alir.
    """
    ctx = Context(moves)
    ordered = sorted(ctx.games, key=lambda g: (str(g.moves[0].get("game_date") or ""), g.id))
    if len(ordered) < 8:
        return None, {"note": "Öğrenme ölçümü için en az 8 oyun gerekiyor.", "games": len(ordered),
                      "tracked_motifs": []}
    half = len(ordered) // 2
    early, late = ordered[:half], ordered[half:]
    early_moves = sum(len(g.moves) for g in early) or 1
    late_moves = sum(len(g.moves) for g in late) or 1

    def counts(games: list[Game]) -> Counter:
        c: Counter = Counter()
        for g in games:
            for m in g.moves:
                for mo in (m.get("motifs_allowed") or [])[:1]:
                    c[mo.get("key")] += 1
        return c

    ec, lc = counts(early), counts(late)
    total = ec + lc
    labels = {mo.get("key"): mo.get("label", mo.get("key"))
              for m in moves for mo in (m.get("motifs_allowed") or [])}
    tracked = []
    num = den = 0.0
    for key, n in total.most_common():
        if n < 4:
            continue
        er = ec[key] / early_moves * 100.0
        lr = lc[key] / late_moves * 100.0
        num += er - lr
        den += er + lr
        tracked.append({"key": key, "label": labels.get(key, key), "early": ec[key], "late": lc[key],
                        "early_per_100": round(er, 2), "late_per_100": round(lr, 2),
                        "persisted": lr >= 0.8 * er})
    if den <= 0 or sum(total.values()) < 6:
        return None, {"note": "İzlenecek kadar tekrarlayan motif yok.", "games": len(ordered),
                      "tracked_motifs": tracked}
    return 50.0 + 50.0 * num / den, {
        "games": len(ordered), "early_games": len(early), "late_games": len(late),
        "tracked_motifs": tracked,
    }


def compute_cti_metrics(chess_metrics: dict[str, MetricResult],
                        moves: Sequence[dict[str, Any]]) -> dict[str, MetricResult]:
    ctx = Context(moves)
    results: dict[str, MetricResult] = {}

    def blend(key: str) -> Optional[float]:
        acc = weight = 0.0
        for source, w in CTI_DIMENSIONS[key].sources:
            metric = chess_metrics.get(source)
            if metric and metric.score is not None:
                acc += metric.score * w
                weight += w
        return acc / weight if weight else None

    def add(key: str, parts: list[Optional[float]], games: int, samples: int,
            detail: dict[str, Any], verdict: str) -> None:
        spec = CTI_DIMENSIONS[key]
        values = [p for p in parts if p is not None]
        score = statistics.fmean(values) if values else None
        results[key] = MetricResult(
            key=key, name=spec.name, short=spec.name.split("/")[0].strip(),
            score=score, samples=samples, games=games,
            confidence=min(1.0, games / FULL_CONFIDENCE_GAMES),
            detail={**detail, "analyst_note": spec.analyst_note, "description": spec.description,
                    "sources": [[s, w] for s, w in spec.sources]},
            verdict=verdict, layer="cti",
        )

    under = [m for m in ctx.moves if m.get("was_under_threat")]
    fumbles = sum(1 for m in under if _is_bad(m))
    handling = (1.0 - fumbles / len(under)) if len(under) >= 10 else None
    add("adversary_modeling",
        [blend("adversary_modeling"), handling * 100.0 if handling is not None else None],
        ctx.game_count, len(under),
        {"moves_under_threat": len(under), "mishandled": fumbles,
         "threat_handling_rate": round(handling, 3) if handling is not None else None},
        f"Tehdit altındaki {len(under)} hamlenin {fumbles} tanesinde tehdidi yanlış değerlendirdin."
        if under else "Tehdit altında yeterli örnek yok.")

    multi = [m for m in ctx.moves if m.get("multi_threat")]
    multi_fumbles = sum(1 for m in multi if _is_bad(m))
    multi_rate = (1.0 - multi_fumbles / len(multi)) if len(multi) >= 6 else None
    add("threat_triage",
        [blend("threat_triage"), multi_rate * 100.0 if multi_rate is not None else None],
        ctx.games_with(multi) or ctx.game_count, len(multi),
        {"multi_threat_moves": len(multi), "mishandled": multi_fumbles},
        f"Çoklu tehdit altındaki {len(multi)} hamlenin {multi_fumbles} tanesinde yanlış önceliği seçtin."
        if multi else "Çoklu tehdit örneği az.")

    postures = Counter(str(m.get("posture")) for m in ctx.moves)
    total = sum(postures.values()) or 1
    proactive = postures["proactive"] + postures["counter"]
    share = proactive / total
    add("initiative_posture",
        [blend("initiative_posture"), max(0.0, min(100.0, share / 0.40 * 80.0)) if ctx.moves else None],
        ctx.game_count, len(ctx.moves),
        {"proactive": postures["proactive"], "reactive": postures["reactive"],
         "counter": postures["counter"], "neutral": postures["neutral"],
         "proactive_share": round(share, 3), "reactive_share": round(postures["reactive"] / total, 3)},
        f"Hamlelerinin %{share * 100:.0f}'ı tehdit kuruyor, %{postures['reactive'] / total * 100:.0f}'ı "
        f"yalnızca tepki veriyor.")

    critical = [m for m in ctx.moves if m.get("is_critical")]
    hits = sum(1 for m in critical if m.get("best_uci") == m.get("uci"))
    sacs = [m for m in ctx.moves if (m.get("sacrifice_loss") or 0) >= 150
            and (m.get("is_check") or m.get("created_threat"))]
    sound = sum(1 for m in sacs if not _is_error(m))
    risk_parts = [blend("risk_calibration")]
    if len(critical) >= 6:
        risk_parts.append(hits / len(critical) * 100.0)
    if len(sacs) >= 3:
        risk_parts.append(rate_score(sound, len(sacs), 0.6))
    add("risk_calibration", risk_parts, ctx.games_with(critical + sacs), len(critical) + len(sacs),
        {"critical_decisions": len(critical), "critical_correct": hits,
         "sacrifices": len(sacs), "sound_sacrifices": sound},
        f"Kritik karar anlarının {hits}/{len(critical)}'inde doğru seçimi yaptın"
        + (f"; bilinçli fedaların {sound}/{len(sacs)}'i sağlamdı." if sacs else "."))

    recall, detail = learning_index(moves)
    tracked = detail.get("tracked_motifs") or []
    persisting = [t for t in tracked if t["persisted"]]
    add("pattern_recall", [recall, blend("pattern_recall") if recall is None else None],
        detail.get("games", ctx.game_count), sum(t["early"] + t["late"] for t in tracked),
        {**detail, "persisting_motifs": len(persisting)},
        (f"Sık düştüğün {len(tracked)} motif tipinden {len(persisting)} tanesi son oyunlarda da "
         f"aynı sıklıkta sürüyor." if tracked else detail.get("note", "")))

    conv = chess_metrics.get("conversion")
    add("operational_closure", [blend("operational_closure")],
        conv.games if conv else 0, conv.samples if conv else 0,
        {"conversion_detail": conv.detail if conv else {}},
        conv.verdict if conv else "Dönüştürme verisi yok.")
    return results


# ---------------------------------------------------------------------------
# Kirilimlar
# ---------------------------------------------------------------------------


def phase_breakdown(moves: Sequence[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    labels = {"opening": "Açılış", "middlegame": "Orta oyun", "endgame": "Final"}
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for m in moves:
        grouped[str(m.get("phase"))].append(m)
    out: dict[str, dict[str, Any]] = {}
    for phase in ("opening", "middlegame", "endgame"):
        items = grouped.get(phase, [])
        if not items:
            out[phase] = {"label": labels[phase], "moves": 0}
            continue
        postures = Counter(str(m.get("posture")) for m in items)
        out[phase] = {
            "label": labels[phase],
            "moves": len(items),
            "avg_wp_loss": round(_mean(m["wp_loss"] for m in items) or 0.0, 2),
            "accuracy": round(_mean(m["accuracy"] for m in items) or 0.0, 1),
            "acpl": round(_mean(m["cp_loss"] for m in items) or 0.0, 1),
            "inaccuracies": sum(1 for m in items if m.get("class") == "inaccuracy"),
            "mistakes": sum(1 for m in items if m.get("class") == "mistake"),
            "blunders": sum(1 for m in items if m.get("class") == "blunder"),
            "error_rate": round(sum(1 for m in items if _is_error(m)) / len(items), 3),
            "avg_seconds": round((_mean(m["time_spent_ms"] for m in items
                                        if m.get("time_spent_ms")) or 0.0) / 1000.0, 1),
            "posture": {k: postures[k] for k in ("proactive", "reactive", "counter", "neutral")},
        }
    return out


def motif_summary(moves: Sequence[dict[str, Any]]) -> dict[str, Any]:
    allowed: Counter = Counter()
    missed: Counter = Counter()
    labels: dict[str, str] = {}
    for m in moves:
        kind = _kind(m)
        if kind in ("allowed", "both", "mate_allowed"):
            for mo in (m.get("motifs_allowed") or [])[:1]:
                allowed[mo["key"]] += 1
                labels[mo["key"]] = mo.get("label", mo["key"])
        if kind in ("missed", "both", "mate_missed"):
            for mo in (m.get("motifs_missed") or [])[:1]:
                missed[mo["key"]] += 1
                labels[mo["key"]] = mo.get("label", mo["key"])
    return {
        "labels": labels,
        "allowed": dict(allowed.most_common(12)),
        "missed": dict(missed.most_common(12)),
        "worst": [{"key": k, "label": labels.get(k, k), "count": c}
                  for k, c in (allowed + missed).most_common(6)],
    }


def blindspots(moves: Sequence[dict[str, Any]], limit_examples: int = 6) -> dict[str, Any]:
    """Hatalarin tahtada nerede yogunlastigi (kor nokta haritasi)."""
    squares: dict[str, dict[str, Any]] = {}
    for m in moves:
        if not _is_bad(m):
            continue
        involved = {m["uci"][2:4]} if m.get("uci") else set()
        for mo in (m.get("motifs_allowed") or [])[:1]:
            involved.update(mo.get("squares") or [])
        for sq in involved:
            cell = squares.setdefault(sq, {"count": 0, "wp_loss": 0.0, "games": set(), "examples": []})
            cell["count"] += 1
            cell["wp_loss"] += float(m.get("wp_loss") or 0)
            cell["games"].add(int(m["game_id"]))
            if len(cell["examples"]) < limit_examples:
                cell["examples"].append({"game_id": m["game_id"], "ply": m["ply"], "san": m["san"],
                                         "fen": m["fen_before"], "wp_loss": round(m["wp_loss"], 1)})
    out = {sq: {"count": c["count"], "wp_loss": round(c["wp_loss"], 1), "games": len(c["games"]),
                "examples": c["examples"]} for sq, c in squares.items()}
    top = sorted(out, key=lambda s: -out[s]["wp_loss"])[:3]
    return {"squares": out, "top": top, "games": len({int(m["game_id"]) for m in moves})}


# ---------------------------------------------------------------------------
# Giris noktasi
# ---------------------------------------------------------------------------

OVERALL_WEIGHTS: dict[str, float] = {
    "opening": 1.0, "tactics_offense": 1.3, "tactics_defense": 1.4, "attack": 0.8,
    "defense": 0.9, "positional": 1.0, "conversion": 1.2, "endgame": 1.0,
    "initiative": 0.5, "time": 0.4,
}


def filter_key(window: Optional[int], speed: Optional[str], color: Optional[str]) -> str:
    """Trendlerin yalnizca ayni filtreyle karsilastirilmasi icin anahtar."""
    if not (window or speed or color):
        return ""
    return f"w{window or ''}|s{speed or ''}|c{color or ''}"


def build_profile(db: Database, player_id: int, window: Optional[int] = None,
                  speed: Optional[str] = None, color: Optional[str] = None,
                  save: bool = False, moves: Optional[list[dict[str, Any]]] = None) -> ProfileSnapshot:
    if moves is None:
        moves = db.user_moves(player_id, last_games=window, speed=speed, color=color)
    key = filter_key(window, speed, color)
    snapshot = ProfileSnapshot(
        player_id=player_id,
        games=len({int(m["game_id"]) for m in moves}),
        user_moves=len(moves),
        window=window,
        filter_key=key,
    )
    if not moves:
        return snapshot

    snapshot.chess = compute_chess_metrics(moves)
    snapshot.cti = compute_cti_metrics(snapshot.chess, moves)
    snapshot.phases = phase_breakdown(moves)
    snapshot.openings = db.opening_breakdown(player_id, color=color, last_games=window, speed=speed)
    snapshot.motifs = motif_summary(moves)
    snapshot.blindspots = blindspots(moves)
    snapshot.accuracy = _mean(m["accuracy"] for m in moves)
    snapshot.acpl = _mean(m["cp_loss"] for m in moves)

    weighted = [(m.score, OVERALL_WEIGHTS.get(k, 1.0))
                for k, m in snapshot.chess.items() if m.score is not None and m.reliable]
    if weighted:
        total = sum(w for _, w in weighted)
        snapshot.overall = sum(s * w for s, w in weighted) / total

    for layer, metrics in (("chess", snapshot.chess), ("cti", snapshot.cti)):
        for dim_key, metric in metrics.items():
            if metric.score is None:
                continue
            previous = db.previous_snapshot(player_id, layer, dim_key, key)
            if previous and previous.get("score") is not None:
                metric.trend = metric.score - float(previous["score"])

    if save:
        for layer, metrics in (("chess", snapshot.chess), ("cti", snapshot.cti)):
            scores = {k: (m.score, m.samples) for k, m in metrics.items() if m.score is not None}
            if scores:
                snapshot.saved_at = db.save_snapshot(
                    player_id, layer, scores, snapshot.games,
                    detail={k: {"games": v.games, "confidence": v.confidence}
                            for k, v in metrics.items()},
                    filter_key=key,
                )
        if snapshot.overall is not None:
            db.save_snapshot(player_id, "overall", {"overall": (snapshot.overall, snapshot.user_moves)},
                             snapshot.games, filter_key=key)
    return snapshot

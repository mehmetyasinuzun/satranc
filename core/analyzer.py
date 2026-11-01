"""Tam oyun analizi.

Bir PGN'i alir, her pozisyonu paralel degerlendirir ve her hamle icin
``AnnotatedMove`` uretir. Cikti hem tek oyun raporu (web arayuzunde gosterilir)
hem de profilleme katmaninin girdisidir.

Motor cagri sayisi hamle sayisi + 1'dir: pozisyon ``i``'nin degerlendirmesi
hem ``i``. hamlenin "en iyi oynanirsa" referansi hem de ``i-1``. hamlenin
sonucudur. Boylece tek gecis yeterli olur.
"""

from __future__ import annotations

import io
import threading
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Callable, Iterable, Optional, Sequence

import chess
import chess.pgn

from . import config, tablebase, timecontrol
from . import features as feat
from . import openings
from .turkish import decimal
from .annotate import (
    CLASS_META,
    AnnotatedMove,
    MoveClass,
    annotate_move,
    move_accuracy,
)
from .annotate import CRITICAL_GAP
from .engine import (
    AnalysisProfile,
    EnginePool,
    PositionEval,
    cp_for,
    cp_to_wp,
    deeper,
    format_cp,
    get_profile,
    is_mate_score,
    shared_pool,
)

#: Centipawn kaybi bu degerde kirpilir (tek bir felaket hamle ortalamayi
#: tamamen bozmasin).
ACPL_CLAMP = 1000

#: "Donum noktasi" sayilmasi icin en az kazanma olasiligi kaybi.
TURNING_POINT_WP = 15.0

RESULT_LABELS = {
    "1-0": "Beyaz kazandı",
    "0-1": "Siyah kazandı",
    "1/2-1/2": "Berabere",
    "*": "Sonuçsuz",
}

PHASE_LABELS = {
    "opening": "Açılış",
    "middlegame": "Orta oyun",
    "endgame": "Final",
}


# ---------------------------------------------------------------------------
# Istatistik kaplari
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class PhaseStats:
    """Tek bir faz icin ozet."""

    phase: str
    moves: int = 0
    acpl: float = 0.0
    accuracy: float = 0.0
    errors: int = 0
    blunders: int = 0
    wp_loss_total: float = 0.0
    time_spent_ms: int = 0

    def to_dict(self) -> dict[str, object]:
        return {
            "phase": self.phase,
            "label": PHASE_LABELS.get(self.phase, self.phase),
            "moves": self.moves,
            "acpl": round(self.acpl, 1),
            "accuracy": round(self.accuracy, 1),
            "errors": self.errors,
            "blunders": self.blunders,
            "avg_wp_loss": round(self.wp_loss_total / self.moves, 2) if self.moves else 0.0,
            "time_spent_ms": self.time_spent_ms,
        }


@dataclass(slots=True)
class SideStats:
    """Bir oyuncunun bu oyundaki performansi."""

    color: chess.Color
    moves: int = 0
    accuracy: float = 0.0
    acpl: float = 0.0
    class_counts: dict[str, int] = field(default_factory=dict)
    phases: dict[str, PhaseStats] = field(default_factory=dict)
    skill_errors: dict[str, int] = field(default_factory=dict)
    motifs_allowed: dict[str, int] = field(default_factory=dict)
    motifs_missed: dict[str, int] = field(default_factory=dict)
    posture: dict[str, int] = field(default_factory=dict)
    book_depth: int = 0
    best_move_rate: float = 0.0
    critical_hits: int = 0      # kritik anlarda dogru hamle
    critical_total: int = 0

    @property
    def color_name(self) -> str:
        return "white" if self.color == chess.WHITE else "black"

    def to_dict(self) -> dict[str, object]:
        return {
            "color": self.color_name,
            "moves": self.moves,
            "accuracy": round(self.accuracy, 1),
            "acpl": round(self.acpl, 1),
            "class_counts": self.class_counts,
            "phases": {k: v.to_dict() for k, v in self.phases.items()},
            "skill_errors": self.skill_errors,
            "motifs_allowed": self.motifs_allowed,
            "motifs_missed": self.motifs_missed,
            "posture": self.posture,
            "book_depth": self.book_depth,
            "best_move_rate": round(self.best_move_rate, 3),
            "critical_hits": self.critical_hits,
            "critical_total": self.critical_total,
            "critical_rate": round(
                self.critical_hits / self.critical_total, 3
            ) if self.critical_total else None,
        }


@dataclass(slots=True)
class GameReport:
    """Tek bir oyunun tam analizi."""

    moves: list[AnnotatedMove] = field(default_factory=list)
    headers: dict[str, str] = field(default_factory=dict)
    white: str = "?"
    black: str = "?"
    result: str = "*"
    date: Optional[str] = None
    time_control: Optional[str] = None
    white_elo: Optional[int] = None
    black_elo: Optional[int] = None

    opening: Optional[dict] = None
    book_exit_ply: int = 1

    stats_white: SideStats = field(default_factory=lambda: SideStats(chess.WHITE))
    stats_black: SideStats = field(default_factory=lambda: SideStats(chess.BLACK))

    eval_curve: list[int] = field(default_factory=list)
    turning_points: list[int] = field(default_factory=list)   # ply numaralari
    profile_name: str = "standard"
    source: str = "manual"
    source_id: Optional[str] = None
    pgn: str = ""
    final_fen: Optional[str] = None
    start_fen: Optional[str] = None
    refined_plies: int = 0

    def stats_for(self, color: chess.Color) -> SideStats:
        return self.stats_white if color == chess.WHITE else self.stats_black

    def moves_for(self, color: chess.Color) -> list[AnnotatedMove]:
        return [m for m in self.moves if m.color == color]

    def player_color(self, username: str) -> Optional[chess.Color]:
        """Kullanici adina gore rengi bulur."""
        needle = username.strip().lower()
        if not needle:
            return None
        if self.white.lower() == needle:
            return chess.WHITE
        if self.black.lower() == needle:
            return chess.BLACK
        return None

    def result_for(self, color: chess.Color) -> Optional[float]:
        """Rengin sonucu: 1.0 kazanc, 0.5 beraberlik, 0.0 kayip."""
        if self.result == "1-0":
            return 1.0 if color == chess.WHITE else 0.0
        if self.result == "0-1":
            return 0.0 if color == chess.WHITE else 1.0
        if self.result == "1/2-1/2":
            return 0.5
        return None

    def to_dict(self, include_moves: bool = True) -> dict[str, object]:
        data: dict[str, object] = {
            "white": self.white,
            "black": self.black,
            "result": self.result,
            "result_label": RESULT_LABELS.get(self.result, self.result),
            "date": self.date,
            "time_control": self.time_control,
            "white_elo": self.white_elo,
            "black_elo": self.black_elo,
            "opening": self.opening,
            "book_exit_ply": self.book_exit_ply,
            "stats": {
                "white": self.stats_white.to_dict(),
                "black": self.stats_black.to_dict(),
            },
            "eval_curve": self.eval_curve,
            "turning_points": self.turning_points,
            "profile": self.profile_name,
            "source": self.source,
            "source_id": self.source_id,
            "ply_count": len(self.moves),
            "final_fen": self.final_fen,
        }
        if include_moves:
            data["moves"] = [m.to_dict() for m in self.moves]
        return data


# ---------------------------------------------------------------------------
# PGN yardimcilari
# ---------------------------------------------------------------------------

def parse_time_control(value: Optional[str]) -> tuple[Optional[int], int]:
    """'300+3' -> (300, 3). Canli olmayan (yazismali, sinirsiz) -> (None, 0)."""
    tc = timecontrol.parse(value)
    if tc.kind != "live":
        return None, 0
    return tc.base, tc.inc


def _header_int(headers: dict[str, str], key: str) -> Optional[int]:
    raw = headers.get(key)
    if not raw:
        return None
    try:
        return int(str(raw).split("?")[0].strip())
    except (TypeError, ValueError):
        return None


def read_games(pgn_text: str, limit: Optional[int] = None) -> list[chess.pgn.Game]:
    """Bir PGN metnindeki tum oyunlari okur (BOM ve CRLF guvenli)."""
    text = pgn_text.lstrip("\ufeff")
    stream = io.StringIO(text)
    games: list[chess.pgn.Game] = []
    while True:
        if limit is not None and len(games) >= limit:
            break
        try:
            game = chess.pgn.read_game(stream)
        except (ValueError, RuntimeError):
            break
        if game is None:
            break
        if game.errors and not list(game.mainline_moves()):
            continue
        games.append(game)
    return games


# ---------------------------------------------------------------------------
# Ana analiz
# ---------------------------------------------------------------------------


def _needs_refinement(
    board: chess.Board, move: chess.Move, before: PositionEval, after: PositionEval,
    threshold: float,
) -> bool:
    """Sig analizde bu hamlenin sinifi guvenilir mi?"""
    if is_mate_score(before.cp_white) or is_mate_score(after.cp_white):
        return True
    if before.gap() >= CRITICAL_GAP:
        return True
    if before.best_move == move:
        return False
    color = board.turn
    line = before.line_for(move)
    after_cp = line.cp_white if line is not None else after.cp_white
    loss = cp_to_wp(cp_for(before.cp_white, color)) - cp_to_wp(cp_for(after_cp, color))
    return loss >= threshold


def analyze_game(
    game: chess.pgn.Game,
    pool: Optional[EnginePool] = None,
    profile: AnalysisProfile | str = "standard",
    progress: Optional[Callable[[int, int], None]] = None,
    source: str = "manual",
    source_id: Optional[str] = None,
    refine: bool = True,
    stop: Optional[threading.Event] = None,
) -> GameReport:
    """Bir PGN oyununu bastan sona analiz eder.

    Iki gecislidir: once tum pozisyonlar ``profile`` ile taranir; sonra
    supheli gorunen hamlelerin (kayip >= esik, kritik anlar, mat skorlari)
    pozisyonlari bir kademe daha derin yeniden aranir. Sig aramanin yatay
    gurultusu boylece siniflara, yorumlara ve bulmacalara sizmaz.
    """
    pool = pool or shared_pool()
    prof = profile if isinstance(profile, AnalysisProfile) else get_profile(profile)

    headers = {k: str(v) for k, v in game.headers.items()}
    moves: list[chess.Move] = []
    clocks: list[Optional[float]] = []
    node = game
    while node.variations:
        node = node.variations[0]
        if node.move is None:
            break
        moves.append(node.move)
        clocks.append(node.clock())

    report = GameReport(
        headers=headers,
        white=headers.get("White", "?"),
        black=headers.get("Black", "?"),
        result=headers.get("Result", "*"),
        date=headers.get("UTCDate") or headers.get("Date"),
        time_control=headers.get("TimeControl"),
        white_elo=_header_int(headers, "WhiteElo"),
        black_elo=_header_int(headers, "BlackElo"),
        profile_name=prof.name,
        source=source,
        source_id=source_id or headers.get("Site") or None,
    )
    try:
        report.pgn = str(game)
    except Exception:  # pragma: no cover
        report.pgn = ""

    if not moves:
        return report

    # -- pozisyonlar -----------------------------------------------------
    start = game.board()
    report.start_fen = start.fen() if start.fen() != chess.STARTING_FEN else None
    boards: list[chess.Board] = []
    probe = start.copy()
    for move in moves:
        if not probe.is_legal(move):
            break
        boards.append(probe.copy(stack=False))
        probe.push(move)
    boards.append(probe.copy(stack=False))
    report.final_fen = probe.fen()
    usable = len(boards) - 1
    moves = moves[:usable]
    clocks = clocks[:usable]

    # -- degerlendirme (iki gecis) -----------------------------------------
    evals = pool.evaluate_many(boards, prof, progress=progress, stop=stop)
    report.profile_name = prof.name
    if refine and prof.name != "deep":
        threshold = float(config.get("analysis.refine_threshold_wp") or 4.0)
        target = deeper(prof)
        suspicious: set[int] = set()
        for index, move in enumerate(moves):
            if _needs_refinement(boards[index], move, evals[index], evals[index + 1], threshold):
                suspicious.add(index)
                suspicious.add(index + 1)
        if suspicious:
            order = sorted(suspicious)
            refined = pool.evaluate_many([boards[i] for i in order], target, stop=stop)
            for i, evaluation in zip(order, refined):
                evals[i] = evaluation
            report.refined_plies = len(order)
            report.profile_name = f"{prof.name}+{target.name}"
    if tablebase.correct_evals(boards, evals, prof):
        report.profile_name = f"{report.profile_name}+tablo"
    report.eval_curve = [e.cp_white for e in evals]

    # -- acilis ----------------------------------------------------------
    opening_dict, exit_ply = openings.identify_game(moves, start)
    report.opening = opening_dict
    report.book_exit_ply = exit_ply
    book = openings.book()

    # -- zaman -----------------------------------------------------------
    tc = timecontrol.parse(report.time_control)
    spent = _time_spent(clocks, tc.base if tc.has_clock else None, tc.inc) \
        if tc.kind in ("live", "unknown") else [None] * len(clocks)

    # -- hamle yorumlama -------------------------------------------------
    for index, move in enumerate(moves):
        ply = start.ply() + index + 1
        board_before = boards[index]
        features_before = feat.extract(board_before, ply=ply - 1)
        phase, _ = feat.detect_phase(board_before, ply - 1)
        if index + 1 < exit_ply:
            phase = "opening"
        after = boards[index + 1]
        entry = book.lookup(after)
        in_book = book.is_known_move(board_before, move) or entry is not None
        annotated = annotate_move(
            board_before=board_before,
            move=move,
            eval_before=evals[index],
            eval_after=evals[index + 1],
            ply=ply,
            phase=phase,
            is_book=in_book and index + 1 < exit_ply + 2,
            opening_name=entry.name if entry else (opening_dict or {}).get("name_en") or (opening_dict or {}).get("name"),
            features_before=features_before,
            clock_ms=int(clocks[index] * 1000) if clocks[index] is not None else None,
            time_spent_ms=spent[index],
            prev_move=moves[index - 1] if index > 0 else None,
            book_exit_ply=exit_ply,
        )
        report.moves.append(annotated)

    _aggregate(report)
    return report


def _time_spent(
    clocks: Sequence[Optional[float]], base: Optional[int], inc: int
) -> list[Optional[int]]:
    """Her hamle icin harcanan sureyi (ms) hesaplar."""
    out: list[Optional[int]] = []
    last: dict[int, Optional[float]] = {0: float(base) if base else None,
                                        1: float(base) if base else None}
    for index, clock in enumerate(clocks):
        side = index % 2
        previous = last[side]
        if clock is None or previous is None:
            out.append(None)
        else:
            delta = (previous - clock + inc) * 1000.0
            out.append(int(max(0.0, delta)))
        if clock is not None:
            last[side] = clock
    return out


def _aggregate(report: GameReport) -> None:
    """Hamle listesinden taraf ve faz istatistiklerini cikarir."""
    for color in (chess.WHITE, chess.BLACK):
        stats = report.stats_for(color)
        side_moves = report.moves_for(color)
        stats.moves = len(side_moves)
        if not side_moves:
            continue

        class_counter: Counter[str] = Counter()
        skill_counter: Counter[str] = Counter()
        allowed_counter: Counter[str] = Counter()
        missed_counter: Counter[str] = Counter()
        posture_counter: Counter[str] = Counter()
        phase_acc: dict[str, PhaseStats] = {}

        acpl_total = 0.0
        acc_total = 0.0
        best_hits = 0

        for move in side_moves:
            class_counter[move.move_class.value] += 1
            posture_counter[move.posture] += 1
            cp_before = move.cp_before_white if color == chess.WHITE else -move.cp_before_white
            cp_after = move.cp_after_white if color == chess.WHITE else -move.cp_after_white
            cp_loss = min(ACPL_CLAMP, max(0, cp_before - cp_after))
            acpl_total += cp_loss
            acc_total += move.accuracy
            if move.move_class in (
                MoveClass.BEST, MoveClass.BRILLIANT, MoveClass.GREAT, MoveClass.BOOK
            ):
                best_hits += 1
            if move.is_critical:
                stats.critical_total += 1
                if move.best_uci == move.uci:
                    stats.critical_hits += 1

            phase_stats = phase_acc.setdefault(move.phase, PhaseStats(move.phase))
            phase_stats.moves += 1
            phase_stats.acpl += cp_loss
            phase_stats.accuracy += move.accuracy
            phase_stats.wp_loss_total += move.wp_loss
            if move.is_error:
                phase_stats.errors += 1
                if move.move_class == MoveClass.BLUNDER:
                    phase_stats.blunders += 1
                for tag in move.skill_tags:
                    skill_counter[tag] += 1
            if move.time_spent_ms:
                phase_stats.time_spent_ms += move.time_spent_ms
            for motif in move.motifs_allowed:
                allowed_counter[motif.key] += 1
            for motif in move.motifs_missed:
                missed_counter[motif.key] += 1

        stats.acpl = acpl_total / stats.moves
        stats.accuracy = acc_total / stats.moves
        stats.best_move_rate = best_hits / stats.moves
        stats.class_counts = dict(class_counter)
        stats.skill_errors = dict(skill_counter)
        stats.motifs_allowed = dict(allowed_counter)
        stats.motifs_missed = dict(missed_counter)
        stats.posture = dict(posture_counter)
        stats.book_depth = sum(1 for m in side_moves if m.is_book)
        for phase_stats in phase_acc.values():
            if phase_stats.moves:
                phase_stats.acpl /= phase_stats.moves
                phase_stats.accuracy /= phase_stats.moves
        stats.phases = phase_acc

    report.turning_points = [
        m.ply
        for m in sorted(report.moves, key=lambda x: -x.wp_loss)
        if m.wp_loss >= TURNING_POINT_WP
    ][:6]
    report.turning_points.sort()


# ---------------------------------------------------------------------------
# Kolaylik fonksiyonlari
# ---------------------------------------------------------------------------


def analyze_pgn(
    pgn_text: str,
    pool: Optional[EnginePool] = None,
    profile: AnalysisProfile | str = "standard",
    progress: Optional[Callable[[int, int], None]] = None,
    source: str = "manual",
) -> list[GameReport]:
    """PGN metnindeki tum oyunlari analiz eder."""
    return [
        analyze_game(game, pool=pool, profile=profile, progress=progress, source=source)
        for game in read_games(pgn_text)
    ]


def analyze_moves(
    moves: Sequence[chess.Move],
    pool: Optional[EnginePool] = None,
    profile: AnalysisProfile | str = "standard",
    headers: Optional[dict[str, str]] = None,
    start_fen: Optional[str] = None,
    source: str = "play",
    source_id: Optional[str] = None,
) -> GameReport:
    """Hamle listesinden oyun raporu uretir (uygulama ici oyunlar icin)."""
    game = chess.pgn.Game()
    if start_fen:
        game.setup(chess.Board(start_fen))
    for key, value in (headers or {}).items():
        game.headers[key] = value
    node: chess.pgn.GameNode = game
    for move in moves:
        node = node.add_variation(move)
    return analyze_game(
        game, pool=pool, profile=profile, source=source, source_id=source_id
    )


def quick_eval_summary(report: GameReport, color: chess.Color) -> str:
    """Tek satirlik ozet metni."""
    stats = report.stats_for(color)
    counts = stats.class_counts
    return (
        f"İsabet %{decimal(stats.accuracy, 1)} · ACPL {stats.acpl:.0f} · "
        f"{counts.get('blunder', 0)} ciddi hata, "
        f"{counts.get('mistake', 0)} hata, "
        f"{counts.get('inaccuracy', 0)} yanlışlık · "
        f"kitap derinliği {stats.book_depth} hamle"
    )

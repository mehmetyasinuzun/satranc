"""Kendi oyunlarindan taktik bulmacasi uretimi.

Hazir bulmaca veritabanlarindan farki: bu bulmacalar **kullanicinin kendi
hatalarindan** cikar, yani tam olarak zayif oldugu motifleri calistirir.

Iki tip:

* ``missed``  - Mavi Takim: kacirdigin kazanc. Pozisyon hamle oncesi, cozen
                taraf sensin.
* ``allowed`` - Kirmizi Takim: izin verdigin taktik. Pozisyon kotu hamleden
                *sonrasi*, cozen taraf **rakip**. "Bu hamleden sonra rakip ne
                buluyor?" Tehdit ongorusunu dogrudan calistirir.

Dogrulama (oyunun analizinden bir kademe derin):

1. Kok pozisyonda cozum tek ve net olmali (ikinci en iyiden ``min_gap`` iyi).
2. Cozum kazandirmali ya da kurtarmali; zaten kaybedilen pozisyondan "kazanc"
   bulmacasi cikmaz.
3. Cozum **cok hamleli** olabilir: cozenin her sonraki hamlesi de ayri ayri
   tek-dogru sinamasindan gecerse cizgi uzar (en fazla ``max_solution_plies``).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Optional, Sequence

import chess

from core import config, tactics
from core.engine import (
    EnginePool,
    PositionEval,
    cp_for,
    cp_to_wp,
    deeper,
    get_profile,
    interactive_pool,
    shared_pool,
)
from core.skills import MOTIF_TO_DIMENSION
from core.turkish import decimal
from core.tactics import MOTIF_LABELS
from profiling.db import Database


def _cfg(key: str, default: float) -> float:
    return float(config.get(f"puzzles.{key}") or default)


MIN_GAP = _cfg("min_gap", 12.0)
MIN_SWING = _cfg("min_swing", 15.0)
ALTERNATIVE_TOLERANCE = _cfg("alternative_tolerance", 5.0)
MAX_SOLUTION_PLIES = int(_cfg("max_solution_plies", 7))

TYPE_LABELS = {
    "missed": "Mavi Takım · Kaçırdığın kazanç",
    "allowed": "Kırmızı Takım · İzin verdiğin taktik",
}
PROMPTS = {
    "missed": "Bu pozisyonda kazançlı bir devam vardı. Bul.",
    "allowed": "Sıra düşmanda. Senin aleyhine ne buluyor?",
}


@dataclass(slots=True)
class PuzzleCandidate:
    fen: str
    kind: str
    game_id: int
    ply: int
    played_uci: Optional[str]
    played_san: Optional[str]
    source_skills: list[str]
    source_theme: Optional[str]
    source_profile: str = "scan"
    solution_uci: list[str] = field(default_factory=list)
    solution_san: list[str] = field(default_factory=list)
    theme: str = "material_win"
    gap: float = 0.0
    wp_solution: float = 0.0
    pieces: int = 32

    @property
    def difficulty(self) -> int:
        board = chess.Board(self.fen)
        first = chess.Move.from_uci(self.solution_uci[0])
        score = 1.0
        solver_moves = (len(self.solution_uci) + 1) // 2
        score += (solver_moves - 1) * 0.9                 # uzun cizgi
        if not board.is_capture(first) and not board.gives_check(first):
            score += 1.2                                    # sessiz ilk hamle
        if self.gap < 25:
            score += 0.7                                    # alternatif yakin
        if self.pieces >= 24:
            score += 0.5
        if self.theme in ("mate", "hanging_piece"):
            score -= 0.5
        return max(1, min(5, round(score)))


# ---------------------------------------------------------------------------
# Aday toplama
# ---------------------------------------------------------------------------


def collect_candidates(db: Database, player_id: int, last_games: Optional[int] = 40,
                       skills: Optional[set[str]] = None) -> list[PuzzleCandidate]:
    # Yardimli (geri alinmis) oyunlardaki hatalar da bulmaca olur; ipucu alinan hamleler olmaz.
    moves = db.user_moves(player_id, last_games=last_games, include_assisted=True)
    moves = [m for m in moves if not m.get("hinted")]
    moves = [m for m in moves if m.get("puzzle_candidate") and m.get("best_uci")]
    moves.sort(key=lambda m: -(m.get("wp_loss") or 0.0))
    rejected = {
        (r["game_id"], r["ply"], r["origin"])
        for r in db.query("SELECT game_id, ply, origin FROM puzzle_rejects WHERE player_id=?",
                          (player_id,))
    }
    out: list[PuzzleCandidate] = []
    for move in moves:
        cause = move.get("cause") or {}
        kind = cause.get("kind")
        game_id, ply = int(move["game_id"]), int(move["ply"])
        tags = list(move.get("skills") or [])
        missed = kind in ("missed", "both", "mate_missed")
        allowed = kind in ("allowed", "both", "mate_allowed")
        if missed and (game_id, ply, "missed") not in rejected \
                and not db.puzzle_exists_for(player_id, game_id, ply, "missed"):
            theme = (move.get("motifs_missed") or [{}])[0].get("key") or (
                "mate" if kind == "mate_missed" else None)
            out.append(PuzzleCandidate(
                fen=move["fen_before"], kind="missed", game_id=game_id, ply=ply,
                played_uci=move.get("uci"), played_san=move.get("san"),
                source_skills=tags, source_theme=theme,
                source_profile=str(move.get("game_profile") or "scan"),
            ))
        if allowed and (game_id, ply, "allowed") not in rejected \
                and not db.puzzle_exists_for(player_id, game_id, ply, "allowed"):
            theme = (move.get("motifs_allowed") or [{}])[0].get("key") or (
                "mate" if kind == "mate_allowed" else None)
            out.append(PuzzleCandidate(
                fen=move["fen_after"], kind="allowed", game_id=game_id, ply=ply,
                played_uci=move.get("uci"), played_san=move.get("san"),
                source_skills=tags, source_theme=theme,
            ))
    if skills:
        out = [c for c in out if set(c.source_skills) & skills
               or _skill_for(c.source_theme or "", c.kind) in skills]
    return out


def _skill_for(theme: str, kind: str) -> str:
    dim = MOTIF_TO_DIMENSION.get(theme, "tactics_defense")
    if kind == "missed" and dim == "tactics_defense":
        return "tactics_offense"
    return dim


# ---------------------------------------------------------------------------
# Dogrulama
# ---------------------------------------------------------------------------


def _unique(evaluation: PositionEval) -> tuple[bool, float]:
    """Kok hamle tek ve net mi?"""
    if not evaluation.lines:
        return False, 0.0
    if len(evaluation.lines) < 2:
        return True, 100.0
    return evaluation.gap() >= MIN_GAP, evaluation.gap()


def verify(candidate: PuzzleCandidate, pool: Optional[EnginePool] = None,
           profile: str = "standard") -> Optional[PuzzleCandidate]:
    pool = pool or shared_pool()
    prof = get_profile(profile)
    if prof.multipv < 2:
        prof = get_profile("standard")
    board = chess.Board(candidate.fen)
    if board.is_game_over(claim_draw=False):
        return None
    solver = board.turn
    root = pool.evaluate(board, prof, multipv=3)
    ok, gap = _unique(root)
    if not ok or root.best_move is None:
        return None
    wp_best = cp_to_wp(cp_for(root.cp_white, solver))
    wp_second = cp_to_wp(cp_for(root.lines[1].cp_white, solver)) if len(root.lines) > 1 else 0.0
    # Kazandirmali ya da kurtarmali; aksi halde "en iyi hamle" bulmaca degildir.
    if wp_best < 40.0 or (wp_best - wp_second < MIN_SWING and wp_best < 85.0):
        return None

    solution: list[chess.Move] = [root.best_move]
    pv = list(root.best.pv)
    probe = board.copy(stack=False)
    probe.push(root.best_move)
    # Cozenin sonraki hamleleri de tek-dogru oldugu surece cizgiyi uzat.
    while len(solution) + 2 <= MAX_SOLUTION_PLIES and not probe.is_game_over():
        index = len(solution)
        if index >= len(pv) or not probe.is_legal(pv[index]):
            break
        reply = pv[index]
        probe.push(reply)
        if probe.is_game_over():
            probe.pop()
            break
        step = pool.evaluate(probe, prof, multipv=2)
        unique, _ = _unique(step)
        if not unique or step.best_move is None:
            probe.pop()
            break
        # Materyal kazanildi ve devam sessizse cizgiyi kapat.
        if not (probe.is_capture(step.best_move) or probe.gives_check(step.best_move)) \
                and len(solution) >= 3:
            probe.pop()
            break
        solution.extend([reply, step.best_move])
        pv = [*solution, *list(step.best.pv)[1:]]
        probe.push(step.best_move)

    san: list[str] = []
    walker = board.copy(stack=False)
    for move in solution:
        san.append(walker.san(move))
        walker.push(move)

    motifs = [m for m in tactics.describe_move(board, solution[0]) if m.is_tactical]
    if root.lines and root.best.mate is not None and root.best.mate * (1 if solver else -1) > 0:
        theme = "mate"
    elif motifs:
        theme = motifs[0].key
    else:
        theme = candidate.source_theme or "material_win"

    candidate.solution_uci = [m.uci() for m in solution]
    candidate.solution_san = san
    candidate.theme = theme
    candidate.gap = gap
    candidate.wp_solution = wp_best
    candidate.pieces = len(board.piece_map())
    return candidate


# ---------------------------------------------------------------------------
# Uretim
# ---------------------------------------------------------------------------


def generate(db: Database, player_id: int, pool: Optional[EnginePool] = None,
             last_games: Optional[int] = 40, limit: int = 30, profile: str = "standard",
             skills: Optional[Sequence[str]] = None,
             progress: Optional[Callable[[int, int, str], None]] = None,
             stop: Optional[Any] = None) -> dict[str, Any]:
    pool = pool or shared_pool()
    wanted = set(skills) if skills else None
    candidates = collect_candidates(db, player_id, last_games=last_games, skills=wanted)
    added = checked = rejected = duplicates = 0
    by_skill: dict[str, int] = {}
    total = min(len(candidates), limit * 3)
    for index, candidate in enumerate(candidates[:total], start=1):
        if added >= limit or (stop is not None and stop.is_set()):
            break
        if progress:
            progress(index, total, f"{candidate.kind} · oyun #{candidate.game_id}")
        checked += 1
        target = deeper(get_profile(profile)).name if profile == "scan" else profile
        verified = verify(candidate, pool=pool, profile=target)
        if verified is None:
            rejected += 1
            db.execute("INSERT OR IGNORE INTO puzzle_rejects(player_id, game_id, ply, origin) "
                       "VALUES (?,?,?,?)", (player_id, candidate.game_id, candidate.ply, candidate.kind))
            continue
        skill = _skill_for(verified.theme, verified.kind)
        all_skills = sorted({skill, *verified.source_skills})
        puzzle_id = db.add_puzzle(
            player_id,
            game_id=verified.game_id, ply=verified.ply, fen=verified.fen,
            side_to_move="white" if chess.Board(verified.fen).turn == chess.WHITE else "black",
            solution_uci=verified.solution_uci[0], solution_san=verified.solution_san[0],
            solution_line=verified.solution_san, solution_line_uci=verified.solution_uci,
            theme=verified.theme, theme_label=MOTIF_LABELS.get(verified.theme, verified.theme),
            skill=skill, skills=",".join(all_skills), difficulty=verified.difficulty,
            played_uci=verified.played_uci, played_san=verified.played_san,
            cp_swing=int(verified.gap), origin=verified.kind,
        )
        if puzzle_id is None:
            duplicates += 1
            continue
        added += 1
        by_skill[skill] = by_skill.get(skill, 0) + 1
    return {"candidates": len(candidates), "checked": checked, "added": added,
            "rejected": rejected, "duplicates": duplicates, "by_skill": by_skill}


# ---------------------------------------------------------------------------
# Cozum kontrolu (cok hamleli)
# ---------------------------------------------------------------------------


def _line(puzzle: dict[str, Any]) -> list[str]:
    line = puzzle.get("solution_line_uci") or []
    return list(line) if line else [puzzle["solution_uci"]]


def position_at(puzzle: dict[str, Any], step: int) -> chess.Board:
    """``step``. cozen hamlesinden onceki pozisyon (0 = baslangic)."""
    board = chess.Board(puzzle["fen"])
    for uci in _line(puzzle)[: step * 2]:
        board.push(chess.Move.from_uci(uci))
    return board


def check_move(puzzle: dict[str, Any], uci: str, step: int = 0,
               pool: Optional[EnginePool] = None) -> dict[str, Any]:
    """Cozenin ``step``. hamlesini degerlendirir.

    Donus: ``correct``, ``done`` (bulmaca bitti mi), ``reply`` (rakibin otomatik
    cevabi), ``next_step``. Beklenenden farkli ama esdeger bir hamle kabul edilir
    ve bulmacayi dogru olarak bitirir (cizgi ayristigi icin).
    """
    pool = pool or interactive_pool()
    line = _line(puzzle)
    board = position_at(puzzle, step)
    try:
        played = chess.Move.from_uci(uci)
    except ValueError:
        return {"correct": False, "done": True, "reason": "invalid", "message": "Geçersiz hamle."}
    if played not in board.legal_moves and played.promotion is None:
        queen = chess.Move(played.from_square, played.to_square, chess.QUEEN)
        if queen in board.legal_moves:
            played = queen
    if played not in board.legal_moves:
        return {"correct": False, "done": True, "reason": "illegal",
                "message": "Bu hamle bu pozisyonda yasal değil."}
    expected_uci = line[step * 2] if step * 2 < len(line) else None
    played_san = board.san(played)
    if expected_uci == played.uci():
        # Cizgi daima cozen hamlesiyle biter: [c0, r0, c1, r1, c2].
        reply_index = step * 2 + 1
        done = reply_index >= len(line)
        reply = None if done else line[reply_index]
        reply_san = None
        if reply is not None:
            after = board.copy(stack=False)
            after.push(played)
            reply_san = after.san(chess.Move.from_uci(reply))
        return {"correct": True, "done": done, "reason": "exact", "played_san": played_san,
                "reply": reply, "reply_san": reply_san, "next_step": step + 1,
                "message": f"Doğru — {played_san}. Bulmaca çözüldü." if done else
                           f"Doğru — {played_san}. Devam et."}

    # Esdeger alternatif mi? Tek aramada iki hamleyi karsilastir.
    candidates = [played] + ([chess.Move.from_uci(expected_uci)] if expected_uci else [])
    evaluation = pool.evaluate(board, "standard", multipv=len(candidates), root_moves=candidates)
    turn = board.turn
    values = {line_.move: cp_to_wp(cp_for(line_.cp_white, turn)) for line_ in evaluation.lines if line_.move}
    best_wp = max(values.values()) if values else 0.0
    played_wp = values.get(played, 0.0)
    loss = best_wp - played_wp
    if loss <= ALTERNATIVE_TOLERANCE and best_wp >= 55.0:
        return {"correct": True, "done": True, "reason": "alternative", "played_san": played_san,
                "loss": round(loss, 1),
                "message": f"{played_san} hamlesi de kazanıyor — beklenen {puzzle.get('solution_san')} "
                           f"ama bu hamle de kazancı koruyor (kazanma şansında %{decimal(loss, 1)} fark)."}
    expected_san = None
    if expected_uci:
        expected_san = board.san(chess.Move.from_uci(expected_uci))
    return {"correct": False, "done": True, "reason": "worse", "played_san": played_san,
            "loss": round(loss, 1), "expected_san": expected_san,
            "message": f"{played_san} çözüm değil: kazanma şansını %{loss:.0f} düşürüyor. "
                       f"Doğrusu {expected_san}."}


# Geriye donuk uyumluluk
def check_answer(puzzle: dict[str, Any], uci: str, pool: Optional[EnginePool] = None) -> dict[str, Any]:
    result = check_move(puzzle, uci, 0, pool)
    result["line"] = puzzle.get("solution_line") or []
    return result


def hint(puzzle: dict[str, Any], step: int, tier: int) -> dict[str, Any]:
    """Kademeli ipucu: 1 = motif, 2 = hangi tas, 3 = hamle."""
    board = position_at(puzzle, step)
    line = _line(puzzle)
    expected = chess.Move.from_uci(line[step * 2]) if step * 2 < len(line) else None
    out: dict[str, Any] = {"tier": tier, "theme_label": puzzle.get("theme_label")}
    if tier >= 2 and expected is not None:
        out["from_square"] = chess.square_name(expected.from_square)
        piece = board.piece_at(expected.from_square)
        from core.turkish import piece as piece_name
        out["piece"] = piece_name(piece.piece_type) if piece else None
    if tier >= 3 and expected is not None:
        out["uci"] = expected.uci()
        out["san"] = board.san(expected)
    return out


def to_api(puzzle: dict[str, Any], reveal: bool = False) -> dict[str, Any]:
    board = chess.Board(puzzle["fen"])
    line = _line(puzzle)
    kind = str(puzzle.get("origin"))
    data = {
        "id": puzzle["id"],
        "fen": puzzle["fen"],
        "side_to_move": "white" if board.turn == chess.WHITE else "black",
        "theme": puzzle.get("theme"),
        "theme_label": puzzle.get("theme_label"),
        "skill": puzzle.get("skill"),
        "skills": (puzzle.get("skills") or "").split(",") if puzzle.get("skills") else [],
        "difficulty": puzzle.get("difficulty"),
        "kind": kind,
        "team": "red" if kind == "allowed" else "blue",
        "kind_label": TYPE_LABELS.get(kind, ""),
        "prompt": PROMPTS.get(kind, "En iyi hamleyi bul."),
        "solver_moves": (len(line) + 1) // 2,
        "reps": puzzle.get("reps"),
        "lapses": puzzle.get("lapses"),
        "times_shown": puzzle.get("times_shown"),
        "times_solved": puzzle.get("times_solved"),
        "due_at": puzzle.get("due_at"),
    }
    if reveal:
        data.update({
            "game_id": puzzle.get("game_id"), "ply": puzzle.get("ply"),
            "played_san": puzzle.get("played_san"), "solution_uci": line[0],
            "solution_san": puzzle.get("solution_san"),
            "solution_line": puzzle.get("solution_line") or [],
            "solution_line_uci": line,
        })
    return data

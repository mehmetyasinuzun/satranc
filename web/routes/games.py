"""Oyun arsivi, oyun detayi, PGN disa aktarma ve "hatalarindan ogren" akisi."""

from __future__ import annotations

import threading
from typing import Any, Optional

import chess
import chess.pgn
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from core import analyzer
from core.tactics import MOTIF_LABELS
from core.engine import cp_for, cp_to_wp, format_cp, interactive_pool
from ingest import pipeline
from training import puzzles as puzzles_mod
from web.deps import db, player_id
from web.presenters import enrich_move, game_row

router = APIRouter(prefix="/api/games", tags=["games"])

#: PGN NAG kodlari (siniflar icin).
_NAG = {"brilliant": 3, "great": 1, "inaccuracy": 6, "mistake": 2, "blunder": 4}


class ReviewAnswer(BaseModel):
    uci: str


@router.get("")
def list_games(
    pid: int = Depends(player_id),
    limit: int = Query(default=40, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    color: Optional[str] = Query(default=None, pattern="^(white|black)$"),
    source: Optional[str] = None,
    opening_family: Optional[str] = None,
    speed: Optional[str] = None,
    result: Optional[str] = Query(default=None, pattern="^(win|loss|draw)$"),
    search: Optional[str] = None,
    ids: Optional[str] = None,
) -> dict[str, Any]:
    database = db()
    filters = {"color": color, "source": source, "opening_family": opening_family,
               "speed": speed, "result": result, "search": search,
               "ids": [int(i) for i in ids.split(",") if i.strip().isdigit() and len(i.strip()) < 19] if ids else None}
    rows = database.list_games(pid, limit=limit, offset=offset, **filters)
    return {"total": database.count_games(pid, **filters),
            "all": database.count_games(pid),
            "games": [game_row(r) for r in rows]}


def _get_game(pid: int, game_id: int):
    row = db().get_game(game_id, pid)
    if row is None:
        raise HTTPException(404, "Oyun bulunamadı.")
    return row


@router.get("/{game_id}")
def get_game(game_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    row = _get_game(pid, game_id)
    moves = [enrich_move(m) for m in database.get_game_moves(game_id)]
    _mark_gambits(moves)
    user_moves = [m for m in moves if m["is_user"]]
    classes: dict[str, int] = {}
    for m in user_moves:
        classes[m["class"]] = classes.get(m["class"], 0) + 1
    turning = sorted(
        [m for m in user_moves if (m["wp_loss"] or 0) >= 12 or m.get("mate_before")
         and (m.get("cause") or {}).get("kind") == "mate_missed"],
        key=lambda m: -(m["wp_loss"] or 0))[:5]
    neighbours = database.query(
        "SELECT id FROM games WHERE player_id=? ORDER BY COALESCE(played_at, analyzed_at) DESC, id DESC",
        (pid,))
    ids = [int(r["id"]) for r in neighbours]
    index = ids.index(game_id) if game_id in ids else -1
    game = game_row(row)
    game["result_label"] = analyzer.RESULT_LABELS.get(row["result"], row["result"])
    return {
        "game": game,
        "pgn": row["pgn"],
        "moves": moves,
        "start_fen": row["start_fen"] or chess.STARTING_FEN,
        "eval_curve": ([moves[0]["cp_before"]] if moves else []) + [m["cp_after"] for m in moves],
        "summary": {
            "accuracy": game.get("accuracy"),
            "acpl": game.get("acpl"),
            "user_color": row["user_color"],
            "classes": classes,
            "turning_points": [m["ply"] for m in turning],
            "biggest": turning[0]["ply"] if turning else None,
        },
        "neighbours": {
            "newer": ids[index - 1] if index > 0 else None,
            "older": ids[index + 1] if 0 <= index < len(ids) - 1 else None,
        },
    }


@router.get("/{game_id}/intel")
def game_intel(game_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Tek oyunun operasyon raporu (istihbarat diliyle)."""
    from profiling import intel as intel_mod

    row = _get_game(pid, game_id)
    game = dict(row)
    moves = []
    for m in db().get_game_moves(game_id):
        m = dict(m)
        m.update({"user_score": game.get("user_score"), "book_exit_ply": game.get("book_exit_ply"),
                  "game_date": game.get("played_at") or game.get("analyzed_at"), "opp_elo": game.get("opp_elo"),
                  "user_elo": game.get("user_elo"), "base_sec": game.get("base_sec")})
        moves.append(m)
    return intel_mod.game_report(moves)


def _mark_gambits(moves: list[dict[str, Any]]) -> None:
    """Her hamleye gambit farkindaligi ekler (motorsuz: kayitli degerlendirme kullanilir)."""
    from core import gambit

    by_ply = {m["ply"]: m for m in moves}
    for m in moves:
        try:
            board = chess.Board(m["fen_before"])
            move = chess.Move.from_uci(m["uci"])
            report = gambit.judge(board, move, wp_after=m.get("wp_after"))
        except (ValueError, KeyError):
            report = None
        if report:
            reply = by_ply.get(m["ply"] + 1)
            report["accepted"] = bool(reply and reply.get("uci", "")[2:4] == report["square"])
            m["gambit"] = report


@router.get("/{game_id}/matrix")
def game_matrix(game_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Tek oyunun teknik matrisi (evre x teknik, iki tarafli)."""
    from profiling import matrix

    _get_game(pid, game_id)
    return matrix.for_game(db().user_moves(pid, include_opponent=True, include_assisted=True, game_id=game_id))


@router.delete("/{game_id}")
def delete_game(game_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    if not db().delete_game(game_id, pid):
        raise HTTPException(404, "Oyun bulunamadı.")
    return {"ok": True}


@router.post("/{game_id}/reanalyze")
def reanalyze(game_id: int, profile: str = Query(default="deep", pattern="^(scan|standard|deep)$"),
              pid: int = Depends(player_id)) -> dict[str, Any]:
    row = _get_game(pid, game_id)
    manager = pipeline.job_manager()
    existing = manager.find_active(pid, "reanalyze", key=str(game_id))
    if existing is not None:
        return {"job": existing.to_dict()}
    job = manager.create(pid, "reanalyze", f"Derin analiz · #{game_id}", source=str(game_id))
    plies = int(row["ply_count"] or 0) + 1

    def work(j: pipeline.Job) -> dict[str, Any]:
        j.message = f"{plies} pozisyon {profile} derinliğinde analiz ediliyor…"
        new_id = pipeline.reanalyze_game(db(), game_id, pid, profile=profile, stop=j.stop,
                                         progress=lambda c, t: j.report(c, t, "pozisyon"))
        if new_id is None:
            raise RuntimeError("Oyun yeniden analiz edilemedi (PGN eksik olabilir).")
        return {"game_id": new_id, "message": "Derin analiz tamamlandı."}

    manager.run(job, work, serial_key=f"reanalyze:{game_id}")
    return {"job": job.to_dict()}


@router.get("/{game_id}/pgn", response_class=PlainTextResponse)
def export_pgn(game_id: int, annotated: bool = True, pid: int = Depends(player_id)) -> str:
    row = _get_game(pid, game_id)
    games = analyzer.read_games(row["pgn"] or "", limit=1)
    if not games:
        raise HTTPException(400, "PGN yok.")
    game = games[0]
    if annotated:
        moves = {m["ply"]: enrich_move(m) for m in db().get_game_moves(game_id)}
        node = game
        ply = game.board().ply()   # ozel konumdan baslayan oyunlarda DB ply'i mutlaktir
        while node.variations:
            node = node.variations[0]
            ply += 1
            move = moves.get(ply)
            if not move:
                continue
            nag = _NAG.get(move["class"])
            if nag:
                node.nags.add(nag)
            parts = [f"[%eval {format_cp(move['cp_after']).replace(chr(8722), '-')}]"]
            if move["is_error"] or move["class"] in ("brilliant", "great"):
                parts.append(move["comment"])
            node.comment = " ".join(p for p in [node.comment, *parts] if p)
        game.headers["Annotator"] = "Satranç Analizi (Stockfish)"
    exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
    return game.accept(exporter)


@router.get("/{game_id}/review")
def review_exercises(game_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Kullanicinin donum noktalari, 'dogrusunu bul' egzersizi olarak."""
    _get_game(pid, game_id)
    moves = [enrich_move(m) for m in db().get_game_moves(game_id) if m["is_user"]]
    picks = [m for m in moves if m["class"] in ("mistake", "blunder")
             or (m.get("cause") or {}).get("kind") == "mate_missed"]
    picks.sort(key=lambda m: m["ply"])
    return {"exercises": [{
        "ply": m["ply"], "fen": m["fen_before"], "label": m["label"], "class": m["class"],
        "side_to_move": m["color"], "wp_loss": m["wp_loss"], "played_san": m["san"],
        "played_uci": m["uci"],
    } for m in picks]}


@router.post("/{game_id}/review/{ply}")
def answer_exercise(game_id: int, ply: int, payload: ReviewAnswer,
                    pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    _get_game(pid, game_id)
    move = next((m for m in database.get_game_moves(game_id) if m["ply"] == ply and m["is_user"]), None)
    if move is None:
        raise HTTPException(404, "Bu hamle bulunamadı.")
    board = chess.Board(move["fen_before"])
    try:
        played = chess.Move.from_uci(payload.uci)
    except ValueError:
        raise HTTPException(400, "Geçersiz hamle.")
    if played not in board.legal_moves:
        queen = chess.Move(played.from_square, played.to_square, chess.QUEEN)
        if queen in board.legal_moves:
            played = queen
        else:
            raise HTTPException(400, "Bu hamle yasal değil.")
    if not move.get("best_uci"):
        raise HTTPException(400, "Bu hamle için motor önerisi kaydı yok.")
    best = chess.Move.from_uci(move["best_uci"])
    roots = list({played, best})
    evaluation = interactive_pool().evaluate(board, "standard", multipv=len(roots), root_moves=roots)
    values = {l.move: cp_to_wp(cp_for(l.cp_white, board.turn)) for l in evaluation.lines if l.move}
    best_wp = max(values.values()) if values else 0.0
    loss = best_wp - values.get(played, 0.0)
    correct = played == best or loss <= 5.0
    already = database.puzzle_exists_for(pid, game_id, ply, "missed")
    if not correct and not already:
        # Basarisiz egzersiz bulmaca kuyruguna girer (arka planda dogrulanir).
        def enroll() -> None:
            candidate = puzzles_mod.PuzzleCandidate(
                fen=move["fen_before"], kind="missed", game_id=game_id, ply=ply,
                played_uci=move["uci"], played_san=move["san"],
                source_skills=list(move.get("skills") or []),
                source_theme=((move.get("motifs_missed") or [{}])[0]).get("key"))
            verified = puzzles_mod.verify(candidate, profile="standard")
            if verified is not None:
                database.add_puzzle(
                    pid, game_id=game_id, ply=ply, fen=verified.fen,
                    side_to_move=move["color"], solution_uci=verified.solution_uci[0],
                    solution_san=verified.solution_san[0], solution_line=verified.solution_san,
                    solution_line_uci=verified.solution_uci, theme=verified.theme,
                    theme_label=MOTIF_LABELS.get(verified.theme, verified.theme),
                    skill=(move.get("skills") or ["tactics_offense"])[0],
                    skills=",".join(move.get("skills") or []), difficulty=verified.difficulty,
                    played_uci=move["uci"], played_san=move["san"], cp_swing=int(verified.gap),
                    origin="missed")
        threading.Thread(target=enroll, daemon=True).start()
    return {
        "correct": correct,
        "played_san": board.san(played),
        "best_san": move["best_san"],
        "best_uci": move["best_uci"],
        "best_line": move.get("best_line") or [],
        "loss": round(loss, 1),
        "comment": move["comment"],
        "message": ("Doğru — oyunda bunu bulamamıştın." if played == best else
                    f"{board.san(played)} hamlesi de iyi — motorun ilk tercihi {move['best_san']}." if correct else
                    f"{board.san(played)} yetmiyor (kazanma şansında %{loss:.0f} kayıp). Doğrusu {move['best_san']}. "
                    f"Bu pozisyon doğrulanırsa bulmaca kuyruğuna eklenecek."),
    }

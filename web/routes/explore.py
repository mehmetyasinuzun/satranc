"""Kesif: pozisyon analizi, hamle uygulama ve istihbarat katmanlari."""

from __future__ import annotations

from typing import Any

import chess
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core import analyzer, features, opening_tree, openings, strategy, tablebase, tactics
from core.engine import cp_to_wp, format_cp, interactive_pool
from web.presenters import board_state

router = APIRouter(prefix="/api/analyze", tags=["explore"])


class PositionRequest(BaseModel):
    fen: str = Field(max_length=120)
    profile: str = Field(default="standard", pattern="^(scan|standard|deep)$")
    multipv: int = Field(default=3, ge=1, le=5)


class PlanRequest(BaseModel):
    fen: str = Field(max_length=120)
    color: str | None = Field(default=None, pattern="^(white|black)$")
    engine: bool = True


class ApplyRequest(PositionRequest):
    uci: str


class OpeningTreeRequest(BaseModel):
    """Harekat oncesi brifing: ``fen`` (yoksa baslangic) ve uzerine oynanacak ``moves`` (UCI)."""
    fen: str | None = Field(default=None, max_length=120)
    moves: list[str] = Field(default_factory=list, max_length=60)
    depth: int = Field(default=2, ge=1, le=4)
    limit: int = Field(default=6, ge=1, le=12)


def _board(fen: str) -> chess.Board:
    try:
        board = chess.Board(fen)
    except ValueError:
        raise HTTPException(400, "Geçersiz FEN.")
    if not board.is_valid():
        raise HTTPException(400, "Bu pozisyon kurallara aykırı (şah sayısı, şahta olan taraf vb.).")
    return board


def payload(board: chess.Board, profile: str, multipv: int = 3,
            last_move: chess.Move | None = None) -> dict[str, Any]:
    evaluation = interactive_pool().evaluate(board, profile, multipv=multipv)
    fs = features.extract(board)
    lines = []
    for line in evaluation.lines:
        if line.move is None:
            continue
        lines.append({
            "rank": line.rank, "uci": line.move.uci(), "san": board.san(line.move),
            "eval": format_cp(line.cp_white), "cp": line.cp_white,
            "wp": round(cp_to_wp(line.cp_white if board.turn == chess.WHITE else -line.cp_white), 1),
            "line": line.pv_san(board, 8), "line_uci": line.pv_uci(8), "depth": line.depth,
            "motifs": [m.to_dict() for m in tactics.describe_move(board, line.move) if m.is_tactical],
        })
    entry = openings.book().lookup(board)
    own, opp = ((fs.king_white, fs.king_black) if board.turn == chess.WHITE
                else (fs.king_black, fs.king_white))

    def pawns(ps: Any) -> dict[str, int]:
        return {"isolated": len(ps.isolated), "doubled": len(ps.doubled), "backward": len(ps.backward),
                "passed": len(ps.passed), "islands": ps.islands}

    return {
        "board": board_state(board, last_move, with_intel=True),
        "eval": format_cp(evaluation.cp_white), "cp": evaluation.cp_white,
        "wp_white": round(cp_to_wp(evaluation.cp_white), 1),
        "wp": round(evaluation.wp_pov(board.turn), 1),
        "depth": evaluation.depth, "lines": lines,
        "opening": entry.to_dict() if entry else None,
        "tablebase": tablebase.summary(board),
        "book_continuations": [{"san": c.san, "uci": c.uci, "name": c.name, "popularity": c.popularity}
                               for c in openings.book().continuations(board)[:8]],
        "features": {
            "phase": fs.phase, "phase_label": analyzer.PHASE_LABELS.get(fs.phase, fs.phase),
            "material_diff": fs.material_diff,
            "center": [fs.center_white, fs.center_black], "space": [fs.space_white, fs.space_black],
            "mobility": [fs.mobility_white, fs.mobility_black],
            "developed": [fs.developed_white, fs.developed_black],
            "king_safety": [round(fs.king_white.score, 1), round(fs.king_black.score, 1)],
            "king_attackers": [fs.king_white.attacker_count, fs.king_black.attacker_count],
            "king_safety_own": round(own.score, 1), "king_safety_opp": round(opp.score, 1),
            "pawns_white": pawns(fs.pawns_white), "pawns_black": pawns(fs.pawns_black),
            "bishop_pair": [fs.bishop_pair_white, fs.bishop_pair_black],
        },
    }


@router.post("/position")
def analyze_position(req: PositionRequest) -> dict[str, Any]:
    return payload(_board(req.fen), req.profile, req.multipv)


@router.post("/apply")
def analyze_apply(req: ApplyRequest) -> dict[str, Any]:
    board = _board(req.fen)
    try:
        move = chess.Move.from_uci(req.uci)
    except ValueError:
        raise HTTPException(400, "Geçersiz hamle biçimi.")
    if move not in board.legal_moves and move.promotion is None:
        queen = chess.Move(move.from_square, move.to_square, chess.QUEEN)
        if queen in board.legal_moves:
            move = queen
    if move not in board.legal_moves:
        raise HTTPException(400, "Bu hamle yasal değil.")
    san = board.san(move)
    board.push(move)
    data = payload(board, req.profile, req.multipv, last_move=move)
    data.update({"san": san, "applied_uci": move.uci(), "fen": board.fen()})
    return data


@router.post("/plan")
def plan(req: PlanRequest) -> dict[str, Any]:
    """Harekat planlayici: hamle onermez; saldiri eksenleri, hedefler ve manevralar."""
    board = _board(req.fen)
    us = board.turn if req.color is None else (chess.WHITE if req.color == "white" else chess.BLACK)
    return strategy.build(board, us, pool=interactive_pool() if req.engine else None)


@router.post("/opening-tree")
def opening_tree_overview(req: OpeningTreeRequest) -> dict[str, Any]:
    """Motorsuz acilis agaci ve bu konumdan ulasilan gambitler."""
    board = _board(req.fen) if req.fen else chess.Board()
    for index, uci in enumerate(req.moves, start=1):
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            raise HTTPException(400, f"{index}. hamle okunamadı: {uci}")
        if move not in board.legal_moves:
            raise HTTPException(400, f"{index}. hamle bu konumda yasal değil: {uci}")
        board.push(move)
    return opening_tree.overview(board, depth=req.depth, limit=req.limit)


@router.post("/legal")
def legal(req: PositionRequest) -> dict[str, Any]:
    """Motorsuz: yalnizca tahta durumu ve istihbarat (hizli)."""
    return {"board": board_state(_board(req.fen), with_intel=True)}

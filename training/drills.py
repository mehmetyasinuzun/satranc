"""Tahta gorevleri: her sahnenin dersi, tek bir satranc konumunda (``learn/drills.json``).

Cozum istemciye gitmez. Istemci oynadigi hamleleri gonderir; sunucu konumu bastan kurup denetler.
Kabul edilen hamleler Stockfish ile onceden hesaplandi; ``tests/test_practice.py`` yasalligi dogrular.
"""

from __future__ import annotations

import json
import os
from functools import lru_cache
from typing import Any, Optional

import chess

from training.academy import ROOT


@lru_cache(maxsize=1)
def _index() -> dict[str, dict[str, Any]]:
    with open(os.path.join(ROOT, "drills.json"), encoding="utf-8") as fh:
        return {d["key"]: d for d in json.load(fh)["drills"]}


def keys() -> tuple[str, ...]:
    return tuple(_index())


def get(key: str) -> Optional[dict[str, Any]]:
    return _index().get(key)


def legal(board: chess.Board) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for move in board.legal_moves:
        targets = out.setdefault(chess.square_name(move.from_square), [])
        to = chess.square_name(move.to_square)
        if to not in targets:
            targets.append(to)
    return out


def _position(board: chess.Board, last: Optional[str] = None) -> dict[str, Any]:
    return {"fen": board.fen(), "legal": legal(board),
            "last": {"from": last[:2], "to": last[2:4]} if last else None}


def public(key: str) -> dict[str, Any]:
    drill = _index()[key]
    board = chess.Board(drill["fen"])
    return {"key": key, "title": drill["title"], "goal": drill["goal"], "hint": drill["hint"],
            "side": "white" if board.turn == chess.WHITE else "black", "moves": (len(drill["line"]) + 1) // 2,
            **_position(board, drill.get("last"))}


def _sans(drill: dict[str, Any]) -> list[str]:
    board, out = chess.Board(drill["fen"]), []
    for uci in drill["line"]:
        out.append(board.san(chess.Move.from_uci(uci)))
        board.push_uci(uci)
    return out


def lesson(key: str) -> dict[str, Any]:
    drill = _index()[key]
    return {"board": drill["board"], "cyber": drill["cyber"], "line": drill["line"], "sans": _sans(drill)}


def play(key: str, moves: list[str]) -> dict[str, Any]:
    """Oyuncunun hamleleri (yalniz kendi hamleleri, sirayla) -> ``wrong``, ``next`` ya da ``solved``."""
    drill = _index()[key]
    board = chess.Board(drill["fen"])
    steps = (len(drill["line"]) + 1) // 2
    if not 1 <= len(moves) <= steps:
        raise ValueError("Hamle sayısı geçersiz.")
    last = None
    for i, uci in enumerate(moves):
        try:
            move = chess.Move.from_uci(uci)
        except ValueError as exc:
            raise ValueError("Hamle okunamadı.") from exc
        if move not in board.legal_moves:
            raise ValueError("Bu hamle burada oynanamaz.")
        if uci not in drill["ok"][i]:
            note = drill["trap"].get(uci) if i == 0 else None
            return {"status": "wrong", "san": board.san(move), "trap": bool(note),
                    "note": note or "Bu hamle işi bitirmiyor. Hedefi yeniden oku, sonra zorlayan hamleleri dene.",
                    **_position(board, last)}
        board.push(move)
        last = uci
        if i == steps - 1:
            return {"status": "solved", **_position(board, last), **lesson(key)}
        reply = drill["line"][2 * i + 1]
        board.push_uci(reply)
        last = reply
    return {"status": "next", "reply": last, **_position(board, last)}

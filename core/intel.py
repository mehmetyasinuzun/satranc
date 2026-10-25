"""Tahta istihbarat katmanlari.

Arayuzdeki alti katmanin (kontrol, tehdit, zayif nokta, sah bolgesi, motor,
piyon) verisi. Motor gerektirmez; hepsi python-chess geometrisi ve statik
degis-tokustan gelir. Istemci bunlari yalnizca cizer.
"""

from __future__ import annotations

from typing import Any

import chess

from . import exchange as ex
from .features import _king_ring, pawn_structure
from .turkish import at_square, at_square_acc, piece


def _names(squares) -> list[str]:
    return [chess.square_name(s) for s in squares]


def control(board: chess.Board) -> dict[str, list[int]]:
    """Her kare icin iki tarafin saldiran sayisi (a1..h8 sirasiyla)."""
    white, black = [], []
    for sq in chess.SQUARES:
        white.append(len(board.attackers(chess.WHITE, sq)))
        black.append(len(board.attackers(chess.BLACK, sq)))
    return {"white": white, "black": black}


def threat_list(board: chess.Board, color: chess.Color) -> list[dict[str, Any]]:
    """``color``in kazancli alis tehditleri (sira onda olsaydi)."""
    out = []
    for target, threat in ex.threats(board, color).items():
        out.append({
            "from": chess.square_name(threat.attacker),
            "to": chess.square_name(target),
            "piece": chess.piece_symbol(threat.piece),
            "target": chess.piece_symbol(threat.victim),
            "see": threat.gain,
            "text": f"{at_square(threat.piece, threat.attacker)} {at_square_acc(threat.victim, target)} "
                    f"vuruyor (+{threat.gain // 100})",
        })
    mate = ex.mate_threat(board, color) if board.turn != color else ex.mate_in_one(board)
    if mate is not None:
        out.append({"from": chess.square_name(mate.from_square), "to": chess.square_name(mate.to_square),
                    "piece": "", "target": "k", "see": ex.MATE_GAIN, "mate": True,
                    "text": "mat tehdidi"})
    out.sort(key=lambda t: -t["see"])
    return out


def pins(board: chess.Board) -> list[dict[str, str]]:
    out = []
    for color in (chess.WHITE, chess.BLACK):
        king = board.king(color)
        if king is None:
            continue
        for sq in chess.SquareSet(board.occupied_co[color]):
            if sq == king or not board.is_pinned(color, sq):
                continue
            ray = board.pin(color, sq)
            pinner = next((s for s in ray if board.piece_at(s) and board.piece_at(s).color != color
                           and s != sq), None)
            if pinner is not None:
                out.append({"pinner": chess.square_name(pinner), "pinned": chess.square_name(sq),
                            "king": chess.square_name(king), "color": "white" if color else "black"})
    return out


def king_zones(board: chess.Board) -> dict[str, dict[str, Any]]:
    out = {}
    for color, name in ((chess.WHITE, "white"), (chess.BLACK, "black")):
        king = board.king(color)
        if king is None:
            continue
        ring = _king_ring(king)
        forward = 1 if color == chess.WHITE else -1
        front = []
        for df in (-1, 0, 1):
            f, r = chess.square_file(king) + df, chess.square_rank(king) + 2 * forward
            if 0 <= f <= 7 and 0 <= r <= 7:
                front.append(chess.square(f, r))
        zone = ring + front + [king]
        attackers = set()
        for sq in zone:
            for a in board.attackers(not color, sq):
                p = board.piece_at(a)
                if p and p.piece_type != chess.KING:
                    attackers.add(a)
        out[name] = {"king": chess.square_name(king), "zone": _names(zone),
                     "attackers": _names(attackers)}
    return out


def pawn_layer(board: chess.Board) -> dict[str, dict[str, list[str]]]:
    out = {}
    for color, name in ((chess.WHITE, "white"), (chess.BLACK, "black")):
        ps = pawn_structure(board, color)
        out[name] = {"isolated": _names(ps.isolated), "doubled": _names(ps.doubled),
                     "backward": _names(ps.backward), "passed": _names(ps.passed)}
    return out


def hanging(board: chess.Board) -> dict[str, list[dict[str, Any]]]:
    out = {}
    for color, name in ((chess.WHITE, "white"), (chess.BLACK, "black")):
        out[name] = [{"square": chess.square_name(t.target), "piece": chess.piece_symbol(t.victim),
                      "gain": t.gain} for t in ex.en_prise(board, color)]
    return out


def describe_threats(board: chess.Board, for_color: chess.Color) -> str:
    """Ekran okuyucu icin tehditlerin duz metni."""
    items = threat_list(board, not for_color)[:3]
    if not items:
        return "Belirgin bir tehdit yok."
    return "Tehditler: " + "; ".join(t["text"] for t in items) + "."


def intel(board: chess.Board) -> dict[str, Any]:
    """Tum katmanlar tek pakette."""
    return {
        "control": control(board),
        "threats": {"white": threat_list(board, chess.WHITE), "black": threat_list(board, chess.BLACK)},
        "pins": pins(board),
        "king_zone": king_zones(board),
        "pawns": pawn_layer(board),
        "hanging": hanging(board),
        "summary": {"white": describe_threats(board, chess.WHITE),
                    "black": describe_threats(board, chess.BLACK)},
    }

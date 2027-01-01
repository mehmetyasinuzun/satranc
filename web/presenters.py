"""API cevaplarini kuran yardimcilar (sunum katmani)."""

from __future__ import annotations

import json
from typing import Any, Optional

import chess
from core.openings_tr import tr_opening

from core import intel as intel_mod
from core.annotate import CLASS_META, MoveClass, render_comment
from core.engine import format_cp
from core.skills import dimension_name
from core.turkish import ply_label

#: 64 kod adi: ruzgarlar, yirtici kuslar, taslar, arazi, hava, agaclar,
#: hayvanlar ve eski Turkce yildiz adlari (oyun kimligi mod 64).
CODENAMES = (
    "POYRAZ LODOS KARAYEL KEŞİŞLEME YILDIZ İMBAT MELTEM SAMYELİ "
    "KUZGUN ATMACA DOĞAN ŞAHİN KARTAL TOYGAR BAYKUŞ TURNA "
    "OBSİDYEN KUVARS AKİK ZÜMRÜT FİRUZE KEHRİBAR OPAL GRANİT "
    "BOZKIR YAYLA KANYON BUZUL DELTA VADİ SIRT GEÇİT "
    "ŞİMŞEK SİS KIRAĞI DOLU TİPİ ÇİSE ŞAFAK ALACA "
    "SEDİR ARDIÇ ÇINAR MEŞE ÇAM KAVAK ÜVEZ ITIR "
    "PARS VAŞAK KURT SAMUR KARAKULAK ÇAKAL TİLKİ GEYİK "
    "DEMİRKAZIK ÜLKER ZÜHRE SÜHEYL ÇOLPAN KERVANKIRAN YEDİGEN SAMANYOLU"
).split()


def codename(game_id: int, critical_square: Optional[str]) -> str:
    word = CODENAMES[int(game_id) % 64]
    return f"{word}·{critical_square}" if critical_square else word


def game_outcome(board: chess.Board) -> Optional[chess.Outcome]:
    """Gercekte olusmus sonuc.

    ``outcome(claim_draw=True)`` bir *sonraki* hamlede tekrar olusabilecekse de
    beraberlik der; bu da oyunlari tekrar gerceklesmeden bir hamle once
    bitiriyordu. Burada uc kez tekrar ve 50 hamle kurali yalnizca gerceklestikten
    sonra uygulanir.
    """
    outcome = board.outcome(claim_draw=False)
    if outcome is not None:
        return outcome
    if board.is_repetition(3):
        return chess.Outcome(chess.Termination.THREEFOLD_REPETITION, None)
    if board.is_fifty_moves():
        return chess.Outcome(chess.Termination.FIFTY_MOVES, None)
    return None


_TERMINATION_TR = {
    chess.Termination.STALEMATE: "Pat — berabere",
    chess.Termination.INSUFFICIENT_MATERIAL: "Yetersiz materyal — berabere",
    chess.Termination.SEVENTYFIVE_MOVES: "75 hamle kuralı — berabere",
    chess.Termination.FIVEFOLD_REPETITION: "Beş kez tekrar — berabere",
    chess.Termination.FIFTY_MOVES: "50 hamle kuralı — berabere",
    chess.Termination.THREEFOLD_REPETITION: "Üç kez tekrar — berabere",
}


def termination_tr(outcome: Optional[chess.Outcome]) -> Optional[str]:
    if outcome is None:
        return None
    if outcome.termination == chess.Termination.CHECKMATE:
        return f"Mat — {'Beyaz' if outcome.winner == chess.WHITE else 'Siyah'} kazandı"
    return _TERMINATION_TR.get(outcome.termination, "Oyun bitti")


def legal_map(board: chess.Board) -> dict[str, list[str]]:
    legal: dict[str, list[str]] = {}
    for move in board.legal_moves:
        legal.setdefault(chess.square_name(move.from_square), [])
        to = chess.square_name(move.to_square)
        if to not in legal[chess.square_name(move.from_square)]:
            legal[chess.square_name(move.from_square)].append(to)
    return legal


def board_state(board: chess.Board, last_move: Optional[chess.Move] = None,
                with_intel: bool = False) -> dict[str, Any]:
    outcome = game_outcome(board)
    king = board.king(board.turn) if board.is_check() else None
    data = {
        "fen": board.fen(),
        "turn": "white" if board.turn == chess.WHITE else "black",
        "legal_moves": {} if outcome else legal_map(board),
        "in_check": board.is_check(),
        "check_square": chess.square_name(king) if king is not None else None,
        "checkers": [chess.square_name(s) for s in board.checkers()],
        "last_move": ({"from": chess.square_name(last_move.from_square),
                       "to": chess.square_name(last_move.to_square), "uci": last_move.uci()}
                      if last_move else None),
        "is_game_over": outcome is not None,
        "result": outcome.result() if outcome else None,
        "termination": termination_tr(outcome),
        "ply": board.ply(),
        "fullmove": board.fullmove_number,
    }
    if with_intel:
        data["intel"] = intel_mod.intel(board)
    return data


def enrich_move(move: dict[str, Any], viewer_is_user: Optional[bool] = None) -> dict[str, Any]:
    """Veritabani satirina turetilmis alanlari ekler; yorumu yeniden kurar."""
    raw_class = str(move.get("class") or "good")
    try:
        symbol, label, is_error, color = CLASS_META[MoveClass(raw_class)]
    except (ValueError, KeyError):
        symbol, label, is_error, _color = "·", raw_class, False, "#A3ACB5"
    move["symbol"] = symbol
    move["class_label"] = label
    move["is_error"] = is_error
    move["label"] = f"{ply_label(int(move['ply']))}{move.get('san', '')}"
    move["eval_before"] = format_cp(move.get("cp_before") or 0)
    move["eval_after"] = format_cp(move.get("cp_after") or 0)
    move["skill_names"] = [dimension_name(s) for s in (move.get("skills") or [])]
    if move.get("cause"):
        is_user = move.get("is_user") if viewer_is_user is None else viewer_is_user
        move["best_cp_white"] = move.get("best_cp")
        move["comment"] = render_comment(move, viewer="self" if is_user else "other")
    return move


def game_row(row: Any) -> dict[str, Any]:
    data = dict(row)
    data.pop("pgn", None)
    curve = data.get("curve_small")
    data["curve_small"] = json.loads(curve) if isinstance(curve, str) and curve else []
    data["codename"] = codename(data["id"], data.get("critical_square"))
    for key in ("accuracy", "acpl"):
        if data.get(key) is not None:
            data[key] = round(float(data[key]), 1)
    data["assisted"] = bool(data.get("assisted"))
    data["opening_name"] = tr_opening(data.get("opening_name"))
    data["opening_family"] = tr_opening(data.get("opening_family"))
    return data

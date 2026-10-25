"""Turkce dil yardimcilari.

Satranc metinlerinde en sik yapilan hata kare adlarinin eklerini yanlis
cekmektir ("f3'a", "e4'de"). Ek, sayinin **okunusuna** gore secilir:
bir, iki, uc, dort, bes, alti, yedi, sekiz.

    sq_loc("c6")   -> "c6'daki"     (bulunma + ki)
    sq_dat("a6")   -> "a6'ya"       (yonelme)
    sq_acc("e4")   -> "e4'ü"        (belirtme)
    sq_abl("d5")   -> "d5'ten"      (ayrilma)
"""

from __future__ import annotations

import chess

# Rakamin okunusuna gore ekler (1..8).
_LOC = {"1": "'de", "2": "'de", "3": "'te", "4": "'te", "5": "'te",
        "6": "'da", "7": "'de", "8": "'de"}
_DAT = {"1": "'e", "2": "'ye", "3": "'e", "4": "'e", "5": "'e",
        "6": "'ya", "7": "'ye", "8": "'e"}
_ACC = {"1": "'i", "2": "'yi", "3": "'ü", "4": "'ü", "5": "'i",
        "6": "'yı", "7": "'yi", "8": "'i"}
_ABL = {"1": "'den", "2": "'den", "3": "'ten", "4": "'ten", "5": "'ten",
        "6": "'dan", "7": "'den", "8": "'den"}


def _name(square: int | str) -> str:
    return square if isinstance(square, str) else chess.square_name(square)


def sq_loc(square: int | str) -> str:
    """'c6' -> "c6'daki" """
    name = _name(square)
    return f"{name}{_LOC[name[-1]]}ki"


def sq_in(square: int | str) -> str:
    """'c6' -> "c6'da" """
    name = _name(square)
    return f"{name}{_LOC[name[-1]]}"


def sq_dat(square: int | str) -> str:
    name = _name(square)
    return f"{name}{_DAT[name[-1]]}"


def sq_acc(square: int | str) -> str:
    name = _name(square)
    return f"{name}{_ACC[name[-1]]}"


def sq_abl(square: int | str) -> str:
    name = _name(square)
    return f"{name}{_ABL[name[-1]]}"


PIECE = {
    chess.PAWN: "piyon", chess.KNIGHT: "at", chess.BISHOP: "fil",
    chess.ROOK: "kale", chess.QUEEN: "vezir", chess.KING: "şah",
}
#: Belirtme hali (taşı, atı, fili...)
PIECE_ACC = {
    chess.PAWN: "piyonu", chess.KNIGHT: "atı", chess.BISHOP: "fili",
    chess.ROOK: "kaleyi", chess.QUEEN: "veziri", chess.KING: "şahı",
}
#: Yonelme hali (şaha, kaleye...)
PIECE_DAT = {
    chess.PAWN: "piyona", chess.KNIGHT: "ata", chess.BISHOP: "file",
    chess.ROOK: "kaleye", chess.QUEEN: "vezire", chess.KING: "şaha",
}
#: Iyelik (atın, filin...)
PIECE_GEN = {
    chess.PAWN: "piyonun", chess.KNIGHT: "atın", chess.BISHOP: "filin",
    chess.ROOK: "kalenin", chess.QUEEN: "vezirin", chess.KING: "şahın",
}

#: Turkce cebirsel notasyon harfleri.
SAN_TR = {"K": "Ş", "Q": "V", "R": "K", "B": "F", "N": "A"}


def piece(pt: chess.PieceType) -> str:
    return PIECE.get(pt, "taş")


def at_square(pt: chess.PieceType, square: int | str) -> str:
    """'c6'daki at'"""
    return f"{sq_loc(square)} {piece(pt)}"


def at_square_acc(pt: chess.PieceType, square: int | str) -> str:
    """'c6'daki atı'"""
    return f"{sq_loc(square)} {PIECE_ACC.get(pt, 'taşı')}"


def join_and(items: list[str]) -> str:
    """['a', 'b', 'c'] -> 'a, b ve c'"""
    items = [i for i in items if i]
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    return ", ".join(items[:-1]) + " ve " + items[-1]


def ply_label(ply: int) -> str:
    """1 -> '1.', 2 -> '1...', 3 -> '2.'"""
    number = (ply + 1) // 2
    return f"{number}." if ply % 2 == 1 else f"{number}..."


def pawns(value_cp: float) -> str:
    """Centipawn -> '1 piyon', '3 piyon', '1,5 piyon' (Turkce ondalik)."""
    units = abs(value_cp) / 100.0
    if abs(units - round(units)) < 0.15:
        return f"{int(round(units))} piyon"
    return f"{units:.1f}".replace(".", ",") + " piyon"


def decimal(value: float, digits: int = 1) -> str:
    """Istatistikler icin Turkce ondalik virgul."""
    return f"{value:.{digits}f}".replace(".", ",")


def upper(text: str) -> str:
    """Turkce buyuk harf ('i' -> 'İ')."""
    return text.replace("i", "İ").replace("ı", "I").upper()

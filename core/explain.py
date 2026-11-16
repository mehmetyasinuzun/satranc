"""Acilis hamlelerinin amacini kurallarla anlatir (dil modeli yok).

Her hamle icin en fazla iki kisa cumle uretir: rok, merkez piyonu, gelisim,
fianketto, baskiya alinan tas, meydan okuma (piyon temasi), alis/geri alis,
gambit, erken vezir. Cumleler olculen tahtadan kurulur: hangi karelere bakiyor,
hangi tasa baski yapiyor.
"""

from __future__ import annotations

import chess

from core import exchange as ex
from core import gambit as gambit_mod
from core.turkish import PIECE as PIECE_TR, PIECE_ACC, sq_dat

CENTER = [chess.D4, chess.E4, chess.D5, chess.E5]
WIDE_CENTER = CENTER + [chess.C4, chess.F4, chess.C5, chess.F5, chess.C3, chess.F3, chess.C6, chess.F6]


def _names(squares) -> str:
    items = [chess.square_name(s) for s in squares]
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " ve " + items[-1]


def _sq_word(squares, case: str) -> str:
    """'karesine' / 'karelerine' gibi tekil-cogul uyumu."""
    many = len(list(squares)) > 1
    return {"dat": "karelerine" if many else "karesine", "acc": "karelerini" if many else "karesini"}[case]


def _was_capture(board: chess.Board, last: chess.Move) -> bool:
    """Tahtadaki son hamle bir alis miydi (geri alis tespiti icin)."""
    probe = board.copy()
    probe.pop()
    return probe.is_capture(last)


def explain(board: chess.Board, move: chess.Move, next_move: chess.Move | None = None) -> str:
    us = board.turn
    them = not us
    piece = board.piece_at(move.from_square)
    if piece is None:
        return ""
    pt = piece.piece_type
    san = board.san(move)
    after = board.copy(stack=False)
    after.push(move)
    to = move.to_square
    parts: list[str] = []

    if board.is_castling(move):
        side = "kısa" if chess.square_file(to) == 6 else "uzun"
        return f"{side.capitalize()} rok: şah güvenliğe çekilir, kale merkeze yaklaşır."

    if board.is_capture(move):
        last = board.peek() if board.move_stack else None
        recapture = bool(last and last.to_square == to and len(board.move_stack) >= 1
                         and _was_capture(board, last))
        victim = board.piece_at(to) or chess.Piece(chess.PAWN, them)
        parts.append("Geri alır: materyal dengesi korunur." if recapture
                     else f"{PIECE_ACC[victim.piece_type].capitalize()} alır.")

    report = gambit_mod.judge(board, move)
    if report:
        comp = ", ".join(report["compensation"][:2]) if report["compensation"] else "hızlı gelişim ve inisiyatif"
        taken = next_move is not None and chess.square_name(next_move.to_square) == report["square"]
        if taken:
            parts.append(f"Gambit: {report['square']} karesindeki {report['piece']} feda edilir; karşılığı {comp}.")
        else:
            parts.append(f"{report['square']} karesindeki {report['piece']} açıkta görünür ama almak riskli "
                         f"({comp}): teoride alınmaz.")

    controls = [s for s in after.attacks(to) if s in CENTER]
    if pt == chess.PAWN and not board.is_capture(move):
        hits = [t for t in after.attacks(to) if after.piece_type_at(t) == chess.PAWN and after.color_at(t) == them]
        if hits:
            parts.append(f"{_names(hits)} piyonuna meydan okur: merkezde gerginlik kurar.")
        elif to in CENTER or controls:
            parts.append("Merkezde yer tutar" + (f"; {_names(controls)} {_sq_word(controls, 'dat')} bakar." if controls else "."))
        elif chess.square_file(to) in (1, 6) and chess.square_rank(to) in (2, 5):
            parts.append("Fil için fianketto yuvası açar.")
        else:
            parts.append("Alan kazanır ve taşlara yol açar.")
    elif pt in (chess.KNIGHT, chess.BISHOP) and chess.square_rank(move.from_square) == (0 if us == chess.WHITE else 7):
        if pt == chess.BISHOP and to in (chess.G2, chess.B2, chess.G7, chess.B7):
            parts.append("Fianketto: fil uzun çaprazdan merkeze bakar.")
        else:
            parts.append(f"{PIECE_TR[pt].capitalize()} gelişir" + (f" ve {_names(controls)} {_sq_word(controls, 'acc')} kontrol eder." if controls else "."))
    elif board.attackers(them, move.from_square) and pt != chess.KING and not board.is_capture(move) \
            and (not board.attackers(us, move.from_square)
                 or any(ex.VALUES[board.piece_type_at(a)] < ex.VALUES[pt] for a in board.attackers(them, move.from_square))):
        parts.append(f"{PIECE_TR[pt].capitalize()} baskıdan çekilir ve {sq_dat(chess.square_name(to))} yerleşir.")
    elif pt == chess.QUEEN and board.fullmove_number <= 6:
        parts.append("Vezir erken çıkar: baskı kurar ama düşman taşlarına tempo kazandırabilir.")

    # Baski: yeni saldirilan, korunmasiz ya da daha degerli hasim taslari.
    attacked = [t for t in after.attacks(to)
                if after.color_at(t) == them and after.piece_type_at(t) not in (None, chess.KING)
                and (not after.attackers(them, t) or ex.VALUES[after.piece_type_at(t)] > ex.VALUES[pt])]
    if attacked and not board.is_capture(move):
        t = attacked[0]
        parts.append(f"{chess.square_name(t)} karesindeki {PIECE_TR[after.piece_type_at(t)]} baskı altına girer.")
    if after.is_check():
        parts.append("Şah çeker: düşmanı cevap vermeye zorlar.")
    if pt == chess.KNIGHT and to in WIDE_CENTER and len(parts) < 2 and not board.is_capture(move) \
            and chess.square_rank(move.from_square) != (0 if us == chess.WHITE else 7):
        parts.append(f"At {sq_dat(chess.square_name(to))} yerleşerek merkeze bağlanır.")

    if not parts:
        parts.append(f"{san}: taşları uyumlu hâle getirir ve planı hazırlar.")
    return " ".join(parts[:2])

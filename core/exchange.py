"""Materyal degis-tokus hesaplari.

Taktik tespitinin temeli. Tum fonksiyonlar centipawn dondurur ve sadece
**yasal** hamleleri kullanir; boylece baglanmis taslar, sah ve terfi dogru
islenir.

* ``see``          : tek bir alisin statik degis-tokus degeri.
* ``best_capture`` : sira kimdeyse onun en kazancli alisi.
* ``en_prise``     : bir rengin kaybedilebilir taslari.
* ``forced_gain``  : bir hamleden sonra, rakip ne cevap verirse versin
                     hamleyi yapanin kazanabildigi en az materyal (2 katli).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import chess

VALUES: dict[chess.PieceType, int] = {
    chess.PAWN: 100,
    chess.KNIGHT: 320,
    chess.BISHOP: 330,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 20_000,
}

#: Kazanc hesabinda "mat" anlamina gelen deger.
MATE_GAIN = 50_000


def value(piece_type: chess.PieceType) -> int:
    return VALUES[piece_type]


def _victim_value(board: chess.Board, move: chess.Move) -> int:
    if board.is_en_passant(move):
        return VALUES[chess.PAWN]
    victim = board.piece_at(move.to_square)
    return VALUES[victim.piece_type] if victim else 0


def _cheapest_attacker(board: chess.Board, color: chess.Color, square: int) -> Optional[int]:
    best: Optional[int] = None
    best_value = 10**9
    for sq in board.attackers(color, square):
        piece = board.piece_at(sq)
        if piece is None:
            continue
        v = VALUES[piece.piece_type]
        if v < best_value:
            best_value, best = v, sq
    return best


def see(board: chess.Board, move: chess.Move) -> int:
    """Hamlenin statik degis-tokus degeri (hamleyi yapan lehine, cp).

    Klasik "swap list" algoritmasi, erken kesme olmadan: her adimda o anki
    taraf durmayi secebilir; geri yayilim bunu uygular. Alis olmayan bir
    hamle icin 0 + (taslanan tasin hedef karede kaybedilip kaybedilmedigi)
    hesaplanir.
    """
    mover = board.piece_at(move.from_square)
    if mover is None:
        return 0
    gains = [_victim_value(board, move)]
    if move.promotion:
        gains[0] += VALUES[move.promotion] - VALUES[chess.PAWN]
    occupant = VALUES[move.promotion or mover.piece_type]

    probe = board.copy(stack=False)
    probe.push(move)
    side = not mover.color
    square = move.to_square
    while len(gains) < 32:
        attacker = _cheapest_attacker(probe, side, square)
        if attacker is None:
            break
        gains.append(occupant - gains[-1])
        attacker_piece = probe.piece_at(attacker)
        occupant = VALUES[attacker_piece.piece_type]
        # Sahin korunan kareye almasi yasal degildir: zinciri bitir.
        if attacker_piece.piece_type == chess.KING and probe.attackers(not side, square):
            gains.pop()
            break
        promo = None
        if attacker_piece.piece_type == chess.PAWN and chess.square_rank(square) in (0, 7):
            promo = chess.QUEEN
            occupant = VALUES[chess.QUEEN]
        probe.push(chess.Move(attacker, square, promotion=promo))
        side = not side
    for i in range(len(gains) - 1, 0, -1):
        gains[i - 1] = -max(-gains[i - 1], gains[i])
    return gains[0]


def _as_turn(board: chess.Board, color: chess.Color) -> chess.Board:
    """Sirayi verilen renge veren kopya (gerekirse 'pas' gecilir)."""
    if board.turn == color:
        return board
    probe = board.copy(stack=False)
    probe.turn = color
    probe.ep_square = None
    return probe


def captures_onto(board: chess.Board, square: int, color: chess.Color) -> list[chess.Move]:
    """``color`` icin ``square``'a yapilabilecek yasal alislar (terfi vezir)."""
    probe = _as_turn(board, color)
    out = []
    for move in probe.generate_legal_captures(to_mask=chess.BB_SQUARES[square]):
        if move.promotion not in (None, chess.QUEEN):
            continue
        out.append(move)
    return out


def exchange_on(board: chess.Board, square: int, attacker: chess.Color) -> int:
    """``attacker``in ``square``'daki tasi alarak kazanabilecegi en fazla cp.

    Negatifse alis zararlidir; 0 ise alis yok.
    """
    probe = _as_turn(board, attacker)
    best: Optional[int] = None
    for move in captures_onto(probe, square, attacker):
        gain = see(probe, move)
        if best is None or gain > best:
            best = gain
    return best if best is not None else 0


def best_capture(board: chess.Board) -> tuple[int, Optional[chess.Move]]:
    """Sira kimdeyse onun en kazancli yasal alisi (kazanc, hamle)."""
    best_gain, best_move = 0, None
    for move in board.generate_legal_captures():
        if move.promotion not in (None, chess.QUEEN):
            continue
        gain = see(board, move)
        if gain > best_gain:
            best_gain, best_move = gain, move
    # Alissiz terfi de materyal kazancidir.
    for move in board.generate_legal_moves(from_mask=board.pawns & board.occupied_co[board.turn]):
        if move.promotion == chess.QUEEN and not board.is_capture(move):
            gain = see(board, move)
            if gain > best_gain:
                best_gain, best_move = gain, move
    return best_gain, best_move


@dataclass(slots=True)
class Threat:
    """Bir tarafin pas gecilse yapabilecegi kazancli alis."""

    attacker: int
    target: int
    gain: int
    piece: chess.PieceType
    victim: chess.PieceType


def threats(board: chess.Board, color: chess.Color, min_gain: int = 80) -> dict[int, Threat]:
    """``color``in kazancli alis tehditleri, hedef kareye gore.

    Sira ``color``da degilse 'pas' varsayilir. Rakip sahta ise (pas yasal
    degil) bos dondurur.
    """
    probe = _as_turn(board, color)
    if board.turn != color and board.is_check():
        # Rakip sahta: 'pas' yasal degil, yasal hamle uretimi guvenilmez.
        # Alislar saldiran listesinden kurulur (sahli catallarin tespiti icin).
        candidates = []
        for target in chess.SquareSet(board.occupied_co[not color]):
            victim = board.piece_at(target)
            if victim is None or victim.piece_type == chess.KING:
                continue
            for attacker in board.attackers(color, target):
                promo = None
                piece_at = board.piece_at(attacker)
                if piece_at and piece_at.piece_type == chess.PAWN and chess.square_rank(target) in (0, 7):
                    promo = chess.QUEEN
                candidates.append(chess.Move(attacker, target, promotion=promo))
    else:
        candidates = [m for m in probe.generate_legal_captures()
                      if m.promotion in (None, chess.QUEEN)]
    out: dict[int, Threat] = {}
    for move in candidates:
        gain = see(probe, move)
        if gain < min_gain:
            continue
        current = out.get(move.to_square)
        if current is None or gain > current.gain:
            attacker = probe.piece_at(move.from_square)
            victim = probe.piece_at(move.to_square)
            out[move.to_square] = Threat(
                attacker=move.from_square,
                target=move.to_square,
                gain=gain,
                piece=attacker.piece_type if attacker else chess.PAWN,
                victim=victim.piece_type if victim else chess.PAWN,
            )
    return out


def en_prise(board: chess.Board, color: chess.Color, min_gain: int = 80) -> list[Threat]:
    """``color``in rakibe kaptirabilecegi taslar (kazanca gore sirali)."""
    items = list(threats(board, not color, min_gain=min_gain).values())
    items.sort(key=lambda t: -t.gain)
    return items


def forced_gain(board_after: chess.Board) -> int:
    """Hamleyi yapan taraf icin, rakibin en iyi cevabindan sonraki kazanc.

    ``board_after`` hamle yapilmis tahtadir; sira rakiptedir. Rakibin her yasal
    cevabi icin hamleyi yapanin en iyi alisi hesaplanir, rakibin kendi
    alislari dusulur; en kotu durum dondurulur. Iki katli bir "taktik gercekten
    kazandiriyor mu" testi: catal, sis, kapana kisilma hepsi buna dayanir.
    """
    if board_after.is_checkmate():
        return MATE_GAIN
    if board_after.is_game_over(claim_draw=False):
        return 0
    worst: Optional[int] = None
    probe = board_after.copy(stack=False)
    for reply in list(probe.legal_moves):
        reply_gain = see(probe, reply) if probe.is_capture(reply) or reply.promotion else 0
        probe.push(reply)
        if probe.is_checkmate():
            net = -MATE_GAIN
        else:
            gain, _ = best_capture(probe)
            net = gain - max(0, reply_gain)
        probe.pop()
        if worst is None or net < worst:
            worst = net
            if worst <= 0:
                return 0
    return max(0, worst or 0)


def mate_in_one(board: chess.Board) -> Optional[chess.Move]:
    """Sira kimdeyse onun tek hamlede mati varsa o hamle."""
    for move in board.legal_moves:
        if board.gives_check(move):
            board.push(move)
            mate = board.is_checkmate()
            board.pop()
            if mate:
                return move
    return None


def mate_threat(board_after: chess.Board, mover: chess.Color) -> Optional[chess.Move]:
    """Rakip pas gecseydi ``mover`` tek hamlede mat edebilir miydi?"""
    if board_after.is_check():
        return None
    probe = _as_turn(board_after, mover)
    probe = probe.copy(stack=False)
    return mate_in_one(probe)

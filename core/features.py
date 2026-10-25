"""Kural tabanli pozisyon ozellikleri.

Motor bize "ne kadar iyi" sorusunun cevabini verir ama "neden" sorusunun
cevabini vermez. Bu modul pozisyonun yapisal ozelliklerini cikarir; yorumlama
(``core.annotate``) ve profilleme (``profiling.metrics``) bu ozellikleri
kullanarak hatayi bir beceri boyutuna baglar.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import chess

# ---------------------------------------------------------------------------
# Sabitler
# ---------------------------------------------------------------------------

PIECE_VALUES: dict[chess.PieceType, int] = {
    chess.PAWN: 100,
    chess.KNIGHT: 320,
    chess.BISHOP: 330,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 0,
}

#: Kabaca materyal degeri (taktik hesaplarinda kullanilan tam sayilar).
SIMPLE_VALUES: dict[chess.PieceType, int] = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
}

#: Geriye donuk uyumluluk icin; yeni kod ``core.turkish`` kullanir.
PIECE_NAMES_TR: dict[chess.PieceType, str] = {
    chess.PAWN: "piyon",
    chess.KNIGHT: "at",
    chess.BISHOP: "fil",
    chess.ROOK: "kale",
    chess.QUEEN: "vezir",
    chess.KING: "şah",
}

COLOR_NAMES_TR = {chess.WHITE: "beyaz", chess.BLACK: "siyah"}

CENTER = [chess.D4, chess.E4, chess.D5, chess.E5]
BIG_CENTER = CENTER + [
    chess.C3, chess.D3, chess.E3, chess.F3,
    chess.C4, chess.F4,
    chess.C5, chess.F5,
    chess.C6, chess.D6, chess.E6, chess.F6,
]

#: Baslangictaki hafif tas + kale kareleri; gelisim sayimi icin.
_HOME_SQUARES: dict[chess.Color, dict[chess.PieceType, tuple[int, ...]]] = {
    chess.WHITE: {
        chess.KNIGHT: (chess.B1, chess.G1),
        chess.BISHOP: (chess.C1, chess.F1),
        chess.ROOK: (chess.A1, chess.H1),
        chess.QUEEN: (chess.D1,),
    },
    chess.BLACK: {
        chess.KNIGHT: (chess.B8, chess.G8),
        chess.BISHOP: (chess.C8, chess.F8),
        chess.ROOK: (chess.A8, chess.H8),
        chess.QUEEN: (chess.D8,),
    },
}

#: Sah guvenligi icin saldiran tas agirliklari.
_KING_ATTACK_WEIGHT: dict[chess.PieceType, int] = {
    chess.PAWN: 1,
    chess.KNIGHT: 2,
    chess.BISHOP: 2,
    chess.ROOK: 3,
    chess.QUEEN: 5,
    chess.KING: 0,
}

#: Oyun fazi esikleri; piyonsuz materyal toplami uzerinden (baslangic 62).
_START_NPM = 62


# ---------------------------------------------------------------------------
# Yardimcilar
# ---------------------------------------------------------------------------


def square_name(square: int) -> str:
    return chess.square_name(square)


def piece_tr(piece_type: chess.PieceType) -> str:
    return PIECE_NAMES_TR.get(piece_type, "tas")


def flip_turn(board: chess.Board) -> chess.Board:
    """Sira hakkini karsi tarafa veren bir kopya (hareket kabiliyeti olcumu icin)."""
    probe = board.copy(stack=False)
    probe.turn = not probe.turn
    probe.ep_square = None
    probe.clear_stack()
    return probe


def material(board: chess.Board, color: chess.Color, with_pawns: bool = True) -> int:
    """Rengin materyal toplami (centipawn)."""
    total = 0
    for piece_type, value in PIECE_VALUES.items():
        if piece_type == chess.KING:
            continue
        if not with_pawns and piece_type == chess.PAWN:
            continue
        total += len(board.pieces(piece_type, color)) * value
    return total


def simple_material(board: chess.Board, color: chess.Color) -> int:
    """Rengin materyal toplami (piyon birimi)."""
    return sum(
        len(board.pieces(pt, color)) * val
        for pt, val in SIMPLE_VALUES.items()
        if pt != chess.KING
    )


def non_pawn_material(board: chess.Board) -> int:
    """Iki tarafin piyon disi materyali (piyon birimi, baslangic 62)."""
    total = 0
    for color in (chess.WHITE, chess.BLACK):
        for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
            total += len(board.pieces(pt, color)) * SIMPLE_VALUES[pt]
    return total


def mobility(board: chess.Board, color: chess.Color) -> int:
    """Rengin yasal hamle sayisi."""
    if board.turn == color:
        return board.legal_moves.count()
    return flip_turn(board).legal_moves.count()


def controlled_squares(board: chess.Board, color: chess.Color) -> chess.SquareSet:
    """Rengin saldirdigi tum kareler."""
    squares = chess.SquareSet()
    for square in chess.SquareSet(board.occupied_co[color]):
        squares |= board.attacks(square)
    return squares


def attack_count(board: chess.Board, color: chess.Color, squares: list[int]) -> int:
    """Verilen karelerin kacini renk kontrol ediyor (coklu saldiri sayilir)."""
    return sum(len(board.attackers(color, sq)) for sq in squares)


# ---------------------------------------------------------------------------
# Piyon yapisi
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class PawnStructure:
    isolated: list[int] = field(default_factory=list)
    doubled: list[int] = field(default_factory=list)
    backward: list[int] = field(default_factory=list)
    passed: list[int] = field(default_factory=list)
    islands: int = 0

    @property
    def weaknesses(self) -> int:
        return len(self.isolated) + len(self.doubled) + len(self.backward)


def pawn_structure(board: chess.Board, color: chess.Color) -> PawnStructure:
    """Rengin piyon yapisi zayifliklari ve gecer piyonlari."""
    own = board.pieces(chess.PAWN, color)
    enemy = board.pieces(chess.PAWN, not color)
    own_files: dict[int, list[int]] = {}
    for sq in own:
        own_files.setdefault(chess.square_file(sq), []).append(sq)
    enemy_files: dict[int, list[int]] = {}
    for sq in enemy:
        enemy_files.setdefault(chess.square_file(sq), []).append(sq)

    result = PawnStructure()
    forward = 1 if color == chess.WHITE else -1

    for file_idx, squares in own_files.items():
        neighbours = [f for f in (file_idx - 1, file_idx + 1) if 0 <= f <= 7]
        has_neighbour = any(f in own_files for f in neighbours)
        if not has_neighbour:
            result.isolated.extend(squares)
        if len(squares) > 1:
            # Ikili piyonlarda zayiflik arkadaki piyon(lar)dir; ondeki sayilmaz.
            ordered = sorted(squares, key=chess.square_rank, reverse=(color == chess.WHITE))
            result.doubled.extend(ordered[1:])

    for sq in own:
        file_idx = chess.square_file(sq)
        rank_idx = chess.square_rank(sq)
        # Geri piyon: yan dosyalardaki dost piyonlar daha ileride ve ilerleyisi
        # rakip piyon tarafindan kontrol ediliyor.
        neighbour_ranks = [
            chess.square_rank(s)
            for f in (file_idx - 1, file_idx + 1)
            if 0 <= f <= 7
            for s in own_files.get(f, [])
        ]
        if neighbour_ranks:
            behind = all(
                (r > rank_idx) if color == chess.WHITE else (r < rank_idx)
                for r in neighbour_ranks
            )
            target_rank = rank_idx + forward
            if behind and 0 <= target_rank <= 7:
                target = chess.square(file_idx, target_rank)
                if board.attackers(not color, target) & board.pieces_mask(
                    chess.PAWN, not color
                ):
                    result.backward.append(sq)
        # Gecer piyon: onunde ve yan dosyalarda rakip piyon yok; ayni dosyada
        # daha ileride dost piyon varsa gecer sayilan odur.
        ahead_friend = any(
            (chess.square_rank(o) > rank_idx) if color == chess.WHITE
            else (chess.square_rank(o) < rank_idx)
            for o in own_files.get(file_idx, []) if o != sq
        )
        blocked = ahead_friend
        for f in (file_idx - 1, file_idx, file_idx + 1):
            if not 0 <= f <= 7:
                continue
            for esq in enemy_files.get(f, []):
                er = chess.square_rank(esq)
                if (er > rank_idx) if color == chess.WHITE else (er < rank_idx):
                    blocked = True
                    break
            if blocked:
                break
        if not blocked:
            result.passed.append(sq)

    files_sorted = sorted(own_files)
    islands = 0
    previous: Optional[int] = None
    for f in files_sorted:
        if previous is None or f - previous > 1:
            islands += 1
        previous = f
    result.islands = islands
    return result


# ---------------------------------------------------------------------------
# Sah guvenligi
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class KingSafety:
    square: Optional[int]
    attacker_count: int = 0
    attack_weight: int = 0
    pawn_shield: int = 0
    open_files_near: int = 0
    castled: bool = False
    escape_squares: int = 0
    score: float = 100.0
    ring_control_enemy: int = 0


def _king_ring(square: int) -> list[int]:
    """Sahin cevresindeki kareler (sah dahil degil)."""
    file_idx, rank_idx = chess.square_file(square), chess.square_rank(square)
    ring = []
    for df in (-1, 0, 1):
        for dr in (-1, 0, 1):
            if df == 0 and dr == 0:
                continue
            f, r = file_idx + df, rank_idx + dr
            if 0 <= f <= 7 and 0 <= r <= 7:
                ring.append(chess.square(f, r))
    return ring


def king_safety(board: chess.Board, color: chess.Color) -> KingSafety:
    """Rengin sah guvenligi (0-100, yuksek = guvenli)."""
    king_sq = board.king(color)
    if king_sq is None:
        return KingSafety(square=None, score=0.0)

    info = KingSafety(square=king_sq)
    ring = _king_ring(king_sq)
    zone = ring + [king_sq]

    seen: set[int] = set()
    for sq in zone:
        for attacker in board.attackers(not color, sq):
            if attacker in seen:
                continue
            piece = board.piece_at(attacker)
            if piece is None or piece.piece_type == chess.KING:
                continue
            seen.add(attacker)
            info.attack_weight += _KING_ATTACK_WEIGHT.get(piece.piece_type, 0)
    info.attacker_count = len(seen)
    info.ring_control_enemy = sum(
        1 for sq in ring if board.attackers(not color, sq)
    )

    # Piyon kalkani: sahin onundeki iki siradaki dost piyonlar.
    file_idx = chess.square_file(king_sq)
    rank_idx = chess.square_rank(king_sq)
    forward = 1 if color == chess.WHITE else -1
    shield = 0
    for df in (-1, 0, 1):
        f = file_idx + df
        if not 0 <= f <= 7:
            continue
        for step in (1, 2):
            r = rank_idx + forward * step
            if not 0 <= r <= 7:
                continue
            piece = board.piece_at(chess.square(f, r))
            if piece and piece.piece_type == chess.PAWN and piece.color == color:
                shield += 1
                break
    info.pawn_shield = shield

    # Sahin yakinindaki acik/yari acik dosyalar.
    open_near = 0
    for df in (-1, 0, 1):
        f = file_idx + df
        if not 0 <= f <= 7:
            continue
        file_mask = chess.BB_FILES[f]
        own_pawns = board.pieces_mask(chess.PAWN, color) & file_mask
        if not own_pawns:
            open_near += 1
    info.open_files_near = open_near

    info.castled = _has_castled(board, color)
    info.escape_squares = sum(
        1
        for sq in ring
        if not board.attackers(not color, sq)
        and (board.piece_at(sq) is None or board.piece_at(sq).color != color)
    )

    # Finalde aktif sah dogrudur: kalkan/acik dosya/kacis cezalari taslar
    # azaldikca sifira iner; saldiri agirligi ise her fazda gecerlidir.
    npm = non_pawn_material(board)
    structure_weight = max(0.0, min(1.0, (npm - 18) / 30.0))
    penalty = info.attack_weight * 6.0 + structure_weight * (
        max(0, 3 - info.pawn_shield) * 7.0
        + open_near * 8.0
        + max(0, 5 - info.escape_squares) * 2.0
    )
    if not info.castled and npm > 30:
        penalty += 10.0
    info.score = max(0.0, 100.0 - penalty)
    return info


def _has_castled(board: chess.Board, color: chess.Color) -> bool:
    """Sahin kale ile birlikte kanada cekildigini kabaca tespit eder."""
    king_sq = board.king(color)
    if king_sq is None:
        return False
    home_rank = 0 if color == chess.WHITE else 7
    if chess.square_rank(king_sq) != home_rank:
        return False
    file_idx = chess.square_file(king_sq)
    if file_idx not in (1, 2, 6, 7):  # b, c, g, h
        return False
    rook_files = (0, 1, 2, 3) if file_idx <= 2 else (4, 5, 6, 7)
    return any(
        chess.square(f, home_rank) in board.pieces(chess.ROOK, color)
        for f in rook_files
    )


# ---------------------------------------------------------------------------
# Asili taslar
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class HangingPiece:
    square: int
    piece_type: chess.PieceType
    value: int          # piyon birimi
    attackers: int
    defenders: int
    gain: int = 0       # rakibin alarak kazanacagi cp

    @property
    def name_tr(self) -> str:
        from .turkish import at_square
        return at_square(self.piece_type, self.square)


def hanging_pieces(board: chess.Board, color: chess.Color, min_gain: int = 80) -> list[HangingPiece]:
    """Rengin rakibe kaptirabilecegi taslar.

    Statik degis-tokus (SEE) ile, yalnizca yasal alislar uzerinden karar
    verilir: baglanmis taslar, sah, x-ray bataryalari ve piyonlar ayni kuralla
    islenir. Bir tas, rakip onu alarak en az ``min_gain`` cp kazanabiliyorsa
    tehlikededir.
    """
    from .exchange import en_prise

    out: list[HangingPiece] = []
    for threat in en_prise(board, color, min_gain=min_gain):
        out.append(
            HangingPiece(
                square=threat.target,
                piece_type=threat.victim,
                value=SIMPLE_VALUES[threat.victim],
                attackers=len(board.attackers(not color, threat.target)),
                defenders=len(board.attackers(color, threat.target)),
                gain=threat.gain,
            )
        )
    return out


# ---------------------------------------------------------------------------
# Tas yerlesimi
# ---------------------------------------------------------------------------


def rooks_on_open_files(board: chess.Board, color: chess.Color) -> tuple[int, int]:
    """(acik dosyadaki kale sayisi, yari acik dosyadaki kale sayisi)."""
    open_count = semi_count = 0
    own_pawns = board.pieces_mask(chess.PAWN, color)
    enemy_pawns = board.pieces_mask(chess.PAWN, not color)
    for sq in board.pieces(chess.ROOK, color):
        file_mask = chess.BB_FILES[chess.square_file(sq)]
        if not (own_pawns & file_mask):
            if not (enemy_pawns & file_mask):
                open_count += 1
            else:
                semi_count += 1
    return open_count, semi_count


def knight_outposts(board: chess.Board, color: chess.Color) -> list[int]:
    """Rakip yarisinda, dost piyonla korunan ve rakip piyonun kovalayamadigi atlar."""
    out: list[int] = []
    enemy_pawns = board.pieces(chess.PAWN, not color)
    own_pawn_mask = board.pieces_mask(chess.PAWN, color)
    for sq in board.pieces(chess.KNIGHT, color):
        rank_idx = chess.square_rank(sq)
        advanced = rank_idx >= 4 if color == chess.WHITE else rank_idx <= 3
        if not advanced:
            continue
        if not (board.attackers(color, sq) & own_pawn_mask):
            continue
        file_idx = chess.square_file(sq)
        attackable = False
        for f in (file_idx - 1, file_idx + 1):
            if not 0 <= f <= 7:
                continue
            for esq in enemy_pawns:
                if chess.square_file(esq) != f:
                    continue
                er = chess.square_rank(esq)
                if (er > rank_idx) if color == chess.WHITE else (er < rank_idx):
                    attackable = True
                    break
            if attackable:
                break
        if not attackable:
            out.append(sq)
    return out


def developed_count(board: chess.Board, color: chess.Color) -> int:
    """Baslangic karesinden ayrilmis hafif tas + kale sayisi (0-6)."""
    count = 0
    for piece_type, squares in _HOME_SQUARES[color].items():
        if piece_type == chess.QUEEN:
            continue
        own = board.pieces(piece_type, color)
        at_home = sum(1 for sq in squares if sq in own)
        expected = len(squares)
        count += max(0, expected - at_home)
    return count


def space(board: chess.Board, color: chess.Color) -> int:
    """Rakip yarisinda kontrol edilen kare sayisi."""
    ranks = range(4, 8) if color == chess.WHITE else range(0, 4)
    total = 0
    for rank_idx in ranks:
        for file_idx in range(8):
            sq = chess.square(file_idx, rank_idx)
            if board.attackers(color, sq):
                total += 1
    return total


# ---------------------------------------------------------------------------
# Toplu ozellik seti
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class PositionFeatures:
    """Bir pozisyonun yapisal ozetinin tamami."""

    fen: str
    turn: chess.Color
    ply: int

    material_white: int
    material_black: int
    material_diff: int          # beyaz lehine, centipawn
    non_pawn_material: int
    phase: str                  # "opening" | "middlegame" | "endgame"
    phase_ratio: float          # 1.0 = acilis, 0.0 = final

    center_white: int
    center_black: int
    space_white: int
    space_black: int
    mobility_white: int
    mobility_black: int
    developed_white: int
    developed_black: int

    king_white: KingSafety
    king_black: KingSafety
    pawns_white: PawnStructure
    pawns_black: PawnStructure

    hanging_white: list[HangingPiece]
    hanging_black: list[HangingPiece]

    bishop_pair_white: bool
    bishop_pair_black: bool
    rooks_open_white: int
    rooks_open_black: int
    rooks_semiopen_white: int
    rooks_semiopen_black: int
    outposts_white: list[int]
    outposts_black: list[int]

    in_check: bool
    checkers: int
    queens_on_board: int

    def for_color(self, color: chess.Color) -> dict[str, object]:
        """Ozellikleri tek bir rengin perspektifinde sozluk olarak dondurur."""
        own, opp = ("white", "black") if color == chess.WHITE else ("black", "white")
        get = lambda prefix, side: getattr(self, f"{prefix}_{side}")  # noqa: E731
        return {
            "material": get("material", own) - get("material", opp),
            "center": get("center", own) - get("center", opp),
            "space": get("space", own) - get("space", opp),
            "mobility": get("mobility", own) - get("mobility", opp),
            "developed": get("developed", own),
            "developed_diff": get("developed", own) - get("developed", opp),
            "king_safety": get("king", own).score,
            "king_safety_opp": get("king", opp).score,
            "king_attack_weight_against": get("king", own).attack_weight,
            "king_attack_weight_for": get("king", opp).attack_weight,
            "pawn_weaknesses": get("pawns", own).weaknesses,
            "pawn_weaknesses_opp": get("pawns", opp).weaknesses,
            "passed_pawns": len(get("pawns", own).passed),
            "hanging": get("hanging", own),
            "hanging_opp": get("hanging", opp),
            "bishop_pair": get("bishop_pair", own),
            "rooks_open": get("rooks_open", own),
            "outposts": len(get("outposts", own)),
        }


def detect_phase(board: chess.Board, ply: Optional[int] = None) -> tuple[str, float]:
    """Oyun fazi ve acilis->final orani."""
    npm = non_pawn_material(board)
    ratio = max(0.0, min(1.0, npm / _START_NPM))
    queens = len(board.pieces(chess.QUEEN, chess.WHITE)) + len(
        board.pieces(chess.QUEEN, chess.BLACK)
    )
    ply = board.ply() if ply is None else ply
    if npm <= 22 or (queens == 0 and npm <= 30):
        return "endgame", ratio
    if ply < 24 and npm >= 46:
        return "opening", ratio
    return "middlegame", ratio


def _estimate_ply(board: chess.Board) -> int:
    """Hamle yiginini olmayan tahtalar icin ply tahmini."""
    return max(0, (board.fullmove_number - 1) * 2 + (0 if board.turn else 1))


def extract(board: chess.Board, ply: Optional[int] = None) -> PositionFeatures:
    """Pozisyonun tum yapisal ozelliklerini cikarir."""
    phase, ratio = detect_phase(board, ply)
    mat_w = material(board, chess.WHITE)
    mat_b = material(board, chess.BLACK)
    bishops_w = len(board.pieces(chess.BISHOP, chess.WHITE))
    bishops_b = len(board.pieces(chess.BISHOP, chess.BLACK))
    open_w, semi_w = rooks_on_open_files(board, chess.WHITE)
    open_b, semi_b = rooks_on_open_files(board, chess.BLACK)

    return PositionFeatures(
        fen=board.fen(),
        turn=board.turn,
        ply=ply if ply is not None else _estimate_ply(board),
        material_white=mat_w,
        material_black=mat_b,
        material_diff=mat_w - mat_b,
        non_pawn_material=non_pawn_material(board),
        phase=phase,
        phase_ratio=ratio,
        center_white=attack_count(board, chess.WHITE, CENTER),
        center_black=attack_count(board, chess.BLACK, CENTER),
        space_white=space(board, chess.WHITE),
        space_black=space(board, chess.BLACK),
        mobility_white=mobility(board, chess.WHITE),
        mobility_black=mobility(board, chess.BLACK),
        developed_white=developed_count(board, chess.WHITE),
        developed_black=developed_count(board, chess.BLACK),
        king_white=king_safety(board, chess.WHITE),
        king_black=king_safety(board, chess.BLACK),
        pawns_white=pawn_structure(board, chess.WHITE),
        pawns_black=pawn_structure(board, chess.BLACK),
        hanging_white=hanging_pieces(board, chess.WHITE),
        hanging_black=hanging_pieces(board, chess.BLACK),
        bishop_pair_white=bishops_w >= 2,
        bishop_pair_black=bishops_b >= 2,
        rooks_open_white=open_w,
        rooks_open_black=open_b,
        rooks_semiopen_white=semi_w,
        rooks_semiopen_black=semi_b,
        outposts_white=knight_outposts(board, chess.WHITE),
        outposts_black=knight_outposts(board, chess.BLACK),
        in_check=board.is_check(),
        checkers=len(board.checkers()),
        queens_on_board=len(board.pieces(chess.QUEEN, chess.WHITE))
        + len(board.pieces(chess.QUEEN, chess.BLACK)),
    )

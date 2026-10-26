"""Taktik ve degis-tokus regresyon testleri.

Pozisyonlarin cogu kod incelemesinde bulunan gercek yanlis pozitiflerdir.
"""
import chess
import pytest

from core import exchange as ex
from core import tactics
from core.features import hanging_pieces, king_safety, pawn_structure, detect_phase


def keys(fen, uci, prev=None):
    board = chess.Board(fen)
    prev_move = chess.Move.from_uci(prev) if prev else None
    return [m.key for m in tactics.describe_move(board, chess.Move.from_uci(uci), prev_move)]


def tactical(fen, uci):
    board = chess.Board(fen)
    return [m.key for m in tactics.describe_move(board, chess.Move.from_uci(uci)) if m.is_tactical]


# ---------------------------------------------------------------- SEE

@pytest.mark.parametrize("fen,uci,expected", [
    ("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", "e4d5", 100),
    ("4k3/8/2p5/3p4/4P3/8/8/4K3 w - - 0 1", "e4d5", 0),
    ("4k3/8/2p5/3p4/8/8/8/3RK3 w - - 0 1", "d1d5", -400),
    # Erken kesme hatasinin iki ornegi (eskiden -70 ve +10 donuyordu)
    ("1k1r3q/1ppn3p/p4b2/4p3/8/P2N2P1/1PP1R1BP/2K1Q3 w - - 0 1", "d3e5", -220),
    ("4k3/8/4p3/3b4/8/4N3/8/3RK3 w - - 0 1", "e3d5", 110),
])
def test_see_exact(fen, uci, expected):
    assert ex.see(chess.Board(fen), chess.Move.from_uci(uci)) == expected


def test_exchange_handles_promotion_capture():
    # Rb1?? axb1=V: kale bedava gidiyor
    board = chess.Board("4k3/8/8/8/8/8/p7/3RK3 w - - 0 1")
    board.push(chess.Move.from_uci("d1b1"))
    assert ex.exchange_on(board, chess.B1, chess.BLACK) > 300


# ---------------------------------------------------------------- catal

def test_real_fork_detected():
    assert "fork" in tactical("k3r3/8/8/1N6/8/8/8/6K1 w - - 0 1", "b5c7")


def test_fork_where_forker_is_captured_is_not_tactical():
    # Af7+ ... Kxf7 ile at aliniyor
    assert "fork" not in tactical("3q1r1k/6pp/8/6N1/8/8/8/6K1 w - - 0 1", "g5f7")


def test_king_is_not_a_forker_of_defended_pieces():
    assert "fork" not in keys("8/8/8/3p4/2n1n3/8/4K3/7k w - - 0 1", "e2d3")


# ---------------------------------------------------------------- baglama / sis

def test_static_pin_is_not_tactical():
    fen = "r1bqkbnr/ppp2ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1"
    found = keys(fen, "f1b5")
    assert "pin" not in tactical(fen, "f1b5")
    assert "pin_static" in found


def test_pin_where_pinned_piece_can_take_pinner():
    assert "pin" not in keys("rn1qkbnr/pp1bpppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1", "f1b5")


def test_skewer_with_defended_rear_is_not_tactical():
    assert "skewer" not in tactical("8/5p2/3k2p1/8/8/8/8/R5K1 w - - 0 1", "a1a6")


def test_castling_is_not_discovered_attack():
    assert "discovered_attack" not in keys(
        "r1bqk2r/ppp1bppp/2n5/3p4/5n2/2N5/PPPPB1PP/R1BQK2R w KQkq - 0 1", "e1g1")


# ---------------------------------------------------------------- arka sira / mat

def test_back_rank_requires_real_mate_threat():
    # Kd1 arka sirayi koruyor: mat tehdidi yok
    assert "back_rank" not in keys("4r1k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1", "e8e7")


def test_back_rank_mate_threat():
    # a2 piyonu a-hattini kapatiyor; Ke1 ile yeni Ke8 mati tehdidi dogar
    assert "back_rank" in keys("6k1/5ppp/8/8/8/8/P4PPP/R5K1 w - - 0 1", "a1e1")


def test_plain_check_is_not_mate_threat():
    found = keys("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "a1a8")
    assert "mate_threat" not in found and "check" in found


# ---------------------------------------------------------------- feda / geri alis

def test_own_sacrifice_is_not_hanging_piece():
    # Rd8+ feda: kendi kalesi "asili tas" diye raporlanmamali
    board = chess.Board("2q3k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1")
    motifs = tactics.describe_move(board, chess.Move.from_uci("d1d8"))
    assert all(m.key != "hanging_piece" for m in motifs)


def test_recapture_is_not_material_win():
    board = chess.Board("4k3/8/8/3n4/8/2N5/8/4K3 w - - 0 1")
    board.push(chess.Move.from_uci("c3d5"))     # Axd5
    prev = chess.Move.from_uci("c3d5")
    board2 = chess.Board("4k3/8/4p3/3n4/8/2N5/8/4K3 w - - 0 1")
    board2.push(prev)
    found = [m.key for m in tactics.describe_move(board2, chess.Move.from_uci("e6d5"), prev)]
    assert "material_win" not in found and "recapture" in found


def test_trapped_piece_not_reported_when_attacker_can_be_taken():
    assert "trapped_piece" not in keys("1r2k3/2p5/n1p5/8/1P1P4/P7/8/4K3 w - - 0 1", "b4b5")


# ---------------------------------------------------------------- ozellikler

def test_defended_piece_attacked_only_by_king_is_not_hanging():
    board = chess.Board("4nk2/5N2/6p1/4P3/7p/pB2B1PP/P3KP2/2R4R b - - 0 1")
    assert all(chess.square_name(h.square) != "f7" for h in hanging_pieces(board, chess.WHITE))


def test_undefended_pawn_is_hanging():
    board = chess.Board("4k3/8/8/3p4/4P3/8/8/4K3 b - - 0 1")
    assert any(chess.square_name(h.square) == "d5" for h in hanging_pieces(board, chess.BLACK))


def test_endgame_king_is_not_unsafe():
    assert king_safety(chess.Board("8/5pk1/6p1/8/3K4/8/5P2/r7 w - - 0 1"), chess.WHITE).score >= 80


def test_doubled_isolated_counting():
    ps = pawn_structure(chess.Board("4k3/8/8/P7/P7/8/8/4K3 w - - 0 1"), chess.WHITE)
    assert len(ps.doubled) == 1 and [chess.square_name(s) for s in ps.passed] == ["a5"]


def test_phase_uses_fen_not_move_stack():
    board = chess.Board("r2q1rk1/pp2bppp/2n1bn2/2pp4/3P4/2PBPN2/PP1N1PPP/R2QR1K1 w - - 4 20")
    board.push(chess.Move.from_uci("h2h3"))
    assert detect_phase(board)[0] == "middlegame"



def test_turkish_percentage_suffixes():
    from core.turkish import pct_case
    assert pct_case(79, "acc") == "%79'unu"
    assert pct_case(52, "acc") == "%52'sini"
    assert pct_case(30, "loc") == "%30'unda"
    assert pct_case(6, "poss") == "%6'sı"
    assert pct_case(100, "acc") == "%100'ünü"


def test_intel_statistics_helpers():
    from profiling.intel import confidence_level, likelihood_term, prob_greater, wilson
    lo, hi = wilson(5, 13)
    assert 0.15 < lo < 0.2 and 0.6 < hi < 0.7
    assert prob_greater(27, 34, 12, 23) > 0.95
    assert likelihood_term(0.5) == "yaklaşık eşit olasılıkla"
    assert confidence_level(3, 50) == "low" and confidence_level(40, 200) == "high"
    assert confidence_level(40, 200, coverage=0.5) == "medium"

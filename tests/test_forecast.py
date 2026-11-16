"""Tahmin mekaniginin testleri: kritik an, hamle/hat notu, ozet.

Calistirma:  .venv/bin/python -m pytest tests/test_forecast.py -q
"""
import chess
import pytest

from core import engine
from core import forecast as fc

needs_engine = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")


def after(*sans: str, fen: str = chess.STARTING_FEN) -> chess.Board:
    board = chess.Board(fen)
    for san in sans:
        board.push_san(san)
    return board


# ---------------------------------------------------------------- should_ask


def test_no_prompt_on_users_turn_or_quiet_opening():
    board = chess.Board()
    assert fc.should_ask(board, chess.WHITE) is None          # sira kullanicida
    assert fc.should_ask(after("e4"), chess.WHITE) is None    # sakin acilis


def test_mate_in_one_is_critical_without_engine():
    # Coban mati: beyaz Qxf7# yapabilir; kullanici siyah, sira beyazda.
    board = after("e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6")
    prompt = fc.should_ask(board, chess.BLACK)
    assert prompt and prompt["reason"] == "mate"
    assert "mat" in prompt["text"]
    assert "h5" in prompt["legal"] and "f7" in prompt["legal"]["h5"]


def test_hanging_piece_is_critical_but_recapture_is_not():
    # Siyah vezirini d4'te bedava birakti: kullanici siyah, beyaz alabilir.
    board = chess.Board("rnb1kbnr/pppp1ppp/8/4p3/3qP3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 0 4")
    prompt = fc.should_ask(board, chess.BLACK)
    assert prompt and prompt["reason"] == "hanging"
    # Esit degis-tokus: kullanici Bxc6 yapti; dxc6 geri alisi kritik degil.
    trade = after("e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6")
    assert fc.should_ask(trade, chess.WHITE) is None


def test_throttle_skips_back_to_back_prompts_but_not_mate():
    board = chess.Board("rnb1kbnr/pppp1ppp/8/4p3/3qP3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 0 4")
    assert fc.should_ask(board, chess.BLACK, last_asked_ply=board.ply() - 2) is None
    assert fc.should_ask(board, chess.BLACK, last_asked_ply=board.ply() - 4) is not None
    mate = after("e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6")
    assert fc.should_ask(mate, chess.BLACK, last_asked_ply=mate.ply() - 2)["reason"] == "mate"


def test_forced_reply_under_check():
    # Siyah sah e8, beyaz kale e1 sah cekiyor; siyahin az kacisi var.
    board = chess.Board("4k3/3ppp2/8/8/8/8/8/4R1K1 b - - 0 30")
    board.remove_piece_at(chess.E7)
    prompt = fc.should_ask(board, chess.WHITE)
    assert prompt and prompt["reason"] == "forced"
    assert str(board.legal_moves.count()) in prompt["text"]


def test_new_threat_and_recapture_choice():
    # Kullanici (beyaz) c4 ile d5'teki ata saldirdi: rakip nasil karsilayacak?
    board = chess.Board("r1bqkb1r/pppp1ppp/2n5/3n4/8/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 6")
    board.push_san("c4")
    prompt = fc.should_ask(board, chess.WHITE)
    assert prompt and prompt["reason"] == "defend" and "d5'teki at" in prompt["text"]
    # Esit degis-tokus: Nxd5 sonrasi siyah e6 piyonu ya da veziriyle geri alabilir.
    board = chess.Board("r2qkb1r/ppp2ppp/2n1p3/3n4/8/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 0 7")
    board.push_san("Nxd5")
    prompt = fc.should_ask(board, chess.WHITE)
    assert prompt and prompt["reason"] == "recapture" and "d5'teki" in prompt["text"]


def test_should_ask_rejects_bad_input():
    with pytest.raises(ValueError):
        fc.should_ask("e4", chess.WHITE)
    with pytest.raises(ValueError):
        fc.should_ask(chess.Board(), "mor")


# ---------------------------------------------------------------- score_move


def test_exact_candidate_and_miss_are_distinct():
    board = after("e4")
    exact = fc.score_move(board, "e7e5", "e7e5")
    assert exact["grade"] == "exact" and exact["points"] == 100
    lines = ["c7c5", "e7e5", "e7e6"]
    cand = fc.score_move(board, "c7c5", "e7e5", lines=lines)
    assert cand["grade"] == "candidate" and cand["rank"] == 1 and 50 <= cand["points"] < 100
    second = fc.score_move(board, "e7e6", "e7e5", lines=lines)
    assert second["grade"] == "candidate" and second["rank"] == 3 and second["points"] < cand["points"]
    miss = fc.score_move(board, "a7a6", "e7e5", lines=lines)
    assert miss["grade"] == "miss" and miss["points"] == 0
    assert "Tutmadı" in miss["text"]


def test_candidate_far_behind_best_is_not_a_candidate():
    board = after("e4")
    lines = [{"uci": "e7e5", "cp_white": 30}, {"uci": "f7f6", "cp_white": 260}]
    assert fc.score_move(board, "f7f6", "c7c5", lines=lines)["grade"] == "miss"
    close = [{"uci": "e7e5", "cp_white": 30}, {"uci": "c7c5", "cp_white": 40}]
    assert fc.score_move(board, "c7c5", "d7d6", lines=close)["grade"] == "candidate"


def test_same_idea_counts_as_candidate():
    # Ayni kareye ayni tas turuyla: Nbd2 / Nfd2.
    board = chess.Board("4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1")
    idea = fc.score_move(board, "b1d2", "f1d2")
    assert idea["grade"] == "candidate" and idea["idea"] == "same_target" and idea["points"] == 60
    # Ayni tasi farkli tasla almak.
    board = chess.Board("4k3/8/8/3p4/4P3/2N5/8/4K3 w - - 0 1")
    take = fc.score_move(board, "c3d5", "e4d5")
    assert take["grade"] == "candidate" and take["idea"] == "same_capture"
    # Dogru tas, yanlis hedef: kucuk teselli puani, yine iska.
    near = fc.score_move(chess.Board(), "g1h3", "g1f3")
    assert near["grade"] == "miss" and near["points"] == 10


def test_promotion_letter_defaults_to_queen():
    board = chess.Board("8/4P3/8/8/8/8/k7/4K3 w - - 0 1")
    assert fc.score_move(board, "e7e8", "e7e8q")["grade"] == "exact"


@pytest.mark.parametrize("pred,actual", [
    ("e2e4", "e7e5"),      # rakip siyah; e2e4 beyaz hamlesi, yasal degil
    ("zz", "e7e5"),        # okunamaz
    ("", "e7e5"),          # bos
    (None, "e7e5"),        # metin degil
    ("e7e5", "e7e4"),      # oynanan hamle yasal degil
])
def test_score_move_rejects_illegal_input(pred, actual):
    with pytest.raises(ValueError):
        fc.score_move(after("e4"), pred, actual)


def test_score_move_rejects_finished_game_and_bad_lines():
    mate = after("f3", "e5", "g4", "Qh4#")
    with pytest.raises(ValueError):
        fc.score_move(mate, "e1f2", "e1f2")
    with pytest.raises(ValueError):
        fc.score_move(after("e4"), "e7e5", "e7e5", lines="e7e5")
    with pytest.raises(ValueError):
        fc.score_move(after("e4"), "e7e5", "e7e5", lines=["e2e4"])


# ---------------------------------------------------------------- score_line


def test_line_graded_per_ply():
    board = after("e4")
    full = fc.score_line(board, ["e7e5", "g1f3", "b8c6"], ["e7e5", "g1f3", "b8c6"])
    assert full["grade"] == "exact" and full["held"] == 3 and full["points"] == 100
    assert [p["side"] for p in full["plies"]] == ["rakip", "sen", "rakip"]

    part = fc.score_line(board, ["e7e5", "g1f3", "b8c6", "f1b5"], ["e7e5", "g1f3", "d7d6", "d2d4"])
    assert part["held"] == 2 and part["length"] == 4
    assert [p["grade"] for p in part["plies"]] == ["exact", "exact", "miss", "miss"]
    assert part["plies"][3]["after_split"] and not part["plies"][2]["after_split"]
    assert part["grade"] == "candidate" and 0 < part["points"] < 100
    assert "ilk 2 hamlesi" in part["text"]

    miss = fc.score_line(board, ["c7c5", "g1f3"], ["e7e5", "f1c4"])
    assert miss["held"] == 0 and miss["grade"] == "miss" and miss["points"] == 0


def test_line_after_split_can_still_match_and_short_actual_line():
    board = after("e4")
    # Ilk hamle farkli (aday degil), ikinci yarim hamle ayni: held 0 ama not var.
    res = fc.score_line(board, ["e7e6", "d2d4"], ["c7c6", "d2d4"])
    assert res["held"] == 0 and res["plies"][1]["grade"] == "exact" and res["plies"][1]["after_split"]
    # Oyun erken bittiyse fazla tahmin notlanmaz.
    mate_line = fc.score_line(after("f3", "e5", "g4"), ["d8e7", "e1f2"], ["d8h4"])
    assert mate_line["length"] == 1 and mate_line["predicted_length"] == 2


def test_score_line_rejects_illegal_lines():
    board = after("e4")
    with pytest.raises(ValueError):
        fc.score_line(board, [], ["e7e5"])
    with pytest.raises(ValueError):
        fc.score_line(board, "e7e5", ["e7e5"])
    with pytest.raises(ValueError):
        fc.score_line(board, ["e7e5", "e7e5"], ["e7e5"])     # ikinci hamle tahmin hattinda yasal degil
    with pytest.raises(ValueError):
        fc.score_line(board, ["e7e5"], ["e2e4"])


# ---------------------------------------------------------------- summary


def test_summary_rates_and_intervals():
    records = ([{"grade": "exact", "points": 100, "reason": "hanging"}] * 3
               + [{"grade": "candidate", "points": 60, "reason": "tactic"}] * 2
               + [{"grade": "miss", "points": 0, "reason": "tactic"}] * 5
               + [{"grade": "skip"}])
    s = fc.summary(records)
    assert s["n"] == 10 and s["skipped"] == 1
    assert s["grades"]["exact"]["k"] == 3 and s["grades"]["miss"]["k"] == 5
    assert s["hit"]["k"] == 5 and s["hit"]["rate"] == 0.5
    assert 0 < s["hit"]["low"] < 0.5 < s["hit"]["high"] < 1
    assert s["by_reason"]["tactic"]["n"] == 7 and s["by_reason"]["tactic"]["hit"]["k"] == 2
    assert s["points"] == 42.0
    assert "10 tahminin 5 tanesi" in s["text"]


def test_summary_accepts_line_results_and_empty():
    line = fc.score_line(after("e4"), ["e7e5", "g1f3"], ["e7e5", "f1c4"])
    s = fc.summary([line])
    assert s["n"] == 1 and s["hit"]["k"] == 1
    empty = fc.summary([])
    assert empty["n"] == 0 and empty["hit"]["low"] == 0.0 and empty["hit"]["high"] == 1.0
    with pytest.raises(ValueError):
        fc.summary([{"grade": "harika"}])
    with pytest.raises(ValueError):
        fc.summary(None)


# ---------------------------------------------------------------- motorla


@needs_engine
def test_engine_lines_make_candidates():
    pool = engine.EnginePool(size=1, name="forecast-test")
    try:
        board = after("e4", "e5", "Nf3")
        ev = pool.evaluate(board, "scan", multipv=3)
        top = ev.best_move.uci()
        other = next(m.uci() for m in board.legal_moves if m.uci() != top
                     and all(line.move.uci() != m.uci() for line in ev.lines))
        res = fc.score_move(board, top, other, lines=ev)
        assert res["grade"] == "candidate" and res["rank"] == 1
        bad = fc.score_move(board, "g7g5", other, lines=ev.lines) if other != "g7g5" else None
        assert bad is None or bad["grade"] == "miss"
    finally:
        pool.close()


@needs_engine
def test_engine_sharpens_should_ask():
    pool = engine.EnginePool(size=1, name="forecast-test")
    try:
        # Bedava vezir: motor da ayni alisi one cikarir.
        board = chess.Board("rnb1kbnr/pppp1ppp/8/4p3/3qP3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 0 4")
        prompt = fc.should_ask(board, chess.BLACK, pool)
        assert prompt and prompt["reason"] in ("hanging", "only_move")
        # Sakin, dengeli acilis: motorla da soru yok.
        assert fc.should_ask(after("e4", "e5", "Nf3"), chess.WHITE, pool) is None
    finally:
        pool.close()

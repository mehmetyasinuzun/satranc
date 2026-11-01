import chess
import pytest

from core import engine, tablebase

KRK = "8/8/8/8/8/2k5/8/K6R w - - 0 1"
RESPONSE = {
    "dtz": 27, "dtm": 27, "category": "win",
    "moves": [
        {"uci": "h1d1", "san": "Rd1", "dtz": -26, "dtm": -26, "category": "loss"},
        {"uci": "h1h4", "san": "Rh4", "dtz": -26, "dtm": -26, "category": "loss"},
        {"uci": "a1b1", "san": "Kb1", "dtz": 0, "dtm": None, "category": "draw"},
    ],
}


@pytest.fixture()
def online(monkeypatch):
    calls = []

    def fake_fetch(fen_key):
        calls.append(fen_key)
        return RESPONSE

    monkeypatch.setenv("SATRANC_TABLEBASE", "1")
    monkeypatch.setattr(tablebase, "_fetch", fake_fetch)
    monkeypatch.setattr(tablebase, "_memory", {})
    monkeypatch.setattr(tablebase, "_store", None)
    return calls


def test_applicable_only_small_positions_without_castling():
    assert tablebase.applicable(chess.Board(KRK))
    assert not tablebase.applicable(chess.Board())
    assert not tablebase.applicable(chess.Board("4k3/8/8/8/8/8/8/R3K3 w Q - 0 1"))


def test_to_eval_turns_categories_into_scores():
    board = chess.Board(KRK)
    result = tablebase.to_eval(board, RESPONSE, engine.get_profile("scan"), multipv=3)
    assert result.best_move == chess.Move.from_uci("h1d1")
    assert engine.mate_distance(result.cp_white) == 14 and result.cp_white > 0
    assert [line.cp_white for line in result.lines][2] == 0

    black = chess.Board("8/8/8/8/8/2K5/8/k6r b - - 0 1")
    mirrored = tablebase.to_eval(black, RESPONSE, engine.get_profile("scan"))
    assert mirrored.cp_white < 0


def test_correct_evals_replaces_engine_and_caches(online):
    board = chess.Board(KRK)
    prof = engine.get_profile("scan")
    guess = engine.PositionEval(fen=board.fen(), turn=board.turn, depth=10,
                                lines=[engine.EngineLine(rank=1, cp_white=300, pv=[], depth=10)])
    evals = [guess]
    assert tablebase.correct_evals([board], evals, prof, budget=5) == 1
    assert engine.is_mate_score(evals[0].cp_white)
    tablebase.correct_evals([board], [guess], prof, budget=0)
    assert online == ["8/8/8/8/8/2k5/8/K6R w - -"]


def test_summary_and_offline_fallback(online, monkeypatch):
    summary = tablebase.summary(chess.Board(KRK))
    assert summary["category"] == "win" and summary["moves"][0]["san"] == "Rd1"
    assert summary["moves"][0]["category"] == "win" and summary["moves"][2]["category"] == "draw"

    monkeypatch.setattr(tablebase, "_memory", {})
    monkeypatch.setattr(tablebase, "_fetch", lambda fen_key: None)
    assert tablebase.summary(chess.Board(KRK)) is None


def test_disabled_by_environment(monkeypatch):
    monkeypatch.setenv("SATRANC_TABLEBASE", "0")
    assert tablebase.probe(chess.Board(KRK)) is None

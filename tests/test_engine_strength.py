"""Insana benzer guc modeli: hedefler, secim kurallari, motorla kalibrasyon.

Tam kalibrasyon olcumu uzun surer (her seviye icin yuzlerce hamle); varsayilan
calistirmada yalnizca iki uc seviye karsilastirilir. Tam olcum:

    SATRANC_CALIBRATION=1 .venv/bin/python -m pytest tests/test_engine_strength.py -q -k calibration
"""
import math
import os
import statistics

import chess
import chess.engine
import pytest

from core import engine, humanlike


def _level(elo):
    return humanlike.level_for(elo)


# ---------------------------------------------------------------- hedefler ve seviyeler


def test_targets_interpolate_and_fall_with_rating():
    assert humanlike.target(600)["acpl"] == 107.7
    assert humanlike.target(2500)["blunders"] == 4.2
    mid = humanlike.target(1250)
    assert 79.4 > mid["acpl"] > 60.6
    rows = [humanlike.target(lv.elo) for lv in humanlike.LEVELS]
    for a, b in zip(rows, rows[1:]):
        assert a["acpl"] > b["acpl"] and a["blunders"] > b["blunders"]
        assert a["only_move"] < b["only_move"]


def test_levels_cover_600_to_2400_and_strengths_follow():
    elos = [lv.elo for lv in humanlike.LEVELS]
    assert elos == list(range(600, 2401, 200))
    # Gozden kacirma (buyuk hata) olasiligi dereceyle kesin duser; dikkatli moddaki
    # sicaklik serbest (ust seviyede kayip cogunlukla kucuk hatalardan gelir).
    lapses = [lv.lapse for lv in humanlike.LEVELS]
    assert lapses == sorted(lapses, reverse=True) and len(set(lapses)) == len(lapses)
    assert all(lv.temperature > 0 for lv in humanlike.LEVELS)
    assert [s.elo for s in engine.STRENGTHS] == elos + [None]
    assert engine.strength_for(700).elo in (600, 800)
    assert engine.strength_for(1500).elo in (1400, 1600)
    assert engine.strength_for(None).key == "max"


# ---------------------------------------------------------------- secim (motorsuz)


def _scored(board, values):
    """values: san -> cp (hamleyi yapan acisindan); kalanlar en kotu degerle."""
    out = [(board.parse_san(san), cp) for san, cp in values.items()]
    floor = min(cp for _, cp in out) - 50
    named = {m for m, _ in out}
    out += [(m, floor) for m in board.legal_moves if m not in named]
    return sorted(out, key=lambda kv: (-kv[1], kv[0].uci()))


def _middlegame():
    board = chess.Board()
    for san in "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O".split():
        board.push_san(san)
    return board, _scored(board, {"Re1": 40, "h3": 35, "Bg5": 30, "b4": 10, "Ng5": -60, "Bxf7+": -250})


def test_pick_is_deterministic_per_seed():
    board, scored = _middlegame()
    lv = _level(1200)
    first = humanlike.pick(board, scored, lv, "game:7:14")
    assert all(humanlike.pick(board, scored, lv, "game:7:14")["move"] == first["move"] for _ in range(5))
    moves = {humanlike.pick(board, scored, lv, f"game:{i}:14")["move"] for i in range(40)}
    assert len(moves) > 1          # farkli oyunlarda farkli hamleler mumkun


def test_lower_levels_lose_more_on_average():
    board, scored = _middlegame()
    means = []
    for lv in humanlike.LEVELS:
        losses = [humanlike.pick(board, scored, lv, f"s{i}")["loss_cp"] for i in range(400)]
        means.append(statistics.mean(losses))
    assert means == sorted(means, reverse=True), means
    assert means[0] > 2 * means[-1]


def test_only_move_rate_follows_level():
    board = chess.Board("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1")
    scored = _scored(board, {"Ra8#": 1500, "h3": 0})
    for elo in (600, 2400):
        lv = _level(elo)
        found = sum(humanlike.pick(board, scored, lv, f"m{i}")["kind"] == "only" for i in range(600)) / 600
        assert abs(found - lv.only_move) < 0.07, (elo, found, lv.only_move)


def test_plausibility_prefers_recapture_and_avoids_aimless_moves():
    board = chess.Board()
    for san in "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6".split():
        board.push_san(san)
    assert humanlike.plausibility(board, board.parse_san("dxc6")) > 3
    quiet = chess.Board()
    for san in "e4 e5 Nf3 Nc6".split():
        quiet.push_san(san)
    assert humanlike.plausibility(quiet, quiet.parse_san("a3")) < 1
    assert humanlike.plausibility(quiet, quiet.parse_san("Ke2")) < 0.5


def test_lapse_picks_a_real_oversight():
    board, scored = _middlegame()
    lv = _level(600)
    picks = [humanlike.pick(board, scored, lv, f"o{i}") for i in range(600)]
    lapses = [p for p in picks if p["kind"] == "lapse"]
    assert lapses and all(p["loss_cp"] >= humanlike.OVERSIGHT_MIN for p in lapses)
    assert abs(len(lapses) / len(picks) - lv.lapse) < 0.1


def test_pressure_raises_errors():
    board, scored = _middlegame()
    lv = _level(1600)
    calm = statistics.mean(humanlike.pick(board, scored, lv, f"p{i}")["loss_cp"] for i in range(500))
    rushed = statistics.mean(humanlike.pick(board, scored, lv, f"p{i}", pressure=1.0)["loss_cp"] for i in range(500))
    assert rushed > calm


def test_forced_move_and_empty_input():
    # Sah cekilmis, tek yasal hamle: Kxg8 yasal degil (f7 sahi korur) -> Kh7.
    board = chess.Board("6Rk/5K2/8/8/8/8/8/8 b - - 0 1")
    scored = [(m, 0) for m in board.legal_moves]
    assert len(scored) == 1
    assert humanlike.pick(board, scored, _level(600), "x")["kind"] == "forced"
    with pytest.raises(ValueError):
        humanlike.pick(board, [], _level(600), "x")


# ---------------------------------------------------------------- motorla

needs_engine = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")


@pytest.fixture(scope="module")
def raw_engine():
    if not engine.engine_available():
        pytest.skip("Stockfish yok")
    e = chess.engine.SimpleEngine.popen_uci(engine.find_engine())
    e.configure({"Threads": 1, "Hash": 32})
    yield e
    e.quit()


@needs_engine
def test_scored_moves_cover_all_legal_moves_and_repeat(raw_engine):
    board, _ = _middlegame()
    first = humanlike.scored_moves(raw_engine, board, 20_000)
    assert {m for m, _ in first} == set(board.legal_moves)
    assert first == humanlike.scored_moves(raw_engine, board, 20_000)   # temiz karma tablosu


@needs_engine
def test_pool_play_is_seeded_and_legal():
    # Etkilesimli havuz gibi 2 izlekli motor: insan modeli yine de tekrarlanabilir olmali.
    pool = engine.EnginePool(size=1, threads_per_engine=2, name="strength-test")
    try:
        board, _ = _middlegame()
        a = pool.play(board, elo=1200, seed="g1:12")
        others = [pool.play(board, elo=1200, seed="g1:12") for _ in range(3)]
        assert all(o.move == a.move for o in others) and board.is_legal(a.move)
        assert all(o.info["humanlike"]["cp"] == a.info["humanlike"]["cp"] for o in others)
        assert a.info["humanlike"]["level"] == 1200
        full = pool.play(board, elo=None, movetime_ms=50)
        assert board.is_legal(full.move)
    finally:
        pool.close()


def _measure(raw, elo, games, plies, depth, seeds=(0,)):
    def score(board):
        info = raw.analyse(board, chess.engine.Limit(depth=depth))
        return engine.pov_cp(info["score"], board.turn)

    def play(board, e, seed):
        lv = humanlike.level_for(e)
        return humanlike.pick(board, humanlike.scored_moves(raw, board, lv.nodes), lv, seed)["move"]

    return humanlike.measure(play, score, elo, games=games, plies=plies, seeds=seeds)


@needs_engine
def test_extreme_levels_are_ordered(raw_engine):
    low = _measure(raw_engine, 600, games=2, plies=24, depth=8)
    high = _measure(raw_engine, 2400, games=2, plies=24, depth=8)
    assert low["acpl"] > high["acpl"] + 30, (low, high)


#: Kalibrasyon toleranslari (ekip liderinin karari, core/humanlike.py belgesinde):
#: 600-1400'de buyuk hata orani onceliklidir (acemiyi acemi yapan budur); ACPL
#: hedefin en fazla %25 ustune, %15 altina cikabilir, buyuk hata hedefin %20'si
#: (en az 2 puan) icinde kalmali. 1600-2400'de ACPL hedefin %15'i icinde; buyuk hata
#: orani kucuk ve gurultulu oldugu icin %30 (en az 2 puan) icinde. Her bant olcumun
#: kendi standart hatasinin iki kati kadar genisletilir (32 oyunda ACPL icin 4-6 cp):
#: 16 oyunluk olcumde ayni parametreler hedefin %10-30 ustune ya da altina oynuyordu.
LOW_LEVELS = 1400


def _within(row) -> list[str]:
    t, problems = row["target"], []
    if row["elo"] <= LOW_LEVELS:
        lo, hi, bl_tol = 0.85, 1.25, 0.20
    else:
        lo, hi, bl_tol = 0.85, 1.15, 0.30
    noise = 2 * row["acpl_se"]
    if not lo * t["acpl"] - noise <= row["acpl"] <= hi * t["acpl"] + noise:
        problems.append(f"acpl {row['acpl']} hedef {t['acpl']}")
    p = row["blunders"] / 100
    bl_noise = 2 * 100 * math.sqrt(max(p * (1 - p), 0.0) / max(1, row["moves"]))
    if abs(row["blunders"] - t["blunders"]) > max(2.0, bl_tol * t["blunders"]) + bl_noise:
        problems.append(f"buyuk hata {row['blunders']} hedef {t['blunders']}")
    return problems


full_calibration = pytest.mark.skipif(os.environ.get("SATRANC_CALIBRATION") != "1",
                                      reason="Tam kalibrasyon: SATRANC_CALIBRATION=1")


@needs_engine
@full_calibration
def test_calibration_curve_matches_targets(raw_engine):
    rows = []
    for lv in humanlike.LEVELS:
        row = _measure(raw_engine, lv.elo, games=16, plies=60, depth=12, seeds=(0, 1))
        print(row)
        rows.append(row)
    for row in rows:
        assert not _within(row), (row, _within(row))
    # Monoton: 400 puan arayla kesin; komsu seviyeler olcum gurultusu (1,5 SE) icinde.
    for a, b in zip(rows, rows[2:]):
        assert a["acpl"] > b["acpl"], (a, b)
    for a, b in zip(rows, rows[1:]):
        assert a["acpl"] > b["acpl"] - 1.5 * max(a["acpl_se"], b["acpl_se"]), (a, b)
    blunders = [r["blunders"] for r in rows]
    for a, b in zip(blunders, blunders[2:]):
        assert a > b, blunders


#: Komsu seviye maci: 48 oyun, skorun standart hatasi ~%6-7.
MATCH_GAMES = 48


@needs_engine
@full_calibration
def test_adjacent_levels_beat_each_other(raw_engine):
    scorer = chess.engine.SimpleEngine.popen_uci(engine.find_engine())
    try:
        def score(board):
            return engine.pov_cp(scorer.analyse(board, chess.engine.Limit(depth=10))["score"], board.turn)

        def play(board, e, seed):
            return humanlike.choose_move(raw_engine, board, e, seed=seed)["move"]

        for weak, strong in zip(humanlike.LEVELS, humanlike.LEVELS[1:]):
            result = humanlike.match(play, score, strong.elo, weak.elo, games=MATCH_GAMES)
            print(result)
            assert result["score"] > 0.5, result
    finally:
        scorer.quit()

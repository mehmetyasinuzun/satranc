"""Oyun tarzi: eksen puanlari, pay kurali, capa kurali, ATT&CK benzetmesi, acilis egilimi.

Puanlama testleri motor istemez (aday hatlar elle kurulur); gercek adaylarla
ayrisma testi Stockfish varsa calisir.
"""
import itertools
import math

import chess
import pytest

from core import engine, style
from core.engine import EngineLine


def _board(san: str, fen: str | None = None) -> chess.Board:
    board = chess.Board(fen) if fen else chess.Board()
    for s in san.split():
        board.push_san(s)
    return board


def _line(board: chess.Board, san: str, wp: float, rank: int = 1) -> EngineLine:
    """Hamleyi yapan acisindan ``wp`` kazanma sansli tek hamlelik aday."""
    move = board.parse_san(san)
    cp = int(round(-math.log(100.0 / wp - 1.0) / engine._WP_K))   # cp_to_wp'nin tam tersi
    return EngineLine(rank=rank, cp_white=cp if board.turn == chess.WHITE else -cp, pv=[move], depth=12)


# ---------------------------------------------------------------- eksenler


def test_sacrifice_axis_sees_gambit():
    board = _board("e4 e5")
    assert style.axis_scores(board, board.parse_san("f4"))["sacrifice"] > 0.3
    assert style.axis_scores(board, board.parse_san("Nf3"))["sacrifice"] == 0.0


def test_space_axis_prefers_pawn_storm():
    # Beyaz sahi g1'de, siyah sahi g8'de: g/h piyon firtinasi.
    board = chess.Board("r1bq1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R2QK2R w KQ - 0 9")
    storm = style.axis_scores(board, board.parse_san("h4"))["space"]
    quiet = style.axis_scores(board, board.parse_san("a3"))["space"]
    assert storm > quiet


def test_king_attack_axis_rewards_check_and_pressure():
    board = chess.Board("r1bq1rk1/ppp2ppp/2n2n2/3pp3/1bB1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7")
    attack = style.axis_scores(board, board.parse_san("Bg5"))["king_attack"]
    retreat = style.axis_scores(board, board.parse_san("Bb3"))["king_attack"]
    assert attack >= retreat


def test_trap_axis_engine_declined_bait():
    # g4 piyonu birakir; motorun varyanti yemi almiyorsa (Nxg4 yerine h6) yem zehirli sayilir.
    board = chess.Board("r1bq1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R2QK2R w KQ - 0 9")
    g4 = board.parse_san("g4")
    declined = [g4, chess.Move.from_uci("h7h6")]
    accepted = [g4, chess.Move.from_uci("f6g4")]
    assert style.axis_scores(board, g4, declined)["trap"] >= 0.5
    assert style.axis_scores(board, g4, accepted)["trap"] < 0.5


def test_trap_axis_detects_poisoned_bait():
    # Fil b7'ye gider: Vxb7 "bedava" fil alir ama veziri e8'den ayirir, Re8# gelir.
    board = chess.Board("6k1/3q1ppp/8/8/4B3/8/5PPP/4R1K1 w - - 0 1")
    assert style.axis_scores(board, board.parse_san("Bb7"))["trap"] == 1.0
    assert style.axis_scores(board, board.parse_san("h3"))["trap"] == 0.0


def test_trap_axis_ignores_plain_loss():
    # Kale d1'e sah cekerek gider, vezir alir: yem degil, sadece kayip. Vezire
    # saldirdigi icin en fazla "soru sormak" kademesi (0,25) kalir.
    board = chess.Board("3r2k1/5ppp/8/8/8/8/5PPP/1Q4K1 b - - 0 1")
    assert style.axis_scores(board, board.parse_san("Rd1+"))["trap"] <= 0.25


def test_restriction_axis_counts_lost_mobility():
    board = chess.Board("7k/8/8/6K1/8/8/8/R7 w - - 0 1")
    tight = style.axis_scores(board, board.parse_san("Kg6"))["restriction"]
    loose = style.axis_scores(board, board.parse_san("Kf4"))["restriction"]
    assert tight > loose == 0.0


def test_simplify_axis_uses_line_and_rejects_material_loss():
    board = chess.Board("8/2k5/3q4/8/8/3Q4/8/3K4 w - - 0 1")
    move = board.parse_san("Qxd6+")
    assert style.axis_scores(board, move, [move, chess.Move.from_uci("c7d6")])["simplify"] == 1.0
    # Varyantta materyal kaybediliyorsa sadelesme sayilmaz.
    lose = chess.Board("4k3/8/3q4/8/8/8/4Q3/4K3 w - - 0 1")
    blunder = lose.parse_san("Qe5+")
    assert style.axis_scores(lose, blunder, [blunder, chess.Move.from_uci("d6e5")])["simplify"] == 0.0
    quiet = chess.Board().parse_san("e4")
    assert style.axis_scores(chess.Board(), quiet)["simplify"] == 0.0


def test_axis_scores_rejects_illegal_move():
    with pytest.raises(ValueError):
        style.axis_scores(chess.Board(), chess.Move.from_uci("e2e5"))


# ---------------------------------------------------------------- secim


def _middlegame():
    board = _board("e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O")
    lines = [
        _line(board, "Re1", 54.0, 1),
        _line(board, "h3", 53.5, 2),
        _line(board, "b4", 52.0, 3),
        _line(board, "Bg5", 51.0, 4),
        _line(board, "Ng5", 44.0, 5),     # pay disi
    ]
    return board, lines


def test_choose_never_leaves_margin():
    board, lines = _middlegame()
    for key, spec in style.PROFILES.items():
        for margin in (0.0, 1.0, 2.5, 4.0):
            r = style.choose(board, lines, spec["weights"], margin_wp=margin)
            assert r["cost_wp"] <= margin + 1e-6, (key, margin, r)
            assert r["uci"] != board.parse_san("Ng5").uci()


def test_choose_zero_margin_and_neutral_play_best():
    board, lines = _middlegame()
    best = lines[0].move.uci()
    assert style.choose(board, lines, style.PROFILES["destructive"]["weights"], margin_wp=0)["uci"] == best
    r = style.choose(board, lines, style.NEUTRAL)
    assert r["uci"] == best and not r["styled"]


def test_choose_single_candidate_returns_it():
    board, lines = _middlegame()
    r = style.choose(board, lines[:1], style.PROFILES["trapper"]["weights"])
    assert r["uci"] == lines[0].move.uci() and r["candidates"] == 1 and "tek aday" in r["reason"]


def test_choose_is_deterministic_and_seed_breaks_ties():
    board, lines = _middlegame()
    w = style.PROFILES["maneuverer"]["weights"]
    first = style.choose(board, lines, w)
    for _ in range(3):
        again = style.choose(board, list(reversed(lines)), w)
        assert again == first
    # Ayni puanli iki aday: seed'e gore secim degisebilir ama her seed kendi icinde sabit.
    tied = [_line(board, "a3", 50.0, 1), _line(board, "a4", 50.0, 2)]
    zero = {"restriction": 1.0}   # iki kenar piyonu da kisitlamada esit (0)
    picks = {s: style.choose(board, tied, zero, seed=s)["uci"] for s in range(12)}
    assert all(style.choose(board, tied, zero, seed=s)["uci"] == u for s, u in picks.items())
    assert style.choose(board, tied, zero)["uci"] == "a2a3"          # seed yok: motor sirasi


def test_choose_keeps_forced_mate():
    board = chess.Board("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1")
    mate = EngineLine(rank=1, cp_white=engine.MATE_BASE - engine.MATE_STEP, pv=[board.parse_san("Ra8#")],
                      depth=10, mate=1)
    other = EngineLine(rank=2, cp_white=engine.MATE_BASE - 5 * engine.MATE_STEP,
                       pv=[board.parse_san("h4")], depth=10, mate=5)
    r = style.choose(board, [other, mate], style.PROFILES["stormer"]["weights"])
    assert r["uci"] == "a1a8" and "mat" in r["reason"]


def test_choose_never_walks_into_mate():
    board, _ = _middlegame()
    good = _line(board, "Re1", 52.0, 1)
    doomed = EngineLine(rank=2, cp_white=-(engine.MATE_BASE - 3 * engine.MATE_STEP),
                        pv=[board.parse_san("Ng5")], depth=10, mate=-3)
    r = style.choose(board, [good, doomed], style.PROFILES["destructive"]["weights"], margin_wp=100)
    assert r["uci"] == good.move.uci()


def test_choose_accepts_position_eval_and_skips_bad_lines():
    board, lines = _middlegame()
    ev = engine.PositionEval(fen=board.fen(), turn=board.turn, depth=12,
                             lines=[EngineLine(rank=9, cp_white=0, pv=[], depth=1),
                                    EngineLine(rank=8, cp_white=0, pv=[chess.Move.from_uci("a7a5")], depth=1)]
                             + lines)
    r = style.choose(board, ev, style.PROFILES["stormer"]["weights"])
    assert r["uci"] in {ln.move.uci() for ln in lines}
    with pytest.raises(ValueError):
        style.choose(board, [], style.NEUTRAL)


def test_choose_result_shape_and_turkish_reason():
    board, lines = _middlegame()
    r = style.choose(board, lines, style.PROFILES["stormer"]["weights"])
    assert set(r) >= {"move", "uci", "san", "axes", "style_score", "cost_wp", "reason", "best_uci", "styled"}
    assert set(r["axes"]) == set(style.AXES)
    assert r["reason"].endswith(".")
    if r["styled"]:
        assert "kazanma şansı" in r["reason"] and "%" in r["reason"]


def test_profiles_diverge_on_hand_built_candidates():
    board, lines = _middlegame()
    picks = {k: style.choose(board, lines, s["weights"])["uci"] for k, s in style.PROFILES.items()}
    assert len(set(picks.values())) >= 2, picks


# ---------------------------------------------------------------- ATT&CK benzetmesi


def test_weights_from_tactics_empty_is_neutral():
    out = style.weights_from_tactics({})
    assert out["neutral"] and not any(out["weights"].values())
    assert style.weights_from_tactics(None)["weights"] == style.NEUTRAL


def test_weights_from_tactics_scale_invariant_and_documented():
    small = style.weights_from_tactics({"impact": 2, "execution": 1})
    big = style.weights_from_tactics({"impact": 200, "execution": 100})
    assert small["weights"] == big["weights"]
    assert abs(sum(small["weights"].values()) - 1.0) < 1e-3
    assert small["weights"]["sacrifice"] > small["weights"]["restriction"]
    assert small["drivers"]["sacrifice"][0]["tactic"] == "impact"
    assert "benzetme" in small["note"]


def test_weights_from_tactics_mapping_directions():
    evasive = style.weights_from_tactics({"defense-evasion": 10, "persistence": 6})["weights"]
    assert max(evasive, key=evasive.get) == "restriction"
    probing = style.weights_from_tactics({"initial_access": 5, "Reconnaissance": 4})["weights"]
    assert max(probing, key=probing.get) == "trap"
    out = style.weights_from_tactics({"impact": 3, "bogus-tactic": 9, "execution": 0})
    assert out["ignored"] == ["bogus-tactic"] and out["total"] == 3
    with pytest.raises(ValueError):
        style.weights_from_tactics({"impact": "çok"})


def test_tactic_table_rows_sum_to_one():
    for tactic, row in style.TACTIC_AXES.items():
        assert abs(sum(row.values()) - 1.0) < 1e-9, tactic
        assert set(row) <= set(style.AXES)
        assert tactic in style.TACTIC_LABELS


# ---------------------------------------------------------------- tanim ve acilis


def test_describe_matches_archetypes():
    for key, spec in style.PROFILES.items():
        d = style.describe(spec["weights"])
        assert d["archetype"] == key and d["label"] == spec["label"]
    neutral = style.describe(style.NEUTRAL)
    assert neutral["label"] == "Dengeli" and neutral["archetype"] is None
    mixed = style.describe({"sacrifice": 1, "restriction": 1})
    assert mixed["label"] and mixed["description"].endswith(".")


def test_opening_bias_gambit_vs_solid():
    board = _board("e4 e5")
    book = [{"uci": "g1f3", "name": "King's Knight Opening", "popularity": 50},
            {"uci": "f2f4", "name": "King's Gambit", "popularity": 5},
            {"uci": "b1c3", "name": "Vienna Game", "popularity": 10}]
    sharp = style.opening_bias(style.PROFILES["destructive"]["weights"], book, board=board)
    assert sharp[0]["uci"] == "f2f4"
    neutral = style.opening_bias(style.NEUTRAL, book, board=board)
    assert [r["uci"] for r in neutral] == ["g1f3", "b1c3", "f2f4"]
    by_name = style.opening_bias({"simplify": 1}, [
        {"uci": "e4d5", "name": "French Defense: Exchange Variation", "popularity": 1},
        {"uci": "e4e5", "name": "French Defense: Advance Variation", "popularity": 9}])
    assert by_name[0]["uci"] == "e4d5"
    assert style.opening_bias(style.NEUTRAL, []) == []


def test_opening_bias_accepts_book_continuations():
    from core import openings
    board = _board("e4 e5")
    conts = openings.book().continuations(board)
    if not conts:
        pytest.skip("Açılış kitabı yok")
    ranked = style.opening_bias(style.PROFILES["destructive"]["weights"], conts, board=board)
    assert {r["uci"] for r in ranked} == {c.uci for c in conts}
    assert ranked == style.opening_bias(style.PROFILES["destructive"]["weights"], conts, board=board)


# ---------------------------------------------------------------- ortalamaya gore agirlik

_POPULATION = [
    {"discovery": 6, "collection": 5, "execution": 4, "persistence": 3, "impact": 1},
    {"discovery": 5, "collection": 6, "execution": 3, "persistence": 4, "impact": 1},
    {"discovery": 7, "collection": 4, "execution": 4, "persistence": 3, "impact": 0},
    {"discovery": 6, "collection": 5, "execution": 5, "persistence": 2, "impact": 1},
]


def test_baseline_from_profiles_mean_and_sd():
    base = style.baseline_from_profiles(_POPULATION + [{}])
    assert base["groups"] == 4
    assert abs(sum(base["mean"].values()) - 1.0) < 1e-4
    assert base["sd"]["discovery"] > 0
    with pytest.raises(ValueError):
        style.baseline_from_profiles([{}, {"bogus": 3}])


def test_relative_weights_follow_over_use_not_absolute_share():
    base = style.baseline_from_profiles(_POPULATION)
    # Mutlak payda kesif yine en buyuk; ama ortalamaya gore fazla kullanilan yikim.
    group = {"discovery": 6, "collection": 4, "execution": 3, "persistence": 3, "impact": 6}
    absolute = style.weights_from_tactics(group)
    relative = style.weights_from_tactics(group, baseline=base)
    assert relative["relative"] and not absolute["relative"]
    assert max(relative["weights"], key=relative["weights"].get) == "sacrifice"
    assert max(absolute["weights"], key=absolute["weights"].get) != "sacrifice"
    assert relative["over_used"][0]["tactic"] == "impact"
    assert relative["drivers"]["sacrifice"][0]["tactic"] == "impact"
    assert "ortalama" in relative["text"] and "benzetme" in relative["note"]
    # Ortalama grubun kendisi notr cikar (fark yok).
    typical = style.weights_from_tactics(_POPULATION[0], baseline=base)
    assert not typical["over_used"] or typical["over_used"][0]["z"] < 2


def test_relative_weights_shrink_small_groups():
    base = style.baseline_from_profiles(_POPULATION)
    small = style.weights_from_tactics({"impact": 2, "discovery": 1}, baseline=base)
    big = style.weights_from_tactics({"impact": 200, "discovery": 100}, baseline=base)
    assert small["over_used"][0]["z"] < big["over_used"][0]["z"]
    assert style.weights_from_tactics({}, baseline=base)["neutral"]


def test_v18_tactics_are_mapped():
    assert "stealth" in style.TACTIC_AXES and "defense-impairment" in style.TACTIC_AXES
    assert style.weights_from_tactics({"stealth": 3})["ignored"] == []


def _dossier_groups():
    adversary = pytest.importorskip("core.adversary")
    try:
        groups = [g for g in adversary.all_groups() if g.get("has_dossier")]
    except Exception as exc:  # noqa: BLE001 - veri yoksa testi atla
        pytest.skip(f"Düşman verisi yok: {exc}")
    if not groups:
        pytest.skip("Türkçe dosyalı grup yok")
    base = style.adversary_baseline()
    return {g["name"]: style.weights_from_tactics(adversary.tactic_profile(g["id"]), baseline=base)
            for g in groups}


def test_real_groups_spread_over_archetypes():
    out = _dossier_groups()
    for o in out.values():
        if not o["neutral"]:
            assert o["over_used"] or o["leaning"], o["text"]
            assert "belirgin bir tarz yok" not in o["text"]
    labels = [style.describe(o["weights"])["archetype"] for o in out.values()]
    counts = {a: labels.count(a) for a in set(labels)}
    assert len(counts) >= 4, counts
    assert max(counts.values()) <= 0.4 * len(labels), counts


# ---------------------------------------------------------------- capa (guc seviyesi)


def _anchor_setup():
    board, _ = _middlegame()
    lines = [
        _line(board, "Re1", 60.0, 1),
        _line(board, "h3", 55.0, 2),       # capa
        _line(board, "b4", 53.0, 3),
        _line(board, "Bg5", 57.5, 4),
        _line(board, "Ng5", 49.0, 5),      # capa'ya gore pay disi
    ]
    return board, lines, board.parse_san("h3")


def test_anchored_stays_within_margin_both_ways():
    board, lines, anchor = _anchor_setup()
    for key, spec in style.PROFILES.items():
        for margin in (0.0, 2.0, 4.0):
            r = style.choose_anchored(board, anchor, lines, spec["weights"], margin_wp=margin)
            assert abs(r["drift_wp"]) <= margin + 1e-6, (key, margin, r)
            assert r["uci"] != board.parse_san("Ng5").uci()
            if margin < 2.5:
                assert r["uci"] != board.parse_san("Re1").uci()     # cok daha iyi: guc artardi


def test_anchored_neutral_and_unknown_anchor_keep_strength():
    board, lines, anchor = _anchor_setup()
    assert style.choose_anchored(board, anchor, lines, style.NEUTRAL)["uci"] == anchor.uci()
    other = board.parse_san("a3")
    r = style.choose_anchored(board, other, lines, style.PROFILES["stormer"]["weights"])
    assert r["uci"] == "a2a3" and r["drift_wp"] is None and not r["styled"]
    with pytest.raises(ValueError):
        style.choose_anchored(board, "e2e5", lines, style.NEUTRAL)


def test_anchored_mate_rules():
    board = chess.Board("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1")
    mate = EngineLine(rank=1, cp_white=engine.MATE_BASE - engine.MATE_STEP, pv=[board.parse_san("Ra8#")], depth=9)
    quiet = _line(board, "h3", 99.0, 2)
    quiet2 = _line(board, "g3", 98.5, 3)
    # Capa mat ise capa oynanir.
    assert style.choose_anchored(board, "a1a8", [mate, quiet], style.PROFILES["stormer"]["weights"])["uci"] == "a1a8"
    # Capa mat etmiyorsa mat eden aday eklenmez (guc artardi).
    r = style.choose_anchored(board, "h2h3", [mate, quiet, quiet2], style.PROFILES["destructive"]["weights"],
                              margin_wp=50)
    assert r["uci"] != "a1a8"
    # Mat yiyen aday elenir.
    b2, _ = _middlegame()
    good = _line(b2, "Re1", 52.0, 1)
    doomed = EngineLine(rank=2, cp_white=-(engine.MATE_BASE - 3 * engine.MATE_STEP), pv=[b2.parse_san("Ng5")], depth=9)
    assert style.choose_anchored(b2, "f1e1", [good, doomed], style.PROFILES["hunter"]["weights"],
                                 margin_wp=100)["uci"] == "f1e1"


def test_anchored_balance_pulls_back_and_is_deterministic():
    board, lines, anchor = _anchor_setup()
    w = style.PROFILES["trapper"]["weights"]
    first = style.choose_anchored(board, anchor, lines, w, seed=7)
    assert first == style.choose_anchored(board, anchor, list(reversed(lines)), w, seed=7)
    weak = style.choose_anchored(board, anchor, lines, w, balance=-10)
    assert weak["drift_wp"] >= 0
    strong = style.choose_anchored(board, anchor, lines, w, balance=+10)
    assert strong["drift_wp"] <= 0


# ---------------------------------------------------------------- gercek motor adaylari

MIDDLEGAMES = [
    "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7",
    "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7 Qd2 O-O O-O-O Nbd7 g4 b5",
    "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Nd3 f5 Bd2 Nf6",
    "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1 c6 Bd3 dxc4 Bxc4 Nd5 Bxe7 Qxe7 O-O Nxc3",
    "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4 Qc7 Qxg7 Rg8 Qxh7 cxd4 Ne2 Nbc6 f4 Bd7",
    "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6 Bd2 Ngf6",
    "c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7 d3 O-O a3 Be6 b4 f6",
    "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 Nbd2 Be6 Nf1 h6",
    "d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5 Bb7 f3 h6 Bh4 d5 e3 Nbd7 cxd5 Nxd5",
    "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Bg7 Be3 Nf6 Nc3 O-O Be2 d6 O-O Bd7 Qd2 Nxd4 Bxd4 Bc6",
    "d4 d5 Nf3 Nf6 Bf4 c5 e3 Nc6 c3 Qb6 Qb3 c4 Qc2 Bf5 Qc1 e6 Nbd2 Be7 Be2 O-O O-O h6",
    "e4 e5 f4 exf4 Nf3 g5 Bc4 Bg7 O-O d6 d4 h6 c3 Nc6 g3 g4 Nh4 f3",
    "e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3 Na6 O-O c5 d5 Nc7 a4 a6 Qe1 b5",
    "d4 f5 g3 Nf6 Bg2 e6 Nf3 d5 O-O Bd6 c4 c6 b3 Qe7 Ne5 O-O Bb2 b6 Nd2 Bb7 Rc1 Nbd7",
]


@pytest.fixture(scope="module")
def real_candidates():
    if not engine.engine_available():
        pytest.skip("Stockfish yok")
    boards = [_board(line) for line in MIDDLEGAMES]
    pool = engine.EnginePool(size=1, name="style-test")
    try:
        evals = [pool.evaluate(b, "scan", multipv=6) for b in boards]
        anchors = []
        for board, ev in zip(boards, evals):
            move = pool.play(board, elo=1500, movetime_ms=150).move
            if ev.line_for(move) is None:
                extra = pool.evaluate(board, "scan", multipv=1, root_moves=[move]).lines
                ev.lines.extend(EngineLine(rank=99, cp_white=ln.cp_white, pv=ln.pv, depth=ln.depth)
                                for ln in extra)
            anchors.append(move)
    finally:
        pool.close()      # acik kalan motor sureci pytest'in kapanmasini engeller
    return boards, evals, anchors


def test_profiles_diverge_on_real_engine_candidates(real_candidates):
    boards, evals, _ = real_candidates
    picks: dict[str, list[str]] = {}
    for key, spec in style.PROFILES.items():
        picks[key] = []
        for board, ev in zip(boards, evals):
            r = style.choose(board, ev, spec["weights"])
            assert r["cost_wp"] <= style.DEFAULT_MARGIN_WP + 1e-6, (key, board.fen(), r)
            assert board.is_legal(r["move"])
            assert r == style.choose(board, ev, spec["weights"])
            picks[key].append(r["uci"])
    n = len(boards)
    diffs = {(a, b): sum(x != y for x, y in zip(picks[a], picks[b]))
             for a, b in itertools.combinations(picks, 2)}
    assert max(diffs.values()) * 4 >= n, diffs


def test_real_groups_play_differently(real_candidates):
    boards, evals, _ = real_candidates
    groups = {name: o["weights"] for name, o in _dossier_groups().items() if not o["neutral"]}
    kind = {name: style.describe(w)["archetype"] for name, w in groups.items()}
    picks = {name: [style.choose(b, ev, w)["uci"] for b, ev in zip(boards, evals)] for name, w in groups.items()}
    apart = [(a, b) for a, b in itertools.combinations(groups, 2) if kind[a] != kind[b]
             and sum(x != y for x, y in zip(picks[a], picks[b])) >= 4]
    assert len(apart) >= 5, apart


def test_anchored_keeps_strength_on_real_engine(real_candidates):
    boards, evals, anchors = real_candidates
    drifts = []
    for name, out in _dossier_groups().items():
        balance = 0.0
        for board, ev, anchor in zip(boards, evals, anchors):
            r = style.choose_anchored(board, anchor, ev, out["weights"], seed=name, balance=balance)
            assert r["drift_wp"] is not None and abs(r["drift_wp"]) <= style.DEFAULT_MARGIN_WP + 1e-6
            balance += r["drift_wp"]
            drifts.append(r["drift_wp"])
    assert abs(sum(drifts) / len(drifts)) <= 0.5, sum(drifts) / len(drifts)

"""Teknik matrisi: elle kurulmus hamle sozlukleriyle (motor gerekmez).

Calistirma:  .venv/bin/python -m pytest tests/test_matrix.py -q
"""
from __future__ import annotations

from profiling import intel, matrix

FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


def _motif(key: str, tactical: bool = True) -> dict:
    return {"key": key, "label": key, "tactical": tactical, "gain": 300 if tactical else 0}


def _move(gid: int, ply: int, *, user: bool, phase: str = "middlegame", wp: float = 50.0,
          played: list | None = None, book: bool = False, cls: str = "good", **extra) -> dict:
    color = "white" if ply % 2 == 1 else "black"
    m = {
        "game_id": gid, "ply": ply, "color": color, "is_user": user, "san": f"m{ply}", "uci": "e2e4",
        "fen_before": FEN, "phase": phase, "wp_before": wp, "class": cls, "in_book": book,
        "motifs_played": played or [], "user_color": "white", "game_date": f"2026-01-{gid:02d}",
        "game_white": "Sen", "game_black": "Rakip", "user_score": 1.0,
    }
    m.update(extra)
    return m


def _game(gid: int) -> list[dict]:
    """Tek oyun: her evreden en az bir hamle, iki tarafli teknikler."""
    return [
        _move(gid, 1, user=True, phase="opening", book=True),
        _move(gid, 2, user=False, phase="opening", book=True),
        _move(gid, 3, user=True, phase="opening", played=[_motif("pin")]),
        _move(gid, 4, user=False, phase="opening", played=[_motif("fork")]),
        _move(gid, 5, user=True, played=[_motif("check", False), _motif("fork")]),
        _move(gid, 6, user=False, played=[_motif("recapture", False)]),
        _move(gid, 7, user=True, wp=95.0, played=[_motif("hanging_piece")]),
        _move(gid, 8, user=False, wp=5.0, played=[_motif("king_attack", False)]),
        _move(gid, 9, user=True, phase="endgame", wp=60.0, played=[_motif("promotion")]),
        _move(gid, 10, user=False, phase="endgame", wp=40.0, sacrifice_loss=300),
        _move(gid, 11, user=True, phase="endgame", wp=97.0, played=[_motif("mate")]),
    ]


def _cell(data: dict, stage: str, tech: str) -> dict:
    return next(c for c in data["cells"] if c["stage"] == stage and c["technique"] == tech)


def test_catalogue_reuses_intel_codes():
    assert 5 <= len(matrix.STAGES) <= 7
    assert len({s["key"] for s in matrix.STAGES}) == len(matrix.STAGES)
    for t in matrix.TECHNIQUES:
        assert t["code"] == f"T-{intel.TTP_CODE[t['key']]}"
        assert t["label"] == intel.TTP_LABEL[t["key"]]
        assert t["stages"] and set(t["stages"]) <= set(matrix.STAGE_KEYS)
        assert t["key"] not in intel.NON_TTP


def test_every_move_lands_in_exactly_one_stage():
    moves = _game(1) + [
        _move(1, 12, user=False, phase=None, wp=None),  # eski kayit, evre yok
        _move(1, 40, user=True, phase=None, wp=None, material_diff=-500),
    ]
    for m in moves:
        assert matrix.stage_of(m) in matrix.STAGE_KEYS
    assert matrix.stage_of(moves[0]) == "hazirlik"
    assert matrix.stage_of(moves[2]) == "sizma"
    assert matrix.stage_of(moves[4]) == "catisma"
    assert matrix.stage_of(moves[6]) == "yarma"
    assert matrix.stage_of(moves[8]) == "final"
    assert matrix.stage_of(moves[10]) == "sonuc"
    assert matrix.stage_of(moves[11]) == "sizma"       # ply 12 <= 20, evre yok
    assert matrix.stage_of(moves[12]) == "yarma"       # materyal farki karar sayilir

    data = matrix.build(moves)
    by_stage = data["totals"]["by_stage"]
    assert sum(v["red_moves"] + v["blue_moves"] for v in by_stage.values()) == len(moves)


def test_cells_count_both_sides_with_examples():
    data = matrix.build(_game(1))
    assert len(data["cells"]) == len(matrix.STAGES) * len(matrix.TECHNIQUES)
    assert _cell(data, "sizma", "pin")["blue"] == 1
    assert _cell(data, "sizma", "fork")["red"] == 1
    # Sah taktik degil; ayni hamledeki catal sayilir.
    assert _cell(data, "catisma", "fork")["blue"] == 1
    assert _cell(data, "yarma", "hanging_piece")["blue"] == 1
    assert _cell(data, "yarma", "king_attack")["red"] == 1
    assert _cell(data, "final", "promotion")["blue"] == 1
    assert _cell(data, "final", "sacrifice")["red"] == 1
    assert _cell(data, "sonuc", "mate")["blue"] == 1
    totals = data["totals"]
    assert (totals["red"], totals["blue"]) == (3, 5)
    assert totals["max_cell"] == 1
    for c in data["cells"]:
        for side in ("red", "blue"):
            assert len(c[f"{side}_examples"]) == min(c[side], matrix.MAX_EXAMPLES)
            for ex in c[f"{side}_examples"]:
                assert {"game_id", "ply", "san", "fen_before"} <= ex.keys()
    ex = _cell(data, "sonuc", "mate")["blue_examples"][0]
    assert (ex["game_id"], ex["ply"], ex["san"], ex["fen_before"]) == (1, 11, "m11", FEN)


def test_non_techniques_are_not_counted():
    moves = [
        _move(3, 1, user=True, played=[_motif("recapture", False), _motif("check", False)]),
        _move(3, 2, user=False, played=[_motif("material_win")]),
        _move(3, 3, user=True, played=[_motif("fork", tactical=False)]),       # kazanci yetmeyen catal
        _move(3, 4, user=False, cls="blunder", sacrifice_loss=500,
              played=[_motif("sacrifice", False)]),                             # tas birakmak feda degil
    ]
    data = matrix.build(moves)
    assert data["totals"]["red"] == data["totals"]["blue"] == 0
    assert all(c["red"] == c["blue"] == 0 and not c["red_examples"] for c in data["cells"])


def test_for_game_agrees_with_build_on_single_game():
    moves = _game(7)
    one, many = matrix.for_game(moves), matrix.build(moves)
    assert one["game_id"] == 7
    assert one["cells"] == many["cells"]
    assert one["totals"] == many["totals"]
    assert one["stages"] == many["stages"] and one["techniques"] == many["techniques"]


def test_build_sums_games_and_caps_examples_newest_first():
    moves = [m for gid in range(1, 8) for m in _game(gid)]
    data = matrix.build(moves)
    cell = _cell(data, "sonuc", "mate")
    assert cell["blue"] == 7
    assert [e["game_id"] for e in cell["blue_examples"]] == [7, 6, 5, 4, 3]
    assert data["totals"]["games"] == 7
    assert data["totals"]["blue"] == 35
    single = matrix.for_game(moves)
    assert single["game_id"] == 1 and single["totals"]["blue"] == 5


def test_empty_input():
    for fn in (matrix.build, matrix.for_game):
        data = fn([])
        assert data["totals"]["games"] == 0 and data["totals"]["red"] == data["totals"]["blue"] == 0
        assert len(data["cells"]) == len(matrix.STAGES) * len(matrix.TECHNIQUES)
        assert [s["key"] for s in data["stages"]] == matrix.STAGE_KEYS
    assert matrix.for_game([])["game_id"] is None


def test_games_without_user_moves_are_ignored():
    # intel._games ile ayni kural: kullanicinin hamlesi olmayan oyun rapora girmez.
    moves = [_move(9, 2, user=False, played=[_motif("fork")])]
    assert matrix.build(moves)["totals"]["red"] == 0

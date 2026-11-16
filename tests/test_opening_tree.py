"""Acilis agaci: kitaptan dallar, gambit isareti, yollar (motor gerekmez)."""
from __future__ import annotations

import time

import chess
import pytest

from core import opening_tree as ot
from core.openings import book


def _board(san: str = "") -> chess.Board:
    board = chess.Board()
    for token in san.split():
        board.push_san(token)
    return board


@pytest.fixture(scope="module", autouse=True)
def _loaded():
    book()


def _by_san(nodes, san):
    return next(n for n in nodes if n["san"] == san)


def test_start_position_branches_are_named_and_sorted():
    nodes = ot.branches(chess.Board())
    assert [n["san"] for n in nodes[:2]] == ["e4", "d4"]
    assert [n["lines"] for n in nodes] == sorted((n["lines"] for n in nodes), reverse=True)
    assert len({n["uci"] for n in nodes}) == len(nodes)
    e4 = nodes[0]
    assert e4["name"] == "Şah Piyonu Oyunu" and e4["eco"] == "B00"
    assert e4["side"] == "white" and not e4["leaf"] and not e4["gambit"]
    for node in nodes:
        assert set(node) >= {"uci", "san", "name", "eco", "gambit", "side", "lines", "leaf"}
    assert ot.branches(chess.Board()) == nodes  # belirlenimci


def test_kings_gambit_is_flagged():
    nodes = ot.branches(_board("e4 e5"))
    f4 = _by_san(nodes, "f4")
    assert f4["gambit"] and f4["side"] == "white"
    assert f4["name"] == "Şah Gambiti" and f4["eco"] == "C30"
    assert not _by_san(nodes, "Nf3")["gambit"]
    # Kabul ve ret yanittir, teklif degil.
    after = ot.branches(_board("e4 e5 f4"))
    assert not _by_san(after, "exf4")["gambit"]
    assert not _by_san(after, "Bc5")["gambit"]
    assert _by_san(after, "d5")["gambit"] and _by_san(after, "d5")["side"] == "black"  # Falkbeer


def test_queens_gambit_is_flagged():
    nodes = ot.branches(_board("d4 d5"))
    c4 = _by_san(nodes, "c4")
    assert nodes[0] is c4 and c4["gambit"] and c4["side"] == "white"
    assert c4["name"] == "Vezir Gambiti"
    after = ot.branches(_board("d4 d5 c4"))
    assert not _by_san(after, "e6")["gambit"] and not _by_san(after, "dxc4")["gambit"]
    assert _by_san(after, "e5")["gambit"]  # Albin Karsi Gambiti


def test_name_only_gambit_without_immediate_material():
    # 2.d4 cxd4 3.c3'te piyon hemen kaybedilmez; gambit adi tasir.
    d4 = _by_san(ot.branches(_board("e4 c5")), "d4")
    assert d4["gambit"] and d4["gambit_by"] == "name"


def test_tree_shape_limit_and_more():
    root = ot.tree(chess.Board(), depth=2, limit=3)
    assert root["path"] == [] and root["children"] and root["in_book"]
    assert len(root["children"]) == 3 and root["more"] == len(ot.branches(chess.Board())) - 3
    e4 = root["children"][0]
    assert e4["moves"] == ["e2e4"] and e4["path"] == ["e4"] and e4["expanded"]
    e5 = e4["children"][0]
    assert e5["san"] == "e5" and e5["moves"] == ["e2e4", "e7e5"] and e5["path"] == ["e4", "e5"]
    assert e5["children"] == [] and not e5["expanded"] and not e5["leaf"]


def test_tree_root_carries_game_path():
    root = ot.tree(_board("e4 e5 f4"))
    assert root["name"] == "Şah Gambiti" and root["eco"] == "C30"
    assert root["path"] == ["e4", "e5", "f4"] and root["text"] == "1.e4 e5 2.f4"
    assert root["turn"] == "black"
    exf4 = root["children"][0]
    assert exf4["path"] == ["e4", "e5", "f4", "exf4"] and exf4["moves"] == ["e5f4"]


def test_deep_leaf():
    deepest = max(book()._by_epd.values(), key=lambda e: e.ply)  # noqa: SLF001
    board = chess.Board()
    for uci in deepest.uci[:-1]:
        board.push_uci(uci)
    last = _by_san(ot.branches(board), board.san(chess.Move.from_uci(deepest.uci[-1])))
    assert last["leaf"]
    board.push_uci(deepest.uci[-1])
    assert ot.branches(board) == []
    root = ot.tree(board)
    assert root["children"] == [] and root["leaf"] and root["name"]


def test_out_of_book_is_empty_not_error():
    board = _board("h4 h5 a4 a5 Rh3 Rh6")
    assert ot.branches(board) == []
    assert ot.gambits(board) == []
    root = ot.tree(board)
    assert root["children"] == [] and root["more"] == 0 and not root["in_book"]
    # Kitaba hic girmemis, hamle gecmisi olmayan pozisyon.
    odd = chess.Board("8/8/8/4k3/8/8/4K3/8 w - - 0 1")
    assert ot.branches(odd) == [] and ot.tree(odd)["children"] == [] and ot.tree(odd)["name"] is None


def test_gambits_from_start():
    found = ot.gambits(chess.Board())
    by_text = {g["text"]: g for g in found}
    qg = by_text["1.d4 d5 2.c4"]
    assert qg["name"] == "Vezir Gambiti" and qg["side"] == "white"
    assert qg["moves"] == ["d2d4", "d7d5", "c2c4"] and qg["cooperate"] == "black" and qg["replies"] == ["d5"]
    kg = by_text["1.e4 e5 2.f4"]
    assert kg["name"] == "Şah Gambiti" and kg["replies"] == ["e5"]
    assert by_text["1.e4 e5 2.Nf3 f5"]["side"] == "black"  # Letonya
    assert by_text["1.e4 c5 2.d4"]["name"] == "Smith-Morra Gambiti"
    assert by_text["1.d4 e5"]["name"] == "Englund Gambiti" and by_text["1.d4 e5"]["cooperate"] == "white"
    assert [g["name"] for g in found[:2]] == ["Vezir Gambiti", "Şah Gambiti"]
    assert all(g["ply"] <= 4 for g in found)
    assert len({(g["name"], g["side"]) for g in found}) == len(found)


def test_gambit_one_move_away_needs_no_cooperation():
    found = ot.gambits(_board("e4 e5"), depth=1)
    kg = next(g for g in found if g["san"] == "f4")
    assert kg["cooperate"] is None and kg["replies"] == [] and kg["text"] == "2.f4"


def test_path_to_splits_own_moves_and_replies():
    out = ot.path_to(_board("e4 e5"), "f2f4 e5f4 g1f3")
    assert out["ok"] and out["in_book"] and out["player"] == "white"
    assert out["yours"] == ["f4", "Nf3"] and out["replies"] == ["exf4"]
    assert out["text"] == "2.f4 exf4 3.Nf3" and out["name"].startswith("Şah Gambiti Kabulü")
    black = ot.path_to(_board("e4"), ["e7e5", "f2f4"], player=chess.BLACK)
    assert black["yours"] == ["e5"] and black["replies"] == ["f4"]


def test_path_to_rejects_illegal_without_raising():
    out = ot.path_to(chess.Board(), "e2e4 e2e4")
    assert not out["ok"] and len(out["moves"]) == 1
    assert not ot.path_to(chess.Board(), "zz")["ok"]


def test_overview_bundles_tree_and_gambits():
    data = ot.overview(_board("e4"))
    assert data["children"] and data["gambits"]
    assert all("_order" not in g for g in data["gambits"])


def test_tree_is_fast():
    ot.tree(chess.Board())
    start = time.perf_counter()
    ot.tree(chess.Board())
    assert (time.perf_counter() - start) < 0.05

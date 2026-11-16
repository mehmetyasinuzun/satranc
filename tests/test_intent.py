"""Plan beyani (core.intent) testleri: motor gerekmez, somut konumlar uzerinde.

Calistirma:  .venv/bin/python -m pytest tests/test_intent.py -q
"""
import json

import chess
import pytest

from core import intent, strategy
from profiling.intel import wilson

# Rok yapmis, gelismis bir orta oyun (Kolle / Yari Slav dizilisi).
MIDDLE = "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8"
# Korumasiz siyah at d5'te; beyaz kale a1'den tek hamlede saldirabilir.
LOOSE = "4k3/p7/8/3n4/8/8/7P/R3K3 w - - 0 1"
# Iki taraf da rok yapmamis, merkez acilmak uzere.
OPENING = "rnbqkb1r/pp3ppp/4pn2/2pp4/3P4/2P1PN2/PP3PPP/RNBQKB1R w KQkq - 0 5"


def _find(opts, key):
    item = next((o for o in opts["short"] + opts["long"] if o["key"] == key), None)
    assert item is not None, f"{key} secenegi yok: {[o['key'] for o in opts['short'] + opts['long']]}"
    return item


def _manual(goal, horizon="short", side="white", key="test"):
    return {"key": key, "horizon": horizon, "side": side, "goal": goal}


# ---------------------------------------------------------------- secenekler

@pytest.mark.parametrize("fen", [MIDDLE, OPENING, LOOSE,
                                 "r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2N1PN2/PPQ2PPP/R1B2RK1 w - - 0 10"])
@pytest.mark.parametrize("us", [chess.WHITE, chess.BLACK])
def test_options_shape_and_both_horizons(fen, us):
    board = chess.Board(fen)
    opts = intent.options(board, us)
    json.dumps(opts)  # API'den oldugu gibi donebilmeli
    assert opts["side"] == ("white" if us == chess.WHITE else "black")
    assert opts["short"] and opts["long"], "orta oyunda her vade icin en az bir secenek olmali"
    for horizon in ("short", "long"):
        assert len(opts[horizon]) <= intent.MAX_PER_HORIZON
        for item in opts[horizon]:
            assert item["horizon"] == horizon
            assert {"key", "title", "why", "steps", "shapes", "goal"} <= set(item)
            assert item["title"] and item["why"] and item["steps"]
            assert item["goal"]["type"] in intent._FIT


def test_options_come_from_strategy():
    board = chess.Board(MIDDLE)
    plan = strategy.build(board, chess.WHITE)
    by_key = {p["key"]: p for p in plan["plans"]}
    opts = intent.options(board, chess.WHITE)
    king = _find(opts, "king_attack")
    assert king["title"] == by_key["king_attack"]["title"]
    assert king["shapes"] == by_key["king_attack"]["shapes"]
    assert king["goal"]["squares"] == plan["king"]["zone"]
    # Kisa vadeli kirilma secenegi strateji modulunun buldugu kirilma piyonundan gelir.
    lever = next(o for o in opts["short"] if o["goal"]["type"] == "lever")
    assert any(lv["from"] == lever["goal"]["from"] and lv["to"] == lever["goal"]["to"] for lv in plan["levers"])


def test_loose_piece_becomes_short_target():
    opts = intent.options(chess.Board(LOOSE), chess.WHITE)
    item = _find(opts, "press:d5")
    assert item["title"].startswith("Korumasız atı kazan")
    assert {"reticle": "d5", "kind": "hasim"} in item["shapes"]


def test_undeveloped_corner_rook_is_not_a_target():
    # a8 kalesi teknik olarak korumasiz ama tek hamlede guvenle saldirilamiyor.
    opts = intent.options(chess.Board(MIDDLE), chess.WHITE)
    assert not any(o["key"] == "press:a8" for o in opts["short"])


def test_castle_offered_before_castling():
    opts = intent.options(chess.Board(OPENING), chess.WHITE)
    assert _find(opts, "castle")["goal"] == {"type": "castle"}
    assert _find(opts, "center_break")["horizon"] == "long"


def test_empty_but_valid_results():
    bare = intent.options(chess.Board("4k3/8/8/8/8/8/8/4K3 w - - 0 1"), chess.WHITE)
    assert bare["short"] == [] and bare["long"] == [] and bare["note"]
    lone = intent.options(chess.Board("8/5k2/8/3K4/8/8/5P2/8 w - - 0 1"), chess.BLACK)
    assert lone["short"] == [] and lone["long"] == [] and "şah" in lone["note"]


def test_pawn_ending_gets_sensible_options():
    opts = intent.options(chess.Board("8/5k2/8/3K4/8/8/5P2/8 w - - 0 1"), chess.WHITE)
    assert [o["goal"]["type"] for o in opts["short"]] == ["passer"]
    assert not any(o["key"] == "king_attack" for o in opts["long"])


# ---------------------------------------------------------------- uyum

def test_press_fits_and_does_not_fit():
    board = chess.Board(LOOSE)
    item = _find(intent.options(board, chess.WHITE), "press:d5")
    hit = intent.adherence(board, chess.Move.from_uci("a1a5"), item)
    assert hit["fits"] is True and "d5" in hit["reason"] and hit["san"] == "Ra5"
    miss = intent.adherence(board, "h2h3", item)
    assert miss["fits"] is False and miss["reason"]
    assert hit["horizon"] == "short" and hit["key"] == "press:d5"


def test_press_capture_fits():
    board = chess.Board("4k3/p7/8/R2n4/8/8/7P/4K3 w - - 0 1")
    res = intent.adherence(board, "a5d5", _manual({"type": "press", "square": "d5", "piece": chess.KNIGHT}))
    assert res["fits"] is True and "aldı" in res["reason"]


def test_neutral_when_escaping_check():
    board = chess.Board("4k3/8/8/8/8/5n2/8/R3K3 w - - 0 1")  # f3'teki at e1'e sah cekiyor
    assert board.is_check()
    res = intent.adherence(board, "e1e2", _manual({"type": "space"}, horizon="long"))
    assert res["fits"] is None and "Şah" in res["reason"]


def test_neutral_on_recapture():
    board = chess.Board()
    for san in ("e4", "d5", "exd5"):
        board.push_san(san)
    declared = _manual({"type": "space"}, horizon="long", side="black")
    res = intent.adherence(board, "d8d5", declared)
    assert res["fits"] is None and "geri" in res["reason"]


def test_neutral_single_legal_move():
    board = chess.Board("k7/8/8/8/8/8/8/1R5K b - - 0 1")
    assert board.legal_moves.count() == 1
    res = intent.adherence(board, list(board.legal_moves)[0], _manual({"type": "space"}, "long", "black"))
    assert res["fits"] is None


def test_king_attack_zone():
    board = chess.Board(MIDDLE)
    item = _find(intent.options(board, chess.WHITE), "king_attack")
    # Ng5 sah bolgesine (h7, f7) baskiyi artirir; a3 vezir kanadinda hicbir sey eklemez.
    assert intent.adherence(board, "f3g5", item)["fits"] is True
    assert intent.adherence(board, "a2a3", item)["fits"] is False


def test_castle_fits_and_losing_rights_does_not():
    board = chess.Board("r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQBPPP/R3K2R w KQkq - 0 1")
    declared = _manual({"type": "castle"})
    assert intent.adherence(board, "e1g1", declared)["fits"] is True
    lost = intent.adherence(board, "e1f1", declared)
    assert lost["fits"] is False and "rok hakkını" in lost["reason"]


def test_outpost_approach():
    board = chess.Board("r2q1rk1/pp2bppp/2p1pn2/8/3P4/2N2N2/PP3PPP/R2Q1RK1 w - - 0 1")
    declared = _manual({"type": "outpost", "square": "e5"})
    assert intent.adherence(board, "f3e5", declared)["fits"] is True
    assert intent.adherence(board, "h2h3", declared)["fits"] is False


def test_rescue_of_hanging_piece_is_neutral():
    # Beyaz at e5'te piyonla vuruluyor; kurtarmak icin cekmek plana sayilmaz.
    board = chess.Board("4k3/p7/5p2/4N3/8/8/7P/4K3 w - - 0 1")
    res = intent.adherence(board, "e5c4", _manual({"type": "press", "square": "a7", "piece": chess.PAWN}))
    assert res["fits"] is None and "kurtardın" in res["reason"]


# ---------------------------------------------------------------- gecerlilik

def test_still_valid_flips_when_target_disappears():
    board = chess.Board(LOOSE)
    item = _find(intent.options(board, chess.WHITE), "press:d5")
    assert intent.still_valid(board, chess.WHITE, item)["valid"] is True
    board.push_uci("h2h3")
    board.push_uci("d5b6")  # at kacti
    gone = intent.still_valid(board, chess.WHITE, item)
    assert gone["valid"] is False and gone["achieved"] is False and "d5" in gone["reason"]
    # Hedef alinirsa plan tamamlanmis sayilir.
    taken = chess.Board("4k3/p7/8/3R4/8/8/7P/4K3 b - - 0 1")
    done = intent.still_valid(taken, chess.WHITE, item)
    assert done["valid"] is False and done["achieved"] is True


def test_adherence_neutral_when_target_gone():
    board = chess.Board("4k3/p7/1n6/8/8/8/7P/R3K3 w - - 0 1")
    res = intent.adherence(board, "a1a5", _manual({"type": "press", "square": "d5", "piece": chess.KNIGHT}))
    assert res["fits"] is None


def test_still_valid_castle_and_file():
    board = chess.Board("r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQBPPP/R3K2R w KQkq - 0 1")
    declared = _manual({"type": "castle"})
    board.push_uci("e1f1")
    assert intent.still_valid(board, chess.WHITE, declared)["valid"] is False
    castled = chess.Board("r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQBPPP/R4RK1 b kq - 1 1")
    assert intent.still_valid(castled, chess.WHITE, declared)["achieved"] is True
    closed = chess.Board("4k3/8/8/8/8/8/2P5/2R1K3 w - - 0 1")
    assert intent.still_valid(closed, chess.WHITE, _manual({"type": "file", "file": "c"}))["valid"] is False


# ---------------------------------------------------------------- ozet

def test_summary_rates_and_intervals():
    records = ([{"horizon": "short", "fits": True}] * 5 + [{"horizon": "short", "fits": False}] * 2
               + [{"horizon": "short", "fits": None}] * 3
               + [{"horizon": "long", "fits": True}] * 2 + [{"horizon": "long", "fits": False}] * 6)
    out = intent.summary(records)
    assert (out["short"]["k"], out["short"]["n"], out["short"]["neutral"]) == (5, 7, 3)
    lo, hi = wilson(5, 7)
    assert out["short"]["low"] == round(lo, 3) and out["short"]["high"] == round(hi, 3)
    assert (out["long"]["k"], out["long"]["n"]) == (2, 8)
    assert (out["all"]["k"], out["all"]["n"], out["all"]["neutral"]) == (7, 15, 3)
    assert "5/7" in out["text"] and "2/8" in out["text"]


def test_summary_empty_and_from_adherence_output():
    empty = intent.summary([])
    assert empty["short"]["n"] == 0 and empty["short"]["rate"] is None and "henüz" in empty["text"]
    board = chess.Board(LOOSE)
    item = _find(intent.options(board, chess.WHITE), "press:d5")
    recs = [intent.adherence(board, m, item) for m in ("a1a5", "h2h3")]
    out = intent.summary(recs)
    assert (out["short"]["k"], out["short"]["n"]) == (1, 2)


# ---------------------------------------------------------------- hatali girdi

def test_invalid_input_raises_turkish_value_error():
    board = chess.Board(LOOSE)
    item = _find(intent.options(board, chess.WHITE), "press:d5")
    with pytest.raises(ValueError, match="yasal"):
        intent.adherence(board, "a1a8", item)  # a7 piyonu yolu kesiyor
    with pytest.raises(ValueError, match="okunamadı"):
        intent.adherence(board, "zz", item)
    with pytest.raises(ValueError, match="hedefi"):
        intent.adherence(board, "a1a5", {"horizon": "short", "side": "white", "goal": {"type": "uydurma"}})
    with pytest.raises(ValueError, match="vadesi"):
        intent.adherence(board, "a1a5", {**item, "horizon": "orta"})
    with pytest.raises(ValueError, match="kare"):
        intent.adherence(board, "a1a5", {**item, "goal": {"type": "press", "square": "z9"}})
    with pytest.raises(ValueError, match="tarafa"):
        intent.adherence(board, "a1a5", {**item, "side": "black"})
    with pytest.raises(ValueError, match="satranç tahtası"):
        intent.options("fen", chess.WHITE)
    with pytest.raises(ValueError, match="Taraf"):
        intent.options(board, "mavi")
    with pytest.raises(ValueError, match="geçersiz"):
        intent.options(chess.Board("8/8/8/8/8/8/8/8 w - - 0 1"), chess.WHITE)
    with pytest.raises(ValueError, match="Kayıt"):
        intent.summary([{"horizon": "short", "fits": "evet"}])
    with pytest.raises(ValueError, match="liste"):
        intent.summary("kayit")

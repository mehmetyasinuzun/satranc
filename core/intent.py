"""Plan beyani: oyuncu acilistan sonra bir kisa ve bir uzun vadeli plan secer,
oyun sonraki hamlelerinin bu plana hizmet edip etmedigini olcer.

    options      konumdan (``core.strategy.build`` ciktisindan) kisa / uzun vadeli
                 secenekler; her secenek olculebilir bir ``goal`` tasir
    adherence    tek bir hamlenin beyan edilen plana uyumu: uyar / uymaz / notr
                 (sah tehdidinden kacis, tek yasal hamle, geri alma notrdur)
    still_valid  beyan edilen plan bu konumda hala anlamli mi (hedef gitti mi,
                 yapi degisti mi, plan tamamlandi mi)
    summary      kayitlardan k/n uyum oranlari ve Wilson %95 araliklari

Kisa vade: 2-4 hamlede sonuc veren isler (hedef kazanmak, zayif kareye yerlesmek,
hat acmak). Uzun vade: yapisal plan (sah saldirisi, azinlik saldirisi, oyun sonuna
gecis...). Olcum tamamen kural tabanlidir; motor gerekmez. Tum metinler sablondan
kurulur; olculmeyen bir sey soylenmez.
"""

from __future__ import annotations

from typing import Any, Callable, Optional, Sequence

import chess

from core import features as feat
from core import strategy
from core.turkish import PIECE, PIECE_ACC, PIECE_DAT, decimal, join_and, sq_dat, sq_in, sq_loc
from profiling.intel import wilson

HORIZONS = ("short", "long")
HORIZON_TR = {"short": "Kısa vadeli", "long": "Uzun vadeli"}
SIDE = {chess.WHITE: "white", chess.BLACK: "black"}
FILES = "abcdefgh"
CENTER = [chess.D4, chess.E4, chess.D5, chess.E5]
WIDE_CENTER = [chess.square(f, r) for f in range(2, 6) for r in (3, 4)]
MAX_PER_HORIZON = 3


# ---------------------------------------------------------------------------
# Girdi denetimi
# ---------------------------------------------------------------------------

def _board(board: Any) -> chess.Board:
    if not isinstance(board, chess.Board):
        raise ValueError("Konum bir satranç tahtası olmalı.")
    if not board.is_valid():
        raise ValueError("Konum geçersiz: taş dizilişi kurallara uymuyor.")
    return board


def _color(us: Any) -> chess.Color:
    if us in ("white", "w"):
        return chess.WHITE
    if us in ("black", "b"):
        return chess.BLACK
    if isinstance(us, bool):
        return us
    raise ValueError("Taraf beyaz ya da siyah olmalı.")


def _sq(name: Any) -> int:
    try:
        return chess.parse_square(name)
    except (ValueError, TypeError):
        raise ValueError(f"Geçersiz kare adı: {name!r}.") from None


def _file(name: Any) -> int:
    if not isinstance(name, str) or len(name) != 1 or name not in FILES:
        raise ValueError(f"Geçersiz hat adı: {name!r}.")
    return FILES.index(name)


def _move(board: chess.Board, move: Any) -> chess.Move:
    if isinstance(move, str):
        try:
            move = chess.Move.from_uci(move)
        except ValueError:
            try:
                move = board.parse_san(move)
            except ValueError:
                raise ValueError(f"Hamle okunamadı: {move!r}.") from None
    if not isinstance(move, chess.Move):
        raise ValueError("Hamle bir satranç hamlesi olmalı.")
    if move not in board.legal_moves:
        raise ValueError(f"Bu konumda {move.uci()} yasal bir hamle değil.")
    return move


#: Hedef turunun olculebilmesi icin zorunlu alanlari.
_REQUIRED: dict[str, tuple[str, ...]] = {
    "press": ("square",), "outpost": ("square",), "file": ("file",), "lever": ("from", "to"),
    "develop": ("squares",), "zone": ("squares",), "passer": ("file",),
}


def _declared(declared: Any) -> dict[str, Any]:
    if not isinstance(declared, dict):
        raise ValueError("Beyan edilen plan bir sözlük olmalı.")
    if declared.get("horizon") not in HORIZONS:
        raise ValueError("Planın vadesi kısa (short) ya da uzun (long) olmalı.")
    if declared.get("side") not in ("white", "black"):
        raise ValueError("Planın hangi tarafa ait olduğu belli değil.")
    goal = declared.get("goal")
    if not isinstance(goal, dict) or goal.get("type") not in _FIT:
        raise ValueError("Planın ölçülebilir bir hedefi yok; seçenekler listesinden bir plan beyan et.")
    try:
        for key in ("square", "from", "to"):
            if key in goal:
                _sq(goal[key])
        for key in ("squares", "zone"):
            for name in goal.get(key, []):
                _sq(name)
        if "file" in goal:
            _file(goal["file"])
        for name in goal.get("pawn_files", []):
            _file(name)
        needed = (*_REQUIRED.get(goal["type"], ()), *(("king_file",) if goal.get("kind") == "king" else ()))
        missing = [key for key in needed if key not in goal]
        if missing:
            raise ValueError(f"Planın hedefi eksik: {', '.join(missing)}. Seçenekler listesinden bir plan beyan et.")
    except (TypeError, AttributeError):
        raise ValueError("Planın hedef alanları bozuk.") from None
    return goal


# ---------------------------------------------------------------------------
# Kucuk olcumler
# ---------------------------------------------------------------------------

def _n(sq: int) -> str:
    return chess.square_name(sq)


def _forward(us: chess.Color) -> int:
    return 1 if us == chess.WHITE else -1


def _rel_rank(sq: int, us: chess.Color) -> int:
    """Kendi bakisindan sira (0 = kendi arka sira)."""
    r = chess.square_rank(sq)
    return r if us == chess.WHITE else 7 - r


def _piece_mobility(board: chess.Board, us: chess.Color, sq: int) -> int:
    b = strategy._as(board, us)
    return sum(1 for m in b.legal_moves if m.from_square == sq)


def _reach(board: chess.Board, us: chess.Color, src: int, goal: int) -> int:
    """``src``teki tas ``goal``a kac hamlede varir (en cok 2; varamazsa 3)."""
    if src == goal:
        return 0
    path = strategy.route(board, us, src, goal)
    return len(path) - 1 if path else 3


def _heavy_access(board: chess.Board, us: chess.Color, f: int) -> tuple[int, int]:
    """(``f`` hattindaki agir tas sayisi, bir hamlede hatta gecebilen agir tas sayisi)."""
    heavy = board.pieces(chess.ROOK, us) | board.pieces(chess.QUEEN, us)
    on = [sq for sq in heavy if chess.square_file(sq) == f]
    reach = [sq for sq in heavy if sq not in on and any(chess.square_file(t) == f for t in board.attacks(sq))]
    return len(on), len(reach)


def _center_dist(sq: int) -> int:
    return min(chess.square_distance(sq, c) for c in CENTER)


def _pawn_count(board: chess.Board, color: chess.Color, files: Sequence[int]) -> int:
    return sum(1 for sq in board.pieces(chess.PAWN, color) if chess.square_file(sq) in files)


def _own_pieces(board: chess.Board, us: chess.Color) -> list[int]:
    return [sq for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) for sq in board.pieces(pt, us)]


def _attackable(board: chess.Board, us: chess.Color, target: int) -> bool:
    """Tek hamlede ``target``a guvenli bir kareden saldirilabilir mi (ev sirasindaki
    gelismemis taslar ancak boyle hedef sayilir)."""
    b = strategy._as(board, us)
    for m in b.legal_moves:
        pt = b.piece_type_at(m.from_square)
        if pt in (chess.KING, None) or m.to_square == target:
            continue
        b2 = b.copy(stack=False)
        b2.push(m)
        if target in b2.attacks(m.to_square) and strategy._safe(b2, us, m.to_square, pt):
            return True
    return False


def _passed_on_any(board: chess.Board, us: chess.Color) -> Optional[int]:
    passed = feat.pawn_structure(board, us).passed
    return max(passed, key=lambda sq: _rel_rank(sq, us)) if passed else None


def _forced(board: chess.Board, move: chess.Move) -> Optional[str]:
    """Hamle zorunluysa notr sayilma nedeni."""
    if board.is_check():
        return "Şah tehdidinden kaçmak zorunluydu; bu hamle plana sayılmadı."
    if board.legal_moves.count() == 1:
        return "Tek yasal hamleydi; bu hamle plana sayılmadı."
    if board.move_stack and board.is_capture(move):
        last = board.peek()
        prev = board.copy()
        prev.pop()
        if prev.is_capture(last) and last.to_square == move.to_square:
            return "Taş geri alındı (karşılık alış); bu hamle plana sayılmadı."
    return None


def _rescue(board: chess.Board, us: chess.Color, move: chess.Move) -> bool:
    """Hamle, alinmak uzere olan bir tasi kurtariyor mu (alis degil, kacis)."""
    if board.is_capture(move):
        return False
    return any(h.square == move.from_square for h in feat.hanging_pieces(board, us))


def _item(side: str, horizon: str, key: str, title: str, score: float, why: list[str], steps: list[str],
          shapes: list[dict[str, Any]], goal: dict[str, Any]) -> dict[str, Any]:
    return {"key": key, "title": title, "horizon": horizon, "side": side,
            "score": round(max(0.0, min(100.0, score))), "why": why, "steps": steps,
            "shapes": shapes, "goal": goal}


# ---------------------------------------------------------------------------
# Secenekler
# ---------------------------------------------------------------------------

def _short_options(board: chess.Board, us: chess.Color, s: dict[str, Any],
                   plans: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    side = SIDE[us]
    tg = s["targets"]
    out: list[dict[str, Any]] = []
    seen: set[str] = set()

    for row, hanging in [(r, True) for r in tg["hanging"]] + [(r, False) for r in tg["loose"]]:
        sq = _sq(row["square"])
        pt = board.piece_type_at(sq)
        if row["square"] in seen or pt is None:
            continue
        if not hanging and not _attackable(board, us, sq):
            continue
        seen.add(row["square"])
        out.append(_item(
            side, "short", f"press:{row['square']}", f"Korumasız {PIECE_ACC[pt]} kazan · {row['square']}",
            80 if hanging else 55,
            [f"{sq_loc(row['square'])} {PIECE[pt]} hiçbir taşla korunmuyor"
             + (f" ve şu an {join_and(row['attackers'])} ona saldırıyor." if hanging else "; henüz saldıran yok.")],
            ["Düşman kurtarmadan taşı al ya da ikinci saldırıyı ekle."] if hanging else
            ["Bu taşa saldıran bir taş getir: korunmadığı için tek saldırı yeter.",
             "Saldırırken başka bir hedefi de tehdit edersen düşman ikisini birden kurtaramaz."],
            [{"reticle": row["square"], "kind": "hasim"}]
            + [{"from": a, "to": row["square"], "kind": "dost"} for a in row["attackers"][:2]],
            {"type": "press", "square": row["square"], "piece": pt}))

    for row in tg["pinned"]:
        sq = _sq(row["square"])
        pt = board.piece_type_at(sq)
        if row["square"] in seen or pt is None:
            continue
        seen.add(row["square"])
        out.append(_item(
            side, "short", f"press:{row['square']}", f"Bağlı {PIECE_DAT[pt]} yüklen · {row['square']}", 50,
            [f"{sq_loc(row['square'])} {PIECE[pt]} bağlı" + (f" ({row['pinner']} bağlıyor)" if row.get("pinner") else "")
             + ": kaçamaz, yalnızca savunulabilir."],
            ["Bağlı taşa ikinci kez saldır; savunan sayısını aşınca taş düşer.",
             "Bağı bozacak düşman hamlesine (araya taş, şah kaçışı) izin verme."],
            [{"circle": row["square"], "kind": "alt"}]
            + ([{"from": row["pinner"], "to": row["square"], "kind": "alt", "dashed": True}] if row.get("pinner") else []),
            {"type": "press", "square": row["square"], "piece": pt}))

    if "pawn_siege" in plans:
        p = plans["pawn_siege"]
        target = next(s_["reticle"] for s_ in p["shapes"] if "reticle" in s_)
        if target not in seen:
            seen.add(target)
            out.append(_item(side, "short", f"press:{target}", p["title"], p["score"], list(p["why"]),
                             list(p["steps"]), list(p["shapes"]),
                             {"type": "press", "square": target, "piece": chess.PAWN}))

    if "outpost" in plans and any(board.pieces(pt, us) for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK)):
        p = plans["outpost"]
        best = s["holes"][0]
        out.append(_item(side, "short", f"outpost:{best['square']}", p["title"], p["score"] * 0.8,
                         list(p["why"]), list(p["steps"]), list(p["shapes"]),
                         {"type": "outpost", "square": best["square"]}))

    for lane in s["lanes"]:
        if lane.get("type") != "file" or lane["occupied_by"] or not lane["can_reach"]:
            continue
        f = lane["file"]
        out.append(_item(
            side, "short", f"file:{f}", f"{f}-hattını ele geçir", 35 + lane["score"] * 5,
            [lane["text"]],
            [f"Kaleni ya da vezirini {f}-hattına getir.", "İkinci ağır taşla hattı ikile; sonra düşman kampına sız."],
            [{"from": lane["from"], "to": lane["to"], "kind": "alt", "dashed": True, "lane": True}]
            + [{"from": sq, "to": f"{f}{sq[1]}", "kind": "dost"} for sq in lane["can_reach"][:2]],
            {"type": "file", "file": f}))
        break

    for lever in s["levers"]:
        if lever["storm"]:
            continue
        out.append(_item(
            side, "short", f"lever:{lever['from']}{lever['to']}", f"Piyon kırılması · {lever['from']}–{lever['to']}",
            35 + (10 if lever["safe"] else 0),
            [f"{lever['from']}–{lever['to']} itişi {join_and(lever['hits'])} piyonuna temas eder ve {lever['wing']} hatlarını açar."],
            [f"Önce {lever['to']} karesini taşlarınla destekle.", f"Sonra {lever['from']}–{lever['to']} ile kırılmayı yap."],
            [{"from": lever["from"], "to": lever["to"], "kind": "dikkat"}]
            + [{"x": h} for h in lever["hits"]],
            {"type": "lever", "from": lever["from"], "to": lever["to"]}))
        break

    king = board.king(us)
    home = chess.E1 if us == chess.WHITE else chess.E8
    if king == home and board.has_castling_rights(us):
        sides = [n for n, ok in (("kısa", board.has_kingside_castling_rights(us)),
                                 ("uzun", board.has_queenside_castling_rights(us))) if ok]
        out.append(_item(
            side, "short", "castle", "Rok yap, şahını güvenceye al", 45 if board.fullmove_number >= 8 else 40,
            [f"Şahın hâlâ {sq_in(_n(home))} ve {join_and(sides)} rok hakkın duruyor; merkez açılırsa ilk o zarar görür."],
            ["Şahla kale arasındaki kareleri boşalt.", "Rok yap; kaleyi merkeze bağla."],
            [{"circle": _n(home), "kind": "dikkat"}],
            {"type": "castle"}))

    idle = [p for p in s["idle"] if p["piece"] != "vezir"]
    if idle:
        names = [f"{p['square']} {p['piece']} ({p['mobility']} hamle)" for p in idle[:3]]
        routes = [r["text"] for r in s["routes"] if r["path"][0] in {p["square"] for p in idle}]
        out.append(_item(
            side, "short", "develop", "Pasif taşları oyuna sok", 30 + 5 * len(idle),
            [f"Hareketi kısıtlı ya da cepheden uzak taşların: {join_and(names)}."],
            routes[:2] or ["Her hamlede pasif taşlardan birini daha etkin bir kareye taşı."],
            [{"circle": p["square"], "kind": "dikkat"} for p in idle[:3]]
            + [{"path": r["path"], "kind": "dost"} for r in s["routes"] if r["path"][0] in {p["square"] for p in idle}][:2],
            {"type": "develop", "squares": [p["square"] for p in idle]}))

    if not out:
        pieces = _own_pieces(board, us)
        if pieces:
            # Yedek: en az hamlesi olan tas. Hicbir yapisal hedef yoksa bile olculebilir.
            worst = min(pieces, key=lambda sq: (_piece_mobility(board, us, sq), sq))
            pt = board.piece_type_at(worst)
            out.append(_item(
                side, "short", "develop", f"En pasif taşını iyileştir · {_n(worst)} {PIECE[pt]}", 25,
                [f"{sq_loc(_n(worst))} {PIECE[pt]} yalnızca {_piece_mobility(board, us, worst)} kareye gidebiliyor; "
                 "takımın en az etkin taşı."],
                [f"{PIECE_ACC[pt].capitalize()} daha çok kare gören bir yere taşı."],
                [{"circle": _n(worst), "kind": "dikkat"}],
                {"type": "develop", "squares": [_n(worst)]}))
        elif _passed_on_any(board, us) is not None:
            pawn = _passed_on_any(board, us)
            f = FILES[chess.square_file(pawn)]
            out.append(_item(
                side, "short", f"push:{f}", f"Geçer piyonu şahınla ilerlet · {_n(pawn)}", 45,
                [f"Taşlar çekildi; {sq_loc(_n(pawn))} geçer piyonu durduracak düşman piyonu yok."],
                ["Şahınla piyonun önündeki kareyi tut, sonra piyonu ilerlet."],
                [{"from": _n(pawn), "to": _n(pawn + 8 * _forward(us)), "kind": "dost"}],
                {"type": "passer", "file": f}))
        elif king is not None and _center_dist(king) > 0:
            out.append(_item(
                side, "short", "king_center", "Şahını merkeze getir", 40,
                [f"Taşlar çekildi: oyun sonunda şah saldıran bir taştır. Şahın {sq_in(_n(king))}, merkezden "
                 f"{_center_dist(king)} kare uzakta."],
                ["Şahını her hamlede merkeze bir kare yaklaştır."],
                [{"circle": _n(c), "kind": "dost"} for c in CENTER],
                {"type": "king_center"}))
    out.sort(key=lambda o: -o["score"])
    return out[:MAX_PER_HORIZON]


def _wing_files(wing: str) -> list[int]:
    return [0, 1, 2] if wing == "q" else [5, 6, 7]


def _long_options(board: chess.Board, us: chess.Color, s: dict[str, Any],
                  plans: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    side = SIDE[us]
    them = not us
    out: list[dict[str, Any]] = []
    king = s["king"]
    own_king = board.king(us)
    npm = feat.non_pawn_material(board)

    if "king_attack" in plans and king and (board.pieces(chess.QUEEN, us) or len(_own_pieces(board, us)) >= 2):
        p = plans["king_attack"]
        kf = king["file"]
        safe_storm = own_king is not None and abs(chess.square_file(own_king) - kf) >= 2
        storm = [FILES[f] for f in (kf - 1, kf, kf + 1) if 0 <= f <= 7] if safe_storm else []
        out.append(_item(side, "long", "king_attack", p["title"], p["score"], list(p["why"]), list(p["steps"]),
                         list(p["shapes"]),
                         {"type": "zone", "kind": "king", "king_file": FILES[kf], "squares": list(king["zone"]),
                          "pawn_files": storm, "label": "şah bölgesine"}))

    if "center_break" in plans and king:
        p = plans["center_break"]
        out.append(_item(side, "long", "center_break", p["title"], p["score"], list(p["why"]), list(p["steps"]),
                         list(p["shapes"]),
                         {"type": "zone", "kind": "center", "king_file": FILES[king["file"]],
                          "squares": sorted({_n(sq) for sq in WIDE_CENTER} | set(king["zone"])),
                          "pawn_files": ["c", "d", "e", "f"], "label": "merkeze"}))

    if "squeeze" in plans:
        p = plans["squeeze"]
        out.append(_item(side, "long", "squeeze", p["title"], p["score"] * 0.9, list(p["why"]), list(p["steps"]),
                         list(p["shapes"]), {"type": "squeeze"}))

    # Kanat piyon dengesi: azinlik saldirisi (az piyonla zincire temas) ve
    # cogunluk (fazla piyondan gecer piyon yaratmak).
    for wing, wing_tr in (("q", "vezir kanadı"), ("k", "şah kanadı")):
        files = _wing_files(wing)
        ours, theirs = _pawn_count(board, us, files), _pawn_count(board, them, files)
        own_king_here = own_king is not None and chess.square_file(own_king) in files and npm > 20
        pawns = sorted((sq for sq in board.pieces(chess.PAWN, us) if chess.square_file(sq) in files),
                       key=lambda sq: chess.square_file(sq))
        arrows = []
        for sq in pawns[:3]:
            to = sq + 8 * _forward(us)
            if 0 <= to < 64 and board.piece_at(to) is None:
                arrows.append({"from": _n(sq), "to": _n(to), "kind": "dikkat"})
        squares = [_n(sq) for sq in chess.SQUARES if chess.square_file(sq) in files and _rel_rank(sq, us) >= 4]
        if 1 <= ours < theirs and not own_king_here:
            out.append(_item(
                side, "long", f"minority:{wing}", f"Azınlık saldırısı · {wing_tr}", 45 + 5 * (theirs - ours),
                [f"{wing_tr.capitalize()} {ours} piyonuna karşı düşmanın {theirs} piyonu var: azınlık saldırısı "
                 "düşman zincirini kırar ve geride zayıf bir piyon bırakır."],
                [f"{wing_tr.capitalize()} piyonlarını ilerleterek düşman zincirine temas et.",
                 "Açılan yarı açık hatta kaleni getir; geride kalan zayıf piyonu hedef al."],
                arrows,
                {"type": "zone", "kind": "minority", "squares": squares, "pawn_files": [FILES[f] for f in files],
                 "label": f"{wing_tr}na"}))
        elif ours > theirs and not own_king_here:
            out.append(_item(
                side, "long", f"majority:{wing}", f"Piyon çoğunluğu · {wing_tr}", 35 + (15 if npm <= 30 else 0),
                [f"{wing_tr.capitalize()} {ours} piyonuna karşı {theirs}: çoğunluğu ilerletirsen geçer piyon doğar."],
                ["Önce düşman piyonu olmayan hattaki piyonu ilerlet; arkasından ötekileri getir.",
                 "Taşlar azaldıkça bu geçer piyon belirleyici olur."],
                arrows,
                {"type": "zone", "kind": "majority", "squares": squares, "pawn_files": [FILES[f] for f in files],
                 "label": f"{wing_tr}na"}))

    diff = feat.simple_material(board, us) - feat.simple_material(board, them)
    if diff >= 2 and npm > 6:
        out.append(_item(
            side, "long", "simplify", "Değiş tokuşla oyun sonuna geç", 50 + 6 * min(diff, 5),
            [f"Materyalde {diff} piyon öndesin; taşlar azaldıkça bu üstünlük belirleyici olur."],
            ["Eşit değerli taşları değiş: piyonları değil taşları azalt.",
             "Düşmanın karşı oyununu taşıyan taşı (çoğu zaman vezirini) değişimle oyundan çıkar."],
            [{"circle": _n(sq), "kind": "hasim"} for sq in board.pieces(chess.QUEEN, them)][:1],
            {"type": "simplify"}))

    passed = feat.pawn_structure(board, us).passed
    if passed:
        best = max(passed, key=lambda sq: _rel_rank(sq, us))
        promo = chess.square(chess.square_file(best), 7 if us == chess.WHITE else 0)
        out.append(_item(
            side, "long", f"passer:{FILES[chess.square_file(best)]}", f"Geçer piyonu ilerlet · {_n(best)}",
            40 + 6 * _rel_rank(best, us) + (10 if npm <= 30 else 0),
            [f"{sq_loc(_n(best))} piyonun önünde onu durduracak düşman piyonu yok."],
            ["Piyonu ilerlet; önündeki kareyi taşlarınla destekle.",
             "Kaleni piyonun arkasına koy: piyon ilerledikçe kale daha da güçlenir."],
            [{"from": _n(best), "to": _n(promo), "kind": "dost", "dashed": True}],
            {"type": "passer", "file": FILES[chess.square_file(best)]}))

    if npm > 12:
        mine, theirs_space = feat.space(board, us), feat.space(board, them)
        out.append(_item(
            side, "long", "space", "Alan kazan, merkezi tut", 30 + max(0, mine - theirs_space),
            [f"Düşman yarısında kontrol ettiğin kare sayısı {mine}, düşmanınki {theirs_space}. "
             "Alan, taşlarına manevra imkânı ve düşmana sıkışıklık demektir."],
            ["Merkez piyonlarını destekleyerek ilerlet.", "Taşlarını düşman yarısını gören karelere yerleştir."],
            [{"circle": _n(sq), "kind": "dost"} for sq in CENTER],
            {"type": "space"}))
    elif own_king is not None and not any(o["key"].startswith(("majority", "passer")) for o in out) and board.pieces(chess.PAWN, us):
        out.append(_item(
            side, "long", "king_center", "Şahını oyun sonuna hazırla", 30,
            ["Taşlar azaldı: oyun sonunda şahın merkeze yakın olması piyonları kazanmanın ve korumanın yoludur."],
            ["Şahını merkeze getir.", "Piyonlarını şahının koruyabileceği karelerde tut."],
            [{"circle": _n(c), "kind": "dost"} for c in CENTER],
            {"type": "king_center"}))
    out.sort(key=lambda o: -o["score"])
    return out[:MAX_PER_HORIZON]


def options(board: chess.Board, us: Any, pool: Any = None) -> dict[str, Any]:
    """Konuma ozel kisa ve uzun vadeli plan secenekleri (``strategy.build`` ciktisindan)."""
    board = _board(board)
    us = _color(us)
    side = SIDE[us]
    if board.is_game_over():
        return {"side": side, "short": [], "long": [], "note": "Oyun bitti; beyan edilecek plan yok."}
    if not _own_pieces(board, us) and not board.pieces(chess.PAWN, us):
        return {"side": side, "short": [], "long": [], "note": "Yalnızca şahın kaldı; ölçülebilir bir plan yok."}
    s = strategy.build(board, us, pool)
    plans = {p["key"]: p for p in s["plans"]}
    short = _short_options(board, us, s, plans)
    long_ = _long_options(board, us, s, plans)
    note = ("Bir kısa ve bir uzun vadeli plan seç; sonraki hamlelerinin bu planlara hizmet edip etmediği ölçülecek."
            if short or long_ else "Bu konumda ölçülebilir bir plan yok.")
    return {"side": side, "short": short, "long": long_, "note": note}


# ---------------------------------------------------------------------------
# Hamle uyumu
# ---------------------------------------------------------------------------

Fit = tuple[Optional[bool], str]


def _fit_press(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
               goal: dict[str, Any], san: str) -> Fit:
    t = _sq(goal["square"])
    them = not us
    if move.to_square == t and before.is_capture(move):
        return True, f"{san} hedefi aldı: {sq_loc(_n(t))} taş düştü."
    piece = before.piece_at(t)
    if piece is None or piece.color != them or piece.piece_type != goal.get("piece", piece.piece_type):
        return None, f"Beyan ettiğin hedef ({_n(t)}) artık tahtada değil; bu hamle plana sayılmadı."
    a0, a1 = len(before.attackers(us, t)), len(after.attackers(us, t))
    if a1 > a0:
        return True, f"{san} {sq_dat(_n(t))} baskıyı artırdı (saldıran taş {a0} → {a1})."
    d0, d1 = len(before.attackers(them, t)), len(after.attackers(them, t))
    if d1 < d0:
        return True, f"{san} {_n(t)} hedefinin savunucusunu azalttı (savunan {d0} → {d1})."
    return False, f"{san} {_n(t)} hedefine yeni bir baskı eklemedi."


def _fit_outpost(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
                 goal: dict[str, Any], san: str) -> Fit:
    t = _sq(goal["square"])
    pt = before.piece_type_at(move.from_square)
    if move.to_square == t and pt not in (chess.PAWN, chess.KING):
        return True, f"{san} ile taşın {sq_dat(_n(t))} yerleşti."
    if pt not in (chess.PAWN, chess.KING):
        r0, r1 = _reach(before, us, move.from_square, t), _reach(after, us, move.to_square, t)
        if r1 < r0:
            return True, f"{san} taşı {sq_dat(_n(t))} yaklaştırdı: hedef kareye {r1} hamle kaldı."
    c0, c1 = len(before.attackers(us, t)), len(after.attackers(us, t))
    if c1 > c0:
        return True, f"{san} {_n(t)} karesinin kontrolünü artırdı ({c0} → {c1})."
    return False, f"{san} {sq_dat(_n(t))} yerleşme planına katkı vermiyor."


def _fit_file(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
              goal: dict[str, Any], san: str) -> Fit:
    f = _file(goal["file"])
    on0, reach0 = _heavy_access(before, us, f)
    on1, reach1 = _heavy_access(after, us, f)
    if on1 > on0:
        return True, f"{san} ağır taşı {goal['file']}-hattına getirdi."
    if on1 == on0 and reach1 > reach0:
        return True, f"{san} ağır taşlarına {goal['file']}-hattının yolunu açtı."
    return False, f"{san} {goal['file']}-hattını ele geçirmeye katkı vermiyor."


def _fit_lever(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
               goal: dict[str, Any], san: str) -> Fit:
    src, dst = _sq(goal["from"]), _sq(goal["to"])
    if move.from_square == src and move.to_square == dst:
        return True, f"{san} kırılmayı yaptı."
    if move.from_square == dst and before.piece_type_at(dst) == chess.PAWN and before.is_capture(move):
        return True, f"{san} kırılmayı sürdürüp hattı açtı."
    c0, c1 = len(before.attackers(us, dst)), len(after.attackers(us, dst))
    if c1 > c0:
        return True, f"{san} {_n(dst)} kırılma karesini destekledi ({c0} → {c1})."
    return False, f"{san} {_n(src)}–{_n(dst)} kırılmasını hazırlamıyor."


def _fit_develop(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
                 goal: dict[str, Any], san: str) -> Fit:
    if before.is_castling(move):
        return True, f"{san}: şah güvende, kale oyuna girdi."
    squares = {_sq(s) for s in goal["squares"]}
    if move.from_square in squares:
        m0 = _piece_mobility(before, us, move.from_square)
        m1 = _piece_mobility(after, us, move.to_square)
        if m1 > m0:
            return True, f"{san} pasif taşı daha etkin bir kareye taşıdı (gidebildiği kare {m0} → {m1})."
        return False, f"{san} taşı oynattı ama etkinliği artmadı (gidebildiği kare {m0} → {m1})."
    rest = [sq for sq in squares if before.piece_at(sq) and before.color_at(sq) == us]
    t0 = sum(_piece_mobility(before, us, sq) for sq in rest)
    t1 = sum(_piece_mobility(after, us, sq) for sq in rest if after.piece_at(sq) and after.color_at(sq) == us)
    if rest and t1 >= t0 + 2:
        return True, f"{san} pasif taşlarına yol açtı (toplam hamle seçeneği {t0} → {t1})."
    return False, f"{san} pasif taşları oyuna sokmuyor."


def _fit_castle(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
                goal: dict[str, Any], san: str) -> Fit:
    if before.is_castling(move):
        return True, f"{san}: rok yapıldı, şah güvende."
    if before.has_castling_rights(us) and not after.has_castling_rights(us):
        return False, f"{san} rok hakkını kaybettirdi."
    back = 0 if us == chess.WHITE else 7
    between = [chess.square(f, back) for f in (1, 2, 3, 5, 6)]
    if move.from_square in between and before.piece_type_at(move.from_square) != chess.KING:
        return True, f"{san} şahla kale arasını boşaltıp roku hazırladı."
    return False, f"{san} rok hazırlığına katkı vermiyor."


def _fit_king_center(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
                     goal: dict[str, Any], san: str) -> Fit:
    if before.piece_type_at(move.from_square) == chess.KING:
        d0, d1 = _center_dist(move.from_square), _center_dist(move.to_square)
        if d1 < d0:
            return True, f"{san} şahı merkeze yaklaştırdı."
        return False, f"{san} şahı merkezden uzaklaştırdı ya da yaklaştırmadı."
    return False, f"{san} şahı merkeze getirmiyor."


def _fit_zone(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
              goal: dict[str, Any], san: str) -> Fit:
    them = not us
    label = goal.get("label", "hedef bölgeye")
    squares = [_sq(s) for s in goal["squares"]]
    if goal.get("kind") == "king":
        # Sah ayni kanatta yer degistirdiyse bolgeyi yeniden kur.
        ksq = before.king(them)
        if ksq is not None and abs(chess.square_file(ksq) - _file(goal["king_file"])) <= 1:
            squares = [sq for sq in chess.SQUARES if chess.square_distance(sq, ksq) <= 1]
    pawn_files = {_file(f) for f in goal.get("pawn_files", [])}
    if before.piece_type_at(move.from_square) == chess.PAWN and chess.square_file(move.from_square) in pawn_files:
        contact = any(after.piece_type_at(t) == chess.PAWN and after.color_at(t) == them
                      for t in after.attacks(move.to_square))
        if goal.get("kind") != "center" or contact or _rel_rank(move.to_square, us) >= 3:
            return True, f"{san} ile piyonlar {label} doğru ilerliyor."
    if move.to_square in squares and before.piece_type_at(move.from_square) != chess.PAWN:
        return True, f"{san} taşını {label} soktu."
    a0, a1 = feat.attack_count(before, us, squares), feat.attack_count(after, us, squares)
    if a1 > a0:
        return True, f"{san} {label} baskıyı artırdı (kontrol {a0} → {a1})."
    return False, f"{san} {label} baskı eklemedi."


def _fit_squeeze(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
                 goal: dict[str, Any], san: str) -> Fit:
    them = not us
    m0, m1 = feat.mobility(before, them), after.legal_moves.count()
    if m1 <= m0 - 2:
        return True, f"{san} düşmanın hamle seçeneklerini daralttı ({m0} → {m1})."
    k0, k1 = strategy.king_report(before, us), strategy.king_report(after, us)
    if k0 and k1 and len(k1["escapes"]) < len(k0["escapes"]):
        return True, f"{san} düşman şahının kaçış karelerini azalttı ({len(k0['escapes'])} → {len(k1['escapes'])})."
    return False, f"{san} düşmanı kısıtlamadı (hamle seçenekleri {m0} → {m1})."


def _fit_simplify(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
                  goal: dict[str, Any], san: str) -> Fit:
    them = not us
    captured = before.piece_type_at(move.to_square) if before.is_capture(move) else None
    if captured not in (None, chess.PAWN):
        return True, f"{san} düşmanın bir taşını oyundan çıkardı; oyun sonuna bir adım daha."
    pt = before.piece_type_at(move.from_square)
    if pt not in (chess.PAWN, chess.KING):
        offers = [a for a in after.attackers(them, move.to_square)
                  if strategy.VALUE[after.piece_type_at(a)] == strategy.VALUE[pt]]
        if offers and after.attackers(us, move.to_square):
            return True, f"{san} eşit değerde bir değişim teklif ediyor."
    if pt == chess.KING and not before.pieces(chess.QUEEN, them) and _center_dist(move.to_square) < _center_dist(move.from_square):
        return True, f"{san} şahı oyun sonu için merkeze yaklaştırdı."
    return False, f"{san} değişime ya da sadeleşmeye katkı vermiyor."


def _passed_on(board: chess.Board, us: chess.Color, f: int) -> Optional[int]:
    pawns = [sq for sq in feat.pawn_structure(board, us).passed if chess.square_file(sq) == f]
    return max(pawns, key=lambda sq: _rel_rank(sq, us)) if pawns else None


def _fit_passer(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
                goal: dict[str, Any], san: str) -> Fit:
    f = _file(goal["file"])
    pawn = _passed_on(before, us, f)
    if pawn is None:
        return None, f"{goal['file']}-hattındaki geçer piyon artık yok; bu hamle plana sayılmadı."
    if move.from_square == pawn:
        return True, f"{san} geçer piyonu ilerletti."
    front = pawn + 8 * _forward(us)
    if 0 <= front < 64:
        c0, c1 = len(before.attackers(us, front)), len(after.attackers(us, front))
        if c1 > c0:
            return True, f"{san} geçer piyonun önündeki {_n(front)} karesini destekledi."
    if (before.piece_type_at(move.from_square) == chess.ROOK and chess.square_file(move.to_square) == f
            and _rel_rank(move.to_square, us) < _rel_rank(pawn, us)):
        return True, f"{san} kaleyi geçer piyonun arkasına getirdi."
    return False, f"{san} geçer piyonu ilerletmeye katkı vermiyor."


def _fit_space(before: chess.Board, after: chess.Board, move: chess.Move, us: chess.Color,
               goal: dict[str, Any], san: str) -> Fit:
    s0, s1 = feat.space(before, us), feat.space(after, us)
    if before.piece_type_at(move.from_square) == chess.PAWN and 2 <= chess.square_file(move.from_square) <= 5 \
            and _rel_rank(move.to_square, us) >= 3:
        return True, f"{san} merkez piyonuyla alan kazandı."
    if s1 > s0:
        return True, f"{san} düşman yarısındaki kontrolünü artırdı ({s0} → {s1} kare)."
    return False, f"{san} alan kazanmadı ({s0} → {s1} kare)."


_FIT: dict[str, Callable[..., Fit]] = {
    "press": _fit_press, "outpost": _fit_outpost, "file": _fit_file, "lever": _fit_lever,
    "develop": _fit_develop, "castle": _fit_castle, "king_center": _fit_king_center,
    "zone": _fit_zone, "squeeze": _fit_squeeze, "simplify": _fit_simplify,
    "passer": _fit_passer, "space": _fit_space,
}


def adherence(board_before: chess.Board, move: Any, declared: dict[str, Any]) -> dict[str, Any]:
    """Oyuncunun tek hamlesi beyan edilen plana uyuyor mu: True / False / None (notr)."""
    board = _board(board_before)
    goal = _declared(declared)
    move = _move(board, move)
    us = board.turn
    if declared["side"] != SIDE[us]:
        raise ValueError("Beyan edilen plan hamle sırası kendisinde olan tarafa ait değil.")
    san = board.san(move)
    base = {"key": declared.get("key"), "horizon": declared["horizon"], "san": san, "uci": move.uci()}
    forced = _forced(board, move)
    if forced:
        return {**base, "fits": None, "reason": forced}
    after = board.copy(stack=False)
    after.push(move)
    fits, reason = _FIT[goal["type"]](board, after, move, us, goal, san)
    if fits is False and _rescue(board, us, move):
        return {**base, "fits": None, "reason": "Saldırı altındaki taşını kurtardın; bu hamle plana sayılmadı."}
    return {**base, "fits": fits, "reason": reason}


# ---------------------------------------------------------------------------
# Plan hala gecerli mi
# ---------------------------------------------------------------------------

def _chaseable(board: chess.Board, us: chess.Color, sq: int) -> bool:
    """Hasim piyonu ilerleyerek bu kareye saldirabilir mi (``strategy.holes`` ile ayni kural)."""
    them = not us
    f, r = chess.square_file(sq), chess.square_rank(sq)
    for ep in board.pieces(chess.PAWN, them):
        if abs(chess.square_file(ep) - f) != 1:
            continue
        er = chess.square_rank(ep)
        if (them == chess.WHITE and er < r) or (them == chess.BLACK and er > r):
            return True
    return False


def _verdict(valid: bool, reason: str, achieved: bool = False) -> dict[str, Any]:
    return {"valid": valid, "achieved": achieved, "reason": reason}


def still_valid(board: chess.Board, us: Any, declared: dict[str, Any]) -> dict[str, Any]:
    """Beyan edilen plan bu konumda hala anlamli mi; degilse ya da tamamlandiysa neden."""
    board = _board(board)
    us = _color(us)
    goal = _declared(declared)
    if declared["side"] != SIDE[us]:
        raise ValueError("Beyan edilen plan bu tarafa ait değil.")
    them = not us
    if board.is_game_over():
        return _verdict(False, "Oyun bitti.")
    kind = goal["type"]

    if kind == "press":
        t = _sq(goal["square"])
        piece = board.piece_at(t)
        if piece is None or piece.color != them or piece.piece_type != goal.get("piece", piece.piece_type):
            took = piece is not None and piece.color == us
            return _verdict(False, f"{_n(t)} hedefi alındı; yeni bir kısa vadeli plan seç." if took else
                            f"{_n(t)} hedefi artık orada değil; planı yenile.", achieved=took)
        if piece.piece_type == chess.PAWN:
            ps = feat.pawn_structure(board, them)
            if t not in ps.isolated and t not in ps.backward:
                return _verdict(False, f"{_n(t)} piyonu artık zayıf değil; yapı değişti, planı yenile.")
        elif board.attackers(them, t) and len(board.attackers(them, t)) >= len(board.attackers(us, t)) + 1 \
                and goal.get("piece") != chess.PAWN and not board.is_pinned(them, t):
            return _verdict(False, f"{sq_loc(_n(t))} {PIECE[piece.piece_type]} artık sağlam korunuyor; planı yenile.")
        return _verdict(True, f"{_n(t)} hâlâ hedef.")

    if kind == "outpost":
        t = _sq(goal["square"])
        occ = board.piece_at(t)
        if occ and occ.piece_type == chess.PAWN:
            return _verdict(False, f"{_n(t)} karesinde artık piyon var; yerleşilecek kare kalmadı.")
        if _chaseable(board, us, t):
            return _verdict(False, f"{_n(t)} artık düşman piyonuyla kovalanabilir; zayıf kare değil.")
        if occ and occ.color == us and occ.piece_type not in (chess.PAWN, chess.KING):
            return _verdict(True, f"Taşın {sq_in(_n(t))}: yerleşim tamam, kareyi tut.", achieved=True)
        return _verdict(True, f"{_n(t)} hâlâ kovalanamayan bir kare.")

    if kind == "file":
        f = _file(goal["file"])
        if board.pieces_mask(chess.PAWN, us) & chess.BB_FILES[f]:
            return _verdict(False, f"{goal['file']}-hattına kendi piyonun girdi; hat kapandı.")
        on, _ = _heavy_access(board, us, f)
        if on:
            return _verdict(True, f"{goal['file']}-hattı senin ağır taşında.", achieved=True)
        return _verdict(True, f"{goal['file']}-hattı hâlâ açık.")

    if kind == "lever":
        src, dst = _sq(goal["from"]), _sq(goal["to"])
        if board.piece_type_at(dst) == chess.PAWN and board.color_at(dst) == us:
            return _verdict(True, "Kırılma yapıldı.", achieved=True)
        if board.piece_type_at(src) != chess.PAWN or board.color_at(src) != us:
            return _verdict(False, f"{_n(src)} piyonu artık yerinde değil; kırılma planı düştü.")
        if board.piece_at(dst) is not None:
            return _verdict(False, f"{_n(dst)} karesi kapandı; kırılma yapılamıyor.")
        return _verdict(True, "Kırılma hâlâ mümkün.")

    if kind == "develop":
        ksq = board.king(them)
        idle = {p["square"] for p in strategy.idle_pieces(board, us, ksq) if p["piece_type"] != chess.QUEEN}
        left = [s for s in goal["squares"] if s in idle]
        if not left:
            return _verdict(True, "Pasif taşların oyuna girdi.", achieved=True)
        return _verdict(True, f"Hâlâ pasif: {join_and(left)}.")

    if kind == "castle":
        home = chess.E1 if us == chess.WHITE else chess.E8
        king = board.king(us)
        if king is not None and king != home and chess.square_file(king) in (1, 2, 6) \
                and chess.square_rank(king) == chess.square_rank(home):
            return _verdict(True, "Rok yapıldı.", achieved=True)
        if not board.has_castling_rights(us):
            return _verdict(False, "Rok hakkın kalmadı; şah güvenliği için başka bir plan seç.")
        return _verdict(True, "Rok hâlâ mümkün.")

    if kind == "king_center":
        king = board.king(us)
        if king is not None and _center_dist(king) == 0:
            return _verdict(True, "Şahın merkezde.", achieved=True)
        return _verdict(True, "Şah hâlâ merkeze yaklaşabilir.")

    if kind == "zone":
        zk = goal.get("kind")
        if zk in ("king", "center"):
            ksq = board.king(them)
            kf = _file(goal["king_file"])
            if ksq is None or abs(chess.square_file(ksq) - kf) > 1:
                return _verdict(False, "Düşman şahı kanat değiştirdi; saldırı ekseni artık başka yerde.")
            if zk == "center" and feat.king_safety(board, them).castled:
                return _verdict(False, "Düşman rok yaptı; merkez kırılması şahı artık yakalamıyor.")
            if zk == "king" and not board.pieces(chess.QUEEN, us) and len(_own_pieces(board, us)) <= 2:
                return _verdict(False, "Saldıracak taş kalmadı; şah saldırısı yerine oyun sonu planı seç.")
            return _verdict(True, "Düşman şahı hâlâ aynı kanatta.")
        files = [_file(f) for f in goal.get("pawn_files", [])]
        ours, theirs = _pawn_count(board, us, files), _pawn_count(board, them, files)
        if zk == "minority":
            if theirs == 0 or ours == 0:
                return _verdict(True, "Kanat açıldı: azınlık saldırısı amacına ulaştı.", achieved=True)
            if ours >= theirs:
                return _verdict(False, "Kanattaki piyon dengesi değişti; azınlık saldırısı artık geçerli değil.")
            return _verdict(True, "Azınlık saldırısı sürüyor.")
        if zk == "majority":
            if any(chess.square_file(sq) in files for sq in feat.pawn_structure(board, us).passed):
                return _verdict(True, "Çoğunluktan geçer piyon doğdu.", achieved=True)
            if ours <= theirs:
                return _verdict(False, "Kanattaki piyon çoğunluğun kalmadı.")
            return _verdict(True, "Piyon çoğunluğu duruyor.")
        return _verdict(True, "Plan sürüyor.")

    if kind == "squeeze":
        tg = strategy.targets(board, us)
        king = strategy.king_report(board, us)
        net = bool(king and len(king["escapes"]) <= 1 and king["attackers"])
        if tg["restricted"] or tg["pinned"] or tg["overloaded"] or net:
            return _verdict(True, "Düşmanın kısıtlı taşları hâlâ var.")
        return _verdict(False, "Kısıtlanacak düşman taşı kalmadı; yapı değişti, planı yenile.")

    if kind == "simplify":
        diff = feat.simple_material(board, us) - feat.simple_material(board, them)
        if diff < 1:
            return _verdict(False, "Materyal üstünlüğün kalmadı; sadeleşmek artık sana yaramaz.")
        if feat.non_pawn_material(board) <= 12:
            return _verdict(True, "Oyun sonuna geçildi; üstünlüğü şimdi kazanca çevir.", achieved=True)
        return _verdict(True, f"Materyalde {diff} piyon öndesin.")

    if kind == "passer":
        f = _file(goal["file"])
        if _passed_on(board, us, f) is None:
            return _verdict(False, f"{goal['file']}-hattında geçer piyonun kalmadı.")
        return _verdict(True, "Geçer piyon duruyor.")

    if kind == "space":
        if feat.non_pawn_material(board) <= 12:
            return _verdict(False, "Oyun sonuna gelindi; artık alan değil, şahın ve piyonların etkinliği önemli.")
        return _verdict(True, "Orta oyun sürüyor.")

    return _verdict(True, "Plan sürüyor.")


# ---------------------------------------------------------------------------
# Ozet
# ---------------------------------------------------------------------------

def _rate(k: int, n: int, neutral: int) -> dict[str, Any]:
    lo, hi = wilson(k, n)
    return {"k": k, "n": n, "neutral": neutral, "rate": round(k / n, 3) if n else None,
            "low": round(lo, 3), "high": round(hi, 3)}


def _line(label: str, r: dict[str, Any]) -> str:
    if not r["n"]:
        return f"{label} plan için henüz ölçülen hamle yok."
    return (f"{label} plana uyum: {r['k']}/{r['n']} hamle (%{decimal(r['rate'] * 100, 0)}; "
            f"%95 aralık %{decimal(r['low'] * 100, 0)}–%{decimal(r['high'] * 100, 0)}).")


def summary(records: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Uyum kayitlarindan (``adherence`` ciktilari) vadeye gore k/n ve Wilson %95 araligi."""
    if not isinstance(records, (list, tuple)):
        raise ValueError("Kayıtlar bir liste olmalı.")
    counts = {h: [0, 0, 0] for h in HORIZONS}  # uyan, olculen, notr
    for rec in records:
        if not isinstance(rec, dict) or rec.get("horizon") not in HORIZONS or rec.get("fits") not in (True, False, None):
            raise ValueError("Kayıt bozuk: her kaydın vadesi (short/long) ve uyum değeri (true/false/null) olmalı.")
        c = counts[rec["horizon"]]
        if rec["fits"] is None:
            c[2] += 1
        else:
            c[1] += 1
            c[0] += int(rec["fits"])
    out: dict[str, Any] = {h: _rate(*counts[h]) for h in HORIZONS}
    out["all"] = _rate(*(sum(counts[h][i] for h in HORIZONS) for i in range(3)))
    out["text"] = " ".join(_line(HORIZON_TR[h], out[h]) for h in HORIZONS)
    return out

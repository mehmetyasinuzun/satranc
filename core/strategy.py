"""Harekat planlayici: hamle onermez, oyun kurgular.

Bir tarafin bakisindan konumu okur ve "nereden saldiri baslatilir, hasim nasil
caresiz birakilir" sorusuna deterministik cevaplar uretir:

    king       hasim sahi: kalkan, kacis kareleri, bolgeye saldiran/savunan taslar
    lanes      saha ve hedeflere giden acik/yari acik hatlar ve caprazlar
    holes      hasim kampinda piyonla kovalanamayan zayif kareler (karakollar)
    routes     bosta kalan taslarin bu karelere / hatlara 1-2 hamlelik manevralari
    levers     kirilma piyonlari (temas kuran piyon itisleri) ve piyon firtinasi
    targets    korumasiz taslar, bagli taslar, asiri yuklenmis savunucular,
               zayif piyonlar, sikismis ("caresiz") taslar
    plans      bunlardan puanlanmis harekat planlari + tahtada cizilecek sekiller
    engine     (istege bagli) motor hattinin yogunlastigi kanat; hamle soylemez

Tum metinler sablondan kurulur; olculmeyen bir sey soylenmez.
"""

from __future__ import annotations

from collections import Counter
from typing import Any, Optional

import chess

from core import features as feat
from core import gambit as gambit_mod
from core.turkish import PIECE as PIECE_TR, sq_dat, sq_loc

VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
FILES = "abcdefgh"
COLOR_TR = {chess.WHITE: "Beyaz", chess.BLACK: "Siyah"}


def _n(sq: int) -> str:
    return chess.square_name(sq)


def _dist(a: int, b: int) -> int:
    return chess.square_distance(a, b)


def _as(board: chess.Board, color: chess.Color) -> chess.Board:
    """Ayni dizilisi ``color`` sirasiyla dusunmek icin kopya (gecerken alma silinir)."""
    b = board.copy(stack=False)
    b.turn = color
    b.ep_square = None
    return b


def _wing(file_idx: int) -> str:
    return "vezir kanadı" if file_idx <= 2 else "şah kanadı" if file_idx >= 5 else "merkez"


# ---------------------------------------------------------------------------
# Hasim sahi
# ---------------------------------------------------------------------------

def king_report(board: chess.Board, us: chess.Color) -> dict[str, Any]:
    them = not us
    ksq = board.king(them)
    if ksq is None:
        return {}
    ks = feat.king_safety(board, them)
    ring = [sq for sq in chess.SQUARES if _dist(sq, ksq) == 1]
    zone = ring + [ksq]
    attackers = sorted({a for sq in zone for a in board.attackers(us, sq)
                        if board.piece_type_at(a) != chess.KING})
    defenders = sorted({d for sq in ring for d in board.attackers(them, sq)
                        if board.piece_type_at(d) not in (chess.KING, None)})
    escapes = [sq for sq in ring if not board.attackers(us, sq)
               and not (board.piece_at(sq) and board.piece_at(sq).color == them)]
    forward = 1 if them == chess.WHITE else -1
    kf, kr = chess.square_file(ksq), chess.square_rank(ksq)
    shield_holes = []
    for df in (-1, 0, 1):
        f = kf + df
        if not 0 <= f <= 7:
            continue
        r = kr + forward
        if not 0 <= r <= 7:
            continue
        sq = chess.square(f, r)
        covered = any(board.piece_type_at(p) == chess.PAWN for p in board.attackers(them, sq))
        pawn_here = board.piece_type_at(sq) == chess.PAWN and board.color_at(sq) == them
        if not covered and not pawn_here:
            shield_holes.append(sq)
    danger = round(100.0 - ks.score, 1)
    return {
        "square": _n(ksq), "file": kf, "wing": _wing(kf), "castled": ks.castled,
        "shield": ks.pawn_shield, "open_files_near": ks.open_files_near,
        "escapes": [_n(s) for s in escapes], "attackers": [_n(s) for s in attackers],
        "defenders": [_n(s) for s in defenders], "shield_holes": [_n(s) for s in shield_holes],
        "zone": [_n(s) for s in zone], "danger": danger,
    }


# ---------------------------------------------------------------------------
# Hatlar
# ---------------------------------------------------------------------------

def lanes(board: chess.Board, us: chess.Color, king: dict[str, Any],
          weak_pawns: list[int]) -> list[dict[str, Any]]:
    them = not us
    out: list[dict[str, Any]] = []
    kf = king.get("file")
    for f in range(8):
        mask = chess.BB_FILES[f]
        ours = board.pieces_mask(chess.PAWN, us) & mask
        theirs = board.pieces_mask(chess.PAWN, them) & mask
        if ours:
            continue
        kind = "open" if not theirs else "half_open"
        toward_king = kf is not None and abs(f - kf) <= 1
        target_pawns = [sq for sq in weak_pawns if chess.square_file(sq) == f]
        if not toward_king and not target_pawns and kind == "half_open":
            continue
        heavy = [sq for sq in board.pieces(chess.ROOK, us) | board.pieces(chess.QUEEN, us)]
        on_file = [sq for sq in heavy if chess.square_file(sq) == f]
        reach = [sq for sq in heavy if sq not in on_file and any(
            chess.square_file(t) == f for t in board.attacks(sq))]
        score = (3 if toward_king else 0) + (2 if target_pawns else 0) + (1 if kind == "open" else 0) \
            + len(on_file) + 0.5 * len(reach)
        if score < 2:
            continue
        first, last = (chess.square(f, 0), chess.square(f, 7)) if us == chess.WHITE else (chess.square(f, 7), chess.square(f, 0))
        out.append({
            "type": "file", "file": FILES[f], "kind": kind, "toward_king": toward_king,
            "targets": [_n(s) for s in target_pawns], "occupied_by": [_n(s) for s in on_file],
            "can_reach": [_n(s) for s in reach], "score": score,
            "from": _n(first), "to": _n(last),
            "text": (f"{FILES[f]}-hattı {'açık' if kind == 'open' else 'yarı açık'}"
                     + (" ve düşman şahına bakıyor" if toward_king else "")
                     + (f"; hedef: {', '.join(_n(s) for s in target_pawns)} piyonu" if target_pawns else "")
                     + (f". Ağır taşın zaten hatta ({', '.join(_n(s) for s in on_file)})." if on_file else
                        f". Kale/vezir {', '.join(_n(s) for s in reach)} bir hamlede hatta geçebilir." if reach else
                        ". Henüz bu hatta ağır taş yok.")),
        })
    # Caprazlar: fil/vezirden sah bolgesine en cok bir engelle uzanan hatlar.
    zone = {chess.parse_square(s) for s in king.get("zone", [])}
    seen: set[tuple[int, int]] = set()
    for sq in board.pieces(chess.BISHOP, us) | board.pieces(chess.QUEEN, us):
        for df, dr in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
            f, r = chess.square_file(sq), chess.square_rank(sq)
            blockers = []
            while True:
                f, r = f + df, r + dr
                if not (0 <= f <= 7 and 0 <= r <= 7):
                    break
                t = chess.square(f, r)
                if t in zone:
                    if len(blockers) <= 1 and (sq, t) not in seen:
                        own_block = blockers and board.color_at(blockers[0]) == us
                        seen.add((sq, t))
                        out.append({
                            "type": "diagonal", "kind": "x_ray" if blockers else "clear",
                            "from": _n(sq), "to": _n(t), "piece": PIECE_TR[board.piece_type_at(sq)],
                            "blocker": _n(blockers[0]) if blockers else None, "toward_king": True,
                            "score": 3.5 if not blockers else 2.0 if not own_block else 2.5,
                            "text": (f"{sq_loc(_n(sq))} {PIECE_TR[board.piece_type_at(sq)]} çaprazdan "
                                     f"şah bölgesine ({_n(t)}) "
                                     + ("doğrudan bakıyor." if not blockers else
                                        f"{_n(blockers[0])} engeli kalkarsa bakıyor"
                                        + (" (engel kendi taşın: çekilirse açılır)." if own_block else " (x-ışını)."))),
                        })
                    break
                if board.piece_at(t):
                    blockers.append(t)
                    if len(blockers) > 1:
                        break
    out.sort(key=lambda x: -x["score"])
    return out[:6]


# ---------------------------------------------------------------------------
# Zayif kareler ve manevra rotalari
# ---------------------------------------------------------------------------

def holes(board: chess.Board, us: chess.Color, king_sq: Optional[int]) -> list[dict[str, Any]]:
    them = not us
    ranks = (3, 4, 5) if us == chess.WHITE else (4, 3, 2)
    enemy_pawns = list(board.pieces(chess.PAWN, them))
    out = []
    for r in ranks:
        for f in range(8):
            sq = chess.square(f, r)
            occ = board.piece_at(sq)
            if occ and occ.piece_type == chess.PAWN:
                continue
            chaseable = False
            for ep in enemy_pawns:
                ef, er = chess.square_file(ep), chess.square_rank(ep)
                if abs(ef - f) != 1:
                    continue
                # Hasim piyonu bu kareye ilerleyerek saldirabilir mi?
                if (them == chess.WHITE and er < r) or (them == chess.BLACK and er > r):
                    chaseable = True
                    break
            if chaseable:
                continue
            supported = any(board.piece_type_at(p) == chess.PAWN for p in board.attackers(us, sq))
            near_king = king_sq is not None and _dist(sq, king_sq) <= 2
            central = 2 <= f <= 5
            depth = (r - 3) if us == chess.WHITE else (4 - r)
            score = 1 + (3 if supported else 0) + (3 if near_king else 0) + (1 if central else 0) + depth
            out.append({"square": _n(sq), "supported": supported, "near_king": near_king,
                        "occupied_by_us": bool(occ and occ.color == us), "score": score})
    out.sort(key=lambda h: -h["score"])
    return out[:5]


def _safe(board: chess.Board, us: chess.Color, sq: int, piece_type: chess.PieceType) -> bool:
    """Kaba guvenlik: hasim piyonu vurmuyor ve daha degersiz bir hasim tasi vurmuyor."""
    them = not us
    for a in board.attackers(them, sq):
        pt = board.piece_type_at(a)
        if pt is not None and VALUE[pt] < VALUE[piece_type]:
            return False
    return not (board.attackers(them, sq) and not board.attackers(us, sq))


def route(board: chess.Board, us: chess.Color, src: int, target: int) -> Optional[list[int]]:
    """``src``teki tas ``target``a en cok iki hamlede (hasim cevabi yok sayilarak) ulasir mi."""
    b = _as(board, us)
    piece = b.piece_at(src)
    if piece is None or piece.color != us or piece.piece_type in (chess.PAWN, chess.KING):
        return None
    pt = piece.piece_type

    def landing(bb: chess.Board, sq: int) -> bool:
        occ = bb.piece_at(sq)
        return occ is None or occ.color != us

    if target in b.attacks(src) and landing(b, target):
        return [src, target]
    best: Optional[list[int]] = None
    for mid in b.attacks(src):
        if not landing(b, mid) or b.piece_at(mid) is not None or not _safe(b, us, mid, pt):
            continue
        b2 = b.copy(stack=False)
        b2.remove_piece_at(src)
        b2.set_piece_at(mid, piece)
        if target in b2.attacks(mid) and landing(b2, target):
            path = [src, mid, target]
            # Merkeze yakin ara kareyi tercih et (okunakli rota).
            if best is None or abs(3.5 - chess.square_file(mid)) < abs(3.5 - chess.square_file(best[1])):
                best = path
    return best


def idle_pieces(board: chess.Board, us: chess.Color, king_sq: Optional[int]) -> list[dict[str, Any]]:
    b = _as(board, us)
    out = []
    for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
        for sq in board.pieces(pt, us):
            mobility = sum(1 for m in b.legal_moves if m.from_square == sq)
            far = king_sq is not None and _dist(sq, king_sq) >= 5
            if mobility <= 3 or (far and pt != chess.QUEEN):
                out.append({"square": _n(sq), "piece": PIECE_TR[pt], "piece_type": pt,
                            "mobility": mobility, "far": far})
    return out


# ---------------------------------------------------------------------------
# Kirilma piyonlari
# ---------------------------------------------------------------------------

def levers(board: chess.Board, us: chess.Color, king_file: Optional[int]) -> list[dict[str, Any]]:
    them = not us
    b = _as(board, us)
    out = []
    for m in b.legal_moves:
        if b.piece_type_at(m.from_square) != chess.PAWN or b.is_capture(m) or m.promotion:
            continue
        b2 = b.copy(stack=False)
        b2.push(m)
        hits = [t for t in b2.attacks(m.to_square)
                if b2.piece_type_at(t) == chess.PAWN and b2.color_at(t) == them]
        if not hits:
            continue
        storm = king_file is not None and abs(chess.square_file(m.to_square) - king_file) <= 1
        out.append({"from": _n(m.from_square), "to": _n(m.to_square), "hits": [_n(t) for t in hits],
                    "storm": storm, "wing": _wing(chess.square_file(m.to_square)),
                    "safe": not any(board.piece_type_at(a) == chess.PAWN for a in board.attackers(them, m.to_square))
                    or bool(board.attackers(us, m.to_square))})
    out.sort(key=lambda x: (not x["storm"], not x["safe"]))
    return out[:5]


def storm_pawns(board: chess.Board, us: chess.Color, king_file: Optional[int]) -> list[str]:
    if king_file is None:
        return []
    out = []
    for sq in board.pieces(chess.PAWN, us):
        if abs(chess.square_file(sq) - king_file) <= 1:
            out.append(_n(sq))
    return out


# ---------------------------------------------------------------------------
# Hedefler ve caresiz taslar
# ---------------------------------------------------------------------------

def targets(board: chess.Board, us: chess.Color) -> dict[str, Any]:
    them = not us
    loose, hanging, pinned, restricted, overloaded = [], [], [], [], []
    tb = _as(board, them)
    attacked_by_us = chess.SquareSet()
    for sq in chess.SQUARES:
        if board.attackers(us, sq):
            attacked_by_us.add(sq)
    defender_of: dict[int, list[int]] = {}
    for sq, piece in board.piece_map().items():
        if piece.color != them or piece.piece_type == chess.KING:
            continue
        defenders = [d for d in board.attackers(them, sq)]
        attackers = list(board.attackers(us, sq))
        if not defenders and piece.piece_type != chess.PAWN:
            (hanging if attackers else loose).append({"square": _n(sq), "piece": PIECE_TR[piece.piece_type],
                                                       "attackers": [_n(a) for a in attackers]})
        if board.is_pinned(them, sq):
            pinned.append({"square": _n(sq), "piece": PIECE_TR[piece.piece_type],
                           "pinner": _n(next(iter(board.pin(them, sq) & board.occupied_co[us]), sq))
                           if board.pin(them, sq) & board.occupied_co[us] else None})
        if attackers and len(defenders) == 1:
            defender_of.setdefault(defenders[0], []).append(sq)
        home = chess.square_rank(sq) == (0 if them == chess.WHITE else 7)
        if piece.piece_type in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) and (not home or attackers):
            # Ev sirasindaki gelismemis taslar "sikismis" sayilmaz; ancak saldiri altindaysa.
            safe = [m.to_square for m in tb.legal_moves if m.from_square == sq
                    and not board.attackers(us, m.to_square)]
            if len(safe) <= 1:
                restricted.append({"square": _n(sq), "piece": PIECE_TR[piece.piece_type],
                                   "safe_squares": [_n(s) for s in safe]})
    for d, guarded in defender_of.items():
        if len(guarded) >= 2:
            pt = board.piece_type_at(d)
            overloaded.append({"square": _n(d), "piece": PIECE_TR.get(pt, "taş"),
                               "guards": [_n(g) for g in guarded]})
    ps = feat.pawn_structure(board, them)
    weak = sorted(set(ps.isolated) | set(ps.backward))
    weak_rows = [{"square": _n(sq), "kind": "izole" if sq in ps.isolated else "geride",
                  "attackers": len(board.attackers(us, sq)), "defenders": len(board.attackers(them, sq))}
                 for sq in weak]
    return {"hanging": hanging, "loose": loose, "pinned": pinned, "overloaded": overloaded,
            "restricted": restricted, "weak_pawns": weak_rows, "_weak_squares": weak}


# ---------------------------------------------------------------------------
# Motor hattinin yonu (hamle soylemeden)
# ---------------------------------------------------------------------------

def engine_direction(board: chess.Board, us: chess.Color, pool: Any) -> Optional[dict[str, Any]]:
    try:
        b = _as(board, us) if board.turn != us else board
        if not b.is_valid():
            return None
        ev = pool.evaluate(b, "standard", multipv=1)
    except Exception:  # noqa: BLE001 - motor yoksa plan yine kurulur
        return None
    if ev.best is None:
        return None
    pv = ev.best.pv_uci(10)
    probe = b.copy(stack=False)
    ours = []
    for i, uci in enumerate(pv):
        move = chess.Move.from_uci(uci)
        if move not in probe.legal_moves:
            break
        if i % 2 == 0:
            ours.append((probe.piece_type_at(move.from_square), move.to_square))
        probe.push(move)
    if len(ours) < 2:
        return None
    wings = Counter(_wing(chess.square_file(t)) for _, t in ours)
    pieces = Counter(PIECE_TR[pt] for pt, _ in ours if pt)
    wing, n = wings.most_common(1)[0]
    wp = ev.wp_pov(us)
    return {"wing": wing, "share": round(n / len(ours), 2), "moves_considered": len(ours),
            "pieces": [p for p, _ in pieces.most_common(2)], "wp": round(wp, 1),
            "stance": "attack" if wp >= 60 else "balance" if wp >= 40 else "counter",
            "text": (f"Motorun önümüzdeki {len(ours)} hamlelik hattı {wing} üzerinde yoğunlaşıyor "
                     f"({n}/{len(ours)}); öne çıkan taşlar: {', '.join(p for p, _ in pieces.most_common(2))}.")}


# ---------------------------------------------------------------------------
# Planlar
# ---------------------------------------------------------------------------

def _plan(key: str, title: str, score: float, why: list[str], steps: list[str], shapes: list[dict[str, Any]]) -> dict[str, Any]:
    return {"key": key, "title": title, "score": round(max(0.0, min(100.0, score))), "why": why,
            "steps": steps, "shapes": shapes}


def build(board: chess.Board, us: Optional[chess.Color] = None, pool: Any = None) -> dict[str, Any]:
    us = board.turn if us is None else us
    them = not us
    king = king_report(board, us)
    ksq = chess.parse_square(king["square"]) if king else None
    tg = targets(board, us)
    weak_sq = tg.pop("_weak_squares")
    ln = lanes(board, us, king, weak_sq) if king else []
    hl = holes(board, us, ksq)
    lv = levers(board, us, king.get("file") if king else None)
    idle = idle_pieces(board, us, ksq)
    storm = storm_pawns(board, us, king.get("file") if king else None)
    own_king = board.king(us)
    opposite = own_king is not None and king and abs(chess.square_file(own_king) - king["file"]) >= 3
    engine = engine_direction(board, us, pool) if pool is not None else None

    # Manevralar: bosta kalan taslardan en iyi zayif karelere / sah bolgesine.
    routes = []
    used_targets: set[int] = set()
    goal_squares = [chess.parse_square(h["square"]) for h in hl if not h["occupied_by_us"]]
    if king:
        goal_squares += [chess.parse_square(s) for s in king["shield_holes"]]
    for piece in sorted(idle, key=lambda p: (p["piece_type"] == chess.QUEEN, -p["far"])):
        src = chess.parse_square(piece["square"])
        for goal in goal_squares:
            if goal in used_targets:
                continue
            path = route(board, us, src, goal)
            if path and len(path) >= 2:
                used_targets.add(goal)
                routes.append({"piece": piece["piece"], "path": [_n(s) for s in path],
                               "goal": _n(goal), "text": f"{piece['piece'].capitalize()} "
                               + "–".join(_n(s) for s in path)
                               + f": {sq_dat(_n(goal))} {'yerleşim' if goal in [chess.parse_square(h['square']) for h in hl] else 'şah bölgesine sızma'}"})
                break
    plans = []
    if king:
        k_lanes = [x for x in ln if x.get("toward_king")]
        k_levers = [x for x in lv if x["storm"]]
        k_routes = [r for r in routes if chess.square_distance(chess.parse_square(r["goal"]), ksq) <= 2]
        score = king["danger"] * 0.5 + len(king["attackers"]) * 7 + len(k_lanes) * 8 + len(k_levers) * 6 \
            + (12 if opposite and storm else 0) + max(0, 3 - len(king["escapes"])) * 5 + len(k_routes) * 5 \
            - len(king["defenders"]) * 3
        why = [f"Düşman şahı {king['square']} ({king['wing']}): piyon kalkanı {king['shield']}/3, "
               f"kaçış karesi {len(king['escapes'])}, bölgeye bakan taşın {len(king['attackers'])}, "
               f"savunan taşı {len(king['defenders'])}."]
        if king["shield_holes"]:
            why.append(f"Kalkanda piyonla korunmayan delik: {', '.join(king['shield_holes'])}.")
        if opposite and storm:
            why.append(f"Şahlar zıt kanatlarda: {', '.join(storm)} piyonlarınla fırtına kendi şahını açmaz.")
        steps = [x["text"] for x in k_lanes[:2]] + [r["text"] for r in k_routes[:2]] \
            + [f"Kırılma: {x['from']}–{x['to']} ile {', '.join(x['hits'])} piyonuna temas." for x in k_levers[:2]]
        if not steps:
            steps = ["Önce taşlarını şah kanadına topla; hat açmadan saldırı erken."]
        shapes = [{"reticle": king["square"], "kind": "hasim"}] \
            + [{"square": s, "kind": "hasim"} for s in king["shield_holes"]] \
            + [{"x": s} for s in king["escapes"]] \
            + [{"from": x["from"], "to": x["to"], "kind": "alt", "dashed": True, "lane": True} for x in k_lanes[:3]] \
            + [{"path": r["path"], "kind": "dost"} for r in k_routes[:2]] \
            + [{"from": x["from"], "to": x["to"], "kind": "dikkat"} for x in k_levers[:2]]
        plans.append(_plan("king_attack", f"Şah saldırısı · {king['wing']}", score, why, steps, shapes))

        if not king["castled"] and king["file"] in (3, 4):
            central_levers = [x for x in lv if x["wing"] == "merkez"]
            open_center = [x for x in ln if x.get("type") == "file" and x.get("file") in "de"]
            score = 35 + len(central_levers) * 12 + len(open_center) * 12 + len(king["attackers"]) * 5
            plans.append(_plan(
                "center_break", "Merkez kırılması · şah rok yapmadı", score,
                [f"Düşman şahı hâlâ {king['square']}'de ve rok yapmamış; merkez açılırsa en çok o zarar görür."],
                [f"Kırılma: {x['from']}–{x['to']} ({', '.join(x['hits'])} ile temas)." for x in central_levers[:2]]
                + [x["text"] for x in open_center[:1]] or ["Merkezde piyon gerginliği kur, sonra hattı aç."],
                [{"reticle": king["square"], "kind": "hasim"}]
                + [{"from": x["from"], "to": x["to"], "kind": "dikkat"} for x in central_levers[:2]]))

    if hl:
        best = hl[0]
        r = next((r for r in routes if r["goal"] == best["square"]), None)
        score = best["score"] * 7 + (10 if r else 0) + (8 if best["occupied_by_us"] else 0)
        plans.append(_plan(
            "outpost", f"Zayıf kare işgali · {best['square']}", score,
            [f"{best['square']} düşman piyonlarıyla bir daha kovalanamaz"
             + (", kendi piyonunla destekli (karakol)" if best["supported"] else "")
             + (", şah bölgesine yakın" if best["near_king"] else "") + "."]
            + ([f"Diğer zayıf kareler: {', '.join(h['square'] for h in hl[1:4])}."] if len(hl) > 1 else []),
            ([r["text"]] if r else ["Bu kareye bir at ya da fil yerleştirecek rotayı hazırla."])
            + (["Kare zaten senin taşında: değiş tokuşla kaptırmadan tut."] if best["occupied_by_us"] else []),
            [{"circle": h["square"], "kind": "dost"} for h in hl[:3]] + ([{"path": r["path"], "kind": "dost"}] if r else [])))

    wp_rows = [w for w in tg["weak_pawns"]]
    pawn_lanes = [x for x in ln if x.get("type") == "file" and x.get("targets")]
    if wp_rows:
        target = max(wp_rows, key=lambda w: (any(w["square"] in x["targets"] for x in pawn_lanes), w["attackers"] - w["defenders"]))
        lane = next((x for x in pawn_lanes if target["square"] in x["targets"]), None)
        score = 25 + (20 if lane else 0) + 8 * (target["attackers"] - target["defenders"] + 1)
        plans.append(_plan(
            "pawn_siege", f"Zayıf piyon kuşatması · {target['square']}", score,
            [f"{target['square']} {target['kind']} piyon: saldıran {target['attackers']}, savunan {target['defenders']}."],
            ([lane["text"], "Ağır taşları bu hatta ikile (kale + kale ya da kale + vezir)."] if lane else
             ["Piyonu hedef al: savunucuları bağla, saldıran sayısını artır."]),
            [{"reticle": target["square"], "kind": "hasim"}]
            + ([{"from": lane["from"], "to": lane["to"], "kind": "alt", "dashed": True, "lane": True}] if lane else [])))

    restricted = tg["restricted"]
    # Kacis karesi azligi tek basina mat agi degildir (rok yapmis sah dogal olarak sikisiktir):
    # bolgeye bakan bir tasin ya da saha giden bir hattin olmasi gerekir.
    net = bool(king and len(king["escapes"]) <= 1 and (king["attackers"] or any(x.get("toward_king") for x in ln)))
    if restricted or net or tg["pinned"] or tg["overloaded"]:
        score = 20 + len(restricted) * 12 + (25 if net else 0) \
            + len(tg["pinned"]) * 10 + len(tg["overloaded"]) * 10
        why = []
        if restricted:
            why.append("Hareketi kısıtlı düşman taşları: " + ", ".join(
                f"{sq_loc(r['square'])} {r['piece']} ({len(r['safe_squares'])} güvenli kare)" for r in restricted[:3]) + ".")
        if net:
            why.append(f"Düşman şahının yalnızca {len(king['escapes'])} kaçış karesi var"
                       + (f" ({', '.join(king['escapes'])})" if king["escapes"] else "") + ": mat ağı kurulabilir.")
        if tg["pinned"]:
            why.append("Bağlı taşlar: " + ", ".join(f"{p['square']} {p['piece']}" for p in tg["pinned"][:3]) + ".")
        if tg["overloaded"]:
            why.append("Aşırı yüklenmiş savunucu: " + ", ".join(
                f"{o['square']} {o['piece']} ({', '.join(o['guards'])} karelerini tek başına tutuyor)" for o in tg["overloaded"][:2]) + ".")
        steps = []
        if restricted:
            steps.append("Kısıtlı taşın kalan kaçış karesini de kontrol altına al; taşa saldırmadan önce hapset.")
        if net:
            steps.append("Kaçış karelerini piyon ya da hafif taşla tut, sonra şaha giden hatları aç.")
        if tg["overloaded"]:
            steps.append("Aşırı yüklenmiş savunucunun tuttuğu ikinci hedefe baskı ekle: ikisini birden koruyamaz.")
        if tg["pinned"]:
            steps.append("Bağlı taşa ikinci kez saldır; bağı bozmadan baskıyı artır.")
        shapes = [{"circle": r["square"], "kind": "dikkat"} for r in restricted[:3]] \
            + ([{"x": s} for s in king["escapes"]] if net else []) \
            + [{"circle": p["square"], "kind": "alt"} for p in tg["pinned"][:2]] \
            + [{"circle": o["square"], "kind": "hasim"} for o in tg["overloaded"][:2]]
        plans.append(_plan("squeeze", "Kısıtla ve çaresiz bırak", score, why, steps, shapes))

    if pool is not None and board.turn == us:
        for g in gambit_mod.opportunities(board, us, pool):
            plans.append(_plan(
                "gambit", f"Gambit fırsatı · {g['square']} {g['piece']}", 62 + min(20, len(g["compensation"]) * 5),
                [f"Motorun ilk {g['rank']} hattı arasında {g['square']} karesindeki {g['piece']} verilebiliyor; "
                 f"verdikten sonra kazanma şansın %{g['wp_after']:.0f}."],
                ([f"Karşılık: {', '.join(g['compensation'])}."] if g["compensation"] else [])
                + [f"Düşman alırsa ({g['capture_san']}) gelişim ve hatlar senin lehine açılır; almazsa piyon baskı kurar."],
                [{"circle": g["square"], "kind": "dikkat"}, {"from": g["uci"][:2], "to": g["uci"][2:4], "kind": "dikkat", "dashed": True}]))
    if engine:
        for p in plans:
            if p["key"] == "king_attack" and engine["wing"] == king.get("wing"):
                p["score"] = min(100, p["score"] + 10)
                p["why"].append("Motorun hattı da bu kanatta yoğunlaşıyor.")
    plans.sort(key=lambda p: -p["score"])

    stance = engine["stance"] if engine else None
    summary_parts = []
    if plans:
        summary_parts.append(f"Önerilen eksen: {plans[0]['title'].lower()}.")
    if king:
        summary_parts.append(f"Düşman şahı {king['square']}: kalkan {king['shield']}/3, kaçış {len(king['escapes'])} kare.")
    if stance == "counter":
        summary_parts.append("Konum aleyhine: saldırıdan önce karşı oyun ve sağlamlaştırma.")
    elif stance == "attack":
        summary_parts.append("Konum lehine: inisiyatifi bırakmadan baskıyı artır.")
    return {
        "side": "white" if us == chess.WHITE else "black", "side_label": COLOR_TR[us],
        "summary": " ".join(summary_parts), "plans": plans[:4], "king": king, "lanes": ln, "holes": hl,
        "routes": routes, "levers": lv, "targets": tg, "idle": [{k: v for k, v in p.items() if k != "piece_type"} for p in idle],
        "storm_pawns": storm, "opposite_castling": bool(opposite), "engine": engine,
        "note": "Hamle önerisi değildir: konumun yapısından çıkarılan saldırı eksenleri ve manevralar.",
    }

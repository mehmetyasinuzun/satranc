"""Acilis agaci: kitaptaki bir pozisyondan oyunun dallanabilecegi adli hatlar.

Kaynak ``core.openings`` kitabidir; motor gerekmez. Dort sorgu:

* ``branches``  -- bu pozisyondan kitaptaki devam hamleleri (her hamle bir dal).
* ``tree``      -- ayni dallarin ``depth`` ply derinlige acilmis ic ice hali.
* ``gambits``   -- ``depth`` ply icinde ulasilabilen gambitler ve oraya giden yol.
* ``path_to``   -- secilen bir hatta oyuncunun oynamasi gerekenler, rakibin vermesi
                   gereken yanitlar.

Gambit tespiti veriye dayanir, elle yazilmis acilis listesi yoktur. Bir hamle
gambittir, eger:

* hamleden sonraki pozisyonun **kendi** kitap adi, ust pozisyonun adinda olmayan
  yeni bir "... Gambit" ifadesi getiriyorsa ("Accepted/Declined" ekleri teklif
  degil yanittir, sayilmaz); ya da
* hamle ``core.gambit.offer`` olcutuyle hasima bedava materyal birakiyorsa.

Adsiz ara pozisyonlar en yakin adli atasinin adini tasir (``named: False``);
bir alt varyantin adini erkenden almazlar.
"""

from __future__ import annotations

import re
from functools import lru_cache
from typing import Any, Iterable, Optional, Sequence, Union

import chess

from core import gambit as gambit_mod
from core.openings import book
from core.openings_tr import tr_opening

#: "Gambit" ve "Countergambit" ifadeleri; kabul/ret/davet ekleri teklif degil yanittir.
_GAMBIT_WORD = re.compile(r"gambit\b", re.I)
_RESPONSE_WORD = re.compile(r"\b(accepted|declined|refused|invitation)\b", re.I)


def _side(color: chess.Color) -> str:
    return "white" if color == chess.WHITE else "black"


def _gambit_phrases(name: Optional[str]) -> frozenset[str]:
    """Adin teklif bildiren gambit parcalari ("King's Gambit", "Kieseritzky Gambit")."""
    if not name:
        return frozenset()
    out = set()
    for part in re.split(r"[:,]", name):
        part = part.strip()
        if _GAMBIT_WORD.search(part) and not _RESPONSE_WORD.search(part):
            out.add(part)
    return frozenset(out)


def _own_name(board: chess.Board) -> Optional[str]:
    entry = book().lookup(board)
    return entry.name if entry else None


def _context(board: chess.Board) -> tuple[Optional[str], Optional[str]]:
    """Pozisyonun adi ya da (adsizsa) hamle gecmisindeki en yakin adli atasinin adi ve ECO'su."""
    bk = book()
    probe = board.copy()
    while True:
        entry = bk.lookup(probe)
        if entry is not None:
            return entry.name, entry.eco
        if not probe.move_stack:
            return None, None
        probe.pop()


@lru_cache(maxsize=16384)
def _material_offer(fen: str, uci: str) -> bool:
    """``core.gambit.offer`` sonucu; kitap sabit oldugu icin kenar basina bir kez hesaplanir."""
    try:
        board, move = chess.Board(fen), chess.Move.from_uci(uci)
    except ValueError:
        return False
    # Hizli eleme: hamleden sonra hasimin hic alisi yoksa materyal de birakilmamistir.
    after = board.copy(stack=False)
    after.push(move)
    if not any(after.generate_pseudo_legal_captures()):
        return False
    return gambit_mod.offer(board, move) is not None


def _numbered(board: chess.Board, sans: Sequence[str]) -> str:
    """SAN dizisini hamle numaralariyla yazar: "2.f4 exf4 3.Nf3" ya da "2…exf4"."""
    number, turn = board.fullmove_number, board.turn
    parts: list[str] = []
    for i, san in enumerate(sans):
        if turn == chess.WHITE:
            parts.append(f"{number}.{san}")
        elif i == 0:
            parts.append(f"{number}…{san}")
        else:
            parts.append(san)
        if turn == chess.BLACK:
            number += 1
        turn = not turn
    return " ".join(parts)


def _game_path(board: chess.Board) -> list[str]:
    """Tahtanin hamle gecmisi SAN olarak (kok dugumun ``path`` alani)."""
    replay = board.root()
    out = []
    for move in board.move_stack:
        out.append(replay.san(move))
        replay.push(move)
    return out


def _edges(board: chess.Board, context_name: Optional[str], context_eco: Optional[str] = None) -> list[tuple[dict[str, Any], chess.Board]]:
    """Kitaptaki devam hamleleri: (dal sozlugu, hamleden sonraki tahta) ciftleri, siralı."""
    bk = book()
    bk.load()
    kids = bk._children.get(board.epd(), {})  # noqa: SLF001 - ayni paket, salt okuma
    if not kids:
        return []
    fen = board.fen()
    parent_phrases = _gambit_phrases(context_name)
    mover = board.turn
    out = []
    for child in sorted(kids.values(), key=lambda c: (-c.popularity, c.san)):
        move = chess.Move.from_uci(child.uci)
        if not board.is_legal(move):
            continue
        after = board.copy(stack=False)
        after.push(move)
        entry = bk.lookup(after)
        named = entry is not None
        # Adsiz pozisyon atasinin adini tasir; atasi da yoksa (kitabin ilk hamleleri) dalin adini.
        name = entry.name if named else (context_name or child.name)
        eco = entry.eco if named else (context_eco if context_name else child.eco)
        new_phrases = (_gambit_phrases(entry.name) - parent_phrases) if named else frozenset()
        by_name = bool(new_phrases)
        by_material = _material_offer(fen, child.uci)
        has_kids = bool(bk._children.get(after.epd()))  # noqa: SLF001
        node = {
            "uci": child.uci,
            "san": child.san,
            "name": tr_opening(name),
            "name_en": name,
            "eco": eco or "",
            "named": named,
            "gambit": by_name or by_material,
            "gambit_name": tr_opening(sorted(new_phrases)[0]) if by_name else None,
            "gambit_by": ("name+material" if by_material else "name") if by_name
                         else ("material" if by_material else None),
            "side": _side(mover),
            "lines": child.popularity,
            "leaf": not has_kids,
            "fen": after.fen(),
        }
        out.append((node, after))
    # Ana hatlar once: kitapta altinda daha cok hat olan dal, esitlikte SAN sirasi.
    out.sort(key=lambda item: (-item[0]["lines"], item[0]["san"]))
    return out


def branches(board: chess.Board) -> list[dict[str, Any]]:
    """Bu pozisyondan kitaptaki devamlar; kitap disinda bos liste."""
    name, eco = _context(board)
    return [node for node, _ in _edges(board, name, eco)]


def _expand(board: chess.Board, context: tuple[Optional[str], Optional[str]], depth: int, limit: int,
            moves: list[str], path: list[str]) -> tuple[list[dict[str, Any]], int]:
    edges = _edges(board, *context)
    shown, rest = edges[:limit], len(edges) - min(limit, len(edges))
    out = []
    for node, after in shown:
        node = dict(node)
        node["moves"] = moves + [node["uci"]]
        node["path"] = path + [node["san"]]
        child_context = (node["name_en"], node["eco"]) if node["named"] else context
        if depth > 1 and not node["leaf"]:
            node["children"], node["more"] = _expand(after, child_context, depth - 1, limit,
                                                     node["moves"], node["path"])
            node["expanded"] = True
        else:
            node["children"], node["more"] = [], 0
            node["expanded"] = False
        out.append(node)
    return out, rest


def tree(board: chess.Board, depth: int = 2, limit: int = 6) -> dict[str, Any]:
    """Kok (simdiki pozisyon) ve ``depth`` ply derinlige acilmis dallar.

    Her dugumde ``moves`` kokten itibaren UCI, ``path`` oyun basindan SAN'dir.
    ``more``: ``limit`` yuzunden gosterilmeyen kardes dal sayisi. ``expanded``
    yanlissa ve ``leaf`` yanlissa dugumun altinda kitap devam ediyordur.
    """
    name, eco = _context(board)
    path = _game_path(board)
    children, more = ([], 0)
    if depth > 0 and limit > 0:
        children, more = _expand(board, (name, eco), depth, limit, [], path)
    return {
        "name": tr_opening(name),
        "name_en": name,
        "eco": eco or "",
        "named": _own_name(board) is not None,
        "in_book": book().is_book(board),
        "path": path,
        "text": _numbered(board.root(), path),
        "turn": _side(board.turn),
        "fen": board.fen(),
        "moves": [],
        "children": children,
        "more": more,
        "expanded": True,
        "leaf": not children,
    }


def gambits(board: chess.Board, depth: int = 4) -> list[dict[str, Any]]:
    """``depth`` ply icinde ulasilabilen gambitler (ilk karsilasilan yol).

    Her kayit: gambitin adi, teklif eden taraf, kokten UCI/SAN yol, numarali
    metin ve isbirligi gereken taraf (yolda hamlesi olan diger renk). Ayni gambit
    birden cok yoldan geliyorsa en kisa, esitlikte en ana yol kalir.
    """
    found: dict[tuple[str, str], dict[str, Any]] = {}
    # Genislik oncelikli: once kisa yollar bulunur, ayni gambitin uzun yolu elenir.
    frontier = [(board, _context(board), [], [])]
    for ply in range(1, max(0, depth) + 1):
        nxt = []
        for here, context, moves, sans in frontier:
            for node, after in _edges(here, *context):
                m, s = moves + [node["uci"]], sans + [node["san"]]
                if node["gambit"]:
                    title = node["gambit_name"] or node["name"]
                    key = (title or "", node["side"])
                    if key not in found:
                        found[key] = _gambit_record(board, node, m, s, ply, len(found))
                if not node["leaf"]:
                    nxt.append((after, (node["name_en"], node["eco"]) if node["named"] else context, m, s))
        frontier = nxt
    # Once adiyla gambit olanlar, onlarin icinde kitapta en cok islenenler (Vezir, Sah
    # gambiti); yalnizca materyal olcutuyle yakalananlar (Eski Benoni gibi) sona.
    return sorted(found.values(), key=lambda g: (g["gambit_by"] == "material", -g["lines"],
                                                 g["ply"], g.pop("_order")))


def _gambit_record(root: chess.Board, node: dict[str, Any], moves: list[str], sans: list[str],
                   ply: int, order: int) -> dict[str, Any]:
    offerer = node["side"]
    first = _side(root.turn)
    other = [s for i, s in enumerate(sans) if (first if i % 2 == 0 else _flip(first)) != offerer]
    return {
        "name": node["gambit_name"] or node["name"],
        "line_name": node["name"],
        "eco": node["eco"],
        "side": offerer,
        "uci": node["uci"],
        "san": node["san"],
        "moves": moves,
        "path": sans,
        "text": _numbered(root, sans),
        "ply": ply,
        "cooperate": _flip(offerer) if other else None,
        "replies": other,
        "gambit_by": node["gambit_by"],
        "lines": node["lines"],
        "fen": node["fen"],
        "_order": order,
    }


def _flip(side: str) -> str:
    return "black" if side == "white" else "white"


def path_to(board: chess.Board, target_uci_line: Union[str, Iterable[str]],
            player: Optional[chess.Color] = None) -> dict[str, Any]:
    """Secilen hatta ulasmak icin oyuncunun hamleleri ve bagli oldugu yanitlar.

    ``target_uci_line`` bu pozisyondan baslayan UCI dizisidir ("e7e5 f2f4" ya da
    liste). ``player`` verilmezse sira kimdeyse odur. Gecersiz/yasadisi hamlede
    durur ve ``ok: False`` doner; hata firlatmaz.
    """
    tokens = target_uci_line.split() if isinstance(target_uci_line, str) else list(target_uci_line)
    me = board.turn if player is None else player
    bk = book()
    probe = board.copy()
    steps: list[dict[str, Any]] = []
    ok, in_book = True, True
    for token in tokens:
        try:
            move = chess.Move.from_uci(str(token))
        except ValueError:
            ok = False
            break
        if not probe.is_legal(move):
            ok = False
            break
        known = bk.is_known_move(probe, move)
        in_book = in_book and known
        mover = probe.turn
        steps.append({"uci": move.uci(), "san": probe.san(move), "side": _side(mover),
                      "mine": mover == me, "book": known, "ply": len(probe.move_stack) + 1})
        probe.push(move)
    name, eco = _context(probe)
    sans = [s["san"] for s in steps]
    return {
        "ok": ok,
        "moves": steps,
        "yours": [s["san"] for s in steps if s["mine"]],
        "replies": [s["san"] for s in steps if not s["mine"]],
        "player": _side(me),
        "text": _numbered(board, sans),
        "name": tr_opening(name),
        "name_en": name,
        "eco": eco or "",
        "in_book": in_book and bk.is_book(probe),
        "fen": probe.fen(),
    }


def overview(board: chess.Board, depth: int = 2, limit: int = 6, gambit_depth: int = 4) -> dict[str, Any]:
    """Arayuz icin tek paket: ``tree`` kok dugumu ve ``gambits`` listesi."""
    root = tree(board, depth=depth, limit=limit)
    root["gambits"] = gambits(board, depth=gambit_depth)
    return root

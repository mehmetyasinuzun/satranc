"""Acilis repertuari kurma ve uygulamali tekrar.

Repertuar mantigi:

* **Kendi hamlende tek secim** - repertuar bir karardir.
* **Rakip hamlesinde dallanma** - rakibin her makul denemesine cevabin olmali.

Secimler kitaptaki "kac alt varyant var" sayisina gore degil **motorla**
yapilir: kendi hamlende kitap devamlari arasindan motorun en iyi buldugu,
rakip hamlesinde motorun en guclu buldugu cevaplar alinir. (Alt varyant sayisi
repertuarlari gambitlere ve yan hatlara kaydiriyordu.)

Agac **genislik oncelikli** kurulur; ``max_lines`` siniri dolarsa ana hatlar
degil derin uclar kesilir.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Any, Iterable, Optional, Sequence

import chess
from core.openings_tr import tr_opening

from core.engine import EnginePool, cp_for, cp_to_wp, engine_available, interactive_pool
from core.openings import book
from profiling.db import Database

DEFAULT_DEPTH = 20            # yarim hamle (ply), kokten itibaren
DEFAULT_OPPONENT_BRANCHES = 2
DEFAULT_MAX_LINES = 24
CANDIDATES_PER_NODE = 4


@dataclass(slots=True)
class RepertoireLine:
    moves: list[chess.Move]
    san: list[str]
    eco: Optional[str] = None
    name: Optional[str] = None

    @property
    def depth(self) -> int:
        return len(self.moves)

    @property
    def key(self) -> str:
        return " ".join(m.uci() for m in self.moves)


def _format_line(san: Sequence[str], start_ply: int = 0) -> str:
    parts: list[str] = []
    for index, move in enumerate(san):
        ply = start_ply + index
        if ply % 2 == 0:
            parts.append(f"{ply // 2 + 1}.{move}")
        elif index == 0:
            parts.append(f"{ply // 2 + 1}...{move}")
        else:
            parts.append(move)
    return " ".join(parts)


def search(query: str, limit: int = 25) -> list[dict[str, Any]]:
    entries = book().search(query, limit=limit)
    out: list[dict[str, Any]] = []
    for entry in entries:
        board = chess.Board()
        san: list[str] = []
        for uci in entry.uci:
            move = chess.Move.from_uci(uci)
            if not board.is_legal(move):
                break
            san.append(board.san(move))
            board.push(move)
        out.append({**entry.to_dict(), "san": san, "uci": list(entry.uci),
                    "line": _format_line(san),
                    "side": "white" if len(entry.uci) % 2 == 1 else "black"})
    return out


# ---------------------------------------------------------------------------
# Hat uretimi
# ---------------------------------------------------------------------------


class _Chooser:
    """Kitap devamlari arasindan secim (motorlu, motor yoksa populerlik)."""

    def __init__(self, pool: Optional[EnginePool]) -> None:
        self.pool = pool
        self._cache: dict[str, float] = {}

    def _value(self, board: chess.Board, move: chess.Move, color: chess.Color) -> float:
        probe = board.copy(stack=False)
        probe.push(move)
        key = probe.epd()
        if key not in self._cache:
            evaluation = self.pool.evaluate(probe, "scan", multipv=1)
            self._cache[key] = evaluation.cp_white
        return cp_to_wp(cp_for(self._cache[key], color))

    def ranked(self, board: chess.Board, color: chess.Color) -> list[chess.Move]:
        continuations = book().continuations(board)[:CANDIDATES_PER_NODE + 2]
        moves = []
        for c in continuations:
            try:
                move = chess.Move.from_uci(c.uci)
            except ValueError:
                continue
            if board.is_legal(move):
                moves.append(move)
        if self.pool is None or len(moves) <= 1:
            return moves
        scored = [(self._value(board, m, color), m) for m in moves[:CANDIDATES_PER_NODE]]
        scored.sort(key=lambda item: -item[0])
        return [m for _, m in scored]


def expand_lines(
    start: Sequence[chess.Move],
    color: chess.Color,
    max_depth: int = DEFAULT_DEPTH,
    opponent_branches: int = DEFAULT_OPPONENT_BRANCHES,
    max_lines: int = DEFAULT_MAX_LINES,
    pool: Optional[EnginePool] = None,
) -> list[RepertoireLine]:
    """Baslangictan repertuar hatlarini genislik oncelikli uretir.

    ``max_depth`` kokten itibaren toplam ply sinirdir; kok hattin kendisi bu
    sinirin altindaysa ust sinir ``len(start) + 8`` olur.
    """
    root = chess.Board()
    prefix: list[chess.Move] = []
    for move in start:
        if not root.is_legal(move):
            break
        prefix.append(move)
        root.push(move)
    limit = max(max_depth, len(prefix) + 8)
    chooser = _Chooser(pool)

    finished: list[list[chess.Move]] = []
    queue: deque[tuple[chess.Board, list[chess.Move]]] = deque([(root.copy(stack=False), prefix)])
    while queue:
        if len(finished) + len(queue) >= max_lines and len(queue) > 0:
            # Kapasite doldu: kuyruktaki her hat oldugu yerde biter.
            finished.extend(moves for _, moves in queue)
            break
        board, moves = queue.popleft()
        if len(moves) >= limit:
            finished.append(moves)
            continue
        side = board.turn
        ranked = chooser.ranked(board, side)
        if not ranked:
            finished.append(moves)
            continue
        picks = ranked[:1] if side == color else ranked[:max(1, opponent_branches)]
        for move in picks:
            child = board.copy(stack=False)
            child.push(move)
            queue.append((child, moves + [move]))

    lines: list[RepertoireLine] = []
    seen: set[str] = set()
    bk = book()
    for moves in sorted(finished, key=len, reverse=True):
        key = " ".join(m.uci() for m in moves)
        if any(other.startswith(key + " ") or other == key for other in seen):
            continue
        seen.add(key)
        board = chess.Board()
        san = []
        name = eco = None
        for move in moves:
            san.append(board.san(move))
            board.push(move)
            entry = bk.lookup(board)
            if entry is not None:
                name, eco = entry.name, entry.eco
        lines.append(RepertoireLine(moves=list(moves), san=san, eco=eco, name=name))
    lines.sort(key=lambda line: line.key)
    return lines[:max_lines]


def cards_from_lines(lines: Iterable[RepertoireLine], color: chess.Color) -> list[dict[str, Any]]:
    cards: dict[tuple[str, str], dict[str, Any]] = {}
    for line in lines:
        board = chess.Board()
        san_so_far: list[str] = []
        for index, move in enumerate(line.moves):
            if board.turn == color:
                key = (board.epd(), move.uci())
                if key not in cards:
                    cards[key] = {
                        "fen": board.fen(), "expected_uci": move.uci(),
                        "expected_san": board.san(move),
                        "line_san": _format_line(san_so_far),
                        "line_uci": " ".join(m.uci() for m in line.moves[:index]),
                        "ply": index + 1, "eco": line.eco, "opening_name": tr_opening(line.name),
                        "line_key": line.key,
                    }
            san_so_far.append(board.san(move))
            board.push(move)
    return sorted(cards.values(), key=lambda c: c["ply"])


def _conflicts(db: Database, player_id: int, cards: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Baska bir repertuarda ayni pozisyon icin farkli hamle var mi?"""
    out = []
    for card in cards:
        epd = " ".join(card["fen"].split()[:4])
        rows = db.query(
            "SELECT d.expected_san, r.name FROM drill_cards d JOIN repertoires r ON r.id = d.repertoire_id "
            "WHERE d.player_id = ? AND substr(d.fen, 1, ?) = ? AND d.expected_uci != ?",
            (player_id, len(epd), epd, card["expected_uci"]),
        )
        for row in rows:
            out.append({"position": card["line_san"] or "başlangıç", "here": card["expected_san"],
                        "there": row["expected_san"], "repertoire": row["name"]})
    return out[:10]


def build(db: Database, player_id: int, start_uci: Sequence[str], color: str,
          name: str, max_depth: int = DEFAULT_DEPTH,
          opponent_branches: int = DEFAULT_OPPONENT_BRANCHES,
          max_lines: int = DEFAULT_MAX_LINES, use_engine: bool = True,
          eco: Optional[str] = None, root_name: Optional[str] = None) -> dict[str, Any]:
    """Secilen tam hattan repertuar kurar."""
    side = chess.WHITE if color == "white" else chess.BLACK
    start = [chess.Move.from_uci(u) for u in start_uci]
    pool = interactive_pool() if use_engine and engine_available() else None
    lines = expand_lines(start, side, max_depth=max_depth, opponent_branches=opponent_branches,
                         max_lines=max_lines, pool=pool)
    cards = cards_from_lines(lines, side)
    if not cards:
        return {"error": f"{name} için {'beyaz' if side else 'siyah'} tarafında kart üretilemedi "
                         f"(bu açılış karşı renk için olabilir).", "cards": 0}
    conflicts = _conflicts(db, player_id, cards)
    repertoire_id = db.create_repertoire(
        player_id, name=name, color=color,
        notes=f"{eco or ''} · {root_name or name} · {len(lines)} hat".strip(" ·"),
    )
    added = sum(1 for card in cards if db.add_drill_card(repertoire_id, player_id, **card) is not None)
    return {
        "repertoire_id": repertoire_id, "name": name, "color": color, "eco": eco,
        "root": root_name, "lines": len(lines), "cards": added,
        "engine_guided": pool is not None,
        "sample_lines": [_format_line(line.san) for line in lines[:6]],
        "conflicts": conflicts,
    }


def build_from_query(db: Database, player_id: int, query: str, color: str,
                     name: Optional[str] = None, max_depth: int = DEFAULT_DEPTH,
                     opponent_branches: int = DEFAULT_OPPONENT_BRANCHES,
                     max_lines: int = DEFAULT_MAX_LINES, uci: Optional[Sequence[str]] = None,
                     use_engine: bool = True) -> dict[str, Any]:
    """Acilis adindan (veya dogrudan hattan) repertuar kurar."""
    if uci:
        board = chess.Board()
        for u in uci:
            move = chess.Move.from_uci(u)
            if not board.is_legal(move):
                raise ValueError(f"Hat yasal değil: {u}")
            board.push(move)
        entry = book().lookup(board)
        return build(db, player_id, list(uci), color, name or (tr_opening(entry.family) if entry else query),
                     max_depth, opponent_branches, max_lines, use_engine,
                     eco=entry.eco if entry else None, root_name=tr_opening(entry.name) if entry else query)
    matches = book().search(query, limit=1)
    if not matches:
        return {"error": f"'{query}' ile eşleşen açılış bulunamadı.", "cards": 0}
    entry = matches[0]
    return build(db, player_id, list(entry.uci), color, name or tr_opening(entry.family), max_depth,
                 opponent_branches, max_lines, use_engine, eco=entry.eco, root_name=tr_opening(entry.name))


def build_from_history(db: Database, player_id: int, color: str, top_n: int = 2,
                       max_depth: int = DEFAULT_DEPTH) -> list[dict[str, Any]]:
    rows = db.opening_breakdown(player_id, color=color, min_games=2)
    rows.sort(key=lambda r: -(r.get("games") or 0))
    out: list[dict[str, Any]] = []
    for row in rows[:top_n]:
        family = row.get("family")
        if not family:
            continue
        result = build_from_query(db, player_id, query=family, color=color, name=family,
                                  max_depth=max_depth)
        result["games_played"] = row.get("games")
        result["score"] = row.get("score")
        out.append(result)
    return out


def lines_of(db: Database, repertoire_id: int, player_id: int) -> list[dict[str, Any]]:
    """Repertuarin hatlari ve her ply'in kart/SRS durumu (doktrin haritasi icin)."""
    rep = db.get_repertoire(repertoire_id, player_id)
    if rep is None:
        return []
    side = chess.WHITE if rep["color"] == "white" else chess.BLACK
    cards = db.repertoire_cards(repertoire_id, player_id)
    by_position = {(" ".join(c["fen"].split()[:4]), c["expected_uci"]): c for c in cards}
    keys = sorted({c.get("line_key") or "" for c in cards if c.get("line_key")})
    # line_key olmayan eski kartlar icin: en uzun line_uci + expected
    if not keys:
        keys = sorted({(c.get("line_uci") + " " + c["expected_uci"]).strip() for c in cards})
    out = []
    for key in keys:
        board = chess.Board()
        plies = []
        for uci in key.split():
            move = chess.Move.from_uci(uci)
            if not board.is_legal(move):
                break
            card = by_position.get((board.epd(), uci)) if board.turn == side else None
            plies.append({
                "uci": uci, "san": board.san(move), "user_to_move": board.turn == side,
                "card_id": card["id"] if card else None,
                "reps": card["reps"] if card else None,
                "lapses": card["lapses"] if card else None,
                "due_at": card["due_at"] if card else None,
                "interval_days": card["interval_days"] if card else None,
            })
            board.push(move)
        out.append({"key": key, "plies": plies,
                    "line_san": _format_line([p["san"] for p in plies])})
    return out


def check_card(card: dict[str, Any], uci: str) -> dict[str, Any]:
    board = chess.Board(card["fen"])
    expected = str(card["expected_uci"])
    try:
        played = chess.Move.from_uci(uci)
    except ValueError:
        return {"correct": False, "reason": "invalid", "message": "Geçersiz hamle."}
    if not board.is_legal(played) and played.promotion is None:
        queen = chess.Move(played.from_square, played.to_square, chess.QUEEN)
        played = queen if board.is_legal(queen) else played
    if not board.is_legal(played):
        return {"correct": False, "reason": "illegal", "message": "Bu hamle yasal değil."}
    played_san = board.san(played)
    if played.uci() == expected:
        return {"correct": True, "played_san": played_san,
                "expected_san": card.get("expected_san"), "message": f"Doğru — {played_san}."}
    alternatives = {c.uci: c for c in book().continuations(board)}
    if played.uci() in alternatives:
        alt = alternatives[played.uci()]
        return {"correct": False, "played_san": played_san, "expected_san": card.get("expected_san"),
                "book_alternative": tr_opening(alt.name),
                "message": f"{played_san} hamlesi de teorik ({tr_opening(alt.name)}) ama bu repertuarda "
                           f"{card.get('expected_san')} oynuyorsun."}
    return {"correct": False, "played_san": played_san, "expected_san": card.get("expected_san"),
            "message": f"{played_san} teori dışı. Bu pozisyonda {card.get('expected_san')} oynanır."}


def card_to_api(card: dict[str, Any], reveal: bool = False) -> dict[str, Any]:
    board = chess.Board(card["fen"])
    data = {
        "id": card["id"], "repertoire_id": card.get("repertoire_id"), "fen": card["fen"],
        "side_to_move": "white" if board.turn == chess.WHITE else "black",
        "line_san": card.get("line_san") or "başlangıç", "line_uci": card.get("line_uci") or "",
        "ply": card.get("ply"), "eco": card.get("eco"), "opening_name": tr_opening(card.get("opening_name")),
        "prompt": "Bu pozisyonda repertuarındaki hamle nedir?",
        "reps": card.get("reps"), "lapses": card.get("lapses"),
        "times_shown": card.get("times_shown"), "times_solved": card.get("times_solved"),
        "due_at": card.get("due_at"), "interval_days": card.get("interval_days"),
    }
    if reveal:
        data["expected_uci"] = card.get("expected_uci")
        data["expected_san"] = card.get("expected_san")
    return data

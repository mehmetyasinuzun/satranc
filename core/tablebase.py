from __future__ import annotations

import json
import logging
import os
import threading
import time
from typing import Any, Callable, Optional, Sequence

import chess

from . import config
from .engine import MATE_BASE, MATE_STEP, AnalysisProfile, EngineLine, PositionEval

log = logging.getLogger("satranc.tablebase")

URL = "https://tablebase.lichess.ovh/standard"
MAX_PIECES = 7
MIN_INTERVAL = 1.0
WIN_CP = 2000
CATEGORY_LABELS = {
    "win": "kazanç", "loss": "kayıp", "draw": "beraberlik",
    "cursed-win": "50 hamle kuralıyla beraberlik (kazanç gibi)",
    "blessed-loss": "50 hamle kuralıyla beraberlik (kayıp gibi)",
    "maybe-win": "muhtemel kazanç", "maybe-loss": "muhtemel kayıp", "unknown": "bilinmiyor",
}
DECIDED = {"win", "loss", "draw", "cursed-win", "blessed-loss"}

_lock = threading.Lock()
_state = {"last": 0.0, "blocked_until": 0.0}
_memory: dict[str, Optional[dict[str, Any]]] = {}
_store: Optional[Callable[[], Any]] = None


def enabled() -> bool:
    if os.environ.get("SATRANC_TABLEBASE", "1") == "0":
        return False
    return bool(config.get("tablebase.enabled", True))


def use_store(factory: Optional[Callable[[], Any]]) -> None:
    global _store
    _store = factory


def applicable(board: chess.Board) -> bool:
    return len(board.piece_map()) <= MAX_PIECES and not board.is_game_over(claim_draw=False) \
        and not board.castling_rights


def key(board: chess.Board) -> str:
    return " ".join(board.fen().split()[:4])


def _cached(fen_key: str) -> tuple[bool, Optional[dict[str, Any]]]:
    if fen_key in _memory:
        return True, _memory[fen_key]
    if _store is not None:
        try:
            raw = _store().tablebase_get(fen_key)
        except Exception:  # noqa: BLE001
            raw = None
        if raw is not None:
            data = json.loads(raw)
            _memory[fen_key] = data
            return True, data
    return False, None


def _remember(fen_key: str, data: dict[str, Any]) -> None:
    _memory[fen_key] = data
    if _store is not None:
        try:
            _store().tablebase_put(fen_key, json.dumps(data, separators=(",", ":")))
        except Exception:  # noqa: BLE001
            log.debug("tablo onbellege yazilamadi", exc_info=True)


def _fetch(fen_key: str) -> Optional[dict[str, Any]]:
    import httpx

    with _lock:
        now = time.monotonic()
        if now < _state["blocked_until"]:
            return None
        wait = _state["last"] + MIN_INTERVAL - now
        _state["last"] = max(now, _state["last"] + MIN_INTERVAL)
    if wait > 0:
        time.sleep(wait)
    try:
        with httpx.Client(timeout=6.0) as client:
            response = client.get(URL, params={"fen": f"{fen_key} 0 1"})
    except httpx.HTTPError as exc:
        log.info("tablo erisilemedi: %s", exc)
        _state["blocked_until"] = time.monotonic() + 30.0
        return None
    if response.status_code == 429:
        _state["blocked_until"] = time.monotonic() + 60.0
        return None
    if response.status_code != 200:
        return None
    try:
        return response.json()
    except ValueError:
        return None


def probe(board: chess.Board, network: bool = True) -> Optional[dict[str, Any]]:
    if not enabled() or not applicable(board):
        return None
    fen_key = key(board)
    found, data = _cached(fen_key)
    if found or not network:
        return data
    data = _fetch(fen_key)
    if data is not None:
        _remember(fen_key, data)
    return data


def _mate(dtm: int) -> int:
    return MATE_BASE - min((abs(dtm) + 1) // 2, 100) * MATE_STEP


def _value(category: Optional[str], dtm: Optional[int]) -> Optional[int]:
    if category == "win":
        return _mate(dtm) if dtm else WIN_CP
    if category == "loss":
        return -_mate(dtm) if dtm else -WIN_CP
    if category in ("draw", "cursed-win", "blessed-loss"):
        return 0
    return None


_FLIP = {"win": "loss", "loss": "win", "cursed-win": "blessed-loss", "blessed-loss": "cursed-win",
         "maybe-win": "maybe-loss", "maybe-loss": "maybe-win"}


def to_eval(board: chess.Board, data: dict[str, Any], prof: AnalysisProfile,
            multipv: Optional[int] = None) -> Optional[PositionEval]:
    own = _value(data.get("category"), data.get("dtm"))
    if own is None:
        return None
    sign = 1 if board.turn == chess.WHITE else -1
    result = PositionEval(fen=board.fen(), turn=board.turn, depth=99, profile=f"{prof.name}+tablo")
    lines: list[EngineLine] = []
    for move in data.get("moves") or []:
        if len(lines) >= (multipv or prof.multipv):
            break
        category = _FLIP.get(move.get("category"), move.get("category"))
        dtm = move.get("dtm")
        # Mat eden hamlede kaynak uzaklik vermez (``dtm: null, checkmate: true``).
        value = _mate(1) if move.get("checkmate") else _value(category, abs(dtm) + 1 if dtm is not None else None)
        if value is None:
            continue
        try:
            parsed = chess.Move.from_uci(move["uci"])
        except (KeyError, ValueError):
            continue
        if parsed not in board.legal_moves:
            continue
        lines.append(EngineLine(rank=len(lines) + 1, cp_white=sign * value, pv=[parsed], depth=99))
    if not lines:
        return None
    result.lines = lines
    return result


def correct_evals(boards: Sequence[chess.Board], evals: list[PositionEval], prof: AnalysisProfile,
                  budget: Optional[int] = None) -> int:
    if not enabled():
        return 0
    budget = int(config.get("tablebase.max_probes_per_game", 24)) if budget is None else budget
    replaced = 0
    order = sorted((i for i, b in enumerate(boards) if applicable(b)),
                   key=lambda i: abs(evals[i].cp_white))
    for index in order:
        cached, _ = _cached(key(boards[index]))
        if not cached:
            if budget <= 0:
                continue
            budget -= 1
        data = probe(boards[index])
        if data is None or data.get("category") not in DECIDED:
            continue
        exact = to_eval(boards[index], data, prof, multipv=max(1, len(evals[index].lines)))
        if exact is not None:
            evals[index] = exact
            replaced += 1
    return replaced


def summary(board: chess.Board, network: bool = True) -> Optional[dict[str, Any]]:
    data = probe(board, network=network)
    if data is None:
        return None
    category = data.get("category")
    best = []
    for move in (data.get("moves") or [])[:4]:
        try:
            parsed = chess.Move.from_uci(move["uci"])
        except (KeyError, ValueError):
            continue
        if parsed not in board.legal_moves:
            continue
        own = _FLIP.get(move.get("category"), move.get("category"))
        best.append({"uci": parsed.uci(), "san": board.san(parsed), "category": own,
                     "label": CATEGORY_LABELS.get(own, own), "dtm": move.get("dtm"), "dtz": move.get("dtz")})
    return {
        "category": category, "label": CATEGORY_LABELS.get(category, category),
        "dtm": data.get("dtm"), "dtz": data.get("dtz"), "pieces": len(board.piece_map()),
        "moves": best, "source": "Lichess oyun sonu tablosu",
    }

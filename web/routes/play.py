"""Motora karsi oyun: saat, acilis antrenmani, ipucu, geri alma, oyun sonu analizi."""

from __future__ import annotations

import threading
import time
from typing import Any, Optional

import chess
import chess.pgn
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import logging

from core import analyzer, gambit, openings, strategy, tactics
from training import puzzles as puzzles_mod
from core.engine import format_cp, interactive_pool
from ingest import pipeline
from web.deps import db, player_id
from web.presenters import board_state, game_outcome, termination_tr

router = APIRouter(prefix="/api/play", tags=["play"])
log = logging.getLogger("satranc.play")

_locks: dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def _lock(live_id: int) -> threading.Lock:
    """Ayni canli oyuna eszamanli iki hamle istegi hamle kaybettirmesin."""
    with _locks_guard:
        return _locks.setdefault(live_id, threading.Lock())


def _now_ms() -> int:
    return int(time.time() * 1000)


class NewGameRequest(BaseModel):
    color: str = Field(default="white", pattern="^(white|black|random)$")
    elo: Optional[int] = Field(default=1700, ge=600, le=3200)
    movetime_ms: int = Field(default=600, ge=50, le=5000)
    mode: str = Field(default="free", pattern="^(free|opening)$")
    opening_query: Optional[str] = None
    opening_uci: Optional[list[str]] = None
    base_sec: Optional[int] = Field(default=None, ge=30, le=7200)
    inc_sec: int = Field(default=0, ge=0, le=60)
    start_fen: Optional[str] = None
    assisted: bool = False


class MoveRequest(BaseModel):
    uci: str
    client_ms: Optional[int] = None


# ---------------------------------------------------------------- yardimcilar


def _board(live: dict[str, Any]) -> tuple[chess.Board, list[chess.Move]]:
    board = chess.Board(live.get("start_fen") or chess.STARTING_FEN)
    moves: list[chess.Move] = []
    for uci in (live.get("moves_uci") or "").split():
        move = chess.Move.from_uci(uci)
        if not board.is_legal(move):
            break
        board.push(move)
        moves.append(move)
    return board, moves


def _san_history(live: dict[str, Any], moves: list[chess.Move]) -> list[str]:
    probe = chess.Board(live.get("start_fen") or chess.STARTING_FEN)
    out = []
    for move in moves:
        out.append(probe.san(move))
        probe.push(move)
    return out


def _fens(live: dict[str, Any], moves: list[chess.Move]) -> list[str]:
    """Her yarim hamleden sonraki konum (0 = baslangic): oyun icinde geri-ileri gezinme icin."""
    probe = chess.Board(live.get("start_fen") or chess.STARTING_FEN)
    out = [probe.fen()]
    for move in moves:
        probe.push(move)
        out.append(probe.fen())
    return out


def _clocks(live: dict[str, Any], board: chess.Board) -> Optional[dict[str, Any]]:
    if not live.get("base_ms"):
        return None
    white, black = int(live["white_ms"]), int(live["black_ms"])
    running = None
    if live.get("status") == "active" and live.get("turn_started"):
        elapsed = _now_ms() - int(live["turn_started"])
        running = "white" if board.turn == chess.WHITE else "black"
        if running == "white":
            white -= elapsed
        else:
            black -= elapsed
    return {"white_ms": max(0, white), "black_ms": max(0, black), "running": running,
            "base_ms": live["base_ms"], "inc_ms": live.get("inc_ms") or 0,
            "server_time": _now_ms()}


def _state(live: dict[str, Any], extra: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    board, moves = _board(live)
    entry = openings.book().lookup(board)
    state = {
        "live_id": live["id"],
        "mode": live.get("mode") or "free",
        "opening_goal": live.get("opening_goal"),
        "goal_line": _goal_line_san(live.get("goal_uci")),
        "goal_uci": (live.get("goal_uci") or "").split() or None,
        "user_color": live["user_color"],
        "engine_elo": live.get("engine_elo"),
        "movetime_ms": live.get("movetime_ms"),
        "status": live.get("status"),
        "result": live.get("result"),
        "termination": live.get("termination"),
        "game_id": live.get("game_id"),
        "assisted": bool(live.get("assisted")),
        "hints_used": len(live.get("hints") or []),
        "board": board_state(board, moves[-1] if moves else None),
        "san": _san_history(live, moves),
        "fens": _fens(live, moves),
        "uci": [m.uci() for m in moves],
        "opening": entry.to_dict() if entry else None,
        "in_book": openings.book().is_book(board),
        "clocks": _clocks(live, board),
        "start_fen": live.get("start_fen"),
    }
    if extra:
        state.update(extra)
    return state


def _goal_line_san(goal_uci: Optional[str]) -> Optional[list[str]]:
    if not goal_uci:
        return None
    board = chess.Board()
    out = []
    for uci in goal_uci.split():
        move = chess.Move.from_uci(uci)
        if not board.is_legal(move):
            break
        out.append(board.san(move))
        board.push(move)
    return out


def book_feedback(board_before: chess.Board, move: chess.Move, goal_uci: Optional[list[str]],
                  goal_name: Optional[str]) -> dict[str, Any]:
    bk = openings.book()
    continuations = bk.continuations(board_before)
    expected = [{"san": c.san, "uci": c.uci, "name": c.name} for c in continuations[:4]]
    in_book = any(c.uci == move.uci() for c in continuations)
    after = board_before.copy(stack=False)
    after.push(move)
    entry = bk.lookup(after)
    ply = board_before.ply()
    on_target: Optional[bool] = None
    target_san = None
    if goal_uci and ply < len(goal_uci):
        played = [m.uci() for m in board_before.move_stack]
        if played == goal_uci[:ply]:
            target = chess.Move.from_uci(goal_uci[ply])
            if board_before.is_legal(target):
                target_san = board_before.san(target)
            on_target = move.uci() == goal_uci[ply]
    if on_target is True:
        message = f"Hedef hatta: {goal_name or (entry.name if entry else 'teori')}"
    elif on_target is False:
        message = f"Hedef hattan çıktın — {goal_name or 'seçtiğin açılış'} burada {target_san} oynar."
    elif in_book:
        message = f"Teorik: {entry.name}" if entry else "Teorik hamle."
    elif expected:
        message = "Teori dışı. Kitaptaki devamlar: " + ", ".join(e["san"] for e in expected)
    else:
        message = "Teori burada bitiyor."
    return {"in_book": in_book, "on_target": on_target, "target_san": target_san,
            "expected": expected, "opening": entry.to_dict() if entry else None, "message": message}


def engine_reply(board: chess.Board, live: dict[str, Any], budget_ms: Optional[int] = None
                 ) -> tuple[Optional[chess.Move], str]:
    """Motorun cevabi. Acilis antrenmaninda motor hedef hatta **is birligi yapar**."""
    if (live.get("mode") or "free") == "opening":
        goal = (live.get("goal_uci") or "").split()
        ply = board.ply()
        if goal and ply < len(goal) and [m.uci() for m in board.move_stack] == goal[:ply]:
            candidate = chess.Move.from_uci(goal[ply])
            if candidate in board.legal_moves:
                return candidate, "target"
        for continuation in openings.book().continuations(board):
            candidate = chess.Move.from_uci(continuation.uci)
            if candidate in board.legal_moves:
                return candidate, "book"
    movetime = live.get("movetime_ms") or 600
    if budget_ms is not None:
        movetime = max(50, min(movetime, budget_ms // 20))
    result = interactive_pool().play(board, elo=live.get("engine_elo"), movetime_ms=movetime)
    if result.move is not None and result.move in board.legal_moves:
        return result.move, "engine"
    return None, "none"


def _finish_if_over(database: Any, live_id: int, board: chess.Board) -> Optional[str]:
    outcome = game_outcome(board)
    if outcome is None:
        return None
    database.update_live_game(live_id, status="finished", result=outcome.result(),
                              termination=termination_tr(outcome), turn_started=None)
    return outcome.result()


def _engine_catch_up(database: Any, live: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Aktif oyunda sira motordaysa motoru oynatir (geri alma, ilk hamle, yarida kalan cevap).

    Oyun hicbir zaman "sira motorda ama motor oynamiyor" durumunda kalmaz.
    """
    extra: dict[str, Any] = {}
    if live.get("status") != "active":
        return live, extra
    board, moves = _board(live)
    user = chess.WHITE if live["user_color"] == "white" else chess.BLACK
    if board.turn == user or game_outcome(board) is not None:
        return live, extra
    engine_key = "white_ms" if board.turn == chess.WHITE else "black_ms"
    started = _now_ms()
    move, source = engine_reply(board, live, int(live[engine_key]) if live.get("base_ms") and live.get(engine_key) else None)
    if move is None:
        return live, extra
    spent = _now_ms() - started
    board.push(move)
    times = list(live.get("move_times") or [])
    fields: dict[str, Any] = {"moves_uci": " ".join([m.uci() for m in moves] + [move.uci()])}
    clock = None
    if live.get("base_ms"):
        clock = max(1, int(live.get(engine_key) or live["base_ms"]) - spent + int(live.get("inc_ms") or 0))
        fields[engine_key] = clock
        fields["turn_started"] = str(_now_ms())
    times.append({"ms": spent, "clock": clock})
    fields["move_times"] = times
    database.update_live_game(live["id"], **fields)
    _finish_if_over(database, live["id"], board)
    extra = {"engine_move": move.uci(), "engine_source": source}
    return database.get_live_game(live["id"], live["player_id"]), extra


def _get_live(pid: int, live_id: int) -> dict[str, Any]:
    live = db().get_live_game(live_id, pid)
    if live is None:
        raise HTTPException(404, "Oyun bulunamadı.")
    return live


# ---------------------------------------------------------------- uclar


@router.post("/new")
def new_game(payload: NewGameRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    color = payload.color
    if color == "random":
        color = "white" if _now_ms() % 2 == 0 else "black"
    opening_goal = goal_uci = None
    if payload.mode == "opening":
        if payload.start_fen:
            raise HTTPException(400, "Açılış antrenmanı başlangıç pozisyonundan oynanır.")
        if payload.opening_uci:
            goal_uci = " ".join(payload.opening_uci)
            board = chess.Board()
            for u in payload.opening_uci:
                try:
                    m = chess.Move.from_uci(u)
                except ValueError:
                    raise HTTPException(400, f"Hat geçersiz: {u}")
                if not board.is_legal(m):
                    raise HTTPException(400, f"Hat yasal değil: {u}")
                board.push(m)
            entry = openings.book().lookup(board)
            opening_goal = entry.name if entry else "Seçilen hat"
        elif payload.opening_query:
            matches = openings.book().search(payload.opening_query, limit=1)
            if not matches:
                raise HTTPException(400, f"'{payload.opening_query}' ile açılış bulunamadı.")
            opening_goal, goal_uci = matches[0].name, " ".join(matches[0].uci)
        else:
            raise HTTPException(400, "Açılış antrenmanı için hedef açılış gerekli.")
    if payload.start_fen:
        try:
            if not chess.Board(payload.start_fen).is_valid():
                raise ValueError
        except ValueError:
            raise HTTPException(400, "Geçersiz başlangıç pozisyonu.")
        if game_outcome(chess.Board(payload.start_fen)) is not None:
            raise HTTPException(400, "Bu pozisyonda oyun zaten bitmiş.")
    base_ms = payload.base_sec * 1000 if payload.base_sec else None
    live_id = database.create_live_game(
        pid, user_color=color, engine_elo=payload.elo, movetime_ms=payload.movetime_ms,
        start_fen=payload.start_fen, mode=payload.mode, opening_goal=opening_goal,
        goal_uci=goal_uci, base_ms=base_ms, inc_ms=payload.inc_sec * 1000 if base_ms else None,
        assisted=payload.assisted or bool(payload.start_fen),
    )
    live = database.get_live_game(live_id, pid)
    try:
        live, extra = _engine_catch_up(database, live)
    except Exception:
        # Motor calismiyorsa oyun "aktif ama kimse oynamiyor" olarak kalmasin.
        database.update_live_game(live_id, status="abandoned", turn_started=None)
        raise
    if base_ms:
        database.update_live_game(live_id, turn_started=str(_now_ms()))
    return _state(database.get_live_game(live_id, pid), extra)


@router.get("/active")
def active(pid: int = Depends(player_id)) -> dict[str, Any]:
    return {"games": db().active_live_games(pid)}


@router.get("/{live_id}")
def get_play(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    with _lock(live_id):
        live, extra = _engine_catch_up(db(), _get_live(pid, live_id))
    return _state(live, extra)


@router.post("/{live_id}/move")
def play_move(live_id: int, payload: MoveRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        if live.get("status") != "active":
            raise HTTPException(400, "Bu oyun bitmiş.")
        board, moves = _board(live)
        user = chess.WHITE if live["user_color"] == "white" else chess.BLACK
        if board.turn != user:
            raise HTTPException(400, "Sıra sende değil.")
        try:
            move = chess.Move.from_uci(payload.uci)
        except ValueError:
            raise HTTPException(400, "Geçersiz hamle biçimi.")
        if move not in board.legal_moves and move.promotion is None:
            queen = chess.Move(move.from_square, move.to_square, chess.QUEEN)
            if queen in board.legal_moves:
                move = queen
        if move not in board.legal_moves:
            raise HTTPException(400, "Bu hamle yasal değil.")

        now = _now_ms()
        times = list(live.get("move_times") or [])
        fields: dict[str, Any] = {}
        user_key = "white_ms" if user == chess.WHITE else "black_ms"
        engine_key = "black_ms" if user == chess.WHITE else "white_ms"
        user_clock = engine_clock = None
        if live.get("base_ms"):
            elapsed = now - int(live.get("turn_started") or now)
            user_clock = int(live[user_key]) - elapsed
            if user_clock <= 0:
                result = "0-1" if user == chess.WHITE else "1-0"
                if board.has_insufficient_material(not user):
                    result = "1/2-1/2"
                database.update_live_game(live_id, status="finished", result=result,
                                          termination="Süre bitti", turn_started=None,
                                          **{user_key: 0})
                return _state(database.get_live_game(live_id, pid), {"flagged": True})
            user_clock += int(live.get("inc_ms") or 0)
            fields[user_key] = user_clock
            times.append({"ms": elapsed, "clock": user_clock})
        else:
            times.append({"ms": None, "clock": None})

        feedback = None
        if (live.get("mode") or "free") == "opening":
            feedback = book_feedback(board, move, (live.get("goal_uci") or "").split() or None,
                                     live.get("opening_goal"))
        # Siradan gorunen hamle materyal veriyor mu? (gambit farkindaligi; motorla ~0,1 sn)
        try:
            gambit_report = gambit.judge(board, move, pool=interactive_pool())
        except Exception:  # noqa: BLE001 - farkindalik notu oyunu asla durdurmaz
            gambit_report = None
        board.push(move)
        moves.append(move)
        engine_move, source = None, "none"
        if game_outcome(board) is None:
            started = _now_ms()
            engine_move, source = engine_reply(board, live, int(live[engine_key]) if live.get("base_ms") else None)
            if engine_move is not None:
                spent = _now_ms() - started
                board.push(engine_move)
                moves.append(engine_move)
                if live.get("base_ms"):
                    engine_clock = int(live[engine_key]) - spent
                    if engine_clock <= 0:
                        # Motor da sureden kaybedebilir (kullanicinin mat materyali yoksa berabere).
                        result = "1-0" if user == chess.WHITE else "0-1"
                        if board.has_insufficient_material(user):
                            result = "1/2-1/2"
                        board.pop()
                        moves.pop()
                        database.update_live_game(live_id, status="finished", result=result, termination="Süre bitti",
                                                  turn_started=None, moves_uci=" ".join(m.uci() for m in moves),
                                                  move_times=times, **{engine_key: 0, **({user_key: fields[user_key]} if user_key in fields else {})})
                        return _state(database.get_live_game(live_id, pid), {"your_move": move.uci(), "engine_flagged": True})
                    fields[engine_key] = engine_clock + int(live.get("inc_ms") or 0)
                times.append({"ms": spent, "clock": fields.get(engine_key)})
        fields["moves_uci"] = " ".join(m.uci() for m in moves)
        fields["move_times"] = times
        if live.get("base_ms"):
            fields["turn_started"] = str(_now_ms())
        database.update_live_game(live_id, **fields)
        _finish_if_over(database, live_id, board)
        extra = {"your_move": move.uci(), "engine_move": engine_move.uci() if engine_move else None,
                 "engine_source": source, "book_feedback": feedback}
        if gambit_report:
            gambit_report["accepted"] = bool(engine_move and engine_move.to_square == chess.parse_square(gambit_report["square"]))
            extra["gambit"] = gambit_report
        return _state(database.get_live_game(live_id, pid), extra)


@router.post("/{live_id}/flag")
def flag(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Istemci saati sifira indiginde sunucu dogrular."""
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        board, _ = _board(live)
        clocks = _clocks(live, board)
        if live.get("status") == "active" and clocks and clocks["running"]:
            remaining = clocks[f"{clocks['running']}_ms"]
            if remaining <= 0:
                loser = chess.WHITE if clocks["running"] == "white" else chess.BLACK
                result = "0-1" if loser == chess.WHITE else "1-0"
                if board.has_insufficient_material(not loser):
                    result = "1/2-1/2"
                database.update_live_game(live_id, status="finished", result=result,
                                          termination="Süre bitti", turn_started=None)
        return _state(database.get_live_game(live_id, pid))


@router.post("/{live_id}/hint")
def hint(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    live = _get_live(pid, live_id)
    if live.get("status") != "active":
        raise HTTPException(400, "Oyun bitti.")
    board, _ = _board(live)
    if board.turn != (chess.WHITE if live["user_color"] == "white" else chess.BLACK):
        raise HTTPException(400, "İpucu yalnızca senin sıranda alınır.")
    evaluation = interactive_pool().evaluate(board, "standard")
    best = evaluation.best_move
    if best is None:
        raise HTTPException(400, "Öneri üretilemedi.")
    hints = _record_hint(database, live_id, pid, board.ply() + 1)
    motifs = [m for m in tactics.describe_move(board, best) if m.is_tactical or m.key in ("check",)]
    return {
        "uci": best.uci(), "san": board.san(best), "from": best.uci()[:2],
        "eval": format_cp(evaluation.cp_white), "wp": round(evaluation.wp_pov(board.turn), 1),
        "line": evaluation.best.pv_san(board, 5) if evaluation.best else [],
        "motif": motifs[0].to_dict() if motifs else None,
        "tier1": motifs[0].label.capitalize() if motifs else "Motorun en iyi devamı",
        "hints_used": len(hints),
    }


@router.post("/{live_id}/plan")
def plan(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Oyun icinde harekat plani. Ipucu gibi kaydedilir: o hamle profil olcumune katilmaz."""
    database = db()
    live = _get_live(pid, live_id)
    if live.get("status") != "active":
        raise HTTPException(400, "Oyun bitti.")
    board, _ = _board(live)
    user = chess.WHITE if live["user_color"] == "white" else chess.BLACK
    hints = _record_hint(database, live_id, pid, board.ply() + 1) if board.turn == user else list(live.get("hints") or [])
    data = strategy.build(board, user, pool=interactive_pool())
    data["hints_used"] = len(hints)
    return data


def _record_hint(database: Any, live_id: int, pid: int, ply: int) -> list[int]:
    """Ipucu/plan alinan ply'i kilit altinda ekler (eszamanli iki istek kaybolmasin)."""
    with _lock(live_id):
        live = _get_live(pid, live_id)
        hints = list(live.get("hints") or [])
        if ply not in hints:
            hints.append(ply)
            database.update_live_game(live_id, hints=hints)
        return hints


@router.post("/{live_id}/takeback")
def takeback(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        if live.get("status") != "active":
            raise HTTPException(400, "Bitmiş oyunda geri alınamaz.")
        board, moves = _board(live)
        user = chess.WHITE if live["user_color"] == "white" else chess.BLACK
        keep = list(moves)
        times = list(live.get("move_times") or [])
        # Kullanicinin son hamlesine kadar geri al (motorun cevabi dahil).
        while keep:
            keep.pop()
            if times:
                times.pop()
            probe = chess.Board(live.get("start_fen") or chess.STARTING_FEN)
            for m in keep:
                probe.push(m)
            if probe.turn == user:
                break
        fields: dict[str, Any] = {"moves_uci": " ".join(m.uci() for m in keep), "move_times": times, "assisted": 1}
        if live.get("base_ms"):
            # Her tarafin saati, geride kalan son hamlesindeki degere (yoksa baslangica) doner.
            start_white = chess.Board(live.get("start_fen") or chess.STARTING_FEN).turn == chess.WHITE
            clocks = {"white_ms": int(live["base_ms"]), "black_ms": int(live["base_ms"])}
            for index, entry in enumerate(times):
                side_white = (index % 2 == 0) == start_white
                if entry.get("clock") is not None:
                    clocks["white_ms" if side_white else "black_ms"] = int(entry["clock"])
            fields.update(clocks)
            fields["turn_started"] = str(_now_ms())
        database.update_live_game(live_id, **fields)
        live, extra = _engine_catch_up(database, database.get_live_game(live_id, pid))
        return _state(live, {"took_back": True, **extra})


@router.post("/{live_id}/resign")
def resign(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        board, _ = _board(live)
        if live.get("status") != "active" or game_outcome(board) is not None:
            raise HTTPException(400, "Bu oyun zaten bitti; terk edilemez.")
        result = "0-1" if live["user_color"] == "white" else "1-0"
        database.update_live_game(live_id, status="finished", result=result,
                                  termination="Terk", turn_started=None)
        return _state(database.get_live_game(live_id, pid))


@router.delete("/{live_id}")
def abandon(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    live = _get_live(pid, live_id)
    if live.get("status") == "active":
        db().update_live_game(live_id, status="abandoned", turn_started=None)
    return {"ok": True}


def _pgn_for(live: dict[str, Any], player_name: str, rating: Optional[int] = None) -> chess.pgn.Game:
    board, moves = _board(live)
    game = chess.pgn.Game()
    if live.get("start_fen"):
        game.setup(chess.Board(live["start_fen"]))
    user = live["user_color"]
    engine_name = f"Stockfish {live.get('engine_elo') or 'tam güç'}"
    game.headers["Event"] = "Uygulama içi oyun"
    game.headers["Site"] = f"local://play/{live['id']}"
    created = str(live.get("created_at") or "")
    game.headers["Date"] = created[:10].replace("-", ".") if len(created) >= 10 else time.strftime("%Y.%m.%d")
    if len(created) >= 19:
        game.headers["UTCDate"] = created[:10].replace("-", ".")
        game.headers["UTCTime"] = created[11:19]
    game.headers["White"] = player_name if user == "white" else engine_name
    game.headers["Black"] = engine_name if user == "white" else player_name
    game.headers["Result"] = live.get("result") or "*"
    # Elo basliklari: istihbarattaki guc farki analizi ve gecmis profil bunlara dayanir.
    engine_elo = live.get("engine_elo")
    elo_key_user, elo_key_engine = ("WhiteElo", "BlackElo") if user == "white" else ("BlackElo", "WhiteElo")
    if engine_elo:
        game.headers[elo_key_engine] = str(engine_elo)
    if rating:
        game.headers[elo_key_user] = str(rating)
    if live.get("base_ms"):
        game.headers["TimeControl"] = f"{live['base_ms'] // 1000}+{(live.get('inc_ms') or 0) // 1000}"
    else:
        game.headers["TimeControl"] = "-"
    if live.get("termination"):
        game.headers["Termination"] = live["termination"]
    times = live.get("move_times") or []
    node: chess.pgn.GameNode = game
    for index, move in enumerate(moves):
        node = node.add_variation(move)
        if index < len(times) and times[index].get("clock") is not None:
            node.set_clock(max(0, times[index]["clock"]) / 1000.0)
    return game


@router.get("/{live_id}/pgn")
def live_pgn(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    live = _get_live(pid, live_id)
    player = db().get_player(pid)
    game = _pgn_for(live, player["name"], player["rating_estimate"])
    return {"pgn": str(game)}


@router.post("/{live_id}/finish")
def finish(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    live = _get_live(pid, live_id)
    if live.get("game_id"):
        return {"game_id": live["game_id"], "already_analyzed": True}
    board, moves = _board(live)
    if len(moves) < 4:
        raise HTTPException(400, "Analiz için en az 2 tam hamle gerekiyor.")
    manager = pipeline.job_manager()
    existing = manager.find_active(pid, "finish", key=str(live_id))
    if existing is not None:
        return {"job": existing.to_dict()}
    if live.get("status") == "active":
        outcome = game_outcome(board)
        database.update_live_game(live_id, status="finished",
                                  result=outcome.result() if outcome else "*",
                                  termination=termination_tr(outcome) if outcome else "Yarıda bırakıldı",
                                  turn_started=None)
        live = database.get_live_game(live_id, pid)
    player = database.get_player(pid)
    game = _pgn_for(live, player["name"], player["rating_estimate"])
    user_color = chess.WHITE if live["user_color"] == "white" else chess.BLACK
    job = manager.create(pid, "finish", f"Oyun analizi · {len(moves)} yarım hamle", source=str(live_id))

    def work(j: pipeline.Job) -> dict[str, Any]:
        j.message = "Her pozisyon analiz ediliyor…"
        report = analyzer.analyze_game(game, profile="standard", source="play",
                                       source_id=f"play:{live_id}", stop=j.stop,
                                       progress=lambda c, t: j.report(c, t, "pozisyon"))
        game_id = database.insert_report(
            pid, report, user_color, assisted=bool(live.get("assisted")),
            hints_used=len(live.get("hints") or []), live_id=live_id,
            hinted_plies=live.get("hints") or [],
        )
        database.update_live_game(live_id, game_id=game_id)
        # Oyun sonrasi istihbarat dongusu: gunluk anlik goruntu + bu oyundan bulmaca.
        follow: dict[str, Any] = {}
        try:
            from profiling.diagnose import auto_snapshot
            follow["snapshot"] = auto_snapshot(database, pid)
        except Exception:  # noqa: BLE001 - analiz sonucu yine doner
            log.exception("otomatik anlik goruntu")
        try:
            j.message = "Hatalarından bulmaca çıkarılıyor…"
            gen = puzzles_mod.generate(database, pid, limit=4, last_games=1, profile="standard", stop=j.stop)
            follow["puzzles"] = gen.get("added", 0)
        except Exception:  # noqa: BLE001
            log.exception("oyun sonrasi bulmaca")
        stats = report.stats_for(user_color)
        return {"game_id": game_id, "accuracy": round(stats.accuracy, 1), "acpl": round(stats.acpl),
                "summary": analyzer.quick_eval_summary(report, user_color), "follow": follow,
                "message": f"Analiz tamam: isabet %{stats.accuracy:.1f}."}

    manager.run(job, work, serial_key="analysis")
    return {"job": job.to_dict()}

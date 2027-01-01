"""Motora karsi oyun: saat, acilis antrenmani, gorev kipi, ipucu, geri alma, oyun sonu analizi.

Gorev kipi (``mode="mission"``): kullanicinin hamlesinden sonra kritik anlarda
motor hemen cevap vermez; once dusmanin hamlesi tahmin edilir (``/forecast``).
Soru bekledigi surece iki saat de durur. Plan beyani ve hamle uyumu da bu kipe
ozeldir. Ayrintilar: ``web.routes.mission``.

Uzatma: kullanicinin suresi biterse resmi sonuc kaydedilir; ``/continue`` oyunu
ayni konumdan suresiz acar. Resmi sonuc degismez, uzatma hamleleri profil
olcumune girmez (``overtime_ply``).
"""

from __future__ import annotations

import threading
import time
from typing import Any, Optional

import chess
import chess.pgn
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

import logging

from core import analyzer, gambit, intent, opening_tree, openings, strategy, style, tactics
from training import campaign as campaign_mod
from training import puzzles as puzzles_mod
from core.engine import format_cp, interactive_pool
from ingest import pipeline
from ingest.sources import fingerprint
from web.deps import db, player_id
from web.presenters import board_state, game_outcome, termination_tr
from web.routes import adversaries, mission

router = APIRouter(prefix="/api/play", tags=["play"])
log = logging.getLogger("satranc.play")

_locks: dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def _lock(live_id: int) -> threading.RLock:
    """Ayni canli oyuna eszamanli iki hamle istegi hamle kaybettirmesin.

    Yeniden girilebilir: satin alma kilidi tutarken ipucu kaydi ayni kilidi alir.
    """
    with _locks_guard:
        return _locks.setdefault(live_id, threading.RLock())


def _now_ms() -> int:
    return int(time.time() * 1000)


class NewGameRequest(BaseModel):
    color: str = Field(default="white", pattern="^(white|black|random)$")
    elo: Optional[int] = Field(default=1700, ge=600, le=3200)
    movetime_ms: int = Field(default=600, ge=50, le=5000)
    mode: str = Field(default="free", pattern="^(free|opening|mission)$")
    opening_query: Optional[str] = None
    opening_uci: Optional[list[str]] = None
    base_sec: Optional[int] = Field(default=None, ge=30, le=7200)
    inc_sec: int = Field(default=0, ge=0, le=60)
    start_fen: Optional[str] = None
    assisted: bool = False
    adversary: Optional[str] = Field(default=None, max_length=80)
    pace: str = Field(default="tam", pattern="^(akici|az|tam)$")


class PaceRequest(BaseModel):
    """Oyun ici soru sikligi: ``akici`` (oyun bolunmez), ``az`` ya da ``tam``."""
    pace: str = Field(pattern="^(akici|az|tam)$")


class MoveRequest(BaseModel):
    uci: str


class ForecastRequest(BaseModel):
    """Dusmanin hamlesi icin tahmin: tek hamle (``uci``), hat (``line``, en fazla 4 yarim hamle) ya da ``skip``."""
    uci: Optional[str] = None
    line: Optional[list[str]] = Field(default=None, max_length=mission.MAX_LINE)
    skip: bool = False


class IntentRequest(BaseModel):
    """``/intent/options`` ciktisindan secilen kisa ve uzun vadeli plan (ogeler degistirilmeden)."""
    short: Optional[dict[str, Any]] = None
    long: Optional[dict[str, Any]] = None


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


def _timed(live: dict[str, Any]) -> bool:
    """Saat isliyor mu: sureli oyun ve uzatmada degil."""
    return bool(live.get("base_ms")) and live.get("overtime_ply") is None


def _overtime_index(live: dict[str, Any]) -> Optional[int]:
    """Uzatmanin basladigi hamle listesindeki yer (ilk suresiz hamle)."""
    if live.get("overtime_ply") is None:
        return None
    start = chess.Board(live.get("start_fen") or chess.STARTING_FEN)
    return int(live["overtime_ply"]) - 1 - start.ply()


def _can_continue(live: dict[str, Any], board: chess.Board) -> bool:
    """Kullanicinin suresi bittiyse oyun suresiz surdurulebilir (motorun suresi bittiyse degil)."""
    if live.get("status") != "finished" or live.get("termination") != "Süre bitti":
        return False
    if not live.get("base_ms") or live.get("overtime_ply") is not None:
        return False
    user = mission.user_color(live)
    user_key = "white_ms" if user == chess.WHITE else "black_ms"
    return (int(live.get(user_key) or 0) <= 0 and board.turn == user
            and game_outcome(board) is None)


def _clocks(live: dict[str, Any], board: chess.Board) -> Optional[dict[str, Any]]:
    if not _timed(live):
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
        "overtime": live.get("overtime_ply") is not None,
        "overtime_ply": live.get("overtime_ply"),
        "overtime_result": live.get("overtime_result"),
        "overtime_termination": live.get("overtime_termination"),
        "can_continue": _can_continue(live, board),
        "adversary": adversaries.block(live.get("adversary_id")),
    }
    if live.get("campaign_mission"):
        state["campaign"] = campaign_mod.live_block(db(), live)
    if mission.is_mission(live):
        state["alarm"] = mission.public_alarm(live.get("alarm"), _now_ms()) if live.get("status") == "active" else None
        block: dict[str, Any] = {
            "pace": mission.pace(live),
            "forecast_pending": live.get("forecast_pending"),
            "forecast_line": live.get("forecast_line"),
            "forecasts": list(live.get("forecasts") or []),
            "adherence": list(live.get("adherence") or []),
            "intent": mission.intent_status(live, board),
            "summary": None,
        }
        if live.get("status") == "finished":
            block["summary"] = mission.summary(live, _game_moves(live))
        state["mission"] = block
    if extra:
        state.update(extra)
    return state


def _game_moves(live: dict[str, Any]) -> Optional[list[dict[str, Any]]]:
    """Analiz edilmis oyunun iki tarafli hamleleri (teknik matrisi icin)."""
    if not live.get("game_id"):
        return None
    return db().user_moves(live["player_id"], include_opponent=True, include_assisted=True,
                           game_id=int(live["game_id"])) or None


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


#: Saatli oyunda motorun kalan suresi bunun altindaysa tarz icin ek arama yapilmaz.
STYLE_MIN_BUDGET_MS = 5000
#: Tarz secimi icin olculen aday sayisi.
STYLE_MULTIPV = 6
#: Dusmanin kitap secimi: en populer devamin bu payindan az hatti olan devamlar
#: (1.e4 f5 gibi curuk yan yollar) aday sayilmaz; tarz guc seviyesini dusurmesin.
BOOK_MIN_SHARE = 0.02


def _adversary_weights(live: dict[str, Any]) -> Optional[dict[str, float]]:
    """Dusman varsa ve tarzi notr degilse eksen agirliklari."""
    actor = live.get("adversary_id")
    if not actor:
        return None
    try:
        data = adversaries.style_for(actor)
    except Exception:  # noqa: BLE001 - tarz verisi yoksa motor normal oynar
        log.exception("dusman tarzi")
        return None
    return None if data["neutral"] else data["weights"]


def style_lines(board: chess.Board, anchor: chess.Move) -> list[Any]:
    """Tarz secimi icin aday hatlar; capa hamlesi ilk adaylarda yoksa ayrica olculur."""
    pool = interactive_pool()
    evaluation = pool.evaluate(board, "scan", multipv=STYLE_MULTIPV)
    lines = list(evaluation.lines)
    if evaluation.line_for(anchor) is None:
        extra = pool.evaluate(board, "scan", multipv=1, root_moves=[anchor]).lines
        for line in extra:
            line.rank = 99  # en iyi hatla esit sira almasin
        lines.extend(extra)
    return lines


def styled_choice(board: chess.Board, anchor: chess.Move, lines: Any, weights: dict[str, float],
                  live_id: Any, balance: float = 0.0) -> dict[str, Any]:
    """Dusmanin tarzina gore secim; ayni oyun ve ply icin ayni girdiyle hep ayni hamle."""
    return style.choose_anchored(board, anchor, lines, weights, seed=f"{live_id}:{board.ply()}",
                                 balance=balance)


def engine_reply(board: chess.Board, live: dict[str, Any], budget_ms: Optional[int] = None,
                 info: Optional[dict[str, Any]] = None) -> tuple[Optional[chess.Move], str]:
    """Motorun cevabi. Acilis antrenmaninda motor hedef hatta **is birligi yapar**.

    Dusman (``adversary_id``) secildiyse ve tarzi notr degilse: kitap hamleleri
    tarza gore siralanir; kitap disinda guc sinirli motorun hamlesi capa olur ve
    tarz yalnizca ona yakin degerde bir adayla onu degistirir. ``info["style"]``
    secimin gerekcesini tasir.
    """
    weights = _adversary_weights(live)
    if (live.get("mode") or "free") != "opening" and weights is not None:
        book = [c for c in openings.book().continuations(board)
                if chess.Move.from_uci(c.uci) in board.legal_moves]
        if book:
            top = max(int(c.popularity or 1) for c in book)
            book = [c for c in book if int(c.popularity or 1) >= top * BOOK_MIN_SHARE]
            ranked = style.opening_bias(weights, book, board=board)
            if info is not None:
                info["style"] = {"book": True, "uci": ranked[0]["uci"], "name": ranked[0]["name"],
                                 "score": ranked[0]["score"], "styled": ranked[0]["uci"] != book[0].uci}
            return chess.Move.from_uci(ranked[0]["uci"]), "book"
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
    base = live.get("base_ms")
    pressure = max(0.0, min(1.0, (0.1 - budget_ms / base) / 0.1)) if budget_ms is not None and base else 0.0
    result = interactive_pool().play(board, elo=live.get("engine_elo"), movetime_ms=movetime,
                                     seed=f"{live.get('id')}:{board.ply()}", pressure=pressure)
    if result.move is None or result.move not in board.legal_moves:
        return None, "none"
    if weights is not None and (budget_ms is None or budget_ms >= STYLE_MIN_BUDGET_MS):
        try:
            pick = styled_choice(board, result.move, style_lines(board, result.move), weights,
                                 live.get("id"), float(live.get("style_balance") or 0.0))
        except Exception:  # noqa: BLE001 - tarz secimi oyunu durdurmaz; capa oynanir
            log.exception("dusman tarzi secimi")
        else:
            if info is not None:
                info["style"] = {k: pick[k] for k in ("uci", "san", "anchor_uci", "best_uci", "styled",
                                                      "drift_wp", "axes", "style_score", "reason")}
            return pick["move"], "style" if pick["styled"] else "engine"
    return result.move, "engine"


def _note_style(live: dict[str, Any], info: dict[str, Any], fields: dict[str, Any]) -> None:
    """Tarz secimi capadan saptiysa sapmayi oyun boyunca biriktirir."""
    drift = (info.get("style") or {}).get("drift_wp")
    if drift:
        fields["style_balance"] = float(live.get("style_balance") or 0.0) + float(drift)


def _finish_if_over(database: Any, live: dict[str, Any], board: chess.Board) -> Optional[str]:
    outcome = game_outcome(board)
    if outcome is None:
        return None
    _close(database, live, outcome.result(), termination_tr(outcome))
    return outcome.result()


def _close(database: Any, live: dict[str, Any], result: str, termination: str, **fields: Any) -> None:
    """Oyunu bitirir. Uzatmada resmi sonuc korunur; uzatmanin sonucu ayri yazilir."""
    if live.get("overtime_ply") is not None:
        fields.update(overtime_result=result, overtime_termination=termination)
    else:
        fields.update(result=result, termination=termination)
    if live.get("forecast_pending"):
        fields["forecast_pending"] = None
    if live.get("alarm"):
        fields["alarm"] = None
    if live.get("forecast_line"):
        current = database.get_live_game(live["id"]) or live
        _, line_fields = mission.settle_line(current, _board(current)[1], force=True)
        fields.update(line_fields)
    database.update_live_game(live["id"], status="finished", turn_started=None, **fields)


def _engine_catch_up(database: Any, live: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Aktif oyunda sira motordaysa motoru oynatir (geri alma, ilk hamle, yarida kalan cevap).

    Oyun hicbir zaman "sira motorda ama motor oynamiyor" durumunda kalmaz.
    """
    extra: dict[str, Any] = {}
    if live.get("status") != "active" or live.get("forecast_pending"):
        return live, extra
    board, moves = _board(live)
    user = chess.WHITE if live["user_color"] == "white" else chess.BLACK
    if board.turn == user or game_outcome(board) is not None:
        return live, extra
    engine_key = "white_ms" if board.turn == chess.WHITE else "black_ms"
    started = _now_ms()
    info: dict[str, Any] = {}
    move, source = engine_reply(board, live, int(live[engine_key]) if _timed(live) and live.get(engine_key) else None, info)
    if move is None:
        return live, extra
    spent = _now_ms() - started
    board.push(move)
    times = list(live.get("move_times") or [])
    fields: dict[str, Any] = {"moves_uci": " ".join([m.uci() for m in moves] + [move.uci()])}
    clock = None
    if _timed(live):
        clock = max(1, int(live.get(engine_key) or live["base_ms"]) - spent + int(live.get("inc_ms") or 0))
        fields[engine_key] = clock
        fields["turn_started"] = str(_now_ms())
    times.append({"ms": spent, "clock": clock})
    fields["move_times"] = times
    _note_style(live, info, fields)
    database.update_live_game(live["id"], **fields)
    _finish_if_over(database, live, board)
    _raise_alarm(database, int(live["id"]))
    extra = {"engine_move": move.uci(), "engine_source": source, "engine_style": info.get("style")}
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
    actor_id = adversaries.resolve(payload.adversary)["id"] if payload.adversary else None
    base_ms = payload.base_sec * 1000 if payload.base_sec else None
    live_id = database.create_live_game(
        pid, user_color=color, engine_elo=payload.elo, movetime_ms=payload.movetime_ms,
        start_fen=payload.start_fen, mode=payload.mode, opening_goal=opening_goal,
        goal_uci=goal_uci, base_ms=base_ms, inc_ms=payload.inc_sec * 1000 if base_ms else None,
        assisted=payload.assisted or bool(payload.start_fen), adversary_id=actor_id,
        pace=payload.pace,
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
    _raise_alarm(database, live_id)
    return _state(database.get_live_game(live_id, pid), extra)


@router.get("/active")
def active(pid: int = Depends(player_id)) -> dict[str, Any]:
    return {"games": db().active_live_games(pid)}


@router.get("/{live_id}")
def get_play(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    with _lock(live_id):
        live, extra = _engine_catch_up(db(), _get_live(pid, live_id))
    return _state(live, extra)


def _engine_turn(database: Any, live: dict[str, Any], board: chess.Board, moves: list[chess.Move],
                 times: list[dict[str, Any]], fields: dict[str, Any], info: Optional[dict[str, Any]] = None
                 ) -> tuple[Optional[chess.Move], str, bool]:
    """Kullanicinin hamlesinden sonra motorun cevabi; ``board``/``moves``/``times``/``fields`` yerinde guncellenir.

    Doner: (hamle, kaynak, motorun suresi bitti mi). Sure bittiyse oyun kaydedilip
    bitirilir; motorun hamlesi oynanmamis sayilir.
    """
    user = mission.user_color(live)
    engine_key = "black_ms" if user == chess.WHITE else "white_ms"
    timed = _timed(live)
    if game_outcome(board) is not None:
        return None, "none", False
    started = _now_ms()
    info = {} if info is None else info
    engine_move, source = engine_reply(board, live, int(live[engine_key]) if timed else None, info)
    if engine_move is None:
        return None, "none", False
    _note_style(live, info, fields)
    spent = _now_ms() - started
    if timed:
        engine_clock = int(live[engine_key]) - spent
        if engine_clock <= 0:
            # Motor da sureden kaybedebilir (kullanicinin mat materyali yoksa berabere).
            result = "1-0" if user == chess.WHITE else "0-1"
            board.push(engine_move)
            if board.has_insufficient_material(user):
                result = "1/2-1/2"
            board.pop()
            fields.update({"status": "finished", "result": result, "termination": "Süre bitti",
                           "turn_started": None, "moves_uci": " ".join(m.uci() for m in moves),
                           "move_times": times, engine_key: 0})
            database.update_live_game(live["id"], **fields)
            return engine_move, source, True
        fields[engine_key] = engine_clock + int(live.get("inc_ms") or 0)
    board.push(engine_move)
    moves.append(engine_move)
    times.append({"ms": spent, "clock": fields.get(engine_key)})
    return engine_move, source, False


def _store_turn(database: Any, live: dict[str, Any], board: chess.Board, moves: list[chess.Move],
                times: list[dict[str, Any]], fields: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Hamleleri kaydeder, acik hat tahmini tamamlandiysa notlar, oyun bittiyse kapatir."""
    fields["moves_uci"] = " ".join(m.uci() for m in moves)
    fields["move_times"] = times
    if _timed(live):
        fields["turn_started"] = str(_now_ms())
    line_result, line_fields = mission.settle_line({**live, **fields}, moves)
    fields.update(line_fields)
    database.update_live_game(live["id"], **fields)
    _finish_if_over(database, live, board)
    _intel_points(database, live, line_result)
    _raise_alarm(database, int(live["id"]))
    return line_result


def _raise_alarm(database: Any, live_id: int) -> None:
    """Oyuncunun sirasi geldiyse ve aralik uygunsa konumu tarar; kazandiran an varsa alarm kurar.

    Tarama suresi oyuncunun saatinden dusulmez: alarm kurulunca sira saati yeniden baslar.
    """
    live = database.get_live_game(live_id)
    if not live or not mission.is_mission(live):
        return
    board, _ = _board(live)
    if not mission.alarm_due(live, board):
        return
    try:
        alarm = mission.detect_alarm(live, board, interactive_pool(), _now_ms())
    except Exception:  # noqa: BLE001 - alarm taramasi oyunu durdurmaz
        log.exception("alarm taramasi")
        return
    fields: dict[str, Any] = {}
    if alarm is not None:
        alarm["raised_at"] = _now_ms()
        fields["alarm"] = alarm
    if _timed(live) and live.get("turn_started"):
        fields["turn_started"] = str(_now_ms())
    if fields:
        database.update_live_game(live_id, **fields)


def _alarm_move(database: Any, live: dict[str, Any], board: chess.Board, move: chess.Move,
                fields: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Alarm acikken oynanan hamleyi notlar, alarmi kapatir. Puan hamle kaydedilince yazilir (``_alarm_points``)."""
    alarm = live.get("alarm")
    if not alarm:
        return None
    fields["alarm"] = None
    if int(alarm["index"]) != len(board.move_stack):
        return None  # eskimis alarm (geri alma vb.)
    hinted = (board.ply() + 1) in (live.get("hints") or [])
    result = mission.resolve_alarm(alarm, move, _now_ms(), hinted)
    if not live.get("campaign_mission"):
        # Puan yalnizca seferde: serbest gorevde geri alma ve ozel konum alarmi sinirsiz yineleyebilir.
        result["intel_delta"] = None
    result["kind_tr"] = alarm["kind_tr"]
    fields["alarms"] = [*(live.get("alarms") or []),
                        {k: result[k] for k in ("index", "kind", "detail", "solved", "in_time", "intel_delta", "solution_san")}]
    return result


def _alarm_points(database: Any, live: dict[str, Any], result: Optional[dict[str, Any]]) -> None:
    """Notlanan alarmin puanini deftere yazar. Hamle saklandiktan sonra cagrilir: hata verip
    yinelenen bir hamle puani ikinci kez yazdirmasin."""
    if not result or not result["intel_delta"]:
        return
    row = campaign_mod.post(database, int(live["player_id"]), result["intel_delta"],
                            f"Alarm ({result['kind_tr']}): {'bulundu' if result['solved'] else 'kaçırıldı'}",
                            "alarm", mission_key=live.get("campaign_mission"), live_id=int(live["id"]))
    result["intel_delta"], result["intel_balance"] = row["delta"], row["balance"]


def _intel_points(database: Any, live: dict[str, Any], result: Optional[dict[str, Any]]) -> None:
    """Sefer gorevinde notlanan tahmin istihbarat puani kazandirir ya da kaybettirir."""
    if not result or not live.get("campaign_mission") or result.get("line_pending"):
        return
    row = campaign_mod.forecast_points(database, live, result)
    if row is not None:
        result["intel_delta"] = row["delta"]
        result["intel_balance"] = row["balance"]


@router.post("/{live_id}/move")
def play_move(live_id: int, payload: MoveRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        if live.get("status") != "active":
            raise HTTPException(400, "Bu oyun bitmiş.")
        if live.get("forecast_pending"):
            raise HTTPException(409, "Önce düşmanın hamlesini tahmin et ya da tahmini geç.")
        board, moves = _board(live)
        user = mission.user_color(live)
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
        if _timed(live):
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
        alarm_result = _alarm_move(database, live, board, move, fields)
        marks = mission.adherence(live, board, move) if mission.is_mission(live) else []
        if marks:
            fields["adherence"] = [*(live.get("adherence") or []), *marks]
        board.push(move)
        moves.append(move)
        extra: dict[str, Any] = {"your_move": move.uci(), "engine_move": None, "engine_source": "none",
                                 "book_feedback": feedback}
        if mission.is_mission(live):
            extra["adherence"] = marks
            extra["alarm_result"] = alarm_result

        prompt = None
        if game_outcome(board) is None:
            try:
                prompt = mission.ask(live, board, interactive_pool())
            except Exception:  # noqa: BLE001 - soru uretilemezse oyun surer
                log.exception("tahmin sorusu")
                prompt = None
        if prompt is not None:
            # Dusmanin hamlesi tahmin edilene kadar gizli; iki saat de durur.
            fields["forecast_pending"] = prompt
            fields["moves_uci"] = " ".join(m.uci() for m in moves)
            fields["move_times"] = times
            fields["turn_started"] = None
            database.update_live_game(live_id, **fields)
            _alarm_points(database, live, alarm_result)
            extra["forecast_prompt"] = prompt
            if gambit_report:
                extra["gambit"] = {**gambit_report, "accepted": None}
            return _state(database.get_live_game(live_id, pid), extra)

        style_info: dict[str, Any] = {}
        engine_move, source, engine_flagged = _engine_turn(database, live, board, moves, times, fields, style_info)
        extra["engine_style"] = style_info.get("style")
        if engine_flagged:
            _alarm_points(database, live, alarm_result)
            return _state(database.get_live_game(live_id, pid), {**extra, "engine_flagged": True})
        line_result = _store_turn(database, live, board, moves, times, fields)
        _alarm_points(database, live, alarm_result)
        extra.update(engine_move=engine_move.uci() if engine_move else None, engine_source=source)
        if line_result:
            extra["forecast_line_result"] = line_result
        if gambit_report:
            gambit_report["accepted"] = bool(engine_move and engine_move.to_square == chess.parse_square(gambit_report["square"]))
            extra["gambit"] = gambit_report
        return _state(database.get_live_game(live_id, pid), extra)


@router.post("/{live_id}/forecast")
def answer_forecast(live_id: int, payload: ForecastRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Bekleyen tahmin sorusunu cevaplar; ardindan motor oynar ve tahmin notlanir."""
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        pending = live.get("forecast_pending")
        if live.get("status") != "active" or not pending:
            raise HTTPException(400, "Bekleyen bir tahmin sorusu yok.")
        board, moves = _board(live)
        if len(moves) != int(pending["index"]):
            database.update_live_game(live_id, forecast_pending=None)
            raise HTTPException(409, "Tahmin sorusu artık geçerli değil.")
        try:
            predicted = mission.parse_prediction(board, payload.uci, payload.line, payload.skip)
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        before = board.copy()
        lines = None
        if predicted:
            try:
                lines = interactive_pool().evaluate(board, "scan", multipv=3)
            except Exception:  # noqa: BLE001 - adaylar olmadan da notlanir
                lines = None
        times = list(live.get("move_times") or [])
        fields: dict[str, Any] = {"forecast_pending": None}
        style_info: dict[str, Any] = {}
        engine_move, source, engine_flagged = _engine_turn(database, live, board, moves, times, fields, style_info)
        if engine_flagged:
            return _state(database.get_live_game(live_id, pid), {"engine_flagged": True, "forecast_result": None})
        try:
            result, grade_fields = mission.grade(live, pending, before, predicted, engine_move, lines)
        except ValueError as exc:
            log.warning("tahmin notlanamadi: %s", exc)
            result, grade_fields = {"grade": None, "text": str(exc)}, {"forecast_pending": None}
        fields.update(grade_fields)
        line_result = _store_turn(database, {**live, **grade_fields}, board, moves, times, fields)
        _intel_points(database, live, result)
        extra = {"engine_move": engine_move.uci() if engine_move else None, "engine_source": source,
                 "engine_style": style_info.get("style"), "forecast_result": result}
        if line_result:
            extra["forecast_line_result"] = line_result
        return _state(database.get_live_game(live_id, pid), extra)


@router.get("/{live_id}/intent/options")
def intent_options(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    live = _get_live(pid, live_id)
    if not mission.is_mission(live):
        raise HTTPException(400, "Plan beyanı yalnızca görev kipinde yapılır.")
    if live.get("status") != "active":
        raise HTTPException(400, "Oyun bitti.")
    board, moves = _board(live)
    try:
        data = intent.options(board, mission.user_color(live), pool=interactive_pool())
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    data["index"] = len(moves)
    return data


@router.post("/{live_id}/intent")
def declare_intent(live_id: int, payload: IntentRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        if not mission.is_mission(live):
            raise HTTPException(400, "Plan beyanı yalnızca görev kipinde yapılır.")
        if live.get("status") != "active":
            raise HTTPException(400, "Oyun bitti.")
        board, moves = _board(live)
        try:
            mission.validate_declaration(board, mission.user_color(live), payload.short, payload.long)
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        database.update_live_game(live_id, intent={"short": payload.short, "long": payload.long,
                                                   "index": len(moves)})
        return _state(database.get_live_game(live_id, pid), {"declared": True})


@router.get("/{live_id}/opening-tree")
def live_opening_tree(live_id: int, pid: int = Depends(player_id),
                      depth: int = Query(default=2, ge=1, le=4),
                      limit: int = Query(default=6, ge=1, le=12)) -> dict[str, Any]:
    board, _ = _board(_get_live(pid, live_id))
    return opening_tree.overview(board, depth=depth, limit=limit)


@router.post("/{live_id}/continue")
def continue_overtime(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Suresi biten oyunu ayni konumdan suresiz acar; resmi sonuc degismez."""
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        board, _ = _board(live)
        if not _can_continue(live, board):
            raise HTTPException(400, "Bu oyun süresiz sürdürülemez: yalnızca senin süren bittiğinde devam edilir.")
        database.update_live_game(live_id, status="active", overtime_ply=board.ply() + 1,
                                  turn_started=None, forecast_pending=None, alarm=None)
        live, extra = _engine_catch_up(database, database.get_live_game(live_id, pid))
        return _state(live, {"continued": True, **extra})


def settle_flag(database: Any, live: dict[str, Any]) -> dict[str, Any]:
    """Saati bitmis oyunu sureden kapatir ve guncel kaydi doner (kilit altinda cagrilir).

    Oyunu degistiren her uc bunu once cagirir: ikinci bir sekme, dusmus bayragi geri alma,
    ek sure ya da erken bitirmeyle gecersiz kilamaz.
    """
    board, _ = _board(live)
    clocks = _clocks(live, board)
    if live.get("status") != "active" or not clocks or not clocks["running"] or clocks[f"{clocks['running']}_ms"] > 0:
        return live
    loser = chess.WHITE if clocks["running"] == "white" else chess.BLACK
    result = "0-1" if loser == chess.WHITE else "1-0"
    if board.has_insufficient_material(not loser):
        result = "1/2-1/2"
    _close(database, live, result, "Süre bitti", **{f"{clocks['running']}_ms": 0})
    return database.get_live_game(live["id"], live["player_id"])


@router.post("/{live_id}/flag")
def flag(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Istemci saati sifira indiginde sunucu dogrular."""
    database = db()
    with _lock(live_id):
        return _state(settle_flag(database, _get_live(pid, live_id)))


CAMPAIGN_PAID = "Sefer görevinde ipucu ve plan istihbarat puanıyla alınır (/api/campaign/purchase)."


@router.post("/{live_id}/hint")
def hint(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    live = _get_live(pid, live_id)
    if live.get("campaign_mission"):
        raise HTTPException(409, CAMPAIGN_PAID)
    return hint_payload(db(), live, pid)


def hint_payload(database: Any, live: dict[str, Any], pid: int) -> dict[str, Any]:
    live_id = int(live["id"])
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
    live = _get_live(pid, live_id)
    if live.get("campaign_mission"):
        raise HTTPException(409, CAMPAIGN_PAID)
    return plan_payload(db(), live, pid)


def plan_payload(database: Any, live: dict[str, Any], pid: int) -> dict[str, Any]:
    live_id = int(live["id"])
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
        live = settle_flag(database, _get_live(pid, live_id))
        if live.get("status") != "active":
            raise HTTPException(400, "Bitmiş oyunda geri alınamaz.")
        if live.get("campaign_mission"):
            raise HTTPException(409, "Sefer görevinde hamle geri alınmaz: her kararın sonucu vardır.")
        board, moves = _board(live)
        user = chess.WHITE if live["user_color"] == "white" else chess.BLACK
        keep = list(moves)
        if not moves:
            raise HTTPException(400, "Geri alınacak bir hamlen yok.")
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
        floor = _overtime_index(live)
        if floor is not None and len(keep) < floor:
            raise HTTPException(400, "Süre bittiği andan öncesine geri alınamaz.")
        fields: dict[str, Any] = {"moves_uci": " ".join(m.uci() for m in keep), "move_times": times, "assisted": 1}
        fields.update(mission.truncate(live, len(keep)))
        if _timed(live):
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
        if live.get("alarm") is None:
            _raise_alarm(database, live_id)  # ayni konuma donulduyse alarm yeniden kurulur
            live = database.get_live_game(live_id, pid)
        return _state(live, {"took_back": True, **extra})


@router.post("/{live_id}/pace")
def set_pace(live_id: int, payload: PaceRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Suren gorevde soru sikligini degistirir; ``akici`` acik alarmi da kaldirir.

    Bekleyen tahmin sorusu burada kapanmaz (dusmanin hamlesi ona bagli): istemci once soruyu gecer.
    """
    database = db()
    with _lock(live_id):
        live = _get_live(pid, live_id)
        if live.get("status") != "active" or not mission.is_mission(live):
            raise HTTPException(400, "Soru sıklığı yalnızca süren bir görevde değişir.")
        fields: dict[str, Any] = {"pace": payload.pace}
        if payload.pace == "akici" and live.get("alarm"):
            fields["alarm"] = None
        database.update_live_game(live_id, **fields)
        return _state(database.get_live_game(live_id, pid))


@router.post("/{live_id}/resign")
def resign(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    with _lock(live_id):
        live = settle_flag(database, _get_live(pid, live_id))
        board, _ = _board(live)
        if live.get("status") != "active" or game_outcome(board) is not None:
            raise HTTPException(400, "Bu oyun zaten bitti; terk edilemez.")
        result = "0-1" if live["user_color"] == "white" else "1-0"
        _close(database, live, result, "Terk")
        return _state(database.get_live_game(live_id, pid))


@router.delete("/{live_id}")
def abandon(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    live = _get_live(pid, live_id)
    if live.get("status") == "active":
        if live.get("overtime_ply") is not None:
            # Resmi sonucu olan oyun terk edilmis sayilmaz; yalnizca uzatma yarida kalir.
            _close(db(), live, "*", "Yarıda bırakıldı")
        else:
            db().update_live_game(live_id, status="abandoned", turn_started=None, forecast_pending=None)
    return {"ok": True}


def _pgn_for(live: dict[str, Any], player_name: str, rating: Optional[int] = None) -> chess.pgn.Game:
    board, moves = _board(live)
    game = chess.pgn.Game()
    if live.get("start_fen"):
        game.setup(chess.Board(live["start_fen"]))
    user = live["user_color"]
    engine_name = f"Stockfish {live.get('engine_elo') or 'tam güç'}"
    actor = adversaries.block(live.get("adversary_id"))
    if actor:
        # Motorun adi dusmanin adi olur: gecmis, istihbarat ve dusman dosyalari bu adla gruplar.
        engine_name = actor["name"]
        game.headers["AdversaryId"] = actor["id"]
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
    # Okuma, kapatma ve is acma tek kilit altinda: motorun mat hamlesiyle yarisan bir istek gercek
    # sonucu "yarida" diye ezmesin, es zamanli iki istek iki analiz baslatmasin.
    with _lock(live_id):
        return _finish(live_id, pid)


def _finish(live_id: int, pid: int) -> dict[str, Any]:
    database = db()
    live = settle_flag(database, _get_live(pid, live_id))
    board, moves = _board(live)
    reanalyze_id: Optional[int] = None
    if live.get("game_id"):
        stored = database.get_game(int(live["game_id"]), pid)
        # Analizden sonra suresiz devam edildiyse oyun yerinde yeniden analiz edilir.
        if (stored is None or live.get("overtime_ply") is None
                or int(stored["ply_count"] or 0) >= len(moves)):
            if live.get("status") == "active":
                _close(database, live, "*", "Yarıda bırakıldı")
            return {"game_id": live["game_id"], "already_analyzed": True}
        reanalyze_id = int(live["game_id"])
    if len(moves) < 4:
        raise HTTPException(400, "Analiz için en az 2 tam hamle gerekiyor.")
    manager = pipeline.job_manager()
    existing = manager.find_active(pid, "finish", key=str(live_id))
    if existing is not None:
        return {"job": existing.to_dict()}
    if live.get("status") == "active":
        outcome = game_outcome(board)
        _close(database, live, outcome.result() if outcome else "*",
               termination_tr(outcome) if outcome else "Yarıda bırakıldı")
        live = database.get_live_game(live_id, pid)
    player = database.get_player(pid)
    game = _pgn_for(live, player["name"], player["rating_estimate"])
    user_color = chess.WHITE if live["user_color"] == "white" else chess.BLACK
    generation = database.generation
    job = manager.create(pid, "finish", f"Oyun analizi · {len(moves)} yarım hamle", source=str(live_id))

    def work(j: pipeline.Job) -> dict[str, Any]:
        j.message = "Her pozisyon analiz ediliyor…"
        report = analyzer.analyze_game(game, profile="standard", source="play",
                                       source_id=f"play:{live_id}#{fingerprint(game)}", stop=j.stop,
                                       progress=lambda c, t: j.report(c, t, "pozisyon"))
        game_id = database.insert_report(
            pid, report, user_color, assisted=bool(live.get("assisted")),
            hints_used=len(live.get("hints") or []), live_id=live_id,
            hinted_plies=live.get("hints") or [], game_id=reanalyze_id,
            overtime_ply=live.get("overtime_ply"), adversary_id=live.get("adversary_id"),
            generation=generation,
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
        out = {"game_id": game_id, "accuracy": round(stats.accuracy, 1), "acpl": round(stats.acpl),
               "summary": analyzer.quick_eval_summary(report, user_color), "follow": follow,
               "message": f"Analiz tamam: isabet %{stats.accuracy:.1f}."}
        if mission.is_mission(live):
            # Gorev sonu ozeti: tahmin orani, plan uyumu, bu oyunun teknik matrisi.
            out["mission"] = mission.summary(live, _game_moves({**live, "game_id": game_id}))
        return out

    manager.run(job, work, serial_key="analysis")
    return {"job": job.to_dict()}

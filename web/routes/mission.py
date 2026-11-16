"""Gorev kipi yardimcilari: tahmin sorusu, plan beyani, gorev sonu ozeti.

Uc tanimlamaz; ``web.routes.play`` canli oyun akisinda bunlari cagirir. Durum
``live_games`` satirinda JSON olarak durur:

    forecast_pending  bekleyen soru: ``forecast.should_ask`` ciktisi + ``index``
                      (sorunun soruldugu konumun hamle listesindeki yeri)
    forecasts         notlanmis kayitlar (``score_move``/``score_line`` ciktilari
                      ya da ``{"grade": "skip"}``) + ``reason``, ``ply``, ``index``, ``kind``
    forecast_line     notlanmayi bekleyen hat tahmini (gercek hat henuz oynanmadi)
    intent            ``{"short", "long", "index"}`` beyan edilen planlar
    adherence         ``intent.adherence`` ciktilari + ``index``
"""

from __future__ import annotations

from typing import Any, Optional

import chess

from core import forecast, intent, openings
from profiling import matrix

MAX_LINE = 4


def is_mission(live: dict[str, Any]) -> bool:
    return (live.get("mode") or "free") == "mission"


def user_color(live: dict[str, Any]) -> chess.Color:
    return chess.WHITE if live["user_color"] == "white" else chess.BLACK


def board_at(live: dict[str, Any], moves: list[chess.Move], index: int) -> chess.Board:
    """Hamle listesinin ``index``. elemanindan onceki konum (hamle yigini dahil)."""
    board = chess.Board(live.get("start_fen") or chess.STARTING_FEN)
    for move in moves[:index]:
        board.push(move)
    return board


def last_asked_ply(live: dict[str, Any]) -> Optional[int]:
    plies = [int(r["ply"]) for r in live.get("forecasts") or [] if r.get("ply") is not None]
    line = live.get("forecast_line")
    if line and line.get("ply") is not None:
        plies.append(int(line["ply"]))
    return max(plies) if plies else None


def ask(live: dict[str, Any], board: chess.Board, pool: Any) -> Optional[dict[str, Any]]:
    """Kullanicinin hamlesinden sonra (sira dusmanda) tahmin sorulacak mi."""
    if not is_mission(live):
        return None
    try:
        prompt = forecast.should_ask(board, user_color(live), pool=pool, last_asked_ply=last_asked_ply(live))
    except ValueError:
        return None
    if prompt is None:
        return None
    return {**prompt, "index": len(board.move_stack)}


def _legal(board: chess.Board, uci: Any) -> chess.Move:
    if not isinstance(uci, str):
        raise ValueError("Tahmin edilen hamle metin olmalı (örnek: e7e5).")
    try:
        move = chess.Move.from_uci(uci.strip())
    except ValueError:
        raise ValueError(f"Tahmin okunamadı: '{uci}'. Örnek biçim: e7e5.") from None
    if move not in board.legal_moves and move.promotion is None:
        queen = chess.Move(move.from_square, move.to_square, chess.QUEEN)
        if queen in board.legal_moves:
            move = queen
    if move not in board.legal_moves:
        raise ValueError(f"Tahmin bu konumda yasal değil: {move.uci()}.")
    return move


def parse_prediction(board: chess.Board, uci: Optional[str], line: Optional[list[str]],
                     skip: bool) -> Optional[list[str]]:
    """Tahmini motor oynamadan once dogrular. ``None`` = tahmin gecildi."""
    if skip:
        return None
    if line:
        if len(line) > MAX_LINE:
            raise ValueError(f"Hat tahmini en fazla {MAX_LINE} yarım hamle olabilir.")
        probe = board.copy(stack=False)
        out = []
        for i, item in enumerate(line, start=1):
            if probe.is_game_over(claim_draw=False):
                raise ValueError(f"Tahmin edilen hatta {i}. hamleden önce oyun bitiyor.")
            try:
                move = _legal(probe, item)
            except ValueError as exc:
                raise ValueError(f"{i}. hamle: {exc}") from None
            out.append(move.uci())
            probe.push(move)
        return out
    if uci:
        return [_legal(board, uci).uci()]
    raise ValueError("Bir hamle, bir hat ya da tahmini geçmek gerekiyor.")


def grade(live: dict[str, Any], pending: dict[str, Any], board_before: chess.Board,
          predicted: Optional[list[str]], actual: Optional[chess.Move], lines: Any
          ) -> tuple[dict[str, Any], dict[str, Any]]:
    """Dusmanin hamlesi oynandiktan sonra tahmini notlar.

    Doner: (yanit icin sonuc, ``live_games`` alanlari). Hat tahmininde ilk yarim
    hamle hemen notlanir; hattin tamami oynaninca ``settle_line`` kaydeder.
    """
    meta = {"reason": pending.get("reason"), "ply": pending.get("ply"), "index": pending["index"]}
    records = list(live.get("forecasts") or [])
    fields: dict[str, Any] = {"forecast_pending": None}
    if predicted is None:
        result = {"grade": "skip", "kind": "skip", **meta,
                  "text": "Tahmini geçtin; bu an orana sayılmaz."}
        if actual is not None:
            result["actual"] = actual.uci()
            result["actual_san"] = board_before.san(actual)
        records.append(result)
        fields["forecasts"] = records
        return result, fields
    if actual is None:
        return {"grade": None, **meta, "text": "Düşman hamle yapmadı."}, fields
    first = forecast.score_move(board_before, predicted[0], actual.uci(), lines=lines)
    if len(predicted) == 1:
        result = {**first, "kind": "move", **meta}
        records.append(result)
        fields["forecasts"] = records
        return result, fields
    fields["forecast_line"] = {**meta, "predicted": predicted}
    return {**first, "kind": "line", "line_pending": True, "predicted_line": predicted, **meta}, fields


def settle_line(live: dict[str, Any], moves: list[chess.Move], force: bool = False
                ) -> tuple[Optional[dict[str, Any]], dict[str, Any]]:
    """Acik hat tahmini tamamlandiysa (ya da ``force``) notlayip kaydeder."""
    line = live.get("forecast_line")
    if not line:
        return None, {}
    index, predicted = int(line["index"]), list(line["predicted"])
    actual = [m.uci() for m in moves[index:index + len(predicted)]]
    board = board_at(live, moves, index)
    probe = board.copy()
    for uci in actual:
        probe.push_uci(uci)
    if len(actual) < len(predicted) and not probe.is_game_over(claim_draw=False) and not force:
        return None, {}
    if not actual:
        return None, {"forecast_line": None}
    result = {**forecast.score_line(board, predicted, actual), "kind": "line",
              "reason": line.get("reason"), "ply": line.get("ply"), "index": index}
    return result, {"forecast_line": None, "forecasts": [*(live.get("forecasts") or []), result]}


def adherence(live: dict[str, Any], board_before: chess.Board, move: chess.Move) -> list[dict[str, Any]]:
    """Beyan edilen her plan icin bu hamlenin uyumu (plan yoksa bos liste)."""
    declared = live.get("intent") or {}
    out = []
    for horizon in ("short", "long"):
        item = declared.get(horizon)
        if not item:
            continue
        try:
            record = intent.adherence(board_before, move, item)
        except ValueError:
            continue
        out.append({**record, "index": len(board_before.move_stack), "ply": board_before.ply() + 1})
    return out


def validate_declaration(board: chess.Board, us: chess.Color, short: Optional[dict[str, Any]],
                         long: Optional[dict[str, Any]]) -> None:
    if not short and not long:
        raise ValueError("En az bir plan beyan etmelisin.")
    side = "white" if us == chess.WHITE else "black"
    for horizon, item in (("short", short), ("long", long)):
        if not item:
            continue
        if not isinstance(item, dict) or item.get("horizon") != horizon:
            raise ValueError(f"{'Kısa' if horizon == 'short' else 'Uzun'} vadeli plan seçeneklerden biri olmalı.")
        if item.get("side") != side:
            raise ValueError("Beyan edilen plan senin renginle uyuşmuyor.")
        intent.still_valid(board, us, item)  # bozuk hedef ValueError firlatir


def intent_status(live: dict[str, Any], board: chess.Board) -> dict[str, Any]:
    """Beyan edilen planlarin gecerliligi ve yeni beyanin gerekip gerekmedigi (durtme, engel degil)."""
    us = user_color(live)
    declared = live.get("intent") or {}
    checks: dict[str, Any] = {}
    for horizon in ("short", "long"):
        item = declared.get(horizon)
        if not item:
            checks[horizon] = None
            continue
        try:
            checks[horizon] = intent.still_valid(board, us, item)
        except ValueError as exc:
            checks[horizon] = {"valid": False, "achieved": False, "reason": str(exc)}
    due, reason = False, None
    if live.get("status") == "active" and not board.is_game_over():
        if not declared.get("short") and not declared.get("long"):
            if not openings.book().is_book(board):
                due, reason = True, "Teoriden çıktın. Düşmana karşı kısa ve uzun vadeli planını beyan et."
        else:
            for horizon, label in (("short", "Kısa"), ("long", "Uzun")):
                check = checks.get(horizon)
                if not check:
                    continue
                if check.get("achieved"):
                    due, reason = True, f"{label} vadeli planın tamamlandı: {check.get('reason')} Yeni bir plan beyan et."
                    break
                if check.get("valid") is False:
                    due, reason = True, f"{label} vadeli planın artık geçerli değil: {check.get('reason')} Planını yenile."
                    break
    return {"declared": {"short": declared.get("short"), "long": declared.get("long"),
                         "index": declared.get("index")},
            "check": checks, "due": due, "due_reason": reason}


def truncate(live: dict[str, Any], keep: int) -> dict[str, Any]:
    """Geri almada: geri alinan hamlelere bagli tahmin ve uyum kayitlarini dusurur."""
    fields: dict[str, Any] = {"forecast_pending": None}
    records = [r for r in live.get("forecasts") or [] if int(r.get("index", 0)) < keep]
    if len(records) != len(live.get("forecasts") or []):
        fields["forecasts"] = records
    line = live.get("forecast_line")
    if line and int(line["index"]) >= keep:
        fields["forecast_line"] = None
    marks = [r for r in live.get("adherence") or [] if int(r.get("index", 0)) < keep]
    if len(marks) != len(live.get("adherence") or []):
        fields["adherence"] = marks
    return fields


def summary(live: dict[str, Any], moves_for_matrix: Optional[list[dict[str, Any]]]) -> dict[str, Any]:
    """Gorev sonu: tahmin orani, plan uyumu, bu oyunun teknik matrisi (analiz varsa)."""
    records = list(live.get("forecasts") or [])
    return {
        "forecast": forecast.summary(records),
        "forecasts": records,
        "intent": intent.summary(list(live.get("adherence") or [])),
        "adherence": list(live.get("adherence") or []),
        "matrix": matrix.for_game(moves_for_matrix) if moves_for_matrix else None,
    }

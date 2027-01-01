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

import hashlib
import threading
from typing import Any, Optional

import chess
import chess.engine

from core import forecast, intent, openings
from profiling import matrix

# ---------------------------------------------------------------- karar motoru
#
# Tahmin sorusu ve alarm karari motorun degerlendirmesine dayanir. Oyun motorlari
# sureyle ve birden cok is parcacigiyla arar; ayni konum iki kez farkli sonuc
# verebilir ve soru bazen cikip bazen cikmaz (P27). Kararlar bu yuzden ayri, tek
# is parcacikli bir motorla, her aramadan once temizlenen karma tablosuyla ve
# dugum sinirli aramayla verilir: ayni konum her zaman ayni karari verir.

#: Karar aramasinin dugum siniri (yaklasik derinlik 8, uc satir; yerelde onlarca ms).
DECISION_NODES = 8_000
#: Oyunun ilk tahmin sorusundan sonraki kritik anlarin bu kadari, oyuna ozgu tohumla
#: atlanir: ayni oyun ayni karari verir, ama hangi anin sorulacagi oyundan oyuna degisir.
FORECAST_SKIP_SHARE = 0.2

_decision_pool: Any = None
_decision_lock = threading.Lock()


def _engine_pool() -> Any:
    global _decision_pool
    from core.engine import EnginePool
    with _decision_lock:
        if _decision_pool is None or getattr(_decision_pool, "_closed", False):
            _decision_pool = EnginePool(size=1, threads_per_engine=1, hash_mb=16, name="decision")
        return _decision_pool


class DecisionEngine:
    """``pool.evaluate`` yerine gecen tekrarlanabilir degerlendirme (``should_ask`` ve alarm icin)."""

    def __init__(self, nodes: int = DECISION_NODES) -> None:
        self.nodes = nodes

    def evaluate(self, board: chess.Board, profile: Any = "scan", multipv: Optional[int] = None,
                 root_moves: Any = None) -> Any:
        from core import engine as eng
        prof = profile if isinstance(profile, eng.AnalysisProfile) else eng.get_profile(profile)
        result, count = eng.prepare_eval(board, prof, multipv, None)
        if count == 0:
            return result
        with _engine_pool().acquire() as engine:
            infos = engine.analyse(board, chess.engine.Limit(nodes=self.nodes), multipv=count, game=object())
        return eng.fill_eval(result, infos, prof)


def decider(pool: Any) -> Any:
    """Oyun akisi bir motor havuzu verdiyse kararlar tekrarlanabilir motorla alinir; vermediyse kurallar."""
    return DecisionEngine() if pool is not None else None


def _seeded(live: dict[str, Any], ply: int, what: str) -> float:
    digest = hashlib.sha256(f"{what}:{live.get('id')}:{live.get('created_at')}:{ply}".encode()).hexdigest()
    return int(digest[:8], 16) / 0xFFFFFFFF

MAX_LINE = 4

#: Oyun ici soru sikligi. ``akici``: oyun hic bolunmez (tahmin, alarm ve plan durtmesi yok);
#: ``az``: oyun basina birkac tahmin, plan bir kez hatirlatilir; ``tam``: butun kritik anlar.
PACES = ("akici", "az", "tam")
FEW_MAX_FORECASTS = 2
FEW_MIN_INTERVAL = 8


def pace(live: dict[str, Any]) -> str:
    value = live.get("pace")
    return value if value in PACES else "tam"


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
    if live.get("forecast_line"):
        return None  # acik hat tahmini notlanmadan yeni soru yok: hattin kaydi ezilmesin
    how_often = pace(live)
    asked = len(live.get("forecasts") or [])
    if how_often == "akici" or (how_often == "az" and asked >= FEW_MAX_FORECASTS):
        return None
    last = last_asked_ply(live)
    if how_often == "az" and last is not None and board.ply() - last < 2 * FEW_MIN_INTERVAL:
        return None
    try:
        prompt = forecast.should_ask(board, user_color(live), pool=decider(pool), last_asked_ply=last)
    except ValueError:
        return None
    if prompt is None:
        return None
    # Oyunun ilk kritik ani her zaman sorulur; sonrakilerin bir kismi oyuna ozgu tohumla atlanir
    # (mat haric). Ayni oyun, ayni hamleler: ayni karar; baska oyunda baska anlar sorulur.
    if last is not None and prompt["reason"] != "mate" and _seeded(live, board.ply(), "tahmin") < FORECAST_SKIP_SHARE:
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
    how_often = pace(live)
    declared_any = bool(declared.get("short") or declared.get("long"))
    # "az": yalnizca ilk beyan hatirlatilir; gecersizlesen plan panelde gorunur ama oyuncu durtulmez.
    nudge = how_often == "tam" or (how_often == "az" and not declared_any)
    if nudge and live.get("status") == "active" and not board.is_game_over():
        if not declared_any:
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
    if live.get("alarm"):
        fields["alarm"] = None
    alarms = [r for r in live.get("alarms") or [] if int(r.get("index", 0)) < keep]
    if len(alarms) != len(live.get("alarms") or []):
        fields["alarms"] = alarms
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


# ---------------------------------------------------------------- alarm
#
# Oyuncunun sirasinda konumda motorla dogrulanmis kazandiran bir an varsa (bir ya da
# iki hamlede mat, ya da acik materyal kazandiran tek hamle) durum ``alarm`` tasir.
# Hicbir sey engellenmez; oyuncu oynar, hamlesi ``resolve_alarm`` ile notlanir.
# Alarm seyrek kalir: iki alarm arasinda en az ``min_player_moves_between`` oyuncu
# hamlesi. Ayarlar ``data/campaign/campaign.json`` -> ``alarm``.

ALARM_TEXT = {
    "mate": "Olağan dışı hareket sezildi: düşmanın savunmasında kritik bir açık var. Süre dolmadan değerlendir.",
    "material": "Olağan dışı hareket sezildi: düşman bir kaynağını korumasız bıraktı. Süre dolmadan değerlendir.",
}
ALARM_KIND_TR = {"mate": "Mat fırsatı", "material": "Materyal fırsatı"}
_VALUES = {chess.PAWN: 100, chess.KNIGHT: 300, chess.BISHOP: 300, chess.ROOK: 500, chess.QUEEN: 900}


def _alarm_config() -> dict[str, Any]:
    from training import campaign
    return campaign.config()["alarm"]


def _material(board: chess.Board, color: chess.Color) -> int:
    """Hamleyi yapan acisindan materyal farki (cp)."""
    own = sum(len(board.pieces(p, color)) * v for p, v in _VALUES.items())
    other = sum(len(board.pieces(p, not color)) * v for p, v in _VALUES.items())
    return own - other


def alarm_due(live: dict[str, Any], board: chess.Board) -> bool:
    """Alarm aranabilir mi: gorev kipi, oyuncunun sirasi, bekleyen soru/alarm yok, araliga uyuyor."""
    if not is_mission(live) or live.get("status") != "active" or live.get("alarm") or pace(live) == "akici":
        return False
    if live.get("forecast_pending") or board.turn != user_color(live) or board.is_game_over():
        return False
    history = live.get("alarms") or []
    if history:
        since = (len(board.move_stack) - int(history[-1]["index"])) // 2
        if since < int(_alarm_config()["min_player_moves_between"]):
            return False
    return True


def detect_alarm(live: dict[str, Any], board: chess.Board, pool: Any, now_ms: int) -> Optional[dict[str, Any]]:
    """Konumu motorla tarar; kazandiran an varsa alarm kaydi (cozum gizli alanlarda)."""
    if not alarm_due(live, board):
        return None
    cfg = _alarm_config()
    evaluation = (decider(pool) or pool).evaluate(board, "scan", multipv=int(cfg["multipv"]))
    best = evaluation.best
    if best is None or best.move is None:
        return None
    us = board.turn
    detail, solutions = None, []
    for line in evaluation.lines:
        if line.move is not None and line.mate is not None and (line.mate > 0) == (us == chess.WHITE) \
                and abs(line.mate) <= 2:
            solutions.append(line.move.uci())
            detail = detail or f"mate{abs(line.mate)}"
    if detail is None:
        if evaluation.gap() < float(cfg["only_move_gap_wp"]):
            return None
        probe = board.copy()
        for move in best.pv[: int(cfg["pv_plies"])]:
            if not probe.is_legal(move):
                break
            probe.push(move)
        after = _material(probe, us)
        now = _material(board, us)
        # Dusmanin az onceki alisini geri almak alarm degildir: taban, son hamleden onceki konum.
        before = now
        if board.move_stack:
            previous = board.copy()
            previous.pop()
            before = _material(previous, us)
        if after - max(now, before) < int(cfg["material_gain"]):
            return None
        detail, solutions = "material", [best.move.uci()]
    kind = "material" if detail == "material" else "mate"
    return {
        "kind": kind, "detail": detail, "text": ALARM_TEXT[kind], "kind_tr": ALARM_KIND_TR[kind],
        "raised_at": now_ms, "deadline_ms": int(cfg["deadline_ms"][detail]),
        "index": len(board.move_stack), "ply": board.ply(),
        "solutions": solutions, "best_san": board.san(best.move), "line_san": best.pv_san(board, 4),
    }


def public_alarm(alarm: Optional[dict[str, Any]], now_ms: int) -> Optional[dict[str, Any]]:
    """Durumda gosterilen alarm: cozum yok, kalan sure sunucu saatine gore."""
    if not alarm:
        return None
    left = int(alarm["raised_at"]) + int(alarm["deadline_ms"]) - now_ms
    return {"kind": alarm["kind"], "kind_tr": alarm["kind_tr"], "text": alarm["text"],
            "deadline_ms": alarm["deadline_ms"], "raised_at": alarm["raised_at"],
            "remaining_ms": max(0, left), "expired": left <= 0, "server_time": now_ms}


def resolve_alarm(alarm: dict[str, Any], move: chess.Move, now_ms: int, hinted: bool) -> dict[str, Any]:
    """Oyuncunun alarm anindaki hamlesi: buldu mu, zamaninda mi, neydi."""
    from training import campaign
    elapsed = max(0, now_ms - int(alarm["raised_at"]))
    solved = move.uci() in alarm["solutions"]
    in_time = elapsed <= int(alarm["deadline_ms"])
    delta = 0 if (hinted and solved) else campaign.alarm_intel(alarm["detail"], solved, in_time, elapsed)
    if alarm["kind"] == "mate":
        depth = alarm["detail"][-1]
        what = f"{alarm['best_san']} ile {depth} hamlede mat vardı"
    else:
        what = f"{alarm['best_san']} açık materyal kazandırıyordu ({' '.join(alarm['line_san'])})"
    if solved and in_time:
        verdict = "Buldun, zamanında."
    elif solved:
        verdict = "Buldun ama süre dolmuştu."
    else:
        verdict = "Kaçırdın."
    return {"kind": alarm["kind"], "kind_tr": alarm["kind_tr"], "detail": alarm["detail"], "solved": solved,
            "in_time": in_time, "elapsed_ms": elapsed, "deadline_ms": alarm["deadline_ms"], "hinted": hinted,
            "solution_san": alarm["best_san"], "line_san": alarm["line_san"],
            "explanation": f"{verdict} {what}.", "intel_delta": delta, "index": alarm["index"]}

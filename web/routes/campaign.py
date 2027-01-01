"""Sefer uclari: harita durumu, gorev baslatma, satin alma, gorev sonucu.

Model ve kurallar ``training.campaign``; oyunun kendisi ``web.routes.play``
(gorev kipi, dusman tarzi, eksik tasli baslangic).
"""

from __future__ import annotations

import threading
from typing import Any, Optional

import chess
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from training import campaign
from web.deps import db, player_id
from web.routes import play

router = APIRouter(prefix="/api/campaign", tags=["campaign"])


class StartRequest(BaseModel):
    """``restore``: gorev baslamadan eksik taslarindan birini (en degerlisini) puanla geri al."""
    restore: bool = False
    pace: str = Field(default="tam", pattern="^(akici|az|tam)$")


class PurchaseRequest(BaseModel):
    item: str = Field(pattern="^(hint|plan|time)$")
    live_id: int


_start_locks: dict[int, threading.Lock] = {}
_start_guard = threading.Lock()


def _start_lock(pid: int) -> threading.Lock:
    with _start_guard:
        return _start_locks.setdefault(pid, threading.Lock())


def _active(pid: int) -> list[dict[str, Any]]:
    rows = db().query("SELECT id, campaign_mission, updated_at FROM live_games WHERE player_id = ? "
                      "AND status = 'active' AND campaign_mission IS NOT NULL ORDER BY updated_at DESC", (pid,))
    return [{"live_id": int(r["id"]), "mission": r["campaign_mission"]} for r in rows]


def _campaign_live(pid: int, live_id: int) -> dict[str, Any]:
    live = play._get_live(pid, live_id)
    if not live.get("campaign_mission"):
        raise HTTPException(400, "Bu oyun bir sefer görevi değil.")
    return live


@router.get("")
def get_state(pid: int = Depends(player_id)) -> dict[str, Any]:
    return campaign.state(db(), pid, _active(pid))


@router.get("/ledger")
def get_ledger(pid: int = Depends(player_id), limit: int = 100) -> dict[str, Any]:
    return {"balance": campaign.balance(db(), pid), "ledger": campaign.ledger(db(), pid, max(1, min(limit, 500)))}


@router.post("/missions/{key}/start")
def start_mission(key: str, payload: Optional[StartRequest] = None, pid: int = Depends(player_id)) -> dict[str, Any]:
    # "Suren oyun var mi" denetimi ile oyunun acilmasi ayni kilitte: cift tiklama iki oyun acip
    # iki kez puan dusurmesin.
    with _start_lock(pid):
        return _start_mission(key, payload, pid)


def _start_mission(key: str, payload: Optional[StartRequest], pid: int) -> dict[str, Any]:
    database = db()
    payload = payload or StartRequest()
    m = campaign.mission(key)
    if m is None:
        raise HTTPException(404, "Böyle bir sefer görevi yok.")
    campaign.sync(database, pid)
    _, mission_status, _ = campaign.statuses(campaign.progress(database, pid))
    if mission_status[key] == "locked":
        raise HTTPException(409, "Bu görev henüz açılmadı.")
    for item in _active(pid):
        if item["mission"] == key:
            # Yarim kalan gorev surer; ikinci bir oyun acilmaz.
            return {**play._state(database.get_live_game(item["live_id"], pid)), "resumed": True}

    fen, removed = m["start_fen"], m["handicap"]["removed"]
    charge = None
    if payload.restore:
        if m["handicap"]["side"] != "user":
            raise HTTPException(400, "Bu görevde senin eksik taşın yok; geri alınacak taş bulunmuyor.")
        position, back = campaign.restored_position(removed)
        cost = campaign.price("restore", back["piece"])
        try:
            charge = campaign.post(database, pid, -cost, f"Eksik taş geri alındı: {campaign.PIECE_TR[back['piece']]} "
                                   f"({back['square']})", "restore", mission_key=key, purchase=True)
        except campaign.InsufficientPoints as exc:
            raise HTTPException(402, str(exc))
        fen = position["fen"]
        removed = position["removed"]

    progress = campaign.progress(database, pid).get(key) or {}
    tc = m["time_control"]
    request = play.NewGameRequest(
        color=m["user_color"], elo=campaign.effective_elo(m, int(progress.get("losses") or 0)),
        movetime_ms=int(campaign.config()["strength"]["movetime_ms"]), mode="mission",
        base_sec=tc["base_sec"], inc_sec=tc["inc_sec"], adversary=m["adversary"],
        start_fen=None if fen == chess.STARTING_FEN else fen,
        assisted=True, pace=payload.pace,
    )
    try:
        state = play.new_game(request, pid)
    except Exception:
        if charge:
            campaign.post(database, pid, -charge["delta"], "Görev açılamadı: geri alma ücreti iade edildi",
                          "refund", mission_key=key)
        raise
    live_id = int(state["live_id"])
    database.update_live_game(live_id, campaign_mission=key)
    if charge:
        database.execute("UPDATE campaign_ledger SET live_id = ? WHERE id = ?", (live_id, charge["id"]))
    out = play._state(database.get_live_game(live_id, pid),
                      {k: state[k] for k in ("engine_move", "engine_source", "engine_style") if k in state})
    out["mission_start"] = {"key": key, "removed": removed, "restored": bool(charge)}
    return out


@router.get("/missions/{key}/case")
def mission_case(key: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Gorev brifingi: bu gorevin dusmani hakkinda bir vaka (istege bagli; gorevi engellemez).

    Ayni gorev icin hep ayni soru gelir ve bir kez cevaplanir; veri soru uretemiyorsa ``case: null``.
    """
    from web.routes import cases as cases_route

    m = campaign.mission(key)
    if m is None:
        raise HTTPException(404, "Böyle bir sefer görevi yok.")
    question = cases_route.issue(db(), pid, seed=f"briefing:{key}", pool=[m["adversary"]],
                                 difficulty=min(3, max(1, (int(m["difficulty"]) + 1) // 2)),
                                 origin="briefing", mission_key=key, refresh_unshown=True)
    return {"mission": key, "adversary": m["adversary"], "case": question,
            "answered": bool(question and question["answered"])}


@router.post("/purchase")
def purchase(payload: PurchaseRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Gorev icinde puanla: ipucu, harekat plani ya da ek sure.

    Denetim, odeme ve etki oyunun kilidi altindadir: es zamanli istekler siniri asamaz,
    ayni hamlenin ipucu iki kez odetilmez.
    """
    _campaign_live(pid, payload.live_id)
    with play._lock(payload.live_id):
        return _purchase(payload, pid)


def _purchase(payload: PurchaseRequest, pid: int) -> dict[str, Any]:
    database = db()
    live = play.settle_flag(database, _campaign_live(pid, payload.live_id))
    if live.get("status") != "active":
        raise HTTPException(400, "Oyun bitti; satın alma yapılamaz.")
    cost = campaign.price(payload.item)
    key = live["campaign_mission"]
    if payload.item in ("hint", "plan"):
        board, _ = play._board(live)
        if payload.item == "hint":
            if live.get("forecast_pending"):
                raise HTTPException(409, "Önce düşmanın hamlesini tahmin et ya da tahmini geç.")
            if board.turn != campaign_color(live):
                raise HTTPException(400, "İpucu yalnızca senin sıranda alınır.")
        label = "İpucu" if payload.item == "hint" else "Harekât planı"
        ticket = f"{payload.item}:{board.ply() + 1}"
        if ticket in live["bought"]:
            # Bu konumda zaten alindi (sayfa yenilendi): ayni bilgi yeniden odetilmez.
            effect = (play.hint_payload(database, live, pid) if payload.item == "hint"
                      else play.plan_payload(database, live, pid))
            return {"item": payload.item, "balance": campaign.balance(database, pid), "ledger": None, "effect": effect}
        try:
            row = campaign.post(database, pid, -cost, label, payload.item, mission_key=key,
                                live_id=payload.live_id, purchase=True)
        except campaign.InsufficientPoints as exc:
            raise HTTPException(402, str(exc))
        try:
            effect = (play.hint_payload(database, live, pid) if payload.item == "hint"
                      else play.plan_payload(database, live, pid))
        except Exception:
            campaign.post(database, pid, cost, f"{label} üretilemedi: iade", "refund", mission_key=key,
                          live_id=payload.live_id)
            raise
        database.update_live_game(payload.live_id, bought=[*live["bought"], ticket])
        return {"item": payload.item, "balance": row["balance"], "ledger": row, "effect": effect}

    # Ek sure
    if not play._timed(live):
        raise HTTPException(400, "Bu oyunda saat yok; ek süre alınamaz.")
    economy = campaign.config()["economy"]
    if campaign.time_purchases(database, pid, payload.live_id) >= int(economy["max_time_purchases"]):
        raise HTTPException(409, f"Bu görevde en fazla {economy['max_time_purchases']} kez ek süre alınır.")
    seconds = int(economy["extra_time_sec"])
    try:
        row = campaign.post(database, pid, -cost, f"Ek süre: +{seconds} sn", "time", mission_key=key,
                            live_id=payload.live_id, purchase=True)
    except campaign.InsufficientPoints as exc:
        raise HTTPException(402, str(exc))
    user_key = "white_ms" if live["user_color"] == "white" else "black_ms"
    database.update_live_game(payload.live_id, **{user_key: int(live[user_key]) + seconds * 1000})
    state = play._state(database.get_live_game(payload.live_id, pid))
    return {"item": "time", "balance": row["balance"], "ledger": row, "effect": {"seconds": seconds}, "state": state}


def campaign_color(live: dict[str, Any]) -> chess.Color:
    return chess.WHITE if live["user_color"] == "white" else chess.BLACK


@router.get("/missions/{key}")
def mission_detail(key: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Tek gorev: brifing, olay dosyasi (kurgu), istihbarat notu (kaynakli), son degerlendirme."""
    detail = campaign.mission_detail(db(), pid, key)
    if detail is None:
        raise HTTPException(404, "Böyle bir sefer görevi yok.")
    return detail


@router.get("/result/{live_id}")
def mission_result(live_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Gorev sonucu: resmi sonuc, puan hareketleri, acilan gorev ve bolumler, degerlendirme, gorev ozeti."""
    database = db()
    _campaign_live(pid, live_id)
    campaign.sync(database, pid)
    live = database.get_live_game(live_id, pid)  # anahtar tasinmis olabilir
    result = campaign.result_row(database, live_id)
    if result is None:
        raise HTTPException(409, "Görev henüz bitmedi.")
    m = campaign.mission(live["campaign_mission"])
    if m is not None and live.get("game_id"):
        # Oyun sonradan analiz edildiyse degerlendirme tahtadaki teknikleri de anar.
        result["debrief"] = campaign.debrief(database, live, m, result["outcome"])
    state = play._state(database.get_live_game(live_id, pid))
    return {
        "mission": m and {k: v for k, v in m.items() if k != "start_fen"},
        "result": result,
        "points": campaign.ledger(database, pid, live_id=live_id),
        "balance": campaign.balance(database, pid),
        "summary": (state.get("mission") or {}).get("summary"),
        "can_continue": state.get("can_continue"),
    }

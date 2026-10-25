"""Profil (analist dosyasi), teshis, ilerleme gecmisi."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from core.skills import CTI_DIMENSIONS, DIMENSIONS
from profiling import diagnose as diagnose_mod
from profiling.metrics import filter_key
from web.deps import db, player_id

router = APIRouter(prefix="/api/profile", tags=["profile"])

_COLOR = "^(white|black)$"
_SPEED = "^(ultrabullet|bullet|blitz|rapid|classical|correspondence|untimed)$"


@router.get("")
def get_profile(
    pid: int = Depends(player_id),
    window: Optional[int] = Query(default=None, ge=1, le=1000),
    speed: Optional[str] = Query(default=None, pattern=_SPEED),
    color: Optional[str] = Query(default=None, pattern=_COLOR),
) -> dict[str, Any]:
    snapshot, diagnosis = diagnose_mod.full_report(db(), pid, window=window, speed=speed, color=color)
    return {"profile": snapshot.to_dict(), "diagnosis": diagnosis.to_dict()}


@router.post("/snapshot")
def save_snapshot(
    pid: int = Depends(player_id),
    window: Optional[int] = Query(default=None, ge=1, le=1000),
    speed: Optional[str] = Query(default=None, pattern=_SPEED),
    color: Optional[str] = Query(default=None, pattern=_COLOR),
) -> dict[str, Any]:
    snapshot, diagnosis = diagnose_mod.full_report(db(), pid, window=window, speed=speed,
                                                    color=color, save=True)
    if snapshot.games == 0:
        raise HTTPException(400, "Kaydedilecek profil yok: önce oyun gerekli.")
    return {"profile": snapshot.to_dict(), "diagnosis": diagnosis.to_dict(),
            "saved_at": snapshot.saved_at}


@router.get("/history")
def history(
    pid: int = Depends(player_id),
    layer: str = Query(default="chess", pattern="^(chess|cti|overall)$"),
    window: Optional[int] = None,
    speed: Optional[str] = None,
    color: Optional[str] = None,
) -> dict[str, Any]:
    rows = db().snapshot_history(pid, layer=layer, filter_key=filter_key(window, speed, color))
    series: dict[str, list[dict[str, Any]]] = {}
    for row in reversed(rows):
        series.setdefault(row["dimension"], []).append({
            "at": row["created_at"],
            "score": round(row["score"], 1) if row["score"] is not None else None,
            "games": row["games"],
        })
    return {"layer": layer, "series": series}


@router.get("/dimension/{key}")
def dimension(key: str, pid: int = Depends(player_id),
              window: Optional[int] = None) -> dict[str, Any]:
    if key not in DIMENSIONS and key not in CTI_DIMENSIONS:
        raise HTTPException(404, "Boyut bulunamadı.")
    snapshot, diagnosis = diagnose_mod.full_report(db(), pid, window=window)
    layer = "chess" if key in DIMENSIONS else "cti"
    metric = (snapshot.chess if layer == "chess" else snapshot.cti).get(key)
    finding = next((f for f in diagnosis.findings if f.dimension == key), None)
    rows = db().snapshot_history(pid, layer=layer)
    trend = [{"at": r["created_at"], "score": r["score"], "games": r["games"]}
             for r in reversed(rows) if r["dimension"] == key]
    return {"key": key, "layer": layer, "metric": metric.to_dict() if metric else None,
            "finding": finding.to_dict() if finding else None, "history": trend}


@router.get("/calendar")
def calendar(pid: int = Depends(player_id), days: int = Query(default=30, ge=7, le=365)) -> dict[str, Any]:
    return db().review_stats(pid, days=days)

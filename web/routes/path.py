"""Egitim patikasi: mufredat, ders ve ilerleme."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from training import path as path_mod
from web.deps import db, player_id

router = APIRouter(prefix="/api/path", tags=["path"])


class StepRequest(BaseModel):
    step: str = Field(pattern="^(learn|recall|apply|plan)$")
    mistakes: Optional[int] = Field(default=None, ge=0, le=99)


@router.get("")
def overview(pid: int = Depends(player_id)) -> dict[str, Any]:
    return path_mod.with_progress(db().path_progress(pid))


@router.get("/{key}")
def lesson(key: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    item = path_mod.lesson(key)
    if item is None:
        raise HTTPException(404, "Ders bulunamadı.")
    return {**item, "progress": db().path_progress(pid).get(key, {})}


@router.post("/{key}/progress")
def progress(key: str, payload: StepRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    if path_mod.lesson(key) is None:
        raise HTTPException(404, "Ders bulunamadı.")
    row = db().set_path_step(pid, key, payload.step, payload.mistakes)
    return {"progress": row, "overview": path_mod.with_progress(db().path_progress(pid))["totals"]}

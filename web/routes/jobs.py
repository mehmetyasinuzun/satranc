"""Iceri aktarma ve genel arka plan isleri."""

from __future__ import annotations

from typing import Any, Optional

import chess
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ingest import pipeline, sources
from web.deps import db, player_id

router = APIRouter(prefix="/api", tags=["jobs"])


class ImportRequest(BaseModel):
    username: str = Field(default="", max_length=30)
    max_games: int = Field(default=20, ge=1, le=200)
    speeds: list[str] = Field(default_factory=list)
    rated_only: bool = False
    color: Optional[str] = Field(default=None, pattern="^(white|black)$")
    profile: str = Field(default="scan", pattern="^(scan|standard|deep)$")


class PgnImportRequest(BaseModel):
    pgn: str = Field(max_length=20_000_000)
    username: str = Field(default="", max_length=80)
    color: Optional[str] = Field(default=None, pattern="^(white|black)$")
    profile: str = Field(default="scan", pattern="^(scan|standard|deep)$")


def _start(pid: int, source: str, title: str, fetch, profile: str,
           default_color: Optional[chess.Color] = None, max_new: Optional[int] = None,
           network: bool = False) -> dict[str, Any]:
    manager = pipeline.job_manager()
    job = manager.create(pid, "import", title, source=source, network=network)
    manager.run(job, pipeline.import_work(db(), fetch, profile=profile, default_color=default_color,
                                          max_new=max_new), serial_key="import")
    return job.to_dict()


@router.post("/import/lichess")
def import_lichess(req: ImportRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    username = req.username.strip() or (db().get_player(pid)["lichess_username"] or "")
    if not username:
        raise HTTPException(400, "Lichess kullanıcı adı gerekli.")
    sources.validate_username(username, "Lichess")
    db().update_player(pid, lichess_username=username)
    return _start(pid, "lichess", f"Lichess · {username}",
                  lambda: sources.fetch_lichess(username, max_games=req.max_games,
                                                speeds=req.speeds or None, rated_only=req.rated_only,
                                                color=req.color),
                  req.profile, max_new=req.max_games, network=True)


@router.post("/import/chesscom")
def import_chesscom(req: ImportRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    username = req.username.strip() or (db().get_player(pid)["chesscom_username"] or "")
    if not username:
        raise HTTPException(400, "Chess.com kullanıcı adı gerekli.")
    sources.validate_username(username, "Chess.com")
    db().update_player(pid, chesscom_username=username)
    return _start(pid, "chesscom", f"Chess.com · {username}",
                  lambda: sources.fetch_chesscom(username, max_games=req.max_games,
                                                 speeds=req.speeds or None, rated_only=req.rated_only,
                                                 color=req.color),
                  req.profile, max_new=req.max_games, network=True)


@router.post("/import/pgn")
def import_pgn(req: PgnImportRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    if not req.pgn.strip():
        raise HTTPException(400, "PGN metni boş.")
    color = {"white": chess.WHITE, "black": chess.BLACK}.get(req.color or "")
    return _start(pid, "pgn", "PGN dosyası",
                  lambda: sources.fetch_pgn_text(req.pgn, username=req.username or None),
                  req.profile, default_color=color)


@router.get("/jobs")
def list_jobs(pid: int = Depends(player_id)) -> dict[str, Any]:
    return {"jobs": [j.to_dict() for j in pipeline.job_manager().list_jobs(pid)]}


@router.get("/jobs/{job_id}")
def get_job(job_id: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    job = pipeline.job_manager().get(job_id)
    if job is None or job.player_id != pid:
        raise HTTPException(404, "İşlem bulunamadı.")
    return job.to_dict()


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    job = pipeline.job_manager().get(job_id)
    if job is None or job.player_id != pid:
        raise HTTPException(404, "İşlem bulunamadı.")
    job.cancel()
    return job.to_dict()

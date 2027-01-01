"""Uygulama durumu, sozlukler ve oyuncu profilleri."""

from __future__ import annotations

import os
from typing import Any, Optional

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, Field

from core import config, engine, openings, timecontrol
from core.annotate import CLASS_META, T as THRESHOLDS
from core.skills import CTI_DIMENSIONS, DIMENSIONS, REMEDIES
from core.tactics import MOTIFS
from ingest import pipeline
from web.deps import db, resolve_player

router = APIRouter(prefix="/api", tags=["meta"])


def utcnow_minute() -> str:
    from profiling.db import utcnow
    return utcnow()[:16]

VERSION = "1.0.0"
DEMO_PGN = os.path.join(config.ROOT, "data", "demo", "demo_games.pgn")


class ProfileCreate(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    rating_estimate: Optional[int] = Field(default=None, ge=400, le=3000)
    lichess_username: Optional[str] = None
    chesscom_username: Optional[str] = None


class ProfileUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=40)
    rating_estimate: Optional[int] = Field(default=None, ge=400, le=3000)
    lichess_username: Optional[str] = None
    chesscom_username: Optional[str] = None
    settings: Optional[dict[str, Any]] = None


def _engine_status() -> dict[str, Any]:
    try:
        path = engine.find_engine()
    except RuntimeError as exc:
        return {"available": False, "error": str(exc)}
    return {
        "available": True,
        "path": path,
        "lanes": {lane: engine.pool(lane).stats for lane in ("batch", "interactive")},
    }


@router.get("/state")
def state(x_profile_id: Optional[str] = Header(default=None),
          profile: Optional[str] = Query(default=None)) -> dict[str, Any]:
    database = db()
    pid = resolve_player(database, x_profile_id, profile)
    players = database.list_players()
    current = next((p for p in players if p["id"] == pid), None)
    counts: dict[str, Any] = {}
    active: list[dict[str, Any]] = []
    if pid is not None:
        counts = {
            "games": database.count_games(pid),
            "puzzles": database.count_puzzles(pid),
            "repertoires": len(database.list_repertoires(pid)),
            "drill_due": database.count_due_drill(pid),
            "puzzle_streak": database.streak(pid, "puzzle"),
            "today": {"puzzle": database.reviews_today(pid, "puzzle"),
                      "drill": database.reviews_today(pid, "drill")},
        }
        active = database.active_live_games(pid)
        player_row = next((p for p in players if p["id"] == pid), None)
        if not player_row or not player_row.get("last_active") or \
                str(player_row["last_active"])[:16] != utcnow_minute():
            database.touch_player(pid)
    jobs = [j.to_dict() for j in pipeline.job_manager().list_jobs(pid) if j.active] if pid else []
    return {
        "version": VERSION,
        "player": current,
        "players": players,
        "needs_onboarding": not any(not p["is_demo"] for p in players),
        "counts": counts,
        "engine": _engine_status(),
        "book_size": openings.book().size,
        "active_games": active,
        "jobs": jobs,
        "network": any(j.get("network") for j in jobs),
    }


@router.get("/meta")
def meta() -> dict[str, Any]:
    return {
        "dimensions": {k: {"name": d.name, "short": d.short, "description": d.description,
                           "remedy": d.remedy, "remedy_label": REMEDIES.get(d.remedy)}
                       for k, d in DIMENSIONS.items()},
        "cti_dimensions": {k: {"name": d.name, "short": d.short, "description": d.description,
                               "measure": d.measure, "analyst_note": d.analyst_note}
                           for k, d in CTI_DIMENSIONS.items()},
        "classes": {cls.value: {"symbol": m[0], "label": m[1], "error": m[2]}
                    for cls, m in CLASS_META.items()},
        "thresholds": THRESHOLDS,
        "motifs": {k: {"label": s.label, "tactical": s.tactical} for k, s in MOTIFS.items()},
        "speeds": timecontrol.SPEEDS,
        "strengths": [{"key": s.key, "elo": s.elo, "label": s.label} for s in engine.STRENGTHS],
        "profiles": {k: {"label": p.label, "depth": p.depth, "multipv": p.multipv,
                         "ms_per_ply": p.ms_per_ply} for k, p in engine.PROFILES.items()},
        "time_controls": [
            {"key": "none", "label": "Süresiz", "base": None, "inc": 0},
            {"key": "3+2", "label": "3+2 yıldırım", "base": 180, "inc": 2},
            {"key": "5+3", "label": "5+3 yıldırım", "base": 300, "inc": 3},
            {"key": "10+5", "label": "10+5 hızlı", "base": 600, "inc": 5},
            {"key": "15+10", "label": "15+10 hızlı", "base": 900, "inc": 10},
            {"key": "30+0", "label": "30+0 klasik", "base": 1800, "inc": 0},
        ],
    }


@router.get("/profiles")
def list_profiles() -> dict[str, Any]:
    return {"profiles": db().list_players()}


@router.post("/profiles")
def create_profile(payload: ProfileCreate) -> dict[str, Any]:
    try:
        pid = db().create_player(payload.name, rating_estimate=payload.rating_estimate,
                                 lichess_username=payload.lichess_username,
                                 chesscom_username=payload.chesscom_username)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {"profile": dict(db().get_player(pid))}


@router.patch("/profiles/{profile_id}")
def update_profile(profile_id: int, payload: ProfileUpdate) -> dict[str, Any]:
    database = db()
    if database.get_player(profile_id) is None:
        raise HTTPException(404, "Profil bulunamadı.")
    fields = payload.model_dump(exclude_none=True)
    if "settings" in fields:
        current = database._player_dict(database.get_player(profile_id))["settings"]
        current.update(fields["settings"])
        fields["settings"] = current
    try:
        database.update_player(profile_id, **fields)
    except Exception as exc:  # noqa: BLE001 - benzersiz ad cakismasi
        raise HTTPException(400, f"Profil güncellenemedi: {exc}")
    return {"profile": database._player_dict(database.get_player(profile_id))}


@router.delete("/profiles/{profile_id}")
def delete_profile(profile_id: int) -> dict[str, Any]:
    database = db()
    if database.get_player(profile_id) is None:
        raise HTTPException(404, "Profil bulunamadı.")
    database.delete_player(profile_id)
    return {"ok": True}


@router.post("/profiles/demo/reset")
def reset_demo() -> dict[str, Any]:
    """Demo profilini ornek oyunlardan yeniden kurar (arka plan isi)."""
    database = db()
    existing = next((p for p in database.list_players() if p["is_demo"]), None)
    # Once yenisi kurulur: ad baska bir profildeyse eskisi silinmis ve yerine bir sey gelmemis olmasin.
    taken = {str(p["name"]).casefold() for p in database.list_players()}
    temporary = next(n for n in (f"Demo {i}" for i in range(2, 1000)) if n.casefold() not in taken) \
        if "demo" in taken else "Demo"
    demo_id = database.create_player(temporary, rating_estimate=1320, is_demo=True)
    if existing is not None:
        database.delete_player(int(existing["id"]))
        if str(existing["name"]).casefold() == "demo":
            database.update_player(demo_id, name="Demo")
    if not os.path.isfile(DEMO_PGN):
        return {"profile_id": demo_id, "job": None, "message": "Örnek oyun dosyası yok."}
    with open(DEMO_PGN, encoding="utf-8") as handle:
        text = handle.read()

    from ingest.sources import fetch_pgn_text

    manager = pipeline.job_manager()
    job = manager.create(demo_id, "import", "Demo verisi kuruluyor", source="demo")
    manager.run(job, pipeline.import_work(database, lambda: fetch_pgn_text(text, username="Demo"),
                                          profile="scan"), serial_key="import")
    return {"profile_id": demo_id, "job": job.to_dict()}

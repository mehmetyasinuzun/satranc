from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import Response

from profiling import diagnose
from profiling.db import SCHEMA_VERSION, utcnow
from web.deps import db

router = APIRouter(prefix="/api/backup", tags=["backup"])

MAX_BACKUP_BYTES = 512 * 1024 * 1024


@router.get("/info")
def backup_info() -> dict[str, Any]:
    database = db()
    return {"last_backup": database.get_meta("last_backup"), "schema_version": SCHEMA_VERSION}


@router.get("")
def download_backup() -> Response:
    database = db()
    data = database.snapshot()
    stamp = utcnow()
    database.set_meta("last_backup", stamp)
    name = f"satranc-yedek-{stamp[:10].replace('-', '')}.sqlite"
    return Response(content=data, media_type="application/vnd.sqlite3",
                    headers={"Content-Disposition": f'attachment; filename="{name}"',
                             "Cache-Control": "no-store"})


@router.post("/restore")
async def restore_backup(request: Request) -> dict[str, Any]:
    data = await request.body()
    if len(data) > MAX_BACKUP_BYTES:
        raise ValueError("Yedek dosyası çok büyük.")
    result = db().restore(data)
    diagnose._CACHE.clear()
    return {"ok": True, **result}

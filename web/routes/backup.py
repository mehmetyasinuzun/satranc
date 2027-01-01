from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import PlainTextResponse, Response

from ingest import pipeline
from profiling import diagnose
from profiling.db import SCHEMA_VERSION, SQLITE_HEADER, utcnow
from web.deps import db, player_id

router = APIRouter(prefix="/api/backup", tags=["backup"])

MAX_BACKUP_BYTES = 512 * 1024 * 1024


def _open_image(data: bytes) -> sqlite3.Connection:
    """Yedek baytlarini salt okunur bir bellek veritabanina acar (geri yuklemeyle ayni denetimler)."""
    if len(data) < 100 or data[:16] != SQLITE_HEADER:
        raise ValueError("Bu dosya bir SQLite yedeği değil.")
    image = bytearray(data)
    if image[18:20] == b"\x02\x02":      # WAL kipindeki dosya bellekte acilsin
        image[18:20] = b"\x01\x01"
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    try:
        conn.deserialize(bytes(image))
        if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("Yedek dosyası bozuk.")
    except sqlite3.DatabaseError as exc:
        conn.close()
        raise ValueError(f"Yedek okunamadı: {exc}") from exc
    return conn


def _summary(conn: sqlite3.Connection) -> dict[str, Any]:
    """Bir veritabaninda kimler var, kac oyun, sefer ne durumda (geri yukleme onizlemesi icin)."""
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not {"meta", "players", "games", "puzzles", "repertoires"} <= tables:
        raise ValueError("Bu dosya bu uygulamanın yedeği değil.")
    meta = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM meta")}
    version = int(meta.get("schema_version") or 0)
    columns = {r[1] for r in conn.execute("PRAGMA table_info(players)")}
    demo = "is_demo" if "is_demo" in columns else "0"
    profiles = []
    for p in conn.execute(f"SELECT id, name, {demo} AS is_demo FROM players ORDER BY id"):
        games = conn.execute("SELECT COUNT(*), MAX(COALESCE(played_at, analyzed_at)) FROM games WHERE player_id = ?",
                             (p["id"],)).fetchone()
        won = balance = 0
        if "campaign_progress" in tables:
            won = conn.execute("SELECT COUNT(*) FROM campaign_progress WHERE player_id = ? AND wins > 0",
                               (p["id"],)).fetchone()[0]
        if "campaign_ledger" in tables:
            row = conn.execute("SELECT balance FROM campaign_ledger WHERE player_id = ? ORDER BY id DESC LIMIT 1",
                               (p["id"],)).fetchone()
            balance = row[0] if row else 0
        puzzles = conn.execute("SELECT COUNT(*) FROM puzzles WHERE player_id = ?", (p["id"],)).fetchone()[0]
        profiles.append({"name": p["name"], "is_demo": bool(p["is_demo"]), "games": games[0], "last_game": games[1],
                         "puzzles": puzzles, "missions_won": won, "balance": balance})
    return {
        "schema_version": version,
        "compatible": version <= SCHEMA_VERSION,
        "saved_at": meta.get("last_backup"),
        "profiles": profiles,
        "games": sum(p["games"] for p in profiles),
    }


@router.get("/info")
def backup_info() -> dict[str, Any]:
    database = db()
    return {"last_backup": database.get_meta("last_backup"), "schema_version": SCHEMA_VERSION}


@router.get("/summary")
def current_summary() -> dict[str, Any]:
    """Su anki verinin ozeti (geri yukleme onizlemesinde 'yerine gececek olan')."""
    conn = _open_image(db().snapshot())
    try:
        return _summary(conn)
    finally:
        conn.close()


@router.post("/preview")
async def preview_backup(request: Request) -> dict[str, Any]:
    """Yuklenmek istenen yedegin icerigi; hicbir sey degistirmez."""
    data = await request.body()
    if len(data) > MAX_BACKUP_BYTES:
        raise ValueError("Yedek dosyası çok büyük.")
    conn = _open_image(data)
    try:
        return {"size": len(data), **_summary(conn)}
    finally:
        conn.close()


@router.get("")
def download_backup(safety: bool = False) -> Response:
    """Tum verinin SQLite kopyasi. ``safety``: geri yukleme oncesi guvenlik kopyasi (son yedek tarihi degismez)."""
    database = db()
    stamp = utcnow()
    if not safety:
        # Tarih once yazilir: dosya kendi alinma tarihini tasir (onizlemede gorunur).
        database.set_meta("last_backup", stamp)
    data = database.snapshot()
    name = f"satranc-yedek-{stamp[:10].replace('-', '')}.sqlite"
    return Response(content=data, media_type="application/vnd.sqlite3",
                    headers={"Content-Disposition": f'attachment; filename="{name}"',
                             "Cache-Control": "no-store"})


@router.get("/pgn", response_class=PlainTextResponse)
def export_all_pgn(pid: int = Depends(player_id)) -> PlainTextResponse:
    """Gecerli profilin tum oyunlari, okunabilir tek bir PGN dosyasi olarak (eskiden yeniye)."""
    rows = db().query("SELECT pgn FROM games WHERE player_id = ? AND pgn IS NOT NULL AND pgn != '' "
                      "ORDER BY COALESCE(played_at, analyzed_at), id", (pid,))
    text = "\n\n".join(str(r["pgn"]).strip() for r in rows)
    stamp = utcnow()[:10].replace("-", "")
    return PlainTextResponse(text + ("\n" if text else ""), media_type="application/x-chess-pgn",
                             headers={"Content-Disposition": f'attachment; filename="satranc-oyunlar-{stamp}.pgn"',
                                      "Cache-Control": "no-store"})


@router.post("/restore")
async def restore_backup(request: Request) -> dict[str, Any]:
    data = await request.body()
    if len(data) > MAX_BACKUP_BYTES:
        raise ValueError("Yedek dosyası çok büyük.")
    # Yuklenen yedekte ayni kimlik baska birinin profili olabilir: suren isler once durur.
    # Yazmaya ramak kalmis bir is de ``generation`` denetimine takilir (insert_report).
    for job in pipeline.job_manager().active_jobs():
        job.cancel()
    result = db().restore(data)
    diagnose._CACHE.clear()
    return {"ok": True, **result}

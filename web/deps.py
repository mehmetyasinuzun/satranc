"""Ortak FastAPI bagimliliklari: veritabani, oyuncu baglami, guvenlik."""

from __future__ import annotations

from typing import Optional

from fastapi import Header, HTTPException, Query, Request

from core import config
from profiling.db import Database, get_db

#: Degistiren isteklerde zorunlu baslik. Tarayicilar baska bir siteden bu
#: basligi CORS on-ucusu olmadan gonderemez; boylece yerel sunucuya karsi
#: siteler arasi istek sahteciligi (CSRF) engellenir.
CSRF_HEADER = "x-satranc"


def db() -> Database:
    return get_db()


def allowed_hosts() -> set[str]:
    port = config.get("server.port") or 8733
    return {f"127.0.0.1:{port}", f"localhost:{port}", "127.0.0.1", "localhost", "testserver"}


async def security_middleware(request: Request, call_next):
    from fastapi.responses import JSONResponse

    host = (request.headers.get("host") or "").lower()
    if host and host not in allowed_hosts() and not host.endswith(".localhost") \
            and not host.startswith("localhost:") and not host.startswith("127.0.0.1:"):
        return JSONResponse(status_code=400, content={"detail": "Geçersiz Host başlığı."})
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path.startswith("/api/"):
        if request.headers.get(CSRF_HEADER) != "1":
            return JSONResponse(status_code=403, content={
                "detail": "İstek reddedildi: uygulama başlığı eksik (X-Satranc: 1)."})
    response = await call_next(request)
    path = request.url.path
    # Kod dosyalari her acilista ETag ile dogrulanir (guncelleme hemen gorunur);
    # yazi tipleri ve tas gorselleri degismez, uzun sure onbellekte kalir.
    if path.startswith("/static/fonts/") or path.startswith("/static/pieces/"):
        response.headers.setdefault("Cache-Control", "public, max-age=604800")
    elif path.startswith("/static/"):
        response.headers.setdefault("Cache-Control", "no-cache")
    elif path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


def resolve_player(database: Database, header_id: Optional[str], slug: Optional[str]) -> Optional[int]:
    if header_id:
        try:
            pid = int(header_id)
        except ValueError:
            pid = -1
        if abs(pid) < 2**63 and database.get_player(pid) is not None:
            return pid
        # Silinmis/bilinmeyen profil kimligi baska bir profile sessizce dusmesin.
        return None
    if slug:
        row = database.get_player_by_slug(slug)
        if row is not None:
            return int(row["id"])
    players = database.list_players()
    own = [p for p in players if not p["is_demo"]]
    if own:
        return int(own[0]["id"])
    if players:
        return int(players[0]["id"])
    return None


def player_id(
    x_profile_id: Optional[str] = Header(default=None),
    profile: Optional[str] = Query(default=None, alias="profile"),
) -> int:
    """Gecerli oyuncunun kimligi; profil yoksa 409 (arayuz onboarding acar)."""
    database = get_db()
    pid = resolve_player(database, x_profile_id, profile)
    if pid is None:
        raise HTTPException(409, "Henüz profil yok. Önce bir profil oluştur.")
    return pid

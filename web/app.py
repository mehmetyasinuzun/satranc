"""FastAPI uygulamasi.

Tasarim karari: **tum satranc mantigi sunucuda**. Tarayici tahtayi cizer ve
API cagirir; hamle uretmez, yasallik bilmez. Uclar ``web/routes`` altinda
konuya gore ayrilmistir; bu dosya yalnizca bunlari bir araya getirir.
"""

from __future__ import annotations

import logging
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from core import engine, openings, tablebase
from ingest.sources import SourceError
from profiling.db import get_db
from web.deps import security_middleware
from web.routes import (adversaries, backup, campaign, cases, explore, games, jobs, learn, meta, path, play, practice, profile,
                        techniques, training)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")

logging.basicConfig(
    level=os.environ.get("SATRANC_LOG", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("satranc")


@asynccontextmanager
async def lifespan(app: FastAPI):
    openings.book()
    # Motorlari arka planda isit: ilk hamle/analiz beklemesin.
    def warm() -> None:
        try:
            engine.interactive_pool().warm()
            engine.shared_pool().warm(2)
        except RuntimeError as exc:
            log.warning("motor baslatilamadi: %s", exc)
    threading.Thread(target=warm, daemon=True).start()
    yield
    from ingest import pipeline
    for job in pipeline.job_manager().list_jobs():
        job.cancel()
    engine.close_shared_pool()


tablebase.use_store(get_db)

app = FastAPI(title="Satranç Analiz ve Antrenman", version=meta.VERSION, lifespan=lifespan)
if os.environ.get("SATRANC_RUNTIME") != "browser":
    app.middleware("http")(security_middleware)
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

for module in (meta, games, profile, training, play, explore, jobs, path, backup, adversaries, campaign, cases, techniques, learn, practice):
    app.include_router(module.router)


@app.get("/", include_in_schema=False)
@app.head("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(os.path.join(STATIC_DIR, "index.html"),
                        headers={"Cache-Control": "no-cache"})


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> Response:
    return FileResponse(os.path.join(STATIC_DIR, "img", "favicon.svg"), media_type="image/svg+xml")


# ---------------------------------------------------------------- hatalar


@app.exception_handler(StarletteHTTPException)
async def http_error(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    first = exc.errors()[0] if exc.errors() else {}
    field = ".".join(str(p) for p in first.get("loc", [])[1:])
    return JSONResponse(status_code=422, content={
        "detail": f"Geçersiz istek{f' ({field})' if field else ''}: {first.get('msg', '')}",
        "errors": exc.errors()})


@app.exception_handler(SourceError)
async def source_error(request: Request, exc: SourceError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.exception_handler(ValueError)
async def value_error(request: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"detail": str(exc) or "Geçersiz değer."})


@app.exception_handler(OverflowError)
async def overflow_error(request: Request, exc: OverflowError) -> JSONResponse:
    # SQLite'in tamsayi sinirini asan kimlik: boyle bir kayit olamaz.
    return JSONResponse(status_code=400, content={"detail": "Geçersiz kimlik."})


@app.exception_handler(Exception)
async def unexpected(request: Request, exc: Exception) -> JSONResponse:
    log.exception("beklenmeyen hata: %s %s", request.method, request.url.path)
    if isinstance(exc, RuntimeError) and "Stockfish" in str(exc):
        return JSONResponse(status_code=503, content={"detail": str(exc), "code": "engine_missing"})
    return JSONResponse(status_code=500, content={"detail": f"Sunucu hatası: {exc}"})

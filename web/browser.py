from __future__ import annotations

import json
import logging
import os
import sys
import threading
import time
import traceback
from collections import deque
from typing import Any, Optional
from urllib.parse import urlsplit

import satranc_host as host
from pyodide.ffi import to_js

APP_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Derlenmis bayt kodu (tools/build-web.mjs, P29): moduller kaynaktan derlenmeden yuklenir.
# Bu modulden sonraki her ice aktarma (fastapi, pydantic, uygulama) onekte .pyc arar.
_PYC = os.path.join(APP_ROOT, "_pyc")
if os.path.isdir(_PYC):
    sys.pycache_prefix = _PYC
DB_PATH = "/data/satranc.db"
KIND_ENGINE = 1
KIND_REQUEST = 2

log = logging.getLogger("satranc.browser")

_tasks: deque[threading.Thread] = deque()
_requests: deque[str] = deque()
_bodies: dict[int, bytes] = {}
_state = {"depth": 0, "in_task": False, "changes": -1, "persisted": 0.0}
_backend = None
_app = None


def _thread_start(self: threading.Thread) -> None:
    self._satranc_state = "queued"
    _tasks.append(self)
    host.schedule()


def _thread_run(thread: threading.Thread) -> None:
    thread._satranc_state = "running"
    try:
        thread.run()
    except BaseException:  # noqa: BLE001
        log.error("arka plan isi basarisiz:\n%s", traceback.format_exc())
    finally:
        thread._satranc_state = "done"


def _thread_join(self: threading.Thread, timeout: Optional[float] = None) -> None:
    if getattr(self, "_satranc_state", None) == "queued":
        _tasks.remove(self)
        _thread_run(self)


def _thread_alive(self: threading.Thread) -> bool:
    return getattr(self, "_satranc_state", None) in ("queued", "running")


def _sleep(seconds: float) -> None:
    deadline = time.monotonic() + max(0.0, seconds)
    while True:
        left = deadline - time.monotonic()
        if left <= 0:
            return
        _backend.pump(min(left, 0.5))


async def _run_sync(func, *args, abandon_on_cancel=False, cancellable=None, limiter=None):
    return func(*args)


class Transport:
    def __init__(self) -> None:
        self.last_id = 0

    def spawn(self) -> int:
        self.last_id += 1
        host.engine_spawn(self.last_id)
        return self.last_id

    def send(self, eid: int, line: str) -> None:
        host.engine_send(eid, line)

    def kill(self, eid: int) -> None:
        host.engine_kill(eid)

    def poll(self, timeout: float) -> list[tuple[int, str]]:
        lines: list[tuple[int, str]] = []
        for kind, chan, text in host.poll(int(timeout * 1000)).to_py():
            if kind == KIND_ENGINE:
                lines.append((chan, text))
            elif kind == KIND_REQUEST:
                _requests.append(text)
        if _requests and _can_serve():
            _serve_pending()
        return lines


def _http_transport():
    import httpx

    blocked = {"host", "connection", "content-length", "accept-encoding", "user-agent", "cookie",
               "referer", "origin", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade",
               "via", "expect", "date", "dnt"}

    class XhrTransport(httpx.BaseTransport):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        def handle_request(self, request: httpx.Request) -> httpx.Response:
            headers = {k: v for k, v in request.headers.items() if k.lower() not in blocked}
            body = request.read()
            timeout = (request.extensions.get("timeout") or {}).get("read") or 0
            result = host.http(request.method, str(request.url), json.dumps(headers),
                               to_js(body) if body else None, int(timeout * 1000))
            error = getattr(result, "error", None)
            if error:
                raise httpx.ConnectError(str(error), request=request)
            pairs = []
            for line in str(result.headers).split("\r\n"):
                name, _, value = line.partition(":")
                if name and name.strip().lower() not in ("content-encoding", "content-length",
                                                         "transfer-encoding"):
                    pairs.append((name.strip(), value.strip()))
            return httpx.Response(int(result.status), headers=pairs,
                                  content=result.body.to_bytes(), request=request)

    import httpx._client
    httpx._client.HTTPTransport = XhrTransport


def _patch_runtime() -> None:
    threading.Thread.start = _thread_start
    threading.Thread.join = _thread_join
    threading.Thread.is_alive = _thread_alive
    time.sleep = _sleep
    import anyio.to_thread
    anyio.to_thread.run_sync = _run_sync
    _http_transport()


def _write_config(cores: int, mobile: bool) -> str:
    path = "/data/browser.toml"
    batch = max(1, min(2 if mobile else 4, cores - 1))
    text = (
        "[engine]\n"
        f"batch_engines = {batch}\n"
        "interactive_engines = 2\n"
        "interactive_threads = 1\n"
        "hash_mb = 16\n"
    )
    if mobile:
        text += (
            "[analysis.profiles.standard]\ndepth = 16\nmovetime_ms = 250\nms_per_ply = 270\n"
            "[analysis.profiles.deep]\ndepth = 20\nmovetime_ms = 800\nms_per_ply = 820\n"
        )
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)
    return path


def boot(cores: int, mobile: bool = False) -> None:
    global _backend, _app
    os.environ["SATRANC_RUNTIME"] = "browser"
    os.environ["SATRANC_DB"] = DB_PATH
    os.environ["SATRANC_CONFIG"] = _write_config(int(cores), bool(mobile))
    _patch_runtime()

    from core import engine, openings
    from core.wasm_engine import WasmBackend
    from ingest import pipeline

    _backend = WasmBackend(Transport())
    engine.use_backend(_backend)

    report = pipeline.Job.report

    def report_and_serve(self, current: int, total: int, label: str = "") -> None:
        report(self, current, total, label)
        _backend.pump(0)

    pipeline.Job.report = report_and_serve

    from web.app import app
    _app = app
    openings.book()
    threading.Thread(target=lambda: engine.interactive_pool().warm(1), daemon=True).start()
    _state["changes"] = (_connection().total_changes, 0)


def _connection():
    from profiling.db import get_db
    return get_db()._conn()


def _can_serve() -> bool:
    return _state["in_task"] and _state["depth"] == 0 and not _connection().in_transaction


def _call_app(method: str, target: str, headers: dict[str, str], body: bytes) -> tuple[int, list, bytes]:
    parts = urlsplit(target)
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": parts.path,
        "raw_path": parts.path.encode(),
        "query_string": parts.query.encode(),
        "root_path": "",
        "headers": [(k.lower().encode("latin-1"), str(v).encode("latin-1")) for k, v in headers.items()],
        "client": ("127.0.0.1", 0),
        "server": ("127.0.0.1", 8733),
        "state": {},
    }
    messages: list[dict] = []
    delivered = False

    async def receive() -> dict:
        nonlocal delivered
        if delivered:
            return {"type": "http.disconnect"}
        delivered = True
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(message: dict) -> None:
        messages.append(message)

    coro = _app(scope, receive, send)
    try:
        coro.send(None)
    except StopIteration:
        pass
    except Exception:  # noqa: BLE001
        if not messages:
            raise
    else:
        coro.close()
        raise RuntimeError(f"Istek eszamansiz bekledi: {method} {parts.path}")
    status, out_headers, chunks = 500, [], []
    for message in messages:
        if message["type"] == "http.response.start":
            status = int(message["status"])
            out_headers = [(k.decode("latin-1"), v.decode("latin-1")) for k, v in message.get("headers", [])]
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))
    return status, out_headers, b"".join(chunks)


def _handle(text: str) -> None:
    request = json.loads(text)
    headers = {str(k): str(v) for k, v in (request.get("headers") or {}).items()}
    raw = _bodies.pop(request["id"], None)
    body = request.get("body")
    method = (request.get("method") or "GET").upper()
    _state["depth"] += 1
    try:
        status, out_headers, payload = _call_app(
            method, request["path"], headers,
            raw if raw is not None else body.encode("utf-8") if isinstance(body, str) else b"")
    except Exception as exc:  # noqa: BLE001
        log.error("istek basarisiz %s:\n%s", request.get("path"), traceback.format_exc())
        status, out_headers = 500, [("content-type", "application/json")]
        payload = json.dumps({"detail": f"Uygulama hatası: {exc}"}).encode()
    finally:
        _state["depth"] -= 1
    if method != "GET" and _state["depth"] == 0 and not _state["in_task"]:
        _persist()
    host.respond(request["id"], status, json.dumps(out_headers), to_js(payload))


def _serve_pending() -> None:
    while _requests:
        _handle(_requests.popleft())
    _persist(throttle=2.0)


def _persist(throttle: float = 0.0) -> None:
    from profiling.db import get_db
    database = get_db()
    conn = database._conn()
    marker = (conn.total_changes, database.generation)
    if marker == _state["changes"] or conn.in_transaction:
        return
    if time.monotonic() - _state["persisted"] < throttle:
        host.persist_later(int(throttle * 1000))
        return
    host.persist(to_js(database.snapshot()))
    _state["changes"] = marker
    _state["persisted"] = time.monotonic()


def service(request: Optional[str] = None, body: Any = None) -> None:
    if request is not None:
        if body is not None:
            _bodies[json.loads(request)["id"]] = body.to_bytes()
        _requests.append(request)
    _backend.pump(0)
    _serve_pending()
    if _tasks:
        host.schedule()


def run_task() -> bool:
    if _tasks:
        thread = _tasks.popleft()
        _state["in_task"] = True
        try:
            _thread_run(thread)
        finally:
            _state["in_task"] = False
        _serve_pending()
    _persist()
    return bool(_tasks)


def flush() -> None:
    _persist()


sys.setrecursionlimit(max(sys.getrecursionlimit(), 3000))

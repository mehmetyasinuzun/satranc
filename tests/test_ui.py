"""Arayuz denetimi: gercek uygulama, gercek tarayici, her ekran x her genislik.

Gecici veritabanli bir sunucu acar, demo verisini kurar ve /static/qa/ denetleyicisini
basliksiz Chrome'da calistirir. Taşma, adsiz dugme, karsitlik, ham deger ("undefined"),
tanimsiz ikon ve "hareketi azalt" uyumu gibi bulgular "hata" ise test duser.

Calistirma:  .venv/bin/python -m pytest tests/test_ui.py -q -s
Chrome yolu: SATRANC_CHROME ortam degiskeni (yoksa macOS/Linux varsayilanlari aranir).
Yalnizca bazi ekranlar:  SATRANC_QA_EKRAN=pano,oyna  SATRANC_QA_GENISLIK=360,1440
"""
from __future__ import annotations

import hashlib
import html
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import threading
import time

import httpx
import pytest

from core import engine
from profiling import db as pdb

H = {"X-Satranc": "1"}
CANDIDATES = [
    os.environ.get("SATRANC_CHROME", ""),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    shutil.which("google-chrome") or "", shutil.which("chromium") or "", shutil.which("chromium-browser") or "",
]
CHROME = next((c for c in CANDIDATES if c and os.path.exists(c)), None)

pytestmark = [
    pytest.mark.skipif(CHROME is None, reason="Chrome/Chromium bulunamadi (SATRANC_CHROME ile verilebilir)"),
    pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok"),
]


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _seed(base: str) -> int:
    """Gercek bir kullanici profili (ilk acilis sihirbazi cikmasin) ve analiz edilmis demo verisi."""
    httpx.post(f"{base}/api/profiles", json={"name": "Denetim", "rating_estimate": 1500}, headers=H, timeout=10)
    demo = httpx.post(f"{base}/api/profiles/demo/reset", headers=H, timeout=30).json()
    job = demo.get("job")
    deadline = time.time() + 600
    while job and time.time() < deadline:
        state = httpx.get(f"{base}/api/jobs/{job['id']}", timeout=5,
                          headers={"X-Profile-Id": str(demo["profile_id"])}).json()
        if state.get("status") in ("done", "error", "cancelled", "failed"):
            break
        time.sleep(1)
    return int(demo["profile_id"])


@pytest.fixture(scope="module")
def server(request, tmp_path_factory):
    import uvicorn

    # Demo analizi Stockfish ile dakikalar surer: hazir veritabani pytest onbelleginde
    # saklanir, demo dosyasi degismedikce tekrar kullanilir.
    pgn = os.path.join(os.path.dirname(__file__), "..", "data", "demo", "demo_games.pgn")
    with open(pgn, "rb") as fh:
        digest = hashlib.sha1(fh.read()).hexdigest()[:12]
    cache_dir = request.config.cache.mkdir("ui-db")
    cached = cache_dir / f"demo-{digest}.db"
    meta = cache_dir / f"demo-{digest}.json"
    path = tmp_path_factory.mktemp("uidb") / "ui.db"
    if cached.exists() and meta.exists():
        shutil.copyfile(cached, path)
    pdb.set_db(pdb.Database(str(path)))
    from web.app import app

    port = _free_port()
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            httpx.get(f"{base}/api/state", timeout=1)
            break
        except httpx.HTTPError:
            time.sleep(0.1)
    if cached.exists() and meta.exists():
        profile = json.loads(meta.read_text())["profile"]
    else:
        profile = _seed(base)
        with sqlite3.connect(str(path)) as conn:  # WAL icerigi ana dosyaya yazilsin
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        shutil.copyfile(path, cached)
        meta.write_text(json.dumps({"profile": profile}))
    yield {"base": base, "profile": profile}
    srv.should_exit = True
    thread.join(timeout=10)
    pdb.set_db(None)


def _run_audit(base: str, profile: int, tmp_path, **extra: str) -> dict:
    query = {"oto": "1", "profil": str(profile), **extra}
    if os.environ.get("SATRANC_QA_EKRAN") and "ekran" not in query:
        query["ekran"] = os.environ["SATRANC_QA_EKRAN"]
    if os.environ.get("SATRANC_QA_GENISLIK") and "genislik" not in query:
        query["genislik"] = os.environ["SATRANC_QA_GENISLIK"]
    url = f"{base}/static/qa/index.html?" + "&".join(f"{k}={v}" for k, v in query.items())
    proc = subprocess.run(
        [CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
         "--hide-scrollbars", "--mute-audio", f"--user-data-dir={tmp_path / 'chrome'}", "--window-size=1600,1000",
         "--virtual-time-budget=900000", "--run-all-compositor-stages-before-draw", "--dump-dom", url],
        capture_output=True, text=True, timeout=900)
    match = re.search(r'<pre id="qa-json"[^>]*>(.*?)</pre>', proc.stdout, re.S)
    assert match and match.group(1).strip(), f"Denetim raporu alinamadi.\n{proc.stderr[-2000:]}"
    return json.loads(html.unescape(match.group(1)))


def test_ui_audit(server, tmp_path):
    report = _run_audit(server["base"], server["profile"], tmp_path)
    errors, warnings = [], []
    for cell, result in report["results"].items():
        for issue in result["issues"]:
            line = f"{cell:<28} {issue['check']:<10} {issue['msg']}  [{issue['at']}]"
            (errors if issue["level"] == "hata" else warnings).append(line)
    out = os.path.join(os.path.dirname(__file__), "..", "data", "ui-denetim.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    print(f"\nArayuz denetimi: {len(report['results'])} hucre, {len(errors)} hata, {len(warnings)} uyari "
          f"(rapor: data/ui-denetim.json)")
    for line in warnings[:40]:
        print("  uyari ", line)
    assert not errors, "Arayuz denetimi hatalari:\n" + "\n".join(errors[:80])


def test_audit_catches_known_faults(server, tmp_path):
    """Denetleyicinin kendisi: bilerek bozuk fikstur sayfasinda her kural tetiklenmeli.
    Bir kural sessizce korlesirse (ornegin tasma artik yakalanmiyorsa) bu test duser."""
    report = _run_audit(server["base"], server["profile"], tmp_path / "fx",
                        ekran="/static/qa/fixture.html", genislik="360", tema="gunduz", senaryo="0")
    issues = next(iter(report["results"].values()))["issues"]
    fired = {i["check"] for i in issues}
    expected = {"tasma", "ad", "metin", "ondalik", "karsitlik", "kesilme", "ikon", "dom", "hareket"}
    assert expected <= fired, f"Tetiklenmeyen kurallar: {sorted(expected - fired)}\n{issues}"

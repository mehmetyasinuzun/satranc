"""Gorsel anlik goruntuler: her ekran x genislik x tema icin PNG ve tek sayfalik karsilastirma.

Otomatik denetimin (tests/test_ui.py) gozden kacirabilecegi gorsel bozukluklari insan
gozuyle hizla taramak icin. Calisan bir sunucuya baglanir (varsayilan 127.0.0.1:8733)
ve hicbir sey yazmaz; yalnizca okur.

    .venv/bin/python tests/ui_snapshots.py --profil 1
    .venv/bin/python tests/ui_snapshots.py --profil 1 --ekran pano,oyna --genislik 375,1280 --tema gece

Cikti: data/ui-snapshots/index.html
"""
from __future__ import annotations

import argparse
import html
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from tests.test_ui import CHROME  # noqa: E402

VIEWS = "pano,ogren,ogren/akis,ogren/aletler,ogren/teknikler,ogren/defter,oyna,oyna?acilis=1,patika,analiz,bulmaca,repertuar,kesif,istihbarat,sefer,sefer/tr,sefer/gorev/tr-01-g1041,sefer/defter,vaka,dusmanlar,dusmanlar/G0059,dusmanlar/X0001,dosya,aktar,ayarlar"


def shoot(base: str, profile: str, view: str, width: int, theme: str, out_dir: str) -> str:
    name = f"{view.replace('?', '_').replace('=', '-')}-{width}-{theme}.png"
    path = os.path.join(out_dir, name)
    url = f"{base}/static/qa/go.html?profil={profile}&tema={theme}&to=/{view}&w={width}&h=900"
    with tempfile.TemporaryDirectory() as data_dir:
        try:
            subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
                            f"--user-data-dir={data_dir}", f"--window-size={max(width, 600)},900", "--virtual-time-budget=8000",
                            f"--screenshot={path}", url], capture_output=True, timeout=60)
        except subprocess.TimeoutExpired:
            print(f"zaman asimi: {view} {width}px {theme}")
    return name


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sunucu", default="http://127.0.0.1:8733")
    ap.add_argument("--profil", required=True)
    ap.add_argument("--ekran", default=VIEWS)
    ap.add_argument("--genislik", default="375,768,1280")
    ap.add_argument("--tema", default="gece,gunduz")
    args = ap.parse_args()
    if not CHROME:
        sys.exit("Chrome bulunamadi (SATRANC_CHROME).")
    out_dir = os.path.join(ROOT, "data", "ui-snapshots")
    os.makedirs(out_dir, exist_ok=True)
    jobs = [(v, int(w), t) for v in args.ekran.split(",") for t in args.tema.split(",") for w in args.genislik.split(",")]
    with ThreadPoolExecutor(max_workers=4) as pool:
        names = list(pool.map(lambda j: shoot(args.sunucu, args.profil, *j, out_dir), jobs))
    rows = []
    for view in args.ekran.split(","):
        cells = "".join(
            f'<figure style="width:{w}px"><img loading="lazy" width="{w}" height="900" src="{html.escape(n)}">'
            f'<figcaption>{w}px · {t}</figcaption></figure>'
            for (v, w, t), n in zip(jobs, names) if v == view)
        rows.append(f"<section><h2>{html.escape(view)}</h2><div class=row>{cells}</div></section>")
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as fh:
        fh.write("<!doctype html><meta charset=utf-8><title>Anlik goruntuler</title><style>"
                 "body{font:14px system-ui;margin:16px;background:#111;color:#ddd}"
                 ".row{display:flex;gap:12px;align-items:flex-start;overflow-x:auto}"
                 "figure{margin:0;overflow:hidden}img{display:block;object-fit:none;object-position:0 0;border:1px solid #333}"
                 "figcaption{font:12px monospace;color:#999;padding:4px 0}</style>" + "".join(rows))
    print(f"{len(names)} goruntu -> {os.path.relpath(out_dir, ROOT)}/index.html")


if __name__ == "__main__":
    main()

"""Natural Earth ulke sinirlarindan Sefer haritasinin SVG verisini uretir (yalniz standart kutuphane).

Girdi: Natural Earth "Admin 0 - Countries" GeoJSON (kamu malı, naturalearthdata.com).
  Ham indirme depoya girmez; yolu arguman olarak verilir:
    python3 tools/build-world-map.py /yol/ne_110m_admin_0_countries.geojson
Cikti: web/static/data/world.json
  { "viewBox": [x, y, w, h], "credit": "...", "countries": [
      { "a2": "TR", "a3": "TUR", "name": "Türkiye", "d": "M...", "c": [x, y], "b": [x0, y0, x1, y1] } ] }

Izdusum: Natural Earth izdusumu (Savric ve dig. 2011, polinom bicimi), elle yazildi.
Sadelestirme: Douglas-Peucker, izdusum birimlerinde; cok kucuk halkalar (adacik) atilir.
Kod: ISO_A2; Natural Earth'te -99 olanlar (Fransa, Norvec, Kosova...) icin ISO_A2_EH,
o da yoksa "X-" + ADM0_A3. Antarktika haritaya alinmaz (sefer orada yok, alan kaplar).
Gorunum Natural Earth'un varsayilan (fiili durum) gorunumudur; tartismali sinirlar icin
ayrica bir iddia eklenmez.
"""
from __future__ import annotations

import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "static", "data", "world.json")
WIDTH = 1000.0          # cikti genisligi (SVG birimi)
TOLERANCE = 0.2        # Douglas-Peucker esigi (SVG birimi)
MIN_RING_AREA = 1.2     # bundan kucuk halkalar (birim^2) atilir; ulkenin en buyuk halkasi her zaman kalir
NAME_FIX = {"Turkey": "Türkiye"}


def natural_earth(lon: float, lat: float) -> tuple[float, float]:
    """Natural Earth izdusumu: radyan girdi -> birimsiz x, y (y yukari)."""
    lam = math.radians(lon)
    phi = math.radians(lat)
    p2 = phi * phi
    p4 = p2 * p2
    x = lam * (0.870700 - 0.131979 * p2 - 0.013791 * p4 + 0.003971 * p4 * p4 * p2 - 0.001529 * p4 * p4 * p4)
    y = phi * (1.007226 + 0.015085 * p2 - 0.044475 * p4 * p2 + 0.028874 * p4 * p4 - 0.005916 * p4 * p4 * p2)
    return x, y


X_MAX = natural_earth(180, 0)[0]
SCALE = WIDTH / (2 * X_MAX)


def project(lon: float, lat: float) -> tuple[float, float]:
    x, y = natural_earth(lon, lat)
    return (x + X_MAX) * SCALE, -y * SCALE  # SVG: y asagi


def perp(p, a, b) -> float:
    (x, y), (x1, y1), (x2, y2) = p, a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == dy == 0:
        return math.hypot(x - x1, y - y1)
    return abs(dy * x - dx * y + x2 * y1 - y2 * x1) / math.hypot(dx, dy)


def douglas_peucker(points: list, tol: float) -> list:
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        s, e = stack.pop()
        best, idx = 0.0, -1
        for i in range(s + 1, e):
            d = perp(points[i], points[s], points[e])
            if d > best:
                best, idx = d, i
        if best > tol and idx > 0:
            keep[idx] = True
            stack += [(s, idx), (idx, e)]
    return [p for p, k in zip(points, keep) if k]


def area(ring: list) -> float:
    return 0.5 * sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))


def centroid(ring: list) -> tuple[float, float]:
    a = area(ring)
    if abs(a) < 1e-9:
        xs, ys = zip(*ring)
        return sum(xs) / len(xs), sum(ys) / len(ys)
    cx = cy = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        f = x1 * y2 - x2 * y1
        cx += (x1 + x2) * f
        cy += (y1 + y2) * f
    return cx / (6 * a), cy / (6 * a)


def path(rings: list) -> str:
    """Goreli komutlarla kisa yol: M mutlak, sonra l gorelilikleri, bir ondalik."""
    out = []
    for ring in rings:
        pts = [(round(x * 10), round(y * 10)) for x, y in ring]
        dedup = [pts[0]]
        for p in pts[1:]:
            if p != dedup[-1]:
                dedup.append(p)
        if len(dedup) < 3:
            continue
        x0, y0 = dedup[0]
        seg = [f"M{x0 / 10:g} {y0 / 10:g}l"]
        px, py = x0, y0
        parts = []
        for x, y in dedup[1:]:
            parts.append(f"{(x - px) / 10:g} {(y - py) / 10:g}")
            px, py = x, y
        out.append(seg[0] + " ".join(parts).replace(" -", "-") + "z")
    return "".join(out)


def code(props: dict) -> str:
    for key in ("ISO_A2", "ISO_A2_EH"):
        value = props.get(key)
        if value and value != "-99":
            return value
    return f"X-{props.get('ADM0_A3', 'XXX')}"


def main(src: str) -> None:
    with open(src, encoding="utf-8") as fh:
        data = json.load(fh)
    countries = []
    raw_points = kept_points = 0
    for feature in data["features"]:
        props = feature["properties"]
        if props.get("ADM0_A3") == "ATA":
            continue
        geom = feature["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        rings = []
        for poly in polys:
            for ring in poly:
                pts = [project(lon, lat) for lon, lat in ring]
                raw_points += len(pts)
                simple = douglas_peucker(pts[:-1] if pts[0] == pts[-1] else pts, TOLERANCE)
                if len(simple) >= 3:
                    rings.append(simple)
        if not rings:
            continue
        biggest = max(rings, key=lambda r: abs(area(r)))
        rings = [r for r in rings if r is biggest or abs(area(r)) >= MIN_RING_AREA]
        kept_points += sum(len(r) for r in rings)
        xs = [x for r in rings for x, _ in r]
        ys = [y for r in rings for _, y in r]
        cx, cy = centroid(biggest)
        name = props.get("NAME_TR") or props.get("NAME")
        countries.append({
            "a2": code(props), "a3": props.get("ADM0_A3"), "name": NAME_FIX.get(name, name),
            "d": path(rings), "c": [round(cx, 1), round(cy, 1)],
            "b": [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
        })
    countries.sort(key=lambda c: c["a2"])
    top = min(c["b"][1] for c in countries)
    bottom = max(c["b"][3] for c in countries)
    out = {
        "viewBox": [0, round(top - 4, 1), WIDTH, round(bottom - top + 8, 1)],
        "projection": "Natural Earth",
        "credit": "Harita verisi: Natural Earth (kamu malı), naturalearthdata.com",
        "countries": countries,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    size = os.path.getsize(OUT)
    print(f"{len(countries)} ulke, {raw_points} -> {kept_points} nokta, {size / 1024:.1f} KB -> {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("kullanim: python3 tools/build-world-map.py ne_110m_admin_0_countries.geojson")
    main(sys.argv[1])

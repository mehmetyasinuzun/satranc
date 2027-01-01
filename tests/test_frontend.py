"""Arayuz kaynaklarinin statik denetimi (tarayici gerekmez, saniyeler surer).

Derleme adimi olmayan bir arayuzde yazim hatalari ancak ekranda gorunur; bu testler
onlari kaynakta yakalar: tanimsiz ikon, bozuk h() seciciler, kirik import/export,
tanimsiz animasyon, ham renk kodu, "hareketi azalt" kuralinin varligi.

Calistirma:  .venv/bin/python -m pytest tests/test_frontend.py -q
"""
from __future__ import annotations

import json
import os
import re

STATIC = os.path.join(os.path.dirname(__file__), "..", "web", "static")
JS = os.path.join(STATIC, "js")
CSS = os.path.join(STATIC, "css")


def _files(root: str, ext: str) -> dict[str, str]:
    out = {}
    for base, _, names in os.walk(root):
        for name in names:
            if name.endswith(ext):
                path = os.path.join(base, name)
                with open(path, encoding="utf-8") as fh:
                    out[os.path.relpath(path, STATIC)] = fh.read()
    return out


JS_FILES = {**_files(JS, ".js"), **_files(os.path.join(STATIC, "qa"), ".js")}
CSS_FILES = _files(CSS, ".css")
DOM = JS_FILES[os.path.join("js", "ui", "dom.js")]


def _icon_names() -> set[str]:
    block = DOM[DOM.index("const ICONS = {"):DOM.index("};", DOM.index("const ICONS = {"))]
    return set(re.findall(r"^\s*([a-z]+):\s*'", block, re.M))


def test_every_used_icon_is_defined():
    names = _icon_names()
    assert len(names) >= 40
    missing = []
    for path, text in JS_FILES.items():
        for name in re.findall(r"""\bicon\(\s*["']([a-zA-Z]+)["']""", text):
            if name not in names:
                missing.append(f"{path}: {name}")
    # Gezinme tablosu: kapilar { key, label, icon } ve alttaki ["gorunum", "Etiket", "ikon"] ucluleri.
    nav = JS_FILES[os.path.join("js", "core", "sections.js")]
    used = re.findall(r"""\bicon:\s*"([a-z]+)\"""", nav) + re.findall(r"""\[\s*"[a-z]+",\s*"[^"]+",\s*"([a-z]+)"\s*\]""", nav)
    assert len(used) >= 7, "Gezinme tablosu okunamadi"
    missing += [f"js/core/sections.js: {name} (gezinme)" for name in used if name not in names]
    assert not missing, "Tanimsiz ikonlar:\n" + "\n".join(missing)


def test_icons_share_one_grid():
    """Ikonlar 20x20 izgarada, cizgi kalinligi ve dolgu sinifi disinda stil tasimaz."""
    block = DOM[DOM.index("const ICONS = {"):DOM.index("};", DOM.index("const ICONS = {"))]
    for name, markup in re.findall(r"^\s*([a-z]+):\s*'([^']*)'", block, re.M):
        assert "style=" not in markup and "stroke-width" not in markup and "fill=" not in markup, name
        for num in re.findall(r"(?<![a-z])-?\d+(?:\.\d+)?", re.sub(r'class="[^"]*"', "", markup)):
            assert -20 <= float(num) <= 20, f"{name}: {num} izgara disinda"


H_TAG = re.compile(r"""\bh\(\s*(["'`])([^"'`$]*)\1""")
VALID_TAG = re.compile(r"^[a-z][a-z0-9]*(?:[.#][A-Za-z_][\w-]*)*$|^(?:[.#][A-Za-z_][\w-]*)+$")


def test_hyperscript_selectors_are_valid():
    bad = []
    for path, text in JS_FILES.items():
        for _, tag in H_TAG.findall(text):
            if tag and not VALID_TAG.match(tag):
                bad.append(f"{path}: h({tag!r})")
            if tag.count("#") > 1:
                bad.append(f"{path}: h({tag!r}) birden fazla kimlik")
    assert not bad, "\n".join(bad)


IMPORT = re.compile(r"""import\s*\{([^}]*)\}\s*from\s*["'](\.{1,2}/[^"']+|/static/[^"']+)["']""")
EXPORT_NAMED = re.compile(r"export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)")
EXPORT_LIST = re.compile(r"export\s*\{([^}]*)\}")


def _exports(text: str) -> set[str]:
    names = set(EXPORT_NAMED.findall(text))
    for group in EXPORT_LIST.findall(text):
        for part in group.split(","):
            part = part.strip()
            if part:
                names.add(part.split(" as ")[-1].strip())
    return names


def test_imports_resolve_to_real_exports():
    problems = []
    for path, text in JS_FILES.items():
        here = os.path.dirname(os.path.join(STATIC, path))
        for names, spec in IMPORT.findall(text):
            target = os.path.join(STATIC, spec[len("/static/"):]) if spec.startswith("/static/") else os.path.join(here, spec)
            rel = os.path.relpath(os.path.normpath(target), STATIC)
            if rel not in JS_FILES:
                problems.append(f"{path}: {spec} dosyasi yok")
                continue
            exported = _exports(JS_FILES[rel])
            for name in names.split(","):
                name = name.strip().split(" as ")[0].strip()
                if name and name not in exported:
                    problems.append(f"{path}: {spec} '{name}' disa aktarmiyor")
    assert not problems, "\n".join(problems)


def test_css_animations_have_keyframes():
    css = "\n".join(CSS_FILES.values()) + "\n" + "\n".join(
        open(os.path.join(STATIC, "qa", "qa.css"), encoding="utf-8").read() for _ in [0])
    defined = set(re.findall(r"@keyframes\s+([\w-]+)", css))
    used = set(re.findall(r"animation(?:-name)?\s*:\s*([a-z][\w-]*)", css)) - {"none"}
    missing = sorted(used - defined)
    assert not missing, f"Tanimsiz @keyframes: {missing}"


def test_reduced_motion_is_respected_everywhere():
    base = CSS_FILES[os.path.join("css", "base.css")]
    assert "@media (prefers-reduced-motion: reduce)" in base
    assert ':root[data-motion="reduced"]' in base
    motion = JS_FILES[os.path.join("js", "ui", "motion.js")]
    assert "reduced()" in motion and "export function reduced" in motion
    # JS ile baslatilan her .animate( cagrisi motion.js'teki animate() sarmalayicisindan gecer.
    raw = [p for p, t in JS_FILES.items() if re.search(r"\.animate\(\s*\[", t) and not p.endswith("motion.js")]
    assert not raw, f"Dogrudan Element.animate() kullanan dosyalar (motion.js animate() kullanilmali): {raw}"


ALLOWED_HEX = {"#fff", "#000", "#EDE6D6", "#1C1F24"}  # yazi beyazi, maske, tas renkleri


def test_colors_come_from_tokens():
    stray = []
    for path, text in CSS_FILES.items():
        if path.endswith("tokens.css"):
            continue
        for hexcode in re.findall(r"#[0-9A-Fa-f]{3,8}\b", text):
            if hexcode not in ALLOWED_HEX:
                stray.append(f"{path}: {hexcode}")
    assert not stray, "Renkler tokens.css'ten gelmeli:\n" + "\n".join(stray)


def test_motion_durations_come_from_tokens():
    """Gecis sureleri token (--t-*) ya da kisa sabitlerdir; 1,2 sn ustu tek seferlik hareket yok."""
    long_ones = []
    for path, text in CSS_FILES.items():
        for decl in re.findall(r"(?:animation|transition)\s*:\s*([^;}]*)", text):
            if "infinite" in decl:
                continue
            for value, unit in re.findall(r"(\d+(?:\.\d+)?)(ms|s)\b", decl):
                ms = float(value) * (1000 if unit == "s" else 1)
                if ms > 1200:
                    long_ones.append(f"{path}: {decl.strip()}")
    assert not long_ones, "\n".join(long_ones)


def test_every_scene_has_its_plate():
    """Her hikaye sahnesinin plakasi vardir, hicbir plaka sahipsiz degildir ve hepsi hafiftir."""
    text = JS_FILES[os.path.join("js", "ui", "scenes.js")]
    keys = set(re.findall(r'^  "([a-z-]+)": \(\) =>', text, re.M))
    folder = os.path.join(STATIC, "img", "sahne")
    sizes = {name[:-5]: os.path.getsize(os.path.join(folder, name)) for name in os.listdir(folder) if name.endswith(".webp")}
    with open(os.path.join(STATIC, "..", "..", "training", "learn", "story.json"), encoding="utf-8") as fh:
        chapters = {c["key"] for c in json.load(fh)["chapters"]}
    assert keys == set(sizes)
    assert chapters <= keys
    assert max(sizes.values()) < 200_000 and sum(sizes.values()) < 3_500_000

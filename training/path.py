"""Egitim patikasi: tum ana acilislari uniteler halinde ogreten mufredat.

Her ders bir acilis ailesinin ana hattidir (kitaptaki kok + en populer
devamlar). Dort adim: Tanis (oklarla, her hamlenin amaci yazili), Hatirla
(oksuz), Uygula (motora karsi rotada oyun), Kurgula (bitis konumunda
"Birlikte dusunelim"). Mufredat kitaptan deterministik olarak kurulur.
"""

from __future__ import annotations

import re
from functools import lru_cache
from typing import Any, Optional

import chess

from core import explain as explain_mod
from core.openings import book

#: (anahtar, baslik, alt baslik, ders listesi). Ders: (kitaptaki tam ad, Turkce baslik, ogrenen taraf | None)
UNITS: list[tuple[str, str, str, list[tuple[str, str, Optional[str]]]]] = [
    ("acik", "Açık oyunlar", "1.e4 e5 — merkez, hızlı gelişim, erken taktikler", [
        ("Italian Game", "İtalyan Oyunu", "white"),
        ("Ruy Lopez", "İspanyol Açılışı", "white"),
        ("Scotch Game", "İskoç Oyunu", "white"),
        ("Four Knights Game", "Dört At Oyunu", "white"),
        ("Petrov's Defense", "Petrov Savunması", "black"),
        ("Vienna Game", "Viyana Oyunu", "white"),
    ]),
    ("yari-acik", "Yarı açık savunmalar", "1.e4'e simetrik olmayan cevaplar", [
        ("Sicilian Defense", "Sicilya Savunması", "black"),
        ("French Defense", "Fransız Savunması", "black"),
        ("Caro-Kann Defense", "Caro-Kann Savunması", "black"),
        ("Scandinavian Defense", "İskandinav Savunması", "black"),
        ("Pirc Defense", "Pirc Savunması", "black"),
        ("Alekhine Defense", "Aljehin Savunması", "black"),
    ]),
    ("kapali", "Vezir piyonu oyunları", "1.d4 d5 — yapı, merkez gerginliği, planlı oyun", [
        ("Queen's Gambit Declined", "Vezir Gambiti (reddedilmiş)", "white"),
        ("Queen's Gambit Accepted", "Vezir Gambiti (kabul)", "black"),
        ("Slav Defense", "Slav Savunması", "black"),
        ("Queen's Pawn Game: London System", "Londra Sistemi", "white"),
        ("Catalan Opening", "Katalan Açılışı", "white"),
    ]),
    ("hint", "Hint savunmaları", "1.d4 ♞f6 — esnek, karşı saldırıya hazır yapılar", [
        ("King's Indian Defense", "Şah Hint Savunması", "black"),
        ("Nimzo-Indian Defense", "Nimzo-Hint Savunması", "black"),
        ("Queen's Indian Defense", "Vezir Hint Savunması", "black"),
        ("Grünfeld Defense", "Grünfeld Savunması", "black"),
        ("Dutch Defense", "Hollanda Savunması", "black"),
        ("Benoni Defense", "Benoni Savunması", "black"),
    ]),
    ("kanat", "Kanat açılışları", "Merkezi uzaktan kontrol", [
        ("English Opening", "İngiliz Açılışı", "white"),
        ("Zukertort Opening", "Réti / Zukertort", "white"),
        ("Bird Opening", "Bird Açılışı", "white"),
    ]),
    ("gambit", "Gambitler", "Materyal ver, inisiyatif al — saldırgan oyunun okulu", [
        ("Italian Game: Evans Gambit", "Evans Gambiti", "white"),
        ("King's Gambit", "Şah Gambiti", "white"),
        ("Sicilian Defense: Smith-Morra Gambit", "Smith-Morra Gambiti", "white"),
        ("Scotch Game: Scotch Gambit", "İskoç Gambiti", "white"),
        ("Danish Gambit", "Danimarka Gambiti", "white"),
        ("Queen's Pawn Game: Blackmar-Diemer Gambit", "Blackmar-Diemer Gambiti", "white"),
        ("Budapest Defense", "Budapeşte Gambiti", "black"),
    ]),
]

MIN_PLIES = 10
MAX_PLIES = 14


def _slug(text: str) -> str:
    table = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")
    return re.sub(r"[^a-z0-9]+", "-", text.translate(table).lower()).strip("-")


def _find(name: str):
    """Kitapta tam adla (yoksa en yakin) giris."""
    bk = book()
    bk.load()
    exact = [e for e in bk._by_epd.values() if e.name == name]  # noqa: SLF001 - ayni paket ici
    if exact:
        return min(exact, key=lambda e: e.ply)
    found = bk.search(name, limit=5)
    return found[0] if found else None


def _extend(uci: list[str], family: str = "", allow_gambit: bool = True) -> list[str]:
    """Kok hatti kitaptaki en populer devamlarla ders uzunluguna tamamlar.

    Gambit unitesi disindaki derslerde ana hat bir gambite sapmaz ve ayni aile
    icinde kalir (orn. Italyan dersi Evans gambitine donusmesin).
    """
    board = chess.Board()
    for u in uci:
        board.push(chess.Move.from_uci(u))
    line = list(uci)
    target = max(MIN_PLIES, min(MAX_PLIES, len(uci) + 6))
    while len(line) < target:
        conts = book().continuations(board)
        if not conts:
            break
        choice = next((c for c in conts if (allow_gambit or "Gambit" not in c.name)
                       and (not family or c.name.split(":")[0].split(",")[0].strip() == family)), None)
        if choice is None:
            choice = next((c for c in conts if allow_gambit or "Gambit" not in c.name), None)
        if choice is None:
            break
        move = chess.Move.from_uci(choice.uci)
        if move not in board.legal_moves:
            break
        board.push(move)
        line.append(move.uci())
    return line


@lru_cache(maxsize=1)
def curriculum() -> list[dict[str, Any]]:
    units = []
    for key, title, subtitle, lessons in UNITS:
        items = []
        for name, tr_title, side in lessons:
            entry = _find(name)
            if entry is None:
                continue
            line = _extend(list(entry.uci), entry.family, allow_gambit=(key == "gambit"))
            learner = side or ("white" if len(entry.uci) % 2 == 1 else "black")
            items.append({"key": _slug(tr_title), "title": tr_title, "book_name": entry.name, "eco": entry.eco,
                          "side": learner, "root_plies": len(entry.uci), "line": line, "unit": key})
        units.append({"key": key, "title": title, "subtitle": subtitle, "lessons": items})
    return units


def lesson(key: str) -> Optional[dict[str, Any]]:
    for unit in curriculum():
        for item in unit["lessons"]:
            if item["key"] == key:
                return {**item, "unit_title": unit["title"], "steps": _steps(item["line"])}
    return None


def _steps(line: list[str]) -> list[dict[str, Any]]:
    board = chess.Board()
    out = []
    for i, uci in enumerate(line):
        move = chess.Move.from_uci(uci)
        if move not in board.legal_moves:
            break
        out.append({"ply": i + 1, "uci": uci, "san": board.san(move), "fen_before": board.fen(),
                    "color": "white" if board.turn == chess.WHITE else "black",
                    "explain": explain_mod.explain(board, move,
                                                    chess.Move.from_uci(line[i + 1]) if i + 1 < len(line) else None)})
        board.push(move)
    if out:
        out[-1]["fen_after"] = board.fen()
    return out


def with_progress(progress: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Mufredat + oyuncunun ilerlemesi; her unitede ilk tamamlanmamis ders 'siradaki'."""
    units = []
    next_key = None
    done_total = stars_total = lessons_total = 0
    for unit in curriculum():
        items = []
        previous_learned = True
        for item in unit["lessons"]:
            p = progress.get(item["key"], {})
            steps = {s: bool(p.get(s)) for s in ("learn", "recall", "apply", "plan")}
            stars = int(steps["learn"]) + int(steps["recall"] and (p.get("recall_best") or 0) <= 1) \
                + int(steps["apply"] or steps["plan"])
            locked = not previous_learned
            done = all(steps.values())
            if next_key is None and not done and not locked:
                next_key = item["key"]
            items.append({k: item[k] for k in ("key", "title", "book_name", "eco", "side", "root_plies")}
                         | {"plies": len(item["line"]), "steps": steps, "stars": stars, "locked": locked,
                            "done": done})
            previous_learned = steps["learn"]
            lessons_total += 1
            done_total += int(done)
            stars_total += stars
        units.append({k: unit[k] for k in ("key", "title", "subtitle")} | {"lessons": items})
    return {"units": units, "next": next_key, "totals": {"lessons": lessons_total, "done": done_total,
                                                         "stars": stars_total, "max_stars": lessons_total * 3}}

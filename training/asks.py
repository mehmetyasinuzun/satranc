"""Soru turleri: istemciye cevapsiz gonderilir, cevap burada notlanir. Kartlar, dosya masasi ve olcum ortak kullanir.

Turler: choice, tf, sort, order, spot, match, build, value (yazarak) ve lines (kayit dosyasinda satir isaretleme).
"""

from __future__ import annotations

import random
import re
from typing import Any, Iterable

MAX_PARTS = 200


def public(ask: dict[str, Any], rng: random.Random) -> dict[str, Any]:
    """Cevabi ele vermeyen soru: dogru/yanlis ve gerekceler cikarilir, sira karistirilir."""
    kind = ask["type"]
    out: dict[str, Any] = {"type": kind, "q": ask.get("q", "")}

    def mixed(labels: Iterable[str]) -> list[dict[str, Any]]:
        rows = [{"id": i, "t": t} for i, t in enumerate(labels)]
        rng.shuffle(rows)
        return rows

    if kind == "choice":
        out["options"] = mixed(o["t"] for o in ask["options"])
    elif kind == "sort":
        out["buckets"] = ask["buckets"]
        out["items"] = mixed(i["t"] for i in ask["items"])
    elif kind == "order":
        out["items"] = mixed(ask["items"])
        if [r["id"] for r in out["items"]] == list(range(len(out["items"]))):
            out["items"].reverse()
    elif kind == "spot":
        out["lines"] = [{"id": i, "t": line["t"]} for i, line in enumerate(ask["lines"])]
    elif kind == "match":
        out["left"] = [{"id": i, "t": p["a"]} for i, p in enumerate(ask["pairs"])]
        out["right"] = mixed(p["b"] for p in ask["pairs"])
    elif kind == "build":
        out["need"] = len(ask["need"])
        out["chips"] = mixed(ask["need"] + ask["extra"])
    elif kind == "value":
        out["label"] = ask.get("label") or "Cevap"
    elif kind == "lines":
        out["need"] = len(ask["need"])
    return out


def _ints(value: Any) -> list[int]:
    if not isinstance(value, list) or len(value) > MAX_PARTS:
        raise ValueError("Cevap biçimi geçersiz.")
    return [int(v) for v in value]


def _mapping(value: Any) -> dict[int, int]:
    if not isinstance(value, dict) or len(value) > MAX_PARTS:
        raise ValueError("Cevap biçimi geçersiz.")
    return {int(k): int(v) for k, v in value.items()}


def normal(text: str) -> str:
    """Yazilan degeri karsilastirilabilir yapar: bosluk, buyuk harf, hxxp ve [.] yazimi fark etmez."""
    out = text.replace("İ", "i").replace("I", "ı" if re.search(r"[çğışöü]", text.lower()) else "i").lower()
    out = out.replace("[.]", ".").replace("(.)", ".")
    out = re.sub(r"^h(xx|tt)ps?(\[:\]|:)//", "", out.strip())
    return re.sub(r"\s+", " ", out).strip(" .,;\"'")


def grade(ask: dict[str, Any], answer: Any) -> dict[str, Any]:
    """Cevabi notlar. ``parts``: hangi parca dogruydu; ``solution``: istemcinin gosterecegi dogru cevap."""
    kind = ask["type"]
    why = ask.get("why", "")
    notes: list[str] = []
    parts: dict[Any, bool]
    try:
        if kind == "choice":
            chosen = int(answer)
            options = ask["options"]
            if not 0 <= chosen < len(options):
                raise ValueError("Seçenek yok.")
            right = next(i for i, o in enumerate(options) if o["ok"])
            correct = chosen == right
            parts, solution = {chosen: correct}, right
            why = options[right]["why"] if correct else f"{options[chosen]['why']} {options[right]['why']}"
        elif kind == "tf":
            if not isinstance(answer, bool):
                raise ValueError("Cevap biçimi geçersiz.")
            correct = answer == ask["ok"]
            parts, solution = {}, ask["ok"]
        elif kind == "sort":
            given = _mapping(answer)
            solution = {i: item["b"] for i, item in enumerate(ask["items"])}
            parts = {i: given.get(i) == b for i, b in solution.items()}
            correct = all(parts.values())
        elif kind == "order":
            given_order = _ints(answer)
            solution = list(range(len(ask["items"])))
            parts = {i: pos < len(given_order) and given_order[pos] == i for pos, i in enumerate(solution)}
            correct = given_order == solution
        elif kind == "spot":
            marked = set(_ints(answer))
            solution = [i for i, line in enumerate(ask["lines"]) if line["bad"]]
            parts = {i: (i in marked) == bool(line["bad"]) for i, line in enumerate(ask["lines"])}
            correct = all(parts.values())
            notes = [f"{line['t'].strip()}: {line['why']}" for line in ask["lines"] if line.get("why")]
        elif kind == "match":
            given = _mapping(answer)
            solution = {i: i for i in range(len(ask["pairs"]))}
            parts = {i: given.get(i) == i for i in solution}
            correct = all(parts.values())
        elif kind == "build":
            picked = set(_ints(answer))
            solution = list(range(len(ask["need"])))
            parts = {i: i in solution for i in picked}
            correct = picked == set(solution)
        elif kind == "lines":
            picked = set(_ints(answer))
            solution = list(ask["need"])
            parts = {i: i in solution for i in picked}
            correct = picked == set(solution)
        elif kind == "value":
            if not isinstance(answer, str) or len(answer) > 200 or not answer.strip():
                raise ValueError("Cevap biçimi geçersiz.")
            correct = normal(answer) in {normal(a) for a in ask["accept"]}
            parts, solution = {}, ask["accept"][0]
        else:  # pragma: no cover - veri testleri turleri denetler
            raise ValueError("Bilinmeyen soru türü.")
    except (TypeError, KeyError) as exc:
        raise ValueError("Cevap biçimi geçersiz.") from exc
    return {"correct": correct, "parts": parts, "solution": solution, "why": why, "notes": notes}

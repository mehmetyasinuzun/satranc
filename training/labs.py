"""Dosya masasi: bastan sona incelenen kurgu kayitlar (``learn/labs.json``).

Her dosyada okunacak kayitlar ve sirayla gelen sorular var. Ilk yanlista ipucu gelir, ikinci yanlista cevap
gosterilir. Dogru cevaplar ve sonraki sorular, sirasi gelmeden istemciye gonderilmez.
Durum sozluktur: ``{"results": [2, 1, 0...], "tries": 0}``; kaydi web/routes/practice.py tutar.
"""

from __future__ import annotations

import json
import os
import random
from functools import lru_cache
from typing import Any, Optional

from training import asks
from training.academy import ROOT

#: Ilk denemede / ipucundan sonra alinan puan.
FIRST, SECOND = 2, 1
#: Basamak icin gereken puan orani.
PASS = 0.6


@lru_cache(maxsize=1)
def _index() -> dict[str, dict[str, Any]]:
    with open(os.path.join(ROOT, "labs.json"), encoding="utf-8") as fh:
        return {lab["key"]: lab for lab in json.load(fh)["labs"]}


def everything() -> list[dict[str, Any]]:
    return list(_index().values())


def get(key: str) -> Optional[dict[str, Any]]:
    return _index().get(key)


def for_chapter(chapter: str) -> Optional[dict[str, Any]]:
    return next((lab for lab in _index().values() if lab["chapter"] == chapter), None)


def fresh() -> dict[str, Any]:
    return {"results": [], "tries": 0}


def score(state: dict[str, Any], lab: dict[str, Any]) -> int:
    """Yuzde olarak puan."""
    return round(100 * sum(state["results"]) / (FIRST * len(lab["steps"])))


def done(state: dict[str, Any], lab: dict[str, Any]) -> bool:
    return len(state["results"]) >= len(lab["steps"])


def brief(lab: dict[str, Any]) -> dict[str, Any]:
    return {"key": lab["key"], "chapter": lab["chapter"], "title": lab["title"], "when": lab["when"], "minutes": lab["minutes"],
            "brief": lab["brief"], "final": bool(lab.get("final")), "steps": len(lab["steps"]), "files": len(lab["files"]),
            "lines": sum(len(f["lines"]) for f in lab["files"])}


def question(lab: dict[str, Any], index: int, seed: str = "") -> dict[str, Any]:
    step = lab["steps"][index]
    return {"step": index, "file": step["file"],
            "ask": {**asks.public({**step["ask"], "q": step["q"]}, random.Random(f"{lab['key']}:{index}:{seed}")), "q": step["q"]}}


def facts(lab: dict[str, Any], state: dict[str, Any]) -> list[dict[str, Any]]:
    """Dosyaya gecen bulgular: cevaplanan her adim bir satir."""
    return [{"text": step["fact"], "when": step.get("when"), "ttp": step.get("ttp"), "points": points}
            for step, points in zip(lab["steps"], state["results"])]


def answer(lab: dict[str, Any], state: dict[str, Any], given: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """(yeni durum, sonuc). Son dosyada ipucu yoktur, yine de ikinci deneme vardir."""
    index = len(state["results"])
    if index >= len(lab["steps"]):
        raise ValueError("Bu dosya kapandı.")
    step = lab["steps"][index]
    graded = asks.grade({"why": step.get("why", ""), **step["ask"]}, given)
    if not graded["correct"] and not state["tries"]:
        missed = None
        if step["ask"]["type"] == "lines":
            hit = sum(graded["parts"].values())
            missed = f"{len(step['ask']['need'])} satırdan {hit} tanesini buldun." if hit else None
        return ({**state, "tries": 1},
                {"correct": False, "retry": True, "hint": step.get("hint") or None, "progress": missed})
    points = 0 if not graded["correct"] else SECOND if state["tries"] else FIRST
    new = {"results": [*state["results"], points], "tries": 0}
    return new, {**graded, "retry": False, "points": points, "fact": facts(lab, new)[-1]}


def techniques(lab: dict[str, Any]) -> list[str]:
    return list(dict.fromkeys(s["ttp"] for s in lab["steps"] if s.get("ttp")))

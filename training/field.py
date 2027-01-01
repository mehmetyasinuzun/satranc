"""Ogren ile tahta arasindaki kopru: hangi gercek grup, hikayede ogrenilen teknikleri kullaniyor?

Eslesme yalnizca ATT&CK kaydina dayanir: kartin teknigi grubun teknik listesinde ya dogrudan ya da ust
teknigiyle gecmelidir. Kayitta yoksa baglanti kurulmaz.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Any, Optional

from core import adversary
from training import academy


@lru_cache(maxsize=1)
def _usage() -> dict[str, frozenset[str]]:
    return {g["id"]: frozenset(t["id"] for t in adversary.techniques(g["id"]))
            for g in adversary.all_groups() if adversary.get(g["id"]).get("techniques")}


def _match(technique: str, used: frozenset[str]) -> Optional[str]:
    """Grubun kaydindaki karsiligi: aynisi, ya da karttaki ust teknigin bir alt teknigi."""
    if technique in used:
        return technique
    if "." not in technique:
        return next((t for t in sorted(used) if t.startswith(technique + ".")), None)
    return None


def _cards(chapter: Optional[str] = None) -> list[tuple[dict[str, Any], dict[str, Any], str]]:
    return [(item, card, tid) for item in academy.story()["chapters"] if chapter in (None, item["key"])
            for card in item["cards"] for tid in card.get("ttp", [])]


@lru_cache(maxsize=64)
def rival(chapter: str) -> Optional[dict[str, Any]]:
    """Sahnenin tekniklerinden en cogunu kullanan grup. Sahnenin kendi grubu varsa ve ortak teknigi varsa o."""
    wanted = list(dict.fromkeys(tid for _, _, tid in _cards(chapter)))
    own = (academy.chapter(chapter) or {}).get("group")
    best: Optional[tuple[tuple[int, int, int], str, list[str]]] = None
    for gid, used in _usage().items():
        shared = list(dict.fromkeys(m for m in (_match(t, used) for t in wanted) if m))
        if not shared:
            continue
        # Az teknikli grup one cikar: ortaklik raslanti degil, o grubun tarzi olsun.
        rank = (int(gid == own), len(shared), -len(used))
        if best is None or rank > best[0]:
            best = (rank, gid, shared)
    if best is None:
        return None
    record = adversary.get(best[1])
    return {"id": best[1], "name": record["name"], "techniques": best[2][:4]}


def known(adversary_id: str, rows: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Bu rakibin kullandigi ve oyuncunun kartini gordugu teknikler, ayrica sorulacak bir hatirlama karti."""
    used = _usage().get(adversary_id)
    if not used:
        return {"techniques": [], "card": None, "total": 0}
    seen: dict[str, dict[str, Any]] = {}
    total: set[str] = set()
    for item, card, tid in _cards():
        match = _match(tid, used)
        if match is None:
            continue
        total.add(match)
        if academy.learned(rows, card["id"]):
            seen.setdefault(match, {"id": match, "card": card["id"], "title": card["title"], "chapter": item["title"]})
    # En zayif halka sorulur: araligi en kisa olan kart.
    weakest = min(seen.values(), key=lambda t: float(rows[t["card"]].get("interval_days") or 0), default=None)
    return {"techniques": list(seen.values()), "card": weakest["card"] if weakest else None, "total": len(total)}

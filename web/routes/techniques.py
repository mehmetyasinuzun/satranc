"""ATT&CK teknik ve taktik sozlugu uclari (Turkce ozet, aciklama, tespit notu).

Veri ``core.adversary.technique_info`` / ``tactic_info`` (``data/adversaries/techniques-tr.json``).
Profil gerekmez; sonuclar onbellekte tutulur. ``technique_brief`` ve ``tactic_brief``
baska yanitlara eklenen kisa alanlardir (kimlik ve Ingilizce adin yanina Turkce tek satir).
"""

from __future__ import annotations

import copy
from functools import lru_cache
from typing import Any, Optional

from fastapi import APIRouter, HTTPException

from core import adversary

router = APIRouter(tags=["techniques"])

TECHNIQUE_NOT_FOUND = "Bu kimlikle bir ATT&CK tekniği bulunamadı."
TACTIC_NOT_FOUND = "Bu kimlikle bir ATT&CK taktiği bulunamadı."


@lru_cache(maxsize=None)
def _technique(tid: str) -> Optional[dict[str, Any]]:
    return adversary.technique_info(tid)


@lru_cache(maxsize=None)
def _tactic(key: str) -> Optional[dict[str, Any]]:
    return adversary.tactic_info(key)


@lru_cache(maxsize=1)
def _users() -> dict[str, tuple[tuple[str, str], ...]]:
    """Teknik kimligi -> onu kaydinda tasiyan ATT&CK gruplari (kimlik, ad)."""
    out: dict[str, list[tuple[str, str]]] = {}
    for g in adversary.all_groups():
        for tid in (adversary.get(g["id"]) or {}).get("techniques") or []:
            out.setdefault(tid, []).append((g["id"], g["name"]))
    return {k: tuple(v) for k, v in out.items()}


def technique_brief(tid: Optional[str]) -> dict[str, Any]:
    """Teknik listelerine eklenen alanlar: ``summary_tr`` (tek satir), ``name_en``, ``url``; sozlukte yoksa None."""
    info = _technique((tid or "").strip().upper()) if tid else None
    if not info:
        return {"summary_tr": None}
    return {"summary_tr": info.get("summary_tr"), "name_en": info.get("name_en"), "url": info.get("url")}


def tactic_brief(key: Optional[str]) -> dict[str, Any]:
    """Taktik icin kisa kayit: ``shortname``, ``id``, ``name_en``, ``name_tr``, ``url``; bilinmiyorsa adlar None."""
    info = _tactic(key or "") if key else None
    if not info:
        return {"shortname": key, "id": None, "name_en": None, "name_tr": None, "url": None}
    return {k: info.get(k) for k in ("shortname", "id", "name_en", "name_tr", "url")}


def tactics_info(keys: Any) -> list[dict[str, Any]]:
    return [tactic_brief(k) for k in keys or []]


@lru_cache(maxsize=1)
def _catalog() -> tuple[dict[str, Any], ...]:
    """Gezginin listesi: butun teknikler, tek satirlik ozetle; kullanan grup sayisina gore sirali."""
    rows = []
    for tid in sorted(adversary.technique_ids()):
        info = _technique(tid) or {}
        rows.append({"id": tid, "name_en": info.get("name_en"), "summary_tr": info.get("summary_tr"),
                     "tactics": info.get("tactics") or [], "parent": info.get("parent"), "used_by": len(_users().get(tid, ()))})
    return tuple(sorted(rows, key=lambda r: (-r["used_by"], r["id"])))


@router.get("/api/techniques")
def technique_list() -> dict[str, Any]:
    return {"techniques": list(_catalog())}


@router.get("/api/techniques/{tid}")
def technique(tid: str) -> dict[str, Any]:
    """Tek teknik: ATT&CK adi ve aciklamasi, Turkce ozet/aciklama/tespit notu, taktikleri, kullanan gruplar."""
    info = _technique(tid.strip().upper())
    if not info:
        raise HTTPException(404, TECHNIQUE_NOT_FOUND)
    out = copy.deepcopy(info)
    out["tactics_info"] = tactics_info(out.get("tactics"))
    parent = out.get("parent")
    out["parent_info"] = ({"id": parent, **technique_brief(parent)} if parent else None)
    users = _users().get(out["id"], ())
    out["used_by"] = [{"id": gid, "name": name} for gid, name in users]
    out["used_by_count"] = len(users)
    return out


@router.get("/api/tactics")
def tactic_list() -> dict[str, Any]:
    """ATT&CK taktikleri matris sirasiyla, Turkce adlariyla."""
    return {"tactics": [{**tactic_brief(t["shortname"]), "summary_tr": (_tactic(t["shortname"]) or {}).get("summary_tr")}
                        for t in adversary.tactics()]}


@router.get("/api/tactics/{key}")
def tactic(key: str) -> dict[str, Any]:
    """Tek taktik (kisa ad ya da TA kimligi): Turkce ad, ozet ve aciklama; o taktige dusen teknik sayisi."""
    info = _tactic(key)
    if not info:
        raise HTTPException(404, TACTIC_NOT_FOUND)
    out = copy.deepcopy(info)
    # Kadrodaki gruplarin kaydinda gecen ve bu taktige dusen teknik sayisi.
    out["roster_technique_count"] = sum(1 for tid in _users() if out["shortname"] in ((_technique(tid) or {}).get("tactics") or []))
    return out

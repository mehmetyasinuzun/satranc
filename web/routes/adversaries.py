"""Dusman kadrosu: tehdit gruplari, dosyalari, kaynaklari ve satranc tarzlari.

Veri ``core.adversary`` (MITRE ATT&CK + katalog disi devlet birimleri), tarz
``core.style`` modulunden gelir. Tarz bir **benzetmedir**: grubun bilinen
tekniklerinin taktik dagilimi ortalama gruptan farkiyla satranc eksenlerine
cevrilir; ``/style`` bu gerekceyi veri olarak dondurur.

``style_for`` ve ``block`` canli oyun akisinda da kullanilir (``web.routes.play``).
"""

from __future__ import annotations

import threading
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Query

from core import adversary, style
from web.routes.techniques import tactic_brief, tactics_info, technique_brief

router = APIRouter(prefix="/api/adversaries", tags=["adversaries"])

NOT_FOUND = "Bu kimlik ya da adla bir düşman bulunamadı."

KIND_TR = {
    adversary.KIND_ATTACK: "ATT&CK tehdit grubu",
    "state-intelligence-unit": "Devlet istihbarat birimi",
    "state-cyber-command": "Devlet siber komutanlığı",
}

_styles: dict[str, dict[str, Any]] = {}
_styles_guard = threading.Lock()


def resolve(id_or_alias: str) -> dict[str, Any]:
    """Kimlik ya da takma adla tam kayit; bulunamazsa 404."""
    record = adversary.get(id_or_alias or "")
    if record is None:
        raise HTTPException(404, NOT_FOUND)
    return record


def style_for(actor_id: str) -> dict[str, Any]:
    """Dusmanin tarzi (onbellekli): ``weights_from_tactics`` ciktisi + ``describe``.

    Teknigi olmayan (ya da teknikleri ATT&CK tablosunda bulunmayan) aktorler
    notr tarzla oynar: motorun guc seviyesindeki hamlesi.
    """
    with _styles_guard:
        cached = _styles.get(actor_id)
    if cached is not None:
        return cached
    try:
        profile = adversary.tactic_profile(actor_id)
    except KeyError:
        profile = {}
    reasoning = style.weights_from_tactics(profile, baseline=style.adversary_baseline())
    data = {"tactic_profile": profile, "reasoning": reasoning,
            "weights": reasoning["weights"], "neutral": bool(reasoning["neutral"]),
            "describe": style.describe(reasoning["weights"])}
    with _styles_guard:
        _styles[actor_id] = data
    return data


def block(actor_id: Optional[str]) -> Optional[dict[str, Any]]:
    """Oyun durumundaki ``adversary`` blogu."""
    if not actor_id:
        return None
    record = adversary.get(actor_id)
    if record is None:
        return {"id": actor_id, "name": actor_id, "kind": None, "kind_tr": None, "country": None,
                "country_tr": adversary.country_name(None), "style_label": None,
                "neutral": True, "has_dossier": False}
    described = style_for(record["id"])
    return {
        "id": record["id"],
        "name": record["name"],
        "kind": record["kind"],
        "kind_tr": KIND_TR.get(record["kind"], record["kind"]),
        "country": record.get("country"),
        "country_tr": adversary.country_name(record.get("country")),
        "style_label": described["describe"]["label"],
        "neutral": described["neutral"],
        "has_dossier": bool(record.get("has_dossier")),
    }


def _with_kind(summary: dict[str, Any]) -> dict[str, Any]:
    return {**summary, "kind_tr": KIND_TR.get(summary["kind"], summary["kind"])}


# ---------------------------------------------------------------- uclar


@router.get("")
def roster(
    country: Optional[str] = Query(default=None, max_length=16),
    kind: Optional[str] = Query(default=None, max_length=40),
    dossier: Optional[bool] = None,
    q: Optional[str] = Query(default=None, max_length=80),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    """Kisa kayitlar. ``q`` varsa arama sirasi (tam > on ek > icerme), yoksa kimlik sirasi."""
    rows = adversary.search(q, limit=10_000) if q and q.strip() else adversary.all_groups(include_extra=True)
    if country:
        want = None if country.lower() == adversary.UNKNOWN else country.upper()
        rows = [r for r in rows if r["country"] == want]
    if kind:
        rows = [r for r in rows if r["kind"] == kind]
    if dossier is not None:
        rows = [r for r in rows if r["has_dossier"] == dossier]
    return {"total": len(rows), "adversaries": [_with_kind(r) for r in rows[offset:offset + limit]]}


@router.get("/countries")
def countries(include_extra: bool = True) -> dict[str, Any]:
    return {"countries": adversary.countries(include_extra=include_extra)}


@router.get("/attribution")
def attribution() -> dict[str, Any]:
    """MITRE ATT&CK telif satiri ve lisans metni (arayuzde gosterilmeli)."""
    return adversary.attribution()


@router.get("/{actor}")
def actor_dossier(actor: str) -> dict[str, Any]:
    """Turkce dosya varsa o, yoksa ATT&CK bilgileri ve Ingilizce aciklama; katalog disi aktor turuyle."""
    record = resolve(actor)
    data = adversary.dossier(record["id"])
    data["id"] = record["id"]
    data["kind"] = record["kind"]
    data["kind_tr"] = KIND_TR.get(record["kind"], record["kind"])
    data["group"] = _with_kind(data["group"])
    hand = data.get("dossier") or {}
    for item in hand.get("signature_techniques") or []:
        item["summary_tr"] = technique_brief(item.get("id"))["summary_tr"]
    facts = data.get("facts")
    if facts and facts.get("tactic_profile") is not None:
        # Taktik sayilarinin yanina Turkce adlar (matris sirasiyla); eski sozluk alani aynen kalir.
        facts["tactic_profile_info"] = [{**tactic_brief(k), "count": n} for k, n in facts["tactic_profile"].items()]
    return data


@router.get("/{actor}/sources")
def actor_sources(actor: str) -> dict[str, Any]:
    record = resolve(actor)
    return {"id": record["id"], "sources": adversary.sources(record["id"])}


@router.get("/{actor}/techniques")
def actor_techniques(actor: str) -> dict[str, Any]:
    record = resolve(actor)
    try:
        items = adversary.techniques(record["id"])
    except KeyError:
        items = []
    for item in items:
        item["summary_tr"] = technique_brief(item["id"])["summary_tr"]
        item["tactics_info"] = tactics_info(item.get("tactics"))
    return {"id": record["id"], "techniques": items}


@router.get("/{actor}/style")
def actor_style(actor: str) -> dict[str, Any]:
    """Satranc tarzi ve gerekcesi: hangi taktik ortalamadan ne kadar sapiyor, hangi eksene gidiyor."""
    record = resolve(actor)
    data = style_for(record["id"])
    return {
        "id": record["id"],
        "name": record["name"],
        "label": data["describe"]["label"],
        "describe": data["describe"],
        "weights": data["weights"],
        "neutral": data["neutral"],
        "tactic_profile": data["tactic_profile"],
        "reasoning": data["reasoning"],
        "axis_labels": dict(style.AXIS_LABELS),
        "tactic_labels": dict(style.TACTIC_LABELS),
        "tactics_info": {k: tactic_brief(k) for k in data["tactic_profile"]},
        "analogy_note": style.ANALOGY_NOTE,
    }

"""Teknik matrisi: oyunun evreleri x kullanilan teknikler.

Oyun bir harekat gibi evrelere bolunur (sutunlar); her hucre bir teknigin o
evrede kac kez kullanildigini iki tarafli sayar:

* **kirmizi** -- rakibin sana karsi oynadigi hamlelerde
* **mavi**    -- senin oynadigin hamlelerde

Veri yalnizca hamlede saklanmis alanlardan gelir (evre, kitap bayragi,
kazanma sansi, materyal, ``motifs_played``, ``sacrifice_loss``); motor ya da
veritabani cagrisi yoktur. Teknik kodlari ve adlari ``profiling.intel``
kataloguyla aynidir.

Kurallar:
    evre    her hamle tam bir evreye duser (``stage_of``)
    teknik  her hamle en cok bir teknik tasir: once taktik motif (onem
            sirasiyla ilki), yoksa saglam feda, yoksa sah saldirisi
"""

from __future__ import annotations

from typing import Any, Optional, Sequence

from core.tactics import MOTIFS
from profiling.intel import (
    LIVE_HIGH,
    LIVE_LOW,
    TTP_CODE,
    TTP_LABEL,
    GameView,
    _book,
    _games,
    _sound_sacrifice,
    _tactical_keys,
)

# ---------------------------------------------------------------------------
# Evreler
# ---------------------------------------------------------------------------

#: Kazanma sansi yoksa sonuc materyalden okunur (hamleyi yapan acisindan, cp).
DECIDED_MATERIAL = 300
#: Evre bilgisi yoksa (eski kayit): bu ply'a kadar acilis, sonrasi orta oyun.
OPENING_PLY = 20

STAGES: list[dict[str, str]] = [
    {"key": "hazirlik", "label": "Hazırlık", "hint": "Teori içindeki hamleler: iki taraf da bilinen yoldan ilerliyor."},
    {"key": "sizma", "label": "Sızma", "hint": "Teoriden çıkış sonrası açılış: ilk bağımsız kararlar."},
    {"key": "catisma", "label": "Çatışma", "hint": "Orta oyun, sonuç hâlâ açık (kazanma şansı %10–90)."},
    {"key": "yarma", "label": "Yarma", "hint": "Orta oyun, bir taraf belirgin üstünlüğü ele geçirmiş."},
    {"key": "final", "label": "Final", "hint": "Oyun sonu, sonuç hâlâ açık."},
    {"key": "sonuc", "label": "Sonuçlandırma", "hint": "Oyun sonu, bir taraf kazanmaya yakın: üstünlüğü sonuca çevirme."},
]
STAGE_KEYS = [s["key"] for s in STAGES]


def _decided(m: dict[str, Any]) -> bool:
    """Pozisyon karara baglanmis mi (taraf fark etmez; ayni an iki tarafa ayni evre)."""
    wp = m.get("wp_before")
    if wp is not None:
        return not (LIVE_LOW <= float(wp) <= LIVE_HIGH)
    diff = m.get("material_diff")
    return diff is not None and abs(int(diff)) >= DECIDED_MATERIAL


def _phase(m: dict[str, Any]) -> str:
    phase = m.get("phase")
    if phase in ("opening", "middlegame", "endgame"):
        return str(phase)
    return "opening" if int(m.get("ply") or 0) <= OPENING_PLY else "middlegame"


def stage_of(m: dict[str, Any]) -> str:
    """Hamlenin evresi: kitap > acilis > orta oyun (acik/karar) > final (acik/karar)."""
    if _book(m):
        return "hazirlik"
    phase = _phase(m)
    if phase == "opening":
        return "sizma"
    if phase == "middlegame":
        return "yarma" if _decided(m) else "catisma"
    return "sonuc" if _decided(m) else "final"


# ---------------------------------------------------------------------------
# Teknikler
# ---------------------------------------------------------------------------

#: Siralama: once bitirici, sonra cizgi/geometri, sonra materyal, en sonda girisim.
_ORDER = (
    "mate", "mate_threat", "back_rank", "fork", "double_attack", "pin", "skewer",
    "discovered_attack", "trapped_piece", "hanging_piece", "promotion", "sacrifice", "king_attack",
)
#: Tipik evreler (arayuzde ipucu); sayim her evrede yapilir, hicbir hamle dusmez.
_TYPICAL = {
    "promotion": ("catisma", "yarma", "final", "sonuc"),
    "back_rank": ("catisma", "yarma", "final", "sonuc"),
    "mate": ("sizma", "catisma", "yarma", "final", "sonuc"),
}
TECHNIQUES: list[dict[str, Any]] = [
    {
        "key": key,
        "code": f"T-{TTP_CODE[key]}",
        "label": TTP_LABEL[key],
        "dimension": MOTIFS[key].dimension,
        "tactical": MOTIFS[key].tactical,
        "stages": list(_TYPICAL.get(key, STAGE_KEYS)),
    }
    for key in _ORDER
]
TECHNIQUE_KEYS = [t["key"] for t in TECHNIQUES]
_KNOWN = set(TECHNIQUE_KEYS)


def technique_of(m: dict[str, Any]) -> Optional[str]:
    """Hamlenin kullandigi birincil teknik (yoksa ``None``)."""
    for key in _tactical_keys(m.get("motifs_played")):
        if key in _KNOWN:
            return key
    played = {mo.get("key") for mo in (m.get("motifs_played") or [])}
    # Feda: kayip >= 1,5 piyon ve hamle hata degil; hatali "feda" yalnizca tas birakmaktir.
    if _sound_sacrifice(m):
        return "sacrifice"
    if "king_attack" in played:
        return "king_attack"
    return None


# ---------------------------------------------------------------------------
# Matris
# ---------------------------------------------------------------------------

MAX_EXAMPLES = 5


def _example(g: GameView, m: dict[str, Any]) -> dict[str, Any]:
    return {
        "game_id": g.id, "ply": int(m["ply"]), "san": m.get("san"), "uci": m.get("uci"),
        "fen_before": m.get("fen_before"), "color": m.get("color"), "date": g.date,
        "opponent": g.opponent, "wp_before": None if m.get("wp_before") is None else round(float(m["wp_before"]), 1),
    }


def _matrix(games: list[GameView]) -> dict[str, Any]:
    cells = {(s, t): {"stage": s, "technique": t, "red": 0, "blue": 0, "red_examples": [], "blue_examples": []}
             for s in STAGE_KEYS for t in TECHNIQUE_KEYS}
    stage_moves = {s: {"red": 0, "blue": 0} for s in STAGE_KEYS}
    for g in games:
        for m in g.moves:
            side = "blue" if m.get("is_user") else "red"
            stage = stage_of(m)
            stage_moves[stage][side] += 1
            key = technique_of(m)
            if key is None:
                continue
            cell = cells[(stage, key)]
            cell[side] += 1
            cell[f"{side}_examples"].append(_example(g, m))
    typical = {t["key"]: set(t["stages"]) for t in TECHNIQUES}
    out_cells = []
    for (s, t), cell in cells.items():
        for side in ("red", "blue"):
            # En yeni once; oyunlar tarih sirasinda geldigi icin sondan alinir.
            cell[f"{side}_examples"] = cell[f"{side}_examples"][::-1][:MAX_EXAMPLES]
            n = stage_moves[s][side]
            cell[f"{side}_per_100"] = round(cell[side] / n * 100.0, 2) if n else None
        cell["typical"] = s in typical[t]
        out_cells.append(cell)

    by_stage = {s: {"red": 0, "blue": 0, "red_moves": stage_moves[s]["red"], "blue_moves": stage_moves[s]["blue"]}
                for s in STAGE_KEYS}
    by_technique = {t: {"red": 0, "blue": 0} for t in TECHNIQUE_KEYS}
    for c in out_cells:
        for side in ("red", "blue"):
            by_stage[c["stage"]][side] += c[side]
            by_technique[c["technique"]][side] += c[side]
    red = sum(v["red"] for v in by_stage.values())
    blue = sum(v["blue"] for v in by_stage.values())
    peak = max([c["red"] for c in out_cells] + [c["blue"] for c in out_cells] + [0])
    return {
        "stages": [dict(s) for s in STAGES],
        "techniques": [dict(t, stages=list(t["stages"])) for t in TECHNIQUES],
        "cells": out_cells,
        "totals": {
            "games": len(games), "moves": sum(len(g.moves) for g in games),
            "red": red, "blue": blue, "max_cell": peak,
            "by_stage": by_stage, "by_technique": by_technique,
        },
        "game_ids": [g.id for g in games],
    }


def build(moves: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Iki tarafli hamle listesinden (``include_opponent=True``) teknik matrisi."""
    return _matrix(_games(moves))


def for_game(moves: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Tek oyunun matrisi (gorev sonu raporu). Birden fazla oyun gelirse ilki alinir."""
    games = _games(moves)
    report = _matrix(games[:1])
    report["game_id"] = games[0].id if games else None
    return report

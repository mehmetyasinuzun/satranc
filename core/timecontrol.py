"""Sure kontrolu ayristirma ve hiz siniflandirma (tek kaynak).

PGN ``TimeControl`` basliklari: ``300+3`` (canli), ``1/86400`` (yazismali:
hamle basina saniye), ``-`` (sinirsiz), ``?`` (bilinmiyor).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

_LIVE = re.compile(r"^\s*(\d+)(?:\+(\d+))?\s*$")
_CORR = re.compile(r"^\s*\d+/(\d+)\s*$")

#: Arayuzde ve filtrelerde kullanilan hiz sozlugu.
SPEEDS: dict[str, str] = {
    "ultrabullet": "Ultra kurşun",
    "bullet": "Kurşun",
    "blitz": "Yıldırım",
    "rapid": "Hızlı",
    "classical": "Klasik",
    "correspondence": "Yazışmalı",
    "untimed": "Süresiz",
}


@dataclass(frozen=True, slots=True)
class TimeControl:
    kind: str                 # live | correspondence | untimed | unknown
    base: Optional[int] = None
    inc: int = 0
    per_move: Optional[int] = None

    @property
    def speed(self) -> Optional[str]:
        if self.kind == "correspondence":
            return "correspondence"
        if self.kind == "untimed":
            return "untimed"
        if self.kind != "live" or self.base is None:
            return None
        total = self.base + 40 * self.inc
        if total < 30:
            return "ultrabullet"
        if total < 180:
            return "bullet"
        if total < 480:
            return "blitz"
        if total < 1500:
            return "rapid"
        return "classical"

    @property
    def has_clock(self) -> bool:
        return self.kind == "live" and self.base is not None

    @property
    def label(self) -> str:
        if self.kind == "live" and self.base is not None:
            minutes = self.base / 60
            base = f"{minutes:g}" if minutes >= 1 else f"{self.base}sn"
            return f"{base}+{self.inc}"
        if self.kind == "correspondence" and self.per_move:
            return f"{self.per_move // 86400} gün/hamle"
        if self.kind == "untimed":
            return "süresiz"
        return "?"


def parse(value: Optional[str]) -> TimeControl:
    if not value:
        return TimeControl("unknown")
    text = str(value).strip()
    if text in ("-", ""):
        return TimeControl("untimed")
    match = _LIVE.match(text)
    if match:
        return TimeControl("live", int(match.group(1)), int(match.group(2) or 0))
    match = _CORR.match(text)
    if match:
        return TimeControl("correspondence", per_move=int(match.group(1)))
    return TimeControl("unknown")

"""Aralikli tekrar (SM-2 uyarlamasi).

Hem taktik bulmacalari hem acilis kartlari ayni zamanlayiciyi kullanir.
Satranca ozgu iki uyarlama var:

* Yanlis cevap kartı **ayni oturumda** tekrar getirir (``interval = 0``),
  cunku bir motifi yanlis yaptiktan hemen sonra dogrusunu gormek ogreticidir.
* Cevap suresi kaliteye katilir: dogru ama cok yavas cevap, ezberin
  oturmadigini gosterir ve araligi kisaltir.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from core import config

EASE_MIN = 1.3
EASE_MAX = 2.7
EASE_DEFAULT = 2.5

#: Dogru cevap icin "hizli" sayilan ust sinir (ms).
FAST_MS = int(config.get("srs.fast_ms", 8_000))
#: Dogru ama bu surenin uzerindeyse zorlanmis sayilir (ms).
SLOW_MS = int(config.get("srs.slow_ms", 30_000))


@dataclass(slots=True)
class Schedule:
    """Bir tekrardan sonraki yeni zamanlama."""

    reps: int
    lapses: int
    ease: float
    interval_days: float
    quality: int

    def to_dict(self) -> dict[str, object]:
        return {
            "reps": self.reps,
            "lapses": self.lapses,
            "ease": round(self.ease, 2),
            "interval_days": round(self.interval_days, 2),
            "quality": self.quality,
            "next_in": describe_interval(self.interval_days),
        }


def quality_from_result(
    correct: bool, ms_spent: Optional[int] = None, hints_used: int = 0
) -> int:
    """Sonucu SM-2 kalite puanina (0-5) cevirir."""
    if not correct:
        return 1 if hints_used else 2
    if ms_spent is None:
        return 4
    if ms_spent <= FAST_MS and not hints_used:
        return 5
    if ms_spent >= SLOW_MS or hints_used:
        return 3
    return 4


def review(
    reps: int,
    lapses: int,
    ease: float,
    interval_days: float,
    correct: bool,
    ms_spent: Optional[int] = None,
    hints_used: int = 0,
) -> Schedule:
    """SM-2 ile yeni zamanlamayi hesaplar.

    * Yanlis cevap kartı ``relearn_minutes`` sonra geri getirir (yeniden
      ogrenme adimi); hemen tekrar etmek ezberi degil kisa sureli bellegi olcer.
    * Dogru cevap araligi **asla kisaltmaz**; zorlanilan dogru (kalite 3) yalnizca
      daha yavas buyutur. Eski surumde kolaylik tabana yaklasinca aralik her
      dogru cevapta kuculuyordu.
    """
    quality = quality_from_result(correct, ms_spent, hints_used)
    ease = ease if ease and ease > 0 else EASE_DEFAULT

    if quality < 3:
        relearn = float(config.get("srs.relearn_minutes") or 10) / 1440.0
        return Schedule(
            reps=0,
            lapses=lapses + 1,
            ease=max(EASE_MIN, ease - 0.20),
            interval_days=relearn,
            quality=quality,
        )

    delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)
    new_ease = max(EASE_MIN, min(EASE_MAX, ease + delta))

    base = interval_days if interval_days and interval_days >= 1 else 0.0
    if reps <= 0:
        new_interval = 1.0
    elif reps == 1:
        new_interval = 3.0 if quality >= 4 else 2.0
    else:
        growth = new_ease if quality >= 4 else 1.0 + (new_ease - 1.0) * 0.6
        new_interval = max(base + 1.0, base * growth)

    return Schedule(
        reps=reps + 1,
        lapses=lapses,
        ease=new_ease,
        interval_days=min(new_interval, 365.0),
        quality=quality,
    )


def describe_interval(days: float) -> str:
    """Araligi Turkce okunur hale getirir."""
    if days <= 0:
        return "bu oturumda tekrar"
    if days < 1 / 24:
        return f"{max(1, round(days * 1440))} dakika sonra"
    if days < 1:
        return "bugün içinde"
    if days < 2:
        return "yarın"
    if days < 14:
        return f"{days:.0f} gün sonra"
    if days < 30:
        return f"{days / 7:.0f} hafta sonra"
    if days < 365:
        return f"{days / 30:.1f} ay sonra"
    return f"{days / 365:.1f} yıl sonra"

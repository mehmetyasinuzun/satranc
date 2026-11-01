"""Merkezi yapilandirma.

Butun ayarlanabilir sayilar (motor seritleri, analiz profilleri, hamle sinifi
esikleri, metrik yarilanma noktalari, sunucu portu) burada tek yerde durur.
Varsayilanlar ``DEFAULTS`` icindedir; proje kokundeki istege bagli
``satranc.toml`` dosyasi bunlarin ustune yazilir. Ornek:

    [engine]
    batch_engines = 6
    interactive_engines = 2

    [classify]
    blunder = 18.0

Ortam degiskenleri en son uygulanir: ``STOCKFISH_PATH``, ``SATRANC_DB``,
``SATRANC_PORT``, ``SATRANC_CONFIG`` (farkli bir toml yolu).
"""

from __future__ import annotations

import copy
import os
import threading
import tomllib
from typing import Any

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

DEFAULTS: dict[str, Any] = {
    "server": {"host": "127.0.0.1", "port": 8733},
    "database": {"path": os.path.join(ROOT, "data", "satranc.db")},
    "engine": {
        "path": None,
        "batch_engines": None,          # None = cpu - 3 (en fazla 8)
        "interactive_engines": 2,
        "interactive_threads": 2,
        "hash_mb": 128,
    },
    "analysis": {
        "default_profile": "standard",
        "import_profile": "scan",
        "play_profile": "standard",
        # Ikinci gecis: sig analizde supheli gorunen hamleler bir kademe
        # daha derin yeniden aranir. Esik kazanma-olasiligi puanidir.
        "refine_threshold_wp": 4.0,
        "profiles": {
            "scan": {"depth": 12, "movetime_ms": 110, "multipv": 2,
                     "label": "Hızlı tarama", "ms_per_ply": 120},
            "standard": {"depth": 18, "movetime_ms": 400, "multipv": 3,
                         "label": "Standart", "ms_per_ply": 420},
            "deep": {"depth": 24, "movetime_ms": 1500, "multipv": 4,
                     "label": "Derin", "ms_per_ply": 1500},
        },
    },
    "classify": {
        "blunder": 20.0,
        "mistake": 10.0,
        "inaccuracy": 5.0,
        "good": 2.0,
        "critical_gap": 15.0,
        "sacrifice_see": -150,
        # Kitap hamlesi sayilmasi icin bile motorun izin verdigi en fazla kayip;
        # aksi halde 2.g4?? gibi tuzak hatlari "kitap" diye gecer.
        "book_max_loss": 8.0,
    },
    "profile": {
        # Bir boyutun "guvenilir" sayilmasi icin gereken en az OYUN sayisi.
        "reliable_games": 8,
        "full_confidence_games": 20,
        # Kucuk orneklemde oranlari bu kadar sanal gozlemle onsele cek.
        "prior_strength": 6.0,
    },
    "puzzles": {
        "min_gap": 12.0,
        "min_swing": 15.0,
        "alternative_tolerance": 5.0,
        "max_solution_plies": 7,
    },
    "srs": {
        "fast_ms": 8000,
        "slow_ms": 30000,
        "new_per_day": 20,
        "relearn_minutes": 10,
    },
    "tablebase": {
        "enabled": True,
        "max_probes_per_game": 24,
    },
}

_lock = threading.Lock()
_config: dict[str, Any] | None = None


def _merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _merge(base[key], value)
        else:
            base[key] = value
    return base


def load() -> dict[str, Any]:
    """Yapilandirmayi (yeniden) yukler."""
    global _config
    with _lock:
        data = copy.deepcopy(DEFAULTS)
        path = os.environ.get("SATRANC_CONFIG") or os.path.join(ROOT, "satranc.toml")
        if os.path.isfile(path):
            with open(path, "rb") as handle:
                _merge(data, tomllib.load(handle))
        if os.environ.get("STOCKFISH_PATH"):
            data["engine"]["path"] = os.environ["STOCKFISH_PATH"]
        if os.environ.get("SATRANC_DB"):
            data["database"]["path"] = os.environ["SATRANC_DB"]
        if os.environ.get("SATRANC_PORT"):
            data["server"]["port"] = int(os.environ["SATRANC_PORT"])
        _config = data
        return data


def get(dotted: str, default: Any = None) -> Any:
    """``get("engine.hash_mb")`` gibi noktali anahtarla okur."""
    data = _config if _config is not None else load()
    node: Any = data
    for part in dotted.split("."):
        if not isinstance(node, dict) or part not in node:
            return default
        node = node[part]
    return node


def snapshot() -> dict[str, Any]:
    """Arayuzde gostermek icin yapilandirmanin kopyasi."""
    data = _config if _config is not None else load()
    return copy.deepcopy(data)

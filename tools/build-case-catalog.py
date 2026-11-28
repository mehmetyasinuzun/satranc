"""Vaka katalogunu onceden hesaplar: training/case_catalog.json (#24).

Katalog her kurulabilir soru maddesini kurarak sayildigi icin canli hesap yavastir.
Bu betik ayni sayimi bir kez yapar ve girdilerin parmak iziyle birlikte yazar;
``training.cases.catalog`` parmak izi tutarsa dosyayi okur, tutmazsa canli sayar.

Calistirma:  .venv/bin/python tools/build-case-catalog.py
(training/cases.py ya da data/adversaries/*.json degisince yeniden calistirin;
tests/test_cases.py eskimis dosyayi yakalar.)
"""

from __future__ import annotations

import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from training import cases  # noqa: E402


def main() -> None:
    started = time.time()
    data = {"note": "tools/build-case-catalog.py ile uretildi; elle duzenlemeyin.",
            "fingerprint": cases.catalog_fingerprint(), "catalog": cases.count_catalog()}
    with open(cases.CATALOG_PATH, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1, sort_keys=True)
        fh.write("\n")
    print(f"{os.path.relpath(cases.CATALOG_PATH, ROOT)} yazildi: toplam {data['catalog']['total']} "
          f"({time.time() - started:.1f} sn)")


if __name__ == "__main__":
    main()

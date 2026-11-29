"""Rehber verisini (data/tutorial/*.json) arayuzun okuyacagi yere kopyalar: web/static/data/tutorial/.

Tek kaynak data/tutorial'dir; kopyalar elle duzenlenmez. tests/test_tutorial.py kopyalarin kaynakla
birebir ayni oldugunu denetler. Kullanim: python3 tools/sync-tutorial.py
"""
import os
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "tutorial")
DST = os.path.join(ROOT, "web", "static", "data", "tutorial")
FILES = ("anchors.json", "first-mission.json", "how-to-play.json")

if __name__ == "__main__":
    os.makedirs(DST, exist_ok=True)
    for name in FILES:
        shutil.copyfile(os.path.join(SRC, name), os.path.join(DST, name))
        print(f"{name} -> {os.path.relpath(DST, ROOT)}")

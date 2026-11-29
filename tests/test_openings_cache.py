"""Acilis kitabi onbellegi: imza icerikten, zaman damgasindan degil (P29).

Tarayici surumunde dosyalar arsivden zaman damgasi 0 ile acilir; eski imza buna bakip
onbellegi her acilista gecersiz sayiyordu (kitap ~2,4 sn'de bastan kuruluyordu).
"""
import os
import shutil

from core import openings


def _copy(tmp_path):
    target = tmp_path / "openings"
    target.mkdir()
    for name in os.listdir(openings.DATA_DIR):
        if name.endswith(".tsv"):
            shutil.copy(os.path.join(openings.DATA_DIR, name), target / name)
    return target


def test_signature_ignores_mtime_and_follows_content(tmp_path, monkeypatch):
    original = openings.OpeningBook()._signature()
    target = _copy(tmp_path)
    monkeypatch.setattr(openings, "DATA_DIR", str(target))
    for name in os.listdir(target):
        os.utime(target / name, (0, 0))  # arsivden cikmis gibi
    assert openings.OpeningBook()._signature() == original
    with open(target / "a.tsv", "a", encoding="utf-8") as fh:
        fh.write("\n")
    assert openings.OpeningBook()._signature() != original


def test_cache_is_used_after_mtime_reset(tmp_path, monkeypatch):
    target = _copy(tmp_path)
    monkeypatch.setattr(openings, "DATA_DIR", str(target))
    monkeypatch.setattr(openings, "CACHE_PATH", str(target / "_index.json"))
    built = openings.OpeningBook().load()  # tsv'den kurar ve onbellegi yazar
    for name in os.listdir(target):
        os.utime(target / name, (0, 0))
    again = openings.OpeningBook()
    monkeypatch.setattr(again, "_load_tsv", lambda: (_ for _ in ()).throw(AssertionError("onbellek kullanilmadi")))
    again.load()
    assert again.size == built.size > 1000

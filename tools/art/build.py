"""Sahne plakalarini yeniden uretir: derler, cizer, WebP yazar.

    python tools/art/build.py            hepsi (4 cekirdekte ~10 dk)
    python tools/art/build.py iceride    tek sahne
    python tools/art/build.py --deneme   kucuk ve hizli, gecici klasore

Gereken: g++ ve Pillow. Site bunlara ihtiyac duymaz; web/static/img/sahne altindaki dosyalar depodadir.
"""
import pathlib
import subprocess
import sys
import tempfile

from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE.parents[1] / "web" / "static" / "img" / "sahne"


def main(argv: list[str]) -> None:
    draft = "--deneme" in argv
    keys = [a for a in argv if not a.startswith("--")]
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="sahne-"))
    out = tmp if draft else OUT
    out.mkdir(parents=True, exist_ok=True)
    flags = ["-O3", "-ffast-math", "-march=native", "-std=c++17", "-pthread"]
    subprocess.run(["g++", *flags, str(HERE / "plates.cpp"), "-o", str(tmp / "plates")], check=True)
    width = 480 if draft else 1280
    subprocess.run([str(tmp / "plates"), str(tmp), str(width), *keys], check=True)
    for ppm in sorted(tmp.glob("*.ppm")):
        plate = Image.open(ppm).resize((width, width * 3 // 8), Image.LANCZOS)
        target = out / f"{ppm.stem}.webp"
        plate.save(target, "WEBP", quality=50, method=6)
        ppm.unlink()
        print(f"{target}  {target.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main(sys.argv[1:])

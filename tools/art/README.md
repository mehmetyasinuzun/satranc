# Sahne çizimleri

Öğren bölümündeki 23 çizim (`web/static/img/sahne/*.webp`) buradaki kodla üretilir. Hazır görsel, stok fotoğraf ya da
üretken model kullanılmaz; her kare bu depodan yeniden çizilebilir.

1. `scenes.h` sahneyi üç boyutlu kurar: kamera, ışıklar, kapalı yüzeyler. Kişiler `people.h`, dekor `props.h` içindedir.
2. `engine.h` ışığı, gölgeyi, yansımayı ve havadaki ışık huzmesini hesaplar.
3. Aynı dosyadaki `ink` bunu mürekkebe çevirir: lavi, forma sarılan gravür taraması, kalınlığı değişen kontur, kâğıt dokusu.

```bash
python tools/art/build.py --deneme iceride
```

Yalnız `g++` ve Pillow gerekir. Site bunlara ihtiyaç duymaz. Hareketli katman `web/static/js/ui/scenes.js` içindedir;
koordinatları çizimin yarı ölçeğindedir (640x240), kamera değişirse orası da değişmelidir.

## Ne değişti?

<!-- Kısaca: ne, neden. İlgili konu varsa: "Kapatır #123" -->

## Nasıl denendi?

- [ ] `.venv/bin/python -m pytest -q --ignore=tests/test_ui.py`
- [ ] `.venv/bin/python -m pytest -q tests/test_ui.py` (arayüz değiştiyse)
- [ ] `npm run build && npm run smoke` (tarayıcı sürümünü etkiliyorsa)
- [ ] Arayüz değiştiyse dar (360–375 px) ve geniş ekranda, iki temada bakıldı

## Bilgi kuralları (veri ya da metin değiştiyse)

- [ ] Gerçek gruplar hakkındaki her yeni ifade bir kaynağa bağlı; kaynağı olmayan alan boş kaldı
- [ ] Kaynağın ihtiyat ifadesi ("suspected", "likely"...) korundu
- [ ] Kurgu metni kurgu olarak etiketli; gerçek bir gruba kaynaksız eylem yüklenmedi
- [ ] Türetilen veri araçla yeniden üretildi (`tools/build-adversaries.py`, `tools/techniques-tr.py sync`) ve elle düzenlenmedi

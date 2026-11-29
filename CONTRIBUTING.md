# Katkı rehberi

Durum Odası'na katkı vermek istediğin için teşekkürler. Bu belge projeyi nasıl çalıştıracağını,
değişikliği nasıl deneyeceğini ve oyundaki bilgileri nasıl dürüst tuttuğumuzu anlatır.

## Önce bir konu aç

Küçük düzeltmeler dışında önce bir konu (issue) aç ya da [Tartışmalar](https://github.com/mehmetyasinuzun/satranc/discussions)
bölümünde sor. Hazır şablonlar var:

- **Hata bildirimi:** bir şey çalışmıyorsa; tarayıcıyı ve cihazı mutlaka yaz.
- **Özellik önerisi:** yeni bir fikir.
- **Bilgi doğruluğu bildirimi:** bir tehdit grubu, teknik ya da devlet birimi hakkındaki bilgi yanlışsa
  (aşağıya bak).

## Projeyi çalıştırmak

Kurulum ve çalıştırma adımları [README](README.md#yerelde-çalıştırma) içinde. Kısaca:

- Tarayıcı sürümü: `npm ci`, `npm run build`, `npx wrangler dev`.
- Yerel sunucu: Python 3.12 sanal ortamı, `pip install -r requirements.txt`, `./run.sh`
  (Stockfish kurulu olmalı).

Yeni bir bağımlılık (Python ya da npm paketi) eklemeden önce konuda konuş: tarayıcı sürümü
Pyodide'de çalıştığı için her paket orada da çalışmak zorunda.

## Testler

Değişikliğini göndermeden önce:

```bash
.venv/bin/python -m pytest -q --ignore=tests/test_ui.py
```

Arayüzü değiştirdiysen ayrıca arayüz denetimi (başlıksız Chrome gerekir):

```bash
.venv/bin/python -m pytest -q tests/test_ui.py
```

Tarayıcı sürümünü etkileyen bir değişiklikte:

```bash
npm run build && npm run smoke
```

Playwright tarayıcı testleri (`npm run e2e`) için README'deki "Tarayıcı testleri" bölümüne bak.

Arayüz kodu için birkaç kural testlerle denetlenir (`tests/test_frontend.py`): renkler yalnızca
`web/static/css/tokens.css` içindeki tokenlardan, hareket süreleri tokenlardan, kullanılan her ikon
tanımlı. Arayüz metni çeviri kokmayan, doğal Türkçe olmalı.

## Bilgi kuralları

Oyunun temel kuralı: **uydurma yok.** Gerçek tehdit grupları hakkındaki her bilgi bir kaynağa
dayanır. Ayrıntılar [docs/veri-kaynaklari.md](docs/veri-kaynaklari.md) içinde; özet:

1. **Kaynak zorunlu.** Türkçe dosyalardaki (`data/adversaries/dossiers-tr.json`) her ifadenin bir
   `cite` listesi vardır: grubun ATT&CK sayfası (`attack`), gruba atfedilmiş bir kampanya
   (`attack:C0024` gibi) ya da grubun ATT&CK kaynak listesindeki bir rapor anahtarı. Testler bunu
   her grup için denetler.
2. **İhtiyat korunur.** Kaynak "suspected", "likely", "assessed" diyorsa Türkçe metin de ihtiyatlı
   kalır. Bir şüphe kesin bilgiye çevrilmez; yalnızca hedef olarak geçen bir ülke atıf sayılmaz.
3. **Bilinmeyen bilinmiyor kalır.** Kaynağı olmayan alan boş bırakılır.
4. **Kurgu etiketlidir.** Görev senaryoları `data/campaign/story.json` içindedir ve oyunda kurgu
   olarak işaretlenir; bu dosyaya gerçek gruplar hakkında bilgi yazılmaz.
5. **Türetilen veri elle düzenlenmez.** `data/adversaries/attack-groups.json`, ATT&CK STIX
   paketinden `tools/build-adversaries.py` ile üretilir; teknik sözlüğünün türetilen alanları
   `tools/techniques-tr.py sync` ile yazılır.

## Yanlış bir bilgiyi bildirmek

"Bilgi doğruluğu bildirimi" şablonunu kullan ve şunları yaz:

- hangi grup ya da teknik (ATT&CK kimliği, ör. `G0007`, `T1566.001`),
- oyunda şu an yazan metin ve nerede gördüğün,
- doğrusu,
- bunu gösteren **kaynak** (adres ve mümkünse ilgili cümle).

Kaynağı olmayan düzeltmeler eklenmez. Kaynak ATT&CK ile çelişiyorsa iki görüş de kaynaklarıyla
birlikte değerlendirilir.

## Değişiklik göndermek

- Her değişiklik ayrı bir dalda, açıklayıcı bir çekme isteğiyle (pull request) gelsin; şablondaki
  denetim listesini doldur.
- Commit mesajları Türkçe ve kısa olsun: ne değişti, neden.
- Veri dosyalarında yapılan her değişiklik, ilgili testlerin geçtiği halde gönderilmeli.

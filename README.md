# Durum Odası: satranç tahtasında tehdit istihbaratı

Siber tehdit istihbaratını (CTI) sıfırdan öğreten bir oyun. Hiçbir şey bilmeden gelebilirsin:
**Öğren** bölümü tek bir hikâyeyi 20 saniyelik kartlarla anlatır, satranç ise öğrendiğini
denediğin yerdir. Seferde karşındaki her rakip,
MITRE ATT&CK'te kayıtlı gerçek bir tehdit grubu; tahtada onun kayıtlı tekniklerinden
türetilen bir tarzla oynuyor. Türkiye'deki üssünden başlayıp gerçek bir dünya haritası
üzerinde bölüm bölüm ilerliyorsun, her görevden önce düşmanın kaynaklı dosyasını okuyorsun,
oyun sırasında hamlesini tahmin edip planını beyan ediyorsun, sonunda da tahtada olanın
kayıtlardaki davranışla nasıl örtüştüğünü görüyorsun.

**Oyna:** https://satranc.mehmetyasinuzun.com.tr (kurulum yok; tarayıcıda çalışır, veri cihazında kalır)

Sürümler ve değişiklikler: [CHANGELOG.md](CHANGELOG.md) · Oyun rehberi: [docs/oyun-rehberi.md](docs/oyun-rehberi.md)

Oyunun temel kuralı: **uydurma yok.** Düşmanlar hakkındaki her bilgi bir kaynağa
bağlıdır; kaynağı olmayan alan "bilinmiyor" yazar. Görev senaryoları kurgudur ve
her yerde kurgu olarak etiketlenir. Hamle değerlendirmesi Stockfish'ten, yorum ve
ölçümler kural tabanlı koddan gelir; oyunda dil modeli kullanılmaz.

---

## İçindekiler

- [Oyunda neler var](#oyunda-neler-var)
- [Bilgi nasıl dürüst tutuluyor](#bilgi-nasıl-dürüst-tutuluyor)
- [Nasıl çalışıyor](#nasıl-çalışıyor)
- [Yerelde çalıştırma](#yerelde-çalıştırma)
- [Testler](#testler)
- [Proje yapısı](#proje-yapısı)
- [Atıflar ve lisanslar](#atıflar-ve-lisanslar)

---

## Oyunda neler var

### Öğren: Poyraz Dosyası

Bir limana yapılan saldırının bir haftalık kurgu hikâyesi. **5 perde, 22 sahne, 168 kart.**

- **Kısa kartlar.** Her bilgi 15-20 saniyede okunur, hemen ardından küçük bir soru gelir (eşleştir,
  sırala, kayıtta şüpheliyi bul, sorguyu kur). Beş kartta bir mola, aralıklı tekrar ve kaynak bağlantısı.
- **Konular.** Ağın dili, kimlik avı ve sosyal mühendislik, karanlık ağ, OSINT, Google operatörleri,
  RSS ve Telegram botları, web açıkları, parola, kablosuz ağ, tünel, SOC, IOC, ATT&CK araştırması,
  sinyal istihbaratı, hizmet engelleme, fidye ve rapor.
- **Tahtada dene.** Kartların ardından aynı düşünce bir satranç konumunda; 22 görev, yanlış hamlede nedeni, doğruda
  "Tahtada / Ağda" dersi.
- **Dosya masası.** Baştan sona incelenen 8 kurgu kayıt (e-posta, pasif DNS, web sunucusu, kimlik doğrulama, süreç, ağ,
  fidye, son rapor): satır işaretle, süz, adresi yaz, raporu kapat. İlk yanlışta ipucu, ikincide cevap.
- **Sahada.** Sahnede gördüğün teknikleri kullanan gerçek grup önerilir; ona karşı oynarken tanıdığın teknikler çıkar.
- **Ölçüm.** Başta ve sonda on soru, gün aşırı hatırlama oranı ve beş basamak. Sonuçlar cihazda kalır.
- **Karakter özgürlüğü.** Her sahne bir kararla biter: siyah, gri ya da beyaz şapka. İtibar, kirli para ve
  bıraktığın iz değişir; hikâyenin sonu buna göre yazılır. En iyi beyaz son, saldırganın yöntemini de öğreneni bekler.
- **Alet dolabı.** 85 gerçek araç: hangi iş için, neden o ve savunmanın gördüğü iz. Saldırı araçlarında
  kullanım komutu bilerek yoktur.
- **Teknik gezgini ve defter.** ATT&CK'i taktik taktik gez; öğrendiğin her kart defterinde durur.

### Sefer

Türkiye'deki üsten başlayan, **7 bölümlük** bir harekât (üs bölümü ve 6 dönem bölümü).
Bölümler düşmanların kayıtlı tarihlerine göre dolar: ilk bölüm kayıtları 2004–2009'a
uzanan gruplarla açılır, son bölüm 2021 ve sonrasının gruplarıyla biter. Her bölümün
kısa bir ana hattı ve isteğe bağlı yan görevleri vardır; toplam **182 görev**
(95 savunma, 86 saldırı, 1 tatbikat).

- **Üs: Türkiye.** Önce bir tatbikat, ardından kayıtlarda Türkiye'yi hedef aldığı
  yazan gruplara karşı savunma.
- **Harita.** Natural Earth verisinden çizilmiş, 176 ülkelik gerçek bir dünya haritası.
  Siyasi bir harita değildir; hiçbir ülke ya da halk düşman olarak gösterilmez.
- **Görev türleri.** Savunmada siyahsın ve eksik taşla başlarsın; saldırıda beyazsın,
  düşman eksik başlar; tatbikatta taşlar eşittir. Zorluk motor gücünden, saat zorluktan gelir.
- **Kaybetmek çıkmaz sokak değil.** Görev açık kalır, her kayıp rakibi biraz zayıflatır.
- **Puan defteri.** Kazanılan ve harcanan her puan bir satırdır; puanla ipucu, plan ya da ek süre alınır.

### Düşmanlar

**178 MITRE ATT&CK tehdit grubu** (ATT&CK Enterprise v20.1) ve ATT&CK kataloğunda
olmayan **6 devlet siber birimi** (Unit 8200 dahil).

- **178 grubun hepsinin Türkçe dosyası** var: kısa geçmiş, görevi ve hedefleri,
  tarihli operasyonları, imza teknikleri, firmalara göre takma adları. Her cümle
  grubun ATT&CK açıklamasına ya da kaynak listesindeki bir rapora bağlıdır.
- Atfedilen ülke, kaynağın kendi ihtiyat ifadesiyle verilir ("attributed to",
  "suspected"...). Yalnızca hedef olarak geçen bir ülke hiçbir zaman atıf sayılmaz.
- Oyun tarzı, grubun ATT&CK taktik dağılımından türetilen bir **benzetmedir** ve öyle gösterilir.

### Görev akışı

1. **Brifing:** kurgu olay dosyası (etiketli) ve kaynaklı **istihbarat notu**.
2. **Oyun:** insan gibi hata yapan rakibe karşı (aşağıda).
   - **Tahmin:** kritik anlarda rakibin bir sonraki hamlesini (istersen 3–4 hamlelik hattını)
     tahmin edersin; tahmin notlanır.
   - **Plan beyanı:** açılıştan sonra bir kısa, bir uzun vadeli plan seçersin; her hamlenin
     bu plana uyup uymadığı ölçülür.
   - **Alarm:** kazandıran bir an (mat ya da materyal) sezildiğinde süreli bir uyarı çıkar;
     çözüm söylenmez, hamleyi sen bulursun.
   Bu soruların sıklığı oyunu başlatırken seçilir: sorma, ara sıra, sık.
3. **Görev sonu değerlendirmesi:** oyundan ölçülen gerçekler ve açıkça "benzetme" diye
   işaretlenmiş satırlar (tahtadakinin grubun kayıtlı davranışına benzetilmesi).

### Vaka soruları

Dedektif soruları: olay izlerinden (teknikler, hedefler, dönem) düşmanı bulmak; takma ad,
ülke atfı, teknik ve zaman çizelgesi soruları. Her sorunun veriyle sınanan **tek bir
savunulabilir cevabı** vardır; cevaptan sonra neden doğru olduğu, seçtiğin seçeneğin neden
uymadığı ve kaynaklar gösterilir. Aralıklı tekrar (SM-2) yanlış bildiğin düşmanı daha
sık getirir.

### Teknik sözlüğü

Kadronun kullandığı **540 ATT&CK tekniği** (alt teknikler ve üst teknikleriyle) ve
**15 taktik** için Türkçe açıklama: tek satırlık özet, ne olduğu ve saldırganın neden
kullandığı, savunmanın onu nasıl fark ettiği, ATT&CK sayfası. Metinler yalnızca ATT&CK
açıklamasından ve ATT&CK tespit stratejilerinden yazıldı; İngilizce teknik adı yanında
kalır. Oyunda bir teknik koduna dokununca açıklaması açılır.

### İnsan gibi hata yapan rakip

Stockfish'in kendi güç ayarları insanın çevrimiçi derecesiyle aynı ölçekte değildir ve
düşük seviyelerde insanın yaptığı hataları yapmaz. Rakip bu yüzden 600'den 2400'e
**10 seviyeli** bir insan modeliyle oynar (ayrıca "tam güç"): tüm yasal hamleleri puanlar,
çoğunlukla makul oynar, ara sıra insanın gözden kaçıracağı türden büyük bir hata yapar.
Hedef hata oranları Lichess oyuncu istatistiklerinden alınmıştır (kaynaklar
[aşağıda](#araştırma-kaynakları)). Aynı oyun ve aynı hamle her zaman aynı seçimi verir.

### Analiz ve antrenman araçları

Oyunun yanında, oyunlarını inceleyen araçlar da vardır:

| Ekran | Ne var |
|---|---|
| **Dersler** | 6 ünitede 32 açılış dersi; her ders tanış, hatırla, uygula, kurgula adımlarıyla |
| **Oyunların** | Oynanan oyunların hamle hamle incelemesi, kazanma olasılığı kaybıyla hamle notu |
| **Bulmaca** | Kendi hatalarından üretilen, motorla doğrulanmış bulmacalar |
| **Açılışlar** | 3865 açılışlık kitaptan kendi listen ve aralıklı tekrar |
| **Serbest tahta** | Serbest analiz masası: iki tarafı da oyna, motor hatları, teori, durum tablosu |
| **İstihbarat** | Oyunlarından CTI ürünü: öncü göstergeler, saldırı zinciri, TTP kataloğu, rakip hipotezler (ACH) |
| **Gelişimin** | Beceri profili, zayıflık teşhisi, çalışma planı |
| **Aktar** | Lichess, Chess.com ya da PGN'den oyun aktarma |

---

## Bilgi nasıl dürüst tutuluyor

- **Kaynak zorunlu.** Gruplar, teknikler ve kampanyalar MITRE ATT&CK STIX paketinden
  araçla üretilir; Türkçe dosyalardaki her ifade bir kaynak anahtarına bağlıdır ve testler
  bunu 178 grubun hepsinde denetler.
- **İhtiyat korunur.** "Şüpheleniliyor", "büyük olasılıkla" gibi ifadeler kaynakta nasılsa
  öyle kalır; bir şüphe kesin bilgiye çevrilmez.
- **Bilinmeyen bilinmiyor kalır.** Kaynağı olmayan alan boş bırakılır ve "bilinmiyor" yazar.
- **Kurgu etiketlidir.** Görev senaryoları oyun için yazılmış kurgudur; gerçek bilgiler
  ayrı bir istihbarat notunda, kaynaklarıyla gelir. Tarz ve görev sonu benzetmeleri
  "benzetme" diye işaretlenir.
- **Vaka sorularında tek cevap.** Her seçenek veriyle sınanır; bir tekniğin kayıtta
  olmaması "hiç kullanmadı" değil "raporlanmadı" diye anlatılır.

Verinin nereden geldiği ve nasıl yeniden üretildiği: [docs/veri-kaynaklari.md](docs/veri-kaynaklari.md).

---

## Nasıl çalışıyor

**Tarayıcı sürümü (yayındaki site).** Uygulamanın Python kodu [Pyodide](https://pyodide.org)
ile bir Web Worker'da, Stockfish 19 (lite, tek iş parçacıklı WASM) ayrı Worker'larda çalışır.
Sunucu yoktur: oyunların, ilerlemen ve ayarların tarayıcıda (IndexedDB) kalır. Dışarıya
giden istekler ikidir: oyun aktardığında Lichess / Chess.com'un herkese açık oyun API'leri
(senin verdiğin kullanıcı adıyla, token olmadan) ve analizde 7 ya da daha az taşlı
pozisyonlar için Lichess'in oyun sonu tablosu (`tablebase.lichess.ovh`; yalnızca pozisyon
gönderilir). Site çevrimdışı da açılır ve kurulabilir (PWA). Ayarlar → Veri bölümünden
yedek indirip geri yükleyebilirsin.

- `web/browser.py` FastAPI uygulamasını Worker içinde doğrudan çağırır; arka plan işleri sırayla çalışır, motor beklerken gelen istekler yanıtlanır.
- `core/wasm_engine.py` UCI istemcisidir; `core.engine.use_backend` ile alt süreç yerine geçer.
- Python tarafı motoru eşzamanlı beklediği için `SharedArrayBuffer` gerekir; site `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` ile sunulur.
- `main`'e her gönderimde Cloudflare Workers otomatik derler ve yayınlar (`wrangler.jsonc`).

**Yerel sunucu sürümü.** Aynı kod FastAPI sunucusu olarak çalışır, motor yerel Stockfish'tir,
veri `data/satranc.db` (SQLite) dosyasında durur.

**Tasarım kuralı:** tüm satranç mantığı Python tarafında. Tarayıcı arayüzü tahtayı çizer ve
API çağırır; hamle üretmez, yasallık bilmez. Arayüz derleme adımı gerektirmeyen ES
modülleridir; yazı tipleri pakettedir.

---

## Yerelde çalıştırma

### Tarayıcı sürümü

Node.js gerekir.

```bash
npm ci
```

```bash
npm run build
```

```bash
npx wrangler dev
```

`npm run build`, `dist/` klasörünü kurar (arayüz, Pyodide ve paketleri, uygulama paketi,
motor, `_headers`). İlk derlemede Pyodide paketleri ve python-chess indirilir, SHA-256 ile
doğrulanıp `.cache/vendor/` altında saklanır. `npx wrangler dev` `dist/`'i COOP/COEP
başlıklarıyla yerelde sunar.

### Yerel sunucu sürümü

Python 3.12 ve Stockfish gerekir (macOS'ta `brew install stockfish`).

```bash
python3.12 -m venv .venv
```

```bash
.venv/bin/pip install -r requirements.txt
```

```bash
.venv/bin/python cli.py doctor
```

```bash
./run.sh
```

`doctor` motoru, açılış kitabını ve veritabanını denetler. `./run.sh` sunucuyu
http://127.0.0.1:8733 adresinde açar. Stockfish başka bir yerdeyse `STOCKFISH_PATH`
ile göster; diğer ortam değişkenleri `SATRANC_DB`, `SATRANC_PORT`, `SATRANC_CONFIG`
(eşikler ve analiz profilleri için `satranc.toml`).

İlk açılışta profil oluşturulur; örnek oyunlarla kurulu bir **Demo** profili de vardır
(`data/demo/demo_games.pgn`, 12 sentetik oyun). Veriyi sıfırlamak için `data/satranc.db`
dosyasını silmek yeter.

Komut satırından da oyun aktarılıp profil çıkarılabilir; tüm komutlar için:

```bash
.venv/bin/python cli.py --help
```

---

## Testler

```bash
.venv/bin/pip install -r requirements-dev.txt
```

```bash
.venv/bin/python -m pytest -q -n 4 --dist loadfile --ignore=tests/test_ui.py
```

```bash
.venv/bin/python -m pytest -q tests/test_ui.py
```

```bash
npm run smoke
```

- İlk komut test araçlarını kurar. İkincisi Python test takımıdır: taktik regresyonları, API uçları, sefer, vaka
  soruları (tek doğru cevabın veriyle sınanması), düşman verisi ve sözlük denetimleri.
- Üçüncüsü **arayüz denetimi**: denetleyiciyi (`web/static/qa/`) geçici veritabanı ve demo
  verisiyle başlıksız Chrome'da koşturur; her ekranı 360–1440 px genişliklerde ve iki temada
  yatay taşma, adsız düğme, küçük dokunma hedefi, WCAG karşıtlığı, konsol hatası gibi
  sorunlar için tarar. "hata" düzeyi bulgu testi düşürür, rapor `data/ui-denetim.json`.
  Yalnız bazı ekranlar için: `SATRANC_QA_EKRAN=pano,oyna SATRANC_QA_GENISLIK=480`.
- `npm run smoke` tarayıcı sürümünü Node içinde uçtan uca dener (gerçek Pyodide ve WASM
  motor); önce `npm run build` gerekir.

### Tarayıcı testleri

`e2e/` klasöründeki Playwright testleri tarayıcı sürümünü gerçek motorlarda uçtan uca dener: WebKit (Safari'nin motoru) iPhone dikey ve yatay ile iPad, Chromium Android telefon (Pixel 7), Firefox masaüstü, Chromium 1280×800 ve 1920×1080. Telefon ve tablette dokunma, masaüstünde fare ve klavye kullanılır.

```bash
npx playwright install chromium webkit firefox
```

```bash
npm run e2e
```

```bash
E2E_URL=https://satranc.mehmetyasinuzun.com.tr npm run e2e
```

```bash
npm run e2e -- --project=webkit-iphone e2e/03-input.spec.mjs
```

- Tarayıcılar bir kez kurulur (kullanıcı önbelleğine iner). `npm run e2e` önce `npm run build` ister; `dist/`'in bir kopyasını COOP/COEP başlıklarıyla sunar ve dener. `E2E_URL` ile yayındaki siteye karşı, son örnekteki gibi tek profil ve tek senaryoyla da koşturulabilir.
- Senaryolar: soğuk açılış ve yeni sürüm bildirimi, ilk açılıştan ilk göreve, gerçek girdiyle oyun (dokunma, sürükle-bırak, klavye, ön-hamle, terfi, tahtayı çevirme), görev özellikleri (tahmin, plan, alarm, terk), yön değişimi ve %200 metin, kalıcılık ve yedek, diğer ekranlar, başarım.
- Çıktılar `e2e-output/` altında (depoya girmez): `summary.md` (geçti/kaldı matrisi, bulgular, ölçümler), `shots/<profil>/` ekran görüntüleri, `metrics/` ham ölçümler, `html/` Playwright raporu.
- Testler bir bulgu bulunca hemen durmaz: bulgu önem derecesiyle (`kritik`, `yuksek`, `orta`, `dusuk`) kaydedilir; yalnız kritik bulgular testi kırar.
- `E2E_URL` ile yayındaki siteye bağlanırken hiçbir şey sunucuya yazılmaz; veri yalnız test tarayıcısının kendi deposuna gider. Yeni sürüm bildirimi testi yalnız yerelde çalışır.
- WebKit ve Firefox'ta Playwright çok adımlı dokunma göndermez: oralarda dokunarak sürükleme, sayfada `pointerType: "touch"` işaretçi olaylarıyla taklit edilir. Sanal klavye ve iPhone güvenli alanı da taklit edilemez; klavye görünür alanı kısaltarak, güvenli alan stil kuralları okunarak denetlenir.

---

## Proje yapısı

```
core/        satranç ve veri çekirdeği
             engine.py, wasm_engine.py   Stockfish havuzu (yerel süreç ya da tarayıcıda WASM)
             humanlike.py                insan gibi hata yapan rakip modeli
             style.py                    oyun tarzı (ATT&CK taktiklerinden benzetme)
             adversary.py                düşman kadrosu, dosyalar, teknik sözlüğü okuma API'si
             forecast.py, intent.py      tahmin ve plan beyanı
             openings.py, opening_tree.py açılış kitabı ve ağacı
             analyzer.py, annotate.py, tactics.py, features.py   analiz ve Türkçe yorum
training/    academy.py, learn/ (Öğren hikâyesi, kartlar, araçlar), campaign.py (sefer), cases.py (vaka soruları), path.py (patika),
             puzzles.py, repertoire.py, srs.py (aralıklı tekrar)
profiling/   db.py (SQLite), metrics.py, diagnose.py, intel.py, matrix.py
ingest/      Lichess / Chess.com / PGN aktarımı
web/         app.py (FastAPI), routes/ (uçlar), browser.py (tarayıcı köprüsü),
             static/ (arayüz: js/, css/, fonts/, pieces/, data/world.json, qa/), pwa/
data/        adversaries/   ATT&CK kadrosu, Türkçe dosyalar, katalog dışı birimler,
                            teknik sözlüğü, MITRE lisansı
             campaign/      sefer kuralları (campaign.json) ve anlatı (story.json)
             openings/      açılış kitabı (TSV)
             demo/          demo oyunları
tools/       build-web.mjs (tarayıcı derlemesi), smoke.mjs, build-adversaries.py,
             techniques-tr.py, build-world-map.py
tests/       Python testleri;  e2e/  Playwright tarayıcı testleri
docs/        veri-kaynaklari.md
```

---

## Atıflar ve lisanslar

| Bileşen | Kullanım | Lisans | Kaynak |
|---|---|---|---|
| MITRE ATT&CK® Enterprise v20.1 | Tehdit grupları, teknikler, taktikler, kampanyalar | MITRE ATT&CK lisansı ([`data/adversaries/LICENSE-MITRE-ATTACK.txt`](data/adversaries/LICENSE-MITRE-ATTACK.txt)) | [attack-stix-data](https://github.com/mitre-attack/attack-stix-data) |
| Stockfish 19 (stockfish.js 19.0.1, lite tek iş parçacıklı WASM) | Tarayıcıdaki motor (`dist/engine/`) | GPL-3.0 (lisans metni `dist/engine/Copying.txt`, kaynak kod yönergeleri `dist/engine/SOURCE.txt`) | [stockfish.js v19.0.1](https://github.com/nmrugg/stockfish.js/tree/v19.0.1), [Stockfish sf_19](https://github.com/official-stockfish/Stockfish/tree/sf_19), [npm: stockfish](https://www.npmjs.com/package/stockfish) |
| Stockfish (yerel) | Yerel sunucu sürümünde motor; depoya dahil değil, ayrıca kurulur | GPL-3.0 | [stockfishchess.org](https://stockfishchess.org/) |
| python-chess 1.11.2 | Satranç kuralları, PGN, UCI | GPL-3.0-or-later | [niklasf/python-chess](https://github.com/niklasf/python-chess) |
| Pyodide 314.0.7 | Tarayıcıda Python | MPL-2.0 | [pyodide/pyodide](https://github.com/pyodide/pyodide) |
| CPython 3.14.2 (Pyodide içinde) ve içerdiği C kütüphaneleri | Python yorumlayıcısı ve standart kütüphane | PSF-2.0; bzip2 lisansı, liblzma ve SQLite kamu malı | [python/cpython](https://github.com/python/cpython) |
| Emscripten 5.0.3 çalışma zamanı (musl libc, libc++) | Derlenmiş motor ve yorumlayıcı | MIT / NCSA; libc++: Apache-2.0 WITH LLVM-exception | [emscripten-core/emscripten](https://github.com/emscripten-core/emscripten) |
| FastAPI, Starlette, Pydantic ve bağımlılıkları | Uygulama katmanı (tarayıcıda Pyodide paketleri olarak) | MIT, BSD-3-Clause, MPL-2.0 (certifi), PSF-2.0 (typing_extensions); her paketin lisans dosyası kendi tekerleğindedir | PyPI |
| Açılış kitabı | 3865 açılış (`data/openings/`) | CC0 | [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) |
| Dünya haritası | Sefer haritası (`web/static/data/world.json`, `tools/build-world-map.py` ile üretilir) | Kamu malı | [Natural Earth](https://www.naturalearthdata.com/), Made with Natural Earth |
| IBM Plex yazı tipleri | Arayüz | SIL Open Font License 1.1 ([`web/static/fonts/OFL.txt`](web/static/fonts/OFL.txt)) | [IBM/plex](https://github.com/IBM/plex) |
| cburnett taş seti | Tahta taşları (`web/static/pieces/`) | Colin M.L. Burnett. Wikimedia Commons'taki özgün eser GFDL 1.2+, CC BY-SA 3.0, BSD ve GPL 2+ lisanslarıyla yayımlanmış ("istediğin lisansı seçebilirsin"); lichess-org/lila GPLv2+ olarak listeler. Burada GPL sürüm 2 ya da sonrası ile kullanılır, GPL-3.0 metniyle dağıtılır | [Commons](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces), [lila COPYING.md](https://github.com/lichess-org/lila/blob/master/COPYING.md) |
| Chapter Zero, Alparslan Akyıldız | Öğren bölümünde konu kaynağı; metin alınmadı, kartlar kendi cümlelerimizle yazıldı ve kaynak gösterildi | CC BY-NC-ND 4.0 | [alparslanakyildiz/ChapterZero](https://github.com/alparslanakyildiz/ChapterZero) |
| Lichess yaklaşımı | Kazanma olasılığı formülü ve hamle isabeti eğrisi | — | [lichess.org](https://lichess.org) |

Sitede dağıtılan her üçüncü taraf bileşenin listesi ve lisans metinleri, derlemede
`tools/build-web.mjs` tarafından üretilen `dist/THIRD-PARTY-NOTICES.txt` dosyasındadır
(sitede `/THIRD-PARTY-NOTICES.txt` adresinde). Metinler resmî
kaynaklarından, sürüme sabitlenmiş adres ve SHA-256 ile alınır; python-chess'in kendi
`LICENSE.txt` dosyası da uygulama paketinin içinde dağıtılır. Oyundaki **Hakkında ve
lisanslar** ekranı aynı bilgileri özetler.

MITRE ATT&CK verisi için telif satırı: *© 2026 The MITRE Corporation. This work is
reproduced and distributed with the permission of The MITRE Corporation.* MITRE ATT&CK ve
ATT&CK, The MITRE Corporation'ın tescilli markalarıdır. Lisansın tam metni oyundaki
Düşmanlar ekranında da gösterilir.

### Araştırma kaynakları

İnsan gibi oynayan rakibin kalibrasyonunda kullanılanlar (ayrıntı `core/humanlike.py`):

- ChessStats, *Lichess Rating Guide*, hızlı 10+0 tablosu: seviyelere göre ortalama
  centipawn kaybı, büyük hata ve hata oranları, tek iyi hamleyi bulma oranı
  (https://chessstats.gg/stats/lichess-rating-guide).
- lwsed, *What Is a Good Centipawn Loss? Accuracy & Blunders by Rating*: 450 Lichess
  oyuncusunun hızlı oyunlarından ortalama centipawn kaybı medyanları, bağımsız çapraz kontrol
  (https://lwsed.com/blog/chess-accuracy-blunders-centipawn-loss-explained/).
- McIlroy-Young ve ark., *Aligning Superhuman AI with Human Behavior: Chess as a Model System*,
  KDD 2020 (arXiv:2006.01855): tek iyi hamle varken insanın onu daha sık bulduğu.

Modelin kaynaksız varsayımları (makullik katsayıları, aday sayısının ve süre baskısının etkisi)
kodda açıkça işaretlidir.

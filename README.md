# Satranç Analiz ve Antrenman

Stockfish tabanlı oyun analizi, oyuncu profilleme ve antrenman sistemi.
Siber tehdit istihbaratı analistleri için ayrı bir metrik katmanı içerir.

**LLM kullanmaz.** Her değerlendirme Stockfish'ten, her taktik tespiti kural
tabanlı geometriden, her teşhis kendi oyunlarının istatistiğinden gelir.
Yorumlar şablon tabanlıdır ama içerikleri ölçümden üretilir — uydurma yoktur.

---

## Ne yapar

| Yetenek | Nasıl |
|---|---|
| **Hamle analizi** | Her pozisyon Stockfish ile değerlendirilir; hamle kalitesi *kazanma olasılığı kaybı* ile ölçülür (centipawn değil — +9.00'da 1 piyon kaybetmek önemsizdir, 0.00'da oyunu bitirir). |
| **Türkçe yorum** | "Rakibe çatal veriyor: c6 karesindeki at aynı anda b4 (piyon), d4 (piyon) hedeflerini vuruyor. Bunun yerine 24.bxa5 daha iyiydi." |
| **Taktik motif tespiti** | Çatal, bağlama, şiş, keşif saldırısı, asılı taş, kapana kısılmış taş, arka sıra, materyal kazancı — geometri ve statik değiş‑tokuş (SEE) ile. |
| **Oyuncu profilleme** | 10 beceri boyutu, her biri 0‑100 skor + ham kanıt + güvenilirlik. |
| **Zayıflık teşhisi** | Hangi alanda sıkıntı var, kanıtı ne, ne çalışmalı — örnek pozisyonlarla. |
| **Kendi hatalarından bulmaca** | Hata yaptığın pozisyonlar bulmacaya çevrilir; kaydedilmeden önce motorla doğrulanır (çözüm tek ve net olmalı). |
| **Açılış repertuarı** | 3865 açılışlık ECO kitabından repertuar kurar, aralıklı tekrarla (SM‑2) çalıştırır. |
| **Açılış antrenmanı** | Hedef açılış seçersin, motor o hatta **eşlik eder** ve saptığında söyler. |
| **İlerleme takibi** | Her ölçüm anlık görüntü olarak saklanır; trendler buradan hesaplanır. |

### Beceri boyutları

Kullanıcının sorusu — *"açılışlarda mı hata yapıyorum, gambit mi yapamıyorum,
saldırılarım mı yetersiz, oyunu geliştirmede mi yetersiz"* — doğrudan bu
boyutlara karşılık gelir:

- **Açılış bilgisi** — teoriden kaçıncı hamlede çıkıyorsun, çıkınca ne oluyor
- **Taktik görüş (saldırı)** — kazançlı taktikleri görebiliyor musun
- **Taktik dikkat (savunma)** — rakibin taktiğine düşüyor musun
- **Saldırı yürütme** — kurduğun baskıyı sonuca götürebiliyor musun
- **Savunma direnci** — kötü durumu daha da bozuyor musun
- **Pozisyonel oyun** — taktik olmayan kayıplar: plansız hamle, kötü taş
- **Avantajı dönüştürme** — kazananı kazanabiliyor musun *(oyunu geliştirme)*
- **Final tekniği** — az taşlı pozisyonlarda doğru plan
- **İnisiyatif ve gambit** — feda ettiğinin karşılığını alabiliyor musun
- **Zaman yönetimi** — hangi fazda saat yakıyorsun (saat verisi varsa)

### CTI katmanı

Satranç skorlarının yeniden adlandırılması değil; aynı oyunlardan **doğrudan**
ölçülür. Her skor bir olay kümesine (k/n) dayanır, Wilson %95 aralığıyla
verilir ve güven, oyun sayısından değil olay sayısından gelir:

- **Rakip modelleme / tehdit tespiti** — rakip tehdit kurduğunda doğru karşılama oranı
- **Tehdit önceliklendirme** — birden fazla tehdit altında doğru seçim
- **Proaktif duruş** — tehdit kuran hamle payı + saldırırken karar kalitesi
- **Baskı altında karar** — tek doğru hamleli kritik anlar ve bilinçli fedalar
- **Örüntü hafızası** — seni yenen hasım tekniklerinin (TTP) zamanla azalıp azalmadığı (50 = değişim yok)
- **Harekâtı sonuçlandırma** — %80+ üstünlüğe geçilen oyunlarda alınan puan

Bunların üstünde **İstihbarat** ekranı yargı üretir (`profiling/intel.py`):
öncü göstergeler, istismar dengesi, saldırı zinciri, TTP kataloğu, ACH matrisi,
sensör/atıf kapsamı, **hasım dosyaları** (her rakip için kod adı, tehdit düzeyi, imza teknik, kırılma evresi, cezalandırma oranları) ve bunlardan kurallarla kurulan BLUF. Yargılar ICD 203
tarzında iki eksenlidir: *olasılık* ("muhtemelen", "kuvvetle muhtemel"…) ve
*güven* (düşük / orta / yüksek).

---

## Kurulum

```bash
brew install stockfish
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python cli.py doctor
```

`doctor` motoru, açılış kitabını ve veritabanını kontrol eder.

Stockfish başka bir yerdeyse: `export STOCKFISH_PATH=/yol/stockfish`

### Tarayıcı sürümü (sunucusuz)

Aynı Python kodu [Pyodide](https://pyodide.org) ile bir Web Worker'da, Stockfish 19 (lite, WASM) ayrı Worker'larda çalışır; veri tarayıcıda (IndexedDB) kalır. Yayın: https://satranc.mehmetyasinuzun.com.tr

```bash
npm ci
npm run build      # dist/ : arayüz, Pyodide, paketler, uygulama paketi, motor, _headers
npm run smoke      # Node içinde uçtan uca deneme (gerçek Pyodide + WASM motor)
npx wrangler dev   # dist/'i COOP/COEP başlıklarıyla yerelde sunar
```

- `web/browser.py` FastAPI uygulamasını Worker içinde doğrudan çağırır; arka plan işleri sırayla çalışır, motor beklerken gelen istekler yanıtlanır.
- `core/wasm_engine.py` UCI istemcisidir; `core.engine.use_backend` ile alt süreç yerine geçer.
- Python tarafı motoru eşzamanlı beklediği için `SharedArrayBuffer` gerekir; site `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` ile sunulur.
- Ayarlar → Veri: yedeği indir / yedekten yükle (tek SQLite dosyası).
- `main`'e her gönderimde Cloudflare Workers otomatik derler ve yayınlar (`wrangler.jsonc`).

### Tarayıcı testleri

`e2e/` klasöründeki Playwright testleri tarayıcı sürümünü gerçek motorlarda uçtan uca dener: WebKit (Safari'nin motoru) iPhone dikey ve yatay ile iPad, Chromium Android telefon (Pixel 7), Firefox masaüstü, Chromium 1280×800 ve 1920×1080. Telefon ve tablette dokunma, masaüstünde fare ve klavye kullanılır.

```bash
npx playwright install chromium webkit firefox   # bir kez; tarayıcılar kullanıcı önbelleğine iner
npm run build
npm run e2e                                       # dist/'in bir kopyasını COOP/COEP başlıklarıyla sunar ve dener
E2E_URL=https://satranc.mehmetyasinuzun.com.tr npm run e2e   # yayındaki siteye karşı
npm run e2e -- --project=webkit-iphone e2e/03-input.spec.mjs  # tek profil, tek senaryo
```

- Senaryolar: soğuk açılış ve yeni sürüm bildirimi, ilk açılıştan ilk göreve, gerçek girdiyle oyun (dokunma, sürükle-bırak, klavye, ön-hamle, terfi, tahtayı çevirme), görev özellikleri (tahmin, plan, alarm, terk), yön değişimi ve %200 metin, kalıcılık ve yedek, diğer ekranlar, başarım.
- Çıktılar `e2e-output/` altında (depoya girmez): `summary.md` (geçti/kaldı matrisi, bulgular, ölçümler), `shots/<profil>/` ekran görüntüleri, `metrics/` ham ölçümler, `html/` Playwright raporu.
- Testler bir bulgu bulunca hemen durmaz: bulgu önem derecesiyle (`kritik`, `yuksek`, `orta`, `dusuk`) kaydedilir; yalnız kritik bulgular testi kırar.
- `E2E_URL` ile yayındaki siteye bağlanırken hiçbir şey sunucuya yazılmaz; veri yalnız test tarayıcısının kendi deposuna gider. Yeni sürüm bildirimi testi yalnız yerelde çalışır.
- WebKit ve Firefox'ta Playwright çok adımlı dokunma göndermez: oralarda dokunarak sürükleme, sayfada `pointerType: "touch"` işaretçi olaylarıyla taklit edilir. Sanal klavye ve iPhone güvenli alanı da taklit edilemez; klavye görünür alanı kısaltarak, güvenli alan stil kuralları okunarak denetlenir.

---

## Kullanım

### Web arayüzü — "Durum Odası"

```bash
./run.sh
```

→ http://127.0.0.1:8733

İlk açılışta profil oluşturulur (ad → seviye → ilk veri). Aynı bilgisayarı
birden çok kişi kullanabilir; her profilin oyunları, bulmacaları, repertuarı
ve ayarları ayrıdır. Örnek oyunlarla kurulu bir **Demo** profili de vardır;
kendi verine karışmaz.

| Ekran | Ne var |
|---|---|
| **Pano** | Günlük brifing: tek cümlelik sonuç, bugünün görevleri, kör nokta haritası, son operasyonlar |
| **Oyna** | Odak modu (`Z`): kenar menüsü ve panel çekilir, tahta büyür, komuta şeridi tahtanın altında; panel `L` ile çekmece. Oyun içinde ←/→ ile geçmiş konumlar, PGN kopyala. Gambit farkındalığı: hamlen materyal bırakıyorsa karşılığıyla birlikte söylenir. Oyun sonunda **istihbarat döngüsü** (Toplama → İşleme → Analiz → Yayım → Geri besleme: rapor, yeni bulmacalar, günlük gelişim kaydı). Görev emri (taraf, motor gücü 800–2700/maks, saat, açılış rotası — 6 grupta ~90 açılış ailesinden oluşan gezilebilir katalog; rota tahtada okla gösterilir, bitince harekât planına geçilir) → canlı oyun: saat, ön-hamle, kitap geri bildirimi, 3 kademeli ipucu, geri alma, terk; oyun bitince mühür ve **otomatik analiz** |
| **Patika** | Eğitim patikası: 6 ünitede 32 açılış dersi (açık oyunlar, yarı açık, vezir piyonu, Hint, kanat, gambitler). Her ders 4 adım: **Tanış** (hat oklarla, her hamlenin amacı kurallarla yazılı), **Hatırla** (oksuz), **Uygula** (motora karşı rotada oyun), **Kurgula** (bitiş konumunda Birlikte düşünelim). Yıldızlar, kilitler, ilerleme kaydı |
| **Analiz** | Arşiv (kod adlı operasyon kayıtları) ve inceleme: hamle notu, sinyal izi grafiği, istihbarat katmanları, brifing modu (B), "doğrusunu bul" alıştırması (R), derin analiz, notlu PGN |
| **Bulmaca** | Mavi Takım (kaçırdığın kazanç) / Kırmızı Takım (izin verdiğin taktik — tahta rakibin tarafına döner), çok hamleli çözüm, aralıklı tekrar |
| **Repertuar** | Açılış ara (Türkçe adlar da: "İtalyan", "Kraliçe Gambiti"), motorla hat çıkar, hat haritası, kart tekrarı |
| **Harekât planı** | Oyna (`P`), Keşif ve Analiz'de: hamle önermez, oyunu kurgular. Hasım şahının kalkanı ve kaçış kareleri, şaha giden açık hatlar ve çaprazlar, piyonla kovalanamayan zayıf kareler, pasif taşların 1–2 hamlelik manevra rotaları, kırılma piyonları, korumasız/bağlı/sıkışmış hasım taşları → puanlı saldırı planları, tahtaya çizilir. **Birlikte düşünelim** modu önce sana sorar (tahtada kare işaretlersin), sonra kendi bulgusunu gösterir. Oyun içinde kullanılırsa ipucu gibi sayılır |
| **Keşif** | Analiz masası: iki tarafı oyna, çoklu motor hattı, teori, durum tablosu, "bu pozisyonu oyna" |
| **Aktar** | Lichess / Chess.com / PGN (sürükle-bırak ya da yapıştır) + iş kuyruğu |
| **İstihbarat** | Oyunlarından CTI ürünü: BLUF, temel yargılar (KY-n; olasılık + güven iki ayrı eksen), öncü göstergeler (hangi koşullar hatalarından önce geliyor, Wilson aralıklı), istismar dengesi, saldırı zinciri (kırılma → istismar → yayılma → etki → sonuç), TTP kataloğu (yeni / süren / kapanan), rakip hipotezler matrisi (ACH), sensör ve atıf kapsamı. Her oyunun incelemesinde ayrıca bir "operasyon raporu" vardır |
| **Dosya** | Analist dosyası: beceri pusulası, bulgular (örnek pozisyonlarla), plan, evreler, motifler, kör noktalar, açılışlar, CTI katmanı, gelişim |

Kısayollar: `⌘K` komut paleti, `?` tüm kısayollar, `g o` / `g a` / `g b`…
ekranlar arası, `M` ses, `D` tema, incelemede `← →`, `N`/`P` sonraki/önceki
hatam, basılı `T` tehdit katmanı. Gece Vardiyası (koyu) ve Gündüz Brifingi
(açık) temaları, dört tahta rengi, figür/Türkçe/İngilizce notasyon,
azaltılmış hareket desteği ve ekran okuyucu duyuruları vardır.

### Komut satırı

Komutlar varsayılan olarak ilk kendi profilinde çalışır; başka bir profil
için `--oyuncu "Ad"` ver (yoksa oluşturulur).

```bash
python cli.py --oyuncu "Ayşe" lichess ayse_lichess --max 50 --speeds blitz rapid
python cli.py chesscom kullaniciadi --max 30
python cli.py pgn turnuva.pgn --username "Soyad, Ad"

python cli.py profile --window 20        # son 20 oyun
python cli.py profile --save             # trend için anlık görüntü kaydet
python cli.py analyze oyun.pgn           # tek dosya, kaydetmeden

python cli.py puzzles --limit 30
python cli.py repertoire --build "Sicilian Najdorf" --color black
python cli.py games --limit 25
```

---

## Nasıl çalışıyor

### Analiz akışı

Bir oyunun *n* hamlesi için **n+1 motor çağrısı** yapılır: pozisyon *i*'nin
değerlendirmesi hem *i*. hamlenin "en iyi oynanırsa" referansı, hem *i−1*.
hamlenin sonucudur. İlk geçişten sonra şüpheli anlar (büyük kayıp, mat
sınırı, kritik an) **bir kademe daha derin** yeniden hesaplanır; böylece hızlı
taramanın gürültüsü sınıflandırmaya yansımaz.

```
pozisyon i → eval_i (en iyi oynanırsa ne olur)
pozisyon i+1 → eval_{i+1} (gerçekte ne oldu)
wp_loss = wp(eval_i) − wp(eval_{i+1})     # aynı perspektifte
```

Üç analiz profili:

| Profil | Derinlik | Süre/hamle | Kullanım |
|---|---|---|---|
| `scan` | 12 | ~110 ms | toplu aktarım (~10 sn/oyun) |
| `standard` | 18 | ~400 ms | tek oyun, bulmaca doğrulama |
| `deep` | 24 | ~1.5 sn | derin inceleme |

Toplu analiz CPU çekirdeği başına bir Stockfish örneğiyle paralel çalışır.

### Hamle sınıflandırma

`wp_loss` (kazanma olasılığı kaybı) eşikleri: **?? ≥ 20**, **? ≥ 10**,
**?! ≥ 5**. Ayrıca:

- **!!** — motorun en iyi hamlesi *ve* materyal fedası *ve* hâlâ iyi durumda
- **!** — kritik an (ikinci en iyi seçenek ≥ 15 puan daha kötü) ve doğrusunu buldun
- **≡** — açılış kitabında (ve kitap hamlesi büyük kayıp değilse)
- Kaçırılan / izin verilen matlar Lichess kurallarıyla en az hata sayılır.

### Bulmaca üretimi

İki tip:

- **Kaçırdığın kazanç** — pozisyon hamle öncesi, çözüm motorun önerisi.
- **İzin verdiğin taktik** — pozisyon kötü hamleden *sonrası*, çözüm
  **rakibin** hamlesi. Doğrudan tehdit öngörüsünü çalıştırır.

Her aday kaydedilmeden önce doğrulanır: çözüm ikinci en iyi seçenekten en az
12 puan iyi olmalı (belirsiz bulmaca üretilmez). Test verisinde 47 adayın
37'si bu yüzden elendi — bu kasıtlıdır.

### Mimari

```
core/        engine.py     Stockfish havuzu, cp↔kazanma olasılığı dönüşümleri
             features.py   pozisyon özellikleri (şah güvenliği, piyon yapısı…)
             tactics.py    motif tespiti + statik değiş-tokuş (SEE)
             openings.py   ECO kitabı (EPD indeksli, devam ağacı)
             annotate.py   hamle sınıflandırma + Türkçe yorum
             analyzer.py   tam oyun analizi
             skills.py     beceri boyutları ve CTI karşılıkları
profiling/   db.py         SQLite (her hamle tek satır)
             metrics.py    boyut skorları
             diagnose.py   zayıflık teşhisi + çalışma planı
ingest/      sources.py    Lichess / Chess.com / PGN
             pipeline.py   aktarım + arka plan işleri
training/    puzzles.py    kendi hatalarından bulmaca
             repertoire.py repertuar kurma + kart üretimi
             srs.py        aralıklı tekrar (SM-2)
web/         app.py        FastAPI (yalnızca birleştirir)
             routes/       meta, games, profile, training, play, explore, jobs
             presenters.py API cevap biçimleri, kod adları
             static/js/    core/ (api, store, router, hotkeys) · ui/ (dom, motion,
                           sound, overlays) · board/ (tahta, değerlendirme çubuğu)
                           charts/ (pusula, sinyal izi) · views/ (her ekran)
             static/css/   tokens · base · board · views
             static/qa/    arayüz denetleyicisi (tutarlılık göstergesi)
core/config.py             tüm eşikler; satranc.toml ile değiştirilebilir
tests/                     taktik regresyonları, uçtan uca API testleri,
                           arayüz kaynak denetimi, tarayıcıda arayüz denetimi
```

Arayüz derleme adımı gerektirmez (ES modülleri), çevrimdışı çalışır (IBM Plex
yazı tipleri pakette). Eşikler ve analiz profilleri `satranc.toml` ile
değiştirilebilir; ortam değişkenleri: `STOCKFISH_PATH`, `SATRANC_DB`,
`SATRANC_PORT`, `SATRANC_CONFIG`.

Testler: `.venv/bin/python -m pytest tests -q`

### Arayüz deneme mimarisi

Üç katman; her biri bir öncekinin kaçırdığını yakalar:

| Katman | Dosya | Ne yakalar | Süre |
|---|---|---|---|
| Kaynak denetimi | `tests/test_frontend.py` | tanımsız ikon, bozuk `h("span#id")` seçicisi, kırık import/export, tanımsız `@keyframes`, tokens dışı renk, 1,2 sn üstü tek seferlik hareket, `motion.js` dışından `Element.animate()` | < 1 sn |
| Tarayıcıda denetim | `/static/qa/` | her ekran × 360/480/768/1024/1440 px × gece/gündüz: yatay taşma, adsız düğme, küçük dokunma hedefi, WCAG karşıtlığı, ekranda `undefined`/`NaN`, ondalık nokta, sessizce kesilen metin, tanımsız ikon, konsol hatası, "hareketi azalt" açıkken süren animasyon | ~2 dk |
| Otomatik koşu | `tests/test_ui.py` | denetleyiciyi geçici veritabanı ve demo verisiyle başlıksız Chrome'da koşturur; "hata" düzeyi bulgu testi düşürür, rapor `data/ui-denetim.json` | ilk kez ~5 dk, sonra ~2 dk |

Denetleyiciyi elle açmak için sunucu çalışırken
`http://127.0.0.1:8733/static/qa/index.html` (parametreler: `?ekran=pano,oyna`,
`?genislik=360,1440`, `?tema=gece`). Matristeki hücreye tıklayınca bulgular
öğe yoluyla listelenir. Yalnızca bazı ekranları koşturmak için:
`SATRANC_QA_EKRAN=pano,oyna SATRANC_QA_GENISLIK=480 .venv/bin/python -m pytest tests/test_ui.py -s`.

### Tasarım dili

- **İşaret:** dört köşeli vizörün içinde at. At oyunun kendisi, köşeler analistin
  gözü, gözdeki kırmızı kare kritik kare. Açılışta köşeler dışarıdan kilitlenir,
  tarama çizgisi atı ortaya çıkarır, göz yanar. Motor düşünürken ya da analiz
  sürerken tarama döngüde akar: işaret aynı zamanda durum göstergesidir.
- **Seçim = kilitlenme:** bir şey seçildiğinde (ör. antrenman açılışı) aynı dört
  köşe öğenin üzerine oturur (`motion.js` → `lockOn`). Yeni bir "seçildi" dili icat
  edilmez.
- **İkonlar:** tek ızgara (20×20, canlı alan 2,5–17,5), 1,5 çizgi, yuvarlak uç;
  her kavram her yerde aynı ikonla gösterilir. Dolgu yalnızca küçük vurgu noktası.
- **Renk anlamı:** `--dost` senin tarafın ve etkileşim, `--hasim` tehlike/hata,
  `--onay` doğru, `--dikkat` uyarı. Soluk metin dahil her metin iki temada da
  WCAG AA (4,5:1) geçer; renkler yalnızca `tokens.css`'te tanımlanır.
- **Hareket:** süreler token'dan (`--t-*`); tek seferlik hareket 1,2 sn'yi geçmez;
  sonsuz döngü yalnızca yükleme/düşünme göstergelerinde. "Hareketi azalt" her
  animasyonu kapatır.
- **Dil:** arayüz metni çeviri kokmayan, günlük Türkçe. Açılış adları kitapta
  İngilizce saklanır (arama ve gruplama anahtarı), kullanıcıya `core/openings_tr.py`
  üzerinden Türkçe gider ("Sicilya Savunması: Najdorf Varyantı"); özel adlar
  (Najdorf, London, Giuoco Piano) olduğu gibi kalır. Hız türleri: kurşun, yıldırım,
  hızlı, klasik.
- **Esneklik:** 360 px'ten geniş ekrana kadar yatay kayma yok. Dar ekranda alt
  çubukta dört ana bölüm ve "Diğer" kalır, dokunma hedefleri en az ~32 px.

**Tasarım kuralı:** tüm satranç mantığı sunucuda. Tarayıcı tarafı tahtayı
çizer ve API çağırır; hamle üretmez, yasallık bilmez, kural uygulamaz. Tek
doğruluk kaynağı Python tarafıdır.

---

## Veri ve gizlilik

Her şey yerelde: `data/satranc.db` (SQLite). Dışarıya yalnızca Lichess /
Chess.com'un **herkese açık** oyun API'lerine istek gider, o da senin
kullanıcı adınla ve sen istediğinde. Token gerekmez.

Veriyi sıfırlamak için `data/satranc.db` dosyasını sil; bir sonraki açılışta
şema yeniden kurulur. Şema sürümlüdür, eski veritabanları açılışta yerinde
güncellenir.

Demo profili `data/demo/demo_games.pgn` içindeki 12 sentetik oyundan kurulur
(Ayarlar → Demo profili → Yeniden kur). Eski arayüzün veritabanı
`data/backup/` altında yedeklidir.

---

## Sınırlar

- **Zaman yönetimi** metriği yalnızca saat verisi olan oyunlarda çalışır
  (Lichess saat verisini verir; uygulama içinde saatli oynadığın oyunlar da
  sayılır, süresiz oyunlar sayılmaz).
- Geri alma, ipucu ya da özel pozisyondan başlatılan oyunlar analiz edilir ama
  **profil ölçümüne katılmaz** (ipucu alınan hamle tek tek dışlanır).
- Profil ~8 oyunda güvenilir, 20 oyunda tam güvene ulaşır. Altındaki skorlar
  ortalamaya doğru çekilir (az veriyle aşırı uç skor çıkmaz); arayüzde boş
  nokta (○) ve taralı çubuk düşük güvenilirliği işaretler.
- Varyantlar (Chess960, atomic vb.) atlanır — yalnızca standart satranç.
- Taktik tespiti kural tabanlıdır: nadir motifler (değirmen, saptırma
  zincirleri) yakalanmaz, yaygın olanlar yakalanır.
- `scan` profili 12 derinliktedir; sığ analizden gelen sınıflandırma gürültülü
  olabilir. Önemli oyunlar için arayüzdeki **Derin analiz** düğmesini kullan.

---

## Kaynaklar

- Motor: [Stockfish](https://stockfishchess.org/) (GPL‑3.0)
- Satranç kütüphanesi: [python-chess](https://python-chess.readthedocs.io/)
- Açılış verisi: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Taş görselleri: Cburnett (CC BY‑SA 3.0)
- İsabet eğrisi ve kazanma olasılığı formülü: Lichess yaklaşımı

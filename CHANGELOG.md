# Değişiklik günlüğü

Bu projedeki önemli değişiklikler bu dosyada tutulur. Biçim [Keep a Changelog](https://keepachangelog.com/tr-TR/1.1.0/)
yaklaşımını izler; sürümler [Anlamsal Sürümleme](https://semver.org/lang/tr/) ile numaralanır.

Bağlantılar: `#n` birleştirilmiş çekme isteğidir (PR); kısa karma (ör. `27b0f62`) PR akışı başlamadan doğrudan
ana dala giren değişikliktir.

## [Yayımlanmamış]

### Eklendi

- **Öğren:** siber tehdit istihbaratını sıfırdan anlatan tek hikâye (Poyraz Dosyası): 5 perde, 22 sahne, 168 kısa kart,
  aralıklı tekrar, siyah/gri/beyaz şapka kararları ve buna bağlı sonlar; 85 gerçek araçlık alet dolabı, ATT&CK teknik
  gezgini ve defter. Konu kaynaklarından biri Alparslan Akyıldız'ın *Chapter Zero* kitabıdır.
- **Dosya masası:** baştan sona incelenen sekiz kurgu kayıt (e-posta, pasif DNS, web sunucusu, kimlik doğrulama, süreç,
  ağ, fidye, son rapor); satır işaretleme, süzgeç, ipucu, vaka notu ve puanlı rapor.
- **Tahtada dene:** her sahnenin düşüncesi bir satranç konumunda; 22 görev, motorla doğrulanmış.
- **Sahada:** sahnede görülen teknikleri kullanan gerçek grup önerilir; brifing ve oyun sonu, tanıdığın teknikleri ve bir
  hatırlama sorusunu gösterir.
- **Basamaklar ve ölçüm:** Aday'dan İstihbarat masası şefi'ne beş basamak; başta ve sonda on soruluk ölçüm, gün aşırı
  hatırlama oranı, kopyalanabilir özet. Veriler cihazda kalır.
- **"Ne arıyorsun?":** ilk açılışta seçilen ilgi (siber istihbarat, ikisi, satranç) menüyü ve Pano'yu buna göre sıralar.
- **Sahneler:** her hikâye sahnesi için gravür taramalı mürekkep çizim ve üzerinde küçük hareketler (yağmur, titreyen lamba, akan veri). Çizimler `tools/art` ile üretilir.
  "Hareketi azalt" ayarına uyar, ekran dışında durur, Ayarlar'dan kapatılabilir.
- **Soru sıklığı:** oyun içi tahmin, plan ve alarm soruları "sorma, ara sıra, sık" olarak seçilir.

### Değişti

- Menü her genişlikte aynı beş kapı: Pano, Öğren, Araştır, Oyna, Satranç. Alt ekranlar kapının içinde sekme olarak durur. Pano'da tek ana düğme var. Yeni gelen yalnızca hikâyeyi ve deneme kapılarını görür.
- Ekran adları: Patika → Dersler, Repertuar → Açılışlar, Analiz → Oyunların, Keşif → Serbest tahta, Dosya → Gelişimin.
- Görsel dil sadeleşti: nötr yüzeyler, yalnızca anlam taşıyan renk, süs animasyonlarının kaldırılması.

### Düzeltildi

- Sunucu, veri bütünlüğü ve arayüz denetiminde bulunan hatalar (ayrıntı: c54bc9f ve sonraki gönderimler).
- Sürüm numarası uygulama içinde ve belgelerde aynı; `run.sh` README'de yazan `SATRANC_PORT` değişkenini okuyor.

## [1.0.0] · Durum Odası: CTI seferi

İlk sürüm. Proje, kendi oyunlarını Stockfish ile inceleyen bir satranç analiz aracı olarak başladı; bu sürümle
satranç tahtasında siber tehdit istihbaratı öğreten bir oyuna dönüştü. Karşındaki her düşman MITRE ATT&CK'te kayıtlı
gerçek bir tehdit grubudur, oyun tarayıcıda kurulumsuz çalışır ve veriler cihazda kalır. Analiz aracının özellikleri
(hamle analizi, bulmaca, repertuar, patika, istihbarat ve dosya ekranları) oyunun yanında kullanılmaya devam eder.

### Oyun

- **Sefer:** Türkiye'deki üsten başlayan 7 bölümlük harekât (üs bölümü ve grupların kayıtlı tarihlerine göre
  ayrılmış 6 dönem bölümü), toplam 182 görev: 95 savunma, 86 saldırı, 1 tatbikat. Her bölümün kısa bir ana hattı,
  yan görevleri ve atfı bilinmeyen gruplar için "açık dosyalar" panosu var
  ([27b0f62](https://github.com/mehmetyasinuzun/satranc/commit/27b0f62), [29fb440](https://github.com/mehmetyasinuzun/satranc/commit/29fb440),
  [#11](https://github.com/mehmetyasinuzun/satranc/pull/11), [#41](https://github.com/mehmetyasinuzun/satranc/pull/41)).
- **Görev dosyası:** kurgu senaryo ile kaynaklı istihbarat notu iki ayrı belge olarak gösterilir; bölüm kapanınca
  kapanış sekansı ve sıradaki bölümün dosyası açılır ([#41](https://github.com/mehmetyasinuzun/satranc/pull/41)).
- **Görev kipi:** kritik anlarda düşmanın hamlesini tahmin etme, açılıştan sonra kısa ve uzun vadeli plan beyanı,
  kazandıran anlarda süreli alarm ve görev sonu değerlendirmesi; benzetmeler ayrıca işaretlenir
  ([27b0f62](https://github.com/mehmetyasinuzun/satranc/commit/27b0f62), [29fb440](https://github.com/mehmetyasinuzun/satranc/commit/29fb440),
  [#41](https://github.com/mehmetyasinuzun/satranc/pull/41)).
- **Tahmin ve alarm belirlenimci:** aynı oyun ve aynı hamleler her zaman aynı soruları ve alarmları üretir
  ([#51](https://github.com/mehmetyasinuzun/satranc/pull/51)).
- **Eksik taş ve puan defteri:** savunmada eksik taşla başlanır, saldırıda düşman eksik başlar; ipucu, plan, ek süre
  ve eksik taşı geri almak puanla alınır, bakiye eksiye düşmez. Kaybetmek görevi kapatmaz, düşman her kayıpta biraz
  zayıflar ([29fb440](https://github.com/mehmetyasinuzun/satranc/commit/29fb440)).
- **İnsan gibi hata yapan düşman:** Stockfish'in kendi güç ayarı yerine, Lichess hızlı oyun derecelerindeki insan hata
  oranlarına ayarlanmış 600–2400 arası 10 seviye ve "tam güç"; aynı oyun ve hamlede her zaman aynı seçim
  ([#35](https://github.com/mehmetyasinuzun/satranc/pull/35)).
- **Zorluk ince ayarı:** dalgınlık anında düşman gerçekten kaybettiren (en az 150 santipiyon) ama doğal görünen bir
  hamle seçer; düşük seviyeler insan gibi taş bırakır. Büyük hata oranları insan hedeflerine %15'ten yakın; 48 oyunluk
  maçlarda her seviye bir alttakini yener ([#68](https://github.com/mehmetyasinuzun/satranc/pull/68)).
- **Vaka soruları:** olay izlerinden düşmanı bulma, takma ad, ülke atfı, teknik ve zaman çizelgesi soruları; her
  sorunun veriyle sınanan tek doğru cevabı var, cevaptan sonra nedenler ve kaynaklar gösterilir; aralıklı tekrar
  ([29fb440](https://github.com/mehmetyasinuzun/satranc/commit/29fb440), [#39](https://github.com/mehmetyasinuzun/satranc/pull/39)).
- **İlk görev turu ve "Nasıl oynanır" ekranı:** yeni oyuncuya bir kez önerilen tur ilk görevde ilgili öğeleri
  işaret eder; tahmin, plan, alarm ve oyun sonu adımları olay gerçekleşince açılır, yenilemeden sonra kaldığı yerden
  sürer ve hiçbir dokunmayı engellemez. "Nasıl oynanır" ekranı kuralları, tabloları ve kaynakları toplar; tur oradan ve
  komut paletinden yeniden başlatılır ([#61](https://github.com/mehmetyasinuzun/satranc/pull/61)).
- Tur kartı her temada opaktır, arkasındaki yazı karta karışmaz ([#69](https://github.com/mehmetyasinuzun/satranc/pull/69)).
- Tur, oyun bitince "Görev sonucu"ndan sonra "Oyun sonu özeti" adımında puanın kalem kalem yazıldığı sefer sonucu
  kartını gösterir; oyun rehberine 22. madde olarak eklendi. Telefonda uzun adım metni kartın içinde kayar, başlık
  ve düğmeler kesilmez ([#76](https://github.com/mehmetyasinuzun/satranc/pull/76)).
- Turda İleri'ye hızlı basınca kart hedefi ekran dışında bırakmaz: süren kaydırma yeni hedefe çevrilir. iPad dikeyde
  tur kartı tahtanın altına yerleşir, tahtaya binmez ([#89](https://github.com/mehmetyasinuzun/satranc/pull/89)).
- Vaka süresi soru ekranda göründüğü anda başlar; vaka ekranı soruyu beklemeden gösterir
  ([#17](https://github.com/mehmetyasinuzun/satranc/pull/17), [#45](https://github.com/mehmetyasinuzun/satranc/pull/45)).

### Düşmanlar ve veri

- **Düşman kadrosu:** MITRE ATT&CK Enterprise v20.1'deki 178 tehdit grubu ve ATT&CK'te olmayan 6 devlet siber birimi
  (Unit 8200 dahil); atfedilen ülke, kaynağın kendi ihtiyat ifadesi ve kanıt cümlesiyle
  ([27b0f62](https://github.com/mehmetyasinuzun/satranc/commit/27b0f62)).
- **Türkçe dosyalar:** 178 grubun hepsinin elle yazılmış Türkçe dosyası; her ifade bir kaynağa bağlı
  ([27b0f62](https://github.com/mehmetyasinuzun/satranc/commit/27b0f62), [#10](https://github.com/mehmetyasinuzun/satranc/pull/10)).
- **Teknik sözlüğü:** kadronun kullandığı 540 ATT&CK tekniği ve 15 taktik için Türkçe özet, açıklama ve "savunma
  nasıl fark eder" notu; API'den sunulur, vaka sorularında öğretilir
  ([#16](https://github.com/mehmetyasinuzun/satranc/pull/16), [#37](https://github.com/mehmetyasinuzun/satranc/pull/37),
  [#39](https://github.com/mehmetyasinuzun/satranc/pull/39)).
- **Teknik kartı:** oyunda bir teknik koduna dokununca Türkçe açıklaması açılır
  ([#43](https://github.com/mehmetyasinuzun/satranc/pull/43), [#52](https://github.com/mehmetyasinuzun/satranc/pull/52)).
- Düşman dosyası telefonda Türkçe özetle açılır; İngilizce kanıt cümlesi altta, açılır kapanır alıntıdır
  ([#18](https://github.com/mehmetyasinuzun/satranc/pull/18)).

### Arayüz ve atmosfer

- **Gerçek dünya haritası:** Natural Earth verisinden üretilen harita; yakınlaştırma ve kaydırma fare, dokunma ve
  klavyeyle. Kilitli ülkeler düşman gibi boyanmaz ([#12](https://github.com/mehmetyasinuzun/satranc/pull/12)).
- **Atmosfer:** ilk açılış sekansı, dönüş karşılaması, ATT&CK kayıtlarından canlı akış, vardiya saati, isteğe bağlı
  oda sesi ([#12](https://github.com/mehmetyasinuzun/satranc/pull/12)).
- **Görsel kimlik:** sefer, vaka ve alarm ekranları; durum odası panosu ve oyun durum şeridi
  ([8a47900](https://github.com/mehmetyasinuzun/satranc/commit/8a47900), [56d2061](https://github.com/mehmetyasinuzun/satranc/commit/56d2061)).
- **Oyun ekranı:** tahta sabit kalır, bağlam yan panelde, oyun sonu tek ekranda; pencere boyutu ve yön değişince
  tahta yeniden sığar; ilk karede tahta kaymaz
  ([f33a1f8](https://github.com/mehmetyasinuzun/satranc/commit/f33a1f8), [7fbc8f7](https://github.com/mehmetyasinuzun/satranc/commit/7fbc8f7),
  [#19](https://github.com/mehmetyasinuzun/satranc/pull/19)).
- Masaüstünde oyun ekranı tam sığdığında gereksiz yere kaymaz ([#85](https://github.com/mehmetyasinuzun/satranc/pull/85)).
- **"Yeni sürüm var" bildirimi:** ilk ziyarette yanlışlıkla çıkmaz, yalnızca gerçekten yeni bir sürüm varsa sonraki
  açılışta gösterilir ([#82](https://github.com/mehmetyasinuzun/satranc/pull/82)). Bildirim Yenile'ye basılana kadar kalır, aynı anda tek bir tane çıkar ve en
  yeni sürüme götürür ([#88](https://github.com/mehmetyasinuzun/satranc/pull/88)).
- **Hakkında ve lisanslar ekranı** (Ayarlar'dan) ([#49](https://github.com/mehmetyasinuzun/satranc/pull/49)).
- Analiz edilmiş oyun yoksa PGN dışa aktarma boş dosya yerine uyarı verir ([#59](https://github.com/mehmetyasinuzun/satranc/pull/59)).
- Çeviri kokan arayüz metinleri doğal Türkçeyle değiştirildi ([f67a5d7](https://github.com/mehmetyasinuzun/satranc/commit/f67a5d7)).

### Erişilebilirlik ve mobil

- Sayfa geçişinde dokunma kaybolmaz; telefonda tek parmak sayfayı, iki parmak haritayı kaydırır; çentikli ekranlarda
  güvenli alan; tarayıcının yazı boyutu ayarı uygulanır (%200 yazıda taşma yok); dokunmatikte 44 piksellik hedefler;
  bildirimler odaklanan alanı örtmez ([#52](https://github.com/mehmetyasinuzun/satranc/pull/52)).
- Ön hamle, dokunmatikte terfi seçimi, yatay iPhone düzeni; telefonda alarm geri sayımı ve tahmin sorusu tahtanın
  üstündeki şeritte ([#53](https://github.com/mehmetyasinuzun/satranc/pull/53)).
- Tahmin rafındaki "Tahmini gönder" düğmesi WebKit'te (iPhone, Safari) dokunmayı alır; Ayarlar satırları
  dokunmatikte 44 piksel; iPad yatayda şerit taşmaz ([#59](https://github.com/mehmetyasinuzun/satranc/pull/59), [#61](https://github.com/mehmetyasinuzun/satranc/pull/61)).
- Telefonda Sefer ekranı haritayla açılır, görev kartı iki kez gösterilmez ([#69](https://github.com/mehmetyasinuzun/satranc/pull/69)).
- Tur açıkken "Yeni sürüm var · Yenile" gibi bildirimler tur kartının üstünde kalır, kart alttaysa bildirimler
  ekranın üstüne geçer; güncelleme tur sırasında da uygulanabilir ([#72](https://github.com/mehmetyasinuzun/satranc/pull/72)).
- Bildirimler açık bir pencerenin düğmelerini örtmez; yer bulamazlarsa pencere kapanana kadar bekler, bu sırada
  süreleri işlemez ([#86](https://github.com/mehmetyasinuzun/satranc/pull/86)).
- Kurulabilir uygulama (PWA) ve internetsiz çalışma ([2ee2ba8](https://github.com/mehmetyasinuzun/satranc/commit/2ee2ba8)).

### Doğruluk ve kaynaklar

- Dosyalarda raporun yayın yılı olay yılı gibi gösterilmez: raporlarla tek tek karşılaştırılan 66 operasyonun yılı
  kaldırıldı ya da düzeltildi, metne rapor tarihi yazıldı ([#55](https://github.com/mehmetyasinuzun/satranc/pull/55)).
- Sitede dağıtılan her üçüncü taraf bileşenin lisans metni (`THIRD-PARTY-NOTICES.txt`) ve Stockfish kaynak
  yönergeleri (`engine/SOURCE.txt`) derlemeyle birlikte gelir ([#49](https://github.com/mehmetyasinuzun/satranc/pull/49)).
- README oyunu anlatır; verinin nereden geldiği ve nasıl yeniden üretildiği `docs/veri-kaynaklari.md` sayfasında
  ([#47](https://github.com/mehmetyasinuzun/satranc/pull/47)).
- Yeni oyuncu rehberi verisi ve "Nasıl oynanır" belgesi (`docs/oyun-rehberi.md`); bilgi doğruluğu bildirim şablonu ve
  katkı rehberi ([#57](https://github.com/mehmetyasinuzun/satranc/pull/57)).

### Testler

- Gerçek tarayıcı testleri: WebKit (iPhone, iPad), Chromium (Android telefon, masaüstü) ve Firefox'ta dokunma, fare
  ve klavyeyle sekiz senaryo ([#20](https://github.com/mehmetyasinuzun/satranc/pull/20)).
- Yeni tarayıcı senaryoları: sefer bölümleri ve görev dosyası, teknik kartı, veri koruma, zorluk, ayarlar ve ilk
  görev turu; düzeltilen her kusurun gerileme testi var. İz ve video kaydı varsayılan olarak kapalı, ekran görüntüsü
  yalnız hata olunca ([#64](https://github.com/mehmetyasinuzun/satranc/pull/64)).
- Oyun ekranı denetimi düğmeye gerçek dokunuşla basar, ara sıra düşmez ([#80](https://github.com/mehmetyasinuzun/satranc/pull/80)).
- Duman testi düşman, görev, alarm, sefer, vaka, eski yedek ve lisans adımlarını tarayıcı derlemesinde dener
  ([6509975](https://github.com/mehmetyasinuzun/satranc/commit/6509975), [#49](https://github.com/mehmetyasinuzun/satranc/pull/49)).
- Veri testleri: her Türkçe dosya ifadesinin kaynağa izlenebilmesi, tek doğru cevaplı 360 vaka sorusu, teknik sözlüğü
  kapsamı, rehber verisinin arayüzdeki karşılıkları ve operasyon yıllarının raporun etkinlik tarihine dayanması
  ([#10](https://github.com/mehmetyasinuzun/satranc/pull/10), [#16](https://github.com/mehmetyasinuzun/satranc/pull/16),
  [#55](https://github.com/mehmetyasinuzun/satranc/pull/55), [#57](https://github.com/mehmetyasinuzun/satranc/pull/57)).

### Altyapı

- **Tarayıcı sürümü iki kat hızlı açılır:** açılış kitabı önbelleği dosya zamanı yerine içerik özetiyle denetlenir
  (kitap her açılışta baştan kurulmaz), açılış modülleri bayt kodu arşivine derlenir. Yerel ölçümde uygulama
  Chromium'da 4,8 sn'den 2,6 sn'ye, WebKit'te 5,6 sn'den 2,55 sn'ye iner ([#63](https://github.com/mehmetyasinuzun/satranc/pull/63)).
- Sonraki açılışlarda bayt kodu önbellekten alınır; yalnızca açılan Python paketiyle aynı karmayı taşıyorsa
  kullanılır, yoksa modüller kaynaktan derlenir. Duman testinde önbellekten açılış 2033 ms'den 1528 ms'ye iner.
  Açılış ilerlemesi pencereye `satranc:boot` olayı olarak da yayılır ([#71](https://github.com/mehmetyasinuzun/satranc/pull/71)).
- Sunucusuz tarayıcı sürümü: Python kodu Pyodide ile bir Web Worker'da, Stockfish 19 WASM ayrı Worker'larda çalışır;
  veriler tarayıcıda kalır ([8250985](https://github.com/mehmetyasinuzun/satranc/commit/8250985)).
- Veri güvenliği: yedek indirme ve geri yükleme, kalıcı depolama izni, yedek hatırlatması, iki sekmede tek yazıcı
  ([bf3658b](https://github.com/mehmetyasinuzun/satranc/commit/bf3658b), [#19](https://github.com/mehmetyasinuzun/satranc/pull/19)).
- Dar içerik güvenlik politikası (CSP), cihaza göre motor sayısı, beklemeden açılan arayüz
  ([0843c80](https://github.com/mehmetyasinuzun/satranc/commit/0843c80)).
- Az taşlı pozisyonlar için Lichess oyun sonu tablosu ([8a62e20](https://github.com/mehmetyasinuzun/satranc/commit/8a62e20)).
- GitHub hata, öneri ve bilgi doğruluğu şablonları; çekme isteği şablonu ([#57](https://github.com/mehmetyasinuzun/satranc/pull/57)).

[1.0.0]: https://github.com/mehmetyasinuzun/satranc/releases/tag/v1.0.0

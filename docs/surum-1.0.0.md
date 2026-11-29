# Durum Odası 1.0.0 · CTI seferi

Satranç oynayarak siber tehdit istihbaratı öğreten oyunun ilk sürümü. Karşındaki her düşman, MITRE ATT&CK'te
kayıtlı gerçek bir tehdit grubu. Oyun tarayıcıda kurulumsuz çalışır; oyunların ve ilerlemen cihazında kalır.

**Oyna:** https://satranc.mehmetyasinuzun.com.tr

## Neler var

- **Sefer:** Türkiye'deki üsten başlayan 7 bölüm ve 182 görev. Savunmada eksik taşla başlarsın, saldırıda düşman
  eksik başlar. Kaybetmek görevi kapatmaz.
- **Düşmanlar:** 178 ATT&CK tehdit grubu ve 6 devlet siber birimi. Her grubun kaynaklı Türkçe dosyası var; ülke atfı
  kaynağın kendi ihtiyat ifadesiyle verilir.
- **Görev kipi:** düşmanın hamlesini tahmin et, planını beyan et, alarmlarda kazandıran hamleyi süresi içinde bul;
  görev sonunda oyunun değerlendirmesini oku.
- **Vaka soruları:** olay izlerinden düşmanı bul; takma ad, ülke atfı, teknik ve zaman çizelgesi soruları. Her cevabın
  ardından nedenleri ve kaynakları gösterilir.
- **Teknik kartları:** 540 ATT&CK tekniği ve 15 taktik için Türkçe açıklama; bir teknik koduna dokunman yeter.
- **İnsan gibi oynayan düşman:** 600'den 2400'e 10 seviye; düşman çoğunlukla makul oynar, ara sıra insan gibi büyük
  bir şeyi kaçırır. Büyük hata oranları insan oyuncularınkine yakın, her seviye bir alttakini yener.
- **İlk görev turu:** ilk görevde seni adım adım götüren, hiçbir dokunmayı engellemeyen bir tur; oyun bitince
  puanının nereden geldiğini kalem kalem gösterir, iPad dikeyde kart tahtaya binmez. "Nasıl oynanır" ekranı
  kuralları, puanları ve seviyeleri tek yerde toplar, tur oradan yeniden başlatılır.
- **Daha hızlı açılış:** tarayıcı sürümünün açılışı yaklaşık iki kat hızlandı; yerel ölçümde uygulama Chromium'da
  4,8 sn yerine 2,6 sn'de, WebKit'te 5,6 sn yerine 2,55 sn'de hazır. Sonraki açılışlarda derlenmiş kod önbellekten
  gelir; duman testinde bu açılış 2,0 sn'den 1,5 sn'ye indi.
- **Telefonda:** Sefer ekranı haritayla açılır; tur kartı her temada okunaklıdır. Bildirimler açık pencerenin
  düğmelerini örtmez; "Yeni sürüm var · Yenile" yalnızca gerçekten yeni sürüm varsa çıkar, tek olur ve tur açıkken de
  dokunulabilir.
- Telefon, tablet ve masaüstünde dokunma, fare ve klavyeyle oynanır, oyun ekranı masaüstünde
  gereksiz kaymaz; kurulabilir uygulama olarak internetsiz de açılır.

Analiz aracının eski özellikleri (oyun analizi, bulmacalar, repertuar, patika) oyunun yanında duruyor.

## Nasıl oynanır

İlk açılışta önerilen turu kabul et: tur seni sefer haritasından görev dosyasına ve ilk oyunun içine götürür. Sonra
sefer ekranından sıradaki görevi aç, görev dosyasında kurgu senaryoyu ve kaynaklı istihbarat notunu oku, göreve başla.
Kurallar, puanlar ve seviyeler oyundaki "Nasıl oynanır" ekranında ve [Oyun rehberi](https://github.com/mehmetyasinuzun/satranc/blob/main/docs/oyun-rehberi.md).
Tüm değişiklikler: [CHANGELOG.md](https://github.com/mehmetyasinuzun/satranc/blob/main/CHANGELOG.md).

## Bilinen sınırlar

- **Seviyeler arası fark:** her seviye bir alttakinden güçlü, ama fark hedeflenen 200 puan değil: 600–1400 arasındaki
  adımlar ölçümlerde 112–145 Elo puanı, 1400–1600, 1800–2000 ve 2000–2200 adımları yaklaşık 30–60 Elo puanı. Kaynaktaki insan
  hata oranları bu seviyelerde zaten birbirine çok yakın.
- **Veri yalnızca bu tarayıcıda:** oyunlar ve ilerleme cihazdaki tarayıcı deposundadır; cihazlar arası eşitleme yok.
  Tarayıcı verisini silmek ilerlemeyi siler. Ayarlar → Veri'den yedek indirip geri yükleyebilirsin.
- **Firefox'ta açılış daha yavaş:** otomatik testlerde Playwright'ın Firefox'u Chromium'dan yavaş açılıyor; paralel
  test yükü altında tam bir açılış 50–70 saniyeye uzayabiliyor.
- **Lisans:** projenin kendi kodu için henüz bir lisans seçilmedi.

## Atıflar

MITRE ATT&CK® verisi The MITRE Corporation'ın izniyle kullanılır (© 2026 The MITRE Corporation). Motor Stockfish 19
(GPL-3.0); tarayıcıda Python için Pyodide; harita verisi Natural Earth (kamu malı); açılış kitabı
lichess-org/chess-openings (CC0); yazı tipleri IBM Plex (OFL). Kullanılan bütün bileşenler ve lisansları
oyundaki **Hakkında ve lisanslar** ekranında (Ayarlar'dan) listelenir; lisans metinlerinin tamamı sitedeki
[THIRD-PARTY-NOTICES.txt](https://satranc.mehmetyasinuzun.com.tr/THIRD-PARTY-NOTICES.txt) dosyasındadır.

# Oyun rehberi: Nasıl oynanır

Durum Odası'nda siber istihbaratı sıfırdan öğrenir, öğrendiğini satranç tahtasında gerçek tehdit gruplarına karşı denersin. Bu rehber oyunun
kurallarını ve ekranlarını anlatır. Aynı içerik oyundaki "Nasıl oynanır" sayfasının verisidir
(`data/tutorial/how-to-play.json`); sayılar `data/campaign/campaign.json` ve kodla aynıdır.

## Öğren: sıfırdan siber istihbarat

Öğren'de tek bir hikâye var: Poyraz Liman'a yapılan kurgu bir saldırının bir haftası. Her bilgi yaklaşık 20 saniyelik bir karttır, hemen ardından küçük bir soru gelir; beş kartta bir mola verilir.

Her sahne bir kararla biter. Siyah, gri ya da beyaz şapkayı seçebilirsin; itibarın, paran ve bıraktığın iz değişir, hikâyenin sonu buna göre yazılır.

Kartların ardından aynı düşünceyi küçük bir tahta görevinde denersin; takılırsan ipucu alır ya da çözümü açarsın. Dosya masasında ise sahte kayıtları baştan sona kendin okursun: satır işaretler, adresi yazar, raporu kapatırsın. Sekiz dosya var, her biri yaklaşık on dakika.

Bir sahnede gördüğün teknikleri kullanan gerçek grup sahnenin sonunda önerilir. Ona karşı oynarsan, brifingde ve oyun sonunda tanıdığın teknikleri görürsün. Ölçüm sekmesi başta ve sonda on soru sorar, ne kadarını hatırladığını gösterir; sonuçlar cihazından çıkmaz.

Yanlış bildiğin kart on dakika sonra, doğru bildiğin gittikçe uzayan aralıklarla geri gelir. Alet dolabında gerçek araçlar, hangi iş için ve neden kullanıldıklarıyla durur; saldırı araçlarının kullanım komutu bilerek verilmez.

## İlk görev, adım adım

Oyundaki ilk görev rehberi (`data/tutorial/first-mission.json`) seni şu adımlardan geçirir. Bazı adımlar
yalnızca o an oyunda gerçekleşirse (tahmin sorusu, plan, alarm) görünür.

1. **Durum Odası'na hoş geldin.** Bu oyunda satranç tahtasında gerçek tehdit gruplarına karşı görev oynarsın. Kısa bir turla ilk görevine birlikte gidelim.
2. **Üssün: Türkiye.** Sefer Türkiye'deki üsten başlar. İlk bölümde önce bir tatbikat, ardından kayıtlarda Türkiye'yi hedef aldığı yazan gruplara karşı savunmalar var.
3. **Bölümler.** Sefer, üs bölümü ve altı dönem bölümünden oluşur; dönemler grupların kayıtlı tarihlerine göre ayrılır. Bir bölümün ana hattını kazanınca sonraki bölüm açılır.
4. **Ana hat ve yan görevler.** Ana hattaki görevler sırayla açılır ve bölümü ilerletir. Yan görevler bölüm açıldığı anda oynanabilir ama yeni bölüm açmaz.
5. **Puan bakiyesi.** Sefere 20 puanla başlarsın; kazanılan görevler, isabetli tahminler ve çözülen alarmlar puan getirir. İpucu, plan ve ek süre bu puanla alınır, bakiye hiçbir zaman eksiye düşmez.
6. **Sıradaki görev.** Sıradaki görev burada. Görev dosyasını açmak için düğmeye dokun.
7. **Olay dosyası: kurgu.** Bu bölüm oyun için yazılmış bir senaryodur; gerçek bir kurumu ya da saldırıyı anlatmaz. Kurgu her yerde böyle işaretlenir.
8. **İstihbarat notu: kayıtlı bilgi.** Buradaki her bilgi düşmanın MITRE ATT&CK kaydından ya da kaydın kaynaklarından alınmıştır. Kaynağı olmayan bir şey yazılmaz.
9. **Teknik kartları.** Bir teknik koduna dokununca ne olduğunu ve savunmanın onu nasıl fark ettiğini Türkçe anlatan bir kart açılır. Birini dene.
10. **Görev türü.** Savunmada siyahsın ve eksik taşla başlarsın; saldırıda beyazsın ve düşman eksik başlar; tatbikatta taşlar eşittir. Zorluk arttıkça eksik taş büyür, saat kısalır.
11. **Eksik taşını geri al.** Eksik taşla başlayacaksan en değerli eksik taşını başlamadan önce puanla geri alabilirsin. Piyon 6, at ve fil 12, kale 18 puandır.
12. **Brifing sorusu.** İstersen göreve başlamadan bir vaka sorusu cevaplarsın; doğru cevap puan kazandırır, yanlış cevap biraz götürür. Bu adım isteğe bağlıdır.
13. **Göreve başla.** Hazırsan göreve başla. Enter tuşu da görevi başlatır.
14. **Karşındaki düşman.** Düşmanın gücü bir insanın çevrimiçi derecesiyle verilir: o derecedeki biri gibi çoğunlukla makul oynar, ara sıra büyük bir şeyi kaçırır. Tarzı, grubun kayıtlı tekniklerinden türetilen bir benzetmedir.
15. **Şimdi ne yapmalı.** Bu bant sıranın kimde olduğunu ve o an ne beklendiğini söyler. Tahmin, plan ya da alarm geldiğinde burası değişir.
16. **Düşmanı oku.** Kritik anlarda saat durur ve düşmanın bir sonraki hamlesini tahmin etmen istenir. Tam isabet 3 puan, Yakın 1 puan kazandırır; tutmayan tahmin 2 puan götürür.
17. **Planını beyan et.** Açılış teorisinden çıkınca bir kısa ve bir uzun vadeli plan seçersin. Sonraki hamlelerinin bu plana uyup uymadığı işaretlenir.
18. **Alarm.** Kazandıran bir an (mat ya da materyal) sezildiğinde süreli bir uyarı çıkar, çözüm söylenmez. Süresi içinde doğru hamleyi bulursan puan kazanırsın.
19. **Puanla yardım.** Seferde ipucu ve plan 8 puan, 60 saniyelik ek süre 5 puandır; ek süre bir oyunda en fazla üç kez alınır. Sefer oyunlarında hamle geri alınamaz.
20. **Kaybetmek son değil.** Terk etmek için düğmeye iki kez basman gerekir. Kaybedersen görev açık kalır ve her kayıpta düşman biraz zayıflar.
21. **Görev sonucu.** Bir görevi ilk kez kazanınca zorluğa göre 15 ile 35 puan alırsın; kayıp 3 puan götürür. Buradan sefere ya da sıradaki göreve geçebilirsin.
22. **Oyun sonu özeti.** Sefer sonucu kartı bu oyunda puanın nereden geldiğini kalem kalem yazar: görev sonucu, tahminlerin ve yardıma harcadıkların. Altında bakiyen ve puan defteri var; ayrıntılı değerlendirme görev dosyasında.
23. **Görev sonu değerlendirmesi.** Görev dosyasına döndüğünde son oyunun değerlendirmesini görürsün. Oyundan ölçülen gerçekler düz yazılır; grubun kayıtlarına yapılan benzetmeler ayrıca işaretlenir.

## Sefer

Sefer Türkiye'deki üsten başlar ve yedi bölümden oluşur: üs bölümü ve grupların kayıtlı tarihlerine göre ayrılmış altı dönem bölümü.

Her bölümün kısa bir ana hattı vardır; ana hattaki görevler sırayla açılır ve bölümün ana hattını kazanınca sonraki bölüm açılır. Yan görevler ve açık dosyalar bölüm açıldığı anda oynanabilir, ama yeni bölüm açmaz.

Haritadaki bölgeler, üs dışında, grupların kayıtlarda atfedildiği ülkelerdir; bu, o ülkenin ya da halkının düşman olduğu anlamına gelmez. Atfı bilinmeyen gruplar "açık dosyalar" panosundadır.

## Görev dosyası: kurgu ve bilgi

Her görev dosyasında iki ayrı belge vardır. Olay dosyası (SENARYO) oyun için yazılmış bir kurgudur; gerçek bir kurumu, kişiyi ya da saldırıyı anlatmaz.

İstihbarat notu (KAYITLI BİLGİ) düşmanın MITRE ATT&CK kaydından ve kaydın kaynaklarından alınır; her bilginin kaynağı yanındadır. Kaynağı olmayan bir şey yazılmaz.

Teknik kodlarına dokununca tekniğin ne olduğunu, saldırganın neden kullandığını ve savunmanın onu nasıl fark ettiğini anlatan Türkçe bir kart açılır.

## Görev türleri ve eksik taşla başlamak

Savunmada siyahsın, düşman önce oynar ve sen eksik taşla başlarsın. Saldırıda beyazsın ve düşman eksik başlar. Tatbikatta taşlar eşittir.

Zorluk düşmanın gücünden gelir ve eksik taşı ile saati belirler. Eksik taşla başlayacaksan en değerli eksik taşını başlamadan önce puanla geri alabilirsin.

*Zorluğa göre eksik taş ve saat*

| Zorluk | Düşman gücü | Savunmada senin eksiğin | Saldırıda düşmanın eksiği | Saat |
|---|---|---|---|---|
| 1 | 1200'ün altı | Piyon | Piyon | 10 dk + 5 sn |
| 2 | 1200–1499 | Piyon | At | 10 dk + 5 sn |
| 3 | 1500–1799 | Piyon | Fil | 8 dk + 3 sn |
| 4 | 1800–2099 | At | At ve piyon | 5 dk + 3 sn |
| 5 | 2100 ve üstü | At | Kale | 5 dk + 2 sn |

## Düşmanın gücü

Düşmanın gücü bir insanın çevrimiçi (Lichess hızlı) derecesiyle verilir. O derecedeki biri gibi oynar: çoğunlukla makul hamleler yapar, ara sıra insanın gözden kaçıracağı türden büyük bir hata yapar.

Seferde ana hattın gücü 900'den 2400'e doğru yükselir; her görev en yakın seviyeyle oynanır. Serbest oyunda "tam güç" de seçilebilir.

Düşmanın tarzı, grubun ATT&CK'te kayıtlı tekniklerinden türetilen bir benzetmedir; gücünü değiştirmez.

*Güç seviyeleri*

| Derece | Seviye |
|---|---|
| 600 | yeni başlayan |
| 800 | acemi |
| 1000 | temel |
| 1200 | gelişen |
| 1400 | orta |
| 1600 | kulüp |
| 1800 | güçlü kulüp |
| 2000 | ileri |
| 2200 | uzman |
| 2400 | usta |

## Düşmanı okumak: tahmin

Düşmanın sırası geldiğinde kritik bir an varsa (mat tehdidi, tek iyi hamle, savunmasız bir taş gibi) saat durur ve sana düşmanın bir sonraki hamlesi sorulur. İstersen 3–4 hamlelik bir hat da tahmin edebilirsin.

Tam isabet 3 puan, Yakın 1 puan kazandırır; tutmayan tahmin 2 puan götürür, Geçildi puan değiştirmez.

## Plan beyanı

Açılış teorisinden çıktığında bir kısa vadeli (2–4 hamlede sonuç veren) ve bir uzun vadeli plan seçmen istenir. Sonraki her hamlen bu plana uyuyor, uymuyor ya da tarafsız diye işaretlenir.

Plan tamamlanınca ya da pozisyon değişip anlamını yitirince yeni bir plan seçmen istenir.

## Alarm

Senin sıranda kazandıran bir an (bir ya da iki hamlede mat, ya da materyal kazancı) varsa süreli bir alarm çıkar; çözüm söylenmez. İki alarm arasında en az sekiz hamlen geçer.

Süre mat 1 için 30, mat 2 için 45, materyal için 40 saniyedir. Sefer görevlerinde zamanında bulursan 4 ya da 5 puan ve hızına göre 3 puana kadar ek kazanırsın; kaçırırsan 1 puan gider, geç bulmak puan değiştirmez. Seferin dışındaki görevlerde alarm puan getirmez.

## Sorular oyunu ne kadar kessin?

Oyunu başlatırken soru sıklığını sen seçersin. "Sorma" oyunu hiç kesmez, "Ara sıra" yalnızca önemli anlarda kısa bir soru getirir, "Sık" tahmin, plan ve alarmların hepsini açar. Varsayılanı Ayarlar'dan değiştirebilirsin.

## Puanlar

Sefere 20 puanla başlarsın. Bakiye hiçbir zaman eksiye düşmez; yetmeyen bir satın alma reddedilir. Her kazanç ve harcama puan defterinde bir satırdır.

Seferde hamle geri alınamaz; ipucu ve harekât planı puanla alınır.

*Kazanç ve harcama*

| Olay | Puan |
|---|---|
| Görevi ilk kez kazanmak (zorluk 1–5) | +15 / +20 / +25 / +30 / +35 |
| Kazanılmış görevi yeniden kazanmak | ilk kazancın %25'i |
| Hiç kazanılmamış görevde beraberlik | ilk kazancın %40'ı |
| Kayıp | −3 |
| İpucu / harekât planı | −8 |
| 60 saniye ek süre (oyun başına en fazla 3) | −5 |
| Eksik taşı geri almak: piyon / at, fil / kale | −6 / −12 / −18 |

## Kaybetmek

Kaybetmek seferi bitirmez: görev açık kalır ve tekrar oynanabilir. Her kayıp o görevdeki düşmanı 75 derece zayıflatır; bu en fazla dört kayıp için geçerlidir ve güç 700'ün altına inmez.

Terk etmek için düğmeye iki kez basman gerekir.

## Görev sonu değerlendirmesi

Oyunun sonunda tahtada olanlar, grubun kayıtlı davranışıyla karşılaştırılır. Oyundan ölçülen gerçekler düz yazılır; grubun kayıtlarına yapılan benzetmeler "benzetme" diye ayrıca işaretlenir.

Değerlendirmeyi görev dosyasında ve puan defterinde bulabilirsin.

## Vaka soruları

Vaka ekranında dedektif soruları çözersin: olay izlerinden düşmanı bulmak, takma ad, ülke atfı, teknik ve zaman çizelgesi. Her sorunun veriyle sınanan tek bir doğru cevabı vardır; cevaptan sonra nedenleri ve kaynakları görürsün.

Hızlı cevap ek puan getirir. Doğru cevap sefer bakiyene puan ekler, yanlış cevap biraz düşürür; vakalardan bir günde en fazla 30 puan kazanılır. Yanlış bildiğin düşmanlar aralıklı tekrarla daha sık karşına çıkar.

## Düşmanlar

Düşmanlar ekranında 178 MITRE ATT&CK tehdit grubu ve ATT&CK'te olmayan 6 devlet siber birimi var. Her grubun Türkçe dosyası kısa geçmişini, hedeflerini, operasyonlarını, imza tekniklerini ve takma adlarını kaynaklarıyla verir.

Ülke atfı kaynağın kendi ihtiyat ifadesiyle verilir; kaynağı olmayan alan "bilinmiyor" yazar.

## Bir bilgi yanlışsa

Oyundaki her gerçek bilginin bir kaynağı vardır. Yanlış ya da eksik bir bilgi görürsen depodaki
"Bilgi doğruluğu bildirimi" şablonuyla, doğrusunu gösteren kaynağı da ekleyerek bildir
([CONTRIBUTING.md](../CONTRIBUTING.md)).

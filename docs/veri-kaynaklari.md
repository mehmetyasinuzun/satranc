# Veri kaynakları ve yeniden üretim

Oyundaki gerçek bilgilerin hepsi aşağıdaki kaynaklardan gelir. Kural tek: **uydurma yok.**
Kaynağı olmayan bilgi yazılmaz, alan boş kalır ve arayüzde "bilinmiyor" görünür. Kurgu
(görev senaryoları) ayrı dosyada durur ve her yerde kurgu olarak etiketlenir.

## Düşman kadrosu (`data/adversaries/`)

| Dosya | Ne | Nasıl üretilir |
|---|---|---|
| `attack-groups.json` | 178 ATT&CK grubu: ad, takma adlar, temizlenmiş İngilizce açıklama, teknikler, yazılımlar, kampanyalar, kaynak listesi; teknik ve taktik tabloları | `tools/build-adversaries.py` ile ATT&CK STIX paketinden |
| `dossiers-tr.json` | 178 grubun elle yazılmış Türkçe dosyası | Elle; her ifade bir kaynak anahtarına bağlı |
| `extra-actors.json` | ATT&CK'te olmayan 6 devlet siber birimi | Elle; her bilgi bir kaynak adresiyle |
| `techniques-tr.json` | 540 teknik ve 15 taktik için Türkçe açıklama | Elle; türetilen alanlar `tools/techniques-tr.py sync` ile |
| `LICENSE-MITRE-ATTACK.txt` | MITRE telif satırı ve lisans metni | MITRE'nin lisans dosyasından |

### ATT&CK verisi

Kaynak: MITRE ATT&CK Enterprise **v20.1**, resmî STIX paketi
(`enterprise-attack-20.1.json`, [mitre-attack/attack-stix-data](https://github.com/mitre-attack/attack-stix-data)).
Kullanılan dosyanın SHA-256 özeti:
`539a843a7b53ed9749740b2123dddae3726b1a4831841c32aca740b011b910b5`.

```bash
python3 -I tools/build-adversaries.py /yol/enterprise-attack-20.1.json
```

Araç hiçbir şey indirmez; verilen dosyayı okur ve `attack-groups.json`'u yazar. Çıktı
deterministiktir: aynı girdiyle yeniden çalıştırmak bayt bayt aynı dosyayı verir
(`ATTACK_STIX=/yol/enterprise-attack-20.1.json` ile testler bunu da denetler). İptal
edilmiş ya da kullanımdan kalkmış kayıtlar alınmaz.

Açıklamadan **kural tabanlı** çıkarımlar yapılır: atfedilen ülke, sponsor ifadesi,
"en az şu yıldan beri" yılı, hedef sektörler ve bölgeler, motivasyon. Her çıkarım kanıt
cümlesini ve kaynaktaki ihtiyat ifadesini ("attributed to", "suspected", "-based"...)
birlikte taşır; eşleşme yoksa değer boş kalır. Yalnızca hedef olarak geçen bir ülke atıf
sayılmaz; "Russian-speaking" gibi dil ifadeleri ülke atfına çevrilmez.

### Türkçe dosyalar

Her dosyada geçmiş, görev, hedefler, operasyonlar, imza teknikleri, takma adlar ve
ilişkiler vardır. Her ifadenin `cite` listesi şunlardan birine bağlanır:

- `attack`: grubun ATT&CK sayfası (açıklaması ve teknik kayıtları),
- `attack:C0024` gibi: gruba atfedilmiş bir ATT&CK kampanyası,
- grubun ATT&CK kaynak listesindeki bir rapor anahtarı.

Dosyanın kaynak listesi tam olarak atıf yapılan anahtarlardan oluşur. Gruplar arası ilişki
yalnızca ATT&CK açıklaması bir bağ kurduğunda, kaynağın kendi ihtiyatıyla yazılır.
`tests/test_adversary.py` bu kuralları 178 dosyanın hepsinde denetler.

### Katalog dışı birimler

Unit 8200 ve beş başka devlet siber birimi. Her bilgi açılıp okunmuş bir kaynak adresine
(resmî yayın ya da tanınmış bir haber kuruluşu) bağlıdır; basında iddia olarak geçen bir
şey iddia olarak yazılır. Bu birimler ATT&CK gruplarından `kind` alanıyla ayrılır ve
seferde düşman olarak yer almaz.

### Teknik sözlüğü

Kadronun kullandığı 516 teknik ve bunların 24 üst tekniği (toplam 540) ile 15 taktik.
`explain_tr` yalnızca tekniğin ATT&CK açıklamasından, `detect_tr` yalnızca ATT&CK tespit
stratejisi ve analiz metinlerinden yazıldı. İngilizce ad, adres, taktikler, ilk cümle ve tespit
stratejisi kimlikleri STIX'ten türetilir:

```bash
python3 -I tools/techniques-tr.py check --stix /yol/enterprise-attack-20.1.json
```

`check` kullanılan her tekniğin kaydı olduğunu, bilinmeyen kimlik bulunmadığını, Türkçe
metinlerin dolu olduğunu ve türetilen alanların STIX ile birebir aynı olduğunu denetler;
`sync` türetilen alanları yeniden yazar, Türkçe metinlere dokunmaz.

## Sefer (`data/campaign/`)

- `campaign.json`: kurallar ve sayılar (güç bantları, saatler, eksik taş, puan ekonomisi, alarm).
- `story.json`: yalnızca **kurgu** (görev senaryoları) ve CTI dersi metinleri. Gerçek gruplarla
  ilgili hiçbir bilgi bu dosyada yazılmaz; görev ekranındaki istihbarat notu çalışma anında
  kadrodan, kaynaklarıyla okunur.

Bölümler grupların kayıtlı tarihlerinden kurulur: "en az şu yıldan beri" cümlesi, ilk
kampanya tarihi ya da kaynak listesindeki en eski rapor.

## Harita (`web/static/data/world.json`)

Natural Earth "Admin 0 - Countries" verisinden (kamu malı) üretilir. Ham indirme depoya
girmez; yolu argüman olarak verilir:

```bash
python3 tools/build-world-map.py /yol/ne_110m_admin_0_countries.geojson
```

Natural Earth'ün varsayılan görünümü kullanılır; tartışmalı sınırlar için ayrıca bir iddia
eklenmez. Antarktika haritaya alınmaz.

## Açılış kitabı (`data/openings/`)

[lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0), 3865 açılış.
Açılış adları kitapta İngilizce saklanır; kullanıcıya `core/openings_tr.py` üzerinden Türkçe gider.

## Rakip gücü (`core/humanlike.py`)

Seviyelerin hedef hata oranları ChessStats'in Lichess derece rehberinden alınmış, lwsed'in
450 oyunculuk ölçümüyle çapraz kontrol edilmiştir; konuma bağlı davranış McIlroy-Young ve
arkadaşlarının KDD 2020 çalışmasına dayanır. Kaynağı olmayan model varsayımları kodda
ayrıca işaretlidir.

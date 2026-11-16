"""Beceri boyutlari ve CTI karsiliklari.

Kullanicinin asil sorusu "nerede sikinti yasiyorum?" oldugu icin her hata bir
veya daha fazla **beceri boyutuna** yazilir. Profilleme katmani bu etiketleri
toplayarak zayiflik teshisi yapar.

Boyutlar iki katmanda tutulur:

* ``DIMENSIONS``     : klasik satranc becerileri.
* ``CTI_DIMENSIONS`` : ayni verinin siber tehdit istihbarati diline cevrilmis
                       hali. Ayri bir panelde gosterilir, karismaz.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional


@dataclass(frozen=True, slots=True)
class Dimension:
    """Tek bir beceri boyutu."""

    key: str
    name: str
    short: str
    description: str
    #: Bu boyutta dusuk skor aliniyorsa onerilecek calisma tipi.
    remedy: str
    #: Anlamli bir skor icin gereken en az ornek sayisi.
    min_samples: int = 12
    #: Skorun yonu: True ise "hata orani" olarak olculur (az = iyi).
    inverse: bool = True


DIMENSIONS: dict[str, Dimension] = {
    "opening": Dimension(
        key="opening",
        name="Açılış bilgisi",
        short="Açılış",
        description="Teorik hatlarda ne kadar derine gidiyorsun ve kitaptan "
                    "çıktığında pozisyonu tutabiliyor musun.",
        remedy="repertoire",
    ),
    "tactics_offense": Dimension(
        key="tactics_offense",
        name="Taktik görüş (saldırı)",
        short="Taktik görüş",
        description="Kazanç getiren çatal, bağlama, şiş gibi taktikleri "
                    "pozisyonda fark edip kullanabilme.",
        remedy="puzzles",
    ),
    "tactics_defense": Dimension(
        key="tactics_defense",
        name="Taktik dikkat (savunma)",
        short="Taktik dikkat",
        description="Düşmanın taktiğine düşmeme, hamle öncesi tehdit taraması "
                    "yapma alışkanlığı.",
        remedy="puzzles",
    ),
    "attack": Dimension(
        key="attack",
        name="Saldırı yürütme",
        short="Saldırı",
        description="Düşman şah üzerindeki baskıyı kurup sonuca götürme; "
                    "başlatılan saldırının sönümlenmemesi.",
        remedy="attack_drill",
    ),
    "defense": Dimension(
        key="defense",
        name="Savunma direnci",
        short="Savunma",
        description="Geride olduğun pozisyonda en iyi direnci gösterme, "
                    "kötü durumu daha da kötüleştirmeme.",
        remedy="defense_drill",
    ),
    "positional": Dimension(
        key="positional",
        name="Pozisyonel oyun ve plan",
        short="Pozisyonel",
        description="Taktik olmayan hatalar: plansız hamleler, piyon yapısını "
                    "bozma, taşları kötü kareye koyma, merkezi ihmal etme.",
        remedy="positional_study",
    ),
    "conversion": Dimension(
        key="conversion",
        name="Kazanılmış oyunu bitirme",
        short="Bitirme",
        description="Kazanılmış pozisyonu galibiyete çevirme. Oyunu elden kaçırma "
                    "sorunu en çok burada görünür.",
        remedy="conversion_drill",
    ),
    "endgame": Dimension(
        key="endgame",
        name="Final tekniği",
        short="Final",
        description="Az taşlı pozisyonlarda doğru plan, şahı oyuna sokma, "
                    "piyon yarışı ve teorik bilgi.",
        remedy="endgame_drill",
    ),
    "initiative": Dimension(
        key="initiative",
        name="İnisiyatif ve gambit oyunu",
        short="İnisiyatif",
        description="Materyal feda ettikten sonra inisiyatifi kullanabilme; "
                    "gambit pozisyonlarında tempo ile oynama.",
        remedy="gambit_drill",
        min_samples=6,
    ),
    "time": Dimension(
        key="time",
        name="Zaman yönetimi",
        short="Zaman",
        description="Oyunun hangi evresinde saat harcadığını ve zaman baskısı altında "
                    "hata oranındaki artışı ölçer.",
        remedy="time_discipline",
        min_samples=8,
    ),
}


@dataclass(frozen=True, slots=True)
class CtiDimension:
    """Ayni oyunlardan dogrudan olculen istihbarat analizi becerisi.

    ``measure`` olcumun tam tanimidir (arayuzde "nasil olculuyor" olarak gosterilir).
    ``sources`` artik bos: CTI skorlari satranc skorlarinin karisimi degildir.
    """

    key: str
    name: str
    short: str
    description: str
    measure: str
    analyst_note: str
    sources: tuple[tuple[str, float], ...] = ()


CTI_DIMENSIONS: dict[str, CtiDimension] = {
    "adversary_modeling": CtiDimension(
        key="adversary_modeling",
        name="Düşmanı modelleme / tehdit öngörüsü",
        short="Tehdit tespiti",
        description="Düşman bir tehdit kurduğunda bunu fark edip doğru karşılama oranı (tespit duyarlılığı).",
        measure="Olay: düşmanın bir önceki hamlesi tehdit kurdu ya da şah/korumasız taş baskısı var; "
                "sonucu belli olmamış pozisyon, geri alma ve bilinçli feda hariç. Başarı: tehdit "
                "bırakılmadı ve hata yapılmadı. %85 başarı = 80 puan.",
        analyst_note="Düşük skor, kendi planına odaklanıp karşı tarafın niyetini okumayı ihmal "
                     "etmek anlamına gelir; istihbarat analizinde en sık görülen hata tipi.",
    ),
    "threat_triage": CtiDimension(
        key="threat_triage",
        name="Tehdit önceliklendirme",
        short="Önceliklendirme",
        description="Aynı anda birden fazla tehdit varken doğru olanı ele alma becerisi.",
        measure="Olay: aynı anda birden fazla tehdit altında karar anı. Başarı: hata yok ve tehdit "
                "bırakılmadı. %80 başarı = 80 puan.",
        analyst_note="Çoklu tehdit altında yanlış önceliği seçmek, kaynağı yanlış yere harcamakla aynıdır.",
    ),
    "initiative_posture": CtiDimension(
        key="initiative_posture",
        name="Proaktif duruş",
        short="Proaktif duruş",
        description="Kendi planını yürütme oranı ve saldırırken karar kalitesi.",
        measure="Yarısı hacim: karar anlarında tehdit kuran hamle payı (%30 = tam). Yarısı kalite: "
                "saldırı hamlelerindeki hata oranının genel hata oranına göre farkı.",
        analyst_note="Sürekli reaktif kalmak, tehdit avcılığı yerine olay müdahalesine sıkışmak "
                     "demektir; ama kalitesiz proaktiflik de gürültü üretir.",
    ),
    "risk_calibration": CtiDimension(
        key="risk_calibration",
        name="Baskı altında karar",
        short="Kritik kararlar",
        description="Tek doğru hamlenin olduğu kritik anlarda doğruyu bulma ve bilinçli fedaların sağlamlığı.",
        measure="Olay: kritik an (en iyi hamle ile ikincisi arasında kazanma şansında ≥%15 fark) ya da şah/tehditli feda. "
                "Başarı: kritik anda kazanma şansında en çok %5 kayıp; fedada hata olmaması. %70 başarı = 80 puan.",
        analyst_note="Kritik anda yanlış karar, zaman baskısında yanlış önceliklendirilmiş bir olay "
                     "müdahalesine benzer: en çok kaybettiren hatalar burada.",
    ),
    "pattern_recall": CtiDimension(
        key="pattern_recall",
        name="Örüntü hafızası",
        short="Örüntü hafızası",
        description="Seni yenen düşman tekniklerinin (TTP) zamanla azalıp azalmadığı. 50 = değişim yok.",
        measure="Oyunlar tarih sırasıyla ikiye bölünür; en az 3 kez görülen her TTP için erken ve geç "
                "dönemde 100 hamle başına sıklık karşılaştırılır. 50 üstü iyileşme, altı kötüleşme.",
        analyst_note="Tekrarlayan hata, kurumsal hafızanın çalışmadığının göstergesidir; ders "
                     "çıkarılmamış demektir.",
    ),
    "operational_closure": CtiDimension(
        key="operational_closure",
        name="Harekâtı sonuçlandırma",
        short="Sonuçlandırma",
        description="Kazanan konuma geçilen oyunları sonuca çevirme oranı.",
        measure="Olay: iki hamle üst üste %80+ kazanma şansına ulaşılan oyun. Başarı: alınan puan "
                "(galibiyet 1, beraberlik 0,5). %85 = 80 puan.",
        analyst_note="Bulguyu tespit edip harekete geçirememekle aynıdır: analiz doğru, kapanış eksik.",
    ),
}


#: Hangi motif hangi boyuta isaret eder.
MOTIF_TO_DIMENSION: dict[str, str] = {
    "fork": "tactics_defense",
    "pin": "tactics_defense",
    "skewer": "tactics_defense",
    "discovered_attack": "tactics_defense",
    "double_attack": "tactics_defense",
    "hanging_piece": "tactics_defense",
    "trapped_piece": "tactics_defense",
    "back_rank": "tactics_defense",
    "removing_defender": "tactics_defense",
    "overloaded_defender": "tactics_defense",
    "deflection": "tactics_defense",
    "zwischenzug": "tactics_defense",
    "mate": "tactics_defense",
    "mate_threat": "tactics_defense",
    "material_win": "tactics_offense",
    "promotion": "endgame",
    "unsound_sacrifice": "initiative",
    "king_attack": "attack",
}


#: Onerilen calisma tipleri (teshis -> antrenman modulu).
REMEDIES: dict[str, str] = {
    "repertoire": "Açılış repertuarı çalışması (aralıklı tekrar)",
    "puzzles": "Kendi oyunlarından üretilen taktik bulmacaları",
    "attack_drill": "Saldırı pozisyonları: şah avını sonuca götürme",
    "defense_drill": "Savunma pozisyonları: en iyi direnci bulma",
    "positional_study": "Pozisyonel plan çalışması: yapısal karar noktaları",
    "conversion_drill": "Bitirme pozisyonları: kazanılmış oyunu kazanmak",
    "endgame_drill": "Final tekniği pozisyonları",
    "gambit_drill": "Gambit ve inisiyatif pozisyonları",
    "time_discipline": "Zaman disiplini: evrelere göre saat dağılımı",
}


def dimension(key: str) -> Optional[Dimension]:
    return DIMENSIONS.get(key)


def dimension_name(key: str) -> str:
    dim = DIMENSIONS.get(key)
    return dim.name if dim else key


def all_dimension_keys() -> list[str]:
    return list(DIMENSIONS)


def all_cti_keys() -> list[str]:
    return list(CTI_DIMENSIONS)

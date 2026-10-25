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
        description="Rakibin taktiğine düşmeme, hamle öncesi tehdit taraması "
                    "yapma alışkanlığı.",
        remedy="puzzles",
    ),
    "attack": Dimension(
        key="attack",
        name="Saldırı yürütme",
        short="Saldırı",
        description="Rakip şah üzerindeki baskıyı kurup sonuca götürme; "
                    "başlatılan saldırının sönümlenmemesi.",
        remedy="attack_drill",
    ),
    "defense": Dimension(
        key="defense",
        name="Savunma direnci",
        short="Savunma",
        description="Dezavantajlı pozisyonda en iyi direnci gösterme, "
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
        name="Avantajı dönüştürme",
        short="Dönüştürme",
        description="Kazanan pozisyonu kazanca çevirme. Oyunu geliştirmede "
                    "yetersizlik en çok burada görünür.",
        remedy="conversion_drill",
    ),
    "endgame": Dimension(
        key="endgame",
        name="Final tekniği",
        short="Final",
        description="Az taşlı pozisyonlarda doğru plan, şah aktivasyonu, "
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
        description="Hangi fazda saat yaktığını ve zaman baskısı altında "
                    "hata oranındaki artışı ölçer.",
        remedy="time_discipline",
        min_samples=8,
    ),
}


@dataclass(frozen=True, slots=True)
class CtiDimension:
    """Satranc verisinin istihbarat analizi diline cevrilmis hali."""

    key: str
    name: str
    description: str
    #: Hangi satranc boyutlarindan beslenir (anahtar -> agirlik).
    sources: tuple[tuple[str, float], ...]
    analyst_note: str


CTI_DIMENSIONS: dict[str, CtiDimension] = {
    "adversary_modeling": CtiDimension(
        key="adversary_modeling",
        name="Rakip modelleme / tehdit öngörüsü",
        description="Karşı tarafın bir sonraki hamlesini hesaba katma oranı. "
                    "Rakip ciddi bir tehdit kurduğunda bunu fark edip "
                    "etmediğin ölçülür.",
        sources=(("tactics_defense", 0.7), ("positional", 0.3)),
        analyst_note="Düşük skor, kendi planına odaklanıp karşı tarafın "
                     "niyetini okumayı ihmal etmek anlamına gelir; istihbarat "
                     "analizinde en sık görülen hata tipi.",
    ),
    "threat_triage": CtiDimension(
        key="threat_triage",
        name="Tehdit önceliklendirme",
        description="Aynı anda birden fazla tehdit varken doğru olanı ele alma "
                    "becerisi.",
        sources=(("tactics_defense", 0.5), ("defense", 0.5)),
        analyst_note="Çoklu tehdit altında yanlış önceliği seçmek, kaynağı "
                     "yanlış yere harcamakla aynıdır.",
    ),
    "initiative_posture": CtiDimension(
        key="initiative_posture",
        name="Proaktif duruş",
        description="Kendi planını yürütme ile yalnızca tepki verme arasındaki "
                    "denge. Reaktif oyun oranı yüksekse inisiyatif karşı tarafta.",
        sources=(("attack", 0.6), ("initiative", 0.4)),
        analyst_note="Sürekli reaktif kalmak, tehdit avcılığı yerine olay "
                     "müdahalesine sıkışmak demektir.",
    ),
    "risk_calibration": CtiDimension(
        key="risk_calibration",
        name="Risk kalibrasyonu",
        description="Keskin, geri dönüşü olmayan hamlelerin ne kadarının "
                    "gerçekten işe yaradığı. Hem aşırı temkinlilik hem aşırı "
                    "risk düşük skor üretir.",
        sources=(("initiative", 0.5), ("tactics_offense", 0.5)),
        analyst_note="Kalibrasyon bozukluğu, düşük güvenli bulguları yüksek "
                     "güvenle raporlamaya benzer.",
    ),
    "pattern_recall": CtiDimension(
        key="pattern_recall",
        name="Örüntü hafızası",
        description="Aynı hatanın tekrar edilme oranı. Daha önce görülen bir "
                    "motife yeniden düşmek bu skoru düşürür.",
        sources=(("tactics_defense", 0.4), ("opening", 0.3),
                 ("tactics_offense", 0.3)),
        analyst_note="Tekrarlayan hata, kurumsal hafızanın çalışmadığının "
                     "göstergesidir; ders çıkarılmamış demektir.",
    ),
    "operational_closure": CtiDimension(
        key="operational_closure",
        name="Harekâtı sonuçlandırma",
        description="Üstünlüğü sonuca çevirme oranı. Kazanan pozisyonu "
                    "kaybetmek veya berabere bırakmak bu skoru düşürür.",
        sources=(("conversion", 0.7), ("endgame", 0.3)),
        analyst_note="Bulguyu tespit edip aksiyona dönüştürememek ile aynıdır: "
                     "analiz doğru, kapanış eksik.",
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
    "conversion_drill": "Dönüştürme pozisyonları: kazananı kazanmak",
    "endgame_drill": "Final tekniği pozisyonları",
    "gambit_drill": "Gambit ve inisiyatif pozisyonları",
    "time_discipline": "Zaman disiplini: faz bazlı saat dağılımı",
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

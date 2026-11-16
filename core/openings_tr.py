"""Acilis adlarinin Turkcesi.

Kitap (ECO tablolari) Ingilizce ad tasir: "Sicilian Defense: Najdorf Variation,
English Attack". Kullaniciya giden her ad buradan gecer ve Turkce satranc
dilindeki yerlesik karsiligi alir: "Sicilya Savunması: Najdorf Varyantı,
İngiliz Saldırısı".

Kurallar:
- Aile adlari (iki nokta oncesi) sozlukten; yoksa kelime kurallariyla.
- Ozel adlar (Najdorf, Caro-Kann, London, Giuoco Piano) oldugu gibi kalir,
  yalnizca tur sozcugu Turkcelesir (Variation -> Varyantı).
- Islem tekrar uygulanabilir: Turkce bir ad degismeden cikar. Boylece eski
  kayitlardaki Ingilizce adlar okunurken, yeni kayitlardaki Turkce adlar
  bozulmadan ayni yerden gecebilir.

Arama (``OpeningBook.search``) Ingilizce ad uzerinden calismayi surdurur;
``web/static/js/core/fold.js`` Turkce sorguyu Ingilizceye cevirir.
"""

from __future__ import annotations

import re
from typing import Optional

# Aile adlari: Turkce satranc yayinlarindaki yerlesik karsiliklar.
FAMILY_TR: dict[str, str] = {
    "Sicilian Defense": "Sicilya Savunması",
    "Ruy Lopez": "İspanyol Açılışı",
    "French Defense": "Fransız Savunması",
    "Queen's Gambit": "Vezir Gambiti",
    "Queen's Gambit Declined": "Vezir Gambiti Reddi",
    "Queen's Gambit Accepted": "Vezir Gambiti Kabulü",
    "Italian Game": "İtalyan Oyunu",
    "English Opening": "İngiliz Açılışı",
    "King's Gambit": "Şah Gambiti",
    "King's Gambit Accepted": "Şah Gambiti Kabulü",
    "King's Gambit Declined": "Şah Gambiti Reddi",
    "King's Indian Defense": "Şah Hint Savunması",
    "King's Indian Attack": "Şah Hint Saldırısı",
    "Caro-Kann Defense": "Caro-Kann Savunması",
    "Nimzo-Indian Defense": "Nimzo-Hint Savunması",
    "Queen's Pawn Game": "Vezir Piyonu Oyunu",
    "Queen's Pawn": "Vezir Piyonu Oyunu",
    "Queen's Indian Defense": "Vezir Hint Savunması",
    "Pseudo Queen's Indian Defense": "Yalancı Vezir Hint Savunması",
    "Queen's Indian Accelerated": "Hızlandırılmış Vezir Hint Savunması",
    "Semi-Slav Defense": "Yarı Slav Savunması",
    "Semi-Slav Defense Accepted": "Yarı Slav Savunması Kabulü",
    "Slav Defense": "Slav Savunması",
    "Slav Indian": "Slav-Hint Savunması",
    "Dutch Defense": "Hollanda Savunması",
    "Benoni Defense": "Benoni Savunması",
    "Grünfeld Defense": "Grünfeld Savunması",
    "Neo-Grünfeld Defense": "Yeni Grünfeld Savunması",
    "Alekhine Defense": "Aljehin Savunması",
    "Indian Defense": "Hint Savunması",
    "East Indian Defense": "Doğu Hint Savunması",
    "Old Indian Defense": "Eski Hint Savunması",
    "Bogo-Indian Defense": "Bogo-Hint Savunması",
    "Scotch Game": "İskoç Oyunu",
    "Petrov's Defense": "Petrov Savunması",
    "Four Knights Game": "Dört At Oyunu",
    "Three Knights Opening": "Üç At Açılışı",
    "Zukertort Opening": "Zukertort Açılışı",
    "Zukertort Defense": "Zukertort Savunması",
    "Réti Opening": "Réti Açılışı",
    "Scandinavian Defense": "İskandinav Savunması",
    "Philidor Defense": "Philidor Savunması",
    "Nimzowitsch Defense": "Nimzowitsch Savunması",
    "Bishop's Opening": "Fil Açılışı",
    "Vienna Game": "Viyana Oyunu",
    "Vienna Gambit": "Viyana Gambiti",
    "Modern Defense": "Modern Savunma",
    "King's Pawn Game": "Şah Piyonu Oyunu",
    "King's Pawn Opening": "Şah Piyonu Açılışı",
    "King's Knight Opening": "Şah Atı Açılışı",
    "Van Geet Opening": "Van Geet Açılışı",
    "Pterodactyl Defense": "Pterodaktil Savunması",
    "Catalan Opening": "Katalan Açılışı",
    "Bird Opening": "Bird Açılışı",
    "Pirc Defense": "Pirc Savunması",
    "Polish Opening": "Polonya Açılışı",
    "Polish Defense": "Polonya Savunması",
    "Tarrasch Defense": "Tarrasch Savunması",
    "Blackmar-Diemer Gambit": "Blackmar-Diemer Gambiti",
    "Blackmar-Diemer Gambit Accepted": "Blackmar-Diemer Gambiti Kabulü",
    "Blackmar-Diemer Gambit Declined": "Blackmar-Diemer Gambiti Reddi",
    "Grob Opening": "Grob Açılışı",
    "Hungarian Opening": "Macar Açılışı",
    "Nimzo-Larsen Attack": "Nimzo-Larsen Saldırısı",
    "Center Game": "Merkez Oyunu",
    "Center Game Accepted": "Merkez Oyunu Kabulü",
    "Latvian Gambit": "Letonya Gambiti",
    "Latvian Gambit Accepted": "Letonya Gambiti Kabulü",
    "Ponziani Opening": "Ponziani Açılışı",
    "Rat Defense": "Sıçan Savunması",
    "Trompowsky Attack": "Trompowsky Saldırısı",
    "Benko Gambit": "Benkö Gambiti",
    "Benko Gambit Accepted": "Benkö Gambiti Kabulü",
    "Benko Gambit Declined": "Benkö Gambiti Reddi",
    "Kádas Opening": "Kádas Açılışı",
    "Englund Gambit": "Englund Gambiti",
    "Englund Gambit Declined": "Englund Gambiti Reddi",
    "London System": "London Sistemi",
    "Owen Defense": "Owen Savunması",
    "Richter-Veresov Attack": "Richter-Veresov Saldırısı",
    "Ware Opening": "Ware Açılışı",
    "Ware Defense": "Ware Savunması",
    "English Defense": "İngiliz Savunması",
    "Barnes Opening": "Barnes Açılışı",
    "Barnes Defense": "Barnes Savunması",
    "Torre Attack": "Torre Saldırısı",
    "Lion Defense": "Aslan Savunması",
    "Danish Gambit": "Danimarka Gambiti",
    "Danish Gambit Accepted": "Danimarka Gambiti Kabulü",
    "Danish Gambit Declined": "Danimarka Gambiti Reddi",
    "Rubinstein Opening": "Rubinstein Açılışı",
    "Van't Kruijs Opening": "Van't Kruijs Açılışı",
    "Borg Defense": "Borg Savunması",
    "Mieses Opening": "Mieses Açılışı",
    "Sodium Attack": "Sodyum Saldırısı",
    "Mikenas Defense": "Mikenas Savunması",
    "St. George Defense": "Aziz George Savunması",
    "Elephant Gambit": "Fil Gambiti",
    "Rapport-Jobava System": "Rapport-Jobava Sistemi",
    "Amar Opening": "Amar Açılışı",
    "Colle System": "Colle Sistemi",
    "Portuguese Opening": "Portekiz Açılışı",
    "Blumenfeld Countergambit": "Blumenfeld Karşı Gambiti",
    "Blumenfeld Countergambit Accepted": "Blumenfeld Karşı Gambiti Kabulü",
    "Anderssen's Opening": "Anderssen Açılışı",
    "Clemenz Opening": "Clemenz Açılışı",
    "Formation": "Kuruluş",
    "English Orangutan": "İngiliz Orangutanı",
    "Horwitz Defense": "Horwitz Savunması",
    "Kangaroo Defense": "Kanguru Savunması",
    "Amazon Attack": "Amazon Saldırısı",
    "Marienbad System": "Marienbad Sistemi",
    "Mexican Defense": "Meksika Savunması",
    "Carr Defense": "Carr Savunması",
    "Goldsmith Defense": "Goldsmith Savunması",
    "Hippopotamus Defense": "Su Aygırı Savunması",
    "Amsterdam Attack": "Amsterdam Saldırısı",
    "Creepy Crawly Formation": "Creepy Crawly Kuruluşu",
    "Global Opening": "Global Açılış",
    "Lasker Simul Special": "Lasker Simultane Özel",
    "Saragossa Opening": "Zaragoza Açılışı",
    "Valencia Opening": "Valensiya Açılışı",
    "Australian Defense": "Avustralya Savunması",
    "Montevideo Defense": "Montevideo Savunması",
    "Zaire Defense": "Zaire Savunması",
    "Robatsch Defense": "Robatsch Savunması",
    "Wade Defense": "Wade Savunması",
    "Basque Opening": "Bask Açılışı",
    "Canard Opening": "Canard Açılışı",
    "Paleface Attack": "Solgun Yüz Saldırısı",
    "Döry Defense": "Döry Savunması",
    "Yusupov-Rubinstein System": "Yusupov-Rubinstein Sistemi",
    "Vulture Defense": "Akbaba Savunması",
    "Duras Gambit": "Duras Gambiti",
    "Fried Fox Defense": "Kızarmış Tilki Savunması",
    "Lemming Defense": "Lemming Savunması",
    "Czech Defense": "Çek Savunması",
    "Bongcloud Attack": "Bongcloud Saldırısı",
    "Gunderam Defense": "Gunderam Savunması",
    "Dresden Opening": "Dresden Açılışı",
    "Irish Gambit": "İrlanda Gambiti",
    "Hungarian Defense": "Macar Savunması",
    "Budapest Defense": "Budapeşte Gambiti",
    "Evans Gambit": "Evans Gambiti",
    "Two Knights Defense": "İki At Savunması",
}

# Varyant adlarinda cok kelimeli kaliplar; sira onemli (uzun once).
_PHRASES: list[tuple[str, str]] = [
    ("Main Line", "Ana Hat"),
    ("Two Knights", "İki At"),
    ("Three Knights", "Üç At"),
    ("Four Knights", "Dört At"),
    ("Four Pawns", "Dört Piyon"),
    ("Three Pawns", "Üç Piyon"),
    ("Two Pawns", "İki Piyon"),
    ("Queen's Pawn", "Vezir Piyonu"),
    ("King's Pawn", "Şah Piyonu"),
    ("Queen's Knight", "Vezir Atı"),
    ("King's Knight", "Şah Atı"),
    ("Queen's Bishop", "Vezir Fili"),
    ("King's Bishop", "Şah Fili"),
    ("King's Knight's", "Şah Atı"),
    ("Knight's Tour", "At Turu"),
    ("Bishop's", "Fil"),
    ("Queen's", "Vezir"),
    ("King's", "Şah"),
    ("Knight's", "At"),
    ("Queenside Storm", "Vezir Kanadı Fırtınası"),
    ("Kingside Storm", "Şah Kanadı Fırtınası"),
    ("Pawn Sacrifice", "Piyon Fedası"),
    ("Exchange Sacrifice", "Kalite Fedası"),
]

# Tek kelimelik karsiliklar. Ozel adlar listede yoktur, oldugu gibi kalir.
_WORDS: dict[str, str] = {
    # tur sozcukleri (baslik sonu)
    "Variation": "Varyantı", "Variations": "Varyantları", "Gambit": "Gambiti", "Countergambit": "Karşı Gambiti",
    "Defense": "Savunması", "Attack": "Saldırısı", "Counterattack": "Karşı Saldırısı", "System": "Sistemi",
    "Line": "Hattı", "Opening": "Açılışı", "Formation": "Düzeni", "Trap": "Tuzağı", "Game": "Oyunu",
    "Setup": "Kuruluşu", "Sacrifice": "Fedası", "Reversed": "Ters", "Accepted": "Kabul Edilen", "Declined": "Reddedilen",
    "Semi": "Yarı", "Neo": "Yeni", "Anglo": "İngiliz", "Queenside": "Vezir Kanadı", "Kingside": "Şah Kanadı",
    "Bind": "Kıskacı", "Hybrid": "Melez", "Bayonet": "Süngü", "Invitation": "Daveti", "Baltic": "Baltık",
    "Big": "Büyük", "Small": "Küçük", "Long": "Uzun", "Short": "Kısa", "Fast": "Hızlı", "Slow": "Yavaş",
    "Western": "Batı", "Eastern": "Doğu", "Northern": "Kuzey", "Southern": "Güney", "Great": "Büyük",
    # sifatlar
    "Classical": "Klasik", "Modern": "Modern", "Closed": "Kapalı", "Open": "Açık", "Exchange": "Değişim",
    "Fianchetto": "Fianketto", "Normal": "Normal", "Orthodox": "Ortodoks", "Advance": "İlerleme",
    "Symmetrical": "Simetrik", "Accelerated": "Hızlandırılmış", "Quiet": "Sakin", "Traditional": "Geleneksel",
    "Positional": "Pozisyonel", "Central": "Merkez", "Center": "Merkez", "Retreat": "Geri Çekilme",
    "Double": "Çifte", "Wing": "Kanat", "Old": "Eski", "New": "Yeni", "Knight": "At", "Knights": "At",
    "Bishop": "Fil", "Pawn": "Piyon", "Pawns": "Piyon", "Rook": "Kale", "Queen": "Vezir", "King": "Şah",
    "Deferred": "Geciktirilmiş", "Delayed": "Geciktirilmiş", "Early": "Erken", "Late": "Geç",
    "Improved": "Geliştirilmiş", "Hyper": "Hiper", "Anti": "Anti", "Pseudo": "Yalancı", "Half": "Yarım",
    "Mainline": "Ana Hat", "General": "Genel", "Standard": "Standart", "Solid": "Sağlam", "Sharp": "Keskin",
    "Poisoned": "Zehirli", "Dragon": "Ejder", "Dragondorf": "Ejderdorf", "Hedgehog": "Kirpi",
    "Stonewall": "Taş Duvar", "Castle": "Rok", "Castling": "Rok",
    # milletler ve yerler
    "English": "İngiliz", "Spanish": "İspanyol", "Scotch": "İskoç", "Russian": "Rus", "Czech": "Çek",
    "Austrian": "Avusturya", "Hungarian": "Macar", "Indian": "Hint", "Dutch": "Hollanda", "Polish": "Polonya",
    "Scandinavian": "İskandinav", "Sicilian": "Sicilya", "Vienna": "Viyana", "French": "Fransız",
    "Italian": "İtalyan", "German": "Alman", "Swedish": "İsveç", "Danish": "Danimarka", "Swiss": "İsviçre",
    "Yugoslav": "Yugoslav", "Latvian": "Leton", "Greek": "Yunan", "Irish": "İrlanda", "Portuguese": "Portekiz",
    "Argentine": "Arjantin", "Australian": "Avustralya", "American": "Amerikan", "Belgrade": "Belgrad",
    "Budapest": "Budapeşte", "Leningrad": "Leningrad", "Moscow": "Moskova", "Petersburg": "Petersburg",
    "Prague": "Prag", "Vienna": "Viyana", "Berlin": "Berlin", "Paris": "Paris", "London": "London",
    "Catalan": "Katalan", "Slav": "Slav", "Semi-Slav": "Yarı Slav", "Anglo-Slav": "İngiliz-Slav",
    "Anglo-Indian": "İngiliz-Hint", "Anglo-Dutch": "İngiliz-Hollanda", "Anglo-Scandinavian": "İngiliz-İskandinav",
    "Neo-Grünfeld": "Yeni Grünfeld", "Semi-Tarrasch": "Yarı Tarrasch", "Semi-Benoni": "Yarı Benoni",
    "Hippopotamus": "Su Aygırı", "Elephant": "Fil", "Lion": "Aslan", "Rat": "Sıçan", "Vulture": "Akbaba",
    "Kangaroo": "Kanguru", "Pterodactyl": "Pterodaktil", "Orangutan": "Orangutan", "Bird": "Bird",
    # baglaclar
    "with": "ile", "without": "-sız", "and": "ve", "or": "ya da",
}

_TAIL_KABUL = re.compile(r"\s+Accepted$")
_TAIL_RET = re.compile(r"\s+Declined$")
_DEFERRED = re.compile(r"^(.*?)\s+(?:Deferred|Delayed)$")
# Kelime sinirlari: tire ile bitisik parcalar ayri cevrilir (Semi-Classical -> Yarı-Klasik),
# noktalama oldugu gibi kalir; boylece islem tekrar uygulanabilir.
_WORD = re.compile(r"[A-Za-zÀ-ÿĀ-ſ]+(?:['’]s)?")


def _segment(text: str) -> str:
    """Tek bir varyant parcasi: 'Najdorf Variation, English Attack' icindeki 'English Attack'."""
    text = text.strip()
    if not text:
        return text
    suffix = ""
    if _TAIL_KABUL.search(text):
        text, suffix = _TAIL_KABUL.sub("", text), " (kabul)"
    elif _TAIL_RET.search(text):
        text, suffix = _TAIL_RET.sub("", text), " (ret)"
    deferred = _DEFERRED.match(text)
    if deferred:
        text = deferred.group(1)
    for en, tr in _PHRASES:
        text = re.sub(rf"\b{re.escape(en)}(?=\s|$|,)", tr, text)
    text = _WORD.sub(lambda m: _WORDS.get(m.group(0), m.group(0)), text)
    if deferred:
        text = f"Geciktirilmiş {text}"
    return text + suffix


def tr_opening(name: Optional[str]) -> Optional[str]:
    """'Sicilian Defense: Najdorf Variation' -> 'Sicilya Savunması: Najdorf Varyantı'."""
    if not name:
        return name
    head, sep, rest = name.partition(":")
    fam, _, fam_rest = head.partition(",")
    fam = fam.strip()
    parts = [FAMILY_TR.get(fam) or _segment(fam)]
    parts.extend(_segment(p) for p in fam_rest.split(",") if p.strip())
    out = ", ".join(parts)
    if sep and rest.strip():
        out += ": " + ", ".join(_segment(p) for p in rest.split(",") if p.strip())
    return out


def tr_family(family: Optional[str]) -> Optional[str]:
    return tr_opening(family)


def tr_variation(name: Optional[str]) -> Optional[str]:
    """Yalnizca iki nokta sonrasi: 'Najdorf Variation, English Attack' -> Turkcesi."""
    if not name:
        return name
    return ", ".join(_segment(p) for p in name.split(",") if p.strip())

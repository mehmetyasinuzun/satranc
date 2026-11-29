"""Acilis tanima ve acilis kitabi.

Veri kaynagi: lichess-org/chess-openings (CC0) - ``data/openings/*.tsv``.
Her satir ``ECO \\t isim \\t PGN`` biciminde. Kitap, EPD anahtarli bir sozluge
ve devam hamleleri agacina donusturulur:

* ``identify``         : oyunun hangi acilisa girdigini bulur.
* ``book_exit``        : oyuncunun teoriden ciktigi hamleyi bulur.
* ``continuations``    : bir pozisyondan bilinen devam hamleleri (antrenman icin).
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import threading
import unicodedata
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Iterable, Iterator, Optional, Sequence

import chess
from .openings_tr import tr_opening, tr_variation
import chess.pgn

DATA_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "openings"
)
CACHE_PATH = os.path.join(DATA_DIR, "_index.json")

#: Acilis fazinin en fazla kac ply surebilecegi (kitap eslesmesi icin ust sinir).
MAX_BOOK_PLY = 36

#: Onbellek bicimi degistiginde artir.
CACHE_VERSION = 3


def _normalize(text: str) -> str:
    """Arama icin metni sadelestirir.

    Kesme isaretleri, tireler ve aksanlar kaldirilir: "Queens Gambit" sorgusu
    "Queen's Gambit" kaydini, "Caro Kann" "Caro-Kann" kaydini, "Grunfeld" ise
    "Grünfeld" kaydini bulsun.
    """
    lowered = text.lower()
    for char in ("'", "’", "ʼ"):
        lowered = lowered.replace(char, "")
    decomposed = unicodedata.normalize("NFKD", lowered)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return stripped.replace("-", " ")


@dataclass(slots=True)
class OpeningEntry:
    """Kitaptaki tek bir acilis konumu."""

    eco: str
    name: str
    ply: int
    uci: tuple[str, ...]

    @property
    def family(self) -> str:
        """Acilis ailesi: ':' veya ',' oncesindeki ana ad."""
        head = self.name.split(":")[0]
        return head.split(",")[0].strip()

    @property
    def variation(self) -> Optional[str]:
        if ":" in self.name:
            return self.name.split(":", 1)[1].strip()
        return None

    def to_dict(self) -> dict[str, object]:
        # Kullaniciya giden ad Turkce; arama ve kitap eslesmesi icin Ingilizcesi ayrica tasinir.
        return {
            "eco": self.eco,
            "name": tr_opening(self.name),
            "name_en": self.name,
            "family": tr_opening(self.family),
            "family_en": self.family,
            "variation": tr_variation(self.variation),
            "ply": self.ply,
        }


@dataclass(slots=True)
class Continuation:
    """Kitapta bilinen bir devam hamlesi."""

    uci: str
    san: str
    eco: str
    name: str
    popularity: int = 1   # kitapta bu dalin kac varyantta goruldugu


class OpeningBook:
    """EPD anahtarli acilis kitabi."""

    def __init__(self) -> None:
        self._by_epd: dict[str, OpeningEntry] = {}
        self._children: dict[str, dict[str, Continuation]] = {}
        self._loaded = False
        self._lock = threading.Lock()

    # -- yukleme ----------------------------------------------------------

    def load(self) -> "OpeningBook":
        with self._lock:
            if self._loaded:
                return self
            if not self._load_cache():
                self._load_tsv()
                self._write_cache()
            self._loaded = True
        return self

    def _tsv_files(self) -> list[str]:
        if not os.path.isdir(DATA_DIR):
            return []
        return sorted(
            os.path.join(DATA_DIR, f)
            for f in os.listdir(DATA_DIR)
            if f.endswith(".tsv")
        )

    def _load_tsv(self) -> None:
        for path in self._tsv_files():
            with open(path, newline="", encoding="utf-8") as handle:
                reader = csv.DictReader(handle, delimiter="\t")
                for row in reader:
                    pgn = (row.get("pgn") or "").strip()
                    eco = (row.get("eco") or "").strip()
                    name = (row.get("name") or "").strip()
                    if not pgn or not name:
                        continue
                    self._ingest_line(eco, name, pgn)

    def _ingest_line(self, eco: str, name: str, pgn: str) -> None:
        """Tek bir kitap satirini isler.

        Ad **yalnizca satirin son pozisyonuna** yazilir: ara pozisyonlar o adi
        tasimaz, cunku kitapta kendi satirlari vardir. (Aksi halde 1.e4
        pozisyonu, icinden gectigi herhangi bir uzun varyantin adini alirdi.)
        Devam hamleleri agaci ise her adim icin kurulur.
        """
        board = chess.Board()
        moves: list[str] = []
        for token in pgn.split():
            if token.endswith(".") or (token[0].isdigit() and "." in token):
                continue
            try:
                move = board.parse_san(token)
            except (ValueError, AssertionError):
                return
            parent_epd = board.epd()
            san = board.san(move)
            board.push(move)
            moves.append(move.uci())
            child = self._children.setdefault(parent_epd, {})
            existing = child.get(move.uci())
            if existing is None:
                child[move.uci()] = Continuation(
                    uci=move.uci(), san=san, eco=eco, name=name
                )
            else:
                existing.popularity += 1
                # Daha kisa (daha genel) ad daha aciklayici olur.
                if len(name) < len(existing.name):
                    existing.eco, existing.name = eco, name

        if not moves:
            return
        epd = board.epd()
        entry = OpeningEntry(eco=eco, name=name, ply=len(moves), uci=tuple(moves))
        previous = self._by_epd.get(epd)
        if previous is None or len(previous.name) > len(name):
            self._by_epd[epd] = entry

    # -- onbellek ---------------------------------------------------------

    def _signature(self) -> str:
        """Kaynak dosyalarin iceriginden imza (degistirilme zamani degil).

        Tarayici surumunde dosyalar arsivden zaman damgasiz acilir; zamana bakan imza
        onbellegi her acilista gecersiz sayip kitabi bastan kuruyordu (P29). Ayni hesap
        ``tools/build-web.mjs`` icinde de yapilir; ikisi ayni kalmalidir.
        """
        parts = [f"v{CACHE_VERSION}"]
        for path in self._tsv_files():
            with open(path, "rb") as handle:
                digest = hashlib.sha256(handle.read()).hexdigest()[:16]
            parts.append(f"{os.path.basename(path)}:{digest}")
        return "|".join(parts)

    def _load_cache(self) -> bool:
        if not os.path.isfile(CACHE_PATH):
            return False
        try:
            with open(CACHE_PATH, encoding="utf-8") as handle:
                raw = json.load(handle)
            if raw.get("signature") != self._signature():
                return False
            self._by_epd = {
                epd: OpeningEntry(
                    eco=item[0], name=item[1], ply=item[2], uci=tuple(item[3])
                )
                for epd, item in raw["entries"].items()
            }
            self._children = {
                epd: {
                    uci: Continuation(
                        uci=uci, san=c[0], eco=c[1], name=c[2], popularity=c[3]
                    )
                    for uci, c in kids.items()
                }
                for epd, kids in raw["children"].items()
            }
            return bool(self._by_epd)
        except (OSError, ValueError, KeyError, TypeError, IndexError):
            return False

    def _write_cache(self) -> None:
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            payload = {
                "signature": self._signature(),
                "entries": {
                    epd: [e.eco, e.name, e.ply, list(e.uci)]
                    for epd, e in self._by_epd.items()
                },
                "children": {
                    epd: {
                        uci: [c.san, c.eco, c.name, c.popularity]
                        for uci, c in kids.items()
                    }
                    for epd, kids in self._children.items()
                },
            }
            tmp = CACHE_PATH + ".tmp"
            with open(tmp, "w", encoding="utf-8") as handle:
                json.dump(payload, handle)
            os.replace(tmp, CACHE_PATH)
        except OSError:
            pass  # onbellek yazilamadiysa sorun degil

    # -- sorgular ---------------------------------------------------------

    @property
    def size(self) -> int:
        self.load()
        return len(self._by_epd)

    def lookup(self, board: chess.Board) -> Optional[OpeningEntry]:
        """Tam bu pozisyona karsilik gelen acilis kaydi."""
        self.load()
        return self._by_epd.get(board.epd())

    def is_book(self, board: chess.Board) -> bool:
        """Pozisyon kitapta mi?"""
        self.load()
        epd = board.epd()
        return epd in self._by_epd or epd in self._children

    def continuations(self, board: chess.Board) -> list[Continuation]:
        """Bu pozisyondan bilinen teorik devamlar.

        Ad, devamdan sonraki pozisyonun **kendi** adidir ("e4 — King's Pawn
        Game"); o pozisyon adsizsa, icinden gecen en genel varyantin adi.
        """
        self.load()
        kids = self._children.get(board.epd(), {})
        out: list[Continuation] = []
        for child in kids.values():
            name, eco = child.name, child.eco
            try:
                probe = board.copy(stack=False)
                probe.push(chess.Move.from_uci(child.uci))
                own = self._by_epd.get(probe.epd())
                if own is not None:
                    name, eco = own.name, own.eco
            except ValueError:
                pass
            out.append(Continuation(uci=child.uci, san=child.san, eco=eco,
                                    name=name, popularity=child.popularity))
        return sorted(out, key=lambda c: (-c.popularity, c.san))

    def is_known_move(self, board: chess.Board, move: chess.Move) -> bool:
        """Bu hamle kitapta bu pozisyondan bilinen bir devam mi?"""
        self.load()
        return move.uci() in self._children.get(board.epd(), {})

    def identify(
        self, moves: Sequence[chess.Move], board: Optional[chess.Board] = None
    ) -> tuple[Optional[OpeningEntry], int]:
        """Oyunun acilisini ve kitaptan cikis ply'sini bulur.

        Kitapta eslesen **en derin adlandirilmis** pozisyon acilis adi olur.
        Bir hamle bilinen devam degilse ama sonuc pozisyonu kitapta adlandirilmis
        bir pozisyonsa (transpozisyon) kitap devam ediyor sayilir. Donen
        ``exit_ply``, kitapta bulunmayan ilk hamlenin sira numarasidir
        (1 tabanli); butun hamleler kitaptaysa son hamle + 1.
        """
        self.load()
        probe = (board or chess.Board()).copy(stack=False)
        best: Optional[OpeningEntry] = None
        exit_ply: Optional[int] = None
        last_ply = 0
        for index, move in enumerate(moves[:MAX_BOOK_PLY], start=1):
            if not probe.is_legal(move):
                break
            known = move.uci() in self._children.get(probe.epd(), {})
            probe.push(move)
            entry = self._by_epd.get(probe.epd())
            last_ply = index
            if entry is not None:
                # Transpozisyonla teoriye geri donus de en derin adi gunceller.
                if best is None or entry.ply >= best.ply or exit_ply is None:
                    best = entry
            if exit_ply is None and not known and entry is None:
                exit_ply = index
        return best, (exit_ply if exit_ply is not None else last_ply + 1)

    def book_depth(self, moves: Sequence[chess.Move]) -> int:
        """Oyunun kac ply boyunca kitapta kaldigi."""
        _, exit_ply = self.identify(moves)
        return max(0, exit_ply - 1)

    def walk(self, uci_moves: Iterable[str]) -> Iterator[tuple[chess.Board, Optional[OpeningEntry]]]:
        """UCI hamle dizisini oynarken her adimda (tahta, acilis) verir."""
        self.load()
        board = chess.Board()
        for uci in uci_moves:
            try:
                move = chess.Move.from_uci(uci)
            except ValueError:
                return
            if not board.is_legal(move):
                return
            board.push(move)
            yield board.copy(stack=False), self._by_epd.get(board.epd())

    def search(self, query: str, limit: int = 40) -> list[OpeningEntry]:
        """Acilis adinda arama (repertuar kurarken kullanilir).

        Kelime bazli eslesme yapar: "Sicilian Najdorf" sorgusu "Sicilian
        Defense: Najdorf Variation" kaydini bulur, cunku tum kelimelerin
        bulunmasi yeterlidir - bitisik olmalari gerekmez.
        """
        self.load()
        tokens = [t for t in _normalize(query).split() if t]
        if not tokens:
            return []
        phrase = " ".join(tokens)
        seen: set[str] = set()
        scored: list[tuple[int, int, int, str, OpeningEntry]] = []
        for entry in self._by_epd.values():
            haystack = _normalize(f"{entry.name} {entry.eco}")
            if not all(token in haystack for token in tokens):
                continue
            if entry.name in seen:
                continue
            seen.add(entry.name)
            # Siralama: tam ifade eslesmesi -> ifadenin adin basina yakinligi
            # -> sig hat -> kisa ad. Boylece "Queens Gambit" sorgusu
            # "Queen's Gambit" kaydini, onu iceren uzun varyantlardan once verir.
            position = haystack.find(phrase)
            scored.append(
                (
                    0 if position >= 0 else 1,
                    position if position >= 0 else 10_000,
                    entry.ply,
                    entry.name,
                    entry,
                )
            )
        scored.sort(key=lambda item: (item[0], item[1], item[2], len(item[3])))
        return [entry for *_, entry in scored[:limit]]

    def catalog(self, per_family: int = 10) -> list[dict[str, object]]:
        """Gezilebilir acilis katalogu: aileler, kok konum ve ana varyantlar."""
        self.load()
        groups: dict[str, list[OpeningEntry]] = {}
        for entry in self._by_epd.values():
            groups.setdefault(entry.family, []).append(entry)
        out: list[dict[str, object]] = []
        for family, entries in groups.items():
            entries.sort(key=lambda e: (e.ply, len(e.name)))
            root = next((e for e in entries if e.name == family), entries[0])
            # Onem: kitapta bu hattin altinda kac alt dal var. Cok calisilmis
            # varyantlar (Najdorf, Winawer...) one, tek satirlik egzotik hatlar sona.
            prefixes: dict[tuple[str, ...], int] = {}
            for x in entries:
                for k in range(1, len(x.uci) + 1):
                    key = tuple(x.uci[:k])
                    prefixes[key] = prefixes.get(key, 0) + 1
            variations = sorted((e for e in entries if e is not root and e.variation),
                                key=lambda e: (-prefixes.get(tuple(e.uci), 1), e.ply, e.name))
            # Ayni ust varyantin derin alt dallari yerine farkli varyantlar one cikar.
            seen: set[str] = set()
            picked = []
            for e in variations:
                head = (e.variation or "").split(",")[0]
                if head in seen:
                    continue
                seen.add(head)
                picked.append(e)
                if len(picked) >= per_family:
                    break
            out.append({"family": family, "title": tr_opening(family), "eco": root.eco, "count": len(entries),
                        "root": {"name": tr_opening(root.name), "name_en": root.name, "uci": list(root.uci), "ply": root.ply},
                        "variations": [{"name": tr_opening(e.name), "name_en": e.name,
                                        "variation": tr_variation(e.variation), "eco": e.eco,
                                        "uci": list(e.uci), "ply": e.ply,
                                        "depth": prefixes.get(tuple(e.uci), 1)} for e in picked]})
        out.sort(key=lambda f: -int(f["count"]))  # type: ignore[arg-type]
        return out

    def families(self) -> list[str]:
        """Kitaptaki ana acilis aileleri."""
        self.load()
        names = {e.family for e in self._by_epd.values()}
        return sorted(names)


_book: Optional[OpeningBook] = None
_book_lock = threading.Lock()


def book() -> OpeningBook:
    """Paylasilan acilis kitabi."""
    global _book
    with _book_lock:
        if _book is None:
            _book = OpeningBook().load()
        return _book


@lru_cache(maxsize=4096)
def _identify_cached(start_fen: str, uci_key: tuple[str, ...]) -> tuple[Optional[dict], int]:
    moves = [chess.Move.from_uci(u) for u in uci_key]
    entry, exit_ply = book().identify(moves, chess.Board(start_fen))
    return (entry.to_dict() if entry else None), exit_ply


def identify_game(
    moves: Sequence[chess.Move], start: Optional[chess.Board] = None
) -> tuple[Optional[dict], int]:
    """Onbellekli acilis tanima; (acilis sozlugu, kitaptan cikis ply) dondurur.

    Standart olmayan baslangic pozisyonlarinda kitap uygulanmaz.
    """
    start_fen = (start or chess.Board()).fen()
    if start is not None and start.epd() != chess.Board().epd():
        return None, 1
    key = tuple(m.uci() for m in moves[:MAX_BOOK_PLY])
    return _identify_cached(start_fen, key)

"""Oyun kaynaklari: Lichess, Chess.com ve PGN dosyasi.

Hepsi ayni seyi dondurur: ``chess.pgn.Game`` listesi. Analiz ve kayit
``ingest.pipeline`` tarafindan yapilir, boylece kaynak eklemek kolaydir.

Her iki API de token gerektirmez (yalnizca herkese acik oyunlar). Istekler
kullanicinin kendi hesabi icin yapilir; baska bir servise veri gonderilmez.
"""

from __future__ import annotations

import hashlib
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional, Sequence

import chess
import chess.pgn
import httpx

from core.analyzer import read_games

USER_AGENT = "satranc-analiz/1.0 (kisisel analiz araci)"

LICHESS_API = "https://lichess.org/api/games/user/{username}"
CHESSCOM_ARCHIVES = "https://api.chess.com/pub/player/{username}/games/archives"

#: Yalnizca standart satranc analiz edilir; varyantlar atlanir.
ALLOWED_VARIANTS = {"", "standard", "chess", "from position"}

#: Desteklenen hiz kategorileri (Lichess ``perfType`` adlari).
SPEEDS = ("bullet", "blitz", "rapid", "classical", "correspondence")

_USERNAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$")


def validate_username(username: str, platform: str) -> str:
    name = username.strip()
    if not _USERNAME.match(name):
        raise SourceError(
            f"Geçersiz {platform} kullanıcı adı: harf, rakam, '_' ve '-' kullanılabilir (2-30 karakter)."
        )
    return name


def _get(client: httpx.Client, url: str, **kwargs: object) -> httpx.Response:
    """429 ve gecici hatalarda geri cekilerek yeniden dener."""
    delay = 1.5
    for attempt in range(5):
        response = client.get(url, **kwargs)
        if response.status_code not in (429, 502, 503, 504):
            return response
        retry_after = response.headers.get("Retry-After")
        wait = float(retry_after) if retry_after and retry_after.isdigit() else delay
        time.sleep(min(wait, 30.0))
        delay *= 2
    return response


class SourceError(RuntimeError):
    """Kaynaktan veri alinamadi."""


@dataclass(slots=True)
class FetchResult:
    """Bir kaynaktan cekilen oyunlar."""

    games: list[chess.pgn.Game]
    source: str
    username: str
    skipped_variant: int = 0
    raw_count: int = 0
    note: Optional[str] = None


# ---------------------------------------------------------------------------
# Ortak filtreler
# ---------------------------------------------------------------------------


def is_standard(game: chess.pgn.Game) -> bool:
    """Oyun standart satranc mi (varyant degil)?"""
    variant = str(game.headers.get("Variant", "")).strip().lower()
    if variant not in ALLOWED_VARIANTS:
        return False
    fen = game.headers.get("FEN")
    if fen and _epd(fen) != chess.Board().epd():
        # "From Position" oyunlari acilis analizi icin anlamsiz.
        return False
    return True


def _epd(fen: str) -> str:
    try:
        return chess.Board(fen.strip()).epd()
    except ValueError:
        return ""


def plays_in(game: chess.pgn.Game, username: str) -> Optional[chess.Color]:
    """Kullanici bu oyunda hangi renkte oynadi?"""
    needle = username.strip().lower()
    if not needle:
        return None
    if str(game.headers.get("White", "")).strip().lower() == needle:
        return chess.WHITE
    if str(game.headers.get("Black", "")).strip().lower() == needle:
        return chess.BLACK
    return None


def _filter_games(
    games: Sequence[chess.pgn.Game],
    username: Optional[str],
    min_plies: int,
) -> tuple[list[chess.pgn.Game], int]:
    kept: list[chess.pgn.Game] = []
    skipped = 0
    for game in games:
        if not is_standard(game):
            skipped += 1
            continue
        moves = list(game.mainline_moves())
        if len(moves) < min_plies:
            skipped += 1
            continue
        if username and plays_in(game, username) is None:
            skipped += 1
            continue
        kept.append(game)
    return kept, skipped


# ---------------------------------------------------------------------------
# Lichess
# ---------------------------------------------------------------------------


def fetch_lichess(
    username: str,
    max_games: int = 30,
    speeds: Optional[Sequence[str]] = None,
    rated_only: bool = False,
    color: Optional[str] = None,
    since: Optional[datetime] = None,
    min_plies: int = 10,
    timeout: float = 60.0,
) -> FetchResult:
    """Lichess'ten kullanicinin son oyunlarini PGN olarak ceker.

    Lichess PGN akisi dondurur; ``clocks=true`` ile saat yorumlari gelir, bu da
    zaman yonetimi metrigini mumkun kilar.
    """
    username = validate_username(username, "Lichess")

    params: dict[str, object] = {
        # Varyant/kisa oyun/tekrar elemesi sonrasi istenen sayiya ulasmak icin fazla iste.
        "max": max(1, min(int(max_games) * 2 + 10, 300)),
        "clocks": "true",
        "evals": "false",
        "opening": "true",
        "moves": "true",
        "sort": "dateDesc",
    }
    if speeds:
        valid = [s for s in speeds if s in SPEEDS]
        if valid:
            params["perfType"] = ",".join(valid)
    if rated_only:
        params["rated"] = "true"
    if color in ("white", "black"):
        params["color"] = color
    if since is not None:
        params["since"] = int(since.replace(tzinfo=timezone.utc).timestamp() * 1000)

    try:
        with httpx.Client(timeout=timeout, follow_redirects=True) as client:
            response = _get(
                client,
                LICHESS_API.format(username=username),
                params=params,
                headers={
                    "Accept": "application/x-chess-pgn",
                    "User-Agent": USER_AGENT,
                },
            )
    except httpx.HTTPError as exc:
        raise SourceError(f"Lichess'e bağlanılamadı: {exc}") from exc

    if response.status_code == 404:
        raise SourceError(f"Lichess kullanıcısı bulunamadı: {username}")
    if response.status_code == 429:
        raise SourceError(
            "Lichess istek sınırına takıldı. Bir dakika bekleyip tekrar deneyin."
        )
    if response.status_code != 200:
        raise SourceError(
            f"Lichess beklenmeyen yanıt verdi: HTTP {response.status_code}"
        )

    text = response.text
    if not text.strip():
        return FetchResult(
            games=[], source="lichess", username=username,
            note="Bu filtrelerle oyun bulunamadı.",
        )

    all_games = read_games(text)
    kept, skipped = _filter_games(all_games, username, min_plies)
    return FetchResult(
        games=kept,
        source="lichess",
        username=username,
        skipped_variant=skipped,
        raw_count=len(all_games),
    )


# ---------------------------------------------------------------------------
# Chess.com
# ---------------------------------------------------------------------------


def fetch_chesscom(
    username: str,
    max_games: int = 30,
    speeds: Optional[Sequence[str]] = None,
    rated_only: bool = False,
    color: Optional[str] = None,
    min_plies: int = 10,
    timeout: float = 60.0,
) -> FetchResult:
    """Chess.com arsivlerinden son oyunlari ceker.

    Chess.com aylik arsivler sunar; en yeni aydan geriye dogru gidilir ve
    istenen sayiya ulasildiginda durulur.
    """
    username = validate_username(username, "Chess.com").lower()

    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    #: Chess.com ``time_class`` adlari Lichess'ten farklidir.
    # Chess.com'da klasik kategori yoktur; "daily" yazismali oyundur.
    class_map = {
        "bullet": "bullet",
        "blitz": "blitz",
        "rapid": "rapid",
        "correspondence": "daily",
    }
    wanted_classes = (
        {class_map[s] for s in speeds if s in class_map} if speeds else None
    )
    if wanted_classes is not None and not wanted_classes:
        raise SourceError("Chess.com'da klasik hız kategorisi yok. Kurşun, yıldırım ya da hızlı seç.")

    try:
        with httpx.Client(timeout=timeout, follow_redirects=True) as client:
            archives_response = _get(
                client, CHESSCOM_ARCHIVES.format(username=username), headers=headers
            )
            if archives_response.status_code == 404:
                raise SourceError(f"Chess.com kullanıcısı bulunamadı: {username}")
            if archives_response.status_code != 200:
                raise SourceError(
                    f"Chess.com beklenmeyen yanıt verdi: "
                    f"HTTP {archives_response.status_code}"
                )
            archives = archives_response.json().get("archives", [])
            if not archives:
                return FetchResult(
                    games=[], source="chesscom", username=username,
                    note="Bu hesapta arşivlenmiş oyun yok.",
                )

            collected: list[chess.pgn.Game] = []
            skipped = 0
            raw = 0
            failed_months = 0
            target = max_games * 2 + 10
            for archive_url in reversed(archives):          # en yeni aydan basla
                if len(collected) >= target:
                    break
                month = _get(client, archive_url, headers=headers)
                if month.status_code != 200:
                    failed_months += 1
                    continue
                entries = month.json().get("games", [])
                for entry in reversed(entries):             # ay icinde de en yeni
                    if len(collected) >= target:
                        break
                    raw += 1
                    if entry.get("rules") != "chess":
                        skipped += 1
                        continue
                    if rated_only and not entry.get("rated"):
                        skipped += 1
                        continue
                    if wanted_classes is not None and entry.get("time_class") not in wanted_classes:
                        skipped += 1
                        continue
                    pgn_text = entry.get("pgn")
                    if not pgn_text:
                        skipped += 1
                        continue
                    parsed = read_games(pgn_text, limit=1)
                    if not parsed:
                        skipped += 1
                        continue
                    game = parsed[0]
                    if color in ("white", "black"):
                        want = chess.WHITE if color == "white" else chess.BLACK
                        if plays_in(game, username) != want:
                            skipped += 1
                            continue
                    collected.append(game)
                time.sleep(0.25)   # arsivler arasinda nazik davran
    except httpx.HTTPError as exc:
        raise SourceError(f"Chess.com'a bağlanılamadı: {exc}") from exc

    kept, more_skipped = _filter_games(collected, username, min_plies)
    return FetchResult(
        games=kept,
        source="chesscom",
        username=username,
        skipped_variant=skipped + more_skipped,
        raw_count=raw,
        note=(f"{failed_months} aylık arşiv alınamadı (Chess.com yanıt vermedi)."
              if failed_months else None),
    )


# ---------------------------------------------------------------------------
# PGN dosyasi / metni
# ---------------------------------------------------------------------------


def fetch_pgn_text(
    pgn_text: str,
    username: Optional[str] = None,
    max_games: int = 2000,
    min_plies: int = 10,
) -> FetchResult:
    """Elle yuklenen PGN metnini okur.

    ``username`` verilmezse tum oyunlar alinir ve renk secimi cagirana kalir.
    """
    if not pgn_text.strip():
        raise SourceError("PGN metni boş.")
    all_games = read_games(pgn_text, limit=max_games + 1)
    if not all_games:
        raise SourceError("PGN içinde geçerli oyun bulunamadı.")
    truncated = len(all_games) > max_games
    all_games = all_games[:max_games]
    limit_note = f"Dosya uzun: yalnızca ilk {max_games} oyun okundu. Kalanı ayrı bir dosyayla aktar." if truncated else None
    kept, skipped = _filter_games(all_games, username, min_plies)
    if not kept and username and any(plays_in(g, username) is not None for g in all_games):
        # Ad dogru; oyunlar baska nedenle elendi.
        return FetchResult(games=[], source="pgn", username=username, skipped_variant=skipped, raw_count=len(all_games),
                           note=f"Oyunlar alınmadı: {min_plies} yarım hamleden kısa ya da standart satranç değil.")
    if not kept and username:
        # Kullanici adi eslesmedi; renk secimini cagirana birak.
        kept, skipped = _filter_games(all_games, None, min_plies)
        return FetchResult(
            games=kept,
            source="pgn",
            username=username or "",
            skipped_variant=skipped,
            raw_count=len(all_games),
            note=(
                f"'{username}' adı PGN başlıklarında bulunamadı; "
                f"oyunlar renk seçimiyle alındı." + (f" {limit_note}" if limit_note else "")
            ),
        )
    return FetchResult(
        games=kept,
        source="pgn",
        username=username or "",
        skipped_variant=skipped,
        raw_count=len(all_games),
        note=limit_note,
    )


# ---------------------------------------------------------------------------
# Yardimci
# ---------------------------------------------------------------------------


def fingerprint(game: chess.pgn.Game) -> str:
    """Oyunun kararli parmak izi: hamleler + oyuncular + tarih + tur.

    Surecten surece degismez (Python ``hash()`` degil, SHA-1). Ayni oyun farkli
    kaynaklardan gelse de ayni parmak izini verir.
    """
    h = game.headers
    moves = " ".join(m.uci() for m in game.mainline_moves())
    key = "|".join([
        str(h.get("White", "")).strip().lower(),
        str(h.get("Black", "")).strip().lower(),
        str(h.get("UTCDate") or h.get("Date") or ""),
        str(h.get("Round", "")),
        moves,
    ])
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:16]


_ID_RE = re.compile(r"^[A-Za-z0-9]{6,}$")


def game_identity(game: chess.pgn.Game, source: str) -> str:
    """``kaynak:platform_kimligi#parmak_izi``.

    Platform kimligi yalnizca gercek bir oyun URL'sinin son parcasi kimlik
    biciminde ise kullanilir; sadece alan adi ya da "Sehir, Ulke" gibi Site
    degerleri yok sayilir.
    """
    platform_id = ""
    for header in ("Link", "Site"):
        value = str(game.headers.get(header, "")).strip()
        if value.startswith("http") and value.count("/") >= 3:
            tail = value.rstrip("/").rsplit("/", 1)[-1]
            if _ID_RE.match(tail):
                platform_id = tail
                break
    return f"{source}:{platform_id}#{fingerprint(game)}"


def played_at(game: chess.pgn.Game) -> Optional[str]:
    """Oyunun oynandigi zamani ISO olarak dondurur."""
    date = str(game.headers.get("UTCDate") or game.headers.get("Date") or "").strip()
    clock = str(game.headers.get("UTCTime") or "").strip()
    if not date or date in ("????.??.??", "?"):
        end = str(game.headers.get("EndDate") or "").strip()
        if not end:
            return None
        date = end
    date = date.replace(".", "-")
    try:
        if clock:
            return datetime.strptime(
                f"{date} {clock}", "%Y-%m-%d %H:%M:%S"
            ).replace(tzinfo=timezone.utc).isoformat(timespec="seconds")
        return datetime.strptime(date, "%Y-%m-%d").replace(
            tzinfo=timezone.utc
        ).isoformat(timespec="seconds")
    except ValueError:
        return None

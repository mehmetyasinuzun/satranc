"""SQLite veri katmani.

Tasarim kurallari:

* **Her hamle tek satir.** Beceri etiketleri, motifler, neden kaydi ve varyantlar
  JSON olarak saklanir; toplama islemleri (metrikler) SQL + Python'da yapilir.
* **Her sorgu oyuncuya kapsamlidir.** Kimlikle okuma/yazma yapan butun
  yontemler ``player_id`` alir; bir profil digerinin verisini goremez.
* **Sema surumludur.** ``MIGRATIONS`` sirayla uygulanir; mevcut veri korunur.
* **Sorgu parametreleri kosullarla birlikte toplanir** (``_Where``), boylece
  yer tutucu sirasi ile parametre sirasi hicbir zaman ayrisamaz.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
import unicodedata
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator, Optional, Sequence

import chess

from core import config

SCHEMA_VERSION = 12
SQLITE_HEADER = b"SQLite format 3\x00"

BASE_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS players (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    name              TEXT NOT NULL UNIQUE,
    lichess_username  TEXT,
    chesscom_username TEXT,
    rating_estimate   INTEGER,
    created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS games (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    source         TEXT NOT NULL,
    source_id      TEXT,
    played_at      TEXT,
    white          TEXT,
    black          TEXT,
    user_color     TEXT NOT NULL,
    result         TEXT,
    user_score     REAL,
    time_control   TEXT,
    base_sec       INTEGER,
    inc_sec        INTEGER,
    speed          TEXT,
    user_elo       INTEGER,
    opp_elo        INTEGER,
    eco            TEXT,
    opening_name   TEXT,
    opening_family TEXT,
    book_exit_ply  INTEGER,
    ply_count      INTEGER,
    accuracy       REAL,
    acpl           REAL,
    profile        TEXT,
    analyzed_at    TEXT,
    final_fen      TEXT,
    pgn            TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_games_unique
    ON games(player_id, source, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_games_player ON games(player_id, played_at DESC);
CREATE INDEX IF NOT EXISTS idx_games_opening ON games(player_id, opening_family);

CREATE TABLE IF NOT EXISTS moves (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id              INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    player_id            INTEGER NOT NULL,
    ply                  INTEGER NOT NULL,
    color                TEXT NOT NULL,
    is_user              INTEGER NOT NULL,
    san                  TEXT,
    uci                  TEXT,
    fen_before           TEXT,
    fen_after            TEXT,
    cp_before            INTEGER,
    cp_after             INTEGER,
    wp_before            REAL,
    wp_after             REAL,
    wp_loss              REAL,
    cp_loss              INTEGER,
    class                TEXT,
    phase                TEXT,
    accuracy             REAL,
    best_uci             TEXT,
    best_san             TEXT,
    best_line            TEXT,
    is_book              INTEGER,
    is_critical          INTEGER,
    is_capture           INTEGER,
    is_check             INTEGER,
    see                  INTEGER,
    posture              TEXT,
    was_under_threat     INTEGER,
    created_threat       INTEGER,
    left_threat          INTEGER,
    multi_threat         INTEGER,
    material_diff        INTEGER,
    king_safety_own      REAL,
    king_safety_opp      REAL,
    attackers_on_opp_king INTEGER,
    clock_ms             INTEGER,
    time_spent_ms        INTEGER,
    motifs_missed        TEXT,
    motifs_allowed       TEXT,
    motifs_played        TEXT,
    skills               TEXT,
    comment              TEXT,
    puzzle_candidate     INTEGER
);

CREATE INDEX IF NOT EXISTS idx_moves_game ON moves(game_id, ply);
CREATE INDEX IF NOT EXISTS idx_moves_user ON moves(player_id, is_user);
CREATE INDEX IF NOT EXISTS idx_moves_class ON moves(player_id, is_user, class);

CREATE TABLE IF NOT EXISTS puzzles (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id     INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    game_id       INTEGER REFERENCES games(id) ON DELETE SET NULL,
    ply           INTEGER,
    fen           TEXT NOT NULL,
    side_to_move  TEXT,
    solution_uci  TEXT NOT NULL,
    solution_san  TEXT,
    solution_line TEXT,
    theme         TEXT,
    theme_label   TEXT,
    skill         TEXT,
    difficulty    INTEGER DEFAULT 2,
    played_uci    TEXT,
    played_san    TEXT,
    cp_swing      INTEGER,
    origin        TEXT DEFAULT 'own_game',
    created_at    TEXT NOT NULL,
    reps          INTEGER DEFAULT 0,
    lapses        INTEGER DEFAULT 0,
    ease          REAL DEFAULT 2.5,
    interval_days REAL DEFAULT 0,
    due_at        TEXT,
    last_result   TEXT,
    times_shown   INTEGER DEFAULT 0,
    times_solved  INTEGER DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_puzzles_unique ON puzzles(player_id, fen, solution_uci);
CREATE INDEX IF NOT EXISTS idx_puzzles_due ON puzzles(player_id, due_at);

CREATE TABLE IF NOT EXISTS repertoires (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    color      TEXT NOT NULL,
    notes      TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drill_cards (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    repertoire_id INTEGER NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
    player_id     INTEGER NOT NULL,
    fen           TEXT NOT NULL,
    expected_uci  TEXT NOT NULL,
    expected_san  TEXT,
    line_san      TEXT,
    line_uci      TEXT,
    ply           INTEGER,
    eco           TEXT,
    opening_name  TEXT,
    created_at    TEXT NOT NULL,
    reps          INTEGER DEFAULT 0,
    lapses        INTEGER DEFAULT 0,
    ease          REAL DEFAULT 2.5,
    interval_days REAL DEFAULT 0,
    due_at        TEXT,
    last_result   TEXT,
    times_shown   INTEGER DEFAULT 0,
    times_solved  INTEGER DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_drill_unique ON drill_cards(repertoire_id, fen, expected_uci);
CREATE INDEX IF NOT EXISTS idx_drill_due ON drill_cards(player_id, due_at);

CREATE TABLE IF NOT EXISTS metric_snapshots (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id    INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at   TEXT NOT NULL,
    layer        TEXT NOT NULL,
    dimension    TEXT NOT NULL,
    score        REAL,
    samples      INTEGER,
    games        INTEGER,
    detail       TEXT
);

CREATE TABLE IF NOT EXISTS live_games (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    updated_at  TEXT,
    user_color  TEXT NOT NULL,
    engine_elo  INTEGER,
    movetime_ms INTEGER,
    start_fen   TEXT,
    moves_uci   TEXT DEFAULT '',
    status      TEXT DEFAULT 'active',
    result      TEXT,
    mode        TEXT DEFAULT 'free',
    opening_goal TEXT,
    game_id     INTEGER REFERENCES games(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS review_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL,
    kind        TEXT NOT NULL,
    item_id     INTEGER NOT NULL,
    reviewed_at TEXT NOT NULL,
    correct     INTEGER,
    ms_spent    INTEGER,
    skill       TEXT
);

CREATE INDEX IF NOT EXISTS idx_review_log ON review_log(player_id, kind, reviewed_at);

CREATE TABLE IF NOT EXISTS path_progress (
    player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    lesson_key TEXT NOT NULL,
    learn      INTEGER DEFAULT 0,
    recall     INTEGER DEFAULT 0,
    recall_best INTEGER,
    apply      INTEGER DEFAULT 0,
    plan       INTEGER DEFAULT 0,
    updated_at TEXT,
    PRIMARY KEY (player_id, lesson_key)
);

CREATE TABLE IF NOT EXISTS puzzle_rejects (
    player_id INTEGER NOT NULL,
    game_id   INTEGER NOT NULL,
    ply       INTEGER NOT NULL,
    origin    TEXT NOT NULL,
    PRIMARY KEY (player_id, game_id, ply, origin)
);

CREATE TABLE IF NOT EXISTS campaign_progress (
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    mission_key TEXT NOT NULL,
    wins        INTEGER DEFAULT 0,
    draws       INTEGER DEFAULT 0,
    losses      INTEGER DEFAULT 0,
    last_result TEXT,
    last_live_id INTEGER,
    updated_at  TEXT,
    PRIMARY KEY (player_id, mission_key)
);

CREATE TABLE IF NOT EXISTS campaign_ledger (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    delta       INTEGER NOT NULL,
    balance     INTEGER NOT NULL CHECK (balance >= 0),
    reason      TEXT NOT NULL,
    kind        TEXT NOT NULL,
    mission_key TEXT,
    live_id     INTEGER
);

CREATE INDEX IF NOT EXISTS idx_campaign_ledger ON campaign_ledger(player_id, id);

CREATE TABLE IF NOT EXISTS campaign_results (
    live_id     INTEGER PRIMARY KEY,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    mission_key TEXT NOT NULL,
    outcome     TEXT NOT NULL,
    result      TEXT,
    termination TEXT,
    delta       INTEGER DEFAULT 0,
    unlocked    TEXT,
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learn_cards (
    player_id     INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    card_id       TEXT NOT NULL,
    reps          INTEGER DEFAULT 0,
    lapses        INTEGER DEFAULT 0,
    ease          REAL DEFAULT 2.5,
    interval_days REAL DEFAULT 0,
    due_at        REAL,
    first_at      REAL,
    last_at       REAL,
    seen          INTEGER DEFAULT 0,
    correct       INTEGER DEFAULT 0,
    PRIMARY KEY (player_id, card_id)
);

CREATE TABLE IF NOT EXISTS learn_choices (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    chapter   TEXT NOT NULL,
    hat       TEXT NOT NULL,
    made_at   REAL NOT NULL,
    PRIMARY KEY (player_id, chapter)
);

CREATE TABLE IF NOT EXISTS learn_events (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    card_id   TEXT NOT NULL,
    at        REAL NOT NULL,
    correct   INTEGER NOT NULL,
    gap_days  REAL
);
CREATE INDEX IF NOT EXISTS idx_learn_events ON learn_events(player_id, at);

CREATE TABLE IF NOT EXISTS learn_drills (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    chapter   TEXT NOT NULL,
    solved    INTEGER NOT NULL,
    at        REAL NOT NULL,
    PRIMARY KEY (player_id, chapter)
);

CREATE TABLE IF NOT EXISTS learn_labs (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    lab       TEXT NOT NULL,
    state     TEXT NOT NULL,
    best      INTEGER,
    done_at   REAL,
    PRIMARY KEY (player_id, lab)
);

CREATE TABLE IF NOT EXISTS learn_tests (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    form      TEXT NOT NULL,
    score     INTEGER NOT NULL,
    total     INTEGER NOT NULL,
    topics    TEXT NOT NULL,
    cards     INTEGER NOT NULL,
    at        REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS case_cards (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    card_key  TEXT NOT NULL,
    due_at    REAL,
    data      TEXT NOT NULL,
    PRIMARY KEY (player_id, card_key)
);

CREATE TABLE IF NOT EXISTS case_issued (
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL,
    issued_at   REAL NOT NULL,
    origin      TEXT,
    mission_key TEXT,
    answered    INTEGER DEFAULT 0,
    PRIMARY KEY (player_id, question_id)
);

CREATE TABLE IF NOT EXISTS case_results (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    created_at  REAL NOT NULL,
    question_id TEXT NOT NULL,
    kind        TEXT,
    difficulty  INTEGER,
    correct     INTEGER NOT NULL,
    points      INTEGER,
    intel_delta INTEGER,
    elapsed_ms  INTEGER,
    card_key    TEXT,
    mission_key TEXT,
    data        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_case_results ON case_results(player_id, id);

CREATE TABLE IF NOT EXISTS tablebase_cache (
    fen        TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""

#: Surum -> eklenecek sutunlar (tablo, sutun, tanim). Var olan sutun atlanir.
MIGRATIONS: list[tuple[int, list[tuple[str, str, str]]]] = [
    (2, [
        ("players", "slug", "TEXT"),
        ("players", "is_demo", "INTEGER DEFAULT 0"),
        ("players", "settings", "TEXT"),
        ("players", "last_active", "TEXT"),
        ("games", "assisted", "INTEGER DEFAULT 0"),
        ("games", "critical_square", "TEXT"),
        ("games", "curve_small", "TEXT"),
        ("games", "start_fen", "TEXT"),
        ("games", "refined_plies", "INTEGER"),
        ("games", "hints_used", "INTEGER DEFAULT 0"),
        ("games", "live_id", "INTEGER"),
        ("moves", "cause", "TEXT"),
        ("moves", "mate_before", "INTEGER"),
        ("moves", "mate_after", "INTEGER"),
        ("moves", "refutation_san", "TEXT"),
        ("moves", "refutation_line", "TEXT"),
        ("moves", "best_line_uci", "TEXT"),
        ("moves", "in_book", "INTEGER"),
        ("moves", "is_recapture", "INTEGER"),
        ("moves", "sacrifice_loss", "INTEGER"),
        ("moves", "depth", "INTEGER"),
        ("moves", "king_safety_after", "REAL"),
        ("moves", "hinted", "INTEGER DEFAULT 0"),
        ("moves", "best_cp", "INTEGER"),
        ("moves", "second_best_gap", "REAL"),
        ("moves", "opening_name", "TEXT"),
        ("puzzles", "solution_line_uci", "TEXT"),
        ("live_games", "goal_uci", "TEXT"),
        ("live_games", "base_ms", "INTEGER"),
        ("live_games", "inc_ms", "INTEGER"),
        ("live_games", "white_ms", "INTEGER"),
        ("live_games", "black_ms", "INTEGER"),
        ("live_games", "turn_started", "TEXT"),
        ("live_games", "move_times", "TEXT"),
        ("live_games", "assisted", "INTEGER DEFAULT 0"),
        ("live_games", "hints", "TEXT"),
        ("metric_snapshots", "filter_key", "TEXT DEFAULT ''"),
    ]),
    (3, [
        ("drill_cards", "line_key", "TEXT"),
        ("puzzles", "skills", "TEXT"),
        ("live_games", "termination", "TEXT"),
    ]),
    (4, [
        # Gorev kipi: bekleyen tahmin sorusu, notlanmis tahminler, acik hat tahmini,
        # beyan edilen plan ve hamle uyum kayitlari (hepsi JSON).
        ("live_games", "forecast_pending", "TEXT"),
        ("live_games", "forecasts", "TEXT"),
        ("live_games", "forecast_line", "TEXT"),
        ("live_games", "intent", "TEXT"),
        ("live_games", "adherence", "TEXT"),
        # Sure bittikten sonra suresiz devam: resmi sonuc degismez, bu ply'dan
        # itibaren hamleler profil olcumune girmez.
        ("live_games", "overtime_ply", "INTEGER"),
        ("live_games", "overtime_result", "TEXT"),
        ("live_games", "overtime_termination", "TEXT"),
        ("games", "overtime_ply", "INTEGER"),
        ("moves", "overtime", "INTEGER DEFAULT 0"),
    ]),
    (5, [
        # Dusman (tehdit grubu): oyunun karsisindaki aktor ve tarz seciminin
        # biriken kazanma olasiligi sapmasi (guc capasina geri cekmek icin).
        ("live_games", "adversary_id", "TEXT"),
        ("live_games", "style_balance", "REAL DEFAULT 0"),
        ("games", "adversary_id", "TEXT"),
    ]),
    (6, [
        # Sefer: canli oyunun bagli oldugu gorev (sefer tablolari BASE_SCHEMA'da).
        ("live_games", "campaign_mission", "TEXT"),
    ]),
    (7, [
        # Alarm: oyuncunun sirasinda motorla dogrulanmis kazandiran an (etkin olan ve gecmisi).
        ("live_games", "alarm", "TEXT"),
        ("live_games", "alarms", "TEXT"),
    ]),
    (8, [
        # Seferin anlati katmani: gorev sonu degerlendirmesi ve bolumlere tasinan eski gorev anahtarlari.
        ("campaign_results", "debrief", "TEXT"),
        ("campaign_progress", "legacy_keys", "TEXT"),
    ]),
    (9, [
        # Vaka suresi sorunun ekranda gorundugu andan olculur (#14): sunucu saatiyle, bir kez.
        ("case_issued", "shown_at", "REAL"),
    ]),
    (10, [
        # Oyun ici soru sikligi: akici (hic bolunmez) | az | tam. Bos deger eski oyundur: tam.
        ("live_games", "pace", "TEXT"),
        # Seferde alinan bilgi ("hint:12"): sayfa yenilenince ayni ipucu yeniden odetilmez.
        ("live_games", "bought", "TEXT"),
    ]),
]

POST_MIGRATION_SQL = """
CREATE UNIQUE INDEX IF NOT EXISTS idx_players_slug ON players(slug);
CREATE INDEX IF NOT EXISTS idx_snapshots ON metric_snapshots(player_id, layer, filter_key, dimension, created_at);
CREATE INDEX IF NOT EXISTS idx_live_player ON live_games(player_id, status);
"""


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _unjson(value: Optional[str], default: Any = None) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except (ValueError, TypeError):
        return default


def slugify(name: str) -> str:
    """'Yasin Kılıç' -> 'yasin-kilic' (Turkce harfler katlanir)."""
    table = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")
    text = unicodedata.normalize("NFKD", name.translate(table))
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text or "oyuncu"


def normalize_date(value: Optional[str]) -> Optional[str]:
    """PGN tarihini ISO'ya cevirir; bilinmeyen/kismi tarih -> None."""
    if not value:
        return None
    text = str(value).strip()
    if "?" in text or not text:
        return None
    if "T" in text:
        try:
            datetime.fromisoformat(text)
            return text
        except ValueError:
            return None
    text = text.replace(".", "-")
    try:
        return datetime.strptime(text, "%Y-%m-%d").replace(
            tzinfo=timezone.utc).isoformat(timespec="seconds")
    except ValueError:
        return None


class _Where:
    """Kosul + parametreyi birlikte toplayan kucuk yardimci."""

    def __init__(self) -> None:
        self.clauses: list[str] = []
        self.params: list[Any] = []

    def add(self, clause: str, *params: Any) -> "_Where":
        self.clauses.append(clause)
        self.params.extend(params)
        return self

    def sql(self) -> str:
        return " AND ".join(self.clauses) if self.clauses else "1=1"


# ---------------------------------------------------------------------------
# Veritabani
# ---------------------------------------------------------------------------


class Database:
    """Thread-local baglantilarla SQLite erisimi."""

    def __init__(self, path: Optional[str] = None) -> None:
        self.path = path or str(config.get("database.path"))
        os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
        self._local = threading.local()
        self._init_lock = threading.Lock()
        self._write_lock = threading.RLock()
        self._initialised = False
        self.generation = 0
        self.init()

    # -- baglanti ---------------------------------------------------------

    def _conn(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(self.path, timeout=30.0, check_same_thread=False,
                                   isolation_level=None)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys = ON")
            conn.execute("PRAGMA journal_mode = WAL")
            conn.execute("PRAGMA synchronous = NORMAL")
            conn.execute("PRAGMA busy_timeout = 30000")
            self._local.conn = conn
        return conn

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        """Yazma islemi: tek yazar, hata olursa geri alir."""
        conn = self._conn()
        with self._write_lock:
            try:
                conn.execute("BEGIN IMMEDIATE")
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def query(self, sql: str, params: Sequence[Any] = ()) -> list[sqlite3.Row]:
        return self._conn().execute(sql, list(params)).fetchall()

    def query_one(self, sql: str, params: Sequence[Any] = ()) -> Optional[sqlite3.Row]:
        return self._conn().execute(sql, list(params)).fetchone()

    def execute(self, sql: str, params: Sequence[Any] = ()) -> sqlite3.Cursor:
        with self.tx() as conn:
            return conn.execute(sql, list(params))

    def snapshot(self) -> bytes:
        with self._write_lock:
            return self._conn().serialize()

    def get_meta(self, key: str) -> Optional[str]:
        row = self.query_one("SELECT value FROM meta WHERE key=?", (key,))
        return str(row["value"]) if row else None

    def set_meta(self, key: str, value: str) -> None:
        self.execute("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)", (key, value))

    def tablebase_get(self, fen: str) -> Optional[str]:
        row = self.query_one("SELECT data FROM tablebase_cache WHERE fen=?", (fen,))
        return str(row["data"]) if row else None

    def tablebase_put(self, fen: str, data: str) -> None:
        self.execute("INSERT OR REPLACE INTO tablebase_cache(fen, data, fetched_at) VALUES (?, ?, ?)",
                     (fen, data, utcnow()))

    def restore(self, data: bytes) -> dict[str, int]:
        if len(data) < 100 or data[:16] != SQLITE_HEADER:
            raise ValueError("Bu dosya bir SQLite yedeği değil.")
        image = bytearray(data)
        if image[18:20] == b"\x02\x02":
            image[18:20] = b"\x01\x01"
        source = sqlite3.connect(":memory:")
        try:
            try:
                source.deserialize(bytes(image))
                tables = {r[0] for r in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                row = source.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()                     if "meta" in tables else None
                if source.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise ValueError("Yedek dosyası bozuk.")
            except sqlite3.DatabaseError as exc:
                raise ValueError(f"Yedek okunamadı: {exc}") from exc
            if row is None or not {"players", "games", "puzzles", "repertoires"} <= tables:
                raise ValueError("Bu dosya bu uygulamanın yedeği değil.")
            version = int(row[0])
            if version > SCHEMA_VERSION:
                raise ValueError(f"Yedek daha yeni bir sürümden (şema {version}); önce uygulamayı güncelle.")
            with self._write_lock:
                source.backup(self._conn())
                self._initialised = False
                self.init()
                self.generation += 1
        finally:
            source.close()
        return {
            "players": int(self.query_one("SELECT COUNT(*) AS n FROM players")["n"]),
            "games": int(self.query_one("SELECT COUNT(*) AS n FROM games")["n"]),
            "schema_version": version,
        }

    def init(self) -> None:
        with self._init_lock:
            if self._initialised:
                return
            conn = self._conn()
            conn.executescript(BASE_SCHEMA)
            row = conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
            current = int(row["value"]) if row else 0
            for version, columns in MIGRATIONS:
                if version <= current:
                    continue
                for table, column, definition in columns:
                    existing = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}
                    if column not in existing:
                        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
            conn.executescript(POST_MIGRATION_SQL)
            # Eski satirlara slug ver.
            for player in conn.execute("SELECT id, name FROM players WHERE slug IS NULL").fetchall():
                conn.execute("UPDATE players SET slug=? WHERE id=?",
                             (self._unique_slug(conn, player["name"], player["id"]), player["id"]))
            conn.execute(
                "INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)",
                (str(max(SCHEMA_VERSION, current)),),
            )
            conn.commit()
            self._initialised = True

    # -- egitim patikasi ------------------------------------------------------

    def path_progress(self, player_id: int) -> dict[str, dict[str, Any]]:
        rows = self.query("SELECT * FROM path_progress WHERE player_id = ?", (player_id,))
        return {r["lesson_key"]: dict(r) for r in rows}

    def set_path_step(self, player_id: int, lesson_key: str, step: str,
                      mistakes: Optional[int] = None) -> dict[str, Any]:
        if step not in ("learn", "recall", "apply", "plan"):
            raise ValueError("Geçersiz adım.")
        with self.tx() as conn:
            conn.execute("INSERT OR IGNORE INTO path_progress(player_id, lesson_key, updated_at) VALUES (?, ?, ?)",
                         (player_id, lesson_key, utcnow()))
            conn.execute(f"UPDATE path_progress SET {step} = 1, updated_at = ? WHERE player_id = ? AND lesson_key = ?",
                         (utcnow(), player_id, lesson_key))
            if step == "recall" and mistakes is not None:
                conn.execute("UPDATE path_progress SET recall_best = MIN(COALESCE(recall_best, 999), ?) "
                             "WHERE player_id = ? AND lesson_key = ?", (int(mistakes), player_id, lesson_key))
        return self.path_progress(player_id).get(lesson_key, {})

    def close(self) -> None:
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
            self._local.conn = None

    # -- oyuncular --------------------------------------------------------

    @staticmethod
    def _unique_slug(conn: sqlite3.Connection, name: str, own_id: Optional[int] = None) -> str:
        base = slugify(name)
        slug, n = base, 2
        while True:
            row = conn.execute("SELECT id FROM players WHERE slug=?", (slug,)).fetchone()
            if row is None or row["id"] == own_id:
                return slug
            slug = f"{base}-{n}"
            n += 1

    def create_player(
        self,
        name: str,
        rating_estimate: Optional[int] = None,
        lichess_username: Optional[str] = None,
        chesscom_username: Optional[str] = None,
        is_demo: bool = False,
    ) -> int:
        name = name.strip()
        if not name:
            raise ValueError("Profil adı boş olamaz.")
        with self.tx() as conn:
            if conn.execute("SELECT 1 FROM players WHERE name=?", (name,)).fetchone():
                raise ValueError(f"'{name}' adında bir profil zaten var.")
            cur = conn.execute(
                "INSERT INTO players(name, slug, rating_estimate, lichess_username, "
                "chesscom_username, is_demo, created_at, last_active) VALUES (?,?,?,?,?,?,?,?)",
                (name, self._unique_slug(conn, name), rating_estimate, lichess_username,
                 chesscom_username, int(is_demo), utcnow(), utcnow()),
            )
            return int(cur.lastrowid)

    def get_or_create_player(self, name: str, **fields: Any) -> int:
        name = name.strip() or "ben"
        row = self.query_one("SELECT id FROM players WHERE name = ?", (name,))
        if row is not None:
            return int(row["id"])
        try:
            return self.create_player(name, **fields)
        except ValueError:
            row = self.query_one("SELECT id FROM players WHERE name = ?", (name,))
            if row is None:
                raise
            return int(row["id"])

    def get_player(self, player_id: int) -> Optional[sqlite3.Row]:
        return self.query_one("SELECT * FROM players WHERE id = ?", (player_id,))

    def get_player_by_slug(self, slug: str) -> Optional[sqlite3.Row]:
        return self.query_one("SELECT * FROM players WHERE slug = ?", (slug,))

    def list_players(self) -> list[dict[str, Any]]:
        rows = self.query(
            "SELECT p.*, "
            " (SELECT COUNT(*) FROM games g WHERE g.player_id = p.id) AS games, "
            " (SELECT MAX(COALESCE(g.played_at, g.analyzed_at)) FROM games g "
            "   WHERE g.player_id = p.id) AS last_game, "
            " (SELECT COUNT(*) FROM live_games l WHERE l.player_id = p.id "
            "   AND l.status = 'active') AS active_games "
            "FROM players p ORDER BY p.is_demo, COALESCE(p.last_active, p.created_at) DESC"
        )
        return [self._player_dict(r) for r in rows]

    @staticmethod
    def _player_dict(row: sqlite3.Row) -> dict[str, Any]:
        data = dict(row)
        data["is_demo"] = bool(data.get("is_demo"))
        data["settings"] = _unjson(data.get("settings"), {})
        return data

    def update_player(self, player_id: int, **fields: Any) -> None:
        allowed = {"lichess_username", "chesscom_username", "rating_estimate", "name",
                   "settings", "last_active"}
        items = [(k, v) for k, v in fields.items() if k in allowed]
        if not items:
            return
        with self.tx() as conn:
            sets, params = [], []
            for key, value in items:
                if key == "settings" and not isinstance(value, str):
                    value = _json(value)
                sets.append(f"{key} = ?")
                params.append(value)
                if key == "name":
                    sets.append("slug = ?")
                    params.append(self._unique_slug(conn, str(value), player_id))
            params.append(player_id)
            conn.execute(f"UPDATE players SET {', '.join(sets)} WHERE id = ?", params)

    def touch_player(self, player_id: int) -> None:
        self.execute("UPDATE players SET last_active=? WHERE id=?", (utcnow(), player_id))

    def delete_player(self, player_id: int) -> None:
        with self.tx() as conn:
            conn.execute("DELETE FROM moves WHERE player_id=?", (player_id,))
            conn.execute("DELETE FROM review_log WHERE player_id=?", (player_id,))
            conn.execute("DELETE FROM drill_cards WHERE player_id=?", (player_id,))
            conn.execute("DELETE FROM players WHERE id=?", (player_id,))

    # -- oyunlar ----------------------------------------------------------

    def game_exists(self, player_id: int, source: str, source_id: Optional[str]) -> bool:
        if not source_id:
            return False
        row = self.query_one(
            "SELECT 1 FROM games WHERE player_id = ? AND source = ? AND source_id = ?",
            (player_id, source, source_id),
        )
        return row is not None

    def game_exists_any_source(self, player_id: int, fingerprint: str) -> bool:
        """Ayni oyun baska bir kaynaktan da aktarilmis mi (hamle parmak izi)."""
        row = self.query_one(
            "SELECT 1 FROM games WHERE player_id = ? AND source_id LIKE ?",
            (player_id, f"%#{fingerprint}"),
        )
        return row is not None

    def insert_report(
        self,
        player_id: int,
        report: Any,
        user_color: chess.Color,
        speed: Optional[str] = None,
        played_at: Optional[str] = None,
        game_id: Optional[int] = None,
        assisted: bool = False,
        hints_used: int = 0,
        live_id: Optional[int] = None,
        hinted_plies: Sequence[int] = (),
        overtime_ply: Optional[int] = None,
        adversary_id: Optional[str] = None,
        generation: Optional[int] = None,
    ) -> int:
        """Analiz raporunu kaydeder.

        ``generation``: isin basladigi andaki ``self.generation``. Arada yedek yuklendiyse
        profil kimlikleri baskasina ait olabilir; kayit ``InterruptedError`` ile durur.

        ``game_id`` verilirse oyun **yerinde** guncellenir: kimlik degismez,
        bulmacalar ve canli oyun baglantisi korunur, islem atomiktir.
        ``overtime_ply`` verilirse o ply ve sonrasi (sure bittikten sonra suresiz
        devam) ``overtime`` isaretlenir; oyun isabeti yalnizca onceki hamlelerden.
        """
        from core import timecontrol

        stats = report.stats_for(user_color)
        color_name = "white" if user_color == chess.WHITE else "black"
        tc = timecontrol.parse(report.time_control)
        opening = report.opening or {}
        user_elo = report.white_elo if user_color == chess.WHITE else report.black_elo
        opp_elo = report.black_elo if user_color == chess.WHITE else report.white_elo
        when = normalize_date(played_at) or normalize_date(report.date)

        user_moves = [m for m in report.moves if m.color == user_color]
        critical = max(user_moves, key=lambda m: m.wp_loss, default=None)
        critical_square = (
            critical.uci[2:4] if critical is not None and critical.wp_loss >= 10 else None
        )
        curve = report.eval_curve
        if len(curve) > 24:
            step = (len(curve) - 1) / 23
            curve = [curve[round(i * step)] for i in range(24)]

        game_values = {
            "player_id": player_id,
            "source": report.source,
            "source_id": report.source_id,
            "played_at": when,
            "white": report.white,
            "black": report.black,
            "user_color": color_name,
            "result": report.result,
            "user_score": report.result_for(user_color),
            "time_control": report.time_control,
            "base_sec": tc.base if tc.kind == "live" else None,
            "inc_sec": tc.inc if tc.kind == "live" else None,
            "speed": speed or tc.speed,
            "user_elo": user_elo,
            "opp_elo": opp_elo,
            "eco": opening.get("eco"),
            "opening_name": opening.get("name_en") or opening.get("name"),
            "opening_family": opening.get("family_en") or opening.get("family"),
            "book_exit_ply": report.book_exit_ply,
            "ply_count": len(report.moves),
            "accuracy": stats.accuracy,
            "acpl": stats.acpl,
            "profile": report.profile_name,
            "analyzed_at": utcnow(),
            "final_fen": report.final_fen,
            "pgn": report.pgn,
            "assisted": int(assisted),
            "critical_square": critical_square,
            "curve_small": _json(curve),
            "start_fen": getattr(report, "start_fen", None),
            "refined_plies": getattr(report, "refined_plies", 0),
            "hints_used": hints_used,
            "live_id": live_id,
            "overtime_ply": overtime_ply,
            "adversary_id": adversary_id,
        }
        if overtime_ply is not None:
            timed = [self._move_record(0, player_id, m, user_color, False) for m in user_moves
                     if m.ply < overtime_ply]
            if timed:
                game_values["accuracy"] = sum(r["accuracy"] for r in timed) / len(timed)
                game_values["acpl"] = sum(r["cp_loss"] for r in timed) / len(timed)
        hinted = set(hinted_plies)

        with self.tx() as conn:
            if generation is not None and generation != self.generation:
                raise InterruptedError("Yedek yüklendi; eski iş durduruldu.")
            if game_id is not None:
                keep = {k: v for k, v in game_values.items()
                        if k not in ("player_id", "source", "source_id", "played_at", "live_id")
                        and not (k == "adversary_id" and v is None)}
                conn.execute(
                    f"UPDATE games SET {', '.join(f'{k}=?' for k in keep)} "
                    f"WHERE id=? AND player_id=?",
                    [*keep.values(), game_id, player_id],
                )
                conn.execute("DELETE FROM moves WHERE game_id=?", (game_id,))
            else:
                cols = list(game_values)
                cur = conn.execute(
                    f"INSERT INTO games({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                    list(game_values.values()),
                )
                game_id = int(cur.lastrowid)

            rows = []
            for move in report.moves:
                record = self._move_record(game_id, player_id, move, user_color, move.ply in hinted)
                record["overtime"] = int(overtime_ply is not None and move.ply >= overtime_ply)
                rows.append(record)
            if rows:
                cols = list(rows[0])
                conn.executemany(
                    f"INSERT INTO moves({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                    [list(r.values()) for r in rows],
                )
        return int(game_id)

    @staticmethod
    def _move_record(game_id: int, player_id: int, move: Any, user_color: chess.Color,
                     hinted: bool) -> dict[str, Any]:

        def pov(cp: int) -> int:
            clamped = max(-1000, min(1000, cp))
            return clamped if move.color == chess.WHITE else -clamped

        cp_loss = max(0, pov(move.cp_before_white) - pov(move.cp_after_white))
        return {
            "game_id": game_id,
            "player_id": player_id,
            "ply": move.ply,
            "color": "white" if move.color == chess.WHITE else "black",
            "is_user": 1 if move.color == user_color else 0,
            "san": move.san,
            "uci": move.uci,
            "fen_before": move.fen_before,
            "fen_after": move.fen_after,
            "cp_before": move.cp_before_white,
            "cp_after": move.cp_after_white,
            "wp_before": move.wp_before,
            "wp_after": move.wp_after,
            "wp_loss": move.wp_loss,
            "cp_loss": min(cp_loss, 1000),
            "class": move.move_class.value,
            "phase": move.phase,
            "accuracy": move.accuracy,
            "best_uci": move.best_uci,
            "best_san": move.best_san,
            "best_line": _json(move.best_line_san),
            "is_book": int(move.is_book),
            "is_critical": int(move.is_critical),
            "is_capture": int(move.is_capture),
            "is_check": int(move.is_check),
            "see": move.see_value,
            "posture": move.posture,
            "was_under_threat": int(move.was_under_threat),
            "created_threat": int(move.created_threat),
            "left_threat": int(move.left_threat),
            "multi_threat": int(move.multi_threat),
            "material_diff": move.material_diff,
            "king_safety_own": move.king_safety_own,
            "king_safety_opp": move.king_safety_opp,
            "attackers_on_opp_king": move.attackers_on_opp_king,
            "clock_ms": move.clock_ms,
            "time_spent_ms": move.time_spent_ms,
            "motifs_missed": _json([m.to_dict() for m in move.motifs_missed]),
            "motifs_allowed": _json([m.to_dict() for m in move.motifs_allowed]),
            "motifs_played": _json([m.to_dict() for m in move.motifs_played]),
            "skills": _json(move.skill_tags),
            "comment": move.comment,
            "puzzle_candidate": int(move.puzzle_candidate),
            "cause": _json(move.cause),
            "mate_before": move.mate_before,
            "mate_after": move.mate_after,
            "refutation_san": move.refutation_san,
            "refutation_line": _json(move.refutation_line),
            "best_line_uci": _json(move.best_line_uci),
            "in_book": int(move.in_book),
            "is_recapture": int(move.is_recapture),
            "sacrifice_loss": move.sacrifice_loss,
            "depth": move.analysis_depth,
            "king_safety_after": move.king_safety_after,
            "hinted": int(hinted),
            "best_cp": move.best_cp_white,
            "second_best_gap": move.second_best_gap,
            "opening_name": move.opening_name,
        }

    def _game_where(self, player_id: int, **filters: Any) -> _Where:
        where = _Where().add("player_id = ?", player_id)
        if filters.get("source"):
            where.add("source = ?", filters["source"])
        if filters.get("color"):
            where.add("user_color = ?", filters["color"])
        if filters.get("opening_family"):
            where.add("opening_family = ?", filters["opening_family"])
        if filters.get("speed"):
            where.add("speed = ?", filters["speed"])
        if filters.get("result") == "win":
            where.add("user_score = 1")
        elif filters.get("result") == "loss":
            where.add("user_score = 0")
        elif filters.get("result") == "draw":
            where.add("user_score = 0.5")
        if filters.get("ids") is not None:
            ids = [int(i) for i in filters["ids"]]
            where.add(f"id IN ({', '.join('?' * len(ids))})" if ids else "0", *ids)
        if filters.get("search"):
            term = f"%{filters['search']}%"
            where.add("(white LIKE ? OR black LIKE ? OR opening_name LIKE ? OR eco LIKE ?)",
                      term, term, term, term)
        return where

    def list_games(self, player_id: int, limit: int = 50, offset: int = 0,
                   **filters: Any) -> list[sqlite3.Row]:
        where = self._game_where(player_id, **filters)
        return self.query(
            f"SELECT id, player_id, source, source_id, played_at, white, black, user_color, "
            f"result, user_score, time_control, speed, user_elo, opp_elo, eco, opening_name, "
            f"opening_family, book_exit_ply, ply_count, accuracy, acpl, profile, analyzed_at, "
            f"assisted, critical_square, curve_small, hints_used, live_id "
            f"FROM games WHERE {where.sql()} "
            f"ORDER BY COALESCE(played_at, analyzed_at) DESC, id DESC LIMIT ? OFFSET ?",
            [*where.params, limit, offset],
        )

    def count_games(self, player_id: int, **filters: Any) -> int:
        where = self._game_where(player_id, **filters)
        row = self.query_one(f"SELECT COUNT(*) AS n FROM games WHERE {where.sql()}", where.params)
        return int(row["n"]) if row else 0

    def get_game(self, game_id: int, player_id: Optional[int] = None) -> Optional[sqlite3.Row]:
        if player_id is None:
            return self.query_one("SELECT * FROM games WHERE id = ?", (game_id,))
        return self.query_one("SELECT * FROM games WHERE id = ? AND player_id = ?",
                              (game_id, player_id))

    def get_game_moves(self, game_id: int) -> list[dict[str, Any]]:
        rows = self.query("SELECT * FROM moves WHERE game_id = ? ORDER BY ply", (game_id,))
        return [self.row_to_move(r) for r in rows]

    def delete_game(self, game_id: int, player_id: int) -> bool:
        with self.tx() as conn:
            cur = conn.execute("DELETE FROM games WHERE id=? AND player_id=?", (game_id, player_id))
            return cur.rowcount > 0

    _JSON_FIELDS = {
        "best_line": [], "motifs_missed": [], "motifs_allowed": [], "motifs_played": [],
        "skills": [], "cause": {}, "refutation_line": [], "best_line_uci": [],
    }
    _BOOL_FIELDS = ("is_book", "is_critical", "is_capture", "is_check", "was_under_threat",
                    "created_threat", "left_threat", "multi_threat", "puzzle_candidate",
                    "is_user", "in_book", "is_recapture", "hinted", "overtime")

    @classmethod
    def row_to_move(cls, row: sqlite3.Row) -> dict[str, Any]:
        data = dict(row)
        for key, default in cls._JSON_FIELDS.items():
            if key in data:
                data[key] = _unjson(data.get(key), [] if isinstance(default, list) else default)
        for key in cls._BOOL_FIELDS:
            if key in data and data[key] is not None:
                data[key] = bool(data[key])
        return data

    # -- hamle sorgulari (metriklerin temeli) ------------------------------

    def recent_game_ids(self, player_id: int, limit: Optional[int] = None, **filters: Any) -> list[int]:
        where = self._game_where(player_id, **filters)
        sql = (f"SELECT id FROM games WHERE {where.sql()} "
               f"ORDER BY COALESCE(played_at, analyzed_at) DESC, id DESC")
        params = list(where.params)
        if limit:
            sql += " LIMIT ?"
            params.append(limit)
        return [int(r["id"]) for r in self.query(sql, params)]

    def user_moves(
        self,
        player_id: int,
        last_games: Optional[int] = None,
        phase: Optional[str] = None,
        color: Optional[str] = None,
        speed: Optional[str] = None,
        since: Optional[str] = None,
        include_opponent: bool = False,
        include_assisted: bool = False,
        game_id: Optional[int] = None,
    ) -> list[dict[str, Any]]:
        """Metrik hesaplari icin hamle havuzu.

        Pencere (``last_games``) **renk/hiz filtresinden sonra** uygulanir:
        "son 10 siyah oyunum" anlamina gelir. ``game_id`` tek oyunla sinirlar.
        """
        game_filters: dict[str, Any] = {"color": color, "speed": speed}
        where = _Where().add("m.player_id = ?", player_id)
        if not include_opponent:
            where.add("m.is_user = 1")
        if phase:
            where.add("m.phase = ?", phase)
        if color:
            where.add("g.user_color = ?", color)
        if speed:
            where.add("g.speed = ?", speed)
        if since:
            where.add("COALESCE(g.played_at, g.analyzed_at) >= ?", since)
        if not include_assisted:
            # Destekli oyunlar ve ipucuyla oynanan hamleler kullanicinin kendi
            # becerisini gostermez; profile girmez.
            where.add("COALESCE(g.assisted, 0) = 0")
            where.add("COALESCE(m.hinted, 0) = 0")
            # Sure bittikten sonra suresiz oynanan hamleler de profile girmez.
            where.add("COALESCE(m.overtime, 0) = 0")
        if game_id is not None:
            where.add("m.game_id = ?", game_id)
        if last_games:
            ids = self.recent_game_ids(player_id, last_games, **{k: v for k, v in game_filters.items() if v})
            if not ids:
                return []
            where.add(f"m.game_id IN ({', '.join('?' * len(ids))})", *ids)
        sql = (
            "SELECT m.*, g.result AS game_result, g.user_score, g.speed, "
            "       g.opening_family, g.opening_name AS game_opening, g.eco, g.user_color, "
            "       g.base_sec, g.inc_sec, g.ply_count AS game_plies, g.book_exit_ply, "
            "       g.opp_elo, g.user_elo, g.profile AS game_profile, g.white AS game_white, g.black AS game_black, "
            "       COALESCE(g.played_at, g.analyzed_at) AS game_date "
            "FROM moves m JOIN games g ON g.id = m.game_id "
            f"WHERE {where.sql()} ORDER BY game_date, m.game_id, m.ply"
        )
        return [self.row_to_move(r) for r in self.query(sql, where.params)]

    def opening_breakdown(
        self,
        player_id: int,
        color: Optional[str] = None,
        min_games: int = 2,
        last_games: Optional[int] = None,
        speed: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        where = self._game_where(player_id, color=color, speed=speed)
        where.add("opening_family IS NOT NULL")
        where.add("COALESCE(assisted, 0) = 0")
        if last_games:
            ids = self.recent_game_ids(player_id, last_games, color=color, speed=speed)
            if not ids:
                return []
            where.add(f"id IN ({', '.join('?' * len(ids))})", *ids)
        rows = self.query(
            f"""
            SELECT opening_family AS family, user_color,
                   COUNT(*) AS games, AVG(user_score) AS score,
                   AVG(accuracy) AS accuracy, AVG(acpl) AS acpl,
                   AVG(book_exit_ply) AS book_exit, MAX(eco) AS eco
            FROM games WHERE {where.sql()}
            GROUP BY opening_family, user_color
            HAVING COUNT(*) >= ?
            ORDER BY games DESC
            """,
            [*where.params, min_games],
        )
        return [dict(r) for r in rows]

    # -- metrik anlik goruntuleri -----------------------------------------

    def save_snapshot(self, player_id: int, layer: str, scores: dict[str, tuple[float, int]],
                      games: int, detail: Optional[dict[str, Any]] = None,
                      filter_key: str = "") -> str:
        now = utcnow()
        rows = [
            (player_id, now, layer, dim, score, samples, games,
             _json((detail or {}).get(dim, {})), filter_key)
            for dim, (score, samples) in scores.items()
        ]
        with self.tx() as conn:
            conn.executemany(
                "INSERT INTO metric_snapshots(player_id, created_at, layer, dimension, score, "
                "samples, games, detail, filter_key) VALUES (?,?,?,?,?,?,?,?,?)",
                rows,
            )
        return now

    def snapshot_history(self, player_id: int, layer: str = "chess", filter_key: str = "",
                         limit: int = 2000) -> list[dict[str, Any]]:
        rows = self.query(
            "SELECT created_at, dimension, score, samples, games FROM metric_snapshots "
            "WHERE player_id = ? AND layer = ? AND COALESCE(filter_key,'') = ? "
            "ORDER BY created_at DESC LIMIT ?",
            (player_id, layer, filter_key, limit),
        )
        return [dict(r) for r in rows]

    def previous_snapshot(self, player_id: int, layer: str, dimension: str,
                          filter_key: str = "") -> Optional[dict[str, Any]]:
        """Bugunden onceki son anlik goruntu: gun icinde kaydedilen goruntu ayni veriden gelir,
        onunla karsilastirilan egilim hep sifir cikardi."""
        row = self.query_one(
            "SELECT score, created_at, games FROM metric_snapshots "
            "WHERE player_id = ? AND layer = ? AND dimension = ? AND COALESCE(filter_key,'') = ? "
            "AND date(created_at, 'localtime') < date('now', 'localtime') ORDER BY created_at DESC LIMIT 1",
            (player_id, layer, dimension, filter_key),
        )
        return dict(row) if row else None

    # -- bulmacalar -------------------------------------------------------

    _PUZZLE_COLUMNS = (
        "game_id", "ply", "fen", "side_to_move", "solution_uci", "solution_san",
        "solution_line", "solution_line_uci", "theme", "theme_label", "skill",
        "difficulty", "played_uci", "played_san", "cp_swing", "origin", "skills",
    )

    def add_puzzle(self, player_id: int, **fields: Any) -> Optional[int]:
        values = []
        for column in self._PUZZLE_COLUMNS:
            value = fields.get(column)
            if isinstance(value, (list, dict)):
                value = _json(value)
            values.append(value)
        try:
            cur = self.execute(
                f"INSERT INTO puzzles(player_id, {', '.join(self._PUZZLE_COLUMNS)}, created_at, due_at) "
                f"VALUES ({', '.join('?' * (len(self._PUZZLE_COLUMNS) + 3))})",
                [player_id, *values, utcnow(), utcnow()],
            )
            return int(cur.lastrowid)
        except sqlite3.IntegrityError:
            return None

    def puzzle_exists_for(self, player_id: int, game_id: int, ply: int, origin: str) -> bool:
        return self.query_one(
            "SELECT 1 FROM puzzles WHERE player_id=? AND game_id=? AND ply=? AND origin=?",
            (player_id, game_id, ply, origin)) is not None

    def due_puzzles(self, player_id: int, limit: int = 10, skill: Optional[str] = None,
                    theme: Optional[str] = None, exclude: Sequence[int] = ()) -> list[dict[str, Any]]:
        where = _Where().add("player_id = ?", player_id).add("(due_at IS NULL OR due_at <= ?)", utcnow())
        if skill:
            where.add("(skill = ? OR skills LIKE ?)", skill, f"%{skill}%")
        if theme:
            where.add("theme = ?", theme)
        if exclude:
            where.add(f"id NOT IN ({', '.join('?' * len(exclude))})", *exclude)
        # Once yeniden ogrenilenler, sonra tekrarlar, en son yeniler.
        rows = self.query(
            f"SELECT * FROM puzzles WHERE {where.sql()} "
            f"ORDER BY (lapses > 0 AND reps = 0) DESC, (times_shown > 0) DESC, due_at ASC, "
            f"difficulty ASC LIMIT ?",
            [*where.params, limit],
        )
        return [self._puzzle_row(r) for r in rows]

    def next_due_at(self, player_id: int, kind: str = "puzzle") -> Optional[str]:
        table = "puzzles" if kind == "puzzle" else "drill_cards"
        row = self.query_one(f"SELECT MIN(due_at) AS d FROM {table} WHERE player_id=? AND due_at > ?",
                             (player_id, utcnow()))
        return row["d"] if row else None

    def get_puzzle(self, puzzle_id: int, player_id: Optional[int] = None) -> Optional[dict[str, Any]]:
        if player_id is None:
            row = self.query_one("SELECT * FROM puzzles WHERE id = ?", (puzzle_id,))
        else:
            row = self.query_one("SELECT * FROM puzzles WHERE id = ? AND player_id = ?",
                                 (puzzle_id, player_id))
        return self._puzzle_row(row) if row else None

    def count_puzzles(self, player_id: int) -> dict[str, int]:
        row = self.query_one(
            "SELECT COUNT(*) AS total, "
            " SUM(CASE WHEN due_at IS NULL OR due_at <= ? THEN 1 ELSE 0 END) AS due "
            "FROM puzzles WHERE player_id = ?",
            (utcnow(), player_id),
        )
        return {"total": int(row["total"] or 0), "due": int(row["due"] or 0)}

    def puzzle_theme_counts(self, player_id: int) -> list[dict[str, Any]]:
        rows = self.query(
            "SELECT theme, theme_label, skill, COUNT(*) AS n, SUM(times_solved) AS solved, "
            "SUM(times_shown) AS shown FROM puzzles WHERE player_id = ? GROUP BY theme ORDER BY n DESC",
            (player_id,),
        )
        return [dict(r) for r in rows]

    @staticmethod
    def _puzzle_row(row: sqlite3.Row) -> dict[str, Any]:
        data = dict(row)
        data["solution_line"] = _unjson(data.get("solution_line"), [])
        data["solution_line_uci"] = _unjson(data.get("solution_line_uci"), [])
        return data

    # -- repertuar --------------------------------------------------------

    def create_repertoire(self, player_id: int, name: str, color: str,
                          notes: Optional[str] = None) -> int:
        cur = self.execute(
            "INSERT INTO repertoires(player_id, name, color, notes, created_at) VALUES (?,?,?,?,?)",
            (player_id, name, color, notes, utcnow()),
        )
        return int(cur.lastrowid)

    def list_repertoires(self, player_id: int) -> list[dict[str, Any]]:
        now = utcnow()
        rows = self.query(
            "SELECT r.*, "
            " (SELECT COUNT(*) FROM drill_cards d WHERE d.repertoire_id = r.id) AS cards, "
            " (SELECT COUNT(*) FROM drill_cards d WHERE d.repertoire_id = r.id "
            "   AND (d.due_at IS NULL OR d.due_at <= ?)) AS due, "
            " (SELECT COUNT(*) FROM drill_cards d WHERE d.repertoire_id = r.id "
            "   AND d.reps >= 3 AND d.interval_days >= 21) AS mature "
            "FROM repertoires r WHERE r.player_id = ? ORDER BY r.created_at DESC",
            (now, player_id),
        )
        return [dict(r) for r in rows]

    def get_repertoire(self, repertoire_id: int, player_id: int) -> Optional[dict[str, Any]]:
        row = self.query_one("SELECT * FROM repertoires WHERE id=? AND player_id=?",
                             (repertoire_id, player_id))
        return dict(row) if row else None

    def delete_repertoire(self, repertoire_id: int, player_id: int) -> bool:
        with self.tx() as conn:
            cur = conn.execute("DELETE FROM repertoires WHERE id = ? AND player_id = ?",
                               (repertoire_id, player_id))
            return cur.rowcount > 0

    _CARD_COLUMNS = ("fen", "expected_uci", "expected_san", "line_san", "line_uci", "ply",
                     "eco", "opening_name", "line_key")

    def add_drill_card(self, repertoire_id: int, player_id: int, **fields: Any) -> Optional[int]:
        values = [fields.get(c) for c in self._CARD_COLUMNS]
        try:
            cur = self.execute(
                f"INSERT INTO drill_cards(repertoire_id, player_id, {', '.join(self._CARD_COLUMNS)}, "
                f"created_at, due_at) VALUES ({', '.join('?' * (len(self._CARD_COLUMNS) + 4))})",
                [repertoire_id, player_id, *values, utcnow(), utcnow()],
            )
            return int(cur.lastrowid)
        except sqlite3.IntegrityError:
            return None

    def repertoire_cards(self, repertoire_id: int, player_id: int) -> list[dict[str, Any]]:
        rows = self.query("SELECT * FROM drill_cards WHERE repertoire_id=? AND player_id=? ORDER BY ply",
                          (repertoire_id, player_id))
        return [dict(r) for r in rows]

    def due_drill_cards(self, player_id: int, repertoire_id: Optional[int] = None,
                        limit: int = 15, exclude: Sequence[int] = ()) -> list[dict[str, Any]]:
        where = _Where().add("player_id = ?", player_id).add("(due_at IS NULL OR due_at <= ?)", utcnow())
        if repertoire_id:
            where.add("repertoire_id = ?", repertoire_id)
        if exclude:
            where.add(f"id NOT IN ({', '.join('?' * len(exclude))})", *exclude)
        rows = self.query(
            f"SELECT * FROM drill_cards WHERE {where.sql()} "
            f"ORDER BY (lapses > 0 AND reps = 0) DESC, (times_shown > 0) DESC, due_at ASC, ply ASC LIMIT ?",
            [*where.params, limit],
        )
        return [dict(r) for r in rows]

    def count_due_drill(self, player_id: int) -> int:
        row = self.query_one(
            "SELECT COUNT(*) AS n FROM drill_cards WHERE player_id=? AND (due_at IS NULL OR due_at <= ?)",
            (player_id, utcnow()))
        return int(row["n"]) if row else 0

    def get_drill_card(self, card_id: int, player_id: Optional[int] = None) -> Optional[dict[str, Any]]:
        if player_id is None:
            row = self.query_one("SELECT * FROM drill_cards WHERE id = ?", (card_id,))
        else:
            row = self.query_one("SELECT * FROM drill_cards WHERE id = ? AND player_id = ?",
                                 (card_id, player_id))
        return dict(row) if row else None

    # -- aralikli tekrar --------------------------------------------------

    def record_review(self, kind: str, item_id: int, player_id: int, correct: bool,
                      ease: float, interval_days: float, reps: int, lapses: int,
                      ms_spent: Optional[int] = None, skill: Optional[str] = None) -> bool:
        """SRS sonucunu yazar. Kart zamani gelmemisse **yazmaz** (False).

        Ayni karta ikinci cevap (orn. dogru cevaptan sonra 'cozumu goster')
        zamanlamayi bozamaz.
        """
        table = "puzzles" if kind == "puzzle" else "drill_cards"
        due = (datetime.now(timezone.utc) + timedelta(days=max(0.0, interval_days))
               ).isoformat(timespec="seconds")
        now = utcnow()
        with self.tx() as conn:
            cur = conn.execute(
                f"UPDATE {table} SET reps = ?, lapses = ?, ease = ?, interval_days = ?, due_at = ?, "
                f"last_result = ?, times_shown = times_shown + 1, times_solved = times_solved + ? "
                f"WHERE id = ? AND player_id = ? AND (due_at IS NULL OR due_at <= ?)",
                (reps, lapses, ease, interval_days, due, "correct" if correct else "wrong",
                 1 if correct else 0, item_id, player_id, now),
            )
            if cur.rowcount == 0:
                return False
            conn.execute(
                "INSERT INTO review_log(player_id, kind, item_id, reviewed_at, correct, ms_spent, skill) "
                "VALUES (?,?,?,?,?,?,?)",
                (player_id, kind, item_id, now, int(correct), ms_spent, skill),
            )
        return True

    def reviews_today(self, player_id: int, kind: str) -> dict[str, int]:
        # "Bugun" oyuncunun yerel gunudur; kayitlar UTC tutulur.
        start = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0) \
            .astimezone(timezone.utc).isoformat(timespec="seconds")
        row = self.query_one(
            "SELECT COUNT(*) AS n, SUM(correct) AS c FROM review_log WHERE player_id=? AND kind=? "
            "AND reviewed_at >= ?", (player_id, kind, start))
        return {"reviews": int(row["n"] or 0), "correct": int(row["c"] or 0)}

    def streak(self, player_id: int, kind: str = "puzzle") -> int:
        rows = self.query("SELECT correct FROM review_log WHERE player_id=? AND kind=? "
                          "ORDER BY id DESC LIMIT 50", (player_id, kind))
        count = 0
        for row in rows:
            if not row["correct"]:
                break
            count += 1
        return count

    def review_stats(self, player_id: int, days: int = 30) -> dict[str, Any]:
        since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
        rows = self.query(
            "SELECT kind, COUNT(*) AS n, SUM(correct) AS correct, AVG(ms_spent) AS ms "
            "FROM review_log WHERE player_id = ? AND reviewed_at >= ? GROUP BY kind",
            (player_id, since),
        )
        out: dict[str, Any] = {"days": days, "kinds": {}}
        for row in rows:
            n = int(row["n"]) or 0
            out["kinds"][row["kind"]] = {
                "reviews": n,
                "correct": int(row["correct"] or 0),
                "rate": round((row["correct"] or 0) / n, 3) if n else None,
                "avg_seconds": round((row["ms"] or 0) / 1000.0, 1),
            }
        daily = self.query(
            "SELECT date(reviewed_at, 'localtime') AS day, COUNT(*) AS n, SUM(correct) AS correct "
            "FROM review_log WHERE player_id = ? AND reviewed_at >= ? GROUP BY day ORDER BY day",
            (player_id, since),
        )
        out["daily"] = [dict(r) for r in daily]
        return out

    # -- canli oyunlar ----------------------------------------------------

    _LIVE_FIELDS = {"moves_uci", "status", "result", "game_id", "white_ms", "black_ms",
                    "turn_started", "move_times", "assisted", "hints", "termination",
                    "forecast_pending", "forecasts", "forecast_line", "intent", "adherence",
                    "overtime_ply", "overtime_result", "overtime_termination", "style_balance",
                    "campaign_mission", "alarm", "alarms", "pace", "bought"}
    #: JSON saklanan alanlar ve okunurken bos degerleri.
    _LIVE_JSON = {"move_times": [], "hints": [], "forecast_pending": None, "forecasts": [],
                  "forecast_line": None, "intent": None, "adherence": [], "alarm": None, "alarms": [], "bought": []}

    def create_live_game(self, player_id: int, user_color: str, engine_elo: Optional[int],
                         movetime_ms: int, start_fen: Optional[str] = None, mode: str = "free",
                         opening_goal: Optional[str] = None, goal_uci: Optional[str] = None,
                         base_ms: Optional[int] = None, inc_ms: Optional[int] = None,
                         assisted: bool = False, adversary_id: Optional[str] = None,
                         pace: Optional[str] = None) -> int:
        cur = self.execute(
            "INSERT INTO live_games(player_id, created_at, updated_at, user_color, engine_elo, "
            "movetime_ms, start_fen, mode, opening_goal, goal_uci, base_ms, inc_ms, white_ms, "
            "black_ms, turn_started, move_times, assisted, hints, adversary_id, style_balance, pace) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (player_id, utcnow(), utcnow(), user_color, engine_elo, movetime_ms, start_fen, mode,
             opening_goal, goal_uci, base_ms, inc_ms, base_ms, base_ms, None, "[]", int(assisted), "[]",
             adversary_id, 0.0, pace),
        )
        return int(cur.lastrowid)

    def get_live_game(self, live_id: int, player_id: Optional[int] = None) -> Optional[dict[str, Any]]:
        if player_id is None:
            row = self.query_one("SELECT * FROM live_games WHERE id = ?", (live_id,))
        else:
            row = self.query_one("SELECT * FROM live_games WHERE id = ? AND player_id = ?",
                                 (live_id, player_id))
        if row is None:
            return None
        data = dict(row)
        for key, default in self._LIVE_JSON.items():
            data[key] = _unjson(data.get(key), [] if isinstance(default, list) else default)
        return data

    def update_live_game(self, live_id: int, **fields: Any) -> None:
        items = [(k, v) for k, v in fields.items() if k in self._LIVE_FIELDS]
        if not items:
            return
        sets, params = [], []
        for key, value in items:
            if key in self._LIVE_JSON and value is not None and not isinstance(value, str):
                value = _json(value)
            sets.append(f"{key} = ?")
            params.append(value)
        sets.append("updated_at = ?")
        params.extend([utcnow(), live_id])
        self.execute(f"UPDATE live_games SET {', '.join(sets)} WHERE id = ?", params)

    def active_live_games(self, player_id: int) -> list[dict[str, Any]]:
        rows = self.query(
            "SELECT id, created_at, updated_at, user_color, engine_elo, movetime_ms, mode, "
            "opening_goal, moves_uci, base_ms, inc_ms, adversary_id FROM live_games "
            "WHERE player_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 10",
            (player_id,),
        )
        out = []
        for row in rows:
            data = dict(row)
            data["ply"] = len((data.get("moves_uci") or "").split())
            out.append(data)
        return out


_default_db: Optional[Database] = None
_db_lock = threading.Lock()


def get_db(path: Optional[str] = None) -> Database:
    """Paylasilan veritabani ornegi."""
    global _default_db
    with _db_lock:
        if _default_db is None or (path and os.path.abspath(path) != os.path.abspath(_default_db.path)):
            _default_db = Database(path)
        return _default_db


def set_db(database: Optional[Database]) -> None:
    """Testler icin: paylasilan ornegi degistirir."""
    global _default_db
    with _db_lock:
        _default_db = database

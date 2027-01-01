"""Arka plan isleri ve iceri aktarma hatti.

Uzun suren her islem (iceri aktarma, bulmaca uretimi, derin yeniden analiz,
oyun sonu analizi) ayni ``JobManager`` uzerinden calisir: tek ilerleme modeli,
tek iptal modeli, tek API. HTTP istegi asla motor islemi bitene kadar
beklemez.
"""

from __future__ import annotations

import io
import logging
import threading
import traceback
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

import chess
import chess.pgn

from core.analyzer import analyze_game, read_games
from core.engine import EnginePool, get_profile, shared_pool
from ingest.sources import FetchResult, fingerprint, game_identity, played_at, plays_in
from profiling.db import Database, utcnow

log = logging.getLogger("satranc.jobs")


class Cancelled(Exception):
    """Is kullanici tarafindan iptal edildi."""


@dataclass(slots=True)
class ImportStats:
    total: int = 0
    analyzed: int = 0
    stored: int = 0
    skipped_duplicate: int = 0
    skipped_other: int = 0
    failed: int = 0
    game_ids: list[int] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, object]:
        return {
            "total": self.total, "analyzed": self.analyzed, "stored": self.stored,
            "skipped_duplicate": self.skipped_duplicate, "skipped_other": self.skipped_other,
            "failed": self.failed, "game_ids": self.game_ids, "errors": self.errors[:5],
        }


def _backfill_identities(db: Database, player_id: int) -> None:
    """Uygulamada oynanan eski oyunlara parmak izi ekler (``play:12`` -> ``play:12#...``).

    Parmak izi olmadan, disa aktarilan PGN geri yuklenince ayni oyun ikinci kez sayiliyordu.
    """
    rows = db.query("SELECT id, source_id, pgn FROM games WHERE player_id = ? AND source = 'play' "
                    "AND source_id NOT LIKE '%#%'", (player_id,))
    for row in rows:
        game = chess.pgn.read_game(io.StringIO(row["pgn"] or ""))
        if game is not None:
            db.execute("UPDATE games SET source_id = ? WHERE id = ?",
                       (f"{row['source_id']}#{fingerprint(game)}", row["id"]))


def import_games(
    db: Database,
    player_id: int,
    fetched: FetchResult,
    pool: Optional[EnginePool] = None,
    profile: str = "scan",
    default_color: Optional[chess.Color] = None,
    on_progress: Optional[Callable[[int, int, str], None]] = None,
    stop_flag: Optional[threading.Event] = None,
    max_new: Optional[int] = None,
) -> ImportStats:
    """Cekilen oyunlari analiz edip yazar.

    Tekrarlar ``max_new`` sinirini tuketmez: zaten kayitli oyunlar atlanir ve
    yeni oyunlara gecilir.
    """
    pool = pool or shared_pool()
    prof = get_profile(profile)
    games = fetched.games
    generation = db.generation
    _backfill_identities(db, player_id)
    stats = ImportStats(total=min(len(games), max_new) if max_new else len(games))

    for game in games:
        if stop_flag is not None and stop_flag.is_set():
            break
        if max_new is not None and stats.stored >= max_new:
            break
        white = str(game.headers.get("White", "?"))
        black = str(game.headers.get("Black", "?"))
        label = f"{white} – {black}"

        color = plays_in(game, fetched.username) if fetched.username else None
        if color is None:
            color = default_color
        if color is None:
            stats.skipped_other += 1
            continue

        source_id = game_identity(game, fetched.source)
        if db.game_exists(player_id, fetched.source, source_id) or \
                db.game_exists_any_source(player_id, fingerprint(game)):
            stats.skipped_duplicate += 1
            continue

        if on_progress is not None:
            on_progress(stats.stored + stats.failed + 1, stats.total, label)
        try:
            report = analyze_game(game, pool=pool, profile=prof, source=fetched.source,
                                  source_id=source_id, stop=stop_flag)
            if not report.moves:
                stats.skipped_other += 1
                continue
            stats.analyzed += 1
            game_id = db.insert_report(player_id=player_id, report=report,
                                       user_color=color, played_at=played_at(game),
                                       generation=generation)
            stats.stored += 1
            stats.game_ids.append(game_id)
        except InterruptedError:
            break
        except Exception as exc:  # noqa: BLE001 - bir oyun patlarsa digerleri surer
            if "UNIQUE" in str(exc):
                stats.skipped_duplicate += 1
                continue
            stats.failed += 1
            stats.errors.append(f"{label}: {exc}")
            log.exception("oyun analiz edilemedi: %s", label)
    return stats


# ---------------------------------------------------------------------------
# Is yoneticisi
# ---------------------------------------------------------------------------


@dataclass
class Job:
    id: str
    player_id: int
    kind: str                    # import | puzzles | reanalyze | finish
    title: str
    source: str = ""
    status: str = "pending"      # pending|running|cancelling|done|error|cancelled
    message: str = ""
    current: int = 0
    total: int = 0
    current_label: str = ""
    result: Optional[dict[str, Any]] = None
    error: Optional[str] = None
    started_at: str = field(default_factory=utcnow)
    finished_at: Optional[str] = None
    network: bool = False
    _stop: threading.Event = field(default_factory=threading.Event, repr=False)

    @property
    def stop(self) -> threading.Event:
        return self._stop

    @property
    def progress(self) -> float:
        return (self.current / self.total) if self.total else 0.0

    @property
    def active(self) -> bool:
        return self.status in ("pending", "running", "cancelling")

    def report(self, current: int, total: int, label: str = "") -> None:
        self.current, self.total, self.current_label = current, total, label

    def cancel(self) -> None:
        self._stop.set()
        if self.active:
            self.status = "cancelling"
            self.message = "İptal ediliyor…"

    def to_dict(self) -> dict[str, Any]:
        stats = (self.result or {}).get("stats") if self.result else None
        return {
            "id": self.id, "kind": self.kind, "title": self.title, "source": self.source,
            "status": self.status, "message": self.message, "current": self.current,
            "total": self.total, "current_label": self.current_label,
            "progress": round(self.progress, 3), "result": self.result, "stats": stats,
            "error": self.error, "started_at": self.started_at,
            "finished_at": self.finished_at, "network": self.network,
        }


class JobManager:
    def __init__(self, max_keep: int = 40) -> None:
        self._jobs: dict[str, Job] = {}
        self._order: list[str] = []
        self._lock = threading.Lock()
        self._player_locks: dict[tuple[int, str], threading.Lock] = {}
        self.max_keep = max_keep

    def _player_lock(self, player_id: int, kind: str) -> threading.Lock:
        with self._lock:
            return self._player_locks.setdefault((player_id, kind), threading.Lock())

    def create(self, player_id: int, kind: str, title: str, source: str = "",
               network: bool = False) -> Job:
        job = Job(id=uuid.uuid4().hex[:12], player_id=player_id, kind=kind, title=title,
                  source=source, network=network)
        with self._lock:
            self._jobs[job.id] = job
            self._order.append(job.id)
            while len(self._order) > self.max_keep:
                old = self._order.pop(0)
                if self._jobs.get(old) and self._jobs[old].active:
                    self._order.insert(0, old)
                    break
                self._jobs.pop(old, None)
        return job

    def get(self, job_id: str) -> Optional[Job]:
        with self._lock:
            return self._jobs.get(job_id)

    def list_jobs(self, player_id: Optional[int] = None) -> list[Job]:
        with self._lock:
            jobs = [self._jobs[i] for i in reversed(self._order) if i in self._jobs]
        return [j for j in jobs if player_id is None or j.player_id == player_id]

    def active_jobs(self) -> list[Job]:
        with self._lock:
            return [job for job in self._jobs.values() if job.active]

    def find_active(self, player_id: int, kind: str, key: Optional[str] = None) -> Optional[Job]:
        for job in self.list_jobs(player_id):
            if job.kind == kind and job.active and (key is None or job.source == key):
                return job
        return None

    def run(self, job: Job, work: Callable[[Job], dict[str, Any]],
            serial_key: Optional[str] = None) -> Job:
        """``work(job)`` arka planda calistirir; donen sozluk ``job.result`` olur.

        ``serial_key`` verilirse ayni oyuncu icin ayni anahtardaki isler sirayla
        calisir (orn. iki iceri aktarma ayni oyunlari analiz etmesin).
        """
        lock = self._player_lock(job.player_id, serial_key) if serial_key else None

        def worker() -> None:
            try:
                if lock is not None:
                    if not lock.acquire(blocking=False):
                        job.message = "Sırada: önceki iş bitince başlayacak…"
                        lock.acquire()
                job.status = "running"
                if job.stop.is_set():
                    raise Cancelled()
                job.result = work(job)
                job.status = "cancelled" if job.stop.is_set() else "done"
                if job.status == "done" and not job.message.startswith("✓"):
                    job.message = (job.result or {}).get("message", job.message) or "Tamamlandı."
            except (Cancelled, InterruptedError):
                job.status = "cancelled"
                job.message = "İptal edildi."
            except Exception as exc:  # noqa: BLE001
                job.status = "error"
                job.error = str(exc)
                job.message = f"Hata: {exc}"
                log.error("is basarisiz %s: %s\n%s", job.id, exc, traceback.format_exc())
            finally:
                job.finished_at = utcnow()
                if lock is not None and lock.locked():
                    try:
                        lock.release()
                    except RuntimeError:
                        pass

        threading.Thread(target=worker, daemon=True, name=f"job-{job.kind}-{job.id}").start()
        return job


_manager: Optional[JobManager] = None
_manager_lock = threading.Lock()


def job_manager() -> JobManager:
    global _manager
    with _manager_lock:
        if _manager is None:
            _manager = JobManager()
        return _manager


# ---------------------------------------------------------------------------
# Hazir is tanimlari
# ---------------------------------------------------------------------------


def import_work(db: Database, fetch: Callable[[], FetchResult], profile: str = "scan",
                default_color: Optional[chess.Color] = None,
                max_new: Optional[int] = None) -> Callable[[Job], dict[str, Any]]:
    def work(job: Job) -> dict[str, Any]:
        job.message = "Oyunlar indiriliyor…"
        fetched = fetch()
        if job.stop.is_set():
            raise Cancelled()
        notes = [n for n in [fetched.note] if n]
        if not fetched.games:
            return {"stats": ImportStats().to_dict(),
                    "message": fetched.note or "Aktarılacak oyun bulunamadı.", "notes": notes}
        job.network = False
        job.message = f"{len(fetched.games)} oyun bulundu; yeni olanlar analiz ediliyor…"
        stats = import_games(db, job.player_id, fetched, profile=profile,
                             default_color=default_color, on_progress=job.report,
                             stop_flag=job.stop, max_new=max_new)
        parts = [f"{stats.stored} oyun eklendi"]
        if stats.skipped_duplicate:
            parts.append(f"{stats.skipped_duplicate} zaten vardı")
        if stats.skipped_other:
            parts.append(f"{stats.skipped_other} atlandı (renk belirlenemedi)")
        if stats.failed:
            parts.append(f"{stats.failed} hata")
        if fetched.skipped_variant:
            parts.append(f"{fetched.skipped_variant} varyant/kısa oyun elendi")
        if stats.stored:
            try:
                from profiling.diagnose import auto_snapshot
                auto_snapshot(db, job.player_id)
            except Exception:  # noqa: BLE001 - aktarim sonucu yine doner
                pass
        return {"stats": stats.to_dict(), "message": ", ".join(parts) + ".", "notes": notes,
                "game_ids": stats.game_ids}
    return work


def reanalyze_game(db: Database, game_id: int, player_id: int,
                   pool: Optional[EnginePool] = None, profile: str = "standard",
                   stop: Optional[threading.Event] = None,
                   progress: Optional[Callable[[int, int], None]] = None) -> Optional[int]:
    """Kayitli bir oyunu daha derin yeniden analiz eder; **kimlik degismez**."""
    row = db.get_game(game_id, player_id)
    if row is None or not row["pgn"]:
        return None
    games = read_games(row["pgn"], limit=1)
    if not games:
        return None
    color = chess.WHITE if row["user_color"] == "white" else chess.BLACK
    report = analyze_game(games[0], pool=pool or shared_pool(), profile=profile,
                          source=row["source"], source_id=row["source_id"],
                          refine=profile != "deep", stop=stop, progress=progress)
    if not report.moves:
        return None
    hinted = [m["ply"] for m in db.get_game_moves(game_id) if m.get("hinted")]
    return db.insert_report(player_id=player_id, report=report, user_color=color,
                            game_id=game_id, assisted=bool(row["assisted"]),
                            hints_used=row["hints_used"] or 0, hinted_plies=hinted,
                            overtime_ply=row["overtime_ply"])

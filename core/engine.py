"""Stockfish (UCI) sarmalayicisi.

Tum satranc degerlendirmesi burada toplanir. Iki temel kavram:

* ``cp``  : centipawn degeri, **daima beyaz perspektifinde** saklanir.
* ``wp``  : kazanma olasiligi (0-100). Hamle kalitesini olcmek icin cp yerine
            wp kullaniyoruz, cunku +900 cp'de 100 cp kaybetmek onemsizdir ama
            0 cp'de ayni kayip oyunu belirler. Lichess de ayni yaklasimi kullanir.

Motorlar iki ayri **seritte** calisir:

* ``batch``       : toplu analiz (ice aktarma, yeniden analiz, bulmaca uretimi).
* ``interactive`` : kullanicinin beklememesi gereken isler (motor hamlesi,
                    ipucu, kesif, bulmaca cevabi kontrolu).

Tek havuz kullanildiginda bir oyunun toplu analizi bitene kadar etkilesimli
istekler 15 sn'ye kadar bekliyordu; seritler bunu imkansiz kilar.
"""

from __future__ import annotations

import math
import os
import shutil
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from queue import Empty, LifoQueue
from typing import Any, Callable, Iterator, Optional, Sequence

import chess
import chess.engine

from . import config, humanlike

# ---------------------------------------------------------------------------
# Motor konumu
# ---------------------------------------------------------------------------

_CANDIDATE_PATHS = (
    "/opt/homebrew/bin/stockfish",
    "/usr/local/bin/stockfish",
    "/usr/bin/stockfish",
    "/usr/games/stockfish",
    "/opt/local/bin/stockfish",
)

#: Mat skorlarini centipawn'a cevirirken kullanilan taban. Mat mesafesi
#: korunur: "3 hamlede mat" -> 9970, "10 hamlede mat" -> 9900.
MATE_BASE = 10_000
MATE_STEP = 10
MATE_THRESHOLD = MATE_BASE - 100 * MATE_STEP


_backend = None


def use_backend(backend) -> None:
    global _backend
    _backend = backend
    close_shared_pool()


def find_engine() -> str:
    """Stockfish calistirilabilirinin yolunu bulur."""
    if _backend is not None:
        return _backend.name
    configured = config.get("engine.path") or os.environ.get("STOCKFISH_PATH")
    if configured and os.path.isfile(configured) and os.access(configured, os.X_OK):
        return configured
    which = shutil.which("stockfish")
    if which:
        return which
    for path in _CANDIDATE_PATHS:
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    raise RuntimeError(
        "Stockfish bulunamadi. 'brew install stockfish' ile kurun veya "
        "STOCKFISH_PATH ortam degiskenini ayarlayin."
    )


def engine_available() -> bool:
    try:
        find_engine()
        return True
    except RuntimeError:
        return False


# ---------------------------------------------------------------------------
# Skor donusumleri
# ---------------------------------------------------------------------------

#: Lichess'in kazanma-olasiligi egrisindeki egim katsayisi.
_WP_K = 0.00368208


def cp_to_wp(cp: float) -> float:
    """Centipawn -> kazanma olasiligi (0-100), ayni perspektifte."""
    cp = max(-MATE_BASE, min(MATE_BASE, cp))
    return 50.0 + 50.0 * (2.0 / (1.0 + math.exp(-_WP_K * cp)) - 1.0)


def wp_to_cp(wp: float) -> float:
    """Kazanma olasiligi -> centipawn (yaklasik ters donusum)."""
    wp = max(0.01, min(99.99, wp))
    ratio = (wp / 100.0 + 1.0) / 2.0
    return -math.log(1.0 / ratio - 1.0) / _WP_K


def score_to_cp(score: chess.engine.Score) -> int:
    """UCI skorunu (mat dahil) centipawn'a cevirir."""
    mate = score.mate()
    if mate is not None:
        magnitude = MATE_BASE - min(abs(mate), 100) * MATE_STEP
        if mate == 0:
            # Mat olmus pozisyon: hamle sirasi olan taraf kaybetti.
            return -MATE_BASE
        return magnitude if mate > 0 else -magnitude
    cp = score.score()
    return int(cp) if cp is not None else 0


def pov_cp(score: chess.engine.PovScore, color: chess.Color) -> int:
    return score_to_cp(score.pov(color))


def white_cp(score: chess.engine.PovScore) -> int:
    return pov_cp(score, chess.WHITE)


def cp_for(cp_white: float, color: chess.Color) -> float:
    """Beyaz perspektifli cp degerini istenen rengin perspektifine cevirir."""
    return cp_white if color == chess.WHITE else -cp_white


def is_mate_score(cp: float) -> bool:
    return abs(cp) >= MATE_THRESHOLD


def mate_distance(cp: float) -> Optional[int]:
    """Mat skorundan mat mesafesi (hamle sirasi olanin perspektifi korunmaz)."""
    if not is_mate_score(cp):
        return None
    return max(1, int(round((MATE_BASE - abs(cp)) / MATE_STEP)))


def format_cp(cp_white: float) -> str:
    """Insan okunur degerlendirme metni ('+1.42', 'M4', '−M2')."""
    if is_mate_score(cp_white):
        distance = mate_distance(cp_white) or 1
        return f"M{distance}" if cp_white > 0 else f"−M{distance}"
    value = cp_white / 100.0
    if abs(value) < 0.005:
        return "0.00"
    sign = "+" if value > 0 else "−"
    return f"{sign}{abs(value):.2f}"


# ---------------------------------------------------------------------------
# Veri siniflari
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class EngineLine:
    """Motorun onerdigi tek bir varyant."""

    rank: int
    cp_white: int
    pv: list[chess.Move]
    depth: int
    mate: Optional[int] = None

    @property
    def move(self) -> Optional[chess.Move]:
        return self.pv[0] if self.pv else None

    def pv_san(self, board: chess.Board, limit: int = 6) -> list[str]:
        probe = board.copy(stack=False)
        out: list[str] = []
        for move in self.pv[:limit]:
            if not probe.is_legal(move):
                break
            out.append(probe.san(move))
            probe.push(move)
        return out

    def pv_uci(self, limit: int = 8) -> list[str]:
        return [m.uci() for m in self.pv[:limit]]


@dataclass(slots=True)
class PositionEval:
    """Bir pozisyonun motor degerlendirmesi."""

    fen: str
    turn: chess.Color
    depth: int
    lines: list[EngineLine] = field(default_factory=list)
    nodes: int = 0
    profile: str = ""

    @property
    def best(self) -> Optional[EngineLine]:
        return self.lines[0] if self.lines else None

    @property
    def cp_white(self) -> int:
        return self.lines[0].cp_white if self.lines else 0

    @property
    def best_move(self) -> Optional[chess.Move]:
        return self.lines[0].move if self.lines else None

    def cp_pov(self, color: chess.Color) -> float:
        return cp_for(self.cp_white, color)

    def wp_pov(self, color: chess.Color) -> float:
        return cp_to_wp(self.cp_pov(color))

    def line_for(self, move: chess.Move) -> Optional[EngineLine]:
        for line in self.lines:
            if line.move == move:
                return line
        return None

    def gap(self) -> float:
        """En iyi ile ikinci en iyi varyant arasindaki kazanma olasiligi farki."""
        if len(self.lines) < 2:
            return 0.0
        first = cp_to_wp(cp_for(self.lines[0].cp_white, self.turn))
        second = cp_to_wp(cp_for(self.lines[1].cp_white, self.turn))
        return max(0.0, first - second)


# ---------------------------------------------------------------------------
# Analiz profilleri
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class AnalysisProfile:
    """Hiz/dogruluk dengesi."""

    name: str
    depth: int
    movetime_ms: Optional[int]
    multipv: int
    label: str
    ms_per_ply: int          # arayuzde sure tahmini icin

    @property
    def limit(self) -> chess.engine.Limit:
        if self.movetime_ms is not None:
            return chess.engine.Limit(depth=self.depth, time=self.movetime_ms / 1000.0)
        return chess.engine.Limit(depth=self.depth)


def _profiles() -> dict[str, AnalysisProfile]:
    raw = config.get("analysis.profiles") or {}
    out: dict[str, AnalysisProfile] = {}
    for name, spec in raw.items():
        out[name] = AnalysisProfile(
            name=name,
            depth=int(spec["depth"]),
            movetime_ms=spec.get("movetime_ms"),
            multipv=int(spec.get("multipv", 2)),
            label=str(spec.get("label", name)),
            ms_per_ply=int(spec.get("ms_per_ply", spec.get("movetime_ms") or 300)),
        )
    return out


PROFILES: dict[str, AnalysisProfile] = _profiles()
DEFAULT_PROFILE = str(config.get("analysis.default_profile") or "standard")


def get_profile(name: Optional[str]) -> AnalysisProfile:
    return PROFILES.get(name or DEFAULT_PROFILE, PROFILES[DEFAULT_PROFILE])


def deeper(profile: AnalysisProfile) -> AnalysisProfile:
    """Bir kademe daha derin profil (dogrulama ve ikinci gecis icin)."""
    order = ["scan", "standard", "deep"]
    if profile.name in order:
        index = order.index(profile.name)
        if index + 1 < len(order):
            return PROFILES[order[index + 1]]
    return profile


# ---------------------------------------------------------------------------
# Rakip guc seviyeleri
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Strength:
    """Oynayan motorun gucu.

    ``elo`` bir **insanin cevrimici (Lichess) derecesi** olarak okunur: o derecedeki
    insan kadar ve onun gibi hata yapan rakip (``core.humanlike``). Stockfish'in kendi
    ``UCI_Elo``/``Skill Level`` ayarlari motor listelerine gore ayarli oldugu icin
    kullanilmaz; dusuk seviyelerde insandan cok daha az hata yapiyordu.
    """

    key: str
    elo: Optional[int]           # None = sinirsiz
    label: str
    skill: Optional[int] = None  # geriye donuk uyumluluk; kullanilmiyor
    depth: Optional[int] = None  # geriye donuk uyumluluk; kullanilmiyor


STRENGTHS: tuple[Strength, ...] = tuple(
    Strength(str(level.elo), level.elo, level.label) for level in humanlike.LEVELS
) + (Strength("max", None, "tam güç"),)


def strength_for(elo: Optional[int]) -> Strength:
    """Istenen Elo'ya en yakin seviye."""
    if elo is None:
        return STRENGTHS[-1]
    limited = [s for s in STRENGTHS if s.elo is not None]
    return min(limited, key=lambda s: abs((s.elo or 0) - elo))


# ---------------------------------------------------------------------------
# Motor havuzu
# ---------------------------------------------------------------------------


def _alive(engine: Any) -> bool:
    """Motor sureci calisiyor mu (WASM motorunda surec yoktur: her zaman calisir sayilir)."""
    returncode = getattr(getattr(engine, "protocol", None), "returncode", None)
    return returncode is None or not returncode.done()


class EnginePool:
    """Yeniden kullanilabilir Stockfish ornekleri havuzu (thread-safe)."""

    def __init__(
        self,
        size: int = 2,
        threads_per_engine: int = 1,
        hash_mb: int = 128,
        path: Optional[str] = None,
        name: str = "pool",
    ) -> None:
        self.path = path or find_engine()
        self.size = max(1, size)
        self.threads_per_engine = max(1, threads_per_engine)
        self.hash_mb = hash_mb
        self.name = name
        self._pool: LifoQueue[chess.engine.SimpleEngine] = LifoQueue()
        self._lock = threading.Lock()
        self._created = 0
        self._closed = False
        self._busy = 0

    # -- yasam dongusu ----------------------------------------------------

    def _spawn(self) -> chess.engine.SimpleEngine:
        if _backend is not None:
            engine = _backend.open()
        else:
            engine = chess.engine.SimpleEngine.popen_uci(self.path)
        options: dict[str, object] = {}
        available = engine.options
        if "Threads" in available:
            options["Threads"] = self.threads_per_engine
        if "Hash" in available:
            options["Hash"] = self.hash_mb
        if options:
            engine.configure(options)
        return engine

    def warm(self, count: Optional[int] = None) -> int:
        """Motorlari onceden baslatir; ilk istek beklemesin."""
        target = min(self.size, count or self.size)
        spawned: list[chess.engine.SimpleEngine] = []
        with self._lock:
            need = max(0, target - self._created)
            self._created += need
        for _ in range(need):
            try:
                spawned.append(self._spawn())
            except Exception:  # noqa: BLE001 - motor yoksa sessizce gec
                with self._lock:
                    self._created -= 1
        for engine in spawned:
            self._pool.put(engine)
        return len(spawned)

    @property
    def stats(self) -> dict[str, int]:
        return {"size": self.size, "created": self._created, "busy": self._busy}

    @contextmanager
    def acquire(self, timeout: float = 180.0) -> Iterator[chess.engine.SimpleEngine]:
        """Havuzdan bir motor kiralar, is bitince geri verir."""
        if self._closed:
            raise RuntimeError("Motor havuzu kapatildi.")
        engine: Optional[chess.engine.SimpleEngine] = None
        spawn = False
        with self._lock:
            if self._pool.empty() and self._created < self.size:
                self._created += 1
                spawn = True
        if not spawn:
            try:
                engine = self._pool.get(timeout=timeout)
            except Empty as exc:
                raise RuntimeError("Motor havuzu zaman asimina ugradi.") from exc
            if not _alive(engine):
                # Motor sureci havuzda beklerken olmus (bellek, elle kapatma): yerine yenisi acilir.
                try:
                    engine.close()
                except Exception:  # noqa: BLE001 - olu surec kapanirken hata verebilir
                    pass
                engine, spawn = None, True
        if spawn:
            try:
                engine = self._spawn()
            except Exception:
                with self._lock:
                    self._created -= 1
                raise

        with self._lock:
            self._busy += 1
        healthy = False
        try:
            yield engine
            healthy = True
        finally:
            with self._lock:
                self._busy -= 1
            if healthy and not self._closed:
                self._pool.put(engine)
            else:
                # Hata, iptal veya kapanmis havuz: motoru kapat, yerine
                # gerekirse yenisi acilir. Arama surerken geri koymak, sonraki
                # odunc alanin eski aramanin ciktisini okumasina yol acardi.
                try:
                    engine.close()
                except Exception:  # pragma: no cover
                    pass
                with self._lock:
                    self._created = max(0, self._created - 1)

    def close(self) -> None:
        self._closed = True
        while True:
            try:
                engine = self._pool.get_nowait()
            except Empty:
                break
            try:
                engine.close()
            except Exception:  # pragma: no cover
                pass
        with self._lock:
            self._created = self._busy

    # -- analiz -----------------------------------------------------------

    def evaluate(
        self,
        board: chess.Board,
        profile: AnalysisProfile | str = DEFAULT_PROFILE,
        multipv: Optional[int] = None,
        root_moves: Optional[Sequence[chess.Move]] = None,
    ) -> PositionEval:
        """Tek pozisyonu degerlendirir."""
        prof = profile if isinstance(profile, AnalysisProfile) else get_profile(profile)
        result, count = prepare_eval(board, prof, multipv, root_moves)
        if count == 0:
            return result
        with self.acquire() as engine:
            infos = engine.analyse(
                board, prof.limit, multipv=count,
                root_moves=list(root_moves) if root_moves else None,
            )
        return fill_eval(result, infos, prof)

    def evaluate_many(
        self,
        boards: Sequence[chess.Board],
        profile: AnalysisProfile | str = DEFAULT_PROFILE,
        workers: Optional[int] = None,
        progress: Optional[Callable[[int, int], None]] = None,
        stop: Optional[threading.Event] = None,
    ) -> list[PositionEval]:
        """Bir dizi pozisyonu paralel degerlendirir (sira korunur)."""
        prof = profile if isinstance(profile, AnalysisProfile) else get_profile(profile)
        n = len(boards)
        if n == 0:
            return []
        if _backend is not None and hasattr(_backend, "evaluate_many"):
            return _backend.evaluate_many(self, boards, prof, progress=progress, stop=stop)
        results: list[Optional[PositionEval]] = [None] * n
        worker_count = max(1, min(workers or self.size, self.size, n))
        index = iter(range(n))
        index_lock = threading.Lock()
        done = 0
        done_lock = threading.Lock()
        errors: list[BaseException] = []

        def run() -> None:
            nonlocal done
            while True:
                if stop is not None and stop.is_set():
                    return
                with index_lock:
                    try:
                        i = next(index)
                    except StopIteration:
                        return
                try:
                    results[i] = self.evaluate(boards[i], prof)
                except BaseException as exc:  # noqa: BLE001
                    errors.append(exc)
                    return
                if progress is not None:
                    with done_lock:
                        done += 1
                        progress(done, n)

        threads = [threading.Thread(target=run, daemon=True) for _ in range(worker_count)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        if errors:
            raise errors[0]
        if stop is not None and stop.is_set():
            raise InterruptedError("Analiz iptal edildi.")
        return [r for r in results if r is not None]

    # -- oyun oynama ------------------------------------------------------

    def play(
        self,
        board: chess.Board,
        elo: Optional[int] = None,
        movetime_ms: int = 500,
        seed: Optional[str] = None,
        pressure: float = 0.0,
    ) -> chess.engine.PlayResult:
        """Motorun hamlesini uretir.

        ``elo`` verilirse insan benzeri model oynar (``core.humanlike``): tum yasal
        hamleler dugum sinirli tek aramayla puanlanir, secim o derecedeki insanin
        hata dagilimini izler. ``seed`` (oyun kimligi + ply) ayni girdide ayni hamleyi
        verir; ``pressure`` (0-1) sure baskisidir. ``movetime_ms`` yalnizca tam
        gucte kullanilir. ``info["humanlike"]`` secimin ayrintisini tasir.
        """
        if elo is not None:
            level = humanlike.level_for(int(elo))
            with self.acquire() as engine:
                # Cok izlekli arama dugum sinirinda bile tekrarlanabilir degil (14 konumun
                # 14'unde degerler degisti); insan modeli tek izlekle arar, sonra geri alinir.
                single = "Threads" in engine.options and self.threads_per_engine != 1
                if single:
                    engine.configure({"Threads": 1})
                try:
                    out = humanlike.choose_move(engine, board, level.elo, seed=seed, pressure=pressure)
                finally:
                    if single:
                        engine.configure({"Threads": self.threads_per_engine})
            return chess.engine.PlayResult(out["move"], None, {"humanlike": out})
        limit = chess.engine.Limit(time=max(0.02, movetime_ms / 1000.0))
        with self.acquire() as engine:
            return engine.play(board, limit, info=chess.engine.INFO_SCORE)


def prepare_eval(
    board: chess.Board,
    prof: AnalysisProfile,
    multipv: Optional[int] = None,
    root_moves: Optional[Sequence[chess.Move]] = None,
) -> tuple[PositionEval, int]:
    result = PositionEval(
        fen=board.fen(), turn=board.turn, depth=prof.depth, profile=prof.name
    )
    if board.is_game_over(claim_draw=False):
        result.lines = [_terminal_line(board)]
        return result, 0
    if not board.is_valid():
        raise ValueError("Geçersiz pozisyon.")
    legal_count = board.legal_moves.count()
    wanted = multipv if multipv is not None else prof.multipv
    return result, max(1, min(wanted, legal_count if not root_moves else len(root_moves)))


def fill_eval(result: PositionEval, infos, prof: AnalysisProfile) -> PositionEval:
    if isinstance(infos, dict):
        infos = [infos]
    lines: list[EngineLine] = []
    for idx, info in enumerate(infos):
        score = info.get("score")
        if score is None:
            continue
        pv = list(info.get("pv") or [])
        lines.append(
            EngineLine(
                rank=int(info.get("multipv", idx + 1)),
                cp_white=white_cp(score),
                pv=pv,
                depth=int(info.get("depth", prof.depth)),
                mate=score.pov(chess.WHITE).mate(),
            )
        )
        result.nodes += int(info.get("nodes", 0) or 0)
    lines.sort(key=lambda ln: ln.rank)
    result.lines = lines
    if lines:
        result.depth = lines[0].depth
    return result


def _terminal_line(board: chess.Board) -> EngineLine:
    """Bitmis pozisyon icin sahte varyant (mat/beraberlik)."""
    outcome = board.outcome(claim_draw=False)
    if outcome is None or outcome.winner is None:
        return EngineLine(rank=1, cp_white=0, pv=[], depth=0)
    cp = MATE_BASE if outcome.winner == chess.WHITE else -MATE_BASE
    return EngineLine(rank=1, cp_white=cp, pv=[], depth=0, mate=0)


# ---------------------------------------------------------------------------
# Paylasilan seritler
# ---------------------------------------------------------------------------

_pools: dict[str, EnginePool] = {}
_pools_lock = threading.Lock()


def _make_pool(lane: str) -> EnginePool:
    cpu = os.cpu_count() or 4
    if lane == "interactive":
        size = int(config.get("engine.interactive_engines") or 2)
        threads = int(config.get("engine.interactive_threads") or 2)
        return EnginePool(size=size, threads_per_engine=threads,
                          hash_mb=int(config.get("engine.hash_mb") or 128),
                          name="interactive")
    default_batch = max(1, min(8, cpu - 3))
    size = int(config.get("engine.batch_engines") or default_batch)
    return EnginePool(size=size, threads_per_engine=1,
                      hash_mb=int(config.get("engine.hash_mb") or 128),
                      name="batch")


def pool(lane: str = "batch") -> EnginePool:
    """Serit havuzu: ``batch`` (toplu analiz) veya ``interactive``."""
    with _pools_lock:
        existing = _pools.get(lane)
        if existing is None or existing._closed:
            existing = _make_pool(lane)
            _pools[lane] = existing
        return existing


def shared_pool() -> EnginePool:
    """Toplu analiz havuzu (geriye donuk uyumluluk)."""
    return pool("batch")


def interactive_pool() -> EnginePool:
    return pool("interactive")


def close_shared_pool() -> None:
    with _pools_lock:
        for existing in _pools.values():
            existing.close()
        _pools.clear()

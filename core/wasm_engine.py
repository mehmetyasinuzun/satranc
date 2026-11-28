from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable, Optional, Sequence

import chess
import chess.engine

from . import engine as core_engine

_STARTUP_TIMEOUT = 60.0


def _limit_args(limit: chess.engine.Limit) -> list[str]:
    args: list[str] = []
    if limit.white_clock is not None:
        args += ["wtime", str(max(1, round(limit.white_clock * 1000)))]
    if limit.black_clock is not None:
        args += ["btime", str(max(1, round(limit.black_clock * 1000)))]
    if limit.white_inc is not None:
        args += ["winc", str(round(limit.white_inc * 1000))]
    if limit.black_inc is not None:
        args += ["binc", str(round(limit.black_inc * 1000))]
    if limit.remaining_moves is not None and limit.remaining_moves > 0:
        args += ["movestogo", str(limit.remaining_moves)]
    if limit.depth is not None:
        args += ["depth", str(max(1, int(limit.depth)))]
    if limit.nodes is not None:
        args += ["nodes", str(max(1, int(limit.nodes)))]
    if limit.mate is not None:
        args += ["mate", str(max(1, int(limit.mate)))]
    if limit.time is not None:
        args += ["movetime", str(max(1, round(limit.time * 1000)))]
    if not args:
        args = ["infinite"]
    return args


def _position(board: chess.Board) -> str:
    root = board.root()
    fen = root.fen()
    head = "position startpos" if fen == chess.STARTING_FEN else f"position fen {fen}"
    if board.move_stack:
        return head + " moves " + " ".join(m.uci() for m in board.move_stack)
    return head


def _parse_option(line: str) -> Optional[chess.engine.Option]:
    parts: dict[str, list[str]] = {}
    variants: list[list[str]] = []
    current: Optional[str] = None
    for token in line.split()[1:]:
        if current is None and token == "name" or current == "name" and token == "type"                 or current not in (None, "name") and token in ("type", "default", "min", "max", "var"):
            current = token
            if token == "var":
                variants.append([])
            else:
                parts[token] = []
        elif current == "var":
            variants[-1].append(token)
        elif current is not None:
            parts[current].append(token)
    name = " ".join(parts.get("name", []))
    if not name:
        return None
    kind = " ".join(parts.get("type", [])) or "string"
    default: Any = " ".join(parts["default"]) if "default" in parts else None
    if kind == "spin" and default is not None:
        try:
            default = int(default)
        except ValueError:
            default = None
    elif kind == "check" and default is not None:
        default = default == "true"

    def number(key: str) -> Optional[int]:
        try:
            return int(parts[key][0]) if parts.get(key) else None
        except ValueError:
            return None

    return chess.engine.Option(name, kind, default, number("min"), number("max"),
                               [" ".join(v) for v in variants] or None)


def _option_value(value: Any) -> str:
    if value is True:
        return "true"
    if value is False:
        return "false"
    return str(value)


@dataclass
class _Search:
    board: chess.Board
    multipv: Optional[int]
    selector: chess.engine.Info
    infos: list[dict] = field(default_factory=list)
    best: Optional[str] = None


class UciEngine:
    def __init__(self, backend: "WasmBackend") -> None:
        self.backend = backend
        self.id = backend.transport.spawn()
        self.queue: deque[str] = deque()
        backend.queues[self.id] = self.queue
        self.options: dict[str, chess.engine.Option] = {}
        self.values: dict[str, Any] = {}
        self.search: Optional[_Search] = None
        self.closed = False
        self.game: Any = None
        try:
            self._send("uci")
            for line in self._until(lambda ln: ln == "uciok", _STARTUP_TIMEOUT):
                if line.startswith("option "):
                    option = _parse_option(line)
                    if option is not None:
                        self.options[option.name] = option
            self._sync()
        except BaseException:
            self.close()
            raise

    # -- iletisim ---------------------------------------------------------

    def _send(self, line: str) -> None:
        if self.closed:
            raise chess.engine.EngineTerminatedError("Motor kapatildi.")
        self.backend.transport.send(self.id, line)

    def _take(self) -> Optional[str]:
        if not self.queue:
            return None
        line = self.queue.popleft()
        if line.startswith("\x00"):
            self.closed = True
            raise chess.engine.EngineTerminatedError(line[1:] or "Motor durdu.")
        return line

    def _until(self, stop: Callable[[str], bool], timeout: float) -> list[str]:
        lines: list[str] = []
        deadline = time.monotonic() + timeout
        while True:
            line = self._take()
            while line is not None:
                lines.append(line)
                if stop(line):
                    return lines
                line = self._take()
            left = deadline - time.monotonic()
            if left <= 0:
                raise chess.engine.EngineError("Motor zamaninda yanit vermedi.")
            self.backend.pump(min(left, 1.0))

    def _sync(self) -> None:
        self._send("isready")
        self._until(lambda ln: ln == "readyok", _STARTUP_TIMEOUT)

    def _set(self, name: str, value: Any) -> bool:
        if name not in self.options or self.values.get(name) == value:
            return False
        self._send(f"setoption name {name} value {_option_value(value)}")
        self.values[name] = value
        return True

    # -- SimpleEngine arayuzu ---------------------------------------------

    def configure(self, options: dict[str, Any]) -> None:
        changed = [self._set(name, value) for name, value in options.items()]
        if any(changed):
            self._sync()

    def start(
        self,
        board: chess.Board,
        limit: chess.engine.Limit,
        *,
        multipv: Optional[int] = None,
        root_moves: Optional[Sequence[chess.Move]] = None,
        analysis: bool = True,
        info: chess.engine.Info = chess.engine.INFO_ALL,
    ) -> None:
        if self.search is not None:
            raise chess.engine.EngineError("Motor mesgul.")
        self._set("UCI_AnalyseMode", analysis)
        self._set("MultiPV", max(1, multipv or 1))
        self._send(_position(board))
        args = _limit_args(limit)
        if root_moves:
            args += ["searchmoves", *(m.uci() for m in root_moves)]
        self.search = _Search(board.copy(), multipv, info)
        self._send("go " + " ".join(args))

    def step(self) -> bool:
        search = self.search
        if search is None:
            return True
        line = self._take()
        while line is not None:
            if line.startswith("info "):
                parsed = chess.engine._parse_uci_info(line[5:], search.board, search.selector)
                if parsed:
                    index = int(parsed.get("multipv", 1))
                    while len(search.infos) < index:
                        search.infos.append({})
                    search.infos[index - 1].update(parsed)
            elif line.startswith("bestmove"):
                search.best = line[8:].strip()
                return True
            line = self._take()
        return False

    def finish(self, timeout: float) -> _Search:
        deadline = time.monotonic() + timeout
        while not self.step():
            left = deadline - time.monotonic()
            if left <= 0:
                raise chess.engine.EngineError("Motor zamaninda yanit vermedi.")
            self.backend.pump(min(left, 1.0))
        search, self.search = self.search, None
        assert search is not None
        return search

    def analyse(
        self,
        board: chess.Board,
        limit: chess.engine.Limit,
        *,
        multipv: Optional[int] = None,
        root_moves: Optional[Sequence[chess.Move]] = None,
        info: chess.engine.Info = chess.engine.INFO_ALL,
        game: Any = None,
        **_: Any,
    ):
        if game is not None and game is not self.game:
            # python-chess ile ayni anlam: yeni oyun -> karma tablosu temizlenir.
            self.game = game
            self._send("ucinewgame")
            self._sync()
        self.start(board, limit, multipv=multipv, root_moves=root_moves, info=info)
        search = self.finish(_search_timeout(limit))
        infos = search.infos or [{}]
        return infos if multipv is not None else infos[0]

    def play(
        self,
        board: chess.Board,
        limit: chess.engine.Limit,
        *,
        info: chess.engine.Info = chess.engine.INFO_NONE,
        root_moves: Optional[Sequence[chess.Move]] = None,
        **_: Any,
    ) -> chess.engine.PlayResult:
        self.start(board, limit, root_moves=root_moves, analysis=False,
                   info=info or chess.engine.INFO_NONE)
        search = self.finish(_search_timeout(limit))
        tokens = (search.best or "").split()
        move = ponder = None
        probe = board.copy()
        if tokens and tokens[0] not in ("(none)", "NULL"):
            try:
                move = probe.push_uci(tokens[0].lower())
            except ValueError as exc:
                raise chess.engine.EngineError(exc) from exc
            if len(tokens) >= 3 and tokens[1] == "ponder":
                try:
                    ponder = probe.parse_uci(tokens[2].lower())
                except ValueError:
                    ponder = None
        result_info = search.infos[0] if (info and search.infos) else {}
        return chess.engine.PlayResult(move, ponder, result_info)

    def close(self) -> None:
        if self.closed:
            self.backend.queues.pop(self.id, None)
            return
        self.closed = True
        try:
            self.backend.transport.send(self.id, "quit")
        except Exception:  # noqa: BLE001
            pass
        self.backend.transport.kill(self.id)
        self.backend.queues.pop(self.id, None)

    quit = close


def _search_timeout(limit: chess.engine.Limit) -> float:
    if limit.time is not None:
        return max(30.0, limit.time * 20)
    return 600.0


class WasmBackend:
    name = "stockfish.wasm"

    def __init__(self, transport: Any) -> None:
        self.transport = transport
        self.queues: dict[int, deque[str]] = {}

    def open(self) -> UciEngine:
        return UciEngine(self)

    def pump(self, timeout: float) -> None:
        for eid, text in self.transport.poll(timeout):
            queue = self.queues.get(eid)
            if queue is not None:
                queue.extend(ln for ln in text.split("\n") if ln)

    def evaluate_many(
        self,
        pool: core_engine.EnginePool,
        boards: Sequence[chess.Board],
        prof: core_engine.AnalysisProfile,
        progress: Optional[Callable[[int, int], None]] = None,
        stop: Any = None,
    ) -> list[core_engine.PositionEval]:
        n = len(boards)
        results: list[Optional[core_engine.PositionEval]] = [None] * n
        pending = iter(range(n))
        done = 0
        timeout = _search_timeout(prof.limit)

        def report() -> None:
            nonlocal done
            done += 1
            if progress is not None:
                progress(done, n)

        def launch(engine: UciEngine, running: dict) -> None:
            for index in pending:
                if stop is not None and stop.is_set():
                    return
                result, count = core_engine.prepare_eval(boards[index], prof)
                if count == 0:
                    results[index] = result
                    report()
                    continue
                engine.start(boards[index], prof.limit, multipv=count)
                running[engine] = (index, result, time.monotonic() + timeout)
                return

        workers = max(1, min(pool.size, n))
        contexts = []
        engines: list[UciEngine] = []
        try:
            for _ in range(workers):
                ctx = pool.acquire()
                engines.append(ctx.__enter__())
                contexts.append(ctx)
            running: dict[UciEngine, tuple[int, core_engine.PositionEval, float]] = {}
            for engine in engines:
                launch(engine, running)
            while running:
                progressed = False
                for engine in list(running):
                    if not engine.step():
                        if time.monotonic() > running[engine][2]:
                            raise chess.engine.EngineError("Motor zamaninda yanit vermedi.")
                        continue
                    index, result, _ = running.pop(engine)
                    search, engine.search = engine.search, None
                    results[index] = core_engine.fill_eval(result, search.infos, prof)
                    report()
                    progressed = True
                    launch(engine, running)
                if running and not progressed:
                    self.pump(1.0)
        except BaseException as exc:
            for ctx in reversed(contexts):
                ctx.__exit__(type(exc), exc, exc.__traceback__)
            raise
        for ctx in reversed(contexts):
            ctx.__exit__(None, None, None)
        if stop is not None and stop.is_set():
            raise InterruptedError("Analiz iptal edildi.")
        return [r for r in results if r is not None]

import queue
import subprocess
import threading

import chess
import pytest

from core import engine
from core.wasm_engine import WasmBackend, _parse_option

pytestmark = pytest.mark.skipif(not engine.engine_available(), reason="Stockfish yok")


class SubprocessTransport:
    def __init__(self) -> None:
        self.path = engine.find_engine()
        self.procs: dict[int, subprocess.Popen] = {}
        self.inbox: queue.Queue = queue.Queue()
        self.last = 0

    def spawn(self) -> int:
        self.last += 1
        eid = self.last
        proc = subprocess.Popen([self.path], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                text=True, bufsize=1)
        self.procs[eid] = proc

        def read() -> None:
            for line in proc.stdout:
                self.inbox.put((eid, line.rstrip("\r\n")))

        threading.Thread(target=read, daemon=True).start()
        return eid

    def send(self, eid: int, line: str) -> None:
        proc = self.procs[eid]
        proc.stdin.write(line + "\n")
        proc.stdin.flush()

    def kill(self, eid: int) -> None:
        proc = self.procs.pop(eid, None)
        if proc is not None:
            proc.kill()

    def poll(self, timeout: float) -> list[tuple[int, str]]:
        try:
            out = [self.inbox.get(timeout=timeout)]
        except queue.Empty:
            return []
        while True:
            try:
                out.append(self.inbox.get_nowait())
            except queue.Empty:
                return out


@pytest.fixture()
def backend():
    transport = SubprocessTransport()
    wasm = WasmBackend(transport)
    wasm.name = transport.path
    engine.use_backend(wasm)
    yield wasm
    engine.use_backend(None)
    for eid in list(transport.procs):
        transport.kill(eid)


def test_option_parsing():
    option = _parse_option("option name Skill Level type spin default 20 min 0 max 20")
    assert (option.name, option.type, option.default, option.min, option.max) == ("Skill Level", "spin", 20, 0, 20)
    text = _parse_option("option name Debug Log File type string default <empty>")
    assert text.name == "Debug Log File" and text.default == "<empty>"
    combo = _parse_option("option name Style type combo default Normal var Solid var Normal var Risky")
    assert combo.var == ["Solid", "Normal", "Risky"]


def test_evaluate_and_root_moves(backend):
    pool = engine.interactive_pool()
    board = chess.Board()
    result = pool.evaluate(board, "scan", multipv=2)
    assert len(result.lines) == 2 and board.is_legal(result.best_move)
    roots = [chess.Move.from_uci("a2a3"), chess.Move.from_uci("h2h3")]
    limited = pool.evaluate(board, "scan", multipv=2, root_moves=roots)
    assert {line.move for line in limited.lines} <= set(roots)


def test_evaluate_many_keeps_order(backend):
    boards = []
    board = chess.Board()
    for uci in ("e2e4", "e7e5", "g1f3", "b8c6", "f1b5"):
        board.push_uci(uci)
        boards.append(board.copy())
    mate = chess.Board("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1")
    boards.append(mate)
    seen = []
    results = engine.shared_pool().evaluate_many(boards, "scan", progress=lambda d, n: seen.append(d))
    assert [r.fen for r in results] == [b.fen() for b in boards]
    assert results[-1].lines[0].mate == 0
    assert seen[-1] == len(boards)


def test_play_with_strength_limit(backend):
    pool = engine.interactive_pool()
    board = chess.Board()
    weak = pool.play(board, elo=1000, movetime_ms=50)
    strong = pool.play(board, elo=None, movetime_ms=50)
    assert board.is_legal(weak.move) and board.is_legal(strong.move)

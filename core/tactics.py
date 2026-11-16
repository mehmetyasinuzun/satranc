"""Taktik motif tespiti (kayit defterli).

Motor "bu hamle 1.8 piyon kaybettirdi" der; bu modul "cunku atini catalda
biraktin" der. Iki kural butun dedektorlerin ortak sozlesmesidir:

1. **Motif hamlenin yarattigi seydir.** Hamleden once zaten var olan bir
   tehdit, bu hamleye yazilmaz.
2. **Taktik, kazandiran seydir.** Catal, sis, kapana kisma vb. ancak
   rakibin *her* cevabindan sonra hala materyal kazaniliyorsa (``forced_gain``)
   "taktik" sayilir. Kazandirmayan geometri (orn. Fb5 ile at baglamak) bilgi
   amacli kalir ve hata/kacirma hesaplarina girmez.

Her motif, ``attacker`` (hamleyi yapan) ve ``victim`` (zarar goren) rengini
tasir. Yorum katmani metni bu perspektiften kurar; dedektor metinleri
kisiden bagimsizdir ("sen" demez).

Yeni bir motif eklemek: ``@detector(...)`` ile bir fonksiyon yaz, ``MoveContext``
alsin, ``Motif`` veya ``None`` dondursun.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from functools import cached_property
from typing import Callable, Optional

import chess

from . import exchange as ex
from .turkish import (
    PIECE_DAT,
    PIECE_GEN,
    at_square,
    at_square_acc,
    join_and,
    pawns,
    piece,
    sq_abl,
    sq_dat,
    sq_in,
    sq_loc,
)

# ---------------------------------------------------------------------------
# Motif tanimi
# ---------------------------------------------------------------------------

#: Taktik sayilmak icin gereken en az zorunlu kazanc (cp).
MIN_TACTICAL_GAIN = 90


@dataclass(frozen=True, slots=True)
class MotifSpec:
    key: str
    label: str
    tactical: bool          # kazanc kosulunu saglarsa hata/kacirma hesaplarina girer
    dimension: str          # beceri boyutu (savunma tarafi icin)
    priority: int           # ayni kazancta siralama (kucuk = once)


MOTIFS: dict[str, MotifSpec] = {}


def _spec(key: str, label: str, tactical: bool, dimension: str, priority: int) -> None:
    MOTIFS[key] = MotifSpec(key, label, tactical, dimension, priority)


_spec("mate", "mat", True, "tactics_defense", 0)
_spec("mate_threat", "mat tehdidi", True, "tactics_defense", 1)
_spec("back_rank", "arka sıra matı", True, "tactics_defense", 1)
_spec("fork", "çatal", True, "tactics_defense", 2)
_spec("skewer", "şiş", True, "tactics_defense", 3)
_spec("pin", "bağlama", True, "tactics_defense", 3)
_spec("discovered_attack", "açarak saldırı", True, "tactics_defense", 3)
_spec("double_attack", "çifte saldırı", True, "tactics_defense", 4)
_spec("trapped_piece", "kapana kısılmış taş", True, "tactics_defense", 4)
_spec("promotion", "piyon terfisi", True, "tactics_defense", 5)
_spec("material_win", "materyal kazancı", True, "tactics_defense", 6)
_spec("hanging_piece", "korumasız taş", True, "tactics_defense", 6)
_spec("recapture", "geri alış", False, "tactics_defense", 7)
_spec("sacrifice", "feda", False, "initiative", 8)
_spec("king_attack", "şah avı", False, "attack", 8)
_spec("check", "şah", False, "attack", 9)
_spec("pin_static", "bağlama", False, "positional", 9)

#: Geriye donuk uyumluluk.
MOTIF_LABELS: dict[str, str] = {k: s.label for k, s in MOTIFS.items()}
TACTICAL_MOTIFS = {k for k, s in MOTIFS.items() if s.tactical}


@dataclass(slots=True)
class Motif:
    """Tespit edilen tek bir motif."""

    key: str
    detail: str = ""
    squares: list[int] = field(default_factory=list)
    value: int = 0                         # ilgili materyal (piyon birimi)
    severity: float = 0.5
    gain: int = 0                          # zorunlu kazanc (cp)
    attacker: Optional[chess.Color] = None
    victim: Optional[chess.Color] = None
    data: dict = field(default_factory=dict)

    @property
    def spec(self) -> MotifSpec:
        return MOTIFS.get(self.key, MotifSpec(self.key, self.key, False, "positional", 9))

    @property
    def label(self) -> str:
        return self.spec.label

    @property
    def is_tactical(self) -> bool:
        if not self.spec.tactical:
            return False
        if self.key in ("mate", "mate_threat", "back_rank"):
            return True
        return self.gain >= MIN_TACTICAL_GAIN

    def to_dict(self) -> dict[str, object]:
        return {
            "key": self.key,
            "label": self.label,
            "detail": self.detail,
            "squares": [chess.square_name(s) for s in self.squares],
            "value": self.value,
            "severity": round(self.severity, 3),
            "gain": self.gain,
            "tactical": self.is_tactical,
            "attacker": None if self.attacker is None else ("white" if self.attacker else "black"),
            "victim": None if self.victim is None else ("white" if self.victim else "black"),
            "data": self.data,
        }


# ---------------------------------------------------------------------------
# Baglam
# ---------------------------------------------------------------------------


class MoveContext:
    """Bir hamlenin analiz baglami; pahali hesaplar tembel ve onbellekli."""

    def __init__(
        self,
        board_before: chess.Board,
        move: chess.Move,
        prev_move: Optional[chess.Move] = None,
    ) -> None:
        self.before = board_before
        self.move = move
        self.prev_move = prev_move
        self.mover = board_before.turn
        self.opponent = not self.mover
        self.after = board_before.copy(stack=False)
        self.after.push(move)
        self.piece = board_before.piece_at(move.from_square)

    @cached_property
    def is_capture(self) -> bool:
        return self.before.is_capture(self.move)

    @cached_property
    def capture_see(self) -> int:
        return ex.see(self.before, self.move)

    @cached_property
    def threats_before(self) -> dict[int, ex.Threat]:
        # Hamleden once (sira bizde) yapabilecegimiz kazancli alislar.
        return ex.threats(self.before, self.mover)

    @cached_property
    def threats_after(self) -> dict[int, ex.Threat]:
        # Hamleden sonra rakip pas gecseydi yapabilecegimiz alislar.
        return ex.threats(self.after, self.mover)

    @cached_property
    def new_threats(self) -> dict[int, ex.Threat]:
        out = {}
        for square, threat in self.threats_after.items():
            old = self.threats_before.get(square)
            if square == self.move.to_square:
                continue
            if old is None or threat.gain > old.gain + 60:
                out[square] = threat
        return out

    @cached_property
    def forced_gain(self) -> int:
        """Rakibin en iyi cevabindan sonra garanti kazanc (bu hamlenin alisi haric)."""
        return ex.forced_gain(self.after)

    @cached_property
    def moved_piece_loss(self) -> int:
        """Taslanan tas hedef karede net kaybediliyor mu (cp, pozitif = kayip)."""
        if self.is_capture:
            return max(0, -self.capture_see)
        return max(0, ex.exchange_on(self.after, self.move.to_square, self.opponent))

    @property
    def gives_check(self) -> bool:
        return self.after.is_check()

    @cached_property
    def is_recapture(self) -> bool:
        if self.prev_move is None or not self.is_capture:
            return False
        return self.prev_move.to_square == self.move.to_square


Detector = Callable[[MoveContext], Optional[Motif]]
_DETECTORS: list[tuple[int, Detector]] = []


def detector(order: int) -> Callable[[Detector], Detector]:
    """Bir dedektoru kayit defterine ekler (kucuk order once calisir)."""
    def wrap(fn: Detector) -> Detector:
        _DETECTORS.append((order, fn))
        _DETECTORS.sort(key=lambda item: item[0])
        return fn
    return wrap


def _severity(gain: int) -> float:
    if gain >= ex.MATE_GAIN:
        return 1.0
    return max(0.2, min(1.0, 0.25 + gain / 1000.0))


# ---------------------------------------------------------------------------
# Dedektorler
# ---------------------------------------------------------------------------


@detector(0)
def detect_mate(ctx: MoveContext) -> Optional[Motif]:
    if not ctx.after.is_checkmate():
        return None
    return Motif("mate", "mat", [ctx.move.to_square], 100, 1.0, ex.MATE_GAIN,
                 ctx.mover, ctx.opponent)


@detector(5)
def detect_mate_threat(ctx: MoveContext) -> Optional[Motif]:
    threat = ex.mate_threat(ctx.after, ctx.mover)
    if threat is None:
        return None
    # Hamleden once de ayni mat tehdidi varsa bu hamleye yazma.
    if ex.mate_in_one(ctx.before) is not None:
        return None
    probe = ex._as_turn(ctx.after, ctx.mover)
    san = probe.san(threat)
    mating_piece = probe.piece_at(threat.from_square)
    king_sq = ctx.after.king(ctx.opponent)
    home = 0 if ctx.opponent == chess.WHITE else 7
    back_rank = (
        king_sq is not None
        and chess.square_rank(king_sq) == home
        and chess.square_rank(threat.to_square) == home
        and mating_piece is not None
        and mating_piece.piece_type in (chess.ROOK, chess.QUEEN)
    )
    key = "back_rank" if back_rank else "mate_threat"
    detail = f"sırada {san}"
    return Motif(key, detail, [threat.to_square] + ([king_sq] if king_sq is not None else []),
                 100, 0.85, 0, ctx.mover, ctx.opponent, {"mate_move": san})


@detector(10)
def detect_promotion(ctx: MoveContext) -> Optional[Motif]:
    if not ctx.move.promotion:
        return None
    gain = ex.see(ctx.before, ctx.move)
    if gain <= 0:
        return None
    return Motif("promotion",
                 f"{sq_in(ctx.move.to_square)} {piece(ctx.move.promotion)} terfisi",
                 [ctx.move.to_square], gain // 100, _severity(gain), gain,
                 ctx.mover, ctx.opponent)


@detector(20)
def detect_fork(ctx: MoveContext) -> Optional[Motif]:
    if ctx.piece is None:
        return None
    to_sq = ctx.move.to_square
    # Catallayan tasin kendisi alinabiliyorsa catal yoktur.
    if ex.exchange_on(ctx.after, to_sq, ctx.opponent) > 0:
        return None
    attacked = ctx.after.attacks(to_sq)
    targets: list[int] = []
    for sq in attacked:
        target = ctx.after.piece_at(sq)
        if target is None or target.color != ctx.opponent:
            continue
        if target.piece_type == chess.KING:
            targets.append(sq)
        elif sq in ctx.threats_after and ctx.threats_after[sq].attacker == to_sq:
            targets.append(sq)
    if len(targets) < 2:
        return None
    gain = ctx.forced_gain
    names = [at_square_acc(ctx.after.piece_at(s).piece_type, s) for s in targets]
    return Motif(
        "fork",
        f"{at_square(ctx.piece.piece_type, to_sq)} aynı anda {join_and(names)} vuruyor",
        [to_sq, *targets], gain // 100, _severity(gain), gain, ctx.mover, ctx.opponent,
        {"forker": chess.square_name(to_sq),
         "targets": [chess.square_name(s) for s in targets]},
    )


def _line_pieces(board: chess.Board, origin: int, delta: tuple[int, int]) -> list[int]:
    df, dr = delta
    f, r = chess.square_file(origin), chess.square_rank(origin)
    found: list[int] = []
    while True:
        f, r = f + df, r + dr
        if not (0 <= f <= 7 and 0 <= r <= 7):
            return found
        sq = chess.square(f, r)
        if board.piece_at(sq) is not None:
            found.append(sq)
            if len(found) == 2:
                return found


_DIAG = ((1, 1), (1, -1), (-1, 1), (-1, -1))
_ORTH = ((0, 1), (0, -1), (1, 0), (-1, 0))


def _directions(pt: chess.PieceType) -> tuple[tuple[int, int], ...]:
    if pt == chess.BISHOP:
        return _DIAG
    if pt == chess.ROOK:
        return _ORTH
    if pt == chess.QUEEN:
        return _DIAG + _ORTH
    return ()


@detector(30)
def detect_pin_or_skewer(ctx: MoveContext) -> Optional[Motif]:
    if ctx.piece is None:
        return None
    to_sq = ctx.move.to_square
    if ex.exchange_on(ctx.after, to_sq, ctx.opponent) > 0:
        return None
    for delta in _directions(ctx.piece.piece_type):
        chain = _line_pieces(ctx.after, to_sq, delta)
        if len(chain) < 2:
            continue
        front, rear = chain
        p1, p2 = ctx.after.piece_at(front), ctx.after.piece_at(rear)
        if p1.color != ctx.opponent or p2.color != ctx.opponent:
            continue
        v1, v2 = ex.value(p1.piece_type), ex.value(p2.piece_type)
        # Baglanan tas baglayani alabiliyorsa baglama yoktur.
        can_take_pinner = any(
            m.from_square == front for m in ex.captures_onto(ctx.after, to_sq, ctx.opponent)
        )
        if v2 > v1 and not can_take_pinner:
            gain = ctx.forced_gain
            absolute = p2.piece_type == chess.KING
            tactical = gain >= MIN_TACTICAL_GAIN
            key = "pin" if tactical else "pin_static"
            return Motif(
                key,
                f"{at_square(ctx.piece.piece_type, to_sq)}, {at_square_acc(p1.piece_type, front)} "
                f"{sq_loc(rear)} {PIECE_DAT[p2.piece_type]} bağlıyor",
                [to_sq, front, rear], gain // 100, _severity(gain) if tactical else 0.3,
                gain, ctx.mover, ctx.opponent, {"absolute": absolute},
            )
        if v1 > v2 and v1 >= 500:
            gain = ctx.forced_gain
            if gain < MIN_TACTICAL_GAIN:
                continue
            return Motif(
                "skewer",
                f"{at_square(p1.piece_type, front)} çekilmek zorunda; arkasındaki "
                f"{at_square(p2.piece_type, rear)} düşüyor",
                [to_sq, front, rear], gain // 100, _severity(gain), gain,
                ctx.mover, ctx.opponent,
            )
    return None


@detector(35)
def detect_discovered_attack(ctx: MoveContext) -> Optional[Motif]:
    if ctx.piece is None or ctx.before.is_castling(ctx.move):
        return None
    origin = ctx.move.from_square
    for slider_type in (chess.QUEEN, chess.ROOK, chess.BISHOP):
        for slider in ctx.after.pieces(slider_type, ctx.mover):
            if slider == ctx.move.to_square:
                continue
            revealed = ctx.after.attacks(slider) & ~ctx.before.attacks(slider)
            for sq in revealed:
                target = ctx.after.piece_at(sq)
                if target is None or target.color != ctx.opponent:
                    continue
                is_king = target.piece_type == chess.KING
                if not is_king and sq not in ctx.new_threats:
                    continue
                gain = ctx.forced_gain
                if not is_king and gain < MIN_TACTICAL_GAIN:
                    continue
                if is_king and gain < MIN_TACTICAL_GAIN:
                    # Acarak sah, kazanc yoksa bilgi amacli bile degil.
                    continue
                mover_name = PIECE_GEN[ctx.piece.piece_type]
                return Motif(
                    "discovered_attack",
                    f"{sq_abl(origin)} {mover_name} çekilmesiyle "
                    f"{at_square(slider_type, slider)} {at_square_acc(target.piece_type, sq)} vuruyor",
                    [slider, sq, origin], gain // 100, _severity(gain), gain,
                    ctx.mover, ctx.opponent, {"check": is_king},
                )
    return None


@detector(40)
def detect_trapped_piece(ctx: MoveContext) -> Optional[Motif]:
    if ctx.after.is_check():
        return None
    for square, threat in ctx.new_threats.items():
        victim = ctx.after.piece_at(square)
        if victim is None or ex.value(victim.piece_type) < 300:
            continue
        # Rakibin hicbir cevabi bu tasi kurtaramiyor mu?
        saved = False
        probe = ctx.after.copy(stack=False)
        for reply in list(probe.legal_moves):
            probe.push(reply)
            location = reply.to_square if reply.from_square == square else square
            lost = ex.exchange_on(probe, location, ctx.mover)
            probe.pop()
            if lost < 200:
                saved = True
                break
        if saved:
            continue
        gain = ctx.forced_gain
        if gain < MIN_TACTICAL_GAIN:
            continue
        return Motif(
            "trapped_piece",
            f"{at_square(victim.piece_type, square)} kapana kısıldı; kurtaracak hamle yok",
            [square], gain // 100, _severity(gain), gain, ctx.mover, ctx.opponent,
        )
    return None


@detector(50)
def detect_double_attack(ctx: MoveContext) -> Optional[Motif]:
    if len(ctx.new_threats) < 2:
        return None
    gain = ctx.forced_gain
    if gain < MIN_TACTICAL_GAIN:
        return None
    parts = [at_square_acc(t.victim, t.target) for t in ctx.new_threats.values()][:3]
    return Motif(
        "double_attack",
        f"iki ayrı tehdit: {join_and(parts)} birlikte savunulamıyor",
        list(ctx.new_threats.keys())[:3], gain // 100, _severity(gain), gain,
        ctx.mover, ctx.opponent,
    )


@detector(60)
def detect_single_threat(ctx: MoveContext) -> Optional[Motif]:
    """Tek yeni tehdit ama savusturulamiyor (orn. baglanmis tasa saldiri)."""
    if len(ctx.new_threats) != 1 or ctx.is_capture:
        return None
    gain = ctx.forced_gain
    if gain < MIN_TACTICAL_GAIN:
        return None
    threat = next(iter(ctx.new_threats.values()))
    return Motif(
        "material_win",
        f"{at_square_acc(threat.victim, threat.target)} kazanan, savuşturulamayan tehdit",
        [threat.target], gain // 100, _severity(gain), gain, ctx.mover, ctx.opponent,
    )


@detector(70)
def detect_capture(ctx: MoveContext) -> Optional[Motif]:
    if not ctx.is_capture:
        return None
    gain = ctx.capture_see
    victim = ctx.before.piece_at(ctx.move.to_square)
    victim_type = victim.piece_type if victim else chess.PAWN
    if ctx.is_recapture and gain >= 0:
        return Motif("recapture",
                     f"{sq_in(ctx.move.to_square)} geri alış",
                     [ctx.move.to_square], gain // 100, 0.2, gain, ctx.mover, ctx.opponent)
    if gain < MIN_TACTICAL_GAIN:
        return None
    defended = bool(ctx.before.attackers(ctx.opponent, ctx.move.to_square))
    key = "material_win" if defended else "hanging_piece"
    detail = (
        f"{at_square_acc(victim_type, ctx.move.to_square)} kazançlı alış ({pawns(gain)})"
        if defended else
        f"{at_square(victim_type, ctx.move.to_square)} korumasızdı; bedavaya alınıyor"
    )
    return Motif(key, detail, [ctx.move.to_square], gain // 100, _severity(gain), gain,
                 ctx.mover, ctx.opponent, {"defended": defended})


@detector(80)
def detect_sacrifice(ctx: MoveContext) -> Optional[Motif]:
    """Hamleyi yapanin kendi tasini kaybedilebilir kareye koymasi (bilgi)."""
    if ctx.piece is None or ctx.piece.piece_type == chess.KING:
        return None
    loss = ctx.moved_piece_loss
    if loss < 150:
        return None
    return Motif("sacrifice",
                 f"{sq_dat(ctx.move.to_square)} giden {piece(ctx.piece.piece_type)} feda ediliyor",
                 [ctx.move.to_square], loss // 100, 0.4, -loss, ctx.mover, ctx.mover,
                 {"loss": loss})


@detector(90)
def detect_king_attack(ctx: MoveContext) -> Optional[Motif]:
    from .features import king_safety

    before = king_safety(ctx.before, ctx.opponent)
    after = king_safety(ctx.after, ctx.opponent)
    delta = before.score - after.score
    if delta < 14 or after.attacker_count < 2:
        return None
    return Motif(
        "king_attack",
        f"düşman şahın çevresindeki baskı arttı ({after.attacker_count} taş, "
        f"güvenlik {before.score:.0f} → {after.score:.0f})",
        [s for s in [after.square] if s is not None], 0, min(1.0, delta / 40.0), 0,
        ctx.mover, ctx.opponent,
    )


@detector(95)
def detect_check(ctx: MoveContext) -> Optional[Motif]:
    if not ctx.gives_check or ctx.after.is_checkmate():
        return None
    return Motif("check", "şah çekiyor", [ctx.move.to_square], 0, 0.15, 0,
                 ctx.mover, ctx.opponent)


# ---------------------------------------------------------------------------
# Toplu tespit
# ---------------------------------------------------------------------------

#: Ayni anda raporlanmasi anlamsiz motif ciftleri: soldaki varsa sagdakini at.
_SUPERSEDES = {
    "mate": {"mate_threat", "back_rank", "check", "king_attack", "fork", "material_win"},
    "fork": {"double_attack", "material_win", "check"},
    "skewer": {"double_attack", "material_win", "check"},
    "pin": {"double_attack", "material_win", "pin_static"},
    "discovered_attack": {"double_attack", "material_win", "check"},
    "trapped_piece": {"material_win", "double_attack"},
    "double_attack": {"material_win"},
    "back_rank": {"mate_threat"},
}


def describe_move(
    board_before: chess.Board,
    move: chess.Move,
    prev_move: Optional[chess.Move] = None,
) -> list[Motif]:
    """Bir hamlenin yarattigi motifler, onem sirasina gore."""
    if not board_before.is_legal(move):
        return []
    ctx = MoveContext(board_before, move, prev_move)
    found: list[Motif] = []
    for _, fn in _DETECTORS:
        try:
            motif = fn(ctx)
        except Exception:  # noqa: BLE001 - bir dedektor tum analizi dusurmesin
            motif = None
        if motif is not None:
            found.append(motif)
    keys = {m.key for m in found}
    drop: set[str] = set()
    for key in keys:
        drop |= _SUPERSEDES.get(key, set())
    found = [m for m in found if m.key not in drop]
    found.sort(key=lambda m: (-(m.gain if m.is_tactical else -1), m.spec.priority))
    return found[:4]


def missed_opportunity(
    board: chess.Board,
    best_move: chess.Move,
    played_move: chess.Move,
    prev_move: Optional[chess.Move] = None,
) -> list[Motif]:
    """Oynanmayan en iyi hamlenin kazandirdigi taktikler."""
    if best_move == played_move:
        return []
    return [m for m in describe_move(board, best_move, prev_move) if m.is_tactical]


def allowed_opportunity(
    board_after_played: chess.Board,
    opponent_best: Optional[chess.Move],
    played_move: Optional[chess.Move] = None,
    played_see: int = 0,
) -> list[Motif]:
    """Oynanan hamleden sonra rakibin kazandigi taktikler.

    Kullanicinin esit bir degis-tokusunun ardindan gelen rakip geri alisi
    "materyal verdin" diye raporlanmaz.
    """
    if opponent_best is None:
        return []
    motifs = [
        m for m in describe_move(board_after_played, opponent_best, played_move)
        if m.is_tactical
    ]
    if played_move is not None and played_see >= -50:
        motifs = [
            m for m in motifs
            if not (m.key in ("material_win", "hanging_piece")
                    and opponent_best.to_square == played_move.to_square)
        ]
    return motifs


# ---------------------------------------------------------------------------
# Geriye donuk uyumlu yardimcilar
# ---------------------------------------------------------------------------

see = ex.see


def square_exchange(board: chess.Board, square: int, attacker_color: chess.Color) -> int:
    """Karedeki tasin alinmasinin degeri, tasin sahibi perspektifinde (negatif = kayip)."""
    return -ex.exchange_on(board, square, attacker_color)

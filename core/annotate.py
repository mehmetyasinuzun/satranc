"""Hamle siniflandirma, neden analizi ve Turkce yorum uretimi.

Hamle kalitesi **kazanma olasiligi kaybi** (wp_loss) ile olculur. Yorum iki
asamada uretilir:

1. ``annotate_move`` hamlenin *nedenini* yapilandirilmis olarak cikarir
   (``cause``): kacirilan mat/taktik, izin verilen taktik, kitap tuzagi,
   konumsal gerekceler (ozellik farklari), sah guvenligi.
2. ``render_comment`` bu kayittan, **okuyanin bakis acisiyla** metin kurar:
   kendi hamlen "kacirdin", rakibinki "rakip kacirdi / sana firsat verdi",
   tarafsiz gorunumde "Beyaz ... ".

Metin uretimi tek yerde oldugu icin ifadeler iyilestikce eski oyunlar yeniden
analiz edilmeden guncellenir ve baska bir dil eklemek mumkundur.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Mapping, Optional

import chess
from .openings_tr import tr_opening

from . import config, tactics
from . import exchange as ex
from . import features as feat
from .engine import (
    MATE_THRESHOLD,
    PositionEval,
    cp_to_wp,
    format_cp,
    mate_distance,
)
from .skills import dimension_name
from .tactics import MOTIFS, Motif
from .turkish import join_and, ply_label

# ---------------------------------------------------------------------------
# Siniflar
# ---------------------------------------------------------------------------


class MoveClass(str, Enum):
    BOOK = "book"
    BRILLIANT = "brilliant"
    GREAT = "great"
    BEST = "best"
    EXCELLENT = "excellent"
    GOOD = "good"
    INACCURACY = "inaccuracy"
    MISTAKE = "mistake"
    BLUNDER = "blunder"
    FORCED = "forced"


#: Sinif -> (isaret, Turkce etiket, hata mi, renk kodu)
CLASS_META: dict[MoveClass, tuple[str, str, bool, str]] = {
    MoveClass.BOOK:       ("≡",  "Kitap hamlesi", False, "#9AA8B8"),
    MoveClass.BRILLIANT:  ("!!", "Parlak hamle", False, "#2ED3B0"),
    MoveClass.GREAT:      ("!",  "Kritik anda doğru hamle", False, "#8E9EFF"),
    MoveClass.BEST:       ("★",  "En iyi hamle", False, "#7ED67F"),
    MoveClass.EXCELLENT:  ("✓",  "Çok iyi", False, "#A9D46A"),
    MoveClass.GOOD:       ("·",  "İyi", False, "#A3ACB5"),
    MoveClass.FORCED:     ("□",  "Zorunlu hamle", False, "#8C949C"),
    MoveClass.INACCURACY: ("?!", "Küçük yanlışlık", True, "#F2C14E"),
    MoveClass.MISTAKE:    ("?",  "Hata", True, "#FF9B45"),
    MoveClass.BLUNDER:    ("??", "Ciddi hata", True, "#FF5A4F"),
}

_SEVERITY_ORDER = [
    MoveClass.EXCELLENT, MoveClass.GOOD, MoveClass.INACCURACY,
    MoveClass.MISTAKE, MoveClass.BLUNDER,
]


def _thresholds() -> dict[str, float]:
    c = config.get("classify") or {}
    return {
        "blunder": float(c.get("blunder", 20.0)),
        "mistake": float(c.get("mistake", 10.0)),
        "inaccuracy": float(c.get("inaccuracy", 5.0)),
        "good": float(c.get("good", 2.0)),
        "critical_gap": float(c.get("critical_gap", 15.0)),
        "sacrifice_see": float(c.get("sacrifice_see", -150)),
        "book_max_loss": float(c.get("book_max_loss", 8.0)),
    }


T = _thresholds()
THRESHOLD_BLUNDER = T["blunder"]
THRESHOLD_MISTAKE = T["mistake"]
THRESHOLD_INACCURACY = T["inaccuracy"]
THRESHOLD_GOOD = T["good"]
CRITICAL_GAP = T["critical_gap"]
SACRIFICE_SEE = T["sacrifice_see"]


def class_by_loss(wp_loss: float) -> MoveClass:
    if wp_loss >= THRESHOLD_BLUNDER:
        return MoveClass.BLUNDER
    if wp_loss >= THRESHOLD_MISTAKE:
        return MoveClass.MISTAKE
    if wp_loss >= THRESHOLD_INACCURACY:
        return MoveClass.INACCURACY
    if wp_loss >= THRESHOLD_GOOD:
        return MoveClass.GOOD
    return MoveClass.EXCELLENT


def _at_least(current: MoveClass, floor: MoveClass) -> MoveClass:
    if current not in _SEVERITY_ORDER:
        return floor
    return floor if _SEVERITY_ORDER.index(floor) > _SEVERITY_ORDER.index(current) else current


def move_accuracy(wp_loss: float) -> float:
    """Tek hamlenin isabet yuzdesi (Lichess egrisi)."""
    value = 103.1668 * math.exp(-0.04354 * max(0.0, wp_loss)) - 3.1669
    return max(0.0, min(100.0, value))


# ---------------------------------------------------------------------------
# Yorumlanmis hamle
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class AnnotatedMove:
    ply: int
    color: chess.Color
    san: str
    uci: str
    fen_before: str
    fen_after: str

    cp_before_white: int
    cp_after_white: int
    wp_before: float
    wp_after: float
    wp_loss: float

    move_class: MoveClass
    phase: str
    accuracy: float

    best_uci: Optional[str] = None
    best_san: Optional[str] = None
    best_line_san: list[str] = field(default_factory=list)
    best_line_uci: list[str] = field(default_factory=list)
    best_cp_white: Optional[int] = None
    second_best_gap: float = 0.0

    refutation_san: Optional[str] = None       # rakibin en iyi cevabi
    refutation_line: list[str] = field(default_factory=list)

    is_book: bool = False
    in_book: bool = False                      # kitapta var (tuzak olsa bile)
    opening_name: Optional[str] = None
    is_critical: bool = False
    is_capture: bool = False
    is_check: bool = False
    is_recapture: bool = False
    see_value: int = 0
    sacrifice_loss: int = 0

    mate_before: Optional[int] = None          # + : hamleyi yapan N'de mat ediyordu
    mate_after: Optional[int] = None           # - : hamleyi yapan N'de mat oluyor

    motifs_played: list[Motif] = field(default_factory=list)
    motifs_missed: list[Motif] = field(default_factory=list)
    motifs_allowed: list[Motif] = field(default_factory=list)

    cause: dict[str, Any] = field(default_factory=dict)
    skill_tags: list[str] = field(default_factory=list)
    comment: str = ""

    clock_ms: Optional[int] = None
    time_spent_ms: Optional[int] = None

    material_diff: int = 0
    king_safety_own: float = 100.0
    king_safety_opp: float = 100.0
    king_safety_after: float = 100.0
    attackers_on_opp_king: int = 0

    was_under_threat: bool = False
    created_threat: bool = False
    left_threat: bool = False
    multi_threat: bool = False
    analysis_depth: int = 0

    @property
    def posture(self) -> str:
        if self.created_threat and self.was_under_threat:
            return "counter"
        if self.created_threat:
            return "proactive"
        if self.was_under_threat:
            return "reactive"
        return "neutral"

    @property
    def is_error(self) -> bool:
        return CLASS_META[self.move_class][2]

    @property
    def symbol(self) -> str:
        return CLASS_META[self.move_class][0]

    @property
    def class_label(self) -> str:
        return CLASS_META[self.move_class][1]

    @property
    def label(self) -> str:
        return f"{ply_label(self.ply)}{self.san}"

    @property
    def puzzle_candidate(self) -> bool:
        if not self.best_uci:
            return False
        if self.move_class not in (MoveClass.BLUNDER, MoveClass.MISTAKE, MoveClass.INACCURACY):
            return False
        if self.move_class == MoveClass.INACCURACY and not self.mate_before:
            return False
        return bool(self.motifs_missed or self.motifs_allowed or self.mate_before
                    or (self.mate_after is not None and self.mate_after < 0))

    def to_dict(self) -> dict[str, Any]:
        return {
            "ply": self.ply,
            "color": "white" if self.color == chess.WHITE else "black",
            "san": self.san,
            "uci": self.uci,
            "label": self.label,
            "fen_before": self.fen_before,
            "fen_after": self.fen_after,
            "cp_before": self.cp_before_white,
            "cp_after": self.cp_after_white,
            "eval_before": format_cp(self.cp_before_white),
            "eval_after": format_cp(self.cp_after_white),
            "wp_before": round(self.wp_before, 2),
            "wp_after": round(self.wp_after, 2),
            "wp_loss": round(self.wp_loss, 2),
            "class": self.move_class.value,
            "class_label": self.class_label,
            "symbol": self.symbol,
            "is_error": self.is_error,
            "phase": self.phase,
            "accuracy": round(self.accuracy, 1),
            "best_uci": self.best_uci,
            "best_san": self.best_san,
            "best_line": self.best_line_san,
            "best_line_uci": self.best_line_uci,
            "best_cp_white": self.best_cp_white,
            "second_best_gap": round(self.second_best_gap, 1),
            "refutation_san": self.refutation_san,
            "refutation_line": self.refutation_line,
            "is_book": self.is_book,
            "in_book": self.in_book,
            "opening_name": self.opening_name,
            "is_critical": self.is_critical,
            "is_recapture": self.is_recapture,
            "see": self.see_value,
            "sacrifice_loss": self.sacrifice_loss,
            "mate_before": self.mate_before,
            "mate_after": self.mate_after,
            "motifs_missed": [m.to_dict() for m in self.motifs_missed],
            "motifs_allowed": [m.to_dict() for m in self.motifs_allowed],
            "motifs_played": [m.to_dict() for m in self.motifs_played],
            "cause": self.cause,
            "skills": self.skill_tags,
            "skill_names": [dimension_name(s) for s in self.skill_tags],
            "comment": self.comment,
            "clock_ms": self.clock_ms,
            "time_spent_ms": self.time_spent_ms,
            "puzzle_candidate": self.puzzle_candidate,
            "posture": self.posture,
            "was_under_threat": self.was_under_threat,
            "created_threat": self.created_threat,
            "left_threat": self.left_threat,
            "multi_threat": self.multi_threat,
            "depth": self.analysis_depth,
        }


# ---------------------------------------------------------------------------
# Konumsal gerekceler (ozellik farklari)
# ---------------------------------------------------------------------------


def positional_reasons(
    board_after_played: chess.Board,
    board_after_best: Optional[chess.Board],
    color: chess.Color,
    phase: str,
    ply: int,
    moved_piece: Optional[chess.PieceType],
) -> list[dict[str, Any]]:
    """Oynanan hamle ile en iyi hamle sonrasini yapisal olarak karsilastirir.

    Donen her gerekce ``{code, text, weight}`` sozlugudur; en agirlikli ikisi
    yoruma girer. Hepsi gercek ozellik farklarindan gelir.
    """
    if board_after_best is None:
        return []
    fa = feat.extract(board_after_played, ply=ply)
    fb = feat.extract(board_after_best, ply=ply)
    own, opp = ("white", "black") if color == chess.WHITE else ("black", "white")
    pa = getattr(fa, f"pawns_{own}")
    pb = getattr(fb, f"pawns_{own}")
    oa = getattr(fa, f"pawns_{opp}")
    ob = getattr(fb, f"pawns_{opp}")
    out: list[dict[str, Any]] = []

    def add(code: str, text: str, weight: float) -> None:
        out.append({"code": code, "text": text, "weight": weight})

    new_iso = [s for s in pa.isolated if s not in pb.isolated]
    if len(pa.isolated) > len(pb.isolated) and new_iso:
        add("isolated", f"{chess.square_name(new_iso[0])} piyonu izole kaldı", 3.0)
    new_dbl = [s for s in pa.doubled if s not in pb.doubled]
    if len(pa.doubled) > len(pb.doubled) and new_dbl:
        add("doubled", f"{chess.square_name(new_dbl[0])} hattında ikili piyon oluştu", 2.5)
    new_back = [s for s in pa.backward if s not in pb.backward]
    if len(pa.backward) > len(pb.backward) and new_back:
        add("backward", f"{chess.square_name(new_back[0])} geri piyon oldu", 2.5)
    if len(oa.passed) > len(ob.passed):
        extra = [s for s in oa.passed if s not in ob.passed]
        where = f" ({chess.square_name(extra[0])})" if extra else ""
        add("passed_conceded", f"düşmana geçer piyon verdi{where}", 4.0)
    if len(pa.passed) < len(pb.passed):
        add("passed_lost", "kendi geçer piyon şansını kaçırdı", 3.0)

    ka = getattr(fa, f"king_{own}")
    kb = getattr(fb, f"king_{own}")
    if phase != "endgame" and kb.score - ka.score >= 12:
        reason = "şahın önündeki piyon kalkanı zayıfladı" if ka.pawn_shield < kb.pawn_shield \
            else "şah bölgesi düşman taşlara açıldı"
        add("king", f"{reason} (güvenlik {kb.score:.0f} yerine {ka.score:.0f})", 4.5)

    if getattr(fb, f"bishop_pair_{own}") and not getattr(fa, f"bishop_pair_{own}"):
        add("bishop_pair", "fil çifti elden çıktı", 2.0)

    if phase == "opening":
        dev_a, dev_b = getattr(fa, f"developed_{own}"), getattr(fb, f"developed_{own}")
        if dev_b > dev_a:
            add("development", "taş gelişimi geride kaldı", 3.0)
        if moved_piece == chess.QUEEN and ply < 16:
            add("early_queen", "vezir erken oyuna girdi; düşman tempo kazanıyor", 2.5)
        before_rights = board_after_best.has_castling_rights(color)
        if before_rights and not board_after_played.has_castling_rights(color) \
                and not getattr(fa, f"king_{own}").castled:
            add("castling", "rok hakkı kaybedildi", 3.5)

    mob_a, mob_b = getattr(fa, f"mobility_{own}"), getattr(fb, f"mobility_{own}")
    if mob_b - mob_a >= 8:
        add("mobility", "taşların hareket alanı daraldı", 1.5)
    if getattr(fb, f"space_{own}") - getattr(fa, f"space_{own}") >= 4:
        add("space", "alan kaybedildi", 1.2)
    if getattr(fb, f"center_{own}") - getattr(fa, f"center_{own}") >= 2:
        add("center", "merkez kontrolü azaldı", 1.5)
    out_a = getattr(fa, f"outposts_{opp}")
    out_b = getattr(fb, f"outposts_{opp}")
    new_out = [s for s in out_a if s not in out_b]
    if new_out:
        add("outpost", f"düşman ata {chess.square_name(new_out[0])}'de ileri karakol verdi", 2.5)
    if getattr(fb, f"rooks_open_{own}") > getattr(fa, f"rooks_open_{own}"):
        add("open_file", "açık hat düşmana bırakıldı", 1.8)

    if phase == "endgame":
        ksq_a = board_after_played.king(color)
        ksq_b = board_after_best.king(color)
        if ksq_a is not None and ksq_b is not None:
            centre = lambda sq: max(abs(chess.square_file(sq) - 3.5), abs(chess.square_rank(sq) - 3.5))
            if centre(ksq_a) - centre(ksq_b) >= 1.0:
                add("king_passive", "finalde şah pasif kaldı; merkeze yaklaşmalıydı", 2.5)

    out.sort(key=lambda r: -r["weight"])
    return out[:3]


# ---------------------------------------------------------------------------
# Beceri etiketleme
# ---------------------------------------------------------------------------


def assign_skills(move: AnnotatedMove, book_exit_ply: int = 0) -> list[str]:
    """Hamlenin beceri boyutlarina yazilmasi.

    Bir hata, *nedeni* hangi beceriye isaret ediyorsa oraya yazilir:
    kacirilan taktik -> taktik gorus; izin verilen taktik -> taktik dikkat;
    taktik yoksa -> konumsal (acilis/final fazinda ilgili boyut).
    """
    tags: list[str] = []
    cp_pov = move.cp_before_white if move.color == chess.WHITE else -move.cp_before_white
    kind = move.cause.get("kind")

    def add(tag: str) -> None:
        if tag not in tags:
            tags.append(tag)

    if move.is_error:
        tactical = False
        if kind in ("mate_missed", "missed", "both"):
            add("tactics_offense")
            tactical = True
        if kind in ("mate_allowed", "allowed", "both"):
            add("tactics_defense")
            tactical = True
        if move.sacrifice_loss >= 150 and (move.is_check or move.created_threat):
            add("initiative")       # karsiligi olmayan bilincli feda
            tactical = True
        if not tactical:
            if move.phase == "opening" or (book_exit_ply and move.ply < book_exit_ply + 8):
                add("opening")
            elif move.phase == "endgame":
                add("endgame")
            else:
                add("positional")
        elif move.phase == "endgame":
            add("endgame")
        if cp_pov >= 200:
            add("conversion")
        elif cp_pov <= -150:
            add("defense")
        if move.attackers_on_opp_king >= 2 and move.wp_loss >= THRESHOLD_MISTAKE \
                and move.phase != "endgame":
            add("attack")
    else:
        if move.is_book:
            add("opening")
        if move.move_class in (MoveClass.BRILLIANT, MoveClass.GREAT):
            if any(m.is_tactical for m in move.motifs_played):
                add("tactics_offense")
            if move.move_class == MoveClass.BRILLIANT:
                add("initiative")
        if move.phase == "endgame":
            add("endgame")
        if cp_pov >= 200:
            add("conversion")
        elif cp_pov <= -150:
            add("defense")
    return tags


# ---------------------------------------------------------------------------
# Yorum uretimi (bakis acisina gore)
# ---------------------------------------------------------------------------

_COLOR_TR = {"white": "Beyaz", "black": "Siyah"}
_COLOR_DAT = {"white": "Beyaza", "black": "Siyaha"}
_COLOR_GEN = {"white": "Beyazın", "black": "Siyahın"}


def _get(move: Any, key: str, default: Any = None) -> Any:
    if isinstance(move, Mapping):
        return move.get(key, default)
    value = getattr(move, key, default)
    return value


def _motif_dict(m: Any) -> dict[str, Any]:
    return m.to_dict() if isinstance(m, Motif) else dict(m)


def render_comment(move: Any, viewer: str = "self") -> str:
    """Hamle yorumunu okuyanin bakis acisiyla kurar.

    ``viewer``: ``self`` (hamleyi yapan okuyor), ``other`` (rakibi okuyor) veya
    ``neutral`` (taraflar renkle anilir).
    """
    cls_key = _get(move, "class") or (_get(move, "move_class").value
                                      if _get(move, "move_class") else "good")
    try:
        cls = MoveClass(cls_key)
    except ValueError:
        cls = MoveClass.GOOD
    symbol, label, is_error, _ = CLASS_META[cls]
    color = _get(move, "color")
    if isinstance(color, bool):
        color = "white" if color else "black"
    ply = int(_get(move, "ply") or 1)
    cause = _get(move, "cause") or {}
    best_san = _get(move, "best_san")
    best_line = list(_get(move, "best_line") or _get(move, "best_line_san") or [])
    refutation = _get(move, "refutation_san")
    ref_line = list(_get(move, "refutation_line") or [])
    cp_before = _get(move, "cp_before")
    if cp_before is None:
        cp_before = _get(move, "cp_before_white", 0)
    cp_after = _get(move, "cp_after")
    if cp_after is None:
        cp_after = _get(move, "cp_after_white", 0)
    wp_before = float(_get(move, "wp_before") or 0)
    wp_after = float(_get(move, "wp_after") or 0)
    best_cp = _get(move, "best_cp_white")

    who = _COLOR_TR.get(color, "")
    other = _COLOR_TR.get("black" if color == "white" else "white", "")

    def p(self_text: str, other_text: str, neutral_text: str) -> str:
        return {"self": self_text, "other": other_text}.get(viewer, neutral_text)

    parts: list[str] = [f"{symbol} {label}."]

    if is_error:
        chance = p("kazanma şansın", "düşmanın kazanma şansı", f"{_COLOR_GEN.get(color, '')} kazanma şansı")
        parts.append(
            f"Değerlendirme {format_cp(cp_before)} → {format_cp(cp_after)} "
            f"({chance} %{wp_before:.0f} → %{wp_after:.0f})."
        )

    kind = cause.get("kind")
    missed = [_motif_dict(m) for m in (cause.get("missed") or [])]
    allowed = [_motif_dict(m) for m in (cause.get("allowed") or [])]
    best_label = f"{ply_label(ply)}{best_san}" if best_san else ""
    ref_label = f"{ply_label(ply + 1)}{refutation}" if refutation else ""

    if kind == "book_trap" or cause.get("book_trap"):
        parts.append(
            f"Bu hat kitapta var ({cause.get('opening')}) ama motor kabul etmiyor — "
            f"bilinen bir tuzak ya da çürütülmüş bir varyant."
        )
    if kind == "mate_missed" or cause.get("mate_missed"):
        n = cause.get("mate_in") or 1
        parts.append(p(
            f"Mat vardı: {best_label} ile {n} hamlede mat.",
            f"Düşman {best_label} ile {n} hamlede matı kaçırdı.",
            f"{who} {best_label} ile {n} hamlede matı kaçırdı.",
        ))
    if kind == "mate_allowed" or cause.get("mate_allowed"):
        n = cause.get("mate_against") or 1
        line = " ".join(ref_line[:6])
        parts.append(p(
            f"Bu hamle {n} hamlede mata izin veriyor: {line}.",
            f"Bu hamle sana {n} hamlede mat fırsatı verdi: {line}.",
            f"{other} {n} hamlede mat ediyor: {line}.",
        ))
    if kind in ("missed", "both") and missed:
        m = missed[0]
        parts.append(p(
            f"{m['label'].capitalize()} fırsatını kaçırdın: {best_label} — {m['detail']}.",
            f"Düşman {best_label} ile {m['label']} fırsatını kaçırdı ({m['detail']}).",
            f"{who} {best_label} ile {m['label']} fırsatını kaçırdı ({m['detail']}).",
        ))
    if kind in ("allowed", "both") and allowed:
        m = allowed[0]
        parts.append(p(
            f"Düşmana {m['label']} veriyor: {ref_label} — {m['detail']}.",
            f"Sana {m['label']} fırsatı verdi: {ref_label} — {m['detail']}.",
            f"{_COLOR_DAT.get('black' if color == 'white' else 'white', '')} "
            f"{m['label']} veriyor: {ref_label} — {m['detail']}.",
        ))
    if kind == "positional":
        reasons = [r["text"] for r in (cause.get("reasons") or [])][:2]
        if reasons:
            parts.append(f"Taktik bir kayıp yok; pozisyonel olarak {join_and(reasons)}.")
        else:
            parts.append("Tek bir taktik motife indirgenemiyor; motorun gösterdiği plan belirgin biçimde daha güçlü."
                         if is_error and cls == MoveClass.BLUNDER else
                         "Taktik bir kayıp yok; motorun önerdiği plan daha güçlü.")

    if is_error and best_san:
        line = ""
        if len(best_line) > 1:
            # ilk hamle zaten best_label'da; parantezde yalnizca devami
            line = " (ardından " + " ".join(best_line[1:5]) + ")"
        tail = f" — {format_cp(best_cp)}" if best_cp is not None else ""
        parts.append(p(
            f"Bunun yerine {best_label}{line} daha iyiydi{tail}.",
            f"Düşman için {best_label}{line} daha iyiydi{tail}.",
            f"{best_label}{line} daha iyiydi{tail}.",
        ))
    elif cls == MoveClass.BRILLIANT:
        line = " ".join(best_line[:5])
        parts.append(p(
            f"Materyal feda ederek en iyi devamı buldun: {line}.",
            f"Düşman materyal feda ederek en iyi devamı buldu: {line}.",
            f"{who} feda ederek en iyi devamı buldu: {line}.",
        ))
    elif cls == MoveClass.GREAT:
        gap = float(_get(move, "second_best_gap") or cause.get("gap") or 0)
        parts.append(f"Kritik an: ikinci en iyi hamle kazanma şansında %{gap:.0f} geride kalıyordu.")
    elif cls == MoveClass.BOOK and _get(move, "opening_name"):
        parts.append(f"Teori: {tr_opening(_get(move, 'opening_name'))}.")

    if not is_error and cls != MoveClass.BOOK:
        played = [_motif_dict(m) for m in (cause.get("played") or [])]
        shown = [m for m in played if m.get("tactical") or m.get("key") in ("mate", "back_rank", "mate_threat")]
        if shown:
            m = shown[0]
            if m.get("key") == "mate":
                parts.append("Mat.")
            else:
                parts.append(f"{m['label'].capitalize()}: {m['detail']}.")

    if is_error and viewer == "self":
        names = [dimension_name(t) for t in (_get(move, "skills") or _get(move, "skill_tags") or [])][:3]
        if names:
            parts.append(f"→ Konu: {', '.join(names)}.")
    return " ".join(parts)


# Geriye donuk uyumluluk
def build_comment(move: AnnotatedMove) -> str:
    return render_comment(move.to_dict(), viewer="neutral")


# ---------------------------------------------------------------------------
# Ana yorumlama fonksiyonu
# ---------------------------------------------------------------------------


def _real_sacrifice(board: chess.Board, evaluation: PositionEval, color: chess.Color,
                    plies: int = 4) -> bool:
    """Motorun varyanti boyunca materyal gercekten verilmis mi kaliyor?

    Varyant mata gidiyorsa feda gercektir. Aksi halde ``plies`` yarim hamle
    sonra hamleyi yapan hala >= 1.5 piyon gerideyse feda sayilir; materyali
    hemen geri alan "sahte feda"lar ve desperadolar elenir.
    """
    line = evaluation.best
    if line is None or not line.pv:
        return False
    def balance(b: chess.Board) -> int:
        return feat.material(b, color) - feat.material(b, not color)
    start = balance(board)
    probe = board.copy(stack=False)
    for index, move in enumerate(line.pv[: max(plies, 1) + 2]):
        if not probe.is_legal(move):
            break
        probe.push(move)
        if probe.is_checkmate():
            return True
        if index + 1 >= plies and not probe.is_check():
            break
    return balance(probe) - start <= -150


def _mate_for(cp_white: int, color: chess.Color) -> Optional[int]:
    """Renk perspektifinde mat mesafesi: +N mat ediyor, -N mat oluyor."""
    cp = cp_white if color == chess.WHITE else -cp_white
    if abs(cp) < MATE_THRESHOLD:
        return None
    distance = mate_distance(cp) or 1
    return distance if cp > 0 else -distance


def annotate_move(
    board_before: chess.Board,
    move: chess.Move,
    eval_before: PositionEval,
    eval_after: PositionEval,
    ply: int,
    phase: str,
    *,
    is_book: bool = False,
    opening_name: Optional[str] = None,
    features_before: Optional[feat.PositionFeatures] = None,
    clock_ms: Optional[int] = None,
    time_spent_ms: Optional[int] = None,
    detect_motifs: bool = True,
    prev_move: Optional[chess.Move] = None,
    book_exit_ply: int = 0,
) -> AnnotatedMove:
    """Tek bir hamleyi yorumlar."""
    color = board_before.turn
    san = board_before.san(move)
    board_after = board_before.copy(stack=False)
    board_after.push(move)

    def pov(cp_white: int) -> float:
        return cp_white if color == chess.WHITE else -cp_white

    best_move = eval_before.best_move
    is_best = best_move is not None and best_move == move
    best_cp = eval_before.cp_white
    wp_best = cp_to_wp(pov(best_cp))

    # -- kayip: ayni aramadan (multipv) mumkunse, degilse ardisik pozisyondan
    same_line = eval_before.line_for(move)
    if is_best:
        cp_after_white = best_cp if not board_after.is_game_over() else eval_after.cp_white
        wp_after = wp_best
    elif same_line is not None and same_line.depth >= eval_after.depth - 2:
        cp_after_white = same_line.cp_white
        wp_after = cp_to_wp(pov(same_line.cp_white))
    else:
        cp_after_white = eval_after.cp_white
        wp_after = cp_to_wp(pov(eval_after.cp_white))
    if board_after.is_checkmate():
        cp_after_white = eval_after.cp_white
        wp_after = 100.0
    wp_loss = max(0.0, wp_best - wp_after)


    mate_before = _mate_for(best_cp, color)
    mate_after_val = _mate_for(cp_after_white, color)

    gap = eval_before.gap()
    ctx = tactics.MoveContext(board_before, move, prev_move)
    is_recapture = ctx.is_recapture
    obvious = (
        is_recapture
        or (board_before.is_check() and board_before.legal_moves.count() <= 2)
        or wp_best > 90.0 or wp_best < 10.0
    )
    is_critical = gap >= CRITICAL_GAP and not obvious

    see_value = ctx.capture_see if ctx.is_capture else -ctx.moved_piece_loss
    sacrifice_loss = ctx.moved_piece_loss
    # Desperado: tas zaten kaybedilecek durumdaydi, "feda" sayilmaz.
    already_lost = ex.exchange_on(board_before, move.from_square, not color) >= 150
    is_brilliant = (
        is_best and sacrifice_loss >= abs(SACRIFICE_SEE) and not already_lost
        and (15.0 <= wp_best <= 97.0 or (mate_before is not None and mate_before >= 2))
        and wp_after >= 45.0
        and _real_sacrifice(board_before, eval_before, color)
    )

    legal_count = board_before.legal_moves.count()
    in_book = is_book
    book_trap = in_book and wp_loss >= T["book_max_loss"]

    # -- sinif ------------------------------------------------------------
    if legal_count <= 1:
        move_class = MoveClass.FORCED
    elif in_book and not book_trap and not board_after.is_checkmate():
        move_class = MoveClass.BOOK
    elif is_best or wp_loss < 0.5:
        if is_brilliant:
            move_class = MoveClass.BRILLIANT
        elif is_critical and is_best:
            move_class = MoveClass.GREAT
        else:
            move_class = MoveClass.BEST if is_best else MoveClass.EXCELLENT
    else:
        move_class = class_by_loss(wp_loss)

    mate_missed = bool(mate_before and mate_before > 0
                       and not (mate_after_val and mate_after_val > 0))
    mate_allowed = bool(mate_after_val and mate_after_val < 0
                        and not (mate_before and mate_before < 0))
    if mate_missed and move_class not in (MoveClass.FORCED,):
        after_pov = pov(cp_after_white)
        floor = (MoveClass.INACCURACY if after_pov > 999 else
                 MoveClass.MISTAKE if after_pov > 700 else MoveClass.BLUNDER)
        move_class = _at_least(move_class if move_class in _SEVERITY_ORDER else MoveClass.EXCELLENT, floor)
    if mate_allowed and move_class not in (MoveClass.FORCED,):
        floor = MoveClass.BLUNDER if pov(best_cp) > -300 else MoveClass.MISTAKE
        move_class = _at_least(move_class if move_class in _SEVERITY_ORDER else MoveClass.EXCELLENT, floor)

    annotated = AnnotatedMove(
        ply=ply, color=color, san=san, uci=move.uci(),
        fen_before=board_before.fen(), fen_after=board_after.fen(),
        cp_before_white=best_cp, cp_after_white=cp_after_white,
        wp_before=wp_best, wp_after=wp_after, wp_loss=wp_loss,
        move_class=move_class, phase=phase, accuracy=move_accuracy(wp_loss),
        best_uci=best_move.uci() if best_move else None,
        best_san=board_before.san(best_move) if best_move else None,
        best_line_san=eval_before.best.pv_san(board_before, 6) if eval_before.best else [],
        best_line_uci=eval_before.best.pv_uci(8) if eval_before.best else [],
        best_cp_white=best_cp if eval_before.lines else None,
        second_best_gap=gap,
        is_book=move_class == MoveClass.BOOK,
        in_book=in_book,
        opening_name=opening_name,
        is_critical=is_critical,
        is_capture=ctx.is_capture,
        is_check=board_after.is_check(),
        is_recapture=is_recapture,
        see_value=see_value,
        sacrifice_loss=sacrifice_loss,
        mate_before=mate_before,
        mate_after=mate_after_val,
        clock_ms=clock_ms,
        time_spent_ms=time_spent_ms,
        analysis_depth=eval_before.depth,
    )
    if eval_after.best is not None and not board_after.is_game_over():
        annotated.refutation_san = (
            board_after.san(eval_after.best_move) if eval_after.best_move else None
        )
        annotated.refutation_line = eval_after.best.pv_san(board_after, 6)

    # -- motifler ve neden --------------------------------------------------
    cause: dict[str, Any] = {}
    if detect_motifs:
        annotated.motifs_played = tactics.describe_move(board_before, move, prev_move)
        if annotated.is_error:
            if best_move is not None and best_move != move:
                annotated.motifs_missed = tactics.missed_opportunity(
                    board_before, best_move, move, prev_move
                )
            annotated.motifs_allowed = tactics.allowed_opportunity(
                board_after, eval_after.best_move, played_move=move,
                played_see=see_value,
            )
    if annotated.is_error:
        miss_gain = max((m.gain for m in annotated.motifs_missed), default=0)
        allow_gain = max((m.gain for m in annotated.motifs_allowed), default=0)
        if mate_missed:
            cause["kind"] = "mate_missed"
        elif mate_allowed:
            cause["kind"] = "mate_allowed"
        elif annotated.motifs_missed and annotated.motifs_allowed:
            cause["kind"] = "both"
            if miss_gain >= allow_gain * 2:
                cause["kind"] = "missed"
            elif allow_gain >= miss_gain * 2:
                cause["kind"] = "allowed"
        elif annotated.motifs_missed:
            cause["kind"] = "missed"
        elif annotated.motifs_allowed:
            cause["kind"] = "allowed"
        else:
            cause["kind"] = "positional"
            best_board = None
            if best_move is not None:
                best_board = board_before.copy(stack=False)
                best_board.push(best_move)
            piece = board_before.piece_at(move.from_square)
            cause["reasons"] = positional_reasons(
                board_after, best_board, color, phase, ply,
                piece.piece_type if piece else None,
            )
        if book_trap:
            cause["book_trap"] = True
            cause["opening"] = opening_name
            if cause["kind"] == "positional" and not cause.get("reasons"):
                cause["kind"] = "book_trap"
        if mate_missed:
            cause["mate_missed"] = True
            cause["mate_in"] = mate_before
        if mate_allowed:
            cause["mate_allowed"] = True
            cause["mate_against"] = abs(mate_after_val or 0)
        cause["missed"] = [m.to_dict() for m in annotated.motifs_missed[:2]]
        cause["allowed"] = [m.to_dict() for m in annotated.motifs_allowed[:2]]
    else:
        cause["kind"] = "none"
        cause["played"] = [m.to_dict() for m in annotated.motifs_played[:2]]
        if move_class == MoveClass.GREAT:
            cause["gap"] = round(gap, 1)
    annotated.cause = cause

    # -- pozisyon ozetleri ---------------------------------------------------
    fb = features_before or feat.extract(board_before, ply=ply - 1)
    own_king = fb.king_white if color == chess.WHITE else fb.king_black
    opp_king = fb.king_black if color == chess.WHITE else fb.king_white
    annotated.material_diff = fb.material_diff if color == chess.WHITE else -fb.material_diff
    annotated.king_safety_own = own_king.score
    annotated.king_safety_opp = opp_king.score
    annotated.attackers_on_opp_king = opp_king.attacker_count
    annotated.king_safety_after = feat.king_safety(board_after, color).score

    # -- durus (proaktif / reaktif) ----------------------------------------
    own_threatened = [h for h in fb_hanging(fb, color) if h.gain >= 250]
    annotated.was_under_threat = board_before.is_check() or bool(own_threatened)
    annotated.multi_threat = len(own_threatened) >= 2 or (
        board_before.is_check() and bool(own_threatened)
    )
    annotated.left_threat = any(
        h.gain >= 250 for h in feat.hanging_pieces(board_after, color)
    )
    annotated.created_threat = board_after.is_check() or bool(ctx.new_threats) or any(
        m.is_tactical for m in annotated.motifs_played
    )

    annotated.skill_tags = assign_skills(annotated, book_exit_ply)
    annotated.comment = render_comment(annotated.to_dict(), viewer="neutral")
    return annotated


def fb_hanging(features_before: feat.PositionFeatures, color: chess.Color) -> list[feat.HangingPiece]:
    return features_before.hanging_white if color == chess.WHITE else features_before.hanging_black

"""Insana benzer guc modeli: belirli bir cevrimici derecedeki insan gibi hata yapan rakip.

Stockfish'in ``UCI_Elo`` ve ``Skill Level`` ayarlari motor derecelendirme
listelerine gore ayarlidir; insan cevrimici derecesiyle ayni olcek degildir ve
dusuk seviyelerde insanin yaptigi hatalari (tas birakmak, mat tehdidini gormemek)
yapmaz. Bu modul bunun yerine:

1. Pozisyondaki **tum yasal hamleleri** dugum sinirli tek bir aramayla puanlar
   (``MultiPV`` = yasal hamle sayisi). Dugum siniri sabit oldugu icin yerel motor
   ve tarayicinin WASM motoru ayni degerleri bulur; yalnizca sure farklidir.
2. Iki mod vardir. Cogu hamlede **dikkatli** mod: ``agirlik = makullik x
   exp(-kayip_cp / T)`` (kucuk ``T``: kucuk hatalar). Seviyenin ``lapse``
   olasiligiyla **gozden kacirma** modu: yalnizca en az ``OVERSIGHT_MIN`` cp
   kaybettiren hamleler arasindan, dogal gorunenler one cikarak ve kayip buyudukce
   azalan agirlikla secilir (cogu tas birakmak boyunda, felaket daha seyrek). Insan
   da cogunlukla makul oynar ve ara sira bir seyi gozden kacirir. Onceki surumde
   dalginlik modu "degeri az gozeten" bir sicaklikti; makul hamlelerin cogu iyi
   oldugu icin buyuk hata orani hedefin %51-89'unda kaliyordu. ``lapse`` hedef
   buyuk hata oranina, ``T`` hedef ACPL'ye kalibrasyonla oturtulur.
   Makullik insanin dikkate aldigi hamleleri one alir: alislar, geri alislar, sah,
   rok; amacsiz kenar piyonu itmek ve oyun ortasinda nedensiz sah yurumek geride
   kalir. Boylece hatalar da insan hatasi olur: dogal gorunen bir gelisim hamlesi
   tas birakir, rastgele bir piyon itilmez.
3. Konuma gore ayarlar: tek iyi hamle varken (ikinci en iyi en az 2 piyon kotu)
   seviyenin "tek hamleyi bulma" orani uygulanir; aday sayisi arttikca hata artar;
   sure baskisi sicakligi yukseltir.
4. Secim ``seed`` ile belirlenir (oyun kimligi + ply): ayni girdi ayni hamleyi verir.

Hedefler (insan, Lichess hizli 10+0), seviyelere dogrusal aradegerlenir:

========  ======  ==================  ==================  ===============
Derece    ACPL    Buyuk hata /100     Hata /100           Tek hamleyi
                  (>=150 cp)          (70-150 cp)         bulma orani
========  ======  ==================  ==================  ===============
600       107.7   38.7                16.4                %48
1000      79.4    23.3                16.0                %64
1500      60.6    13.7                14.3                %75
2000      46.4    8.2                 11.8                %82
2500      30.4    4.2                 7.2                 %90
========  ======  ==================  ==================  ===============

Kaynak: ChessStats, "Lichess Rating Guide", hizli 10+0 tablosu
(https://chessstats.gg/stats/lichess-rating-guide, 2026'da erisildi). Oranlar
"canli hamle" (oyun henuz belli olmamisken oynanan hamle) basina 100 hamlede;
esikler buyuk hata >= 150 cp, hata >= 70 cp. Sayfa motor, derinlik ve orneklem
boyutunu belirtmiyor.

Bagimsiz capraz kontrol (yalniz ACPL): lwsed, "What Is a Good Centipawn Loss?
Accuracy & Blunders by Rating" (https://lwsed.com/blog/chess-accuracy-blunders-centipawn-loss-explained/),
450 Lichess oyuncusunun hizli oyunlarinin medyanlari: 400-799 ~100, 800-1199 ~78,
1200-1599 ~58, 1600-1999 ~49, 2000-2399 ~40. Iki kaynak ACPL'de birbirini tutuyor.

Konuma bagli hata icin nitel kaynak: McIlroy-Young ve ark., "Aligning Superhuman AI
with Human Behavior: Chess as a Model System", KDD 2020 (arXiv 2006.01855), Bolum
4.4 / Sekil 7: en iyi ile ikinci en iyi hamle arasindaki fark buyudukce insan
hamlesi daha ongorulebilir (tek iyi hamle varken insan onu daha sik bulur).
Ayni calisma buyuk hatayi kazanma olasiliginda >= 10 puanlik dusus olarak tanimlar.

Kaynaksiz model varsayimlari (acikca isaretli): makullik katsayilari, aday
sayisinin etkisi (``_complexity``) ve sure baskisinin etkisi (``PRESSURE_GAIN``).
Bunlar olculen dagilimi hedefe oturtmak icin kalibrasyonla birlikte secildi.
"""

from __future__ import annotations

import hashlib
import math
import random
import statistics
from dataclasses import dataclass
from typing import Any, Callable, Iterable, Sequence

import chess
import chess.engine

# ---------------------------------------------------------------------------
# Hedefler
# ---------------------------------------------------------------------------

#: Insan hedefleri: derece -> (ACPL, buyuk hata/100, hata/100, tek hamleyi bulma).
#: Kaynak modul belgesinde (ChessStats, Lichess hizli 10+0).
HUMAN_TARGETS: dict[int, tuple[float, float, float, float]] = {
    600: (107.7, 38.7, 16.4, 0.48),
    1000: (79.4, 23.3, 16.0, 0.64),
    1500: (60.6, 13.7, 14.3, 0.75),
    2000: (46.4, 8.2, 11.8, 0.82),
    2500: (30.4, 4.2, 7.2, 0.90),
}

#: lwsed medyan ACPL (capraz kontrol): bant ortasi -> ACPL.
CROSS_CHECK_ACPL: dict[int, float] = {600: 100.0, 1000: 78.0, 1400: 58.0, 1800: 49.0, 2200: 40.0}

#: Esikler (ChessStats ile ayni): buyuk hata >= 150 cp, hata >= 70 cp.
BLUNDER_CP = 150
MISTAKE_CP = 70
#: "Canli hamle": hamleyi yapan acisindan degerlendirme bu araliktayken oynanan hamle.
LIVE_CP = 400
#: Tek hamle: ikinci en iyi hamle en iyiden en az bu kadar kotu.
ONLY_MOVE_GAP = 200


def target(elo: float) -> dict[str, float]:
    """Dereceye aradegerlenmis insan hedefi."""
    keys = sorted(HUMAN_TARGETS)
    elo = max(keys[0], min(keys[-1], float(elo)))
    for lo, hi in zip(keys, keys[1:]):
        if lo <= elo <= hi:
            t = (elo - lo) / (hi - lo)
            a, b = HUMAN_TARGETS[lo], HUMAN_TARGETS[hi]
            vals = [x + (y - x) * t for x, y in zip(a, b)]
            break
    return {"acpl": round(vals[0], 1), "blunders": round(vals[1], 1),
            "mistakes": round(vals[2], 1), "only_move": round(vals[3], 3)}


# ---------------------------------------------------------------------------
# Seviyeler
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class HumanLevel:
    """Bir insan derece seviyesi; ``temperature`` ve ``lapse`` kalibrasyonla bulundu."""

    elo: int
    label: str
    temperature: float      # dikkatli moddaki sicaklik (cp); kucuk hatalarin boyu
    lapse: float            # dalginlik olasiligi; buyuk hatalarin sikligi
    nodes: int              # tum hamleleri puanlayan aramanin dugum siniri

    @property
    def only_move(self) -> float:
        return target(self.elo)["only_move"]


#: Seviyeler (P25 kalibrasyonu). Gozden kacirma modunda 5 tur olcum (12'ser oyun,
#: derinlik 10 puanlama), sonra duzgun egriler: ``lapse = 0.44 x 0.1023**((elo-600)/1800)``
#: (600'de 0.44, 2400'de 0.045; olculen turlarin onerdigi degerlerle ortusur) ve
#: ``temperature`` 12 -> 18.2 cp dogrusal (2200); 2400 dogrulamada ACPL %18 yuksek cikti, 16 cp. Ust seviyede kayip cogunlukla kucuk hatalardan
#: geldigi icin sicaklik dereceyle artar; buyuk hatayi ``lapse`` belirler.
#:
#: Odunlesim (ekip liderinin karari): 600-1400'de buyuk hata orani onceliklidir, cunku
#: acemiyi acemi yapan tas birakmasidir. Buyuk hata orani hedefteyken bu seviyelerde
#: ACPL hedefin %25'ine kadar ustune cikabilir (gozden kacirmalarin boyu kaynaktakinden
#: biraz buyuk; kaynak motor/derinlik belirtmedigi icin olcekler tam ortusmuyor olabilir).
#: 1600-2400'de ACPL hedefin %15'i icinde tutulur.
#: Dugum siniri ust seviyelerde degerlendirme gurultusu hatayi sismesin diye artar.
LEVELS: tuple[HumanLevel, ...] = (
    HumanLevel(600, "yeni başlayan", 12.0, 0.44, 20_000),
    HumanLevel(800, "acemi", 12.8, 0.342, 20_000),
    HumanLevel(1000, "temel", 13.6, 0.265, 20_000),
    HumanLevel(1200, "gelişen", 14.3, 0.206, 30_000),
    HumanLevel(1400, "orta", 15.1, 0.16, 30_000),
    HumanLevel(1600, "kulüp", 15.9, 0.124, 40_000),
    HumanLevel(1800, "güçlü kulüp", 16.7, 0.096, 50_000),
    HumanLevel(2000, "ileri", 17.4, 0.075, 60_000),
    HumanLevel(2200, "uzman", 18.2, 0.058, 80_000),
    HumanLevel(2400, "usta", 16.0, 0.045, 100_000),
)


def level_for(elo: int) -> HumanLevel:
    """Istenen derecenin seviyesi; kalibre edilmis iki seviyenin arasi dogrusal aradegerlenir.

    En yakina yuvarlamak, seferde "kaybettikce biraz kolaylasir" (75 puan) kuralini
    gorunen dereceyi degistirip oyunu degistirmeyen bir yaziya ceviriyordu.
    """
    elo = max(LEVELS[0].elo, min(LEVELS[-1].elo, int(elo)))
    for lo, hi in zip(LEVELS, LEVELS[1:]):
        if lo.elo <= elo <= hi.elo:
            t = (elo - lo.elo) / (hi.elo - lo.elo)
            if t in (0.0, 1.0):
                return hi if t else lo
            return HumanLevel(elo, (hi if t > 0.5 else lo).label,
                              lo.temperature + (hi.temperature - lo.temperature) * t,
                              lo.lapse + (hi.lapse - lo.lapse) * t,
                              int(lo.nodes + (hi.nodes - lo.nodes) * t))
    return LEVELS[-1]


#: Gozden kacirma (dalginlik) modu: en az ``OVERSIGHT_MIN`` cp kaybettiren hamleler
#: arasindan, makullik x exp(-(kayip - OVERSIGHT_MIN) / ``OVERSIGHT_SCALE``) agirligiyla
#: secilir. Boylece dalginlik gercekten buyuk hata uretir ama cogu orta boydur (tas
#: birakmak), felaket (veziri ya da mati kacirmak) daha seyrektir.
OVERSIGHT_MIN = 150
OVERSIGHT_SCALE = 50.0
#: Sure baskisinin sicakliga etkisi (kaynaksiz model varsayimi): baski 1 iken T x 1.6.
PRESSURE_GAIN = 0.6
#: Rakipte tas kalmamis kazanilmis sonda gozden kacirma oraninin carpani.
WON_ENDING_CALM = 0.2
#: Agirlik hesabinda kaybin tavani: felaket hamleler imkansiz olmasin (insan da
#: mat tehdidini kacirir) ama sik da secilmesin.
LOSS_CAP = 700
#: Bu degere kadar puanlar oldugu gibi kalir; ustu sikistirilir ama **siralama korunur**.
#: Duz bir tavan, kazanilmis konumda butun hamleleri esitliyordu: rakip bir hamlede
#: mati goremiyor, vezir-sah sonunu kazanamiyordu.
_CP_LINEAR = 1500
_CP_WINNING_SPAN = 600       # tavan ustu kazanc en cok bu kadar eklenir
_CP_MATE_BASE = 2300         # her mat, mat olmayan her kazanctan iyidir
_CP_MATE_STEP = 25           # mata bir hamle daha yakin olmanin degeri

# ---------------------------------------------------------------------------
# Puanlama
# ---------------------------------------------------------------------------


def _cp(score: chess.engine.PovScore, color: chess.Color) -> int:
    from .engine import pov_cp
    mate = score.pov(color).mate()
    if mate is not None:
        value = _CP_MATE_BASE + _CP_MATE_STEP * (20 - min(20, abs(mate)))
        return value if mate > 0 else -value
    cp = pov_cp(score, color)
    if abs(cp) <= _CP_LINEAR:
        return cp
    over = min(_CP_WINNING_SPAN, int((abs(cp) - _CP_LINEAR) * 0.5))
    return (_CP_LINEAR + over) * (1 if cp > 0 else -1)


def scored_moves(engine: Any, board: chess.Board, nodes: int) -> list[tuple[chess.Move, int]]:
    """Tum yasal hamleler, hamleyi yapan acisindan cp ile (iyiden kotuye).

    ``engine`` python-chess ``SimpleEngine`` ya da ``wasm_engine.UciEngine``.
    """
    count = board.legal_moves.count()
    if count == 0:
        return []
    # ``game`` her cagrida yeni: motor once ``ucinewgame`` alir ve karma tablosu
    # temizlenir. Aksi halde onceki aramalarin izi degerleri 5 piyona kadar
    # oynatiyordu; temiz tabloyla ayni konum ayni degerleri verir.
    infos = engine.analyse(board, chess.engine.Limit(nodes=max(1000, int(nodes))), multipv=count,
                           game=object())
    if isinstance(infos, dict):
        infos = [infos]
    seen: dict[chess.Move, int] = {}
    for info in infos:
        pv = info.get("pv") or []
        score = info.get("score")
        if not pv or score is None or pv[0] in seen:
            continue
        seen[pv[0]] = _cp(score, board.turn)
    # Arama bir hamleyi raporlamadiysa (nadiren) en kotu degerle eklenir.
    if seen and len(seen) < count:
        floor = min(seen.values())
        for move in board.legal_moves:
            seen.setdefault(move, floor)
    return sorted(seen.items(), key=lambda kv: (-kv[1], kv[0].uci()))


# ---------------------------------------------------------------------------
# Makullik (insanin dikkate aldigi hamleler) -- kaynaksiz model varsayimi
# ---------------------------------------------------------------------------


def _non_pawn(board: chess.Board) -> int:
    return sum(len(board.pieces(pt, c)) * v for c in (chess.WHITE, chess.BLACK)
               for pt, v in ((chess.KNIGHT, 3), (chess.BISHOP, 3), (chess.ROOK, 5), (chess.QUEEN, 9)))


def plausibility(board: chess.Board, move: chess.Move) -> float:
    """Bir insanin bu hamleyi dikkate alma egilimi (1 = notr)."""
    piece = board.piece_at(move.from_square)
    if piece is None:
        return 1.0
    weight = 1.0
    last = board.move_stack[-1] if board.move_stack else None
    if board.is_capture(move):
        weight *= 1.6
        if last is not None and last.to_square == move.to_square:
            weight *= 2.5            # geri alis: insan nadiren kacirir
    if board.gives_check(move):
        weight *= 1.4
    if board.is_castling(move):
        weight *= 1.6
    if move.promotion:
        weight *= 2.0 if move.promotion == chess.QUEEN else 0.2
    if piece.piece_type == chess.PAWN and not board.is_capture(move):
        file_idx = chess.square_file(move.from_square)
        enemy_king = board.king(not board.turn)
        storm = enemy_king is not None and abs(chess.square_file(enemy_king) - file_idx) <= 1
        if file_idx in (0, 1, 6, 7) and not storm:
            weight *= 0.5            # amacsiz kenar piyonu
    if piece.piece_type == chess.KING and not board.is_castling(move) \
            and not board.is_check() and _non_pawn(board) > 20:
        weight *= 0.35               # oyun ortasinda nedensiz sah yuruyusu
    if board.is_attacked_by(not board.turn, move.from_square) and not board.is_capture(move):
        weight *= 1.3                # saldiri altindaki tasi kacirmak dogal
    return weight


def _complexity(count: int) -> float:
    """Aday sayisi arttikca hata egilimi (kaynaksiz model varsayimi)."""
    return max(0.75, min(1.35, (max(1, count) / 30.0) ** 0.3))


# ---------------------------------------------------------------------------
# Secim
# ---------------------------------------------------------------------------


def _rng(seed: Any) -> random.Random:
    digest = hashlib.sha256(str(seed).encode()).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def pick(board: chess.Board, scored: Sequence[tuple[chess.Move, int]], level: HumanLevel,
         seed: Any, pressure: float = 0.0) -> dict[str, Any]:
    """Puanlanmis hamlelerden insan benzeri secim.

    ``pressure`` 0-1: oynayanin sure baskisi (1 = cok az sure). Donus: hamle, kayip,
    en iyi hamle, secimin nedeni (``kind``: forced/only/only_missed/sampled/lapse).
    """
    if not scored:
        raise ValueError("Puanlanmış hamle yok.")
    best_move, best_cp = scored[0]
    rng = _rng(seed)

    def result(move: chess.Move, cp: int, kind: str) -> dict[str, Any]:
        return {"move": move, "cp": cp, "loss_cp": max(0, best_cp - cp), "best": best_move,
                "kind": kind, "level": level.elo}

    if len(scored) == 1:
        return result(best_move, best_cp, "forced")
    second_cp = scored[1][1]
    if best_cp - second_cp >= ONLY_MOVE_GAP and best_cp > -LIVE_CP:
        if rng.random() < level.only_move:
            return result(best_move, best_cp, "only")
        pool = list(scored[1:])
        kind = "only_missed"
    else:
        pool = list(scored)
        kind = "sampled"
    stress = _complexity(len(scored)) * (1.0 + PRESSURE_GAIN * max(0.0, min(1.0, pressure)))
    # Ciplak sah karsisinda tas birakmak icin baski yoktur: kazanilmis sonda dalginlik seyrelir
    # (kaynaksiz varsayim; kalibrasyon yalnizca "canli" hamleleri olctugu icin onu degistirmez).
    simple = best_cp >= 900 and not any(
        board.pieces(pt, not board.turn) for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN))
    lapse = rng.random() < min(0.9, level.lapse * stress * (WON_ENDING_CALM if simple else 1.0))
    if not lapse and best_cp >= _CP_MATE_BASE + _CP_MATE_STEP * 19:
        return result(best_move, best_cp, "mate")  # dalmayan oyuncu tek hamlelik mati oynar
    oversights = [(m, cp) for m, cp in pool if best_cp - cp >= OVERSIGHT_MIN]
    weights = []
    if lapse and oversights:
        # Gozden kacirma: dogal gorunen ama kaybettiren bir hamle.
        pool, kind = oversights, "lapse"
        for move, cp in pool:
            loss = min(LOSS_CAP, best_cp - cp)
            weights.append(plausibility(board, move) * math.exp(-(loss - OVERSIGHT_MIN) / OVERSIGHT_SCALE))
    else:
        temp = level.temperature * stress
        for move, cp in pool:
            loss = min(LOSS_CAP, max(0, best_cp - cp))
            weights.append(plausibility(board, move) * math.exp(-loss / temp))
    total = sum(weights)
    draw = rng.random() * total
    acc = 0.0
    for (move, cp), w in zip(pool, weights):
        acc += w
        if draw <= acc:
            return result(move, cp, kind)
    move, cp = pool[-1]
    return result(move, cp, kind)


def choose_move(engine: Any, board: chess.Board, elo: int, seed: Any = None,
                pressure: float = 0.0) -> dict[str, Any]:
    """Tek cagri: puanla ve sec. ``seed`` yoksa konumdan turetilir (ayni konum ayni hamle)."""
    level = level_for(int(elo))
    scored = scored_moves(engine, board, level.nodes)
    if seed is None:
        seed = f"{board.fen()}:{board.ply()}"
    out = pick(board, scored, level, seed, pressure)
    out["candidates"] = len(scored)
    return out


# ---------------------------------------------------------------------------
# Kalibrasyon olcumu
# ---------------------------------------------------------------------------

#: Ekip liderinin olcum tasariminin acilislari (6 farkli yapi).
OPENINGS: tuple[str, ...] = (
    "e2e4 e7e5 g1f3 b8c6",
    "d2d4 d7d5 c2c4 e7e6",
    "e2e4 c7c5 g1f3 d7d6",
    "d2d4 g8f6 c2c4 g7g6",
    "c2c4 e7e5 b1c3 g8f6",
    "e2e4 e7e6 d2d4 d7d5",
)


def measure(play: Callable[[chess.Board, int, Any], chess.Move], score: Callable[[chess.Board], int],
            elo: int, games: int = 6, plies: int = 80, seeds: Iterable[int] = (0,)) -> dict[str, Any]:
    """Iki taraf da ayni seviyede oynar; her hamle ``score`` ile olculur.

    ``play(board, elo, seed) -> move``; ``score(board) -> cp`` (sira kimdeyse onun
    acisindan, en iyi devamla). Kayip = once - sonra (hamleyi yapan acisindan),
    degerler +-1000'de kesilir. Yalnizca canli hamleler (|once| <= ``LIVE_CP``)
    sayilir. Donus: ACPL, buyuk hata/hata 100 hamlede, ortalama kazanma sansi kaybi.
    """
    from .engine import cp_to_wp

    losses: list[float] = []
    wp_losses: list[float] = []
    for s in seeds:
        for g in range(games):
            board = chess.Board()
            for uci in OPENINGS[g % len(OPENINGS)].split():
                board.push_uci(uci)
            before = score(board)
            for _ in range(plies):
                if board.is_game_over(claim_draw=True):
                    break
                move = play(board, elo, f"cal:{s}:{g}:{board.ply()}")
                board.push(move)
                after = -score(board) if not board.is_game_over() else (
                    1000 if board.is_checkmate() else 0)
                b, a = max(-1000, min(1000, before)), max(-1000, min(1000, after))
                if abs(b) <= LIVE_CP:
                    losses.append(max(0, b - a))
                    wp_losses.append(max(0.0, cp_to_wp(b) - cp_to_wp(a)))
                before = -after
    n = len(losses)
    if n == 0:
        return {"elo": elo, "moves": 0}
    blunders = sum(1 for x in losses if x >= BLUNDER_CP)
    mistakes = sum(1 for x in losses if MISTAKE_CP <= x < BLUNDER_CP)
    return {
        "elo": elo, "moves": n,
        "acpl": round(statistics.mean(losses), 1),
        "acpl_se": round(statistics.pstdev(losses) / math.sqrt(n), 1),
        "blunders": round(100 * blunders / n, 1),
        "mistakes": round(100 * mistakes / n, 1),
        "wp_loss": round(statistics.mean(wp_losses), 2),
        "target": target(elo),
    }


def match(play: Callable[[chess.Board, int, Any], chess.Move], score: Callable[[chess.Board], int],
          strong: int, weak: int, games: int = 20, plies: int = 160, seed: int = 0) -> dict[str, Any]:
    """Iki seviye karsilasir (renkler sirayla); ``plies`` sonunda bitmeyen oyun
    degerlendirmeyle hakemlenir (>= +300 cp kazanc, aksi halde berabere).

    Elo tanimina gore 200 puan fark beklenen skoru ``1 / (1 + 10**(-200/400))`` = %76 yapar.
    """
    points = 0.0
    for g in range(games):
        board = chess.Board()
        for uci in OPENINGS[(g // 2) % len(OPENINGS)].split():
            board.push_uci(uci)
        strong_color = chess.WHITE if g % 2 == 0 else chess.BLACK
        for _ in range(plies):
            if board.is_game_over(claim_draw=True):
                break
            elo = strong if board.turn == strong_color else weak
            board.push(play(board, elo, f"match:{seed}:{g}:{board.ply()}"))
        outcome = board.outcome(claim_draw=True)
        if outcome is not None:
            points += 0.5 if outcome.winner is None else (1.0 if outcome.winner == strong_color else 0.0)
        else:
            cp = score(board)
            cp = cp if board.turn == strong_color else -cp
            points += 1.0 if cp >= 300 else 0.0 if cp <= -300 else 0.5
    rate = points / games
    se = math.sqrt(max(rate * (1 - rate), 0.0625) / games)
    return {"strong": strong, "weak": weak, "games": games, "score": round(rate, 3), "se": round(se, 3),
            "expected": round(1 / (1 + 10 ** (-(strong - weak) / 400)), 3)}

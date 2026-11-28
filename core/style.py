"""Oyun tarzi: motorun neredeyse esit adaylari arasindan tarza uyani secmesi.

Motor her pozisyonda birkac aday hat verir (``multipv``). Bu modul adaylari
yedi tarz ekseninde kural tabanli olcer ve **kazanma olasiligi farki belli bir
payin icinde kalan** adaylar arasindan tarz puani en yuksek olani secer. Boylece
ayni guc seviyesindeki iki rakip farkli oynar ama hicbiri hamle kalitesinden
pay disinda odun vermez.

Eksenler (her biri 0-1, hamleyi yapan acisindan):

* ``king_attack`` -- rakip sah guvenligindeki dusus (``features.king_safety``), sah
                     bolgesine giren yeni tas, sah cekmek, tasin rakip saha yaklasmasi.
* ``sacrifice``   -- hamlenin yeni biraktigi materyal (``gambit.offer``).
* ``trap``        -- rakibin dogal gorunen alisi (SEE'ye gore kazancli) sonrasinda
                     tek hamlede mat ya da birakilandan fazlasini geri alan alis;
                     daha zayif olarak motorun almadigi yem ve yeni alis tehdidi.
* ``restriction`` -- sessiz hamleyle rakibin yasal hamle sayisinin azalmasi.
* ``simplify``    -- motorun varyantinda (ilk 4 yari hamle) degisen piyon disi taslar.
* ``space``       -- piyon ilerleyisi, rakip sahin onune piyon firtinasi, rakip
                     yarisinda kontrol edilen kare artisi (``features.space``).
* ``activity``    -- kendi yasal hamle sayimizin artisi ve tasin merkeze yaklasmasi.

Birakilan eksenler: "uzun vadeli plan" (``strategy.build`` motor ister ve tek
hamleye baglanmiyor), "tempo/inisiyatif" (``king_attack`` ve ``activity`` ile
ayni seyi olcuyordu), "sessiz tuzak" (rakibin alis disi dogal cevaplarini
taniyacak guvenilir bir olcut yok; ``trap`` yalnizca alislara ve tehditlere bakar).

Siber tehdit taktiklerinden (MITRE ATT&CK) tarz agirligi uretmek bir
**benzetmedir**; ``weights_from_tactics`` tabloyu ve gerekceyi veri olarak
dondurur ki arayuz bunu acikca benzetme olarak gosterebilsin. Gercek gruplarin
mutlak taktik paylari birbirine cok benzer (hepsinde kesif, toplama, gizlenme
basta gelir); bu yuzden dusmanlar icin ``baseline=adversary_baseline()`` ile
grubun **ortalama gruptan farki** kullanilir.

Iki secim kurali:

* ``choose``          -- referans motorun en iyi hamlesi: tarz en fazla ``margin_wp``
                         kaybettirir (tam guclu rakip).
* ``choose_anchored`` -- referans guc modelinin hamlesi (capa, ``core.humanlike``): tarz yalnizca
                         capaya iki yonde de ``margin_wp`` yakin bir adayla onu
                         degistirir; rakibin gucu degismez.

Rastgelelik yoktur: ayni girdi daima ayni ciktiyi verir. Esitlik ``seed``
verilmisse ``sha256(seed, uci)`` ile, verilmemisse motor sirasi ve UCI ile bozulur.
"""

from __future__ import annotations

import hashlib
import math
from typing import Any, Iterable, Mapping, Optional, Sequence

import chess

from core import exchange as ex
from core import features as feat
from core import gambit
from core.engine import MATE_THRESHOLD, cp_for, cp_to_wp
from core.turkish import decimal, join_and

# ---------------------------------------------------------------------------
# Eksenler
# ---------------------------------------------------------------------------

AXES: tuple[str, ...] = (
    "king_attack", "sacrifice", "trap", "restriction", "simplify", "space", "activity",
)

AXIS_LABELS: dict[str, str] = {
    "king_attack": "şah saldırısı",
    "sacrifice": "feda",
    "trap": "tuzak",
    "restriction": "kısıtlama",
    "simplify": "sadeleştirme",
    "space": "alan kazanma",
    "activity": "taş etkinliği",
}

#: Varsayilan pay: en iyi hamleye gore en fazla bu kadar kazanma olasiligi (%) feda edilir.
DEFAULT_MARGIN_WP = 4.0

#: Tarz puani esitken daha iyi hamleyi one alan kucuk ceza (pay basina).
_FIDELITY = 0.1

_CENTER = (3.5, 3.5)


def _clamp(value: float) -> float:
    return max(0.0, min(1.0, value))


def _center_distance(square: int) -> float:
    return max(abs(chess.square_file(square) - _CENTER[0]), abs(chess.square_rank(square) - _CENTER[1]))


def _relative_rank(square: int, color: chess.Color) -> int:
    rank = chess.square_rank(square)
    return rank if color == chess.WHITE else 7 - rank


def _king_attack(board: chess.Board, move: chess.Move, after: chess.Board, us: chess.Color,
                 before_safety: feat.KingSafety) -> float:
    them = not us
    after_safety = feat.king_safety(after, them)
    delta = before_safety.score - after_safety.score
    score = max(0.0, delta) / 30.0
    score += 0.15 * max(0, after_safety.attacker_count - before_safety.attacker_count)
    if after.is_check():
        score += 0.25
    # Tas rakip saha yaklasiyor mu (sah bolgesine girmese de yonelim saldiridir).
    king_sq = board.king(them)
    piece = board.piece_at(move.from_square)
    if king_sq is not None and piece is not None and piece.piece_type not in (chess.PAWN, chess.KING):
        closer = chess.square_distance(move.from_square, king_sq) - chess.square_distance(move.to_square, king_sq)
        score += 0.08 * max(0, closer)
    return _clamp(score)


def _sacrifice(offer: Optional[dict[str, Any]]) -> float:
    if offer is None:
        return 0.0
    return _clamp(0.3 + offer["net"] / 600.0)


def _trap(board: chess.Board, move: chess.Move, after: chess.Board, us: chess.Color,
          pv: Sequence[chess.Move], offer: Optional[dict[str, Any]],
          threats_before: dict[int, ex.Threat]) -> float:
    """Rakibin "bedava" gorunen alisi kaybettiriyor mu? Uc kademe:

    1. Kesin yem (0,3-1): statik degis-tokusa (SEE) gore en az bir piyon kazandiran
       alistan sonra tek hamlede matimiz var ya da en iyi alisimiz rakibin
       aldigindan en az 1,5 piyon fazla.
    2. Motorun reddettigi yem (0,5): hamle yeni materyal birakiyor ama motorun
       beklenen cevabi (varyantin ikinci yari hamlesi) o alis degil; yemi almak
       daha derinde kaybettiriyor demektir.
    3. Soru sormak (en fazla 0,25): hamle yeni bir alis tehdidi yaratiyor; rakip
       gormezse materyal kaybeder.
    """
    if after.is_game_over(claim_draw=False):
        return 0.0
    best = 0.0
    probe = after.copy(stack=False)
    for reply in list(probe.generate_legal_captures()):
        if reply.promotion not in (None, chess.QUEEN):
            continue
        if ex.see(probe, reply) < 100:
            continue
        taken = ex._victim_value(probe, reply)  # noqa: SLF001 - ayni paketin yardimcisi
        probe.push(reply)
        if ex.mate_in_one(probe) is not None:
            best = 1.0
        else:
            gain, _ = ex.best_capture(probe)
            net = gain - taken
            if net >= 150:
                best = max(best, _clamp(0.3 + net / 700.0))
        probe.pop()
        if best >= 1.0:
            return best
    if offer is not None and len(pv) >= 2 and pv[0] == move and pv[1] != offer["capture"]:
        best = max(best, 0.5)
    new_gain = 0
    for square, threat in ex.threats(after, us).items():
        old = threats_before.get(square)
        if square != move.to_square and (old is None or threat.gain > old.gain + 60):
            new_gain += threat.gain
    return max(best, 0.25 * _clamp(new_gain / 500.0))


def _restriction(board: chess.Board, move: chess.Move, after: chess.Board, us: chess.Color,
                 their_mobility: int) -> float:
    if board.is_check() or board.is_capture(move) or after.is_check():
        return 0.0
    delta = their_mobility - after.legal_moves.count()
    return _clamp(delta / 8.0)


def _simplify(board: chess.Board, move: chess.Move, pv: Sequence[chess.Move], us: chess.Color) -> float:
    start_npm = feat.non_pawn_material(board)
    start_balance = feat.simple_material(board, us) - feat.simple_material(board, not us)
    queens = bool(board.pieces_mask(chess.QUEEN, chess.WHITE) | board.pieces_mask(chess.QUEEN, chess.BLACK))
    probe = board.copy(stack=False)
    played = 0
    for step in list(pv)[:4] or [move]:
        if not probe.is_legal(step):
            break
        probe.push(step)
        played += 1
    if played >= 2:
        balance = feat.simple_material(probe, us) - feat.simple_material(probe, not us)
        if balance < start_balance - 1:
            return 0.0          # degis-tokus degil, materyal kaybi
        traded = (start_npm - feat.non_pawn_material(probe)) / 2.0
    else:
        # Varyant yok: yalnizca esit ya da kazancli alis, geri alinacagi varsayilir.
        victim = board.piece_at(move.to_square)
        if not board.is_capture(move) or victim is None or victim.piece_type == chess.PAWN \
                or ex.see(board, move) < -50:
            return 0.0
        traded = float(feat.SIMPLE_VALUES[victim.piece_type])
        probe = board.copy(stack=False)
        probe.push(move)
    score = traded / 9.0
    if queens and not (probe.pieces_mask(chess.QUEEN, chess.WHITE) | probe.pieces_mask(chess.QUEEN, chess.BLACK)):
        score += 0.3
    return _clamp(score)


def _space(board: chess.Board, move: chess.Move, after: chess.Board, us: chess.Color,
           space_before: int) -> float:
    score = 0.0
    if board.piece_type_at(move.from_square) == chess.PAWN:
        rel = _relative_rank(move.to_square, us)
        if rel >= 3:
            score += 0.3
        king_sq = board.king(not us)
        if king_sq is not None and rel >= 3 \
                and abs(chess.square_file(move.to_square) - chess.square_file(king_sq)) <= 1 \
                and _relative_rank(king_sq, not us) <= 1:
            score += 0.4
    delta = feat.space(after, us) - space_before
    score += 0.4 * _clamp(delta / 8.0)
    return _clamp(score)


def _activity(board: chess.Board, move: chess.Move, after: chess.Board, us: chess.Color,
              our_mobility: int) -> float:
    delta = feat.mobility(after, us) - our_mobility
    score = max(0, delta) / 10.0
    piece = board.piece_at(move.from_square)
    if piece is not None and piece.piece_type not in (chess.PAWN, chess.KING):
        score += 0.1 * max(0.0, _center_distance(move.from_square) - _center_distance(move.to_square))
    return _clamp(score)


class _Position:
    """Bir pozisyonun adaylardan bagimsiz olcumleri (her aday icin tekrar hesaplanmaz)."""

    def __init__(self, board: chess.Board) -> None:
        self.board = board
        self.us = board.turn
        self.their_safety = feat.king_safety(board, not self.us)
        self.their_mobility = feat.mobility(board, not self.us)
        self.our_mobility = feat.mobility(board, self.us)
        self.space = feat.space(board, self.us)
        self.threats = ex.threats(board, self.us)


def axis_scores(board: chess.Board, move: chess.Move, pv: Optional[Sequence[chess.Move]] = None,
                _pos: Optional[_Position] = None) -> dict[str, float]:
    """Bir aday hamlenin yedi eksendeki puani (0-1, hamleyi yapan acisindan)."""
    if not board.is_legal(move):
        raise ValueError(f"Hamle bu pozisyonda yasal değil: {move.uci()}")
    pos = _pos or _Position(board)
    us = pos.us
    after = board.copy(stack=False)
    after.push(move)
    line = list(pv or [move])
    offer = gambit.offer(board, move)
    scores = {
        "king_attack": _king_attack(board, move, after, us, pos.their_safety),
        "sacrifice": _sacrifice(offer),
        "trap": _trap(board, move, after, us, line, offer, pos.threats),
        "restriction": _restriction(board, move, after, us, pos.their_mobility),
        "simplify": _simplify(board, move, line, us),
        "space": _space(board, move, after, us, pos.space),
        "activity": _activity(board, move, after, us, pos.our_mobility),
    }
    return {k: round(v, 4) for k, v in scores.items()}


# ---------------------------------------------------------------------------
# Agirliklar ve arketipler
# ---------------------------------------------------------------------------


def normalize(weights: Optional[Mapping[str, float]]) -> dict[str, float]:
    """Bilinen eksenlere indirger, negatifleri sifirlar, toplami 1 yapar (hepsi 0 ise 0 kalir)."""
    raw = {axis: max(0.0, float((weights or {}).get(axis, 0.0) or 0.0)) for axis in AXES}
    total = sum(raw.values())
    if total <= 0:
        return {axis: 0.0 for axis in AXES}
    return {axis: round(value / total, 4) for axis, value in raw.items()}


NEUTRAL: dict[str, float] = {axis: 0.0 for axis in AXES}

#: Adlandirilmis tarz arketipleri. Agirliklar ``normalize`` ile 1'e tamamlanir.
PROFILES: dict[str, dict[str, Any]] = {
    "destructive": {
        "label": "Yıkıcı",
        "description": "Materyale aldırmaz; hatları açmak ve dengeyi bozmak için taş vermekten çekinmez.",
        "weights": normalize({"sacrifice": 0.65, "king_attack": 0.35}),
    },
    "hunter": {
        "label": "Avcı",
        "description": "Gözü düşman şahındadır; taşlarını şahın çevresine yığar, şah çekmekten çekinmez.",
        "weights": normalize({"king_attack": 0.75, "space": 0.25}),
    },
    "trapper": {
        "label": "Tuzakçı",
        "description": "Doğal görünen ama kaybettiren cevaplara kapı aralar, aceleci düşmanı cezalandırır.",
        "weights": normalize({"trap": 0.75, "restriction": 0.25}),
    },
    "strangler": {
        "label": "Kuşatıcı",
        "description": "Düşmanın seçeneklerini adım adım daraltır; açık kavgaya girmeden boğar.",
        "weights": normalize({"restriction": 0.7, "simplify": 0.15, "space": 0.15}),
    },
    "stormer": {
        "label": "Akıncı",
        "description": "Piyonlarını öne sürüp alan kapar, düşman şahının önündeki kalkanı söker.",
        "weights": normalize({"space": 0.75, "restriction": 0.15, "king_attack": 0.1}),
    },
    "simplifier": {
        "label": "Sadeleştirici",
        "description": "Fırsat bulunca taşları değiştirir, oyunu sakin bir oyun sonuna taşır.",
        "weights": normalize({"simplify": 1.0}),
    },
    "maneuverer": {
        "label": "Manevracı",
        "description": "Taşlarını en etkin karelere taşır, baskıyı tahtanın her yerine yayar.",
        "weights": normalize({"activity": 0.7, "restriction": 0.15, "king_attack": 0.15}),
    },
}

# ---------------------------------------------------------------------------
# ATT&CK taktikleri -> tarz (benzetme)
# ---------------------------------------------------------------------------

#: Her taktigin eksenlere dagilimi (satir toplami 1). Bir benzetmedir: tehdit
#: grubunun saldiri zincirinde neye agirlik verdigi, tahtada hangi tarzi
#: andirdigina cevrilir.
#:
#: ATT&CK v18 ``defense-evasion``i ``stealth`` ve ``defense-impairment`` olarak ikiye
#: ayirdi; eski veriler icin ilki de tabloda kalir.
#:
#: ======================  ===================================  ============================================
#: Taktik                  Eksenler                             Benzetme
#: ======================  ===================================  ============================================
#: reconnaissance          trap 0.6, restriction 0.4            yoklama: rakibi dogal hamleye davet etmek
#: resource-development    space 0.5, activity 0.5              altyapi kurmak: alan ve tas yerlesimi
#: initial-access          trap 0.7, king_attack 0.3            ilk sizma: yem birakip kapiyi acmak
#: execution               king_attack 0.6, activity 0.4        dogrudan calistirma: saldiriya gecmek
#: persistence             restriction 0.6, space 0.4           kalicilik: kazanilan kareyi birakmamak
#: privilege-escalation    king_attack 0.5, sacrifice 0.5       yetki yukseltme: taş verip sahi acmak
#: defense-evasion         restriction 0.7, simplify 0.3        iz birakmamak: sessiz, kisitlayici oyun
#: stealth                 restriction 0.6, trap 0.4            gizlenme: fark ettirmeden kusatmak, pusu
#: defense-impairment      king_attack 0.5, sacrifice 0.5       savunmayi bozmak: kalkani tas pahasina sokmek
#: credential-access       trap 0.6, king_attack 0.4            kimlik avi: kandirarak kazanmak
#: discovery               activity 0.6, restriction 0.4        kesif: taslarla tahtayi taramak
#: lateral-movement        activity 0.7, space 0.3              yanal hareket: kanattan kanada manevra
#: collection              simplify 0.7, restriction 0.3        toplama: materyali alip tutmak
#: command-and-control     restriction 0.5, activity 0.5        komuta-kontrol: merkezi elde tutmak
#: exfiltration            simplify 0.8, activity 0.2           veri cikarma: kazanci alip oyunsonuna kacmak
#: impact                  sacrifice 0.6, king_attack 0.4       yikim: materyal pahasina darbe
#: ======================  ===================================  ============================================
TACTIC_AXES: dict[str, dict[str, float]] = {
    "reconnaissance": {"trap": 0.6, "restriction": 0.4},
    "resource-development": {"space": 0.5, "activity": 0.5},
    "initial-access": {"trap": 0.7, "king_attack": 0.3},
    "execution": {"king_attack": 0.6, "activity": 0.4},
    "persistence": {"restriction": 0.6, "space": 0.4},
    "privilege-escalation": {"king_attack": 0.5, "sacrifice": 0.5},
    "defense-evasion": {"restriction": 0.7, "simplify": 0.3},
    "stealth": {"restriction": 0.6, "trap": 0.4},
    "defense-impairment": {"king_attack": 0.5, "sacrifice": 0.5},
    "credential-access": {"trap": 0.6, "king_attack": 0.4},
    "discovery": {"activity": 0.6, "restriction": 0.4},
    "lateral-movement": {"activity": 0.7, "space": 0.3},
    "collection": {"simplify": 0.7, "restriction": 0.3},
    "command-and-control": {"restriction": 0.5, "activity": 0.5},
    "exfiltration": {"simplify": 0.8, "activity": 0.2},
    "impact": {"sacrifice": 0.6, "king_attack": 0.4},
}

TACTIC_LABELS: dict[str, str] = {
    "reconnaissance": "ön keşif",
    "resource-development": "kaynak geliştirme",
    "initial-access": "ilk erişim",
    "execution": "çalıştırma",
    "persistence": "kalıcılık",
    "privilege-escalation": "yetki yükseltme",
    "defense-evasion": "savunmadan kaçınma",
    "stealth": "gizlenme",
    "defense-impairment": "savunmayı bozma",
    "credential-access": "kimlik bilgisi erişimi",
    "discovery": "sistem keşfi",
    "lateral-movement": "yanal hareket",
    "collection": "veri toplama",
    "command-and-control": "komuta-kontrol",
    "exfiltration": "veri sızdırma",
    "impact": "yıkım",
}

ANALOGY_NOTE = ("Bu tarz bir benzetmedir: grubun bilinen tekniklerinin ATT&CK taktiklerine "
                "dağılımı, tahtada hangi oyun tarzını andırdığına çevrilir. Grubun gerçekte "
                "satranç oynadığı ya da bu hamleleri seçeceği anlamına gelmez.")


def _tactic_key(name: str) -> str:
    return str(name).strip().lower().replace("_", "-").replace(" ", "-")


#: Goreli modda kucuk gruplari ortalamaya cekmek icin sanal teknik sayisi:
#: 3 teknikli grubun paylari %87 ortalamadan, 80 teknikli grubunki %20 ortalamadan gelir.
PRIOR_TECHNIQUES = 20

#: Bir taktigin payinin sapmasi icin taban (sd cok kucukse z patlamasin).
_MIN_SD = 0.01


def _clean_counts(tactic_counts: Optional[Mapping[str, int]]) -> tuple[dict[str, int], list[str]]:
    counts: dict[str, int] = {}
    ignored: list[str] = []
    for name, count in (tactic_counts or {}).items():
        key = _tactic_key(name)
        try:
            n = int(count)
        except (TypeError, ValueError):
            raise ValueError(f"Taktik sayısı tam sayı olmalı: {name}")
        if n <= 0:
            continue
        if key not in TACTIC_AXES:
            ignored.append(str(name))
            continue
        counts[key] = counts.get(key, 0) + n
    return counts, sorted(ignored)


def baseline_from_profiles(profiles: Iterable[Mapping[str, int]]) -> dict[str, Any]:
    """Gruplarin taktik paylarinin ortalamasi ve standart sapmasi (tekniksiz gruplar atlanir)."""
    shares: list[dict[str, float]] = []
    for profile in profiles:
        counts, _ = _clean_counts(profile)
        total = sum(counts.values())
        if total:
            shares.append({t: counts.get(t, 0) / total for t in TACTIC_AXES})
    if not shares:
        raise ValueError("Ortalama için en az bir teknikli grup gerekli.")
    n = len(shares)
    mean = {t: sum(s[t] for s in shares) / n for t in TACTIC_AXES}
    sd = {t: math.sqrt(sum((s[t] - mean[t]) ** 2 for s in shares) / n) for t in TACTIC_AXES}
    return {"mean": {t: round(v, 6) for t, v in mean.items()},
            "sd": {t: round(v, 6) for t, v in sd.items()}, "groups": n}


_BASELINE: Optional[dict[str, Any]] = None


def adversary_baseline() -> dict[str, Any]:
    """``core.adversary`` gruplarinin ortalama taktik dagilimi (bir kez hesaplanir).

    Veri modulu tembel yuklenir: ``core.style`` dusman verisi olmadan da calisir.
    """
    global _BASELINE
    if _BASELINE is None:
        from core import adversary
        _BASELINE = baseline_from_profiles(
            adversary.tactic_profile(g["id"]) for g in adversary.all_groups())
    return _BASELINE


def weights_from_tactics(tactic_counts: Optional[Mapping[str, int]],
                         baseline: Optional[Mapping[str, Any]] = None) -> dict[str, Any]:
    """ATT&CK taktik dagilimindan tarz agirliklari ve gerekcesi.

    ``baseline=None``: mutlak paylar (sayilar paylara cevrilir; tek teknikli ve yuz
    teknikli grup ayni olcekte), her taktigin payi ``TACTIC_AXES`` satirina gore dagitilir.

    ``baseline`` (``adversary_baseline()`` ya da ``baseline_from_profiles``): grubun
    **ortalama gruptan farki** kullanilir. Paylar ``PRIOR_TECHNIQUES`` sanal teknikle
    ortalamaya cekilir (az teknikli grup asiri profil almasin), her taktik icin
    standart fark ``z = (pay - ortalama) / sd`` alinir, z'ler tabloyla eksenlere
    dagitilir ve eksen basina tablo agirliginin normuyla bolunur (cok satirda gecen
    eksen kendiliginden one cikmasin). Pozitif eksenler 1'e normalize edilir.

    Bos ya da tanimsiz girdi notr agirlik (hepsi 0 = motorun en iyi hamlesi) verir.
    """
    counts, ignored = _clean_counts(tactic_counts)
    total = sum(counts.values())
    if total == 0:
        return {"weights": dict(NEUTRAL), "total": 0, "shares": {}, "drivers": {},
                "ignored": ignored, "neutral": True, "relative": baseline is not None,
                "over_used": [], "under_used": [], "leaning": [], "intensity": 0.0, "note": ANALOGY_NOTE,
                "text": "Taktik verisi yok; motor tarzsız, en iyi hamlesini oynar."}
    if baseline is None:
        return _absolute_weights(counts, total, ignored)
    return _relative_weights(counts, total, ignored, baseline)


def _absolute_weights(counts: dict[str, int], total: int, ignored: list[str]) -> dict[str, Any]:
    shares = {k: counts[k] / total for k in sorted(counts)}
    raw = {axis: 0.0 for axis in AXES}
    drivers: dict[str, list[dict[str, Any]]] = {axis: [] for axis in AXES}
    for tactic, share in shares.items():
        for axis, coef in TACTIC_AXES[tactic].items():
            part = share * coef
            raw[axis] += part
            drivers[axis].append({"tactic": tactic, "label": TACTIC_LABELS[tactic],
                                  "share": round(share, 4), "contribution": round(part, 4)})
    for axis in AXES:
        drivers[axis].sort(key=lambda d: (-d["contribution"], d["tactic"]))
    weights = normalize(raw)
    top = sorted((a for a in AXES if weights[a] > 0), key=lambda a: (-weights[a], AXES.index(a)))[:2]
    parts = []
    for axis in top:
        lead = drivers[axis][0]
        parts.append(f"{AXIS_LABELS[axis]} (%{decimal(weights[axis] * 100, 0)}, en çok "
                     f"{lead['label']} payından)")
    text = f"{total} teknikten türetildi: ağırlık {join_and(parts)}."
    return {"weights": weights, "total": total, "shares": {k: round(v, 4) for k, v in shares.items()},
            "drivers": {a: d for a, d in drivers.items() if d}, "ignored": ignored,
            "neutral": False, "relative": False, "over_used": [], "under_used": [],
            "leaning": [], "intensity": None, "note": ANALOGY_NOTE, "text": text}


def _axis_norms() -> dict[str, float]:
    return {axis: math.sqrt(sum(row.get(axis, 0.0) ** 2 for row in TACTIC_AXES.values())) or 1.0
            for axis in AXES}


def _relative_weights(counts: dict[str, int], total: int, ignored: list[str],
                      baseline: Mapping[str, Any]) -> dict[str, Any]:
    mean: Mapping[str, float] = baseline.get("mean", baseline)  # yalniz ortalama da kabul edilir
    sd: Mapping[str, float] = baseline.get("sd", {})
    k = PRIOR_TECHNIQUES
    shares: dict[str, float] = {}
    z: dict[str, float] = {}
    for tactic in TACTIC_AXES:
        m = float(mean.get(tactic, 0.0) or 0.0)
        if m <= 0 and tactic not in counts:
            continue
        shrunk = (counts.get(tactic, 0) + k * m) / (total + k)
        spread = float(sd.get(tactic, 0.0) or 0.0) or math.sqrt(max(m * (1 - m), 0.0) / (total + k))
        shares[tactic] = shrunk
        z[tactic] = (shrunk - m) / max(spread, _MIN_SD)
    norms = _axis_norms()
    raw = {axis: 0.0 for axis in AXES}
    drivers: dict[str, list[dict[str, Any]]] = {axis: [] for axis in AXES}
    for tactic, score in z.items():
        for axis, coef in TACTIC_AXES[tactic].items():
            part = coef * score / norms[axis]
            raw[axis] += part
            if part > 0:
                drivers[axis].append({
                    "tactic": tactic, "label": TACTIC_LABELS[tactic],
                    "share": round(counts.get(tactic, 0) / total, 4),
                    "baseline": round(float(mean.get(tactic, 0.0) or 0.0), 4),
                    "z": round(score, 2), "contribution": round(part, 4)})
    for axis in AXES:
        drivers[axis].sort(key=lambda d: (-d["contribution"], d["tactic"]))
    weights = normalize({a: max(0.0, v) for a, v in raw.items()})

    def usage(sign: int, threshold: float = 0.5) -> list[dict[str, Any]]:
        picked = [t for t in z if sign * z[t] >= threshold]
        picked.sort(key=lambda t: (-sign * z[t], t))
        return [{"tactic": t, "label": TACTIC_LABELS[t], "share": round(counts.get(t, 0) / total, 4),
                 "baseline": round(float(mean.get(t, 0.0) or 0.0), 4), "z": round(z[t], 2)}
                for t in picked]

    over, under = usage(1), usage(-1)
    leaning = usage(1, 1e-9)[:3]
    intensity = max([0.0] + [z[t] for t in z])
    top = sorted((a for a in AXES if weights[a] > 0), key=lambda a: (-weights[a], AXES.index(a)))[:2]

    def named(items: list[dict[str, Any]]) -> str:
        return join_and([f"{o['label']} (%{decimal(o['share'] * 100, 0)}, ortalama "
                         f"%{decimal(o['baseline'] * 100, 0)})" for o in items[:3]])

    axes_text = join_and([AXIS_LABELS[a] for a in top])
    if over:
        text = (f"{total} teknikten türetildi. Ortalama gruba göre öne çıkan taktikler: {named(over)}; "
                f"bu yüzden ağırlık {axes_text} üzerinde.")
    elif leaning:
        text = (f"{total} teknikten türetildi. Dağılım ortalama gruba yakın; hafif farklar: "
                f"{named(leaning)}. Tarz zayıf bir eğilim olarak {axes_text} yönünde.")
    else:
        text = f"{total} teknikten türetildi; taktik dağılımı ortalama gruba çok yakın, belirgin bir tarz yok."
    return {"weights": weights, "total": total,
            "shares": {t: round(counts.get(t, 0) / total, 4) for t in sorted(counts)},
            "drivers": {a: d for a, d in drivers.items() if d}, "ignored": ignored,
            "neutral": not any(weights.values()), "relative": True,
            "over_used": over, "under_used": under, "leaning": leaning,
            "intensity": round(intensity, 2), "note": ANALOGY_NOTE, "text": text}


def _cosine(a: Mapping[str, float], b: Mapping[str, float]) -> float:
    dot = sum(a.get(x, 0.0) * b.get(x, 0.0) for x in AXES)
    na = math.sqrt(sum(a.get(x, 0.0) ** 2 for x in AXES))
    nb = math.sqrt(sum(b.get(x, 0.0) ** 2 for x in AXES))
    return dot / (na * nb) if na and nb else 0.0


def describe(weights: Optional[Mapping[str, float]]) -> dict[str, Any]:
    """Agirlik setinin dosya ekrani icin Turkce adi ve tanimi (en yakin arketip)."""
    w = normalize(weights)
    axes = [{"key": a, "label": AXIS_LABELS[a], "weight": w[a]}
            for a in sorted(AXES, key=lambda a: (-w[a], AXES.index(a))) if w[a] > 0]
    if not axes:
        return {"archetype": None, "label": "Dengeli", "similarity": None, "axes": [],
                "description": "Belirgin bir tarzı yok; her pozisyonda motorun en iyi bulduğunu oynar."}
    ranked = sorted(PROFILES, key=lambda k: (-_cosine(w, PROFILES[k]["weights"]), k))
    key = ranked[0]
    sim = _cosine(w, PROFILES[key]["weights"])
    spec = PROFILES[key]
    label = spec["label"] if sim >= 0.8 else f"{spec['label']} eğilimli"
    lead = join_and([a["label"] for a in axes[:2]])
    return {"archetype": key, "label": label, "similarity": round(sim, 3), "axes": axes,
            "description": f"{spec['description']} Öne çıkan eksenler: {lead}."}


# ---------------------------------------------------------------------------
# Secim
# ---------------------------------------------------------------------------


def _tiebreak(seed: Optional[int | str], uci: str) -> str:
    return hashlib.sha256(f"{seed}:{uci}".encode()).hexdigest()


def _lines_of(lines: Any) -> list[Any]:
    if hasattr(lines, "lines"):
        lines = lines.lines
    return list(lines or [])


def _candidates(board: chess.Board, lines: Any) -> list[dict[str, Any]]:
    """Yasal, tekrarsiz adaylar; hamleyi yapan acisindan cp/wp ile, en iyiden kotuye."""
    us = board.turn
    seen: set[chess.Move] = set()
    cands: list[dict[str, Any]] = []
    for line in _lines_of(lines):
        pv = list(getattr(line, "pv", None) or [])
        move = pv[0] if pv else None
        if move is None or move in seen or not board.is_legal(move):
            continue
        seen.add(move)
        cp = cp_for(int(line.cp_white), us)
        cands.append({"move": move, "pv": pv, "cp": cp, "wp": cp_to_wp(cp),
                      "rank": int(getattr(line, "rank", len(cands) + 1))})
    cands.sort(key=lambda c: (-c["cp"], c["rank"], c["move"].uci()))
    return cands


def _pick(board: chess.Board, pool: list[dict[str, Any]], ref_wp: float, w: dict[str, float],
          margin: float, seed: Optional[int | str], balance: float = 0.0
          ) -> tuple[dict[str, Any], dict[str, float], float]:
    """Havuzdan tarz puani en yuksek aday; referanstan uzaklik kucuk bir ceza alir.

    ``balance``: onceki secimlerin toplam sapmasi; ceza ``|balance + sapma|`` uzerinden
    alinir, boylece uzun vadede sapma sifira doner.
    """
    pos = _Position(board)
    scored = []
    for c in pool:
        scores = axis_scores(board, c["move"], c["pv"], _pos=pos)
        style = sum(w[a] * scores[a] for a in AXES)
        drift = abs(balance + c["wp"] - ref_wp)
        total = round(style - (_FIDELITY * drift / margin if margin > 0 else 0.0), 6)
        tie = _tiebreak(seed, c["move"].uci()) if seed is not None else f"{c['rank']:04d}{c['move'].uci()}"
        scored.append((-total, tie, c, scores, style))
    scored.sort(key=lambda s: (s[0], s[1]))
    _, _, pick, scores, style = scored[0]
    return pick, scores, style


def _lead_axes(w: dict[str, float], scores: dict[str, float]) -> list[str]:
    return [a for a in sorted(AXES, key=lambda a: (-(w[a] * scores[a]), AXES.index(a)))
            if w[a] * scores[a] > 0][:2]


def choose(board: chess.Board, lines: Any, weights: Optional[Mapping[str, float]],
           margin_wp: float = DEFAULT_MARGIN_WP, seed: Optional[int | str] = None) -> dict[str, Any]:
    """Pay icindeki adaylardan tarz puani en yuksek olani secer (referans: en iyi hamle).

    ``lines``: ``EngineLine`` listesi ya da ``PositionEval`` (``rank``, ``cp_white``,
    ``pv`` alanlari yeter). Kurallar: pay disina cikilmaz; zorunlu mat varsa en iyi
    hamle oynanir; mat yiyen aday, en iyisi de mat yemiyorsa elenir.
    Guc sinirli rakip icin ``choose_anchored`` kullanilir.
    """
    cands = _candidates(board, lines)
    if not cands:
        raise ValueError("Bu pozisyon için yasal aday hamle yok.")
    best = cands[0]
    w = normalize(weights)
    margin = max(0.0, float(margin_wp))

    def result(pick: dict[str, Any], scores: dict[str, float], style: float, pool_size: int,
               reason: str) -> dict[str, Any]:
        return {"move": pick["move"], "uci": pick["move"].uci(), "san": board.san(pick["move"]),
                "best_uci": best["move"].uci(), "rank": pick["rank"], "axes": scores,
                "style_score": round(style, 4), "cost_wp": round(best["wp"] - pick["wp"], 2),
                "candidates": pool_size, "styled": pick["move"] != best["move"], "reason": reason}

    if best["cp"] >= MATE_THRESHOLD:
        return result(best, {}, 0.0, 1, "Zorunlu mat var; tarz devre dışı, en kısa yol oynandı.")
    pool = [c for c in cands
            if best["wp"] - c["wp"] <= margin + 1e-9 and c["cp"] > -MATE_THRESHOLD]
    if not pool:
        pool = [best]
    if len(pool) == 1 or not any(w.values()):
        why = ("Kabul payının içinde tek aday vardı; motorun en iyisi oynandı." if len(pool) == 1
               else "Belirgin tarz yok; motorun en iyisi oynandı.")
        return result(best, {}, 0.0, len(pool), why)

    pick, scores, style = _pick(board, pool, best["wp"], w, margin, seed)
    san = board.san(pick["move"])
    lead = _lead_axes(w, scores)
    cost = best["wp"] - pick["wp"]
    if pick["move"] == best["move"]:
        reason = (f"{san} hem motorun en iyisi hem tarza en uygun aday"
                  + (f" ({join_and([AXIS_LABELS[a] for a in lead])})." if lead else "."))
    elif lead:
        reason = (f"{san} {join_and([AXIS_LABELS[a] for a in lead])} bakımından öne çıktığı için seçildi; "
                  f"en iyi hamleye göre kazanma şansını %{decimal(cost, 1)} düşürüyor.")
    else:
        reason = f"{san} payın içindeki adaylar arasında sıralamayla seçildi."
    return result(pick, scores, style, len(pool), reason)


def choose_anchored(board: chess.Board, anchor: chess.Move | str, lines: Any,
                    weights: Optional[Mapping[str, float]], margin_wp: float = DEFAULT_MARGIN_WP,
                    seed: Optional[int | str] = None, balance: float = 0.0) -> dict[str, Any]:
    """Guc sinirli rakip icin tarz secimi: referans motorun en iyisi degil, **capa** hamledir.

    ``anchor``: guc modelinin (``EnginePool.play(elo=...)``, yani ``core.humanlike``:
    o cevrimici derecedeki insan gibi hata yapan secim) sectigi hamle; rakibin gucunu
    o belirler. Tarz yalnizca bu capanin etrafinda secer, gucu degistirmez. Tarz yalnizca capanin kazanma olasiligina iki yonde de ``margin_wp``
    kadar yakin bir adayla onu degistirebilir: ne belirgin daha kotu ne belirgin daha iyi,
    boylece 1200'luk rakip 1200 civarinda kalir.

    ``balance``: ayni oyunda onceki ``drift_wp`` degerlerinin toplami (istege bagli).
    Toplam payin yarisini astiginda yalnizca toplami sifira geri ceken adaylar (ya da
    capa) secilebilir; boylece oyun boyunca ortalama sapma sifira yaklasir. Tek tek
    her secim yine payin icindedir.

    Kurallar: capa ``lines`` icinde yoksa (degeri olculmemisse) capa oynanir; capa zorunlu
    mat ise capa oynanir; capa mat etmiyorsa mat eden aday eklenmez (guc artardi); mat
    yiyen aday, capanin kendisi mat yemiyorsa elenir.
    """
    if isinstance(anchor, str):
        anchor = chess.Move.from_uci(anchor)
    if not board.is_legal(anchor):
        raise ValueError(f"Seviyesine uygun hamle bu pozisyonda yasal değil: {anchor.uci()}")
    cands = _candidates(board, lines)
    ref = next((c for c in cands if c["move"] == anchor), None)
    w = normalize(weights)
    margin = max(0.0, float(margin_wp))
    best = cands[0] if cands else None

    def result(pick: dict[str, Any], scores: dict[str, float], style: float, pool_size: int,
               reason: str) -> dict[str, Any]:
        drift = None if ref is None else round(pick["wp"] - ref["wp"], 2)
        return {"move": pick["move"], "uci": pick["move"].uci(), "san": board.san(pick["move"]),
                "anchor_uci": anchor.uci(), "best_uci": best["move"].uci() if best else None,
                "rank": pick.get("rank"), "axes": scores, "style_score": round(style, 4),
                "drift_wp": drift, "candidates": pool_size, "styled": pick["move"] != anchor,
                "reason": reason}

    if ref is None:
        return result({"move": anchor, "rank": None, "wp": 0.0}, {}, 0.0, 1,
                      "Seviyesine uygun hamlenin değeri ölçülmemiş; o hamle oynandı.")
    if ref["cp"] >= MATE_THRESHOLD:
        return result(ref, {}, 0.0, 1, "Seviyesine uygun hamle zorunlu mat; tarz devre dışı.")
    ref_mated = ref["cp"] <= -MATE_THRESHOLD
    pool = [c for c in cands
            if abs(c["wp"] - ref["wp"]) <= margin + 1e-9
            and c["cp"] < MATE_THRESHOLD
            and (ref_mated or c["cp"] > -MATE_THRESHOLD)]
    bal = float(balance or 0.0)
    if bal <= -margin / 2:
        pool = [c for c in pool if c["wp"] >= ref["wp"] - 1e-9]     # birikmis zayiflik: yalniz geri ceken
    elif bal >= margin / 2:
        pool = [c for c in pool if c["wp"] <= ref["wp"] + 1e-9]     # birikmis guc: yalniz geri ceken
    if ref not in pool:
        pool.append(ref)
    if len(pool) == 1 or not any(w.values()):
        why = ("Seviyesine uygun hamleye yakın değerde başka aday yoktu; o hamle oynandı."
               if len(pool) == 1 else "Belirgin tarz yok; seviyesine uygun hamle oynandı.")
        return result(ref, {}, 0.0, len(pool), why)

    pick, scores, style = _pick(board, pool, ref["wp"], w, margin, seed, bal)
    san = board.san(pick["move"])
    lead = _lead_axes(w, scores)
    drift = pick["wp"] - ref["wp"]
    if pick["move"] == anchor:
        reason = (f"{san} hem seviyesine uygun hamle hem tarzına en uygun aday"
                  + (f" ({join_and([AXIS_LABELS[a] for a in lead])})." if lead else "."))
    elif lead:
        sign = "+" if drift >= 0 else "−"
        reason = (f"{san} {join_and([AXIS_LABELS[a] for a in lead])} bakımından öne çıktığı için seçildi; "
                  f"seviyesine uygun hamleye göre kazanma şansı farkı {sign}%{decimal(abs(drift), 1)}.")
    else:
        reason = f"{san}, seviyesine uygun hamleye yakın adaylar arasından tarzına göre seçildi."
    return result(pick, scores, style, len(pool), reason)


# ---------------------------------------------------------------------------
# Acilis kitabi
# ---------------------------------------------------------------------------

#: Acilis adindaki (Ingilizce kitap adi) anahtar kelimeler -> eksen.
_NAME_AXES: tuple[tuple[str, str, float], ...] = (
    ("countergambit", "sacrifice", 1.0),
    ("gambit", "sacrifice", 1.0),
    ("sacrifice", "sacrifice", 1.0),
    ("trap", "trap", 1.0),
    ("attack", "king_attack", 0.8),
    ("storm", "space", 0.8),
    ("advance", "space", 0.6),
    ("four pawns", "space", 0.8),
    ("exchange", "simplify", 1.0),
    ("hedgehog", "restriction", 0.8),
    ("stonewall", "restriction", 0.8),
    ("closed", "restriction", 0.6),
    ("fianchetto", "activity", 0.5),
    ("development", "activity", 0.5),
)


def _book_field(item: Any, name: str, default: Any = None) -> Any:
    if isinstance(item, Mapping):
        return item.get(name, default)
    return getattr(item, name, default)


def opening_bias(weights: Optional[Mapping[str, float]], book_moves: Iterable[Any],
                 board: Optional[chess.Board] = None) -> list[dict[str, Any]]:
    """Kitap hamlelerini tarza gore siralar (en uygun once).

    ``book_moves``: ``openings.Continuation`` ya da ``uci``/``name``/``popularity``
    alanli sozlukler. ``board`` verilirse hamleler eksenlerde de olculur (gambit,
    piyon ilerleyisi...); verilmezse yalnizca acilis adindan cikarim yapilir.
    Notr agirlikta kitabin kendi sirasi (populerlik) korunur.
    """
    w = normalize(weights)
    pos = _Position(board) if board is not None else None
    out = []
    for index, item in enumerate(book_moves):
        uci = str(_book_field(item, "uci", item if isinstance(item, str) else ""))
        name = str(_book_field(item, "name", "") or "")
        popularity = int(_book_field(item, "popularity", 1) or 1)
        scores = {axis: 0.0 for axis in AXES}
        lowered = name.lower()
        for word, axis, value in _NAME_AXES:
            if word in lowered:
                scores[axis] = max(scores[axis], value)
        san = str(_book_field(item, "san", "") or "")
        if board is not None and uci:
            try:
                move = chess.Move.from_uci(uci)
            except ValueError:
                move = None
            if move is not None and board.is_legal(move):
                measured = axis_scores(board, move, _pos=pos)
                scores = {a: max(scores[a], measured[a]) for a in AXES}
                san = san or board.san(move)
        style = round(sum(w[a] * scores[a] for a in AXES), 4)
        out.append({"uci": uci, "san": san, "name": name, "popularity": popularity,
                    "axes": {a: round(v, 4) for a, v in scores.items()}, "score": style,
                    "_order": index})
    out.sort(key=lambda r: (-r["score"], -r["popularity"], r["_order"], r["uci"]))
    for r in out:
        r.pop("_order")
    return out

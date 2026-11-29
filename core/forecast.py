"""Tahmin: rakibin bir sonraki hamlesini onceden kestirmek.

Analist gibi oynamak, hasimin niyetini hamle gelmeden okumaktir. Bu modul
oyunun dongusune uc parca ekler:

    should_ask   rakip sirasindayken "burada tahmin iste" denecek kritik anlar
                 (mat, savunmasiz tas, taktik vurus, sah altinda az cevap,
                 motorla: tek iyi hamle). Motorsuz kural tabanli calisir,
                 motor verilirse keskinlesir.
    score_move   tek hamlelik tahmini notlar: tam isabet, aday (motorun iyi
                 adaylarindan biri ya da ayni fikir), iska.
    score_line   3-4 yarim hamlelik hat tahminini hamle hamle notlar.
    summary      notlanmis kayitlardan Wilson %95 aralikli "rakip modelleme"
                 orani.

Kurallar: metinler sablondan kurulur; bozuk ya da yasal olmayan girdi her
zaman Turkce mesajli ``ValueError`` firlatir.
"""

from __future__ import annotations

from typing import Any, Iterable, Optional, Sequence

import chess

from core import engine as eng
from core import exchange as ex
from core import tactics
from core.turkish import PIECE, sq_acc, sq_dat, sq_loc
from profiling.intel import wilson

# ---------------------------------------------------------------------------
# Esikler
# ---------------------------------------------------------------------------

#: Acilista (bu yarim hamleden once) yalnizca mat ve bedava tas sorulur;
#: kitap hamleleri tahmin oyunu degil, ezber oyunudur.
OPENING_PLIES = 10
#: Savunmasiz tas sayilmasi icin rakibin en az net alis kazanci (cp).
HANGING_GAIN = 200
#: Kullanicinin yeni tehdidi sayilmasi icin en az alis kazanci (cp).
THREAT_GAIN = 200
#: Sah altindaki rakip icin "az cevap" siniri (yasal hamle sayisi).
FEW_REPLIES = 3
#: Motorla: en iyi ile ikinci en iyi arasindaki kazanma olasiligi farki.
ONLY_MOVE_GAP = 8.0
#: Motorla: kural tabanli bir isaretin onaylanmasi icin gereken en az fark.
CONFIRM_GAP = 4.0
#: Motorla: konum bu kadar tek tarafliysa (rakip perspektifinde) sorulmaz.
DECIDED_WP = 98.5
#: Iki soru arasinda en az bu kadar rakip hamlesi (mat haric).
MIN_INTERVAL = 2
#: Aday sayilmak icin motorun en iyi hamlesine gore en fazla kayip (wp).
CANDIDATE_LOSS = 10.0
#: Taktik sayilan ama "korumasiz tas"tan ayri tutulan motifler.
_SHOT_MOTIFS = {"fork", "skewer", "pin", "discovered_attack", "double_attack",
                "trapped_piece", "mate_threat", "back_rank", "promotion"}

GRADES = ("exact", "candidate", "miss")
GRADE_LABELS = {"exact": "tam isabet", "candidate": "yakın", "miss": "tutmadı"}

REASON_TEXT = {
    "mate": "Düşmanın tek hamlede mat imkânı var. Hangi hamleyi oynayacağını tahmin et.",
    "hanging": "Taşlarından biri savunmasız kaldı. Düşman bunu görecek mi? Hamlesini tahmin et.",
    "tactic": "Düşmanın elinde bir taktik vuruş olabilir. Onun yerinde olsan ne oynardın?",
    "forced": "Düşman şah altında ve yalnızca {n} yasal hamlesi var. Hangisini seçecek?",
    "only_move": "Bu konumda düşmanın tek bir iyi hamlesi var; diğerleri durumunu bozuyor. Bul bakalım.",
    "defend": ("{target} tehdit altında. Düşman nasıl karşılık verecek: kaçırarak mı, koruyarak mı, "
               "karşı saldırıyla mı?"),
    "recapture": "{target} taşını düşman hangi taşla geri alacak?",
}


# ---------------------------------------------------------------------------
# Girdi denetimi
# ---------------------------------------------------------------------------


def _color(value: Any) -> chess.Color:
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value.lower() in ("white", "w", "beyaz"):
        return chess.WHITE
    if isinstance(value, str) and value.lower() in ("black", "b", "siyah"):
        return chess.BLACK
    raise ValueError("Renk 'white' ya da 'black' olmalı.")


def _check_board(board: Any) -> chess.Board:
    if not isinstance(board, chess.Board):
        raise ValueError("Tahta bir satranç konumu olmalı.")
    if not board.is_valid():
        raise ValueError("Geçersiz konum.")
    return board


def _parse(board: chess.Board, uci: Any, what: str = "Hamle") -> chess.Move:
    """UCI metnini bu konumda yasal bir hamleye cevirir (terfi harfi yoksa vezir)."""
    if isinstance(uci, chess.Move):
        move = uci
    else:
        if not isinstance(uci, str) or not uci.strip():
            raise ValueError(f"{what} boş ya da metin değil.")
        try:
            move = chess.Move.from_uci(uci.strip().lower())
        except ValueError:
            raise ValueError(f"{what} okunamadı: '{uci}'. Örnek biçim: e2e4.") from None
    if move not in board.legal_moves and move.promotion is None:
        queen = chess.Move(move.from_square, move.to_square, promotion=chess.QUEEN)
        if queen in board.legal_moves:
            move = queen
    if move not in board.legal_moves:
        raise ValueError(f"{what} bu konumda yasal değil: {move.uci()}.")
    return move


def legal_map(board: chess.Board) -> dict[str, list[str]]:
    """Sirasi gelen tarafin yasal hamleleri: cikis karesi -> hedef kareler."""
    out: dict[str, list[str]] = {}
    for move in board.legal_moves:
        targets = out.setdefault(chess.square_name(move.from_square), [])
        name = chess.square_name(move.to_square)
        if name not in targets:
            targets.append(name)
    return out


# ---------------------------------------------------------------------------
# Kritik an tespiti
# ---------------------------------------------------------------------------


def _last_capture_square(board: chess.Board) -> Optional[int]:
    """Son hamle esit ya da kazancli bir alissa o kare (geri alis kritik degildir)."""
    if not board.move_stack:
        return None
    last = board.peek()
    before = board.copy()
    before.pop()
    if not before.is_capture(last):
        return None
    return last.to_square if ex.see(before, last) >= -50 else None


def _hanging(board: chess.Board) -> Optional[chess.Move]:
    """Rakibin bedava ya da cok kazancli alisi (degis-tokusun geri alisi haric)."""
    recapture_sq = _last_capture_square(board)
    best_gain, best_move = 0, None
    for move in board.generate_legal_captures():
        if move.promotion not in (None, chess.QUEEN) or move.to_square == recapture_sq:
            continue
        gain = ex.see(board, move)
        if gain > best_gain:
            best_gain, best_move = gain, move
    return best_move if best_gain >= HANGING_GAIN else None


def _shot(board: chess.Board) -> Optional[chess.Move]:
    """Rakibin zorlayici hamleleri arasinda gercekten kazandiran bir taktik."""
    prev = board.move_stack[-1] if board.move_stack else None
    them = board.turn
    best: Optional[tuple[int, chess.Move]] = None
    for move in board.legal_moves:
        piece = board.piece_at(move.from_square)
        if piece is None:
            continue
        forcing = board.is_capture(move) or board.gives_check(move) or move.promotion
        if not forcing:
            # Sessiz hamle ancak birden fazla hedefe dokunuyorsa catal adayidir.
            probe = board.copy(stack=False)
            probe.push(move)
            hits = [sq for sq in probe.attacks(move.to_square)
                    if (p := probe.piece_at(sq)) is not None and p.color != them
                    and ex.value(p.piece_type) >= ex.value(chess.KNIGHT)]
            if len(hits) < 2:
                continue
        for motif in tactics.describe_move(board, move, prev):
            if motif.key in _SHOT_MOTIFS and motif.is_tactical and motif.attacker == them:
                gain = ex.MATE_GAIN if motif.key in ("mate_threat", "back_rank") else motif.gain
                if best is None or gain > best[0]:
                    best = (gain, move)
                break
    return best[1] if best else None


def _new_threat(board: chess.Board) -> Optional[int]:
    """Kullanicinin son hamlesiyle dogan kazancli alis tehdidi (hedef kare)."""
    user = not board.turn
    now = ex.threats(board, user, min_gain=THREAT_GAIN)
    if not now:
        return None
    old: dict[int, ex.Threat] = {}
    if board.move_stack:
        before = board.copy()
        before.pop()
        old = ex.threats(before, user, min_gain=THREAT_GAIN)
    fresh = [t for sq, t in now.items() if sq not in old or t.gain > old[sq].gain + 60]
    if not fresh:
        return None
    return max(fresh, key=lambda t: t.gain).target


def _recapture_choice(board: chess.Board) -> Optional[int]:
    """Kullanici az once alis yaptiysa ve rakip birden fazla tasla geri alabiliyorsa o kare."""
    if not board.move_stack:
        return None
    last = board.peek()
    before = board.copy()
    before.pop()
    if not before.is_capture(last):
        return None
    takers = {m.from_square for m in board.generate_legal_captures(to_mask=chess.BB_SQUARES[last.to_square])}
    return last.to_square if len(takers) >= 2 else None


def _rules(board: chess.Board) -> Optional[tuple[str, Optional[chess.Move], dict]]:
    """Motorsuz isaretler, oncelik sirasiyla: (anahtar, ilgili hamle, metin verisi)."""
    mate = ex.mate_in_one(board)
    if mate is not None:
        return "mate", mate, {}
    hanging = _hanging(board)
    if hanging is not None:
        return "hanging", hanging, {}
    opening = board.ply() < OPENING_PLIES
    count = board.legal_moves.count()
    if board.is_check() and 1 < count <= FEW_REPLIES and not opening:
        return "forced", None, {"n": count}
    if opening:
        return None
    shot = _shot(board)
    if shot is not None:
        return "tactic", shot, {}
    threat = _new_threat(board)
    if threat is not None:
        piece_type = board.piece_type_at(threat)
        return "defend", None, {"target": f"{sq_loc(threat)} {PIECE[piece_type]}"}
    retake = _recapture_choice(board)
    if retake is not None:
        return "recapture", None, {"target": sq_loc(retake)}
    return None


def _prompt(key: str, board: chess.Board, data: dict) -> dict:
    return {
        "reason": key,
        "text": REASON_TEXT[key].format(**data),
        "ply": board.ply(),
        "legal": legal_map(board),
    }


def should_ask(
    board: chess.Board,
    user_color: Any,
    pool: Any = None,
    *,
    last_asked_ply: Optional[int] = None,
    min_interval: int = MIN_INTERVAL,
) -> Optional[dict]:
    """Rakip sirasindayken tahmin istemeye deger bir an mi?

    Doner: ``None`` ya da ``{"reason", "text", "ply", "legal"}``. ``legal``
    rakibin yasal hamleleri (cikis -> hedefler); arayuz yalnizca bunlari
    sectirir. ``last_asked_ply`` verilirse iki soru arasinda en az
    ``min_interval`` rakip hamlesi beklenir (mat bu kurala takilmaz).
    """
    board = _check_board(board)
    user = _color(user_color)
    if board.turn == user or board.is_game_over(claim_draw=False):
        return None
    if board.legal_moves.count() < 2:
        return None
    throttled = (last_asked_ply is not None
                 and board.ply() - int(last_asked_ply) < 2 * max(0, min_interval))

    rule = _rules(board)
    if rule is not None and rule[0] == "mate":
        return _prompt("mate", board, {})
    if throttled:
        return None

    ev = None
    if pool is not None:
        try:
            ev = pool.evaluate(board, "scan", multipv=3)
        except Exception:  # noqa: BLE001 - motor yoksa kurallar yeter
            ev = None
    if ev is None or ev.best is None:
        return _prompt(rule[0], board, rule[2]) if rule else None

    # Motorla: kural isareti ancak motor ayni hamleyi one cikariyorsa ya da
    # konum gercekten tek hamleye bagliysa sorulur.
    them = board.turn
    best_wp = ev.wp_pov(them)
    gap = ev.gap()
    if ev.best.mate is not None and (ev.best.mate > 0) == (them == chess.WHITE):
        return _prompt(rule[0] if rule else "only_move", board, rule[2] if rule else {})
    # Karar verilmis konum: rakip en kotu adayla bile kazaniyor ya da en iyi
    # hamleyle bile kaybediyor. (Bedava tas konumu karar verilmis sayilmaz.)
    worst_wp = min(eng.cp_to_wp(eng.cp_for(line.cp_white, them)) for line in ev.lines)
    if worst_wp >= DECIDED_WP or best_wp <= 100 - DECIDED_WP:
        return None
    if rule is not None:
        key, move, data = rule
        if key == "forced" and gap >= CONFIRM_GAP:
            return _prompt(key, board, data)
        if key in ("defend", "recapture"):
            # Bu anlarin degeri rakibin secimindedir; motorun onayi gerekmez.
            return _prompt(key, board, data)
        # Motor ayni tasi baska bir tasla almayi one cikariyorsa (iki esit alis) ayni fikirdir.
        same = move is not None and ev.best_move is not None and _same_idea(board, move, ev.best_move)
        if move is not None and (move == ev.best_move or same or gap >= CONFIRM_GAP):
            return _prompt(key, board, data)
    if gap >= ONLY_MOVE_GAP and board.ply() >= OPENING_PLIES:
        return _prompt("only_move", board, {})
    return None


# ---------------------------------------------------------------------------
# Tek hamle notu
# ---------------------------------------------------------------------------


def _candidates(board: chess.Board, lines: Any) -> list[tuple[chess.Move, Optional[float]]]:
    """Motor satirlarini (hamle, rakip perspektifinde wp) listesine cevirir.

    Kabul edilenler: ``PositionEval``, ``EngineLine`` listesi, ``chess.Move`` ya
    da UCI metni listesi, ``{"uci"|"move", "cp"|"cp_white"}`` sozlukleri.
    """
    if lines is None:
        return []
    if hasattr(lines, "lines"):
        lines = lines.lines
    if not isinstance(lines, Iterable) or isinstance(lines, (str, bytes)):
        raise ValueError("Motor satırları bir liste olmalı.")
    out: list[tuple[chess.Move, Optional[float]]] = []
    for item in lines:
        cp: Optional[float] = None
        if isinstance(item, eng.EngineLine):
            move, cp = item.move, item.cp_white
        elif isinstance(item, dict):
            move = item.get("uci") or item.get("move")
            cp = item.get("cp_white", item.get("cp"))
        else:
            move = item
        if move is None:
            continue
        move = _parse(board, move, "Motor hamlesi")
        wp = eng.cp_to_wp(eng.cp_for(float(cp), board.turn)) if cp is not None else None
        out.append((move, wp))
    return out


def _same_idea(board: chess.Board, a: chess.Move, b: chess.Move) -> Optional[str]:
    """Iki farkli hamle ayni fikir mi: ayni tas turu ayni kareye ya da ayni tasi almak."""
    if a.to_square != b.to_square:
        return None
    pa, pb = board.piece_type_at(a.from_square), board.piece_type_at(b.from_square)
    if pa == pb:
        return "same_target"
    if board.is_capture(a) and board.is_capture(b):
        return "same_capture"
    return None


def score_move(
    board: chess.Board,
    predicted_uci: Any,
    actual_uci: Any,
    lines: Any = None,
) -> dict:
    """Tek hamlelik tahmini notlar.

    ``board`` rakibin hamlesinden onceki konumdur. ``lines`` verilirse motorun
    aday hamleleri de "aday" sayilir. Doner: ``grade``, ``points`` (0-100),
    ``text`` ve arayuz icin hamlelerin UCI/SAN bicimleri.
    """
    board = _check_board(board)
    if board.is_game_over(claim_draw=False):
        raise ValueError("Oyun bitmiş; tahmin edilecek hamle yok.")
    predicted = _parse(board, predicted_uci, "Tahmin")
    actual = _parse(board, actual_uci, "Oynanan hamle")
    cands = _candidates(board, lines)
    pred_san, act_san = board.san(predicted), board.san(actual)
    result = {
        "predicted": predicted.uci(), "actual": actual.uci(),
        "predicted_san": pred_san, "actual_san": act_san,
        "rank": None, "idea": None,
    }

    if predicted == actual:
        return {**result, "grade": "exact", "points": 100,
                "text": f"Tam isabet: düşman beklediğin gibi {act_san} oynadı."}

    points, text = 0, ""
    best_wp = cands[0][1] if cands else None
    for rank, (move, wp) in enumerate(cands, start=1):
        if move != predicted:
            continue
        loss = (best_wp - wp) if (best_wp is not None and wp is not None) else None
        if loss is not None and loss > CANDIDATE_LOSS:
            break
        result["rank"] = rank
        if rank == 1:
            points = 85
            text = f"Motorun ilk tercihi de {pred_san} idi; düşman ise {act_san} oynadı."
        else:
            points = max(50, 80 - 5 * (rank - 2) - int(round(loss or 0)) * 2)
            text = f"{pred_san} motorun {rank}. tercihiydi; düşman {act_san} oynadı. Doğru yöne bakmışsın."
        break

    idea = _same_idea(board, predicted, actual)
    if idea is not None and points < 60:
        result["idea"] = idea
        points = 60
        if idea == "same_target" and predicted.from_square == actual.from_square:
            text = f"Aynı fikir: {pred_san} bekledin; düşman terfide başka bir taş seçti: {act_san}."
        elif idea == "same_target":
            text = (f"Aynı fikir: {pred_san} bekledin; düşman da {sq_dat(actual.to_square)} geldi, "
                    f"yalnızca başka bir {PIECE[board.piece_type_at(actual.from_square)]} ile: {act_san}.")
        else:
            text = f"Aynı hedef: {pred_san} bekledin, düşman {sq_acc(actual.to_square)} {act_san} ile aldı."

    if points:
        return {**result, "grade": "candidate", "points": points, "text": text}
    if predicted.from_square == actual.from_square:
        return {**result, "grade": "miss", "points": 10,
                "text": f"Doğru taşı seçtin ama hedef farklı: {pred_san} bekledin, düşman {act_san} oynadı."}
    return {**result, "grade": "miss", "points": 0,
            "text": f"Tutmadı: {pred_san} bekledin, düşman {act_san} oynadı."}


# ---------------------------------------------------------------------------
# Hat notu
# ---------------------------------------------------------------------------


def _walk(board: chess.Board, ucis: Any, what: str) -> list[chess.Move]:
    if isinstance(ucis, (str, bytes)) or not isinstance(ucis, Sequence) or not ucis:
        raise ValueError(f"{what} boş olmayan bir hamle listesi olmalı.")
    probe = board.copy(stack=False)
    out: list[chess.Move] = []
    for i, uci in enumerate(ucis, start=1):
        if probe.is_game_over(claim_draw=False):
            raise ValueError(f"{what}: {i}. hamleden önce oyun bitiyor.")
        move = _parse(probe, uci, f"{what} ({i}. hamle)")
        out.append(move)
        probe.push(move)
    return out


def score_line(board: chess.Board, predicted_ucis: Any, actual_ucis: Any) -> dict:
    """Cok hamlelik tahmini yarim hamle yarim hamle notlar.

    Her yarim hamle gercekte olusan konumda degerlendirilir. Hat ilk
    ayrildigi yere kadar ``held`` sayilir; ayrildiktan sonraki tahminler de
    notlanir ama ``after_split`` ile isaretlenir. Gercek hat daha kisaysa
    (oyun bittiyse) fazla tahminler notlanmaz.
    """
    board = _check_board(board)
    if board.is_game_over(claim_draw=False):
        raise ValueError("Oyun bitmiş; tahmin edilecek hamle yok.")
    predicted = _walk(board, predicted_ucis, "Tahmin edilen hat")
    actual = _walk(board, actual_ucis, "Oynanan hat")
    them = board.turn

    plies: list[dict] = []
    probe = board.copy(stack=False)          # gercekte olusan konum
    guess = board.copy(stack=False)          # tahmin edilen hatta olusan konum
    held, split = 0, False
    for i, (pred, act) in enumerate(zip(predicted, actual)):
        side = "rakip" if probe.turn == them else "sen"
        after_split = split
        if pred in probe.legal_moves:
            graded = score_move(probe, pred, act)
            grade, points = graded["grade"], graded["points"]
        else:
            # Ayrilan hatta tahmin edilen hamle gercek konumda oynanamiyor.
            grade, points = "miss", 0
        if grade == "exact" and not split:
            held += 1
        else:
            split = True
        plies.append({
            "ply": i + 1, "side": side, "grade": grade, "points": points,
            "predicted": pred.uci(), "actual": act.uci(),
            "predicted_san": guess.san(pred), "actual_san": probe.san(act),
            "after_split": after_split,
        })
        probe.push(act)
        guess.push(pred)

    n = len(plies)
    points = round(sum(p["points"] for p in plies) / n)
    if held == n:
        grade = "exact"
    elif held or any(p["grade"] != "miss" for p in plies):
        grade = "candidate"
    else:
        grade = "miss"
    if held == n:
        text = f"Hattın {n} hamlesinin hepsi beklediğin gibi oynandı."
    elif held:
        text = (f"Hattın ilk {held} hamlesi tuttu; {held + 1}. hamlede "
                f"{plies[held]['predicted_san']} beklerken {plies[held]['actual_san']} geldi.")
    else:
        text = (f"Hat ilk hamlede ayrıldı: {plies[0]['predicted_san']} beklerken "
                f"{plies[0]['actual_san']} geldi.")
    return {"grade": grade, "points": points, "held": held, "length": n,
            "predicted_length": len(predicted), "plies": plies, "text": text}


# ---------------------------------------------------------------------------
# Rakip modelleme ozeti
# ---------------------------------------------------------------------------


def _rate(k: int, n: int) -> dict:
    low, high = wilson(k, n)
    return {"k": k, "n": n, "rate": round(k / n, 3) if n else 0.0,
            "low": round(low, 3), "high": round(high, 3)}


def summary(records: Iterable[dict]) -> dict:
    """Notlanmis kayitlari (``score_move``/``score_line`` ciktilari) ozetler.

    ``grade`` disinda ``reason`` (``should_ask`` anahtari) varsa nedene gore
    de ayrilir. ``grade`` "skip" olan kayitlar sayilir ama orana girmez.
    Doner: her not icin k/n ve Wilson %95 araligi, isabet (tam + aday),
    ortalama puan ve bir cumlelik Turkce ozet.
    """
    if records is None or isinstance(records, (str, bytes, dict)):
        raise ValueError("Kayıtlar bir liste olmalı.")
    graded: list[dict] = []
    skipped = 0
    for rec in records:
        if not isinstance(rec, dict):
            raise ValueError("Her kayıt bir sözlük olmalı.")
        grade = rec.get("grade")
        if grade == "skip":
            skipped += 1
            continue
        if grade not in GRADES:
            raise ValueError(f"Bilinmeyen not: {grade!r}.")
        graded.append(rec)

    n = len(graded)
    counts = {g: sum(1 for r in graded if r["grade"] == g) for g in GRADES}
    hits = counts["exact"] + counts["candidate"]
    reasons: dict[str, list[dict]] = {}
    for rec in graded:
        if rec.get("reason"):
            reasons.setdefault(str(rec["reason"]), []).append(rec)
    by_reason = {
        key: {"n": len(items),
              "hit": _rate(sum(1 for r in items if r["grade"] != "miss"), len(items)),
              "exact": _rate(sum(1 for r in items if r["grade"] == "exact"), len(items))}
        for key, items in sorted(reasons.items())
    }
    points = [int(r.get("points", 0)) for r in graded]
    hit = _rate(hits, n)

    if not n:
        text = "Henüz notlanmış tahmin yok."
    else:
        text = (f"{n} tahminin {hits} tanesi isabetli (tam isabet ya da yakın): oran %{round(hit['rate'] * 100)}, "
                f"%95 aralık %{round(hit['low'] * 100)}–%{round(hit['high'] * 100)}.")
        if n < 10:
            text += " Örneklem küçük; aralık bu yüzden geniş."
    return {
        "n": n,
        "skipped": skipped,
        "points": round(sum(points) / n, 1) if n else 0.0,
        "grades": {g: _rate(counts[g], n) for g in GRADES},
        "hit": hit,
        "by_reason": by_reason,
        "text": text,
    }

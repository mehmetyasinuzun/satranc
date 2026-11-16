"""Gambit farkindaligi: siradan gorunen bir hamle materyal veriyor mu, karsiligi ne?

Iki soru:

* ``offer``        -- hamleden sonra hasim bedava (SEE ile) materyal alabiliyor mu?
                     Hamlenin kendi alisi dusulur; takas ortasi gambit sayilmaz.
* ``compensation`` -- hasim alirsa karsilik ne: gelisim farki, acilan hatlar, sahin
                     merkezde kalmasi, hasim tasinin oyun disina cekilmesi, tempo.

Karar motorun degerlendirmesine dayanir (kazanma sansi, hamleyi yapan acisindan):
>= %45 saglam, %30-45 riskli, altinda karsiliksiz. Motor yoksa karar verilmez,
yalnizca "materyal veriyor" denir.
"""

from __future__ import annotations

from typing import Any, Optional

import chess

from core import exchange as ex
from core import features as feat
from core.turkish import PIECE as PIECE_TR, PIECE_ACC

MIN_OFFER = 80          # en az bir piyon (cp)
SOUND_WP, RISKY_WP = 45.0, 30.0


def offer(board_before: chess.Board, move: chess.Move) -> Optional[dict[str, Any]]:
    """Hamle materyal birakiyorsa: net kazanc, hasimin alisi ve hedef kare."""
    if move not in board_before.legal_moves:
        return None
    # Hamlenin kendi aldigi tasin degeri (SEE degil): "aldim, geri aldi" takasi gambit sayilmaz.
    own = ex._victim_value(board_before, move) if board_before.is_capture(move) else 0  # noqa: SLF001
    after = board_before.copy(stack=False)
    after.push(move)
    if after.is_game_over(claim_draw=False):
        return None
    gain, capture = ex.best_capture(after)
    net = gain - max(0, own)
    if capture is None or net < MIN_OFFER:
        return None
    # Yalnizca bu hamleyle YENI acilan materyal: zaten acikta olan tas bu hamlenin gambiti degildir.
    already, already_move = ex.best_capture(ex._as_turn(board_before, not board_before.turn))  # noqa: SLF001
    if already_move is not None and already_move.to_square == capture.to_square and already >= gain:
        return None
    victim = after.piece_at(capture.to_square)
    return {"net": int(net), "capture": capture, "target": capture.to_square,
            "piece": victim.piece_type if victim else chess.PAWN, "after": after}


def compensation(board_after_capture: chess.Board, us: chess.Color, capture: chess.Move) -> list[str]:
    """Hasim aldiktan sonraki konumda gozle gorulur karsiliklar (sablon metin)."""
    b = board_after_capture
    them = not us
    out: list[str] = []
    dev = feat.developed_count(b, us) - feat.developed_count(b, them)
    if dev >= 1:
        out.append(f"gelişim farkı +{dev}")
    ks = feat.king_safety(b, them)
    if not ks.castled and feat.non_pawn_material(b) > 30 and b.king(them) is not None \
            and chess.square_file(b.king(them)) in (3, 4):
        out.append("düşman şahı merkezde kalıyor")
    elif ks.score < 55:
        out.append("düşman şahının güvenliği zayıflıyor")
    if ks.open_files_near >= 1:
        out.append("düşman şahına yakın hat açık")
    mob = feat.mobility(b, us) - feat.mobility(b, them)
    if mob >= 6:
        out.append(f"hareket alanı +{mob}")
    taker = b.piece_at(capture.to_square)
    if taker and taker.piece_type == chess.QUEEN:
        out.append("düşman veziri materyal için oyundan çekiliyor (tempo kazanırsın)")
    elif taker and chess.square_file(capture.to_square) in (0, 7):
        out.append(f"düşman {PIECE_TR[taker.piece_type]} tahtanın kenarına çekiliyor")
    probe = b.copy(stack=False)
    probe.turn = us
    if ex.threats(probe, us):
        out.append("aldıktan sonra tempolu saldırın var")
    files = [f for f in range(8) if not (b.pieces_mask(chess.PAWN, us) & chess.BB_FILES[f])
             and not (b.pieces_mask(chess.PAWN, them) & chess.BB_FILES[f])]
    if files:
        out.append(f"açık hat: {', '.join('abcdefgh'[f] for f in files[:2])}")
    return out[:5]


def judge(board_before: chess.Board, move: chess.Move, wp_after: Optional[float] = None,
          pool: Any = None, profile: str = "scan") -> Optional[dict[str, Any]]:
    """Hamlenin gambit raporu. ``wp_after`` verilmezse ve ``pool`` varsa motorla olculur.

    ``wp_after``: hamleyi yapan acisindan, hamleden sonraki kazanma sansi (%).
    """
    o = offer(board_before, move)
    if o is None:
        return None
    us = board_before.turn
    if wp_after is None and pool is not None:
        try:
            ev = pool.evaluate(o["after"], profile, multipv=1)
            wp_after = ev.wp_pov(us)
        except Exception:  # noqa: BLE001 - motor yoksa karar verilmeden raporlanir
            wp_after = None
    accepted_board = o["after"].copy(stack=False)
    accepted_board.push(o["capture"])
    reasons = compensation(accepted_board, us, o["capture"])
    if wp_after is None:
        verdict = "unknown"
    elif wp_after >= SOUND_WP:
        verdict = "sound"
    elif wp_after >= RISKY_WP:
        verdict = "risky"
    else:
        verdict = "unsound"
    piece = PIECE_TR[o["piece"]]
    piece_acc = PIECE_ACC[o["piece"]]
    square = chess.square_name(o["target"])
    san = board_before.san(move)
    head = {
        "sound": f"Gambit doğdu: {san} ile {square} karesindeki {piece_acc} veriyorsun ve motor karşılığını yeterli görüyor.",
        "risky": f"Riskli gambit: {san} {square} karesindeki {piece_acc} açıkta bırakıyor; karşılık var ama ince.",
        "unsound": f"Karşılıksız materyal: {san} {square} karesindeki {piece_acc} bedavaya bırakıyor.",
        "unknown": f"{san} {square} karesindeki {piece_acc} açıkta bırakıyor (gambit mi, kayıp mı motor olmadan söylenemez).",
    }[verdict]
    return {
        "san": san, "uci": move.uci(), "square": square, "piece": piece, "material_cp": o["net"],
        "capture_uci": o["capture"].uci(), "capture_san": o["after"].san(o["capture"]),
        "wp_after": round(wp_after, 1) if wp_after is not None else None, "verdict": verdict,
        "compensation": reasons, "text": head + (f" Karşılık: {', '.join(reasons)}." if reasons and verdict != "unsound" else ""),
    }


def opportunities(board: chess.Board, us: chess.Color, pool: Any, limit: int = 2) -> list[dict[str, Any]]:
    """Motorun ilk hatlari arasinda materyal veren ama saglam kalan devamlar (gambit firsatlari)."""
    b = board.copy(stack=False)
    if b.turn != us:
        return []
    try:
        ev = pool.evaluate(b, "standard", multipv=4)
    except Exception:  # noqa: BLE001
        return []
    if not ev.lines or ev.lines[0].move is None:
        return []
    best_wp = ev.wp_pov(us)
    out = []
    for line in ev.lines:
        if line.move is None:
            continue
        from core.engine import cp_for, cp_to_wp
        wp = cp_to_wp(cp_for(line.cp_white, us))
        if wp < SOUND_WP or wp < best_wp - 8:
            continue
        rep = judge(b, line.move, wp_after=wp)
        if rep and rep["verdict"] == "sound":
            rep["rank"] = line.rank
            out.append(rep)
        if len(out) >= limit:
            break
    return out

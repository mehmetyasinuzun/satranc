"""Vaka sorulari uclari: siradaki vaka, cevap, ozet, katalog.

Soru uretimi ve puanlama ``training.cases``. Sunucu her verdigi soruyu
``case_issued`` tablosuna yazar: cevap yalnizca bu oyuncuya verilmis ve henuz
cevaplanmamis bir soruya kabul edilir, soru ``params``'tan yeniden uretilip
karsilastirilir (degistirilmis soru 400).

Sure sunucuda olculur (istemcinin bildirdigi sure kullanilmaz). Baslangic, sorunun
ekranda gorundugu an: istemci kart gorununce ``POST /api/cases/{id}/shown`` der,
sunucu o ani **kendi saatiyle ve bir kez** yazar (#14). Istemci zaman gonderemez,
ikinci cagri sayaci sifirlamaz; gorunme bildirimi verilmezse ya da verilis ile
gorunme arasi ``MAX_DISPLAY_GAP_MS``'yi asarsa sayac en gec o sinirdan baslar. Dogru/yanlis cevap istihbarat
puanina ``training.campaign.case_intel`` ile cevrilir; gunluk tavan vardir.
"""

from __future__ import annotations

import json
import time
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from training import campaign, cases
from web.deps import db, player_id

router = APIRouter(prefix="/api/cases", tags=["cases"])

#: Zorluk icin bakilan son cevap sayisi ve gereken en az ornek.
WINDOW, MIN_SAMPLES = 10, 5
#: Soru verildikten sonra ekrana gelmesi icin taninan en uzun sure (yavas telefon, yuklu tarayici).
#: Gorunme bildirimi daha gec gelirse (ya da hic gelmezse) sayac en gec buradan baslar.
MAX_DISPLAY_GAP_MS = 30_000


class AnswerRequest(BaseModel):
    question: dict[str, Any]
    choice: str = Field(max_length=200)


def cards(database: Any, pid: int) -> dict[str, dict[str, Any]]:
    rows = database.query("SELECT data FROM case_cards WHERE player_id = ?", (pid,))
    out = {}
    for r in rows:
        card = json.loads(r["data"])
        out[card["key"]] = card
    return out


def history(database: Any, pid: int, limit: Optional[int] = None) -> list[dict[str, Any]]:
    sql = "SELECT data FROM case_results WHERE player_id = ? ORDER BY id DESC"
    params: list[Any] = [pid]
    if limit:
        sql += " LIMIT ?"
        params.append(limit)
    return [json.loads(r["data"]) for r in database.query(sql, params)]


def difficulty_for(database: Any, pid: int) -> int:
    """Son cevaplarin isabetine gore: %80+ zor, %50+ orta, yoksa kolay (az ornekte kolay)."""
    recent = history(database, pid, WINDOW)
    if len(recent) < MIN_SAMPLES:
        return 1
    rate = sum(1 for r in recent if r.get("correct")) / len(recent)
    return 3 if rate >= 0.8 else 2 if rate >= 0.5 else 1


def issue(database: Any, pid: int, *, seed: str, kind: Optional[str] = None, pool: Optional[list[str]] = None,
          exclude: tuple[str, ...] = (), difficulty: Optional[int] = None, origin: str = "practice",
          mission_key: Optional[str] = None, refresh_unshown: bool = False) -> Optional[dict[str, Any]]:
    """Bir soru uretir ve bu oyuncuya verildigini kaydeder. Uygun soru yoksa None.

    ``refresh_unshown``: ayni soru (gorev brifingi) yeniden istenirse ve henuz ekranda
    gosterilmedi / cevaplanmadiysa verilis ani yenilenir; gunler sonra acilan brifing
    sayaci eskiden baslatmaz. Gosterildikten sonra hicbir istek sayaci geri almaz.
    """
    level = difficulty or difficulty_for(database, pid)
    question = None
    for d in dict.fromkeys((level, 1, 2, 3)):  # havuz dar ise once istenen zorluk, sonra digerleri
        try:
            question = cases.generate(kind=kind, difficulty=d, seed=seed, pool=pool, exclude=exclude)
            break
        except LookupError:
            continue
    if question is None:
        return None
    now = time.time()
    database.execute(
        "INSERT OR IGNORE INTO case_issued(player_id, question_id, issued_at, origin, mission_key) VALUES (?,?,?,?,?)",
        (pid, question["id"], now, origin, mission_key))
    if refresh_unshown:
        database.execute("UPDATE case_issued SET issued_at = ? WHERE player_id = ? AND question_id = ? "
                         "AND shown_at IS NULL AND answered = 0", (now, pid, question["id"]))
    row = database.query_one("SELECT answered, shown_at FROM case_issued WHERE player_id = ? AND question_id = ?",
                             (pid, question["id"]))
    return {**question, "origin": origin, "mission_key": mission_key, "answered": bool(row and row["answered"]),
            "shown": bool(row and row["shown_at"] is not None)}


def _timing(issued: Any, now: float) -> dict[str, Any]:
    """Sayacin basladigi an ve dayanagi.

    ``shown``: gorunme bildirimi verilis + ``MAX_DISPLAY_GAP_MS`` icinde geldi, oradan.
    ``capped``: bildirim daha gec geldi; sayac verilis + ``MAX_DISPLAY_GAP_MS``'den baslar.
    ``issued``: bildirim hic gelmedi; eskisi gibi verilis anindan.
    """
    issued_at = float(issued["issued_at"])
    cap = issued_at + MAX_DISPLAY_GAP_MS / 1000.0
    shown_at = None if issued["shown_at"] is None else float(issued["shown_at"])
    if shown_at is None:
        start, basis = issued_at, "issued"
    elif shown_at <= cap:
        start, basis = shown_at, "shown"
    else:
        start, basis = cap, "capped"
    return {"from": basis, "started_at": start, "issued_at": issued_at, "shown_at": shown_at,
            "display_gap_ms": None if shown_at is None else int(max(0.0, shown_at - issued_at) * 1000),
            "elapsed_ms": int(max(0.0, now - start) * 1000)}


def _issued_count(database: Any, pid: int) -> int:
    row = database.query_one("SELECT COUNT(*) AS n FROM case_issued WHERE player_id = ?", (pid,))
    return int(row["n"]) if row else 0


@router.get("/next")
def next_case(pid: int = Depends(player_id),
              kind: Optional[str] = Query(default=None, pattern="^(incident|alias|attribution|technique|timeline)$")
              ) -> dict[str, Any]:
    """Zamani gelen tekrar karti once; yoksa yeni soru (yakinda sorulan gruplar haric)."""
    database = db()
    now = time.time()
    for card in cases.next_due(cards(database, pid), now):
        if kind and card["kind"] != kind:
            continue
        question = issue(database, pid, seed=f"due:{card['key']}:{card.get('seen', 0)}", kind=card["kind"],
                         pool=[card["group"]], origin="due")
        if question is not None:
            return {"case": question, "due": True, "card": card}
    recent = tuple(dict.fromkeys(r.get("subject") for r in history(database, pid, 5) if r.get("subject")))
    question = issue(database, pid, seed=f"new:{pid}:{_issued_count(database, pid)}", kind=kind, exclude=recent)
    if question is None:
        raise HTTPException(404, "Bu ölçütlere uyan vaka sorusu üretilemedi.")
    return {"case": question, "due": False, "card": None}


def answer(database: Any, pid: int, question: dict[str, Any], choice: str) -> dict[str, Any]:
    qid = str(question.get("id") or "")
    issued = database.query_one("SELECT * FROM case_issued WHERE player_id = ? AND question_id = ?", (pid, qid))
    if issued is None:
        raise HTTPException(409, "Bu vaka sana verilmedi; önce /api/cases/next ile soru al.")
    if issued["answered"]:
        raise HTTPException(409, "Bu vaka zaten cevaplandı.")
    timing = _timing(issued, time.time())
    elapsed_ms = float(timing["elapsed_ms"])
    try:
        graded = cases.grade(question, choice, elapsed_ms=elapsed_ms)
    except (ValueError, LookupError) as exc:
        raise HTTPException(400, f"Vaka kabul edilmedi: {exc}")
    cur = database.execute("UPDATE case_issued SET answered = 1 WHERE player_id = ? AND question_id = ? "
                           "AND answered = 0", (pid, qid))
    if cur.rowcount == 0:
        raise HTTPException(409, "Bu vaka zaten cevaplandı.")

    existing = cards(database, pid).get(graded["card_key"])
    card = cases.review(existing or cases.new_card(graded["subject"], graded["kind"]), graded["correct"],
                        time.time(), elapsed_ms)
    database.execute("INSERT OR REPLACE INTO case_cards(player_id, card_key, due_at, data) VALUES (?,?,?,?)",
                     (pid, card["key"], card["due_at"], json.dumps(card, ensure_ascii=False)))

    mission_key = issued["mission_key"]
    label = cases.KIND_TR.get(graded["kind"], graded["kind"])
    row, capped = None, False
    delta = campaign.case_intel(int(graded["points"]))
    if delta > 0 and campaign.case_earned_today(database, pid) + delta > campaign.case_daily_cap():
        capped = True
        delta = max(0, campaign.case_daily_cap() - campaign.case_earned_today(database, pid))
    if delta:
        row = campaign.post(database, pid, delta, f"Vaka ({label}): {'doğru' if graded['correct'] else 'yanlış'}",
                            "case", mission_key=mission_key)
    record = {**graded, "intel_delta": row["delta"] if row else 0, "origin": issued["origin"],
              "mission_key": mission_key, "timing": timing}
    database.execute(
        "INSERT INTO case_results(player_id, created_at, question_id, kind, difficulty, correct, points, intel_delta, "
        "elapsed_ms, card_key, mission_key, data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (pid, time.time(), qid, graded["kind"], graded["difficulty"], int(graded["correct"]), graded["points"],
         record["intel_delta"], int(elapsed_ms), graded["card_key"], mission_key,
         json.dumps(record, ensure_ascii=False)))
    return {**record, "intel_capped": capped, "balance": campaign.balance(database, pid), "card": card}


@router.post("/{question_id}/shown")
def case_shown(question_id: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Soru ekranda gorundu: sunucu o ani kendi saatiyle bir kez yazar (#14).

    Govdedeki hicbir alan okunmaz (istemci zaman bildiremez). Ikinci ve sonraki
    cagrilar ilk ani dondurur; sayac sifirlanmaz. Cevaplanmis soruda bir sey degismez.
    """
    database = db()
    issued = database.query_one("SELECT * FROM case_issued WHERE player_id = ? AND question_id = ?",
                                (pid, question_id))
    if issued is None:
        raise HTTPException(404, "Bu vaka sana verilmedi.")
    now = time.time()
    first = False
    if not issued["answered"]:
        cur = database.execute("UPDATE case_issued SET shown_at = ? WHERE player_id = ? AND question_id = ? "
                               "AND shown_at IS NULL AND answered = 0", (now, pid, question_id))
        first = cur.rowcount > 0
        issued = database.query_one("SELECT * FROM case_issued WHERE player_id = ? AND question_id = ?",
                                    (pid, question_id))
    timing = _timing(issued, now)
    return {"question_id": question_id, "recorded": first, "answered": bool(issued["answered"]),
            "server_time": now, **timing}


@router.post("/answer")
def answer_case(payload: AnswerRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    return answer(db(), pid, payload.question, payload.choice)


@router.get("/summary")
def case_summary(pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    rows = history(database, pid)
    all_cards = cards(database, pid)
    return {**cases.summary(rows), "answered": len(rows), "cards": len(all_cards),
            "due": len(cases.next_due(all_cards, time.time())), "difficulty": difficulty_for(database, pid),
            "recent": rows[:10]}


@router.get("/catalog")
def case_catalog() -> dict[str, Any]:
    return {**cases.catalog(), "kinds_tr": dict(cases.KIND_TR)}

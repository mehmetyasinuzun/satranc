"""Vaka sorulari uclari: siradaki vaka, cevap, ozet, katalog.

Soru uretimi ve puanlama ``training.cases``. Sunucu her verdigi soruyu
``case_issued`` tablosuna yazar: cevap yalnizca bu oyuncuya verilmis ve henuz
cevaplanmamis bir soruya kabul edilir, sure sunucuda olculur (istemcinin
bildirdigi sure kullanilmaz), soru ``params``'tan yeniden uretilip
karsilastirilir (degistirilmis soru 400). Dogru/yanlis cevap istihbarat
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
          mission_key: Optional[str] = None) -> Optional[dict[str, Any]]:
    """Bir soru uretir ve bu oyuncuya verildigini kaydeder. Uygun soru yoksa None."""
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
    database.execute(
        "INSERT OR IGNORE INTO case_issued(player_id, question_id, issued_at, origin, mission_key) VALUES (?,?,?,?,?)",
        (pid, question["id"], time.time(), origin, mission_key))
    row = database.query_one("SELECT answered FROM case_issued WHERE player_id = ? AND question_id = ?",
                             (pid, question["id"]))
    return {**question, "origin": origin, "mission_key": mission_key, "answered": bool(row and row["answered"])}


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
    elapsed_ms = max(0.0, (time.time() - float(issued["issued_at"])) * 1000.0)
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
              "mission_key": mission_key}
    database.execute(
        "INSERT INTO case_results(player_id, created_at, question_id, kind, difficulty, correct, points, intel_delta, "
        "elapsed_ms, card_key, mission_key, data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (pid, time.time(), qid, graded["kind"], graded["difficulty"], int(graded["correct"]), graded["points"],
         record["intel_delta"], int(elapsed_ms), graded["card_key"], mission_key,
         json.dumps(record, ensure_ascii=False)))
    return {**record, "intel_capped": capped, "balance": campaign.balance(database, pid), "card": card}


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

"""Ogren'in uygulama uclari: tahta gorevi, dosya masasi, olcum ve rakiple bag."""

from __future__ import annotations

import json
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core import adversary
from training import academy, campaign, drills, field, labs, progress
from web.deps import db, player_id
from web.routes import learn

router = APIRouter(prefix="/api/learn", tags=["learn"])

#: Bir dosyayi ilk kez gecmenin sefer bakiyesine katkisi.
LAB_REWARD = 15


class DrillMoves(BaseModel):
    moves: list[str] = Field(default_factory=list, max_length=6)


class LabAnswer(BaseModel):
    step: int = Field(ge=0, le=40)
    answer: Any = None


class TestAnswers(BaseModel):
    form: str = Field(pattern="^[ab]$")
    answers: dict[str, str] = Field(default_factory=dict, max_length=40)


# ---------------------------------------------------------------- tahta gorevi


def _drill(key: str) -> dict[str, Any]:
    if drills.get(key) is None:
        raise HTTPException(404, "Bu sahnenin tahta görevi yok.")
    return drills.public(key)


def _save_drill(pid: int, key: str, solved: bool) -> None:
    db().execute("INSERT INTO learn_drills(player_id, chapter, solved, at) VALUES (?, ?, ?, ?) "
                 "ON CONFLICT(player_id, chapter) DO UPDATE SET solved = MAX(solved, excluded.solved), at = excluded.at",
                 (pid, key, int(solved), time.time()))


@router.get("/drills/{key}")
def get_drill(key: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    return _drill(key)


@router.post("/drills/{key}/play")
def play_drill(key: str, payload: DrillMoves, pid: int = Depends(player_id)) -> dict[str, Any]:
    _drill(key)
    result = drills.play(key, payload.moves)
    if result["status"] == "solved":
        _save_drill(pid, key, True)
    return result


@router.post("/drills/{key}/skip")
def skip_drill(key: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Cozumu gosterir ve hikayeyi surdurur. Atlanan gorev sonradan cozulebilir."""
    _drill(key)
    _save_drill(pid, key, False)
    return drills.lesson(key)


# ---------------------------------------------------------------- dosya masasi


def _lab(key: str) -> dict[str, Any]:
    lab = labs.get(key)
    if lab is None:
        raise HTTPException(404, "Dosya bulunamadı.")
    return lab


def _states(pid: int) -> dict[str, dict[str, Any]]:
    return {r["lab"]: {"state": json.loads(r["state"]), "best": r["best"], "done_at": r["done_at"]}
            for r in db().query("SELECT lab, state, best, done_at FROM learn_labs WHERE player_id = ?", (pid,))}


def _save_lab(pid: int, key: str, state: dict[str, Any], best: Any, done_at: Any) -> None:
    db().execute("INSERT OR REPLACE INTO learn_labs(player_id, lab, state, best, done_at) VALUES (?, ?, ?, ?, ?)",
                 (pid, key, json.dumps(state), best, done_at))


@router.get("/labs")
def list_labs(pid: int = Depends(player_id)) -> dict[str, Any]:
    states, rows = _states(pid), learn._rows(pid)
    out = []
    for lab in labs.everything():
        item, home = states.get(lab["key"]), academy.chapter(lab["chapter"])
        cards = [c["id"] for c in home["cards"]]
        out.append({**labs.brief(lab), "act": home["act"], "chapter_title": home["title"],
                    "ready": all(academy.learned(rows, c) for c in cards),
                    "at": len(item["state"]["results"]) if item else 0, "best": item["best"] if item else None})
    return {"labs": out, "pass": round(labs.PASS * 100)}


@router.get("/labs/{key}")
def open_lab(key: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    lab = _lab(key)
    item = _states(pid).get(key)
    state = item["state"] if item else labs.fresh()
    out = {**labs.brief(lab), "evidence": lab["files"], "facts": labs.facts(lab, state), "at": len(state["results"]),
           "tries": state["tries"], "best": item["best"] if item else None, "question": None, "report": None}
    if labs.done(state, lab):
        out["report"] = _report(pid, lab, state)
    else:
        out["question"] = labs.question(lab, out["at"], str(pid))
        if state["tries"]:
            out["hint"] = lab["steps"][out["at"]].get("hint") or None
    return out


def _report(pid: int, lab: dict[str, Any], state: dict[str, Any]) -> dict[str, Any]:
    score = labs.score(state, lab)
    return {"score": score, "passed": score >= labs.PASS * 100, "closing": lab["closing"],
            "first_try": sum(p == labs.FIRST for p in state["results"]),
            "techniques": learn._techniques(labs.techniques(lab)), "rival": field.rival(lab["chapter"])}


@router.post("/labs/{key}/answer")
def answer_lab(key: str, payload: LabAnswer, pid: int = Depends(player_id)) -> dict[str, Any]:
    lab = _lab(key)
    item = _states(pid).get(key) or {"state": labs.fresh(), "best": None, "done_at": None}
    state = item["state"]
    if payload.step != len(state["results"]):
        raise HTTPException(409, "Bu adım başka bir sekmede ilerledi; dosyayı yeniden aç.")
    state, result = labs.answer(lab, state, payload.answer)
    best, done_at, reward, before = item["best"], item["done_at"], None, None
    finished = labs.done(state, lab)
    if finished:
        before = learn.rank_state(pid)["now"]["key"]
        score = labs.score(state, lab)
        best, done_at = max(score, best or 0), time.time()
    _save_lab(pid, key, state, best, done_at)
    out = {**result, "at": len(state["results"]), "question": None, "report": None}
    if finished:
        out["report"] = _report(pid, lab, state)
        if out["report"]["passed"]:
            reward = _reward(pid, lab)
        now = learn.rank_state(pid)["now"]
        out["rank_up"] = now if now["key"] != before else None
    elif not result["retry"]:
        out["question"] = labs.question(lab, out["at"], str(pid))
    out["reward"] = reward
    return out


def _reward(pid: int, lab: dict[str, Any]) -> Any:
    mark = f"dosya:{lab['key']}"
    if db().query_one("SELECT 1 FROM campaign_ledger WHERE player_id = ? AND kind = 'lesson' AND mission_key = ?", (pid, mark)):
        return None
    return campaign.post(db(), pid, LAB_REWARD, f"Dosya kapandı: {lab['title']}", "lesson", mission_key=mark)


@router.post("/labs/{key}/restart")
def restart_lab(key: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Dosyayi bastan ac. En iyi puan kalir."""
    _lab(key)
    item = _states(pid).get(key)
    if item:
        _save_lab(pid, key, labs.fresh(), item["best"], item["done_at"])
    return open_lab(key, pid)


# ---------------------------------------------------------------- olcum


def _tests(pid: int) -> list[dict[str, Any]]:
    return [{**dict(r), "topics": json.loads(r["topics"])} for r in db().query(
        "SELECT form, score, total, topics, cards, at FROM learn_tests WHERE player_id = ? ORDER BY id", (pid,))]


@router.get("/test")
def get_test(pid: int = Depends(player_id)) -> dict[str, Any]:
    taken = _tests(pid)
    form = progress.form_for(pid, len(taken))
    return {"form": form, "questions": progress.sheet(form, f"{pid}:{len(taken)}"), "unknown": progress.UNKNOWN, "taken": len(taken)}


@router.post("/test")
def post_test(payload: TestAnswers, pid: int = Depends(player_id)) -> dict[str, Any]:
    if payload.form != progress.form_for(pid, len(_tests(pid))):
        raise HTTPException(409, "Bu ölçüm zaten kaydedildi.")
    result = progress.mark(payload.form, payload.answers)
    learned = sum(1 for c in academy._index() if academy.learned(learn._rows(pid), c))
    db().execute("INSERT INTO learn_tests(player_id, form, score, total, topics, cards, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                 (pid, result["form"], result["score"], result["total"], json.dumps(result["topics"]), learned, time.time()))
    return measure(pid)


@router.get("/measure")
def measure(pid: int = Depends(player_id)) -> dict[str, Any]:
    """Ogrenme olcumu: sinavlar, gecikmeli hatirlama, dosyalar, basamak."""
    rows, taken = learn._rows(pid), _tests(pid)
    events = [dict(r) for r in db().query("SELECT correct, gap_days FROM learn_events WHERE player_id = ?", (pid,))]
    boards = learn.drilled(pid)
    learned = sum(1 for c in academy._index() if academy.learned(rows, c))
    return {"tests": taken, "topics": progress.topics(), "recall": progress.recall(events), "rank": learn.rank_state(pid, rows),
            "cards": {"learned": learned, "total": len(academy._index()),
                      "strong": sum((r.get("interval_days") or 0) >= academy.STRONG_DAYS for k, r in rows.items() if k in academy._index())},
            "drills": {"solved": sum(boards.values()), "total": len(drills.keys())},
            "labs": [{"title": lab["title"], "best": learn.lab_best(pid).get(lab["key"])} for lab in labs.everything()]}


# ---------------------------------------------------------------- rakiple bag


@router.get("/field/{adversary_id}")
def field_notes(adversary_id: str, pid: int = Depends(player_id)) -> dict[str, Any]:
    """Bu rakibe karsi oynamadan once: Ogren'den tanidigin teknikleri ve bir hatirlama sorusu."""
    record = adversary.get(adversary_id)
    if record is None:
        raise HTTPException(404, "Böyle bir düşman yok.")
    rows = learn._rows(pid)
    found = field.known(record["id"], rows)
    names = {t["id"]: t for t in learn._techniques([t["id"] for t in found["techniques"]])}
    card = None
    if found["card"]:
        card = academy.public_card(found["card"], int(rows[found["card"]].get("seen") or 0))
        card["text"] = None
    return {"adversary": record["id"], "name": record["name"], "total": found["total"], "card": card,
            "techniques": [{**t, "name": names[t["id"]]["name"], "summary_tr": names[t["id"]]["summary_tr"],
                            "url": names[t["id"]]["url"]} for t in found["techniques"]]}

"""Ogrenme hikayesi uclari: akis, cevap, karar, alet dolabi, defter."""

from __future__ import annotations

import time
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from training import academy, campaign, drills, field, labs, progress
from web.deps import db, player_id
from web.routes.techniques import technique_brief

router = APIRouter(prefix="/api/learn", tags=["learn"])

#: Bir sahneyi bitirmenin sefer bakiyesine katkisi (bir kez).
CHAPTER_REWARD = 8


class AnswerRequest(BaseModel):
    card: str = Field(max_length=60)
    answer: Any = None
    ms: Optional[int] = Field(default=None, ge=0, le=3_600_000)


class DecideRequest(BaseModel):
    chapter: str = Field(max_length=40)
    hat: str = Field(pattern="^(siyah|gri|beyaz)$")


def _rows(pid: int) -> dict[str, dict[str, Any]]:
    return {r["card_id"]: dict(r) for r in db().query("SELECT * FROM learn_cards WHERE player_id = ?", (pid,))}


def _choices(pid: int) -> list[dict[str, Any]]:
    return [dict(r) for r in db().query("SELECT chapter, hat, made_at FROM learn_choices WHERE player_id = ? "
                                        "ORDER BY made_at, rowid", (pid,))]


def drilled(pid: int) -> dict[str, bool]:
    """Sahne -> tahta gorevi cozuldu mu (False: atlandi)."""
    return {r["chapter"]: bool(r["solved"]) for r in db().query("SELECT chapter, solved FROM learn_drills WHERE player_id = ?", (pid,))}


def lab_best(pid: int) -> dict[str, int]:
    return {r["lab"]: int(r["best"]) for r in db().query(
        "SELECT lab, best FROM learn_labs WHERE player_id = ? AND best IS NOT NULL", (pid,))}


def rank_state(pid: int, rows: Optional[dict[str, dict[str, Any]]] = None) -> dict[str, Any]:
    solved = [k for k, ok in drilled(pid).items() if ok]
    return progress.ranks(rows if rows is not None else _rows(pid), _choices(pid), solved, lab_best(pid))


def _midnight(now: float) -> float:
    return datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def _today(rows: dict[str, dict[str, Any]], now: float) -> tuple[int, int]:
    start = _midnight(now)
    new = sum(1 for r in rows.values() if (r.get("first_at") or 0) >= start)
    again = sum(1 for r in rows.values() if (r.get("last_at") or 0) >= start > (r.get("first_at") or start))
    return new, again


def _techniques(ids: list[str]) -> list[dict[str, Any]]:
    out = []
    for tid in ids:
        brief = technique_brief(tid)
        out.append({"id": tid, "name": brief.get("name_en"), "summary_tr": brief.get("summary_tr"), "url": brief.get("url")})
    return out


def _chapter_row(item: dict[str, Any], rows: dict[str, dict[str, Any]], made: dict[str, str],
                 boards: Optional[dict[str, bool]] = None, best: Optional[dict[str, int]] = None) -> dict[str, Any]:
    cards = item["cards"]
    lab = labs.for_chapter(item["key"])
    return {"key": item["key"], "act": item["act"], "when": item["when"], "title": item["title"], "goal": item["goal"],
            "total": len(cards), "learned": sum(academy.learned(rows, c["id"]) for c in cards),
            "strong": sum((rows.get(c["id"], {}).get("interval_days") or 0) >= academy.STRONG_DAYS for c in cards),
            "hat": made.get(item["key"]), "drill": (boards or {}).get(item["key"]),
            "lab": {**labs.brief(lab), "best": (best or {}).get(lab["key"])} if lab else None}


@router.get("")
def overview(pid: int = Depends(player_id)) -> dict[str, Any]:
    now = time.time()
    rows, choices = _rows(pid), _choices(pid)
    made = {c["chapter"]: c["hat"] for c in choices}
    boards, best = drilled(pid), lab_best(pid)
    chapters = [_chapter_row(c, rows, made, boards, best) for c in academy.story()["chapters"]]
    state = academy.character(choices, rows)
    new, again = _today(rows, now)
    upcoming = sorted(r["due_at"] for r in rows.values() if r.get("due_at") and r["due_at"] > now)
    taken = [dict(r) for r in db().query("SELECT cards FROM learn_tests WHERE player_id = ? ORDER BY id", (pid,))]
    known = sum(c["learned"] for c in chapters)
    return {"rank": progress.ranks(rows, choices, [k for k, ok in boards.items() if ok], best),
            "test": progress.should_test(taken, known, academy.ending(choices, state) is not None),
            "title": academy.story()["title"], "acts": academy.story()["acts"], "chapters": chapters, "character": state,
            "ending": academy.ending(choices, state), "due": len(academy.due(rows, now)),
            "next_due_at": upcoming[0] if upcoming else None, "today": {"new": new, "reviews": again},
            "learned": sum(c["learned"] for c in chapters), "total": sum(c["total"] for c in chapters),
            "strong": sum(c["strong"] for c in chapters), "started": bool(rows),
            "current": next((c["key"] for c in chapters if c["learned"] < c["total"] or not c["hat"]), None)}


@router.get("/next")
def next_item(pid: int = Depends(player_id), mode: str = Query(default="akis", pattern="^(akis|tekrar)$"),
              chapter: Optional[str] = Query(default=None, max_length=40)) -> dict[str, Any]:
    if chapter is not None and academy.chapter(chapter) is None:
        raise HTTPException(404, "Sahne bulunamadı.")
    now = time.time()
    rows, choices = _rows(pid), _choices(pid)
    new, again = _today(rows, now)
    item = academy.next_item(rows, choices, now, new_today=new, reviews_today=again, mode=mode, chapter_key=chapter,
                             drills=drills.keys(), drilled=drilled(pid))
    state = academy.character(choices, rows)
    out: dict[str, Any] = {"kind": item["kind"], "today": {"new": new, "reviews": again},
                           "due": len(academy.due(rows, now))}
    if item["kind"] in ("new", "review"):
        row = rows.get(item["card"], {})
        out["card"] = academy.public_card(item["card"], int(row.get("seen") or 0))
        out["card"]["techniques"] = _techniques(out["card"]["ttp"])
        if item["kind"] == "review":
            out["card"]["text"] = None  # once hatirla; metin cevapla gelir
    if item.get("chapter"):
        key = item["chapter"]
        data = academy.INQUIRY_SCENE if key == academy.INQUIRY else academy.chapter(key)
        made = {c["chapter"]: c["hat"] for c in choices}
        out["chapter"] = ({"key": key, "when": data["when"], "title": data["title"]} if key == academy.INQUIRY
                          else _chapter_row(data, rows, made))
        if item["kind"] == "new" and item["opening"]:
            out["opening"] = academy.intro(data, state["hat"])
        if item["kind"] == "drill":
            out["drill"] = drills.public(key)
        if item["kind"] == "decision":
            out["decision"] = academy.scene(data)
            out["character"] = state
    return out


@router.post("/answer")
def answer(payload: AnswerRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    if not academy.exists(payload.card):
        raise HTTPException(404, "Kart bulunamadı.")
    now = time.time()
    database = db()
    with database.tx() as conn:
        found = conn.execute("SELECT * FROM learn_cards WHERE player_id = ? AND card_id = ?", (pid, payload.card)).fetchone()
        row = dict(found) if found else None
        seen = int((row or {}).get("seen") or 0)
        result = academy.grade(payload.card, payload.answer, seen)
        # Zamani gelmeden yinelenen dogru cevap araligi sisirmez; yalnizca alistirmadir.
        early = bool(row and seen and row["due_at"] and row["due_at"] > now and result["correct"])
        plan = academy.advance(row, result["correct"], now, payload.ms)
        gap = (now - row["last_at"]) / academy.DAY if seen and row["last_at"] else None
        conn.execute("INSERT INTO learn_events(player_id, card_id, at, correct, gap_days) VALUES (?, ?, ?, ?, ?)",
                     (pid, payload.card, now, int(result["correct"]), gap))
        if not early:
            keys = ("reps", "lapses", "ease", "interval_days", "due_at", "first_at", "last_at", "seen", "correct")
            conn.execute(f"INSERT OR REPLACE INTO learn_cards(player_id, card_id, {', '.join(keys)}) "
                         f"VALUES (?, ?, {', '.join('?' * len(keys))})", (pid, payload.card, *[plan[k] for k in keys]))
            for extra in academy.tool_cards(payload.card) if not seen else ():
                conn.execute("INSERT OR IGNORE INTO learn_cards(player_id, card_id, due_at) VALUES (?, ?, ?)",
                             (pid, extra, now + academy.TOOL_DELAY_DAYS * academy.DAY))
    card = academy.public_card(payload.card, seen)
    out = {**result, "practice": early, "next_in": None if early else plan["next_in"],
           "text": card["text"], "sources": card["sources"]}
    if payload.card.startswith(academy.TOOL_PREFIX):
        tool = academy.tool(payload.card[len(academy.TOOL_PREFIX):])
        out["tool"] = {**tool, "technique": _techniques([tool["ttp"]])[0] if tool.get("ttp") else None}
    home = card.get("chapter")
    if home and not seen:
        out["reward"] = _reward(pid, home["key"])
    return out


def _reward(pid: int, key: str) -> Optional[dict[str, Any]]:
    """Kartlari ve karari tamamlanan sahne bakiyeye bir kez puan ekler."""
    item = academy.chapter(key)
    rows = _rows(pid)
    if item is None or not all(academy.learned(rows, c["id"]) for c in item["cards"]):
        return None
    database = db()
    if not database.query_one("SELECT 1 FROM learn_choices WHERE player_id = ? AND chapter = ?", (pid, key)):
        return None
    mark = f"ders:{key}"
    if database.query_one("SELECT 1 FROM campaign_ledger WHERE player_id = ? AND kind = 'lesson' AND mission_key = ?",
                          (pid, mark)):
        return None
    return campaign.post(database, pid, CHAPTER_REWARD, f"Sahne tamamlandı: {item['title']}", "lesson", mission_key=mark)


@router.post("/decide")
def decide(payload: DecideRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    option = academy.option_for(payload.chapter, payload.hat)
    if option is None:
        raise HTTPException(404, "Bu karar bulunamadı.")
    before = academy.character(_choices(pid), _rows(pid))
    if payload.chapter == academy.INQUIRY and not academy.inquiry_open(_choices(pid), before):
        raise HTTPException(409, "Açık bir soruşturma yok.")
    with db().tx() as conn:
        cur = conn.execute("INSERT OR IGNORE INTO learn_choices(player_id, chapter, hat, made_at) VALUES (?, ?, ?, ?)",
                           (pid, payload.chapter, payload.hat, time.time()))
        if not cur.rowcount:
            raise HTTPException(409, "Bu sahnede kararını verdin.")
    choices, rows = _choices(pid), _rows(pid)
    after = academy.character(choices, rows)
    scene = academy.INQUIRY_SCENE if payload.chapter == academy.INQUIRY else academy.chapter(payload.chapter)["decision"]
    return {"chosen": {**option, "technique": _techniques([option["ttp"]])[0] if option.get("ttp") else None},
            "others": [{"hat": o["hat"], "t": o["t"], "out": o["out"]} for o in scene["options"] if o["hat"] != payload.hat],
            "before": {k: before[k] for k in ("itibar", "para", "iz")}, "character": after,
            "ending": academy.ending(choices, after), "inquiry": academy.inquiry_open(choices, after),
            "reward": _reward(pid, payload.chapter), "practice": _practice(pid, payload.chapter)}


def _practice(pid: int, key: str) -> Optional[dict[str, Any]]:
    """Sahneden hemen sonra uygulama: dosya masasi ve bu teknikleri kullanan gercek bir rakip."""
    if key == academy.INQUIRY:
        return None
    lab = labs.for_chapter(key)
    return {"lab": {**labs.brief(lab), "best": lab_best(pid).get(lab["key"])} if lab else None, "rival": field.rival(key)}


@router.post("/restart")
def restart(pid: int = Depends(player_id)) -> dict[str, Any]:
    """Ayni hikayeyi baska sapkayla oynamak icin kararlar silinir; ogrenilen kartlar kalir."""
    db().execute("DELETE FROM learn_choices WHERE player_id = ?", (pid,))
    return overview(pid)


@router.get("/tools")
def tool_cabinet(pid: int = Depends(player_id)) -> dict[str, Any]:
    rows = _rows(pid)
    items = []
    for tool in academy.tools()["tools"]:
        items.append({**tool, "technique": _techniques([tool["ttp"]])[0] if tool.get("ttp") else None,
                      "attack_url": f"https://attack.mitre.org/software/{tool['attack']}/" if tool.get("attack") else None,
                      "known": f"{academy.TOOL_PREFIX}{tool['id']}" in rows})
    return {"jobs": academy.tools()["jobs"], "tools": items}


@router.get("/notes")
def notes(pid: int = Depends(player_id)) -> dict[str, Any]:
    """Defter: ogrenilen kartlarin metni ve kaynaklari, sahne sahne."""
    rows = _rows(pid)
    out = []
    for item in academy.story()["chapters"]:
        cards = [{"id": c["id"], "lens": c["lens"], "title": c["title"], "text": c["text"],
                  "sources": academy.sources(c.get("src", [])), "techniques": _techniques(c.get("ttp", [])),
                  "due_at": rows[c["id"]]["due_at"], "interval_days": rows[c["id"]]["interval_days"]}
                 for c in item["cards"] if academy.learned(rows, c["id"])]
        if cards:
            out.append({"key": item["key"], "title": item["title"], "cards": cards, "total": len(item["cards"])})
    return {"chapters": out}

"""Bulmacalar (Tatbikat) ve acilis repertuari (Doktrin)."""

from __future__ import annotations

from typing import Any, Optional

import chess
from fastapi import APIRouter, Depends, HTTPException, Query

from core.openings_tr import tr_opening
from pydantic import BaseModel, Field

from ingest import pipeline
from training import puzzles as puzzles_mod
from training import repertoire as repertoire_mod
from training import srs
from web.deps import db, player_id
from web.presenters import legal_map

router = APIRouter(prefix="/api", tags=["training"])


class PuzzleMove(BaseModel):
    uci: str
    step: int = Field(default=0, ge=0, le=10)
    ms_spent: Optional[int] = Field(default=None, ge=0)
    hints_used: int = Field(default=0, ge=0, le=3)


class AnswerRequest(BaseModel):
    uci: str
    ms_spent: Optional[int] = Field(default=None, ge=0)
    hints_used: int = Field(default=0, ge=0, le=3)


class PuzzleGenRequest(BaseModel):
    limit: int = Field(default=20, ge=1, le=80)
    skills: list[str] = Field(default_factory=list)
    last_games: int = Field(default=40, ge=1, le=500)
    profile: str = Field(default="standard", pattern="^(standard|deep)$")


class RepertoireRequest(BaseModel):
    query: Optional[str] = None
    uci: Optional[list[str]] = None
    color: str = Field(default="white", pattern="^(white|black)$")
    name: Optional[str] = Field(default=None, max_length=60)
    max_depth: int = Field(default=20, ge=6, le=40)
    opponent_branches: int = Field(default=2, ge=1, le=4)
    max_lines: int = Field(default=20, ge=2, le=60)


def _schedule(item: dict[str, Any], correct: bool, ms: Optional[int], hints: int) -> srs.Schedule:
    return srs.review(item.get("reps") or 0, item.get("lapses") or 0, item.get("ease") or 2.5,
                      item.get("interval_days") or 0.0, correct, ms, hints)


# ---------------------------------------------------------------- bulmaca


@router.get("/puzzles/next")
def next_puzzle(pid: int = Depends(player_id), skill: Optional[str] = None,
                theme: Optional[str] = None, exclude: Optional[str] = None) -> dict[str, Any]:
    database = db()
    skip = [int(x) for x in exclude.split(",") if x.isdigit()] if exclude else []
    due = database.due_puzzles(pid, limit=1, skill=skill, theme=theme, exclude=skip)
    counts = database.count_puzzles(pid)
    if not due:
        return {"puzzle": None, "counts": counts, "next_due_at": database.next_due_at(pid, "puzzle"),
                "message": ("Henüz bulmaca yok. Oyunlarından bulmaca üretebilirsin." if counts["total"] == 0
                            else "Şu an tekrarı gelen bulmaca yok.")}
    puzzle = puzzles_mod.to_api(due[0])
    puzzle["legal_moves"] = legal_map(chess.Board(puzzle["fen"]))
    return {"puzzle": puzzle, "counts": counts, "streak": database.streak(pid, "puzzle")}


def _get_puzzle(pid: int, puzzle_id: int) -> dict[str, Any]:
    puzzle = db().get_puzzle(puzzle_id, pid)
    if puzzle is None:
        raise HTTPException(404, "Bulmaca bulunamadı.")
    return puzzle


@router.post("/puzzles/{puzzle_id}/move")
def puzzle_move(puzzle_id: int, payload: PuzzleMove, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    puzzle = _get_puzzle(pid, puzzle_id)
    result = puzzles_mod.check_move(puzzle, payload.uci, payload.step)
    out: dict[str, Any] = {"result": result}
    if result.get("reason") in ("illegal", "invalid"):
        return out
    if result.get("reply") and not result.get("done"):
        board = puzzles_mod.position_at(puzzle, payload.step + 1)
        out["position"] = {"fen": board.fen(), "legal_moves": legal_map(board)}
        return out
    # Bulmaca bitti: ilk sonucu kaydet (tekrar kayit SRS'i bozamaz).
    schedule = _schedule(puzzle, bool(result["correct"]), payload.ms_spent, payload.hints_used)
    recorded = database.record_review("puzzle", puzzle_id, pid, bool(result["correct"]), schedule.ease,
                                      schedule.interval_days, schedule.reps, schedule.lapses,
                                      ms_spent=payload.ms_spent, skill=puzzle.get("skill"))
    out.update({
        "schedule": schedule.to_dict() if recorded else None,
        "recorded": recorded,
        "solution": puzzles_mod.to_api(puzzle, reveal=True),
        "streak": database.streak(pid, "puzzle"),
    })
    return out


@router.get("/puzzles/{puzzle_id}/hint")
def puzzle_hint(puzzle_id: int, step: int = Query(default=0, ge=0), tier: int = Query(default=1, ge=1, le=3),
                pid: int = Depends(player_id)) -> dict[str, Any]:
    return puzzles_mod.hint(_get_puzzle(pid, puzzle_id), step, tier)


@router.post("/puzzles/{puzzle_id}/reveal")
def puzzle_reveal(puzzle_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    puzzle = _get_puzzle(pid, puzzle_id)
    schedule = _schedule(puzzle, False, None, 3)
    recorded = database.record_review("puzzle", puzzle_id, pid, False, schedule.ease,
                                      schedule.interval_days, schedule.reps, schedule.lapses,
                                      skill=puzzle.get("skill"))
    return {"solution": puzzles_mod.to_api(puzzle, reveal=True), "recorded": recorded,
            "schedule": schedule.to_dict() if recorded else None}


@router.post("/puzzles/generate")
def generate_puzzles(payload: PuzzleGenRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    manager = pipeline.job_manager()
    existing = manager.find_active(pid, "puzzles")
    if existing is not None:
        return {"job": existing.to_dict()}
    job = manager.create(pid, "puzzles", "Bulmaca üretimi")

    def work(j: pipeline.Job) -> dict[str, Any]:
        j.message = "Hatalı hamlelerin taranıyor; her aday motorla doğrulanıyor…"
        result = puzzles_mod.generate(db(), pid, limit=payload.limit, last_games=payload.last_games,
                                      profile=payload.profile, skills=payload.skills or None,
                                      progress=j.report, stop=j.stop)
        return {**result, "message": f"{result['added']} bulmaca eklendi; {result['checked']} aday "
                                     f"denetlendi, {result['rejected']} tanesi belirsiz olduğu için elendi."}

    manager.run(job, work, serial_key="puzzles")
    return {"job": job.to_dict()}


@router.get("/puzzles/stats")
def puzzle_stats(pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    return {"counts": database.count_puzzles(pid), "themes": database.puzzle_theme_counts(pid),
            "reviews": database.review_stats(pid, days=30), "streak": database.streak(pid, "puzzle"),
            "today": database.reviews_today(pid, "puzzle"),
            "next_due_at": database.next_due_at(pid, "puzzle")}


# ---------------------------------------------------------------- repertuar


@router.get("/repertoire/search")
def search_openings(q: str = Query(min_length=1, max_length=80),
                    limit: int = Query(default=20, ge=1, le=60)) -> dict[str, Any]:
    return {"results": repertoire_mod.search(q, limit=limit)}


@router.get("/repertoire/catalog")
def opening_catalog(min_variations: int = Query(default=3, ge=1, le=50)) -> dict[str, Any]:
    """Aramadan gezilebilen acilis katalogu (aile -> varyantlar)."""
    from core.openings import book

    families = [f for f in book().catalog() if int(f["count"]) >= min_variations]
    return {"families": families}


@router.get("/repertoire")
def list_repertoires(pid: int = Depends(player_id)) -> dict[str, Any]:
    return {"repertoires": [_tr_rep(r) for r in db().list_repertoires(pid)]}


def _tr_rep(rep: Any) -> dict[str, Any]:
    """Eski kayitlardaki Ingilizce repertuar adlari okunurken Turkcelesir."""
    data = dict(rep)
    data["name"] = tr_opening(data.get("name"))
    if data.get("notes"):
        data["notes"] = tr_opening(data["notes"])
    if data.get("opening_name"):
        data["opening_name"] = tr_opening(data["opening_name"])
    return data


@router.post("/repertoire")
def create_repertoire(payload: RepertoireRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    if not payload.query and not payload.uci:
        raise HTTPException(400, "Açılış adı ya da hat gerekli.")
    result = repertoire_mod.build_from_query(
        db(), pid, query=payload.query or "", color=payload.color, name=payload.name,
        max_depth=payload.max_depth, opponent_branches=payload.opponent_branches,
        max_lines=payload.max_lines, uci=payload.uci,
    )
    if result.get("error"):
        raise HTTPException(400, result["error"])
    return result


@router.post("/repertoire/auto")
def auto_repertoire(color: str = Query(default="white", pattern="^(white|black)$"),
                    top_n: int = Query(default=2, ge=1, le=5),
                    pid: int = Depends(player_id)) -> dict[str, Any]:
    return {"built": repertoire_mod.build_from_history(db(), pid, color=color, top_n=top_n)}


@router.delete("/repertoire/{repertoire_id}")
def delete_repertoire(repertoire_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    if not db().delete_repertoire(repertoire_id, pid):
        raise HTTPException(404, "Repertuar bulunamadı.")
    return {"ok": True}


@router.get("/repertoire/{repertoire_id}/lines")
def repertoire_lines(repertoire_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    rep = db().get_repertoire(repertoire_id, pid)
    if rep is None:
        raise HTTPException(404, "Repertuar bulunamadı.")
    return {"repertoire": _tr_rep(rep), "lines": repertoire_mod.lines_of(db(), repertoire_id, pid)}


@router.get("/repertoire/drill/next")
def next_drill(pid: int = Depends(player_id), repertoire_id: Optional[int] = None,
               exclude: Optional[str] = None) -> dict[str, Any]:
    database = db()
    skip = [int(x) for x in exclude.split(",") if x.isdigit()] if exclude else []
    cards = database.due_drill_cards(pid, repertoire_id=repertoire_id, limit=1, exclude=skip)
    if not cards:
        return {"card": None, "next_due_at": database.next_due_at(pid, "drill"),
                "message": ("Henüz repertuar yok. Bir açılış seçip kur." if not database.list_repertoires(pid)
                            else "Şu an tekrarı gelen kart yok.")}
    card = repertoire_mod.card_to_api(cards[0])
    card["legal_moves"] = legal_map(chess.Board(card["fen"]))
    return {"card": card}


@router.post("/repertoire/drill/{card_id}/answer")
def answer_drill(card_id: int, payload: AnswerRequest, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    card = database.get_drill_card(card_id, pid)
    if card is None:
        raise HTTPException(404, "Kart bulunamadı.")
    result = repertoire_mod.check_card(card, payload.uci)
    if result.get("reason") in ("illegal", "invalid"):
        # Yasal olmayan girdi bir unutma sayilmaz.
        return {"result": result, "schedule": None, "recorded": False,
                "expected": None, "context": None}
    schedule = _schedule(card, bool(result["correct"]), payload.ms_spent, payload.hints_used)
    recorded = database.record_review("drill", card_id, pid, bool(result["correct"]), schedule.ease,
                                      schedule.interval_days, schedule.reps, schedule.lapses,
                                      ms_spent=payload.ms_spent, skill="opening")
    return {"result": result, "schedule": schedule.to_dict() if recorded else None, "recorded": recorded,
            "expected": {"uci": card["expected_uci"], "san": card["expected_san"]},
            "context": {"line_san": card.get("line_san"), "opening_name": tr_opening(card.get("opening_name")),
                        "eco": card.get("eco")}}


@router.post("/repertoire/drill/{card_id}/reveal")
def reveal_drill(card_id: int, pid: int = Depends(player_id)) -> dict[str, Any]:
    database = db()
    card = database.get_drill_card(card_id, pid)
    if card is None:
        raise HTTPException(404, "Kart bulunamadı.")
    schedule = _schedule(card, False, None, 3)
    recorded = database.record_review("drill", card_id, pid, False, schedule.ease, schedule.interval_days,
                                      schedule.reps, schedule.lapses, skill="opening")
    return {"expected": {"uci": card["expected_uci"], "san": card["expected_san"]}, "recorded": recorded}

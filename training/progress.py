"""Basamaklar ve olcum: cirakliktan istihbarat masasi sefligine, ve ogretmenin gercekten ise yarayip yaramadigi.

Basamak perdelere baglidir; her biri o perdenin kartlarini, kararlarini, tahta gorevlerini ve dosyalarini ister.
Olcum iki kaynaktan gelir: es deger iki formlu kisa sinav (``learn/test.json``) ve en az bir gun sonra ilk
denemede hatirlama orani (``learn_events``).
"""

from __future__ import annotations

import json
import os
import random
from functools import lru_cache
from typing import Any, Iterable, Optional

from training import academy, drills, labs

RANKS = (
    {"key": "cirak", "title": "Çırak", "text": "Oltayı tanır, neyi sormaması gerektiğini bilir."},
    {"key": "iz-surucu", "title": "İz sürücü", "text": "Tek bir adresten, dokunmadan bütün ağı çıkarır."},
    {"key": "analist", "title": "Analist", "text": "Kayıttan saldırının adını koyar, yöntemini açıklar."},
    {"key": "avci", "title": "Avcı", "text": "Alarm beklemez; ağın sessizliğinden iz bulur."},
    {"key": "sef", "title": "İstihbarat masası şefi", "text": "Kanıtı tartar, olasılığı söyler, raporun altına imza atar."},
)
START = {"key": "aday", "title": "Aday", "text": "Masan hazır. Hiçbir şey bilmen gerekmiyor."}
UNKNOWN = "bilmiyorum"
#: Yeniden olcum icin: bu kadar yeni kart ya da hikayenin bitmesi.
RETEST_CARDS = 60
DAY = 86400.0


@lru_cache(maxsize=1)
def questions() -> list[dict[str, Any]]:
    with open(os.path.join(academy.ROOT, "test.json"), encoding="utf-8") as fh:
        return json.load(fh)["questions"]


# ---------------------------------------------------------------- basamaklar


def ranks(rows: dict[str, dict[str, Any]], choices: list[dict[str, Any]], solved: Iterable[str],
          lab_scores: dict[str, int]) -> dict[str, Any]:
    """Her basamak icin dort sart (kart, karar, tahta, dosya) ve su anki basamak."""
    made, solved = {c["chapter"] for c in choices}, set(solved)
    out, reached, open_so_far = [], dict(START), True
    for act, rank in zip(academy.story()["acts"], RANKS):
        chapters = [c for c in academy.story()["chapters"] if c["act"] == act["key"]]
        keys = [c["key"] for c in chapters]
        cards = [c["id"] for item in chapters for c in item["cards"]]
        files = [lab for lab in labs.everything() if lab["chapter"] in keys]
        boards = [k for k in keys if drills.get(k)]
        needs = [
            {"key": "kart", "label": "Kart", "have": sum(academy.learned(rows, c) for c in cards), "total": len(cards)},
            {"key": "tahta", "label": "Tahta görevi", "have": sum(k in solved for k in boards), "total": len(boards)},
            {"key": "karar", "label": "Karar", "have": sum(k in made for k in keys), "total": len(keys)},
            {"key": "dosya", "label": "Dosya", "have": sum(lab_scores.get(f["key"], 0) >= labs.PASS * 100 for f in files),
             "total": len(files)},
        ]
        done = all(n["have"] >= n["total"] for n in needs)
        open_so_far = open_so_far and done
        if open_so_far:
            reached = dict(rank)
        out.append({**rank, "act": act["key"], "done": done, "needs": needs})
    following = next((r for r in out if not r["done"]), None)
    return {"now": reached, "next": following, "ranks": out}


# ---------------------------------------------------------------- olcum


def form_for(player_id: int, taken: int) -> str:
    """Iki form donusumlu; hangi formla baslanacagi kisiye gore degisir (formlarin zorluk farki ortalansin)."""
    return "ab"[(player_id + taken) % 2]


def sheet(form: str, seed: str) -> list[dict[str, Any]]:
    """Cevapsiz sorular. Sik sirasi karisik; ``id`` siktir, dogruluk bilgisi tasimaz."""
    out = []
    for item in questions():
        if item["form"] != form:
            continue
        options = [item["right"], *item["wrong"]]
        random.Random(f"{seed}:{item['id']}").shuffle(options)
        out.append({"id": item["id"], "topic": item["topic"], "act": item["act"], "q": item["q"], "options": options})
    return out


def mark(form: str, answers: dict[str, str]) -> dict[str, Any]:
    """Sonuc: toplam ve konu konu. Hangi sikkin dogru oldugu soylenmez; yoksa ikinci olcum bir sey olcmezdi."""
    items = [q for q in questions() if q["form"] == form]
    topics = {q["topic"]: answers.get(q["id"]) == q["right"] for q in items}
    return {"form": form, "total": len(items), "score": sum(topics.values()), "topics": topics}


def topics() -> list[dict[str, str]]:
    names = {"oltalama": "Oltalama", "aktor": "Aktörü tanımak", "katmanlar": "Ağın katmanları", "osint": "Açık kaynak",
             "web": "Web saldırısı", "parola": "Parola saldırıları", "zincir": "Saldırı zinciri", "sinyal": "Ağ sinyali",
             "fidye": "Fidye ve yedek", "rapor": "Atıf ve rapor"}
    return [{"key": k, "name": n} for k, n in names.items()]


def recall(events: Iterable[dict[str, Any]]) -> dict[str, Any]:
    """Gecikmeli hatirlama: en az bir gun aradan sonra, metni gormeden verilen cevaplar."""
    bands = {"1-3": [1, 3], "3-7": [3, 7], "7+": [7, 1e9]}
    out = {name: {"total": 0, "right": 0} for name in bands}
    for event in events:
        gap = event.get("gap_days")
        if gap is None or gap < 1:
            continue
        name = next(n for n, (low, high) in bands.items() if low <= gap < high)
        out[name]["total"] += 1
        out[name]["right"] += int(bool(event["correct"]))
    total, right = sum(b["total"] for b in out.values()), sum(b["right"] for b in out.values())
    return {"total": total, "right": right, "rate": round(100 * right / total) if total else None, "bands": out}


def should_test(taken: list[dict[str, Any]], learned: int, finished: bool) -> Optional[str]:
    """``ilk``: hic olculmedi; ``son``: yeterince ilerlendi, fark olculebilir."""
    if not taken:
        return "ilk" if learned < 10 else None
    gained = learned - int(taken[-1].get("cards") or 0)
    return "son" if gained >= RETEST_CARDS or (finished and gained > 0) else None

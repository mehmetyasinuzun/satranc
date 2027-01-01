"""Ogrenme hikayesi: kisa bilgi kartlari, aralikli tekrar ve sapka kararlari.

Tek senaryo (``training/learn/story.json``, kurgu) bes perdeye ayrilmis sahnelerden olusur. Her sahne 15-20 saniyede
okunan kartlardan ve sonunda siyah/gri/beyaz bir karardan olusur. Kart ilk goruldugunde metniyle,
tekrarinda yalnizca sorusuyla gelir: once hatirla, sonra oku. Gercek araclar (``tools.json``) o araci
anlatan kart ogrenildikten bir gun sonra "hangi is, hangi alet?" sorusu olarak akisa karisir.

Bu modul veritabani bilmez; kayitlar sozluk olarak gelir (bkz. web/routes/learn.py).
"""

from __future__ import annotations

import json
import os
import random
from functools import lru_cache
from typing import Any, Iterable, Optional

from training import srs

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "learn")
HATS = ("siyah", "gri", "beyaz")
TOOL_PREFIX = "alet:"
DAY = 86400.0
#: Alet sorusu, onu anlatan kart ogrenildikten bu kadar gun sonra gelir.
TOOL_DELAY_DAYS = 1.0
#: Akista her ``MIX`` yeni kartta bir tekrar; birikmis tekrar ``BACKLOG``'u asarsa once tekrar biter.
MIX = 2
BACKLOG = 12
#: Iz bu esige gelince ic sorusturma sahnesi acilir.
HEAT_LIMIT = 70
INQUIRY = "sorusturma"
#: Beyaz sapkanin en iyi sonu icin gereken beyaz karar orani.
LEADER_SHARE = 0.7
#: Kart bu araliga ulasinca "oturdu" sayilir.
STRONG_DAYS = 7.0

#: Ic sorusturma: cok iz birakan oyuncunun onune bir kez gelir.
INQUIRY_SCENE: dict[str, Any] = {
    "key": INQUIRY, "when": "Beklenmedik toplantı", "title": "İç soruşturma",
    "q": "Denetim kayıtlarında adın çok geçiyor. Karşında Deniz, hukuk birimi ve boş bir tutanak var.",
    "options": [
        {"hat": "siyah", "t": "Suçu taşerona atarım.",
         "out": "Bir süre işe yaradı. Taşeronun avukatı saat kayıtlarını getirdi; şimdi iki dosyan var.",
         "attacker": "Başkasını öne itmek zaman kazandırır, aklamaz.",
         "defence": "Farklı sistemlerin saatleri yan yana gelince hikâye kendini düzeltir.",
         "effect": {"itibar": -20, "para": 0, "iz": -10}},
        {"hat": "gri", "t": "Avukatımı beklediğimi söyler, susarım.",
         "out": "Hakkını kullandın. Dosya açık kaldı ve erişimin kısıtlandı.",
         "attacker": "Kimse konuşmazsa soruşturma kayıtlara kalır. Kayıtlar sabırlıdır.",
         "defence": "Erişimi kısıtlamak suçlama değil, önlemdir.",
         "effect": {"itibar": -8, "para": 0, "iz": -20}},
        {"hat": "beyaz", "t": "Yaptıklarımı anlatır, aldığım parayı geri veririm.",
         "out": "Bedeli ağır oldu, ama verdiğin bilgi çetenin iki sunucusunu kapattı. Deniz: \"Buradan başlayabiliriz.\"",
         "attacker": "Çetenin en korktuğu şey, içlerinden birinin konuşmasıdır.",
         "defence": "Etkin pişmanlık ve iş birliği, hukukun da tanıdığı bir yoldur.",
         "effect": {"itibar": 10, "para": -1000, "iz": -50}},
    ],
}

ENDINGS: dict[str, dict[str, str]] = {
    "yakalandi": {"title": "Kelepçe", "hat": "siyah",
                  "text": "Sabah altıda kapı çaldı. Ne araçların ne zekân eksikti; kayıtlar sabırlıydı. TCK 243, 244 ve 136 artık ezberinde."},
    "kacak": {"title": "Kaçak", "hat": "siyah",
              "text": "Paran var, adın yok. Her kapı zilinde irkiliyorsun. Saldırgan gibi düşünmeyi öğrendin; şimdi seni senin gibi düşünen biri arıyor."},
    "kucuk": {"title": "Yarım kalmış suçlu", "hat": "siyah",
              "text": "Kazandığın, kaybettiğin itibarın yanında küçük kaldı. Aynı beceriyle izinli tarafta hem daha çok kazanır hem uyurdun."},
    "golge": {"title": "Gölgede yürüyen", "hat": "gri",
              "text": "Kimseye kötülük etmek istemedin, kimseden izin de almadın. Bulguların doğruydu, ama yarısı kullanılamadı. Yöntem, sonuç kadar önemli."},
    "donen": {"title": "Geri dönen", "hat": "beyaz",
              "text": "Karanlık tarafı içeriden gördün ve döndün. Saldırganı en iyi sen anlıyorsun. Güveni yeniden kazanmak, sızmaktan uzun sürüyor."},
    "kor": {"title": "İyi niyetli nöbetçi", "hat": "beyaz",
            "text": "Her kararın doğruydu. Ama saldırganın araçlarını yarım tanıyorsun; bilmediğin yolu kapatamazsın. Kırmızı kartlara dön, sonra yeniden nöbete."},
    "lider": {"title": "Siyah gibi düşünen beyaz", "hat": "beyaz",
              "text": "Yolu onun gözünden yürüdün, sonra o yolu kestin. Deniz masasını topluyor: istihbarat masası artık senin."},
    "analist": {"title": "Analist", "hat": "gri",
                "text": "Tek bir renge sığmadın. Kararların tartışılır, ama artık her birinin bedelini biliyorsun. Meslek tam da burada başlıyor."},
}


@lru_cache(maxsize=1)
def story() -> dict[str, Any]:
    with open(os.path.join(ROOT, "story.json"), encoding="utf-8") as fh:
        return json.load(fh)


@lru_cache(maxsize=1)
def tools() -> dict[str, Any]:
    with open(os.path.join(ROOT, "tools.json"), encoding="utf-8") as fh:
        return json.load(fh)


@lru_cache(maxsize=1)
def _index() -> dict[str, tuple[dict[str, Any], dict[str, Any]]]:
    return {card["id"]: (chapter, card) for chapter in story()["chapters"] for card in chapter["cards"]}


@lru_cache(maxsize=1)
def _tools() -> dict[str, dict[str, Any]]:
    return {t["id"]: t for t in tools()["tools"]}


def tool(tool_id: str) -> dict[str, Any]:
    return _tools()[tool_id]


def chapter(key: str) -> Optional[dict[str, Any]]:
    return next((c for c in story()["chapters"] if c["key"] == key), None)


def exists(card_id: str) -> bool:
    return card_id in _index() or (card_id.startswith(TOOL_PREFIX) and card_id[len(TOOL_PREFIX):] in _tools())


# ---------------------------------------------------------------- soru


def _tool_ask(tool_id: str, seen: int) -> dict[str, Any]:
    """Is -> alet sorusu. Celdiriciler baska islerin aletleridir; ayni isin iki aleti birlikte sorulmaz."""
    target = _tools()[tool_id]
    jobs = {j["id"]: j["name"] for j in tools()["jobs"]}
    rng = random.Random(f"{tool_id}:{seen}")
    others: dict[str, dict[str, Any]] = {}
    pool = [t for t in tools()["tools"] if t["job"] != target["job"]]
    rng.shuffle(pool)
    for t in pool:
        others.setdefault(t["job"], t)
        if len(others) == 3:
            break
    options = [{"t": target["name"], "ok": True, "why": target["why"]}]
    options += [{"t": t["name"], "ok": False, "why": f"Bunun işi başka: {t['what']}"} for t in others.values()]
    if seen % 2:
        return {"type": "choice", "q": f"Savunma şu izi gördü: \"{target['trace']}\" Arkasındaki alet hangisi olabilir?",
                "options": options}
    return {"type": "choice", "q": f"İş: {jobs[target['job']]}. Hangi alet?", "options": options}


def _ask(card_id: str, seen: int) -> dict[str, Any]:
    if card_id.startswith(TOOL_PREFIX):
        item = _tools()[card_id[len(TOOL_PREFIX):]]
        # Savunma aracinin "izi" ayirt edici degildir; onda yalnizca is sorulur.
        return _tool_ask(item["id"], seen if item["side"] in ("saldiri", "ikisi") else 0)
    return _index()[card_id][1]["ask"]


def _public_ask(ask: dict[str, Any], rng: random.Random) -> dict[str, Any]:
    """Cevabi ele vermeyen soru: dogru/yanlis ve gerekceler cikarilir, sira karistirilir."""
    kind = ask["type"]
    out: dict[str, Any] = {"type": kind, "q": ask["q"]}

    def mixed(labels: Iterable[str]) -> list[dict[str, Any]]:
        rows = [{"id": i, "t": t} for i, t in enumerate(labels)]
        rng.shuffle(rows)
        return rows

    if kind == "choice":
        out["options"] = mixed(o["t"] for o in ask["options"])
    elif kind == "sort":
        out["buckets"] = ask["buckets"]
        out["items"] = mixed(i["t"] for i in ask["items"])
    elif kind == "order":
        out["items"] = mixed(ask["items"])
        if [r["id"] for r in out["items"]] == list(range(len(out["items"]))):
            out["items"].reverse()
    elif kind == "spot":
        out["lines"] = [{"id": i, "t": line["t"]} for i, line in enumerate(ask["lines"])]
    elif kind == "match":
        out["left"] = [{"id": i, "t": p["a"]} for i, p in enumerate(ask["pairs"])]
        out["right"] = mixed(p["b"] for p in ask["pairs"])
    elif kind == "build":
        out["need"] = len(ask["need"])
        out["chips"] = mixed(ask["need"] + ask["extra"])
    return out


def sources(keys: Iterable[str]) -> list[dict[str, str]]:
    table = story()["sources"]
    return [table[k] for k in keys or [] if k in table]


def public_card(card_id: str, seen: int = 0) -> dict[str, Any]:
    """Istemciye giden kart: metin, kaynak, araclar ve cevapsiz soru."""
    ask = _public_ask(_ask(card_id, seen), random.Random(f"{card_id}:{seen}:{os.urandom(4).hex()}"))
    if card_id.startswith(TOOL_PREFIX):
        return {"id": card_id, "lens": "alet", "title": "Hangi alet?", "text": None, "ask": ask,
                "chapter": None, "tools": [], "ttp": [], "sources": []}
    home, card = _index()[card_id]
    return {"id": card_id, "lens": card["lens"], "title": card["title"], "text": card["text"], "ask": ask,
            "chapter": {"key": home["key"], "title": home["title"], "when": home["when"]},
            "tools": [_tools()[t] for t in card.get("tool", [])], "ttp": card.get("ttp", []),
            "sources": sources(card.get("src", []))}


def _ints(value: Any) -> list[int]:
    if not isinstance(value, list) or len(value) > 40:
        raise ValueError("Cevap biçimi geçersiz.")
    return [int(v) for v in value]


def _mapping(value: Any) -> dict[int, int]:
    if not isinstance(value, dict) or len(value) > 40:
        raise ValueError("Cevap biçimi geçersiz.")
    return {int(k): int(v) for k, v in value.items()}


def grade(card_id: str, answer: Any, seen: int = 0) -> dict[str, Any]:
    """Cevabi notlar. ``parts``: hangi parca dogruydu; ``solution``: istemcinin gosterecegi dogru cevap."""
    ask = _ask(card_id, seen)
    kind = ask["type"]
    why = ask.get("why", "")
    notes: list[str] = []
    try:
        if kind == "choice":
            chosen = int(answer)
            options = ask["options"]
            if not 0 <= chosen < len(options):
                raise ValueError("Seçenek yok.")
            right = next(i for i, o in enumerate(options) if o["ok"])
            correct = chosen == right
            parts, solution = {chosen: correct}, right
            why = options[right]["why"] if correct else f"{options[chosen]['why']} {options[right]['why']}"
        elif kind == "tf":
            if not isinstance(answer, bool):
                raise ValueError("Cevap biçimi geçersiz.")
            correct = answer == ask["ok"]
            parts, solution = {}, ask["ok"]
        elif kind == "sort":
            given = _mapping(answer)
            solution = {i: item["b"] for i, item in enumerate(ask["items"])}
            parts = {i: given.get(i) == b for i, b in solution.items()}
            correct = all(parts.values())
        elif kind == "order":
            given_order = _ints(answer)
            solution = list(range(len(ask["items"])))
            parts = {i: pos < len(given_order) and given_order[pos] == i for pos, i in enumerate(solution)}
            correct = given_order == solution
        elif kind == "spot":
            marked = set(_ints(answer))
            solution = [i for i, line in enumerate(ask["lines"]) if line["bad"]]
            parts = {i: (i in marked) == bool(line["bad"]) for i, line in enumerate(ask["lines"])}
            correct = all(parts.values())
            notes = [f"{line['t'].strip()}: {line['why']}" for line in ask["lines"] if line.get("why")]
        elif kind == "match":
            given = _mapping(answer)
            solution = {i: i for i in range(len(ask["pairs"]))}
            parts = {i: given.get(i) == i for i in solution}
            correct = all(parts.values())
        elif kind == "build":
            picked = set(_ints(answer))
            solution = list(range(len(ask["need"])))
            parts = {i: i in solution for i in picked}
            correct = picked == set(solution)
        else:  # pragma: no cover - veri testleri turleri denetler
            raise ValueError("Bilinmeyen soru türü.")
    except (TypeError, KeyError) as exc:
        raise ValueError("Cevap biçimi geçersiz.") from exc
    return {"correct": correct, "parts": parts, "solution": solution, "why": why, "notes": notes}


# ---------------------------------------------------------------- tekrar


def advance(row: Optional[dict[str, Any]], correct: bool, now: float, ms: Optional[int] = None) -> dict[str, Any]:
    """SM-2 ile kartin yeni durumu. Ilk gorusmede sure sayilmaz: oyuncu once metni okuyor."""
    old = row or {}
    first = not old.get("seen")
    plan = srs.review(int(old.get("reps") or 0), int(old.get("lapses") or 0), float(old.get("ease") or srs.EASE_DEFAULT),
                      float(old.get("interval_days") or 0.0), correct, ms_spent=None if first else ms)
    return {"reps": plan.reps, "lapses": plan.lapses, "ease": plan.ease, "interval_days": plan.interval_days,
            "due_at": now + plan.interval_days * DAY, "first_at": old.get("first_at") or now, "last_at": now,
            "seen": int(old.get("seen") or 0) + 1, "correct": int(old.get("correct") or 0) + int(correct),
            "next_in": srs.describe_interval(plan.interval_days)}


def tool_cards(card_id: str) -> list[str]:
    """Bir karti ogrenince siraya girecek alet sorulari."""
    if card_id not in _index():
        return []
    return [f"{TOOL_PREFIX}{t}" for t in _index()[card_id][1].get("tool", [])]


def due(rows: dict[str, dict[str, Any]], now: float) -> list[str]:
    ready = [(r["due_at"], k) for k, r in rows.items() if exists(k) and r.get("due_at") is not None and r["due_at"] <= now]
    return [k for _, k in sorted(ready)]


def learned(rows: dict[str, dict[str, Any]], card_id: str) -> bool:
    return bool(rows.get(card_id, {}).get("seen"))


# ---------------------------------------------------------------- karakter


def character(choices: list[dict[str, Any]], rows: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Kararlardan itibar, para, iz ve sapka; kartlardan iki tarafin bilgisi."""
    stats = {"itibar": 50, "para": 0, "iz": 0}
    counts = dict.fromkeys(HATS, 0)
    heat_peak = 0
    for choice in choices:
        option = option_for(choice["chapter"], choice["hat"])
        if option is None:
            continue
        for key, delta in option["effect"].items():
            stats[key] = max(0, stats[key] + delta)
        stats["itibar"] = min(100, stats["itibar"])
        stats["iz"] = min(100, stats["iz"])
        heat_peak = max(heat_peak, stats["iz"])
        counts[choice["hat"]] += 1
    last = choices[-1]["hat"] if choices else None
    hat = max(HATS, key=lambda h: (counts[h], h == last)) if choices else None
    return {**stats, "hat": hat, "counts": counts, "heat_peak": heat_peak, "knowledge": knowledge(rows)}


def knowledge(rows: dict[str, dict[str, Any]]) -> dict[str, dict[str, int]]:
    """Saldirgan (kirmizi), savunma (mavi) ve istihbarat kartlarinda ogrenilen sayi."""
    out = {lens: {"learned": 0, "total": 0} for lens in ("temel", "kirmizi", "mavi", "istihbarat")}
    for card_id, (_, card) in _index().items():
        cell = out[card["lens"]]
        cell["total"] += 1
        cell["learned"] += int(learned(rows, card_id))
    return out


def option_for(chapter_key: str, hat: str) -> Optional[dict[str, Any]]:
    scene = INQUIRY_SCENE if chapter_key == INQUIRY else (chapter(chapter_key) or {}).get("decision")
    return next((o for o in (scene or {}).get("options", []) if o["hat"] == hat), None)


def inquiry_open(choices: list[dict[str, Any]], state: dict[str, Any]) -> bool:
    return state["iz"] >= HEAT_LIMIT and not any(c["chapter"] == INQUIRY for c in choices)


def ending(choices: list[dict[str, Any]], state: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Butun sahnelerde karar verilince son. Kartlarin bitmis olmasi sart degildir."""
    made = {c["chapter"] for c in choices}
    if not all(c["key"] in made for c in story()["chapters"]):
        return None
    counts, hat = state["counts"], state["hat"]
    red = state["knowledge"]["kirmizi"]
    if hat == "siyah":
        key = "yakalandi" if state["iz"] >= 85 else "kacak" if state["para"] >= 250 else "kucuk"
    elif hat == "gri":
        key = "golge"
    elif counts["siyah"] >= 2:
        key = "donen"
    elif counts["beyaz"] >= LEADER_SHARE * len(story()["chapters"]):
        key = "lider" if red["learned"] >= 0.8 * red["total"] else "kor"
    else:
        key = "analist"
    return {"key": key, **ENDINGS[key]}


# ---------------------------------------------------------------- akis


def intro(chapter_data: dict[str, Any], hat: Optional[str]) -> str:
    """Sahnenin girisi; onceki kararlara gore degisen metin varsa o."""
    return chapter_data["intro"].get(hat or "", chapter_data["intro"]["text"])


def scene(chapter_data: dict[str, Any]) -> dict[str, Any]:
    decision = chapter_data["decision"] if "decision" in chapter_data else chapter_data
    return {"q": decision["q"], "options": [{"hat": o["hat"], "t": o["t"]} for o in decision["options"]]}


def next_item(rows: dict[str, dict[str, Any]], choices: list[dict[str, Any]], now: float, *,
              new_today: int = 0, reviews_today: int = 0, mode: str = "akis",
              chapter_key: Optional[str] = None) -> dict[str, Any]:
    """Siradaki kucuk is: tekrar, yeni kart, karar ya da bitis.

    ``mode``: ``akis`` hikaye ile tekrari karistirir, ``tekrar`` yalnizca zamani gelenleri verir.
    ``chapter_key``: yalnizca o sahne (sirasi gelmemis olsa da acilabilir).
    """
    ready = due(rows, now)
    if mode == "tekrar":
        return {"kind": "review", "card": ready[0]} if ready else {"kind": "rest"}
    made = {c["chapter"] for c in choices}
    state = character(choices, rows)
    if chapter_key is None:
        if inquiry_open(choices, state):
            return {"kind": "decision", "chapter": INQUIRY}
        if ready and (len(ready) > BACKLOG or reviews_today * MIX < new_today):
            return {"kind": "review", "card": ready[0]}
    for item in story()["chapters"]:
        if chapter_key is not None and item["key"] != chapter_key:
            continue
        fresh = [c["id"] for c in item["cards"] if not learned(rows, c["id"])]
        if fresh:
            return {"kind": "new", "card": fresh[0], "chapter": item["key"], "opening": len(fresh) == len(item["cards"])}
        if item["key"] not in made:
            return {"kind": "decision", "chapter": item["key"]}
    if chapter_key is not None:
        return {"kind": "chapter-done", "chapter": chapter_key}
    return {"kind": "review", "card": ready[0]} if ready else {"kind": "rest"}

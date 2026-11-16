"""Zayiflik teshisi ve calisma plani uretimi.

``metrics`` "ne kadar iyisin" sorusunu cevaplar; bu modul "o halde ne
yapmalisin" sorusunu cevaplar. Her bulgu uc parcadan olusur:

1. **Tespit**  - hangi boyut, ne kadar zayif.
2. **Kanit**   - ham sayilar ve ornek pozisyonlar (uydurma yok).
3. **Eylem**   - hangi antrenman modulu, hangi parametrelerle.

Yeterli ornegi olmayan boyutlar icin bulgu uretilmez; onun yerine "daha fazla
oyun gerekiyor" uyarisi verilir.
"""

from __future__ import annotations

from core.turkish import decimal
from core.openings_tr import tr_opening

from dataclasses import dataclass, field
from typing import Any, Optional, Sequence

from core.skills import DIMENSIONS, REMEDIES
from profiling.db import Database
from profiling.metrics import MetricResult, ProfileSnapshot

#: Bulgu uretmek icin skor esigi.
THRESHOLD_FINDING = 70.0

SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}
SEVERITY_LABELS = {
    "critical": "Kritik",
    "high": "Yüksek",
    "medium": "Orta",
    "low": "Düşük",
}


def _severity(score: float) -> str:
    if score < 40.0:
        return "critical"
    if score < 55.0:
        return "high"
    if score < 70.0:
        return "medium"
    return "low"


@dataclass(slots=True)
class TrainingAction:
    """Bulguya karsilik gelen somut antrenman adimi."""

    module: str                       # puzzles | repertoire | drill | review
    label: str
    params: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {"module": self.module, "label": self.label, "params": self.params}


@dataclass(slots=True)
class Finding:
    """Tek bir zayiflik bulgusu."""

    dimension: str
    name: str
    score: float
    severity: str
    title: str
    evidence: list[str] = field(default_factory=list)
    recommendation: str = ""
    remedy: str = ""
    actions: list[TrainingAction] = field(default_factory=list)
    examples: list[dict[str, Any]] = field(default_factory=list)
    trend: Optional[float] = None

    @property
    def severity_label(self) -> str:
        return SEVERITY_LABELS.get(self.severity, self.severity)

    def to_dict(self) -> dict[str, Any]:
        return {
            "dimension": self.dimension,
            "name": self.name,
            "score": round(self.score, 1),
            "severity": self.severity,
            "severity_label": self.severity_label,
            "title": self.title,
            "evidence": self.evidence,
            "recommendation": self.recommendation,
            "remedy": self.remedy,
            "actions": [a.to_dict() for a in self.actions],
            "examples": self.examples,
            "trend": round(self.trend, 1) if self.trend is not None else None,
        }


@dataclass(slots=True)
class Diagnosis:
    """Tam teshis raporu."""

    findings: list[Finding] = field(default_factory=list)
    summary: str = ""
    focus: list[str] = field(default_factory=list)
    strengths: list[str] = field(default_factory=list)
    data_gaps: list[str] = field(default_factory=list)
    plan: list[dict[str, Any]] = field(default_factory=list)
    games: int = 0
    closed_cases: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "summary": self.summary,
            "focus": self.focus,
            "strengths": self.strengths,
            "data_gaps": self.data_gaps,
            "findings": [f.to_dict() for f in self.findings],
            "plan": self.plan,
            "games": self.games,
            "closed_cases": self.closed_cases,
        }


# ---------------------------------------------------------------------------
# Kanit metinleri
# ---------------------------------------------------------------------------


def _evidence_for(key: str, metric: MetricResult) -> list[str]:
    """Boyuta ozgu, sayilara dayali kanit cumleleri."""
    d = metric.detail
    out: list[str] = []

    def labels(counter: dict[str, int]) -> str:
        return ", ".join(f"{k} ({v})" for k, v in list(counter.items())[:3])

    if key == "opening":
        out.append(f"Teoriden kendin çıktığın {d.get('games_user_left_book', 0)} oyunda ortalama "
                   f"{d.get('avg_book_depth_moves', 0):.0f} hamle kitaptasın.")
        out.append(f"Kitap sonrası {d.get('out_of_book_moves', 0)} açılış hamlesinde ortalama "
                   f"kazanma şansında %{decimal(d.get('avg_wp_loss_out_of_book', 0), 1)} kayıp, "
                   f"{d.get('blunders', 0)} ciddi hata.")
    elif key == "tactics_offense":
        out.append(f"{d.get('missed_tactics', 0)} kazançlı taktik kaçırdın "
                   f"(100 hamlede {decimal(d.get('missed_per_100_moves', 0), 1)}).")
        if d.get("missed_mates"):
            out.append(f"Bunların {d['missed_mates']} tanesi zorunlu mattı.")
        if d.get("top_missed_motifs"):
            out.append("En çok kaçırdığın motifler: " + labels(d["top_missed_motifs"]) + ".")
        if d.get("critical_rate") is not None:
            out.append(f"Kritik anlarda isabet %{d['critical_rate'] * 100:.0f} "
                       f"({d.get('critical_hits', 0)}/{d.get('critical_moments', 0)}).")
    elif key == "tactics_defense":
        out.append(f"{d.get('allowed_tactics', 0)} kez düşmana taktik verdin "
                   f"(100 hamlede {decimal(d.get('allowed_per_100_moves', 0), 1)}).")
        if d.get("allowed_mates"):
            out.append(f"{d['allowed_mates']} kez doğrudan mata izin verdin.")
        if d.get("top_allowed_motifs"):
            out.append("En sık düştüğün motifler: " + labels(d["top_allowed_motifs"]) + ".")
    elif key == "attack":
        out.append(f"Sürekli şah baskısı kurduğun {d.get('games_with_attack', 0)} oyunda beklentiye "
                   f"göre {d.get('points_vs_expected', 0):+.1f} puan.")
        out.append(f"Saldırı hamlelerinde ortalama {d.get('avg_cp_loss_while_attacking', 0):.0f} cp kayıp.")
    elif key == "defense":
        out.append(f"Geride olduğun {d.get('moves_while_worse', 0)} hamlede ortalama "
                   f"{d.get('avg_cp_loss_while_worse', 0):.0f} cp ek kayıp.")
        if d.get("losing_games"):
            out.append(f"Kötü duruma düştüğün {d['losing_games']} oyunda beklentiye göre "
                       f"{d.get('points_vs_expected', 0):+.1f} puan.")
    elif key == "positional":
        out.append(f"{d.get('quiet_moves', 0)} sessiz hamlenin {d.get('positional_errors', 0)} "
                   f"tanesinde taktik olmayan değer kaybı.")
        if d.get("top_reasons"):
            out.append("En sık gerekçe: " + labels(d["top_reasons"]) + ".")
    elif key == "conversion":
        out.append(f"%80+ kazanma şansına ulaştığın {d.get('winning_games', 0)} oyunun "
                   f"{d.get('converted', 0)} tanesini kazandın.")
        out.append(f"Beklenen {decimal(d.get('expected_points', 0), 1)} puandan {decimal(d.get('points', 0), 1)} "
                   f"puan aldın; kazanan konumda hamle başına {d.get('avg_cp_loss_while_winning', 0):.0f} cp kayıp.")
    elif key == "endgame":
        out.append(f"Sonucu belli olmamış finallerdeki {d.get('endgame_moves', 0)} hamlede ortalama "
                   f"kazanma şansında %{decimal(d.get('avg_wp_loss', 0), 1)} kayıp, {d.get('blunders', 0)} ciddi hata.")
    elif key == "initiative":
        if d.get("sacrifices"):
            out.append(f"Bilinçli {d['sacrifices']} fedanın {d.get('sound_sacrifices', 0)} tanesi sağlamdı.")
        if d.get("gambit_games"):
            out.append(f"Kendi oynadığın {d['gambit_games']} gambit oyununda beklentiye göre "
                       f"{d.get('gambit_points_vs_expected', 0):+.1f} puan.")
    elif key == "time":
        phases = d.get("avg_seconds_by_phase") or {}
        if phases:
            out.append("Hamle başına ortalama süre: " + ", ".join(
                f"{ {'opening': 'açılış', 'middlegame': 'orta oyun', 'endgame': 'final'}.get(k, k)} {v:.0f} sn"
                for k, v in phases.items()) + ".")
        if d.get("pressure_error_rate") is not None:
            out.append(f"Zaman baskısında ciddi hata oranı %{d['pressure_error_rate'] * 100:.0f}, "
                       f"rahatken %{(d.get('calm_error_rate') or 0) * 100:.0f}.")
    return [line for line in out if line]


def _recommendation_for(key: str, metric: MetricResult) -> tuple[str, list[TrainingAction]]:
    """Boyuta ozgu oneri metni ve antrenman eylemleri."""
    d = metric.detail
    dim = DIMENSIONS[key]
    remedy_label = REMEDIES.get(dim.remedy, dim.remedy)
    actions: list[TrainingAction] = []

    if key == "opening":
        depth = d.get("avg_book_depth_moves", 0)
        text = (
            f"Repertuar derinliğin {depth:.0f} hamle. Oynadığın en sık iki "
            f"açılışı 10 hamle (20 yarım hamle) derinliğe kadar ezberle ve aralıklı tekrarla "
            f"çalış; teoriden çıktığın karede plan bilgisi eksik."
        )
        actions.append(TrainingAction(
            "repertoire", "Repertuar kur ve tekrar et",
            {"target_depth": 20},
        ))
        actions.append(TrainingAction(
            "play", "Hedef açılışla motora karşı oyna",
            {"mode": "opening", "depth": 12},
        ))
    elif key == "tactics_offense":
        top = list((d.get("top_missed_motifs") or {}).keys())
        text = (
            "Kazanç fırsatlarını görme alıştırması yapmalısın. Her hamleden önce "
            "alınabilir taş, şah çekme ve çifte saldırı taraması yapmayı alışkanlık "
            "hâline getir."
            + (f" Özellikle şu motifler: {', '.join(top[:3])}." if top else "")
        )
        actions.append(TrainingAction(
            "puzzles", "Kaçırdığın taktiklerden bulmaca çöz",
            {"source": "missed", "themes": top[:3]},
        ))
    elif key == "tactics_defense":
        top = list((d.get("top_allowed_motifs") or {}).keys())
        text = (
            "Hamle yapmadan önce düşmanın cevabını kontrol etme alışkanlığı "
            "eksik. Her hamle öncesi 'bu hamleden sonra düşman ne yapar' "
            "sorusunu sor."
            + (f" En sık düştüğün motifler: {', '.join(top[:3])}." if top else "")
        )
        actions.append(TrainingAction(
            "puzzles", "İzin verdiğin taktiklerden bulmaca çöz",
            {"source": "allowed", "themes": top[:3]},
        ))
    elif key == "attack":
        text = (
            "Saldırı kurabiliyorsun ama sonuca götüremiyorsun. Taş sayısı "
            "yetmeden saldırıya geçmemek ve saldırıya yeni taş katmak üzerine "
            "çalış."
        )
        actions.append(TrainingAction(
            "puzzles", "Saldırı pozisyonlarını çöz",
            {"skill": "attack"},
        ))
    elif key == "defense":
        text = (
            "Kötü duruma düştüğünde pozisyonu daha da bozuyorsun. En iyi "
            "direnç: taş değişimiyle sadeleştirmek yerine karşı şans arayan "
            "aktif hamleler bul."
        )
        actions.append(TrainingAction(
            "puzzles", "Savunma pozisyonlarını çöz", {"skill": "defense"},
        ))
    elif key == "positional":
        text = (
            "Taktik olmayan hamlelerde kayıp veriyorsun: plansız hamle, kötü "
            "taş yerleşimi veya piyon yapısını bozma. Her hamlede 'bu hamle "
            "hangi plana hizmet ediyor' sorusunu sor."
        )
        actions.append(TrainingAction(
            "puzzles", "Pozisyonel karar noktalarını çöz",
            {"skill": "positional"},
        ))
    elif key == "conversion":
        rate = d.get("conversion_rate")
        text = (
            f"Kazanan pozisyonları kazanca çevirme oranın "
            f"%{(rate or 0) * 100:.0f}. Avantajlıyken taktik aramayı bırakıp "
            f"sadeleştir: taş değiş, tehdidi sil, piyonu ilerlet. "
            f"Kazanılmış oyunu elden kaçırma sorunu burada ortaya çıkıyor."
        )
        actions.append(TrainingAction(
            "puzzles", "Kazanılmış pozisyonları bitirme çalışması",
            {"skill": "conversion"},
        ))
        if d.get("thrown_game_ids"):
            actions.append(TrainingAction(
                "review", "Kaçırdığın kazançlı oyunları incele",
                {"game_ids": d["thrown_game_ids"][:5]},
            ))
    elif key == "endgame":
        text = (
            "Final tekniği zayıf. Şahı etkin kullanma, geçer piyon hesabı ve "
            "temel teorik finalleri (kale+piyon, piyon yarışı) çalış."
        )
        actions.append(TrainingAction(
            "puzzles", "Final pozisyonlarını çöz", {"skill": "endgame"},
        ))
    elif key == "initiative":
        text = (
            "Feda ve gambit oyununda karşılığı hesaplamıyorsun. Materyal "
            "verdiğinde karşılığında ne aldığını (tempo, hat, şah güvenliği) "
            "hamle hamle sayabilmen gerekiyor."
        )
        actions.append(TrainingAction(
            "puzzles", "Gambit ve inisiyatif pozisyonları",
            {"skill": "initiative"},
        ))
    elif key == "time":
        text = (
            "Saat dağılımın dengesiz. Açılışta ezberden hızlı oyna, zamanı "
            "kritik orta oyun kararlarına sakla."
        )
        actions.append(TrainingAction(
            "repertoire", "Açılışı ezberle, saatte zaman kazan", {},
        ))
    else:
        text = remedy_label

    return text, actions


# ---------------------------------------------------------------------------
# Ornek pozisyonlar
# ---------------------------------------------------------------------------


#: Boyuta gore ornek secimi: bir hamle hem "kacirdim" hem "izin verdim"
#: etiketini tasiyabilir; ornekler o boyutun asil kanitini gostermeli, yoksa
#: iki ayri bulgu ayni pozisyonlari listeler.
_EXAMPLE_REQUIRES: dict[str, str] = {
    "tactics_offense": "motifs_missed",
    "tactics_defense": "motifs_allowed",
}


_EXAMPLE_REQUIRES: dict[str, tuple[str, ...]] = {
    "tactics_offense": ("missed", "both", "mate_missed"),
    "tactics_defense": ("allowed", "both", "mate_allowed"),
    "positional": ("positional",),
}


def _examples_for(moves: Sequence[dict[str, Any]], dimension: str, used: set[tuple[int, int]],
                  limit: int = 4) -> list[dict[str, Any]]:
    """Bulguyu somutlastiran gercek pozisyonlar; bulgular arasi tekrarsiz."""
    kinds = _EXAMPLE_REQUIRES.get(dimension)
    matches = [
        m for m in moves
        if dimension in (m.get("skills") or [])
        and m.get("class") in ("mistake", "blunder")
        and (not kinds or ((m.get("cause") or {}).get("kind") in kinds))
        and (int(m["game_id"]), int(m["ply"])) not in used
    ]
    matches.sort(key=lambda m: -(m.get("wp_loss") or 0))
    out: list[dict[str, Any]] = []
    for move in matches[:limit]:
        used.add((int(move["game_id"]), int(move["ply"])))
        out.append({
            "game_id": move["game_id"], "ply": move["ply"], "san": move["san"],
            "uci": move.get("uci"), "fen": move["fen_before"], "best_san": move.get("best_san"),
            "best_uci": move.get("best_uci"), "wp_loss": round(move.get("wp_loss") or 0, 1),
            "comment": move.get("comment"), "color": move.get("color"),
        })
    return out


def _opening_findings(snapshot: ProfileSnapshot) -> list[Finding]:
    """Belirli acilis ailelerinde kotu sonuc varsa ayri bulgu uretir."""
    out: list[Finding] = []
    for row in snapshot.openings:
        games = int(row.get("games") or 0)
        score = row.get("score")
        if games < 5 or score is None:
            continue
        if score >= 0.40:
            continue
        family_en = row.get("family") or "?"
        family = tr_opening(family_en)
        color = "beyazla" if row.get("user_color") == "white" else "siyahla"
        acpl = row.get("acpl") or 0
        book = row.get("book_exit") or 0
        out.append(
            Finding(
                dimension="opening",
                name=f"Açılış: {family}",
                score=max(0.0, float(score) * 100.0),
                severity="high" if score < 0.25 else "medium",
                title=f"{family} ({color}) kötü sonuç veriyor",
                evidence=[
                    f"{games} oyunda oyun başına {decimal(score, 2)} puan "
                    f"(%{score * 100:.0f}).",
                    f"Bu açılışta ortalama ACPL {acpl:.0f}, teoriden çıkış "
                    f"{book:.0f}. hamle.",
                ],
                recommendation=(
                    f"{family} hattını ya 10 hamle (20 yarım hamle) derinliğe kadar düzgün "
                    f"öğren ya da repertuarından çıkar. Yarım bilinen bir açılış, hiç bilinmeyen "
                    f"bir açılıştan daha çok oyun kaybettirir."
                ),
                remedy="repertoire",
                actions=[
                    TrainingAction(
                        "repertoire",
                        f"{family} repertuarı kur",
                        {"query": family_en, "color": row.get("user_color")},
                    ),
                    TrainingAction(
                        "play",
                        f"{family} ile motora karşı oyna",
                        {"mode": "opening", "query": family_en},
                    ),
                ],
            )
        )
    out.sort(key=lambda f: f.score)
    return out[:3]


# ---------------------------------------------------------------------------
# Ana teshis
# ---------------------------------------------------------------------------


def diagnose(
    snapshot: ProfileSnapshot,
    db: Optional[Database] = None,
    max_findings: int = 6,
    moves: Optional[Sequence[dict[str, Any]]] = None,
) -> Diagnosis:
    """Profil anlik goruntusunden teshis raporu uretir."""
    result = Diagnosis(games=snapshot.games)

    # -- veri yeterliligi -------------------------------------------------
    if snapshot.games == 0:
        result.summary = (
            "Henüz analiz edilmiş oyun yok. Lichess/Chess.com hesabından oyun "
            "aktar, PGN yükle veya uygulama içinde oyna."
        )
        return result
    if snapshot.games < 5:
        result.data_gaps.append(
            f"Yalnızca {snapshot.games} oyun var. Profilin oturması için en az "
            f"15-20 oyun gerekiyor; şu anki skorlar yön gösterici sayılmalı."
        )

    for key, metric in snapshot.chess.items():
        if metric.score is None:
            result.data_gaps.append(
                f"{metric.name}: ölçüm için yeterli örnek yok."
            )
        elif not metric.reliable:
            result.data_gaps.append(
                f"{metric.name}: {metric.samples} örnek "
                f"(güven %{metric.confidence * 100:.0f}) — düşük güvenilirlik."
            )

    # -- bulgular ---------------------------------------------------------
    used_examples: set[tuple[int, int]] = set()
    candidates = [
        m for m in snapshot.chess.values()
        if m.score is not None and m.score < THRESHOLD_FINDING
    ]
    candidates.sort(key=lambda m: (m.score or 0.0))

    for metric in candidates:
        severity = _severity(metric.score or 0.0)
        # Guvenilirligi dusuk boyutlar bir kademe hafifletilir.
        if not metric.reliable and severity in ("critical", "high"):
            severity = "medium"
        text, actions = _recommendation_for(metric.key, metric)
        finding = Finding(
            dimension=metric.key,
            name=metric.name,
            score=metric.score or 0.0,
            severity=severity,
            title=f"{metric.name}: {metric.band_label}",
            evidence=_evidence_for(metric.key, metric),
            recommendation=text,
            remedy=DIMENSIONS[metric.key].remedy,
            actions=actions,
            trend=metric.trend,
        )
        if metric.key == "positional":
            # Atif kapsami dusukse "pozisyonel" hukmu kismen nedeni bulunamayan
            # hatalardan olusur; bunu acikca soyle ve siddeti bir kademe hafiflet.
            att = (snapshot.intel or {}).get("attribution") or {}
            if att.get("bad_moves") and att.get("coverage", 1.0) < 0.75:
                finding.evidence.append(
                    f"Dikkat: ciddi hataların {att['unattributed']}/{att['bad_moves']} tanesine belirli bir neden "
                    "atanamadı ve bu boyuta yazıldı; hüküm temkinli okunmalı.")
                if finding.severity == "critical":
                    finding.severity = "high"
        if moves is not None:
            finding.examples = _examples_for(moves, metric.key, used_examples)
        result.findings.append(finding)

    result.findings.extend(_opening_findings(snapshot))
    result.findings.sort(
        key=lambda f: (SEVERITY_ORDER.get(f.severity, 9), f.score)
    )
    result.findings = result.findings[:max_findings]

    # -- odak ve guclu yonler ---------------------------------------------
    result.focus = [f.dimension for f in result.findings[:3]]
    finding_dims = {f.dimension for f in result.findings}
    result.strengths = [
        f"{m.name} (%{m.score:.0f})" for m in snapshot.strongest(4)
        if m.key not in finding_dims
    ][:3]
    # "Dosya kapandi": eskiden sik dusulen ve artik belirgin sekilde azalan motifler.
    recall = snapshot.cti.get("pattern_recall")
    tracked = (recall.detail.get("tracked_motifs") if recall else None) or []
    result.closed_cases = [
        {"key": t["key"], "label": t["label"], "early": t["early"], "late": t["late"],
         "early_per_100": t["early_per_100"], "late_per_100": t["late_per_100"]}
        for t in tracked if t["early"] >= 3 and t["late_per_100"] <= 0.4 * t["early_per_100"]
    ]

    # -- ozet -------------------------------------------------------------
    if result.findings:
        worst = result.findings[0]
        overall = (
            f"Genel seviye %{snapshot.overall:.0f}. "
            if snapshot.overall is not None else ""
        )
        result.summary = (
            f"{overall}{snapshot.games} oyun, {snapshot.user_moves} hamle "
            f"incelendi. En zayıf alan: {worst.name} "
            f"(%{worst.score:.0f}, {worst.severity_label.lower()} öncelik). "
            f"{worst.recommendation.split('.')[0]}."
        )
    else:
        result.summary = (
            f"{snapshot.games} oyunda belirgin bir zayıf alan çıkmadı "
            f"(genel %{snapshot.overall:.0f}). Daha güçlü düşmanlara karşı "
            f"oynayarak veri toplamayı sürdür."
            if snapshot.overall is not None else
            f"{snapshot.games} oyun incelendi, henüz net bir zayıflık örüntüsü yok."
        )

    # -- calisma plani ----------------------------------------------------
    result.plan = _build_plan(result.findings, snapshot)
    return result


def _build_plan(
    findings: Sequence[Finding], snapshot: ProfileSnapshot
) -> list[dict[str, Any]]:
    """Bulgulardan sirali, somut bir calisma plani kurar."""
    plan: list[dict[str, Any]] = []
    seen_modules: set[tuple[str, str]] = set()

    for index, finding in enumerate(findings[:3], start=1):
        for action in finding.actions[:2]:
            marker = (action.module, str(sorted(action.params.items())))
            if marker in seen_modules:
                continue
            seen_modules.add(marker)
            plan.append(
                {
                    "step": len(plan) + 1,
                    "priority": finding.severity,
                    "dimension": finding.dimension,
                    "dimension_name": finding.name,
                    "module": action.module,
                    "label": action.label,
                    "params": action.params,
                    "why": (
                        finding.evidence[0] if finding.evidence
                        else finding.recommendation
                    ),
                }
            )

    # Her planin sonunda olcum adimi: ilerlemeyi gormeden calisma eksik kalir.
    plan.append(
        {
            "step": len(plan) + 1,
            "priority": "low",
            "dimension": "overall",
            "dimension_name": "Ölçüm",
            "module": "play",
            "label": "5-10 oyun oyna ve profili yeniden ölç",
            "params": {"games": 10},
            "why": (
                "Skorların değişip değişmediğini görmek için yeni veri "
                "gerekiyor; her ölçüm ayrı bir kayıt olarak saklanır."
            ),
        }
    )
    return plan


# ---------------------------------------------------------------------------
# Kolaylik
# ---------------------------------------------------------------------------


def full_report(
    db: Database,
    player_id: int,
    window: Optional[int] = None,
    speed: Optional[str] = None,
    color: Optional[str] = None,
    save: bool = False,
) -> tuple[ProfileSnapshot, Diagnosis]:
    """Profil + teshis birlikte; hamleler tek sefer yuklenir.

    Sonuc, oyuncunun veri surumune (oyun sayisi, son analiz, son anlik goruntu)
    gore onbellekte tutulur: veri degismedikce sayfa acilislari yeniden
    hesaplamaz. Kayit (``save``) her zaman yeniden hesaplar.
    """
    from profiling.metrics import build_profile

    version = _data_version(db, player_id)
    key = (id(db), player_id, window, speed, color, version)
    if not save:
        with _CACHE_LOCK:
            hit = _CACHE.get(key)
        if hit is not None:
            return hit
    all_moves = db.user_moves(player_id, last_games=window, speed=speed, color=color,
                              include_opponent=True)
    moves = [m for m in all_moves if m.get("is_user")]
    snapshot = build_profile(db, player_id, window=window, speed=speed, color=color,
                             save=save, moves=moves, all_moves=all_moves)
    result = (snapshot, diagnose(snapshot, db=db, moves=moves))
    if not save:
        with _CACHE_LOCK:
            _CACHE[key] = result
            while len(_CACHE) > 24:
                _CACHE.pop(next(iter(_CACHE)))
    return result


_CACHE: dict[tuple, tuple[ProfileSnapshot, Diagnosis]] = {}
_CACHE_LOCK = __import__("threading").Lock()


def _data_version(db: Database, player_id: int) -> tuple:
    """Profili etkileyen her degisiklikte degisen ucuz imza."""
    g = db.query_one("SELECT COUNT(*) AS n, MAX(id) AS mx, MAX(analyzed_at) AS at FROM games WHERE player_id = ?",
                     (player_id,))
    s = db.query_one("SELECT MAX(created_at) AS at FROM metric_snapshots WHERE player_id = ?", (player_id,))
    return (g["n"], g["mx"], g["at"], s["at"] if s else None)


def auto_snapshot(db: Database, player_id: int) -> Optional[str]:
    """Oyun bittiginde/aktarildiginda gunde en fazla bir anlik goruntu kaydeder (gelisim cizgisi icin)."""
    last = db.query_one("SELECT MAX(created_at) AS at FROM metric_snapshots WHERE player_id = ? "
                        "AND COALESCE(filter_key,'') = ''", (player_id,))
    from profiling.db import utcnow
    if last and last["at"] and str(last["at"])[:10] == utcnow()[:10]:
        return None
    snapshot, _ = full_report(db, player_id, save=True)
    return snapshot.saved_at if snapshot.games else None

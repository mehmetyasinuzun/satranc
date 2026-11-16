// Pano: gunluk brifing. Ilk satir sonucu soyler (BLUF), gerisi kanit ve gorev.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { navigate } from "../core/router.js";
import { dateLong, num, pct, relTime, dateShort, estimative } from "../core/format.js";
import { countUp } from "../ui/motion.js";
import { radar } from "../charts/radar.js";
import { missionTitle } from "./campaign.js";
import { sheet, emptyState, skeleton, resultBadge, sparkline, curveToWp, keyScope, opCode, accCell } from "./common.js";

let keys = null;

function greeting() {
  const hr = new Date().getHours();
  if (hr >= 5 && hr < 11) return "Günaydın";
  if (hr >= 11 && hr < 17) return "İyi günler";
  if (hr >= 17 && hr < 22) return "İyi akşamlar";
  return "İyi geceler";
}

export async function mount(el) {
  keys = keyScope("pano");
  const state = store.get("state") || {};
  const player = store.get("profile");
  if (!player) {
    el.append(emptyState("Profil yok", "Başlamak için bir profil oluştur.", [
      h("button.btn.primary", { onclick: async () => (await import("./onboarding.js")).openOnboarding() }, "Profil oluştur")]));
    return;
  }
  el.append(skeleton(5));
  let profile, diagnosis, games, campaign;
  try {
    const [p, g, c] = await Promise.all([api.get("/api/profile"), api.get("/api/games?limit=7"),
      api.get("/api/campaign").catch(() => null)]);
    campaign = c;
    profile = p.profile;
    diagnosis = p.diagnosis;
    games = g.games;
  } catch (error) {
    el.replaceChildren(emptyState("Brifing alınamadı", error.message));
    return;
  }
  el.replaceChildren();
  const active = state.active_games || [];
  if (active.length) el.appendChild(resumeBanner(active[0]));
  if (campaign) el.appendChild(campaignCard(campaign));
  el.appendChild(brief(player, profile, diagnosis));
  if ((profile.intel_bluf || []).length && profile.games) el.appendChild(intelBrief(profile.intel_bluf));
  if (!profile.games) {
    el.appendChild(firstSteps());
    return;
  }
  const grid = h("div.home-grid.stagger");
  grid.append(
    h("div.span-7", {}, tasks(diagnosis, state)),
    h("div.span-5", {}, blindspots(profile)),
    h("div.span-8", {}, operations(games)),
    h("div.span-4", {}, drills(state)),
  );
  el.appendChild(grid);
  keys.key("o", () => navigate("oyna", [], { yeni: "1" }), "Yeni oyun");
  keys.key("b", () => navigate("bulmaca"), "Bulmaca");
}

export function unmount() {
  keys?.dispose();
}

function intelBrief(lines) {
  return sheet("İstihbarat değerlendirmesi · BLUF", [
    h("ol", {}, lines.map((line) => h("li", {}, line))),
    h("div.row", { style: { marginTop: "10px" } },
      h("button.btn.sm.primary", { onclick: () => navigate("istihbarat") }, icon("radar", "sm"), "Tam rapor", h("span.kbd", {}, "G I")),
      h("button.btn.sm", { onclick: () => navigate("istihbarat", [], { bolum: "ttps" }) }, "TTP kataloğu"),
      h("button.btn.sm", { onclick: () => navigate("istihbarat", [], { bolum: "ach" }) }, "Neden kaybediyorum?")),
  ], { cls: "home-intel appear" });
}

/** Sefer: donen oyuncunun ilk durdugu yer; bakiye, ilerleme ve siradaki gorev. */
function campaignCard(c) {
  const main = c.regions.filter((r) => r.track === "main");
  const cleared = main.filter((r) => r.status === "cleared").length;
  let next = null;
  for (const r of c.regions) for (const m of r.missions || []) if (m.key === c.current) next = { r, m };
  const live = (c.active || [])[0];
  return h("section.cp-home-card.appear", { "aria-label": "Sefer" },
    icon("sefer"),
    h("div.grow", {},
      h("div.micro", {}, `Sefer · ${cleared}/${main.length} bölge temizlendi · bakiye ${c.balance} puan`),
      h("b", {}, live ? `Süren görev: ${missionTitle(c, live.mission)}` : next ? `Sıradaki görev: ${next.m.title}` : "Tüm bölgeler temizlendi"),
      next && !live ? h("div.small.faint", {}, `${next.r.name} · ${next.m.kind_tr} · ödül +${next.m.reward} puan`) : null),
    h("div.row", {},
      h("button.btn", { onclick: () => navigate("sefer") }, "Harita"),
      live ? h("button.btn.primary", { onclick: () => navigate("oyna", [String(live.live_id)]) }, "Göreve dön")
        : next ? h("button.btn.primary", { onclick: () => navigate("sefer", ["gorev", next.m.key]) }, "Brifinge geç") : null));
}

function resumeBanner(live) {
  return h("div.resume.appear", {},
    icon("oyna"),
    h("div.grow", {},
      h("div", { style: { fontWeight: 600 } }, "Yarım kalan bir operasyon var"),
      h("div.small.faint", {}, `${live.user_color === "white" ? "Beyaz" : "Siyah"} · Stockfish ${live.engine_elo || "tam güç"}`
        + `${live.opening_goal ? ` · hedef: ${live.opening_goal}` : ""} · ${relTime(live.updated_at || live.created_at)}`)),
    h("button.btn.primary", { onclick: () => navigate("oyna", [String(live.id)]) }, "Devam et"));
}

function brief(player, profile, diagnosis) {
  const scoreEl = h("span", {}, "—");
  const accEl = h("span", {}, "—");
  const gamesEl = h("span", {}, "0");
  const radarHolder = h("div.radar-holder");
  const summary = profile.games
    ? h("p.bluf", {}, diagnosis.summary)
    : h("p.bluf", {}, "Dosyan henüz boş. Bir oyun oyna ya da geçmiş oyunlarını aktar; sistem her hamleyi Stockfish ile inceleyip zayıf noktalarını çıkarır.");
  const hero = h("section.brief.appear", {},
    h("div", {},
      h("div.dateline", {}, h("span.micro", {}, dateLong())),
      h("h1", {}, `${greeting()}, ${player.name}`),
      summary,
      profile.games ? h("div.score-block", {},
        h("div.cell", {}, h("div.micro", {}, "Genel seviye"), h("div.figure.xl", {}, scoreEl, h("small", {}, "/100"))),
        h("div.cell", {}, h("div.micro", {}, "Ortalama isabet"), h("div.figure.xl", {}, accEl)),
        h("div.cell", {}, h("div.micro", {}, "İncelenen oyun"), h("div.figure.xl", {}, gamesEl)),
        h("div.cell", {}, h("div.micro", {}, "Güven"), h("div", { style: { marginTop: "10px" } },
          h("span.chip", {}, profile.low_data ? `düşük veri · ${profile.games} oyun` : estimative(Math.min(1, profile.games / 20)))))) : null,
      profile.games ? h("div.row", { style: { marginTop: "18px" } },
        h("button.btn.primary", { onclick: () => navigate("oyna", [], { yeni: "1" }) }, icon("oyna", "sm"), "Oyun başlat", h("span.kbd", {}, "O")),
        h("button.btn", { onclick: () => navigate("dosya") }, icon("dosya", "sm"), "Analist dosyası")) : null),
    radarHolder);
  if (profile.games) {
    requestAnimationFrame(() => {
      countUp(scoreEl, profile.overall ?? 0, { format: (v) => num(v, 0) });
      countUp(accEl, profile.accuracy ?? 0, { format: (v) => pct(v, 1) });
      countUp(gamesEl, profile.games, { format: (v) => Math.round(v) });
      radar(radarHolder, profile.chess, { size: 300, compact: true, onSelect: (key) => navigate("dosya", [], { boyut: key }) });
    });
  } else {
    radarHolder.appendChild(h("div.faint.small", { style: { textAlign: "center" } }, "Beceri pusulası ilk oyundan sonra çizilir."));
  }
  return hero;
}

function firstSteps() {
  const card = (iconName, title, text, action) => h("button.sheet", {
    style: { textAlign: "left", cursor: "pointer", display: "flex", flexDirection: "column", gap: "8px" }, onclick: action },
  h("div.row.tight", {}, icon(iconName), h("b", {}, title)), h("span.faint.small", {}, text));
  return h("div.home-grid.stagger", {},
    h("div.span-4", {}, card("oyna", "Motora karşı oyna", "Saat, açılış hedefi ve ipucu seçenekleriyle. Oyun bitince otomatik analiz.", () => navigate("oyna", [], { yeni: "1" }))),
    h("div.span-4", {}, card("aktar", "Geçmiş oyunlarını aktar", "Lichess, Chess.com ya da PGN dosyası. Her oyun motorla incelenir.", () => navigate("aktar"))),
    h("div.span-4", {}, card("repertuar", "Açılış repertuarı kur", "Bir açılış seç; sistem hatları çıkarsın, aralıklı tekrarla ezberle.", () => navigate("repertuar"))));
}

function tasks(diagnosis, state) {
  const today = state.counts?.today || {};
  const counts = state.counts || {};
  const rows = [];
  const due = counts.puzzles?.due || 0;
  const drillDue = counts.drill_due || 0;
  const act = (step) => {
    const params = step.params || {};
    if (step.module === "puzzles") navigate("bulmaca", [], params.skill ? { beceri: params.skill } : {});
    else if (step.module === "repertoire") navigate("repertuar");
    else if (step.module === "play") navigate("oyna", [], { yeni: "1" });
    else if (step.module === "review") navigate("analiz");
    else navigate("dosya");
  };
  (diagnosis.plan || []).slice(0, 4).forEach((step) => {
    rows.push(h(`div.task.${step.priority}`, {},
      h("span.n", {}, String(step.step)),
      h("div", {}, h("div.t", {}, step.label), h("div.why", {}, `${step.dimension_name} — ${step.why}`)),
      h("button.btn.sm", { onclick: () => act(step) }, "Başla")));
  });
  if (due || today.puzzle?.reviews) {
    const done = due === 0;
    rows.push(h(`div.task${done ? ".done" : ""}`, {},
      h("span.n", {}, done ? "✓" : "↻"),
      h("div", {}, h("div.t", {}, done ? "Bulmaca tekrarları tamam" : `${due} bulmaca tekrarı bekliyor`),
        h("div.why", {}, `Bugün ${today.puzzle?.reviews || 0} tekrar, ${today.puzzle?.correct || 0} doğru.`)),
      done ? h("span") : h("button.btn.sm", { onclick: () => navigate("bulmaca") }, "Çöz")));
  }
  if (drillDue || today.drill?.reviews) {
    const done = drillDue === 0;
    rows.push(h(`div.task${done ? ".done" : ""}`, {},
      h("span.n", {}, done ? "✓" : "↻"),
      h("div", {}, h("div.t", {}, done ? "Repertuar kartları tamam" : `${drillDue} repertuar kartı bekliyor`),
        h("div.why", {}, `Bugün ${today.drill?.reviews || 0} kart tekrarlandı.`)),
      done ? h("span") : h("button.btn.sm", { onclick: () => navigate("repertuar", [], { mod: "tekrar" }) }, "Tekrarla")));
  }
  return sheet("Bugünün görevleri", rows.length ? rows : [h("p.faint", {}, "Plan için biraz daha veri gerekiyor.")],
    { right: h("button.pill-link", { onclick: () => navigate("dosya") }, "Tam plan", icon("next", "sm")) });
}

function blindspots(profile) {
  const squares = profile.blindspots?.squares || {};
  const maxLoss = Math.max(1, ...Object.values(squares).map((s) => s.wp_loss || 0));
  const grid = h("div.blind-mini", { "aria-label": "Kör nokta haritası" });
  for (let r = 8; r >= 1; r--) {
    for (const f of "abcdefgh") {
      const sq = `${f}${r}`;
      const s = squares[sq];
      const dark = ("abcdefgh".indexOf(f) + r) % 2 === 1;
      const cell = h("i", { title: s ? `${sq}: ${s.count} hata, ${num(s.wp_loss, 0)} puan` : sq });
      cell.style.background = s
        ? `color-mix(in srgb, var(--hasim) ${Math.round(25 + 75 * (s.wp_loss / maxLoss))}%, var(--bg-3))`
        : dark ? "var(--bg-3)" : "var(--bg-2)";
      grid.appendChild(cell);
    }
  }
  const worst = (profile.motifs?.worst || []).slice(0, 4);
  const top = Object.entries(squares).sort((a, b) => b[1].wp_loss - a[1].wp_loss).slice(0, 3);
  return sheet("Kör noktalar", [
    h("div.row", { style: { alignItems: "flex-start", gap: "18px", flexWrap: "nowrap" } }, grid,
      h("div", { style: { flex: 1, minWidth: 0 } },
        h("div.micro", { style: { marginBottom: "6px" } }, "En pahalı kareler"),
        top.length ? top.map(([sq, s]) => h("div.row.between", { style: { padding: "3px 0" } },
          h("span.mono", {}, sq), h("span.faint.small", {}, `${s.count} hata · ${num(s.wp_loss, 0)} puan`)))
          : h("div.faint.small", {}, "Belirgin bir kare yok."),
        h("div.micro", { style: { margin: "12px 0 6px" } }, "Sık kaçan motifler"),
        worst.length ? h("div.chips", {}, worst.map((w) => h("span.chip.hasim", {}, `${w.label} · ${w.count}`)))
          : h("div.faint.small", {}, "Taktik motif kaydı yok."))),
  ], { right: h("button.pill-link", { onclick: () => navigate("dosya", [], { bolum: "kor" }) }, "Ayrıntı", icon("next", "sm")) });
}

function operations(games) {
  if (!games.length) return sheet("Son operasyonlar", [h("p.faint", {}, "Henüz oyun yok.")]);
  return sheet("Son operasyonlar", games.slice(0, 6).map((g) => {
    const opp = g.user_color === "white" ? g.black : g.white;
    return h("div.op-row", { onclick: () => navigate("analiz", [String(g.id)]), role: "link", tabindex: "0",
      onkeydown: (e) => { if (e.key === "Enter") navigate("analiz", [String(g.id)]); } },
    opCode(g.codename),
    h("div.what", {}, h("div.t", {}, `${g.user_color === "white" ? "♔" : "♚"} ${opp || "Düşman"}${g.opp_elo ? ` (${g.opp_elo})` : ""}`),
      h("div.sub", {}, `${g.opening_name || "Açılış bilinmiyor"} · ${dateShort(g.played_at) || relTime(g.analyzed_at)}`)),
    h("span.hide-sm", {}, sparkline(curveToWp(g.curve_small, g.user_color))),
    resultBadge(g.user_score),
    accCell(g.accuracy, "span.mono.hide-sm"));
  }), { right: h("button.pill-link", { onclick: () => navigate("analiz") }, "Arşiv", icon("next", "sm")) });
}

function drills(state) {
  const counts = state.counts || {};
  const today = counts.today || {};
  return sheet("Tatbikat", [
    h("div.counter-row", {},
      h("div.cell", {}, h("div.micro", {}, "Bulmaca arşivi"), h("div.figure", {}, String(counts.puzzles?.total || 0))),
      h("div.cell", {}, h("div.micro", {}, "Bugün çözülen"), h("div.figure", {}, String(today.puzzle?.reviews || 0))),
      h("div.cell", {}, h("div.micro", {}, "Seri"), h("div.figure", {}, String(counts.puzzle_streak || 0), h("small", {}, " gün")))),
    h("hr.rule"),
    h("div.stack", {},
      h("button.btn.wide", { onclick: () => navigate("bulmaca") }, icon("bulmaca", "sm"), counts.puzzles?.total ? "Bulmaca çöz" : "Oyunlarından bulmaca üret"),
      h("button.btn.wide", { onclick: () => navigate("repertuar") }, icon("repertuar", "sm"), counts.repertoires ? "Repertuarı tekrarla" : "Repertuar kur")),
  ]);
}

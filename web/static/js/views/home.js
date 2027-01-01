// Pano: gunluk brifing. Ilk satir sonucu soyler (BLUF), gerisi kanit ve gorev.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { navigate, href } from "../core/router.js";
import { num, pct, relTime, dateShort, estimative } from "../core/format.js";
import { countUp } from "../ui/motion.js";
import { radar } from "../charts/radar.js";
import { missionTitle } from "./campaign.js";
import { theatreMap } from "./theatre.js";
import { tourOfferBanner } from "./tour.js";
import { focusKey } from "../core/focus.js";
import { storyHero } from "./storyHero.js";
import { sheet, emptyState, skeleton, resultBadge, sparkline, curveToWp, keyScope, opCode, accCell } from "./common.js";

let keys = null;
let miniMap = null;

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
  let profile, diagnosis, games, campaign, cases, lessons;
  try {
    const [p, g, c, cs, ls] = await Promise.all([api.get("/api/profile"), api.get("/api/games?limit=7"),
      api.get("/api/campaign").catch(() => null), api.get("/api/cases/summary").catch(() => null),
      api.get("/api/learn").catch(() => null)]);
    lessons = ls;
    campaign = c;
    cases = cs;
    profile = p.profile;
    diagnosis = p.diagnosis;
    games = g.games;
  } catch (error) {
    el.replaceChildren(emptyState("Brifing alınamadı", error.message));
    return;
  }
  el.replaceChildren();
  const active = state.active_games || [];
  // Sira ilgiye gore: ogrenmek isteyende once ders, satranc isteyende once sefer; sonra bekleyenler, en son analiz.
  const chessFirst = focusKey() === "satranc";
  // Ilk gun sade kalir: tek ana is, altinda uygulama kapilari. Ogrenmeye gelen icin hep boyledir.
  const simple = lessons && !chessFirst && (focusKey() === "cti" || !profile.games);
  if (lessons && !chessFirst) el.appendChild(storyHero(lessons, keys));
  if (simple) el.appendChild(doors(campaign, cases, lessons));
  else {
    // Ilk gorev turu teklifi bir kez, ekrana gomulu; hicbir seyi ortmez.
    if (campaign && !profile.games) el.append(tourOfferBanner());
    if (campaign) el.appendChild(situation(player, campaign, profile, chessFirst));
  }
  const attention = attentionRow(active, campaign, cases, state);
  if (attention) el.appendChild(attention);
  if (lessons && chessFirst) el.appendChild(lesson(lessons));
  if (!profile.games) {
    if (!simple) el.appendChild(firstSteps());
    keys.key("o", () => navigate("oyna", [], { yeni: "1" }), "Yeni oyun");
    return;
  }
  el.appendChild(h("h2.room-section", {}, "Oyunlarından çıkanlar"));
  el.appendChild(brief(player, profile, diagnosis));
  if ((profile.intel_bluf || []).length && profile.games) el.appendChild(intelBrief(profile.intel_bluf));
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
  miniMap?.cancel();
  miniMap = null;
  keys?.dispose();
}

/** Satranc onde olanlar icin Ogren'e acilan tek satirlik kapi. */
function lesson(d) {
  const now = d.chapters.find((c) => c.key === d.current);
  return h("section.home-lesson.appear", { "aria-label": "Öğren" },
    h("div", {}, h("p.small.faint", {}, `${d.title} · ${d.learned}/${d.total} kart${d.due ? ` · ${d.due} tekrar bekliyor` : ""}`),
      h("h2", {}, now ? now.title : "Hikâye tamam"), h("p", {}, now ? now.goal : "Tekrarlarla bilgiyi canlı tut.")),
    h("button.btn", { onclick: () => navigate("ogren", now || d.due ? ["akis"] : [], now ? {} : { mod: d.due ? "tekrar" : null }) },
      d.started ? "Öğrenmeye devam" : "Sıfırdan başla"));
}

/** Ogrenmek icin gelen kisi: ana dugme ustte (ders); altta uygulama icin sade kapilar, satranc ayrintisi yok. */
function doors(campaign, cases, lessons) {
  // Okudugu sahnelerin acilmamis ilk dosyasi; yoksa butun masa.
  const lab = lessons.chapters.find((c) => c.lab && c.lab.best == null && c.learned === c.total)?.lab;
  const door = (ic, title, text, view) => h("a.home-door", { href: Array.isArray(view) ? href(view[0], view.slice(1)) : href(view) }, icon(ic), h("span", {}, h("b", {}, title), h("span.small", {}, text)));
  return h("section.home-doors", { "aria-label": "Öğrendiğini dene" }, h("h2.room-section", {}, "Öğrendiğini dene"),
    door("dosya", lab ? lab.title : "Dosya masası", lab ? `Dosya masasında ${lab.minutes} dakika: ${lab.lines} satır kayıt` : "Sahte kayıtları baştan sona sen incele", lab ? ["ogren", "dosya", lab.key] : ["ogren", "dosya"]),
    door("vaka", "Vaka çöz", cases?.due ? `${cases.due} vaka tekrar bekliyor` : "Kanıtlara bak, hangi grup olduğunu bul", "vaka"),
    door("dusman", "Düşmanlar", "Gerçek tehdit gruplarının dosyaları", "dusmanlar"),
    campaign ? door("sefer", "Sefer", "Öğrendiğini satranç tahtasında dene", "sefer") : null,
    focusKey() === "ikisi" ? door("oyna", "Serbest oyun", "Bilgisayara karşı, istediğin güçte", "oyna") : null);
}

function intelBrief(lines) {
  return sheet("Öne çıkan bulgular", [
    h("ol", {}, lines.map((line) => h("li", {}, line))),
    h("div.row", { style: { marginTop: "10px" } },
      h("button.btn.sm.primary", { onclick: () => navigate("istihbarat") }, icon("radar", "sm"), "Tam rapor", h("span.kbd", {}, "G I")),
      h("button.btn.sm", { onclick: () => navigate("istihbarat", [], { bolum: "ttps" }) }, "TTP kataloğu"),
      h("button.btn.sm", { onclick: () => navigate("istihbarat", [], { bolum: "ach" }) }, "Neden kaybediyorum?")),
  ], { cls: "home-intel appear" });
}

/** Durum odasi girisi: sefer durumu, siradaki hedef ve harita. Yeni oyuncu icin tek, belirgin baslangic. */
function situation(player, c, profile, lead = true) {
  const main = c.regions.filter((r) => r.track === "main");
  const cleared = main.filter((r) => r.status === "cleared").length;
  let next = null;
  for (const r of c.regions) for (const m of r.missions || []) if (m.key === c.current) next = { r, m };
  const live = (c.active || [])[0];
  const fresh = !profile.games && !cleared && !(c.ledger || []).some((row) => row.kind !== "start");
  const map = theatreMap(c, { compact: true, onSelect: (key) => navigate("sefer", [key]) });
  miniMap = map;
  const go = live
    ? h(`button.btn.lg${lead ? ".primary" : ""}`, { onclick: () => navigate("oyna", [String(live.live_id)]) }, "Göreve dön", h("span.kbd", {}, "⏎"))
    : next ? h(`button.btn.lg${lead ? ".primary" : ""}`, { onclick: () => navigate("sefer", ["gorev", next.m.key]) },
      fresh ? "İlk görevin brifingi" : "Brifinge geç", h("span.kbd", {}, "⏎")) : null;
  if (go && lead) keys.key("enter", () => go.click(), live ? "Göreve dön" : "Sıradaki görevin brifingi");
  return h("section.room-hero.appear", { "aria-label": "Durum" },
    h("div.room-main", {},
      h("h1.room-title", {}, fresh ? "Durum Odası'na hoş geldin" : `${greeting()}, ${player.name}`),
      h("p.room-lead", {}, fresh
        ? "Her görev bir satranç oyunu, karşındaki her düşman kayıtlara geçmiş gerçek bir tehdit grubu. Dosyasını oku, hamlesini tahmin et, oyundan sonra tahtada gördüğünü kayıtlarla karşılaştır."
        : `Sefer: ${cleared}/${main.length} bölge temizlendi. ${next ? `Sıradaki hedef ${next.r.name}.` : "Açık görev kalmadı."}`),
      fresh ? null : h("div.room-stats", {},
        h("div", {}, h("span.micro", {}, "Bakiye"), h("b.mono", {}, String(c.balance ?? 0)), h("small", {}, "puan")),
        h("div", {}, h("span.micro", {}, "Bölgeler"), h("b.mono", {}, `${cleared}/${main.length}`), h("small", {}, "temiz")),
        h("div", {}, h("span.micro", {}, "Kazanılan görev"), h("b.mono", {}, String(c.regions.reduce((n, r) => n + (r.won || 0), 0))))),
      live || next ? h("div.room-next", {},
        h("span.cp-current-mark", { "aria-hidden": "true" }, (live ? null : next?.r.code) || "▶"),
        h("div.grow", {},
          h("div.micro", {}, live ? "Süren görev" : `Sıradaki hedef · ${next.r.name}`),
          h("b", {}, live ? missionTitle(c, live.mission) : next.m.title),
          !live ? h("div.small.faint", {}, `${next.m.kind_tr} · güç ${next.m.engine_elo || next.m.elo} · ödül +${next.m.reward} puan`) : null))
        : h("p.notice.good", {}, "Tüm bölgeler temizlendi."),
      h("div.row.room-actions", {}, go, h("button.btn.lg", { onclick: () => navigate("sefer") }, icon("sefer", "sm"), "Haritayı aç"))),
    h("div.room-map", { onclick: (e) => { if (!e.target.closest(".wm-mark, .wm-pool")) navigate("sefer"); } }, map.el));
}

/** Dikkat bekleyenler: yarim oyun, tekrar bekleyen vaka, bulmaca ve kart. Bos ise hic gosterilmez. */
function attentionRow(active, c, cases, state) {
  const campaignLive = new Set((c?.active || []).map((a) => a.live_id));
  const items = [];
  const free = active.find((g) => !campaignLive.has(g.id));
  if (free) {
    items.push(attentionItem("oyna", "Yarım kalan oyun", `${free.user_color === "white" ? "Beyaz" : "Siyah"} · Stockfish ${free.engine_elo || "tam güç"} · ${relTime(free.updated_at || free.created_at)}`,
      "Devam et", () => navigate("oyna", [String(free.id)]), "dost"));
  }
  if (cases?.due) items.push(attentionItem("vaka", `${cases.due} vaka tekrar bekliyor`, "Daha önce sorulan konular: hatırlıyor musun?", "Vakaya git", () => navigate("vaka"), "dikkat"));
  const counts = state.counts || {};
  if (counts.puzzles?.due) items.push(attentionItem("bulmaca", `${counts.puzzles.due} bulmaca tekrarı`, "Kendi hatalarından çıkan pozisyonlar.", "Çöz", () => navigate("bulmaca"), "dikkat"));
  if (counts.drill_due) items.push(attentionItem("repertuar", `${counts.drill_due} repertuar kartı`, "Açılış hatlarını aralıklı tekrarla.", "Tekrarla", () => navigate("repertuar", [], { mod: "tekrar" }), "dikkat"));
  if (!items.length) return null;
  return h("section.room-attention.appear", { "aria-label": "Bekleyenler" },
    h("h2.room-section", {}, "Bekleyenler"), h("div.room-attn-grid", {}, items));
}

function attentionItem(ic, title, text, action, onclick, kind) {
  return h(`div.room-attn.${kind}`, {}, icon(ic),
    h("div.grow", {}, h("b", {}, title), h("div.small.faint", {}, text)),
    h("button.btn.sm", { onclick }, action));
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
      h("h2.brief-title", {}, "Genel durum"),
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
  return h("section.room-other.appear", { "aria-label": "Başka başlangıçlar" },
    h("h2.room-section", {}, "Başka başlangıçlar"),
    h("div.row", {},
      h("button.btn.ghost.sm", { onclick: () => navigate("oyna", [], { yeni: "1" }) }, icon("oyna", "sm"), "Serbest oyun", h("span.kbd", {}, "O")),
      h("button.btn.ghost.sm", { onclick: () => navigate("vaka") }, icon("vaka", "sm"), "Vaka sorusu çöz"),
      h("button.btn.ghost.sm", { onclick: () => navigate("aktar") }, icon("aktar", "sm"), "Geçmiş oyunlarını aktar"),
      h("button.btn.ghost.sm", { onclick: () => navigate("dusmanlar") }, icon("dusman", "sm"), "Düşman dosyalarını oku")));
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
      h("div", {}, h("div.t", {}, step.label), h("div.why", {}, `${step.dimension_name}: ${step.why}`)),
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
      h("div", {}, h("div.t", {}, done ? "Açılış kartları tamam" : `${drillDue} açılış kartı bekliyor`),
        h("div.why", {}, `Bugün ${today.drill?.reviews || 0} kart tekrarlandı.`)),
      done ? h("span") : h("button.btn.sm", { onclick: () => navigate("repertuar", [], { mod: "tekrar" }) }, "Tekrarla")));
  }
  return sheet("Bugünün çalışması", rows.length ? rows : [h("p.faint", {}, "Plan için biraz daha veri gerekiyor.")],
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
      const cell = h("i", { title: s ? `${sq}: ${s.count} hata · hata başına ortalama %${num(s.wp_loss / s.count, 0)} kayıp` : sq });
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
        h("div.micro", { style: { marginBottom: "6px" } }, "En çok kaybettiren kareler"),
        top.length ? top.map(([sq, s]) => h("div.row.between", { style: { padding: "3px 0" } },
          h("span.mono", {}, sq), h("span.faint.small", {}, `${s.count} hata · hata başına ortalama %${num(s.wp_loss / s.count, 0)}`)))
          : h("div.faint.small", {}, "Belirgin bir kare yok."),
        h("div.micro", { style: { margin: "12px 0 6px" } }, "En çok kaçırdığın taktikler"),
        worst.length ? h("div.chips", {}, worst.map((w) => h("span.chip.hasim", {}, `${w.label} · ${w.count}`)))
          : h("div.faint.small", {}, "Taktik motif kaydı yok."))),
  ], { right: h("button.pill-link", { onclick: () => navigate("dosya", [], { bolum: "kor" }) }, "Ayrıntı", icon("next", "sm")) });
}

function operations(games) {
  if (!games.length) return sheet("Son oyunlar", [h("p.faint", {}, "Henüz oyun yok.")]);
  return sheet("Son oyunlar", games.slice(0, 6).map((g) => {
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
  return sheet("Antrenman", [
    h("div.counter-row", {},
      h("div.cell", {}, h("div.micro", {}, "Bulmaca arşivi"), h("div.figure", {}, String(counts.puzzles?.total || 0))),
      h("div.cell", {}, h("div.micro", {}, "Bugün çözülen"), h("div.figure", {}, String(today.puzzle?.reviews || 0))),
      h("div.cell", {}, h("div.micro", {}, "Seri"), h("div.figure", {}, String(counts.puzzle_streak || 0), h("small", {}, " gün")))),
    h("hr.rule"),
    h("div.stack", {},
      h("button.btn.wide", { onclick: () => navigate("bulmaca") }, icon("bulmaca", "sm"), counts.puzzles?.total ? "Bulmaca çöz" : "Oyunlarından bulmaca üret"),
      h("button.btn.wide", { onclick: () => navigate("repertuar") }, icon("repertuar", "sm"), counts.repertoires ? "Açılışları tekrarla" : "Açılış seç")),
  ]);
}

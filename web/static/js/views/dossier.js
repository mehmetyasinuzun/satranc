// Analist dosyasi: profil, teshis ve gelisim. Tum sayilar oyunlardan; her
// iddianin yaninda kac oyuna dayandigi ve guven duzeyi yazar.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { store } from "../core/store.js";
import { navigate, replaceQuery } from "../core/router.js";
import { num, pct, estimative, bandOf, signed, dateShort, plyLabel } from "../core/format.js";
import { toast, pushLayer, showTip, hideTip } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { stampIn } from "../ui/motion.js";
import { radar } from "../charts/radar.js";
import { miniBoard } from "../board/extras.js";
import { keyScope, sheet, emptyState, skeleton, sparkline, fmtSan } from "./common.js";

let keys = null;
let el = null;
let drawerClose = null;

const DIM_HUE = {
  opening: 210, tactics_offense: 190, tactics_defense: 160, attack: 10, defense: 130, positional: 45,
  conversion: 280, endgame: 320, initiative: 25, time: 90,
};

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("dosya");
  await render(query);
}

export async function update(args, query) {
  closeDrawer();
  if (query.boyut) { openDimension(query.boyut); return; }
  el.replaceChildren();
  await render(query);
}

export function unmount() {
  keys?.dispose();
  closeDrawer();
}

function filtersFrom(query) {
  return { window: query.pencere ? Number(query.pencere) : null, speed: query.hiz || null, color: query.renk || null };
}

async function render(query) {
  const f = filtersFrom(query);
  el.append(skeleton(6));
  let data, history;
  try {
    [data, history] = await Promise.all([
      api.get(`/api/profile${qs(f)}`),
      api.get(`/api/profile/history${qs({ layer: "chess", ...f })}`).catch(() => ({ series: {} })),
    ]);
  } catch (e) {
    el.replaceChildren(emptyState("Dosya açılamadı", e.message));
    return;
  }
  el.replaceChildren();
  const { profile, diagnosis } = data;
  const meta = store.get("meta") || {};
  el.append(head(f, profile));
  if (!profile.games) {
    el.append(emptyState("Dosya boş", "Profil, oyunlarındaki her hamlenin motor analizinden kurulur. İlk oyunu oyna ya da geçmiş oyunlarını aktar.", [
      h("button.btn.primary", { onclick: () => navigate("oyna", [], { yeni: "1" }) }, "Oyun başlat"),
      h("button.btn", { onclick: () => navigate("aktar") }, "Oyun aktar")]));
    return;
  }
  const ghost = previousScores(history.series, profile.saved_at);
  el.append(
    top(profile, diagnosis, ghost),
    h("div.section-title", {}, h("h2", {}, "Brifingler"), h("div.line"), h("span.small.faint", {}, `${diagnosis.findings.length} bulgu`)),
    findings(diagnosis),
    diagnosis.closed_cases?.length ? closedCases(diagnosis.closed_cases) : null,
    h("div.section-title", {}, h("h2", {}, "Plan"), h("div.line")),
    plan(diagnosis),
    h("div.section-title", {}, h("h2", {}, "Oyun evreleri ve motifler"), h("div.line")),
    h("div.grid.cols-2", {}, phases(profile), motifs(profile)),
    h("div.section-title", { id: "kor" }, h("h2", {}, "Kör nokta haritası"), h("div.line")),
    h("div.grid.cols-2", {}, heat(profile), openings(profile)),
    h("div.section-title", {}, h("h2", {}, "Siber tehdit istihbaratı katmanı"), h("div.line"),
      h("span.small.faint", {}, "Aynı veri, analist diliyle. Satranç skorlarına karışmaz.")),
    cti(profile, meta),
    trends(history.series, profile),
  );
  keys.key("s", () => saveSnapshot(f), "Anlık görüntü kaydet");
  if (query.kaydet) { replaceQuery({ kaydet: null }); saveSnapshot(f); }
  if (query.boyut) openDimension(query.boyut);
  if (query.bolum === "kor") setTimeout(() => document.getElementById("kor")?.scrollIntoView({ behavior: "smooth" }), 200);
}

function head(f, profile) {
  const seg = (options, current, key) => {
    const wrap = h("div.seg");
    options.forEach(([value, label]) => wrap.appendChild(h("button", { "aria-pressed": String(String(current ?? "") === String(value)),
      onclick: () => navigate("dosya", [], { ...currentQuery(f), [key]: value || null }) }, label)));
    return wrap;
  };
  const speeds = store.get("meta")?.speeds || {};
  const speed = h("select", { style: { width: "auto" }, "aria-label": "Hız" }, h("option", { value: "" }, "Tüm hızlar"),
    Object.entries(speeds).map(([k, v]) => h("option", { value: k, selected: f.speed === k }, v)));
  speed.addEventListener("change", () => navigate("dosya", [], { ...currentQuery(f), hiz: speed.value || null }));
  return h("div.dossier-head", {},
    h("div", {}, h("h1.view-title", {}, "Analist dosyası"),
      h("div.view-sub", {}, `${profile.games} oyun · ${profile.user_moves} hamle · ${profile.saved_at ? `son kayıt ${dateShort(profile.saved_at)}` : "henüz kayıt yok"}`)),
    h("div.grow"),
    seg([["", "Tümü"], [20, "Son 20"], [50, "Son 50"]], f.window, "pencere"),
    seg([["", "İki renk"], ["white", "Beyaz"], ["black", "Siyah"]], f.color, "renk"),
    speed,
    h("button.btn.primary", { onclick: () => saveSnapshot(f) }, icon("stamp", "sm"), "Anlık görüntü kaydet", h("span.kbd", {}, "S")));
}

function currentQuery(f) {
  return { pencere: f.window, hiz: f.speed, renk: f.color };
}

function previousScores(series, savedAt) {
  // Hayalet: son kayittan bir onceki (bugunku kayitla karsilastirma anlamli olsun)
  const out = {};
  for (const [dim, points] of Object.entries(series || {})) {
    const list = points.filter((p) => p.score !== null);
    if (list.length >= 2) out[dim] = list[list.length - 2].score;
    else if (list.length === 1 && list[0].at !== savedAt) out[dim] = list[0].score;
  }
  return Object.keys(out).length ? out : null;
}

async function saveSnapshot(f) {
  try {
    const res = await api.post(`/api/profile/snapshot${qs(f)}`);
    sound.stamp();
    const stamp = h("div.stamp.dost", { style: { position: "fixed", right: "32px", top: "64px", zIndex: 300 } }, "KAYDEDİLDİ");
    document.body.appendChild(stamp);
    stampIn(stamp);
    setTimeout(() => stamp.remove(), 1600);
    toast(`Anlık görüntü kaydedildi · ${dateShort(res.saved_at)}`, "success");
    update([], currentQuery(f));
  } catch (e) { toast(e.message, "error"); }
}

// ---------------------------------------------------------------- ust bolum

function top(profile, diagnosis, ghost) {
  const holder = h("div.sheet", { style: { display: "flex", justifyContent: "center", alignItems: "center", flexDirection: "column" } });
  const order = ["opening", "tactics_offense", "tactics_defense", "attack", "defense", "positional", "conversion", "endgame", "initiative", "time"];
  requestAnimationFrame(() => {
    const r = h("div");
    holder.prepend(r);
    radar(r, profile.chess, { size: 380, ghost, onSelect: (k) => openDimension(k) });
  });
  holder.append(h("div.graph-legend", { style: { marginTop: "6px" } },
    h("span", {}, h("i", { style: { background: "var(--accent)" } }), "şimdi"),
    ghost ? h("span", {}, h("i", { style: { background: "transparent", borderTop: "1px dashed var(--ink-3)" } }), "önceki kayıt") : null,
    h("span", {}, "○ düşük güven")));
  const focus = new Set(diagnosis.focus || []);
  const rows = order.filter((k) => profile.chess[k]).map((k) => {
    const m = profile.chess[k];
    const band = bandOf(m.score);
    const prev = ghost?.[k];
    return h(`div.dim-row${m.reliable ? "" : ".unreliable"}${focus.has(k) ? ".focus" : ""}`, { role: "button", tabindex: "0",
      onclick: () => openDimension(k), onkeydown: (e) => { if (e.key === "Enter") openDimension(k); } },
    h("div", {}, h("div.n", {}, m.name), h("div.small.faint", {}, m.verdict ? truncate(m.verdict, 64) : "")),
    h(`div.bar.band-${band.key}`, { title: band.label }, h("span", { style: { width: `${m.score ?? 0}%` } }),
      prev !== undefined && prev !== null ? h("i.tick", { style: { left: `${prev}%` }, title: `önceki: ${num(prev, 0)}` }) : null),
    h(`div.s.band-${band.key}`, {}, m.score === null ? "—" : num(m.score, 0)),
    h("div.c", {}, `${m.games} oyun`, h("br"), estimative(m.confidence)));
  });
  return h("div.dossier-top.appear", {}, holder,
    sheet("Beceri boyutları", [
      h("div.row", { style: { gap: "24px", marginBottom: "10px" } },
        h("div", {}, h("div.micro", {}, "Genel"), h("div.figure.xl", {}, num(profile.overall, 0), h("small", {}, "/100"))),
        h("div", {}, h("div.micro", {}, "İsabet"), h("div.figure", {}, pct(profile.accuracy, 1))),
        h("div", {}, h("div.micro", {}, "Ort. kayıp"), h("div.figure", {}, num(profile.acpl, 0), h("small", {}, " cp"))),
        profile.low_data ? h("span.chip.dikkat", { title: "20 oyunda tam güvene ulaşır" }, "düşük veri") : null),
      h("p.lede", { style: { margin: "0 0 12px" } }, diagnosis.summary),
      h("div.dims", {}, rows),
      diagnosis.data_gaps?.length ? h("details", { style: { marginTop: "10px" } }, h("summary.small.faint", { style: { cursor: "pointer" } },
        `Veri boşlukları (${diagnosis.data_gaps.length})`), h("ul.small.faint", {}, diagnosis.data_gaps.map((g) => h("li", {}, g)))) : null]));
}

function truncate(text, n) {
  return text.length > n ? `${text.slice(0, n - 1)}…` : text;
}

// ---------------------------------------------------------------- bulgular

function actionFor(a) {
  const p = a.params || {};
  if (a.module === "puzzles") return () => navigate("bulmaca", [], p.skill ? { beceri: p.skill } : {});
  if (a.module === "repertoire") return () => navigate("repertuar");
  if (a.module === "play") return () => navigate("oyna", [], { yeni: "1" });
  if (a.module === "review") return () => navigate("analiz");
  return () => navigate("dosya");
}

function findings(diagnosis) {
  if (!diagnosis.findings.length) {
    return h("div.notice.good", {}, icon("check", "sm"), h("div", {}, "Kayda değer bir zayıflık bulunmadı.",
      diagnosis.strengths?.length ? ` Güçlü yönler: ${diagnosis.strengths.join(", ")}.` : ""));
  }
  return h("div.findings.stagger", {}, diagnosis.findings.map((f) => h(`section.sheet.finding.tab-left.${f.severity}`, {},
    h("div.row", {}, h("span.sev", {}, f.severity_label), h("span.ftitle", {}, f.title), h("span", { style: { flex: 1 } }),
      f.trend !== null && f.trend !== undefined ? h(`span.small.${f.trend >= 0 ? "band-strong" : "band-critical"}`, {}, `${f.trend >= 0 ? "▲" : "▼"} ${signed(f.trend)}`) : null,
      h("span.mono", {}, num(f.score, 0))),
    h("ul.evidence", {}, f.evidence.map((e) => h("li", {}, e))),
    h("p.reco", {}, f.recommendation),
    f.examples?.length ? h("div.examples", {}, f.examples.slice(0, 4).map((x) => example(x))) : null,
    h("div.row", { style: { marginTop: "12px" } }, f.actions.map((a, i) => h(`button.btn${i === 0 ? ".primary" : ""}.sm`, { onclick: actionFor(a) }, a.label)),
      h("button.btn.sm.ghost", { onclick: () => openDimension(f.dimension) }, "Boyutu aç")))));
}

function example(x) {
  const card = h("div.example", { role: "link", tabindex: "0",
    onclick: () => navigate("analiz", [String(x.game_id)], { ply: idxFromPly(x) }),
    onkeydown: (e) => { if (e.key === "Enter") navigate("analiz", [String(x.game_id)], { ply: idxFromPly(x) }); } },
  miniBoard(x.fen, { size: 150, orientation: x.color || "white", move: x.uci, best: x.best_uci }),
  h("div.mv", {}, h("span.cls-blunder", {}, `${plyLabel(x.ply)}${fmtSan(x.san)}`), x.best_san ? h("span.faint", {}, `→ ${fmtSan(x.best_san)}`) : null),
  h("div.small.faint", {}, `−${num(x.wp_loss, 0)} puan`));
  card.addEventListener("mouseenter", (e) => { if (x.comment) showTip(e.clientX, e.clientY, x.comment); });
  card.addEventListener("mousemove", (e) => { if (x.comment) showTip(e.clientX, e.clientY, x.comment); });
  card.addEventListener("mouseleave", hideTip);
  return card;
}

function idxFromPly(x) {
  // inceleme imleci hamleden sonraki konumdur: hata notu ve motorun oku birlikte gorunur
  return Math.max(0, x.ply || 0);
}

function closedCases(cases) {
  return h("div", {}, h("div.section-title", {}, h("h2", {}, "Kapanan dosyalar"), h("div.line")),
    h("div.closed", {}, cases.map((c) => {
      const stamp = h("span.stamp.small.onay", {}, "KAPANDI");
      requestAnimationFrame(() => stampIn(stamp));
      return h("div.case", {}, stamp, h("div", {}, h("b", {}, c.label),
        h("div.small.faint", {}, `100 hamlede ${num(c.early_per_100, 1)} → ${num(c.late_per_100, 1)}`)));
    })));
}

function plan(diagnosis) {
  return sheet(null, (diagnosis.plan || []).map((step) => h(`div.task.${step.priority}`, {},
    h("span.n", {}, String(step.step)),
    h("div", {}, h("div.t", {}, step.label), h("div.why", {}, `${step.dimension_name} — ${step.why}`)),
    h("button.btn.sm", { onclick: actionFor(step) }, "Başla"))));
}

// ---------------------------------------------------------------- evreler / motifler

function phases(profile) {
  const order = ["opening", "middlegame", "endgame"];
  const rows = order.filter((k) => profile.phases[k]).map((k) => {
    const p = profile.phases[k];
    const total = Object.values(p.posture || {}).reduce((a, b) => a + b, 0) || 1;
    const seg = (key, color) => h("span", { style: { width: `${((p.posture?.[key] || 0) / total) * 100}%`, background: color },
      title: `${key}: ${p.posture?.[key] || 0}` });
    return h("tr", {},
      h("td", {}, p.label, h("div.small.faint", {}, `${p.moves} hamle`)),
      h("td.num.mono", {}, pct(p.accuracy, 0)),
      h("td.num.mono", {}, num(p.acpl, 0)),
      h("td.num", {}, h("span.cls-inaccuracy", {}, p.inaccuracies), " / ", h("span.cls-mistake", {}, p.mistakes), " / ", h("span.cls-blunder", {}, p.blunders)),
      h("td", { style: { width: "28%" } }, h("div.ribbons", { style: { margin: 0 } },
        seg("proactive", "var(--dost)"), seg("counter", "var(--alt)"), seg("reactive", "var(--dikkat)"), seg("neutral", "var(--line-3)"))));
  });
  return sheet("Evreler", [h("table.data", {},
    h("tr", {}, h("th", {}, "Evre"), h("th.num", {}, "İsabet"), h("th.num", {}, "Kayıp"), h("th.num", {}, "?! / ? / ??"), h("th", {}, "Duruş")),
    rows),
  h("div.graph-legend", { style: { marginTop: "8px" } },
    h("span", {}, h("i", { style: { background: "var(--dost)" } }), "inisiyatif"),
    h("span", {}, h("i", { style: { background: "var(--alt)" } }), "karşı hamle"),
    h("span", {}, h("i", { style: { background: "var(--dikkat)" } }), "tepki"),
    h("span", {}, h("i", { style: { background: "var(--line-3)" } }), "sakin"))]);
}

function motifs(profile) {
  const m = profile.motifs || {};
  const keys_ = [...new Set([...Object.keys(m.missed || {}), ...Object.keys(m.allowed || {})])];
  const max = Math.max(1, ...keys_.map((k) => Math.max(m.missed?.[k] || 0, m.allowed?.[k] || 0)));
  keys_.sort((a, b) => ((m.missed?.[b] || 0) + (m.allowed?.[b] || 0)) - ((m.missed?.[a] || 0) + (m.allowed?.[a] || 0)));
  if (!keys_.length) return sheet("Motifler", [h("p.faint", {}, "Taktik motif kaydı yok.")]);
  return sheet("Motifler", [h("div.butterfly", {},
    h("div.hd", { style: { textAlign: "right" } }, "Kaçırdığın (Mavi)"), h("div"), h("div.hd", {}, "İzin verdiğin (Kırmızı)"),
    keys_.slice(0, 9).flatMap((k) => [
      h("div.l", {}, h("span", { style: { width: `${((m.missed?.[k] || 0) / max) * 100}%` }, title: String(m.missed?.[k] || 0) })),
      h("div.k", {}, `${m.labels?.[k] || k}`, h("span.faint.small", {}, ` ${m.missed?.[k] || 0}·${m.allowed?.[k] || 0}`)),
      h("div.r", {}, h("span", { style: { width: `${((m.allowed?.[k] || 0) / max) * 100}%` }, title: String(m.allowed?.[k] || 0) })),
    ])),
  h("div.row", { style: { marginTop: "12px" } },
    h("button.btn.sm", { onclick: () => navigate("bulmaca", [], { beceri: "tactics_offense" }) }, "Mavi takım tatbikatı"),
    h("button.btn.sm", { onclick: () => navigate("bulmaca", [], { beceri: "tactics_defense" }) }, "Kırmızı takım tatbikatı"))]);
}

// ---------------------------------------------------------------- kor nokta / acilislar

function heat(profile) {
  const squares = profile.blindspots?.squares || {};
  const max = Math.max(1, ...Object.values(squares).map((s) => s.wp_loss || 0));
  const detail = h("div", { style: { marginTop: "12px" } });
  const grid = h("div.heat");
  for (let r = 8; r >= 1; r--) {
    grid.appendChild(h("div.lbl", {}, String(r)));
    for (const f of "abcdefgh") {
      const sq = `${f}${r}`;
      const s = squares[sq];
      const dark = ("abcdefgh".indexOf(f) + r) % 2 === 1;
      const cell = h(`div.c${s ? ".has" : ""}`, { title: s ? `${sq}: ${s.count} hata · ${num(s.wp_loss, 0)} puan · ${s.games} oyun` : sq });
      cell.style.background = s ? `color-mix(in srgb, var(--hasim) ${Math.round(20 + 80 * (s.wp_loss / max))}%, var(--bg-2))`
        : dark ? "var(--bg-3)" : "var(--bg-2)";
      if (s) cell.addEventListener("click", () => {
        detail.replaceChildren(h("div.micro", { style: { marginBottom: "6px" } }, `${sq} · ${s.count} hata`),
          h("div.examples", {}, (s.examples || []).slice(0, 3).map((x) => example({ ...x, color: x.fen.split(" ")[1] === "w" ? "white" : "black" }))));
      });
      grid.appendChild(cell);
    }
  }
  grid.appendChild(h("div"));
  for (const f of "abcdefgh") grid.appendChild(h("div.lbl", {}, f));
  return sheet("Hataların düştüğü kareler", [
    h("p.small.faint", {}, "Kare, hatalı hamlenin sonucunda kaybın yaşandığı yer: koruyamadığın ya da göremediğin kareler."),
    grid, detail]);
}

function openings(profile) {
  const list = (profile.openings || []).slice(0, 10);
  if (!list.length) return sheet("Açılışlar", [h("p.faint", {}, "Açılış verisi yok.")]);
  return sheet("Açılışlar", [h("table.data", {},
    h("tr", {}, h("th", {}, "Açılış"), h("th.num", {}, "Oyun"), h("th.num", {}, "Puan"), h("th.num", {}, "İsabet"), h("th.num", {}, "Kitap")),
    list.map((o) => h("tr.clickable", { onclick: () => navigate("analiz", [], { ara: o.family, renk: o.user_color }) },
      h("td", {}, h("span", { style: { display: "inline-block", width: "8px", height: "8px", marginRight: "6px",
        background: o.user_color === "white" ? "#EDE6D6" : "#1C1F24", boxShadow: "0 0 0 1px var(--line-3)" } }),
      o.family, h("span.faint.small", {}, ` ${o.eco || ""}`)),
      h("td.num.mono", {}, String(o.games)),
      h("td.num.mono", {}, pct((o.score || 0) * 100, 0)),
      h("td.num.mono", {}, pct(o.accuracy, 0)),
      h("td.num.mono", {}, `${num((o.book_exit || 0) / 2, 1)}`)))),
  h("p.small.faint", { style: { marginTop: "8px" } }, "Kitap: teoriden ortalama kaçıncı hamlede çıkıldığı.")]);
}

// ---------------------------------------------------------------- CTI

function cti(profile, meta) {
  const dims = meta.cti_dimensions || {};
  const chessNames = Object.fromEntries(Object.entries(meta.dimensions || {}).map(([k, d]) => [k, d.short]));
  return h("div.cti-grid.stagger", {}, Object.entries(profile.cti || {}).map(([key, m]) => {
    const d = dims[key] || {};
    const band = bandOf(m.score);
    const sources = d.sources || [];
    return h("section.sheet.cti-card", {},
      h("div.micro", {}, m.name),
      h("div.row", { style: { margin: "8px 0", alignItems: "baseline" } }, h(`span.score.band-${band.key}`, {}, m.score === null ? "—" : num(m.score, 0)),
        h("span.faint.small", {}, `${band.label} · ${estimative(m.confidence)}`)),
      h("div.ribbons", {}, sources.map(([dim, w]) => h("span", { style: { width: `${w * 100}%`, background: `oklch(0.66 0.12 ${DIM_HUE[dim] ?? 200})` },
        title: `${chessNames[dim] || dim} · %${Math.round(w * 100)}` }))),
      h("div.ribbon-legend", {}, sources.map(([dim, w]) => h("span", {}, h("i", { style: { background: `oklch(0.66 0.12 ${DIM_HUE[dim] ?? 200})` } }),
        `${chessNames[dim] || dim} %${Math.round(w * 100)}`))),
      h("p.small", { style: { marginTop: "8px" } }, m.verdict || ""),
      d.analyst_note ? h("p.small.faint", {}, d.analyst_note) : null);
  }));
}

// ---------------------------------------------------------------- trendler

function trends(series, profile) {
  const entries = Object.entries(series || {}).filter(([, pts]) => pts.filter((p) => p.score !== null).length >= 2);
  if (!entries.length) {
    return h("div", {}, h("div.section-title", {}, h("h2", {}, "Gelişim"), h("div.line")),
      h("p.small.faint", {}, "Gelişim çizgileri, en az iki anlık görüntüden sonra çizilir. Her 5–10 oyunda bir kaydet."));
  }
  return h("div", {}, h("div.section-title", {}, h("h2", {}, "Gelişim"), h("div.line")),
    h("div.cti-grid", {}, entries.map(([dim, pts]) => {
      const values = pts.map((p) => p.score ?? 0);
      const last = values[values.length - 1];
      const first = values[0];
      return h("div.sheet", {}, h("div.row.between", {}, h("span.micro", {}, profile.chess[dim]?.name || dim),
        h(`span.small.${last >= first ? "band-strong" : "band-critical"}`, {}, `${signed(last - first)}`)),
      h("div", { style: { marginTop: "8px" } }, sparkline(values, { width: 240, height: 48, zero: 55 })),
      h("div.small.faint", {}, `${pts.length} kayıt · ${dateShort(pts[0].at)} → ${dateShort(pts[pts.length - 1].at)}`));
    })));
}

// ---------------------------------------------------------------- boyut cekmecesi

async function openDimension(key) {
  closeDrawer();
  let data;
  try { data = await api.get(`/api/profile/dimension/${key}`); } catch (e) { toast(e.message, "error"); return; }
  const m = data.metric;
  if (!m) return;
  const band = bandOf(m.score);
  const meta = store.get("meta")?.dimensions?.[key] || {};
  const history = (data.history || []).filter((p) => p.score !== null);
  const drawer = h("aside.drawer", { role: "dialog", "aria-label": m.name },
    h("div.row.between", {}, h("span.micro", {}, "Boyut"), h("button.icon-btn", { onclick: closeDrawer, "aria-label": "Kapat" }, icon("close", "sm"))),
    h("h2", { style: { font: "600 22px/28px var(--f-cond)", textTransform: "uppercase", margin: "6px 0 12px" } }, m.name),
    h("div.row", { style: { gap: "20px", alignItems: "baseline" } },
      h(`div.figure.xl.band-${band.key}`, {}, m.score === null ? "—" : num(m.score, 0)),
      h("div", {}, h("div", { class: `band-${band.key}` }, band.label), h("div.small.faint", {}, `${m.games} oyun · ${m.samples} örnek · ${estimative(m.confidence)}`))),
    h("p.lede", { style: { margin: "14px 0" } }, m.verdict || meta.description || ""),
    meta.description ? h("p.small.faint", {}, meta.description) : null,
    history.length >= 2 ? h("div", { style: { margin: "12px 0" } }, h("div.micro", { style: { marginBottom: "6px" } }, "Gelişim"),
      sparkline(history.map((p) => p.score), { width: 440, height: 64, zero: 55 })) : null,
    h("div.micro", { style: { margin: "14px 0 6px" } }, "Ölçüm ayrıntısı"),
    h("dl.kv", {}, Object.entries(m.detail || {}).filter(([, v]) => typeof v !== "object").slice(0, 12).flatMap(([k, v]) => [
      h("dt", {}, k.replaceAll("_", " ")), h("dd.mono", {}, typeof v === "number" ? num(v, v % 1 ? 2 : 0) : String(v))])),
    data.finding ? h("div", { style: { marginTop: "16px" } }, h("div.micro", { style: { marginBottom: "6px" } }, "Bulgu"),
      h("p", {}, data.finding.recommendation),
      h("div.row", {}, data.finding.actions.map((a) => h("button.btn.sm.primary", { onclick: () => { closeDrawer(); actionFor(a)(); } }, a.label)))) : null,
    meta.remedy_label ? h("p.small.faint", { style: { marginTop: "12px" } }, `Önerilen çalışma: ${meta.remedy_label}`) : null);
  document.body.appendChild(drawer);
  const removeLayer = pushLayer(closeDrawer);
  const outside = (e) => { if (!drawer.contains(e.target)) closeDrawer(); };
  setTimeout(() => document.addEventListener("mousedown", outside), 0);
  drawerClose = () => {
    removeLayer();
    document.removeEventListener("mousedown", outside);
    drawer.remove();
    drawerClose = null;
    replaceQuery({ boyut: null });
  };
  sound.page();
  drawer.querySelector("button")?.focus();
}

function closeDrawer() {
  drawerClose?.();
}


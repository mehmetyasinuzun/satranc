// Denetim kosucusu: uygulamayi gercek genisliklerde iframe icinde acar, ekran
// yerlesince denetimleri calistirir ve matris olarak raporlar.
// Parametreler: ?ekran=pano,oyna  ?genislik=360,1440  ?tema=gece,gunduz  ?oto=1
// Sonuc: window.__QA ve <pre id="qa-json">; bitince document.title "QA:BITTI ..." olur
// (tests/test_ui.py bu basligi basliksiz Chrome'da bekler).

import { ICON_NAMES, brandMark } from "/static/js/ui/dom.js";
import { runChecks, motionChecks } from "/static/qa/checks.js";
import { SCENARIOS as BASE_SCENARIOS } from "/static/qa/scenarios.js";
import { STORY_SCENARIOS } from "/static/qa/scenarios-story.js";

// Anlati senaryolari ayri dosyada (P17); iki liste burada birlesir.
const SCENARIOS = [...BASE_SCENARIOS, ...STORY_SCENARIOS];

const params = new URLSearchParams(location.search);
// Otomatik kosuda hangi profilin gorulecegi (iframe'ler ayni kokenden localStorage okur).
if (params.get("profil")) { try { localStorage.setItem("satranc.lastProfile", params.get("profil")); } catch { /* */ } }
const VIEWS = (params.get("ekran") || "pano,ogren,ogren/akis,ogren/aletler,ogren/teknikler,ogren/defter,oyna,oyna?acilis=1,patika,analiz,bulmaca,repertuar,kesif,istihbarat,sefer,sefer/tr,sefer/atfedilmemis,sefer/gorev/tr-01-g1041,sefer/defter,vaka,dusmanlar,dusmanlar/G0059,dusmanlar/X0001,dusmanlar/G0001,dosya,aktar,ayarlar,rehber,/static/qa/fx.html").split(",");
const WIDTHS = (params.get("genislik") || "360,480,768,1024,1440").split(",").map(Number);
const THEMES = (params.get("tema") || "gece,gunduz").split(",");
const RUN_SCENARIOS = params.get("senaryo") !== "0";
const ROWS = [...VIEWS.map((v) => ({ id: v, kind: "view", widths: WIDTHS })),
  ...(RUN_SCENARIOS ? SCENARIOS.map((sc) => ({ id: `▶ ${sc.name}`, kind: "scenario", widths: sc.widths, sc })) : [])];
const COLUMNS = [...new Set(ROWS.flatMap((r) => r.widths))].sort((a, b) => a - b);
const HEIGHT = 860;
const PARALLEL = 3;

const $ = (id) => document.getElementById(id);
const mark = brandMark(28);
mark.classList.add("intro");
$("qa-mark").appendChild(mark);

const results = new Map(); // "ekran|genislik" -> { issues, ms }

function key(view, width) { return `${view}|${width}`; }

function drawMatrix(selected) {
  const t = $("qa-matrix");
  t.replaceChildren();
  const head = t.insertRow();
  head.appendChild(Object.assign(document.createElement("th"), { textContent: "ekran / senaryo" }));
  for (const w of COLUMNS) head.appendChild(Object.assign(document.createElement("th"), { textContent: `${w}px` }));
  for (const row of ROWS) {
    const tr = t.insertRow();
    tr.appendChild(Object.assign(document.createElement("th"), { className: "view", textContent: row.id }));
    for (const w of COLUMNS) {
      const cell = tr.insertCell();
      if (!row.widths.includes(w)) { cell.className = "na"; cell.textContent = "·"; continue; }
      const r = results.get(key(row.id, w));
      if (!r) { cell.className = "run"; cell.textContent = "…"; continue; }
      const errs = r.issues.filter((i) => i.level === "hata").length;
      const warns = r.issues.length - errs;
      cell.className = errs ? "bad" : warns ? "warn" : "ok";
      cell.textContent = errs ? `${errs} hata` : warns ? `${warns} uyarı` : "✓";
      if (selected === key(row.id, w)) cell.classList.add("sel");
      cell.onclick = () => { drawMatrix(key(row.id, w)); drawDetail(row.id, w); };
    }
  }
}

function drawDetail(view, width) {
  const r = results.get(key(view, width));
  const box = $("qa-detail");
  box.replaceChildren();
  const h2 = document.createElement("h2");
  h2.textContent = `${view} · ${width}px · ${r ? `${r.ms} ms` : ""}`;
  box.appendChild(h2);
  if (!r?.issues.length) { box.append("Bulgu yok."); return; }
  for (const i of r.issues) {
    const row = document.createElement("div");
    row.className = "qa-issue";
    row.innerHTML = `<span class="lv ${i.level}"></span><span class="ck"></span><div><span class="m"></span><code></code></div>`;
    row.querySelector(".lv").textContent = i.level;
    row.querySelector(".ck").textContent = i.check;
    row.querySelector(".m").textContent = i.msg;
    row.querySelector("code").textContent = i.at;
    box.appendChild(row);
  }
}

function drawSummary() {
  const all = [...results.values()].flatMap((r) => r.issues);
  const errs = all.filter((i) => i.level === "hata").length;
  const byCheck = {};
  for (const i of all) byCheck[i.check] = (byCheck[i.check] || 0) + 1;
  const stat = (cls, value, label) => {
    const d = document.createElement("div");
    d.className = `qa-stat ${cls}`;
    d.innerHTML = "<b></b><span></span>";
    d.querySelector("b").textContent = value;
    d.querySelector("span").textContent = label;
    return d;
  };
  $("qa-summary").replaceChildren(
    stat(errs ? "bad" : "ok", errs, "hata"),
    stat(all.length - errs ? "warn" : "ok", all.length - errs, "uyarı"),
    stat("", `${results.size}/${TOTAL}`, "ekran × genişlik + senaryo"),
    ...Object.entries(byCheck).sort((a, b) => b[1] - a[1]).map(([k, n]) => stat("", n, k)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOTAL = ROWS.reduce((n, r) => n + r.widths.length, 0);

/** Ekran yerlesti mi: gorunum takili, yukleme gostergesi yok, DOM 500ms sessiz. */
async function settle(frame) {
  const start = performance.now();
  let lastChange = performance.now();
  let observer = null;
  while (performance.now() - start < 12000) {
    const doc = frame.contentDocument;
    if (doc?.querySelector("#main .view") && !observer) {
      observer = new frame.contentWindow.MutationObserver(() => { lastChange = performance.now(); });
      observer.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: false });
      lastChange = performance.now();
    }
    const busy = doc?.querySelector("#main .busy-line, #main .skel");
    if (observer && !busy && performance.now() - lastChange > 500) break;
    await sleep(100);
  }
  observer?.disconnect();
  return performance.now() - start;
}

async function audit(view, width) {
  const frame = document.createElement("iframe");
  frame.width = width;
  frame.height = HEIGHT;
  $("qa-stage").appendChild(frame);
  const t0 = performance.now();
  const issues = [];
  const errors = [];
  // "/static/..." ile baslayan ad dogrudan bir sayfadir (denetim fiksturu gibi).
  frame.src = view.startsWith("/") ? view : `/#/${view}`;
  await new Promise((r) => frame.addEventListener("load", r, { once: true }));
  const win = frame.contentWindow;
  win.addEventListener("error", (e) => errors.push(e.message));
  win.addEventListener("unhandledrejection", (e) => errors.push(String(e.reason?.message || e.reason)));
  const origError = win.console.error;
  win.console.error = (...a) => { errors.push(a.map(String).join(" ")); origError.apply(win.console, a); };
  await settle(frame);
  const doc = frame.contentDocument;
  if (!doc.querySelector("#main .view")) issues.push({ check: "yukleme", level: "hata", msg: "Ekran yuklenmedi", at: "" });
  // Gecici giris animasyonlari olcumu bozmasin: sonlu olanlar bitirilir.
  issues.push(...await motionChecks(doc));
  for (const a of doc.getAnimations()) {
    if (a.effect?.getComputedTiming?.().iterations !== Infinity) { try { a.finish(); } catch { /* */ } }
  }
  // Olcum sirasinda renk gecisleri kapali: tema degisince ara renkler okunmasin.
  const freeze = doc.createElement("style");
  freeze.textContent = "*, *::before, *::after { transition: none !important; }";
  doc.head.appendChild(freeze);
  for (const theme of THEMES) {
    doc.documentElement.dataset.theme = theme;
    doc.documentElement.dataset.resolvedTheme = theme;
    // Arka plan sekmesinde kare cizilmez; rAF beklenirken zaman asimi da var.
    await Promise.race([new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r))), sleep(120)]);
    const found = runChecks(doc, { width, iconNames: ICON_NAMES, theme });
    // Temadan bagimsiz denetimler yalnizca ilk temada sayilir.
    issues.push(...(theme === THEMES[0] ? found : found.filter((i) => i.check === "karsitlik")));
  }
  for (const msg of errors) issues.push({ check: "konsol", level: "hata", msg: msg.slice(0, 200), at: "" });
  frame.remove();
  // Ayni bulgu bircok ogede tekrar ederse tek satira indir.
  const merged = new Map();
  for (const i of issues) {
    const k = `${i.level}|${i.check}|${i.msg.replace(/\d+(\.\d+)?/g, "#")}|${i.at.split(" > ").pop()}`;
    if (!merged.has(k)) merged.set(k, { ...i, count: 1 }); else merged.get(k).count += 1;
  }
  return { issues: [...merged.values()].map((i) => (i.count > 1 ? { ...i, msg: `${i.msg} ×${i.count}` } : i)),
    ms: Math.round(performance.now() - t0) };
}

/** Senaryo: ayni iframe duzeni, adimlar kullanicinin yaptigi gibi tiklar. Kullanicinin
 *  kayitli ayarlari (tema gibi) senaryodan once alinip sonra geri yazilir. */
async function scenario(sc, width) {
  const saved = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("satranc.")) saved[k] = localStorage.getItem(k); }
  const frame = document.createElement("iframe");
  frame.width = width;
  frame.height = HEIGHT;
  $("qa-stage").appendChild(frame);
  const t0 = performance.now();
  const issues = [];
  frame.src = `/#/${sc.view}`;
  await new Promise((r) => frame.addEventListener("load", r, { once: true }));
  const errors = [];
  frame.contentWindow.addEventListener("error", (e) => errors.push(e.message));
  await settle(frame);
  const expect = (ok, msg) => { if (!ok) throw new Error(msg); };
  try {
    await sc.run(frame.contentDocument, expect, frame.contentWindow);
  } catch (e) {
    issues.push({ check: "senaryo", level: "hata", msg: String(e.message || e), at: sc.view });
  }
  for (const msg of errors) issues.push({ check: "konsol", level: "hata", msg: msg.slice(0, 200), at: "" });
  frame.remove();
  for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, v);
  return { issues, ms: Math.round(performance.now() - t0) };
}

async function run() {
  $("qa-run").disabled = true;
  results.clear();
  drawMatrix();
  // Ekran denetimleri paralel; senaryolar ayarlari degistirebildigi icin sonra ve tek tek.
  const jobs = ROWS.filter((r) => r.kind === "view").flatMap((row) => row.widths.map((w) => [row, w]));
  let done = 0;
  const worker = async () => {
    while (jobs.length) {
      const [row, w] = jobs.shift();
      const k = key(row.id, w);
      try { results.set(k, row.kind === "view" ? await audit(row.id, w) : await scenario(row.sc, w)); } catch (e) {
        results.set(k, { issues: [{ check: "kosucu", level: "hata", msg: String(e.message || e), at: "" }], ms: 0 });
      }
      done += 1;
      $("qa-progress").textContent = `${done}/${TOTAL}`;
      drawMatrix();
      drawSummary();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  jobs.push(...ROWS.filter((r) => r.kind === "scenario").flatMap((row) => row.widths.map((w) => [row, w])));
  await worker();
  const report = { views: VIEWS, widths: WIDTHS, themes: THEMES, scenarios: RUN_SCENARIOS ? SCENARIOS.map((x) => x.name) : [],
    results: Object.fromEntries([...results].map(([k, r]) => [k, r])) };
  const errs = [...results.values()].flatMap((r) => r.issues).filter((i) => i.level === "hata").length;
  const warns = [...results.values()].flatMap((r) => r.issues).length - errs;
  window.__QA = report;
  $("qa-json").textContent = JSON.stringify(report);
  document.title = `QA:BITTI hata=${errs} uyari=${warns}`;
  $("qa-progress").textContent = `bitti · ${errs} hata · ${warns} uyarı`;
  $("qa-run").disabled = false;
}

$("qa-run").addEventListener("click", run);
drawMatrix();
if (params.get("oto") === "1") run();

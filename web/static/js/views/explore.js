// Kesif: serbest analiz masasi. Her iki taraf da oynanabilir; motor, teori,
// durum tablosu ve istihbarat katmanlari ayni anda.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { setting, saveSetting } from "../core/store.js";
import { navigate, replaceQuery } from "../core/router.js";
import { num, plyLabel } from "../core/format.js";
import { toast } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { keyScope, sheet, boardStage, moveSound, fmtSan } from "./common.js";
import { createPlanner } from "./planner.js";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const LAYERS = [["tehdit", "Düşman tehdidi"], ["tehdit_dost", "Dost tehdidi"], ["kontrol", "Kontrol"], ["zayif", "Zayıf taşlar"],
  ["sah", "Şah bölgesi"], ["piyon", "Piyonlar"], ["motor", "Motor hattı"]];

let keys = null;
let ex = null;
let el = null;

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("kesif");
  const boardCol = h("div.board-col");
  const panel = h("aside.panel");
  el.append(h("div.view-head", {}, h("h1.view-title", {}, "Serbest tahta"),
    h("span.view-sub", {}, "Analiz masası: iki tarafı da oyna, motorun ve teorinin ne dediğine bak.")),
  h("div.split.wide-panel", {}, boardCol, panel));
  const stage = boardStage(boardCol, { orientation: "white", interactive: true, evalbar: true });
  const ui = {
    evalFig: h("div.figure.xl", {}, "—"), evalSub: h("div.small.faint"), engineStatus: h("div.engine-status"),
    lines: h("div.lines-list"), tablebase: h("div", { hidden: true, style: { marginTop: "10px" } }),
    theory: h("div"), table: h("div"), layers: h("div.chips"), trail: h("div.trail"),
    fen: h("input", { type: "text", spellcheck: "false", "aria-label": "FEN" }),
    planHost: h("div"), planSide: "turn",
  };
  function planSheet() {
    const seg = h("div.seg");
    for (const [k, label] of [["turn", "Sıradaki"], ["white", "Beyaz"], ["black", "Siyah"]]) {
      seg.appendChild(h("button", { "data-k": k, "aria-pressed": String(ui.planSide === k), onclick: () => {
        ui.planSide = k;
        seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === k)));
        ex.planner.refresh();
      } }, label));
    }
    return sheet("Harekât planı", [ui.planHost], { right: seg });
  }
  const profileSeg = h("div.seg");
  for (const [key, label] of [["scan", "Hızlı"], ["standard", "Standart"], ["deep", "Derin"]]) {
    profileSeg.appendChild(h("button", { "data-p": key, "aria-pressed": String((setting("analysisProfile") || "standard") === key),
      onclick: () => {
        saveSetting("analysisProfile", key);
        profileSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.p === key)));
        analyze(ex.history[ex.index].fen);
      } }, label));
  }
  panel.append(
    sheet("Motor", [h("div.row.between", {}, h("div", {}, ui.evalFig, ui.evalSub), profileSeg), ui.engineStatus,
      h("hr.rule"), ui.lines, ui.tablebase]),
    planSheet(),
    sheet("Teori", [ui.theory]),
    sheet("Durum tablosu", [ui.table]),
    sheet("Tahta katmanları", [ui.layers]),
    sheet("Pozisyon", [
      h("div.fen-row", {}, ui.fen, h("button.btn", { onclick: () => loadFen(ui.fen.value.trim()) }, "Yükle")),
      h("div.trail", { style: { marginTop: "10px" } }, ui.trail),
      h("div.row", { style: { marginTop: "10px" } },
        h("button.btn.sm", { onclick: () => back() }, icon("back", "sm"), "Geri"),
        h("button.btn.sm", { onclick: () => reset() }, "Başlangıç"),
        h("button.btn.sm", { onclick: () => stage.flip() }, icon("flip", "sm"), "Çevir"),
        h("button.btn.sm", { onclick: () => copyFen() }, icon("copy", "sm"), "FEN"),
        h("button.btn.sm.primary", { onclick: () => playFrom() }, icon("oyna", "sm"), "Bu pozisyonu oyna"))]));
  ex = { stage, board: stage.board, ui, history: [], index: 0, layers: [...(setting("layers")?.explore || [])], data: null };
  ex.planner = createPlanner({
    board: stage.board, autoShow: false, extraShapes: () => bestArrow(),
    load: () => api.post("/api/analyze/plan", { fen: ex.history[ex.index].fen, color: planSide(), engine: false }, { key: "plan" }),
    note: "Kartın üstüne gel ya da tıkla: plan tahtaya çizilir.",
  });
  ui.planHost.replaceChildren(ex.planner.el);
  renderLayerChips();
  stage.board.on("move", (uci) => apply(uci));
  keys.key("arrowleft", () => back(), "Geri");
  keys.key("arrowright", () => forward(), "İleri");
  keys.key("f", () => stage.flip(), "Tahtayı çevir");
  keys.key("e", () => { const best = ex.data?.lines?.[0]; if (best) apply(best.uci); }, "Motorun hamlesini oyna");
  const fen = query.fen || START;
  const line = query.hat ? query.hat.split(/\s+/).filter(Boolean) : [];
  ex.history = [{ fen, san: null, uci: null }];
  await analyze(fen);
  for (const uci of line) {
    // hat parametresi: tek tek uygulanir (motorsuz hizli yol yok; standart profil yavas olmasin diye scan)
    const ok = await apply(uci, { quiet: true, profile: "scan" });
    if (!ok) break;
  }
  if (line.length) analyze(ex.history[ex.index].fen);
}

export async function update(args, query) {
  if (!ex) return;
  if (query.hat) { unmount(); el.replaceChildren(); await mount(el, args, query); return; }
  if (query.fen && query.fen !== ex.history[ex.index]?.fen) loadFen(query.fen);
}

export function unmount() {
  keys?.dispose();
  clearTimeout(ex?.planTimer);
  ex?.planner.destroy();
  ex?.stage.board.destroy();
  ex = null;
}

async function analyze(fen, profile = null) {
  if (!ex) return null;
  const { ui } = ex;
  ui.fen.value = fen;
  // Tahta motoru beklemez: pozisyon hemen cizilir, yasal hamleler cevapla gelir.
  if (ex.board.fen !== fen) ex.board.set({ fen, legal: {}, interactive: false, animate: false });
  ui.engineStatus.replaceChildren(h("span.dot.warn"), "motor hesaplıyor…");
  let data;
  try {
    data = await api.post("/api/analyze/position", { fen, profile: profile || setting("analysisProfile") || "standard", multipv: 3 },
      { key: "explore" });
  } catch (e) {
    if (!ex || e.name === "AbortError") return null;
    ui.engineStatus.replaceChildren(h("span.dot.bad"), e.message);
    toast(e.message, "error");
    return null;
  }
  if (!ex) return null;
  render(data);
  return data;
}

function render(data) {
  const { ui, board, stage } = ex;
  ex.data = data;
  const b = data.board;
  const entry = ex.history[ex.index];
  board.set({ fen: b.fen, legal: b.legal_moves, interactive: !b.is_game_over,
    lastMove: entry.uci ? { from: entry.uci.slice(0, 2), to: entry.uci.slice(2, 4) } : null, check: b.check_square });
  stage.setEval(data.cp);
  ui.evalFig.textContent = data.eval;
  ui.evalSub.textContent = b.is_game_over ? (b.termination || "Oyun bitti")
    : `${b.turn === "white" ? "Beyaz" : "Siyah"} oynar · beyazın şansı %${num(data.wp_white, 0)}`;
  ui.engineStatus.replaceChildren(`derinlik ${data.depth} · ${data.features.phase_label}`);
  // hatlar
  ui.lines.replaceChildren(...data.lines.map((line) => h("div.eline", {},
    h(`span.ev.${line.cp >= 0 ? "pos" : "neg"}`, {}, line.eval),
    h("div", {},
      h("div.pv", {}, line.line.slice(0, 8).map((san, k) => h(`button${k === 0 ? ".first" : ""}`, {
        onclick: () => applyLine(line.line_uci.slice(0, k + 1)),
        onmouseenter: () => { const u = line.line_uci[k]; if (u) board.setArrows([{ from: u.slice(0, 2), to: u.slice(2, 4), kind: k % 2 === 0 ? "alt" : "dikkat" }]); },
        onmouseleave: () => board.setArrows(bestArrow()),
      }, `${k === 0 ? plyLabel(b.ply + 1) : ""}${fmtSan(san)}`))),
      line.motifs?.length ? h("div.motif-chips", {}, line.motifs.map((m) => h("span.chip.alt", { title: m.detail }, m.label))) : null))));
  if (!data.lines.length) ui.lines.replaceChildren(h("p.faint", {}, b.is_game_over ? "Oyun bitti." : "Hat yok."));
  const tb = data.tablebase;
  ui.tablebase.hidden = !tb;
  if (tb) {
    const tone = { win: "onay", loss: "dikkat", draw: "alt" }[tb.category] || "alt";
    ui.tablebase.replaceChildren(
      h("div.row", {}, h(`span.chip.${tone}`, {}, tb.label),
        tb.dtm ? h("span.small.faint", {}, `mata ${Math.ceil(Math.abs(tb.dtm) / 2)} hamle`) : null,
        h("span.small.faint", {}, `${tb.pieces} taş · ${tb.source}`)),
      tb.moves.length ? h("div.chips", { style: { marginTop: "6px" } }, tb.moves.map((m) => h("button.chip", {
        title: m.label, onclick: () => apply(m.uci),
      }, `${fmtSan(m.san)} · ${m.label}`))) : null);
  }
  board.setArrows(bestArrow());
  // teori
  ui.theory.replaceChildren(
    data.opening ? h("div", { style: { marginBottom: "8px" } }, h("span.micro", {}, data.opening.eco), " ", h("b", {}, data.opening.name)) : h("p.small.faint", {}, "Bu pozisyonun kitapta bir adı yok."),
    data.book_continuations.length ? h("div.chips", {}, data.book_continuations.map((c) => h("button.chip", {
      title: c.name || "", onclick: () => apply(c.uci) }, fmtSan(c.san)))) : h("p.small.faint", {}, "Kitap burada bitiyor."));
  // durum tablosu
  const f = data.features;
  const row = (label, w, bl, max = null) => {
    const total = max || Math.max(1, Math.abs(w) + Math.abs(bl));
    return h("tr", {}, h("td.v", {}, String(w)),
      h("td", { style: { width: "40%" } }, h("div.duel", { style: { justifyContent: "flex-end" } }, h("span.w", { style: { width: `${(Math.abs(w) / total) * 100}%` } }))),
      h("td.k", {}, label),
      h("td", { style: { width: "40%" } }, h("div.duel", {}, h("span.b", { style: { width: `${(Math.abs(bl) / total) * 100}%` } }))),
      h("td.v", {}, String(bl)));
  };
  ui.table.replaceChildren(h("table.feat-table", {},
    h("tr", {}, h("td.v.micro", {}, "Beyaz"), h("td"), h("td.k"), h("td"), h("td.v.micro", {}, "Siyah")),
    row("merkez", f.center[0], f.center[1]),
    row("alan", f.space[0], f.space[1]),
    row("hareket", f.mobility[0], f.mobility[1]),
    row("gelişim", f.developed[0], f.developed[1], 4),
    row("şah güvenliği", Math.round(f.king_safety[0]), Math.round(f.king_safety[1]), 100),
    row("şaha saldıran", f.king_attackers[1], f.king_attackers[0]),
    row("geçer piyon", f.pawns_white.passed, f.pawns_black.passed),
    row("izole piyon", f.pawns_white.isolated, f.pawns_black.isolated),
    row("piyon adası", f.pawns_white.islands, f.pawns_black.islands)),
  h("p.small.faint", { style: { marginTop: "8px" } }, `Materyal: ${f.material_diff > 0 ? "Beyaz +" : f.material_diff < 0 ? "Siyah +" : "eşit"}${f.material_diff ? Math.abs(f.material_diff) : ""}`
    + `${f.bishop_pair[0] ? " · beyazda fil çifti" : ""}${f.bishop_pair[1] ? " · siyahta fil çifti" : ""}`));
  renderTrail();
  applyLayers(false);
  clearTimeout(ex.planTimer);
  ex.planTimer = setTimeout(() => ex?.planner.refresh(), 250);
}

function planSide() {
  const side = ex.ui.planSide;
  return side === "turn" ? null : side;
}

function bestArrow() {
  const best = ex?.data?.lines?.[0];
  if (!best || ex.layers.includes("motor")) return [];
  return [{ from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), kind: "alt", width: 0.12, opacity: 0.55 }];
}

async function apply(uci, { quiet = false, profile = null } = {}) {
  if (!ex) return false;
  const cur = ex.history[ex.index];
  let data;
  try {
    data = await api.post("/api/analyze/apply", { fen: cur.fen, uci, profile: profile || setting("analysisProfile") || "standard", multipv: 3 },
      { key: "explore" });
  } catch (e) {
    if (!ex) return false;
    // Baska bir analiz istegi bunu iptal etmis olabilir: tas yerine doner, konum tutarli kalir.
    ex.board.revert();
    if (e.name === "AbortError") return false;
    toast(e.message, "error");
    return false;
  }
  if (!ex) return false;
  ex.history = ex.history.slice(0, ex.index + 1);
  ex.history.push({ fen: data.fen, san: data.san, uci: data.applied_uci, data });
  ex.index += 1;
  if (!quiet) moveSound(data.san, data.board.turn !== "white", data.applied_uci.slice(2, 4));
  render(data);
  replaceQuery({ fen: data.fen, hat: null });
  return true;
}

async function applyLine(ucis) {
  for (const uci of ucis) {
    const ok = await apply(uci, { quiet: ucis.length > 1, profile: ucis.length > 1 ? "scan" : null });
    if (!ok) return;
  }
  if (ucis.length > 1) analyze(ex.history[ex.index].fen);
}

function go(index) {
  if (!ex || index < 0 || index >= ex.history.length) return;
  ex.index = index;
  const entry = ex.history[index];
  if (entry.data) render(entry.data);
  else analyze(entry.fen);
  replaceQuery({ fen: entry.fen });
}

function back() { if (ex) go(ex.index - 1); }
function forward() { if (ex) go(ex.index + 1); }

function reset() {
  if (!ex) return;
  ex.history = [{ fen: START, san: null, uci: null }];
  ex.index = 0;
  analyze(START);
  replaceQuery({ fen: null });
}

function loadFen(fen) {
  if (!ex || !fen) return;
  ex.history = [{ fen, san: null, uci: null }];
  ex.index = 0;
  analyze(fen);
  replaceQuery({ fen });
}

async function copyFen() {
  try { await navigator.clipboard.writeText(ex.history[ex.index].fen); toast("FEN kopyalandı.", "success"); }
  catch { toast("Kopyalanamadı.", "error"); }
}

function playFrom() {
  const fen = ex.history[ex.index].fen;
  navigate("oyna", [], { fen, renk: fen.split(" ")[1] === "w" ? "white" : "black" });
}

function renderTrail() {
  const { ui, history, index } = ex;
  ui.trail.replaceChildren(
    h(`button${index === 0 ? ".cur" : ""}`, { onclick: () => go(0) }, "◦"),
    ...history.slice(1).map((entry, k) => h(`button${index === k + 1 ? ".cur" : ""}`, { onclick: () => go(k + 1) }, fmtSan(entry.san))));
}

function renderLayerChips() {
  ex.ui.layers.replaceChildren(...LAYERS.map(([key, label]) => h(`button.chip${ex.layers.includes(key) ? ".solid" : ""}`, {
    onclick: () => {
      ex.layers = ex.layers.includes(key) ? ex.layers.filter((k) => k !== key) : [...ex.layers, key];
      saveSetting("layers", { ...(setting("layers") || {}), explore: ex.layers });
      renderLayerChips();
      applyLayers(true);
      ex.board.setArrows(bestArrow());
    } }, label)));
}

function applyLayers(sweep) {
  if (!ex?.data) return;
  const intel = ex.data.board.intel;
  const perspective = ex.data.board.turn;
  const engineLine = ex.data.lines?.[0]?.line_uci || null;
  ex.board.setLayers(intel, ex.layers, { perspective, engineLine, sweep: sweep && ex.layers.includes("tehdit") });
  if (sweep && ex.layers.includes("tehdit")) sound.sweep();
}


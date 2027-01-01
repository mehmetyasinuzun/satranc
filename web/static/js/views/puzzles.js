// Tatbikat: kendi oyunlarindan uretilmis bulmacalar.
// Mavi Takim = kacirdigin kazanc (senin tarafin). Kirmizi Takim = izin verdigin
// taktik: tahta doner, rakibin yerine gecip seni nasil cezalandirdigini bulursun.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { store } from "../core/store.js";
import { navigate, replaceQuery } from "../core/router.js";
import { num, interval, relTime } from "../core/format.js";
import { toast } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { animate, reduced } from "../ui/motion.js";
import { keyScope, sheet, boardStage, moveSound, fmtSan, followJob, jobCard, emptyState, skeleton } from "./common.js";

let keys = null;
let el = null;
let pz = null;

const SKILL_LABEL = () => Object.fromEntries(Object.entries(store.get("meta")?.dimensions || {}).map(([k, d]) => [k, d.name]));

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("bulmaca");
  const skill = query.beceri || null;
  const boardCol = h("div.board-col");
  const panel = h("aside.panel");
  const head = h("div.view-head", {}, h("h1.view-title", {}, "Bulmaca"),
    h("span.view-sub", {}, "Kendi oyunlarındaki kırılma anları; aralıklı tekrarla geri gelir."));
  el.append(head, h("div.split", {}, boardCol, panel));
  const stage = boardStage(boardCol, { orientation: store.get("profile") ? "white" : "white", evalbar: false });
  pz = { stage, board: stage.board, panel, skill, exclude: [], streak: 0, puzzle: null, step: 0, hints: 0, startedAt: 0,
    done: false };
  pz.board.on("move", onMove);
  keys.key("n", () => next(), "Sonraki bulmaca", () => pz?.done);
  keys.key("enter", () => next(), "", () => pz?.done);
  keys.key("h", () => hint(), "İpucu (kademeli)", () => pz && !pz.done);
  keys.key("f", () => stage.flip(), "Tahtayı çevir");
  if (query.uret) await generate(Number(query.uret) || 20);
  else await next();
}

export async function update(args, query) {
  if (!pz) return;
  if (query.uret) { await generate(Number(query.uret) || 20); return; }
  if ((query.beceri || null) !== pz.skill) {
    pz.skill = query.beceri || null;
    pz.exclude = [];
    await next();
  }
}

export function unmount() {
  keys?.dispose();
  pz?.stopJob?.();
  pz?.stage.board.destroy();
  el?.classList.remove("red-team");
  pz = null;
}

async function next() {
  if (!pz) return;
  const { panel } = pz;
  panel.replaceChildren(skeleton(4));
  let data;
  try {
    data = await api.get(`/api/puzzles/next${qs({ skill: pz.skill, exclude: pz.exclude.slice(-20).join(",") })}`, { key: "pz-next" });
  } catch (e) {
    if (e.name !== "AbortError") panel.replaceChildren(emptyState("Bulmaca alınamadı", e.message));
    return;
  }
  if (!pz) return;
  if (!data.puzzle) { renderEmpty(data); return; }
  pz.puzzle = data.puzzle;
  pz.step = 0;
  pz.hints = 0;
  pz.hintTier = 0;
  pz.done = false;
  pz.startedAt = performance.now();
  pz.streakNow = data.streak;
  pz.counts = data.counts;
  const p = data.puzzle;
  const red = p.team === "red";
  const userColor = store.get("profile")?.id ? (p.side_to_move === "white" ? (red ? "black" : "white") : (red ? "white" : "black")) : "white";
  // Kirmizi takim: once kendi tarafindan bak, sonra tahta rakibin tarafina doner.
  el.classList.toggle("red-team", red);
  const { board } = pz;
  board.setArrows([]);
  board.setMarks({});
  if (red && !reduced()) {
    board.set({ fen: p.fen, legal: {}, interactive: false, lastMove: null, animate: false, orientation: userColor });
    renderPanel();
    sound.whoosh();
    await new Promise((r) => setTimeout(r, 380));
    await board.rotateTo(p.side_to_move);
    pz.stage.placePlates?.();
  } else {
    board.set({ fen: p.fen, orientation: p.side_to_move, animate: false, lastMove: null });
    renderPanel();
  }
  if (!pz || pz.puzzle !== p) return;
  board.set({ legal: p.legal_moves, interactive: true, check: p.check_square });
  pz.startedAt = performance.now();
}

function renderEmpty(data) {
  el.classList.remove("red-team");
  const { panel, board } = pz;
  board.set({ fen: "8/8/8/8/8/8/8/8 w - - 0 1", interactive: false, animate: false });
  const counts = data.counts || {};
  const games = store.get("state")?.counts?.games || 0;
  const actions = [];
  if (data.busy) actions.push(h("div.busy-line"));
  else if (games) actions.push(h("button.btn.primary", { onclick: () => generate(20) }, icon("bolt", "sm"), "Oyunlarımdan 20 bulmaca üret"));
  else actions.push(h("button.btn.primary", { onclick: () => navigate("oyna", [], { yeni: "1" }) }, "Önce bir oyun oyna"));
  if (pz.skill) actions.push(h("button.btn", { onclick: () => navigate("bulmaca") }, "Filtreyi kaldır"));
  panel.replaceChildren(
    sheet("Kuyruk", [
      h("p.prose", {}, data.message),
      data.next_due_at ? h("p.small.faint", {}, `Sıradaki tekrar ${relTime(data.next_due_at)}.`) : null,
      h("div.counter-row", { style: { margin: "12px 0" } },
        h("div.cell", {}, h("div.micro", {}, "Toplam"), h("div.figure", {}, String(counts.total || 0))),
        h("div.cell", {}, h("div.micro", {}, "Bekleyen"), h("div.figure", {}, String(counts.due || 0)))),
      h("div.stack", {}, actions)]),
    pz.jobBox = h("div"),
  );
  statsSheet();
}

function renderPanel() {
  const p = pz.puzzle;
  const red = p.team === "red";
  const labels = SKILL_LABEL();
  const theme = h("span.redact", {}, p.theme_label || "taktik");
  pz.ui = {
    theme,
    steps: h("div.steps", {}, Array.from({ length: p.solver_moves }, (_, i) => h(`i${i === 0 ? ".cur" : ""}`))),
    feedback: h("div.feedback"),
    hintBtns: [1, 2, 3].map((tier) => h("button.btn.sm", { onclick: () => hint(tier), disabled: tier !== 1 },
      ["", "Motif", "Taş", "Hamle"][tier])),
    after: h("div"),
  };
  const skillChip = pz.skill ? h("button.chip.solid", { onclick: () => navigate("bulmaca"), title: "Filtreyi kaldır" },
    `${labels[pz.skill] || pz.skill} ×`) : null;
  pz.panel.replaceChildren(
    sheet(null, [
      h("div.team-head", {}, icon(red ? "shield" : "target"), h("span.team", {}, red ? "Kırmızı takım · savunma" : "Mavi takım · saldırı"),
        h("span.grow"), pz.streakNow ? h("span.streak", {}, `${pz.streakNow} günlük seri`) : null),
      h("div.small.faint", { style: { margin: "4px 0 10px" } },
        red ? "Kendi oyununda sana karşı oynanmış bir taktik." : "Kendi oyununda kaçırdığın bir kazanç."),
      h("p.prompt", {}, red ? `Düşmanın yerindesin: ${p.side_to_move === "white" ? "Beyaz" : "Siyah"} oynar. Sana karşı oynanan taktiği bul.`
        : `${p.side_to_move === "white" ? "Beyaz" : "Siyah"} oynar. ${p.prompt}`),
      h("div.theme-line", {}, h("span.micro", {}, "Motif"), theme, h("span.small.faint.redact-note", {}, "gizli · 1. ipucu açar")),
      h("div.row.between", { style: { marginTop: "10px" } }, p.solver_moves > 1 ? pz.ui.steps : h("span"),
        h("span.small.faint", {}, `${p.solver_moves} hamle · zorluk ${num(p.difficulty ?? 0, 0)}`)),
      skillChip ? h("div", { style: { marginTop: "10px" } }, skillChip) : null]),
    sheet("İpucu", [h("div.hint-tiers", {}, pz.ui.hintBtns), h("p.small.faint", { style: { marginTop: "6px" } },
      "Her ipucu tekrar aralığını kısaltır.")]),
    sheet("Rapor", [pz.ui.feedback, pz.ui.after]),
    pz.jobBox = h("div"),
  );
  pz.ui.feedback.replaceChildren(h("p.msg.faint", {}, "Hamleni yap."));
}

async function onMove(uci) {
  if (!pz || pz.done || !pz.puzzle) return;
  const p = pz.puzzle;
  const { board } = pz;
  board.setInteractive(false);
  const ms = Math.round(performance.now() - pz.startedAt);
  let res;
  try {
    res = await api.post(`/api/puzzles/${p.id}/move`, { uci, step: pz.step, ms_spent: ms, hints_used: pz.hints });
  } catch (e) {
    board.revert();
    board.setInteractive(true);
    toast(e.message, "error");
    return;
  }
  if (!pz || pz.puzzle !== p) return;
  const r = res.result;
  if (r.reason === "illegal" || r.reason === "invalid") {
    board.revert();
    board.setInteractive(true);
    sound.illegal();
    return;
  }
  moveSound(r.played_san, true, uci.slice(2, 4));
  if (r.correct && !r.done) {
    board.flash(uci.slice(2, 4), "good");
    pz.step = r.next_step;
    setSteps(pz.step);
    pz.ui.feedback.replaceChildren(h("div.notice.good", {}, icon("check", "sm"), h("div.msg", {}, r.message)));
    pz.hintTier = 0;
    resetHintButtons();
    await new Promise((resolve) => setTimeout(resolve, 420));
    if (!pz || pz.puzzle !== p) return;
    board.set({ fen: res.position.fen, lastMove: { from: r.reply.slice(0, 2), to: r.reply.slice(2, 4) },
      legal: res.position.legal_moves, interactive: true });
    moveSound(r.reply_san, false, r.reply.slice(2, 4));
    return;
  }
  finish(res, uci);
}

function setSteps(step) {
  [...pz.ui.steps.children].forEach((i, k) => { i.className = k < step ? "done" : k === step ? "cur" : ""; });
}

function finish(res, uci) {
  const r = res.result;
  const p = pz.puzzle;
  const sol = res.solution || {};
  pz.done = true;
  pz.exclude.push(p.id);
  const { board } = pz;
  board.setInteractive(false);
  pz.ui.theme.classList.add("declassified");
  pz.ui.hintBtns.forEach((b) => { b.disabled = true; });
  if (r.correct) {
    setSteps(p.solver_moves);
    board.flash(uci.slice(2, 4), "good");
    sound.correct(res.streak || 0);
    pz.ui.feedback.replaceChildren(h("div.notice.good", {}, icon("check", "sm"), h("div.msg", {}, r.message)));
  } else {
    board.flash(uci.slice(2, 4), "bad");
    board.shake(uci.slice(2, 4));
    sound.wrong();
    const best = sol.solution_line_uci?.[pz.step * 2];
    if (best) setTimeout(() => {
      if (!pz || pz.puzzle !== p) return;
      board.revert();
      board.setArrows([{ from: best.slice(0, 2), to: best.slice(2, 4), kind: "dost", draw: true }]);
    }, 700);
    pz.ui.feedback.replaceChildren(h("div.notice.bad", {}, icon("close", "sm"), h("div.msg", {}, r.message)));
  }
  const schedule = res.schedule;
  pz.ui.after.replaceChildren(
    h("hr.rule"),
    sol.solution_line?.length ? h("div", {}, h("div.micro", { style: { marginBottom: "6px" } }, "Çözüm hattı"),
      h("div.pv", {}, sol.solution_line.map((san, i) => h(`button${i % 2 === 0 ? ".first" : ""}`, {}, fmtSan(san))))) : null,
    sol.played_san ? h("p.small.faint", { style: { marginTop: "8px" } },
      p.team === "red" ? `Oyunda sen ${fmtSan(sol.played_san)} oynayıp bu taktiğe izin vermiştin.`
        : `Oyunda ${fmtSan(sol.played_san)} oynamıştın.`) : null,
    schedule ? h("div.srs-card", { style: { marginTop: "10px" } },
      h("span.micro", {}, "Sonraki tekrar"), h("span.when", {}, schedule.next_in || interval(schedule.interval_days)),
      h("span.micro", {}, "Tekrar"), h("span", {}, `${schedule.reps}. kez · ${schedule.lapses} unutma`))
      : h("p.small.faint", {}, "Bu bulmaca bugün zaten kaydedildi; tekrar sayılmadı."),
    h("div.row", { style: { marginTop: "12px" } },
      h("button.btn.primary", { onclick: () => next(), autofocus: true }, "Sonraki", h("span.kbd", {}, "N")),
      sol.game_id ? h("button.btn", { onclick: () => navigate("analiz", [String(sol.game_id)], { ply: sol.ply || 0 }) },
        "Oyundaki anı aç") : null,
      h("button.btn.ghost", { onclick: () => navigate("kesif", [], { fen: p.fen }) }, "Serbest tahtada incele")));
  if (!reduced()) animate(pz.ui.after, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { spring: "panel" });
}

function resetHintButtons() {
  pz.ui.hintBtns.forEach((b, i) => { b.disabled = i !== 0; });
}

async function hint(tier = null) {
  if (!pz || pz.done || !pz.puzzle) return;
  const p = pz.puzzle;
  const want = tier || Math.min(3, (pz.hintTier || 0) + 1);
  try {
    const data = await api.get(`/api/puzzles/${p.id}/hint${qs({ step: pz.step, tier: want })}`);
    if (!pz || pz.puzzle !== p) return;
    pz.hintTier = want;
    pz.hints = Math.max(pz.hints, want);
    pz.ui.hintBtns.forEach((b, i) => { b.disabled = i + 1 > want + 1 || i + 1 <= want; });
    const msgs = [];
    if (want >= 1) { msgs.push(`Motif: ${data.theme_label || "taktik"}.`); pz.ui.theme.classList.add("declassified"); }
    if (want >= 2 && data.from_square) { msgs.push(`${data.from_square} karesindeki ${data.piece || "taş"} ile.`); pz.board.setMarks({ [data.from_square]: "info" }); }
    if (want >= 3 && data.uci) {
      msgs.push(`Hamle: ${fmtSan(data.san)}.`);
      pz.board.setArrows([{ from: data.uci.slice(0, 2), to: data.uci.slice(2, 4), kind: "dost", draw: true }]);
    }
    pz.ui.feedback.replaceChildren(h("div.notice", {}, icon("hint", "sm"), h("div.msg", {}, msgs.join(" "))));
    sound.page();
  } catch (e) { toast(e.message, "error"); }
}

async function generate(limit) {
  if (!pz) return;
  replaceQuery({ uret: null });
  try {
    const { job } = await api.post("/api/puzzles/generate", { limit, skills: pz.skill ? [pz.skill] : [] });
    renderEmpty({ message: "Bulmacalar üretiliyor: hatalı hamlelerin taranıyor, her aday motorla doğrulanıyor.", counts: {}, busy: true });
    const card = jobCard(job);
    pz.jobBox.replaceChildren(card.el);
    pz.stopJob = followJob(job, { card, onDone: () => { if (pz) { pz.exclude = []; next(); } },
      onError: () => { if (pz && !pz.puzzle) next(); } });
  } catch (e) { toast(e.message, "error"); }
}

async function statsSheet() {
  try {
    const s = await api.get("/api/puzzles/stats");
    if (!pz) return;
    const themes = (s.themes || []).slice(0, 8);
    pz.panel.appendChild(sheet("Tatbikat kaydı", [
      h("div.counter-row", {},
        h("div.cell", {}, h("div.micro", {}, "Bugün"), h("div.figure", {}, String(s.today?.reviews || 0),
          h("small", {}, ` / ${s.today?.correct || 0} doğru`))),
        h("div.cell", {}, h("div.micro", {}, "Seri"), h("div.figure", {}, String(s.streak || 0), h("small", {}, " gün")))),
      themes.length ? h("div.chips", { style: { marginTop: "12px" } },
        themes.map((t) => h("span.chip", { title: `${t.solved || 0}/${t.shown || 0} çözüldü` }, `${t.theme_label || t.theme} · ${t.n}`))) : null,
    ]));
  } catch { /* istatistik yalnizca bilgi */ }
}


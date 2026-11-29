// Egitim patikasi: tum ana acilislari unite unite ogreten yol.
// Genel gorunum: kivrimli patika, dugumler, yildizlar, siradaki ders.
// Ders: Tanis (oklarla, her hamlenin amaci) -> Hatirla (oksuz) ->
//       Uygula (motora karsi rotada oyun) -> Kurgula (Birlikte dusunelim).

import { h, icon, svg } from "../ui/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { plyLabel } from "../core/format.js";
import { toast } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { animate, reduced, stampIn } from "../ui/motion.js";
import { keyScope, sheet, boardStage, moveSound, fmtSan, emptyState, skeleton } from "./common.js";
import { createPlanner } from "./planner.js";

let keys = null;
let el = null;
let ls = null;   // ders durumu

const STEPS = [
  ["learn", "Tanış", "Hat tahtada oklarla; her hamlenin amacı yazılı."],
  ["recall", "Hatırla", "Aynı hattı oksuz oyna; hatasız bitirmek ikinci yıldız."],
  ["apply", "Uygula", "Motora karşı bu rotada oyun: rota sonuna kadar git."],
  ["plan", "Kurgula", "Bitiş konumunda saldırı planını birlikte kur."],
];
const STEP_KEY = { tanis: "learn", hatirla: "recall", uygula: "apply", kurgula: "plan" };
const STEP_SLUG = { learn: "tanis", recall: "hatirla", apply: "uygula", plan: "kurgula" };

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("patika");
  if (args[0]) await mountLesson(args[0], query);
  else await mountOverview();
}

export async function update(args, query) {
  unmount();
  el.replaceChildren();
  await mount(el, args, query);
}

export function unmount() {
  keys?.dispose();
  if (ls) {
    clearTimeout(ls.timer);
    ls.planner?.destroy();
    ls.stage?.board.destroy();
  }
  ls = null;
}

// ====================================================================== genel gorunum

async function mountOverview() {
  el.append(skeleton(4));
  let data;
  try { data = await api.get("/api/path"); } catch (e) {
    el.replaceChildren(emptyState("Patika yüklenemedi", e.message));
    return;
  }
  el.replaceChildren();
  const t = data.totals;
  const next = data.units.flatMap((u) => u.lessons).find((l) => l.key === data.next);
  const ring = progressRing(t.stars / Math.max(1, t.max_stars));
  el.append(h("section.path-hero.appear", {},
    h("div", {},
      h("div.micro", {}, "Eğitim patikası"),
      h("h1.path-title", {}, "Açılışları sırayla, anlayarak öğren"),
      h("p.lede", {}, "Her ders bir açılışın ana hattı: önce oklarla tanış, sonra oksuz hatırla, motora karşı uygula, "
        + "sonunda o yapıda saldırı planını birlikte kur."),
      next ? h("button.btn.primary.lg", { onclick: () => navigate("patika", [next.key]) }, icon("play", "sm"),
        `Sıradaki: ${next.title}`, h("span.kbd", {}, "⏎")) : h("div.stamp.onay", {}, "Patika tamam")),
    h("div.path-score", {}, ring, h("div.figure", {}, `${t.stars}`, h("small", {}, ` / ${t.max_stars} yıldız`)),
      h("div.small.faint", {}, `${t.done} / ${t.lessons} ders tamam`))));
  if (next) keys.key("enter", () => navigate("patika", [next.key]), "Sıradaki ders");
  data.units.forEach((unit, ui) => el.appendChild(unitTrail(unit, ui, data.next)));
}

function progressRing(ratio) {
  const r = 34, c = 2 * Math.PI * r;
  const arc = svg("circle", { cx: 40, cy: 40, r, fill: "none", stroke: "var(--onay)", "stroke-width": 6,
    "stroke-linecap": "round", "stroke-dasharray": c, "stroke-dashoffset": c, transform: "rotate(-90 40 40)" });
  const el_ = svg("svg", { viewBox: "0 0 80 80", width: 80, height: 80, class: "path-ring" },
    svg("circle", { cx: 40, cy: 40, r, fill: "none", stroke: "var(--bg-3)", "stroke-width": 6 }), arc);
  requestAnimationFrame(() => {
    arc.style.transition = reduced() ? "none" : "stroke-dashoffset 1200ms var(--e-decel)";
    arc.setAttribute("stroke-dashoffset", String(c * (1 - ratio)));
  });
  return el_;
}

function unitTrail(unit, unitIndex, nextKey) {
  const done = unit.lessons.filter((l) => l.done).length;
  const W = 520, STEP = 112, AMP = 150;
  const xs = unit.lessons.map((_, i) => W / 2 + Math.sin(i * 1.05 + unitIndex) * AMP);
  const ys = unit.lessons.map((_, i) => 56 + i * STEP);
  const H = ys.length ? ys[ys.length - 1] + 70 : 100;
  let d = "";
  xs.forEach((x, i) => {
    if (i === 0) d = `M${x},${ys[0]}`;
    else {
      const my = (ys[i - 1] + ys[i]) / 2;
      d += ` C${xs[i - 1]},${my} ${x},${my} ${x},${ys[i]}`;
    }
  });
  const trail = svg("svg", { class: "trail-svg", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none" },
    svg("path", { d, class: "trail-base" }), svg("path", { d, class: "trail-done", pathLength: 100,
      "stroke-dasharray": `${unit.lessons.length > 1 ? (done / (unit.lessons.length - 1)) * 100 : 0} 100` }));
  const nodes = h("div.trail-nodes", { style: { height: `${H}px` } });
  unit.lessons.forEach((l, i) => {
    const state = l.locked ? "locked" : l.done ? "done" : l.key === nextKey ? "next" : l.stars ? "started" : "open";
    const node = h(`button.trail-node.${state}`, {
      style: { left: `${(xs[i] / W) * 100}%`, top: `${ys[i]}px`, animationDelay: `${i * 70}ms` },
      onclick: () => {
        if (l.locked) { toast("Önceki dersin Tanış adımını bitirince açılır.", "info"); sound.illegal(); return; }
        navigate("patika", [l.key]);
      },
      "aria-label": `${l.title}, ${l.stars} yıldız${l.locked ? ", kilitli" : ""}`,
    },
    h("span.tn-disc", {}, l.locked ? icon("lock", "sm") : h("img", { src: `/static/pieces/${l.side === "white" ? "w" : "b"}K.svg`, alt: "" })),
    h("span.tn-stars", {}, [0, 1, 2].map((k) => h(`i${k < l.stars ? ".on" : ""}`, {}, "★"))),
    h(`span.tn-label${xs[i] > W / 2 ? ".left" : ""}`, {}, h("b", {}, l.title),
      h("span", {}, `${l.eco} · ${l.side === "white" ? "beyazla" : "siyahla"} · ${Math.ceil(l.plies / 2)} hamle`)),
    state === "next" ? h("span.tn-bubble", {}, "BAŞLA") : null);
    nodes.appendChild(node);
  });
  return h("section.unit.appear", { style: { animationDelay: `${unitIndex * 60}ms` } },
    h("div.unit-head", {}, h("span.unit-no.mono", {}, String(unitIndex + 1).padStart(2, "0")),
      h("div", {}, h("h2", {}, unit.title), h("div.small.faint", {}, unit.subtitle)),
      h("div.unit-progress", {}, h("div.bar", {}, h("span", { style: { width: `${(done / Math.max(1, unit.lessons.length)) * 100}%`, background: "var(--onay)" } })),
        h("span.small.mono", {}, `${done}/${unit.lessons.length}`))),
    h("div.path-trail", {}, trail, nodes));
}

// ====================================================================== ders

async function mountLesson(key, query) {
  el.append(skeleton(4));
  let lesson;
  try { lesson = await api.get(`/api/path/${key}`); } catch (e) {
    el.replaceChildren(emptyState("Ders bulunamadı", e.message, [h("button.btn", { onclick: () => navigate("patika") }, "Patikaya dön")]));
    return;
  }
  el.replaceChildren();
  const progress = lesson.progress || {};
  const first = STEPS.find(([k]) => !progress[k])?.[0] || "learn";
  const step = STEP_KEY[query.adim] || first;
  const boardCol = h("div.board-col");
  const panel = h("aside.panel");
  el.append(
    h("div.view-head", {}, h("button.btn.ghost", { onclick: () => navigate("patika") }, icon("back", "sm"), "Patika"),
      h("div", {}, h("div.micro", {}, lesson.unit_title), h("h1.view-title", { lang: "tr" }, lesson.title)),
      h("span.view-sub", { lang: "en" }, `${lesson.eco} · ${lesson.book_name} · ${lesson.side === "white" ? "beyazla" : "siyahla"}`)),
    h("div.split", {}, boardCol, panel));
  const stage = boardStage(boardCol, { orientation: lesson.side, evalbar: false });
  ls = { lesson, stage, board: stage.board, panel, step, index: 0, mistakes: 0, tries: 0, progress, timer: null };
  ls.board.on("move", onMove);
  renderPanel();
  startStep(step);
  keys.key("arrowleft", () => stepBack(), "Bir hamle geri");
  keys.key("r", () => startStep(ls.step), "Adımı baştan başlat");
}

function renderPanel() {
  const { lesson, step, progress } = ls;
  const tabs = h("div.step-tabs", {}, STEPS.map(([k, label], i) => h(`button.step-tab${k === step ? ".active" : ""}${progress[k] ? ".done" : ""}`, {
    onclick: () => navigate("patika", [lesson.key], { adim: STEP_SLUG[k] }) },
  h("span.st-no", {}, progress[k] ? "✓" : String(i + 1)), h("span", {}, label))));
  ls.ui = { story: h("div.story"), timeline: h("div.lesson-line"), footer: h("div.row") };
  ls.panel.replaceChildren(
    sheet(null, [tabs, h("p.small.faint", { style: { margin: "10px 0 0" } }, STEPS.find(([k]) => k === step)[2])]),
    sheet(step === "plan" ? "Harekât planı" : "Anlatım", [ls.ui.story]),
    sheet("Hat", [ls.ui.timeline, h("div", { style: { marginTop: "10px" } }, ls.ui.footer)]));
}

function renderTimeline() {
  const { lesson, index } = ls;
  ls.ui.timeline.replaceChildren(...lesson.steps.map((s, i) => {
    const mine = s.color === lesson.side;
    const shown = ls.step === "learn" || i < index;
    return h(`span.lt-ply${i < index ? ".done" : i === index ? ".cur" : ""}${mine ? ".mine" : ""}`, {},
      i % 2 === 0 ? h("span.lt-no", {}, `${i / 2 + 1}.`) : null, shown ? fmtSan(s.san) : "?");
  }));
}

async function setPosition(fen, lastUci, interactive) {
  let legal = {};
  if (interactive) {
    try { legal = (await api.post("/api/analyze/legal", { fen })).board.legal_moves; } catch { legal = {}; }
  }
  if (!ls) return;
  ls.board.set({ fen, legal, interactive, animate: true,
    lastMove: lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null });
}

function startStep(step) {
  clearTimeout(ls.timer);
  ls.step = step;
  ls.index = 0;
  ls.mistakes = 0;
  ls.tries = 0;
  ls.planner?.destroy();
  ls.planner = null;
  ls.board.setArrows([]);
  ls.board.setPickMode(false);
  renderPanel();
  if (step === "apply") return showApply();
  if (step === "plan") return showPlan();
  setPosition(ls.lesson.steps[0].fen_before, null, false).then(() => advance());
}

/** Sira hasimdaysa onun hamlesini oynatir; seninse bekler. */
function advance() {
  if (!ls) return;
  const { lesson } = ls;
  renderTimeline();
  if (ls.index >= lesson.steps.length) return finishLine();
  const s = lesson.steps[ls.index];
  const mine = s.color === lesson.side;
  const learn = ls.step === "learn";
  if (!mine) {
    ls.ui.story.replaceChildren(h("div.story-move.theirs", {}, h("span.micro", {}, "Düşman"),
      h("b", {}, `${plyLabel(s.ply)}${fmtSan(s.san)}`)), h("p.story-text", {}, learn ? s.explain : "Düşman oynuyor…"));
    ls.board.setArrows([{ from: s.uci.slice(0, 2), to: s.uci.slice(2, 4), kind: "hasim", draw: true, opacity: 0.6 }]);
    ls.timer = setTimeout(async () => {
      if (!ls) return;
      const nextFen = lesson.steps[ls.index + 1]?.fen_before || lesson.steps[ls.index].fen_after;
      await setPosition(nextFen, s.uci, false);
      moveSound(s.san, false, s.uci.slice(2, 4));
      ls.index += 1;
      ls.timer = setTimeout(advance, learn ? 900 : 350);
    }, learn ? 900 : 500);
    return;
  }
  ls.tries = 0;
  ls.board.setArrows(learn ? [{ from: s.uci.slice(0, 2), to: s.uci.slice(2, 4), kind: "dost", draw: true }] : []);
  ls.ui.story.replaceChildren(h("div.story-move.mine", {}, h("span.micro", {}, "Senin hamlen"),
    h("b", {}, learn ? `${plyLabel(s.ply)}${fmtSan(s.san)}` : `${plyLabel(s.ply)}?`)),
  h("p.story-text", {}, learn ? s.explain : "Bu hatta sıradaki hamleyi oyna."));
  if (!reduced()) animate(ls.ui.story, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: 220 });
  setPosition(s.fen_before, ls.index ? lesson.steps[ls.index - 1].uci : null, true);
}

async function onMove(uci) {
  if (!ls) return;
  const s = ls.lesson.steps[ls.index];
  if (!s || s.color !== ls.lesson.side) return;
  const ok = uci.slice(0, 4) === s.uci.slice(0, 4);
  if (!ok) {
    ls.mistakes += 1;
    ls.tries += 1;
    ls.board.revert();
    ls.board.flash(uci.slice(2, 4), "bad");
    sound.wrong();
    const learn = ls.step === "learn";
    if (learn || ls.tries >= 2) {
      ls.board.setArrows([{ from: s.uci.slice(0, 2), to: s.uci.slice(2, 4), kind: "dost", draw: true }]);
      ls.ui.story.querySelector(".story-text").textContent = `Bu hat ${fmtSan(s.san)} oynar. ${s.explain}`;
    } else {
      ls.ui.story.querySelector(".story-text").textContent = "Bu hatta oynanan hamle bu değil; bir kez daha dene.";
    }
    return;
  }
  moveSound(s.san, true, uci.slice(2, 4));
  ls.board.flash(uci.slice(2, 4), "good");
  ls.board.setArrows([]);
  if (ls.step === "recall") {
    ls.ui.story.replaceChildren(h("div.story-move.mine", {}, h("span.micro", {}, "Doğru"), h("b", {}, `${plyLabel(s.ply)}${fmtSan(s.san)}`)),
      h("p.story-text", {}, s.explain));
  }
  ls.index += 1;
  ls.board.setInteractive(false);
  ls.timer = setTimeout(advance, ls.step === "learn" ? 650 : 500);
}

function stepBack() {
  if (!ls || ls.step === "apply" || ls.step === "plan" || ls.index === 0) return;
  clearTimeout(ls.timer);
  ls.index = Math.max(0, ls.index - 2);
  if (ls.lesson.steps[ls.index]?.color !== ls.lesson.side && ls.index > 0) ls.index -= 1;
  setPosition(ls.lesson.steps[ls.index].fen_before, null, false).then(() => advance());
}

async function finishLine() {
  const { lesson, step, mistakes } = ls;
  renderTimeline();
  ls.board.setInteractive(false);
  const last = lesson.steps[lesson.steps.length - 1];
  await setPosition(last.fen_after, last.uci, false);
  try {
    const res = await api.post(`/api/path/${lesson.key}/progress`, { step, mistakes: step === "recall" ? mistakes : null });
    if (!ls) return;
    ls.progress = res.progress || ls.progress;
  } catch (e) { toast(e.message, "error"); }
  const clean = step !== "recall" || mistakes <= 1;
  const stamp = h(`div.stamp${clean ? ".onay" : ".dim"}`, {}, step === "learn" ? "TANIŞILDI" : clean ? "EZBERDE" : "TEKRAR ET");
  const nextStep = step === "learn" ? "recall" : "apply";
  ls.ui.story.replaceChildren(h("div.lesson-done", {}, stamp,
    h("p.story-text", {}, step === "learn"
      ? `${lesson.title} ana hattını gördün. Şimdi oksuz hatırlama zamanı.`
      : mistakes === 0 ? "Hatasız! Bu hat ezberinde." : `${mistakes} hatayla bitirdin. ${clean ? "İyi iş." : "Bir tur daha atmak ikinci yıldızı getirir."}`),
    h("div.row", {},
      h("button.btn.primary", { onclick: () => navigate("patika", [lesson.key], { adim: STEP_SLUG[nextStep] }) }, `Sonraki adım: ${STEPS.find(([k]) => k === nextStep)[1]}`),
      h("button.btn", { onclick: () => startStep(step) }, "Tekrarla"))));
  stampIn(stamp);
  sound[clean ? "win" : "draw"]();
  const doneStory = ls.ui.story;
  renderPanel();
  ls.panel.querySelector(".story")?.replaceWith(doneStory);
  ls.ui.story = doneStory;
  renderTimeline();
}

function showApply() {
  const { lesson } = ls;
  const last = lesson.steps[lesson.steps.length - 1];
  setPosition(last.fen_after, last.uci, false);
  const line = lesson.steps.map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}.${s.san}` : s.san)).join(" ");
  ls.ui.story.replaceChildren(
    h("p.story-text", {}, `Şimdi gerçek oyun: motor bu rotada sana eşlik eder, sen ${lesson.side === "white" ? "beyazla" : "siyahla"} hattı sonuna kadar oynarsın. `
      + "Rotadan çıkarsan anında söyler; hat bitince harekât planına geçersin."),
    h("button.btn.primary.lg", { onclick: () => {
      try { sessionStorage.setItem("satranc.pathLesson", lesson.key); } catch { /* */ }
      navigate("oyna", [], { hat: lesson.steps.map((s) => s.uci).join(" "), ad: lesson.title, satir: line, renk: lesson.side, patika: lesson.key });
    } }, icon("oyna", "sm"), "Motora karşı oyna"),
    ls.progress.apply ? h("p.small", { style: { marginTop: "8px", color: "var(--onay)" } }, "✓ Bu adımı tamamladın.") : null);
  renderTimeline();
}

function showPlan() {
  const { lesson } = ls;
  const last = lesson.steps[lesson.steps.length - 1];
  setPosition(last.fen_after, last.uci, false);
  ls.index = lesson.steps.length;
  renderTimeline();
  ls.planner = createPlanner({
    board: ls.board,
    load: () => api.post("/api/analyze/plan", { fen: last.fen_after, color: lesson.side, engine: true }),
    note: "Önce “Birlikte düşünelim” ile kendin bul; sonra planlara bak.",
    onCoachDone: async () => {
      try {
        const res = await api.post(`/api/path/${lesson.key}/progress`, { step: "plan" });
        if (ls) ls.progress = res.progress || ls.progress;
        sound.win();
        toast("Kurgula adımı tamam.", "success");
      } catch (e) { toast(e.message, "error"); }
    },
  });
  ls.ui.story.replaceChildren(h("p.story-text", { style: { marginBottom: "10px" } },
    `Hat bitti. Bu ${lesson.title} yapısında nereden saldırırsın? Önce kendin düşün: soruları tahtada cevapla.`), ls.planner.el);
  ls.planner.refresh().then(() => ls?.planner?.coach());
}


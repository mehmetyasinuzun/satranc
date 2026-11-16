// Harekat planlayici paneli ve "Birlikte dusunelim" kocu.
// Hamle onermez: saldiri eksenlerini, hedefleri, hatlari ve manevra rotalarini
// tahtaya cizer; koc modunda once sana sorar, sonra kendi bulgusunu gosterir.

import { h, icon } from "../ui/dom.js";
import { sound } from "../ui/sound.js";
import { animate, reduced } from "../ui/motion.js";

const LEGEND = [
  ["hasim", "◎", "hedef"], ["hasim", "▢", "zayıf kare"], ["hasim", "×", "kaçış karesi"],
  ["alt", "⇢", "saldırı hattı"], ["dost", "→", "manevra rotası"], ["dikkat", "↑", "kırılma piyonu"],
];

const FILES = "abcdefgh";

function squaresBetween(from, to) {
  const f0 = FILES.indexOf(from[0]), r0 = Number(from[1]);
  const f1 = FILES.indexOf(to[0]), r1 = Number(to[1]);
  const df = Math.sign(f1 - f0), dr = Math.sign(r1 - r0);
  const out = [];
  let f = f0, r = r0;
  for (let i = 0; i < 9; i++) {
    out.push(`${FILES[f]}${r}`);
    if (f === f1 && r === r1) break;
    f += df; r += dr;
  }
  return out;
}

/**
 * board: Board; load(): Promise<plan>; extraShapes(): ek oklar (orn. son hasim hamlesi)
 * note: panelin altinda gosterilecek kucuk aciklama
 */
export function createPlanner({ board, load, extraShapes = () => [], note = "", autoShow = true, onCoachDone = null }) {
  const body = h("div.planner-body");
  const el = h("div.planner", {}, body);
  let plan = null;
  let selected = 0;
  let coach = null;
  let alive = true;

  function shapesOf(p) {
    return (p?.shapes || []).map((s) => ({ ...s, draw: true }));
  }

  function show(index) {
    selected = index;
    const p = plan?.plans?.[index];
    board.setArrows([...extraShapes(), ...shapesOf(p)]);
    body.querySelectorAll(".plan-card").forEach((c, i) => c.classList.toggle("active", i === index));
  }

  function render() {
    if (!plan) return;
    const plans = plan.plans || [];
    body.replaceChildren(
      h("p.plan-summary", {}, plan.summary || "Belirgin bir saldırı ekseni yok."),
      plan.engine ? h("div.small.faint", { style: { margin: "-4px 0 8px" } }, icon("bolt", "sm"), " ", plan.engine.text) : null,
      h("div.plan-cards", {}, plans.map((p, i) => {
        const card = h("button.plan-card", { onclick: () => { show(i); sound.tick(); },
          onmouseenter: () => show(i) },
        h("div.row.between", {}, h("b", {}, p.title), h("span.mono.small", {}, String(p.score))),
        h("div.plan-bar", {}, h("span", { style: { width: `${p.score}%` } })),
        h("ul.plan-why", {}, p.why.map((w) => h("li", {}, w))),
        p.steps?.length ? h("ol.plan-steps", {}, p.steps.map((s) => h("li", {}, s))) : null);
        return card;
      })),
      plans.length ? null : h("p.faint.small", {}, "Bu konumda ölçülebilir bir hedef yok; taşlarını geliştir ve merkezi tut."),
      h("div.legend.chips", {}, LEGEND.map(([kind, glyph, label]) => h("span.chip", {}, h("b", { style: { color: `var(--${kind})` } }, glyph), label))),
      h("div.row", { style: { marginTop: "10px" } },
        h("button.btn.sm.primary", { onclick: () => startCoach() }, icon("team", "sm"), "Birlikte düşünelim"),
        h("button.btn.sm.ghost", { onclick: () => { board.setArrows(extraShapes()); body.querySelectorAll(".plan-card").forEach((c) => c.classList.remove("active")); } }, "Çizimi temizle")),
      note ? h("p.small.faint", { style: { marginTop: "8px" } }, note) : null,
    );
    if (plans.length && autoShow) show(Math.min(selected, plans.length - 1));
  }

  async function refresh() {
    stopCoach(false);
    body.replaceChildren(h("div.busy-line"), h("p.small.faint", {}, "Konum okunuyor: şah güvenliği, hatlar, zayıf kareler, rotalar…"));
    try {
      plan = await load();
    } catch (e) {
      if (!alive) return;
      body.replaceChildren(h("p.small.faint", {}, e.message || "Plan kurulamadı."));
      return;
    }
    if (!alive) return;
    selected = 0;
    render();
    if (!reduced()) animate(body, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  }

  // ---------------------------------------------------------------- koc

  function questions(p) {
    const qs = [];
    const k = p.king || {};
    const weakKing = [...(k.shield_holes || []), ...(k.escapes || [])];
    if (weakKing.length) {
      qs.push({
        ask: `Düşman şahı ${k.square} karesinde. Şahın çevresinde zayıf bir kare bul: kalkanda piyonla korunmayan bir delik ya da şahın kaçabileceği bir kare.`,
        answers: weakKing,
        explain: `${k.shield_holes?.length ? `Kalkandaki delikler: ${k.shield_holes.join(", ")}. ` : ""}${k.escapes?.length ? `Kaçış kareleri: ${k.escapes.join(", ")}. ` : ""}Saldırı bu karelere taş yerleştirerek ya da onları kontrol ederek başlar.`,
        shapes: [{ reticle: k.square, kind: "hasim" }, ...(k.shield_holes || []).map((s) => ({ square: s, kind: "hasim" })), ...(k.escapes || []).map((s) => ({ x: s }))],
      });
    }
    const lanes = (p.lanes || []).filter((l) => l.toward_king || l.targets?.length);
    if (lanes.length) {
      const squares = new Set();
      lanes.forEach((l) => squaresBetween(l.from, l.to).forEach((s) => squares.add(s)));
      qs.push({
        ask: "Ağır taşların ya da filin için şaha (veya zayıf bir piyona) giden bir hat var. Bu hattın üzerindeki herhangi bir kareyi işaretle.",
        answers: [...squares],
        explain: lanes.slice(0, 2).map((l) => l.text).join(" "),
        shapes: lanes.slice(0, 3).map((l) => ({ from: l.from, to: l.to, kind: "alt", dashed: true })),
      });
    }
    if (p.idle?.length) {
      qs.push({
        ask: "Taşlarından hangisi oyuna yeterince katılmıyor? Pasif taşı işaretle.",
        answers: p.idle.map((x) => x.square),
        explain: `Pasif taşlar: ${p.idle.map((x) => `${x.square} ${x.piece}`).join(", ")}. Saldırıdan önce bunları devreye sokmak gerekir.`,
        shapes: p.idle.map((x) => ({ circle: x.square, kind: "dikkat" })),
      });
    }
    const goals = [...new Set([...(p.holes || []).map((x) => x.square), ...(p.routes || []).map((r) => r.goal)])];
    if (goals.length) {
      qs.push({
        ask: "Düşman kampında piyonların bir daha kovalayamayacağı bir yerleşim karesi var. Taşın için en iyi kareyi işaretle.",
        answers: goals,
        explain: (p.routes || []).length ? `Rota: ${p.routes.map((r) => r.text).join("; ")}.` : `Zayıf kareler: ${goals.join(", ")}.`,
        shapes: [...(p.holes || []).slice(0, 3).map((x) => ({ circle: x.square, kind: "dost" })), ...(p.routes || []).map((r) => ({ path: r.path, kind: "dost" }))],
      });
    }
    const t = p.targets || {};
    const targetSquares = [...(t.hanging || []), ...(t.loose || []), ...(t.pinned || []), ...(t.restricted || []),
      ...(t.overloaded || []), ...(t.weak_pawns || [])].map((x) => x.square);
    if (targetSquares.length) {
      qs.push({
        ask: "Düşmanın en savunmasız noktası hangisi? Korumasız, bağlı, sıkışmış ya da zayıf bir taşı/piyonu işaretle.",
        answers: [...new Set(targetSquares)],
        explain: [
          t.hanging?.length ? `Korumasız ve saldırı altında: ${t.hanging.map((x) => `${x.square} ${x.piece}`).join(", ")}.` : "",
          t.loose?.length ? `Korumasız: ${t.loose.map((x) => `${x.square} ${x.piece}`).join(", ")}.` : "",
          t.pinned?.length ? `Bağlı: ${t.pinned.map((x) => `${x.square} ${x.piece}`).join(", ")}.` : "",
          t.restricted?.length ? `Sıkışmış: ${t.restricted.map((x) => `${x.square} ${x.piece}`).join(", ")}.` : "",
          t.overloaded?.length ? `Aşırı yüklenmiş: ${t.overloaded.map((x) => `${x.square} ${x.piece}`).join(", ")}.` : "",
          t.weak_pawns?.length ? `Zayıf piyon: ${t.weak_pawns.map((x) => `${x.square} (${x.kind})`).join(", ")}.` : "",
        ].filter(Boolean).join(" "),
        shapes: [...new Set(targetSquares)].slice(0, 6).map((s) => ({ reticle: s, kind: "hasim" })),
      });
    }
    return qs;
  }

  function startCoach() {
    if (!plan) return;
    const qs = questions(plan);
    if (!qs.length) {
      body.prepend(h("p.notice", {}, "Bu konumda birlikte inceleyecek belirgin bir hedef yok."));
      return;
    }
    coach = { qs, index: 0, tries: 0, score: 0, off: null };
    board.setArrows(extraShapes());
    board.setPickMode(true);
    const handler = (sq) => onPick(sq);
    board.on("pick", handler);
    coach.off = () => { board.handlers.pick = (board.handlers.pick || []).filter((fn) => fn !== handler); };
    askCurrent();
    sound.page();
  }

  function askCurrent() {
    const q = coach.qs[coach.index];
    body.replaceChildren(
      h("div.coach", {},
        h("div.row.between", {}, h("span.micro", {}, `Birlikte düşünelim · ${coach.index + 1}/${coach.qs.length}`),
          h("span.small.mono", {}, `doğru ${coach.score}`)),
        h("div.coach-steps", {}, coach.qs.map((_, i) => h(`i${i < coach.index ? ".done" : i === coach.index ? ".cur" : ""}`))),
        h("p.coach-ask", {}, q.ask),
        h("p.small.faint", {}, "Tahtada bir kareye tıkla."),
        h("div.coach-feedback"),
        h("div.row", {}, h("button.btn.sm.ghost", { onclick: () => reveal(false) }, "Göster"),
          h("button.btn.sm.ghost", { onclick: () => stopCoach(true) }, "Bitir"))));
  }

  function onPick(sq) {
    if (!coach || coach.waiting) return;
    const q = coach.qs[coach.index];
    const fb = body.querySelector(".coach-feedback");
    if (q.answers.includes(sq)) {
      coach.score += 1;
      board.flash(sq, "good");
      sound.correct(coach.score);
      reveal(true, sq);
    } else {
      coach.tries += 1;
      board.flash(sq, "bad");
      sound.wrong();
      if (coach.tries >= 2) reveal(false, sq);
      else fb.replaceChildren(h("p.small", { style: { color: "var(--hasim)" } }, `${sq} değil. Bir kez daha dene.`));
    }
  }

  function reveal(correct, picked = null) {
    const q = coach.qs[coach.index];
    coach.waiting = true;
    board.setArrows([...extraShapes(), ...q.shapes.map((s) => ({ ...s, draw: true }))]);
    const fb = body.querySelector(".coach-feedback");
    fb.replaceChildren(h(`div.notice.${correct ? "good" : "warn"}`, {},
      h("div", {}, h("b", {}, correct ? `Doğru${picked ? ` — ${picked}` : ""}. ` : "Benim gördüğüm: "), q.explain)),
    h("button.btn.sm.primary", { style: { marginTop: "8px" }, onclick: () => next() },
      coach.index + 1 < coach.qs.length ? "Sonraki soru" : "Planı kur"));
  }

  function next() {
    coach.index += 1;
    coach.tries = 0;
    coach.waiting = false;
    if (coach.index >= coach.qs.length) {
      const score = coach.score;
      const total = coach.qs.length;
      stopCoach(false);
      render();
      body.prepend(h("div.notice.good", {}, h("div", {}, h("b", {}, `${total} sorudan ${score} tanesini buldun. `),
        "Şimdi bunları birleştiren planlara bak: kartın üstüne gel, tahtada çizilsin.")));
      onCoachDone?.(score, total);
      return;
    }
    askCurrent();
  }

  function stopCoach(rerender) {
    if (!coach) return;
    coach.off?.();
    board.setPickMode(false);
    coach = null;
    if (rerender) render();
  }

  return {
    el,
    refresh,
    coach: () => startCoach(),
    clear() { stopCoach(false); board.setArrows(extraShapes()); },
    redraw() { if (plan && !coach && autoShow) show(selected); else if (!coach) board.setArrows(extraShapes()); },
    get plan() { return plan; },
    destroy() { alive = false; stopCoach(false); },
  };
}

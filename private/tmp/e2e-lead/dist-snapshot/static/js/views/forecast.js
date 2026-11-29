// Tahmin paneli: rakip oynamadan once onun hamlesini (istersen 3-4 hamlelik
// hattini) tahtada isaretletir, sonra notu ve gercekte oynanani gosterir.
// Hamle uretmez, yasallik denetimini sunucuya birakir: ilk hamle icin
// istemdeki ``legal`` haritasi kullanilir, sonraki hamleler sunucuda dogrulanir.

import { h, icon } from "../ui/dom.js";
import { sound } from "../ui/sound.js";
import { animate, reduced } from "../ui/motion.js";
import * as fx from "../ui/fx.js";
import { san as sanFmt } from "../core/format.js";
import { setting } from "../core/store.js";

const GRADE = {
  exact: { label: "Tam isabet", cls: "fc-exact" },
  candidate: { label: "Yakın", cls: "fc-candidate" },
  miss: { label: "Tutmadı", cls: "fc-miss" },
};

const fmt = (text) => sanFmt(text, setting("notation"));
const colorOf = (symbol) => (symbol ? (symbol === symbol.toUpperCase() ? "w" : "b") : null);

/**
 * board: Board; onSubmit({ uci, line, reason }): tahmin gonderildiginde;
 * onSkip({ reason }): oyuncu gectiginde. maxPlies: hat tahmininde en cok yarim hamle.
 * extraShapes(): panelin cizimine eklenecek oklar (orn. son hamle).
 */
export function createForecast({ board, onSubmit, onSkip, maxPlies = 4, extraShapes = () => [] }) {
  const body = h("div.fc-body");
  const el = h("section.fc", { "aria-live": "polite", hidden: true }, body);
  // Dar ekranda komuta seridinin yerine gecen tek satir: adim ve "Tahmini gönder / Geri al / Geç".
  // Tahtanin hemen altinda, sabit yukseklikte durur: soru acikken eylemler kaydirmadan gorunur (#26).
  // Gorunurluk "hidden" ile: WebKit ":empty" degisiminde yerlesimi yenilemiyor, dugme kutusuz kaliyordu.
  const dock = h("div.fc-dock", { role: "group", "aria-label": "Tahmin", hidden: true });
  let prompt = null;
  let picks = [];        // [{ from, to, uci }]
  let from = null;
  let map = {};          // tahmin edilen hatta olusan dizilis (yalniz renk denetimi icin)
  let first = "w";
  let phase = "idle";    // idle | asking | waiting | revealed
  let effects = [];      // acik fx tutamaclari (kapanista iptal)
  let off = null;

  // ------------------------------------------------------------ tahta

  function sideAt(index) {
    return index % 2 === 0 ? first : first === "w" ? "b" : "w";
  }

  function legalTargets(sq) {
    if (picks.length || !prompt?.legal) return null;
    return prompt.legal[sq] || [];
  }

  function draw(actual = null) {
    const shapes = [...extraShapes()];
    const line = picks.length > 1;
    picks.forEach((p, i) => shapes.push({
      from: p.from, to: p.to, kind: actual ? "alt" : i % 2 === 0 ? "hasim" : "dost",
      dashed: !!actual, label: line ? String(i + 1) : undefined, draw: true,
    }));
    if (from) {
      shapes.push({ square: from, kind: "alt" });
      (legalTargets(from) || []).forEach((t) => shapes.push({ circle: t, kind: "alt", opacity: 0.6 }));
    }
    if (actual) shapes.push({ from: actual.slice(0, 2), to: actual.slice(2, 4), kind: "hasim", draw: true });
    board.setArrows(shapes);
  }

  function listen() {
    unlisten();
    const handler = (sq) => onPick(sq);
    board.on("pick", handler);
    board.setPickMode(true);
    off = () => {
      board.handlers.pick = (board.handlers.pick || []).filter((fn) => fn !== handler);
      board.setPickMode(false);
    };
  }

  function unlisten() {
    off?.();
    off = null;
  }

  function apply(next, f, t) {
    const out = { ...next };
    const piece = out[f];
    delete out[f];
    out[t] = piece;
    // Rok: kaleyi de tasi (yalniz dizilis takibi icin).
    if (piece && piece.toLowerCase() === "k" && Math.abs(f.charCodeAt(0) - t.charCodeAt(0)) === 2) {
      const rank = f[1];
      const [rf, rt] = t[0] === "g" ? ["h", "f"] : ["a", "d"];
      out[`${rt}${rank}`] = out[`${rf}${rank}`];
      delete out[`${rf}${rank}`];
    }
    return out;
  }

  function onPick(sq) {
    if (phase !== "asking" || picks.length >= maxPlies) return;
    const side = sideAt(picks.length);
    const own = colorOf(map[sq]) === side;
    if (!from || own) {
      if (sq === from) { from = null; draw(); render(); return; }
      const allowed = picks.length || !prompt?.legal ? own : !!prompt.legal[sq]?.length;
      if (!allowed) {
        board.flash(sq, "bad");
        hint(map[sq] ? "Sırası gelen tarafın oynayabileceği bir taş seç." : "Önce hamle edecek taşı seç.");
        return;
      }
      from = sq;
      sound.tick();
      draw();
      render();
      return;
    }
    const targets = legalTargets(from);
    if (targets && !targets.includes(sq)) {
      board.flash(sq, "bad");
      hint(`Bu taş ${sq} karesine gidemez.`);
      return;
    }
    const piece = map[from];
    const promo = piece && piece.toLowerCase() === "p" && (sq[1] === "8" || sq[1] === "1") ? "q" : "";
    picks.push({ from, to: sq, uci: `${from}${sq}${promo}` });
    map = apply(map, from, sq);
    from = null;
    sound.tick();
    draw();
    render();
  }

  // ------------------------------------------------------------ cizim

  function hint(text) {
    for (const slot of [body.querySelector(".fc-hint"), dock.querySelector(".fc-dock-hint")]) if (slot) slot.textContent = text;
  }

  function renderDock() {
    dock.hidden = phase !== "asking";
    if (phase !== "asking") { dock.replaceChildren(); return; }
    dock.replaceChildren(
      h("span.fc-dock-hint", { "aria-live": "polite" }, stepText()),
      picks.length || from ? h("button.btn.sm.ghost.fc-dock-undo", { type: "button", onclick: () => undo(), "aria-label": "Geri al" }, icon("undo", "sm")) : null,
      h("button.btn.sm.ghost.fc-dock-skip", { type: "button", onclick: () => skip() }, "Geç"),
      h("button.btn.sm.primary.fc-dock-send", { type: "button", disabled: !picks.length, onclick: () => submit() },
        icon("check", "sm"), h("span", {}, "Tahmini gönder")));
  }

  function stepText() {
    if (from) return `${from} seçildi. Şimdi gideceği kareye tıkla.`;
    if (!picks.length) return "Düşmanın oynayacağı taşa, ardından gideceği kareye tıkla.";
    if (picks.length >= maxPlies) return "Hat tamam. Tahminini gönder.";
    const who = sideAt(picks.length) === first ? "düşmanın hamlesi" : "senin hamlen";
    return `Gönderebilir ya da hattı sürdürebilirsin: sırada ${who} var.`;
  }

  function render() {
    renderDock();
    if (phase === "asking") {
      body.replaceChildren(
        // Durum bandi zaten "Düşmanı oku" diyor; panel sorunun kendisini tasir.
        h("div.fc-head", {}, icon("target", "sm"), h("span.micro", {}, "Soru"),
          picks.length > 1 ? h("span.fc-count.mono", {}, `${picks.length}/${maxPlies}`) : null),
        h("p.fc-ask", {}, prompt.text),
        picks.length ? h("ol.fc-line", {}, picks.map((p, i) => h(`li.${i % 2 === 0 ? "fc-them" : "fc-us"}`, {},
          h("span.mono", {}, `${p.from}–${p.to}`)))) : null,
        h("p.fc-hint.small", {}, stepText()),
        h("div.fc-actions", {},
          h("button.btn.sm.primary", { disabled: !picks.length, onclick: () => submit() }, icon("check", "sm"), "Tahmini gönder"),
          picks.length || from ? h("button.btn.sm.ghost", { onclick: () => undo() }, icon("undo", "sm"), "Geri al") : null,
          h("button.btn.sm.ghost", { onclick: () => skip() }, "Geç")),
      );
      return;
    }
    if (phase === "waiting") {
      body.replaceChildren(
        h("div.fc-head", {}, icon("clock", "sm"), h("span.micro", {}, "Tahmin kaydedildi")),
        h("p.fc-ask", {}, picks.length > 1
          ? `${picks.length} hamlelik hattın kayıtta. Düşmanın hamlesi bekleniyor…`
          : `Tahminin ${picks[0].from}–${picks[0].to}. Düşmanın hamlesi bekleniyor…`),
        h("div.busy-line"),
      );
    }
  }

  // ------------------------------------------------------------ eylemler

  function undo() {
    if (phase !== "asking") return;
    if (from) from = null;
    else if (picks.length) {
      picks.pop();
      map = picks.reduce((acc, p) => apply(acc, p.from, p.to), { ...board.map });
    }
    draw();
    render();
  }

  function submit() {
    if (phase !== "asking" || !picks.length) return;
    phase = "waiting";
    from = null;
    unlisten();
    draw();
    render();
    const ucis = picks.map((p) => p.uci);
    onSubmit?.({ uci: ucis[0], line: ucis.length > 1 ? ucis : null, reason: prompt.reason });
  }

  function skip() {
    const reason = prompt?.reason ?? null;
    close();
    onSkip?.({ reason });
  }

  function close() {
    unlisten();
    phase = "idle";
    prompt = null;
    picks = [];
    from = null;
    el.hidden = true;
    body.replaceChildren();
    dock.replaceChildren();
    dock.hidden = true;
    board.setArrows(extraShapes());
  }

  function ask(next) {
    if (!next?.text) return;
    prompt = next;
    picks = [];
    from = null;
    map = { ...board.map };
    const legalFrom = Object.keys(next.legal || {})[0];
    first = next.color === "white" ? "w" : next.color === "black" ? "b" : colorOf(map[legalFrom]) || "w";
    phase = "asking";
    el.hidden = false;
    listen();
    draw();
    render();
    sound.page();
    if (!reduced()) animate(el, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: 180 });
  }

  /** result: score_move ya da score_line ciktisi. */
  function reveal(result) {
    if (!result) return;
    const g = GRADE[result.grade] || GRADE.miss;
    phase = "revealed";
    dock.replaceChildren();
    dock.hidden = true;
    unlisten();
    el.hidden = false;
    const plies = result.plies || null;
    const actual = result.actual || plies?.[0]?.actual || null;
    draw(actual);
    const points = h("b.fc-points.mono", {}, "0");
    const intel = result.intel_delta !== undefined && result.intel_delta !== null;
    const balance = h("b.mono.fc-balance", {}, String(intel ? (result.intel_balance ?? 0) - result.intel_delta : ""));
    body.replaceChildren(
      h(`div.fc-result.${g.cls}`, {},
        h("div.fc-head", {}, h("span.fc-grade", {}, g.label), points, h("span.small.faint", {}, "puan")),
        h("p.fc-text", {}, result.text || ""),
        plies ? h("ol.fc-plies", {}, plies.map((p) => h(`li.${(GRADE[p.grade] || GRADE.miss).cls}`, {},
          h("span.fc-side.micro", {}, p.side === "sen" ? "sen" : "düşman"),
          h("span.mono", {}, fmt(p.predicted_san)),
          h("span.faint", {}, "→"),
          h("span.mono", {}, fmt(p.actual_san)),
          h("span.fc-mark", {}, (GRADE[p.grade] || GRADE.miss).label)))) : null,
        !plies && result.actual_san ? h("p.small", {}, "Oynanan: ", h("b.mono", {}, fmt(result.actual_san))) : null,
        // Sefer oyunlarinda tahmin sefer puanini da degistirir.
        intel ? h(`p.small.fc-intel.${result.intel_delta >= 0 ? "fc-intel-up" : "fc-intel-down"}`, {},
          `İstihbarat puanı ${result.intel_delta > 0 ? "+" : ""}${result.intel_delta} · bakiye `, balance) : null,
        h("div.fc-actions", {}, h("button.btn.sm.ghost", { onclick: () => close() }, icon("close", "sm"), "Kapat"))),
    );
    // Sonuc karti yukselir, kenarinda hukmun rengi akar (fx.reveal; kendi sesiyle); puan sayar.
    effects.forEach((x) => x.cancel());
    const card = body.querySelector(".fc-result");
    const verdict = { exact: "hit", candidate: "near" }[result.grade] || "miss";
    effects = [fx.reveal(card, verdict, { label: null }),
      fx.countTo(points, Number(result.points) || 0, { from: 0, delta: false, sound: false })];
    if (intel && result.intel_balance !== undefined) {
      effects.push(fx.countTo(balance, result.intel_balance, { from: result.intel_balance - result.intel_delta }));
    }
  }

  return {
    el,
    dock,
    ask,
    reveal,
    close,
    get active() { return phase === "asking" || phase === "waiting"; },
    destroy() { effects.forEach((x) => x.cancel()); close(); },
  };
}

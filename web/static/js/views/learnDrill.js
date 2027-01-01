// Tahtada dene: sahnenin dersi tek bir satranc konumunda. Cozum sunucudadir; istemci oynadigi hamleleri yollar.
//
//   const d = drillCard(data, { done() });   d.el, d.next (ana dugmenin yeri), d.dispose()

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { sound } from "../ui/sound.js";
import { toast } from "../ui/overlays.js";
import { boardStage, fmtSan } from "./common.js";

/** Iki gozle ders: tahtada ne oldu, agda karsiligi ne. */
const lesson = (r) => h("div.la-eyes.la-bridge", {},
  h("div", {}, h("b", {}, "Tahtada"), h("p", {}, r.board), r.sans?.length ? h("p.small.mono.faint", {}, r.sans.map((s) => fmtSan(s)).join("  ")) : null),
  h("div", {}, h("b", {}, "Ağda"), h("p", {}, r.cyber)));

export function drillCard(data, { done, label = "Karar anına geç" }) {
  const boardBox = h("div.la-drill-board");
  const note = h("div.la-drill-note", { role: "status", "aria-live": "polite" });
  const moves = [];
  let misses = 0;
  let busy = false;
  let closed = false;
  const side = data.side === "white" ? "Beyaz" : "Siyah";
  const hint = h("button.btn", { type: "button", onclick: () => { hint.disabled = true; say("hint", data.hint); } }, icon("hint", "sm"), "İpucu");
  const skip = h("button.btn.ghost", { type: "button", onclick: giveUp }, "Çözümü göster");
  const actions = h("div.row", {}, hint, skip);
  const el = h("div.la-drill", {}, boardBox, h("div.la-drill-side", {},
    h("p.la-when", {}, "Tahtada dene"), h("h1.la-title", {}, data.title), h("p.la-text", {}, data.goal),
    h("p.small.faint", {}, `${side} oynar · ${data.moves > 1 ? `${data.moves} hamle` : "tek hamle"}`), note, actions));
  const stage = boardStage(boardBox, { orientation: data.side, interactive: true, evalbar: false });
  const { board } = stage;
  const put = (p, on = true) => board.set({ fen: p.fen, legal: on ? p.legal : {}, interactive: on, lastMove: p.last || null });
  board.set({ fen: data.fen, legal: data.legal, interactive: true, orientation: data.side, lastMove: data.last, animate: false });
  board.on("move", play);

  function say(kind, text) { note.replaceChildren(h(`div.notice${kind === "bad" ? ".bad" : kind === "good" ? ".good" : ""}`, {}, icon(kind === "bad" ? "close" : kind === "good" ? "check" : "hint", "sm"), h("div.msg", {}, text))); }

  async function play(uci) {
    if (busy || closed) return;
    busy = true;
    board.setInteractive(false);
    try {
      const r = await api.post(`/api/learn/drills/${data.key}/play`, { moves: [...moves, uci] });
      if (closed) return;
      const to = uci.slice(2, 4);
      if (r.status === "wrong") {
        misses++;
        board.flash(to, "bad");
        sound.wrong();
        say("bad", r.note);
        if (misses === 2 && !hint.disabled) hint.click();
        // Yanlis hamle bir an tahtada kalir: once sonucu gor, sonra geri don.
        setTimeout(() => { if (!closed) put(r); }, 700);
      } else {
        moves.push(uci);
        board.flash(to, "good");
        if (r.status === "solved") { put(r, false); sound.correct(); return finish(r, "Doğru."); }
        sound.move({ piece: "n", to });
        say("good", "Doğru, sürdür.");
        setTimeout(() => { if (!closed) put(r); }, 420);
      }
    } catch (error) {
      board.revert();
      board.setInteractive(true);
      toast(error.message, "error");
    } finally { busy = false; }
  }

  async function giveUp() {
    skip.disabled = true;
    try {
      const r = await api.post(`/api/learn/drills/${data.key}/skip`);
      if (closed) return;
      board.set({ fen: data.fen, legal: {}, interactive: false });
      board.setArrows([{ from: r.line[0].slice(0, 2), to: r.line[0].slice(2, 4), kind: "dost", draw: true }]);
      finish(r, "Çözüm:");
    } catch (error) { skip.disabled = false; toast(error.message, "error"); }
  }

  function finish(r, lead) {
    note.replaceChildren(h("p.la-verdict.ok", {}, h("b", {}, `${lead} `), r.sans.map((s) => fmtSan(s)).join("  ")), lesson({ ...r, sans: null }));
    actions.replaceChildren(done(label));
    actions.querySelector(".la-next")?.focus({ preventScroll: true });
  }

  return { el, dispose() { closed = true; board.destroy(); } };
}

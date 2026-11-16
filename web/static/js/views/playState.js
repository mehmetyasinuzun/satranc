// Durum bandi: oyun ekraninda "simdi ne yapmali" sorusunun tek cevabi. Tahtanin ustunde
// durur; her durumun kendi rengi, simgesi ve cumlesi vardir (sira sende, dusmani oku,
// alarm, plan beyani, dusman dusunuyor, suresiz devam, oyun bitti). Tahta sutununa
// ``data-state`` yazilir; cerceve rengi ve paneller CSS'te (play.css) buna gore degisir.

import { h, icon } from "../ui/dom.js";
import { animate, reduced, tokenMs, token } from "../ui/motion.js";

const LOOK = {
  mine: ["oyna", "Sıra sende"],
  read: ["target", "Düşmanı oku"],
  alarm: ["bolt", "Alarm"],
  plan: ["flag", "Planını beyan et"],
  thinking: ["clock", "Düşman düşünüyor"],
  overtime: ["clock", "Süresiz devam"],
  over: ["stamp", "Oyun bitti"],
};

/** Hangi durum: oncelik sirasi oyun bitti > alarm > dusmani oku > dusunuyor > suresiz > plan > sira sende. */
export function stateOf(state, { mine, thinking = false } = {}) {
  if (state.status !== "active") return "over";
  if (state.alarm && !thinking) return "alarm";
  if (state.mission?.forecast_pending) return "read";
  if (thinking || !mine) return "thinking";
  // Suresiz devam bir kiptir: plan durtmesi o sirada gorev seridinde kalir.
  if (state.overtime) return "overtime";
  if (state.mission?.intent?.due) return "plan";
  return "mine";
}

export function createStateBand() {
  const ic = h("span.ps-icon", { "aria-hidden": "true" });
  const title = h("b.ps-title#cmd-turn");
  const detail = h("span.ps-detail");
  const actionSlot = h("span.ps-action");
  const el = h("section.ps-band", { "aria-live": "polite", "aria-label": "Oyunun durumu" },
    ic, h("div.ps-text", {}, title, detail), actionSlot);
  let current = null;

  return {
    el,
    get key() { return current; },
    /** key: LOOK anahtari; text: ayrinti cumlesi; action: istege bagli dugme. */
    set(key, { text = "", action = null, label = null } = {}) {
      const [iconName, defaultLabel] = LOOK[key] || LOOK.mine;
      const changed = key !== current;
      current = key;
      el.dataset.state = key;
      if (changed) ic.replaceChildren(icon(iconName, "sm"));
      title.textContent = label || defaultLabel;
      detail.textContent = text;
      actionSlot.replaceChildren(action || "");
      // Durum degisince bant kisaca yerine oturur (hareket azaltildiysa yalniz renk degisir).
      if (changed && !reduced()) {
        animate(el, [{ opacity: 0.4, transform: "translateY(-3px)" }, { opacity: 1, transform: "none" }],
          { duration: tokenMs("--t-panel", 240), easing: token("--e-decel") });
      }
    },
  };
}

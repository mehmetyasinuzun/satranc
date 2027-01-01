// Soru sikligi secici: oyun kurulumunda, gorev brifinginde ve suren gorevde ayni denetim.

import { h } from "../ui/dom.js";
import { PACES, defaultPace } from "../core/focus.js";
import { saveSetting } from "../core/store.js";
import { sound } from "../ui/sound.js";

/** ``onPick(key)`` false donerse ya da hata verirse secim eski yerine doner. */
export function paceSeg({ value = defaultPace(), onPick = null, label = "Oyun sırasında soru" } = {}) {
  let current = value;
  const note = h("span.small.faint");
  const buttons = Object.entries(PACES).map(([key, p]) => h("button", { type: "button", "data-pace": key, onclick: () => pick(key) }, p.label));
  const draw = () => {
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pace === current)));
    note.textContent = PACES[current].text;
  };
  async function pick(key) {
    if (key === current) return;
    const before = current;
    current = key;
    sound.tick();
    draw();
    try {
      if (onPick && (await onPick(key)) === false) { current = before; draw(); }
      else saveSetting("pace", key);
    } catch { current = before; draw(); }
  }
  draw();
  return {
    el: h("div.pace", {}, h("div.seg", { role: "group", "aria-label": label }, buttons), note),
    get value() { return current; },
    set(key) { if (PACES[key] && key !== current) { current = key; draw(); } },
  };
}

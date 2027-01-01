// Kapsamli kisayollar: global + etkin gorunum. "g h" gibi diziler desteklenir.
// Metin alanindayken tek harfli kisayollar calismaz.

import { hasBlockingLayer } from "../ui/overlays.js";

const bindings = new Map();   // scope -> [{combo, fn, desc, when}]
let scope = "global";
let pending = null;
let pendingTimer = null;
const held = new Set();
const holdHandlers = new Map(); // key -> {down, up}

function normalize(event) {
  const parts = [];
  if (event.metaKey || event.ctrlKey) parts.push("mod");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey && event.key.length > 1) parts.push("shift");
  let key = event.key;
  if (key === " ") key = "space";
  if (key.length === 1) key = event.shiftKey ? key.toUpperCase() : key.toLowerCase();
  parts.push(key.length === 1 ? key : key.toLowerCase());
  return parts.join("+");
}

function typing(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export const hotkeys = {
  add(scopeName, combo, fn, desc = "", when = null) {
    if (!bindings.has(scopeName)) bindings.set(scopeName, []);
    const entry = { combo, fn, desc, when };
    bindings.get(scopeName).push(entry);
    return () => {
      const list = bindings.get(scopeName) || [];
      const index = list.indexOf(entry);
      if (index >= 0) list.splice(index, 1);
    };
  },
  /** Basili tutuldugu surece etkin (orn. T = tehdit katmani). */
  hold(key, down, up) {
    holdHandlers.set(key, { down, up });
    return () => holdHandlers.delete(key);
  },
  clearScope(scopeName) {
    bindings.delete(scopeName);
  },
  setScope(name) {
    if (scope !== name) bindings.delete(scope === "global" ? "__none__" : scope);
    scope = name;
  },
  get scope() {
    return scope;
  },
  list() {
    const out = [];
    for (const [name, list] of bindings) {
      if (name !== "global" && name !== scope) continue;
      for (const b of list) if (b.desc) out.push({ scope: name, combo: b.combo, desc: b.desc });
    }
    return out;
  },
};

function run(combo, event) {
  for (const name of [scope, "global"]) {
    for (const b of bindings.get(name) || []) {
      if (b.combo !== combo) continue;
      if (b.when && !b.when()) continue;
      event.preventDefault();
      b.fn(event);
      return true;
    }
  }
  return false;
}

window.addEventListener("keydown", (event) => {
  const combo = normalize(event);
  const isTyping = typing(event.target);
  if (isTyping && !combo.startsWith("mod+") && combo !== "escape") return;
  // Acik pencerenin arkasindaki ekran klavyeyle degismez (Esc katmani kapatir).
  if (hasBlockingLayer() && !combo.startsWith("mod+")) return;
  // Odakli dugme/baglantida Enter ve Space o ogenin kendisine aittir.
  const control = event.target?.closest?.("button,a[href],summary,[role=button],[role=link],[role=option],[role=menuitemcheckbox],[role=menuitem]");
  if (control && (combo === "enter" || combo === "space")) return;
  if (event.repeat && holdHandlers.has(combo)) {
    event.preventDefault();
    return;
  }
  if (!isTyping && holdHandlers.has(combo) && !held.has(combo)) {
    held.add(combo);
    holdHandlers.get(combo).down?.();
  }
  if (pending) {
    const seq = `${pending} ${combo}`;
    pending = null;
    clearTimeout(pendingTimer);
    if (run(seq, event)) return;
  }
  if (combo === "g" && !isTyping) {
    pending = "g";
    pendingTimer = setTimeout(() => { pending = null; }, 900);
    return;
  }
  run(combo, event);
});

window.addEventListener("keyup", (event) => {
  const combo = normalize(event);
  if (held.has(combo)) {
    held.delete(combo);
    holdHandlers.get(combo)?.up?.();
  }
});

window.addEventListener("blur", () => {
  for (const combo of held) holdHandlers.get(combo)?.up?.();
  held.clear();
});

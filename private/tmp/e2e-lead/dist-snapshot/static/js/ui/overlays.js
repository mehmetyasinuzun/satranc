// Ust katmanlar: bildirim, modal, onay, acilir menu, ipucu balonu.
// Esc yalnizca en ustteki katmani kapatir.

import { h, icon } from "./dom.js";

const stack = [];

export function pushLayer(close) {
  stack.push(close);
  return () => {
    const index = stack.indexOf(close);
    if (index >= 0) stack.splice(index, 1);
  };
}

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !stack.length) return;
  const close = stack[stack.length - 1];
  event.preventDefault();
  event.stopImmediatePropagation();
  close();
}, true);

export function hasLayer() {
  return stack.length > 0;
}

// ---------------------------------------------------------------- bildirim

let toastRoot = null;

export function toast(message, kind = "info", { action = null, duration = 4200 } = {}) {
  toastRoot = toastRoot || document.getElementById("toasts");
  while (toastRoot.children.length >= 3) toastRoot.firstElementChild.remove();
  const el = h(`div.toast.${kind}`, { role: kind === "error" ? "alert" : "status" },
    h("span", {}, message),
    action ? h("button.btn.sm", { onclick: () => { action.run(); dismiss(); } }, action.label) : null);
  let timer = null;
  const dismiss = () => {
    clearTimeout(timer);
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 140);
  };
  const arm = () => { timer = setTimeout(dismiss, duration); };
  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", arm);
  toastRoot.appendChild(el);
  arm();
  return dismiss;
}

// ---------------------------------------------------------------- modal

export function modal(content, { wide = false, onClose = null, dismissable = true, label = "İletişim kutusu" } = {}) {
  const previous = document.activeElement;
  const box = h(`div.modal${wide ? ".wide" : ""}`, { role: "dialog", "aria-modal": "true", "aria-label": label }, content);
  const overlay = h("div.overlay", {}, box);
  let removeLayer = () => {};
  const close = () => {
    removeLayer();
    overlay.remove();
    onClose?.();
    previous?.focus?.();
  };
  if (dismissable) {
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
    removeLayer = pushLayer(close);
  }
  document.body.appendChild(overlay);
  trapFocus(box);
  setTimeout(() => (box.querySelector("[autofocus], input, button") || box).focus(), 20);
  return { close, box };
}

export function confirm(title, body, { ok = "Onayla", danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); m.close(); } };
    const m = modal(h("div.stack", {},
      h("div.micro", {}, title),
      h("p.prose", {}, body),
      h("div.row", { style: { justifyContent: "flex-end", marginTop: "16px" } },
        h("button.btn", { onclick: () => finish(false) }, "Vazgeç"),
        h(`button.btn.${danger ? "danger.armed" : "primary"}`, { onclick: () => finish(true), autofocus: true }, ok)),
    ), { onClose: () => finish(false) });
  });
}

function trapFocus(box) {
  box.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const items = Array.from(box.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"))
      .filter((el) => !el.disabled && el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
}

// ---------------------------------------------------------------- acilir menu

export function popover(anchor, build, { align = "end" } = {}) {
  const el = h("div.popover", { role: "menu" });
  build(el, () => close());
  document.body.appendChild(el);
  const rect = anchor.getBoundingClientRect();
  const width = el.offsetWidth;
  const left = align === "end" ? Math.max(8, rect.right - width) : Math.min(window.innerWidth - width - 8, rect.left);
  el.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
  // Alt cubuktaki dugmeler gibi ekranin dibindeki capalarda yukari acilir.
  const above = rect.bottom + 6 + el.offsetHeight > window.innerHeight && rect.top > el.offsetHeight + 12;
  el.style.top = `${above ? rect.top - el.offsetHeight - 6 : rect.bottom + 6}px`;
  el.style.transformOrigin = `${above ? "bottom" : "top"} ${align === "end" ? "right" : "left"}`;
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener("mousedown", outside), 0);
  const removeLayer = pushLayer(() => close());
  function close() {
    removeLayer();
    document.removeEventListener("mousedown", outside);
    el.remove();
    anchor.focus?.();
  }
  setTimeout(() => el.querySelector(".item, button, input")?.focus(), 10);
  return close;
}

// ---------------------------------------------------------------- ipucu balonu

let tipEl = null;
export function showTip(x, y, content) {
  if (!tipEl) {
    tipEl = h("div.tip", { role: "tooltip" });
    document.body.appendChild(tipEl);
  }
  tipEl.replaceChildren(content instanceof Node ? content : document.createTextNode(content));
  tipEl.style.display = "block";
  const w = tipEl.offsetWidth;
  const hgt = tipEl.offsetHeight;
  const left = x + 14 + w > window.innerWidth ? x - w - 14 : x + 14;
  const top = y + 14 + hgt > window.innerHeight ? y - hgt - 10 : y + 14;
  tipEl.style.transform = `translate(${Math.max(4, left)}px, ${Math.max(4, top)}px)`;
  tipEl.style.left = "0";
  tipEl.style.top = "0";
}

export function hideTip() {
  if (tipEl) tipEl.style.display = "none";
}

/** Bir ogeye basit ipucu balonu bagla. */
export function tooltip(el, text) {
  el.addEventListener("mouseenter", (e) => showTip(e.clientX, e.clientY, typeof text === "function" ? text() : text));
  el.addEventListener("mousemove", (e) => showTip(e.clientX, e.clientY, typeof text === "function" ? text() : text));
  el.addEventListener("mouseleave", hideTip);
  return el;
}

export function closeButton(onclick) {
  return h("button.icon-btn", { onclick, "aria-label": "Kapat" }, icon("close"));
}

// Ust katmanlar: bildirim, modal, onay, acilir menu, ipucu balonu.
// Esc yalnizca en ustteki katmani kapatir.

import { h } from "./dom.js";

const stack = [];

/** blocking: katman acikken harf kisayollari calismaz (pencere, menu, palet). */
export function pushLayer(close, { blocking = false } = {}) {
  const layer = { close, blocking };
  stack.push(layer);
  return () => {
    const index = stack.indexOf(layer);
    if (index >= 0) stack.splice(index, 1);
  };
}

export function hasBlockingLayer() {
  return stack.some((layer) => layer.blocking);
}

/** Baska bolume gecerken acik katmanlar yeni ekranin ustunde kalmaz. */
export function closeLayers() {
  for (const layer of [...stack].reverse()) if (stack.includes(layer)) layer.close();
}

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !stack.length) return;
  const { close } = stack[stack.length - 1];
  event.preventDefault();
  event.stopImmediatePropagation();
  close();
}, true);

// ---------------------------------------------------------------- bildirim

let toastRoot = null;
const TOAST_MAX = 3;
const keyed = new Map();

/**
 * Bildirim. sticky: suresi yoktur, sinir onu atmaz (or. "Yeni sürüm var"); yalniz eylemi ya da
 * dondurulen kapatici kapatir. key: ayni anahtarli bildirim varsa yenisi acilmaz, mevcut olanin metni
 * ve eylemi guncellenir. Yiginda en cok TOAST_MAX bildirim durur; sinir siradan bildirimleri en
 * eskiden baslayarak eler (#87).
 */
export function toast(message, kind = "info", { action = null, duration = 4200, sticky = false, key = null } = {}) {
  if (!toastRoot) {
    toastRoot = document.getElementById("toasts");
    watchToastPlacement();
  }
  const same = key && keyed.get(key);
  if (same?.el.isConnected) {
    same.update(message, action);
    return same.dismiss;
  }
  const live = () => [...toastRoot.children].filter((c) => !c.classList.contains("leaving"));
  const plain = live().filter((c) => !c.classList.contains("sticky"));
  while (plain.length && live().length >= TOAST_MAX) plain.shift().remove();
  const el = h(`div.toast.${kind}${sticky ? ".sticky" : ""}`, { role: kind === "error" ? "alert" : "status" });
  let timer = null;
  const dismiss = () => {
    clearTimeout(timer);
    if (key && keyed.get(key)?.el === el) keyed.delete(key);
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 140);
  };
  const update = (text, act) => {
    el.replaceChildren(h("span", {}, text),
      act ? h("button.btn.sm", { onclick: () => { act.run(); dismiss(); } }, act.label) : null);
  };
  update(message, action);
  if (key) keyed.set(key, { el, update, dismiss });
  toastRoot.appendChild(el);
  if (sticky) return dismiss;
  // Pencere yuzunden gizliyken (yer yok) sure islemez: bildirim pencere kapaninca gorunur.
  const arm = () => { timer = setTimeout(() => (document.documentElement.dataset.toastLayer === "hide" ? arm() : dismiss()), duration); };
  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", arm);
  arm();
  return dismiss;
}

// ---------------------------------------------------------------- bildirim yerlesimi (#83)
// Acik bir pencere (iletisim kutusu, cekmece, sekme kilidi) varken bildirim yigini pencerenin
// dugmelerine binmez: genis ekranda pencerenin yanindaki bos sutuna, yoksa pencerenin altindaki ya
// da ustundeki bosluga gecer; o da yoksa hicbir denetimi ortmeyen ekran ustu ya da altina. Hic yer
// yoksa (yatay telefon) yigin gorunmez olur ama canli bolgede kalir ve sureleri islemez; pencere
// kapaninca geri gelir (#34'teki yazi alani kuralina benzer). Tur acikken tour.css'in kurali
// gecerli kalir. Kurallar: toasts.css.
const WINDOWS = ".overlay > .modal, aside.drawer, .vault-lock-card";
const CONTROLS = "button, a[href], input, select, textarea, label, [role=button], [tabindex]:not([tabindex='-1']), .choice";
const GAP = 8;
const SIDE_MIN = 280;
const TOAST_W = 420;
let placeQueued = false;

function openWindow() {
  const open = [...document.querySelectorAll(WINDOWS)].filter((el) => el.getClientRects().length);
  return open[open.length - 1] || null;
}

function setToastArea(side, area) {
  const root = document.documentElement;
  root.dataset.toastLayer = side;
  for (const key of ["top", "bottom", "left", "right", "width", "max"]) {
    const none = key === "max" ? "none" : "auto";
    root.style.setProperty(`--tl-${key}`, area[key] === undefined ? none : `${Math.round(area[key])}px`);
  }
}

function placeToastsAroundWindow() {
  placeQueued = false;
  const root = document.documentElement;
  const box = toastRoot?.children.length && !document.querySelector(".tour") ? openWindow() : null;
  if (!box) {
    delete root.dataset.toastLayer;
    return;
  }
  const vv = window.visualViewport;
  const vTop = vv ? vv.offsetTop : 0;
  const vh = vv ? vv.height : window.innerHeight;
  const vw = window.innerWidth;
  const fromBottom = window.innerHeight - (vTop + vh);
  const r = box.getBoundingClientRect();
  const need = Math.max(toastRoot.scrollHeight, 48);
  // 1) Genis ekran: pencerenin yanindaki sutun, alta yasli.
  const right = vw - r.right - 2 * GAP;
  const left = r.left - 2 * GAP;
  if (Math.max(right, left) >= SIDE_MIN) {
    const onRight = right >= left;
    setToastArea(onRight ? "right" : "left", {
      [onRight ? "right" : "left"]: GAP, width: Math.min(TOAST_W, onRight ? right : left),
      bottom: fromBottom + GAP, max: vh - 2 * GAP,
    });
    return;
  }
  // 2) Pencerenin altindaki ya da ustundeki bosluk, tam genislikte.
  const below = vTop + vh - r.bottom - 2 * GAP;
  const above = r.top - vTop - 2 * GAP;
  const across = { left: GAP, right: GAP };
  if (below >= need && below >= above) { setToastArea("below", { ...across, top: r.bottom + GAP, max: below }); return; }
  if (above >= need) { setToastArea("above", { ...across, bottom: window.innerHeight - r.top + GAP, max: above }); return; }
  if (below >= need) { setToastArea("below", { ...across, top: r.bottom + GAP, max: below }); return; }
  // 3) Ekranin ustu ya da alti, yalniz pencerenin hicbir denetimini ortmuyorsa; yoksa gizli.
  const controls = [...box.querySelectorAll(CONTROLS)].map((el) => el.getBoundingClientRect())
    .filter((c) => c.width && c.height && c.bottom > vTop && c.top < vTop + vh);
  const hits = (y0, y1) => controls.filter((c) => c.bottom > y0 && c.top < y1).length;
  const top = vTop + GAP + (parseFloat(getComputedStyle(document.querySelector(".app") || root).paddingTop) || 0);
  const bottom = vTop + vh - GAP;
  if (!hits(top, top + need)) setToastArea("top", { ...across, top });
  else if (!hits(bottom - need, bottom)) setToastArea("bottom", { ...across, bottom: fromBottom + GAP });
  else setToastArea("hide", {});
}

function queueToastPlacement() {
  if (placeQueued) return;
  placeQueued = true;
  requestAnimationFrame(placeToastsAroundWindow);
}

function watchToastPlacement() {
  if (!toastRoot) return;
  const sizes = new ResizeObserver(queueToastPlacement);
  // Pencerenin icerigi boyutu degismeden degisebilir (tanitimin adimlari): denetimlerin yeri yeniden olculur.
  const content = new MutationObserver(queueToastPlacement);
  sizes.observe(toastRoot);
  const watchWindows = () => {
    sizes.disconnect();
    content.disconnect();
    sizes.observe(toastRoot);
    const box = openWindow();
    if (box) {
      sizes.observe(box);
      content.observe(box, { childList: true, subtree: true });
    }
    queueToastPlacement();
  };
  new MutationObserver(watchWindows).observe(document.body, { childList: true });
  new MutationObserver(queueToastPlacement).observe(toastRoot, { childList: true });
  window.addEventListener("resize", queueToastPlacement);
  window.visualViewport?.addEventListener("resize", queueToastPlacement);
  window.visualViewport?.addEventListener("scroll", queueToastPlacement);
  document.addEventListener("scroll", queueToastPlacement, { capture: true, passive: true });
  watchWindows();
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
    removeLayer = pushLayer(close, { blocking: true });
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

export function popover(anchor, build, { align = "end", beside = false } = {}) {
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
  // Yan raydaki dugme: pencere rayi ortmez, sagina acilir ve ekrana sigar.
  if (beside) {
    el.style.left = `${Math.min(rect.right + 6, window.innerWidth - width - 8)}px`;
    el.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - el.offsetHeight - 8))}px`;
    el.style.transformOrigin = "left top";
  }
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener("mousedown", outside), 0);
  const removeLayer = pushLayer(() => close(), { blocking: true });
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

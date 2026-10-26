// DOM yardimcilari: hiperskript, ikonlar, guvenli metin, canli kare referanslari.

import { escapeHtml } from "../core/fold.js";

export function h(tag, attrs = {}, ...children) {
  // "etiket.sinif#kimlik" bicimi: kimlik herhangi bir yerde olabilir.
  let id = null;
  tag = tag.replace(/#([\w-]+)/, (_, found) => { id = found; return ""; });
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name || "div");
  if (classes.length) el.className = classes.join(" ");
  if (id) el.id = id;
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className += (el.className ? " " : "") + value;
    else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "html") el.innerHTML = value;
    else if (value === true) el.setAttribute(key, "");
    else el.setAttribute(key, value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

// Uygulama genelinde sozlesme: h() gibi append/prepend/replaceChildren da
// null, undefined ve false cocuklari yok sayar ("kosul ? oge : null" kalibi).
// Yerel davranis bunlari "null" metni olarak eklerdi.
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const name of ["append", "prepend", "replaceChildren"]) {
    const native = proto[name];
    if (native.__nullSafe) continue;
    const wrapped = function (...nodes) {
      return native.apply(this, nodes.filter((n) => n !== null && n !== undefined && n !== false));
    };
    wrapped.__nullSafe = true;
    proto[name] = wrapped;
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// ---------------------------------------------------------------- ikonlar
// 20x20 izgara, 1.5 cizgi, kare uclar. Teknik / kartografik dil.
const ICONS = {
  pano: "M3 3h4v4H3zM8 3h4v4H8zM13 3h4v4h-4zM3 8h4v4H3zM8 8h4v4H8zM13 8h4v4h-4zM3 13h4v4H3zM8 13h4v4H8zM13 13h4v4h-4z",
  oyna: "M5 3.5v13l11-6.5zM5 3.5l3 2",
  analiz: "M2.5 5.5h6l1.5 2h7.5v9h-15zM2.5 5.5v-2h5l1 2",
  bulmaca: "M10 2v4M10 14v4M2 10h4M14 10h4M10 6a4 4 0 1 0 0 8a4 4 0 1 0 0-8M10 9.2v1.6",
  repertuar: "M5 3v14M5 8h5l3-3h3M5 12h4l3 3h4M13 5h3M12 15h4",
  kesif: "M4 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0M10 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0M7 10v5h6v-5M9 7h2",
  aktar: "M10 3v9M6.5 8.5L10 12l3.5-3.5M3 13v4h14v-4",
  dosya: "M3 4h14v12H3zM6 8a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M5 13c.6-1.6 1.6-2.2 2.6-2.2s2 .6 2.6 2.2M12 8h3M12 11h3",
  ayarlar: "M10 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6M10 2v2.5M10 15.5V18M2 10h2.5M15.5 10H18M4.3 4.3l1.8 1.8M13.9 13.9l1.8 1.8M15.7 4.3l-1.8 1.8M6.1 13.9l-1.8 1.8",
  search: "M8.5 3a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11M12.5 12.5L17 17",
  sound: "M3 8v4h3l4 3V5L6 8zM13 7.5a3.5 3.5 0 0 1 0 5M15 5.5a6.5 6.5 0 0 1 0 9",
  mute: "M3 8v4h3l4 3V5L6 8zM13 7.5l4 5M17 7.5l-4 5",
  theme: "M10 3a7 7 0 1 0 0 14zM10 3a7 7 0 0 1 0 14",
  flip: "M5 6h9l-2.5-2.5M15 14H6l2.5 2.5",
  hint: "M7 14h6M8 17h4M10 3a4.5 4.5 0 0 0-2.8 8c.5.4.8 1 .8 1.6V13h4v-.4c0-.6.3-1.2.8-1.6A4.5 4.5 0 0 0 10 3",
  flag: "M5 17V3M5 3h9l-2 3 2 3H5",
  close: "M5 5l10 10M15 5L5 15",
  back: "M12 4l-6 6 6 6",
  next: "M8 4l6 6-6 6",
  first: "M5 4v12M14 4l-6 6 6 6",
  last: "M15 4v12M6 4l6 6-6 6",
  play: "M6 4v12l9-6z",
  pause: "M6 4v12M14 4v12",
  layers: "M10 3l7 3.5-7 3.5-7-3.5zM3 10l7 3.5 7-3.5M3 13.5L10 17l7-3.5",
  undo: "M7 5L3 9l4 4M3 9h9a4 4 0 0 1 0 8H9",
  copy: "M7 7h9v10H7zM4 13V3h9",
  trash: "M4 5h12M8 5V3h4v2M6 5l.7 12h6.6L14 5",
  plus: "M10 4v12M4 10h12",
  check: "M4 10.5l4 4 8-9",
  link: "M8.5 11.5l3-3M7 9l-2 2a2.8 2.8 0 0 0 4 4l2-2M13 11l2-2a2.8 2.8 0 0 0-4-4l-2 2",
  clock: "M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M10 6v4l3 2",
  shield: "M10 2.5l6 2.5v4.5c0 4-2.6 6.7-6 8-3.4-1.3-6-4-6-8V5z",
  target: "M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12M10 7.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3",
  radar: "M10 2.5a7.5 7.5 0 1 0 7.5 7.5M10 6a4 4 0 1 0 4 4M10 10l6-6",
  doc: "M5 2.5h7l3 3v12H5zM12 2.5v3h3M7.5 10h5M7.5 13h5",
  stamp: "M6 16h8M5 13h10v3H5zM8 13V9.5a2 2 0 1 1 4 0V13",
  key: "M7 9a3 3 0 1 0 0 .01M10 9h7v3M14 9v2",
  lock: "M5.5 9h9v8h-9zM7.5 9V6.5a2.5 2.5 0 0 1 5 0V9M10 12.5v1.5",
  download: "M10 3v10M6 9.5l4 3.5 4-3.5M4 16h12",
  eye: "M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10M10 7.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5",
  pin: "M10 18v-5M6 13h8l-1.5-4V4h-5v5z",
  team: "M7 9a2.5 2.5 0 1 0 0-5a2.5 2.5 0 1 0 0 5M3 16c0-2.8 1.8-4.5 4-4.5s4 1.7 4 4.5M13.5 9a2 2 0 1 0 0-4M14 11.5c1.8.3 3 1.9 3 4.5",
  bolt: "M11 2L4 11.5h5L8 18l7-9.5h-5z",
  patika: "M4 17.5c0-3 3-3.5 6-3.5s6-.5 6-3.5-3-3.5-6-3.5S4 6.5 4 3.5M14 2.5l2 1-2 1M4 17.5h0",
};

export function icon(name, cls = "") {
  const d = ICONS[name] || ICONS.target;
  return svg("svg", { class: `icon ${cls}`, viewBox: "0 0 20 20", "aria-hidden": "true" },
    svg("path", { d }));
}

/** Hamle sinifi rozeti: sekil siddeti tasir (renk tek isaret degildir). */
export function badge(cls, size = 18) {
  const color = `var(--c-${cls})`;
  const glyph = { brilliant: "!!", great: "!", inaccuracy: "?!", mistake: "?", blunder: "??" }[cls] || "";
  const filled = ["brilliant", "best", "mistake", "blunder"].includes(cls);
  const ink = filled ? "var(--bg-1)" : color;
  let shape;
  switch (cls) {
    case "brilliant": case "great": {
      const pts = Array.from({ length: 6 }, (_, i) => {
        const a = Math.PI / 3 * i + Math.PI / 6;
        return `${10 + 9 * Math.cos(a)},${10 + 9 * Math.sin(a)}`;
      }).join(" ");
      shape = svg("polygon", { points: pts, fill: filled ? color : "none", stroke: color, "stroke-width": 1.6 });
      break;
    }
    case "inaccuracy": case "mistake":
      shape = svg("polygon", { points: "10,1.5 18.8,17.5 1.2,17.5", fill: filled ? color : "none",
        stroke: color, "stroke-width": 1.6, "stroke-linejoin": "round" });
      break;
    case "blunder": {
      const pts = Array.from({ length: 8 }, (_, i) => {
        const a = Math.PI / 4 * i + Math.PI / 8;
        return `${10 + 9.4 * Math.cos(a)},${10 + 9.4 * Math.sin(a)}`;
      }).join(" ");
      shape = svg("polygon", { points: pts, fill: color });
      break;
    }
    case "book":
      shape = svg("g", {}, svg("rect", { x: 2, y: 2, width: 16, height: 16, rx: 3, fill: "none", stroke: color, "stroke-width": 1.6 }),
        svg("path", { d: "M6 6h8M6 10h8M6 14h5", stroke: color, "stroke-width": 1.6 }));
      break;
    case "forced":
      shape = svg("rect", { x: 3, y: 3, width: 14, height: 14, fill: "none", stroke: color, "stroke-width": 1.6 });
      break;
    case "good":
      shape = svg("circle", { cx: 10, cy: 10, r: 3.2, fill: color });
      break;
    case "best":
      shape = svg("g", {}, svg("circle", { cx: 10, cy: 10, r: 9, fill: color }),
        svg("path", { d: "M10 4.6l1.6 3.4 3.7.4-2.8 2.5.8 3.7-3.3-1.9-3.3 1.9.8-3.7L4.7 8.4l3.7-.4z", fill: ink }));
      break;
    case "excellent":
      shape = svg("g", {}, svg("circle", { cx: 10, cy: 10, r: 8.6, fill: "none", stroke: color, "stroke-width": 1.6 }),
        svg("path", { d: "M6 10.3l2.7 2.7L14.2 7", fill: "none", stroke: color, "stroke-width": 1.8 }));
      break;
    default:
      shape = svg("circle", { cx: 10, cy: 10, r: 3, fill: color });
  }
  const root = svg("svg", { viewBox: "0 0 20 20", width: size, height: size, "aria-hidden": "true" }, shape);
  if (glyph) {
    root.appendChild(svg("text", {
      x: 10, y: cls === "inaccuracy" || cls === "mistake" ? 14.6 : 13.6, "text-anchor": "middle",
      "font-family": "IBM Plex Mono", "font-weight": 600, "font-size": glyph.length > 1 ? 8.4 : 10, fill: ink,
    }, glyph));
  }
  return h("span.badge-cls", { style: { width: `${size}px`, height: `${size}px` }, title: cls }, root);
}

export function monoTile(name, hue, large = false) {
  const light = document.documentElement.dataset.resolvedTheme === "gunduz";
  return h(`span.mono-tile${large ? ".lg" : ""}`, {
    style: { background: `oklch(${light ? 0.55 : 0.62} 0.13 ${hue})` },
  }, name);
}

/** Yorumdaki kare adlarini ve hamleleri canli yapar (tahtada vurgu icin). */
export function liveProse(text, { onSquare, onMove } = {}) {
  const span = h("span");
  const re = /(\b\d+\.{1,3}[KQRBNO][\w=+#-]*|\b\d+\.{1,3}[a-h][\w=+#-]*|\b[a-h][1-8]\b)/g;
  let last = 0;
  for (const match of text.matchAll(re)) {
    if (match.index > last) span.appendChild(document.createTextNode(text.slice(last, match.index)));
    const token = match[0];
    const isSquare = /^[a-h][1-8]$/.test(token);
    const el = h(`span.${isSquare ? "sq-ref" : "san-ref"}`, { tabindex: "0", "data-token": token }, token);
    if (isSquare && onSquare) {
      el.addEventListener("mouseenter", () => onSquare(token, true));
      el.addEventListener("mouseleave", () => onSquare(token, false));
      el.addEventListener("focus", () => onSquare(token, true));
      el.addEventListener("blur", () => onSquare(token, false));
    }
    if (!isSquare && onMove) {
      el.addEventListener("mouseenter", () => onMove(token, true));
      el.addEventListener("mouseleave", () => onMove(token, false));
    }
    span.appendChild(el);
    last = match.index + token.length;
  }
  if (last < text.length) span.appendChild(document.createTextNode(text.slice(last)));
  return span;
}

export function safe(text) {
  return escapeHtml(text);
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

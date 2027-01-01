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

// h() ile eklenen her metin bu suzgecten gecer (hamle gosterimi: views/common.js kurar).
// Ham metin gerekiyorsa cocuk olarak hazir bir Text dugumu verilir.
let textFilter = null;
export function setTextFilter(fn) { textFilter = fn; }

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(child instanceof Node ? child
      : document.createTextNode(textFilter ? textFilter(String(child)) : String(child)));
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
// Tek izgara: 20x20, canli alan 2.5-17.5, 1.5 cizgi, yuvarlak uc ve birlesim.
// Her ikon tek bir fikir tasir; ayni kavram her yerde ayni ikonla gosterilir.
// Dolgu yalnizca kucuk vurgu noktalarinda (class="f") kullanilir.
const ICONS = {
  // ray: gezinme
  pano: '<rect x="3" y="3" width="6" height="8" rx="1.2"/><rect x="11" y="3" width="6" height="4.5" rx="1.2"/><rect x="11" y="9.5" width="6" height="7.5" rx="1.2"/><rect x="3" y="13" width="6" height="4" rx="1.2"/>',
  oyna: '<circle cx="10" cy="5.2" r="2.4"/><path d="M7.2 9.2h5.6M8.7 9.2c0 2.6-.9 4.4-2.4 5.8M11.3 9.2c0 2.6.9 4.4 2.4 5.8"/><rect x="4.5" y="15" width="11" height="2.5" rx="1"/>',
  patika: '<circle cx="4.6" cy="15.2" r="1.6"/><circle cx="15.4" cy="4.8" r="1.6" class="f"/><path d="M6.2 15.2H13a2.6 2.6 0 0 0 0-5.2H7a2.6 2.6 0 0 1 0-5.2h6.8"/>',
  analiz: '<path d="M3 3v14h14"/><path d="M6 13.5l3.2-4.2 3 2.2L16.5 5.5"/><circle cx="16.5" cy="5.5" r=".9" class="f"/>',
  bulmaca: '<path d="M4 6h3.2a1.8 1.8 0 1 1 3.6 0H14v3.2a1.8 1.8 0 1 1 0 3.6V16H4z"/>',
  repertuar: '<circle cx="5.5" cy="4.8" r="1.8"/><circle cx="5.5" cy="15.2" r="1.8"/><circle cx="14.5" cy="4.8" r="1.8"/><path d="M5.5 6.6v6.8M14.5 6.6v.6a3 3 0 0 1-3 3h-3a3 3 0 0 0-3 3"/>',
  kesif: '<circle cx="10" cy="10" r="7.5"/><path d="M12.9 7.1l-1.7 4.1-4.1 1.7 1.7-4.1z"/>',
  radar: '<path d="M17.5 10A7.5 7.5 0 1 1 10 2.5"/><path d="M14 10a4 4 0 1 1-4-4"/><path d="M10 10l5.3-5.3"/><circle cx="10" cy="10" r="1" class="f"/>',
  dosya: '<rect x="2.5" y="4" width="15" height="12" rx="1.5"/><circle cx="7" cy="8.8" r="1.7"/><path d="M4.7 13.2c.5-1.3 1.3-1.9 2.3-1.9s1.8.6 2.3 1.9M12 8.5h3M12 11.5h3"/>',
  sefer: '<path d="M2.5 5.2 7.5 3l5 2.2 5-2.2v11.8l-5 2.2-5-2.2-5 2.2z"/><path d="M7.5 3v11.8M12.5 5.2V17"/>',
  vaka: '<rect x="3" y="3" width="14" height="14" rx="1.5"/><path d="M8 8.2a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.6"/><circle cx="10" cy="13.8" r=".8" class="f"/>',
  dusman: '<path d="M2.5 6V2.5H6M14 2.5h3.5V6M17.5 14v3.5H14M6 17.5H2.5V14"/><circle cx="10" cy="7.8" r="2.5"/><path d="M5.8 15.5c.7-2.5 2.3-3.9 4.2-3.9s3.5 1.4 4.2 3.9"/>',
  aktar: '<path d="M10 3v9M6.5 8.5 10 12l3.5-3.5M3.5 12.5V16a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-3.5"/>',
  ayarlar: '<path d="M3 6h7.5M14.5 6H17M3 14h2.5M9.5 14H17"/><circle cx="12.5" cy="6" r="2"/><circle cx="7.5" cy="14" r="2"/>',
  // serit ve araclar
  search: '<circle cx="8.8" cy="8.8" r="5.3"/><path d="M12.8 12.8 17 17"/>',
  sound: '<path d="M3.5 7.8v4.4h2.8L10 15.5v-11L6.3 7.8z"/><path d="M13 7.5a3.5 3.5 0 0 1 0 5M15.3 5.2a6.8 6.8 0 0 1 0 9.6"/>',
  mute: '<path d="M3.5 7.8v4.4h2.8L10 15.5v-11L6.3 7.8z"/><path d="M13.5 8l4 4M17.5 8l-4 4"/>',
  theme: '<circle cx="10" cy="10" r="7"/><path d="M10 3a7 7 0 0 1 0 14z" class="f"/>',
  flip: '<path d="M4 9a6 6 0 0 1 10.6-3.8M16 11a6 6 0 0 1-10.6 3.8"/><path d="M15 2.5v3h-3M5 17.5v-3h3"/>',
  hint: '<path d="M7.5 14.5h5M8.5 17h3"/><path d="M10 2.8a4.7 4.7 0 0 0-2.9 8.4c.6.5.9 1.1.9 1.8v1.5h4V13c0-.7.3-1.3.9-1.8A4.7 4.7 0 0 0 10 2.8z"/>',
  flag: '<path d="M4.5 17.5V3"/><path d="M4.5 3.5h10l-2 3.5 2 3.5h-10"/>',
  close: '<path d="M5 5l10 10M15 5L5 15"/>',
  back: '<path d="M12.5 4 6.5 10l6 6"/>',
  next: '<path d="M7.5 4l6 6-6 6"/>',
  down: '<path d="M4.5 7.5l5.5 5.5 5.5-5.5"/>',
  first: '<path d="M5 4v12M14.5 4l-6 6 6 6"/>',
  last: '<path d="M15 4v12M5.5 4l6 6-6 6"/>',
  play: '<path d="M6 4.2v11.6c0 .5.5.8 1 .5l9.2-5.8a.6.6 0 0 0 0-1L7 3.7c-.5-.3-1 0-1 .5z"/>',
  pause: '<path d="M7 4.5v11M13 4.5v11"/>',
  layers: '<path d="M10 3l7 3.5-7 3.5-7-3.5z"/><path d="M3 10l7 3.5 7-3.5M3 13.5 10 17l7-3.5"/>',
  undo: '<path d="M7 5 3 9l4 4"/><path d="M3 9h9.5a4 4 0 0 1 0 8H9"/>',
  copy: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M4.5 13H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v.5"/>',
  trash: '<path d="M3.5 5.5h13M8 5.5v-2h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 9v4.5M11.5 9v4.5"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  check: '<path d="M4 10.5l4 4 8-9"/>',
  link: '<path d="M8.5 11.5l3-3M7 9l-2 2a2.8 2.8 0 0 0 4 4l2-2M13 11l2-2a2.8 2.8 0 0 0-4-4L9 7"/>',
  clock: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.8 1.8"/>',
  shield: '<path d="M10 2.5l6 2.5v4.5c0 4-2.6 6.7-6 8-3.4-1.3-6-4-6-8V5z"/><path d="M7.5 10l1.8 1.8 3.2-3.6"/>',
  target: '<circle cx="10" cy="10" r="6"/><circle cx="10" cy="10" r="2.2" class="f"/><path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3"/>',
  doc: '<path d="M5 2.5h6.5L15 6v11.5H5z"/><path d="M11.5 2.5V6H15M7.5 10h5M7.5 13h5"/>',
  stamp: '<path d="M8 12.5V9.8a2 2 0 1 1 4 0v2.7"/><rect x="4.5" y="12.5" width="11" height="3" rx=".8"/><path d="M6 17.5h8"/>',
  key: '<circle cx="6.5" cy="10" r="3"/><path d="M9.5 10h8M14.5 10v2.5M17 10v2"/>',
  lock: '<rect x="4.5" y="9" width="11" height="8.5" rx="1.5"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/><circle cx="10" cy="13.2" r="1" class="f"/>',
  download: '<path d="M10 3v10M6 9.5l4 3.5 4-3.5M4 16.5h12"/>',
  eye: '<path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z"/><circle cx="10" cy="10" r="2.5"/>',
  pin: '<path d="M10 18v-5M6 13h8l-1.5-4V4h-5v5z"/>',
  team: '<circle cx="7" cy="6.5" r="2.5"/><path d="M2.8 16.5c0-2.8 1.9-4.6 4.2-4.6s4.2 1.8 4.2 4.6"/><path d="M13.2 4.4a2.2 2.2 0 0 1 0 4.4M14 11.6c1.9.3 3.2 1.9 3.2 4.9"/>',
  bolt: '<path d="M11 2.5 4.5 11.5H10l-1 6 6.5-9H10z"/>',
};

export function icon(name, cls = "") {
  const el = svg("svg", { class: `icon ${cls}`.trim(), viewBox: "0 0 20 20", "aria-hidden": "true", "data-icon": name });
  el.innerHTML = ICONS[name] || ICONS.target;
  return el;
}

export const ICON_NAMES = Object.keys(ICONS);

/** Marka isareti: hedefe kilitlenmis at. Dort kose vizor (analistin gozu),
 *  at (oyun), kirmizi nisan noktasi (kritik kare). Tarama cizgisi giriste
 *  bir kez, motor dusunurken ya da analiz surerken surekli akar. */
export function brandMark(size = 24) {
  const el = svg("svg", { class: "brand-mark", viewBox: "0 0 24 24", width: size, height: size, "aria-hidden": "true" });
  el.innerHTML = '<g class="bm-piece"><path d="M7.9 18.8C7.9 15.8 10.2 14 11.3 11.7L8.7 13 6.6 12.2 5.8 10.1 10.2 5.3 10.6 2.6 12.9 4.4C16.8 5 18.6 8.8 18.3 12.8L17.9 18.8Z"/>'
    + '<rect x="6.1" y="18.8" width="13.2" height="2.1" rx=".6"/></g>'
    + '<rect class="bm-eye" x="9.9" y="6.9" width="1.5" height="1.5"/>'
    + '<rect class="bm-scan" x="3.5" y="0" width="17" height="1.1" rx=".55"/>'
    + '<path class="bm-c tl" d="M1.5 6V1.5H6"/><path class="bm-c tr" d="M18 1.5h4.5V6"/>'
    + '<path class="bm-c br" d="M22.5 18v4.5H18"/><path class="bm-c bl" d="M6 22.5H1.5V18"/>';
  return el;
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
  // Renk CSS'te (--hue): tema degisince yeniden cizim gerekmez, beyaz yazi her temada okunur.
  const el = h(`span.mono-tile${large ? ".lg" : ""}`, {}, name);
  el.style.setProperty("--hue", hue);
  return el;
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

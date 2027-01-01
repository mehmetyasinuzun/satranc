// Arayuz denetimleri: her biri tek bir iframe belgesinde calisir ve bulgu listesi doner.
// Bulgu: { check, level: "hata" | "uyari", msg, at }. "hata" testi dusurur, "uyari" raporlanir.
// Kurallar kullanicinin gordugu sonuca bakar (piksel ve metin), kaynak koda degil.

const INTERACTIVE = "button, a[href], [role=button], [role=option], [role=tab], input:not([type=hidden]), select, textarea, summary";
// Bilerek sonsuz donen animasyonlar: yukleme ve "dusunuyor" gostergeleri.
const LOOP_OK = new Set(["skel", "busy", "spin", "think", "bm-scan", "bm-breathe", "pulse", "blink", "live-pulse", "caret", "busy-line", "indeterminate", "sc-"]);

export function path(el) {
  const parts = [];
  for (let n = el, i = 0; n && n.nodeType === 1 && i < 3; n = n.parentElement, i++) {
    let s = n.localName;
    if (n.id) s += `#${n.id}`;
    const cls = [...n.classList].filter((c) => !/^(active|open|hidden)$/.test(c)).slice(0, 2);
    if (cls.length) s += `.${cls.join(".")}`;
    parts.unshift(s);
    if (n.id) break;
  }
  return parts.join(" > ");
}

export function visible(el) {
  if (!el.getClientRects().length) return false;
  const win = el.ownerDocument.defaultView;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const cs = win.getComputedStyle(n);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
  }
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function clippedByAncestor(el) {
  const win = el.ownerDocument.defaultView;
  for (let n = el.parentElement; n && n !== el.ownerDocument.body; n = n.parentElement) {
    // Sayfanin kendi kaydirma kabi bilincli bir yatay kaydirma alani degildir: icindeki tasma hatadir.
    if (n.id === "main" || n.id === "app" || n.classList.contains("view")) continue;
    const o = win.getComputedStyle(n).overflowX;
    if (o === "hidden" || o === "auto" || o === "scroll" || o === "clip") return true;
  }
  return false;
}

export function accessibleName(el) {
  const doc = el.ownerDocument;
  const by = el.getAttribute("aria-labelledby");
  if (by) return by.split(/\s+/).map((id) => doc.getElementById(id)?.textContent || "").join(" ").trim();
  if (el.getAttribute("aria-label")) return el.getAttribute("aria-label").trim();
  if (el.matches("input, select, textarea")) {
    if (el.id && doc.querySelector(`label[for="${el.id}"]`)) return "label";
    if (el.closest("label")) return "label";
    return (el.getAttribute("placeholder") || el.getAttribute("title") || "").trim();
  }
  const text = (el.textContent || "").replace(/\s+/g, " ").trim();
  if (text) return text;
  const img = el.querySelector("img[alt]:not([alt=''])");
  if (img) return img.alt;
  return (el.getAttribute("title") || "").trim();
}

// ------------------------------------------------------------ renk karsitligi
// Her renk bicimi (rgb, oklch, color-mix sonucu...) tek piksellik tuvalde sRGB'ye cevrilir.
const colorCache = new Map();
let colorCtx = null;
function parseColor(str) {
  if (!str || str === "transparent") return [0, 0, 0, 0];
  if (colorCache.has(str)) return colorCache.get(str);
  colorCtx ||= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  colorCtx.clearRect(0, 0, 1, 1);
  colorCtx.fillStyle = "rgba(0,0,0,0)";
  colorCtx.fillStyle = str;
  colorCtx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorCtx.getImageData(0, 0, 1, 1).data;
  const out = [r, g, b, a / 255];
  colorCache.set(str, out);
  return out;
}
function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function blend(top, bottom) {
  const a = top[3];
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
}
function backgroundOf(el) {
  const win = el.ownerDocument.defaultView;
  const layers = [];
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const cs = win.getComputedStyle(n);
    if (cs.backgroundImage !== "none" && !/gradient/.test(cs.backgroundImage)) return null; // gorsel zemin: olculemez
    const c = parseColor(cs.backgroundColor);
    if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
  }
  let out = [255, 255, 255, 1];
  for (const layer of layers.reverse()) out = blend(layer, out);
  return out;
}
export function contrast(el) {
  const win = el.ownerDocument.defaultView;
  const cs = win.getComputedStyle(el);
  const fg = parseColor(cs.color);
  const bg = backgroundOf(el);
  if (!fg || !bg) return null;
  const color = blend([fg[0], fg[1], fg[2], fg[3] * Number(cs.opacity || 1)], bg);
  const [a, b] = [lum(color), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

// ------------------------------------------------------------ denetimler
export function runChecks(doc, { width, iconNames, theme }) {
  const win = doc.defaultView;
  const out = [];
  const add = (check, level, msg, el) => out.push({ check, level, msg, at: el ? path(el) : "" });
  const all = [...doc.querySelectorAll("#app *, .popover *, .toasts *, .overlay *")];

  // 1. yatay tasma: sayfa yana kaymamali, hicbir oge ekran disina tasmamali
  if (doc.documentElement.scrollWidth > win.innerWidth + 1) {
    add("tasma", "hata", `Sayfa yatay kayiyor (${doc.documentElement.scrollWidth}px > ${win.innerWidth}px)`);
  }
  const main = doc.getElementById("main");
  if (main && main.scrollWidth > main.clientWidth + 1) {
    add("tasma", "hata", `Ana icerik yatay kayiyor (${main.scrollWidth}px > ${main.clientWidth}px)`, main);
  }
  const seenOverflow = new Set();
  for (const el of all) {
    if (!visible(el) || clippedByAncestor(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > win.innerWidth + 1 || r.left < -1) {
      const key = path(el);
      if (seenOverflow.has(key)) continue;
      seenOverflow.add(key);
      add("tasma", "hata", `Ekran disina tasiyor (${Math.round(r.left)}…${Math.round(r.right)}px)`, el);
    }
  }

  // 2. bozuk oge adi (h("span#id") gibi ayristirma hatalari)
  for (const el of all) {
    if (/[.#]/.test(el.localName)) add("dom", "hata", `Gecersiz etiket <${el.localName}>`, el);
  }

  // 3. erisilebilir ad, 4. dokunma hedefi
  for (const el of doc.querySelectorAll(INTERACTIVE)) {
    if (!visible(el) || el.disabled) continue;
    if (el.closest(".bd-board, .board, [aria-hidden=true]")) continue;
    if (!accessibleName(el)) add("ad", "hata", "Adsiz etkilesimli oge (metin, aria-label ya da title yok)", el);
    if (width < 600 && !el.closest("p, .prose, li, td") && el.type !== "checkbox" && el.type !== "radio" && el.type !== "range") {
      const r = el.getBoundingClientRect();
      if (r.width < 28 || r.height < 28) add("dokunma", "uyari", `Dokunma hedefi kucuk (${Math.round(r.width)}x${Math.round(r.height)})`, el);
    }
  }
  for (const img of doc.querySelectorAll("#app img")) {
    if (!img.hasAttribute("alt")) add("ad", "hata", "alt ozniteligi olmayan gorsel", img);
  }

  // 5. metin: "undefined", "NaN", ondalik nokta, sessiz kesilme, karsitlik
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const textParents = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.nodeValue.trim();
    if (!t || !n.parentElement || n.parentElement.closest("script, style, .qa-ignore")) continue;
    const el = n.parentElement;
    if (!visible(el)) continue;
    textParents.add(el);
    if (/\b(undefined|NaN)\b|\[object Object\]|\bnull\b(?!\s*hamle)/.test(t)) add("metin", "hata", `Ham deger gorunuyor: “${t.slice(0, 60)}”`, el);
    // Motor degerlendirmesi (+0.30) satranc notasyonudur; .la-when saattir (08.10). Ondalik kurali disinda.
    if (!el.closest(".mono, code, kbd, .kbd, .line, .route, .fen, .eco, pre, .san-ref, .movelist, input, .scale, .evalbar, .la-when")
      && /(^|[\s(])\d+\.\d+(?=[\s)%,;:]|$)/.test(t)) add("ondalik", "uyari", `Ondalik nokta: “${t.slice(0, 50)}” (Turkcede virgul)`, el);
  }
  for (const el of textParents) {
    const cs = win.getComputedStyle(el);
    if ((cs.overflow === "hidden" || cs.overflowX === "hidden" || cs.overflowX === "clip") && cs.textOverflow !== "ellipsis"
      && el.scrollWidth > el.clientWidth + 2 && cs.whiteSpace === "nowrap") {
      add("kesilme", "uyari", "Metin sessizce kesiliyor (ellipsis yok)", el);
    }
    const ratio = contrast(el);
    // Degerlendirme cubugunda zemin kardes ogedir (dolgu), ata zinciriyle olculemez.
    if (ratio === null || el.closest("[disabled], .disabled, .bd-board, .board, canvas, .evalbar")) continue;
    const size = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 600;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    if (ratio < 3) add("karsitlik", "hata", `Karsitlik ${ratio.toFixed(2)} (en az ${need}) [${theme}]`, el);
    else if (ratio < need) add("karsitlik", "uyari", `Karsitlik ${ratio.toFixed(2)} (en az ${need}) [${theme}]`, el);
  }

  // 6. ikon butunlugu
  for (const svg of doc.querySelectorAll("svg.icon")) {
    const name = svg.dataset.icon;
    if (name && !iconNames.includes(name)) add("ikon", "hata", `Tanimsiz ikon "${name}" (yedek ikon gosteriliyor)`, svg);
    if (visible(svg)) {
      try { const b = svg.getBBox(); if (!b.width && !b.height) add("ikon", "hata", "Bos ikon", svg); } catch { /* */ }
    }
  }
  return out;
}

/** Hareket denetimi: sonsuz donguler ve "hareketi azalt" tercihine uyum. */
export async function motionChecks(doc) {
  const out = [];
  const add = (check, level, msg, at = "") => out.push({ check, level, msg, at });
  const nameOf = (a) => a.animationName || a.id || a.effect?.target?.className?.baseVal || "";
  for (const a of doc.getAnimations()) {
    const t = a.effect?.getComputedTiming?.() || {};
    const name = String(a.animationName || "");
    if (t.iterations === Infinity && name && ![...LOOP_OK].some((k) => name.includes(k))) {
      add("hareket", "uyari", `Sonsuz animasyon "${name}" bir yukleme gostergesi degil`, a.effect?.target ? path(a.effect.target) : "");
    }
    if (t.iterations !== Infinity && Number(t.duration) > 1200) {
      add("hareket", "uyari", `Uzun animasyon ${Math.round(t.duration)}ms "${nameOf(a)}"`, a.effect?.target ? path(a.effect.target) : "");
    }
  }
  const root = doc.documentElement;
  const before = root.dataset.motion;
  // Tercih degismeden once baslamis CSS gecisleri eski surelerini korur (tarayici davranisi);
  // yalnizca sonradan baslayanlar ve suren CSS animasyonlari degerlendirilir.
  const already = new Set(doc.getAnimations().filter((a) => a.transitionProperty !== undefined));
  root.dataset.motion = "reduced";
  await new Promise((r) => setTimeout(r, 60));
  // Yalnizca CSS animasyon/gecisleri: JS animasyonlari tercihi baslarken okur (motion.js animate),
  // bu kural tests/test_frontend.py ile kaynakta denetlenir.
  for (const a of doc.getAnimations()) {
    const t = a.effect?.getComputedTiming?.() || {};
    const css = a.animationName !== undefined || (a.transitionProperty !== undefined && !already.has(a));
    if (css && a.playState === "running" && Number(t.duration) > 20 && (t.iterations === Infinity || Number(t.duration) > 200)) {
      add("hareket", "hata", `"Hareketi azalt" acikken calisiyor: ${nameOf(a)} (${Math.round(t.duration)}ms)`,
        a.effect?.target ? path(a.effect.target) : "");
    }
  }
  if (before === undefined) delete root.dataset.motion; else root.dataset.motion = before;
  return out;
}

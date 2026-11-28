// Hareket sistemi.
// Yaylar acilista cozulur (yari-ortuk Euler, 1/2000 sn) ve CSS ``linear()``
// egrilerine donusturulur; hem CSS gecisleri hem Web Animations API kullanir.

import { setting } from "../core/store.js";

function solve(stiffness, damping, mass = 1) {
  const dt = 1 / 2000;
  let x = 0;
  let v = 0;
  const samples = [];
  let t = 0;
  let settle = 0;
  while (t < 2) {
    const force = -stiffness * (x - 1) - damping * v;
    v += (force / mass) * dt;
    x += v * dt;
    t += dt;
    samples.push(x);
    if (Math.abs(x - 1) > 0.01 || Math.abs(v) > 0.05) settle = t;
  }
  const duration = Math.max(0.12, settle);
  const steps = 40;
  const stride = Math.floor((duration / dt) / steps);
  const points = [0];
  for (let i = 1; i <= steps; i++) points.push(samples[Math.min(samples.length - 1, i * stride)]);
  points[points.length - 1] = 1;
  return { easing: `linear(${points.map((p) => p.toFixed(4)).join(", ")})`, duration: Math.round(duration * 1000) };
}

const supportsLinear = typeof CSS !== "undefined" && CSS.supports?.("transition-timing-function", "linear(0, 1)");

export const SPRINGS = {};
for (const [name, k, c] of [
  ["snap", 900, 48], ["lift", 1100, 52], ["panel", 420, 40], ["sheet", 520, 44],
  ["stamp", 1200, 34], ["rotate", 300, 34], ["count", 260, 32],
]) {
  const spring = solve(k, c);
  SPRINGS[name] = supportsLinear ? spring : { easing: "cubic-bezier(.2,.9,.3,1.1)", duration: spring.duration };
}

// Hareket tokenlari tokens.css'ten bir kez okunur: JS ve CSS ayni sureleri kullanir.
const tokenCache = new Map();

/** CSS ozel ozelliginin ham degeri (":root"ta tanimli), onbellekli. */
export function token(name, fallback = "") {
  if (tokenCache.has(name)) return tokenCache.get(name);
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  if (value) tokenCache.set(name, value);
  return value;
}

/** Sure tokeni milisaniye olarak ("190ms" -> 190, ".3s" -> 300). */
export function tokenMs(name, fallback) {
  const raw = token(name);
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return fallback;
  return raw.endsWith("ms") ? n : n * 1000;
}

export function reduced() {
  const pref = setting("motion");
  if (pref === "reduced") return true;
  if (pref === "full") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function speed() {
  return Number(setting("moveSpeed") ?? 1);
}

/** WAAPI sarmalayici: hareket azaltildiysa aninda biter. */
export function animate(el, keyframes, options = {}) {
  if (!el) return null;
  if (reduced() && !options.essential) {
    const last = Array.isArray(keyframes) ? keyframes[keyframes.length - 1] : keyframes;
    const anim = el.animate([last, last], { duration: 1, fill: options.fill || "none" });
    return anim;
  }
  const spring = options.spring ? SPRINGS[options.spring] : null;
  return el.animate(keyframes, {
    duration: spring ? spring.duration : options.duration ?? 180,
    easing: spring ? spring.easing : options.easing || token("--e-standard", "cubic-bezier(.2,0,0,1)"),
    delay: options.delay || 0,
    fill: options.fill || "none",
    composite: options.composite,
  });
}

/** Sayi sayaci (yalniz gorunurse ve deger degistiyse). */
export function countUp(el, to, { from = 0, format = (v) => Math.round(v), duration } = {}) {
  if (!el) return;
  if (reduced() || from === to) {
    el.textContent = format(to);
    return;
  }
  const spring = SPRINGS.count;
  const total = duration || spring.duration + 200;
  const start = performance.now();
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (now) => {
    const t = Math.min(1, (now - start) / total);
    el.textContent = format(from + (to - from) * ease(t));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Gorunum gecisi: destek varsa View Transitions API, yoksa kisa capraz gecis. */
export async function viewTransition(fn) {
  if (reduced() || !document.startViewTransition || document.hidden) {
    await fn();
    return;
  }
  let transition;
  try {
    transition = document.startViewTransition(() => fn());
  } catch {
    await fn();
    return;
  }
  // Gecis yarida kesilirse (sekme gizli, ardisik gezinme) reddedilen sozler sessizce yutulur.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {});
  // Sayfa cizilmiyorsa (gizli sekme, ekran disi cerceve) gecis eski kareyi hic
  // yakalayamaz ve gorunum takilir: kisa sure icinde baslamazsa gecis atlanir.
  const timer = setTimeout(() => { try { transition.skipTransition(); } catch { /* */ } }, 400);
  try { await transition.updateCallbackDone; } catch { /* yok say */ } finally { clearTimeout(timer); }
}

/** Daktilo efekti (metin bastan DOM'da; ekran okuyucu hemen okur). */
export function typewriter(el, text, { perChar = 22 } = {}) {
  el.setAttribute("aria-label", text);
  if (reduced()) {
    el.textContent = text;
    return;
  }
  el.textContent = "";
  el.classList.add("caret");
  let i = 0;
  const tick = () => {
    i += 1;
    el.textContent = text.slice(0, i);
    if (i < text.length) setTimeout(tick, perChar);
    else setTimeout(() => el.classList.remove("caret"), 900);
  };
  setTimeout(tick, perChar);
}

/** Ink muhur (S4): yay ile basilir, tasiyan yaprak 1px "tok" eder. */
export function stampIn(stamp, host) {
  if (reduced()) return;
  animate(stamp, [{ transform: "rotate(-6deg) scale(1.6)", opacity: 0 },
    { transform: "rotate(-6deg) scale(1)", opacity: 1 }], { spring: "stamp" });
  if (host) {
    setTimeout(() => animate(host, [{ transform: "translateY(0)" }, { transform: "translateY(1px)" },
      { transform: "translateY(0)" }], { duration: 80 }), 120);
  }
}

/** Hedefe kilitlenme: marka isaretindeki dort kose, secilen ogenin uzerine
 *  disaridan gelip oturur. Uygulamanin "secildi" dili budur. */
export function lockOn(el) {
  if (!el) return;
  el.classList.add("lockon");
  el.querySelectorAll(":scope > .lk").forEach((c) => c.remove());
  for (const pos of ["tl", "tr", "br", "bl"]) {
    const c = document.createElement("i");
    c.className = `lk ${pos}`;
    c.setAttribute("aria-hidden", "true");
    el.appendChild(c);
  }
}

// ---------------------------------------------------------------- ortam donguleri
// Haritadaki akan rota, siradaki hedefin nabzi, ortam taramasi gibi surekli hareketler.
// Kurallar: "hareketi azalt" acikken hic baslamaz; sekme gizlenince durur, donunce surer;
// sahibi (gorunum) kalkinca cancel() ile biter. Yalniz transform/opaklik/SVG cizgi ofseti.
const loops = new Set();
document.addEventListener("visibilitychange", () => {
  for (const a of loops) {
    if (!a.effect?.target?.isConnected) { loops.delete(a); continue; }
    try { if (document.hidden) a.pause(); else a.play(); } catch { loops.delete(a); }
  }
});

/** Sonsuz ortam animasyonu; azaltilmis harekette null doner (hareketsiz durus CSS'te kalir). */
export function loop(el, keyframes, { duration = 2400, easing = "linear", delay = 0, direction = "normal" } = {}) {
  if (!el || reduced()) return null;
  const anim = el.animate(keyframes, { duration, easing, delay, direction, iterations: Infinity });
  if (document.hidden) anim.pause();
  loops.add(anim);
  anim.addEventListener?.("cancel", () => loops.delete(anim));
  return anim;
}

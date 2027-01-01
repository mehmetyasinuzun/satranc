// Sahneler: murekkep plaka (static/img/sahne/<anahtar>.webp, 1280x480) ve ustunde yasayan birkac kucuk sey.
//
//   scene("nobet")   plaka tools/art ile uretilir; buradaki SVG yalniz hareket edeni tasir: yagmur, lambanin
// titremesi, kablodan akan veri, buhar, yanip sonen isik. Koordinatlar 640x240 (plakanin yarisi) uzerindendir
// ve ikisi ayni kirpilir, bu yuzden kaymaz. Hareketler CSS'tedir (transform, opacity, stroke-dashoffset).
// Ekran disinda ve sekme arkadayken durur. "Hareketi azalt" acikken ya da Ayarlar'da sahneler durgunsa
// (setting "scenes" === false) yalniz plaka gorunur; hicbir bilgi harekette degildir.

import { h, svg } from "./dom.js";
import { setting } from "../core/store.js";
import { reduced } from "./motion.js";

const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
/** Ayni tohum hep ayni diziyi verir: yagmur her acilista aynidir. */
const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// ------------------------------------------------------------------ hareketli parcalar
/** Isik halesi: lambanin, pencerenin nefesi. */
const halo = (x, y, rx, ry = rx, cls = "m-breathe") => svg("ellipse", { class: `halo ${cls}`, cx: x, cy: y, rx, ry });
/** Yanip sonen kucuk isik. */
const led = (x, y, r = 2, cls = "") => svg("circle", { class: `lit m-blink ${cls}`, cx: x, cy: y, r });
/** Hattan akan veri. */
const flow = (d, cls = "") => svg("path", { class: `flow m-flow ${cls}`, d });
/** Bir kez cizilip kaybolan iz; basa doner. */
const trace = (d, cls = "") => svg("path", { class: `trace m-scan ${cls}`, d, pathLength: 1 });
const waves = (x, y, turn, n = 3) => svg("g", { transform: `translate(${x} ${y}) rotate(${turn})` },
  ...times(n, (i) => { const r = 14 + i * 10; return svg("path", { class: "wave m-wave", style: `--w:${i}`, d: `M${r * .8} ${-r * .6}A${r} ${r} 0 0 1 ${r * .8} ${r * .6}` }); }));
const rain = (seed) => { const z = dice(seed); return svg("g", { class: "m-rain" }, svg("path", { class: "rain", d: times(70, () => {
  const x = z() * 680, y = z() * 240, n = 7 + z() * 9; return `M${x.toFixed(1)} ${y.toFixed(1)}l${(-n / 16).toFixed(1)} ${n.toFixed(1)}m${(n / 16 + 15).toFixed(1)} ${(-n - 240).toFixed(1)}l${(-n / 16).toFixed(1)} ${n.toFixed(1)}`; }).join("") })); };
const rise = (x, y, n, cls, r = 1.6) => times(n, (i) => svg("circle", { class: `${cls} m-rise`, style: `--w:${i}`, cx: x + (i % 3) * 4 - 4, cy: y, r: r * (1 - i * .12) }));
const steam = (x, y) => times(3, (i) => svg("path", { class: "steam m-steam", style: `--w:${i}`, d: `M${x + i * 6 - 6} ${y}c-4-6 4-9 0-15s4-9 0-14` }));

const CORD = "M101.5 96.4L119.9 121.8 141.8 137.3 167.3 143.8 196.3 142.8 228.6 136 264 125.7 301.9 114 341.8 103.5 383.2 96.5 425.4 95.1 467.8 101 509.7 115.6 550.8 139.9";
const WIRES = ["M258.2 14L217.3 24.8 178.4 34.3 141.3 42.7 106.1 50 72.5 56.3 40.5 61.7 10 66.2-19 69.8", "M382 12.7L424.2 22.7 464.7 31.7 503.7 39.5 541.1 46.4 577 52.3 611.4 57.3 644.5 61.4"];
const ROUTES = ["M269.3 53.2L280.8 50.1 292.2 48.6 303.7 49.7 315.1 54 326.5 60.9 338 69.4", "M307.7 45.3L312.8 43.5 317.8 43.3 322.9 45.8 327.9 51.3 332.9 59.6 338 69.4",
  "M373.9 50.9L367.9 48.2 362 47 356 48.6 350 53.2 344 60.5 338 69.4", "M287.3 82.4L295.8 74.4 304.2 68 312.6 64.3 321.1 63.7 329.5 65.8 338 69.4"];

// ------------------------------------------------------------------ sahneler
const SCENES = {
  "ilk-gun": () => [halo(404, 30, 56, 40), led(519, 63, 1.6, "slow"), rain(7)],
  "garip-eposta": () => [flow("M300.2 20V139"), halo(297, 189, 20), ...rise(190, 118, 4, "bubble"), ...rise(470, 138, 3, "bubble")],
  "insan": () => [halo(512, 50, 90, 52), halo(109, 46, 44, 26), flow(CORD, "on-lit")],
  "kim-bunlar": () => [halo(76, 14, 60, 40), halo(239, 14, 60, 40), halo(401, 14, 60, 40), halo(564, 14, 60, 40, "m-flicker")],
  "buzdagi": () => [halo(230, 158, 60, 26), ...rise(84, 166, 5, "bubble")],
  "acik-kaynak": () => [halo(301, 92, 60, 44), flow("M257.5 72.1L301.1 109.4 334.5 64M301.1 109.4L340.8 117.7M301.1 109.4L265.9 121.6", "on-lit")],
  "arama-akis": () => [led(87, 6, 2), flow("M521 52L477 74 429 61 378 89 323 80 264 115 190 132"), halo(380, 58, 60, 34)],
  "lab": () => [halo(374, 20, 120, 60), trace("M322 108H342L348 102 354 122 361 92 367 110H388")],
  "web": () => [halo(420, 130, 44, 66), halo(226, 120, 96, 60)],
  "acik": () => [halo(366, 120, 46, 130), halo(310, 138, 70, 40, "m-flicker"), ...rise(360, 200, 4, "mote", 1.2)],
  "parola": () => [led(392, 52, 2.6), halo(392, 52, 16)],
  "ortadaki": () => [flow(WIRES[0]), flow(WIRES[1]), halo(64, 230, 70, 40), halo(530, 230, 70, 40)],
  "hava": () => [halo(208, 110, 100, 60), waves(498, 42, 205)],
  "tunel": () => [halo(300, 204, 60, 34, "m-flicker"), ...rise(300, 192, 3, "mote", 1)],
  "iceride": () => [halo(326, 130, 60, 90), led(436, 47, 1.8)],
  "nobet": () => [...ROUTES.map((d) => flow(d, "on-lit")), led(361, 86, 2, "slow"), halo(338, 69, 22)],
  "izler": () => [halo(270, 180, 110, 50, "m-flicker")],
  "harita": () => [halo(170, 30, 90, 60), halo(430, 30, 90, 60), flow("M137.6 127.1L228.3 81.3 309.7 47.3 381.6 91.1 472.2 122M381.6 91.1L314.8 137.4 218 152.6", "on-lit")],
  "sinyal": () => [trace("M454 52C430 20 410 70 390 44S356 20 340 46 312 66 300 42 276 20 262 38"), led(454, 52, 2.2), led(259, 37, 2.2, "slow"), halo(286, 168, 26)],
  "kesinti": () => [halo(320, 110, 70, 60, "m-flicker")],
  "fidye": () => [halo(439, 178, 34)],
  "rapor": () => [halo(290, 110, 110, 70), ...steam(486, 96)],
  "sorusturma": () => [halo(325, 70, 110, 60, "m-flicker"), ...steam(274, 152)],
};

// Gorunmeyen sahne calismaz.
const watcher = "IntersectionObserver" in window
  ? new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle("off", !e.isIntersecting))) : null;

export const sceneKeys = Object.keys(SCENES);

/** label verilmezse cizim susludur: ekran okuyucu atlar. */
export function scene(key, { label = null } = {}) {
  const name = SCENES[key] ? key : "ilk-gun";
  const img = h("img.sc-plate", { src: `/static/img/sahne/${name}.webp`, width: 1280, height: 480, alt: label || "", loading: "lazy", decoding: "async", draggable: "false" });
  const el = h("div.scene", { "aria-hidden": label ? null : "true" }, h("div.sc-cam", {}, img));
  if (!reduced() && setting("scenes") !== false) {
    el.classList.add("live");
    const over = svg("svg", { class: "sc-over", viewBox: "0 0 640 240", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true" },
      svg("defs", {}, svg("radialGradient", { id: "sc-halo" }, svg("stop", { offset: "0" }), svg("stop", { class: "out", offset: "1" }))), ...SCENES[name]());
    el.firstChild.append(over);
    watcher?.observe(el);
  }
  return el;
}

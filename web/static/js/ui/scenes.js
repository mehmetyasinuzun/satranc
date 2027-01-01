// Cizgi sahneler: her ogrenme sahnesinin tek karelik kara film cizimi (640x240 SVG).
//
//   scene("nobet")   arka plandan one dort ton, uzerinde cizgi, tek bir isik rengi.
// Acilista katmanlar yerine kayar ve cizgiler cizilir; sonra yalniz bir iki kucuk sey yasar: yagmur, sallanan
// lamba, donen fener, kablodan akan veri. Hepsi CSS (transform, opacity, stroke-dashoffset); goruntu dosyasi
// ve kutuphane yoktur. Ekran disinda ve sekme arkadayken durur. "Hareketi azalt" acikken ya da Ayarlar'da
// sahneler durgunsa (setting "scenes" === false) cizim hareketsiz gelir. Renkler: css/scenes.css.
//
// Isik yonu: figurler sagdan isik alir (rl kenar isigi), sola donen mir() ile konur; kenarlar gravur gibi taranir.
//
// Siniflar: f1-f4 dolgu (uzak-yakin), t1-t4 ayni tonlarda kalin cizgi, ln cizgi, lf ince cizgi, la isik rengi
// cizgi, lit isik rengi dolgu, glow isik huzmesi, ink en koyu, pap kagit; m-* hareketler.

import { svg } from "./dom.js";
import { setting } from "../core/store.js";
import { reduced } from "./motion.js";

// ------------------------------------------------------------------ kalem takimi
const p = (cls, d) => ["path", { class: cls, d }];
const c = (cls, x, y, r) => ["circle", { class: cls, cx: x, cy: y, r }];
const r = (cls, x, y, w, h, rx = 0) => ["rect", { class: cls, x, y, width: w, height: h, rx }];
const g = (cls, ...kids) => ["g", { class: cls }, kids];
const at = (x, y, s, ...kids) => ["g", { transform: `translate(${x} ${y}) scale(${s})` }, kids];
const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
/** Ayni tohum hep ayni diziyi verir: cizim her acilista aynidir. */
const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** Yatay aynalanmis yerlestirme: kenar isigi sahnedeki isigin geldigi yana doner. */
const mir = (x, y, s, ...kids) => ["g", { transform: `translate(${x} ${y}) scale(${-s} ${s})` }, kids];

// ------------------------------------------------------------------ kisiler (ayak 0,0; boy ~104)
// Her figur dort kat: govde (tone), golgede kalan yan (ink), kumas kivrimlari (fold), isik alan kenar (rl).
// Isik hep sagdan gelir; solda isik varsa figur mir() ile yerlestirilir.
const body = (tone) => (tone === "ink" ? "coat" : tone);
const HAT = "M-10-90C-10.5-98-8-103.500-4-103.800-2-104-1-102.300.5-102.300 2-102.300 3.5-104.200 6-103.400 9.5-102.200 10.5-97 10.5-90Z";
const BRIM = "M-19-88.500C-13-92.500 12-93.500 19.5-89.500 21-88.300 17-86 12-85.500 4-84.500-6-84.300-12-85.300-17-86-20.5-87.300-19-88.500Z";
/** Boyu uzatir, omuzu daraltir: oran cizimde bir kez ayarlanir. */
const tall = (...kids) => ["g", { transform: "scale(.88 1.07)" }, kids];
const shadow = (w = 30, x = 0) => ["ellipse", { class: "cast", cx: x, cy: 1, rx: w, ry: 3.2 }];
/** Pardosulu, elleri cebinde, sapkali. */
const agent = (tone = "ink", hat = tone) => { const b = body(tone); const k = body(hat); return tall(
  shadow(27, -5),
  p("ink", "M-13-9-3-8-3.500-2C-3.500 0-5 .6-9 .6H-16C-17-1-14-2.200-12-3ZM13-9 3-8 3.500-2C3.500 0 5 .6 9 .6H16C17-1 14-2.200 12-3Z"),
  p(b, "M-9-73C-15-71-20-68.500-21.500-62-23-54-25-44-23.500-34-22.500-29.500-20-28-17-28.500L-15.500-31-18-9C-12-6.500-6-6-1.500-6.500L0-10 2-6.500C7-6 13-6.700 18.500-9L15.500-31 17-28.500C20-28 22.500-29.500 23.500-34 25-44 23-54 21.500-62 20-68.500 15-71 10-73Z"),
  p("ink shadow", "M-9-73C-15-71-20-68.500-21.500-62-23-54-25-44-23.500-34-22.500-29.500-20-28-17-28.500L-15.500-31-18-9C-12-6.500-6-6-1.500-6.500L-5-36-2-58Z"),
  p("ink", "M-6.500-88C-7.500-80-5-75-2-73 0-72 3-72.300 4.500-74 7-77 7.800-82 7.400-88Z"),
  p(b, "M-11-74-7-81-3-72 .5-65 5-72 8.500-81 12-74 10-65 .5-57-9-65Z"), p("fold", "M-11-74-7-81-3-72 .5-65 5-72 8.500-81 12-74M-9-65 .5-57 10-65"),
  p("fold", "M1-57C2-46 2-26 0-10M-16-42C-6-39 8-39 16.500-42M-16-37.500C-6-34.500 8-34.500 16-37.500M-15.500-60C-17-50-17.500-42-15.500-31M15.500-60C17-50 17.500-42 15.500-31M-9-34C-10-24-11-16-12-8M8-34C9-24 10-16 11-8M11-58C10-52 11-48 13-45M-20-52-16-49M20-52 16-50M-21-41-17-40M21-41 17-40"),
  p("bright", "M4.500-41.500h5v6.500h-5z"), c("dotted", 6, -51, 1), c("dotted", 6, -28, 1), c("dotted", 5.5, -19, 1),
  p(k, HAT), p(k, BRIM), p("ink shadow", "M-10-90C-10.500-98-8-103.500-4-103.800-5-99-4-94-3-90ZM-10.400-93.500 10.600-94 10.500-90C4-89-5-89-10-90Z"),
  p("rl", "M6-103.400C9.500-102.200 10.500-97 10.500-91.500M13-91.800C17-91 19-90.300 19.500-89.500M8.500-81 12-74M14-71.200C18-69.500 20.700-66.500 21.500-62 23-54 25-44 23.500-34 23-31 21-28.800 18.500-28.500M16-27 18.500-9")); };
/** Yandan, yuruyen. */
const walker = (tone = "ink") => { const b = body(tone); return tall(
  shadow(30, -3),
  p("ink", "M-16-13C-20-8-23-5-26-2.500L-31-1.200C-32 .6-29 1-26 .9L-20 0C-17-3-13-7-10-10ZM8-11C11-7 13-4 14-1.800L20-1.200C23-.6 23 .9 21 .9H10C9-2 6-6 2-10Z"),
  p(b, "M-7-73C-12-70-14.500-64-14.500-55-15-40-19-24-25-11-17-7-8-6.500-2-8.500L3-21 8-8C13-7.500 17-9 20-11.500 16-26 13.500-38 13-52 13-62 11-69 6-73Z"),
  p("ink shadow", "M-7-73C-12-70-14.500-64-14.500-55-15-40-19-24-25-11-17-7-8-6.500-2-8.500L-1-30-3-52Z"),
  p("ink", "M-4-88H8C8.500-85 8.600-83.500 10.500-81 10.700-80 9-79.800 9-79 9.200-77 8.500-75 6-74.600L3-74 2-69H-6C-6-76-5-80-4-88Z"),
  p(b, "M-9-70-5-79 0-70 6-72 8-69C5-63-5-63-9-70Z"),
  p("fold", "M-9-70-5-79 0-70 6-72M-4-64C-8-54-7-45-1-38L8-36M2-64C3-58 4-52 3-46M-14-41C-7-39 5-38.500 13.500-41M3-21C4-28 4-32 3-38M-10-36C-11-26-14-17-18-10M9-34C11-25 13-17 15-10"),
  p(b, "M-7-90C-8-98-5-104-1-104.500 1.500-104.500 2.500-103 4.500-103.300 8.500-103.500 10-98 9.600-90Z"), p(b, "M-14-88.500C-7-92.500 12-93.300 19-88.300 15-86 4-85.500-4-85.800-9-86-14-87-14-88.500Z"),
  p("ink shadow", "M-7.300-93.500 9.700-94 9.600-90C4-89-3-89-7-90Z"),
  p("rl", "M4.500-103.300C8.500-103.500 10-98 9.600-91.500M12-91C15-90.400 17.500-89.500 19-88.300M8.300-85 10.500-81M7-72.400C11.500-68 13-61 13-52 13.500-38 16-26 20-11.500")); };
/** Omuzdan yukari, arkadan: masasinin basinda. */
const back = (tone = "ink") => { const b = body(tone); return [
  p(b, "M-34 0C-35-14-31-23-20-27-13-29.500-8-31-6.500-36H6.500C8-31 13-29.500 20-27 31-23 35-14 34 0Z"),
  p("ink shadow", "M-34 0C-35-14-31-23-20-27-13-29.500-8-31-6.500-36H-2L-5-20-3 0Z"),
  p(tone === "ink" ? "ink" : b, "M-11-46C-12.500-57-7-64 0-64S12.500-57 11-46C10.500-39 7-33 0-33S-10.500-39-11-46Z"), c(b, -11.5, -46.5, 2.5), c(b, 11.5, -46.5, 2.5),
  p("fold", "M-7-37C-3-34.500 3-34.500 7-37M-12-29C-5-25 5-25 12-29M0-25V-2M-22-22C-18-14-18-7-19 0M22-22C18-14 18-7 19 0M-9-18-4-15M9-17 4-13"),
  p("rl", "M4-63.300C10-61.500 12-55 11-46M13.800-47.500C14.300-45.500 13-44 11.500-44M8-33C9-30 14-29 20-27 31-23 35-14 34 0")]; };
const headset = [p("ln", "M-12.500-48C-14-68 14-68 12.500-48"), r("f4", 10, -52, 5, 11, 2), r("f4", -15, -52, 5, 11, 2), p("ln", "M12.500-41c0 5-4 7-8 7")];
const HOOD = "M-36 0C-37-16-31-24-19-29-15-31-14-34-15-40-17-54-10-68 1-69 12-68 18-55 16-41 15-34 16-31 20-29 32-24 37-16 36 0Z";
/** Kapusonlu, omuzdan yukari. */
const hooded = (tone = "ink") => { const b = body(tone); return [
  p(b, HOOD), p("ink shadow", "M-36 0C-37-16-31-24-19-29-15-31-14-34-15-40-17-54-10-68 1-69-7-63-11-52-9-38L-6-26-9 0Z"),
  p("ink", "M-9-38C-12.500-50-8-60 .5-60 9-60 12.500-50 9.500-38 7-31-6-31-9-38Z"), p("cheek", "M9.500-49C11-44 10-39 7-35.500 5-37 6-43 9.500-49Z"),
  p("fold", "M-10.500-37C-14.500-52-8-63 .5-63 10-63 14-51 11-37 8-28-7-28-10.500-37M-15-38C-12-29-13-26-20-21M16-39C14-30 15-27 21-21M-4-30-5-15M4-30 5.500-13M-27-16C-23-9-23-4-24 0M27-16C23-9 23-4 24 0"),
  p("rl", "M1-69C12-68 18-55 16-41 15-34 16-31 20-29 32-24 37-16 36 0")]; };
/** Ayakta, kapusonlu, elleri cebinde. */
const stranger = (tone = "ink") => { const b = body(tone); return tall(
  shadow(27, -4),
  p("ink", "M-14-32-15.500-3.500C-18-2-20-.5-18 .9H-6C-4.500-1-5-3-4.800-4L-1.500-25H2L5-4C4.800-2 5 0 6.500 .9H18C20-.5 18-2 15.500-3.500L14-32Z"),
  p(b, "M-9-78C-17-75-21-71-22-62-24-52-25-44-22.500-37-20-33.500-16-35-14.500-38L-15-30C-8-27 8-27 15-30L14.500-38C16-35 20-33.500 22.500-37 25-44 24-52 22-62 21-71 17-75 9-78Z"),
  p(b, "M-12-84C-13-96-7-104 1-104 9-104 14-95 12-84 11-78 8-74 0-73-8-74-11-78-12-84Z"),
  p("ink shadow", "M-9-78C-17-75-21-71-22-62-24-52-25-44-22.500-37-20-33.500-16-35-14.500-38L-15-30-5-28-4-60Z"),
  p("ink", "M-7.500-83C-9.500-92-6-98 .5-98 7-98 9.500-92 8-83 5-76-5-76-7.500-83Z"), p("cheek", "M8-90C9-86 8-82 5.500-79.500 4-81 5-86 8-90Z"),
  p("fold", "M-9-81C-11-94-7-100 .5-100M-12-76C-6-69 6-69 12-76M0-70V-29M-4-71-4.500-60M4-71 5-58M-12-42-9-33M12-42 9-33M-15-62C-16-52-16.500-45-14.500-38M15-62C16-52 16.500-45 14.500-38M-8-26-9-5M9-26 10-5"),
  p("rl", "M4-103.500C11-101 13.500-93 12-84M12-77C18-74.500 21-70 22-62 24-52 25-44 22.500-37 21.500-35.500 19.500-35 17.500-35.500M14-29 15.500-3.500")); };

// ------------------------------------------------------------------ dekor
const moon = (x, y, s = 20) => [c("halo", x, y, s * 3.8), c("pap", x, y, s), p("crater", `M${x - s * 0.5} ${y - s * 0.3}a${s * 0.2} ${s * 0.2} 0 1 0 .1 0M${x + s * 0.25} ${y + s * 0.1}a${s * 0.3} ${s * 0.3} 0 1 0 .1 0M${x - s * 0.15} ${y + s * 0.45}a${s * 0.13} ${s * 0.13} 0 1 0 .1 0`),
  p("cloud", `M${x - s * 3.4} ${y + s * 0.7}c${s}-${s * 0.5} ${s * 2}-${s * 0.1} ${s * 2.6}-${s * 0.2}s${s * 1.8}-${s * 0.5} ${s * 2.6} 0 ${s * 1.2}-${s * 0.1} ${s * 1.5} ${s * 0.2}c-${s * 1.6} ${s * 0.4}-${s * 5} ${s * 0.4}-${s * 6.7} 0z`)];
const stars = (seed, n = 26, h = 110) => { const d = dice(seed); return p("dot", times(n, () => `M${Math.round(d() * 640)} ${Math.round(d() * h)}h.1`).join("")); };
const rain = (seed = 7, n = 70) => {
  const d = dice(seed);
  const near = times(Math.round(n * 0.4), () => `M${Math.round(d() * 700)} ${Math.round(d() * 240)}l-5 22`).join("");
  const far = times(n, () => `M${Math.round(d() * 700)} ${Math.round(d() * 240)}l-3 12`).join("");
  return g("m-rain", p("rain", far), p("rain near", near), ["g", { transform: "translate(15 -240)" }, [p("rain", far), p("rain near", near)]]);
};
/** Kent cizgisi: her bina iki yuzlu (isik alan, golgede kalan), catida anten ya da depo, seyrek yanan pencere. */
const skyline = (seed, base, tone = "f2", lights = 14) => {
  const d = dice(seed);
  let x = -6;
  let path = "";
  let side = "";
  let roof = "";
  let dim = "";
  const lit = [];
  while (x < 640) {
    const w = 20 + Math.round(d() * 34);
    const top = base - 20 - Math.round(d() * d() * 78);
    path += `M${x} ${base}V${top}h${w}V${base}Z`;
    side += `M${x} ${base}V${top}h${Math.round(w * 0.36)}V${base}Z`;
    const kind = d();
    if (kind > 0.72) roof += `M${x + w * 0.6} ${top}v-${9 + Math.round(d() * 12)}M${x + w * 0.6 - 3} ${top - 6}h6`;
    else if (kind > 0.5) path += `M${x + w - 13} ${top}v-5h9v5z`;
    for (let yy = top + 7; yy < base - 8; yy += 8) for (let xx = x + 5; xx < x + w - 5; xx += 6) {
      const q = d();
      if (q > 0.93 && lit.length < lights) lit.push(r("lit dim", xx, yy, 2.6, 3.6)); else if (q > 0.55) dim += `M${xx} ${yy}h2.4v3h-2.4z`;
    }
    x += w + (d() > 0.8 ? 4 : 0);
  }
  return [p(tone, path), p("side", side), p("pane", dim), p("lf", roof), lit];
};
const water = (y, seed = 3) => {
  const d = dice(seed);
  const wave = (n, lo, hi) => times(n, () => { const q = d(); const w = lo + Math.round(d() * hi); return `M${Math.round(d() * 620)} ${(y + q * q * 34).toFixed(1)}q${w / 4}-1.600 ${w / 2} 0t${w / 2} 0`; }).join("");
  return g("m-sea", p("lf", wave(26, 8, 34)), p("ln soft", wave(7, 18, 44)));
};
/** Isigin sudaki ya da islak zemindeki titrek yansimasi. */
const glint = (x, y, n = 6, w = 16, cls = "gleam") => p(`${cls} m-breathe`, times(n, (i) => `M${x - w / 2 + (i % 2 ? 3 : -2) + i * 0.6} ${y + i * 5}h${Math.max(3, w - i * 1.7)}`).join(""));
const crane = (tone, load = true) => [
  p(`t${tone}`, "M0 0V-74M28 0V-74M0-74H28M14-74V-112M-64-76H56"), p(`t${tone} thin`, "M0-16H28M0-32H28M0-50H28M0-16 28-32M28-16 0-32M0-32 28-50M28-32 0-50M0-50 28-74M28-50 0-74M14-112-60-76M14-112 52-76M-64-71H56"),
  p(`t${tone} thin`, times(14, (i) => `M${-64 + i * 8.5}-76l4.250 5 4.250-5`).join("")), r(`f${tone}`, 34, -88, 18, 12), r(`f${tone}`, -4, -4, 36, 5), r("lit dim", 20, -70, 6, 5), r("lit m-blink", 12.5, -116, 3, 3),
  load ? g("m-hoist", p(`t${tone} thin`, "M-44-76V-46M-36-76V-46"), r(`f${tone}`, -54, -46, 28, 12), p("lf", "M-49-44v8M-44-44v8M-39-44v8M-34-44v8")) : null];
const boxes = (x, y, rows, tone = "f3", w = 34, h = 14) => rows.flatMap((n, row) => times(n, (i) => { const bx = x + i * (w + 1) + (row % 2) * 2; const by = y - (row + 1) * (h + 1); return [
  r(tone, bx, by, w, h), (i + row) % 3 ? null : r("side", bx, by, w, h), p("lf", `${times(Math.floor(w / 5), (k) => `M${bx + 4 + k * 5} ${by + 2.5}v${h - 5}`).join("")}`), p("top", `M${bx} ${by}h${w}`)]; })).flat();
const ship = [p("f2", "M-14-22C-10-8-6-3 2 0H148C156-6 162-14 166-22Z"), p("side", "M-10-10C-7-4-3-1 2 0H148c4-3 8-6 11-10Z"), boxes(8, -22, [3, 3, 2], "f3", 26, 9), p("f2", "M112-22v-36h26v36zM116-58v-8h18v8zM121-66v-9h7v9z"), p("t2 thin", "M131-66v-16M4-22v-34l-10 20"),
  times(3, (i) => r("lit dim", 116 + i * 7, -53, 4, 4)), p("top", "M-14-22H166"), p("lf", "M-8-15H160")];
const lamp = (x, len, w = 26) => ["g", { transform: `translate(${x} 0)` }, [g("m-sway", p("glow", `M${-w / 2} ${len + 10}L${-w * 3.4} 240H${w * 3.4}L${w / 2} ${len + 10}Z`),
  p("glow core", `M${-w / 3} ${len + 10}L${-w * 1.7} 240H${w * 1.7}L${w / 3} ${len + 10}Z`), p("ln", `M0 0V${len}`), p("ink", `M-4 ${len - 5}h8v5c5 1 ${w / 2} 4 ${w / 2 + 5} 12H${-w / 2 - 5}c${w / 2 - 1}-8 ${w / 2 - 1}-11 ${w / 2 + 1}-12z`),
  ["ellipse", { class: "lit", cx: 0, cy: len + 12, rx: w / 3, ry: 2.6 }], c("halo", 0, len + 14, w * 1.3), p("rl", `M4 ${len}c5 1 ${w / 2} 4 ${w / 2 + 5} 12`))]];
const blinds = (x, y, w, h) => g("", r("glow", x, y, w, h), p("slat", times(Math.floor(h / 9), (i) => `M${x} ${y + 4 + i * 9}h${w}`).join("")), p("ln soft", `M${x + w * 0.25} ${y}v${h}M${x + w * 0.75} ${y}v${h}`));
const ground = (y, tone = "f3") => [r(tone, 0, y, 640, 240 - y), r("sink", 0, y, 640, 240 - y), p("top", `M0 ${y}H640`)];
const screen = (x, y, w, h, ...inside) => [r("ink", x - 2, y - 2, w + 4, h + 4, 3), r("scr", x + 1, y + 1, w - 2, h - 2, 1), r("sheen", x + 1, y + 1, w - 2, h - 2, 1), p("top", `M${x} ${y - 2}h${w}`), inside];
const rows = (x, y, widths, gap = 7, cls = "lf") => p(cls, widths.map((w, i) => `M${x} ${y + i * gap}h${w}`).join(""));
const waves = (x, y, n, step = 13, cls = "la") => times(n, (i) => ["path", { class: `${cls} m-wave`, style: `--w:${i}`, d: arcPath(x, y, 14 + i * step) }]);
const arcPath = (x, y, q) => `M${(x + q * 0.71).toFixed(1)} ${(y - q * 0.71).toFixed(1)}A${q} ${q} 0 0 1 ${(x + q * 0.71).toFixed(1)} ${(y + q * 0.71).toFixed(1)}`;
/** Boyunca isikli parcaciklar akan yol. */
const flow = (d, cls = "") => [p(`lf ${cls}`, d), p("la m-flow", d)];

// ------------------------------------------------------------------ sahneler: [uzak, orta, yakin, cizgi]
const DEFS = [["radialGradient", "halo", {}, [[0, 0.42], [0.45, 0.14], [1, 0]]], ["linearGradient", "down", { x2: 0, y2: 1 }, [[0, 0.42], [1, 0.05]]],
  ["linearGradient", "right", { x2: 1, y2: 0 }, [[0, 0.5], [1, 0]]], ["linearGradient", "left", { x1: 1, x2: 0, y2: 0 }, [[0, 0.5], [1, 0]]],
  ["linearGradient", "haze", { x2: 0, y2: 1 }, [[0, 0], [1, 0.16]]], ["radialGradient", "edge", { r: 0.75 }, [[0.5, 0], [1, 0.62]]],
  ["linearGradient", "sink", { x2: 0, y2: 1 }, [[0, 0], [1, 0.55]]], ["radialGradient", "rim", { r: 0.72 }, [[0.42, 0], [1, 1]]]]
  .map(([tag, id, attrs, stops]) => [tag, { id: `sc-${id}`, ...attrs }, stops.map(([offset, o]) => ["stop", { class: ["edge", "sink"].includes(id) ? "dark" : id === "haze" ? "line" : id === "rim" ? "white" : "", offset, "stop-opacity": o }])]);

const SCENES = {
  // Gece liman: vincler, yaklasan gemi, rihtimda yeni gelen analist
  "ilk-gun": () => [[stars(11), moon(520, 46, 17), skyline(5, 158, "f1", 16)],
    [g("m-ship", at(268, 172, 0.9, ship)), ground(171, "f2"), water(178), at(96, 176, 1.15, crane(2)), at(470, 176, 0.95, crane(2))],
    [ground(206, "f4"), boxes(500, 207, [4, 3, 1], "f4"), boxes(-20, 207, [2, 1], "f4"), at(214, 222, 1.42, agent("ink"))],
    [p("ln", "M0 206H640"), glint(518, 210, 5, 46), glint(118, 210, 4, 20), rain(7, 46)]],

  // Su ustunde kayikta biri, oltanin ucunda zarf
  "garip-eposta": () => [[stars(3, 20, 40), r("f1", 0, 62, 640, 178)],
    [p("shaft", "M300 62h60l40 178H230ZM120 62h34l-30 178H40ZM480 62h40l90 178H520Z"), g("m-sea", p("ln", "M-20 62c20-5 30 5 50 0s30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0")),
      p("f2", "M0 240V200c60-24 120 6 190-8s120 12 200 2 150-20 250 4v42Z"), p("f3", "M54 208c-12-22 6-30-4-58 16 22 2 36 12 58zM76 212c8-20-6-26 4-50 8 22-2 32 6 50zM556 210c-12-24 8-34-2-64 18 26 2 40 12 64zM580 212c6-16-4-22 4-40 8 18-2 26 4 40z"), p("f4", "M0 240v-20c80-16 150 4 240-4s180 12 260 2 100-8 140 0v22Z"), p("side", "M110 222c8-12 26-12 34 0zM420 222c6-9 22-10 28 0z"), p("lf", "M0 228c80-8 150 6 240 0M380 230c70-8 160 4 260-4")],
    [g("m-ship", p("f4", "M396 58c30 5 82 5 112 0l-16 21h-78z"), p("side", "M402 66c30 4 70 4 100 0l-10 13h-78z"), p("lf", "M405 65c30 4 66 4 95 0M411 72c26 3 56 3 82 0"), at(452, 62, 0.62, hooded("ink")), p("ln", "M432 46 330 12"),
      p("ln", "M330 12V104c0 12-16 12-16 1"), g("m-sway deep", p("ln", "M322 112v10"), r("cast", 267, 128, 120, 74, 3), r("pap", 262, 122, 120, 74, 3), p("side", "M262 196l46-42 14 10 14-10 46 42zM262 124l60 46 60-46z"), p("edge", "M262 124l60 42 60-42M262 194l44-40M382 194l-44-40"), c("lit", 322, 166, 10), p("edge", "M318 166h8M322 162v8")))],
    [g("m-fish", times(7, (i) => at(40 + (i % 4) * 44, 110 + (i % 3) * 26, i % 2 ? 1 : 0.8, p("f4", "M0 0c10-9 24-9 32 0l10-7c-2 5-2 9 0 14L32 0c-8 9-22 9-32 0z"), p("side", "M0 0c8 3 22 3 32 0-8 9-22 9-32 0z"), c("ink", 7, -1.5, 1.2), p("lf", "M12-5c2 3 2 7 0 10")))), p("la", "M316 166l4 4 8-9")]],

  // Bolunmus kare: kulubedeki ses ve masadaki calisan, telefon kablosu kukla ipi
  insan: () => [[r("f1", 0, 0, 640, 240), p("f2", "M0 0H366L286 240H0Z"), p("ln", "M366 0 286 240")],
    [r("f1", 64, 34, 92, 190, 3), r("glow", 70, 44, 80, 174), p("ln", "M64 224V34h92v190M64 52h92M110 52v172"), rain(5, 30)],
    [at(112, 222, 1.45, hooded("ink")), p("t4", "M128 156l20-14"), r("ink", 142, 126, 10, 26, 4),
      ground(206, "f4"), at(500, 206, 1.45, back("ink")), p("t4", "M542 196l-4-40-14-14"), r("ink", 518, 122, 9, 28, 4), screen(396, 138, 62, 44, rows(404, 150, [30, 40, 22])), p("t4", "M427 182v20")],
    [p("la m-draw", "M150 148c40 60 60-30 90 20s60-60 90-6 70-90 116-44 40 6 60 26"), times(4, (i) => p("lf", `M${452 + i * 32} 0V${96 + (i % 2) * 20}`))]],

  // Teshis odasi: uc sapka ve golgede bir dorduncu
  "kim-bunlar": () => [[r("f1", 0, 0, 640, 240), p("lf", times(8, (i) => `M0 ${30 + i * 22}H640`).join("")), times(4, (i) => p("glow", `M${96 + i * 150} 0h20l46 240h-112z`))],
    [ground(216, "f2"), p("lf", times(4, (i) => `M${18 + (i % 2) * 604} ${30 + i * 44}h10`).join(""))],
    [at(106, 222, 1.72, agent("ink")), at(256, 222, 1.66, agent("f4", "gri")), at(406, 222, 1.7, agent("f4", "pap")), at(556, 222, 1.66, stranger("ink"))],
    [times(4, (i) => [r("pap", 92 + i * 150, 138, 28, 15), p("edge", `M${98 + i * 150} 145h${8 + i * 3}`)]), p("ln", "M0 216H640")]],

  // Buzdagi: ustte kucuk tekne, altta isigiyla inen denizalti
  buzdagi: () => [[stars(9, 26, 60), moon(90, 32, 11), r("f1", 0, 74, 640, 166), r("f2", 0, 150, 640, 90)],
    [p("pap", "M262 74l34-40 20 12 24-34 34 32 22 30Z"), p("f3", "M240 74H418l40 40-22 60-58 50-46-10-50 14-44-62Z"), p("bright-fill", "M262 74l34-40 12 40zM340 12l-10 20 16 42h10z"), p("side", "M316 46l24-34-6 62h-18zM374 44l22 30h-16zM302 124l44 90-36-4-50-46-20-90h22zM372 120l40 44-32 60-34-10z"), p("bright-fill", "M340 74l38 46-76 4-40-50z"), p("lf", "M262 74l40 50-24 54M340 12l-6 62 38 46-26 94M418 74l-46 46 40 44M302 124l44 90M240 74l62 50")],
    [g("m-ship", p("ink", "M486 72h56l-9 12h-38z"), p("ln", "M512 72V44l20 20h-20"))],
    [g("m-sub", p("glow right", "M172 188 330 140V238Z"), p("ink", "M90 190c0-15 20-18 46-18s44 6 44 18-18 18-44 18-46-3-46-18zM122 172v-12h22v12M90 190l-16-12v24z"), c("lit", 168, 188, 4), times(3, (i) => c("f2", 112 + i * 18, 190, 4))),
      g("m-sea", p("ln", "M-20 74c20-5 30 5 50 0s30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0"))]],

  // Kusbakisi sehir; gezen buyutec baglari gorunur kilar
  "acik-kaynak": () => [[r("f1", 0, 0, 640, 240), p("t2", "M-10 60 650 20M-10 170 650 130M90-10 130 250M260-10 300 250M440-10 480 250M580-10 620 250")],
    [(() => { const d = dice(21); return times(70, () => { const x = Math.round(d() * 620); const y = Math.round(d() * 226); const w = 12 + Math.round(d() * 26); const q = 10 + Math.round(d() * 16); return [r("cast", x + 3, y + 3, w, q, 1), r(d() > 0.45 ? "f2" : "f4", x, y, w, q, 1), d() > 0.5 ? p("lf", `M${x + 3} ${y + 3}h${w - 6}v${q - 6}h-${w - 6}z`) : p("top", `M${x} ${y}h${w}`)]; }); })(), p("t3", "M-10 210c120-30 180 20 320-4s220-40 340-10")],
    [g("m-seek", c("lens", 330, 112, 74), p("la", "M290 92l44 44 42-54M334 136l-18 34M376 82l10 50"), [[290, 92], [334, 136], [376, 82], [316, 170], [386, 132]].map(([x, y]) => c("lit", x, y, 4.5)), c("rim", 330, 112, 74), p("rim wide", "M384 166l58 56"), p("rl", "M390 164l54 52M276 100c6-24 26-38 52-40"), c("lf", 330, 112, 68), p("lf", "M282 78c14-22 34-30 56-28"))],
    []],

  // Cati: antenler, canak ve haber tasiyan kagit ucaklar
  "arama-akis": () => [[stars(17, 30, 90), skyline(13, 190, "f1", 20)], [skyline(31, 226, "f2", 12)],
    [p("f4", "M0 240V186H250V204H640V240Z"), p("t4", "M66 186V66M46 92h40M52 78h28M56 106h20M118 186V120M104 132h28"), p("f4", "M196 186v-30M168 120c-4 32 24 50 56 42Z"), p("t4", "M196 186V150M196 142l22-20"), at(430, 205, 0.86, agent("ink"))],
    [["g", { transform: "translate(216 122) rotate(-28)" }, waves(0, 0, 5, 17)], times(4, (i) => ["g", { class: "m-plane", style: `--w:${i}` }, [at(300 + i * 66, 92 - i * 14 + (i % 2) * 20, 0.9, p("pap", "M0 0 34-12 14 8ZM14 8l2 10 5-7z"), p("edge", "M14 8 34-12"))]]), c("lit m-blink", 66, 64, 2.5), p("ln", "M0 186H250V204H640")]],

  // Atolye: kafes icinde yalitilmis makineler
  lab: () => [[r("f1", 0, 0, 640, 240), p("lf", times(9, (i) => `M${40 + i * 70} 0V160`).join("")), r("f2", 40, 34, 150, 78, 2), p("ln", "M62 50v34M58 50h8M86 48v26l-6 12h12l-6-12M112 50l12 34M140 48v40M134 88h12M164 50c-8 10-8 20 0 34")],
    [ground(190, "f2"), lamp(420, 40, 30)],
    [r("f4", 30, 180, 580, 12), p("t4", "M60 192v48M580 192v48"), screen(286, 118, 74, 52, rows(296, 130, [34, 48, 26, 40])), screen(384, 118, 74, 52, p("la m-scan", "M392 150h12l6-16 8 26 7-18h26")), screen(482, 118, 74, 52, rows(492, 130, [20, 44, 36])), p("t4", "M323 170v10M421 170v10M519 170v10"), at(190, 182, 1.3, back("ink"))],
    [p("cage", `${times(17, (i) => `M${268 + i * 19} 92V180`).join("")}M268 92H572M268 136H572`), p("la", "M268 92H572V180H268Z")]],

  // Vitrin ve arka kapi
  web: () => [[stars(23, 18, 50), skyline(41, 120, "f1", 8)], [r("f2", 70, 60, 500, 160), p("ln", "M70 60H570"), ground(216, "f3"),
      r("glow", 96, 96, 190, 104), p("f4", "M86 76h210l10 18H76z"), p("ln", times(7, (i) => `M${92 + i * 30} 94l6-18`).join("")), r("f1", 330, 84, 100, 132), r("f1", 444, 84, 108, 132)],
    [p("ln", "M96 200V96h190v104ZM96 160h190M190 96v104"), times(5, (i) => r("f4", 108 + i * 34, 138 + (i % 2) * 6, 20, 22 - (i % 2) * 6)), at(232, 214, 0.9, walker("ink")),
      r("f3", 346, 128, 68, 56, 2), c("rim", 380, 156, 15), p("ln", "M380 141v30M365 156h30"), p("glow right", "M552 120 640 92V238L552 210Z"), p("ink", "M552 104v112l22 10V96Z")],
    [at(498, 218, 1.16, stranger("ink")), p("la", "M519 170l13-3 10 4"), p("lf", "M330 84V216M444 84V216"), p("ln", "M0 216H640"), r("lit m-blink", 176, 64, 28, 4)]],

  // Duvardaki catlak
  acik: () => [[r("f1", 0, 0, 640, 240)], [p("brick", times(12, (i) => `M0 ${i * 20}H640${times(11, (k) => `M${k * 62 + (i % 2) * 31} ${i * 20}v20`).join("")}`).join(""))],
    [p("glow m-breathe", "M330 0 300 60 340 96 306 150 346 190 322 240H470L640 200V20L420 0Z"), p("lit m-breathe", "M334 0l-20 58 32 36-30 54 36 42-16 50h-10l10-48-36-44 30-54-32-36 22-58z"), p("ln", "M314 58l-40 14-22-10M316 148l-46 6-18 22M346 94l44-10M352 190l40 14 30-8")],
    [at(150, 236, 1.72, agent("ink")), p("t4", "M176 166l34-16"), p("glow right", "M214 148 330 84V206Z"), r("ink", 204, 143, 16, 9, 2), g("m-fall", r("f4", 372, 196, 30, 13), r("f4", 410, 220, 24, 11)), ground(236, "f4")]],

  // Kasa kadrani ve dinleyen hirsiz
  parola: () => [[r("f1", 0, 0, 640, 240), blinds(20, 24, 120, 120)], [r("f2", 236, 10, 300, 222, 8), r("f3", 254, 26, 264, 190, 6), p("ln", "M254 32V26h264v190H254Z"), times(4, (i) => r("f4", 232, 40 + i * 46, 12, 28, 2))],
    [c("f4", 386, 120, 66), c("rim", 386, 120, 66), g("m-dial", p("ln", times(24, (i) => { const a = (i * Math.PI) / 12; const q = i % 3 ? 56 : 48; return `M${(386 + Math.cos(a) * 62).toFixed(1)} ${(120 + Math.sin(a) * 62).toFixed(1)}L${(386 + Math.cos(a) * q).toFixed(1)} ${(120 + Math.sin(a) * q).toFixed(1)}`; }).join("")), c("f2", 386, 120, 30), p("la", "M386 120V94"), c("rim", 386, 120, 30)), p("lit", "M386 46l-5-9h10z"), p("t4", "M474 120h30M489 105v30")],
    [at(176, 236, 2, hooded("ink")), p("ln", "M200 150c30 30 66 8 100 24 20 10 30-6 34-16"), c("lit", 336, 156, 5), p("la m-scan", "M44 196h22l8-18 10 30 8-20 6 8h26"), ground(232, "f4")]],

  // Direkteki hat dinleyicisi
  ortadaki: () => [[stars(29, 26, 90), moon(560, 42, 14), p("f1", "M0 190c90-40 170-20 260-34s200-40 380 6v78H0Z")], [p("f2", "M0 212c120-26 220 0 330-12s200-10 310 6v34H0Z"), p("f3", "M26 214V140h76v74zM540 210V126h82v84z"), p("f4", "M18 142l46-34 46 34zM530 128l50-36 52 36zM84 118v-16h9v23zM598 104V86h10v26z"), p("side", "M26 142h24v72H26zM540 128h26v82h-26z"), p("lf", "M26 156h76M26 172h76M26 188h76M540 144h82M540 160h82M540 176h82M540 192h82"), p("ink", "M78 214v-28h14v28zM596 210v-30h14v30z"), r("lit dim", 52, 152, 14, 16), r("lit dim", 570, 142, 14, 16)],
    [p("t4", "M320 236V34M286 52h68M294 68h52"), times(4, (i) => c("f4", 290 + i * 20, 49, 3)), at(338, 176, 1.02, hooded("ink"), p("ink", "M-20 0-26 34h16L0 8 8 34h16L20 0z"), p("t4", "M-20-18-16-40")), p("t4", "M308 200h28M308 176h28")],
    [flow("M102 128C170 150 230 100 290 52"), flow("M350 52C420 110 480 130 540 130"), p("la", "M322 128c14-10 6-36-6-44-10-8-12-20-4-32"), c("lit m-blink", 306, 52, 4)]],

  // Kafe ve disaridaki minibus
  hava: () => [[skyline(51, 130, "f1", 12)], [r("f2", 40, 36, 280, 180), r("glow", 62, 74, 236, 120), p("f4", "M34 54h292l12 18H22z"), ground(210, "f3")],
    [p("ln", "M62 194V74h236v120ZM180 74v120"), at(118, 196, 0.92, back("ink")), at(238, 196, 0.92, back("ink")), p("t4", "M84 194h78M206 194h74"), p("ink", "M104 176h28l4 18h-36zM224 176h28l4 18h-36z"), r("f4", 166, 90, 28, 8, 2), p("ln", "M172 90v-9M188 90v-9"),
      p("ink", "M420 208v-52c0-6 4-10 10-10h96l34 26 26 8v28z"), p("f1", "M530 154l24 18h-28v-18z"), c("f4", 458, 210, 15), c("f4", 556, 210, 15), c("f2", 458, 210, 6), c("f2", 556, 210, 6), p("t4", "M452 146v-24M440 122h24M444 132h16")],
    [["g", { transform: "translate(180 82) rotate(0)" }, waves(20, 0, 7, 24)], ["g", { transform: "translate(442 124) scale(-1 1)" }, waves(0, 0, 4, 15, "ln")], rain(13, 60), p("la", "M560 190h26")]],

  // Surun altindan gecen tunel
  tunel: () => [[stars(37, 24, 70), moon(70, 36, 12), skyline(61, 118, "f1", 10)], [p("f2", "M300 118V58h16V48h16v10h16V48h16v10h16V48h16v10h16V48h16v10h16V118Z"), p("brick", "M300 78h148M300 98h148M330 58v20M370 58v20M410 58v20M350 78v20M390 78v20M430 78v20M330 98v20M370 98v20M410 98v20"), at(372, 48, 0.42, agent("ink")), p("glow left m-sweep", "M372 24 180 92 206 122Z")],
    [p("f4", "M0 118H640V240H0Z"), p("f1", "M40 118h42v56c0 14 8 20 24 20h420c14 0 22-8 22-22v-54h42v58c0 34-18 56-52 56H98c-38 0-58-22-58-58Z"), p("lf", times(9, (i) => `M${120 + i * 48} 194v38`).join("")), p("t4", "M52 118v70M70 118v70M52 132h18M52 148h18M52 164h18M52 180h18")],
    [g("m-crawl", at(236, 232, 0.36, walker("ink")), c("halo", 256, 216, 30), c("lit", 256, 216, 3), at(206, 232, 0.36, walker("ink"))), flow("M110 226H522"), p("ln", "M0 118H300M448 118H640"), screen(556, 76, 58, 42, rows(564, 88, [30, 20, 34]))]],

  // Aralik kapidan dusen isik
  iceride: () => [[r("f1", 0, 0, 640, 240), p("f2", "M0 0 210 46V200L0 240ZM640 0 430 46V200L640 240Z"), r("f3", 210, 46, 220, 154)], [p("lf", "M0 60 210 78M0 180 210 168M640 60 430 78M640 180 430 168"), p("f4", "M0 240 210 200H430L640 240Z"), times(2, (i) => p("f3", i ? "M476 70l60-12v158l-60-10z" : "M164 70l-60-12v158l60-10z"))],
    [p("glow", "M300 200V72h48l34 168H250Z"), r("lit dim", 300, 72, 40, 128), p("ink", "M300 200V72l-34-8v142z"), p("ln", "M290 64h62v136M266 64l34 8v128"), c("lit", 274, 136, 2.5)],
    [at(324, 204, 0.98, agent("ink")), p("ink shade", "M312 204h26l48 36h-96z"), p("f4", "M436 56h22l6 5-6 5h-22zM444 50h4v6h-4z"), c("lit m-blink", 462, 61, 2.5)]],

  // Gece nobeti: duvar ekranlari, kulaklikli ekip
  nobet: () => [[r("f1", 0, 0, 640, 240)], [screen(40, 18, 168, 96, p("lf", "M52 82c20-30 34-10 50-30s30 26 46 6 24-16 44-24"), rows(54, 32, [50, 34], 8)), screen(222, 12, 196, 108, p("lf", "M240 62c20-24 40-20 60-10s36-14 50-4 20 26 46 14M262 86c20-8 30 8 50 0M340 88c20-10 30 4 46-4"), [[262, 50], [310, 62], [372, 46], [350, 92]].map(([x, y], i) => c(i === 2 ? "lit m-blink" : "f3", x, y, 4)), p("la m-flow", "M262 50 372 46M310 62 372 46M350 92 372 46")), screen(432, 18, 168, 96, times(9, (i) => r("f3", 446 + i * 16, 92 - ((i * 37) % 48), 9, 8 + ((i * 37) % 48))), r("lit", 542, 44, 9, 56))],
    [ground(196, "f2"), p("f4", "M0 196H640V214H0Z"), times(3, (i) => screen(84 + i * 190, 150, 82, 46, rows(92 + i * 190, 160, [44, 56, 30, 50], 8))), [150, 340, 528].map((x, i) => at(x, 226, 1.35, back("ink"), i === 1 ? headset : p("lf", "M-20-10h40")))],
    [p("la m-scan", "M446 130h20l6-14 8 26 7-18h60"), r("ink", 222, 184, 12, 14, 2), p("ln m-steam", "M226 180c-4-6 4-8 0-14M231 180c-4-6 4-8 0-14")]],

  // Olay yeri: kanit numaralari, el feneri
  izler: () => [[r("f1", 0, 0, 640, 240), p("f2", "M0 120 640 96V240H0Z"), p("lf", times(8, (i) => `M${i * 96 - 40} 240 ${i * 60 + 110} 104`).join(""))], [p("glow left", "M512 126 120 104 220 240Z"), p("chalk", "M196 168l60-20 52 14-62 24zM214 166l-10-34 52-18 12 34M256 148l12 4")],
    [times(4, (i) => at(330 + i * 46, 196 - i * 14, 1 - i * 0.08, p("f4", "M0 0c-6-2-8-12-2-16s12 0 12 7-4 11-10 9zM6 8c-4 0-6-6-3-9s9-1 9 3-2 6-6 6z"))), [[170, 208, 1], [300, 130, 2], [408, 196, 3]].map(([x, y, n]) => [p("lit", `M${x} ${y}l10-24h12l10 24z`), ["text", { class: "num", x: x + 16, y: y - 6 }, [n]]])],
    [mir(566, 232, 1.8, agent("ink")), p("t4", "M540 148l-22-16"), r("ink", 504, 122, 20, 10, 3), p("tape", "M-10 54 650 20"), p("slash", times(22, (i) => `M${i * 30} ${58 - i * 1.55}l10-8`).join(""))]],

  // Pano ve ipler
  harita: () => [[r("f1", 0, 0, 640, 240)], [r("f3", 130, 26, 380, 166, 3), p("ln", "M130 192V26h380v166Z"), [[152, 44, 52, 36], [238, 40, 44, 52], [330, 46, 60, 34], [430, 42, 56, 44], [160, 120, 60, 46], [270, 128, 46, 40], [360, 112, 44, 56], [436, 124, 52, 40]].map(([x, y, w, h], i) => [r(i % 3 ? "f1" : "pap", x, y, w, h), i % 3 ? rows(x + 6, y + 10, [w - 18, w - 26, w - 14]) : p("edge", `M${x + 8} ${y + h - 8}c4-14 10-16 ${w / 2 - 8}-16s${w / 2 - 12} 2 ${w / 2 - 8} 16`)])],
    [p("la m-draw", "M178 46 260 42 360 48 458 44M260 42 190 122 292 130 380 114 460 126 458 44M292 130 360 48"), [[178, 46], [260, 42], [360, 48], [458, 44], [190, 122], [292, 130], [380, 114], [460, 126]].map(([x, y]) => c("lit", x, y, 3.5))],
    [at(250, 246, 1.7, agent("ink")), p("t4", "M282 172l10-36"), mir(424, 248, 1.55, agent("ink")), ground(238, "f4")], [lamp(330, 8, 26)]],

  // Tepedeki canak
  sinyal: () => [[stars(43, 46, 130), moon(92, 44, 12), p("f1", "M0 180c90-60 180-30 280-54s200 10 360 40v74H0Z")], [p("f2", "M0 210c140-50 260-10 380-22s180 0 260 16v36H0Z")],
    [p("t4", "M226 214l22-62 22 62M234 190h28"), p("f4", "M172 76c-10 62 52 108 122 76Z"), p("side", "M172 76c-10 62 52 108 122 76-50 8-104-20-122-76Z"), p("bright-fill", "M172 76c20 40 70 74 122 76Z"), p("lf", "M184 100c24 24 52 42 88 50M200 92c10 22 34 46 62 52"), p("ln", "M172 76 294 152M232 114l44-52M200 92l76-30M268 138l8-76"), c("lit m-blink", 277, 60, 4), p("f4", "M330 216v-28h54v28zM325 189l8-9h46l10 9z"), r("side", 330, 188, 20, 28), r("lit", 356, 195, 12, 9), p("ink", "M338 216v-17h10v17z"), p("glow", "M352 204 340 232h48l-16-28z"), p("t4", "M372 186v-34M364 160h16")],
    [["g", { transform: "translate(284 54) rotate(-40)" }, waves(0, 0, 7, 22)], p("la m-scan", "M392 120h30l10-26 12 46 11-60 12 72 10-40 8 18h40l8-22 10 30 8-12h50"), p("ln", "M0 212c140-50 260-10 380-22s180 0 260 16")]],

  // Ayni yuzlu kalabalik tek kapiya yigilir
  kesinti: () => [[r("f1", 0, 0, 640, 240), stars(47, 20, 60)], [r("f2", 400, 20, 200, 200), p("ln", "M400 220V20h200v200M400 52h200"), times(8, (i) => r(i === 2 ? "lit m-blink" : "f1", 420 + (i % 4) * 44, 66 + Math.floor(i / 4) * 34, 24, 16)), r("side", 400, 20, 58, 200), p("lf", "M400 36h200M400 140h200"), p("glow", "M470 150h60l46 90H424z"), r("f1", 470, 150, 60, 70), p("la", "M470 220v-70h60v70M500 150v70")],
    [ground(214, "f3"), g("m-crowd", times(3, (row) => times(13 - row, (i) => at(-20 + i * 38 + row * 14, 218 + row * 14, 0.62 + row * 0.13, back(row === 2 ? "ink" : row === 1 ? "f4" : "f2")))))],
    [flow("M0 130C160 110 300 140 470 180"), flow("M0 90C180 70 320 130 470 170"), flow("M0 166C160 160 320 180 470 192")]],

  // Duran liman, zincirli kilit
  fidye: () => [[stars(53, 16, 60), skyline(71, 160, "f1", 0)], [ground(170, "f2"), water(182, 9), at(110, 178, 1.25, crane(2, false)), at(560, 178, 1.15, crane(2, false))],
    [ground(212, "f4"), p("chain", "M-10 40 250 108M650 40 390 108M-10 226 250 166M650 226 390 166"), p("rim wide", "M276 96V66c0-60 88-60 88 0v30"), r("ink", 246, 92, 148, 108, 10), r("rim", 246, 92, 148, 108, 10)],
    [c("lit m-breathe", 320, 136, 13), p("lit m-breathe", "M314 142h12l5 30h-22z"), c("halo m-breathe", 320, 146, 120), p("la", "M262 108h20M358 108h20M262 184h20M358 184h20")]],

  // Jaluzi isigi, lamba, yazilan rapor
  rapor: () => [[r("f1", 0, 0, 640, 240), blinds(420, 16, 170, 130), p("ln", "M420 146V16h170v130Z")], [r("f3", 0, 196, 640, 44), p("ln", "M0 196H640"), p("glow", "M150 92 40 220H330L196 84Z")],
    [p("t4", "M92 200h60M122 200V130l48-62"), p("ink", "M150 92c0-22 22-36 46-28l2 20z"), p("cast", "M246 222 268 66h150l24 156Z"), p("pap", "M236 214 262 60h148l20 154Z"), p("side", "M236 214 262 60h18L262 214Z"), p("lf", "M0 210H230M440 212H640M0 226H640"), g("m-type", rows(280, 82, [60, 104, 98, 108, 86, 110, 96, 112, 70, 104], 11, "edge")), c("lit", 388, 186, 14), p("edge", "M381 186l5 5 9-11")],
    [p("cast", "M476 220l70-74 8 6-62 72z"), p("coat", "M470 204l64-72 10 8-62 74-16 6z"), p("bright-fill", "M466 220l4-16 12 10z"), p("rl", "M536 131l10 8-62 74"), p("ln", "M526 141l10 8M522 146l10 8"), r("ink", 560, 168, 34, 32, 4), p("ln", "M594 174c14 0 14 18 0 18"), p("ln m-steam", "M570 162c-5-8 5-10 0-18M582 162c-5-8 5-10 0-18")]],

  // Sorgu odasi
  sorusturma: () => [[r("f1", 0, 0, 640, 240), r("f2", 430, 40, 160, 74), p("ln", "M430 114V40h160v74Z"), at(484, 114, 0.9, back("f3")), at(540, 114, 0.9, back("f3"))], [ground(206, "f2"), lamp(320, 56, 40)],
    [p("f4", "M200 158H440L470 176H170Z"), p("t4", "M192 176v60M448 176v60"), at(150, 226, 1.75, back("ink")), mir(512, 228, 1.62, agent("ink"))],
    [r("pap", 290, 160, 52, 10), p("la", "M352 166c0-8 14-8 14 0s-14 8-14 0M372 166c0-8 14-8 14 0s-14 8-14 0"), p("ln m-steam", "M262 156c-5-8 5-10 0-18")]],
};

const build = (node) => {
  if (!node) return null;
  const [tag, attrs, kids] = node;
  const el = svg(tag, attrs);
  if (/\b(ln|la|lf|chalk)\b/.test(attrs.class || "") && tag === "path" && !/m-(flow|wave|steam)/.test(attrs.class)) el.setAttribute("pathLength", 1);
  for (const kid of flat(kids)) el.append(Array.isArray(kid) ? build(kid) : String(kid));
  return el;
};
/** Ic ice listeleri dugum listesine indirir; dugum = [etiket, ozellikler, cocuklar]. */
const flat = (list) => (list || []).flatMap((n) => (n == null ? [] : Array.isArray(n) && typeof n[0] !== "string" ? flat(n) : [n]));

// Gorunmeyen sahne calismaz.
const watcher = "IntersectionObserver" in window
  ? new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle("off", !e.isIntersecting))) : null;

export const sceneKeys = Object.keys(SCENES);

export function scene(key, { label = null } = {}) {
  const el = svg("svg", { class: "scene", viewBox: "0 0 640 240", preserveAspectRatio: "xMidYMid slice", role: label ? "img" : null,
    "aria-label": label, "aria-hidden": label ? null : "true" });
  const defs = svg("defs");
  // Gravur dokusu: kenarlara dogru sikilasan capraz tarama. Desen ve maske sabittir, hicbir karede yeniden hesaplanmaz.
  defs.append(...DEFS.map(build), build(["pattern", { id: "sc-hatch", width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(-38)" }, [p("hl", "M0 2H4")]]),
    build(["mask", { id: "sc-mask" }, [["rect", { width: 640, height: 240, fill: "url(#sc-rim)" }, []]]]));
  el.append(defs, build(r("haze", 0, 0, 640, 240)));
  (SCENES[key] || SCENES["ilk-gun"])().forEach((layer, i) => {
    const group = svg("g", { class: `layer l${i}` });
    group.append(...flat(layer).map(build));
    el.appendChild(group);
  });
  el.append(build(r("vignette", 0, 0, 640, 240)), build(["rect", { class: "hatch", width: 640, height: 240, mask: "url(#sc-mask)" }, []]));
  if (!reduced() && setting("scenes") !== false) {
    el.classList.add("live");
    watcher?.observe(el);
  }
  return el;
}

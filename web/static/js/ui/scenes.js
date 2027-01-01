// Cizgi sahneler: her ogrenme sahnesinin tek karelik kara film cizimi (640x240 SVG).
//
//   scene("nobet")   arka plandan one dort ton, uzerinde cizgi, tek bir isik rengi.
// Acilista katmanlar yerine kayar ve cizgiler cizilir; sonra yalniz bir iki kucuk sey yasar: yagmur, sallanan
// lamba, donen fener, kablodan akan veri. Hepsi CSS (transform, opacity, stroke-dashoffset); goruntu dosyasi
// ve kutuphane yoktur. Ekran disinda ve sekme arkadayken durur. "Hareketi azalt" acikken ya da Ayarlar'da
// sahneler durgunsa (setting "scenes" === false) cizim hareketsiz gelir. Renkler: css/scenes.css.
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

// ------------------------------------------------------------------ kisiler (ayak 0,0; boy ~100)
const COAT = "M-7-69C-17-67-20-60-21-48L-25-25-17-24-14-43-18-5 16-5 13-43 17-24 25-25 21-48C20-60 17-67 7-69Z";
const HAT = "M-19-84C-14-89-12-89-10.5-90L-9-101C-8-106-4-105 0-102.500 4-105 8-106 9-101L10.500-90C12-89 14-89 19-84 11-80.500-11-80.500-19-84Z";
const agent = (tone = "ink", hat = tone) => [
  p(tone, "M-12-6h10l-1 6h-12zM2-6h10l3 6h-12z"), p(tone, COAT), p(tone, "M-7-87h14v9c0 6-4 10-7 10s-7-4-7-10z"),
  p(hat, HAT), p("lf", "M0-62V-8M-9-67l9 10 9-10M-14-34h10M4-34h10")];
const walker = (tone = "ink") => [
  p(tone, "M-4-8-16 0h10l10-9zM4-9 12 0h11L12-10z"), p(tone, "M-6-69C-15-66-17-58-16-46L-22-28-15-25-11-40-14-7 17-9 12-42 18-28 24-31 17-50C16-61 14-67 7-69Z"),
  p(tone, "M-6-87h13v9c0 6-3 10-6 10s-7-4-7-10z"), p(tone, HAT)];
/** Omuzdan yukari, arkadan. */
const back = (tone = "ink") => p(tone, "M-32 0C-32-22-22-28-9-31L-8-37C-15-42-15-57 0-57S15-42 8-37L9-31C22-28 32-22 32 0Z");
/** Ayakta, kapusonlu. */
const stranger = (tone = "ink") => [p(tone, "M-12-6h10l-1 6h-12zM2-6h10l3 6h-12z"), p(tone, "M-9-70C-20-67-23-58-23-46L-24-26-17-25-15-42-16-5H15L14-42 17-25 24-26 23-46C22-58 19-67 9-70Z"),
  p(tone, "M-13-68C-17-84-11-97 0-99 11-97 17-84 13-68 5-62-5-62-13-68Z"), p("f2", "M-7-74C-10-85-6-91 0-91S10-85 7-74C4-69-4-69-7-74Z"), p("lf", "M-13-40C-6-34 6-34 13-40M0-64V-38")];
const headset = p("ln", "M-13-45C-14-62 14-62 13-45M13-45v7l-7 4");
const hooded = (tone = "ink") => [p(tone, "M-33 0C-33-20-24-28-13-32-21-47-12-64 0-66 12-64 21-47 13-32 24-28 33-20 33 0Z"),
  p("f2", "M-8-39C-11-51-6-57 0-57S11-51 8-39C4-34-4-34-8-39Z")];

// ------------------------------------------------------------------ dekor
const moon = (x, y, s = 20) => [c("halo", x, y, s * 3.4), c("pap", x, y, s)];
const stars = (seed, n = 26, h = 110) => { const d = dice(seed); return p("dot", times(n, () => `M${Math.round(d() * 640)} ${Math.round(d() * h)}h.1`).join("")); };
const rain = (seed = 7, n = 70) => {
  const d = dice(seed);
  const drops = times(n, () => `M${Math.round(d() * 700)} ${Math.round(d() * 240)}l-3 13`).join("");
  return g("m-rain", p("rain", drops), ["g", { transform: "translate(15 -240)" }, [p("rain", drops)]]);
};
const skyline = (seed, base, tone = "f2", lights = 14) => {
  const d = dice(seed);
  let x = 0;
  let path = `M0 ${base}`;
  const lit = [];
  while (x < 640) {
    const w = 22 + Math.round(d() * 34);
    const top = base - 22 - Math.round(d() * 52);
    path += `V${top}h${w}`;
    if (lit.length < lights && d() > 0.35) lit.push(r("lit dim", x + 6 + Math.round(d() * (w - 14)), top + 7 + Math.round(d() * 12), 3, 4));
    x += w;
  }
  return [p(tone, `${path}V${base}Z`), lit];
};
const water = (y, seed = 3) => {
  const d = dice(seed);
  return g("m-sea", p("lf", times(20, () => { const x = Math.round(d() * 620); const w = 10 + Math.round(d() * 40); return `M${x} ${y + Math.round(d() * 30)}h${w}`; }).join("")));
};
const crane = (tone, load = true) => [
  p(`t${tone}`, "M0 0V-74M28 0V-74M0-32H28M0-74H28M0-32 28-74M28-32 0-74M14-74V-112M-64-76H56"),
  p(`t${tone} thin`, "M14-112-60-76M14-112 52-76M-64-71H56"), r(`f${tone}`, 34, -88, 18, 12), r("lit m-blink", 12.5, -116, 3, 3),
  load ? g("m-hoist", p(`t${tone} thin`, "M-44-76V-46M-36-76V-46"), r(`f${tone}`, -54, -46, 28, 12)) : null];
const boxes = (x, y, rows, tone = "f3", w = 34, h = 14) => rows.flatMap((n, row) => times(n, (i) => [
  r(tone, x + i * (w + 1), y - (row + 1) * (h + 1), w, h),
  p("lf", times(5, (k) => `M${x + i * (w + 1) + 5 + k * 6} ${y - (row + 1) * (h + 1) + 3}v${h - 6}`).join(""))])).flat();
const ship = [p("f2", "M0 0H150l16-22H-14Z"), boxes(8, -22, [3, 3, 2], "f3", 26, 9), r("f2", 112, -58, 26, 36), r("f2", 120, -70, 8, 12),
  times(3, (i) => r("lit dim", 116 + i * 7, -52, 4, 4)), p("lf", "M-8-14H160")];
const lamp = (x, len, w = 26) => ["g", { transform: `translate(${x} 0)` }, [g("m-sway", p("glow", `M${-w / 2} ${len + 10}L${-w * 3.4} 240H${w * 3.4}L${w / 2} ${len + 10}Z`),
  p("ln", `M0 0V${len}`), p("ink", `M${-w / 2 - 4} ${len + 11}C${-w / 2} ${len} ${w / 2} ${len} ${w / 2 + 4} ${len + 11}Z`), c("lit", 0, len + 11, 4))]];
const blinds = (x, y, w, h) => g("", r("glow", x, y, w, h), p("slat", times(Math.floor(h / 9), (i) => `M${x} ${y + 4 + i * 9}h${w}`).join("")));
const ground = (y, tone = "f3") => r(tone, 0, y, 640, 240 - y);
const screen = (x, y, w, h, ...inside) => [r("f4", x, y, w, h, 2), r("scr", x + 3, y + 3, w - 6, h - 6), inside];
const rows = (x, y, widths, gap = 7, cls = "lf") => p(cls, widths.map((w, i) => `M${x} ${y + i * gap}h${w}`).join(""));
const waves = (x, y, n, step = 13, cls = "la") => times(n, (i) => ["path", { class: `${cls} m-wave`, style: `--w:${i}`, d: arcPath(x, y, 14 + i * step) }]);
const arcPath = (x, y, q) => `M${(x + q * 0.71).toFixed(1)} ${(y - q * 0.71).toFixed(1)}A${q} ${q} 0 0 1 ${(x + q * 0.71).toFixed(1)} ${(y + q * 0.71).toFixed(1)}`;
/** Boyunca isikli parcaciklar akan yol. */
const flow = (d, cls = "") => [p(`lf ${cls}`, d), p("la m-flow", d)];

// ------------------------------------------------------------------ sahneler: [uzak, orta, yakin, cizgi]
const DEFS = [["radialGradient", "halo", {}, [[0, 0.42], [0.45, 0.14], [1, 0]]], ["linearGradient", "down", { x2: 0, y2: 1 }, [[0, 0.42], [1, 0.05]]],
  ["linearGradient", "right", { x2: 1, y2: 0 }, [[0, 0.5], [1, 0]]], ["linearGradient", "left", { x1: 1, x2: 0, y2: 0 }, [[0, 0.5], [1, 0]]],
  ["linearGradient", "haze", { x2: 0, y2: 1 }, [[0, 0], [1, 0.16]]], ["radialGradient", "edge", { r: 0.75 }, [[0.55, 0], [1, 0.42]]]]
  .map(([tag, id, attrs, stops]) => [tag, { id: `sc-${id}`, ...attrs }, stops.map(([offset, o]) => ["stop", { class: id === "edge" ? "dark" : id === "haze" ? "line" : "", offset, "stop-opacity": o }])]);

const SCENES = {
  // Gece liman: vincler, yaklasan gemi, rihtimda yeni gelen analist
  "ilk-gun": () => [[stars(11), moon(520, 46, 17), skyline(5, 158, "f1", 16)],
    [g("m-ship", at(268, 172, 0.9, ship)), ground(171, "f2"), water(178), at(96, 176, 1.15, crane(2)), at(470, 176, 0.95, crane(2))],
    [ground(206, "f4"), boxes(500, 207, [4, 3, 1], "f4"), boxes(-20, 207, [2, 1], "f4"), at(196, 212, 0.9, agent("ink"))],
    [p("ln", "M0 206H640"), p("la", "M210 212H300"), rain(7, 46)]],

  // Su ustunde kayikta biri, oltanin ucunda zarf
  "garip-eposta": () => [[stars(3, 20, 40), r("f1", 0, 62, 640, 178)],
    [g("m-sea", p("ln", "M-20 62c20-5 30 5 50 0s30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0")),
      p("f2", "M0 240V206c60-24 120 6 190-8s120 12 200 2 150-20 250 4v36Z"), p("t2", "M60 210c-8-20 8-26 0-46M76 212c8-16-4-24 4-38M560 210c-8-20 8-30 0-50")],
    [g("m-ship", p("f4", "M400 60h104l-14 18h-76z"), at(452, 62, 0.62, hooded("ink")), p("ln", "M432 46 330 12"),
      p("ln", "M330 12V104c0 12-16 12-16 1"), g("m-sway deep", p("ln", "M322 112v10"), r("pap", 262, 122, 120, 74, 3), p("edge", "M262 124l60 42 60-42M262 194l44-40M382 194l-44-40"), c("lit", 322, 166, 9)))],
    [g("m-fish", times(7, (i) => at(40 + (i % 4) * 44, 110 + (i % 3) * 26, i % 2 ? 1 : 0.8, p("f4", "M0 0c10-9 24-9 32 0l10-7v14L32 0c-8 9-22 9-32 0z")))), p("la", "M316 166l4 4 8-9")]],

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
    [p("pap", "M262 74l34-40 20 12 24-34 34 32 22 30Z"), p("f3", "M240 74H418l40 40-22 60-58 50-46-10-50 14-44-62Z"), p("lf", "M262 74l40 50-24 54M340 12l-6 62 38 46-26 94M418 74l-46 46 40 44M302 124l44 90M240 74l62 50")],
    [g("m-ship", p("ink", "M486 72h56l-9 12h-38z"), p("ln", "M512 72V44l20 20h-20"))],
    [g("m-sub", p("glow right", "M172 188 330 140V238Z"), p("ink", "M90 190c0-15 20-18 46-18s44 6 44 18-18 18-44 18-46-3-46-18zM122 172v-12h22v12M90 190l-16-12v24z"), c("lit", 168, 188, 4), times(3, (i) => c("f2", 112 + i * 18, 190, 4))),
      g("m-sea", p("ln", "M-20 74c20-5 30 5 50 0s30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0 30 5 50 0"))]],

  // Kusbakisi sehir; gezen buyutec baglari gorunur kilar
  "acik-kaynak": () => [[r("f1", 0, 0, 640, 240), p("t2", "M-10 60 650 20M-10 170 650 130M90-10 130 250M260-10 300 250M440-10 480 250M580-10 620 250")],
    [(() => { const d = dice(21); return times(46, () => r(d() > 0.5 ? "f2" : "f3", Math.round(d() * 620), Math.round(d() * 226), 12 + Math.round(d() * 26), 10 + Math.round(d() * 16), 1)); })(), p("t3", "M-10 210c120-30 180 20 320-4s220-40 340-10")],
    [g("m-seek", c("lens", 330, 112, 74), p("la", "M290 92l44 44 42-54M334 136l-18 34M376 82l10 50"), [[290, 92], [334, 136], [376, 82], [316, 170], [386, 132]].map(([x, y]) => c("lit", x, y, 4.5)), c("rim", 330, 112, 74), p("rim wide", "M384 166l58 56"), p("lf", "M282 78c14-22 34-30 56-28"))],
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
    [at(498, 218, 1.16, stranger("ink")), p("la", "M524 172l12-4 8 4"), p("lf", "M330 84V216M444 84V216"), p("ln", "M0 216H640"), r("lit m-blink", 176, 64, 28, 4)]],

  // Duvardaki catlak
  acik: () => [[r("f1", 0, 0, 640, 240)], [p("brick", times(12, (i) => `M0 ${i * 20}H640${times(11, (k) => `M${k * 62 + (i % 2) * 31} ${i * 20}v20`).join("")}`).join(""))],
    [p("glow m-breathe", "M330 0 300 60 340 96 306 150 346 190 322 240H470L640 200V20L420 0Z"), p("lit m-breathe", "M334 0l-20 58 32 36-30 54 36 42-16 50h-10l10-48-36-44 30-54-32-36 22-58z"), p("ln", "M314 58l-40 14-22-10M316 148l-46 6-18 22M346 94l44-10M352 190l40 14 30-8")],
    [at(150, 236, 1.72, agent("ink")), p("t4", "M176 166l34-16"), p("glow right", "M214 148 330 84V206Z"), r("ink", 204, 143, 16, 9, 2), g("m-fall", r("f4", 372, 196, 30, 13), r("f4", 410, 220, 24, 11)), ground(236, "f4")]],

  // Kasa kadrani ve dinleyen hirsiz
  parola: () => [[r("f1", 0, 0, 640, 240), blinds(20, 24, 120, 120)], [r("f2", 236, 10, 300, 222, 8), r("f3", 254, 26, 264, 190, 6), p("ln", "M254 32V26h264v190H254Z"), times(4, (i) => r("f4", 232, 40 + i * 46, 12, 28, 2))],
    [c("f4", 386, 120, 66), c("rim", 386, 120, 66), g("m-dial", p("ln", times(24, (i) => { const a = (i * Math.PI) / 12; const q = i % 3 ? 56 : 48; return `M${(386 + Math.cos(a) * 62).toFixed(1)} ${(120 + Math.sin(a) * 62).toFixed(1)}L${(386 + Math.cos(a) * q).toFixed(1)} ${(120 + Math.sin(a) * q).toFixed(1)}`; }).join("")), c("f2", 386, 120, 30), p("la", "M386 120V94"), c("rim", 386, 120, 30)), p("lit", "M386 46l-5-9h10z"), p("t4", "M474 120h30M489 105v30")],
    [at(176, 236, 2, hooded("ink")), p("ln", "M200 150c30 30 66 8 100 24 20 10 30-6 34-16"), c("lit", 336, 156, 5), p("la m-scan", "M44 196h22l8-18 10 30 8-20 6 8h26"), ground(232, "f4")]],

  // Direkteki hat dinleyicisi
  ortadaki: () => [[stars(29, 26, 90), moon(560, 42, 14), p("f1", "M0 190c90-40 170-20 260-34s200-40 380 6v78H0Z")], [p("f2", "M0 212c120-26 220 0 330-12s200-10 310 6v34H0Z"), p("f3", "M26 214V140l38-26 38 26v74zM540 210V126l40-28 42 28v84z"), r("lit dim", 52, 152, 14, 16), r("lit dim", 570, 142, 14, 16)],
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
    [at(566, 230, 1.9, agent("ink")), p("t4", "M540 148l-22-16"), r("ink", 504, 122, 20, 10, 3), p("tape", "M-10 54 650 20"), p("slash", times(22, (i) => `M${i * 30} ${58 - i * 1.55}l10-8`).join(""))]],

  // Pano ve ipler
  harita: () => [[r("f1", 0, 0, 640, 240)], [r("f3", 130, 26, 380, 166, 3), p("ln", "M130 192V26h380v166Z"), [[152, 44, 52, 36], [238, 40, 44, 52], [330, 46, 60, 34], [430, 42, 56, 44], [160, 120, 60, 46], [270, 128, 46, 40], [360, 112, 44, 56], [436, 124, 52, 40]].map(([x, y, w, h], i) => [r(i % 3 ? "f1" : "pap", x, y, w, h), i % 3 ? rows(x + 6, y + 10, [w - 18, w - 26, w - 14]) : p("edge", `M${x + 8} ${y + h - 8}c4-14 10-16 ${w / 2 - 8}-16s${w / 2 - 12} 2 ${w / 2 - 8} 16`)])],
    [p("la m-draw", "M178 46 260 42 360 48 458 44M260 42 190 122 292 130 380 114 460 126 458 44M292 130 360 48"), [[178, 46], [260, 42], [360, 48], [458, 44], [190, 122], [292, 130], [380, 114], [460, 126]].map(([x, y]) => c("lit", x, y, 3.5))],
    [at(250, 246, 1.7, agent("ink")), p("t4", "M282 172l10-36"), at(420, 246, 1.6, agent("ink")), ground(238, "f4")], [lamp(330, 8, 26)]],

  // Tepedeki canak
  sinyal: () => [[stars(43, 46, 130), moon(92, 44, 12), p("f1", "M0 180c90-60 180-30 280-54s200 10 360 40v74H0Z")], [p("f2", "M0 210c140-50 260-10 380-22s180 0 260 16v36H0Z")],
    [p("t4", "M226 214l22-62 22 62M234 190h28"), p("f4", "M172 76c-10 62 52 108 122 76Z"), p("ln", "M172 76 294 152M232 114l44-52M200 92l76-30M268 138l8-76"), c("lit m-blink", 277, 60, 4), r("f4", 330, 186, 54, 30), r("lit", 342, 194, 12, 9), p("t4", "M372 186v-34M364 160h16")],
    [["g", { transform: "translate(284 54) rotate(-40)" }, waves(0, 0, 7, 22)], p("la m-scan", "M392 120h30l10-26 12 46 11-60 12 72 10-40 8 18h40l8-22 10 30 8-12h50"), p("ln", "M0 212c140-50 260-10 380-22s180 0 260 16")]],

  // Ayni yuzlu kalabalik tek kapiya yigilir
  kesinti: () => [[r("f1", 0, 0, 640, 240), stars(47, 20, 60)], [r("f2", 400, 20, 200, 200), p("ln", "M400 220V20h200v200M400 52h200"), times(8, (i) => r(i === 2 ? "lit m-blink" : "f1", 420 + (i % 4) * 44, 66 + Math.floor(i / 4) * 34, 24, 16)), r("f1", 470, 150, 60, 70), p("la", "M470 220v-70h60v70M500 150v70")],
    [ground(214, "f3"), g("m-crowd", times(3, (row) => times(13 - row, (i) => at(-20 + i * 38 + row * 14, 218 + row * 14, 0.62 + row * 0.13, back(row === 2 ? "ink" : row === 1 ? "f4" : "f2")))))],
    [flow("M0 130C160 110 300 140 470 180"), flow("M0 90C180 70 320 130 470 170"), flow("M0 166C160 160 320 180 470 192")]],

  // Duran liman, zincirli kilit
  fidye: () => [[stars(53, 16, 60), skyline(71, 160, "f1", 0)], [ground(170, "f2"), water(182, 9), at(110, 178, 1.25, crane(2, false)), at(560, 178, 1.15, crane(2, false))],
    [ground(212, "f4"), p("chain", "M-10 40 250 108M650 40 390 108M-10 226 250 166M650 226 390 166"), p("rim wide", "M276 96V66c0-60 88-60 88 0v30"), r("ink", 246, 92, 148, 108, 10), r("rim", 246, 92, 148, 108, 10)],
    [c("lit m-breathe", 320, 136, 13), p("lit m-breathe", "M314 142h12l5 30h-22z"), c("halo m-breathe", 320, 146, 120), p("la", "M262 108h20M358 108h20M262 184h20M358 184h20")]],

  // Jaluzi isigi, lamba, yazilan rapor
  rapor: () => [[r("f1", 0, 0, 640, 240), blinds(420, 16, 170, 130), p("ln", "M420 146V16h170v130Z")], [r("f3", 0, 196, 640, 44), p("ln", "M0 196H640"), p("glow", "M150 92 40 220H330L196 84Z")],
    [p("t4", "M92 200h60M122 200V130l48-62"), p("ink", "M150 92c0-22 22-36 46-28l2 20z"), p("pap", "M236 214 262 60h148l20 154Z"), g("m-type", rows(280, 82, [60, 104, 98, 108, 86, 110, 96, 112, 70, 104], 11, "edge")), c("lit", 388, 186, 14), p("edge", "M381 186l5 5 9-11")],
    [p("ink", "M470 204l64-72 10 8-62 74-16 6z"), p("ln", "M534 132l10 8"), r("ink", 560, 168, 34, 32, 4), p("ln", "M594 174c14 0 14 18 0 18"), p("ln m-steam", "M570 162c-5-8 5-10 0-18M582 162c-5-8 5-10 0-18")]],

  // Sorgu odasi
  sorusturma: () => [[r("f1", 0, 0, 640, 240), r("f2", 430, 40, 160, 74), p("ln", "M430 114V40h160v74Z"), at(484, 114, 0.9, back("f3")), at(540, 114, 0.9, back("f3"))], [ground(206, "f2"), lamp(320, 56, 40)],
    [p("f4", "M200 158H440L470 176H170Z"), p("t4", "M192 176v60M448 176v60"), at(150, 226, 1.75, back("ink")), at(506, 226, 1.75, agent("ink").slice(1, 4))],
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
  defs.append(...DEFS.map(build));
  el.append(defs, build(r("haze", 0, 0, 640, 240)));
  (SCENES[key] || SCENES["ilk-gun"])().forEach((layer, i) => {
    const group = svg("g", { class: `layer l${i}` });
    group.append(...flat(layer).map(build));
    el.appendChild(group);
  });
  el.append(build(r("vignette", 0, 0, 640, 240)));
  if (!reduced() && setting("scenes") !== false) {
    el.classList.add("live");
    watcher?.observe(el);
  }
  return el;
}

// Harekat haritasi: gercek dunya haritasi (Natural Earth, kamu mali) uzerinde sefer.
//
// Veri: /static/data/world.json (tools/build-world-map.py uretir; Natural Earth izdusumu).
// Katmanlar:
//   svg.wm-geo     ulkeler, enlem-boylam agi, ussten disari rota yaylari (kaydirma/yakinlastirma
//                  sirasinda GPU donusumuyle tasinir, durunca viewBox'a islenip keskinlesir)
//   div.wm-marks   bolge isaretleri: sabit boyutlu dugmeler (kucuk ulkeler icin guvenilir hedef),
//                  sikisinca aralanir ve gercek noktaya ince bir cizgiyle baglanir
//   div.wm-pool    "Atfedilmemis": harita disinda bir panel; bir yer degil, atifsiz gruplar
//   div.wm-slot    ileride bolum/olay panelinin oturacagi yer (bos ise gorunmez)
// Siyasi bir harita degildir: Natural Earth'un varsayilan gorunumu kullanilir, sinir iddiasi eklenmez.
//
// theatreMap(data, { selected, onSelect, compact }) -> { el, select(key), celebrate(changes), slot, ready, cancel() }

import { h, svg } from "../ui/dom.js";
import { animate, loop, reduced, token, tokenMs } from "../ui/motion.js";
import * as fx from "../ui/fx.js";

// Natural Earth izdusumu: tools/build-world-map.py ile ayni sabitler.
const X_MAX = Math.PI * 0.8707;
const SCALE = 1000 / (2 * X_MAX);
function project(lon, lat) {
  const lam = (lon * Math.PI) / 180;
  const phi = (lat * Math.PI) / 180;
  const p2 = phi * phi, p4 = p2 * p2;
  const x = lam * (0.8707 - 0.131979 * p2 - 0.013791 * p4 + 0.003971 * p4 * p4 * p2 - 0.001529 * p4 * p4 * p4);
  const y = phi * (1.007226 + 0.015085 * p2 - 0.044475 * p4 * p2 + 0.028874 * p4 * p4 - 0.005916 * p4 * p4 * p2);
  return [(x + X_MAX) * SCALE, -y * SCALE];
}

let worldPromise = null;
/** Dunya verisi bir kez yuklenir; tum haritalar paylasir. */
export function loadWorld() {
  worldPromise ||= fetch("/static/data/world.json").then((r) => {
    if (!r.ok) throw new Error(`Harita verisi alınamadı (${r.status})`);
    return r.json();
  }).catch((e) => { worldPromise = null; throw e; });
  return worldPromise;
}

const STATUS_TEXT = { locked: "Kilitli", open: "Açık", cleared: "Temizlendi" };
export function regionStatusText(r) {
  if (r.kind === "start") return r.status === "cleared" ? "Üs · güvende" : "Üs";
  if (r.kind === "unattributed") return r.status === "locked" ? "Kapalı havuz" : r.status === "cleared" ? "Temizlendi" : "Açık havuz";
  return STATUS_TEXT[r.status] || r.status;
}
const SHORT = { ae: "BAE", tr: "Türkiye" };

export function theatreMap(data, { selected = null, onSelect = null, compact = false, highlight = null } = {}) {
  const regions = data.regions || [];
  const home = regions.find((r) => r.kind === "start");
  const pool = regions.find((r) => r.kind === "unattributed");
  const current = regions.find((r) => (r.missions || []).some((m) => m.key === data.current));
  const placed = regions.filter((r) => r.code);

  const geo = svg("svg", { class: "wm-geo", "aria-hidden": "true", preserveAspectRatio: "xMidYMid meet" });
  const marks = h("div.wm-marks");
  const slot = h("div.wm-slot", { hidden: true });
  const controls = compact ? null : h("div.wm-controls", {},
    h("button.wm-btn", { type: "button", "aria-label": "Yakınlaştır", title: "Yakınlaştır (+)", onclick: () => zoomBy(1.6) }, "+"),
    h("button.wm-btn", { type: "button", "aria-label": "Uzaklaştır", title: "Uzaklaştır (−)", onclick: () => zoomBy(1 / 1.6) }, "−"),
    h("button.wm-btn.wide", { type: "button", "aria-label": "Aktif cepheye sığdır", title: "Aktif cephe (0)", onclick: () => flyTo(theatreBounds()) }, "Cephe"),
    h("button.wm-btn.wide", { type: "button", "aria-label": "Tüm dünyayı göster", title: "Dünya (D)", onclick: () => flyTo(worldBounds) }, "Dünya"));
  const poolEl = pool ? h(`button.wm-pool.s-${pool.status}${current?.key === pool.key ? ".now" : ""}`, {
    type: "button", "data-key": pool.key,
    "aria-label": `${pool.name}: bir yer değil, hiçbir kaynağın bir ülkeye atfetmediği gruplar; ${regionStatusText(pool).toLocaleLowerCase("tr-TR")}, ${pool.won}/${pool.total} görev`,
    onclick: () => onSelect?.(pool.key),
  }, h("span.wm-pool-dots", { "aria-hidden": "true" }, Array.from({ length: 18 }, () => h("i"))),
  h("span.wm-pool-text", {}, h("b", {}, pool.name), compact ? null : h("small", {}, "harita dışı · atıfsız gruplar"),
    h("small.mono", {}, `${pool.won}/${pool.total}`))) : null;
  const el = h(`div.wm${compact ? ".wm-compact" : ""}`, {
    tabindex: compact ? null : "0", role: "region",
    "aria-label": compact ? "Sefer haritası (küçük)" : "Sefer haritası. Sürükleyerek kaydır, tekerlek ya da iki parmakla yakınlaştır; klavyede oklar kaydırır, artı ve eksi yakınlaştırır, 0 aktif cepheye döner.",
  }, h("div.wm-stage", {}, geo), marks, poolEl, slot, controls,
  compact ? null : h("span.wm-hint", { "aria-hidden": "true" }, "İki parmakla kaydır · kıstırarak yakınlaştır"),
  h("div.wm-loading", { "aria-hidden": "true" }, h("div.busy-line")));

  // ---- kamera: dunya birimlerinde merkez + piksel/birim
  let W = 0, H = 0;
  let cam = { x: 500, y: -40, k: 1 };
  let committed = { ...cam };
  let worldBounds = [0, -255, 1000, 180];
  let ready = false;
  let dirty = false;
  let commitTimer = 0;
  let tween = 0;
  const loops = [];
  const nodes = {};          // bolge anahtari -> isaret dugmesi
  const paths = {};          // ulke kodu -> path
  const markList = [];       // { key, x, y, el, leader }
  let minK = 0.3, maxK = 14;

  const clampCam = () => {
    cam.k = Math.min(maxK, Math.max(minK, cam.k));
    const [x0, y0, x1, y1] = worldBounds;
    const halfW = W / 2 / cam.k, halfH = H / 2 / cam.k;
    cam.x = (x1 - x0) / 2 <= halfW ? (x0 + x1) / 2 : Math.min(x1 - halfW, Math.max(x0 + halfW, cam.x));
    cam.y = (y1 - y0) / 2 <= halfH ? (y0 + y1) / 2 : Math.min(y1 - halfH, Math.max(y0 + halfH, cam.y));
  };
  const toScreen = (x, y) => [(x - cam.x) * cam.k + W / 2, (y - cam.y) * cam.k + H / 2];

  function schedule() {
    if (dirty) return;
    dirty = true;
    requestAnimationFrame(draw);
  }

  function draw() {
    dirty = false;
    if (!ready || !W) return;
    // Hareket sirasinda: islenmis goruntu GPU'da olceklenir (yeniden cizim yok).
    const s = cam.k / committed.k;
    const tx = (committed.x - cam.x) * cam.k;
    const ty = (committed.y - cam.y) * cam.k;
    geo.style.transform = s === 1 && !tx && !ty ? "" : `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${s.toFixed(4)})`;
    placeMarks();
    clearTimeout(commitTimer);
    commitTimer = setTimeout(commit, 140);
  }

  /** Durunca: kamera viewBox'a islenir, donusum sifirlanir (keskin cizim). */
  function commit() {
    if (!ready || tween) return;
    committed = { ...cam };
    const w = W / cam.k, hgt = H / cam.k;
    geo.setAttribute("viewBox", `${(cam.x - w / 2).toFixed(2)} ${(cam.y - hgt / 2).toFixed(2)} ${w.toFixed(2)} ${hgt.toFixed(2)}`);
    geo.style.transform = "";
    el.style.setProperty("--wm-k", cam.k.toFixed(3));
  }

  /** Isaretler: gercek noktada, sikisinca birbirinden itilir (ekran uzayinda, 6 tur). */
  function placeMarks() {
    const R = compact ? 15 : 21;
    const pts = markList.map((m) => { const [sx, sy] = toScreen(m.x, m.y); return { m, ax: sx, ay: sy, x: sx, y: sy }; });
    for (let it = 0; it < 6; it++) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const a = pts[i], b = pts[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          if (d >= R * 1.6) continue;
          if (d < 0.01) { dx = 1; dy = 0; d = 1; }
          const push = (R * 1.6 - d) / 2;
          a.x -= (dx / d) * push; a.y -= (dy / d) * push;
          b.x += (dx / d) * push; b.y += (dy / d) * push;
        }
      }
    }
    for (const p of pts) {
      const off = p.x < -40 || p.y < -40 || p.x > W + 40 || p.y > H + 40;
      p.m.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
      p.m.el.classList.toggle("off", off);
      p.m.el.classList.toggle("flip", p.x > W - 130);
      const lx = p.ax - p.x, ly = p.ay - p.y;
      const len = Math.hypot(lx, ly);
      if (len > 3) {
        p.m.leader.style.transform = `rotate(${Math.atan2(ly, lx).toFixed(3)}rad) scaleX(${len.toFixed(1)})`;
        p.m.leader.style.opacity = "1";
      } else p.m.leader.style.opacity = "0";
    }
  }

  // ---- kamera hareketleri
  function boundsOf(keys) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const key of keys) {
      const r = regions.find((x) => x.key === key);
      const c = r?.code && countryFor(r.code);
      if (!c) continue;
      const [bx0, by0, bx1, by1] = c.b;
      // Buyuk ulkelerde (Rusya, Cin) butun ulke degil, isaretin cevresi.
      const big = bx1 - bx0 > 90;
      const [cx, cy] = c.c;
      x0 = Math.min(x0, big ? cx - 30 : bx0); y0 = Math.min(y0, big ? cy - 20 : by0);
      x1 = Math.max(x1, big ? cx + 30 : bx1); y1 = Math.max(y1, big ? cy + 20 : by1);
    }
    return Number.isFinite(x0) ? [x0, y0, x1, y1] : worldBounds;
  }
  function theatreBounds() {
    if (lit?.size) return boundsOf([home?.key, ...lit].filter(Boolean));
    const keys = [home?.key, current?.key, selectedKey,
      ...regions.filter((r) => r.code && r.status !== "locked").map((r) => r.key)].filter(Boolean);
    return boundsOf([...new Set(keys)]);
  }
  function camFor([x0, y0, x1, y1], pad = compact || W < 600 ? 24 : 56) {
    // En az bir "cephe" genisligi: yakin iki ulkede bile cevre gorunsun (yaklasik 60 x 30 derece).
    const minW = 170, minH = 90;
    if (x1 - x0 < minW) { const c = (x0 + x1) / 2; x0 = c - minW / 2; x1 = c + minW / 2; }
    if (y1 - y0 < minH) { const c = (y0 + y1) / 2; y0 = c - minH / 2; y1 = c + minH / 2; }
    const k = Math.min((W - pad * 2) / Math.max(1, x1 - x0), (H - pad * 2) / Math.max(1, y1 - y0));
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min(maxK, Math.max(minK, k)) };
  }
  function flyTo(bounds, { instant = false } = {}) {
    const target = camFor(bounds);
    cancelAnimationFrame(tween);
    tween = 0;
    if (instant || reduced() || !ready) {
      cam = target; clampCam(); schedule(); return;
    }
    const from = { ...cam };
    const d = tokenMs("--t-choreo", 480) * 1.4;
    const t0 = performance.now();
    // Yakinlasma logaritmik: uzaklasip yaklasirken hiz esit hissedilir.
    const step = (now) => {
      const t = Math.min(1, (now - t0) / d);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      cam = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e,
        k: Math.exp(Math.log(from.k) + (Math.log(target.k) - Math.log(from.k)) * e) };
      clampCam();
      schedule();
      if (t < 1) tween = requestAnimationFrame(step);
      else { tween = 0; commit(); }
    };
    tween = requestAnimationFrame(step);
  }
  function zoomBy(f, sx = W / 2, sy = H / 2) {
    const wx = cam.x + (sx - W / 2) / cam.k, wy = cam.y + (sy - H / 2) / cam.k;
    cam.k *= f;
    clampCam();
    cam.x = wx - (sx - W / 2) / cam.k;
    cam.y = wy - (sy - H / 2) / cam.k;
    clampCam();
    schedule();
  }

  // ---- etkilesim (kucuk haritada yok: sayfa kaydirmasini tutmasin)
  const pointers = new Map();
  let gesture = null;
  let moved = 0;
  if (!compact) {
    el.addEventListener("wheel", (e) => {
      if (!ready) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".wm-mark, .wm-pool, .wm-controls, .wm-slot") || e.button > 0) return;
      cancelAnimationFrame(tween); tween = 0;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" });
      // Dokunmatikte tek parmak sayfayi kaydirir (#30, touch-action: pan-y); harita iki parmakla tasinir.
      // Yakalama ilk kaymada baslar: basista yakalansa tiklama ulkeye ulasmaz.
      moved = 0;
      gesture = null;
    });
    el.addEventListener("pointermove", (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const prev = { ...p };
      p.x = e.clientX; p.y = e.clientY;
      if (pointers.size === 1) {
        if (p.touch) return;
        moved += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
        if (moved <= 6) return;
        if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
        cam.x -= (p.x - prev.x) / cam.k;
        cam.y -= (p.y - prev.y) / cam.k;
        clampCam();
        schedule();
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const r = el.getBoundingClientRect();
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        // Iki parmak: kistirma yakinlastirir, birlikte kaydirma haritayi tasir.
        if (gesture?.dist) {
          cam.x -= (mx - gesture.mx) / cam.k;
          cam.y -= (my - gesture.my) / cam.k;
          zoomBy(dist / gesture.dist, mx, my);
        }
        gesture = { dist, mx, my };
        moved += 10;
      }
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) gesture = null;
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("keydown", (e) => {
      if (e.target !== el) return;
      const pan = 80 / cam.k;
      const keys = { ArrowLeft: [-pan, 0], ArrowRight: [pan, 0], ArrowUp: [0, -pan], ArrowDown: [0, pan] };
      if (keys[e.key]) { cam.x += keys[e.key][0]; cam.y += keys[e.key][1]; clampCam(); schedule(); }
      else if (e.key === "+" || e.key === "=") zoomBy(1.4);
      else if (e.key === "-" || e.key === "_") zoomBy(1 / 1.4);
      else if (e.key === "0") flyTo(theatreBounds());
      else if (e.key === "d" || e.key === "D") flyTo(worldBounds);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
  }
  geo.addEventListener("click", (e) => {
    if (moved > 6) return;
    const p = e.target.closest?.("path[data-region]");
    if (p) onSelect?.(p.dataset.region);
  });

  // ---- cizim
  let countryIndex = null;
  const countryFor = (a2) => countryIndex?.get(a2);

  function build(world) {
    countryIndex = new Map(world.countries.map((c) => [c.a2, c]));
    const [vx, vy, vw, vh] = world.viewBox;
    worldBounds = [vx, vy, vx + vw, vy + vh];
    const byCode = new Map(placed.map((r) => [r.code, r]));
    // enlem-boylam agi: 30 derecede bir, ayni izdusumle
    let grid = "";
    for (let lon = -180; lon <= 180; lon += 30) {
      for (let lat = -60; lat <= 84; lat += 4) { const [x, y] = project(lon, lat); grid += `${lat === -60 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`; }
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      for (let lon = -180; lon <= 180; lon += 6) { const [x, y] = project(lon, lat); grid += `${lon === -180 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`; }
    }
    const land = svg("g", { class: "wm-land" });
    for (const c of world.countries) {
      const r = byCode.get(c.a2);
      const cls = r ? `wm-c wm-r s-${r.status}${r.kind === "start" ? " home" : ""}${r.key === current?.key ? " now" : ""}` : "wm-c";
      const p = svg("path", { class: cls, d: c.d, "data-a2": c.a2, "data-region": r?.key || null });
      paths[c.a2] = p;
      land.appendChild(p);
    }
    // rotalar: ussten her bolgeye disari dogru yay (yukari bukulen, buyuk daire hissi)
    const routes = svg("g", { class: "wm-routes" });
    const hc = home?.code && countryFor(home.code);
    if (hc) {
      const [hx, hy] = hc.c;
      for (const r of placed) {
        if (r === home) continue;
        const c = countryFor(r.code);
        if (!c) continue;
        const [x, y] = c.c;
        const dx = x - hx, dy = y - hy;
        const len = Math.hypot(dx, dy);
        const bend = Math.min(0.35, 18 / Math.max(len, 1) + 0.12);
        const qx = (hx + x) / 2 + dy * bend * (dx >= 0 ? 1 : -1) * 0.6;
        const qy = (hy + y) / 2 - Math.abs(dx) * bend * 0.5 - len * 0.05;
        const state = r.status === "cleared" ? "done" : r.key === current?.key ? "frontier" : r.status === "open" ? "open" : "ahead";
        const arc = svg("path", { class: `wm-arc ${state}`, d: `M${hx} ${hy}Q${qx.toFixed(1)} ${qy.toFixed(1)} ${x} ${y}` });
        routes.appendChild(arc);
        if (state === "frontier") {
          // Akan iz: ekran pikselinde kesikli cizgi (non-scaling-stroke ile pathLength birlikte guvenilmez).
          const flow = svg("path", { class: "wm-arc-flow", d: arc.getAttribute("d") });
          routes.appendChild(flow);
          loops.push(loop(flow, [{ strokeDashoffset: 0 }, { strokeDashoffset: -24 }], { duration: 900 }));
        }
      }
    }
    geo.setAttribute("viewBox", world.viewBox.join(" "));
    geo.append(svg("path", { class: "wm-grid", d: grid }), land, routes);

    // isaretler
    for (const r of placed) {
      const c = countryFor(r.code);
      if (!c) continue;
      const pct = r.total ? Math.round((r.won / r.total) * 100) : 0;
      const leader = h("i.wm-leader", { "aria-hidden": "true" });
      const btn = h(`button.wm-mark.s-${r.status}${r.kind === "start" ? ".home" : ""}${r.key === current?.key ? ".now" : ""}`, {
        type: "button", "data-key": r.key, style: { "--p": `${pct}` },
        "aria-label": `${r.kind === "start" ? `${r.name} · üs` : r.name}: ${regionStatusText(r).toLocaleLowerCase("tr-TR")}, ${r.won}/${r.total} görev${r.key === current?.key ? ", sıradaki hedef burada" : ""}`,
        onclick: () => onSelect?.(r.key),
      }, leader,
      h("span.wm-pin", { "aria-hidden": "true" }, h("span.wm-ring"), h("span.wm-code", {}, r.code)),
      compact ? null : h("span.wm-label", { "aria-hidden": "true" }, SHORT[r.key] || r.name,
        r.key === current?.key ? h("em", {}, "Sıradaki") : null));
      marks.appendChild(btn);
      nodes[r.key] = btn;
      markList.push({ key: r.key, x: c.c[0], y: c.c[1], el: btn, leader });
      if (r.key === current?.key) {
        loops.push(loop(btn.querySelector(".wm-ring"), [{ transform: "scale(1)", opacity: 0.7 }, { transform: "scale(2.1)", opacity: 0 }],
          { duration: 2400, easing: token("--e-decel") }));
      }
    }
    ready = true;
    el.classList.add("ready");
    applyHighlight();
    select(selectedKey);
  }

  // ---- boyut
  const ro = new ResizeObserver(() => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const first = !W;
    W = r.width; H = r.height;
    el.classList.toggle("narrow", W < 600);
    minK = Math.min(W / (worldBounds[2] - worldBounds[0]), H / (worldBounds[3] - worldBounds[1])) * 0.95;
    if (first && ready) { cam = camFor(theatreBounds()); clampCam(); committed = { ...cam }; commit(); intro(); }
    clampCam();
    schedule();
  });
  ro.observe(el);

  const readyPromise = loadWorld().then((world) => {
    if (!el.isConnected && !W) { /* henuz eklenmedi; olcum gelince cizilir */ }
    build(world);
    el.querySelector(".wm-loading")?.remove();
    if (W) { cam = camFor(theatreBounds()); clampCam(); committed = { ...cam }; commit(); schedule(); intro(); }
  }).catch((e) => {
    el.querySelector(".wm-loading")?.replaceChildren(h("p.small.faint", {}, e.message));
  });

  // ---- giris: ulkeler belirir, rotalar ussten disari cizilir, isaretler yerine oturur
  let introduced = false;
  function intro() {
    if (introduced || reduced()) return;
    introduced = true;
    const d = tokenMs("--t-view", 320);
    animate(geo.querySelector(".wm-land"), [{ opacity: 0 }, { opacity: 1 }], { duration: d * 2 });
    [...geo.querySelectorAll(".wm-arc")].forEach((a, i) => animate(a, [{ opacity: 0 }, { opacity: getComputedStyle(a).opacity }],
      { duration: d * 1.6, delay: 200 + i * 45, easing: token("--e-decel"), fill: "backwards" }));
    markList.forEach((m, i) => animate(m.el.querySelector(".wm-pin"), [{ opacity: 0, transform: "scale(.3)" }, { opacity: 1, transform: "none" }],
      { duration: d, delay: 260 + i * 40, easing: token("--e-overshoot"), fill: "backwards" }));
  }

  // ---- bolum vurgusu: bolumun bolgeleri yanar, digerleri geri cekilir
  let lit = highlight ? new Set(highlight) : null;
  function applyHighlight() {
    el.classList.toggle("lit", !!lit);
    for (const [k, n] of Object.entries(nodes)) n.classList.toggle("inch", !!lit?.has(k));
    for (const p of Object.values(paths)) {
      const k = p.dataset.region;
      p.classList.toggle("inch", !!(k && lit?.has(k)));
    }
  }
  function highlightKeys(keys, { fly = true } = {}) {
    lit = keys ? new Set(keys) : null;
    if (!ready) return;
    applyHighlight();
    if (fly && keys?.length) flyTo(boundsOf([home?.key, ...keys].filter((k) => k && regions.find((r) => r.key === k)?.code)));
  }

  // ---- secim
  let selectedKey = selected;
  function select(key) {
    selectedKey = key;
    for (const [k, n] of Object.entries(nodes)) {
      n.classList.toggle("sel", k === key);
      if (k === key) n.setAttribute("aria-current", "true"); else n.removeAttribute("aria-current");
    }
    poolEl?.classList.toggle("sel", pool?.key === key);
    if (poolEl) { if (pool?.key === key) poolEl.setAttribute("aria-current", "true"); else poolEl.removeAttribute("aria-current"); }
    for (const p of Object.values(paths)) p.classList.toggle("sel", !!key && p.dataset.region === key);
    // Secilen bolge ekran disindaysa kamera ona kayar.
    const r = regions.find((x) => x.key === key);
    const c = r?.code && countryFor(r.code);
    if (c && W && ready) {
      const [sx, sy] = toScreen(c.c[0], c.c[1]);
      if (sx < 40 || sy < 40 || sx > W - 40 || sy > H - 40) flyTo(boundsOf([home?.key, key].filter(Boolean)));
    }
  }

  /** Donuste degisenleri oynat: yeni temizlenen ulke ele gecer, ilerleyen bolge halkasi parlar. */
  function celebrate({ cleared = [], advanced = [] } = {}) {
    const handles = [];
    readyPromise.then(() => {
      cleared.forEach((key, i) => {
        const r = regions.find((x) => x.key === key);
        const p = r?.code && paths[r.code];
        if (!p) return;
        setTimeout(() => {
          if (!el.isConnected) return;
          if (i === 0) flyTo(boundsOf([home?.key, key].filter(Boolean)));
          handles.push(fx.territory(p, { kind: "dost", sound: i === 0 }));
        }, 700 + i * 380);
      });
      advanced.filter((k) => !cleared.includes(k)).forEach((key) => {
        const ring = nodes[key]?.querySelector(".wm-pin");
        if (ring) handles.push(fx.attention(ring, { kind: "onay", times: 1 }));
      });
    });
    return handles;
  }

  function cancel() {
    ro.disconnect();
    cancelAnimationFrame(tween);
    clearTimeout(commitTimer);
    loops.forEach((a) => a?.cancel());
  }

  return { el, select, celebrate, slot, ready: readyPromise, cancel, highlight: highlightKeys, flyTo: () => flyTo(theatreBounds()) };
}

// Harekat haritasi: Turkiye ussunu merkeze alan sematik bir menzil ekrani (SVG).
//
// Yerlesim: her bolgenin dugumu, Ankara'dan o ulkenin baskentine olan GERCEK YONDE,
// uzakligin karekokuyle sikistirilmis mesafede durur (menzil halkalari km etiketli).
// Sikisan dugumler (Iran-Pakistan-Hindistan, Cin-Kore'ler) elle birkac birim aralandi.
// Sinir cizilmez, kita cizilmez: bu bir siyasi harita degil, atif haritasidir.
// "Atfedilmemis" bir yer degildir: haritanin kosesinde ayri bir havuz olarak durur.
//
// theatreMap(data, { selected, onSelect, compact }) -> { el, select(key), celebrate(changes) }
// Veri: GET /api/campaign (web/routes/campaign.py).

import { svg } from "../ui/dom.js";
import { animate, reduced, token, tokenMs } from "../ui/motion.js";
import * as fx from "../ui/fx.js";

// [x, y] birim, us (0,0). Yon: python ile Ankara'dan baskente kerteriz; r = 210 * sqrt(km / 11000).
const POS = {
  tr: [0, 0], lb: [10, 54], ru: [14, -86], ae: [86, 60], ir: [74, 8], pk: [124, -16], in: [140, 32],
  vn: [186, 2], cn: [138, -72], kp: [172, -106], kr: [204, -72], ng: [-92, 96], br: [-196, 62],
};
// Ad etiketi yerlesimi: varsayilan dugumun alti; sikisik yerlerde yan ya da ust.
const LABEL = { tr: [-26, 3, "end"], cn: [-25, 3, "end"], ir: [-25, 3, "end"], kp: [0, -27, "middle"], pk: [0, -27, "middle"] };
const SHORT = { ae: "BAE", tr: "Türkiye · Üs" };
const POOL = [-236, -140];     // atfedilmemis havuzun sol ust kosesi
// [km, yaricap, etiketin kerterizi]: etiketler bos kalan kuzeybati ve guneybatiya dizilir.
const RINGS = [[1000, 63, 300], [3000, 110, 300], [6000, 155, 318], [10000, 200, 235]];
const HEX = (r) => Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 3) * i + Math.PI / 6;
  return `${i ? "L" : "M"}${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`;
}).join("") + "Z";
const STATUS = { locked: "kilitli", open: "açık", cleared: "temizlendi" };

/** Iki dugum arasinda hafif kavisli rota (saat yonunde bukulur). */
function arc([x1, y1], [x2, y2]) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const dx = x2 - x1, dy = y2 - y1;
  const bend = 0.16;
  return `M${x1},${y1} Q${(mx - dy * bend).toFixed(1)},${(my + dx * bend).toFixed(1)} ${x2},${y2}`;
}

export function regionStatusText(r) {
  if (r.kind === "start") return r.status === "cleared" ? "Üs · güvende" : "Üs";
  if (r.kind === "unattributed") return r.status === "locked" ? "Kapalı havuz" : r.status === "cleared" ? "Temizlendi" : "Açık havuz";
  return { locked: "Kilitli", open: "Açık", cleared: "Temizlendi" }[r.status] || r.status;
}

export function theatreMap(data, { selected = null, onSelect = null, compact = false } = {}) {
  const regions = data.regions || [];
  const main = regions.filter((r) => r.track === "main").sort((a, b) => a.order - b.order);
  const pool = regions.find((r) => r.kind === "unattributed");
  const currentRegion = regions.find((r) => (r.missions || []).some((m) => m.key === data.current));
  const nodes = {};

  const root = svg("svg", { class: `tm${compact ? " tm-compact" : ""}`, viewBox: "-250 -150 500 290",
    role: "group", "aria-label": "Sefer haritası: Türkiye üssünden yön ve uzaklığa göre bölgeler" });
  const defs = svg("defs", {}, svg("radialGradient", { id: "tm-glow" },
    svg("stop", { offset: "0", "stop-color": "var(--dost)", "stop-opacity": ".22" }),
    svg("stop", { offset: "1", "stop-color": "var(--dost)", "stop-opacity": "0" })));

  // ---- menzil halkalari, kerteriz cizgileri, kuzey
  const grid = svg("g", { class: "tm-grid", "aria-hidden": "true" },
    svg("circle", { class: "tm-glow", r: 90, fill: "url(#tm-glow)" }));
  for (let b = 0; b < 360; b += 30) {
    const a = (b * Math.PI) / 180;
    grid.appendChild(svg("line", { class: "tm-bearing", x1: 0, y1: 0, x2: (230 * Math.sin(a)).toFixed(1), y2: (-230 * Math.cos(a)).toFixed(1) }));
  }
  for (const [km, r, at] of RINGS) {
    grid.appendChild(svg("circle", { class: "tm-ring", r }));
    if (!compact) {
      const a = (at * Math.PI) / 180;
      grid.appendChild(svg("text", { class: "tm-ring-label mono", x: (r * Math.sin(a) + 3).toFixed(1), y: (-r * Math.cos(a) - 3).toFixed(1) },
        `${km.toLocaleString("tr-TR")} km`));
    }
  }
  grid.appendChild(svg("text", { class: "tm-north", x: 0, y: -134, "text-anchor": "middle" }, "K"));
  grid.appendChild(svg("path", { class: "tm-north-tick", d: "M0,-130V-122" }));

  // ---- rota (ana hat) ve yan cephe baglantisi
  const route = svg("g", { class: "tm-route", "aria-hidden": "true" });
  const segments = [];
  for (let i = 1; i < main.length; i++) {
    const from = POS[main[i - 1].key], to = POS[main[i].key];
    if (!from || !to) continue;
    const reached = main[i].status !== "locked";
    const frontier = reached && main[i].status === "open";
    const seg = svg("path", { class: `tm-seg${reached ? " reached" : ""}${frontier ? " frontier" : ""}`, d: arc(from, to), pathLength: 1 });
    segments.push(seg);
    route.appendChild(seg);
  }
  if (pool) {
    const [px, py] = POOL;
    route.appendChild(svg("path", { class: `tm-seg side${pool.status !== "locked" ? " reached" : ""}`,
      d: `M0,0 Q${px / 2 + 40},${py / 2 - 10} ${px + 110},${py + 26}`, pathLength: 1 }));
  }

  // ---- dugumler
  const layer = svg("g", { class: "tm-nodes" });
  const nodeFor = (r) => {
    const pos = POS[r.key];
    if (!pos) return null;
    const pct = r.total ? r.won / r.total : 0;
    const name = r.kind === "start" ? `${r.name} · üs` : r.name;
    const a = svg("a", {
      class: `tm-node s-${r.status}${r.kind === "start" ? " home" : ""}`, href: `#/sefer/${r.key}`, "data-key": r.key,
      transform: `translate(${pos[0]} ${pos[1]})`,
      "aria-label": `${name}: ${regionStatusText(r).toLocaleLowerCase("tr-TR")}, ${r.won}/${r.total} görev${r.key === currentRegion?.key ? ", sıradaki görev burada" : ""}`,
    },
    svg("circle", { class: "tm-hit", r: 26 }),
    svg("circle", { class: "tm-track", r: 19 }),
    svg("circle", { class: "tm-arc", r: 19, pathLength: 100, "stroke-dasharray": `${(pct * 100).toFixed(1)} 100`, transform: "rotate(-90)" }),
    svg("path", { class: "tm-hex", d: HEX(14) }),
    svg("text", { class: "tm-code", y: 3.6, "text-anchor": "middle" }, r.code || r.key.toUpperCase()),
    compact ? null : svg("text", { class: "tm-name", x: (LABEL[r.key] || [0])[0], y: (LABEL[r.key] || [0, 33])[1],
      "text-anchor": (LABEL[r.key] || [0, 0, "middle"])[2] }, SHORT[r.key] || r.name),
    r.status === "locked" ? svg("path", { class: "tm-lock", d: "M9,-17h7v6h-7zM10.5,-17v-2.2a2,2 0 0 1 4,0v2.2" }) : null,
    r.status === "cleared" ? svg("path", { class: "tm-check", d: "M8.5,-15.5l2.6,2.6l5,-5.2" }) : null);
    nodes[r.key] = a;
    return a;
  };
  for (const r of main) { const n = nodeFor(r); if (n) layer.appendChild(n); }

  // Atfedilmemis: yer degil, havuz. 81 grup -> 27 nokta (her nokta ~3 grup).
  if (pool) {
    const [px, py] = POOL;
    const dots = [];
    const shown = Math.min(27, Math.ceil((pool.total || 27) / 3));
    for (let i = 0; i < shown; i++) dots.push(svg("circle", { class: "tm-pool-dot", cx: px + 12 + (i % 9) * 7, cy: py + 30 + Math.floor(i / 9) * 7, r: 1.8 }));
    const a = svg("a", { class: `tm-node tm-pool s-${pool.status}`, href: `#/sefer/${pool.key}`, "data-key": pool.key,
      "aria-label": `${pool.name}: bir yer değil, hiçbir kaynağın bir ülkeye atfetmediği gruplar; ${regionStatusText(pool).toLocaleLowerCase("tr-TR")}, ${pool.won}/${pool.total} görev` },
    svg("rect", { class: "tm-pool-box tm-hex", x: px, y: py, width: 110, height: 56, rx: 4 }),
    svg("text", { class: "tm-pool-title", x: px + 8, y: py + 13 }, pool.name),
    compact ? null : svg("text", { class: "tm-pool-sub", x: px + 8, y: py + 22 }, "yer değil · atıfsız gruplar"),
    ...dots);
    nodes[pool.key] = a;
    layer.appendChild(a);
  }

  // ---- siradaki hedef isaretcisi
  let marker = null;
  if (currentRegion && POS[currentRegion.key] && currentRegion.kind !== "unattributed") {
    const [x, y] = POS[currentRegion.key];
    const c = 25, l = 7;
    marker = svg("g", { class: "tm-next", transform: `translate(${x} ${y})`, "aria-hidden": "true" },
      svg("path", { class: "tm-next-br", d: `M${-c},${-c + l}V${-c}H${-c + l}M${c - l},${-c}H${c}V${-c + l}M${c},${c - l}V${c}H${c - l}M${-c + l},${c}H${-c}V${c - l}` }),
      svg("circle", { class: "tm-next-ping", r: 22 }),
      compact ? null : svg("text", { class: "tm-next-label", y: -30, "text-anchor": "middle" }, "Sıradaki"));
  } else if (currentRegion && pool && currentRegion.key === pool.key) {
    nodes[pool.key]?.classList.add("tm-has-next");
  }

  root.append(defs, grid, route, layer, marker);

  // ---- secim ve tiklama
  const select = (key) => {
    for (const [k, n] of Object.entries(nodes)) {
      n.classList.toggle("sel", k === key);
      if (k === key) n.setAttribute("aria-current", "true"); else n.removeAttribute("aria-current");
    }
  };
  if (selected) select(selected);
  root.addEventListener("click", (e) => {
    const a = e.target.closest?.("a.tm-node");
    if (!a || !onSelect) return;
    e.preventDefault();
    onSelect(a.dataset.key);
  });

  // ---- giris: halkalar, rota ve dugumler kisa bir sirayla belirir (yalniz opaklik/olcek/cizgi)
  const intro = () => {
    if (reduced()) return;
    const d = tokenMs("--t-view", 320);
    animate(grid, [{ opacity: 0 }, { opacity: 1 }], { duration: d });
    const reachedSegs = segments.filter((s) => s.classList.contains("reached"));
    reachedSegs.forEach((s, i) => animate(s, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
      { duration: d, delay: 120 + i * 70, easing: token("--e-inout"), fill: "backwards" }));
    Object.values(nodes).forEach((n, i) => animate(n.querySelector(".tm-hex"), [{ opacity: 0, transform: "scale(.4)" }, { opacity: 1, transform: "none" }],
      { duration: d, delay: 60 + i * 28, easing: token("--e-decel"), fill: "backwards" }));
    if (marker) {
      animate(marker.querySelector(".tm-next-br"), [{ opacity: 0, transform: "scale(1.5)" }, { opacity: 1, transform: "none" }],
        { duration: tokenMs("--t-choreo", 480), delay: 380, easing: token("--e-decel"), fill: "backwards" });
      animate(marker.querySelector(".tm-next-ping"), [{ opacity: 0.8, transform: "scale(.7)" }, { opacity: 0, transform: "scale(1.6)" }],
        { duration: tokenMs("--t-ping", 560) * 1.4, delay: 640, easing: token("--e-decel"), fill: "both" });
    }
  };
  requestAnimationFrame(intro);

  /** Donuste degisenleri oynat: yeni temizlenen bolge ele gecer, ilerleyen bolge kisa bir halka atar. */
  const celebrate = ({ cleared = [], advanced = [] } = {}) => {
    const handles = [];
    cleared.forEach((key, i) => {
      const hex = nodes[key]?.querySelector(".tm-hex");
      if (hex) setTimeout(() => handles.push(fx.territory(hex, { kind: "dost", sound: i === 0 })), 520 + i * 300);
    });
    advanced.filter((k) => !cleared.includes(k)).forEach((key) => {
      const ring = nodes[key]?.querySelector(".tm-arc");
      if (ring && !reduced()) animate(ring, [{ opacity: 0.2 }, { opacity: 1 }], { duration: tokenMs("--t-reveal", 640), delay: 520 });
    });
    return handles;
  };

  // Dar ekranda harita yana kayar: once siradaki hedef ortalanir.
  const focus = POS[currentRegion?.key] || [0, 0];
  return { el: root, select, celebrate, nodes, center: (focus[0] + 250) / 500 };
}

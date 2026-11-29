// Pusula: 10 kollu beceri radari.
// - Halkalar gercek bant esiklerinde (40/55/70/85): halkayi gecmek bant degistirmek demektir.
// - Onceki anlik goruntu kesikli hayalet cokgen; yeni cokgen ondan yayla acilir.
// - Guvenilmeyen kose bos daire + belirsizlik biyigi; veri yoksa kesikli koprü.

import { svg, h } from "../ui/dom.js";
import { reduced } from "../ui/motion.js";
import { showTip, hideTip } from "../ui/overlays.js";
import { num, estimative, bandOf, signed } from "../core/format.js";

const ORDER = ["opening", "tactics_offense", "tactics_defense", "attack", "defense",
  "positional", "conversion", "endgame", "initiative", "time"];
const RINGS = [[40, "kritik"], [55, "zayıf"], [70, "ortalama"], [85, "iyi"]];

export function radar(container, metrics, { size = 320, ghost = null, onSelect = null, compact = false } = {}) {
  const keys = ORDER.filter((k) => metrics[k]);
  const n = keys.length;
  const c = size / 2;
  const R = size / 2 - (compact ? 46 : 62);
  const angle = (i) => -Math.PI / 2 + (i / n) * Math.PI * 2;
  const point = (i, v) => [c + Math.cos(angle(i)) * R * (v / 100), c + Math.sin(angle(i)) * R * (v / 100)];
  const root = svg("svg", { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: "radar",
    role: "group", tabindex: "0", "aria-label": "Beceri pusulası" });

  root.appendChild(svg("circle", { cx: c, cy: c, r: R, fill: "var(--onay)", opacity: 0.05 }));
  root.appendChild(svg("circle", { cx: c, cy: c, r: R * 0.85, fill: "var(--bg-1)" }));
  for (const [v, label] of RINGS) {
    root.appendChild(svg("circle", { cx: c, cy: c, r: R * v / 100, fill: "none", stroke: "var(--line-2)", "stroke-width": 1 }));
    if (!compact && (v === 40 || v === 85)) {
      root.appendChild(svg("text", { x: c + 3, y: c - R * v / 100 - 2, "font-size": 9, fill: "var(--ink-4)",
        "font-family": "IBM Plex Sans Condensed", "letter-spacing": ".06em" }, label.toLocaleUpperCase("tr-TR")));
    }
  }
  root.appendChild(svg("circle", { cx: c, cy: c, r: R, fill: "none", stroke: "var(--line-3)", "stroke-width": 1 }));
  keys.forEach((key, i) => {
    const [x, y] = point(i, 100);
    root.appendChild(svg("line", { x1: c, y1: c, x2: x, y2: y, stroke: "var(--line-1)", "stroke-width": 1 }));
    const [lx, ly] = point(i, compact ? 114 : 116);
    const anchor = Math.abs(lx - c) < 8 ? "middle" : lx > c ? "start" : "end";
    root.appendChild(svg("text", { x: lx, y: ly + 3, "text-anchor": anchor, "font-size": compact ? 9.5 : 11,
      fill: "var(--ink-2)", "font-family": "IBM Plex Sans Condensed", "font-weight": 500 }, metrics[key].short));
  });

  const value = (k) => metrics[k]?.score;
  const polyPoints = (getter) => keys.map((k, i) => point(i, getter(k) ?? 0).join(",")).join(" ");

  if (ghost) {
    root.appendChild(svg("polygon", { points: polyPoints((k) => ghost[k] ?? value(k) ?? 0), fill: "none",
      stroke: "var(--ink-3)", "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0.8 }));
  }
  const poly = svg("polygon", { points: polyPoints(value), fill: "var(--accent)", "fill-opacity": 0.14,
    stroke: "var(--accent)", "stroke-width": 1.5, "stroke-linejoin": "round" });
  root.appendChild(poly);

  const dots = [];
  keys.forEach((key, i) => {
    const m = metrics[key];
    if (m.score === null || m.score === undefined) return;
    const [x, y] = point(i, m.score);
    if (!m.reliable && !compact) {
      const whisker = (1 - (m.confidence ?? 0)) * 18;
      const [ax, ay] = point(i, Math.max(0, m.score - whisker));
      const [bx, by] = point(i, Math.min(100, m.score + whisker));
      root.appendChild(svg("line", { x1: ax, y1: ay, x2: bx, y2: by, stroke: "var(--accent)", "stroke-width": 1, opacity: 0.6 }));
    }
    const dot = svg("circle", { cx: x, cy: y, r: compact ? 3 : 4, fill: m.reliable ? "var(--accent)" : "var(--bg-1)",
      stroke: "var(--accent)", "stroke-width": 1.5 });
    root.appendChild(dot);
    dots.push({ dot, i, key });
  });

  // Isabet alanlari: her kol icin 24px genisliginde gorunmez dilim.
  keys.forEach((key, i) => {
    const a0 = angle(i) - Math.PI / n;
    const a1 = angle(i) + Math.PI / n;
    const d = `M${c},${c} L${c + Math.cos(a0) * (R + 30)},${c + Math.sin(a0) * (R + 30)} A${R + 30},${R + 30} 0 0 1 ${c + Math.cos(a1) * (R + 30)},${c + Math.sin(a1) * (R + 30)} Z`;
    const wedge = svg("path", { d, fill: "transparent", style: "cursor:pointer" });
    wedge.addEventListener("mousemove", (e) => showTip(e.clientX, e.clientY, tipFor(metrics[key], ghost?.[key])));
    wedge.addEventListener("mouseleave", hideTip);
    wedge.addEventListener("click", () => onSelect?.(key));
    root.appendChild(wedge);
  });

  let focus = 0;
  root.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      focus = (focus + (e.key === "ArrowRight" ? 1 : n - 1)) % n;
      const rect = root.getBoundingClientRect();
      const [x, y] = point(focus, value(keys[focus]) ?? 50);
      showTip(rect.left + x * rect.width / size, rect.top + y * rect.height / size, tipFor(metrics[keys[focus]], ghost?.[keys[focus]]));
    } else if (e.key === "Enter") onSelect?.(keys[focus]);
  });
  root.addEventListener("blur", hideTip);

  container.replaceChildren(root);

  // Hayaletten bugune yayla acilim (kol basina 20ms kademeli).
  if (!reduced()) {
    const from = keys.map((k) => ghost?.[k] ?? 0);
    const to = keys.map((k) => value(k) ?? 0);
    const start = performance.now();
    const total = 520;
    const frame = (now) => {
      const pts = keys.map((k, i) => {
        const t = Math.min(1, Math.max(0, (now - start - i * 20) / total));
        const e = 1 - Math.pow(1 - t, 3) + Math.sin(t * Math.PI) * 0.04;
        return point(i, from[i] + (to[i] - from[i]) * e);
      });
      poly.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
      dots.forEach(({ dot, i }) => { dot.setAttribute("cx", pts[i][0]); dot.setAttribute("cy", pts[i][1]); });
      if (now - start < total + n * 20) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  return root;
}

function tipFor(m, previous) {
  if (!m) return "";
  const band = bandOf(m.score);
  return h("div", {},
    h("div.micro", {}, m.name),
    h("div", { style: { font: "500 18px/24px var(--f-mono)" } }, m.score === null ? "—" : num(m.score)),
    h("div", { class: `band-${band.key}` }, band.label),
    h("div.faint", {}, `${m.games ?? 0} oyun · ${estimative(m.confidence)}`),
    previous !== undefined && previous !== null && m.score !== null
      ? h("div", { class: m.score >= previous ? "band-strong" : "band-critical" }, `${m.score >= previous ? "▲" : "▼"} ${signed(m.score - previous)} son kayıttan beri`)
      : null,
    m.verdict ? h("div", { style: { marginTop: "6px", fontFamily: "var(--f-serif)" } }, m.verdict) : null);
}

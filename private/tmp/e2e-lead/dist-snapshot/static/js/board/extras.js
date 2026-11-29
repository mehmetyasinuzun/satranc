// Tahta cevresindeki bilesenler: degerlendirme cubugu, mini tahta, materyal sayaci.

import { h } from "../ui/dom.js";
import { cpToWp, evalText } from "../core/format.js";
import { parseFen } from "./board.js";

export class EvalBar {
  constructor(orientation = "white") {
    this.el = h("div.evalbar", { role: "img", "aria-label": "Değerlendirme çubuğu" },
      this.fill = h("div.fill"), this.ghost = h("div.ghost"), h("div.mid"),
      this.top = h("span.lbl.top"), this.bottom = h("span.lbl.bottom"));
    this.orientation = orientation;
    this.wp = 50;
  }

  set(cpWhite, orientation = this.orientation) {
    this.orientation = orientation;
    const wp = Math.abs(cpWhite) >= 9000 ? (cpWhite > 0 ? 100 : 0) : cpToWp(cpWhite);
    const share = orientation === "white" ? wp : 100 - wp;
    // hayalet cizgi: onceki seviye, yon degisimini bir bakista gosterir
    this.ghost.style.bottom = `${this.share ?? share}%`;
    this.ghost.style.opacity = "0.9";
    requestAnimationFrame(() => { this.ghost.style.opacity = "0"; });
    this.share = share;
    this.fill.style.transform = `scaleY(${share / 100})`;
    this.el.classList.toggle("mate", Math.abs(cpWhite) >= 9000);
    // Cubuk dar: isaretsiz, tek ondalik ("0.2", "3.4", "M3"); tam deger aria-label'da.
    const full = evalText(cpWhite);
    const label = Math.abs(cpWhite) >= 9000 ? full.replace("−", "")
      : Math.abs(cpWhite) >= 1000 ? `${Math.min(99, Math.round(Math.abs(cpWhite) / 100))}` : (Math.abs(cpWhite) / 100).toFixed(1);
    const whiteWinning = cpWhite >= 0;
    const whiteAtBottom = orientation === "white";
    this.top.textContent = whiteWinning !== whiteAtBottom ? label : "";
    this.bottom.textContent = whiteWinning === whiteAtBottom ? label : "";
    this.top.style.color = whiteAtBottom ? "var(--eval-w)" : "var(--eval-b)";
    this.bottom.style.color = whiteAtBottom ? "var(--eval-b)" : "var(--eval-w)";
    this.el.setAttribute("aria-label", `Değerlendirme ${full}, beyaz kazanma şansı %${Math.round(wp)}`);
  }

  height(px) {
    this.el.style.height = `${px}px`;
  }
}

// ---------------------------------------------------------------- mini tahta

const images = {};
let ready = null;

function loadImages() {
  if (ready) return ready;
  const names = ["wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"];
  ready = Promise.all(names.map((n) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { images[n] = img; resolve(); };
    img.onerror = resolve;
    img.src = `/static/pieces/${n}.svg`;
  })));
  return ready;
}

const cache = new Map();

/** FEN'i tuvale cizer (bulgu ornekleri, grafik ipucu, kor nokta listesi). */
export function miniBoard(fen, { size = 128, orientation = "white", move = null, best = null } = {}) {
  const canvas = h("canvas.mini", { width: size * devicePixelRatio, height: size * devicePixelRatio,
    style: { width: `${size}px`, height: `${size}px` }, "aria-hidden": "true" });
  loadImages().then(() => draw(canvas, fen, size, orientation, move, best));
  return canvas;
}

function draw(canvas, fen, size, orientation, move, best) {
  const ctx = canvas.getContext("2d");
  const s = (size * devicePixelRatio) / 8;
  const css = getComputedStyle(document.documentElement);
  const light = css.getPropertyValue("--sq-l").trim();
  const dark = css.getPropertyValue("--sq-d").trim();
  const map = parseFen(fen);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const file = orientation === "white" ? x : 7 - x;
      const rank = orientation === "white" ? 7 - y : y;
      ctx.fillStyle = (file + rank) % 2 === 0 ? dark : light;
      ctx.fillRect(x * s, y * s, s, s);
    }
  }
  const xy = (sq) => {
    const f = "abcdefgh".indexOf(sq[0]);
    const r = Number(sq[1]) - 1;
    return orientation === "white" ? [f, 7 - r] : [7 - f, r];
  };
  const arrow = (uci, color) => {
    if (!uci) return;
    const [fx, fy] = xy(uci.slice(0, 2));
    const [tx, ty] = xy(uci.slice(2, 4));
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = s * 0.16;
    ctx.lineCap = "round";
    ctx.globalAlpha = 0.82;
    const ax = (fx + 0.5) * s, ay = (fy + 0.5) * s, bx = (tx + 0.5) * s, by = (ty + 0.5) * s;
    const angle = Math.atan2(by - ay, bx - ax);
    const ex = bx - Math.cos(angle) * s * 0.35, ey = by - Math.sin(angle) * s * 0.35;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(ex + Math.cos(angle + Math.PI / 2) * s * 0.22, ey + Math.sin(angle + Math.PI / 2) * s * 0.22);
    ctx.lineTo(ex + Math.cos(angle - Math.PI / 2) * s * 0.22, ey + Math.sin(angle - Math.PI / 2) * s * 0.22);
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
  };
  for (const [sq, p] of Object.entries(map)) {
    const img = images[`${p === p.toUpperCase() ? "w" : "b"}${p.toUpperCase()}`];
    if (!img) continue;
    const [x, y] = xy(sq);
    ctx.drawImage(img, x * s, y * s, s, s);
  }
  arrow(move, css.getPropertyValue("--hasim").trim());
  arrow(best, css.getPropertyValue("--dost").trim());
}

// ---------------------------------------------------------------- materyal

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

/** FEN'deki taslari sayarak alinan taslari ve materyal farkini bulur (kural degil, sayim). */
export function materialFor(fen, color) {
  const map = parseFen(fen);
  const counts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const p of Object.values(map)) {
    const side = p === p.toUpperCase() ? "w" : "b";
    const t = p.toLowerCase();
    if (t in counts[side]) counts[side][t] += 1;
  }
  const own = color === "white" ? "w" : "b";
  const opp = own === "w" ? "b" : "w";
  const captured = [];
  let diff = 0;
  for (const t of ["q", "r", "b", "n", "p"]) {
    const missing = Math.max(0, START[t] - counts[opp][t]);
    for (let i = 0; i < missing; i++) captured.push(`${opp}${t.toUpperCase()}`);
    diff += (counts[own][t] - counts[opp][t]) * VALUE[t];
  }
  return { captured, diff };
}

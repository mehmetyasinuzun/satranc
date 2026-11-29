// Sinyal izi: etkilesimli degerlendirme grafigi.
// Duz parcalar (yumusatma yok: ustunlugun degistigi an kaymasin), sinif ignesi,
// donum noktasi bayraklari, kitap sonu cizgisi, faz seridi, durus seridi.
// Ustune gelince o anin mini tahtasi; surukleyince akort dugmesi gibi tik sesi.

import { svg, h, badge } from "../ui/dom.js";
import { cpToWp, evalText, plyLabel, san as sanFmt } from "../core/format.js";
import { reduced } from "../ui/motion.js";
import { showTip, hideTip } from "../ui/overlays.js";
import { miniBoard } from "../board/extras.js";
import { scrubTick } from "../ui/sound.js";
import { setting } from "../core/store.js";

export class EvalGraph {
  constructor(container, { height = 112, onSeek = null } = {}) {
    this.container = container;
    this.height = height;
    this.onSeek = onSeek;
    this.ply = 0;
  }

  set({ curve, moves, userColor, bookExit, turning = [], perspective = "self", startPly = 0 }) {
    this.curve = curve;
    this.moves = moves;
    this.userColor = userColor;
    this.startPly = startPly;
    const W = 1000;
    const H = this.height;
    const n = curve.length - 1;
    const flip = perspective === "self" && userColor === "black";
    const x = (i) => (n ? (i / n) * W : 0);
    const y = (cp) => {
      const wp = Math.abs(cp) >= 9000 ? (cp > 0 ? 100 : 0) : cpToWp(cp);
      return H - ((flip ? 100 - wp : wp) / 100) * H;
    };
    this.x = x;
    this.W = W;
    const root = svg("svg", { viewBox: `0 0 ${W} ${H + 34}`, preserveAspectRatio: "none", class: "evalgraph",
      role: "slider", tabindex: "0", "aria-label": "Değerlendirme eğrisi", "aria-valuemin": 0, "aria-valuemax": n });
    const area = `M0,${H} ` + curve.map((cp, i) => `L${x(i)},${y(cp)}`).join(" ") + ` L${W},${H} Z`;
    root.append(
      svg("rect", { x: 0, y: 0, width: W, height: H, fill: "var(--eval-b)" }),
      svg("path", { d: area, fill: "var(--eval-w)", class: "eg-area" }),
      svg("line", { x1: 0, y1: H / 2, x2: W, y2: H / 2, stroke: "var(--line-3)", "stroke-dasharray": "4 4",
        "vector-effect": "non-scaling-stroke" }),
      svg("polyline", { points: curve.map((cp, i) => `${x(i)},${y(cp)}`).join(" "), fill: "none",
        stroke: "var(--eval-line)", "stroke-width": 1.5, "vector-effect": "non-scaling-stroke", class: "eg-line" }),
    );
    if (bookExit && bookExit > 1 && bookExit <= n) {
      const bx = x(bookExit - 1);
      root.append(svg("line", { x1: bx, y1: 0, x2: bx, y2: H, stroke: "var(--c-book)", "stroke-dasharray": "3 3",
        "vector-effect": "non-scaling-stroke" }));
    }
    turning.forEach((ply, k) => {
      const tx = x(ply - startPly);
      root.append(svg("line", { x1: tx, y1: 0, x2: tx, y2: H, stroke: "var(--hasim)", "stroke-width": 1,
        "vector-effect": "non-scaling-stroke", opacity: 0.7 }));
    });
    // faz seridi
    const phaseColor = { opening: "var(--dost)", middlegame: "var(--dikkat)", endgame: "var(--alt)" };
    moves.forEach((m, i) => {
      root.append(svg("rect", { x: x(i), y: H + 4, width: Math.max(1, x(i + 1) - x(i)), height: 4,
        fill: phaseColor[m.phase] || "var(--line-3)", opacity: 0.4 }));
    });
    // durus seridi (yalniz kullanicinin hamleleri)
    const postureFill = { proactive: "var(--dost)", reactive: "var(--dikkat)", counter: "var(--alt)", neutral: "var(--line-3)" };
    moves.forEach((m, i) => {
      if (!m.is_user) return;
      const px = x(i);
      const w = Math.max(1, x(i + 2) - x(i) - 1);
      root.append(svg("rect", { x: px, y: H + 12, width: w, height: 10, fill: postureFill[m.posture] || "var(--line-3)",
        opacity: m.posture === "neutral" ? 0.5 : 0.85 }));
      if (m.left_threat) root.append(svg("rect", { x: px, y: H + 12, width: w, height: 2, fill: "var(--hasim)" }));
    });
    // imlec
    this.cursor = svg("line", { x1: 0, y1: 0, x2: 0, y2: H + 22, stroke: "var(--accent)", "stroke-width": 1.5,
      "vector-effect": "non-scaling-stroke" });
    root.append(this.cursor);

    const wrap = h("div.eg-wrap", {}, root);
    // sinif ignesi (HTML: olcekten bagimsiz sekil)
    const pins = h("div.eg-pins");
    moves.forEach((m, i) => {
      if (!m.is_user || !["brilliant", "great", "inaccuracy", "mistake", "blunder"].includes(m.class)) return;
      const pin = badge(m.class, 14);
      pin.classList.add("eg-pin");
      pin.style.left = `${(x(i + 1) / W) * 100}%`;
      pin.style.top = `${(y(curve[i + 1]) / (H + 34)) * 100}%`;
      pin.style.animationDelay = `${(x(i + 1) / W) * 600}ms`;
      pin.addEventListener("click", () => this.onSeek?.(i + 1 + startPly));
      pins.appendChild(pin);
    });
    wrap.appendChild(pins);
    const flags = h("div.eg-flags");
    turning.forEach((ply, k) => {
      const f = h("button.eg-flag", { onclick: () => this.onSeek?.(ply) }, `K${k + 1}`);
      f.style.left = `${(x(ply - startPly) / W) * 100}%`;
      flags.appendChild(f);
    });
    wrap.appendChild(flags);
    this.container.replaceChildren(wrap);
    this.root = root;
    if (!reduced()) wrap.classList.add("reveal");
    this.bind(root, n);
    this.setPly(this.ply);
  }

  bind(root, n) {
    const plyAt = (clientX) => {
      const rect = root.getBoundingClientRect();
      return Math.round(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * n);
    };
    let dragging = false;
    let lastPly = null;
    const tip = (e, i) => {
      const m = this.moves[i - 1];
      if (!m) { hideTip(); return; }
      const mode = setting("notation");
      showTip(e.clientX, e.clientY, h("div", {},
        miniBoard(m.fen_after, { size: 128, orientation: this.userColor, move: m.uci, best: m.is_error ? m.best_uci : null }),
        h("div", { style: { marginTop: "6px" } }, h("b", {}, `${plyLabel(m.ply)}${sanFmt(m.san, mode)}${m.symbol && m.is_error ? m.symbol : ""}`),
          ` · ${evalText(m.cp_before)} → ${evalText(m.cp_after)}`),
        h("div.faint", {}, m.class_label)));
    };
    root.addEventListener("pointerdown", (e) => {
      dragging = true;
      root.setPointerCapture(e.pointerId);
      const i = plyAt(e.clientX);
      this.onSeek?.(i + this.startPly);
    });
    root.addEventListener("pointermove", (e) => {
      const i = plyAt(e.clientX);
      tip(e, i);
      if (dragging && i !== lastPly) {
        lastPly = i;
        scrubTick();
        requestAnimationFrame(() => this.onSeek?.(i + this.startPly, { scrub: true }));
      }
    });
    root.addEventListener("pointerup", () => { dragging = false; lastPly = null; });
    root.addEventListener("pointerleave", hideTip);
    root.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaX) + Math.abs(e.deltaY) < 4) return;
      e.preventDefault();
      const step = (e.deltaX || e.deltaY) > 0 ? 1 : -1;
      this.onSeek?.(Math.max(0, Math.min(n, this.ply + step)) + this.startPly);
    }, { passive: false });
    root.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        this.onSeek?.(Math.max(0, Math.min(n, this.ply + (e.key === "ArrowRight" ? 1 : -1))) + this.startPly);
      }
    });
  }

  setPly(ply) {
    this.ply = ply - (this.startPly || 0);
    if (!this.cursor || !this.x) return;
    const cx = this.x(Math.max(0, this.ply));
    this.cursor.setAttribute("x1", cx);
    this.cursor.setAttribute("x2", cx);
    this.root?.setAttribute("aria-valuenow", this.ply);
    const m = this.moves?.[this.ply - 1];
    this.root?.setAttribute("aria-valuetext", m ? `${plyLabel(m.ply)}${m.san}` : "başlangıç");
  }
}

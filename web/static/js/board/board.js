// Tahta motoru.
//
// Katmanlar: 64 sabit kare (ızgara) -> anahtarli tas havuzu -> SVG kaplama
// (oklar, vektorler, katmanlar) -> arayuz (terfi secici, surukleme hayaleti).
//
// Sozlesme: tahta kural bilmez. FEN'i cizer, sunucunun verdigi yasal hamle
// haritasina gore etkilesime izin verir, olaylari disari bildirir.

import { animate, reduced, speed, token, tokenMs } from "../ui/motion.js";
import { svg, h } from "../ui/dom.js";
import { sqDat, sqLoc, PIECE_TR } from "../core/format.js";

const FILES = "abcdefgh";
const SYMBOL_COLOR = (s) => (s === s.toUpperCase() ? "w" : "b");
let uid = 0;

export function parseFen(fen) {
  const map = {};
  const rows = (fen || "8/8/8/8/8/8/8/8").split(" ")[0].split("/");
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else { map[`${FILES[f]}${8 - r}`] = ch; f += 1; }
    }
  });
  return map;
}

function sqXY(sq, orientation) {
  const f = FILES.indexOf(sq[0]);
  const r = Number(sq[1]) - 1;
  return orientation === "white" ? { x: f, y: 7 - r } : { x: 7 - f, y: r };
}

function dist(a, b) {
  return Math.hypot(FILES.indexOf(a[0]) - FILES.indexOf(b[0]), Number(a[1]) - Number(b[1]));
}

/** Eski -> yeni pozisyon farki: hareketler, alinanlar, belirenler. */
export function diff(oldMap, newMap, lastMove) {
  const vanished = [];
  const appeared = [];
  for (const [sq, p] of Object.entries(oldMap)) if (newMap[sq] !== p) vanished.push({ sq, p });
  for (const [sq, p] of Object.entries(newMap)) if (oldMap[sq] !== p) appeared.push({ sq, p });
  const moves = [];
  const take = (list, pred) => {
    const i = list.findIndex(pred);
    return i >= 0 ? list.splice(i, 1)[0] : null;
  };
  if (lastMove) {
    const from = take(vanished, (v) => v.sq === lastMove.from);
    const to = take(appeared, (a) => a.sq === lastMove.to);
    if (from && to) moves.push({ from: from.sq, to: to.sq, p: from.p, np: to.p });
    else {
      if (from) vanished.push(from);
      if (to) appeared.push(to);
    }
    // rok: kale
    if (from && from.p.toLowerCase() === "k" && Math.abs(FILES.indexOf(lastMove.from[0]) - FILES.indexOf(lastMove.to[0])) === 2) {
      const rank = lastMove.from[1];
      const kingSide = FILES.indexOf(lastMove.to[0]) > FILES.indexOf(lastMove.from[0]);
      const rookFrom = take(vanished, (v) => v.sq === `${kingSide ? "h" : "a"}${rank}`);
      const rookTo = take(appeared, (a) => a.sq === `${kingSide ? "f" : "d"}${rank}`);
      if (rookFrom && rookTo) moves.push({ from: rookFrom.sq, to: rookTo.sq, p: rookFrom.p, np: rookTo.p, castle: true });
    }
  }
  // Kalanlari ayni sembol ve en kisa mesafeyle esle.
  for (const a of [...appeared]) {
    let best = null;
    for (const v of vanished) {
      if (v.p !== a.p) continue;
      if (!best || dist(v.sq, a.sq) < dist(best.sq, a.sq)) best = v;
    }
    if (best) {
      vanished.splice(vanished.indexOf(best), 1);
      appeared.splice(appeared.indexOf(a), 1);
      moves.push({ from: best.sq, to: a.sq, p: best.p, np: a.p });
    }
  }
  return { moves, captured: vanished, appeared };
}

export class Board {
  constructor(container, opts = {}) {
    this.id = ++uid;
    this.container = container;
    this.orientation = opts.orientation || "white";
    this.interactive = opts.interactive ?? false;
    this.coords = opts.coords || "auto";
    this.allowPremove = opts.premove ?? false;
    this.autoQueen = opts.autoQueen ?? false;
    this.annotations = opts.annotations ?? true;
    this.handlers = {};
    this.pieces = new Map();    // square -> {el, symbol}
    this.map = {};
    this.legal = {};
    this.lastMove = null;
    this.check = null;
    this.checkers = [];
    this.selected = null;
    this.cursor = "e2";
    this.marks = {};
    this.arrows = [];
    this.userShapes = [];
    this.layerSvg = null;
    this.premove = null;
    this.mate = false;
    this.hoverTarget = null;
    this.build();
  }

  on(event, fn) {
    (this.handlers[event] ||= []).push(fn);
    return this;
  }

  emit(event, payload) {
    for (const fn of this.handlers[event] || []) fn(payload);
  }

  // ------------------------------------------------------------ kurulum

  build() {
    const c = this.container;
    c.classList.add("bd-wrap");
    c.replaceChildren();
    this.root = h("div.bd", {
      role: "grid", tabindex: "0", "aria-roledescription": "satranç tahtası",
      "aria-label": `Tahta, ${this.orientation === "white" ? "beyaz" : "siyah"} aşağıda`,
    });
    this.grid = h("div.bd-grid");
    this.cells = {};
    for (let r = 0; r < 8; r++) {
      const row = h("div.bd-row", { role: "row" });
      for (let f = 0; f < 8; f++) {
        const cell = h("div.bd-sq", { role: "gridcell", tabindex: "-1" });
        row.appendChild(cell);
      }
      this.grid.appendChild(row);
    }
    this.grid.appendChild(gridLines());
    this.pieceLayer = h("div.bd-pieces");
    this.overlay = svg("svg", { class: "bd-overlay", viewBox: "0 0 8 8", preserveAspectRatio: "none" });
    this.layerGroup = svg("g", { class: "bd-layers" });
    this.arrowGroup = svg("g", { class: "bd-arrows" });
    this.userGroup = svg("g", { class: "bd-user" });
    this.overlay.append(this.defs(), this.layerGroup, this.arrowGroup, this.userGroup);
    this.ui = h("div.bd-ui");
    this.sweep = h("div.bd-sweep");
    this.fxLayer = h("div.bd-fx", { "aria-hidden": "true" });
    this.alert = h("div.bd-alert", { "aria-hidden": "true" });
    this.root.append(this.grid, this.pieceLayer, this.overlay, this.fxLayer, this.alert, this.sweep, this.ui);
    this.filesEl = h("div.bd-files");
    this.ranksEl = h("div.bd-ranks");
    c.append(this.ranksEl, this.root, this.filesEl);
    this.assignSquares();
    this.bindPointer();
    this.bindKeyboard();
    this.ro = new ResizeObserver(() => requestAnimationFrame(() => { if (this.root.isConnected) this.fit(); }));
    this.ro.observe(c);
  }

  defs() {
    const defs = svg("defs");
    const head = (id, color) => svg("marker", {
      id, viewBox: "0 0 10 10", refX: 5.6, refY: 5, markerWidth: 3.2, markerHeight: 3.2,
      orient: "auto-start-reverse", markerUnits: "strokeWidth",
    }, svg("path", { d: "M0,0 L10,5 L0,10 z", fill: color }));
    for (const [name, color] of Object.entries({
      dost: "var(--dost)", hasim: "var(--hasim)", dikkat: "var(--dikkat)", alt: "var(--alt)", onay: "var(--onay)",
    })) defs.appendChild(head(`ah-${this.id}-${name}`, color));
    const hatch = svg("pattern", { id: `hatch-${this.id}`, patternUnits: "userSpaceOnUse", width: 0.12, height: 0.12,
      patternTransform: "rotate(45)" }, svg("rect", { width: 0.05, height: 0.12, fill: "var(--dikkat)", opacity: 0.45 }));
    const pre = svg("pattern", { id: `pre-${this.id}`, patternUnits: "userSpaceOnUse", width: 0.12, height: 0.12,
      patternTransform: "rotate(45)" }, svg("rect", { width: 0.05, height: 0.12, fill: "var(--dost)", opacity: 0.5 }));
    defs.append(hatch, pre);
    return defs;
  }

  assignSquares() {
    const cells = this.grid.querySelectorAll(".bd-sq");
    this.cells = {};
    cells.forEach((cell, i) => {
      const x = i % 8;
      const y = Math.floor(i / 8);
      const f = this.orientation === "white" ? x : 7 - x;
      const r = this.orientation === "white" ? 7 - y : y;
      const sq = `${FILES[f]}${r + 1}`;
      cell.dataset.sq = sq;
      cell.className = `bd-sq ${(f + r) % 2 === 0 ? "dark" : "light"}`;
      // Ic koordinatlar: sol sutunda rakam, alt sirada harf (dar tahtada dis cerceve yerine).
      cell.replaceChildren(...[...cell.children].filter((el) => !el.classList.contains("co")));
      if (x === 0) cell.appendChild(h("span.co.co-r", { "aria-hidden": "true" }, String(r + 1)));
      if (y === 7) cell.appendChild(h("span.co.co-f", { "aria-hidden": "true" }, FILES[f]));
      this.cells[sq] = cell;
    });
    const files = this.orientation === "white" ? FILES : [...FILES].reverse().join("");
    const ranks = this.orientation === "white" ? "87654321" : "12345678";
    this.filesEl.replaceChildren(...[...files].map((f) => h("span", { "data-file": f }, f)));
    this.ranksEl.replaceChildren(...[...ranks].map((r) => h("span", { "data-rank": r }, r)));
    this.root.setAttribute("aria-label", `Tahta, ${this.orientation === "white" ? "beyaz" : "siyah"} aşağıda`);
  }

  fit() {
    const c = this.container;
    const rect = c.getBoundingClientRect();
    const outer = this.coords === "outside" || (this.coords === "auto" && rect.width >= 520);
    c.classList.toggle("coords-outside", outer);
    c.classList.toggle("coords-inside", !outer && this.coords !== "off");
    const gutter = outer ? 18 : 0;
    // --bd-max-h bir calc() ifadesi olabilir; cozulmus degeri gorunmez bir olcu ogesinden okunur.
    if (!this.probe) {
      this.probe = h("div", { "aria-hidden": "true",
        style: { position: "absolute", visibility: "hidden", pointerEvents: "none", width: "0", height: "var(--bd-max-h, 100000px)" } });
      c.appendChild(this.probe);
    }
    const maxH = this.probe.offsetHeight || Infinity;
    let size = Math.min(rect.width - gutter, maxH - gutter);
    size = Math.max(200, Math.floor(size / 8) * 8);
    this.root.style.width = `${size}px`;
    this.root.style.height = `${size}px`;
    c.style.setProperty("--bd-size", `${size}px`);
    this.size = size;
  }

  // ------------------------------------------------------------ durum

  set(state = {}) {
    if (state.orientation && state.orientation !== this.orientation) {
      this.orientation = state.orientation;
      this.assignSquares();
      this.placeAll(parseFen(state.fen ?? this.fen), false);
    }
    if (state.legal !== undefined) this.legal = state.legal || {};
    if (state.interactive !== undefined) this.interactive = state.interactive;
    if (state.lastMove !== undefined) this.lastMove = state.lastMove;
    const prevCheck = this.check;
    if (state.check !== undefined) this.check = state.check;
    if (state.mate !== undefined) this.mate = !!state.mate;
    if (state.checkers !== undefined) this.checkers = state.checkers || [];
    let moved = false;
    if (state.fen !== undefined && state.fen !== this.fen) {
      const next = parseFen(state.fen);
      moved = !!this.fen && state.animate !== false;
      const animated = moved && !reduced() && speed() > 0;
      this.render(next, animated, state.lastMove);
      this.fen = state.fen;
    }
    if (!state.keepSelection) this.selected = null;
    this.paint();
    this.drawMate();
    // Yeni sah: tahta kenari bir kez kirmizi yanar (azaltilmis harekette kare halkasi yeter).
    if (moved && this.check && this.check !== prevCheck && !this.mate) {
      animate(this.alert, [{ opacity: 0 }, { opacity: 0.9, offset: 0.25 }, { opacity: 0 }],
        { duration: tokenMs("--t-ping", 560), easing: token("--e-impact") });
    }
    return this;
  }

  /** Mat: sahin karesi kalici kirmizi, satir ve sutun boyunca nisan cizgileri, kenar yanik kalir. */
  drawMate() {
    const sq = this.mate ? this.check : null;
    this.root.classList.toggle("mated", !!sq);
    if (sq === this.mateSquare) return;
    this.mateSquare = sq;
    this.mateLines?.forEach((el) => el.remove());
    this.mateLines = null;
    if (!sq) return;
    const { x, y } = sqXY(sq, this.orientation);
    const row = h("div.bd-cross-x", { "aria-hidden": "true", style: { top: `${(y + 0.5) * 12.5}%` } });
    const col = h("div.bd-cross-y", { "aria-hidden": "true", style: { left: `${(x + 0.5) * 12.5}%` } });
    this.root.append(row, col);
    this.mateLines = [row, col];
  }

  /** Mati isaretle (ekranlar oyun sonu durumundan cagirir). */
  markMate(on = true) { this.mate = on; this.paint(); this.drawMate(); }

  /** Calisan animasyonu iptal eder ve tasin o anki gorunur konumunu dondurur: yeni hareket oradan baslar. */
  liveTransform(el) {
    const running = el.getAnimations();
    if (!running.length) return null;
    const now = getComputedStyle(el).transform;
    running.forEach((a) => a.cancel());
    return now && now !== "none" ? now : null;
  }

  /** Gecici tahta efekti: biterken kendini siler; hizli oyunda en fazla 6 tane birikir. */
  fx(el, anim) {
    this.fxLayer.appendChild(el);
    while (this.fxLayer.children.length > 6) this.fxLayer.firstChild.remove();
    if (anim) anim.onfinish = () => el.remove(); else el.remove();
  }

  fxAt(cls, sq) {
    const { x, y } = sqXY(sq, this.orientation);
    const el = h(cls, { style: { transform: `translate(${x * 100}%, ${y * 100}%)` } }, h("i"));
    return el;
  }

  /** Alma: hedef kilidi koselerden kareye kapanir ve soner. Seninki alindiysa dusman rengi. */
  impact(sq, foe, delay) {
    if (reduced()) return;
    const el = this.fxAt(`div.bd-impact${foe ? ".foe" : ""}`, sq);
    const anim = animate(el.firstChild, [
      { transform: "scale(1.55)", opacity: 0 },
      { transform: "scale(1)", opacity: 1, offset: 0.55 },
      { transform: "scale(.94)", opacity: 0 },
    ], { duration: tokenMs("--t-impact", 260) * speed(), delay, easing: token("--e-impact") });
    this.fx(el, anim);
  }

  /** Dusman hamlesi: cikis karesinde solan bir iz birakir, goz nereden geldigini yakalar. */
  trail(symbol, sq, d) {
    if (reduced()) return;
    this.trailEl?.remove();
    const el = h("img.pc.trail", { src: this.src(symbol), alt: "" });
    const { x, y } = sqXY(sq, this.orientation);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
    this.pieceLayer.insertBefore(el, this.pieceLayer.firstChild);
    this.trailEl = el;
    const anim = animate(el, [{ opacity: 0.4 }, { opacity: 0 }], { duration: d + tokenMs("--t-impact", 260), easing: token("--e-decel") });
    if (anim) anim.onfinish = () => el.remove(); else el.remove();
  }

  setLegal(legal) { this.legal = legal || {}; this.paint(); }
  setInteractive(value) { this.interactive = value; if (!value) this.selected = null; this.paint(); }

  render(next, animated, lastMove) {
    const { moves, captured, appeared } = diff(this.map, next, lastMove);
    const many = moves.length > 4 || (moves.length > 2 && !lastMove);
    const k = speed();
    if (!animated || many) {
      this.placeAll(next, animated && many);
      this.map = next;
      return;
    }
    // Sure mesafeyle artar (kisa kayma ~190ms, uzun capraz ~260ms); egri tokenlardan.
    const near = tokenMs("--t-move", 190);
    const far = tokenMs("--t-move-far", 260);
    const glide = token("--e-glide", "cubic-bezier(.25,.8,.25,1)");
    const bottom = this.orientation === "white" ? "w" : "b";
    const nextPieces = new Map();
    let lead = null;
    for (const m of moves) {
      const piece = this.pieces.get(m.from);
      if (!piece) continue;
      this.pieces.delete(m.from);
      const from = sqXY(m.from, this.orientation);
      const to = sqXY(m.to, this.orientation);
      const d = (near + (far - near) * Math.min(1, (dist(m.from, m.to) - 1) / 6)) * k;
      // Kesilebilir: onceki kayma surerken yeni hamle gelirse tas bulundugu yerden devam eder.
      const start = this.liveTransform(piece.el) || `translate(${from.x * 100}%, ${from.y * 100}%)`;
      piece.el.style.transform = `translate(${to.x * 100}%, ${to.y * 100}%)`;
      // Rokta kale, sahin hemen ardindan gelir: iki tas tek hamle olarak okunur.
      animate(piece.el, [{ transform: start }, { transform: piece.el.style.transform }],
        { duration: d, easing: glide, delay: m.castle ? 70 * k : 0 });
      const foe = SYMBOL_COLOR(m.p) !== bottom;
      if (!m.castle) lead = { to: m.to, d, foe };
      if (foe && moves.length <= 2 && !m.castle) this.trail(m.p, m.from, d);
      if (m.np !== m.p) this.promote(piece, m.np, m.to, d);
      nextPieces.set(m.to, piece);
    }
    for (const c of captured) {
      const piece = this.pieces.get(c.sq);
      if (!piece) continue;
      this.pieces.delete(c.sq);
      // Alinan tas, saldiran vardigi anda kuculup soner; kare kilitlenir.
      const at = lead ? lead.d * 0.62 : 0;
      piece.el.getAnimations().forEach((a) => a.cancel());
      const anim = animate(piece.el, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.72 }],
        { duration: tokenMs("--t-impact", 260) * 0.6 * k, easing: token("--e-accel"), delay: at, fill: "forwards" });
      const done = () => piece.el.remove();
      if (anim) anim.onfinish = done; else done();
      this.impact(c.sq, SYMBOL_COLOR(c.p) === bottom, at);
    }
    for (const [sq, piece] of this.pieces) nextPieces.set(sq, piece);
    for (const a of appeared) {
      const el = this.makePiece(a.p, a.sq);
      animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: tokenMs("--t-fast", 120) });
      nextPieces.set(a.sq, { el, symbol: a.p });
    }
    this.pieces = nextPieces;
    this.map = next;
  }

  /** Terfi: piyon vardiginda yeni tas belirir, karede asagidan yukari bir tarama cizgisi gecer. */
  promote(piece, symbol, sq, d) {
    piece.symbol = symbol;
    const el = piece.el;
    const swap = () => { if (el.isConnected) el.src = this.src(symbol); };
    if (reduced() || !d) { swap(); return; }
    setTimeout(swap, d);
    animate(el, [{ scale: 1.18 }, { scale: 1 }], { spring: "lift", delay: d });
    const scan = this.fxAt("div.bd-promo-scan", sq);
    const anim = animate(scan.firstChild, [{ transform: "translateY(100%)" }, { transform: "translateY(-100%)" }],
      { duration: tokenMs("--t-panel", 240) * 1.4, delay: d, easing: token("--e-inout") });
    this.fx(scan, anim);
  }

  placeAll(next, fade = false) {
    for (const { el } of this.pieces.values()) {
      if (fade) {
        const anim = animate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" });
        if (anim) anim.onfinish = () => el.remove(); else el.remove();
      } else el.remove();
    }
    this.pieces = new Map();
    for (const [sq, p] of Object.entries(next)) {
      const el = this.makePiece(p, sq);
      if (fade) animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
      this.pieces.set(sq, { el, symbol: p });
    }
    this.map = next;
  }

  src(symbol) {
    return `/static/pieces/${SYMBOL_COLOR(symbol)}${symbol.toUpperCase()}.svg`;
  }

  makePiece(symbol, sq) {
    const el = h(`img.pc.${SYMBOL_COLOR(symbol)}`, { src: this.src(symbol), alt: "", draggable: "false" });
    const { x, y } = sqXY(sq, this.orientation);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
    this.pieceLayer.appendChild(el);
    return el;
  }

  // ------------------------------------------------------------ boyama

  paint() {
    // Son hamle dusmaninsa (alttaki tarafin tasi degilse) kareler "temas" kenari alir.
    const mover = this.lastMove && this.map[this.lastMove.to];
    const foeMove = !!mover && SYMBOL_COLOR(mover) !== (this.orientation === "white" ? "w" : "b");
    for (const [sq, cell] of Object.entries(this.cells)) {
      cell.className = cell.className.replace(/\s(last-from|last-to|foe|selected|target|capture|check|mate|mark-\w+|premove|hover|cursor|flash-\w+)/g, "");
      const p = this.map[sq];
      let label = `${sq}, ${p ? `${p === p.toUpperCase() ? "beyaz" : "siyah"} ${PIECE_TR[p.toLowerCase()]}` : "boş"}`;
      if (this.lastMove?.from === sq) cell.classList.add("last-from");
      if (this.lastMove?.to === sq) { cell.classList.add("last-to"); label += ", son hamle"; }
      if ((this.lastMove?.from === sq || this.lastMove?.to === sq) && foeMove) cell.classList.add("foe");
      if (this.check === sq) { cell.classList.add(this.mate ? "mate" : "check"); label += this.mate ? ", mat" : ", şah"; }
      if (this.marks[sq]) cell.classList.add(`mark-${this.marks[sq]}`);
      if (this.premove && (this.premove.from === sq || this.premove.to === sq)) cell.classList.add("premove");
      if (this.selected === sq) { cell.classList.add("selected"); label += ", seçili"; }
      if (this.root === document.activeElement && this.cursor === sq && this.keyboardActive) cell.classList.add("cursor");
      cell.setAttribute("aria-label", label);
    }
    if (this.selected) {
      for (const to of this.targets(this.selected)) {
        const cell = this.cells[to];
        if (!cell) continue;
        cell.classList.add(this.map[to] ? "capture" : "target");
        cell.setAttribute("aria-label", `${cell.getAttribute("aria-label")}, yasal hedef`);
        if (this.hoverTarget === to) cell.classList.add("hover");
      }
    }
    this.drawArrows();
  }

  targets(from) {
    if (this.interactive) return this.legal[from] || [];
    if (this.premoveMode) return pseudoTargets(this.map, from);
    return [];
  }

  setMarks(marks) { this.marks = marks || {}; this.paint(); }

  flash(sq, kind = "good") {
    const cell = this.cells[sq];
    if (!cell) return;
    const flash = h(`div.bd-flash.${kind}`);
    cell.appendChild(flash);
    const anim = animate(flash, [{ opacity: 0.55 }, { opacity: 0 }], { duration: 700, essential: true });
    if (anim) anim.onfinish = () => flash.remove(); else flash.remove();
  }

  shake(sq) {
    const piece = this.pieces.get(sq);
    if (!piece) return;
    animate(piece.el, [
      { translate: "0 0" }, { translate: "-4px 0" }, { translate: "4px 0" },
      { translate: "-3px 0" }, { translate: "3px 0" }, { translate: "0 0" },
    ], { duration: 220, easing: "linear" });
  }

  // ------------------------------------------------------------ oklar

  setArrows(list) { this.arrows = list || []; this.drawArrows(); }

  /** Kare secme modu: tiklanan kare ``pick`` olayi olarak bildirilir. */
  setPickMode(on) {
    this.pickMode = !!on;
    this.root.classList.toggle("picking", this.pickMode);
  }

  drawArrows() {
    const g = this.arrowGroup;
    g.replaceChildren();
    const all = [...this.arrows, ...(this.annotations ? this.userShapes : [])];
    for (const a of all) {
      if (a.path) {
        // Cok adimli manevra rotasi: duraklar noktali, son ok uclu.
        for (let i = 0; i < a.path.length - 1; i++) {
          g.appendChild(this.arrowPath({ from: a.path[i], to: a.path[i + 1], kind: a.kind || "dost", width: 0.1,
            dashed: i < a.path.length - 2, opacity: 0.85, draw: a.draw }));
        }
        for (const stop of a.path.slice(1, -1)) {
          const { x, y } = sqXY(stop, this.orientation);
          g.appendChild(svg("circle", { cx: x + 0.5, cy: y + 0.5, r: 0.1, fill: `var(--${a.kind || "dost"})` }));
        }
        continue;
      }
      if (a.square) {
        const { x, y } = sqXY(a.square, this.orientation);
        g.appendChild(svg("rect", { x: x + 0.03, y: y + 0.03, width: 0.94, height: 0.94, rx: 0.04,
          fill: `var(--${a.kind || "hasim"})`, opacity: a.opacity ?? 0.22,
          stroke: `var(--${a.kind || "hasim"})`, "stroke-width": 0.03 }));
        continue;
      }
      if (a.x) {
        const { x, y } = sqXY(a.x, this.orientation);
        const c = `var(--${a.kind || "hasim"})`;
        g.appendChild(svg("path", { d: `M${x + 0.32},${y + 0.32} L${x + 0.68},${y + 0.68} M${x + 0.68},${y + 0.32} L${x + 0.32},${y + 0.68}`,
          stroke: c, "stroke-width": 0.07, "stroke-linecap": "round", opacity: 0.9 }));
        continue;
      }
      if (a.circle) {
        const { x, y } = sqXY(a.circle, this.orientation);
        g.appendChild(svg("circle", { cx: x + 0.5, cy: y + 0.5, r: 0.42, fill: "none",
          stroke: `var(--${a.kind || "dost"})`, "stroke-width": 0.07, opacity: a.opacity ?? 0.85 }));
        continue;
      }
      if (a.reticle) {
        g.appendChild(reticleShape(sqXY(a.reticle, this.orientation), `var(--${a.kind || "hasim"})`));
        continue;
      }
      g.appendChild(this.arrowPath(a));
      if (a.label) {
        const { x, y } = sqXY(a.from, this.orientation);
        g.append(svg("circle", { cx: x + 0.5, cy: y + 0.5, r: 0.17, fill: `var(--${a.kind || "alt"})` }),
          svg("text", { x: x + 0.5, y: y + 0.565, "text-anchor": "middle", "font-size": 0.2,
            "font-family": "IBM Plex Mono", "font-weight": 600, fill: "var(--bg-1)" }, a.label));
      }
    }
  }

  arrowPath(a) {
    const from = sqXY(a.from, this.orientation);
    const to = sqXY(a.to, this.orientation);
    const kind = a.kind || "dost";
    const width = a.width ?? 0.15;
    const df = Math.abs(FILES.indexOf(a.from[0]) - FILES.indexOf(a.to[0]));
    const dr = Math.abs(Number(a.from[1]) - Number(a.to[1]));
    const fx = from.x + 0.5, fy = from.y + 0.5, tx = to.x + 0.5, ty = to.y + 0.5;
    let d;
    const shorten = 0.28;
    if ((df === 1 && dr === 2) || (df === 2 && dr === 1)) {
      // At oku L bicimi: uzun kol once.
      const longX = Math.abs(tx - fx) > Math.abs(ty - fy);
      const cx = longX ? tx : fx;
      const cy = longX ? fy : ty;
      const ex = tx - Math.sign(tx - cx) * shorten;
      const ey = ty - Math.sign(ty - cy) * shorten;
      d = `M${fx},${fy} L${cx},${cy} L${ex},${ey}`;
    } else {
      const len = Math.hypot(tx - fx, ty - fy);
      const ex = tx - ((tx - fx) / len) * shorten;
      const ey = ty - ((ty - fy) / len) * shorten;
      d = `M${fx},${fy} L${ex},${ey}`;
    }
    return svg("path", {
      d, fill: "none", stroke: `var(--${kind})`, "stroke-width": width, "stroke-linecap": "round",
      "stroke-linejoin": "round", opacity: a.opacity ?? 0.82,
      "stroke-dasharray": a.dashed ? "0.12 0.07" : null,
      "marker-end": `url(#ah-${this.id}-${kind})`, class: a.draw ? "draw-in" : null,
    });
  }

  // ------------------------------------------------------------ istihbarat katmanlari

  setLayers(intel, active = [], { perspective = "white", engineLine = null, sweep = false } = {}) {
    const g = this.layerGroup;
    g.replaceChildren();
    if (!intel && !engineLine) return;
    const dost = perspective;
    const hasim = dost === "white" ? "black" : "white";
    const xy = (sq) => sqXY(sq, this.orientation);
    if (active.includes("kontrol") && intel?.control) {
      const ours = intel.control[dost];
      const theirs = intel.control[hasim];
      for (let i = 0; i < 64; i++) {
        const sq = `${FILES[i % 8]}${Math.floor(i / 8) + 1}`;
        const net = ours[i] - theirs[i];
        const { x, y } = xy(sq);
        if (net !== 0) {
          const alpha = [0, 0.1, 0.18, 0.26, 0.34][Math.min(4, Math.abs(net))];
          g.appendChild(svg("rect", { x, y, width: 1, height: 1, fill: net > 0 ? "var(--dost)" : "var(--hasim)", opacity: alpha }));
        } else if (ours[i] > 0) {
          g.appendChild(svg("rect", { x, y, width: 1, height: 1, fill: `url(#hatch-${this.id})` }));
        }
      }
    }
    if (active.includes("sah") && intel?.king_zone) {
      for (const [color, zone] of Object.entries(intel.king_zone)) {
        const kind = color === dost ? "dost" : "hasim";
        for (const sq of zone.zone) {
          const { x, y } = xy(sq);
          g.appendChild(svg("rect", { x: x + 0.04, y: y + 0.04, width: 0.92, height: 0.92, fill: "none",
            stroke: `var(--${kind})`, "stroke-width": 0.025, "stroke-dasharray": "0.08 0.06", opacity: 0.8 }));
        }
        if (zone.attackers.length) {
          const { x, y } = xy(zone.king);
          g.append(svg("circle", { cx: x + 0.82, cy: y + 0.18, r: 0.15, fill: `var(--${kind})` }),
            svg("text", { x: x + 0.82, y: y + 0.235, "text-anchor": "middle", "font-size": 0.17, "font-weight": 600,
              "font-family": "IBM Plex Mono", fill: "var(--bg-1)" }, String(zone.attackers.length)));
        }
      }
    }
    if (active.includes("zayif") && intel?.hanging) {
      for (const [color, items] of Object.entries(intel.hanging)) {
        for (const item of items) {
          const { x, y } = xy(item.square);
          const kind = color === dost ? "hasim" : "dost";
          g.appendChild(svg("circle", { cx: x + 0.5, cy: y + 0.5, r: 0.44, fill: "none", stroke: `var(--${kind})`,
            "stroke-width": 0.05, "stroke-dasharray": "2.45 0.31", transform: `rotate(-75 ${x + 0.5} ${y + 0.5})` }));
        }
      }
      for (const pin of intel.pins || []) {
        const a = xy(pin.pinner), b = xy(pin.king);
        g.appendChild(svg("line", { x1: a.x + 0.5, y1: a.y + 0.5, x2: b.x + 0.5, y2: b.y + 0.5,
          stroke: pin.color === dost ? "var(--hasim)" : "var(--dost)", "stroke-width": 0.025, opacity: 0.85 }));
        const p = xy(pin.pinned);
        g.appendChild(svg("g", { transform: `translate(${p.x + 0.18} ${p.y + 0.82})` },
          svg("circle", { r: 0.06, cx: -0.04, fill: "none", stroke: "var(--dikkat)", "stroke-width": 0.03 }),
          svg("circle", { r: 0.06, cx: 0.04, fill: "none", stroke: "var(--dikkat)", "stroke-width": 0.03 })));
      }
    }
    if (active.includes("piyon") && intel?.pawns) {
      for (const [color, sets] of Object.entries(intel.pawns)) {
        const up = (color === "white") === (this.orientation === "white") ? -1 : 1;
        for (const sq of sets.passed) {
          const { x, y } = xy(sq);
          g.appendChild(svg("path", { d: `M${x + 0.38},${y + 0.5 + up * 0.18} L${x + 0.5},${y + 0.5 + up * 0.38} L${x + 0.62},${y + 0.5 + up * 0.18}`,
            fill: "none", stroke: "var(--onay)", "stroke-width": 0.05 }));
        }
        for (const sq of sets.isolated) {
          const { x, y } = xy(sq);
          g.appendChild(svg("path", { d: `M${x + 0.42},${y + 0.86} l0.16,0.08 M${x + 0.58},${y + 0.86} l-0.16,0.08`,
            stroke: "var(--hasim)", "stroke-width": 0.035 }));
        }
        for (const sq of sets.doubled) {
          const { x, y } = xy(sq);
          g.appendChild(svg("rect", { x: x + 0.47, y: y - 0.1, width: 0.06, height: 0.2, fill: "var(--dikkat)" }));
        }
        for (const sq of sets.backward) {
          const { x, y } = xy(sq);
          g.appendChild(svg("path", { d: `M${x + 0.12},${y + 0.5} l0.1,-0.07 v0.14 z`, fill: "var(--dikkat)" }));
        }
      }
    }
    if (active.includes("motor") && engineLine?.length) {
      engineLine.slice(0, 4).forEach((uci, i) => {
        const a = { from: uci.slice(0, 2), to: uci.slice(2, 4), kind: "alt", width: i % 2 === 0 ? 0.15 : 0.11,
          opacity: i % 2 === 0 ? 0.85 : 0.55, label: String(i + 1) };
        g.appendChild(this.arrowPath(a));
        const { x, y } = xy(a.from);
        g.append(svg("circle", { cx: x + 0.5, cy: y + 0.5, r: 0.16, fill: "var(--alt)" }),
          svg("text", { x: x + 0.5, y: y + 0.56, "text-anchor": "middle", "font-size": 0.18, "font-weight": 600,
            "font-family": "IBM Plex Mono", fill: "var(--bg-1)" }, String(i + 1)));
      });
    }
    if ((active.includes("tehdit") || active.includes("tehdit_dost")) && intel?.threats) {
      const vectors = [];
      const sources = [];
      if (active.includes("tehdit")) sources.push([intel.threats[hasim], "hasim"]);
      if (active.includes("tehdit_dost")) sources.push([intel.threats[dost], "dost"]);
      for (const [list, kind] of sources) {
        for (const t of list || []) {
          const a = xy(t.from), b = xy(t.to);
          const group = svg("g", { class: "threat-vec" });
          group.appendChild(this.arrowPath({ from: t.from, to: t.to, kind, width: 0.07, dashed: true, opacity: 0.95 }));
          group.appendChild(reticleShape(b, `var(--${kind})`));
          if (t.see && !t.mate) {
            const value = `+${Math.round(t.see / 100)}`;
            group.append(svg("rect", { x: b.x + 0.58, y: b.y + 0.04, width: 0.36, height: 0.2, rx: 0.03,
              fill: `var(--${kind})` }), svg("text", { x: b.x + 0.76, y: b.y + 0.19, "text-anchor": "middle",
              "font-size": 0.15, "font-weight": 600, "font-family": "IBM Plex Mono", fill: "var(--bg-1)" }, value));
          }
          const angle = (Math.atan2(b.y + 0.5 - 4, b.x + 0.5 - 4) * 180 / Math.PI + 450) % 360;
          vectors.push({ group, angle });
          g.appendChild(group);
        }
      }
      if (sweep && !reduced() && vectors.length) {
        this.sweep.classList.remove("on");
        void this.sweep.offsetWidth;
        this.sweep.classList.add("on");
        for (const v of vectors) {
          v.group.style.opacity = 0;
          setTimeout(() => animate(v.group, [{ opacity: 0 }, { opacity: 1 }], { duration: 120, fill: "forwards" }),
            (v.angle / 360) * 420);
        }
      }
    }
  }

  // ------------------------------------------------------------ yon / kirmizi takim

  flip() {
    this.set({ orientation: this.orientation === "white" ? "black" : "white" });
    this.emit("flip", this.orientation);
  }

  /** S1: tahta 180 doner, taslar dik kalmak icin ters doner; sonra yon degisir. */
  async rotateTo(orientation) {
    if (orientation === this.orientation) return;
    if (reduced()) { this.set({ orientation }); return; }
    this.container.classList.add("rotating");
    const pieces = [...this.pieceLayer.children];
    const d = tokenMs("--t-choreo", 480);
    const ease = token("--e-inout", "cubic-bezier(.65,0,.35,1)");
    const spin = animate(this.root, [{ transform: "rotate(0deg)" }, { transform: "rotate(180deg)" }], { duration: d, easing: ease });
    for (const el of pieces) {
      animate(el, [{ rotate: "0deg" }, { rotate: "-180deg" }], { duration: d, easing: ease });
    }
    await spin?.finished;
    this.container.classList.remove("rotating");
    this.set({ orientation, animate: false });
  }

  // ------------------------------------------------------------ isaretci

  squareAt(clientX, clientY) {
    const rect = this.root.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = this.orientation === "white" ? x : 7 - x;
    const r = this.orientation === "white" ? 7 - y : y;
    return `${FILES[f]}${r + 1}`;
  }

  ownPiece(sq) {
    const p = this.map[sq];
    if (!p) return false;
    if (this.interactive) return (this.legal[sq] || []).length > 0;
    if (this.premoveMode) return SYMBOL_COLOR(p) === (this.premoveColor === "white" ? "w" : "b");
    return false;
  }

  bindPointer() {
    const root = this.root;
    root.addEventListener("contextmenu", (e) => e.preventDefault());
    root.addEventListener("pointerdown", (e) => {
      if (this.promotion) {
        // Secicinin disina dokunmak vazgecmektir (telefonda Esc yok).
        this.cancelPromotion();
        return;
      }
      if (this.drag) return; // ikinci parmak suruklenen tasi havada birakmasin
      const sq = this.squareAt(e.clientX, e.clientY);
      if (!sq) return;
      if (e.button === 2) {
        if (!this.annotations) return;
        this.annoStart = { sq, kind: e.shiftKey && e.altKey ? "alt" : e.shiftKey ? "hasim" : e.altKey ? "dikkat" : "dost" };
        return;
      }
      if (e.button !== 0) return;
      if (this.pickMode) {
        // Ogretici soru modu: hamle degil, kare secimi.
        this.emit("pick", sq);
        return;
      }
      if (this.userShapes.length && !this.persistShapes) { this.userShapes = []; this.drawArrows(); }
      this.keyboardActive = false;
      if (this.premove && !this.ownPiece(sq)) { this.clearPremove(); this.emit("premovecancel"); return; }
      const canMove = this.interactive || this.premoveMode;
      if (!canMove) return;
      if (this.selected && sq !== this.selected && this.targets(this.selected).includes(sq)) {
        this.attempt(this.selected, sq);
        return;
      }
      if (!this.ownPiece(sq)) {
        this.selected = null;
        this.paint();
        return;
      }
      const wasSelected = this.selected === sq;
      this.selected = sq;
      this.paint();
      this.drag = { from: sq, x: e.clientX, y: e.clientY, started: false, wasSelected, pointerId: e.pointerId,
        touch: e.pointerType === "touch" };
      root.setPointerCapture(e.pointerId);
    });
    root.addEventListener("pointermove", (e) => {
      if (this.drag && e.pointerId === this.drag.pointerId) {
        // Basili tutmak surukleme degildir: parmagin titremesi de tasi oynatmamali.
        if (!this.drag.started && Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y) > (this.drag.touch ? 8 : 3)) this.startDrag();
        if (this.drag.started) this.moveDrag(e);
      }
    });
    root.addEventListener("pointerup", (e) => {
      if (this.annoStart && e.button === 2) {
        const to = this.squareAt(e.clientX, e.clientY) || this.annoStart.sq;
        this.toggleShape(this.annoStart.sq, to, this.annoStart.kind);
        this.annoStart = null;
        return;
      }
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      const drag = this.drag;
      this.drag = null;
      if (drag.started) this.endDrag(e, drag);
      else if (drag.wasSelected) { this.selected = null; this.paint(); }
    });
    root.addEventListener("pointercancel", (e) => {
      if (this.drag && e.pointerId !== this.drag.pointerId) return;
      if (this.drag?.started) this.cancelDrag(this.drag);
      this.drag = null;
    });
  }

  startDrag() {
    const drag = this.drag;
    if (!drag || drag.started) return;
    drag.started = true;
    const piece = this.pieces.get(drag.from);
    if (!piece) return;
    drag.piece = piece;
    // Kayma suruyorsa tas parmagin altina hemen gelir: animasyon girdiyi bekletmez.
    piece.el.getAnimations().forEach((a) => a.cancel());
    piece.el.classList.add("dragging");
    piece.el.style.willChange = "transform";
    const ghost = h("img.pc.ghost", { src: piece.el.src, alt: "" });
    ghost.style.transform = piece.el.style.transform;
    this.pieceLayer.insertBefore(ghost, piece.el);
    drag.ghost = ghost;
    drag.shadow = h("div.bd-shadow");
    this.ui.appendChild(drag.shadow);
    animate(piece.el, [{ scale: 1 }, { scale: 1.12 }], { spring: "lift", fill: "forwards" });
  }

  moveDrag(e) {
    const drag = this.drag;
    const rect = this.root.getBoundingClientRect();
    const sqSize = rect.width / 8;
    const offsetY = drag.touch ? sqSize * 0.6 : 0;
    const px = e.clientX - rect.left - sqSize / 2;
    const py = e.clientY - rect.top - sqSize / 2 - offsetY;
    if (drag.piece) drag.piece.el.style.transform = `translate(${px}px, ${py}px)`;
    if (drag.shadow) drag.shadow.style.transform = `translate(${px}px, ${py + sqSize * 0.42}px)`;
    const hover = this.squareAt(e.clientX, e.clientY - offsetY);
    const legal = hover && this.targets(drag.from).includes(hover) ? hover : null;
    if (legal !== this.hoverTarget) { this.hoverTarget = legal; this.paint(); }
  }

  endDrag(e, drag) {
    const rect = this.root.getBoundingClientRect();
    const offsetY = drag.touch ? (rect.width / 8) * 0.6 : 0;
    const to = this.squareAt(e.clientX, e.clientY - offsetY);
    this.hoverTarget = null;
    if (to && to !== drag.from && this.targets(drag.from).includes(to)) {
      this.cleanupDrag(drag, to);
      this.attempt(drag.from, to, true);
    } else {
      this.cancelDrag(drag);
      if (to === drag.from && drag.wasSelected) { this.selected = null; this.paint(); }
    }
  }

  cleanupDrag(drag, to) {
    const piece = drag.piece;
    drag.ghost?.remove();
    drag.shadow?.remove();
    if (!piece) return;
    piece.el.classList.remove("dragging");
    piece.el.style.willChange = "";
    const target = sqXY(to, this.orientation);
    const current = piece.el.style.transform;
    piece.el.style.transform = `translate(${target.x * 100}%, ${target.y * 100}%)`;
    piece.el.getAnimations().forEach((a) => a.cancel());
    animate(piece.el, [{ transform: current, scale: 1.12 }, { transform: piece.el.style.transform, scale: 1 }],
      { spring: "snap" });
  }

  cancelDrag(drag) {
    const piece = drag.piece;
    drag.ghost?.remove();
    drag.shadow?.remove();
    if (!piece) return;
    piece.el.classList.remove("dragging");
    const home = sqXY(drag.from, this.orientation);
    const current = piece.el.style.transform;
    piece.el.style.transform = `translate(${home.x * 100}%, ${home.y * 100}%)`;
    piece.el.getAnimations().forEach((a) => a.cancel());
    animate(piece.el, [{ transform: current, scale: 1.12 }, { transform: piece.el.style.transform, scale: 1 }],
      { spring: "snap" });
  }

  attempt(from, to, dropped = false) {
    const p = this.map[from];
    const promo = p && p.toLowerCase() === "p" && (to[1] === "8" || to[1] === "1");
    this.selected = null;
    if (promo && !this.autoQueen) {
      this.showPromotion(from, to, SYMBOL_COLOR(p));
      return;
    }
    this.commit(`${from}${to}${promo ? "q" : ""}`, dropped);
  }

  commit(uci, dropped) {
    if (!this.interactive && this.premoveMode) {
      this.premove = { from: uci.slice(0, 2), to: uci.slice(2, 4), uci };
      if (dropped) this.returnPiece(uci.slice(0, 2));
      this.paint();
      this.emit("premove", uci);
      return;
    }
    // Iyimser: tas hemen gider; sunucu reddederse geri doner.
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const next = { ...this.map };
    const piece = next[from];
    delete next[from];
    if (piece) next[to] = uci.length > 4 ? (piece === "P" ? uci[4].toUpperCase() : uci[4]) : piece;
    // rok ve gecerken alma gorselleri sunucu FEN'i ile duzelir
    this.optimistic = { map: this.map, fen: this.fen, legal: this.legal, lastMove: this.lastMove };
    this.render(next, !dropped, { from, to });
    if (dropped) this.syncPieceAt(to);
    this.lastMove = { from, to };
    this.legal = {};
    this.paint();
    this.emit("move", uci);
  }

  syncPieceAt(sq) {
    // surukle-birakta tas zaten yerinde; transform'u kesinlestir
    const piece = this.pieces.get(sq);
    if (piece) {
      const { x, y } = sqXY(sq, this.orientation);
      piece.el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
    }
  }

  returnPiece(from) {
    const piece = this.pieces.get(from);
    if (!piece) return;
    const { x, y } = sqXY(from, this.orientation);
    piece.el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  /** Sunucu hamleyi reddederse: iyimser cizimi geri al. */
  revert() {
    if (!this.optimistic) return;
    const { map, fen, legal, lastMove } = this.optimistic;
    this.optimistic = null;
    this.render(map, true, null);
    this.fen = fen;
    this.legal = legal;
    this.lastMove = lastMove;
    this.paint();
  }

  showPromotion(from, to, color) {
    const order = ["q", "r", "b", "n"];
    const labels = { q: "Vezir", r: "Kale", b: "Fil", n: "At" };
    const { x, y } = sqXY(to, this.orientation);
    const down = y === 0;
    const picker = h("div.bd-promo", { role: "listbox", "aria-label": "Terfi" });
    picker.style.left = `${x * 12.5}%`;
    picker.style[down ? "top" : "bottom"] = "0";
    let index = 0;
    // Seciciyi acan dokunusun ardindan tarayici bir "click" daha gonderir ve ilk dugmeye (vezir) duser (#22).
    // Bir secenek ancak isaretci secicinin ustunde basildiysa sayilir; klavye (detail 0) her zaman gecer.
    let pressedHere = false;
    const choose = (piece) => { this.closePromotion(); this.commit(`${from}${to}${piece}`, false); };
    order.forEach((piece, i) => {
      const btn = h("button.bd-promo-opt", { role: "option", "aria-label": labels[piece], title: labels[piece],
        onclick: (e) => { e.stopPropagation(); if (e.detail > 0 && !pressedHere) return; choose(piece); } },
      h("img", { src: `/static/pieces/${color}${piece.toUpperCase()}.svg`, alt: "" }));
      picker.appendChild(btn);
      animate(btn, [{ opacity: 0, transform: `translateY(${down ? -20 : 20}px)` }, { opacity: 1, transform: "none" }],
        { duration: 160, delay: i * 30, easing: "cubic-bezier(.05,.7,.1,1)" });
    });
    const keys = (e) => {
      const map = { v: "q", q: "q", k: "r", r: "r", f: "b", b: "b", a: "n", n: "n" };
      if (map[e.key?.toLowerCase()]) { e.preventDefault(); choose(map[e.key.toLowerCase()]); }
      else if (e.key === "Escape") { e.preventDefault(); this.cancelPromotion(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        index = (index + (e.key === "ArrowDown" ? 1 : 3)) % 4;
        picker.children[index].focus();
      }
    };
    picker.addEventListener("keydown", keys);
    picker.addEventListener("pointerdown", (e) => { e.stopPropagation(); pressedHere = true; });
    this.promotion = { picker, keys, from };
    this.root.classList.add("dim");
    this.ui.appendChild(picker);
    setTimeout(() => picker.children[0].focus(), 10);
  }

  cancelPromotion() {
    const from = this.promotion?.from;
    this.closePromotion();
    if (from) this.returnPiece(from);
    this.paint();
  }

  closePromotion() {
    if (!this.promotion) return;
    this.promotion.picker.remove();
    this.promotion = null;
    this.root.classList.remove("dim");
  }

  // ------------------------------------------------------------ on-hamle

  enablePremove(color) {
    this.premoveMode = true;
    this.premoveColor = color;
  }

  disablePremove() {
    this.premoveMode = false;
  }

  clearPremove(flash = false) {
    if (flash && this.premove) {
      [this.premove.from, this.premove.to].forEach((sq) => this.flash(sq, "warn"));
    }
    this.premove = null;
    this.paint();
  }

  // ------------------------------------------------------------ kullanici sekilleri

  toggleShape(from, to, kind) {
    const same = (s) => (from === to ? s.circle === from : s.from === from && s.to === to);
    const existing = this.userShapes.findIndex(same);
    if (existing >= 0) this.userShapes.splice(existing, 1);
    else this.userShapes.push(from === to ? { circle: from, kind } : { from, to, kind });
    this.drawArrows();
    this.emit("annotate", this.userShapes);
  }

  setUserShapes(shapes, persist = false) {
    this.userShapes = shapes || [];
    this.persistShapes = persist;
    this.drawArrows();
  }

  // ------------------------------------------------------------ klavye

  bindKeyboard() {
    this.root.addEventListener("focus", () => { this.keyboardActive = true; this.paint(); });
    this.root.addEventListener("blur", () => { this.keyboardActive = false; this.paint(); });
    this.root.addEventListener("keydown", (e) => {
      const arrows = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
      if (arrows[e.key] && !e.altKey && !e.metaKey && !e.ctrlKey && (this.interactive || this.premoveMode || this.pickMode)) {
        e.preventDefault();
        e.stopPropagation();
        let [df, dr] = arrows[e.key];
        if (this.orientation === "black") { df = -df; dr = -dr; }
        const f = Math.max(0, Math.min(7, FILES.indexOf(this.cursor[0]) + df));
        const r = Math.max(1, Math.min(8, Number(this.cursor[1]) + dr));
        this.cursor = `${FILES[f]}${r}`;
        this.keyboardActive = true;
        this.paint();
        this.announce(`${this.cursor}, ${this.map[this.cursor] ? PIECE_TR[this.map[this.cursor].toLowerCase()] : "boş"}`);
      } else if ((e.key === "Enter" || e.key === " ") && this.pickMode) {
        // Kare secme modu klavyeyle de calisir: imlecteki kare secilir.
        e.preventDefault();
        e.stopPropagation();
        this.emit("pick", this.cursor);
      } else if ((e.key === "Enter" || e.key === " ") && (this.interactive || this.premoveMode)) {
        e.preventDefault();
        e.stopPropagation();
        if (this.selected && this.targets(this.selected).includes(this.cursor)) {
          this.attempt(this.selected, this.cursor);
        } else if (this.ownPiece(this.cursor)) {
          this.selected = this.cursor;
          const first = this.targets(this.cursor)[0];
          if (first) this.cursor = first;
          this.paint();
          this.announce(`${this.selected} seçildi; ${this.targets(this.selected).length} yasal hamle`);
        }
      } else if (e.key === "Escape" && this.selected) {
        e.preventDefault();
        e.stopPropagation();
        this.selected = null;
        this.paint();
      }
    });
  }

  announce(text) {
    const live = document.getElementById("announcer");
    if (!live) return;
    clearTimeout(this.announceTimer);
    this.announceTimer = setTimeout(() => { live.textContent = text; }, 150);
  }

  /** Hamle duyurusu: "Sen: at f3'e." Turkce ekleri rakamin okunusuna gore. */
  announceMove(who, piece, from, to, capture, check) {
    const name = PIECE_TR[(piece || "p").toLowerCase()];
    let text = capture ? `${who}: ${sqLoc(from)}ki ${name} ${to} karesini alır.` : `${who}: ${name} ${sqDat(to)}.`;
    if (check) text += " Şah!";
    this.announce(text);
  }

  destroy() {
    this.ro?.disconnect();
    this.container.replaceChildren();
  }
}

/** Cizim masasi izgarasi: kareler arasi kil cizgiler ve kesisim artilari (tek statik SVG). */
function gridLines() {
  let lines = "";
  let crosses = "";
  for (let i = 1; i < 8; i++) {
    lines += `M${i},0V8M0,${i}H8`;
    for (let j = 1; j < 8; j++) crosses += `M${i - 0.13},${j}H${i + 0.13}M${i},${j - 0.13}V${j + 0.13}`;
  }
  return svg("svg", { class: "bd-lines", viewBox: "0 0 8 8", preserveAspectRatio: "none", "aria-hidden": "true" },
    svg("path", { class: "ln", d: lines, "vector-effect": "non-scaling-stroke" }),
    svg("path", { class: "cr", d: crosses, "vector-effect": "non-scaling-stroke" }));
}

function reticleShape({ x, y }, color) {
  const a = 0.24;
  const p = 0.06;
  const d = [
    `M${x + p},${y + p + a} V${y + p} H${x + p + a}`,
    `M${x + 1 - p - a},${y + p} H${x + 1 - p} V${y + p + a}`,
    `M${x + 1 - p},${y + 1 - p - a} V${y + 1 - p} H${x + 1 - p - a}`,
    `M${x + p + a},${y + 1 - p} H${x + p} V${y + 1 - p - a}`,
  ].join(" ");
  return svg("path", { d, fill: "none", stroke: color, "stroke-width": 0.05, "stroke-linecap": "square" });
}

/** On-hamle icin yaklasik hedefler (yasallik bilinmez; yalnizca geometri). */
function pseudoTargets(map, from) {
  const p = map[from];
  if (!p) return [];
  const f = FILES.indexOf(from[0]);
  const r = Number(from[1]);
  const out = [];
  const add = (df, dr) => {
    const nf = f + df, nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 1 && nr <= 8) out.push(`${FILES[nf]}${nr}`);
  };
  const ray = (dirs) => {
    for (const [df, dr] of dirs) {
      for (let i = 1; i < 8; i++) {
        const nf = f + df * i, nr = r + dr * i;
        if (nf < 0 || nf > 7 || nr < 1 || nr > 8) break;
        const sq = `${FILES[nf]}${nr}`;
        out.push(sq);
        if (map[sq] && sq !== from) break;
      }
    }
  };
  switch (p.toLowerCase()) {
    case "p": {
      const dir = p === "P" ? 1 : -1;
      add(0, dir); add(-1, dir); add(1, dir);
      if ((p === "P" && r === 2) || (p === "p" && r === 7)) add(0, 2 * dir);
      break;
    }
    case "n": [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]].forEach(([a, b]) => add(a, b)); break;
    case "b": ray([[1, 1], [1, -1], [-1, 1], [-1, -1]]); break;
    case "r": ray([[1, 0], [-1, 0], [0, 1], [0, -1]]); break;
    case "q": ray([[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]); break;
    case "k": [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([a, b]) => add(a, b));
      add(2, 0); add(-2, 0); break;
    default: break;
  }
  return out;
}

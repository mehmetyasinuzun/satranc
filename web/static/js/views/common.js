// Gorunumlerin ortak parcalari: kisayol kapsami, yapraklar, oyuncu plakasi,
// tahta sahnesi, hamle sesi, kivilcim grafigi, is karti.

import { setEngineThinking } from "../shell.js";
import { h, svg, icon, monoTile, setTextFilter } from "../ui/dom.js";
import { hotkeys } from "../core/hotkeys.js";
import { api, watchJob } from "../core/api.js";
import { store, setting } from "../core/store.js";
import { clock, hueOf, monogram, num, pct, san as sanFmt, sanInText, plyLabel } from "../core/format.js";
import { Board } from "../board/board.js";
import { EvalBar, materialFor } from "../board/extras.js";
import { sound } from "../ui/sound.js";
import { toast } from "../ui/overlays.js";
import { navigate } from "../core/router.js";

/** Gorunume ait kisayollar ve basili-tut tuslari; unmount'ta hepsi kalkar. */
export function keyScope(view) {
  hotkeys.clearScope(view);
  const removers = [];
  return {
    key(combo, fn, desc = "", when = null) { removers.push(hotkeys.add(view, combo, fn, desc, when)); },
    hold(combo, down, up) { removers.push(hotkeys.hold(combo, down, up)); },
    dispose() { removers.splice(0).forEach((r) => r()); },
  };
}

export function sheet(label, body = [], { right = null, cls = "", id = null } = {}) {
  return h(`section.sheet${cls ? `.${cls.split(" ").join(".")}` : ""}`, { id },
    label ? h("header.sheet-head", {}, h("div.micro", {}, label), right) : null,
    body);
}

export function sectionTitle(text, right = null) {
  return h("div.section-title", {}, h("h2", {}, text), h("div.line"), right);
}

export function emptyState(title, text, actions = []) {
  return h("div.empty.appear", {},
    h("div.micro", { style: { marginBottom: "10px" } }, title),
    h("p.prose", {}, text),
    actions.length ? h("div.row", { style: { justifyContent: "center" } }, actions) : null);
}

export function skeleton(lines = 4) {
  return h("div.sheet", {}, Array.from({ length: lines }, (_, i) =>
    h(`div.skel.${["w80", "w60", "w40", "w80"][i % 4]}`)));
}

export function resultKind(score) {
  if (score === null || score === undefined) return "open";
  return score >= 1 ? "win" : score <= 0 ? "loss" : "draw";
}

export function resultBadge(score) {
  const kind = resultKind(score);
  return h(`span.res.${kind}`, {}, { win: "Galibiyet", loss: "Mağlubiyet", draw: "Beraberlik", open: "Sürüyor" }[kind]);
}

/** SAN'dan uygun tahta sesi. */
export function moveSound(sanText, own = true, to = null, piece = null) {
  if (!sanText) return;
  if (sanText.includes("=")) sound.promote();
  else if (sanText.startsWith("O-O")) sound.castle({ own });
  else if (sanText.includes("x")) sound.capture({ to, own });
  else sound.move({ piece: piece || (/^[KQRBN]/.test(sanText) ? sanText[0].toLowerCase() : "p"), to, own });
  if (sanText.includes("+") || sanText.includes("#")) setTimeout(() => sound.check(), 90);
}

export function fmtSan(text) {
  return sanFmt(text, setting("notation"));
}

// Sunucudan gelen cumlelerdeki hamleler de (Qg4, Bxg7) hamle listesiyle ayni gosterimde yazilsin.
setTextFilter((text) => sanInText(text, setting("notation")));

/** Kivilcim cizgisi (oyuncu acisindan kazanma olasiligi). */
/** Oyun kod adi: kelime + oyunun kritik karesi (ne oldugu yazili). */
export function opCode(codename) {
  const [word, square] = String(codename || "").split("·");
  return h("span.code", { title: square ? `Kod adı ${word}; oyunun kırıldığı kare ${square}` : `Kod adı ${word}` },
    word, square ? h("small.code-sq", {}, `kritik kare ${square}`) : null);
}

/** Isabet yuzdesi, altinda ne oldugu. */
export function accCell(accuracy, cls = "span.mono") {
  return h(`${cls}.acc-cell`, {}, accuracy !== null && accuracy !== undefined ? pct(accuracy, 0) : "—",
    h("small", {}, "isabet"));
}

export function sparkline(values, { width = 84, height = 22, zero = 50, cls = "" } = {}) {
  const el = svg("svg", { class: `spark ${cls}`, width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
  if (!values || values.length < 2) return el;
  const min = 0;
  const max = 100;
  const x = (i) => (i / (values.length - 1)) * width;
  const y = (v) => height - ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * height;
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  el.append(
    svg("line", { class: "zero", x1: 0, x2: width, y1: y(zero), y2: y(zero) }),
    svg("path", { class: "area", d: `${d} L${width},${y(zero)} L0,${y(zero)} Z` }),
    svg("path", { class: "line", d }),
  );
  return el;
}

/** Sunucunun kucuk egri (cp, beyaz acisi) -> kullanici acisindan kazanma yuzdesi. */
export function curveToWp(curve, userColor) {
  return (curve || []).map((cp) => {
    const c = Math.max(-1000, Math.min(1000, cp));
    const wp = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
    return userColor === "black" ? 100 - wp : wp;
  });
}

// ---------------------------------------------------------------- plaka

const ENGINE_FACE = "M4 6h12v9H4zM7 9.5h1.5M11.5 9.5H13M7.5 12.5h5M10 3v3M3 9v3M17 9v3";

export function nameplate({ name, sub = "", color = "white", engine = false, tag = null, lang = null } = {}) {
  const face = engine
    ? h("span.engine-face", {}, svg("svg", { viewBox: "0 0 20 20" }, svg("path", { d: ENGINE_FACE })))
    : monoTile(monogram(name), hueOf(name));
  // Turkce buyuk harf donusumu "Stockfish"i "STOCKFİSH" yapar; marka adi Ingilizce isaretlenir.
  // Dusman adlari da (Magic Hound) Ingilizce: buyuk harfe cevrilirken "İ" olmasin.
  const who = h("span.who", { lang: engine ? "en" : lang }, name);
  const meta = h("span.meta", {}, sub);
  const material = h("span.material");
  const think = h("span.think-slot");
  const clockEl = h("div.clock.hidden", { role: "timer", "aria-live": "off" });
  // np-dost / np-hasim: oyun ekraninda iki tarafin kimligi kenar rengiyle ayrilir (play.css).
  const el = h(`div.nameplate${tag?.kind ? `.np-${tag.kind}` : ""}`, {}, face,
    h("div.np-body", {},
      h("div.row.tight", {}, who, tag ? h(`span.tag.${tag.kind || ""}`, {}, tag.text) : null, think),
      h("div.row.tight", {}, meta, material)),
    h("span.spacer"), clockEl);
  let lowWarned = false;
  return {
    el,
    color,
    setName(text, subText = "") { who.textContent = text; meta.textContent = subText; },
    setTurn(on) { el.classList.toggle("turn", !!on); },
    setThinking(on) {
      setEngineThinking(on);
      think.replaceChildren(on ? svg("svg", { class: "think-ring", viewBox: "0 0 20 20" },
        svg("circle", { class: "track", cx: 10, cy: 10, r: 7 }), svg("circle", { class: "arc", cx: 10, cy: 10, r: 7 })) : "");
    },
    setMaterial(fen) {
      const { captured, diff } = materialFor(fen, color);
      material.replaceChildren(...captured.slice(0, 15).map((p) => h("img", { src: `/static/pieces/${p}.svg`, alt: "" })),
        diff > 0 ? h("span", { style: { marginLeft: "4px" } }, `+${diff}`) : "");
    },
    setClock(ms, running = false) {
      if (ms === null || ms === undefined) { clockEl.classList.add("hidden"); return; }
      clockEl.classList.remove("hidden");
      clockEl.textContent = clock(ms);
      clockEl.classList.toggle("running", running);
      const low = ms < 20000;
      clockEl.classList.toggle("low", low);
      if (low && running && !lowWarned) { lowWarned = true; sound.lowTime(); }
      if (!low) lowWarned = false;
    },
  };
}

// ---------------------------------------------------------------- tahta sahnesi

/**
 * Tahta + degerlendirme cubugu + iki plaka. Plakalar yonelime gore yer degistirir.
 * ``plates`` = {white: nameplate, black: nameplate}
 */
export function boardStage(container, { orientation = "white", interactive = false, evalbar = true,
  plates = null, premove = false } = {}) {
  const holder = h("div.bd-holder");
  const stage = h("div.board-stage", {});
  const bar = evalbar ? new EvalBar(orientation) : null;
  if (bar) stage.appendChild(bar.el);
  stage.appendChild(holder);
  const top = h("div.plate-slot");
  const bottom = h("div.plate-slot");
  container.append(top, stage, bottom);
  const board = new Board(holder, {
    orientation, interactive, premove,
    coords: setting("coords"), autoQueen: setting("autoQueen"),
  });
  const api_ = {
    board, bar, stage, holder,
    orientation,
    placePlates() {
      if (!plates) return;
      const o = board.orientation;
      top.replaceChildren(plates[o === "white" ? "black" : "white"].el);
      bottom.replaceChildren(plates[o].el);
    },
    flip() {
      board.flip();
      this.orientation = board.orientation;
      this.placePlates();
      if (bar && this.lastCp !== undefined) bar.set(this.lastCp, board.orientation);
    },
    setEval(cpWhite) {
      if (!bar || cpWhite === null || cpWhite === undefined) return;
      this.lastCp = cpWhite;
      bar.set(cpWhite, board.orientation);
    },
  };
  // Cubuk yuksekligi tahtaya, plakalarin genisligi tahta + cubuga esitlenir.
  const syncStage = () => {
    if (!board.size) return;
    bar?.height(board.size);
    const gutter = holder.classList.contains("coords-outside") ? 18 : 0;
    container.style.setProperty("--stage-w", `${board.size + gutter + (bar ? 24 : 0)}px`);
  };
  const ro = new ResizeObserver(() => requestAnimationFrame(syncStage));
  ro.observe(holder);
  // Pencere daralinca / telefon donunce tahta yeniden olculur. Yalniz ResizeObserver + rAF'e
  // guvenilmez: sekme arka plandayken rAF calismaz ve tahta eski (masaustu) boyunda kirpilir.
  // Olcum dogrudan yapilir; oyun durumu, bekleyen soru ve secili tas yerinde kalir.
  const refit = () => {
    if (!holder.isConnected) { detach(); return; }
    board.fit();
    syncStage();
  };
  const onVisible = () => { if (!document.hidden) refit(); };
  window.addEventListener("resize", refit);
  window.addEventListener("orientationchange", refit);
  window.visualViewport?.addEventListener("resize", refit);
  document.addEventListener("visibilitychange", onVisible);
  function detach() {
    window.removeEventListener("resize", refit);
    window.removeEventListener("orientationchange", refit);
    window.visualViewport?.removeEventListener("resize", refit);
    document.removeEventListener("visibilitychange", onVisible);
    ro.disconnect();
  }
  const destroyBoard = board.destroy?.bind(board);
  board.destroy = () => { detach(); destroyBoard?.(); };
  board.on("flip", () => { api_.orientation = board.orientation; api_.placePlates(); });
  api_.placePlates();
  // Ilk olcum hemen: tahta ilk karede son boyunda cizilir (ResizeObserver + rAF bir kare gecikir).
  if (holder.isConnected) refit();
  return api_;
}

// ---------------------------------------------------------------- hamle listesi

/**
 * Iki sutunlu hamle listesi. ``moves`` = [{san, cls?, loss?, book?}], ilk ply = startPly+1.
 * onPick(index) -> index 0..n (0 = baslangic).
 */
export function moveList({ onPick = null, startPly = 0 } = {}) {
  const el = h("div.movelist", { "aria-label": "Hamleler" });
  let items = [];
  let current = -1;
  return {
    el,
    render(moves, { cursor = moves.length, animateLast = false, bookExit = null } = {}) {
      el.replaceChildren();
      items = [];
      const firstPly = startPly + 1;
      const blackFirst = firstPly % 2 === 0;
      if (blackFirst && moves.length) {
        el.append(h("div.no", {}, `${Math.floor(firstPly / 2)}.`), h("div.mv.empty", {}, "…"));
      }
      moves.forEach((m, i) => {
        const ply = firstPly + i;
        if (ply % 2 === 1) el.appendChild(h("div.no", {}, `${(ply + 1) / 2}.`));
        const cls = m.cls ? `cls-${m.cls}` : "";
        const btn = h(`button.mv${m.book ? ".book" : ""}${cls ? `.${cls}` : ""}`, {
          onclick: () => onPick?.(i + 1),
          "aria-label": `${plyLabel(ply)} ${m.san}${m.label ? `, ${m.label}` : ""}`,
        }, h("span", {}, fmtSan(m.san)), m.symbol ? h("span.sym", {}, m.symbol) : null,
        m.loss ? h("span.loss", { style: { width: `${Math.min(100, m.loss * 2.2)}%` } }) : null);
        if (animateLast && i === moves.length - 1) btn.classList.add("new");
        el.appendChild(btn);
        items.push(btn);
        // Kitap sonu bandi satir sonuna (siyahin hamlesinden sonra) girer; satir ortasina girerse izgara kayar.
        const exitRowEnd = bookExit ? (bookExit - 1) + ((bookExit - 1) % 2) : null;
        if (exitRowEnd && ply === exitRowEnd && i < moves.length - 1) {
          el.appendChild(h("div.bracket", {}, "kitap sonu"));
        }
      });
      this.setCursor(cursor);
    },
    setCursor(index) {
      if (items[current - 1]) { items[current - 1].classList.remove("current"); items[current - 1].removeAttribute("aria-current"); }
      current = index;
      const item = items[index - 1];
      if (item) {
        item.classList.add("current");
        item.setAttribute("aria-current", "step");
        const top = item.offsetTop - el.offsetTop;
        if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - 32) el.scrollTop = top - el.clientHeight / 2;
      } else if (index === 0) el.scrollTop = 0;
    },
  };
}

// ---------------------------------------------------------------- is karti

const JOB_KIND = { import: "Toplama", puzzles: "Tatbikat", reanalyze: "Derin analiz", finish: "Oyun analizi" };

export function jobCard(job, { onCancel = null } = {}) {
  const bar = h("span", { style: { transform: `scaleX(${job.progress || 0})` } });
  const msg = h("div.msg", {}, job.message || "");
  const title = h("div.title", {}, job.title);
  const status = h("div.row.tight", {},
    h("span.micro", {}, JOB_KIND[job.kind] || job.kind),
    job.status === "running" || job.status === "queued" || job.status === "cancelling"
      ? h("button.btn.sm.ghost", { onclick: async () => {
        try { await api.post(`/api/jobs/${job.id}/cancel`); onCancel?.(); } catch (e) { toast(e.message, "error"); }
      } }, "Durdur") : null);
  const el = h(`div.job.${job.status}`, {}, title, status, h("div.progress", {}, bar), msg);
  return {
    el,
    update(next) {
      el.className = `job ${next.status}`;
      bar.style.transform = `scaleX(${next.status === "done" ? 1 : next.progress || 0})`;
      const counter = next.total ? ` · ${next.current}/${next.total}${next.current_label ? ` · ${next.current_label}` : ""}` : "";
      msg.textContent = next.status === "error" ? next.error || "Hata" : `${next.result?.message || next.message || ""}${next.status === "running" ? counter : ""}`;
      if (!["running", "queued", "cancelling"].includes(next.status)) status.lastChild?.remove?.();
    },
  };
}

/** Isi izler; bitince ``onDone(job)``. Kart verilirse gunceller. */
export function followJob(job, { card = null, onDone = null, onError = null, toastDone = true } = {}) {
  return watchJob(job.id, (next) => {
    card?.update(next);
    if (next.status === "done") {
      if (toastDone && next.result?.message) toast(next.result.message, "success");
      onDone?.(next);
    } else if (next.status === "error") {
      toast(next.error || "İşlem tamamlanamadı.", "error");
      onError?.(next);
    } else if (next.status === "cancelled") {
      toast("İşlem durduruldu.", "info");
      onError?.(next);
    }
  });
}

export function goPuzzles(params = {}) {
  navigate("bulmaca", [], params);
}

export function profileName() {
  return store.get("profile")?.name || "Sen";
}

export { num, pct, icon };

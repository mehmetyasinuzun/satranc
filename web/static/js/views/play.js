// Oyna: gorev emri (kurulum) ve canli oyun.
// Kullanici cogunlukla burada oynar: saat, on-hamle, kitap geri bildirimi,
// kademeli ipucu, oyun sonu muhru ve otomatik analiz.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { translateQuery } from "../core/fold.js";
import { store, setting, saveSetting, remember, recall } from "../core/store.js";
import { navigate } from "../core/router.js";
import { num, plyLabel } from "../core/format.js";
import { toast, confirm, tooltip } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { animate, stampIn, reduced } from "../ui/motion.js";
import { miniBoard } from "../board/extras.js";
import { parseFen } from "../board/board.js";
import { keyScope, sheet, nameplate, boardStage, moveList, moveSound, fmtSan, followJob, jobCard, emptyState } from "./common.js";

let keys = null;
let ctx = null;        // canli oyun durumu
let el = null;

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("oyna");
  if (args[0]) await mountGame(Number(args[0]));
  else await mountSetup(query);
}

export async function update(args, query, keyChanged) {
  if (!keyChanged) return;
  unmount();
  el.replaceChildren();
  await mount(el, args, query);
}

export function unmount() {
  keys?.dispose();
  if (ctx) {
    clearInterval(ctx.timer);
    ctx.stopJob?.();
    ctx.disposed = true;
    ctx.stage?.board.destroy();
  }
  ctx = null;
}

// ====================================================================== kurulum

function strengths() {
  return store.get("meta")?.strengths || [];
}

function movetimeFor(elo) {
  if (!elo) return 1200;
  if (elo < 1500) return 300;
  if (elo < 2100) return 550;
  return 900;
}

async function mountSetup(query) {
  const meta = store.get("meta") || {};
  const saved = recall("playSetup", {});
  const engineElo = setting("engineElo") || 1500;
  const list = strengths();
  const nearest = (elo) => {
    let best = 0;
    list.forEach((s, i) => { if (s.elo && Math.abs(s.elo - elo) < Math.abs((list[best].elo || 9999) - elo)) best = i; });
    return best;
  };
  const form = {
    color: query.renk || saved.color || "white",
    strength: saved.strength ?? nearest(engineElo),
    tc: saved.tc || "none",
    mode: query.hat || query.acilis ? "opening" : saved.mode || "free",
    goal: null,
    assisted: false,
    fen: query.fen || null,
  };
  if (query.hat) {
    const uci = query.hat.split(/\s+/).filter(Boolean);
    form.goal = { uci, name: query.ad || "Seçilen hat", line: query.satir || "", side: uci.length % 2 === 1 ? "white" : "black" };
  }

  const active = (store.get("state")?.active_games || [])[0];
  const head = h("div.view-head", {},
    h("h1.view-title", {}, "Görev emri"),
    h("span.view-sub", {}, "Motora karşı oyun. Bitince her hamle Stockfish ile incelenir ve profiline işlenir."));

  // --- 1 taraf
  const sideButtons = [
    ["white", "Beyaz", [h("img", { src: "/static/pieces/wK.svg", alt: "" })]],
    ["black", "Siyah", [h("img", { src: "/static/pieces/bK.svg", alt: "" })]],
    ["random", "Rastgele", [h("span.split-king", {}, h("img", { src: "/static/pieces/wK.svg", alt: "" }), h("img", { src: "/static/pieces/bK.svg", alt: "" }))]],
  ].map(([key, label, art]) => h("button", { "aria-pressed": String(form.color === key), onclick: () => {
    form.color = key; sideButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key))); sound.tick(); refresh();
  }, "data-key": key }, art, h("span", {}, label)));

  // --- 2 guc
  const readout = h("div.figure");
  const label = h("span.faint");
  const advice = h("div.small.faint");
  const slider = h("input", { type: "range", min: 0, max: list.length - 1, step: 1, value: form.strength,
    "aria-label": "Motor gücü" });
  slider.addEventListener("input", () => { form.strength = Number(slider.value); sound.tick(); refresh(); });

  // --- 3 zaman
  const tcButtons = (meta.time_controls || []).map((tc) => h("button", { "aria-pressed": String(form.tc === tc.key),
    "data-key": tc.key, onclick: () => {
      form.tc = tc.key; tcButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === tc.key))); sound.tick(); refresh();
    } }, h("b", {}, tc.key === "none" ? "∞" : tc.key), h("span", {}, tc.key === "none" ? "Süresiz" : tc.label.split(" ")[1])));

  // --- 4 gorev turu
  const modeSeg = h("div.seg", { role: "group", "aria-label": "Görev türü" });
  const modeBody = h("div");
  const setMode = (mode) => {
    form.mode = mode;
    modeSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    renderMode();
    refresh();
  };
  for (const [mode, text] of [["free", "Serbest oyun"], ["opening", "Açılış antrenmanı"]]) {
    modeSeg.appendChild(h("button", { "data-mode": mode, "aria-pressed": String(form.mode === mode), onclick: () => setMode(mode) }, text));
  }
  let repertoires = [];
  api.get("/api/repertoire").then((r) => { repertoires = r.repertoires || []; renderMode(); }).catch(() => {});

  function renderMode() {
    if (form.mode !== "opening") {
      modeBody.replaceChildren(h("p.small.faint", { style: { marginTop: "8px" } },
        "Motor kendi seviyesinde oynar. Açılıştan sonra teori dışına çıktığın an kayda geçer."));
      return;
    }
    const input = h("input", { type: "search", placeholder: "Açılış ara: Sicilya Najdorf, İtalyan, London…",
      value: form.goal?.name && !query.hat ? "" : "", "aria-label": "Açılış ara" });
    const results = h("div.opening-results", { role: "listbox" });
    let timer = null;
    let activeIndex = -1;
    const pick = (item) => {
      form.goal = { uci: item.uci, name: item.name, line: item.line, side: item.side, eco: item.eco };
      if (form.color === "random") {
        form.color = item.side;
        sideButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === item.side)));
      }
      results.replaceChildren();
      input.value = "";
      sound.tick();
      renderMode();
      refresh();
    };
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { results.replaceChildren(); return; }
      timer = setTimeout(async () => {
        try {
          const { results: found } = await api.get(`/api/repertoire/search${qs({ q: translateQuery(q), limit: 12 })}`, { key: "op-search" });
          activeIndex = -1;
          results.replaceChildren(...found.map((r) => h("button", { role: "option", onclick: () => pick(r) },
            h("span.eco", {}, r.eco || ""), h("span", {}, r.name), h("span.line", {}, r.line))));
          if (!found.length) results.appendChild(h("div.small.faint", { style: { padding: "8px 10px" } }, "Eşleşen açılış yok."));
          results._items = found;
        } catch (e) { if (e.name !== "AbortError") toast(e.message, "error"); }
      }, 160);
    });
    input.addEventListener("keydown", (e) => {
      const buttons = [...results.querySelectorAll("button")];
      if (!buttons.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        activeIndex = (activeIndex + (e.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length;
        buttons.forEach((b, i) => b.classList.toggle("active", i === activeIndex));
        buttons[activeIndex].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && activeIndex >= 0) {
        e.preventDefault();
        pick(results._items[activeIndex]);
      }
    });
    const goal = form.goal ? h("div.goal-card", { style: { marginTop: "10px" } },
      h("div.row.between", {}, h("div", {}, h("div.micro", {}, `Rota · ${form.goal.eco || ""}`), h("b", {}, form.goal.name)),
        h("button.btn.sm.ghost", { onclick: () => { form.goal = null; renderMode(); refresh(); } }, "Kaldır")),
      h("div.route", { style: { marginTop: "6px" } }, form.goal.line || ""),
      h("p.small.faint", { style: { margin: "6px 0 0" } },
        "Motor hedef hatta iş birliği yapar; senin hamlelerin kontrol edilir. Hat bitince serbest oyun başlar.")) : null;
    const repChips = repertoires.length ? h("div", { style: { marginTop: "10px" } },
      h("div.micro", { style: { marginBottom: "6px" } }, "Repertuarından"),
      h("div.chips", {}, repertoires.slice(0, 6).map((r) => h("button.chip", { onclick: async () => {
        try {
          const { lines } = await api.get(`/api/repertoire/${r.id}/lines`);
          const longest = (lines || []).reduce((a, b) => (b.plies.length > (a?.plies.length || 0) ? b : a), null);
          if (!longest) { toast("Bu repertuarda hat yok.", "info"); return; }
          const uci = longest.plies.map((p) => p.uci);
          const san = longest.plies.map((p) => p.san);
          pick({ uci, name: r.name, side: r.color, eco: "",
            line: san.map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}.${s}` : s)).join(" ") });
          form.color = r.color;
          sideButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === r.color)));
          refresh();
        } catch (e) { toast(e.message, "error"); }
      } }, h("span", { style: { width: "8px", height: "8px", background: r.color === "white" ? "#EDE6D6" : "#1C1F24",
        boxShadow: "0 0 0 1px var(--line-3)" } }), r.name)))) : null;
    modeBody.replaceChildren(h("div.opening-search", { style: { marginTop: "10px" } }, input, results), goal, repChips);
  }

  // --- 5 secenekler
  const assisted = h("input", { type: "checkbox" });
  assisted.addEventListener("change", () => { form.assisted = assisted.checked; refresh(); });

  // --- ozet
  const previewBoard = h("div");
  const summary = h("dl.kv");
  const start = h("button.btn.primary.lg.wide", { onclick: () => begin() }, "Göreve başla", h("span.kbd", {}, "⏎"));
  const fenNote = form.fen ? h("div.notice.warn", {}, icon("pin", "sm"),
    h("div", {}, "Özel pozisyondan başlıyor. Bu oyun yardımlı sayılır ve profil ölçümüne katılmaz.")) : null;

  function refresh() {
    const s = list[form.strength] || {};
    readout.textContent = s.elo ? String(s.elo) : "MAKS";
    label.textContent = s.label || "";
    const mine = store.get("profile")?.rating_estimate;
    const gap = s.elo && mine ? s.elo - mine : null;
    advice.textContent = gap === null ? (s.elo ? "" : "Stockfish sınırsız: öğrenmekten çok sınamak için.")
      : gap > 300 ? "Senden belirgin güçlü: savunma ve sabır çalışması."
        : gap < -300 ? "Senden zayıf: dönüştürme tekniği ve kazanılmış oyunu bitirme çalışması."
          : "Seviyene yakın: en öğretici aralık.";
    const tc = (meta.time_controls || []).find((t) => t.key === form.tc);
    const fen = form.goal ? fenAfter(form.goal.uci) : form.fen || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const orient = form.color === "black" ? "black" : "white";
    previewBoard.replaceChildren(miniBoard(fen, { size: 268, orientation: orient }));
    summary.replaceChildren(
      h("dt", {}, "Taraf"), h("dd", {}, { white: "Beyaz", black: "Siyah", random: "Rastgele" }[form.color]),
      h("dt", {}, "Rakip"), h("dd", {}, `Stockfish ${s.elo || "tam güç"} · ${s.label || ""}`),
      h("dt", {}, "Zaman"), h("dd", {}, tc?.key === "none" ? "Süresiz" : tc?.label || ""),
      h("dt", {}, "Görev"), h("dd", {}, form.mode === "opening" ? (form.goal ? form.goal.name : "açılış seçilmedi") : "Serbest"),
      h("dt", {}, "Ölçüm"), h("dd", {}, form.assisted || form.fen ? "profile sayılmaz" : "profile işlenir"));
    start.disabled = form.mode === "opening" && !form.goal;
  }

  async function begin() {
    if (start.disabled) return;
    const s = list[form.strength] || {};
    const tc = (meta.time_controls || []).find((t) => t.key === form.tc) || {};
    start.disabled = true;
    remember("playSetup", { color: form.color, strength: form.strength, tc: form.tc, mode: form.mode });
    try {
      const state = await api.post("/api/play/new", {
        color: form.color, elo: s.elo ?? null, movetime_ms: movetimeFor(s.elo),
        mode: form.mode, opening_uci: form.mode === "opening" ? form.goal?.uci : null,
        base_sec: tc.base || null, inc_sec: tc.inc || 0, start_fen: form.fen, assisted: form.assisted,
      });
      if (s.elo) saveSetting("engineElo", s.elo);
      sound.whoosh();
      navigate("oyna", [String(state.live_id)]);
    } catch (e) {
      start.disabled = false;
      toast(e.message, "error");
    }
  }

  const step = (n, title, body) => h("div.order-step", {}, h("div.idx", {}, String(n).padStart(2, "0")),
    h("div.body", {}, h("div.micro", {}, title), body));

  el.append(head,
    active ? h("div.resume", {}, icon("oyna"), h("div.grow", {}, h("b", {}, "Yarım kalan oyunun var"),
      h("div.small.faint", {}, `${active.ply} yarım hamle · ${active.opening_goal || "serbest oyun"}`)),
    h("button.btn", { onclick: async () => {
      if (!(await confirm("Oyunu bırak", "Yarım oyun terk edilmiş sayılır (sonuç kaydedilmez).", { ok: "Bırak", danger: true }))) return;
      await api.del(`/api/play/${active.id}`);
      const { refreshState } = await import("../main.js");
      await refreshState();
      update([], query, true);
    } }, "Bırak"),
    h("button.btn.primary", { onclick: () => navigate("oyna", [String(active.id)]) }, "Devam et")) : null,
    h("div.orders.appear", {},
      h("div.form", {},
        step(1, "Taraf", h("div.side-pick", {}, sideButtons)),
        step(2, "Rakip gücü", h("div.strength", {}, h("div.readout", {}, readout, label), slider,
          scaleFor(list), advice)),
        step(3, "Zaman", h("div.tc-grid", {}, tcButtons)),
        step(4, "Görev", h("div", {}, modeSeg, modeBody)),
        step(5, "Seçenekler", h("div.stack", {},
          h("label.check", {}, assisted, "Yardımlı oyun — geri alma serbest, profil ölçümüne katılmaz"),
          h("p.small.faint", {}, "İpucu her oyunda kullanılabilir; ipucu alınan hamle ölçüme katılmaz.")))),
      h("aside.preview", {}, previewBoard, sheet("Görev özeti", [summary]), fenNote, start)));
  renderMode();
  refresh();
  keys.key("enter", () => begin(), "Göreve başla");
  if (query.yeni && !active) setTimeout(() => start.focus(), 60);
}

function scaleFor(list) {
  // Etiketler kaydiricinin gercek konumlarinda: aralik esit degil (800…2700, MAKS).
  const marks = list.map((s, i) => [s, i]).filter(([s]) => [800, 1500, 2100, null].includes(s.elo));
  return h("div.scale", {}, marks.map(([s, i]) => h("span", {
    style: { left: `calc(${(i / (list.length - 1)) * 100}% + ${8 - (i / (list.length - 1)) * 16}px)` },
  }, s.elo ? String(s.elo) : "MAKS")));
}

function fenAfter(uci) {
  // Mini onizleme icin: hatti basit bir taslak tahtada uygula (rok/gecerken alma dahil).
  const map = parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  for (const m of uci) {
    const from = m.slice(0, 2), to = m.slice(2, 4);
    const p = map[from];
    if (!p) break;
    if (p.toLowerCase() === "p" && from[0] !== to[0] && !map[to]) delete map[`${to[0]}${from[1]}`];
    if (p.toLowerCase() === "k" && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {
      const rank = from[1];
      const ks = to[0] === "g";
      map[`${ks ? "f" : "d"}${rank}`] = map[`${ks ? "h" : "a"}${rank}`];
      delete map[`${ks ? "h" : "a"}${rank}`];
    }
    delete map[from];
    map[to] = m.length > 4 ? (p === "P" ? m[4].toUpperCase() : m[4]) : p;
  }
  const rows = [];
  for (let r = 8; r >= 1; r--) {
    let row = "", empty = 0;
    for (const f of "abcdefgh") {
      const p = map[`${f}${r}`];
      if (p) { if (empty) { row += empty; empty = 0; } row += p; } else empty += 1;
    }
    rows.push(row + (empty || ""));
  }
  return `${rows.join("/")} w - - 0 1`;
}

// ====================================================================== canli oyun

async function mountGame(liveId) {
  let state;
  try {
    state = await api.get(`/api/play/${liveId}`);
  } catch (e) {
    el.append(emptyState("Oyun bulunamadı", e.message, [h("button.btn.primary", { onclick: () => navigate("oyna") }, "Yeni görev")]));
    return;
  }
  const player = store.get("profile");
  const strength = strengths().find((s) => s.elo === state.engine_elo) || {};
  const userPlate = nameplate({ name: player?.name || "Sen", sub: player?.rating_estimate ? `~${player.rating_estimate}` : "",
    color: state.user_color, tag: { text: "DOST", kind: "dost" } });
  const enginePlate = nameplate({ name: "Stockfish", sub: `${state.engine_elo || "tam güç"} · ${strength.label || "sınırsız"}`,
    color: state.user_color === "white" ? "black" : "white", engine: true, tag: { text: "HASIM", kind: "hasim" } });
  const plates = state.user_color === "white" ? { white: userPlate, black: enginePlate } : { white: enginePlate, black: userPlate };

  const boardCol = h("div.board-col");
  const panel = h("aside.panel");
  const title = h("div.view-head", {},
    h("h1.view-title", {}, state.mode === "opening" ? "Açılış antrenmanı" : "Operasyon"),
    h("span.view-sub", { id: "play-opening" }, ""));
  el.append(title, h("div.split", {}, boardCol, panel));

  const stage = boardStage(boardCol, { orientation: state.user_color, interactive: false, evalbar: false, plates, premove: setting("premove") });
  const board = stage.board;
  ctx = { liveId, state, stage, board, userPlate, enginePlate, plates, busy: false, hint: null, hintTier: 0, timer: null,
    premove: null, resignArmed: false, clockBase: null, flagged: false };

  // --- panel
  const statusLine = h("div.row.between", {}, h("span.micro", { id: "turn-label" }, ""), h("span.small.faint", { id: "move-count" }, ""));
  const feedback = h("div.feedback");
  const route = h("div.route");
  const list = moveList({ startPly: plyOffset(state) });
  const hintBtn = h("button.btn", { onclick: () => askHint(), title: "Kademeli ipucu · H" }, icon("hint", "sm"), "İpucu");
  const takebackBtn = h("button.btn", { onclick: () => takeback() }, icon("undo", "sm"), "Geri al");
  const flipBtn = h("button.btn.ghost", { onclick: () => stage.flip(), "aria-label": "Tahtayı çevir", title: "Tahtayı çevir · F" }, icon("flip", "sm"));
  const resignBtn = h("button.btn.danger", { onclick: () => resign(), style: { minWidth: "118px" } }, icon("flag", "sm"), "Terk et");
  tooltip(takebackBtn, "Geri almak oyunu yardımlı yapar: profil ölçümüne katılmaz.");
  ctx.ui = { statusLine, feedback, route, list, hintBtn, takebackBtn, resignBtn };

  panel.append(
    sheet(null, [statusLine, state.mode === "opening" ? h("div", { style: { marginTop: "8px" } }, h("div.micro", {}, `Rota · ${state.opening_goal || ""}`), route) : null]),
    sheet("Değerlendirme notu", [feedback]),
    sheet("Hamleler", [list.el]),
    h("div.toolbar", { style: { flexWrap: "nowrap" } }, hintBtn, takebackBtn, h("span.sep"), flipBtn, h("span", { style: { flex: 1 } }), resignBtn),
  );

  board.on("move", (uci) => onUserMove(uci));
  board.on("premove", (uci) => { ctx.premove = uci; sound.tick(); });

  keys.key("f", () => stage.flip(), "Tahtayı çevir");
  keys.key("h", () => askHint(), "İpucu (kademeli)");
  keys.key("mod+z", () => takeback(), "Geri al");
  keys.key("escape", () => { if (ctx?.premove) { ctx.premove = null; board.clearPremove(); } }, "Ön-hamleyi iptal et");

  applyState(state, { initial: true });
  if (state.status !== "active") showEnd(state, { replay: false });
}

function plyOffset(state) {
  if (!state.start_fen) return 0;
  const parts = state.start_fen.split(" ");
  return (Number(parts[5] || 1) - 1) * 2 + (parts[1] === "b" ? 1 : 0);
}

function userTurn(state) {
  return state.status === "active" && state.board.turn === state.user_color && !state.board.is_game_over;
}

function applyState(state, { initial = false, animate: anim = true, engineMove = null } = {}) {
  if (!ctx) return;
  ctx.state = state;
  const { board, stage, userPlate, enginePlate, ui } = ctx;
  const mine = userTurn(state);
  const lm = state.board.last_move;
  board.set({
    fen: state.board.fen, legal: mine ? state.board.legal_moves : {}, interactive: mine,
    lastMove: lm ? { from: lm.from, to: lm.to } : null, check: state.board.check_square,
    animate: anim && !initial,
  });
  if (!mine && state.status === "active" && setting("premove")) board.enablePremove(state.user_color);
  else board.disablePremove();
  userPlate.setMaterial(state.board.fen);
  enginePlate.setMaterial(state.board.fen);
  userPlate.setTurn(mine);
  enginePlate.setTurn(!mine && state.status === "active");
  // hamle listesi
  ui.list.render(state.san.map((san) => ({ san })), { animateLast: !initial });
  document.getElementById("move-count").textContent = `${state.san.length} yarım hamle`;
  document.getElementById("turn-label").textContent = state.status !== "active" ? "Oyun bitti"
    : mine ? "Sıra sende" : "Motor düşünüyor";
  const op = document.getElementById("play-opening");
  if (op) op.textContent = state.opening ? `${state.opening.eco} · ${state.opening.name}` : state.in_book ? "" : "Teori dışı";
  if (state.mode === "opening") renderRoute(state);
  ui.takebackBtn.disabled = state.status !== "active" || state.san.length < 1;
  ui.hintBtn.disabled = !mine;
  ui.resignBtn.disabled = state.status !== "active";
  if (initial && !ui.feedback.childNodes.length) {
    ui.feedback.replaceChildren(h("p.msg.faint", {}, state.status !== "active" ? "Oyun bitti."
      : mine ? "Hamleni yap. Sürükle-bırak, tıkla-tıkla ya da klavye (oklar + Enter)." : "Motor düşünüyor…"));
  }
  setupClock(state);
}

function renderRoute(state) {
  const goal = state.goal_line || [];
  const played = state.san;
  let off = false;
  ctx.ui.route.replaceChildren(...goal.map((san, i) => {
    let cls = "";
    if (i < played.length) {
      if (played[i] === san && !off) cls = "done";
      else { cls = "off"; off = true; }
    } else if (i === played.length && !off) cls = "next";
    return h("span", {}, i % 2 === 0 ? `${i / 2 + 1}.` : "", h(`span.ply${cls ? `.${cls}` : ""}`, {}, fmtSan(san)), " ");
  }));
}

// ---------------------------------------------------------------- saat

function setupClock(state) {
  clearInterval(ctx.timer);
  const c = state.clocks;
  const { userPlate, enginePlate } = ctx;
  if (!c) { userPlate.setClock(null); enginePlate.setClock(null); return; }
  const receivedAt = performance.now();
  const userKey = `${state.user_color}_ms`;
  const engineKey = `${state.user_color === "white" ? "black" : "white"}_ms`;
  const tick = () => {
    const elapsed = performance.now() - receivedAt;
    const running = state.status === "active" ? c.running : null;
    const u = c[userKey] - (running === state.user_color ? elapsed : 0);
    const e = c[engineKey] - (running && running !== state.user_color ? elapsed : 0);
    userPlate.setClock(Math.max(0, u), running === state.user_color);
    enginePlate.setClock(Math.max(0, e), !!running && running !== state.user_color);
    if (running === state.user_color && u <= 0 && !ctx.flagged) {
      ctx.flagged = true;
      clearInterval(ctx.timer);
      api.post(`/api/play/${ctx.liveId}/flag`).then((s) => { applyState(s); if (s.status !== "active") showEnd(s); }).catch(() => {});
    }
  };
  tick();
  if (state.status === "active" && c.running) ctx.timer = setInterval(tick, 100);
}

// ---------------------------------------------------------------- hamle

async function onUserMove(uci) {
  if (!ctx || ctx.busy) return;
  const { board, stage } = ctx;
  const before = board.optimistic?.map || {};
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const piece = (before[from] || "p").toLowerCase();
  const capture = !!before[to] || (piece === "p" && from[0] !== to[0]);
  const castle = piece === "k" && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2;
  if (castle) sound.castle({ own: true });
  else if (uci.length > 4) sound.promote();
  else if (capture) sound.capture({ to, own: true });
  else sound.move({ piece, to, own: true });
  ctx.busy = true;
  ctx.hint = null;
  ctx.hintTier = 0;
  board.setArrows([]);
  board.setMarks({});
  ctx.enginePlate.setThinking(true);
  ctx.userPlate.setTurn(false);
  ctx.enginePlate.setTurn(true);
  document.getElementById("turn-label").textContent = "Motor düşünüyor";
  if (setting("premove")) board.enablePremove(ctx.state.user_color);
  const started = performance.now();
  let next;
  try {
    next = await api.post(`/api/play/${ctx.liveId}/move`, { uci });
  } catch (e) {
    ctx.enginePlate.setThinking(false);
    ctx.busy = false;
    board.revert();
    sound.illegal();
    toast(e.message, "error");
    applyState(ctx.state, { animate: false });
    return;
  }
  if (!ctx || ctx.disposed) return;
  if (next.flagged) {
    ctx.enginePlate.setThinking(false);
    ctx.busy = false;
    applyState(next, { animate: false });
    showEnd(next);
    return;
  }
  // Motor cevabi cok hizli geldiyse (kitap) dogal bir duraklama birak.
  const elapsed = performance.now() - started;
  const minPause = next.engine_source === "engine" ? 120 : 380;
  if (elapsed < minPause) await new Promise((r) => setTimeout(r, minPause - elapsed));
  if (!ctx || ctx.disposed) return;
  ctx.enginePlate.setThinking(false);
  // once kullanicinin hamlesinin kesin hali (rok/terfi), sonra motorun hamlesi
  if (next.engine_move) {
    const em = next.engine_move;
    applyState(next, { engineMove: em });
    moveSound(next.san[next.san.length - 1], false, em.slice(2, 4));
    stage.board.announceMove("Motor", parseFen(next.board.fen)[em.slice(2, 4)], em.slice(0, 2), em.slice(2, 4),
      next.san[next.san.length - 1].includes("x"), next.board.in_check);
  } else {
    applyState(next);
    if (next.san.length) {
      const last = next.san[next.san.length - 1];
      if (last.includes("+") || last.includes("#")) sound.check();
    }
  }
  if (next.book_feedback) showBookFeedback(next.book_feedback);
  else showQuietFeedback(next);
  ctx.busy = false;
  if (next.status !== "active") {
    ctx.premove = null;
    board.clearPremove();
    showEnd(next);
    return;
  }
  // on-hamle
  if (ctx.premove) {
    const pm = ctx.premove;
    ctx.premove = null;
    const targets = next.board.legal_moves[pm.slice(0, 2)] || [];
    if (targets.includes(pm.slice(2, 4))) {
      board.clearPremove();
      setTimeout(() => { if (ctx && userTurn(ctx.state)) board.commit(pm.length > 4 ? pm : pm, false); }, 60);
    } else {
      board.clearPremove(true);
    }
  }
}

function showBookFeedback(fb) {
  const { feedback } = ctx.ui;
  let kind = "good";
  if (fb.on_target === false) { kind = "bad"; sound.deviation(); }
  else if (!fb.in_book && fb.on_target !== true) kind = "warn";
  const alts = fb.expected?.length && kind !== "good"
    ? h("div.alts.chips", {}, fb.expected.map((e) => h("span.chip", { title: e.name || "" }, fmtSan(e.san)))) : null;
  feedback.replaceChildren(h(`div.notice.${kind}`, {}, icon(kind === "good" ? "check" : "target", "sm"),
    h("div", {}, h("div.msg", {}, fb.message), alts)));
  animate(feedback.firstChild, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { spring: "panel" });
}

function showQuietFeedback(state) {
  const { feedback } = ctx.ui;
  const last = state.san[state.san.length - 1];
  const text = state.opening && state.in_book ? `Teori: ${state.opening.name}.`
    : last ? `Motor ${plyLabel(state.san.length + plyOffset(state))}${fmtSan(last)} oynadı.` : "";
  feedback.replaceChildren(h("p.msg", {}, text));
}

// ---------------------------------------------------------------- ipucu / geri al / terk

async function askHint() {
  if (!ctx || !userTurn(ctx.state) || ctx.busy) return;
  const { board, ui } = ctx;
  if (!ctx.hint) {
    ui.hintBtn.disabled = true;
    try {
      ctx.hint = await api.post(`/api/play/${ctx.liveId}/hint`);
    } catch (e) {
      toast(e.message, "error");
      ui.hintBtn.disabled = false;
      return;
    }
    ui.hintBtn.disabled = false;
  }
  ctx.hintTier = Math.min(3, ctx.hintTier + 1);
  const hint = ctx.hint;
  const tierText = [
    null,
    `İpucu 1/3 · ${hint.tier1}.`,
    `İpucu 2/3 · ${hint.tier1}: ${hint.from} karesindeki taşla.`,
    `İpucu 3/3 · ${fmtSan(hint.san)} — değerlendirme ${hint.eval} (kazanma şansın %${num(hint.wp, 0)}). Devam: ${hint.line.slice(1, 4).map(fmtSan).join(" ")}`,
  ][ctx.hintTier];
  if (ctx.hintTier >= 2) board.setMarks({ [hint.from]: "info" });
  if (ctx.hintTier >= 3) board.setArrows([{ from: hint.uci.slice(0, 2), to: hint.uci.slice(2, 4), kind: "dost", draw: true }]);
  ui.feedback.replaceChildren(h("div.notice", {}, icon("hint", "sm"),
    h("div", {}, h("div.msg", {}, tierText), h("div.small.faint", {}, "İpucu alınan hamle profil ölçümüne katılmaz."))));
  sound.page();
}

async function takeback() {
  if (!ctx || ctx.busy || ctx.state.status !== "active" || !ctx.state.san.length) return;
  if (!ctx.state.assisted) {
    const ok = await confirm("Geri al", "Geri almak bu oyunu yardımlı yapar: oyun analiz edilir ama profil ölçümüne katılmaz.",
      { ok: "Geri al" });
    if (!ok) return;
  }
  try {
    const next = await api.post(`/api/play/${ctx.liveId}/takeback`);
    sound.whoosh();
    applyState(next);
    ctx.ui.feedback.replaceChildren(h("p.msg.faint", {}, "Geri alındı. Oyun artık yardımlı."));
  } catch (e) { toast(e.message, "error"); }
}

async function resign() {
  if (!ctx || ctx.state.status !== "active") return;
  const btn = ctx.ui.resignBtn;
  if (!ctx.resignArmed) {
    ctx.resignArmed = true;
    btn.classList.add("armed", "confirm-armed");
    btn.lastChild.textContent = "Emin misin?";
    setTimeout(() => {
      if (!ctx) return;
      ctx.resignArmed = false;
      btn.classList.remove("armed", "confirm-armed");
      btn.lastChild.textContent = "Terk et";
    }, 3000);
    return;
  }
  try {
    const next = await api.post(`/api/play/${ctx.liveId}/resign`);
    applyState(next);
    showEnd(next);
  } catch (e) { toast(e.message, "error"); }
}

// ---------------------------------------------------------------- oyun sonu

function outcomeFor(state) {
  const r = state.result;
  if (!r || r === "*") return "open";
  if (r === "1/2-1/2") return "draw";
  return (r === "1-0") === (state.user_color === "white") ? "win" : "loss";
}

function showEnd(state, { replay = true } = {}) {
  if (!ctx || ctx.endShown) return;
  ctx.endShown = true;
  clearInterval(ctx.timer);
  const { board, stage } = ctx;
  board.setInteractive(false);
  board.disablePremove();
  const outcome = outcomeFor(state);
  const { ui } = ctx;
  ctx.resignArmed = false;
  ui.resignBtn.classList.remove("armed", "confirm-armed");
  ui.resignBtn.lastChild.textContent = "Terk et";
  ui.resignBtn.disabled = true;
  ui.hintBtn.disabled = true;
  ui.takebackBtn.disabled = true;
  ui.feedback.replaceChildren(h("p.msg", {}, `Oyun bitti — ${state.termination || "sonuç kaydedildi"}.`),
    h("p.small.faint", {}, state.assisted ? "Yardımlı oyun: analiz edilir, profil ölçümüne katılmaz."
      : "Analiz bitince her hamlen sınıflandırılır ve profiline işlenir."));
  const stampText = { win: "ZAFER", loss: "YENİLGİ", draw: "BERABERE", open: "YARIDA" }[outcome];
  const stampCls = { win: "onay", loss: "", draw: "dim", open: "dim" }[outcome];
  const stamp = h(`div.stamp${stampCls ? `.${stampCls}` : ""}`, {}, stampText);
  const analysisBox = h("div.analysis");
  const reviewBtn = h("button.btn.primary", { onclick: () => startAnalysis(true) }, "Analizi gör");
  const inner = h("div.inner", {}, stamp,
    h("div.term", {}, state.termination || (outcome === "open" ? "Oyun yarıda kaldı" : "")),
    h("div.row", {},
      reviewBtn,
      h("button.btn", { onclick: () => rematch(state) }, "Rövanş · renk değiştir"),
      h("button.btn.ghost", { onclick: () => navigate("oyna") }, "Yeni görev")),
    analysisBox);
  const card = h("div.endcard", {}, inner);
  stage.holder.querySelector(".bd").appendChild(card);
  ctx.endCard = { analysisBox, reviewBtn };
  if (replay) {
    setTimeout(() => {
      if (outcome === "win") sound.win(); else if (outcome === "loss") sound.loss(); else sound.draw();
    }, 200);
    setTimeout(() => { sound.stamp(); stampIn(stamp, inner); }, 420);
    // kaybedenin sahi devrilir
    if (outcome === "win" || outcome === "loss") {
      const loserColor = (outcome === "win") === (state.user_color === "white") ? "k" : "K";
      const map = parseFen(state.board.fen);
      const sq = Object.keys(map).find((s) => map[s] === loserColor);
      const piece = sq && board.pieces.get(sq);
      if (piece && !reduced()) {
        const base = piece.el.style.transform;
        piece.el.style.transformOrigin = "50% 88%";
        setTimeout(() => piece.el.animate([
          { transform: `${base} rotate(0deg)`, easing: "cubic-bezier(.55,0,.9,.4)" },
          { transform: `${base} rotate(88deg)`, offset: 0.6 },
          { transform: `${base} rotate(76deg)`, offset: 0.76 },
          { transform: `${base} rotate(85deg)`, offset: 0.9 },
          { transform: `${base} rotate(82deg)` },
        ], { duration: 950, fill: "forwards" }), 650);
      }
    }
  }
  if (state.game_id) {
    reviewBtn.textContent = "Analizi gör";
    reviewBtn.onclick = () => navigate("analiz", [String(state.game_id)]);
  } else if (state.san.length >= 4 && setting("autoAnalyze") !== false) {
    startAnalysis(false);
  } else if (state.san.length < 4) {
    reviewBtn.disabled = true;
    reviewBtn.textContent = "Analiz için çok kısa";
  }
}

async function startAnalysis(openWhenDone) {
  if (!ctx) return;
  const { analysisBox, reviewBtn } = ctx.endCard;
  if (ctx.analysisStarted) { ctx.openWhenDone = openWhenDone || ctx.openWhenDone; return; }
  ctx.analysisStarted = true;
  ctx.openWhenDone = openWhenDone;
  reviewBtn.disabled = true;
  reviewBtn.textContent = "Analiz ediliyor…";
  try {
    const res = await api.post(`/api/play/${ctx.liveId}/finish`);
    if (res.game_id) {
      navigate("analiz", [String(res.game_id)]);
      return;
    }
    const card = jobCard(res.job);
    analysisBox.replaceChildren(card.el);
    reviewBtn.disabled = false;
    reviewBtn.textContent = "Bitince aç";
    reviewBtn.onclick = () => { ctx.openWhenDone = true; reviewBtn.textContent = "Bitince açılacak"; reviewBtn.disabled = true; };
    ctx.stopJob = followJob(res.job, {
      card, toastDone: false,
      onDone: (job) => {
        if (!ctx || ctx.disposed) {
          toast(job.result?.message || "Analiz tamamlandı.", "success", { action: { label: "Aç", run: () => navigate("analiz", [String(job.result.game_id)]) } });
          return;
        }
        const gid = job.result?.game_id;
        if (ctx.openWhenDone) { navigate("analiz", [String(gid)]); return; }
        reviewBtn.disabled = false;
        reviewBtn.textContent = `Analizi gör · isabet %${num(job.result?.accuracy, 0)}`;
        reviewBtn.onclick = () => navigate("analiz", [String(gid)]);
        sound.correct(2);
      },
    });
  } catch (e) {
    ctx.analysisStarted = false;
    reviewBtn.disabled = false;
    reviewBtn.textContent = "Analizi başlat";
    toast(e.message, "error");
  }
}

async function rematch(state) {
  const tc = state.clocks;
  try {
    const next = await api.post("/api/play/new", {
      color: state.user_color === "white" ? "black" : "white", elo: state.engine_elo ?? null,
      movetime_ms: state.movetime_ms || 600, mode: "free",
      base_sec: tc ? Math.round(tc.base_ms / 1000) : null, inc_sec: tc ? Math.round((tc.inc_ms || 0) / 1000) : 0,
    });
    sound.whoosh();
    navigate("oyna", [String(next.live_id)]);
  } catch (e) { toast(e.message, "error"); }
}


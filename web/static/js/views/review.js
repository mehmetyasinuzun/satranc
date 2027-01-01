// Analiz: arsiv ve oyun incelemesi.
// Inceleme: hamle hamle not, sinyal izi (grafik), istihbarat katmanlari,
// brifing modu (donum noktalarinda otomatik tur) ve "dogrusunu bul" alistirmasi.

import { h, icon, badge, liveProse } from "../ui/dom.js";
import { fold, translateQuery } from "../core/fold.js";
import { api, qs } from "../core/api.js";
import { store, setting, saveSetting, remember, recall } from "../core/store.js";
import { navigate, replaceQuery } from "../core/router.js";
import { num, pct, dateShort, relTime, evalText, plyLabel } from "../core/format.js";
import { toast, confirm, popover } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { animate, reduced } from "../ui/motion.js";
import { EvalGraph } from "../charts/evalgraph.js";
import { createPlanner } from "./planner.js";
import { keyScope, sheet, nameplate, boardStage, moveList, moveSound, fmtSan, followJob, jobCard, emptyState, skeleton, resultBadge, sparkline, curveToWp, opCode, accCell } from "./common.js";

let keys = null;
let el = null;
let rv = null;      // inceleme durumu
const pendingDelete = new Set();   // geri alma suresi dolmamis silmeler

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("analiz");
  if (args[0]) await mountReview(Number(args[0]), query);
  else await mountArchive(query);
}

export async function update(args, query, keyChanged) {
  if (!keyChanged) {
    if (rv && query.ply !== undefined && Number(query.ply) !== rv.cursor) go(Number(query.ply), { sound: false });
    return;
  }
  unmount();
  el.replaceChildren();
  await mount(el, args, query);
}

export function unmount() {
  keys?.dispose();
  if (rv) {
    clearInterval(rv.autoplay);
    clearTimeout(rv.briefTimer);
    rv.stopJob?.();
    rv.planner?.destroy();
    rv.stage?.board.destroy();
  }
  rv = null;
}

// ====================================================================== arsiv

const SOURCE_LABEL = { play: "Uygulama", lichess: "Lichess", chesscom: "Chess.com", pgn: "PGN" };

async function mountArchive(query) {
  const filters = { color: query.renk || "", result: query.sonuc || "", speed: query.hiz || "", source: query.kaynak || "",
    search: query.ara || "" };
  const meta = store.get("meta") || {};
  const listEl = h("div.archive.sheet");
  const countEl = h("span.view-sub");
  let offset = 0;
  const more = h("button.btn.load-more", { onclick: () => load(true) }, "Daha fazla");

  const seg = (key, options) => {
    const wrap = h("div.seg", { role: "group" });
    options.forEach(([value, label]) => wrap.appendChild(h("button", { "aria-pressed": String(filters[key] === value), onclick: () => {
      filters[key] = value;
      wrap.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === value)));
      load(false);
    } }, label)));
    return wrap;
  };
  const search = h("input", { type: "search", placeholder: "Düşman ya da açılış ara…", value: filters.search, "aria-label": "Oyun ara" });
  let t = null;
  search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { filters.search = search.value.trim(); load(false); }, 220); });
  const speed = h("select", { "aria-label": "Hız", style: { width: "auto" } },
    h("option", { value: "" }, "Tüm hızlar"),
    Object.entries(meta.speeds || {}).map(([k, v]) => h("option", { value: k, selected: filters.speed === k }, v)));
  speed.addEventListener("change", () => { filters.speed = speed.value; load(false); });
  const source = h("select", { "aria-label": "Kaynak", style: { width: "auto" } },
    h("option", { value: "" }, "Tüm kaynaklar"),
    Object.entries(SOURCE_LABEL).map(([k, v]) => h("option", { value: k, selected: filters.source === k }, v)));
  source.addEventListener("change", () => { filters.source = source.value; load(false); });

  el.append(
    h("div.view-head", {}, h("h1.view-title", {}, "Oyunların"), countEl, h("span.grow"), h("button.btn", { onclick: () => navigate("aktar") }, icon("aktar", "sm"), "Oyun aktar")),
    h("div.filters", {}, search,
      seg("color", [["", "Tümü"], ["white", "Beyaz"], ["black", "Siyah"]]),
      seg("result", [["", "Tümü"], ["win", "Zafer"], ["loss", "Yenilgi"], ["draw", "Berabere"]]),
      speed, source),
    listEl, more);
  keys.key("/", () => search.focus(), "Arşivde ara");

  async function load(append) {
    if (!append) offset = 0;
    replaceQuery({ renk: filters.color, sonuc: filters.result, hiz: filters.speed, kaynak: filters.source, ara: filters.search });
    if (!append) listEl.replaceChildren(h("div.skel.w80"), h("div.skel.w60"), h("div.skel.w80"));
    let data;
    try {
      // Acilis adlari Turkce gorunur ama Ingilizce saklanir: sorgu bir acilis sozcugu iceriyorsa cevrilir,
      // rakip adi gibi serbest metin oldugu gibi gider.
      const translated = translateQuery(filters.search);
      const search = translated !== fold(filters.search) ? translated : filters.search;
      data = await api.get(`/api/games${qs({ limit: 30, offset, ...filters, search })}`, { key: "archive" });
    } catch (e) {
      if (e.name !== "AbortError") listEl.replaceChildren(h("p.faint", {}, e.message));
      return;
    }
    if (!append) listEl.replaceChildren();
    countEl.textContent = data.total === data.all ? `${data.all} oyun` : `${data.total} / ${data.all} oyun`;
    if (!data.all) {
      listEl.replaceWith(emptyState("Arşiv boş", "Oynadığın ya da aktardığın oyunlar burada operasyon kayıtları olarak listelenir.", [
        h("button.btn.primary", { onclick: () => navigate("oyna", [], { yeni: "1" }) }, "Oyun başlat"),
        h("button.btn", { onclick: () => navigate("aktar") }, "Oyun aktar")]));
      more.remove();
      return;
    }
    if (!data.games.length && !append) listEl.appendChild(h("p.faint", { style: { padding: "12px" } }, "Bu filtreyle eşleşen oyun yok."));
    data.games.filter((g) => !pendingDelete.has(g.id)).forEach((g, i) => {
      const opp = g.user_color === "white" ? g.black : g.white;
      const row = h("div.op-row", { role: "link", tabindex: "0", onclick: () => navigate("analiz", [String(g.id)]),
        onkeydown: (e) => { if (e.key === "Enter") navigate("analiz", [String(g.id)]); } },
      opCode(g.codename),
      h("div.what", {}, h("div.t", {}, `${g.user_color === "white" ? "♔" : "♚"} ${opp || "Düşman"}${g.opp_elo ? ` (${g.opp_elo})` : ""}`,
        g.assisted ? h("span.chip", { style: { marginLeft: "6px", height: "18px" } }, "yardımlı") : null),
      h("div.sub", {}, `${g.opening_name || "Açılış bilinmiyor"} · ${SOURCE_LABEL[g.source] || g.source} · ${!g.time_control || g.time_control === "-" ? "süresiz" : g.time_control}`)),
      h("span.meta.hide-md", {}, dateShort(g.played_at) || relTime(g.analyzed_at)),
      h("span.hide-md", {}, sparkline(curveToWp(g.curve_small, g.user_color), { width: 92 })),
      resultBadge(g.user_score),
      accCell(g.accuracy, "span.meta"));
      if (!reduced()) row.style.animation = `appear 280ms ${Math.min(i, 12) * 18}ms var(--e-decel) both`;
      listEl.appendChild(row);
    });
    offset += data.games.length;
    more.style.display = offset < data.total ? "" : "none";
  }
  load(false);
}

// ====================================================================== inceleme

async function mountReview(gameId, query) {
  el.append(skeleton(6));
  let data;
  try {
    data = await api.get(`/api/games/${gameId}`);
  } catch (e) {
    el.replaceChildren(emptyState("Oyun bulunamadı", e.message, [h("button.btn", { onclick: () => navigate("analiz") }, "Arşive dön")]));
    return;
  }
  el.replaceChildren();
  const { game, moves, summary } = data;
  const userColor = summary.user_color;
  const startPly = moves.length ? moves[0].ply - 1 : 0;
  const nameOf = (c) => (c === "white" ? game.white : game.black) || (c === "white" ? "Beyaz" : "Siyah");
  const eloOf = (c) => (c === "white" ? (userColor === "white" ? game.user_elo : game.opp_elo) : (userColor === "black" ? game.user_elo : game.opp_elo));
  const plates = {
    white: nameplate({ name: nameOf("white"), sub: eloOf("white") ? String(eloOf("white")) : "", color: "white",
      engine: /stockfish/i.test(game.white || ""), tag: userColor === "white" ? { text: "sen", kind: "dost" } : { text: "düşman", kind: "hasim" } }),
    black: nameplate({ name: nameOf("black"), sub: eloOf("black") ? String(eloOf("black")) : "", color: "black",
      engine: /stockfish/i.test(game.black || ""), tag: userColor === "black" ? { text: "sen", kind: "dost" } : { text: "düşman", kind: "hasim" } }),
  };

  // --- baslik
  const code = h("span.code");
  const head = h("div.review-head", {},
    h("div", {}, h("div.micro", {}, `Operasyon kaydı · ${!game.time_control || game.time_control === "-" ? "süresiz" : game.time_control} · ${SOURCE_LABEL[game.source] || game.source}`), code,
      h("div.sub", {}, `${nameOf("white")} – ${nameOf("black")} · ${game.result_label || game.result} · ${dateShort(game.played_at) || relTime(game.analyzed_at)}`,
        game.assisted ? " · yardımlı (profile sayılmaz)" : "")),
    h("div.grow"),
    h("div.toolbar", {},
      h("button.btn.ghost", { disabled: !data.neighbours.newer, onclick: () => navigate("analiz", [String(data.neighbours.newer)]),
        title: "Daha yeni oyun" }, icon("back", "sm")),
      h("button.btn.ghost", { disabled: !data.neighbours.older, onclick: () => navigate("analiz", [String(data.neighbours.older)]),
        title: "Daha eski oyun" }, icon("next", "sm")),
      h("span.sep"),
      h("button.btn", { onclick: () => startBriefing() }, icon("play", "sm"), "Brifing", h("span.kbd", {}, "B")),
      h("button.btn", { onclick: () => startExercises() }, icon("target", "sm"), "Tekrar dene", h("span.kbd", {}, "R")),
      h("button.btn.ghost", { onclick: (e) => moreMenu(e.currentTarget), "aria-label": "Diğer işlemler" }, "⋯")));
  code.textContent = game.codename;

  // --- duzen
  const boardCol = h("div.board-col.with-graph");
  const panel = h("aside.panel");
  const graphBox = h("div");
  const briefBar = h("div");
  el.append(head, briefBar, h("div.split.wide-panel", {}, boardCol, panel));

  const stage = boardStage(boardCol, { orientation: userColor, interactive: false, evalbar: true, plates });
  const board = stage.board;
  const controls = h("div.toolbar", { style: { justifyContent: "center", marginTop: "6px" } },
    h("button.icon-btn", { onclick: () => go(0), "aria-label": "Başa" }, icon("first", "sm")),
    h("button.icon-btn", { onclick: () => go(rv.cursor - 1), "aria-label": "Geri" }, icon("back", "sm")),
    h("button.icon-btn", { onclick: () => toggleAutoplay(), "aria-label": "Oynat", id: "rv-play" }, icon("play", "sm")),
    h("button.icon-btn", { onclick: () => go(rv.cursor + 1), "aria-label": "İleri" }, icon("next", "sm")),
    h("button.icon-btn", { onclick: () => go(moves.length), "aria-label": "Sona" }, icon("last", "sm")),
    h("span.sep"),
    h("button.icon-btn", { onclick: () => stage.flip(), "aria-label": "Tahtayı çevir" }, icon("flip", "sm")),
    h("button.icon-btn", { onclick: (e) => layersMenu(e.currentTarget), "aria-label": "Tahta katmanları" }, icon("layers", "sm")));
  boardCol.append(controls, graphBox,
    h("div.graph-legend", {},
      h("span", {}, h("i", { style: { background: "var(--dost)" } }), "inisiyatif"),
      h("span", {}, h("i", { style: { background: "var(--dikkat)" } }), "tepki"),
      h("span", {}, h("i", { style: { background: "var(--alt)" } }), "karşı hamle"),
      h("span", {}, h("i", { style: { background: "var(--hasim)", height: "2px" } }), "tehdit bırakıldı"),
      h("span", {}, h("i", { style: { background: "var(--c-book)" } }), "kitap sonu")));

  // --- panel
  const userMoves = moves.filter((m) => m.is_user);
  const oppMoves = moves.filter((m) => !m.is_user);
  const acc = (list) => {
    const vals = list.filter((m) => m.accuracy !== null && m.accuracy !== undefined);
    if (!vals.length) return null;
    return vals.reduce((a, m) => a + m.accuracy, 0) / vals.length;
  };
  const pair = h("div.accuracy-pair", {},
    h("div.side.you", {}, h("div.micro", {}, "Sen"), h("div.figure", {}, pct(summary.accuracy ?? acc(userMoves), 1)),
      h("div.small.faint", {}, `ort. kayıp ${num(summary.acpl, 0)} cp`)),
    h("div.side.them", {}, h("div.micro", {}, "Düşman"), h("div.figure", {}, pct(acc(oppMoves), 1)),
      h("div.small.faint", {}, game.opening_name || "")));
  const LEDGER = ["brilliant", "great", "inaccuracy", "mistake", "blunder"];
  const ledgerLabels = { brilliant: "Parlak", great: "Kritik", inaccuracy: "Yanlışlık", mistake: "Hata", blunder: "Ciddi hata" };
  const ledger = h("div.ledger", {}, LEDGER.map((cls) => {
    const count = summary.classes[cls] || 0;
    const cell = h(`button.cell${count ? "" : ".zero"}`, { disabled: !count, title: `${ledgerLabels[cls]}: sonraki`,
      onclick: () => jumpClass(cls) }, badge(cls, 20), String(count), h("span", {}, ledgerLabels[cls]));
    return cell;
  }));
  const note = h("div.note");
  const list = moveList({ startPly, onPick: (i) => go(i) });
  const jobBox = h("div");
  const report = h("div.op-report", {}, h("div.skel.w80"), h("div.skel.w60"));
  const planHost = h("div", {}, h("p.small.faint", {}, "Seçili konumda senin tarafın için saldırı eksenleri, hedefler ve manevralar. "
    + "Kendin düşünmek için “Birlikte düşünelim”i dene."));
  panel.append(
    sheet("Hamle notu", [note], { right: h("span.small.faint", { id: "rv-depth" }) }),
    sheet("Kayıt", [list.el], { right: h("span.small.faint", {}, `${moves.length} yarım hamle`) }),
    sheet("Operasyon raporu", [report], { right: h("button.pill-link", { onclick: () => navigate("istihbarat") }, "Genel rapor", icon("next", "sm")) }),
    sheet("Karne", [pair, h("div", { style: { marginTop: "10px" } }, ledger)]),
    sheet("Harekât planı", [planHost], { right: h("button.btn.sm", { onclick: () => planHere() }, icon("target", "sm"), "Bu konumu planla") }),
    jobBox);
  list.el.classList.add("movelog");
  list.render(moves.map((m) => ({
    san: m.san, cls: m.is_user || ["blunder", "mistake", "brilliant", "great"].includes(m.class) ? m.class : null,
    symbol: ["book", "good", "excellent", "best", "forced"].includes(m.class) ? "" : m.symbol,
    loss: m.is_user && m.is_error ? m.wp_loss : 0, book: m.class === "book", label: m.class_label,
  })), { cursor: 0, bookExit: game.book_exit_ply ? game.book_exit_ply + startPly : null });

  const graph = new EvalGraph(graphBox, { height: 66, onSeek: (i, opts) => go(i, { sound: !opts?.scrub, scrub: opts?.scrub }) });
  const turning = (summary.turning_points || []).map((p) => moves.findIndex((m) => m.ply === p) + 1).filter((i) => i > 0);
  graph.set({ curve: data.eval_curve, moves, userColor, bookExit: game.book_exit_ply, turning,
    perspective: setting("evalView") === "white" ? "white" : "self", startPly: 0 });

  loadReport(gameId, report, moves);
  rv = { planHost, gameId, data, moves, stage, board, list, graph, note, cursor: 0, startPly, layers: [...(setting("layers")?.review || [])],
    intel: null, briefBar, jobBox, turning, userColor, exercise: null, showBest: true };

  // --- kisayollar
  keys.key("arrowleft", () => go(rv.cursor - 1), "Önceki hamle");
  keys.key("arrowright", () => go(rv.cursor + 1), "Sonraki hamle");
  keys.key("arrowup", () => go(0), "Başa");
  keys.key("home", () => go(0));
  keys.key("arrowdown", () => go(moves.length), "Sona");
  keys.key("end", () => go(moves.length));
  keys.key("space", () => toggleAutoplay(), "Oynat / durdur");
  keys.key("f", () => stage.flip(), "Tahtayı çevir");
  keys.key("n", () => jumpError(1), "Sonraki hatam");
  keys.key("p", () => jumpError(-1), "Önceki hatam");
  keys.key("b", () => startBriefing(), "Brifing modu");
  keys.key("r", () => startExercises(), "Doğrusunu bul");
  keys.key("l", () => layersMenu(controls.lastChild), "Katmanlar");
  keys.key("k", () => toggleLayer("kontrol"), "Kare kontrolü katmanı");
  keys.key("z", () => toggleLayer("zayif"), "Zayıf taşlar katmanı");
  keys.key("e", () => toggleLayer("motor"), "Motor hattı katmanı");
  keys.hold("t", () => { rv.tempThreat = true; refreshLayers(true); }, () => { rv.tempThreat = false; refreshLayers(); });

  // --- baslangic konumu: istenen ply > hatirlanan > en buyuk donum noktasinin oncesi
  const remembered = recall(`ply.${gameId}`);
  let startAt = query.ply !== undefined ? Number(query.ply) : remembered;
  if (startAt === null || startAt === undefined) {
    const big = summary.biggest ? moves.findIndex((m) => m.ply === summary.biggest) : -1;
    startAt = big >= 0 ? big : 0;
  }
  go(Math.max(0, Math.min(moves.length, startAt)), { sound: false, initial: true });
  if (query.mod === "tekrar") startExercises();
}

async function loadReport(gameId, box, moves) {
  let r;
  try {
    r = await api.get(`/api/games/${gameId}/intel`);
  } catch { box.replaceChildren(h("p.small.faint", {}, "Rapor üretilemedi.")); return; }
  if (!r?.bluf) { box.replaceChildren(); return; }
  const stampText = { win: "Senin lehine", loss: "Düşman lehine", draw: "Beraberlik", open: "Sürüyor" }[r.outcome];
  const stamp = h(`span.stamp.small${r.outcome === "win" ? ".onay" : r.outcome === "loss" ? "" : ".dim"}`, {}, stampText);
  const idxOf = (ply) => moves.findIndex((m) => m.ply === ply) + 1;
  const stages = r.chain ? [["breach", "Kırılma"], ["exploit", "İstismar"], ["spread", "Yayılma"], ["impact", "Etki"], ["loss", "Sonuç"]] : [];
  box.replaceChildren(
    h("div.row.between", { style: { marginBottom: "6px" } }, stamp, h("span.cf.c-low", {}, "Tek oyun, düşük güven")),
    h("ol.bluf-lines", {}, r.bluf.map((line) => h("li", {}, line))),
    r.chain ? h("div.row.tight", { style: { marginTop: "8px", gap: "6px" } },
      h("span.micro", {}, "Zincir"),
      h("span.kc-dots", {}, stages.map(([k, label]) => h(`i${r.chain.stages[k] ? ".on" : ""}`, { title: label }))),
      h("button.pill-link", { onclick: () => go(idxOf(r.chain.ply)) }, `Kırılma anına git · ${plyLabel(r.chain.ply)}${fmtSan(r.chain.san)}`)) : null,
    r.ttp_hits?.length ? h("div.chips", { style: { marginTop: "8px" } }, r.ttp_hits.map((t) =>
      h("button.chip.hasim", { onclick: () => go(idxOf(t.ply)) }, `${t.labels[0]} · ${plyLabel(t.ply)}${fmtSan(t.san)}`))) : null,
    h("div.small.faint", { style: { marginTop: "8px" } },
      `Ciddi hata ${r.stats.bad_moves} · uyarılı ${r.stats.warned_bad} · düşman cezalandırdı ${r.exploitation.opponent_exploits.k}/${r.exploitation.opponent_exploits.n}`
      + ` · sen cezalandırdın ${r.exploitation.you_exploit.k}/${r.exploitation.you_exploit.n}`));
}

function planHere() {
  if (!rv) return;
  if (!rv.planner) {
    rv.planner = createPlanner({
      board: rv.board,
      load: () => api.post("/api/analyze/plan", { fen: fenAt(rv.cursor), color: rv.userColor, engine: true }),
      note: "Konumu değiştirince planı yeniden kur.",
    });
    rv.planHost.replaceChildren(rv.planner.el);
  }
  rv.planner.refresh();
}

function fenAt(i) {
  const { moves, data } = rv;
  if (i === 0) return moves[0]?.fen_before || data.start_fen;
  return moves[i - 1].fen_after;
}

function go(index, { sound: withSound = true, initial = false, scrub = false } = {}) {
  if (!rv || rv.exercise) return;
  const { moves, board, stage, list, graph } = rv;
  const i = Math.max(0, Math.min(moves.length, index));
  if (i === rv.cursor && !initial) return;
  const forward = i === rv.cursor + 1;
  rv.cursor = i;
  const m = moves[i - 1];
  const fen = fenAt(i);
  board.set({
    fen, lastMove: m ? { from: m.uci.slice(0, 2), to: m.uci.slice(2, 4) } : null,
    check: m && /[+#]/.test(m.san) ? kingSquare(fen) : null,
    animate: !scrub && (forward || i === rv.cursor),
  });
  stage.setEval(i === 0 ? (moves[0]?.cp_before ?? 0) : m.cp_after);
  list.setCursor(i);
  graph.setPly(i);
  if (withSound && forward && m) moveSound(m.san, m.is_user, m.uci.slice(2, 4));
  renderNote(m);
  rv.planner?.clear();
  drawArrows(m);
  refreshLayers();
  remember(`ply.${rv.gameId}`, i);
  if (!initial) replaceQuery({ ply: i });
}

function kingSquare(fen) {
  const side = fen.split(" ")[1];
  const target = side === "w" ? "K" : "k";
  const rows = fen.split(" ")[0].split("/");
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) f += Number(ch);
      else { if (ch === target) return `${"abcdefgh"[f]}${8 - r}`; f += 1; }
    }
  }
  return null;
}

function drawArrows(m) {
  const { board } = rv;
  const arrows = [];
  if (m && rv.showBest && m.best_uci && m.best_uci !== m.uci && (m.is_error || m.class === "inaccuracy")) {
    arrows.push({ from: m.best_uci.slice(0, 2), to: m.best_uci.slice(2, 4), kind: "dost", draw: true });
  }
  board.setArrows(arrows);
}

function renderNote(m) {
  const { note } = rv;
  const depth = document.getElementById("rv-depth");
  if (!m) {
    note.replaceChildren(h("p.faint", {}, "Başlangıç pozisyonu. → ile ilerle, grafikte sürükle ya da hamle listesinden seç."),
      rv.moves.length ? h("div.small.faint", {}, `Kitap ${rv.data.game.book_exit_ply ? `${Math.ceil((rv.data.game.book_exit_ply - 1) / 2)}. hamlede` : ""} bitti · ${rv.data.game.opening_name || ""}`) : null);
    if (depth) depth.textContent = "";
    return;
  }
  if (depth) depth.textContent = m.depth ? `derinlik ${m.depth}` : "";
  const highlight = (sq, on) => rv.board.setMarks(on ? { [sq]: "ref" } : {});
  const showLine = (line, uciLine, tag, cls) => {
    if (!line?.length) return null;
    return h("div.pv", {}, h(`span.tag.${cls}`, {}, tag),
      line.slice(0, 8).map((san, k) => h(`button${k === 0 ? ".first" : ""}`, {
        onmouseenter: () => { const u = uciLine?.[k]; if (u) rv.board.setArrows([{ from: u.slice(0, 2), to: u.slice(2, 4), kind: cls === "best" ? "dost" : "hasim" }]); },
        onmouseleave: () => drawArrows(m),
      }, `${k === 0 ? plyLabel(m.ply) : ""}${fmtSan(san)}`)));
  };
  const missed = (m.motifs_missed || []).filter((x) => x.tactical);
  const allowed = (m.motifs_allowed || []).filter((x) => x.tactical);
  const quiet = ["book", "best", "forced", "brilliant", "great"].includes(m.class);
  const bestLine = m.best_san && m.best_san !== m.san && !quiet ? showLine(m.best_line, m.best_line_uci, "Motor", "best") : null;
  // Rozet zaten sinifi gosteriyor; yorumun basindaki sembol tekrar olmasin.
  let comment = m.comment || (m.is_user ? "" : "Düşman hamlesi.");
  if (m.symbol && comment.startsWith(`${m.symbol} `)) comment = comment.slice(m.symbol.length + 1);
  if (comment.trim() === `${m.class_label}.` || comment.trim() === m.class_label) comment = "";
  const refLine = m.is_error && m.refutation_line?.length ? showLine(m.refutation_line, null, "Ceza", "ref") : null;
  note.replaceChildren(
    h("div.head", {}, badge(m.class, 22), h("span.label", {}, `${plyLabel(m.ply)}${fmtSan(m.san)}`),
      h(`span.cls.cls-${m.class}`, {}, m.class_label), h("span.grow"),
      h("span.evals", {}, `${evalText(m.cp_before)} → ${evalText(m.cp_after)}`)),
    h("div.body", {}, liveProse(comment, { onSquare: highlight })),
    h("div.lines", {}, bestLine, refLine),
    missed.length || allowed.length ? h("div.motif-chips", {},
      missed.map((x) => h("span.chip.dost", { title: x.detail }, `kaçan: ${x.label}`)),
      allowed.map((x) => h("span.chip.hasim", { title: x.detail }, `izin: ${x.label}`))) : null,
    m.skill_names?.length && m.is_error ? h("div.small.faint", { style: { marginTop: "8px" } }, `Beceri: ${m.skill_names.join(", ")}`) : null,
    m.gambit ? h(`div.notice.${{ sound: "good", risky: "warn", unsound: "bad" }[m.gambit.verdict] || "warn"}.gambit-note`, { style: { marginTop: "8px" } },
      h("span.gambit-tag", {}, "♟"),
      h("div", {}, h("div.micro", {}, { sound: "GAMBİT · SAĞLAM", risky: "GAMBİT · RİSKLİ", unsound: "Karşılıksız materyal" }[m.gambit.verdict] || "Materyal açıkta",
        m.gambit.accepted ? " · kabul edildi" : " · ALINMADI"), h("div.small", {}, m.gambit.text))) : null,
  );
  // Hizli gezinmede (ok tusu basili) notu titretme.
  const now = performance.now();
  if (!reduced() && now - (renderNote.last || 0) > 180) animate(note.querySelector(".body") || note, [{ transform: "translateY(2px)", opacity: 0.6 }, { transform: "none", opacity: 1 }], { duration: 160 });
  renderNote.last = now;
}

function jumpClass(cls) {
  const { moves } = rv;
  const n = moves.length;
  for (let k = 1; k <= n; k++) {
    const i = (rv.cursor + k) % (n + 1);
    const m = moves[i - 1];
    if (m && m.is_user && m.class === cls) { go(i); return; }
  }
}

function jumpError(dir) {
  const { moves } = rv;
  let i = rv.cursor + dir;
  while (i >= 1 && i <= moves.length) {
    const m = moves[i - 1];
    if (m.is_user && m.is_error) { go(i); return; }
    i += dir;
  }
  toast(dir > 0 ? "Sonrasında hatan yok." : "Öncesinde hatan yok.", "info", { duration: 1600 });
}

function toggleAutoplay() {
  if (!rv) return;
  const btn = document.getElementById("rv-play");
  if (rv.autoplay) {
    clearInterval(rv.autoplay);
    rv.autoplay = null;
    btn?.replaceChildren(icon("play", "sm"));
    return;
  }
  if (rv.cursor >= rv.moves.length) go(0, { sound: false });
  btn?.replaceChildren(icon("pause", "sm"));
  rv.autoplay = setInterval(() => {
    if (!rv || rv.cursor >= rv.moves.length) { toggleAutoplay(); return; }
    go(rv.cursor + 1);
  }, 1100);
}

// ---------------------------------------------------------------- katmanlar

const LAYERS = [
  ["tehdit", "Düşman tehditleri", "T (basılı)"],
  ["tehdit_dost", "Dost tehditleri", ""],
  ["kontrol", "Kare kontrolü", "K"],
  ["zayif", "Korumasız taşlar ve bağlar", "Z"],
  ["sah", "Şah bölgesi", ""],
  ["piyon", "Piyon yapısı", ""],
  ["motor", "Motor hattı", "M"],
];

function layersMenu(anchor) {
  popover(anchor, (box) => {
    box.classList.add("layers-pop");
    box.appendChild(h("div.micro", { style: { padding: "4px 14px 8px" } }, "Tahta katmanları"));
    for (const [key, label, kbd] of LAYERS) {
      const item = h("button.item", { role: "menuitemcheckbox", "aria-checked": String(rv.layers.includes(key)),
        onclick: () => { toggleLayer(key); item.setAttribute("aria-checked", String(rv.layers.includes(key))); } },
      h("span", {}, label), kbd ? h("span.kbd", {}, kbd) : null);
      box.appendChild(item);
    }
  });
}

function toggleLayer(key) {
  if (!rv) return;
  rv.layers = rv.layers.includes(key) ? rv.layers.filter((k) => k !== key) : [...rv.layers, key];
  saveSetting("layers", { ...(setting("layers") || {}), review: rv.layers });
  refreshLayers(true);
}

async function refreshLayers(sweep = false) {
  if (!rv) return;
  const active = [...rv.layers, ...(rv.tempThreat ? ["tehdit"] : [])];
  const fen = fenAt(rv.cursor);
  const next = rv.moves[rv.cursor];
  const engineLine = next?.best_line_uci || null;
  if (!active.length) { rv.board.setLayers(null, []); return; }
  const perspective = rv.userColor;
  const needsIntel = active.some((k) => k !== "motor");
  let intel = null;
  if (needsIntel) {
    if (rv.intelFen === fen) intel = rv.intel;
    else {
      try {
        const res = await api.post("/api/analyze/legal", { fen }, { key: "rv-intel" });
        intel = res.board.intel;
        if (!rv) return;
        rv.intel = intel;
        rv.intelFen = fen;
      } catch (e) { if (e.name !== "AbortError") console.warn(e); return; }
    }
  }
  if (!rv || fenAt(rv.cursor) !== fen) return;
  rv.board.setLayers(intel, active, { perspective, engineLine, sweep: sweep && active.includes("tehdit") });
  if (sweep && active.includes("tehdit")) sound.sweep();
}

// ---------------------------------------------------------------- brifing

function startBriefing() {
  if (!rv || rv.exercise) return;
  const { moves, briefBar } = rv;
  const points = rv.turning.length ? rv.turning
    : moves.map((m, i) => (m.is_user && m.is_error ? i + 1 : 0)).filter(Boolean).slice(0, 4);
  if (!points.length) { toast("Bu oyunda brifinge değer bir dönüm noktası yok. Temiz oyun.", "success"); return; }
  let step = 0;
  let phase = 0;
  const label = h("span");
  const stop = () => {
    clearTimeout(rv?.briefTimer);
    briefBar.replaceChildren();
    if (rv) rv.briefing = false;
  };
  const show = () => {
    if (!rv) return;
    const idx = points[step];
    const m = moves[idx - 1];
    // once hatadan onceki konum, sonra hata, sonra motorun yolu (ok)
    if (phase === 0) go(idx - 1, { sound: false });
    else go(idx);
    label.textContent = `Dönüm noktası ${step + 1}/${points.length} · ${plyLabel(m.ply)}${fmtSan(m.san)} · ${phase === 0 ? "durum" : m.class_label}`;
    clearTimeout(rv.briefTimer);
    rv.briefTimer = setTimeout(advance, phase === 0 ? 2600 : 6500);
  };
  const advance = () => {
    if (phase === 0) phase = 1;
    else { phase = 0; step += 1; }
    if (step >= points.length) { stop(); toast("Brifing tamam.", "info"); return; }
    show();
  };
  rv.briefing = true;
  briefBar.replaceChildren(h("div.briefing-bar.appear", { style: { marginBottom: "12px" } }, icon("play", "sm"),
    h("span.micro", {}, "Brifing"), label, h("span.grow"),
    h("button.btn.sm", { onclick: () => { clearTimeout(rv.briefTimer); advance(); } }, "Sonraki"),
    h("button.btn.sm.ghost", { onclick: stop }, "Bitir")));
  show();
  sound.page();
}

// ---------------------------------------------------------------- dogrusunu bul

async function startExercises() {
  if (!rv || rv.exercise || rv.exercisePending) return;
  const mine = rv;
  mine.exercisePending = true;
  let list;
  try {
    list = (await api.get(`/api/games/${mine.gameId}/review`)).exercises;
  } catch (e) { toast(e.message, "error"); return; } finally { mine.exercisePending = false; }
  if (rv !== mine) return;
  clearTimeout(rv.briefTimer);
  rv.briefing = false;
  if (!list.length) { toast("Bu oyunda yeniden denenecek hata yok.", "success"); return; }
  clearInterval(rv.autoplay);
  rv.exercise = { list, index: 0, results: [] };
  const { board, briefBar } = rv;
  const dots = h("div.exercise-bar");
  const msg = h("span");
  const bar = h("div.briefing-bar.appear", { style: { marginBottom: "12px", borderColor: "var(--dikkat)" } },
    icon("target", "sm"), h("span.micro", {}, "Doğrusunu bul"), msg, h("span.grow"), dots,
    h("button.btn.sm.ghost", { onclick: () => finish() }, "Çık"));
  briefBar.replaceChildren(bar);
  const renderDots = () => dots.replaceChildren(...list.map((_, i) => h(`span.dot-step${rv.exercise.results[i] === true ? ".ok"
    : rv.exercise.results[i] === false ? ".bad" : i === rv.exercise.index ? ".cur" : ""}`)));

  const load = async () => {
    const ex = list[rv.exercise.index];
    renderDots();
    msg.textContent = `${rv.exercise.index + 1}/${list.length} · ${plyLabel(ex.ply)} hamlesi`;
    rv.note.replaceChildren(h("div.head", {}, badge(ex.class, 22), h("span.label", {}, `${plyLabel(ex.ply)}?`),
      h("span.grow"), h("span.evals", {}, `kazanma şansı −%${num(ex.wp_loss, 0)}`)),
    h("div.body", {}, `Oyunda burada ${fmtSan(ex.played_san)} oynamıştın. Tahtada daha iyisini bul; motorun ilk tercihi ya da ona denk bir hamle kabul edilir.`));
    board.setArrows([]);
    board.setMarks({});
    board.setLayers(null, []);
    const legal = (await api.post("/api/analyze/legal", { fen: ex.fen })).board;
    if (!rv?.exercise) return;
    board.set({ fen: ex.fen, legal: legal.legal_moves, interactive: true, lastMove: null, check: legal.check_square, animate: false });
    if (board.orientation !== ex.side_to_move) rv.stage.flip();
  };
  const onMove = async (uci) => {
    if (!rv?.exercise) return;
    const ex = list[rv.exercise.index];
    board.setInteractive(false);
    let res;
    try {
      res = await api.post(`/api/games/${rv.gameId}/review/${ex.ply}`, { uci });
    } catch (e) { board.revert(); board.setInteractive(true); toast(e.message, "error"); return; }
    rv.exercise.results[rv.exercise.index] = res.correct;
    renderDots();
    if (res.correct) { sound.correct(rv.exercise.results.filter(Boolean).length); board.flash(uci.slice(2, 4), "good"); }
    else {
      sound.wrong();
      board.flash(uci.slice(2, 4), "bad");
      board.setArrows([{ from: res.best_uci.slice(0, 2), to: res.best_uci.slice(2, 4), kind: "dost", draw: true }]);
    }
    msg.textContent = res.correct ? "Doğru" : "Olmadı";
    rv.note.replaceChildren(h("div.head", {}, badge(res.correct ? "best" : ex.class, 22),
      h("span.label", {}, `${plyLabel(ex.ply)}${fmtSan(res.played_san)}`), h("span.grow"),
      h("span.evals", {}, res.correct ? "" : `kazanma şansı −%${num(res.loss, 0)}`)),
    h("div.body", {}, res.message),
    res.best_line?.length ? h("div.lines", {}, h("div.pv", {}, h("span.tag.best", {}, "Motor"),
      res.best_line.slice(0, 6).map((san, k) => h(`span${k === 0 ? ".first" : ""}`, { style: { padding: "4px 5px" } }, fmtSan(san))))) : null);
    setTimeout(() => {
      if (!rv?.exercise) return;
      rv.exercise.index += 1;
      if (rv.exercise.index >= list.length) finish(true);
      else load();
    }, res.correct ? 1300 : 2600);
  };
  board.on("move", onMove);
  const finish = (complete = false) => {
    if (!rv?.exercise) return;
    const ok = rv.exercise.results.filter(Boolean).length;
    const total = list.length;
    rv.exercise = null;
    board.handlers.move = (board.handlers.move || []).filter((fn) => fn !== onMove);
    board.setInteractive(false);
    briefBar.replaceChildren();
    if (rv.stage.orientation !== rv.userColor) rv.stage.flip();
    const at = rv.cursor;
    rv.cursor = -1;
    go(at, { sound: false, initial: true });
    if (complete) toast(`${total} pozisyondan ${ok} tanesini buldun.${ok < total ? " Bulamadıkların bulmaca kuyruğuna eklendi." : ""}`, ok === total ? "success" : "info");
  };
  keys.key("escape", () => finish(), "Alıştırmadan çık", () => !!rv?.exercise);
  load();
}

// ---------------------------------------------------------------- diger islemler

function moreMenu(anchor) {
  popover(anchor, (box, close) => {
    const item = (iconName, label, fn) => h("button.item", { onclick: () => { close(); fn(); } }, icon(iconName, "sm"), label);
    box.append(
      item("bolt", "Derin analiz (yavaş, daha doğru)", deepAnalysis),
      item("copy", "Notlu PGN'i kopyala", copyPgn),
      item("download", "PGN indir", downloadPgn),
      item("kesif", "Bu pozisyonu keşifte aç", () => navigate("kesif", [], { fen: fenAt(rv.cursor) })),
      item("oyna", "Bu pozisyondan motora karşı oyna", () => navigate("oyna", [], { fen: fenAt(rv.cursor), renk: rv.userColor })),
      h("hr"),
      item("trash", "Oyunu sil", removeGame));
  });
}

async function deepAnalysis() {
  try {
    const { job } = await api.post(`/api/games/${rv.gameId}/reanalyze?profile=deep`);
    const card = jobCard(job);
    rv.jobBox.replaceChildren(card.el);
    rv.stopJob = followJob(job, { card, onDone: () => {
      if (!rv) return;
      const at = rv.cursor;
      update([String(rv.gameId)], { ply: at }, true);
    } });
  } catch (e) { toast(e.message, "error"); }
}

async function copyPgn() {
  try {
    const text = await api.text(`/api/games/${rv.gameId}/pgn`);
    await navigator.clipboard.writeText(text);
    toast("Notlu PGN panoya kopyalandı.", "success");
  } catch (e) { toast(e.message || "Kopyalanamadı.", "error"); }
}

async function downloadPgn() {
  try {
    const text = await api.text(`/api/games/${rv.gameId}/pgn`);
    const blob = new Blob([text], { type: "application/x-chess-pgn" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `${rv.data.game.codename.replace(/[^\wÇĞİÖŞÜçğıöşü-]+/g, "_")}.pgn` });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } catch (e) { toast(e.message, "error"); }
}

async function removeGame() {
  const id = rv.gameId;
  const ok = await confirm("Oyunu sil", "Oyun, analizi ve ondan üretilen bulmacalar silinir. Profil bir sonraki ölçümde güncellenir.",
    { ok: "Sil", danger: true });
  if (!ok) return;
  let undone = false;
  pendingDelete.add(id);
  navigate("analiz");
  const timer = setTimeout(async () => {
    pendingDelete.delete(id);
    if (undone) return;
    try {
      await api.del(`/api/games/${id}`);
      const { refreshState } = await import("../main.js");
      refreshState();
    } catch (e) { toast(e.message, "error"); }
  }, 5000);
  toast("Oyun silinecek.", "info", { duration: 5000, action: { label: "Geri al", run: () => {
    undone = true;
    pendingDelete.delete(id);
    clearTimeout(timer);
    navigate("analiz", [String(id)]);
  } } });
}


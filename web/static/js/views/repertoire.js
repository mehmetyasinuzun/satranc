// Doktrin: acilis repertuari. Kur -> hat haritasi -> aralikli tekrar.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { translateQuery } from "../core/fold.js";
import { store } from "../core/store.js";
import { navigate } from "../core/router.js";
import { num, interval, relTime } from "../core/format.js";
import { toast, confirm } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { animate, reduced } from "../ui/motion.js";
import { miniBoard } from "../board/extras.js";
import { keyScope, sheet, boardStage, moveSound, fmtSan, emptyState, skeleton } from "./common.js";

let keys = null;
let el = null;
let dr = null;   // tekrar durumu

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("repertuar");
  if (query.mod === "tekrar") await mountDrill(args[0] ? Number(args[0]) : null);
  else if (args[0]) await mountDetail(Number(args[0]));
  else await mountList();
}

export async function update(args, query) {
  // Ayni gorunumde her gezinme (liste/ayrinti/tekrar) temiz kurulum ister.
  unmount();
  el.replaceChildren();
  await mount(el, args, query);
}

export function unmount() {
  keys?.dispose();
  dr?.stage.board.destroy();
  dr = null;
}

// ====================================================================== liste + kurucu

async function mountList() {
  el.append(skeleton(3));
  let reps = [];
  try { reps = (await api.get("/api/repertoire")).repertoires; } catch (e) { toast(e.message, "error"); }
  el.replaceChildren();
  const due = reps.reduce((a, r) => a + (r.due || 0), 0);
  el.append(h("div.view-head", {}, h("h1.view-title", {}, "Açılışlar"),
    h("span.view-sub", {}, "Açılış repertuarın: sistem hatları çıkarır, sen aralıklı tekrarla ezberlersin."),
    h("span", { style: { flex: 1 } }),
    due ? h("button.btn.primary", { onclick: () => navigate("repertuar", [], { mod: "tekrar" }) }, icon("repertuar", "sm"),
      `${due} kartı tekrarla`, h("span.kbd", {}, "T")) : null));
  if (due) keys.key("t", () => navigate("repertuar", [], { mod: "tekrar" }), "Tekrara başla");
  el.append(builder());
  if (reps.length) {
    el.append(h("div.section-title", {}, h("h2", {}, "Ezberlediğin açılışlar"), h("div.line")),
      h("div.rep-grid.stagger", {}, reps.map((r) => repCard(r))));
  } else {
    el.append(h("div", { style: { marginTop: "16px" } }, emptyState("Henüz repertuar yok",
      "Yukarıdan bir açılış ara ve kur. Oyun geçmişin varsa en çok oynadığın açılışlardan otomatik de kurabilirsin.")));
  }
}

function repCard(r) {
  const mature = r.cards ? (r.mature || 0) / r.cards : 0;
  return h("div.sheet.rep-card", { role: "link", tabindex: "0", onclick: () => navigate("repertuar", [String(r.id)]),
    onkeydown: (e) => { if (e.key === "Enter") navigate("repertuar", [String(r.id)]); } },
  h("div.row.between", {}, h("span.side.micro", {}, h(`i.${r.color === "white" ? "w" : "b"}`), r.color === "white" ? "Beyaz" : "Siyah"),
    r.due ? h("span.chip.dost", {}, `${r.due} bekliyor`) : h("span.chip.onay", {}, "güncel")),
  h("div.name", {}, r.name),
  h("div.small.faint", {}, r.notes || ""),
  h("div.bar", { style: { marginTop: "12px" } }, h("span", { style: { width: `${Math.round(mature * 100)}%`, background: "var(--onay)" } })),
  h("div.row.between.small.faint", { style: { marginTop: "6px" } }, h("span", {}, `${r.cards} kart`),
    h("span", { title: "3+ doğru tekrar ve 21+ gün aralığa ulaşan kartlar" }, `%${num(mature * 100, 0)} ezberlendi`)));
}

function builder() {
  const state = { pick: null, color: "white", depth: 20, branches: 2 };
  const input = h("input", { type: "search", placeholder: "Açılış ara: Caro-Kann, Vezir Gambiti, Sicilya Najdorf…", "aria-label": "Açılış ara" });
  const results = h("div.opening-results");
  const chosen = h("div");
  const colorSeg = h("div.seg");
  const build = h("button.btn.primary", { disabled: true, onclick: () => submit() }, "Repertuarı kur");
  const busy = h("div");
  const setColor = (c) => {
    state.color = c;
    colorSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.c === c)));
  };
  for (const [c, label] of [["white", "Beyaz"], ["black", "Siyah"]]) {
    colorSeg.appendChild(h("button", { "data-c": c, "aria-pressed": String(state.color === c), onclick: () => setColor(c) }, label));
  }
  const depth = h("select", { style: { width: "auto" } },
    [[12, "Kısa · 6 hamle"], [20, "Orta · 10 hamle"], [30, "Uzun · 15 hamle"]].map(([v, l]) => h("option", { value: v, selected: v === 20 }, l)));
  depth.addEventListener("change", () => { state.depth = Number(depth.value); });
  const branches = h("select", { style: { width: "auto" } },
    [[1, "Düşmanın ana cevabı"], [2, "En sık 2 cevap"], [3, "En sık 3 cevap"]].map(([v, l]) => h("option", { value: v, selected: v === 2 }, l)));
  branches.addEventListener("change", () => { state.branches = Number(branches.value); });
  let t = null;
  input.addEventListener("input", () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (!q) { results.replaceChildren(); return; }
    t = setTimeout(async () => {
      try {
        const { results: found } = await api.get(`/api/repertoire/search${qs({ q: translateQuery(q), limit: 12 })}`, { key: "rep-search" });
        results.replaceChildren(...found.map((r) => h("button", { onclick: () => pick(r) },
          h("span.eco", {}, r.eco || ""), h("span", {}, r.name), h("span.line", {}, r.line))));
        if (!found.length) results.appendChild(h("div.small.faint", { style: { padding: "8px 10px" } }, "Eşleşen açılış yok."));
      } catch (e) { if (e.name !== "AbortError") toast(e.message, "error"); }
    }, 160);
  });
  function pick(r) {
    state.pick = r;
    setColor(r.side);
    results.replaceChildren();
    input.value = r.name;
    build.disabled = false;
    chosen.replaceChildren(h("div.goal-card", { style: { display: "flex", gap: "12px", alignItems: "center" } },
      miniBoard(fenOf(r), { size: 88, orientation: r.side }),
      h("div", {}, h("div.micro", {}, r.eco || ""), h("b", {}, r.name), h("div.route", {}, r.line))));
    sound.tick();
  }
  async function submit() {
    if (!state.pick) return;
    build.disabled = true;
    busy.replaceChildren(h("div.busy-line", { style: { marginTop: "10px" } }),
      h("p.small.faint", {}, "Motor her pozisyonda en sağlam devamı seçiyor, düşmanın sık cevaplarına dallanıyor…"));
    try {
      const res = await api.post("/api/repertoire", { uci: state.pick.uci, color: state.color, name: state.pick.name,
        max_depth: state.depth, opponent_branches: state.branches });
      sound.stamp();
      toast(`${res.name}: ${res.lines} hat, ${res.cards} kart kuruldu.`, "success");
      if (res.conflicts?.length) toast(`${res.conflicts.length} pozisyonda başka repertuarınla çakışma var.`, "info");
      const { refreshState } = await import("../main.js");
      refreshState();
      navigate("repertuar", [String(res.repertoire_id)]);
    } catch (e) {
      build.disabled = false;
      busy.replaceChildren();
      toast(e.message, "error");
    }
  }
  const auto = async (color) => {
    try {
      const res = await api.post(`/api/repertoire/auto${qs({ color })}`);
      const built = res.built || [];
      if (!built.length) { toast("Geçmişinden repertuar çıkarılacak kadar tekrar eden açılış yok.", "info"); return; }
      toast(`${built.length} repertuar oyun geçmişinden kuruldu.`, "success");
      update([], {}, true);
    } catch (e) { toast(e.message, "error"); }
  };
  const hasGames = (store.get("state")?.counts?.games || 0) > 0;
  return sheet("Yeni repertuar", [
    h("div.opening-search", {}, input, results), chosen,
    // Etiket ve denetim birlikte sarilir: dar ekranda etiket baska satira kopmaz.
    h("div.rep-opts", {},
      h("div.fld", {}, h("span.micro", {}, "Taraf"), colorSeg),
      h("label.fld", {}, h("span.micro", {}, "Derinlik"), depth),
      h("label.fld", {}, h("span.micro", {}, "Dallanma"), branches),
      build),
    busy,
    hasGames ? h("div.row", { style: { marginTop: "12px" } }, h("span.small.faint", {}, "ya da oyun geçmişinden:"),
      h("button.btn.sm", { onclick: () => auto("white") }, "Beyaz açılışlarım"),
      h("button.btn.sm", { onclick: () => auto("black") }, "Siyah savunmalarım")) : null,
  ]);
}

function fenOf(r) {
  // arama sonucunun son pozisyonu: sunucu FEN vermiyor; mini tahta icin satir uzerinden kaba uygulama
  const files = "abcdefgh";
  const map = {};
  "rnbqkbnr".split("").forEach((p, i) => { map[`${files[i]}8`] = p; map[`${files[i]}7`] = "p"; map[`${files[i]}1`] = p.toUpperCase(); map[`${files[i]}2`] = "P"; });
  for (const m of r.uci || []) {
    const from = m.slice(0, 2), to = m.slice(2, 4);
    const p = map[from];
    if (!p) break;
    if (p.toLowerCase() === "p" && from[0] !== to[0] && !map[to]) delete map[`${to[0]}${from[1]}`];
    if (p.toLowerCase() === "k" && Math.abs(files.indexOf(from[0]) - files.indexOf(to[0])) === 2) {
      const ks = to[0] === "g";
      map[`${ks ? "f" : "d"}${from[1]}`] = map[`${ks ? "h" : "a"}${from[1]}`];
      delete map[`${ks ? "h" : "a"}${from[1]}`];
    }
    delete map[from];
    map[to] = m.length > 4 ? (p === "P" ? m[4].toUpperCase() : m[4]) : p;
  }
  const rows = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = "", e = 0;
    for (const f of files) { const p = map[`${f}${rank}`]; if (p) { if (e) { row += e; e = 0; } row += p; } else e += 1; }
    rows.push(row + (e || ""));
  }
  return `${rows.join("/")} w - - 0 1`;
}

// ====================================================================== ayrinti: doktrin haritasi

async function mountDetail(id) {
  el.append(skeleton(4));
  let data;
  try { data = await api.get(`/api/repertoire/${id}/lines`); } catch (e) {
    el.replaceChildren(emptyState("Repertuar bulunamadı", e.message, [h("button.btn", { onclick: () => navigate("repertuar") }, "Geri")]));
    return;
  }
  el.replaceChildren();
  const rep = data.repertoire;
  const lines = data.lines || [];
  const now = Date.now();
  const stateOf = (p) => {
    if (!p.card_id) return "";
    if (p.lapses && p.lapses > 0 && (p.interval_days || 0) < 3) return "lapsed";
    if ((p.reps || 0) >= 3 && (p.interval_days || 0) >= 21) return "mature";
    if ((p.reps || 0) > 0) return "learning";
    return "";
  };
  const isDue = (p) => p.card_id && (!p.due_at || new Date(p.due_at).getTime() <= now);
  const preview = h("div");
  const showLine = (line) => preview.replaceChildren(miniBoard(fenOf({ uci: line.plies.map((p) => p.uci) }), { size: 240, orientation: rep.color }),
    h("div.route", { style: { marginTop: "8px" } }, line.line_san));
  const due = lines.reduce((a, l) => a + l.plies.filter(isDue).length, 0);
  el.append(
    h("div.view-head", {}, h("button.btn.ghost", { onclick: () => navigate("repertuar") }, icon("back", "sm"), "Açılışlar"),
      h("h1.view-title", { lang: "en" }, rep.name), h("span.view-sub", {}, `${rep.color === "white" ? "Beyaz" : "Siyah"} · ${rep.notes || ""}`),
      h("span", { style: { flex: 1 } }),
      h("button.btn.primary", { disabled: !due, onclick: () => navigate("repertuar", [String(id)], { mod: "tekrar" }) },
        due ? `${due} kartı tekrarla` : "Tekrar yok"),
      h("button.btn.danger", { onclick: async () => {
        if (!(await confirm("Repertuarı sil", `${rep.name} ve tüm kartları silinir.`, { ok: "Sil", danger: true }))) return;
        try { await api.del(`/api/repertoire/${id}`); navigate("repertuar"); } catch (e) { toast(e.message, "error"); }
      } }, icon("trash", "sm"))),
    h("div.split", {},
      sheet("Hat haritası", [
        h("div.graph-legend", { style: { marginBottom: "8px" } },
          h("span", {}, h("i", { style: { background: "var(--line-3)" } }), "yeni"),
          h("span", {}, h("i", { style: { background: "var(--dikkat)" } }), "öğreniliyor"),
          h("span", {}, h("i", { style: { background: "var(--onay)" } }), "ezberlendi"),
          h("span", {}, h("i", { style: { background: "var(--hasim)" } }), "unutuldu"),
          h("span", {}, h("i", { style: { background: "transparent", outline: "1px solid var(--accent)" } }), "sırası geldi")),
        h("div.doctrine", {}, lines.map((line) => h("div.line", { onmouseenter: () => showLine(line), onclick: () => showLine(line) },
          line.plies.map((p, i) => h(`span.ply${p.user_to_move ? ".user" : ""}${stateOf(p) ? `.${stateOf(p)}` : ""}${isDue(p) ? ".due" : ""}`,
            { title: p.card_id ? `${p.reps || 0} tekrar · ${p.due_at ? `sıra ${relTime(p.due_at)}` : "yeni"}` : "" },
            `${i % 2 === 0 ? `${i / 2 + 1}.` : ""}${fmtSan(p.san)}`)),
          h("button.btn.sm.ghost", { style: { marginLeft: "auto" }, title: "Bu hattı motora karşı oyna",
            onclick: (e) => { e.stopPropagation(); navigate("oyna", [], { hat: line.plies.map((p) => p.uci).join(" "), ad: rep.name, satir: line.line_san, renk: rep.color }); } },
          icon("oyna", "sm")))))]),
      h("aside.panel", {}, sheet("Önizleme", [preview]),
        sheet("Nasıl çalışır", [h("p.small.faint", {}, "Her kart, hamle sırasının sende olduğu bir pozisyon. Doğru bildikçe aralık uzar (1 gün → 3 → 8 → …). Yanlışta kart 10 dakika sonra geri gelir. 3+ tekrar ve 21+ gün aralıktaki kartlar ezberlenmiş sayılır.")]))));
  if (lines.length) showLine(lines[0]);
}

// ====================================================================== tekrar

async function mountDrill(repId) {
  const boardCol = h("div.board-col");
  const panel = h("aside.panel");
  el.append(h("div.view-head", {}, h("button.btn.ghost", { onclick: () => navigate("repertuar", repId ? [String(repId)] : []) }, icon("back", "sm"), "Açılışlar"),
    h("h1.view-title", {}, "Açılış tekrarı"), h("span.view-sub", { id: "dr-count" }, "")),
  h("div.split", {}, boardCol, panel));
  const stage = boardStage(boardCol, { orientation: "white", evalbar: false });
  dr = { stage, board: stage.board, panel, repId, exclude: [], card: null, startedAt: 0, done: 0, correct: 0, answered: false };
  dr.board.on("move", onDrillMove);
  keys.key("n", () => nextCard(), "Sonraki kart", () => dr?.answered);
  keys.key("enter", () => nextCard(), "", () => dr?.answered);
  keys.key("r", () => reveal(), "Cevabı göster", () => dr && !dr.answered);
  await nextCard();
}

async function nextCard() {
  if (!dr) return;
  let data;
  try {
    data = await api.get(`/api/repertoire/drill/next${qs({ repertoire_id: dr.repId, exclude: dr.exclude.slice(-30).join(",") })}`);
  } catch (e) { toast(e.message, "error"); return; }
  if (!dr) return;
  const count = document.getElementById("dr-count");
  if (count) count.textContent = dr.done ? `${dr.done} kart · ${dr.correct} doğru` : "";
  if (!data.card) {
    dr.board.set({ fen: "8/8/8/8/8/8/8/8 w - - 0 1", interactive: false, animate: false });
    dr.panel.replaceChildren(sheet("Tekrar", [
      h("p.prose", {}, dr.done ? `Oturum tamam: ${dr.done} kartın ${dr.correct} tanesini bildin.` : data.message),
      data.next_due_at ? h("p.small.faint", {}, `Sıradaki kart ${relTime(data.next_due_at)}.`) : null,
      h("button.btn.primary", { onclick: () => navigate("repertuar") }, "Açılışlara dön")]));
    if (dr.done) sound.win();
    return;
  }
  const card = data.card;
  dr.card = card;
  dr.answered = false;
  dr.startedAt = performance.now();
  const lastUci = card.line_uci ? card.line_uci.split(" ").pop() : null;
  dr.board.set({ fen: card.fen, orientation: card.side_to_move, legal: card.legal_moves, interactive: true, animate: false,
    lastMove: lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null });
  dr.board.setArrows([]);
  dr.feedback = h("div.feedback");
  dr.after = h("div");
  dr.panel.replaceChildren(
    sheet(null, [
      h("div.micro", {}, `${card.eco || ""} ${card.opening_name || ""}`.trim() || "Repertuar"),
      h("p.prompt", { style: { marginTop: "6px" } }, card.prompt),
      h("div.line-ctx", {}, card.line_san),
      h("div.small.faint", { style: { marginTop: "8px" } }, card.reps ? `${card.reps}. tekrar · aralık ${interval(card.interval_days)}` : "Yeni kart")]),
    sheet("Rapor", [dr.feedback, dr.after]),
    h("div.toolbar", {}, h("button.btn", { onclick: () => reveal() }, "Bilmiyorum, göster", h("span.kbd", {}, "R"))));
  dr.feedback.replaceChildren(h("p.msg.faint", {}, "Repertuarındaki hamleyi oyna."));
}

async function onDrillMove(uci) {
  if (!dr || dr.answered) return;
  const card = dr.card;
  dr.board.setInteractive(false);
  const ms = Math.round(performance.now() - dr.startedAt);
  let res;
  try {
    res = await api.post(`/api/repertoire/drill/${card.id}/answer`, { uci, ms_spent: ms });
  } catch (e) { dr.board.revert(); dr.board.setInteractive(true); toast(e.message, "error"); return; }
  if (!dr || dr.card !== card) return;
  dr.answered = true;
  dr.done += 1;
  dr.exclude.push(card.id);
  const r = res.result;
  moveSound(r.played_san, true, uci.slice(2, 4));
  if (r.correct) {
    dr.correct += 1;
    sound.correct(dr.correct);
    dr.board.flash(uci.slice(2, 4), "good");
    dr.feedback.replaceChildren(h("div.notice.good", {}, icon("check", "sm"), h("div.msg", {}, r.message)));
  } else {
    sound.wrong();
    dr.board.flash(uci.slice(2, 4), "bad");
    setTimeout(() => {
      if (!dr || dr.card !== card) return;
      dr.board.revert();
      dr.board.setArrows([{ from: res.expected.uci.slice(0, 2), to: res.expected.uci.slice(2, 4), kind: "dost", draw: true }]);
    }, 600);
    dr.feedback.replaceChildren(h(`div.notice.${r.book_alternative ? "warn" : "bad"}`, {}, icon("close", "sm"), h("div.msg", {}, r.message)));
  }
  showAfter(res.schedule);
  if (r.correct) setTimeout(() => { if (dr && dr.card === card && dr.answered) nextCard(); }, 1100);
}

async function reveal() {
  if (!dr || dr.answered || !dr.card) return;
  const card = dr.card;
  try {
    const res = await api.post(`/api/repertoire/drill/${card.id}/reveal`);
    dr.answered = true;
    dr.done += 1;
    dr.exclude.push(card.id);
    dr.board.setInteractive(false);
    dr.board.setArrows([{ from: res.expected.uci.slice(0, 2), to: res.expected.uci.slice(2, 4), kind: "dost", draw: true }]);
    dr.feedback.replaceChildren(h("div.notice.warn", {}, icon("eye", "sm"), h("div.msg", {}, `Doğrusu ${fmtSan(res.expected.san)}. Kart 10 dakika sonra tekrar gelecek.`)));
    showAfter(null);
  } catch (e) { toast(e.message, "error"); }
}

function showAfter(schedule) {
  dr.after.replaceChildren(
    schedule ? h("div.srs-card", { style: { marginTop: "10px" } }, h("span.micro", {}, "Sonraki tekrar"),
      h("span.when", {}, schedule.next_in || interval(schedule.interval_days))) : null,
    h("div.row", { style: { marginTop: "12px" } }, h("button.btn.primary", { onclick: () => nextCard() }, "Sonraki", h("span.kbd", {}, "N"))));
  if (!reduced()) animate(dr.after, [{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
}

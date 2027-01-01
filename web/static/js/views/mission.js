// Gorev kipi: oyun ekraninin gorev parcalari. play.js canli oyunu yurutur ve
// bu modulu kancalarla cagirir; burada tahmin sorusu, plan beyani, acilis
// haritasi, gorev brifingi, suresiz devam seridi ve gorev raporu kurulur.
// Sunucu sozlesmesi: web/routes/play.py ve web/routes/mission.py.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { num, plyLabel } from "../core/format.js";
import { toast } from "../ui/overlays.js";
import { miniBoard } from "../board/extras.js";
import { paceSeg } from "./pace.js";
import { createForecast } from "./forecast.js";
import { createIntent } from "./intent.js";
import { renderMatrix } from "./matrix.js";
import { renderOpeningTree } from "./openingTree.js";
import { sheet, fmtSan } from "./common.js";
import { adversaryBrief } from "./adversaryPicker.js";
import * as fx from "../ui/fx.js";
import { adversaryTechniques, signatureChips } from "./ttp.js";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const GRADE_TR = { exact: "Tam isabet", candidate: "Yakın", miss: "Tutmadı", skip: "Geçildi" };
const pc = (rate) => `%${Math.round((Number(rate) || 0) * 100)}`;

/** Sonucun oyuncu gozunden karsiligi: win | loss | draw | open. */
export function outcomeOf(result, userColor) {
  if (!result || result === "*") return "open";
  if (result === "1/2-1/2") return "draw";
  return (result === "1-0") === (userColor === "white") ? "win" : "loss";
}

const OUTCOME_TR = { win: "zafer", loss: "yenilgi", draw: "beraberlik", open: "yarıda" };

// ====================================================================== kurulum

/** Oyun turu adiminda gorev seciliyken gorunen kisa tarif. */
export function missionNote() {
  return h("ul.ms-points", {},
    h("li", {}, h("b", {}, "Düşmanı oku. "), "Kritik anlarda iki saat de durur; düşmanın oynayacağı hamleyi tahtada işaretlersin."),
    h("li", {}, h("b", {}, "Planını beyan et. "), "Teoriden çıkınca kısa ve uzun vadeli bir plan seçersin; her hamlen bu plana göre işaretlenir."),
    h("li", {}, h("b", {}, "Görev raporu. "), "Oyun bitince tahmin isabetin, plan uyumun ve oyunun teknik matrisi çıkar."));
}

/**
 * Gorev brifingi: ayarlarin (``orders``) yerine baslangic konumundan acilis haritasi;
 * dalin uzerine gelince konum onizlenir. ``close()`` ayarlari geri getirir.
 */
export function openBriefing({ orders, title, fen = null, orientation = "white", facts, adversary = null, onStart, onClose }) {
  const boardSlot = h("div");
  const caption = h("p.small.faint", {}, "Bir dalın üstüne gel ya da ok tuşlarıyla gez: konum burada görünür.");
  const show = (node) => {
    boardSlot.replaceChildren(miniBoard(node?.fen || fen || START, { size: 268, orientation }));
    caption.textContent = node ? `${node.text ? node.text : fmtSan(node.san)} · ${node.name || node.line_name || "adsız hat"}`
      : "Bir dalın üstüne gel ya da ok tuşlarıyla gez: konum burada görünür.";
  };
  show(null);
  const treeSlot = h("div", {}, h("div.busy-line"));
  api.post("/api/analyze/opening-tree", fen ? { fen } : {})
    .then((data) => treeSlot.replaceChildren(renderOpeningTree(data, { onPreview: show, onPick: show })))
    .catch((e) => treeSlot.replaceChildren(h("p.faint", {}, `Açılış haritası alınamadı: ${e.message}`)));
  const start = h("button.btn.primary.lg.wide", { onclick: () => onStart() }, "Göreve başla", h("span.kbd", {}, "⏎"));
  // Secilen dusmanin dosya ozeti ve tarzi (yoksa yer kaplamaz).
  const actorSlot = h("div");
  if (adversary) {
    actorSlot.append(h("div.busy-line"));
    adversaryBrief(adversary).then((node) => actorSlot.replaceChildren(node))
      .catch((e) => actorSlot.replaceChildren(h("p.small.faint", {}, `Düşman dosyası alınamadı: ${e.message}`)));
  }
  const back = h("button.btn.ghost.wide", { onclick: () => close() }, icon("back", "sm"), "Ayarlara dön");
  const el = h("div.orders.appear.ms-brief", {},
    h("div.form", {},
      h("p.prose", {}, "Oyun bu dallardan birine girebilir. Gambit dalları şimşekle işaretli: kimin materyal verdiğini önceden bil, düşmanın nereye sapabileceğini gör."),
      treeSlot),
    h("aside.preview", {}, boardSlot, caption, sheet("Görev özeti", [facts]), actorSlot, start, back));
  const before = title.textContent;
  orders.replaceWith(el);
  // Brifing bir dosya gibi acilir: serit akar, bolumler sirayla gelir.
  const opening = fx.dossier(el, { kind: "hasim" });
  title.textContent = "Görev brifingi";
  // Odak baslat dugmesinde ama sayfa basa doner: dar ekranda harita ve dosya once okunur.
  setTimeout(() => { start.focus({ preventScroll: true }); el.scrollIntoView({ block: "start", behavior: "instant" }); }, 60);
  let open = true;
  function close() {
    if (!open) return;
    open = false;
    opening.cancel();
    el.replaceWith(orders);
    title.textContent = before;
    onClose?.();
  }
  return { start, close };
}

// ====================================================================== suresiz devam

/** Suresiz devam sirasinda tahtanin altindaki serit (yoksa null). */
export function overtimeBanner(state) {
  if (!state.overtime || state.status !== "active") return null;
  const official = OUTCOME_TR[outcomeOf(state.result, state.user_color)];
  return h("div.notice.warn.ot-banner", { role: "status" }, icon("clock", "sm"),
    h("div", {}, h("b", {}, "Süresiz devam. "),
      `Süren bitti; resmi sonuç ${official} (${state.termination || "Süre bitti"}) olarak kayıtlı ve değişmez. `,
      "Bu bölümdeki hamleler profil ölçümüne katılmaz."));
}

/** Suresiz devam bittiyse nasil bittigi (yoksa null). */
export function overtimeEnd(state) {
  if (!state.overtime || state.status === "active" || !state.overtime_termination) return null;
  const how = OUTCOME_TR[outcomeOf(state.overtime_result, state.user_color)];
  return `Süresiz devam: ${state.overtime_termination} · ${how}`;
}

// ====================================================================== canli gorev

/**
 * board: Board. hooks: {
 *   state(): guncel durum, applyState(state, opts), afterReply(next, started): motor hamlesini isler,
 *   guides(): tahtadaki yonlendirme oklari, refreshGuides(), openDrawer(), setBusy(on), browsing(), root: tahta sutunu }
 */
export function createMission({ liveId, board, hooks }) {
  let dead = false;
  let current = null;       // bekleyen tahmin sorusu
  let declKey = null;       // beyan edilen planin imzasi
  let applied = 0;          // bu beyana islenmis uyum kaydi
  let treeAt = -1;
  let loading = false;
  let report = null;

  const fc = createForecast({
    board, extraShapes: () => hooks.guides(),
    onSubmit: ({ uci, line }) => { endScan(); send(line ? { line } : { uci }); },
    onSkip: () => { endScan(); send({ skip: true }); },
  });
  const intent = createIntent({ board, onDeclare: declare, onRedeclare: () => loadOptions() });

  const pauseNote = h("div.ms-pause", { role: "status", hidden: true }, icon("pause", "sm"),
    h("span", {}, h("b", {}, "Saatler durdu. "), "Tahmin bitene kadar kendi hamlen kapalı."));
  const nudgeText = h("span.grow");
  const nudge = h("div.ms-nudge", { hidden: true }, icon("target", "sm"), nudgeText,
    h("button.btn.sm.primary", { onclick: () => loadOptions() }, "Planını beyan et"));
  const planLine = h("div.ms-plan", { hidden: true });
  const lineNote = h("p.ms-linenote.small", { hidden: true });
  const reportSlot = h("div");
  // Oyunu bolen sorular buradan kisilir: acik soru once gecilir, sonra siklik degisir.
  const pace = paceSeg({ onPick: async (key) => {
    if (key === "akici" && current) { endScan(); await send({ skip: true }); }
    if (dead) return;
    try {
      hooks.applyState(await api.post(`/api/play/${liveId}/pace`, { pace: key }), { animate: false });
    } catch (e) { toast(e.message, "error"); throw e; }
  } });
  const paceRow = h("div.ms-pace", {}, h("span.micro", {}, "Oyun sırasında soru"), pace.el);
  const strip = h("div.ms-strip", {}, pauseNote, fc.el, nudge, planLine, lineNote, reportSlot, paceRow);

  // Baslik bilesenin icinde (secenek/beyan gorunumu); burada yalnizca giris metni basliklidir.
  const intro = h("div.ms-intro", {},
    h("div.micro", {}, "Plan beyanı"),
    h("p.small.faint", {}, "Teoriden çıkınca kısa ve uzun vadeli planını beyan edeceksin. İstersen şimdiden seç."),
    h("button.btn.sm", { onclick: () => loadOptions() }, icon("target", "sm"), "Plan seçeneklerini getir"));
  const intentSheet = sheet(null, [intro, intent.el], { id: "ms-intent" });
  const treeSlot = h("div");
  // Baslik harita bileseninin icinde ("Açılış haritası"): sayfa ikinci kez yazmaz.
  const treeSheet = sheet(null, [treeSlot], { id: "ms-tree" });
  treeSheet.hidden = true;

  // ---------------------------------------------------------------- tahmin

  // Dusmani okuma ani: tahtanin uzerinden tarama gecer, iki saat de donar (fx.scan).
  let scanning = null;
  function startScan() {
    scanning?.cancel();
    const target = hooks.root.querySelector(".bd-wrap") || board.root;
    scanning = fx.scan(target, { clocks: [...hooks.root.querySelectorAll(".nameplate .clock")] });
  }
  function endScan() { scanning?.end(); scanning = null; }

  async function send(body) {
    if (!current) return;
    hooks.setBusy(true);
    const started = performance.now();
    let next;
    try {
      next = await api.post(`/api/play/${liveId}/forecast`, body);
    } catch (e) {
      hooks.setBusy(false);
      toast(e.message, "error");
      current = null;
      fc.close();
      try { hooks.applyState(await api.get(`/api/play/${liveId}`), { animate: false }); } catch { /* sayfa yenilenince duzelir */ }
      return;
    }
    current = null;
    if (dead) return;
    await hooks.afterReply(next, started);
    if (dead) return;
    const r = next.forecast_result;
    if (r?.grade && r.grade !== "skip") fc.reveal(r);
    else fc.close();
  }

  // ---------------------------------------------------------------- plan

  function focusIntent() {
    // Yalnizca yan seridin kendi kaydirmasi: sayfa (ve tahta) yerinden oynamaz.
    const rail = intentSheet.closest(".ps-rail");
    if (rail && rail.scrollHeight > rail.clientHeight) rail.scrollTo({ top: rail.scrollTop + intentSheet.getBoundingClientRect().top - rail.getBoundingClientRect().top, behavior: "instant" });
  }

  async function loadOptions() {
    if (loading) return;
    loading = true;
    focusIntent();
    try {
      const options = await api.get(`/api/play/${liveId}/intent/options`);
      if (dead) return;
      intro.hidden = true;
      intent.offer(options);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      loading = false;
    }
  }

  async function declare({ short, long }) {
    try {
      const next = await api.post(`/api/play/${liveId}/intent`, { short, long });
      if (dead) return;
      toast("Plan beyan edildi: hamlelerin artık bu plana göre işaretlenecek.", "success", { duration: 2600 });
      hooks.applyState(next, { animate: false });
    } catch (e) {
      toast(e.message, "error");
      declKey = null;
    }
  }

  function syncIntent(m) {
    const d = m.intent?.declared || {};
    const marks = (m.adherence || []).filter((r) => d.index === null || d.index === undefined || r.index >= d.index);
    renderPlanLine(d, marks);
    if (!d.short && !d.long) { declKey = null; return; }
    intro.hidden = true;
    const key = `${d.index}|${d.short?.key || ""}|${d.long?.key || ""}`;
    if (key !== declKey || marks.length < applied) {
      declKey = key;
      applied = 0;
      intent.setDeclared({ short: d.short, long: d.long });
    }
    marks.slice(applied).forEach((r) => intent.mark(r));
    applied = marks.length;
    for (const horizon of ["short", "long"]) {
      const check = m.intent?.check?.[horizon];
      if (check && (check.valid === false || check.achieved)) intent.invalidate({ ...check, horizon });
    }
  }

  function renderPlanLine(d, marks) {
    if (!d.short && !d.long) { planLine.hidden = true; return; }
    planLine.hidden = false;
    const part = (horizon, label) => {
      const item = d[horizon];
      if (!item) return null;
      const rows = marks.filter((r) => r.horizon === horizon);
      const measured = rows.filter((r) => r.fits === true || r.fits === false).length;
      const fit = rows.filter((r) => r.fits === true).length;
      return h("span.ms-plan-item", {}, h("span.micro", {}, label), h("b", {}, item.title),
        h("span.mono.faint", { title: "Plana uyan hamle / ölçülen hamle" }, measured ? `${fit}/${measured}` : "–"));
    };
    // Son hamlenin iki vadeye gore notu ayri ayri yazilir.
    const last = marks[marks.length - 1];
    const lastMarks = last ? marks.filter((r) => r.index === last.index) : [];
    const word = (r) => `${r.horizon === "short" ? "kısa vadeye" : "uzun vadeye"} ${r.fits === true ? "uydu" : r.fits === false ? "uymadı" : "sayılmadı"}`;
    const tone = lastMarks.some((r) => r.fits === false) ? "miss" : lastMarks.some((r) => r.fits === true) ? "fit" : "neutral";
    planLine.replaceChildren(
      h("div.ms-plan-items", {}, part("short", "Kısa vade"), part("long", "Uzun vade")),
      last ? h(`span.ms-last.ms-${tone}`, {}, `Son hamle ${fmtSan(last.san || "")}: ${lastMarks.map(word).join(", ")}`) : null,
      h("button.btn.sm.ghost", { onclick: () => focusIntent() }, "Ayrıntı"));
  }

  // ---------------------------------------------------------------- acilis haritasi

  function preview(node) {
    const st = hooks.state();
    if (!node || fc.active || hooks.browsing() || st.status !== "active") { hooks.refreshGuides(); return; }
    const turn = st.board.turn;
    const other = turn === "white" ? "black" : "white";
    const shapes = (node.moves || []).slice(0, 4).map((u, i) => ({
      from: u.slice(0, 2), to: u.slice(2, 4), kind: (i % 2 === 0 ? turn : other) === st.user_color ? "dost" : "hasim",
      label: String(i + 1), width: 0.1, opacity: 0.8,
    }));
    board.setArrows([...hooks.guides(), ...shapes]);
  }

  async function loadTree(state) {
    const at = state.san.length;
    if (at === treeAt) return;
    treeAt = at;
    try {
      const data = await api.get(`/api/play/${liveId}/opening-tree`);
      if (dead || treeAt !== at) return;
      treeSlot.replaceChildren(renderOpeningTree(data, { onPreview: preview, onPick: preview }));
      treeSheet.hidden = false;
    } catch {
      treeSheet.hidden = true;
    }
  }

  // ---------------------------------------------------------------- durum

  /** Tahmin paneli acikken (soru ya da sonuc) tahta kuculur; panel kaydirmadan gorunur. */
  function onState(state) {
    const m = state.mission;
    if (!m || dead) return;
    const active = state.status === "active";
    const pending = active ? m.forecast_pending : null;
    paceRow.hidden = !active;
    pace.set(m.pace);
    if (pending && (!fc.active || current?.index !== pending.index)) {
      current = pending;
      fc.ask(pending);
      startScan();
    } else if (!pending && fc.active) {
      current = null;
      fc.close();
      endScan();
    }
    hooks.root.classList.toggle("ms-paused", !!pending);
    pauseNote.hidden = !pending;
    syncIntent(m);
    const due = active && m.intent?.due;
    nudge.hidden = !due;
    nudgeText.textContent = due ? m.intent.due_reason || "Planını beyan et." : "";
    const line = active ? m.forecast_line : null;
    lineNote.hidden = !line;
    lineNote.textContent = line ? `Hat tahminin açık: ${line.predicted.length} yarım hamle; hat oynandıkça notlanacak.` : "";
    if (active && state.in_book) loadTree(state);
    else { treeSheet.hidden = true; treeAt = -1; }
    if (!active) {
      // Oyun bitti: son tahmin sonucu da kalkar (sonuc sirasinda eski kart durmaz).
      fc.close();
      endScan();
      // Biten oyunda plan beyani sunulmaz: secenekler kapanir, olcum gorev raporunda.
      intentSheet.remove();
      planLine.hidden = true;
      if (m.summary && !report) {
        report = missionReport(m.summary, state.adversary);
        // Rapor sonuc kartindan (muhur, puan, acilanlar) sonra gelir.
        report.el.classList.add("ps-late");
        reportSlot.replaceChildren(report.el);
      }
    }
  }

  return {
    strip,
    /** Dar ekranda komuta seridine giren tahmin eylemleri (forecast.js). */
    dock: fc.dock,
    sheets: [intentSheet, treeSheet],
    onState,
    /** Kullanici hamle yapmadan once: acik kalan tahmin sonucu kapanir. */
    beforeMove() { if (!fc.active) fc.close(); },
    /** Hamle yanitinda tamamlanan hat tahmini varsa notu gosterilir. */
    onReply(next) { if (next.forecast_line_result) { fc.reveal(next.forecast_line_result); } },
    get blocking() { return fc.active; },
    /** Durum bandindaki "Planlari gor" dugmesi. */
    declare() { loadOptions(); },
    turnLabel(state) { return state.status === "active" && state.mission?.forecast_pending ? "Düşmanı oku" : null; },
    setMatrix(matrix) { report?.setMatrix(matrix); },
    destroy() { dead = true; scanning?.cancel(); fc.destroy(); intent.destroy(); hooks.root.classList.remove("ms-paused"); },
  };
}

// ====================================================================== gorev raporu

function forecastRow(r) {
  const grade = r.grade || "skip";
  const first = r.plies?.[0] || null;
  const actual = r.actual_san || first?.actual_san;
  const predicted = r.predicted_san || first?.predicted_san;
  const at = r.ply !== null && r.ply !== undefined ? plyLabel(Number(r.ply) + 1) : "";
  return h(`li.ms-g-${grade}`, {},
    h("span.ms-g-label", {}, r.kind === "line" ? `${GRADE_TR[grade] || grade} · hat` : GRADE_TR[grade] || grade),
    h("span.mono", {}, actual ? `${at}${fmtSan(actual)}` : at),
    grade !== "skip" && predicted ? h("span.small.faint", {}, `tahminin ${fmtSan(predicted)}`) : null);
}

function intentRow(label, r) {
  if (!r?.n) return h("li", {}, h("b", {}, label), h("span.faint", {}, "ölçülen hamle yok"));
  return h("li", {}, h("b", {}, label), h("span.mono", {}, `${r.k}/${r.n}`),
    h("span", {}, `${pc(r.rate)} uyum · %95 aralık ${pc(r.low)}–${pc(r.high)}`),
    r.neutral ? h("span.faint", {}, `${r.neutral} hamle sayılmadı`) : null);
}

/** Gorev sonu: tahmin ozeti, plan uyumu ve (analiz bitince) bu oyunun teknik matrisi. */
/**
 * Dusmanin imza teknikleri (yan serit ve gorev raporu): her teknik bir cip; uzerine gelince ya da
 * dokununca Turkce aciklamasi, nasil fark edildigi ve bu dusmana ozgu notu acilir. Teknik yoksa kendini kaldirir.
 */
export function adversaryTtp(actor, { title = "Düşmanın imza teknikleri", hint = true, cls = "" } = {}) {
  const list = h("div.ms-ttp-list", {}, h("div.ttp-skel", { "aria-hidden": "true" }, h("i"), h("i.short")));
  const el = h(`section.ms-ttp${cls}`, { "aria-label": title },
    h("div.micro", {}, title),
    hint ? h("p.small.faint.ms-ttp-hint", {}, "Üstüne gel ya da dokun: ne olduğu, nasıl fark edildiği.") : null,
    list);
  adversaryTechniques(actor?.id).then((items) => {
    if (!items.length) { el.remove(); return; }
    list.replaceChildren(signatureChips(items));
  });
  return el;
}

export function missionReport(summary, actor = null) {
  const f = summary.forecast || {};
  const hit = f.hit || {};
  const it = summary.intent || {};
  const records = summary.forecasts || [];
  const mxSlot = h("div");
  const detail = h("p.small.ms-mx-detail");
  const examples = (list) => (list || []).slice(0, 4).map((e) => `${plyLabel(e.ply)}${fmtSan(e.san || "")}`).join(", ");
  function setMatrix(matrix) {
    if (!matrix) {
      mxSlot.replaceChildren(h("p.small.faint", {}, "Analiz bitince bu oyunun teknik matrisi burada görünür."));
      return;
    }
    detail.textContent = "";
    mxSlot.replaceChildren(renderMatrix(matrix, {
      hideEmptyRows: true,
      onCell: (c) => {
        detail.textContent = [c.red ? `Düşman: ${examples(c.red_examples)}` : null,
          c.blue ? `Sen: ${examples(c.blue_examples)}` : null].filter(Boolean).join(" · ");
      },
    }), detail);
  }
  setMatrix(summary.matrix);
  // Baslik buyuk harfe cevrilir; dusmanin (Ingilizce) adi alttaki satirda kalir.
  const el = sheet("Görev raporu", [
    actor ? h("p.small.ms-rep-actor", {}, `Düşman: ${actor.name} · ${actor.kind_tr || "tür bilinmiyor"} · atfedilen ülke ${actor.country_tr || "bilinmiyor"}`,
      actor.style_label ? ` · tarz: ${actor.style_label}` : "", " ",
      h("button.btn.sm.ghost", { onclick: () => navigate("dusmanlar", [actor.id]) }, icon("doc", "sm"), "Dosyayı aç")) : null,
    actor ? adversaryTtp(actor, { title: "Bu düşmanın imza teknikleri", hint: false, cls: ".ms-ttp-report" }) : null,
    h("div.ms-rep", {},
      h("section.ms-rep-block", {},
        h("div.micro", {}, "Düşmanı okuma"),
        f.n ? h("div.ms-rep-figure", {}, h("b.figure", {}, pc(hit.rate)),
          h("span.small", {}, `${hit.k}/${hit.n} tahmin isabetli (tam isabet ya da yakın) · %95 aralık ${pc(hit.low)}–${pc(hit.high)}`)) : null,
        h("p.small", {}, f.n ? `Tahmin başına ortalama puan: ${num(f.points, 1)}.${f.skipped ? ` Geçtiğin soru: ${f.skipped}.` : ""}`
          : f.skipped ? `Sorulan ${f.skipped} soruyu da geçtin; isabet oranı hesaplanmadı.` : "Bu oyunda tahmin sorulmadı."),
        records.length ? h("ol.ms-rep-list", {}, records.map(forecastRow)) : null),
      h("section.ms-rep-block", {},
        h("div.micro", {}, "Plan uyumu"),
        (summary.adherence || []).length
          ? h("ul.ms-rep-list", {}, intentRow("Kısa vade", it.short), intentRow("Uzun vade", it.long))
          : h("p.small.faint", {}, "Bu oyunda beyan edilmiş bir plan ölçülmedi.")),
      h("section.ms-rep-block.ms-rep-wide", {}, h("div.micro", {}, "Teknik matrisi · bu oyun"), mxSlot)),
  ], { cls: "ms-report" });
  return { el, setMatrix };
}

// Oyna: gorev emri (kurulum) ve canli oyun.
// Kullanici cogunlukla burada oynar: saat, on-hamle, kitap geri bildirimi,
// kademeli ipucu, oyun sonu muhru ve otomatik analiz.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { store, setting, saveSetting, remember, recall } from "../core/store.js";
import { navigate } from "../core/router.js";
import { num, plyLabel } from "../core/format.js";
import { toast, confirm, tooltip, pushLayer } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { animate, stampIn, reduced } from "../ui/motion.js";
import { miniBoard } from "../board/extras.js";
import { parseFen } from "../board/board.js";
import { fieldNote } from "./learnField.js";
import { createPlanner } from "./planner.js";
import { createOpeningPicker, fenAfter } from "./openingPicker.js";
import { createMission, missionNote, openBriefing, overtimeBanner, overtimeEnd, outcomeOf, adversaryTtp } from "./mission.js";
import { createAdversaryPicker } from "./adversaryPicker.js";
import { createAlarm } from "./alarm.js";
import { paceSeg } from "./pace.js";
import { createCampaignPlay } from "./campaignPlay.js";
import { createStateBand, stateOf } from "./playState.js";
import * as fx from "../ui/fx.js";
import { setEngineThinking } from "../shell.js";
import { onGameEnd as vaultGameEnd, forgetGameEnd } from "../core/vault.js";
import { keyScope, sheet, nameplate, boardStage, moveList, moveSound, fmtSan, followJob, emptyState } from "./common.js";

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
  // Komut paletinden "Yeni oyun: Siyah" kurulum ekrani acikken de islemeli.
  if (!keyChanged && (args[0] || !Object.keys(query).length)) return;
  // Oyundan oyuna geciste (rovans, siradaki gorev) odak kipi kapanip acilmaz: kenar cubugu kayip geri gelmez.
  unmount({ keepFocus: Boolean(args[0]) });
  el.replaceChildren();
  await mount(el, args, query);
}

export function unmount({ keepFocus = false } = {}) {
  keys?.dispose();
  setEngineThinking(false);
  if (!keepFocus) document.documentElement.dataset.focus = "";
  if (ctx) {
    clearInterval(ctx.timer);
    ctx.planner?.destroy();
    ctx.mission?.destroy();
    ctx.alarm?.destroy();
    ctx.fx?.forEach((handle) => handle.cancel());
    clearInterval(ctx.alarmChip?.timer);
    ctx.campaign?.destroy();
    ctx.dropWide?.();
    ctx.removeDrawerLayer?.();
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
    // Gorev varsayilan; eski kayitli secim (modeV yok) gorevi gizlemesin.
    mode: query.hat || query.acilis ? "opening" : (saved.modeV === 2 && saved.mode) || "mission",
    goal: null,
    assisted: false,
    fen: query.fen || null,
    adversary: null,      // /api/adversaries kisa kaydi; secilmezse Stockfish tarzsiz oynar
  };
  if (query.hat) {
    const uci = query.hat.split(/\s+/).filter(Boolean);
    form.goal = { uci, name: query.ad || "Seçilen hat", line: query.satir || "", side: uci.length % 2 === 1 ? "white" : "black" };
  }

  const active = (store.get("state")?.active_games || [])[0];
  const head = h("div.view-head", {},
    h("h1.view-title", {}, "Yeni oyun"),
    h("span.view-sub", {}, "Motora karşı oyun. Bitince her hamle Stockfish ile incelenir ve profiline işlenir."));

  // --- 1 taraf
  const sideButtons = [
    ["white", "Beyaz", [h("img", { src: "/static/pieces/wK.svg", alt: "" })]],
    ["black", "Siyah", [h("img", { src: "/static/pieces/bK.svg", alt: "" })]],
    ["random", "Rastgele", [h("span.split-king", {}, h("img", { src: "/static/pieces/wK.svg", alt: "" }), h("img", { src: "/static/pieces/bK.svg", alt: "" }))]],
  ].map(([key, label, art]) => h("button", { "aria-pressed": String(form.color === key), onclick: () => {
    form.color = key; sideButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key))); sound.tick();
    picker?.setSide(key); refresh();
  }, "data-key": key }, art, h("span", {}, label)));

  // --- 2 guc
  const readout = h("div.figure");
  const label = h("span.faint");
  const advice = h("div.small.faint");
  const slider = h("input", { type: "range", min: 0, max: list.length - 1, step: 1, value: form.strength,
    "aria-label": "Motor gücü" });
  slider.addEventListener("input", () => { form.strength = Number(slider.value); sound.tick(); refresh(); });

  // --- dusman (istege bagli)
  const adversaryPicker = createAdversaryPicker({ initial: query.dusman || saved.adversary || null,
    onChange: (actor) => { form.adversary = actor; refresh(); } });

  // --- 3 zaman
  const tcButtons = (meta.time_controls || []).map((tc) => h("button", { "aria-pressed": String(form.tc === tc.key),
    "data-key": tc.key, onclick: () => {
      form.tc = tc.key; tcButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === tc.key))); sound.tick(); refresh();
    } }, h("b", {}, tc.key === "none" ? "∞" : tc.key), h("span", {}, tc.key === "none" ? "Süresiz" : tc.label.split(" ")[1])));

  // --- 4 gorev turu
  const modeSeg = h("div.seg", { role: "group", "aria-label": "Oyun türü" });
  const modeBody = h("div.mode-body");
  const setMode = (mode) => {
    form.mode = mode;
    modeSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    renderMode();
    refresh();
  };
  for (const [mode, text] of [["mission", "Görev"], ["free", "Serbest oyun"], ["opening", "Açılış antrenmanı"]]) {
    modeSeg.appendChild(h("button", { "data-mode": mode, "aria-pressed": String(form.mode === mode), onclick: () => setMode(mode) }, text));
  }
  const setColor = (key) => {
    form.color = key;
    sideButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.key === key)));
  };
  let picker = null;
  const pace = paceSeg();
  function renderMode() {
    if (form.mode === "mission") {
      modeBody.replaceChildren(missionNote(), h("div.micro", { style: { marginTop: "12px" } }, "Oyun sırasında soru"), pace.el);
      return;
    }
    if (form.mode !== "opening") {
      modeBody.replaceChildren(h("p.small.faint", { style: { marginTop: "8px" } },
        "Motor kendi seviyesinde oynar. Açılıştan sonra teori dışına çıktığın an kayda geçer."));
      return;
    }
    if (!picker) {
      picker = createOpeningPicker({
        side: form.color,
        onSide: (side) => { setColor(side); refresh(); },
        onChange: (goal) => { form.goal = goal; refresh(); },
      });
      if (form.goal) picker.setGoal(form.goal);
    }
    modeBody.replaceChildren(picker.el);
  }

  // --- 5 secenekler
  const assisted = h("input", { type: "checkbox" });
  assisted.addEventListener("change", () => { form.assisted = assisted.checked; refresh(); });

  // --- ozet
  const previewBoard = h("div");
  const summary = h("dl.kv");
  const startLabel = h("span", {}, "Oyunu başlat");
  const start = h("button.btn.primary.lg.wide.ps-start", { onclick: () => (form.mode === "mission" ? brief() : begin()) },
    startLabel, h("span.kbd", {}, "⏎"));
  // Brifing isteyene: istemeyen tek dokunusla tahtaya gecer.
  const direct = h("button.btn.ghost.wide", { onclick: () => begin(direct) }, "Brifingsiz oyna");
  const fenNote = form.fen ? h("div.notice.warn", {}, icon("pin", "sm"),
    h("div", {}, "Özel bir pozisyondan başlıyor. Bu oyun yardımlı sayılır ve profil ölçümüne katılmaz.")) : null;

  function refresh() {
    const s = list[form.strength] || {};
    readout.replaceChildren(...(s.elo ? [String(s.elo), h("small.ps-human", {}, "insan düzeyi")] : ["tam güç"]));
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
      h("dt", {}, "Düşman"), h("dd", {}, form.adversary
        ? `${form.adversary.name} · ${form.adversary.country_tr || "ülke bilinmiyor"} · ${s.elo ? `güç ~${s.elo} (insan derecesi)` : "güç tam"}`
        : s.elo ? `Stockfish · ${s.elo} insan düzeyi · ${s.label || ""}` : `Stockfish · ${s.label || "tam güç"}`),
      h("dt", {}, "Zaman"), h("dd", {}, tc?.key === "none" ? "Süresiz" : tc?.label || ""),
      h("dt", {}, "Tür"), h("dd", {}, form.mode === "opening" ? (form.goal ? form.goal.name : "açılış seçilmedi")
        : form.mode === "mission" ? "Görev: tahmin ve plan beyanı" : "Serbest"),
      h("dt", {}, "Ölçüm"), h("dd", {}, form.assisted || form.fen ? "profiline işlenmez" : "profiline işlenir"));
    start.disabled = form.mode === "opening" && !form.goal;
    startLabel.textContent = form.mode === "mission" ? "Brifinge geç" : "Oyunu başlat";
    direct.hidden = form.mode !== "mission";
  }

  // Gorev brifingi: ayarlarin yerine acilis haritasi; Esc ya da "Ayarlara don" geri getirir.
  let briefed = null;
  const brief = () => {
    if (start.disabled || briefed) return;
    briefed = openBriefing({ orders: el.querySelector(".orders"), title: head.querySelector(".view-title"),
      facts: summary.cloneNode(true), fen: form.fen, adversary: form.adversary?.id || null, orientation: form.color === "black" ? "black" : "white",
      onStart: () => begin(briefed.start), onClose: () => { briefed = null; start.focus(); } });
  };

  async function begin(button = start) {
    if (button.disabled) return;
    const s = list[form.strength] || {};
    const tc = (meta.time_controls || []).find((t) => t.key === form.tc) || {};
    button.disabled = true;
    remember("playSetup", { color: form.color, strength: form.strength, tc: form.tc, mode: form.mode, modeV: 2,
      adversary: form.adversary?.id || null });
    try {
      const state = await api.post("/api/play/new", {
        color: form.color, elo: s.elo ?? null, movetime_ms: movetimeFor(s.elo),
        mode: form.mode, opening_uci: form.mode === "opening" ? form.goal?.uci : null,
        base_sec: tc.base || null, inc_sec: tc.inc || 0, start_fen: form.fen, assisted: form.assisted,
        adversary: form.adversary?.id || null, pace: pace.value,
      });
      if (s.elo) saveSetting("engineElo", s.elo);
      if (query.patika) {
        // Patika dersinden gelen oyun: rota bitince "Uygula" adimi isaretlenir.
        try {
          const map = JSON.parse(sessionStorage.getItem("satranc.pathGames") || "{}");
          map[state.live_id] = query.patika;
          sessionStorage.setItem("satranc.pathGames", JSON.stringify(map));
        } catch { /* yok say */ }
      }
      sound.whoosh();
      navigate("oyna", [String(state.live_id)]);
    } catch (e) {
      button.disabled = false;
      toast(e.message, "error");
    }
  }

  const step = (title, body) => h("div.order-step", {}, h("div.body", {}, h("div.micro", {}, title), body));

  el.append(head,
    active ? h("div.resume", {}, icon("oyna"), h("div.grow", {}, h("b", {}, "Yarım kalan oyunun var"),
      h("div.small.faint", {}, `${active.ply} yarım hamle · ${active.opening_goal || "serbest oyun"}`)),
    h("button.btn", { onclick: async () => {
      if (!(await confirm("Oyunu bırak", "Yarım oyun terk edilmiş sayılır (sonuç kaydedilmez).", { ok: "Bırak", danger: true }))) return;
      try { await api.del(`/api/play/${active.id}`); } catch (e) { toast(e.message, "error"); return; }
      const { refreshState } = await import("../main.js");
      await refreshState();
      update([], query, true);
    } }, "Bırak"),
    h("button.btn.primary", { onclick: () => navigate("oyna", [String(active.id)]) }, "Devam et")) : null,
    h("div.orders.appear", {},
      h("div.form", {},
        step("Taraf", h("div.side-pick", {}, sideButtons)),
        step("Düşman", adversaryPicker.el),
        step("Düşman gücü", h("div.strength", {}, h("div.readout", {}, readout, label), slider,
          scaleFor(list), advice,
          h("p.small.faint.ps-strength-note", {}, "Güç, insan derecesiyle ölçülür: düşman, Lichess'te bu dereceye sahip bir oyuncu kadar ve onun gibi hata yapar."),
          h("p.small.faint.ps-strength-note", {}, "Ölçek: Lichess hızlı oyun derecesi (insan). Stockfish'in kendi derecesi değildir."))),
        step("Zaman", h("div.tc-grid", {}, tcButtons)),
        step("Oyun türü", h("div", {}, modeSeg, modeBody)),
        step("Seçenekler", h("div.stack", {},
          h("label.check", {}, assisted, "Yardımlı oyun: geri alma serbest, profil ölçümüne katılmaz"),
          h("p.small.faint", {}, "İpucu her oyunda kullanılabilir; ipucu alınan hamle ölçüme katılmaz.")))),
      h("aside.preview", {}, previewBoard, sheet("Oyun özeti", [summary]), fenNote, start, direct)));
  renderMode();
  refresh();
  keys.key("enter", () => (briefed ? begin(briefed.start) : form.mode === "mission" ? brief() : begin()), "Oyunu başlat");
  keys.key("escape", () => briefed?.close(), "Brifingden ayarlara dön");
  // Odak kaydirmadan (#29): dar ekranda ana dugme zaten ekranin altinda sabit durur (play.css).
  if (query.yeni && !active && matchMedia("(hover: hover)").matches) setTimeout(() => start.focus({ preventScroll: true }), 60);
}

function scaleFor(list) {
  // Etiketler kaydiricinin gercek konumlarinda: aralik esit degil (600…2400, MAKS).
  const marks = list.map((s, i) => [s, i]).filter(([s]) => [800, 1400, 2000, null].includes(s.elo));
  return h("div.scale", {}, marks.map(([s, i]) => h("span", {
    style: { left: `calc(${(i / (list.length - 1)) * 100}% + ${8 - (i / (list.length - 1)) * 16}px)` },
  }, s.elo ? String(s.elo) : "tam")));
}

// ====================================================================== canli oyun

async function mountGame(liveId) {
  let state;
  forgetGameEnd();
  // Odak kipi ilk karede kararlasir (kenar cubugu kayarak kapanmaz): iskelet de, tahta da son
  // genislikte cizilir, ilk hamlede bir sey yer degistirmez.
  const focusOn = setting("playFocus") !== false;
  setFocusInstant(focusOn);
  // Yuklenirken bos ekran yerine tahtanin son yerinde ve boyunda bir iskelet (ayni izgara).
  const skelCol = h("div.board-col", {}, h("div.skel.ps-skel-band.ps-skel-narrow"), h("div.ps-skel-plate"), h("div.skel.ps-skel-board"), h("div.ps-skel-plate"));
  const skel = h(`div.split.play-layout.ps-skel${focusOn ? ".focus" : ""}`, { "aria-busy": "true" }, skelCol,
    h("section.ps-rail", {}, h("div.skel.ps-skel-band")));
  el.append(skel);
  try {
    state = await api.get(`/api/play/${liveId}`);
    skel.remove();
  } catch (e) {
    skel.remove();
    el.append(emptyState("Oyun bulunamadı", e.message, [h("button.btn.primary", { onclick: () => navigate("oyna") }, "Yeni görev")]));
    return;
  }
  const player = store.get("profile");
  const strength = strengths().find((s) => s.elo === state.engine_elo) || {};
  const userPlate = nameplate({ name: player?.name || "Sen", sub: player?.rating_estimate ? `~${player.rating_estimate}` : "",
    color: state.user_color, tag: { text: "sen", kind: "dost" } });
  // Dusman secildiyse plaka onun adini, atfedilen ulkesini ve tarzini tasir; guc yine gorunur.
  const actor = state.adversary;
  const enginePlate = actor
    ? nameplate({ name: actor.name, sub: [actor.country_tr || "ülke bilinmiyor", actor.style_label,
      state.engine_elo ? `güç ~${state.engine_elo} (insan derecesi)` : "güç tam"].filter(Boolean).join(" · "),
    color: state.user_color === "white" ? "black" : "white", tag: { text: "düşman", kind: "hasim" }, lang: "en" })
    : nameplate({ name: "Stockfish", sub: state.engine_elo ? `${state.engine_elo} insan düzeyi · ${strength.label || ""}` : strength.label || "tam güç",
      color: state.user_color === "white" ? "black" : "white", engine: true, tag: { text: "düşman", kind: "hasim" } });
  const plates = state.user_color === "white" ? { white: userPlate, black: enginePlate } : { white: enginePlate, black: userPlate };

  const boardCol = h("div.board-col");
  const panel = h("aside.panel.play-panel", { "aria-label": "Kontrol paneli" });
  const title = h("div.view-head.play-title", {},
    h("h1.view-title", {}, state.campaign ? "Sefer görevi" : { opening: "Açılış antrenmanı", mission: "Görev" }[state.mode] || "Serbest oyun"),
    h("span.view-sub", { id: "play-opening" }, ""));
  // Yan serit: oyunun durumuna gore degisen her sey (bant, alarm, tahmin, plan, harita, puan, rapor).
  // Tahta sutununda yalniz plakalar, tahta ve komuta seridi durur: hicbir panel tahtayi oynatmaz.
  const rail = h("section.ps-rail", { "aria-label": "Görev durumu" });
  const layout = h(`div.split.play-layout${focusOn ? ".focus" : ""}`, {}, boardCol, rail, panel);
  el.append(title, layout);

  const stage = boardStage(boardCol, { orientation: state.user_color, interactive: false, evalbar: false, plates, premove: setting("premove") });
  const board = stage.board;
  ctx = { liveId, state, stage, board, userPlate, enginePlate, plates, busy: false, hint: null, hintTier: 0, timer: null, fx: [],
    premove: null, resignArmed: false, clockBase: null, flagged: false, planner: null, lastEngineArrow: null,
    routeDone: false, mission: null };

  // --- panel
  const statusLine = h("div.row.between", {}, h("span.micro", { id: "turn-label" }, ""), h("span.small.faint", { id: "move-count" }, ""));
  const feedback = h("div.feedback");
  const route = h("div.route");
  const list = moveList({ startPly: plyOffset(state), onPick: (i) => browse(i) });
  // Dugme yazilari span.lbl icinde: dar ekranda yalniz simge kalir (ad aria-label'da).
  const hintBtn = h("button.btn.sm", { onclick: () => askHint(), title: "Kademeli ipucu · H", "aria-label": "İpucu" }, icon("hint", "sm"), h("span.lbl", {}, "İpucu"));
  const planBtn = h("button.btn.sm", { onclick: () => { togglePlanner(); openDrawer(true); }, title: "Harekât planı · P", "aria-label": "Harekât planı" }, icon("target", "sm"), h("span.lbl", {}, "Plan"));
  const planSlot = h("div");
  const takebackBtn = h("button.btn.sm.ghost", { onclick: () => takeback(), title: "Geri al · ⌘Z" }, icon("undo", "sm"));
  const flipBtn = h("button.btn.sm.ghost", { onclick: () => stage.flip(), "aria-label": "Tahtayı çevir", title: "Tahtayı çevir · F" }, icon("flip", "sm"));
  const resignBtn = h("button.btn.sm.danger.ps-resign", { onclick: () => resign(), title: "Terk et (iki kez bas)", "aria-label": "Terk et" }, icon("flag", "sm"), h("span.lbl", {}, "Terk et"));
  const panelBtn = h("button.btn.sm.ghost", { onclick: () => toggleDrawer(), title: "Kontrol paneli · L", "aria-label": "Kontrol paneli" }, icon("layers", "sm"), h("span.lbl", {}, "Panel"));
  tooltip(takebackBtn, "Geri almak oyunu yardımlı yapar: profil ölçümüne katılmaz.");
  ctx.ui = { statusLine, feedback, route, list, hintBtn, takebackBtn, resignBtn, planBtn, planSlot };
  const routeToggle = h("input", { type: "checkbox", checked: setting("routeArrows") !== false });
  routeToggle.addEventListener("change", () => { saveSetting("routeArrows", routeToggle.checked); refreshGuides(); });

  panel.append(
    sheet(null, [statusLine, state.mode === "opening" ? h("div", { style: { marginTop: "8px" } },
      h("div.micro", {}, `Rota · ${state.opening_goal || ""}`), route,
      h("label.check.small", { style: { marginTop: "6px" } }, routeToggle, "Rotayı tahtada okla göster")) : null]),
    sheet("Değerlendirme notu", [feedback]),
    planSlot,
    sheet("Hamleler", [list.el]),
  );
  // Komuta seridi: oyun sirasinda gereken her sey tahtanin hemen altinda.
  const caption = h("div.cmd-caption", { "aria-live": "polite" });
  const cmdbar = h("div.cmdbar", {},
    h("div.cmd-state", {}, h("span.cmd-last#cmd-last", {}, "")),
    caption,
    h("div.cmd-actions", {}, hintBtn, planBtn, takebackBtn, flipBtn, panelBtn, resignBtn));
  boardCol.appendChild(cmdbar);
  // Durum bandi: "simdi ne yapmali". Genis ekranda yan seridin basinda; dar ekranda tahtanin ustunde,
  // sabit yukseklikte (metni degisince tahta kaymaz).
  ctx.band = createStateBand();
  rail.append(ctx.band.el);
  // Alarm, suresiz devam, gorev seridi (tahmin, plan, rapor), sefer seridi ve gorev sayfalari yan seritte.
  if (state.mode === "mission") {
    ctx.alarm = createAlarm();
    rail.append(ctx.alarm.el);
  }
  ctx.ui.otSlot = h("div.ot-slot");
  rail.append(ctx.ui.otSlot);
  if (state.mode === "mission") {
    ctx.mission = createMission({ liveId, board, hooks: missionHooks(boardCol) });
    rail.append(ctx.mission.strip);
    // Tahmin eylemleri ayrica komuta seridinde (yalniz dar ekranda gorunur; play.css).
    cmdbar.append(ctx.mission.dock);
  }
  if (state.campaign) {
    ctx.campaign = createCampaignPlay({ liveId, hooks: { ui: ctx.ui, state: () => ctx.state,
      applyState: (s, opts) => applyState(s, opts) } });
    rail.append(ctx.campaign.el);
  }
  // Dusman secildiyse imza teknikleri yan seritte: oyun sirasinda da yerinde ogrenilir.
  if (state.adversary) rail.append(adversaryTtp(state.adversary, { cls: ".sheet" }));
  if (ctx.mission) rail.append(...ctx.mission.sheets);
  const wide = window.matchMedia(WIDE);
  // Genis ekranda degerlendirme altyazisi da yan seritte (bandin altinda) okunur; komuta seridi tek satir kalir.
  const bandEl = ctx.band.el;
  const actions = cmdbar.querySelector(".cmd-actions");
  const placeBand = () => {
    if (wide.matches) { if (bandEl.parentNode !== rail) rail.prepend(bandEl); bandEl.after(caption); return; }
    if (bandEl.parentNode !== boardCol) boardCol.prepend(bandEl);
    if (caption.parentNode !== cmdbar) cmdbar.insertBefore(caption, actions);
  };
  placeBand();
  wide.addEventListener("change", placeBand);
  ctx.dropWide = () => wide.removeEventListener("change", placeBand);
  // Not paneline yazilan her geri bildirim, tahtanin altinda kisa bir altyazi olarak da belirir.
  new MutationObserver(() => {
    // Ilk anlamli satir: gambit isareti (♟) gibi tek simgeli satirlar altyaziya tasinmaz.
    const text = (feedback.innerText || "").split("\n").find((line) => /\p{L}{3}/u.test(line)) || "";
    if (!text || text === caption.dataset.text) return;
    caption.dataset.text = text;
    caption.textContent = text.length > 150 ? `${text.slice(0, 148)}…` : text;
    caption.classList.remove("show");
    void caption.offsetWidth;
    caption.classList.add("show");
  }).observe(feedback, { childList: true, subtree: true, characterData: true });
  ctx.ui.drawerHost = panel;
  ctx.ui.layout = layout;
  ctx.ui.rail = rail;
  applyFocus(setting("playFocus") !== false);

  board.on("move", (uci) => onUserMove(uci));
  board.on("premove", (uci) => { ctx.premove = uci; sound.tick(); });
  board.on("premovecancel", () => { ctx.premove = null; });

  keys.key("f", () => stage.flip(), "Tahtayı çevir");
  keys.key("h", () => askHint(), "İpucu (kademeli)");
  keys.key("p", () => { togglePlanner(); openDrawer(true); }, "Harekât planı");
  keys.key("l", () => toggleDrawer(), "Kontrol paneli");
  keys.key("z", () => { const on = !ctx.focus; saveSetting("playFocus", on); applyFocus(on); toast(on ? "Odak modu açık · Z" : "Odak modu kapalı · Z", "info", { duration: 1500 }); }, "Odak modu");
  keys.key("mod+z", () => takeback(), "Geri al");
  keys.key("escape", () => {
    if (ctx?.browsing !== null && ctx?.browsing !== undefined) { browse(null); return; }
    if (ctx?.premove) { ctx.premove = null; board.clearPremove(); }
  }, "Ön hamleyi iptal et · incelemeden çık");
  keys.key("arrowleft", () => browse((ctx.browsing ?? ctx.state.san.length) - 1), "Önceki hamle (inceleme)");
  keys.key("arrowright", () => browse((ctx.browsing ?? ctx.state.san.length) + 1), "Sonraki hamle (inceleme)");

  applyState(state, { initial: true });
  refreshGuides();
  if (state.status !== "active") showEnd(state, { replay: false });
  // Gorevin ilk ani bir olay: dusmanin plakasi bir kez isaretlenir (dongu yok).
  else if (state.mode === "mission" && !state.san.length) {
    ctx.fx.push(fx.attention(enginePlate.el, { kind: "hasim", times: 1 }));
    if (ctx.band.key === "mine") ctx.band.set(ctx.band.key, { text: `Görev başladı: düşman ${state.adversary?.name || "Stockfish"}${state.adversary?.country_tr ? ` (${state.adversary.country_tr})` : ""}.` });
  }
}

/** Durum bandini oyunun durumuna gore yazar; tahta sutununa data-state konur. */
function drawBand(state, { thinking = false } = {}) {
  if (!ctx?.band) return;
  const mine = userTurn(state);
  const key = stateOf(state, { mine, thinking });
  ctx.ui.layout.dataset.state = key;
  const who = state.adversary?.name || "Düşman";
  // Dar ekranda (telefon, tablet, yatay telefon) soru kartinin kendisi tahtanin altinda kalir: bant sorunun
  // metnini, komuta seridi tahmin eylemlerini tasir (#26). Genis ekranda kart yan seritte, tahtanin yaninda.
  const narrow = !window.matchMedia(WIDE).matches;
  const question = state.mission?.forecast_pending?.text;
  const text = {
    mine: state.overtime ? "Süresiz devam: hamleni yap." : "Hamleni yap.",
    read: narrow && question ? question : "Saatler durdu. Düşmanın oynayacağı hamleyi tahtada işaretle ya da tahmini geç.",
    alarm: state.alarm?.text || "",
    plan: state.mission?.intent?.due_reason || "Kısa ve uzun vadeli planını seç.",
    thinking: `${who} hamlesini seçiyor…`,
    overtime: "Saat yok; resmi sonuç kayıtlı kalır. Hamleni yap.",
    over: state.overtime && state.overtime_termination ? `Resmi sonuç: ${state.termination || ""} · süresiz devam: ${state.overtime_termination}`
      : state.termination || "",
  }[key];
  const action = key === "plan" && ctx.mission
    ? h("button.btn.sm.primary", { onclick: () => ctx.mission.declare() }, "Planları gör")
    : key === "alarm" && state.alarm ? alarmCountdown(state.alarm) : null;
  // Baslik buyuk harfe cevrilir: dusmanin (Ingilizce) adi ayrinti satirinda kalir ("MAGİC" olmasin).
  ctx.band.set(key, { text, action });
}

/**
 * Bantta alarmin geri sayimi (#25): dar ekranda alarm paneli tahtanin altinda kalir; kalan sure bantta,
 * tahtanin ustunde gorunur. Ayni alarm icin ayni oge (yeniden cizimde sayac sifirlanmaz).
 */
function alarmCountdown(alarm) {
  if (ctx.alarmChip?.raised === alarm.raised_at) return ctx.alarmChip.el;
  clearInterval(ctx.alarmChip?.timer);
  const deadline = Date.now() + Math.max(0, Number(alarm.remaining_ms) || 0);
  const num = h("b.ps-count-num", {}, "");
  const el = h("span.ps-count", { role: "timer", "aria-label": "Alarmın kalan süresi" }, icon("clock", "sm"), num, h("small", {}, "sn"));
  const tick = () => {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    num.textContent = String(left);
    el.classList.toggle("ps-count-low", left <= 5 && left > 0);
    el.classList.toggle("ps-count-over", left === 0);
    if (left === 0 || !ctx || ctx.disposed) clearInterval(ctx?.alarmChip?.timer);
  };
  tick();
  ctx.alarmChip = { raised: alarm.raised_at, el, timer: setInterval(tick, 250) };
  return el;
}

// ---------------------------------------------------------------- oyun icinde gezinme

/** Gecmis bir konuma bakar (salt okunur); null ya da son hamle = canliya don. */
function browse(index) {
  if (!ctx) return;
  const st = ctx.state;
  const last = st.san.length;
  if (index === null || index >= last) {
    if (ctx.browsing === null || ctx.browsing === undefined) return;
    ctx.browsing = null;
    ctx.ui.layout.classList.remove("browsing");
    applyState(st, { animate: false });
    ctx.ui.list.setCursor(last);
    return;
  }
  const i = Math.max(0, index);
  if (!st.fens?.[i]) return;
  ctx.browsing = i;
  ctx.ui.layout.classList.add("browsing");
  const prevUci = i > 0 ? st.uci[i - 1] : null;
  ctx.board.set({ fen: st.fens[i], legal: {}, interactive: false, check: null, animate: true,
    lastMove: prevUci ? { from: prevUci.slice(0, 2), to: prevUci.slice(2, 4) } : null });
  ctx.board.disablePremove();
  ctx.board.setArrows([]);
  ctx.ui.list.setCursor(i);
  const caption = document.querySelector(".cmd-caption");
  if (caption) {
    caption.textContent = `İnceleme: ${i ? `${plyLabel(i + plyOffset(st))}${fmtSan(st.san[i - 1])}` : "başlangıç"} · canlıya dönmek için → ya da Esc`;
    caption.classList.add("show");
    caption.dataset.text = "";
  }
}

// ---------------------------------------------------------------- odak modu

/** Odak kipini gecis animasyonu olmadan uygular (oyun ekranina giriste); Z ile degisim animasyonlu kalir. */
function setFocusInstant(on) {
  const root = document.documentElement;
  root.dataset.focusInstant = "1";
  root.dataset.focus = on ? "1" : "";
  void root.offsetWidth;
  requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.focusInstant; }));
}

function applyFocus(on) {
  if (!ctx) return;
  ctx.focus = on;
  document.documentElement.dataset.focus = on ? "1" : "";
  ctx.ui.layout.classList.toggle("focus", on);
  if (!on) openDrawer(false);
}

function openDrawer(open) {
  if (!ctx) return;
  if (!ctx.focus) return;
  const panel = ctx.ui.drawerHost;
  const isOpen = panel.classList.contains("open");
  if (open === isOpen) return;
  panel.classList.toggle("open", open);
  if (open) {
    ctx.removeDrawerLayer = pushLayer(() => openDrawer(false));
    sound.page();
  } else {
    ctx.removeDrawerLayer?.();
    ctx.removeDrawerLayer = null;
  }
}

function toggleDrawer() {
  if (!ctx) return;
  if (!ctx.focus) { applyFocus(true); saveSetting("playFocus", true); }
  openDrawer(!ctx.ui.drawerHost.classList.contains("open"));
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
  if (ctx.browsing !== null && ctx.browsing !== undefined) {
    ctx.browsing = null;
    ctx.ui.layout?.classList.remove("browsing");
  }
  const { board, stage, userPlate, enginePlate, ui } = ctx;
  const mine = userTurn(state);
  const lm = state.board.last_move;
  board.set({
    fen: state.board.fen, legal: mine ? state.board.legal_moves : {}, interactive: mine,
    lastMove: lm ? { from: lm.from, to: lm.to } : null, check: state.board.check_square,
    animate: anim && !initial,
    // Mat: sah karesi kirmizi kalir, nisan cizgileri ve tahta kenari yanar (tahta mati kendisi ayirt edemez).
    mate: /^Mat\b/.test(state.status !== "active" ? state.termination || "" : state.overtime_termination || ""),
  });
  const asking = !!(state.status === "active" && state.mission?.forecast_pending);
  if (!mine && !asking && state.status === "active" && setting("premove")) board.enablePremove(state.user_color);
  else board.disablePremove();
  userPlate.setMaterial(state.board.fen);
  enginePlate.setMaterial(state.board.fen);
  userPlate.setTurn(mine);
  enginePlate.setTurn(!mine && state.status === "active");
  // hamle listesi
  ui.list.render(state.san.map((san) => ({ san })), { animateLast: !initial });
  document.getElementById("move-count").textContent = `${state.san.length} yarım hamle`;
  document.getElementById("turn-label").textContent = state.status !== "active" ? "Oyun bitti"
    : mine ? "Sıra sende" : asking ? "Tahmin sırası sende" : "Düşman düşünüyor";
  drawBand(state);
  const last = state.san[state.san.length - 1];
  document.getElementById("cmd-last").textContent = last
    ? `Son hamle ${plyLabel(state.san.length + plyOffset(state))}${fmtSan(last)}` : "";
  const op = document.getElementById("play-opening");
  if (op) op.textContent = state.opening ? `${state.opening.eco} · ${state.opening.name}` : state.in_book ? "" : "Teori dışı";
  if (state.mode === "opening") renderRoute(state);
  if (!initial) refreshGuides();
  ui.takebackBtn.disabled = state.status !== "active" || state.san.length < 1;
  ui.hintBtn.disabled = !mine;
  ui.planBtn.disabled = state.status !== "active";
  ui.resignBtn.disabled = state.status !== "active";
  if (initial && !ui.feedback.childNodes.length) {
    ui.feedback.replaceChildren(h("p.msg.faint", {}, state.status !== "active" ? "Oyun bitti."
      : mine ? "Hamleni yap. Sürükle-bırak, tıkla-tıkla ya da klavye (oklar + Enter)."
        : asking ? PREDICT_NOTE : "Düşman düşünüyor…"));
  }
  ui.otSlot.replaceChildren(overtimeBanner(state) || "");
  ctx.mission?.onState(state);
  ctx.alarm?.onState(state);
  ctx.campaign?.onState(state);
  setupClock(state);
}

/** Iki alanli duzen (tahta + yan serit) bu genislikten itibaren; play.css ile ayni esik. */
const WIDE = "(min-width: 1100px)";

const PREDICT_NOTE = "Düşman, tahminini yapmanı bekliyor.";

/** Gorev modulunun oyun ekranina eristigi kancalar. */
function missionHooks(root) {
  return {
    root,
    state: () => ctx.state,
    applyState: (s, opts) => applyState(s, opts),
    afterReply: (next, started) => afterReply(next, started),
    guides: () => guideShapes(),
    refreshGuides: () => refreshGuides(),
    openDrawer: () => openDrawer(true),
    // Tahmin gonderildi: dusman hamlesini secerken bant da "dusunuyor" der.
    setBusy: (on) => { ctx.busy = on; ctx.enginePlate.setThinking(on); if (on) drawBand({ ...ctx.state, mission: { ...ctx.state.mission, forecast_pending: null } }, { thinking: true }); },
    browsing: () => ctx.browsing !== null && ctx.browsing !== undefined,
  };
}

// ---------------------------------------------------------------- tahtada yonlendirme

function routeStatus(state) {
  const goal = state.goal_uci || [];
  const played = state.uci || [];
  if (!goal.length) return { on: false };
  const on = goal.slice(0, Math.min(goal.length, played.length)).every((u, i) => played[i] === u);
  return { on, done: on && played.length >= goal.length, next: on && played.length < goal.length ? goal[played.length] : null };
}

/** Rota oku + hasimin son hamlesi: plan paneli acikken onun cizimine eklenir. */
function guideShapes() {
  if (!ctx) return [];
  const shapes = [];
  if (ctx.lastEngineArrow) shapes.push(ctx.lastEngineArrow);
  if (ctx.gambitMark) shapes.push({ circle: ctx.gambitMark, kind: "dikkat", opacity: 0.9 });
  const st = ctx.state;
  const r = routeStatus(st);
  if (st.mode === "opening" && r.next && userTurn(st) && setting("routeArrows") !== false) {
    shapes.push({ from: r.next.slice(0, 2), to: r.next.slice(2, 4), kind: "dost", width: 0.13, opacity: 0.6, label: "R" });
  }
  return shapes;
}

function refreshGuides() {
  if (!ctx) return;
  if (ctx.planner && ctx.planner.plan) ctx.planner.redraw();
  else ctx.board.setArrows(guideShapes());
}

function checkRouteDone(state) {
  if (!ctx || ctx.routeDone || state.mode !== "opening") return;
  const r = routeStatus(state);
  if (!r.done || state.status !== "active") return;
  ctx.routeDone = true;
  sound.correct(3);
  let lessonKey = null;
  try { lessonKey = JSON.parse(sessionStorage.getItem("satranc.pathGames") || "{}")[ctx.liveId] || null; } catch { /* */ }
  if (lessonKey) {
    api.post(`/api/path/${lessonKey}/progress`, { step: "apply" })
      .then(() => toast("Ders: Uygula adımı tamam. Kurgula adımı seni bekliyor.", "success",
        { action: { label: "Derse dön", run: () => navigate("patika", [lessonKey], { adim: "kurgula" }) } }))
      .catch(() => {});
  }
  ctx.ui.feedback.replaceChildren(h("div.notice.good", {}, icon("check", "sm"), h("div", {},
    h("div.msg", {}, `Rota tamamlandı: ${state.opening_goal || "açılış"} hattını sonuna kadar oynadın.`),
    h("div.small", {}, "Şimdi asıl soru: bu yapıda nereden saldırırsın? Harekât planına birlikte bakalım."),
    h("button.btn.sm.primary", { style: { marginTop: "8px" }, onclick: () => togglePlanner(true) }, icon("target", "sm"), "Planı aç"))));
}

function togglePlanner(force) {
  if (!ctx) return;
  const open = force ?? !ctx.planner;
  if (!open) {
    ctx.planner?.destroy();
    ctx.planner = null;
    ctx.ui.planSlot.replaceChildren();
    refreshGuides();
    return;
  }
  if (ctx.planner) { ctx.planner.refresh(); return; }
  const liveId = ctx.liveId;
  const planner = createPlanner({
    board: ctx.board,
    load: () => (ctx.campaign ? ctx.campaign.buyPlan() : api.post(`/api/play/${liveId}/plan`)),
    extraShapes: () => guideShapes(),
    note: "Plan, ipucu gibi sayılır: açıkken oynadığın hamle profil ölçümüne katılmaz.",
  });
  ctx.planner = planner;
  const stale = h("span.small.faint", { id: "plan-stale" });
  ctx.ui.planSlot.replaceChildren(sheet("Harekât planı", [planner.el], {
    right: h("div.row.tight", {}, stale,
      h("button.btn.sm.ghost", { onclick: () => { stale.textContent = ""; planner.refresh(); } }, "Yenile"),
      h("button.icon-btn", { onclick: () => togglePlanner(false), "aria-label": "Planı kapat" }, icon("close", "sm"))),
  }));
  planner.refresh();
  sound.page();
}

function markPlanStale() {
  const el = document.getElementById("plan-stale");
  if (el) el.textContent = "konum değişti";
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
  // Ayni durum yeniden cizilebilir (inceleme, reddedilen hamle): saat yanitin gelis anindan isler.
  state.receivedAt ??= performance.now();
  const { receivedAt } = state;
  const my = ctx;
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
      api.post(`/api/play/${ctx.liveId}/flag`).then((s) => { if (ctx !== my) return; applyState(s); if (s.status !== "active") showEnd(s); }).catch(() => {});
    }
  };
  tick();
  if (state.status === "active" && c.running) ctx.timer = setInterval(tick, 100);
}

// ---------------------------------------------------------------- hamle

async function onUserMove(uci) {
  if (!ctx || ctx.busy) return;
  const my = ctx;
  const { board } = ctx;
  const before = board.optimistic?.map || {};
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  const piece = (before[from] || "p").toLowerCase();
  const capture = !!before[to] || (piece === "p" && from[0] !== to[0]);
  const castle = piece === "k" && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2;
  if (castle) sound.castle({ own: true });
  else if (uci.length > 4) sound.promote();
  else if (capture) sound.capture({ to, own: true });
  else sound.move({ piece, to, own: true });
  ctx.mission?.beforeMove();
  ctx.alarm?.beforeMove();
  ctx.busy = true;
  ctx.hint = null;
  ctx.hintTier = 0;
  ctx.lastEngineArrow = null;
  if (ctx.planner) ctx.planner.clear();
  board.setArrows([]);
  board.setMarks({});
  ctx.enginePlate.setThinking(true);
  ctx.userPlate.setTurn(false);
  ctx.enginePlate.setTurn(true);
  document.getElementById("turn-label").textContent = "Düşman düşünüyor";
  drawBand(ctx.state, { thinking: true });
  // Sira dusmana gecti: tahta "hamle" kipinden cikar, on-hamle kipi devralir (#21: interactive acik kalinca
  // ownPiece/targets yasal hamle listesine, yani bosa bakiyordu ve on-hamle hic girilemiyordu).
  board.setInteractive(false);
  if (setting("premove") && ctx.state.mode !== "mission") board.enablePremove(ctx.state.user_color);
  const started = performance.now();
  let next;
  try {
    next = await api.post(`/api/play/${ctx.liveId}/move`, { uci });
  } catch (e) {
    if (ctx !== my) return; // baska oyuna gecildi: eski yanit yeni tahtaya yazilmaz
    ctx.enginePlate.setThinking(false);
    ctx.busy = false;
    board.revert();
    sound.illegal();
    toast(e.message, "error");
    applyState(ctx.state, { animate: false });
    return;
  }
  if (ctx !== my) return;
  if (next.flagged) {
    ctx.enginePlate.setThinking(false);
    ctx.busy = false;
    applyState(next, { animate: false });
    showEnd(next);
    return;
  }
  if (next.forecast_prompt) {
    // Gorev: dusman oynamadan once tahmin istenir; saatler durur, tahta kare secimine gecer.
    ctx.enginePlate.setThinking(false);
    ctx.premove = null;
    board.clearPremove();
    applyState(next);
    ctx.ui.feedback.replaceChildren(h("p.msg", {}, PREDICT_NOTE));
    ctx.alarm?.onReply(next);
    if (next.gambit) showGambit(next.gambit);
    ctx.busy = false;
    return;
  }
  await afterReply(next, started);
}

/** Sunucunun yaniti (motorun hamlesiyle): animasyon, ses, geri bildirim, oyun sonu, on-hamle. */
async function afterReply(next, started) {
  if (!ctx || ctx.disposed) return;
  const my = ctx;
  const { board, stage } = ctx;
  // Motor cevabi cok hizli geldiyse (kitap) dogal bir duraklama birak.
  const elapsed = performance.now() - started;
  // Dusmanin hamlesi goz takip edebilecek hizda gelsin (kitap hamleleri aninda doner).
  const minPause = next.engine_source === "engine" ? 350 : 520;
  if (elapsed < minPause) await new Promise((r) => setTimeout(r, minPause - elapsed));
  if (ctx !== my) return;
  ctx.enginePlate.setThinking(false);
  // once kullanicinin hamlesinin kesin hali (rok/terfi), sonra motorun hamlesi
  if (next.engine_move) {
    const em = next.engine_move;
    applyState(next, { engineMove: em });
    // Dusmanin son hamlesi, sen oynayana kadar ince bir okla tahtada kalir.
    ctx.lastEngineArrow = { from: em.slice(0, 2), to: em.slice(2, 4), kind: "hasim", width: 0.09, opacity: 0.5, draw: true };
    refreshGuides();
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
  if (next.gambit) showGambit(next.gambit);
  else ctx.gambitMark = null;
  ctx.mission?.onReply(next);
  ctx.alarm?.onReply(next);
  ctx.campaign?.onReply(next);
  checkRouteDone(next);
  if (ctx.planner && userTurn(next)) markPlanStale();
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
      setTimeout(() => { if (ctx === my && userTurn(ctx.state)) board.commit(pm.length > 4 ? pm : pm, false); }, 60);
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

const GAMBIT_LOOK = { sound: ["good", "GAMBİT · SAĞLAM"], risky: ["warn", "GAMBİT · RİSKLİ"],
  unsound: ["bad", "Karşılıksız materyal"], unknown: ["warn", "Materyal açıkta"] };

/** Siradan gorunen hamlenin gambit dogurdugunu gorunur kilar. */
function showGambit(g) {
  const [kind, label] = GAMBIT_LOOK[g.verdict] || GAMBIT_LOOK.unknown;
  ctx.gambitMark = g.accepted ? null : g.square;
  const note = h(`div.notice.${kind}.gambit-note`, {}, h("span.gambit-tag", {}, "♟"),
    h("div", {}, h("div.micro", {}, label + (g.accepted ? " · kabul edildi" : "")),
      h("div.msg", {}, g.text),
      g.accepted ? h("div.small", {}, `Düşman ${fmtSan(g.capture_san)} ile aldı: şimdi karşılığını topla.`)
        : h("div.small.faint", {}, `Düşman ${fmtSan(g.capture_san)} ile alabilir. ${g.wp_after != null ? `Kazanma şansın %${num(g.wp_after, 0)}.` : ""}`)));
  ctx.ui.feedback.prepend(note);
  if (g.verdict === "sound") sound.deviation();
  refreshGuides();
  if (!reduced()) animate(note, [{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { spring: "panel" });
}

function showQuietFeedback(state) {
  const { feedback } = ctx.ui;
  const last = state.san[state.san.length - 1];
  const who = state.adversary?.name || "Motor";
  const text = state.opening && state.in_book ? `Teori: ${state.opening.name}.`
    : last ? `${who} ${plyLabel(state.san.length + plyOffset(state))}${fmtSan(last)} oynadı.` : "";
  // Dusmanin tarzi hamleyi motorun ilk tercihinden ayirdiysa nedeni (sunucunun Turkce gerekcesi).
  const styled = state.engine_style?.styled && state.engine_style.reason;
  feedback.replaceChildren(h("p.msg", {}, text), styled ? h("p.small.faint", {}, `Tarz: ${state.engine_style.reason}`) : null);
}

// ---------------------------------------------------------------- ipucu / geri al / terk

async function askHint() {
  if (!ctx || !userTurn(ctx.state) || ctx.busy || ctx.hintPending) return;
  const my = ctx;
  const { board, ui } = ctx;
  if (!ctx.hint) {
    ui.hintBtn.disabled = true;
    my.hintPending = true;
    const ply = my.state.san.length;
    try {
      // Seferde ipucu puanla alinir (bir kez; kademeler ucretsiz acilir).
      const hint = my.campaign ? await my.campaign.buyHint() : await api.post(`/api/play/${my.liveId}/hint`);
      if (ctx !== my || my.state.san.length !== ply || my.busy) return;
      my.hint = hint;
    } catch (e) {
      toast(e.message, "error");
      return;
    } finally {
      my.hintPending = false;
      ui.hintBtn.disabled = !userTurn(my.state);
    }
  }
  ctx.hintTier = Math.min(3, ctx.hintTier + 1);
  const hint = ctx.hint;
  const tierText = [
    null,
    `İpucu 1/3 · ${hint.tier1}.`,
    `İpucu 2/3 · ${hint.tier1}: ${hint.from} karesindeki taşla.`,
    `İpucu 3/3 · ${fmtSan(hint.san)}, değerlendirme ${hint.eval} (kazanma şansın %${num(hint.wp, 0)}). Devam: ${hint.line.slice(1, 4).map(fmtSan).join(" ")}`,
  ][ctx.hintTier];
  if (ctx.hintTier >= 2) board.setMarks({ [hint.from]: "info" });
  if (ctx.hintTier >= 3) board.setArrows([{ from: hint.uci.slice(0, 2), to: hint.uci.slice(2, 4), kind: "dost", draw: true }]);
  ui.feedback.replaceChildren(h("div.notice", {}, icon("hint", "sm"),
    h("div", {}, h("div.msg", {}, tierText), h("div.small.faint", {}, "İpucu alınan hamle profil ölçümüne katılmaz."))));
  sound.page();
}

async function takeback() {
  if (!ctx || ctx.busy || ctx.state.status !== "active" || !ctx.state.san.length || ctx.campaign) return;
  if (!ctx.state.assisted) {
    const ok = await confirm("Geri al", "Geri almak bu oyunu yardımlı yapar: oyun analiz edilir ama profil ölçümüne katılmaz.",
      { ok: "Geri al" });
    if (!ok) return;
  }
  const my = ctx;
  if (!my || my.busy) return;
  try {
    const next = await api.post(`/api/play/${my.liveId}/takeback`);
    if (ctx !== my) return;
    ctx.hint = null;
    ctx.hintTier = 0;
    ctx.lastEngineArrow = null;
    ctx.gambitMark = null;
    ctx.premove = null;
    ctx.board.clearPremove();
    ctx.board.setMarks({});
    ctx.board.setArrows([]);
    ctx.planner?.clear();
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
  const my = ctx;
  try {
    const next = await api.post(`/api/play/${my.liveId}/resign`);
    if (ctx !== my) return;
    applyState(next);
    showEnd(next);
  } catch (e) { toast(e.message, "error"); }
}

// ---------------------------------------------------------------- oyun sonu

function outcomeFor(state) {
  return outcomeOf(state.result, state.user_color);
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
  const lastSan = state.san[state.san.length - 1];
  const lastBy = state.san.length && ((state.san.length + plyOffset(state)) % 2 === 1) === (state.user_color === "white") ? "Sen" : "Düşman";
  ui.feedback.replaceChildren(h("p.msg", {}, `Oyun bitti: ${state.termination || "sonuç kaydedildi"}.`),
    lastSan ? h("p", {}, `Son hamle: ${lastBy} ${plyLabel(state.san.length + plyOffset(state))}${fmtSan(lastSan)}`) : null,
    h("p.small.faint", {}, state.assisted ? "Yardımlı oyun: analiz edilir, profil ölçümüne katılmaz."
      : "Analiz bitince her hamlen sınıflandırılır ve profiline işlenir."));
  const stampText = { win: "Kazandın", loss: "Kaybettin", draw: "Berabere", open: "Yarıda" }[outcome];
  const stampCls = { win: "onay", loss: "", draw: "dim", open: "dim" }[outcome];
  // Gorev ve sefer sonucu bir olaydir: muhur basilir, satirlar sirayla gelir, puan sayar.
  const sealed = state.mode === "mission";
  const sealKind = { win: "onay", loss: "hasim", draw: "dikkat", open: "dikkat" }[outcome];
  const stamp = sealed ? h("div.ps-seal-host") : h(`div.stamp${stampCls ? `.${stampCls}` : ""}`, {}, stampText);
  // Analiz dongusu sonuc kartinda degil yan seritte (gorev raporunun ardinda): kart muhur, sonuc ve eylemlerle sinirli.
  const analysisBox = h("div.analysis.ps-late");
  const reviewBtn = h("button.btn.primary", { onclick: () => startAnalysis(true) }, "Analizi gör");
  // Suren bittiyse oyun ayni konumdan suresiz surdurulebilir; resmi sonuc degismez.
  const continueBtn = state.can_continue ? h("button.btn.primary", { onclick: () => continueUntimed(continueBtn) },
    icon("clock", "sm"), "Süresiz devam et") : null;
  const otLine = overtimeEnd(state);
  const inner = h(`div.inner${sealed ? ".ps-outcome" : ""}${sealed && replay ? ".ps-seq" : ""}`, {}, stamp,
    h("div.term", {}, state.overtime && otLine ? `Resmi sonuç: ${state.termination || "Süre bitti"}`
      : state.termination || (outcome === "open" ? "Oyun yarıda kaldı" : "")),
    otLine ? h("p.ot-line", {}, otLine) : null,
    state.adversary ? h("p.ot-line.ps-end-actor", {}, `Düşman: ${state.adversary.name} · ${state.adversary.country_tr || "ülke bilinmiyor"} `,
      h("button.btn.sm.ghost", { onclick: () => navigate("dusmanlar", [state.adversary.id]) }, icon("doc", "sm"), "Dosyasını aç")) : null,
    continueBtn ? h("p.ot-line", {}, "Süren bitti ama oyun bitmedi: aynı konumdan saatsiz sürdürebilirsin. Resmi sonuç kayıtta kalır.") : null,
    h("div.row", {},
      continueBtn,
      reviewBtn,
      h("button.btn", { onclick: () => rematch(state) }, "Rövanş · renk değiştir"),
      h("button.btn.ghost", { onclick: () => navigate("oyna") }, "Yeni görev"),
      h("button.btn.ghost", { onclick: async () => {
        try {
          const { pgn } = await api.get(`/api/play/${ctx.liveId}/pgn`);
          await navigator.clipboard.writeText(pgn);
          toast("PGN panoya kopyalandı.", "success");
        } catch (e) { toast(e.message || "Kopyalanamadı.", "error"); }
      } }, icon("copy", "sm"), "PGN")));
  (ctx.mission?.strip || ui.otSlot).after(analysisBox);
  // Oyunun ardindan: bu rakibin, Ogren'de gordugun teknikleri (ve tek bir hatirlama sorusu).
  if (state.adversary) fieldNote(state.adversary.id, { title: `${state.adversary.name}: tanıdığın teknikler` })
    .then((node) => { if (node && analysisBox.isConnected) { node.classList.add("ps-late"); analysisBox.after(node); } }).catch(() => {});
  const peekBtn = h("button.btn.ghost.sm.peek-btn", { onclick: () => togglePeek() }, icon("eye", "sm"), "Tahtayı gör");
  // "Tahtayi gor" eylem satirinda (PGN'in yaninda): kart dar ekranda tahtanin icine sigar.
  inner.querySelector(".row").appendChild(peekBtn);
  const card = h(`div.endcard${replay ? ".pending" : ""}`, {}, inner);
  const reopen = h("button.btn.sm.endcard-reopen", { onclick: () => togglePeek(false) }, stampText, " · sonucu göster");
  stage.holder.querySelector(".bd").append(card, reopen);
  function togglePeek(force) {
    const peek = force ?? !card.classList.contains("peek");
    card.classList.toggle("peek", peek);
    reopen.classList.toggle("show", peek);
  }
  ctx.endCard = { analysisBox, reviewBtn };
  ctx.campaign?.showResult(inner.querySelector(".row"), { card: inner, animate: replay });
  // Veri koruma: sonuc sirasi bitince kalici depolama istegi (bir kez) ya da yedek hatirlatmasi.
  if (replay) vaultGameEnd(state, { rail: ctx.ui.rail });
  keys.key("v", () => togglePeek(), "Sonuç kartını gizle / göster");
  if (replay) {
    // Son hamle ve devrilen sah once gorulsun; sonuc karti 1,8 sn sonra gelir.
    const REVEAL = reduced() ? 300 : 1800;
    setTimeout(() => {
      card.classList.remove("pending");
      if (outcome === "win") sound.win(); else if (outcome === "loss") sound.loss(); else sound.draw();
    }, REVEAL);
    setTimeout(() => {
      if (!ctx || ctx.disposed) return;
      if (sealed) ctx.fx.push(longSeal(fx.seal(stamp, { text: stampText, kind: sealKind })));
      else { sound.stamp(); stampIn(stamp); }
    }, REVEAL + 220);
    // kaybedenin sahi devrilir
    if (outcome === "win" || outcome === "loss") {
      const loserColor = (outcome === "win") === (state.user_color === "white") ? "k" : "K";
      const map = parseFen(state.board.fen);
      const sq = Object.keys(map).find((s) => map[s] === loserColor);
      const piece = sq && board.pieces.get(sq);
      if (piece && !reduced()) {
        const base = piece.el.style.transform;
        piece.el.style.transformOrigin = "50% 88%";
        setTimeout(() => animate(piece.el, [
          { transform: `${base} rotate(0deg)`, easing: "cubic-bezier(.55,0,.9,.4)" },
          { transform: `${base} rotate(88deg)`, offset: 0.6 },
          { transform: `${base} rotate(76deg)`, offset: 0.76 },
          { transform: `${base} rotate(85deg)`, offset: 0.9 },
          { transform: `${base} rotate(82deg)` },
        ], { duration: 950, fill: "forwards" }), 700);
      }
    }
  }
  // Yeniden acilan bitmis oyun: muhur sessizce yerinde.
  if (!replay && sealed) ctx.fx.push(longSeal(fx.seal(stamp, { text: stampText, kind: sealKind, sound: false })));
  if (state.game_id && !state.overtime) {
    reviewBtn.textContent = "Analizi gör";
    reviewBtn.onclick = () => navigate("analiz", [String(state.game_id)]);
  } else if (state.san.length >= 4 && setting("autoAnalyze") !== false) {
    startAnalysis(false);
  } else if (state.san.length < 4) {
    reviewBtn.disabled = true;
    reviewBtn.textContent = "Analiz için çok kısa";
  }
}

/** Uzun sonuc sozcugu muhurde tek satira sigsin (play.css .ps-seal-long). */
function longSeal(handle) {
  if ((handle.el.querySelector(".fx-seal-text")?.textContent || "").length > 5) handle.el.classList.add("ps-seal-long");
  return handle;
}

function analysisReady(job) {
  toast(job.result?.message || "Analiz tamamlandı.", "success",
    { action: { label: "Aç", run: () => navigate("analiz", [String(job.result.game_id)]) } });
}

async function startAnalysis(openWhenDone) {
  if (!ctx) return;
  const my = ctx;
  const { analysisBox, reviewBtn } = ctx.endCard;
  if (ctx.analysisStarted) { ctx.openWhenDone = openWhenDone || ctx.openWhenDone; return; }
  ctx.analysisStarted = true;
  ctx.openWhenDone = openWhenDone;
  reviewBtn.disabled = true;
  reviewBtn.textContent = "Analiz ediliyor…";
  try {
    const res = await api.post(`/api/play/${my.liveId}/finish`);
    if (ctx !== my) {
      // Ekran terk edildi: analiz surer, bitince yalniz bildirim gelir.
      if (res.job) followJob(res.job, { toastDone: false, onDone: analysisReady });
      return;
    }
    if (res.game_id) {
      if (ctx.openWhenDone) { navigate("analiz", [String(res.game_id)]); return; }
      reviewBtn.disabled = false;
      reviewBtn.textContent = "Analizi gör";
      reviewBtn.onclick = () => navigate("analiz", [String(res.game_id)]);
      return;
    }
    const card = intelCycle(ctx.state);
    analysisBox.replaceChildren(card.el);
    reviewBtn.disabled = false;
    reviewBtn.textContent = "Bitince aç";
    reviewBtn.onclick = () => { ctx.openWhenDone = true; reviewBtn.textContent = "Bitince açılacak"; reviewBtn.disabled = true; };
    ctx.stopJob = followJob(res.job, {
      card, toastDone: false,
      onDone: (job) => {
        if (ctx !== my) { analysisReady(job); return; }
        const gid = job.result?.game_id;
        card.finish(job.result);
        if (job.result?.mission) ctx.mission?.setMatrix(job.result.mission.matrix);
        if (ctx.openWhenDone) { navigate("analiz", [String(gid)]); return; }
        reviewBtn.disabled = false;
        reviewBtn.textContent = `Analizi gör · isabet %${num(job.result?.accuracy, 0)}`;
        reviewBtn.onclick = () => navigate("analiz", [String(gid)]);
        sound.correct(2);
      },
    });
  } catch (e) {
    if (ctx !== my) return;
    ctx.analysisStarted = false;
    reviewBtn.disabled = false;
    reviewBtn.textContent = "Analizi başlat";
    toast(e.message, "error");
  }
}

// ---------------------------------------------------------------- istihbarat dongusu

const CYCLE = [["collect", "Toplama"], ["process", "İşleme"], ["analyze", "Analiz"], ["publish", "Yayım"], ["feedback", "Geri besleme"]];

/** Oyun sonrasi analiz: istihbarat dongusunun bes asamasi canli izlenir. */
function intelCycle(state) {
  const dots = CYCLE.map(([key, label]) => h(`div.cy-stage.${key}`, {}, h("span.cy-dot"), h("span.cy-label", {}, label)));
  const detail = h("div.cy-detail");
  const out = h("div.cy-out");
  const el_ = h("div.cycle", {}, h("div.cy-track", {}, dots), detail, out);
  const set = (index) => dots.forEach((d, i) => { d.classList.toggle("done", i < index); d.classList.toggle("active", i === index); });
  set(1);
  detail.textContent = `Toplama tamam: ${state.san.length} yarım hamle kayda geçti. İşleme: her pozisyon Stockfish ile inceleniyor…`;
  return {
    el: el_,
    update(job) {
      if (job.status !== "running") return;
      const pct = job.total ? Math.round((job.current / job.total) * 100) : 0;
      detail.replaceChildren(h("span", {}, `İşleme: ${job.current || 0}/${job.total || "?"} pozisyon`),
        h("div.progress", { style: { marginTop: "6px" } }, h("span", { style: { transform: `scaleX(${pct / 100})` } })));
      if (/bulmaca/i.test(job.message || "")) { set(4); detail.textContent = "Geri besleme: hatalarından bulmaca çıkarılıyor…"; }
    },
    async finish(result) {
      set(2);
      detail.textContent = "Analiz: kırılma noktası, teknikler ve göstergeler çıkarılıyor…";
      let report = null;
      try { report = await api.get(`/api/games/${result.game_id}/intel`); } catch { /* rapor zorunlu degil */ }
      set(3);
      detail.textContent = `Yayım · isabet %${num(result.accuracy, 0)}`;
      if (report?.bluf) {
        out.replaceChildren(h("ol.bluf-lines", {}, report.bluf.map((line, i) => {
          const li = h("li", {}, line);
          if (!reduced()) animate(li, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: i * 180 });
          return li;
        })));
      }
      await new Promise((r) => setTimeout(r, reduced() ? 0 : 700));
      set(5);
      const follow = result.follow || {};
      out.appendChild(h("div.cy-feedback.chips", {},
        follow.puzzles ? h("button.chip.dost", { onclick: () => navigate("bulmaca") }, `${follow.puzzles} yeni bulmaca`) : null,
        follow.snapshot ? h("span.chip.onay", {}, "Gelişim kaydı alındı") : null,
        h("button.chip", { onclick: () => navigate("istihbarat") }, "İstihbarat raporu"),
        h("button.chip", { onclick: () => navigate("patika") }, "Dersler")));
      detail.textContent = "Döngü tamam: bulgular profiline ve tatbikata işlendi.";
    },
  };
}

/** Suresi biten oyunu suresiz acar ve ekrani yeni durumla bastan kurar. */
async function continueUntimed(btn) {
  if (!ctx) return;
  const liveId = ctx.liveId;
  btn.disabled = true;
  try {
    await api.post(`/api/play/${liveId}/continue`);
  } catch (e) {
    btn.disabled = false;
    toast(e.message, "error");
    return;
  }
  sound.whoosh();
  unmount();
  el.replaceChildren();
  await mount(el, [String(liveId)], {});
}

async function rematch(state) {
  const tc = state.clocks;
  try {
    const next = await api.post("/api/play/new", {
      color: state.user_color === "white" ? "black" : "white", elo: state.engine_elo ?? null,
      movetime_ms: state.movetime_ms || 600, mode: state.mode === "mission" ? "mission" : "free",
      adversary: state.adversary?.id || null, pace: state.mission?.pace || undefined,
      base_sec: tc ? Math.round(tc.base_ms / 1000) : null, inc_sec: tc ? Math.round((tc.inc_ms || 0) / 1000) : 0,
    });
    sound.whoosh();
    navigate("oyna", [String(next.live_id)]);
  } catch (e) { toast(e.message, "error"); }
}


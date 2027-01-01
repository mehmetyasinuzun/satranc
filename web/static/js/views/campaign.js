// Sefer: bolumlerle ilerleyen harekat. Gercek dunya haritasi (Natural Earth), bolum dosyasi,
// ana hat yolu, yan gorevler, acik dosyalar panosu, gorev dosyasi (senaryo = kurgu,
// istihbarat notu = kaynakli bilgi) ve puan defteri. Atif her yerde atif olarak yazilir.
// Rotalar: #/sefer · #/sefer/<bolum|bolge> · #/sefer/gorev/<gorev> · #/sefer/defter
// Veri: web/routes/campaign.py.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { navigate, href } from "../core/router.js";
import { toast, modal } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { dateShort } from "../core/format.js";
import { miniBoard } from "../board/extras.js";
import { keyScope, sheet, emptyState, skeleton } from "./common.js";
import { renderOpeningTree } from "./openingTree.js";
import { adversaryBrief } from "./adversaryPicker.js";
import { createCaseCard } from "./cases.js";
import { theatreMap, regionStatusText } from "./theatre.js";
import { recall, remember } from "../core/store.js";
import * as fx from "../ui/fx.js";
import { paceSeg } from "./pace.js";
import { chapterNav, chapterHead, mainPath, optionalList, casesBoard, fictionDoc, intelDoc, chapterClosed } from "./story.js";
import { debriefCard } from "./debrief.js";
import { tourOfferBanner } from "./tour.js";

let keys = null;
let el = null;
let caseCard = null;
let theatre = null;   // { data, map, panel, key } harita gorunurken
let effects = [];

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const PIECE_TR = { P: "piyon", N: "at", B: "fil", R: "kale", Q: "vezir", K: "şah" };
const STATUS_TR = { locked: "Kilitli", open: "Açık", cleared: "Temizlendi", available: "Açık", won: "Kazanıldı" };
const COLOR_TR = { white: "beyaz", black: "siyah" };

export async function mount(root, args) {
  el = root;
  keys = keyScope("sefer");
  await render(args);
}

export async function update(args) {
  // Harita acikken bolge secimi sayfayi yeniden kurmaz: panel yerinde degisir.
  if (theatre && el.contains(theatre.map.el) && args[0] && !["defter", "gorev"].includes(args[0])) {
    if (theatre.data.chapters?.some((c) => c.key === args[0])) selectChapter(args[0]);
    else selectRegion(args[0]);
    return;
  }
  if (theatre && el.contains(theatre.map.el) && !args.length) { selectChapter(theatre.data.chapter || theatre.chapter); return; }
  cleanup();
  el.replaceChildren();
  await render(args);
}

function cleanup() {
  caseCard?.destroy();
  caseCard = null;
  effects.forEach((e) => e?.cancel?.());
  effects = [];
  theatre = null;
  keys?.dispose();
  keys = keyScope("sefer");
}

export function unmount() {
  cleanup();
  keys?.dispose();
}

async function render(args) {
  if (args[0] === "defter") return renderLedger();
  if (args[0] === "gorev" && args[1]) return renderBriefing(args[1]);
  el.append(skeleton(5));
  let data;
  try {
    data = await api.get("/api/campaign");
  } catch (e) {
    el.replaceChildren(emptyState("Sefer haritası alınamadı", e.message));
    return;
  }
  el.replaceChildren();
  renderMap(data, args[0] || null);
}

// ---------------------------------------------------------------- ortak parcalar

/** Bakiye: tiklayinca puan defteri acilir. */
export function balanceChip(balance) {
  return h("a.cp-balance", { href: href("sefer", ["defter"]), title: "Puan defterini aç" },
    icon("stamp", "sm"), h("span", {}, "Bakiye "), h("b.mono", {}, String(balance ?? 0)), h("span", {}, " puan"));
}

const tc = (t) => (t?.base_sec ? `${Math.round(t.base_sec / 60)}+${t.inc_sec || 0}` : "süresiz");

/** Eksik taslari cikarilmis baslangic konumu (rok haklari da duser). */
export function handicapFen(removed = []) {
  const rows = START_FEN.split(" ")[0].split("/").map((r) => r.replace(/\d/g, (n) => ".".repeat(Number(n))).split(""));
  let castle = "KQkq";
  for (const r of removed) {
    const file = r.square.charCodeAt(0) - 97;
    const rank = 8 - Number(r.square[1]);
    if (rows[rank]?.[file]) rows[rank][file] = ".";
    castle = castle.replace({ a1: "Q", h1: "K", a8: "q", h8: "k" }[r.square] || "_", "");
  }
  const placement = rows.map((r) => r.join("").replace(/\.+/g, (d) => String(d.length))).join("/");
  return `${placement} w ${castle || "-"} - 0 1`;
}

function handicapText(hc) {
  if (!hc?.removed?.length) return "Taşlar eşit.";
  const who = hc.side === "user" ? "Senin eksik taşların" : "Düşmanın eksik taşları";
  return `${who}: ${hc.removed.map((r) => `${PIECE_TR[r.piece] || r.piece} (${r.square})`).join(", ")}.`;
}

function handicapBoard(m, size = 132) {
  if (!m.handicap?.removed?.length) return null;
  return h("figure.cp-hboard", {}, miniBoard(handicapFen(m.handicap.removed), { size, orientation: m.user_color }),
    h("figcaption.small", {}, handicapText(m.handicap)));
}

function strength(m) {
  return m.engine_elo && m.engine_elo !== m.elo ? `${m.engine_elo} (kayıplardan sonra; başta ${m.elo})` : String(m.engine_elo || m.elo);
}

function kindTag(m) {
  return h(`span.cp-kind.cp-${m.kind}`, {}, m.kind_tr);
}

// ---------------------------------------------------------------- harita

/** Gorev anahtarindan baslik (aktif oyun listesi yalnizca anahtar tasir). */
export function missionTitle(data, key) {
  const k = key?.key || key;
  for (const r of data.regions || []) for (const m of r.missions || []) if (m.key === k) return m.title;
  return k;
}

function currentMission(data) {
  for (const r of data.regions) for (const m of r.missions || []) if (m.key === data.current) return { r, m };
  return null;
}

/** Donuste ne degisti: temizlenen bolgeler ve ilerleyen bolgeler (profil bazli hatira). */
function changesSinceLastVisit(data) {
  const seen = recall("sefer.seen", null);
  const now = Object.fromEntries(data.regions.map((r) => [r.key, { won: r.won, status: r.status }]));
  const chapters = Object.fromEntries((data.chapters || []).map((c) => [c.key, c.status]));
  remember("sefer.seen", { regions: now, chapters, balance: data.balance });
  if (!seen?.regions) return { cleared: [], advanced: [], chapters: [], balanceFrom: null };
  const closedChapters = (data.chapters || []).filter((c) => c.status === "cleared" && seen.chapters && seen.chapters[c.key] && seen.chapters[c.key] !== "cleared").map((c) => c.key);
  const cleared = [];
  const advanced = [];
  for (const r of data.regions) {
    const before = seen.regions[r.key];
    if (!before) continue;
    if (r.status === "cleared" && before.status !== "cleared") cleared.push(r.key);
    if (r.won > before.won) advanced.push(r.key);
  }
  return { cleared, advanced, chapters: closedChapters, balanceFrom: seen.balance ?? null };
}

const regionNameOf = (data) => (key, code = false) => {
  const r = data.regions.find((x) => x.key === key);
  return code ? r?.code || "" : r ? (r.kind === "start" ? "Türkiye · üs" : r.name) : key;
};

function renderMap(data, arg) {
  const chapters = data.chapters || [];
  const now = currentMission(data);
  const active = data.active || [];
  const running = now && active.find((a) => a.mission === now.m.key || a.mission?.key === now.m.key);
  const others = active.filter((a) => a !== running);
  const changes = changesSinceLastVisit(data);
  const isChapter = (k) => chapters.some((c) => c.key === k);
  // Yeni kapanan bolum varsa once o gorunur, an oynar, sonra yeni bolume gecilir.
  const justClosed = changes.chapters.length ? chapters.find((c) => c.key === changes.chapters[changes.chapters.length - 1]) : null;
  const currentKey = data.chapter || chapters.filter((c) => c.status !== "locked").at(-1)?.key || chapters[0]?.key;
  const chapterKey = isChapter(arg) ? arg : justClosed?.key || currentKey;
  const chapter = chapters.find((c) => c.key === chapterKey);
  const map = theatreMap(data, { selected: isChapter(arg) ? null : arg, onSelect: (key) => navigate("sefer", [key]), highlight: chapter?.regions || null });
  const panel = h("aside.tm-panel", { "aria-live": "polite" });
  const balance = balanceChip(data.balance);
  const nav = h("div.ch-nav-slot");
  theatre = { data, map, panel, nav, key: null, chapter: null };
  effects.push(map);

  el.append(
    data.chapter === "us" && !(data.ledger || []).some((row) => row.kind !== "start") ? tourOfferBanner() : null,
    h("div.view-head.cp-head", {},
      h("h1.view-title", {}, "Sefer"),
      h("span.view-sub.ch-sub", {}, chapter ? `Bölüm ${chapter.number}/${chapters.length - 1} · ${chapter.title}` : "Türkiye üssünden dünyaya"),
      h("span.grow"), balance),
    // Suren oyun siradaki hedefin kendisiyse tek kart: "Göreve dön" one cikar, dosya ikinci dugme (#66).
    others.length ? h("div.resume", {}, icon("oyna"), h("div.grow", {}, h("b", {}, "Süren sefer görevin var"),
      h("div.small.faint", {}, others.map((a) => missionTitle(data, a.mission)).join(", "))),
    h("button.btn.primary", { onclick: () => navigate("oyna", [String(others[0].live_id)]) }, "Göreve dön")) : null,
    now ? h(running ? "section.cp-current.is-running" : "section.cp-current", { "aria-label": running ? "Süren görev" : "Sıradaki görev" },
      h("div.cp-current-row", {},
        h("span.cp-current-mark", { "aria-hidden": "true" }, now.r.code || "?"),
        h("div.grow", {}, h("div.micro", {}, `${running ? "Süren görev" : "Sıradaki hedef"} · ${now.m.line_tr || "Görev"} · ${now.r.name}`), h("b.cp-current-title", {}, now.m.title),
          h("div.small.cp-current-meta", {}, kindTag(now.m), ` güç ${strength(now.m)} · ${tc(now.m.time_control)} · ödül +${now.m.reward} puan`)),
        h("div.cp-current-actions", {},
          running ? h("button.btn.primary", { onclick: () => navigate("oyna", [String(running.live_id)]) }, "Göreve dön") : null,
          h(running ? "button.btn" : "button.btn.primary", { "data-tour": "next-mission", onclick: () => navigate("sefer", ["gorev", now.m.key]) },
            "Görev dosyası", running ? null : h("span.kbd", {}, "⏎")))))
      : h("p.notice.good", {}, "Açık görev kalmadı: tüm bölümler kapandı."),
    nav,
    h("div.tm-layout", {},
      h("section.tm-stage", { "aria-label": "Sefer haritası" },
        map.el,
        h("div.tm-legend", {},
          h("span.tm-key.home", {}, "Üs"), h("span.tm-key.open", {}, "Açık"), h("span.tm-key.cleared", {}, "Temizlendi"),
          h("span.tm-key.locked", {}, "Kilitli"), h("span.tm-key.next", {}, "Sıradaki hedef"), h("span.tm-key.lit", {}, "Bu bölümün bölgeleri")),
        h("p.small.faint.cp-legend", {},
          "Bir bölgenin haritadaki yeri, MITRE ATT&CK kayıtlarının o grupları hangi ülkeyle ilişkilendirdiğini (atıf) gösterir; ",
          "ülke ya da halkı düşman değildir. Siyasi bir harita değildir: sınırlar Natural Earth'ün varsayılan görünümüdür. ",
          "Atfedilmemiş gruplar bir yer değildir: aşağıdaki açık dosyalar panosundadır. ",
          h("a", { href: href("vaka") }, "Vaka sorularıyla puan topla"), " · ",
          h("a", { href: href("sefer", ["defter"]) }, "Puan defteri")),
        h("p.small.faint.wm-credit", {}, "Harita verisi: ",
          h("a", { href: "https://www.naturalearthdata.com/", target: "_blank", rel: "noopener noreferrer" }, "Natural Earth"),
          " (kamu malı) · Natural Earth izdüşümü")),
      panel),
    casesBoard(data.cases_board, chapters));
  if (isChapter(arg) || !arg) selectChapter(chapterKey, { quiet: true, fly: false });
  else { selectChapter(chapterKey, { quiet: true, fly: false, panel: false }); selectRegion(arg, { quiet: true }); }
  effects.push(...map.celebrate(changes));
  if (changes.balanceFrom !== null && changes.balanceFrom !== data.balance) {
    const num = balance.querySelector("b");
    effects.push(fx.countTo(num, data.balance, { from: changes.balanceFrom, sound: false }));
  }
  if (justClosed) {
    const next = chapters.find((c) => c.number === justClosed.number + 1);
    setTimeout(() => {
      if (!theatre || !el.contains(map.el)) return;
      effects.push(chapterClosed(map.el.parentElement, justClosed, next, { onNext: () => { if (next && theatre) selectChapter(next.key, { open: true }); } }));
    }, 450);
  }
  if (now) keys.key("enter", () => navigate("sefer", ["gorev", now.m.key]), "Sıradaki görevin dosyası");
  keys.key("escape", () => navigate("sefer", [currentKey]), "Güncel bölüme dön");
}

/** Bölüm seçimi: şerit, harita vurgusu ve panel yerinde değişir. */
function selectChapter(key, { quiet = false, fly = true, panel = true, open = false } = {}) {
  if (!theatre) return;
  const data = theatre.data;
  const c = (data.chapters || []).find((x) => x.key === key);
  if (!c) return;
  const changed = theatre.chapter !== key;
  theatre.chapter = key;
  theatre.nav.replaceChildren(chapterNav(data.chapters, key, (k) => navigate("sefer", [k])));
  const sub = el.querySelector(".ch-sub");
  if (sub) sub.textContent = `Bölüm ${c.number}/${data.chapters.length - 1} · ${c.title}`;
  // Harita yeniden boyanmasi panel kurulumundan sonraki kareye kalir: iki is ayni karede birikmesin.
  if (changed || open) {
    const map = theatre.map;
    requestAnimationFrame(() => setTimeout(() => { if (theatre?.map === map) map.highlight(c.regions, { fly }); }, 0));
  }
  if (!panel) return;
  theatre.key = null;
  theatre.map.select(null);
  const regionName = regionNameOf(data);
  const p = theatre.panel;
  p.replaceChildren(
    chapterHead(c, { current: key === data.chapter }),
    mainPath(c, { regionName, current: data.current }),
    optionalList(c, { regionName }),
    c.cases?.length ? h("p.small.ch-cases-link", {}, `Bu bölümle ${c.cases.length} açık dosya geldi · `,
      h("a", { href: "#acik-dosyalar", onclick: (e) => { e.preventDefault(); el.querySelector("#acik-dosyalar")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, "panoya git")) : null);
  if (!quiet || open) effects.push(fx.dossier(p, { kind: c.status === "locked" ? "dikkat" : "dost", stagger: true, sound: false }));
}

/** Bolge paneli: haritadan ayrilmadan gorev merdiveni. */
function selectRegion(key, { quiet = false } = {}) {
  if (!theatre) return;
  const r = theatre.data.regions.find((x) => x.key === key);
  if (!r || theatre.key === key) return;
  theatre.key = key;
  theatre.map.select(key);
  const p = theatre.panel;
  p.replaceChildren(
    h("button.btn.ghost.sm.ch-back", { type: "button", onclick: () => navigate("sefer", [theatre.chapter || theatre.data.chapter || ""]) }, icon("back", "sm"), "Bölüme dön"),
    h("div.tm-panel-head", {},
      h(`span.tm-badge.s-${r.status}${r.kind === "start" ? ".home" : ""}`, { "aria-hidden": "true" }, r.code || "?"),
      h("div.grow", {}, h("h2.tm-panel-title", {}, r.name),
        h("div.small", {}, h("span.cp-status", {}, regionStatusText(r)), ` · ${r.won}/${r.total} görev`,
          r.groups_beaten ? ` · ${r.groups_beaten} grup yenildi` : ""))),
    h("div.cp-progress", { "aria-hidden": "true" }, h("progress", { max: r.total || 1, value: r.won })),
    h("p.tm-desc", {}, r.description),
    r.kind === "unattributed" ? h("div.notice", {}, icon("pin", "sm"), h("div", {}, "Kaynak (MITRE ATT&CK) bu grupları hiçbir ülkeye atfetmiyor. Bu bir ülke ya da yer değil, atıfsız grupların toplandığı yan cephedir.")) : null,
    r.status === "locked" && r.requirement ? h("div.notice.warn", {}, icon("lock", "sm"), h("div", {}, r.requirement)) : null,
    h("ol.cp-ladder", { "aria-label": `${r.name} görevleri` }, (r.missions || []).map((m) => missionRow(m))));
  if (!quiet) effects.push(fx.dossier(p, { kind: r.kind === "start" ? "dost" : r.status === "locked" ? "dikkat" : "hasim", stagger: false, sound: false }));
}

// ---------------------------------------------------------------- bolge

function missionRow(m) {
  const open = m.status !== "locked";
  return h(`li.cp-mission.cp-m-${m.status}`, {},
    h("div.cp-m-head", {},
      h("span.cp-m-index.mono", {}, String(m.index + 1).padStart(2, "0")),
      h("div.grow", {}, h("b", {}, m.title),
        h("div.small", {}, "Düşman: ", h("a", { href: href("dusmanlar", [m.adversary]), lang: "en" }, m.adversary_name),
          !m.placed && m.home_region ? h("span.faint", {}, " · bu bölgeye ziyaretçi") : null)),
      h("span.cp-status", {}, STATUS_TR[m.status])),
    h("div.cp-m-body", {},
      h("div.cp-m-facts", {},
        h("div.cp-m-line", {}, kindTag(m),
          h("span", {}, `${COLOR_TR[m.user_color] || m.user_color} taşlar`),
          h("span", {}, `güç ${strength(m)}`),
          h("span", {}, `süre ${tc(m.time_control)}`),
          h("span", {}, `ödül +${m.reward} puan`),
          m.wins + m.draws + m.losses ? h("span.faint", {}, `${m.wins} galibiyet · ${m.draws} beraberlik · ${m.losses} yenilgi`) : null),
        h("p.small", {}, m.brief),
        h("p.small.faint", {}, m.attribution)),
      m.status === "available" ? handicapBoard(m) : null),
    open ? h("div.cp-m-actions", {},
      h("button.btn.primary.sm", { onclick: () => navigate("sefer", ["gorev", m.key]) }, m.status === "won" ? "Yeniden oyna" : "Brifing"),
      m.status === "won" ? h("span.small.faint", {}, "Tekrar kazanmak ödülün dörtte birini verir.") : null)
      : h("p.small.faint", {}, icon("lock", "sm"), " ", m.requirement || "Kilitli"));
}

// ---------------------------------------------------------------- brifing

async function renderBriefing(key) {
  el.append(skeleton(6));
  let data, caseData, file;
  try {
    [data, caseData, file] = await Promise.all([
      api.get("/api/campaign"),
      api.get(`/api/campaign/missions/${encodeURIComponent(key)}/case`).catch(() => null),
      api.get(`/api/campaign/missions/${encodeURIComponent(key)}`).catch(() => null),
    ]);
  } catch (e) {
    el.replaceChildren(emptyState("Brifing alınamadı", e.message));
    return;
  }
  el.replaceChildren();
  let region = null;
  let m = null;
  for (const r of data.regions) for (const x of r.missions || []) if (x.key === key) { region = r; m = x; }
  if (!m) {
    el.append(emptyState("Görev bulunamadı", "Bu adla bir sefer görevi yok.", [h("button.btn.primary", { onclick: () => navigate("sefer") }, "Haritaya dön")]));
    return;
  }
  let balance = data.balance;
  const active = (data.active || []).find((a) => a.mission === key || a.mission?.key === key);
  const removed = m.handicap?.removed || [];
  const userMissing = m.handicap?.side === "user" && removed.length;
  const restorePrice = (p) => data.prices?.restore?.[p.piece.toUpperCase()] ?? 0;
  const best = userMissing ? [...removed].sort((a, b) => restorePrice(b) - restorePrice(a))[0] : null;
  const price = best ? restorePrice(best) : 0;

  const balanceSlot = h("span");
  const restore = h("input", { type: "checkbox" });
  const restoreNote = h("p.small.faint");
  const drawBalance = () => {
    balanceSlot.replaceChildren(balanceChip(balance));
    if (best) {
      restore.disabled = balance < price;
      if (restore.disabled) restore.checked = false;
      restoreNote.textContent = balance < price ? `Bakiye yetmiyor: ${price} puan gerekli, sende ${balance} var.`
        : `Başlarken ${price} puan düşülür; bakiyen ${balance - price} olur.`;
    }
  };
  drawBalance();

  const pace = paceSeg();
  const start = h("button.btn.primary.lg.wide", { "data-tour": "mission-start", onclick: () => begin() }, active ? "Göreve dön" : "Göreve başla", h("span.kbd", {}, "⏎"));
  async function begin() {
    if (active) { navigate("oyna", [String(active.live_id)]); return; }
    start.disabled = true;
    try {
      const st = await api.post(`/api/campaign/missions/${encodeURIComponent(key)}/start`, { restore: !!(best && restore.checked), pace: pace.value });
      sound.whoosh();
      navigate("oyna", [String(st.live_id)]);
    } catch (e) {
      start.disabled = false;
      toast(e.message, "error");
    }
  }

  // Acilis haritasi: gorevin gercek baslangic konumundan (eksik taslar dahil).
  const treeSlot = h("div", {}, h("div.busy-line"));
  api.post("/api/analyze/opening-tree", removed.length ? { fen: handicapFen(removed) } : {})
    .then((tree) => treeSlot.replaceChildren(renderOpeningTree(tree, {})))
    .catch((e) => treeSlot.replaceChildren(h("p.small.faint", {}, `Açılış haritası alınamadı: ${e.message}`)));

  const actorSlot = h("div", {}, h("div.busy-line"));
  adversaryBrief(m.adversary).then((node) => actorSlot.replaceChildren(node))
    .catch((e) => actorSlot.replaceChildren(h("p.small.faint", {}, `Düşman dosyası alınamadı: ${e.message}`)));

  const caseSlot = h("div");
  if (caseData?.case && !caseData.answered && !caseData.case.answered) {
    caseCard = createCaseCard({ question: caseData.case, onAnswered: (r) => { if (r.balance !== undefined) { balance = r.balance; drawBalance(); } } });
    caseSlot.append(sheet("Brifing sorusu (isteğe bağlı)", [
      h("p.small.faint", {}, "Düşmanı tanıdığını göster: doğru ve hızlı cevap istihbarat puanı kazandırır. Cevaplamadan da başlayabilirsin."),
      caseCard.el]));
  } else if (caseData?.case) {
    caseSlot.append(sheet("Brifing sorusu", [h("p.small.faint", {}, "Bu görevin sorusunu daha önce cevapladın.")]));
  } else {
    caseSlot.append(sheet("Brifing sorusu", [h("p.small.faint", {}, "Bu düşmanın kaydından soru üretilemedi.")]));
  }

  const back = file?.chapter || m.chapter || region.key;
  const backLabel = file?.chapter_title ? `Bölüm ${file.chapter_number ?? ""} · ${file.chapter_title}` : region.name;
  const debrief = file?.last_debrief ? debriefCard(file.last_debrief, { title: "Son görevin değerlendirmesi", compact: true }) : null;
  el.append(
    h("div.adv-back", {}, h("button.btn.ghost.sm", { onclick: () => navigate("sefer", [back]) }, icon("back", "sm"), backLabel)),
    h("div.view-head.cp-head.mf-titlebar", {},
      h("h1.view-title", {}, "Görev dosyası"),
      h("span.mf-line", {}, file?.line_tr || m.line_tr || "Görev"),
      file?.timeline?.year ? h("span.mf-year.mono", { title: file.timeline.source?.name || "" }, String(file.timeline.year)) : null,
      h("span.view-sub", {}, m.title),
      h("span.grow"), balanceSlot),
    h("div.mf-docs", {}, fictionDoc(file?.scenario || m.scenario), intelDoc(file?.intel)),
    debrief,
    h("div.orders.cp-brief", {},
      h("div.form", {},
        sheet("Tahta ve kurallar", [
          h("p.prose", {}, m.brief),
          // Kanit cumlesi brifingde alintilanmadiysa ayrica gosterilir.
          m.evidence?.sentence && !m.brief?.includes(m.evidence.sentence) ? h("blockquote.adv-quote", { lang: "en" }, m.evidence.sentence) : null,
          h("p.small.faint", {}, m.attribution),
          h("dl.kv", {},
            h("dt", {}, "Tür"), h("dd", {}, kindTag(m)),
            h("dt", {}, "Renk"), h("dd", {}, COLOR_TR[m.user_color] || m.user_color),
            h("dt", {}, "Güç"), h("dd", {}, strength(m)),
            h("dt", {}, "Süre"), h("dd", {}, tc(m.time_control)),
            h("dt", {}, "Ödül"), h("dd", {}, `+${m.reward} puan`))]),
        caseSlot,
        sheet(null, [treeSlot])),
      h("aside.preview", {},
        miniBoard(removed.length ? handicapFen(removed) : START_FEN, { size: 268, orientation: m.user_color }),
        h("p.small", {}, handicapText(m.handicap)),
        best ? h("div.cp-restore", {},
          h("label.check", {}, restore, `Eksik ${PIECE_TR[best.piece] || best.piece} (${best.square}) geri gelsin · ${price} puan`),
          restoreNote) : null,
        actorSlot,
        active ? null : h("div.field", {}, h("span.micro", {}, "Oyun sırasında soru"), pace.el),
        start,
        h("button.btn.ghost.wide", { onclick: () => navigate("sefer", [back]) }, icon("back", "sm"), "Bölüme dön"))));
  effects.push(fx.dossier(el.querySelector(".mf-docs"), { kind: "dost", sound: false }));
  keys.key("enter", () => { if (!caseCard || caseCard.done || !el.contains(document.activeElement?.closest?.(".cs-card"))) begin(); }, "Göreve başla");
  keys.key("escape", () => navigate("sefer", [back]), "Bölüme dön");
}

// ---------------------------------------------------------------- defter

/** Satirin nereden geldigi: sefer gorevi ya da Ogren sahnesi. */
function ledgerLink(r) {
  if (!r.mission_key) return null;
  const [to, text] = r.kind === "lesson" ? [href("ogren", ["akis"], { sahne: r.mission_key.replace("ders:", "") }), "sahneye git"]
    : [href("sefer", ["gorev", r.mission_key]), "göreve git"];
  return h("span.small.faint", {}, " · ", h("a", { href: to }, text));
}

async function renderLedger() {
  el.append(skeleton(4));
  let data;
  try {
    data = await api.get("/api/campaign/ledger?limit=200");
  } catch (e) {
    el.replaceChildren(emptyState("Puan defteri alınamadı", e.message));
    return;
  }
  el.replaceChildren();
  const rows = data.ledger || [];
  const seenGames = new Set();   // bir oyunun birden cok satiri olabilir: degerlendirme dugmesi ilkinde
  const earned = rows.filter((r) => r.delta > 0).reduce((s, r) => s + r.delta, 0);
  const spent = rows.filter((r) => r.delta < 0).reduce((s, r) => s - r.delta, 0);
  el.append(
    h("div.adv-back", {}, h("button.btn.ghost.sm", { onclick: () => navigate("sefer") }, icon("back", "sm"), "Sefer")),
    h("div.view-head.cp-head", {},
      h("h1.view-title", {}, "Puan defteri"),
      h("span.view-sub", {}, `Son ${rows.length} kayıt: ${earned} puan kazanıldı, ${spent} puan harcandı ya da kaybedildi.`),
      h("span.grow"), balanceChip(data.balance)),
    rows.length ? h("div.cp-ledger-wrap", {}, h("table.data.cp-ledger", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Tarih"), h("th", {}, "Neden"), h("th.num", {}, "Puan"), h("th.num", {}, "Bakiye"))),
      h("tbody", {}, rows.map((r) => h("tr", {},
        h("td.small", {}, dateShort(r.created_at)),
        h("td", {}, r.reason, ledgerLink(r),
          r.live_id && !seenGames.has(r.live_id) && seenGames.add(r.live_id) ? h("button.linklike.small.cp-debrief-btn", { type: "button", onclick: () => openDebrief(r.live_id) }, "Değerlendirme") : null),
        h(`td.num.mono.${r.delta >= 0 ? "cp-plus" : "cp-minus"}`, {}, `${r.delta > 0 ? "+" : ""}${r.delta}`),
        h("td.num.mono", {}, String(r.balance)))))))
      : h("p.faint", {}, "Henüz kayıt yok."));
}

/** Bir sefer oyununun gorev sonu degerlendirmesi (puan defterinden). */
async function openDebrief(liveId) {
  let res;
  try {
    res = await api.get(`/api/campaign/result/${liveId}`);
  } catch (e) {
    toast(e.message, "error");
    return;
  }
  const card = debriefCard(res.result?.debrief, { title: `${res.mission?.title || "Görev"} · değerlendirme`, animate: false });
  modal(card || h("p.faint", {}, "Bu oyun için değerlendirme yok."), { wide: true, label: "Görev sonu değerlendirmesi" });
}

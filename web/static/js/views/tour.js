// Ilk gorev turu: yeni oyuncuyu ilk gorevine gercek ekranlar uzerinden goturur.
//
// Veri: /static/data/tutorial/first-mission.json (adimlar) ve anchors.json (isaret edilen ogeler).
// Kaynak data/tutorial; kopyayi tools/sync-tutorial.py yazar, tests/test_tutorial.py denetler.
//
// Kurallar:
//  - Tur girdiyi asla engellemez: karartma ve isaret halkasi isaretci olayi almaz; adimin istedigi
//    ogeye (dugme, tahta) dokunulabilir. Yalniz adim karti etkilesimlidir.
//  - Kart isaret edilen ogenin ustune binmez; oyun ekraninda tahtayla en az cakisan kenara yanasir.
//  - "when" tasiyan adimlar (tahmin, plan, alarm, oyun sonu) sirayla degil, o an gelince gosterilir.
//  - Ilerleme profil hatirasinda (rehber.ilkGorev): sayfa yenilense de kaldigi adimdan surer.
//  - Hareketi azalt acikken gecisler aninda; ekran okuyucu adimi #announcer ile duyar.
//
// startTour({ restart }) · stopTour() · resumeTour() · tourOfferBanner() · tourActive()

import { h, icon } from "../ui/dom.js";
import { recall, remember, store } from "../core/store.js";
import { navigate } from "../core/router.js";
import { animate, reduced, token, tokenMs } from "../ui/motion.js";

const KEY = "rehber.ilkGorev";
const OFFER = "rehber.teklif";
const framed = (() => { try { return window.top !== window; } catch { return true; } })();

let data = null;
async function loadData() {
  if (data) return data;
  const [mission, anchors] = await Promise.all([
    fetch("/static/data/tutorial/first-mission.json").then((r) => r.json()),
    fetch("/static/data/tutorial/anchors.json").then((r) => r.json()),
  ]);
  data = { mission, anchors: anchors.anchors, linear: mission.steps.filter((s) => !s.when), watchers: mission.steps.filter((s) => s.when) };
  return data;
}

// ---------------------------------------------------------------- durumlar (yalniz DOM'dan okunur)
const shown = (sel) => {
  const el = document.querySelector(sel);
  if (!el || el.hidden || el.closest("[hidden]") || !el.getClientRects().length) return false;
  const s = getComputedStyle(el);
  return s.visibility !== "hidden" && s.display !== "none";
};
const seenOnce = {};
const STATES = {
  forecast_pending: () => shown("section.fc"),
  forecast_answered: () => seenOnce.forecast_pending && !shown("section.fc"),
  intent_due: () => shown("div.ms-nudge"),
  intent_declared: () => seenOnce.intent_due && !shown("div.ms-nudge"),
  alarm_active: () => shown("section.al") && !document.querySelector("section.al.al-result"),
  alarm_answered: () => seenOnce.alarm_active && (!shown("section.al") || !!document.querySelector("section.al.al-result")),
  game_over: () => shown(".ps-cp-outcome"),
  tech_card_open: () => !!document.querySelector(".ttp-chip.is-open, .ttp-chip[aria-expanded='true']"),
  balance_changed: () => !!seenOnce.balance_changed,
};
document.addEventListener("balance:changed", () => { seenOnce.balance_changed = true; schedule(); });
function stateTrue(name) {
  const ok = !!STATES[name]?.();
  if (ok) seenOnce[name] = true;
  return ok;
}

// ---------------------------------------------------------------- rotalar
const route = () => location.hash.replace(/^#\/@[^/]+\//, "#/").replace(/\?.*$/, "");
function routeMatches(pattern, hash = route()) {
  if (pattern.endsWith("/*")) return hash.startsWith(pattern.slice(0, -1)) && hash.length > pattern.length - 1;
  // Yildizsiz kalip: ekranin kendisi ya da bolum/bolge gibi tek bir alt yol (gorev dosyasi degil).
  if (hash === pattern) return true;
  const rest = hash.startsWith(`${pattern}/`) ? hash.slice(pattern.length + 1) : null;
  return !!rest && !rest.includes("/") && !["gorev", "defter"].includes(rest);
}
const SCREEN = { sefer: "Sefer", oyna: "Oyna", vaka: "Vaka", dusmanlar: "Düşmanlar" };

// ---------------------------------------------------------------- tur durumu
let state = null;       // { i, seen: {stepId: true}, active }
let ui = null;          // { root, shade, ring, card, ... }
let current = null;     // { step, el, mode, since }
let raf = 0;
let lastScroll = 0;     // son kaydirma olayi (yumusak kaydirma suruyor mu)
const onScroll = () => { lastScroll = Math.max(lastScroll, performance.now()); schedule(); };
// Turun kendi kaydirmasi: tarayici ilk kaydirma olayini gec verebilir (Firefox), cagri da kaydirma sayilir.
function scrollToEl(el, block) {
  lastScroll = performance.now() + 250;
  // Ustte pay: halka seridin altina girmez; sayfa gec yerlesip birkac piksel kaysa da oge gorunur kalir.
  el.style.scrollMarginTop = "10px";
  el.scrollIntoView({ block, behavior: reduced() ? "auto" : "smooth" });
}

function save() { remember(KEY, state); }
export const tourActive = () => !!state?.active;

export async function startTour({ restart = false } = {}) {
  if (framed) return;
  await loadData();
  state = restart || !recall(KEY) ? { i: 0, seen: {}, active: true } : { ...recall(KEY), active: true };
  if (state.finished) state = { i: 0, seen: {}, active: true };
  remember(OFFER, "kabul");
  save();
  document.querySelector(".tour-offer")?.remove();
  mount();
  schedule();
}

export function stopTour({ finished = false } = {}) {
  if (state) { state.active = false; if (finished) state.finished = true; save(); }
  unmount();
}

/** Sayfa acilisinda: tur yarim kaldiysa kaldigi yerden surer. */
export async function resumeTour() {
  if (framed || ui) return;
  const saved = recall(KEY);
  if (!saved?.active || saved.finished) return;
  await loadData();
  state = saved;
  mount();
  schedule();
}

/** Ilk acilistan sonra bir kez: ekrana gomulu (ustune binmeyen) teklif bandi. */
export function tourOfferBanner() {
  if (framed || recall(OFFER) || recall(KEY)) return null;
  const decline = () => { remember(OFFER, "sonra"); banner.remove(); };
  const banner = h("section.tour-offer", { "aria-label": "İlk görev turu" },
    h("span.tour-offer-mark", { "aria-hidden": "true" }, icon("target")),
    h("div.grow", {}, h("b", {}, "İlk görevine birlikte gidelim mi?"),
      h("span.small", {}, "Kısa bir tur: harita, görev dosyası ve oyunda seni bekleyenler. İstediğin an bırakabilirsin.")),
    h("div.row", {},
      h("button.btn.primary", { type: "button", "data-tour": "tour-start", onclick: () => startTour({ restart: true }) }, "Turu başlat"),
      // telefonda yalniz carpi gorunur; adi her boyutta "Şimdi değil"
      h("button.btn.ghost.tour-offer-later", { type: "button", "aria-label": "Şimdi değil", onclick: decline },
        h("span.tour-offer-later-text", {}, "Şimdi değil"), icon("close", "sm"))));
  return banner;
}

// ---------------------------------------------------------------- ciz
function mount() {
  if (ui) return;
  const shade = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  shade.setAttribute("class", "tour-shade");
  shade.setAttribute("aria-hidden", "true");
  const hole = document.createElementNS("http://www.w3.org/2000/svg", "path");
  hole.setAttribute("fill-rule", "evenodd");
  shade.appendChild(hole);
  const ring = h("div.tour-ring", { "aria-hidden": "true" });
  const progress = h("span.tour-progress.mono");
  const bar = h("i");
  const title = h("h2.tour-title", { id: "tour-title" });
  const text = h("p.tour-text", { id: "tour-text" });
  const tryLine = h("p.tour-try");
  const back = h("button.btn.ghost.sm", { type: "button", onclick: () => go(-1) }, icon("back", "sm"), "Geri");
  const next = h("button.btn.primary.sm", { type: "button", onclick: () => go(1) }, "İleri", icon("next", "sm"));
  const navBtn = h("button.btn.sm", { type: "button", hidden: true });
  const min = h("button.icon-btn.tour-min", { type: "button", "aria-label": "Kartı küçült", "aria-expanded": "true",
    onclick: () => { card.classList.toggle("is-min"); min.setAttribute("aria-expanded", String(!card.classList.contains("is-min"))); schedule(); } }, icon("layers", "sm"));
  const close = h("button.icon-btn", { type: "button", "aria-label": "Turu kapat", title: "Turu kapat (Esc)", onclick: () => stopTour() }, icon("close", "sm"));
  const card = h("section.tour-card", { role: "dialog", "aria-modal": "false", "aria-labelledby": "tour-title", "aria-describedby": "tour-text" },
    h("header.tour-head", {}, h("span.micro", {}, "İlk görev turu"), progress, h("span.grow"), min, close),
    h("div.tour-bar", { "aria-hidden": "true" }, bar),
    title, text, tryLine,
    h("footer.tour-actions", {}, back, navBtn, h("span.grow"), next));
  card.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); stopTour(); }
  });
  const root = h("div.tour", {}, shade, ring, card);
  document.body.appendChild(root);
  ui = { root, shade, hole, ring, card, progress, bar, title, text, tryLine, back, next, navBtn };
  window.addEventListener("hashchange", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("scroll", onScroll, true);
  window.visualViewport?.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("scroll", onScroll);
  document.addEventListener("click", onClick, true);
  ui.mo = new MutationObserver(schedule);
  ui.mo.observe(document.getElementById("main") || document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class", "aria-expanded"] });
  // Kartin saydamligi hic oynatilmaz: arka planda ya da kisitli bir sekmede animasyon yarida takilirsa
  // kart yari saydam kalir ve alttaki metinle karisir (#65). Giris yalniz kucuk bir kaymadir.
  if (!reduced()) animate(card, [{ translate: "0 8px" }, { translate: "0 0" }], { duration: tokenMs("--t-view", 320), easing: token("--e-decel") });
}

function unmount() {
  if (!ui) return;
  ui.mo.disconnect();
  window.removeEventListener("hashchange", schedule);
  window.removeEventListener("resize", schedule);
  window.removeEventListener("scroll", onScroll, true);
  window.visualViewport?.removeEventListener("resize", schedule);
  window.visualViewport?.removeEventListener("scroll", onScroll);
  document.removeEventListener("click", onClick, true);
  ui.root.remove();
  ui = null;
  current = null;
}

function schedule() {
  if (!ui || raf) return;
  raf = requestAnimationFrame(() => { raf = 0; evaluate(); });
}

function announce(text) {
  const live = document.getElementById("announcer");
  if (live) live.textContent = text;
}

// ---------------------------------------------------------------- ilerleme
function go(dir) {
  if (!state) return;
  if (current?.mode === "watcher") { finishWatcher(); return; }
  const n = data.linear.length;
  state.i = Math.max(0, Math.min(n, state.i + dir));
  save();
  if (state.i >= n) { done(); return; }
  current = null;
  schedule();
  if (dir) requestAnimationFrame(() => ui?.title.focus?.());
}

function finishWatcher() {
  state.seen[current.step.id] = true;
  save();
  current = null;
  schedule();
}

function done() {
  stopTour({ finished: true });
  const t = document.getElementById("toasts");
  if (t) {
    import("../ui/overlays.js").then(({ toast }) => toast("Tur bitti. Ayrıntılar her zaman Nasıl oynanır ekranında.", "success",
      { action: { label: "Aç", run: () => navigate("rehber") } }));
  }
}

function onClick(e) {
  if (!current || current.step.done?.type !== "click" || !current.el) return;
  if (current.el.contains(e.target)) setTimeout(() => go(1), 0);
}

const findAnchor = (step) => {
  const a = step.anchor && data.anchors[step.anchor];
  if (!a) return null;
  for (const el of document.querySelectorAll(a.selector)) {
    if (el.getClientRects().length && getComputedStyle(el).visibility !== "hidden") return el;
  }
  return null;
};

function evaluate() {
  if (!ui || !state) return;
  const hash = route();
  // 1) Olay adimlari: kosul olustugu an, rota uyuyorsa ve daha once gosterilmediyse araya girer.
  if (current?.mode !== "watcher") {
    for (const w of data.watchers) {
      if (state.seen[w.id] || !routeMatches(w.route, hash)) continue;
      if (stateTrue(w.when)) { current = { step: w, mode: "watcher", since: performance.now() }; break; }
    }
  }
  if (current?.mode === "watcher") {
    const w = current.step;
    if (w.done.type === "state" && stateTrue(w.done.value)) { finishWatcher(); return; }
    if (!routeMatches(w.route, hash)) { current = null; }
    else { show(w, findAnchor(w), { watcher: true }); return; }
  }
  // 2) Sirali adim.
  const step = data.linear[state.i];
  if (!step) { done(); return; }
  if (current?.step !== step) current = { step, mode: "linear", since: performance.now() };
  if (step.done.type === "route" && routeMatches(step.done.value, hash) && !routeMatches(step.route, hash)) { go(1); return; }
  if (step.done.type === "state" && stateTrue(step.done.value)) { go(1); return; }
  if (!routeMatches(step.route, hash)) { showElsewhere(step); return; }
  const el = findAnchor(step);
  if (step.anchor && !el) {
    // Oge birazdan cizilebilir (veri yukleniyor); gelmezse istege bagli adim atlanir.
    if (performance.now() - current.since < 2500) { hide(); setTimeout(schedule, 300); return; }
    if (step.optional) { go(1); return; }
  }
  show(step, el);
}

// ---------------------------------------------------------------- yerlesim
function hide() {
  ui.root.classList.add("is-waiting");
}

function fill(step, { watcher = false } = {}) {
  const n = data.linear.length;
  const idx = watcher ? null : state.i + 1;
  ui.progress.textContent = watcher ? "olay" : `${idx}/${n}`;
  ui.bar.style.transform = `scaleX(${watcher ? 1 : idx / n})`;
  if (ui.title.dataset.step !== step.id) {
    ui.title.dataset.step = step.id;
    ui.title.textContent = step.title;
    ui.text.textContent = step.text;
    ui.title.tabIndex = -1;
    announce(`${step.title}. ${step.text}`);
    if (!reduced()) for (const el of [ui.title, ui.text]) animate(el, [{ translate: "0 4px" }, { translate: "0 0" }], { duration: tokenMs("--t-base", 180) });
  }
  const waits = step.done.type !== "next";
  ui.tryLine.hidden = !step.try;
  ui.tryLine.replaceChildren(step.try ? h("span", {}, icon("target", "sm"), step.try.label) : null);
  ui.back.disabled = watcher || state.i === 0;
  ui.next.hidden = false;
  ui.next.replaceChildren(watcher ? "Anladım" : waits ? "Atla" : state.i + 1 >= n ? "Bitir" : "İleri", icon("next", "sm"));
  ui.next.classList.toggle("primary", watcher || !waits);
  ui.navBtn.hidden = true;
}

function showElsewhere(step) {
  ui.root.classList.remove("is-waiting");
  fill(step);
  ui.root.classList.add("no-target");
  const screen = step.route.split("/")[1];
  ui.text.textContent = step.text;
  if (screen === "oyna") {
    ui.tryLine.hidden = false;
    ui.tryLine.replaceChildren(h("span", {}, "Bu adım görevi başlattığında, oyun ekranında devam eder."));
  } else {
    ui.navBtn.hidden = false;
    ui.navBtn.replaceChildren(`${SCREEN[screen] || screen} ekranına git`);
    ui.navBtn.onclick = () => navigate(screen);
  }
  place(null);
}

function show(step, el, opts = {}) {
  ui.root.classList.remove("is-waiting", "no-target");
  fill(step, opts);
  // Onceki adimin yumusak kaydirmasi surerken olcum yanlis cikar (#77): suren kaydirma hemen yeni hedefe
  // cevrilir, sayfa durunca oge yeniden olculur ve gerekirse bir kez daha kaydirilir.
  const still = performance.now() - lastScroll;
  if (el && current && current.el !== el) {
    current.el = el;
    current.settled = false;
    if (still < 150) bringIntoView(el, true);
  }
  if (el && current && !current.settled) {
    if (still < 150) setTimeout(schedule, 160 - still);
    else { current.settled = true; bringIntoView(el); }
  }
  if (!el) ui.root.classList.add("no-target");
  place(el);
}

function bringIntoView(el, force = false) {
  const r = el.getBoundingClientRect();
  const vh = window.visualViewport?.height || innerHeight;
  // Uzun oge ekrana sigmaz: basi gorunsun, kart alt kisminda kalir.
  const tall = r.height > vh * 0.5;
  if (force || r.top < 60 || r.bottom > vh - 60) scrollToEl(el, tall ? "start" : "center");
}

function place(el) {
  // Ilk yerlesimde ve ayni oge yeniden yerlestirilirken (kaydirma, boyut) halka ve kart gecissiz izler; yeni adimda kayar.
  ui.root.classList.toggle("is-follow", !ui.placed || (!!el && ui.lastEl === el));
  ui.placed = true;
  ui.lastEl = el;
  const vw = window.visualViewport?.width || innerWidth;
  const vh = window.visualViewport?.height || innerHeight;
  const ox = window.visualViewport?.offsetLeft || 0;
  const oy = window.visualViewport?.offsetTop || 0;
  const pad = 6;
  let hole = null;
  if (el) {
    const r = el.getBoundingClientRect();
    hole = { x: r.left - pad, y: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 };
  }
  // karartma: tum ekran, ortasinda yuvarlak koseli delik (kesit)
  const W = innerWidth, H = innerHeight;
  ui.shade.setAttribute("viewBox", `0 0 ${W} ${H}`);
  let d = `M0 0H${W}V${H}H0Z`;
  if (hole) {
    const { x, y, w, h: hh } = hole;
    const rr = 8;
    d += `M${x + rr} ${y}H${x + w - rr}Q${x + w} ${y} ${x + w} ${y + rr}V${y + hh - rr}Q${x + w} ${y + hh} ${x + w - rr} ${y + hh}H${x + rr}Q${x} ${y + hh} ${x} ${y + hh - rr}V${y + rr}Q${x} ${y} ${x + rr} ${y}Z`;
    ui.ring.hidden = false;
    ui.ring.style.transform = `translate(${hole.x}px, ${hole.y}px)`;
    ui.ring.style.width = `${hole.w}px`;
    ui.ring.style.height = `${hole.h}px`;
  } else {
    ui.ring.hidden = true;
  }
  ui.hole.setAttribute("d", d);

  // kart: ogenin ustune binmez; dar ekranda ust ya da alt kenara yanasir (oyunda tahtadan uzak)
  const card = ui.card;
  const narrow = vw < 600;
  const side = !narrow && vh < 500; // telefon yatay: kart sol ya da sag kenara yanasir
  card.classList.toggle("is-docked", narrow);
  card.classList.toggle("is-side", side);
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const gap = 12;
  const stripB = document.getElementById("strip")?.getBoundingClientRect().bottom || 0;
  let x, y;
  // Adaylar puanlanir: ogenin basi (sol ust 240x160 px) en agir, sonra ogenin kendisi, sonra tahta.
  const board = document.querySelector("#main .bd")?.getBoundingClientRect();
  const head = hole && { x: hole.x, w: Math.min(hole.w, 240), y: hole.y, h: Math.min(hole.h, 160), k: 8 };
  const avoid = [head, hole && { ...hole, k: 4 }, board?.width ? { x: board.left, w: board.width, y: board.top, h: board.height, k: 2 } : null].filter(Boolean);
  const score = ([left, top]) => avoid.reduce((s, a) => s + Math.max(0, Math.min(left + cw, a.x + a.w) - Math.max(left, a.x))
    * Math.max(0, Math.min(top + ch, a.y + a.h) - Math.max(top, a.y)) * a.k, 0);
  const topY = oy + 8 + stripB;
  const cx = (v) => Math.min(Math.max(ox + 8, v), ox + vw - cw - 8);
  const cy = (v) => Math.min(Math.max(topY, v), oy + vh - ch - 8);
  let spots;
  if (narrow) spots = [[ox + (vw - cw) / 2, topY], [ox + (vw - cw) / 2, oy + vh - ch - 8]];
  else if (side) {
    const R = ox + vw - cw - 8, L = ox + 8;
    spots = [[R, topY], [L, topY], [R, oy + vh - ch - 8], [L, oy + vh - ch - 8]];
    if (hole) spots.push([R, cy(hole.y + hole.h + gap)], [R, cy(hole.y - gap - ch)]);
  }
  else if (hole) {
    // genis ekran: once ogenin alti/ustu, sonra yanlari, sonra tahtanin yanlari
    spots = [[cx(hole.x), cy(hole.y + hole.h + gap)], [cx(hole.x), cy(hole.y - gap - ch)],
      [cx(hole.x + hole.w + gap), cy(hole.y)], [cx(hole.x - gap - cw), cy(hole.y)]];
    // tahtanin yanlari; yanda yer yoksa (tablet dikey) tahtanin alti ve ustu
    if (board?.width) spots.push([cx(board.right + gap), cy(hole.y)], [cx(board.left - gap - cw), cy(hole.y)],
      [cx(hole.x), cy(board.bottom + gap)], [cx(hole.x), cy(board.top - gap - ch)]);
  } else spots = [[ox + (vw - cw) / 2, oy + Math.max(8, (vh - ch) / 2)]];
  [x, y] = spots.reduce((best, p) => (score(p) < score(best) ? p : best));
  // Kart her yerde ogeye biniyor ama oge kartla birlikte ekrana sigabilir: ogeyi bir kez en uste kaydir, kart altina yerlesir.
  if (el && hole && current?.settled && !current.refit && score([x, y]) > 0 && hole.h + ch + gap * 2 <= oy + vh - topY) {
    current.refit = true;
    scrollToEl(el, "start");
  }
  card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  // Bildirimler (or. "Yeni sürüm var") kartin altinda kalmasin: kart alt yaridaysa ustte cikarlar (tour.css).
  ui.root.classList.toggle("card-low", y + ch / 2 > oy + vh / 2);
}

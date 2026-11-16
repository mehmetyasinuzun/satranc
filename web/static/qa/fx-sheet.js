// Canli stil sayfasi: renk rolleri, tip olcegi, tahtanin her durumu, tahta hareketi
// (olcumlu) ve ui/fx.js efektlerinin her biri tetikleyicisiyle.
// Adres: /static/qa/fx.html  (?tema=gece|gunduz  ?hareket=tam|azalt)
// Olcum: window.__fxMeasure("dizi") -> { frames, fps, p95, worst, slow } (tools disi CDP betigi de kullanir)

import { h, svg, brandMark } from "/static/js/ui/dom.js";
import { store, DEFAULT_SETTINGS } from "/static/js/core/store.js";
import { Board } from "/static/js/board/board.js";
import { sound, applyVolume } from "/static/js/ui/sound.js";
import * as fx from "/static/js/ui/fx.js";

const params = new URLSearchParams(location.search);
const root = document.documentElement;
document.body.classList.add("fxs-body");

// Ayarlar yalniz bu sayfanin bellegindedir: kullanicinin kayitli ayarlarina dokunulmaz.
const settings = { ...DEFAULT_SETTINGS, muted: true, motion: params.get("hareket") === "azalt" ? "reduced" : "full" };
store.set("settings", settings);
const setOpt = (key, value) => { settings[key] = value; store.set("settings", { ...settings }); };
const applyTheme = (theme) => { root.dataset.theme = theme; root.dataset.resolvedTheme = theme; };
const applyMotion = () => { root.dataset.motion = settings.motion; };
applyTheme(params.get("tema") || "gece");
applyMotion();

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// [fen, from, to, sahtaki kare]: python-chess ile uretildi (1.e4 e5 2.Af3 Ac6 3.Fc4 Af6 4.Ag5 d5 ...).
const GAME = [["rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", "e2", "e4", null], ["rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", "e7", "e5", null], ["rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2", "g1", "f3", null], ["r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3", "b8", "c6", null], ["r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3", "f1", "c4", null], ["r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", "g8", "f6", null], ["r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 5 4", "f3", "g5", null], ["r1bqkb1r/ppp2ppp/2n2n2/3pp1N1/2B1P3/8/PPPP1PPP/RNBQK2R w KQkq - 0 5", "d7", "d5", null], ["r1bqkb1r/ppp2ppp/2n2n2/3Pp1N1/2B5/8/PPPP1PPP/RNBQK2R b KQkq - 0 5", "e4", "d5", null], ["r1bqkb1r/ppp2ppp/2n5/3np1N1/2B5/8/PPPP1PPP/RNBQK2R w KQkq - 0 6", "f6", "d5", null], ["r1bqkb1r/ppp2Npp/2n5/3np3/2B5/8/PPPP1PPP/RNBQK2R b KQkq - 0 6", "g5", "f7", null], ["r1bq1b1r/ppp2kpp/2n5/3np3/2B5/8/PPPP1PPP/RNBQK2R w KQ - 0 7", "e8", "f7", null], ["r1bq1b1r/ppp2kpp/2n5/3np3/2B5/5Q2/PPPP1PPP/RNB1K2R b KQ - 1 7", "d1", "f3", "f7"], ["r1bq1b1r/ppp3pp/2n1k3/3np3/2B5/5Q2/PPPP1PPP/RNB1K2R w KQ - 2 8", "f7", "e6", null], ["r1bq1b1r/ppp3pp/2n1k3/3np3/2B5/2N2Q2/PPPP1PPP/R1B1K2R b KQ - 3 8", "b1", "c3", null], ["r1bq1b1r/ppp3pp/4k3/3np3/1nB5/2N2Q2/PPPP1PPP/R1B1K2R w KQ - 4 9", "c6", "b4", null], ["r1bq1b1r/ppp3pp/4k3/3np3/1nB5/2N2Q2/PPPP1PPP/R1B2RK1 b - - 5 9", "e1", "g1", null], ["r1bq1b1r/pp4pp/2p1k3/3np3/1nB5/2N2Q2/PPPP1PPP/R1B2RK1 w - - 0 10", "c7", "c6", null], ["r1bq1b1r/pp4pp/2p1k3/3np3/1nBP4/2N2Q2/PPP2PPP/R1B2RK1 b - - 0 10", "d2", "d4", null], ["r1b2b1r/pp4pp/2p1kq2/3np3/1nBP4/2N2Q2/PPP2PPP/R1B2RK1 w - - 1 11", "d8", "f6", null]];
const CASTLE_FROM = "r3k2r/pppq1ppp/2npbn2/4p3/2B1P3/2NP1N2/PPPQ1PPP/R3K2R w KQkq - 0 1";
const CASTLE = [["r3k2r/pppq1ppp/2npbn2/4p3/2B1P3/2NP1N2/PPPQ1PPP/R4RK1 b kq - 1 1", "e1", "g1"], ["2kr3r/pppq1ppp/2npbn2/4p3/2B1P3/2NP1N2/PPPQ1PPP/R4RK1 w - - 2 2", "e8", "c8"]];
const PROMO_FROM = "8/4P1k1/8/8/8/8/6K1/8 w - - 0 1";
const PROMO = ["4Q3/6k1/8/8/8/8/6K1/8 b - - 0 1", "e7", "e8"];
const MATE_FROM = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1";
const MATE = ["R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1", "a1", "a8", "g8"];
const MIDDLE = "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = document.getElementById("fxs");
const btn = (label, onclick, cls = "") => h(`button.btn.sm${cls}`, { type: "button", onclick }, label);
const section = (title, lead, ...body) => h("section.fxs-sec", {}, h("h2", {}, title), lead ? h("p", {}, lead) : null, ...body);

// ---------------------------------------------------------------- baslik ve anahtarlar
const seg = (items, current, onPick) => {
  const el = h("div.seg", { role: "group" });
  for (const [key, label] of items) {
    el.appendChild(h("button", { type: "button", "aria-pressed": String(key === current), onclick: (e) => {
      el.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
      onPick(key);
    } }, label));
  }
  return el;
};
const mark = brandMark(28);
mark.classList.add("intro");
view.append(h("header.fxs-head", {}, mark,
  h("div.view-title", {}, "Görsel temel · canlı stil sayfası"),
  seg([["gece", "Gece"], ["gunduz", "Gündüz"]], root.dataset.theme, applyTheme),
  seg([["full", "Tam hareket"], ["reduced", "Azaltılmış"]], settings.motion, (k) => { setOpt("motion", k); applyMotion(); }),
  seg([["kapali", "Ses kapalı"], ["acik", "Ses açık"]], "kapali", (k) => { setOpt("muted", k === "kapali"); applyVolume(); })));

// ---------------------------------------------------------------- renk rolleri
const swatch = (name, varName, note) => h("div.fxs-swatch", {},
  h("div.fxs-chip", { style: { background: `var(${varName})` } }), h("b", {}, name), h("code", {}, varName), note ? h("small.faint", {}, note) : null);
view.append(section("Renk rolleri",
  "Renk anlam taşır, süs değildir. Dost senin tarafın, düşman tehdit; sinyal tahtadaki tek sıcak renk (son hamle). Yüzeyler dörder basamak.",
  h("div.fxs-grid", {},
    swatch("Dost", "--dost", "seçim, plan, senin hamlen"), swatch("Dost yıkama", "--dost-wash"),
    swatch("Düşman", "--hasim", "şah, tehdit, alarm (--dusman eşi)"), swatch("Düşman yıkama", "--hasim-wash"),
    swatch("Sinyal", "--sinyal", "son hamle, temas"), swatch("Dikkat", "--dikkat"), swatch("Onay", "--onay"), swatch("Alternatif", "--alt"),
    swatch("Zemin 0", "--bg-0"), swatch("Zemin 1", "--bg-1"), swatch("Zemin 2", "--bg-2"), swatch("Zemin 3", "--bg-3"),
    swatch("Açık kare", "--sq-l"), swatch("Koyu kare", "--sq-d"), swatch("Çerçeve", "--bd-bezel"))));

// ---------------------------------------------------------------- tip
view.append(section("Tip ölçeği", "Üç yazı ailesi, altı rol. Başlıklar dar Plex, veri Plex Mono, belge Plex Serif.",
  h("div.fxs-type", {},
    h("div.t-display", {}, "Harekât"), h("div.t-title", {}, "Görev brifingi · --type-title"),
    h("div.t-label", {}, "Etiket · --type-label"), h("div.t-data.mono", {}, "1.284 puan · 03:12 · +0,45"),
    h("div.t-body", {}, "Gövde metni: düğmeler, listeler ve açıklamalar için 14 piksel Plex Sans."),
    h("div.t-doc", {}, "Belge metni: dosya, brifing ve vaka anlatısı için 16 piksel Plex Serif; uzun okumada göz yorulmaz."))));

// ---------------------------------------------------------------- tahta durumlari
const boards = [];
function boardCard(title, note, setup) {
  const host = h("div");
  const card = h("figure.fxs-board", {}, h("figcaption", {}, title), host, note ? h("small", {}, note) : null);
  queueMicrotask(() => {
    const board = new Board(host, { orientation: "white", coords: "auto" });
    boards.push(board);
    setup(board);
  });
  return card;
}
const THREATS = { threats: { white: [], black: [{ from: "b4", to: "c2", see: 300 }, { from: "d5", to: "c3", see: 0 }, { from: "f6", to: "f3", see: 900 }] } };
view.append(section("Tahta durumları", "Her durum tek bakışta okunmalı: piyonlar ve koordinatlar iki kare renginde de net, katmanlar taşları örtmez.",
  h("div.fxs-grid", {},
    boardCard("Başlangıç", "Grafit kareler, kıl ızgara, kesişim artıları", (b) => b.set({ fen: START, animate: false })),
    boardCard("Son hamle · dost", "Sinyal rengi: sıcak, tek", (b) => b.set({ fen: GAME[0][0], lastMove: { from: "e2", to: "e4" }, animate: false })),
    boardCard("Son hamle · düşman", "Varışta ince kırmızı temas kenarı", (b) => b.set({ fen: GAME[1][0], lastMove: { from: "e7", to: "e5" }, animate: false })),
    boardCard("Seçili + hedefler", "Mavi seçim, nokta hedef, köşeli alma", (b) => {
      b.set({ fen: MIDDLE, interactive: true, animate: false,
        legal: { f3: ["e5", "g5", "h4", "e1", "d2"], d3: ["h7", "g6", "f5", "e4", "c4", "b5", "a6"] } });
      b.selected = "f3"; b.hoverTarget = "g5"; b.paint();
    }),
    boardCard("Şah", "Kırmızı halka; ilk anda kenar bir kez yanar", (b) => b.set({ fen: GAME[12][0], lastMove: { from: "d1", to: "f3" }, check: "f7", animate: false })),
    boardCard("Mat", "Kalıcı kırmızı, satır ve sütun boyunca nişan", (b) => b.set({ fen: MATE[0], lastMove: { from: "a1", to: "a8" }, check: "g8", mate: true, animate: false })),
    boardCard("Ön hamle", "Taralı mavi: sıra gelince oynanacak", (b) => { b.set({ fen: GAME[1][0], lastMove: { from: "e7", to: "e5" }, animate: false }); b.premove = { from: "g1", to: "f3" }; b.paint(); }),
    boardCard("Oklar ve plan", "Rota, kare, çarpı, halka, nişangâh, numaralı ok", (b) => {
      b.set({ fen: MIDDLE, animate: false });
      b.setArrows([{ path: ["f3", "e5", "g6"], kind: "dost" }, { square: "c5", kind: "hasim" }, { x: "h7" }, { circle: "d4" },
        { reticle: "f6", kind: "hasim" }, { from: "d1", to: "c2", kind: "alt", label: "1" }, { from: "e3", to: "e4", kind: "dikkat" }]);
    }),
    boardCard("Tehdit katmanı", "Düşmanın vektörleri ve nişangâhları", (b) => {
      b.set({ fen: GAME[15][0], lastMove: { from: "c6", to: "b4" }, animate: false });
      b.setLayers(THREATS, ["tehdit"], { perspective: "white" });
    }),
    boardCard("Siyah aşağıda", "Yön değişince koordinatlar ve izler doğru", (b) => b.set({ orientation: "black", fen: GAME[2][0], lastMove: { from: "g1", to: "f3" }, animate: false })))));

// ---------------------------------------------------------------- tahta hareketi + olcum
const stageHost = h("div");
const meter = h("pre.fxs-meter.qa-ignore", { "aria-live": "polite" }, "Ölçüm için bir hareket düğmesine bas.");
let stage;
const frameStats = (deltas) => {
  const sorted = [...deltas].sort((a, b) => a - b);
  const sum = deltas.reduce((a, b) => a + b, 0);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
  return { frames: deltas.length, fps: deltas.length ? Math.round((deltas.length / sum) * 1000 * 10) / 10 : 0,
    p95: Math.round(p95 * 10) / 10, worst: Math.round((sorted[sorted.length - 1] || 0) * 10) / 10,
    slow: deltas.filter((d) => d > 1000 / 60 * 1.5).length };
};
/** Bir senaryoyu oynatirken kare surelerini toplar. */
async function measure(fn) {
  const deltas = [];
  let last = performance.now();
  let on = true;
  const t0 = performance.now();
  const slowAt = [];
  const tick = (now) => {
    if (now - last > 25) slowAt.push(Math.round(now - t0));
    deltas.push(now - last); last = now; if (on) requestAnimationFrame(tick);
  };
  requestAnimationFrame((now) => { last = now; requestAnimationFrame(tick); });
  const inputLag = [];
  await fn(inputLag);
  await sleep(400);
  on = false;
  const stats = frameStats(deltas.slice(1));
  stats.slowAt = slowAt;
  if (inputLag.length) stats.inputMax = Math.round(Math.max(...inputLag) * 10) / 10;
  return stats;
}
const SCRIPTS = {
  /** 20 yarim hamle, 90ms arayla: animasyon bitmeden yenisi gelir (kesilebilirlik). */
  async dizi(lag) {
    stage.set({ fen: START, animate: false, lastMove: null, check: null, mate: false });
    await sleep(60);
    for (const [fen, from, to, check] of GAME) {
      const t = performance.now();
      stage.set({ fen, lastMove: { from, to }, check });
      lag.push(performance.now() - t);
      await sleep(90);
    }
  },
  /** Oyuncu hamlesi + 350ms sonra dusman cevabi (oyun ekranindaki sira). */
  async cevap() {
    stage.set({ fen: START, animate: false, lastMove: null, check: null, mate: false });
    await sleep(80);
    stage.set({ fen: GAME[0][0], lastMove: { from: "e2", to: "e4" } });
    await sleep(350);
    stage.set({ fen: GAME[1][0], lastMove: { from: "e7", to: "e5" } });
  },
  async alma() {
    stage.set({ fen: GAME[8][0], animate: false, lastMove: { from: "e4", to: "d5" }, check: null, mate: false });
    await sleep(120);
    stage.set({ fen: GAME[9][0], lastMove: { from: "f6", to: "d5" } });
    await sleep(500);
    stage.set({ fen: GAME[10][0], lastMove: { from: "g5", to: "f7" } });
  },
  async rok() {
    stage.set({ fen: CASTLE_FROM, animate: false, lastMove: null, check: null, mate: false });
    await sleep(120);
    stage.set({ fen: CASTLE[0][0], lastMove: { from: "e1", to: "g1" } });
    await sleep(500);
    stage.set({ fen: CASTLE[1][0], lastMove: { from: "e8", to: "c8" } });
  },
  async terfi() {
    stage.set({ fen: PROMO_FROM, animate: false, lastMove: null, check: null, mate: false });
    await sleep(120);
    stage.set({ fen: PROMO[0], lastMove: { from: "e7", to: "e8" } });
  },
  async sah() {
    stage.set({ fen: GAME[11][0], animate: false, lastMove: { from: "e8", to: "f7" }, check: null, mate: false });
    await sleep(120);
    stage.set({ fen: GAME[12][0], lastMove: { from: "d1", to: "f3" }, check: "f7" });
  },
  async mat() {
    stage.set({ fen: MATE_FROM, animate: false, lastMove: null, check: null, mate: false });
    await sleep(120);
    stage.set({ fen: MATE[0], lastMove: { from: "a1", to: "a8" }, check: "g8", mate: true });
  },
};
const LABELS = { dizi: "Hızlı dizi (20 yarım hamle)", cevap: "Hamle ve düşman cevabı", alma: "Alma", rok: "Rok", terfi: "Terfi", sah: "Şah", mat: "Mat" };
async function play(name) {
  meter.textContent = `${LABELS[name]} oynatılıyor…`;
  const s = await measure(SCRIPTS[name]);
  meter.textContent = `${LABELS[name]}\nkare: ${s.frames}  ort. fps: ${s.fps}  p95: ${s.p95} ms  en kötü: ${s.worst} ms\n25 ms üstü kare: ${s.slow}`
    + (s.inputMax !== undefined ? `\nset() en uzun: ${s.inputMax} ms (girdi beklemez)` : "");
  return s;
}
window.__fxMeasure = play;
view.append(section("Tahta hareketi", "Taşlar mesafeye göre 190–260 ms kayar; alma, rok, terfi, şah ve mat kendi kısa işaretini taşır. Düşman hamlesi çıkış karesinde solan bir iz bırakır. Her hareket kesilebilir: hızlı dizide yeni hamle eskisini beklemez.",
  h("div.fxs-stage", {}, stageHost,
    h("div", {}, h("div.fxs-controls", {}, ...Object.entries(LABELS).map(([k, label]) => btn(label, () => play(k)))), meter))));
queueMicrotask(() => {
  stage = new Board(stageHost, { orientation: "white", coords: "auto" });
  stage.set({ fen: START, animate: false });
  window.__fxStage = stage;
});

// ---------------------------------------------------------------- efektler
const card = (title, note, ...body) => h("div.fxs-card", {}, h("h3", {}, title), note ? h("p", {}, note) : null, ...body);
const live = {};
const run = (key, start) => { live[key]?.cancel?.(); live[key] = start(); };

// tarama
const scanHost = h("div.fxs-scanbox");
const clockA = h("div.clock", {}, "04:12");
const clockB = h("div.clock.running", {}, "03:58");
let scanBoard;
queueMicrotask(() => { scanBoard = new Board(scanHost, { orientation: "white", coords: "inside" }); scanBoard.set({ fen: GAME[6][0], lastMove: { from: "f3", to: "g5" }, animate: false }); });
const scanCard = card("Düşmanı oku · fx.scan", "Tahmin sorusu gelince: tarama geçer, köşeler kilitlenir, saatler donar.",
  h("div.fxs-clocks", {}, clockA, clockB), scanHost,
  h("div.fxs-controls", {}, btn("Taramayı başlat", () => run("scan", () => fx.scan(scanBoard.root, { clocks: [clockA, clockB], label: "Düşmanı oku" }))),
    btn("Tahmin yapıldı", () => live.scan?.end?.())));

// sonuc
const verdictCard = (kind, title, text) => {
  const target = h("div.fxs-target", {}, h("b", {}, title), h("p", {}, text));
  return [target, btn(title, () => { target.querySelectorAll(".fx-verdict, .fx-edge").forEach((n) => n.remove());
    target.classList.remove("fx-hit", "fx-near", "fx-miss");
    run(`rev-${kind}`, () => fx.reveal(target, kind)); })];
};
const [hitT, hitB] = verdictCard("hit", "İsabet", "Düşman tam tahmin ettiğin kareye oynadı.");
const [nearT, nearB] = verdictCard("near", "Yakın", "Doğru taş, farklı kare.");
const [missT, missB] = verdictCard("miss", "Iska", "Düşman başka bir plan izledi.");
const revealCard = card("Tahmin sonucu · fx.reveal", "Kart yükselir, kenar şeridi akar, rozet basılır.", hitT, nearT, missT,
  h("div.fxs-controls", {}, hitB, nearB, missB));

// puan
const points = h("span.fxs-points.mono", {}, "1.240");
let pts = 1240;
const pointsCard = card("Puan · fx.countTo", "Sayı sayar; artışta onay, azalışta düşman rengi ve yükselen fark fişi.",
  h("div", {}, points),
  h("div.fxs-controls", {}, btn("+35 puan", () => { run("pts", () => fx.countTo(points, pts + 35, { from: pts })); pts += 35; }),
    btn("−20 puan", () => { run("pts", () => fx.countTo(points, pts - 20, { from: pts })); pts -= 20; })));

// alarm
const banner = h("div.fxs-banner", {}, h("span", { "data-fx-ring": "" }), h("div", {}, h("b", {}, "Alarm"), h("br"), h("span.msg", {}, "Kale hattında tehdit: 12 saniye içinde savunma kur.")));
const alarmCard = card("Alarm · fx.alarm", "Tahtayı örtmez: bant kırmızı kenar alır, halka geri sayar, ekran kenarları yanar.", banner,
  h("div.fxs-controls", {}, btn("Alarmı başlat (12 sn)", () => run("alarm", () => fx.alarm(banner, { seconds: 12 }))),
    btn("Savuştur", () => live.alarm?.resolve?.())));

// muhur
const seals = h("div.fxs-seals");
const sealCard = card("Görev mührü · fx.seal", "Mühür iner, kâğıt titrer, toz halkası dağılır.", seals,
  h("div.fxs-controls", {}, btn("Başarılı", () => { seals.replaceChildren(); run("seal", () => fx.seal(seals, { text: "Tamam", kind: "onay" })); }),
    btn("Başarısız", () => { seals.replaceChildren(); run("seal", () => fx.seal(seals, { text: "Düştü", kind: "hasim" })); }),
    btn("Kısmi", () => { seals.replaceChildren(); run("seal", () => fx.seal(seals, { text: "Kısmi", kind: "dikkat" })); })));

// dosya
const dossierEl = h("div.fxs-dossier", {}, h("div.micro", {}, "Dosya · G0059"), h("p", {}, "Bilinen taktikler: merkez baskısı, erken vezir çıkışı."),
  h("p", {}, "Son görülme: üç gün önce, Doğu cephesi."), h("p", {}, "Değerlendirme: orta tehdit."));
const dossierCard = card("Dosya açılışı · fx.dossier", "Şerit akar, kart açılır, satırlar sırayla gelir.", dossierEl,
  h("div.fxs-controls", {}, btn("Dost brifingi", () => run("dos", () => fx.dossier(dossierEl, { kind: "dost" }))),
    btn("Düşman dosyası", () => run("dos", () => fx.dossier(dossierEl, { kind: "hasim" })))));

// bolge (elle cizilmis soyut harita)
const regions = [
  ["M20,30 L90,18 L130,48 L110,96 L40,100 Z", "Kuzey"], ["M130,48 L210,30 L240,80 L190,120 L110,96 Z", "Doğu"],
  ["M40,100 L110,96 L120,160 L60,175 L20,140 Z", "Batı"], ["M110,96 L190,120 L200,170 L120,160 Z", "Güney"],
];
const map = svg("svg", { class: "fxs-map", viewBox: "0 0 260 190", role: "img", "aria-label": "Örnek harekât haritası" },
  ...regions.map(([d, name], i) => svg("path", { class: `reg${i === 3 ? " hasim" : ""}`, d, "data-name": name })));
const territoryCard = card("Bölge · fx.territory", "Sınır çizilir, bölge dolar, dalga yayılır; sonunda kalıcı renk.", map,
  h("div.fxs-controls", {}, btn("Kuzey'i al", () => run("terr", () => fx.territory(map.children[0]))),
    btn("Doğu'yu al", () => run("terr", () => fx.territory(map.children[1]))),
    btn("Güney düştü", () => run("terr", () => fx.territory(map.children[3], { kind: "hasim" }))),
    btn("Haritayı sıfırla", () => [...map.children].forEach((p) => p.classList.remove("fx-held")))));

// dikkat ve geri bildirim
const pingT = h("button.btn", { type: "button" }, "Sıradaki görev");
const okT = h("button.btn", { type: "button" }, "Cevabı gönder");
const attentionCard = card("Dikkat ve geri bildirim · fx.attention, fx.feedback", "Bir halka iki kez yayılır; başarıda kısa parıltı, hatada yatay sarsıntı.",
  h("div.fxs-controls", {}, pingT, okT),
  h("div.fxs-controls", {}, btn("Dikkat çek", () => run("ping", () => fx.attention(pingT, { kind: "dost", sound: true }))),
    btn("Düşman uyarısı", () => run("ping", () => fx.attention(pingT, { kind: "hasim" }))),
    btn("Başarılı", () => run("fb", () => fx.feedback(okT, true))), btn("Başarısız", () => run("fb", () => fx.feedback(okT, false)))));

view.append(section("Efektler", "ui/fx.js: her biri tek fonksiyon, iptal edilebilir, yalnız transform ve opaklık. Azaltılmış harekette aynı bilgi hareketsiz görünür.",
  h("div.fxs-grid", {}, scanCard, revealCard, pointsCard, alarmCard, sealCard, dossierCard, territoryCard, attentionCard)));

// Ses dugmesi kapaliyken de onizleme icin tek tus.
view.append(section("Sesler", "Ses açıkken her efekt kendi kısa sesini çalar; sessiz ayarına uyar.",
  h("div.fxs-controls", {}, ...[["Tarama", () => sound.scan()], ["İsabet", () => sound.reveal("hit")], ["Iska", () => sound.reveal("miss")],
    ["Puan", () => sound.points(5)], ["Alarm", () => sound.alarm()], ["Mühür", () => sound.seal("onay")], ["Bölge", () => sound.territory()],
    ["Dikkat", () => sound.attention()]].map(([label, fn]) => btn(label, fn)))));

// Acilis secici: once onerilen kisa liste, istenirse tum liste ya da arama.
// Secim tek tikla biter; varyant istege bagli bir inceltmedir. Hedefe kilitlenen
// koseler (marka isaretiyle ayni dil) secilen rotayi belirtir.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { translateQuery } from "../core/fold.js";
import { toast } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { lockOn } from "../ui/motion.js";
import { miniBoard } from "../board/extras.js";
import { parseFen } from "../board/board.js";
import { fmtSan } from "./common.js";

// Elle secilmis, ogrenmeye uygun hatlar. Siyahta rakibin ilk hamlesine gore.
const SUGGESTED = {
  white: [
    { tr: "İtalyan Oyunu", family: "Italian Game", eco: "C50", uci: "e2e4 e7e5 g1f3 b8c6 f1c4", level: "kolay",
      idea: "Fil c4'ten f7'ye bakar. Hızlı gelişim, erken rok. Öğrenmesi en kolay açık oyun." },
    { tr: "London Sistemi", family: "Queen's Pawn Game", eco: "D02", uci: "d2d4 d7d5 g1f3 g8f6 c1f4", level: "kolay",
      idea: "Her karşılığa aynı kurulum: fil f4, piyonlar e3 ve c3. Ezber yükü en az olan sistem." },
    { tr: "İskoç Oyunu", family: "Scotch Game", eco: "C44", uci: "e2e4 e7e5 g1f3 b8c6 d2d4", level: "kolay",
      idea: "d4 ile merkezi hemen açar. Az teori, net planlar." },
    { tr: "İspanyol Açılışı", family: "Ruy Lopez", eco: "C60", uci: "e2e4 e7e5 g1f3 b8c6 f1b5", level: "orta",
      idea: "Fil b5'ten c6 atına baskı kurar; e5'i uzun vadede zayıflatır." },
    { tr: "Vezir Gambiti", family: "Queen's Gambit", eco: "D06", uci: "d2d4 d7d5 c2c4", level: "orta",
      idea: "c-piyonunu teklif edip merkezi ister. Sağlam, konumsal oyun." },
    { tr: "İngiliz Açılışı", family: "English Opening", eco: "A10", uci: "c2c4", level: "orta",
      idea: "Kanattan merkeze. Esnek, yavaş kurulum; rakibi kendi bilgisinden çıkarır." },
  ],
  black: [
    { tr: "Caro-Kann Savunması", family: "Caro-Kann Defense", eco: "B12", uci: "e2e4 c7c6 d2d4 d7d5", level: "kolay", vs: "1.e4",
      idea: "c6 ve d5 ile sağlam merkez; beyaz kareli fil zincirin dışında kalır." },
    { tr: "İskandinav Savunması", family: "Scandinavian Defense", eco: "B01", uci: "e2e4 d7d5", level: "kolay", vs: "1.e4",
      idea: "1…d5 ile merkezi hemen sorgular. Az teori, net yapılar." },
    { tr: "Vezir Gambiti Reddi", family: "Queen's Gambit Declined", eco: "D30", uci: "d2d4 d7d5 c2c4 e7e6", level: "kolay", vs: "1.d4",
      idea: "1.d4'e karşı klasik sağlam kurulum: d5'i e6 ile korur." },
    { tr: "Fransız Savunması", family: "French Defense", eco: "C00", uci: "e2e4 e7e6 d2d4 d7d5", level: "orta", vs: "1.e4",
      idea: "e6–d5 piyon zinciri. Önce sağlamlık, sonra c5 ile karşı vuruş." },
    { tr: "Sicilya Savunması", family: "Sicilian Defense", eco: "B20", uci: "e2e4 c7c5", level: "keskin", vs: "1.e4",
      idea: "1.e4'e en keskin yanıt. Asimetrik yapı, kazanmak için karşı saldırı." },
    { tr: "Şah Hint Savunması", family: "King's Indian Defense", eco: "E61", uci: "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7", level: "keskin", vs: "1.d4",
      idea: "Merkezi önce bırakır, sonra şah kanadında saldırır." },
  ],
};

const LEVEL = { kolay: "Başlangıç dostu", orta: "Orta", keskin: "Keskin" };

// Varyant adlari: ozel adlar korunur, genel sozcukler Turkcelesir.
const VAR_WORDS = [
  [/^Modern Variations$/, "Modern varyantlar"], [/^Main Line$/, "Ana hat"], [/^Open$/, "Açık"], [/^Closed$/, "Kapalı"],
  [/^Exchange Variation$/, "Değişim varyantı"], [/^Advance Variation$/, "İlerleme varyantı"],
  [/^Classical Variation$/, "Klasik varyant"], [/^Normal Variation$/, "Normal varyant"],
  [/ Gambit Accepted$/, " gambiti (kabul)"], [/ Gambit Declined$/, " gambiti (ret)"], [/ Gambit$/, " gambiti"],
  [/ Variation$/, " varyantı"], [/ Defense$/, " savunması"], [/ Attack$/, " saldırısı"], [/ System$/, " sistemi"], [/ Line$/, " hattı"],
];
const VAR_NAMES = { "Two Knights": "İki At", "Four Knights": "Dört At", "Three Knights": "Üç At", Hungarian: "Macar",
  Russian: "Rus", English: "İngiliz", French: "Fransız", Dutch: "Hollanda", Scotch: "İskoç", Italian: "İtalyan",
  Spanish: "İspanyol", Old: "Eski", Indian: "Hint", "King's": "Şah", "Queen's": "Vezir", Accelerated: "Hızlandırılmış" };
export function trVariation(text) {
  let out = String(text || "").split(",")[0].trim();
  for (const [re, rep] of VAR_WORDS) out = out.replace(re, rep);
  for (const [en, tr] of Object.entries(VAR_NAMES)) out = out.replace(new RegExp(`\\b${en}\\b`, "g"), tr);
  return out;
}

const startsWith = (uci, base) => base.every((m, i) => uci[i] === m);
const sideOf = (uci) => (uci.length % 2 === 1 ? "white" : "black");

export function createOpeningPicker({ side, onSide, onChange }) {
  const root = h("div.op-picker");
  const st = { side: side === "black" ? "black" : "white", goal: null, query: "", results: null, all: false };
  let catalog = null;
  let repertoires = [];
  let timer = null;
  api.get("/api/repertoire/catalog").then((r) => { catalog = r.families || []; render(); }).catch(() => {});
  api.get("/api/repertoire").then((r) => { repertoires = r.repertoires || []; render(); }).catch(() => {});

  function choose(goal, { quiet = false } = {}) {
    st.goal = goal;
    if (goal && goal.side !== st.side) { st.side = goal.side; onSide?.(goal.side); }
    if (!quiet) sound.tick();
    onChange?.(goal);
    render({ lock: !!goal });
  }

  function fromSuggested(s) {
    const uci = s.uci.split(" ");
    return { uci, base: uci, family: s.family, eco: s.eco, side: st.side, name: s.tr, line: sanLine(uci) };
  }

  function fromBook(item) {
    const family = String(item.name || "").split(":")[0];
    const variation = String(item.name || "").split(":")[1];
    const tr = trName(family) + (variation ? ` · ${trVariation(variation)}` : "");
    return { uci: item.uci, base: item.uci, family, eco: item.eco || "", side: item.side || sideOf(item.uci), name: tr,
      line: item.line || sanLine(item.uci) };
  }

  // ------------------------------------------------------------ secim yapilmis: hedef paneli
  function goalPanel(lock) {
    const g = st.goal;
    const fam = catalog?.find((f) => f.family === g.family);
    const vars = (fam?.variations || []).filter((v) => v.uci.length > g.base.length && startsWith(v.uci, g.base)).slice(0, 6);
    const isBase = g.uci.length === g.base.length;
    const pickVar = (v) => {
      const uci = v ? v.uci : g.base;
      const baseName = g.name.split(" · ")[0];
      st.goal = { ...g, uci, eco: v ? v.eco : g.baseEco || g.eco, baseEco: g.baseEco || g.eco,
        name: v ? `${baseName} · ${trVariation(v.variation)}` : baseName, line: sanLine(uci) };
      sound.tick();
      onChange?.(st.goal);
      render({ swap: true });
    };
    const panel = h("div.op-goal", {},
      h("div.op-goal-board", {}, miniBoard(fenAfter(g.uci), { size: 132, orientation: g.side })),
      h("div.op-goal-body", {},
        h("div.micro", {}, `Rota${g.eco ? ` · ${g.eco}` : ""} · ${g.side === "white" ? "beyazla" : "siyahla"}`),
        h("b.op-goal-name", {}, g.name),
        h("div.route", {}, g.line),
        vars.length ? h("div.op-vars", {},
          h("div.small.faint", {}, "Varyant (isteğe bağlı)"),
          h("div.chips", {},
            h("button.chip", { "aria-pressed": String(isBase), onclick: () => pickVar(null) }, "Ana hat"),
            vars.map((v) => h("button.chip", { "aria-pressed": String(g.uci.join() === v.uci.join()), title: v.name,
              onclick: () => pickVar(v) }, trVariation(v.variation))))) : null,
        h("p.small.faint.op-goal-note", {}, "Motor bu hattı oynar, sen kendi hamlelerini bulursun. Hat bitince oyun serbest devam eder."),
        h("button.btn.sm.ghost", { onclick: () => choose(null) }, icon("back", "sm"), "Başka açılış seç")));
    if (lock) lockOn(panel);
    return panel;
  }

  // ------------------------------------------------------------ secici
  function picker() {
    const sideSeg = h("div.seg.op-side", { role: "group", "aria-label": "Hangi renkle" },
      [["white", "Beyazla"], ["black", "Siyahla"]].map(([key, text]) => h("button", { "aria-pressed": String(st.side === key),
        onclick: () => { if (st.side === key) return; st.side = key; onSide?.(key); sound.tick(); render(); } }, text)));
    const input = h("input", { type: "search", value: st.query, placeholder: "Açılış ara: Najdorf, London, İtalyan…", "aria-label": "Açılış ara" });
    input.addEventListener("input", () => {
      st.query = input.value;
      clearTimeout(timer);
      const q = st.query.trim();
      if (!q) { st.results = null; renderBody(); return; }
      timer = setTimeout(async () => {
        try {
          const { results } = await api.get(`/api/repertoire/search${qs({ q: translateQuery(q), limit: 10 })}`, { key: "op-search" });
          st.results = results || [];
          renderBody();
        } catch (e) { if (e.name !== "AbortError") toast(e.message, "error"); }
      }, 160);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); body.querySelector("button")?.focus(); }
    });
    const body = h("div.op-body");
    function renderBody() {
      if (st.query.trim()) {
        const list = st.results;
        body.replaceChildren(list === null ? h("div.busy-line") : list.length
          ? h("div.op-list", { role: "listbox" }, list.map((r) => {
            const g = fromBook(r);
            return h("button.op-row", { role: "option", onclick: () => choose(g) },
              h("span.eco", {}, g.eco), h("span.op-row-name", {}, g.name), h("span.line", {}, g.line));
          }))
          : h("p.small.faint", {}, "Eşleşen açılış yok. Başka bir ad ya da hamle dene (ör. “e4 c5”)."));
        return;
      }
      const mine = repertoires.filter((r) => r.color === st.side);
      const cards = SUGGESTED[st.side].map((s, i) => {
        const uci = s.uci.split(" ");
        return h("button.op-card", { style: { "--i": i }, onclick: () => choose(fromSuggested(s)) },
          miniBoard(fenAfter(uci), { size: 92, orientation: st.side }),
          h("span.op-card-body", {},
            h("span.op-card-head", {}, h("b", {}, s.tr), h(`span.op-level.${s.level}`, {}, LEVEL[s.level])),
            h("span.op-card-idea", {}, s.idea),
            h("span.op-card-meta", {}, `${s.vs ? `${s.vs}'e karşı · ` : ""}${s.eco} · ${sanLine(uci)}`)));
      });
      const fams = (catalog || []).filter((f) => sideOf(f.root.uci) === st.side)
        .sort((a, b) => b.count - a.count);
      const all = h("details.op-all", { open: st.all, ontoggle: (e) => { st.all = e.currentTarget.open; } },
        h("summary", {}, `Tüm açılışlar · ${catalog ? fams.length : "…"}`),
        h("div.op-list", {}, fams.map((f) => h("button.op-row", {
          onclick: () => choose(fromBook({ name: f.family, uci: f.root.uci, eco: f.eco })) },
        h("span.eco", {}, f.eco), h("span.op-row-name", {}, trName(f.family)), h("span.line", {}, `${f.count} hat · ${sanLine(f.root.uci)}`)))));
      body.replaceChildren(
        mine.length ? h("div.op-mine", {}, h("div.micro", {}, "Repertuarından"),
          h("div.chips", {}, mine.slice(0, 6).map((r) => h("button.chip", { onclick: () => fromRepertoire(r) }, icon("repertuar", "sm"), r.name)))) : null,
        h("div.micro", {}, st.side === "white" ? "Önerilen · beyazla" : "Önerilen · siyahla (rakibin ilk hamlesine göre)"),
        h("div.op-cards", {}, cards),
        all);
    }
    renderBody();
    return h("div.op-pick", {}, h("div.op-toolbar", {}, sideSeg, h("div.op-search", {}, icon("search", "sm"), input)), body);
  }

  async function fromRepertoire(r) {
    try {
      const { lines } = await api.get(`/api/repertoire/${r.id}/lines`);
      const longest = (lines || []).reduce((a, b) => (b.plies.length > (a?.plies.length || 0) ? b : a), null);
      if (!longest) { toast("Bu repertuarda hat yok.", "info"); return; }
      const uci = longest.plies.map((p) => p.uci);
      choose({ uci, base: uci, family: "", eco: "", side: r.color, name: r.name, line: sanLine(uci) });
    } catch (e) { toast(e.message, "error"); }
  }

  function render({ lock = false, swap = false } = {}) {
    const next = st.goal ? goalPanel(lock) : picker();
    if (swap) next.classList.add("swap");
    root.replaceChildren(next);
  }

  render();
  return {
    el: root,
    setSide(next) { const s = next === "black" ? "black" : "white"; if (s === st.side || st.goal) return; st.side = s; render(); },
    setGoal(goal) { st.goal = goal ? { base: goal.uci, ...goal } : null; render(); },
  };
}

const TR_NAMES = {
  "Sicilian Defense": "Sicilya Savunması", "French Defense": "Fransız Savunması", "Caro-Kann Defense": "Caro-Kann Savunması",
  "Italian Game": "İtalyan Oyunu", "Ruy Lopez": "İspanyol Açılışı (Ruy Lopez)", "Queen's Gambit Declined": "Vezir Gambiti (kabul edilmemiş)",
  "Queen's Gambit Accepted": "Vezir Gambiti (kabul)", "Slav Defense": "Slav Savunması", "Semi-Slav Defense": "Yarı Slav Savunması",
  "King's Indian Defense": "Şah Hint Savunması", "Nimzo-Indian Defense": "Nimzo-Hint Savunması", "Queen's Indian Defense": "Vezir Hint Savunması",
  "English Opening": "İngiliz Açılışı", "Scandinavian Defense": "İskandinav Savunması", "Pirc Defense": "Pirc Savunması",
  "Alekhine Defense": "Aljehin Savunması", "Dutch Defense": "Hollanda Savunması", "Grünfeld Defense": "Grünfeld Savunması",
  "Catalan Opening": "Katalan Açılışı", "Scotch Game": "İskoç Oyunu", "Petrov's Defense": "Petrov (Rus) Savunması",
  "Vienna Game": "Viyana Oyunu", "King's Gambit Accepted": "Şah Gambiti (kabul)", "King's Gambit Declined": "Şah Gambiti (reddedilmiş)",
  "Benoni Defense": "Benoni Savunması", "Modern Defense": "Modern Savunma", "Zukertort Opening": "Zukertort (Réti) Açılışı",
  "Bird Opening": "Bird Açılışı", "Four Knights Game": "Dört At Oyunu", "Philidor Defense": "Philidor Savunması",
  "Queen's Pawn Game": "Vezir Piyonu Oyunu", "Indian Defense": "Hint Savunması", "Bishop's Opening": "Fil Açılışı",
  "Three Knights Opening": "Üç At Açılışı", "Center Game": "Merkez Oyunu", "Danish Gambit": "Danimarka Gambiti",
  "Englund Gambit": "Englund Gambiti", "Budapest Defense": "Budapeşte Savunması", "Old Indian Defense": "Eski Hint Savunması",
  "Bogo-Indian Defense": "Bogo-Hint Savunması", "Tarrasch Defense": "Tarrasch Savunması", "Owen Defense": "Owen Savunması",
  "Nimzowitsch Defense": "Nimzowitsch Savunması", "Polish Opening": "Polonya Açılışı", "Van Geet Opening": "Van Geet Açılışı",
  "Elephant Gambit": "Fil Gambiti", "Latvian Gambit": "Letonya Gambiti", "Rat Defense": "Rat Savunması",
  "Blackmar-Diemer Gambit": "Blackmar-Diemer Gambiti", "Trompowsky Attack": "Trompowsky Saldırısı", "Richter-Veresov Attack": "Richter-Veresov Saldırısı",
};

export function trName(family) {
  return TR_NAMES[family] || family;
}

export function sanLine(uci) {
  // Katalog satiri icin SAN yerine okunakli uci ciftleri yeterli olmaz; kisa notasyon uretilir.
  const map = parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  const out = [];
  uci.forEach((m, i) => {
    const from = m.slice(0, 2), to = m.slice(2, 4);
    const p = map[from];
    if (!p) return;
    const capture = !!map[to] || (p.toLowerCase() === "p" && from[0] !== to[0]);
    let text;
    if (p.toLowerCase() === "k" && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) text = to[0] === "g" ? "O-O" : "O-O-O";
    else if (p.toLowerCase() === "p") text = capture ? `${from[0]}x${to}` : to;
    else text = `${p.toUpperCase()}${capture ? "x" : ""}${to}`;
    if (i % 2 === 0) out.push(`${i / 2 + 1}.${fmtSan(text)}`); else out.push(fmtSan(text));
    // tahtayi ilerlet (rok ve gecerken alma dahil)
    if (p.toLowerCase() === "p" && from[0] !== to[0] && !map[to]) delete map[`${to[0]}${from[1]}`];
    if (text.startsWith("O-O")) {
      const r = from[1];
      const ks = to[0] === "g";
      map[`${ks ? "f" : "d"}${r}`] = map[`${ks ? "h" : "a"}${r}`];
      delete map[`${ks ? "h" : "a"}${r}`];
    }
    delete map[from];
    map[to] = m.length > 4 ? (p === "P" ? m[4].toUpperCase() : m[4]) : p;
  });
  return out.join(" ");
}

export function fenAfter(uci) {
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


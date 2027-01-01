// Ogren: siber istihbarati sifirdan, tek bir hikayeyle ogretir (Poyraz Dosyasi, kurgu).
//
//   #/ogren                 kaldigin yer, bes perde, karakterin
//   #/ogren/akis            kart akisi: 15-20 saniyelik bilgi, kucuk bir soru, siradaki. Beser kartlik turlar.
//   #/ogren/akis?sahne=x    yalniz o sahne   ·   ?mod=tekrar  yalniz zamani gelen tekrarlar
//   #/ogren/dosya           dosya masasi: uzun incelemeler (learnLabs.js)
//   #/ogren/tahta/<sahne>   atlanan tahta gorevi
//   #/ogren/olcum           olcum ve basamak (learnMeasure.js)
//   #/ogren/aletler         "hangi is, hangi alet?" dolabi
//   #/ogren/teknikler       ATT&CK gezgini
//   #/ogren/defter          ogrendiklerin
// Veri ve notlama: web/routes/learn.py, training/academy.py.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { navigate, href } from "../core/router.js";
import { score } from "../core/fold.js";
import { scene } from "../ui/scenes.js";
import { storyHero } from "./storyHero.js";
import { sound } from "../ui/sound.js";
import { toast, confirm } from "../ui/overlays.js";
import { keyScope, sheet, emptyState, skeleton } from "./common.js";
import { askWidget } from "./learnAsk.js";
import { ttpChip } from "./ttp.js";
import { drillCard } from "./learnDrill.js";
import { labList, labDesk, labState } from "./learnLabs.js";
import { measurePage, testPage, rankSheet, testOffer } from "./learnMeasure.js";
import { rivalLine } from "./learnField.js";

const LENS = {
  temel: ["Temel", "temel"], kirmizi: ["Saldırgan gözü", "kirmizi"], mavi: ["Savunma", "mavi"],
  istihbarat: ["İstihbarat", "istihbarat"], alet: ["Alet", "alet"],
};
const HAT = { siyah: "Siyah şapka", gri: "Gri şapka", beyaz: "Beyaz şapka" };
const SIDE = { saldiri: "Saldırı", savunma: "Savunma", osint: "Açık kaynak", ikisi: "İki taraf da" };
const ROUND = 5;
const TABS = [["", "Hikâye"], ["dosya", "Dosya masası"], ["aletler", "Kütüphane"], ["olcum", "Ölçüm"]];
const LIBRARY = [["aletler", "Alet dolabı"], ["teknikler", "Teknikler"], ["defter", "Defterin"]];

let el = null;
let keys = null;
let drop = null;   // acik tahta gorevinin temizligi
let life = 0;      // her cizimde artar: gec gelen cevap yeni ekrana yazmaz

export async function mount(root, args, query) {
  el = root;
  await render(args, query);
}

export async function update(args, query) {
  await render(args, query);
}

export function unmount() {
  life++;
  drop?.();
  drop = null;
  keys?.dispose();
  keys = null;
}

async function render(args, query) {
  const mine = ++life;
  drop?.();
  drop = null;
  keys?.dispose();
  keys = keyScope("ogren");
  const page = args[0] || "";
  const body = h("div");
  // Is basindayken (akis, masa, olcum) baslik ve sekmeler cekilir.
  const busy = page === "akis" || (args[1] && ["dosya", "olcum", "tahta"].includes(page));
  el.replaceChildren(...(busy ? [body] : [header(page), body]));
  if (page === "akis") return flow(body, query, mine);
  body.append(skeleton(5));
  const tools = { alive: () => mine === life, keys };
  const draw = busy ? page === "tahta" ? () => soloDrill(body, args[1], tools) : (page === "dosya" ? () => labDesk(body, args[1], tools) : () => testPage(body, tools))
    : { "": hub, dosya: labList, olcum: measurePage, aletler: cabinet, teknikler: techniques, defter: notes }[page] || hub;
  try {
    await draw(body, query, () => mine === life);
  } catch (error) {
    if (mine === life) body.replaceChildren(emptyState("Yüklenemedi", error.message, [
      h("button.btn.primary", { onclick: () => render(args, query) }, "Yeniden dene")]));
  }
}

function header(page) {
  const inLibrary = LIBRARY.some(([key]) => key === page);
  const tabs = (list, cls, label, on) => h(`nav.${cls}`, { "aria-label": label }, list.map(([key, name]) =>
    h("a.la-tab", { href: href("ogren", key ? [key] : []), "aria-current": on(key) ? "page" : null }, name)));
  return h("header.view-head.la-head", {}, h("h1.view-title", {}, "Öğren"),
    tabs(TABS, "la-tabs", "Öğren bölümleri", (key) => key === page || (key === "aletler" && inLibrary)),
    inLibrary ? tabs(LIBRARY, "la-shelf", "Kütüphane", (key) => key === page) : null);
}

const techniqueChips = (list) => (list?.length
  ? h("div.row.la-ttps", {}, list.map((t) => ttpChip({ id: t.id, name: t.name, summary_tr: t.summary_tr, url: t.url }))) : null);
const sourceLine = (list) => (list?.length ? h("p.la-src", {}, "Kaynak: ", list.flatMap((s, i) => [i ? ", " : null,
  h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.name)])) : null);

// ---------------------------------------------------------------- giris

async function hub(body, query, alive) {
  const d = await api.get("/api/learn");
  if (!alive()) return;
  body.replaceChildren(storyHero(d, keys), testOffer(d.test) || "",
    h("div.la-grid", {}, h("div.la-acts", {}, d.acts.map((act, i) => actSection(act, i, d))),
      h("div", {}, d.ending ? endingSheet(d.ending) : null, rankSheet(d.rank), characterSheet(d))));
}

/** Perde: kapaliyken tek satir, acikken sahneleri. Yalnizca icinde bulundugun perde acik gelir. */
/** Atlanan tahta gorevi sonradan tek basina cozulur: basamak icin gerekir. */
async function soloDrill(body, key, { alive, keys: scope }) {
  const data = await api.get(`/api/learn/drills/${encodeURIComponent(key)}`);
  if (!alive()) return;
  const leave = () => navigate("ogren");
  const card = drillCard(data, { label: "Öğren'e dön", done: (label) => h("button.btn.primary.lg.la-next", { type: "button", onclick: leave }, label) });
  drop = card.dispose;
  scope.key("escape", leave, "Öğren'e dön");
  body.replaceChildren(h("div.la-flow.is-wide", {}, h("div.la-bar-top", {}, h("button.icon-btn", { "aria-label": "Öğren'e dön", title: "Çık (Esc)", onclick: leave }, icon("close"))), card.el));
}

function actSection(act, index, d) {
  const list = d.chapters.filter((c) => c.act === act.key);
  const learned = list.reduce((n, c) => n + c.learned, 0);
  const total = list.reduce((n, c) => n + c.total, 0);
  const here = list.some((c) => c.key === d.current);
  const done = list.every((c) => c.learned === c.total && c.hat);
  return h(`details.la-act${here ? ".is-now" : ""}`, { open: here },
    h("summary", {}, h("span.la-no", {}, done ? icon("check", "sm") : String(index + 1)),
      h("span.la-ch-t", {}, h("b", {}, act.title), h("span.small.faint", {}, act.text)),
      h("span.la-count", { title: "Öğrenilen kart" }, `${learned}/${total}`)),
    h("ol.la-chapters", {}, list.map((c) => h("li", {},
      h("a.la-chapter", { href: href("ogren", ["akis"], { sahne: c.key }), class: c.key === d.current ? "is-now" : "" },
        h("span.la-ch-t", {}, h("b", {}, c.title), h("span.small.faint", {}, c.goal)),
        c.hat ? h(`span.la-hat.h-${c.hat}`, { title: `Kararın: ${HAT[c.hat]}` }, HAT[c.hat].split(" ")[0]) : null,
        h("span.la-count", {}, `${c.learned}/${c.total}`)),
      c.hat && !c.drill ? h("a.la-lab", { href: href("ogren", ["tahta", c.key]) }, icon("oyna", "sm"), h("span", {}, h("b", {}, "Tahtada dene")),
        h("span.la-count", {}, "çözülmedi")) : null,
      c.lab ? h("a.la-lab", { href: href("ogren", ["dosya", c.lab.key]) }, icon("dosya", "sm"), h("span", {}, h("b", {}, "Dosya: "), c.lab.title),
        h("span.la-count", {}, labState({ ...c.lab, at: 0 }))) : null))));
}

function when(ts) {
  const min = Math.max(1, Math.round((ts * 1000 - Date.now()) / 60000));
  return min < 60 ? `${min} dk sonra` : min < 1440 ? `${Math.round(min / 60)} saat sonra` : `${Math.round(min / 1440)} gün sonra`;
}

function meter(label, value, max, text, cls = "") {
  return h("div.la-meter", {}, h("span", {}, label), h("b", {}, text ?? String(value)),
    h(`span.la-track${cls}`, { "aria-hidden": "true" }, h("i", { style: { width: `${Math.min(100, (value / max) * 100)}%` } })));
}

const money = (n) => `${n} bin ₺`;

function characterSheet(d) {
  const c = d.character;
  const k = c.knowledge;
  return sheet("Karakterin", [
    h("p.la-hat-line", {}, c.hat ? h(`b.la-hat.h-${c.hat}`, {}, HAT[c.hat]) : h("b", {}, "Henüz renksiz"),
      h("span.small.faint", {}, c.hat ? "Sahne sonlarındaki kararların belirler." : "İlk sahnenin sonunda ilk kararını vereceksin.")),
    c.hat ? [meter("İtibar", c.itibar, 100), c.para ? meter("Kirli para", Math.min(c.para, 400), 400, money(c.para), ".t-para") : null,
      c.iz ? meter("Bıraktığın iz", c.iz, 100, null, ".t-iz") : null] : null,
    d.started ? h("p.small.faint.la-progress", {}, `${d.learned} / ${d.total} kart öğrendin, ${d.strong} tanesi oturdu.`,
      !d.due && d.next_due_at ? ` Sıradaki tekrar ${when(d.next_due_at)}.` : "") : null,
    d.started ? h("details.la-tool", {}, h("summary", {}, "Neyi ne kadar biliyorsun?"),
      ["kirmizi", "mavi", "istihbarat", "temel"].map((lens) => meter(LENS[lens][0], k[lens].learned, k[lens].total, `${k[lens].learned}/${k[lens].total}`, `.t-${lens}`)),
      h("p.small.faint", {}, "İyi bir beyaz şapka, siyahın yöntemini de bilir.")) : null,
  ]);
}

function endingSheet(ending) {
  return sheet("Senin sonun", [
    h("h3.la-end-title", {}, ending.title), h("p.prose", {}, ending.text),
    h("button.btn.sm", { onclick: async () => {
      if (!await confirm("Hikâyeyi yeniden oyna", "Kararların silinir, öğrendiğin kartlar kalır. Bu kez başka bir şapka deneyebilirsin.", { ok: "Yeniden oyna" })) return;
      try { await api.post("/api/learn/restart"); navigate("ogren"); } catch (error) { toast(error.message, "error"); }
    } }, "Başka bir şapkayla oyna")]);
}

// ---------------------------------------------------------------- akis

function flow(body, query, mine) {
  const alive = () => mine === life;
  const mode = query.mod === "tekrar" ? "tekrar" : "akis";
  const chapter = query.sahne || null;
  const round = { done: 0, right: 0, total: 0 };
  const dots = h("div.la-dots", { role: "img" });
  const stage = h("div.la-stage", { "aria-live": "polite" });
  body.replaceChildren(h("div.la-flow", {},
    h("div.la-bar-top", {}, h("button.icon-btn", { "aria-label": "Akıştan çık", title: "Çık (Esc)", onclick: () => navigate("ogren") }, icon("close")), dots), stage));
  keys.key("escape", () => navigate("ogren"), "Akıştan çık");
  let proceed = null;
  let active = null;
  keys.key("enter", () => proceed?.click(), "Devam");
  for (let n = 1; n <= 6; n++) keys.key(String(n), () => active?.key(n), n === 1 ? "Seçenek seç (1-6)" : "");

  const drawDots = () => {
    dots.replaceChildren(...Array.from({ length: ROUND }, (_, i) => h(`i${i < round.done ? ".on" : ""}`)));
    dots.setAttribute("aria-label", `Bu turda ${round.done} / ${ROUND} kart`);
  };
  const put = (...nodes) => {
    drop?.();
    drop = null;
    stage.parentElement.classList.remove("is-wide");
    stage.replaceChildren(h("div.la-card", {}, nodes));
    document.getElementById("main")?.scrollTo?.({ top: 0, behavior: "instant" });
  };
  const button = (label, fn) => {
    const b = h("button.btn.primary.lg.la-next", { type: "button", onclick: () => { if (b.disabled) return; b.disabled = true; fn(); } }, label, h("span.kbd", {}, "⏎"));
    proceed = b;
    return b;
  };
  const fail = (error, again) => {
    if (!alive()) return;
    put(h("p.prose", {}, error.message), button("Yeniden dene", again));
  };

  async function next() {
    proceed = null;
    active = null;
    if (round.done >= ROUND) return pauseCard();
    drawDots();
    let item;
    try {
      item = await api.get(`/api/learn/next${qs({ mode, chapter })}`);
    } catch (error) { return fail(error, next); }
    if (!alive()) return;
    if (item.kind === "drill") return drill(item);
    if (item.kind === "decision") return decision(item);
    if (item.kind === "chapter-done" || item.kind === "rest") return rest(item);
    if (item.opening) return opening(item);
    card(item);
  }

  function opening(item) {
    const c = item.chapter;
    put(scene(c.key), h("p.la-when", {}, c.when), h("h1.la-title", {}, c.title), h("p.la-text", {}, item.opening),
      button("Başla", () => card(item)));
  }

  function card(item) {
    const c = item.card;
    const [label, cls] = LENS[c.lens];
    const shownAt = performance.now();
    const result = h("div.la-result");
    const ask = askWidget(c.ask, { onSubmit: async (answer) => {
      try {
        const r = await api.post("/api/learn/answer", { card: c.id, answer, ms: Math.round(performance.now() - shownAt) });
        if (!alive()) return;
        active = null;
        ask.show(r);
        outcome(r);
      } catch (error) {
        if (!alive()) return;
        ask.unlock();
        toast(error.message, "error");
      }
    } });
    active = ask;
    proceed = null;
    function outcome(r) {
      round.done++;
      round.total++;
      if (r.correct) round.right++;
      drawDots();
      if (r.correct) sound.correct(); else sound.wrong();
      const review = item.kind === "review";
      result.replaceChildren(...[
        h(`p.la-verdict.${r.correct ? "ok" : "no"}`, { role: "status" }, h("b", {}, r.correct ? "Doğru. " : "Henüz değil. "), r.why),
        r.notes?.length ? h("ul.la-notes", {}, r.notes.map((t) => h("li", {}, t))) : null,
        review && r.text ? h("p.la-text.la-recall", {}, r.text) : null,
        r.tool ? toolFacts(r.tool) : null,
        (c.tools || []).map((t) => h("details.la-tool", {}, h("summary", {}, icon("ogren", "sm"), `${t.name}: neden bu alet?`), toolFacts(t))),
        techniqueChips(c.techniques), sourceLine(r.sources),
        h("div.la-foot", {}, h("span.small.faint", {}, r.practice ? "Alıştırma: takvimin değişmedi." : `Yeniden soracağım: ${r.next_in}.`),
          button("Devam", next))].flat().filter(Boolean));
      result.scrollIntoView({ block: "nearest" });
      proceed?.focus({ preventScroll: true });
    }
    put(h("div.la-card-head", {}, h(`span.la-lens.l-${cls}`, {}, label),
      h("span.small.faint", {}, item.kind === "review" ? "Hatırlıyor musun?" : c.chapter?.title)),
    h("h1.la-title", {}, c.title), c.text ? h("p.la-text", {}, c.text) : null, ask.el, result);
  }

  /** Kartlar bitti: ayni dusunce bir de tahtada. Cozulse de atlansa da hikaye surer. */
  function drill(item) {
    put();
    stage.parentElement.classList.add("is-wide");
    const card_ = drillCard(item.drill, { done: (label) => button(label, next) });
    drop = card_.dispose;
    stage.replaceChildren(h("div.la-card", {}, card_.el));
  }

  function decision(item) {
    const d = item.decision;
    // Siyah-gri-beyaz sirasi ele vermesin: sahneye gore degismeyen bir karisim.
    const shift = item.chapter.key.length % 3;
    const options = d.options.map((_, i) => d.options[(i + shift) % 3]);
    const buttons = options.map((o, i) => h("button.la-opt.la-deed", { type: "button", onclick: () => choose(o, buttons) },
      h("span.la-key", { "aria-hidden": "true" }, i + 1), h("span", {}, o.t)));
    active = { key: (n) => buttons[n - 1]?.click() };
    put(scene(item.chapter.key), h("p.la-when", {}, "Karar anı"), h("h1.la-title", {}, d.q),
      h("p.la-help", {}, "Doğru cevap yok, sonuç var. Karakterin buradan çıkar."), h("div.la-opts", {}, buttons));

    async function choose(option, all) {
      all.forEach((b) => { b.disabled = true; });
      try {
        const r = await api.post("/api/learn/decide", { chapter: item.chapter.key, hat: option.hat });
        if (!alive()) return;
        active = null;
        consequence(item, r);
      } catch (error) {
        if (!alive()) return;
        all.forEach((b) => { b.disabled = false; });
        toast(error.message, "error");
      }
    }
  }

  function consequence(item, r) {
    const o = r.chosen;
    const after = r.character;
    const delta = (key, label, fmt = String) => {
      const d = after[key] - r.before[key];
      return d ? h(`span.la-delta${(key === "itibar") === (d > 0) ? ".up" : ".down"}`, {}, `${label} ${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}`) : null;
    };
    if (r.reward) document.dispatchEvent(new CustomEvent("balance:changed", { detail: r.reward.balance }));
    const end = r.ending;
    put(h("p.la-when", {}, "Senin kararın: ", h(`b.la-hat.h-${o.hat}`, {}, HAT[o.hat])),
      h("h1.la-title", {}, o.t), h("p.la-text", {}, o.out),
      h("div.row", {}, delta("itibar", "İtibar"), delta("para", "Para", (n) => `${n} bin ₺`), delta("iz", "İz"),
        r.reward ? h("span.la-delta.up", {}, `Sefer puanı +${r.reward.delta}`) : null),
      h("div.la-eyes", {},
        h("div", {}, h("b", {}, "Saldırgan gözüyle"), h("p", {}, o.attacker)),
        h("div", {}, h("b", {}, "Savunmacı gözüyle"), h("p", {}, o.defence))),
      o.technique ? techniqueChips([o.technique]) : null,
      h("details.la-tool", {}, h("summary", {}, "Ötekini seçseydin ne olurdu?"),
        r.others.map((x) => h("p.small", {}, h(`b.la-hat.h-${x.hat}`, {}, HAT[x.hat]), ` ${x.t} `, h("span.faint", {}, x.out)))),
      end ? h("div.la-ending", {}, scene(end.hat === "siyah" ? "sorusturma" : "rapor"), h("p.la-when", {}, "Hikâyenin sonu"),
        h("h2.la-title", {}, end.title), h("p.la-text", {}, end.text)) : null,
      practice(r.practice),
      button(end ? "Dosyayı kapat" : r.inquiry ? "Kapı çalıyor" : "Sıradaki sahne", () => {
        if (end || chapter) navigate("ogren"); else next();
      }));
    sound.stamp();
  }

  /** Sahneden hemen sonra uygulama: varsa dosya masasi, yanina ayni teknikleri kullanan gercek rakip. */
  function practice(p) {
    if (!p || (!p.lab && !p.rival)) return null;
    return h("section.la-practice", { "aria-label": "Şimdi uygula" }, h("h2", {}, "Şimdi uygula"),
      p.lab ? h("a.la-lab", { href: href("ogren", ["dosya", p.lab.key]) }, icon("dosya", "sm"), h("span", {}, h("b", {}, "Dosya: "), p.lab.title),
        h("span.la-count", {}, `${p.lab.lines} satır kayıt · ${p.lab.minutes} dk`)) : null,
      rivalLine(p.rival));
  }

  function pauseCard() {
    const r = { ...round };
    Object.assign(round, { done: 0, right: 0 });
    put(h("p.la-when", {}, "Kısa mola"), h("h1.la-title", {}, `${ROUND} karttan ${r.right} doğru`),
      h("p.la-text", {}, r.right === ROUND ? "Temiz geçtin. Bunları birkaç gün sonra yeniden soracağım." : "Yanlışlar on dakika sonra geri gelir. Unutmak, öğrenmenin parçasıdır."),
      h("div.row", {}, button("Bir tur daha", next), h("button.btn.lg", { onclick: () => navigate("ogren") }, "Bugünlük yeter")));
  }

  function rest(item) {
    const done = item.kind === "chapter-done";
    put(scene(done ? item.chapter.key : "sinyal"), h("h1.la-title", {}, done ? `${item.chapter.title} tamam` : "Şimdilik bu kadar"),
      h("p.la-text", {}, done ? "Bu sahnenin kartlarını gördün, kararını verdin. Tekrarlar akışa karışarak gelecek."
        : mode === "tekrar" ? "Zamanı gelen tekrar kalmadı. Yeni kart öğrenebilir ya da tahtada uygulayabilirsin."
          : "Bütün hikâyeyi tamamladın. Tekrarların zamanı gelince burada olacak."),
      h("div.row", {}, done || mode === "tekrar" ? button("Hikâyeye devam", () => navigate("ogren", ["akis"])) : button("Vaka çöz", () => navigate("vaka")),
        h("button.btn.lg", { onclick: () => navigate("ogren") }, "Öğren'e dön")));
  }

  return next();
}

function toolFacts(t) {
  return h("dl.la-facts", {},
    h("dt", {}, "Ne yapar"), h("dd", {}, h("b", {}, t.name), `: ${t.what}`),
    h("dt", {}, "Neden bu"), h("dd", {}, t.why),
    h("dt", {}, "Bıraktığı iz"), h("dd", {}, t.trace),
    t.technique ? [h("dt", {}, "ATT&CK"), h("dd", {}, ttpChip({ id: t.technique.id, name: t.technique.name }))] : null,
    t.url || t.attack_url ? [h("dt", {}, "Sayfası"), h("dd", {}, [[t.url, "Resmi site"], [t.attack_url, "ATT&CK kaydı"]].filter(([u]) => u)
      .flatMap(([u, name], i) => [i ? " · " : null, h("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, name)]))] : null);
}

// ---------------------------------------------------------------- alet dolabi

async function cabinet(body, query, alive) {
  const d = await api.get("/api/learn/tools");
  if (!alive()) return;
  let side = "hepsi";
  const out = h("div");
  const input = h("input", { type: "search", placeholder: "Bir iş ya da alet yaz: parola, trafik, Nmap…", "aria-label": "İş ya da alet ara", value: query.q || "" });
  const sides = [["hepsi", "Hepsi"], ["saldiri", "Saldırı"], ["savunma", "Savunma"], ["osint", "Açık kaynak"]];
  const seg = h("div.seg", { role: "group", "aria-label": "Taraf" }, sides.map(([key, label]) =>
    h("button", { type: "button", "aria-pressed": String(key === side), onclick: (e) => {
      side = key;
      seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
      draw();
    } }, label)));
  const fits = (t) => side === "hepsi" || t.side === side || t.side === "ikisi";
  function draw() {
    const q = input.value.trim();
    const groups = d.jobs.map((job) => ({ job, tools: d.tools.filter((t) => t.job === job.id && fits(t)
      && (!q || score(q, `${t.name} ${job.name} ${t.what} ${t.why} ${t.ttp || ""}`))) })).filter((g) => g.tools.length);
    out.replaceChildren(groups.length ? h("div.la-jobs", {}, groups.map(({ job, tools }) => h("section.la-job", {}, h("h2", {}, job.name),
      tools.map((t) => h("details.la-tool", { open: !!q && groups.length === 1 && tools.length === 1 },
        h("summary", {}, h("b", {}, t.name), h("span.small.faint", {}, t.what), h(`span.la-side.s-${t.side}`, {}, SIDE[t.side])), toolFacts(t))))))
      : emptyState("Sonuç yok", "Başka bir kelime dene ya da tarafı değiştir."));
  }
  input.addEventListener("input", draw);
  draw();
  body.replaceChildren(h("p.prose", {}, "Önce işi seç, alet ardından gelir. Hepsi gerçek. Saldırı aletlerinde ne yaptığı, neden seçildiği ve nasıl yakalandığı anlatılır; kullanım komutu bilerek yoktur."),
    h("div.la-filter", {}, input, seg), out);
}

// ---------------------------------------------------------------- teknik gezgini

async function techniques(body, query, alive) {
  const [{ tactics }, { techniques: all }] = await Promise.all([api.get("/api/tactics"), api.get("/api/techniques")]);
  if (!alive()) return;
  let tactic = query.taktik || null;
  let limit = 24;
  const input = h("input", { type: "search", placeholder: "Davranışı yaz: parola, oltalama, T1566…", "aria-label": "Teknik ara", value: query.q || "" });
  const out = h("div");
  const row = h("div.la-tactics", { role: "group", "aria-label": "Taktikler" }, tactics.map((t, i) => h("button.la-tactic", { type: "button",
    "aria-pressed": String(t.shortname === tactic), title: t.summary_tr || "", onclick: (e) => {
      tactic = tactic === t.shortname ? null : t.shortname;
      limit = 24;
      row.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget && !!tactic)));
      draw();
    } }, h("span.la-no", {}, String(i + 1)), t.name_tr || t.name_en)));
  function draw() {
    const q = input.value.trim();
    const found = all.filter((t) => (!tactic || t.tactics.includes(tactic)) && (!q || score(q, `${t.id} ${t.name_en} ${t.summary_tr || ""}`)));
    const picked = tactics.find((t) => t.shortname === tactic);
    out.replaceChildren(picked ? h("p.prose", {}, h("b", {}, `${picked.name_tr}: `), picked.summary_tr) : null,
      h("p.small.faint", { role: "status" }, `${found.length} teknik. En çok grubun kullandığı önce gelir.`),
      h("ul.la-techs", {}, found.slice(0, limit).map((t) => h("li", {}, ttpChip({ id: t.id, name: t.name_en, summary_tr: t.summary_tr }),
        h("span.small", {}, t.summary_tr), t.used_by ? h("span.small.faint", {}, `${t.used_by} grup`) : null))),
      found.length > limit ? h("button.btn", { onclick: () => { limit += 48; draw(); } }, "Daha fazla göster") : null);
  }
  input.addEventListener("input", () => { limit = 24; draw(); });
  draw();
  body.replaceChildren(h("p.prose", {}, "Taktik: saldırgan ne istiyor. Teknik: bunu nasıl yapıyor. Aşağıdaki sıra bir saldırının baştan sona akışıdır; bir adım seç, sonra tekniğe dokun."),
    row, h("div.la-filter", {}, input), out);
}

// ---------------------------------------------------------------- defter

async function notes(body, query, alive) {
  const d = await api.get("/api/learn/notes");
  if (!alive()) return;
  if (!d.chapters.length) {
    body.replaceChildren(emptyState("Defterin boş", "Öğrendiğin her kart buraya yazılır. Unuttuğunda dönüp bakarsın.", [
      h("button.btn.primary", { onclick: () => navigate("ogren", ["akis"]) }, "İlk kartı aç")]));
    return;
  }
  body.replaceChildren(...d.chapters.map((c) => sheet(`${c.title} · ${c.cards.length}/${c.total}`, c.cards.map((k) =>
    h("details.la-tool", {}, h("summary", {}, h(`span.la-lens.l-${LENS[k.lens][1]}`, {}, LENS[k.lens][0]), h("b", {}, k.title)),
      h("p.la-text", {}, k.text), techniqueChips(k.techniques), sourceLine(k.sources))))));
}

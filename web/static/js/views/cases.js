// Vaka: tek tek tehdit istihbarati sorulari (olay, takma ad, atif, teknik, zaman).
// Soru sunucuda uretilir ve notlanir; sure sunucuda olculur (hizli cevap bonus alir). Sayac,
// kart ekranda gercekten gorununce baslar: kart sunucuya "gosterildi" der, sunucu o ani yazar (#14).
// Cevaptan sonra neden dogru oldugu, secilen secenegin neden uymadigi ve kaynaklar gosterilir.
// Soru karti (createCaseCard) gorev brifinginde de kullanilir. Veri: web/routes/cases.py.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { navigate } from "../core/router.js";
import { toast } from "../ui/overlays.js";
import { keyScope, sheet, emptyState, skeleton } from "./common.js";
import * as fx from "../ui/fx.js";
import { ttpChip } from "./ttp.js";

let keys = null;
let el = null;
let card = null;
let session = { n: 0, correct: 0, points: 0, intel: 0 };

const BASE_POINTS = { 1: 100, 2: 150, 3: 200 };
const HALF_LIFE_MS = 10_000;
const pc = (rate) => `%${Math.round((Number(rate) || 0) * 100)}`;

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("vaka");
  await render(query);
}

export async function update(args, query) {
  // Yeni soru: onceki sorunun 1-4 tuslari kalkar.
  keys?.dispose();
  keys = keyScope("vaka");
  card?.destroy();
  el.replaceChildren();
  await render(query);
}

export function unmount() {
  keys?.dispose();
  card?.destroy();
  card = null;
}

const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Ne kadar hizli, o kadar bonus: sunucudaki formulun ekrandaki tahmini (asil puani sunucu verir). */
const bonusNow = (difficulty, ms) => Math.round((BASE_POINTS[difficulty] || 100) * 0.5 * 0.5 ** (ms / HALF_LIFE_MS));

function bullets(items) {
  return items?.length ? h("ul.cs-bullets", {}, items.map((t) => h("li", {}, t))) : null;
}

/**
 * Tek soru karti: ipuclari, dort secenek, sayac; cevaplaninca notlu aciklama.
 * onAnswered(result) cevap notlaninca cagrilir. ``keyed``: 1-4 tuslari secer.
 */
export function createCaseCard({ question, onAnswered, keyed = null, nextLabel = null, onNext = null }) {
  let started = null; // sunucu "gosterildi" anini yazana kadar sayac 0:00'da bekler
  let timer = null;
  let frame = 0;
  let done = false;
  const time = h("b.cs-time.mono", { role: "timer", "aria-live": "off" }, "0:00");
  const bonus = h("span.small.faint");
  // Sakin bir sayac: hiz bonusu yavasca erir (kirmizi degil, panik yok).
  const fuse = h("i");
  const bonusBar = h("span.cs-fuse", { "aria-hidden": "true" }, fuse);
  const effects = [];
  const options = (question.options || []).map((o, i) => h("button.cs-option", {
    type: "button", "data-id": o.id, onclick: () => answer(o.id),
  }, h("span.cs-key.mono", { "aria-hidden": "true" }, String(i + 1)), h("span", {}, o.label)));
  const result = h("div.cs-result", { "aria-live": "polite" });
  // Ulke, teknik ve tarih sorularinda dusmanin dosyasi cevabin kendisidir: baglanti cevaptan sonra acilir.
  const actorLinks = [];
  const actorClue = (c) => {
    const link = h("button.linklike", { type: "button", hidden: true, onclick: () => navigate("dusmanlar", [c.value]) }, "Dosyasını aç");
    actorLinks.push(link);
    return [c.label, " ", link];
  };
  // Tek ipucu sorunun kendisini tekrar ediyorsa (ad, takma ad) ayrica gosterilmez.
  const clues = (question.clues || []).filter((c, _, all) => all.length > 1 || c.type === "technique" || !question.prompt?.includes(c.value_label || c.label.split(": ").pop()));
  const el_ = h("section.cs-card", { "aria-label": "Vaka sorusu" },
    h("div.cs-head", {}, h("span.adv-kind", {}, question.kind_tr || "Vaka"),
      h("span.small.faint", {}, `Zorluk ${question.difficulty || 1}/3`),
      h("span.grow"), icon("clock", "sm"), time, bonus),
    bonusBar,
    h("p.cs-prompt", {}, question.prompt),
    clues.length ? h("div.cs-evidence", {}, h("div.micro", {}, "Kanıtlar"),
      h("ol.cs-clues", {}, clues.map((c, i) => h("li", {},
        h("span.cs-ev-no.mono", { "aria-hidden": "true" }, `K${i + 1}`),
        h("span", {}, c.type === "actor" && c.value ? actorClue(c)
          : c.type === "technique" && c.id ? [ttpChip({ id: c.id, name: c.name, summary_tr: c.summary_tr, tactics: c.tactics, url: c.attack_url }),
            c.summary_tr ? h("span.cs-ev-gloss", {}, c.summary_tr) : null]
            : c.label))))) : null,
    h("div.cs-options", { role: "group", "aria-label": "Seçenekler" }, options),
    result);

  const maxBonus = bonusNow(question.difficulty, 0) || 1;
  // Teknik ciplerinin kartlari fareyle ustune gelince acilir. Ekran, imlecin durdugu yerde
  // cizildiginde tarayici "uzerine geldi" olayini uretir ve kart siklarin ustunu kapatirdi:
  // kanit kutusunda imlec gercekten hareket edene kadar bu olaylar ciplere ulasmaz.
  const evidence = el_.querySelector(".cs-evidence");
  if (evidence) {
    let moved = false;
    evidence.addEventListener("pointermove", () => { moved = true; }, { capture: true });
    for (const type of ["pointerenter", "pointerover"]) {
      evidence.addEventListener(type, (e) => { if (!moved && e.pointerType === "mouse") e.stopPropagation(); }, { capture: true });
    }
  }
  const tick = () => {
    const ms = started === null ? 0 : performance.now() - started;
    time.textContent = clock(ms);
    const b = bonusNow(question.difficulty, ms);
    bonus.textContent = `· hız bonusu şu an +${b}`;
    fuse.style.transform = `scaleX(${(b / maxBonus).toFixed(3)})`;
  };
  tick();
  // Kart sayfaya eklenip gorunur olunca (yazi tipleri ve yerlesim bittikten sonra) sunucuya bildirilir;
  // sayac sunucunun yazdigi andan baslar. Bildirim basarisiz olursa sunucu verilis anindan olcer.
  let shown = null;
  const report = () => {
    shown ||= (async () => {
      cancelAnimationFrame(frame);
      let r = null;
      try { r = await api.post(`/api/cases/${encodeURIComponent(question.id)}/shown`, {}); } catch { /* sunucu verilisten olcer */ }
      started = performance.now() - (Number(r?.elapsed_ms) || 0);
      if (!done) { tick(); timer = setInterval(tick, 1000); }
    })();
    return shown;
  };
  const ready = () => {
    if (!el_.isConnected || !el_.getClientRects().length || document.visibilityState !== "visible") {
      frame = requestAnimationFrame(ready);
      return;
    }
    Promise.resolve(document.fonts?.ready).catch(() => {}).then(() => {
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(report); });
    });
  };
  frame = requestAnimationFrame(ready);
  keyed?.((n) => { if (!done && options[n - 1]) options[n - 1].click(); });

  async function answer(choice) {
    if (done) return;
    done = true;
    clearInterval(timer);
    options.forEach((b) => { b.disabled = true; });
    let r;
    await report(); // cevap veren soruyu gormustur: bildirim gitmediyse simdi gider, cevaptan once ulasir
    try {
      r = await api.post("/api/cases/answer", { question, choice });
    } catch (e) {
      toast(e.message, "error");
      if (e.status !== 409) { done = false; options.forEach((b) => { b.disabled = false; }); timer = setInterval(tick, 1000); }
      return;
    }
    bonus.textContent = "";
    bonusBar.classList.add("spent");
    time.textContent = clock(r.elapsed_ms ?? (started === null ? 0 : performance.now() - started));
    for (const b of options) {
      if (b.dataset.id === r.answer?.id) b.classList.add("cs-right");
      else if (b.dataset.id === r.chosen?.id) b.classList.add("cs-wrong");
    }
    actorLinks.forEach((b) => { b.hidden = false; });
    // Ses fx.reveal'dan gelir (isabet / iska).
    const ex = r.explanation || {};
    const others = Object.entries(ex.others || {}).filter(([id]) => id !== r.chosen?.id);
    const label = (id) => (question.options || []).find((o) => o.id === id)?.label || id;
    const pointsEl = h("b.cs-points.mono", {}, "0");
    const verdict = h(`div.notice.cs-verdict.${r.correct ? "good" : "bad"}`, {}, icon(r.correct ? "check" : "close", "sm"),
        h("div", {},
          h("div.msg", {}, r.correct ? `Doğru: ${r.answer?.label}` : `Yanlış. Doğru cevap: ${r.answer?.label}`),
          h("div.small", {}, r.correct
            ? `${r.points} puan (taban ${r.base}, hız bonusu +${r.speed_bonus})`
            : `${r.points} puan (yanlış cevap cezası)`,
          r.intel_delta ? ` · istihbarat puanı ${r.intel_delta > 0 ? "+" : ""}${r.intel_delta}${r.balance !== undefined ? ` (bakiye ${r.balance})` : ""}` : "",
          r.intel_capped ? " · bugünkü vaka puanı sınırına ulaştın" : "")),
      h("div.cs-score", { "aria-hidden": "true" }, pointsEl, h("span.small.faint", {}, "puan")));
    result.replaceChildren(
      verdict,
      h("div.cs-debrief", {}, h("div.micro.cs-debrief-h", {}, "Değerlendirme"),
      ex.answer_fits?.length ? h("div.cs-why", {}, h("div.micro", {}, `Neden ${r.answer?.label}`), bullets(ex.answer_fits)) : null,
      !r.correct && ex.chosen_ruled_out?.length
        ? h("div.cs-why", {}, h("div.micro", {}, `Senin seçimin (${r.chosen?.label}) neden uymuyor`), bullets(ex.chosen_ruled_out)) : null,
      others.length ? h("details.cs-others", {}, h("summary", {}, "Öteki seçenekler"),
        h("ul.cs-bullets", {}, others.map(([id, lines]) => h("li", {}, h("b", {}, `${label(id)}: `), lines.join(" "))))) : null,
      ex.note ? h("p.small.faint", {}, ex.note) : null,
      ex.sources?.length ? h("p.small.cs-sources", {}, "Kaynaklar: ", ex.sources.map((s, i) => [i ? ", " : "",
        h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.name)])) : null,
      r.card?.next_in ? h("p.small.faint", {}, `Bu konu ${r.card.next_in} yeniden sorulacak.`) : null),
      onNext ? h("button.btn.primary.cs-next", { onclick: () => onNext() }, nextLabel || "Sıradaki soru", h("span.kbd", {}, "⏎")) : null);
    result.querySelector(".cs-next")?.focus();
    effects.push(fx.reveal(verdict, r.correct ? "hit" : "miss", { label: null }));
    effects.push(fx.countTo(pointsEl, r.points || 0, { from: 0, delta: false, sound: false }));
    if (r.balance !== undefined) document.dispatchEvent(new CustomEvent("balance:changed", { detail: r.balance }));
    onAnswered?.(r);
  }

  return {
    el: el_,
    get done() { return done; },
    destroy() { clearInterval(timer); cancelAnimationFrame(frame); effects.forEach((e) => e.cancel()); },
  };
}

// ====================================================================== ekran

async function render(query) {
  const kind = query.tur || "";
  el.append(skeleton(4));
  let next;
  try {
    next = await api.get(`/api/cases/next${qs({ kind: kind || null })}`);
  } catch (e) {
    el.replaceChildren(emptyState("Vaka sorusu alınamadı", e.message));
    return;
  }
  // Soru hemen gosterilir; ozet ve tur dugmeleri arkadan gelir (#24).
  const later = Promise.all([api.get("/api/cases/summary").catch(() => null), api.get("/api/cases/catalog").catch(() => ({}))]);
  el.replaceChildren();
  const segButton = ([value, label]) => h("button", {
    "aria-pressed": String(kind === value),
    onclick: () => navigate("vaka", [], { tur: value || null }),
  }, label);
  const seg = h("div.seg", { role: "group", "aria-label": "Soru türü" }, segButton(["", "Karışık"]));
  const sessionLine = h("p.small.faint.cs-session");
  const drawSession = () => {
    sessionLine.textContent = session.n
      ? `Bu oturum: ${session.n} soru, ${session.correct} doğru, ${session.points} puan${session.intel ? `, istihbarat puanı ${session.intel > 0 ? "+" : ""}${session.intel}` : ""}.`
      : "Bu oturumda henüz soru cevaplamadın.";
  };
  drawSession();
  const summarySlot = h("div", {}, skeleton(2));
  const drawSummary = (s) => summarySlot.replaceChildren(summaryBlock(s));
  later.then(([summary, catalog]) => {
    seg.append(...Object.entries(catalog?.kinds_tr || {}).map(segButton));
    if (summary) drawSummary(summary);
    else summarySlot.replaceChildren();
  });

  const host = h("div");
  if (!next?.case) {
    host.append(emptyState("Soru kalmadı", "Bu türde şu an sorulacak vaka yok. Başka bir tür seç."));
  } else {
    const keyed = (fn) => {
      for (const n of [1, 2, 3, 4]) keys.key(String(n), () => fn(n), `Seçenek ${n}`);
    };
    card = createCaseCard({
      question: next.case, keyed,
      onNext: () => update([], query),
      onAnswered: async (r) => {
        session = { n: session.n + 1, correct: session.correct + (r.correct ? 1 : 0), points: session.points + (r.points || 0),
          intel: session.intel + (r.intel_delta || 0) };
        drawSession();
        try { drawSummary(await api.get("/api/cases/summary")); } catch { /* ozet sonra yenilenir */ }
      },
    });
    host.append(next.due ? h("p.small.faint", {}, "Tekrar zamanı gelmiş bir konu: daha önce sorulmuştu.") : null, card.el);
    keys.key("enter", () => { el.querySelector(".cs-next")?.click(); }, "Sıradaki soru");
  }

  el.append(
    h("div.view-head", {},
      h("h1.view-title", {}, "Vaka"),
      h("span.view-sub", {}, "Tehdit gruplarının kayıtlarından sorular. Hızlı ve doğru cevap daha çok puan getirir.")),
    h("div.cs-top", {}, seg, sessionLine),
    h("div.cs-layout", {}, h("div.cs-main", {}, host), h("aside.cs-side", {}, summarySlot)));
}

function rateRows(map) {
  const rows = Object.entries(map || {});
  if (!rows.length) return h("p.small.faint", {}, "Henüz veri yok.");
  return h("table.data.cs-table", {}, h("tbody", {}, rows.map(([, r]) => h("tr", {},
    h("td", {}, r.label), h("td.num.mono", {}, `${r.correct}/${r.n}`), h("td.num.mono", {}, pc(r.accuracy))))));
}

function summaryBlock(s) {
  const o = s.overall || {};
  // Hic cevap yokken dort bos kutu yerine tek satir.
  if (!o.n) return h("p.small.faint", {}, "İsabetin, en çok karıştırdığın gruplar ve tekrar zamanı gelen konular ilk cevabından sonra burada görünür.");
  return h("div.cs-summary", {},
    sheet("Genel isabet", [
      h("div.cs-figure", {}, h("b.figure", {}, pc(o.accuracy)),
        h("span.small", {}, `${o.correct}/${o.n} doğru · %95 aralık ${pc(o.ci?.[0])}–${pc(o.ci?.[1])}`)),
      h("p.small.faint", {}, `Zorluk ${s.difficulty || 1}/3 · tekrar bekleyen ${s.due || 0} konu`)]),
    sheet("Türe göre", [rateRows(s.by_kind)]),
    sheet("Atfedilen ülkeye göre", [rateRows(s.by_country)]),
    sheet("En çok karıştırılanlar", [s.confused?.length
      ? h("ul.cs-confused", {}, s.confused.map((c) => h("li", {},
        c.groups.map((g, i) => [i ? h("span.faint", {}, " ↔ ") : null,
          h("button.linklike", { onclick: () => navigate("dusmanlar", [g.id]) }, g.name)]),
        h("span.small.faint", {}, ` · ${c.count} kez`))))
      : h("p.small.faint", {}, "Henüz karıştırılan bir grup çifti yok.")]));
}

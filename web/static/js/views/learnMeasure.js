// Olcum: ogrendigin gercekten kaliyor mu? #/ogren/olcum (ozet) ve #/ogren/olcum/sinav (on soruluk olcum).
// Sonuclar yalnizca bu cihazdadir; ozet, kisi isterse panoya kopyalanir.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { toast } from "../ui/overlays.js";
import { sheet } from "./common.js";

const day = (ts) => new Date(ts * 1000).toLocaleDateString("tr-TR", { day: "numeric", month: "long" });

/** Basamak merdiveni ve siradaki basamagin eksikleri. */
export function rankSheet(rank) {
  const next = rank.next;
  const left = next ? next.needs.filter((n) => n.have < n.total) : [];
  return sheet("Basamağın", [
    h("p.lr-now", {}, h("b", {}, rank.now.title), h("span.small.faint", {}, rank.now.text)),
    h("ol.lr-steps", { "aria-label": "Basamaklar" }, rank.ranks.map((r) => h(`li${r.done ? ".is-done" : r === next || r.key === next?.key ? ".is-next" : ""}`, { title: r.text },
      h("i", { "aria-hidden": "true" }), h("span", {}, r.title), r.done ? h("span.sr-only", {}, " (tamam)") : null))),
    next ? h("div.lr-needs", {}, h("p.small.faint", {}, `${next.title} için kalan:`), left.map((n) => h("span.lr-need", {}, h("b", {}, `${n.have}/${n.total}`), ` ${n.label}`))) : null]);
}

export function testOffer(kind) {
  if (!kind) return null;
  const first = kind === "ilk";
  return h("section.home-lesson", { "aria-label": "Ölçüm" }, h("div", {},
    h("h2", {}, first ? "Nereden başladığını ölç" : "Ne kadar ilerledin?"),
    h("p", {}, first ? "On kısa soru, yaklaşık iki dakika. Bilmemen normal; sonunda farkı göreceksin. İstersen atla." : "Aynı konulardan on yeni soru. İlk sonucunla yan yana koyacağım.")),
  h("button.btn", { onclick: () => navigate("ogren", ["olcum", "sinav"]) }, "Ölçümü aç"));
}

const bar = (label, value, max, text) => h("div.la-meter", {}, h("span", {}, label), h("b", {}, text),
  h("span.la-track", { "aria-hidden": "true" }, h("i", { style: { width: `${max ? (value / max) * 100 : 0}%` } })));

export async function measurePage(body, query, alive) {
  const d = await api.get("/api/learn/measure");
  if (!alive()) return;
  const [first] = d.tests;
  const last = d.tests.length > 1 ? d.tests.at(-1) : null;
  const taken = d.labs.filter((l) => l.best != null);
  const test = first ? [
    h("div.lr-compare", {}, h("div", {}, h("span.small.faint", {}, `İlk ölçüm · ${day(first.at)}`), h("b", {}, `${first.score}/${first.total}`)),
      last ? h("div", {}, h("span.small.faint", {}, `Son ölçüm · ${day(last.at)}`), h("b", {}, `${last.score}/${last.total}`)) : null),
    h("ul.lr-topics", {}, d.topics.map((t) => h("li", {}, h("span", {}, t.name), [first, last].filter(Boolean).map((x) => h(`span.lr-mark${x.topics[t.key] ? ".ok" : ""}`, {},
      icon(x.topics[t.key] ? "check" : "close", "sm"), h("span.sr-only", {}, x.topics[t.key] ? "doğru" : "yanlış")))))),
    h("p.small.faint", {}, last ? "İki ölçümün soruları farklı, konuları aynı. On soru küçük bir örnektir; bir iki puanlık fark rastlantı olabilir."
      : "Yaklaşık 60 yeni karttan sonra ikinci ölçümü öneririm. O zamana kadar hangi sorunun yanlış olduğunu söylemem.")]
    : [h("p", {}, "Henüz ölçüm yapmadın. Başta yaparsan, sonunda ne kadar ilerlediğini görürsün.")];
  const r = d.recall;
  body.replaceChildren(h("div.la-grid", {}, h("div", {},
    sheet("Başta ve sonda", [...test, h("button.btn", { onclick: () => navigate("ogren", ["olcum", "sinav"]) }, first ? "Yeniden ölç" : "Ölçümü başlat")]),
    sheet("Aradan gün geçince", [r.total ? h("p.lb-score", {}, h("b", {}, `%${r.rate}`), h("span", {}, `En az bir gün sonra sorduğum ${r.total} sorunun ${r.right} tanesini, metne bakmadan bildin.`))
      : h("p", {}, "Bir kart en az bir gün sonra yeniden sorulduğunda burası dolmaya başlar."),
    r.total ? [["1-3", "1-3 gün sonra"], ["3-7", "3-7 gün sonra"], ["7+", "Bir haftadan sonra"]].filter(([k]) => r.bands[k].total)
      .map(([k, label]) => bar(label, r.bands[k].right, r.bands[k].total, `${r.bands[k].right}/${r.bands[k].total}`)) : null])),
  h("div", {}, rankSheet(d.rank), sheet("Yaptıkların", [
    bar("Kart", d.cards.learned, d.cards.total, `${d.cards.learned}/${d.cards.total}`), bar("Oturan kart", d.cards.strong, d.cards.total, `${d.cards.strong}/${d.cards.total}`),
    bar("Tahta görevi", d.drills.solved, d.drills.total, `${d.drills.solved}/${d.drills.total}`), bar("Dosya", taken.length, d.labs.length, `${taken.length}/${d.labs.length}`),
    h("button.btn.sm", { style: { marginTop: "12px" }, onclick: () => copy(d, first, last, taken) }, icon("doc", "sm"), "Özeti kopyala"),
    h("p.small.faint", {}, "Sonuçlar bu cihazda durur, hiçbir yere gönderilmez. İstersen özeti kopyalayıp kendin paylaşırsın.")]))));
}

async function copy(d, first, last, taken) {
  const lines = [`Durum Odası ölçüm özeti`, `Basamak: ${d.rank.now.title}`,
    first ? `İlk ölçüm: ${first.score}/${first.total}${last ? `, son ölçüm: ${last.score}/${last.total}` : ""}` : "Ölçüm yapılmadı",
    d.recall.total ? `Bir gün ve sonrası hatırlama: %${d.recall.rate} (${d.recall.right}/${d.recall.total})` : "Gecikmeli hatırlama: veri yok",
    `Kart: ${d.cards.learned}/${d.cards.total}, oturan: ${d.cards.strong}`, `Tahta görevi: ${d.drills.solved}/${d.drills.total}`,
    `Dosya: ${taken.length}/${d.labs.length}${taken.length ? ` (${taken.map((l) => `${l.title} %${l.best}`).join(", ")})` : ""}`];
  try { await navigator.clipboard.writeText(lines.join("\n")); toast("Özet kopyalandı", "success"); } catch { toast("Kopyalanamadı: tarayıcı izin vermedi.", "error"); }
}

/** On soru, tek tek. Dogru cevap soylenmez: soylenirse ikinci olcum hafizayi olcerdi, bilgiyi degil. */
export async function testPage(body, { alive, keys }) {
  const d = await api.get("/api/learn/test");
  if (!alive()) return;
  const answers = {};
  let at = 0;
  let buttons = [];
  for (let n = 1; n <= 5; n++) keys.key(String(n), () => buttons[n - 1]?.click(), n === 1 ? "Seçenek seç (1-5)" : "");
  keys.key("escape", () => navigate("ogren", ["olcum"]), "Ölçümden çık");
  const dots = h("div.la-dots", { role: "img" });
  const stage = h("div.la-stage", { "aria-live": "polite" });
  body.replaceChildren(h("div.la-flow", {}, h("div.la-bar-top", {}, h("button.icon-btn", { "aria-label": "Ölçümden çık", title: "Çık (Esc)", onclick: () => navigate("ogren", ["olcum"]) }, icon("close")), dots), stage));
  draw();

  function draw() {
    dots.replaceChildren(...d.questions.map((_, i) => h(`i${i < at ? ".on" : ""}`)));
    dots.setAttribute("aria-label", `${at} / ${d.questions.length} soru`);
    if (at >= d.questions.length) return finish();
    const q = d.questions[at];
    const pick = (value) => { answers[q.id] = value; at++; draw(); };
    buttons = [...q.options, null].map((o, i) => h(`button.la-opt${o ? "" : ".is-unknown"}`, { type: "button", onclick: () => pick(o || d.unknown) },
      h("span.la-key", { "aria-hidden": "true" }, i + 1), h("span", {}, o || "Bilmiyorum")));
    stage.replaceChildren(h("div.la-card", {}, h("p.small.faint", {}, `Ölçüm · soru ${at + 1} / ${d.questions.length}`), h("h1.la-title", {}, q.q), h("div.la-opts", {}, buttons),
      at ? null : h("p.la-help", {}, "Tahmin etme; bilmiyorsan söyle. Sonuç ancak öyle anlamlı olur.")));
  }

  async function finish() {
    buttons = [];
    stage.replaceChildren(h("div.busy-line"));
    try {
      const r = await api.post("/api/learn/test", { form: d.form, answers });
      if (!alive()) return;
      const [first, last] = [r.tests[0], r.tests.at(-1)];
      const again = r.tests.length > 1;
      stage.replaceChildren(h("div.la-card", {}, h("p.la-when", {}, "Ölçüm bitti"), h("h1.la-title", {}, again ? `${first.score}/10 iken ${last.score}/10` : `${last.score}/10`),
        h("p.la-text", {}, again ? "İki ölçümün konuları aynı, soruları farklı. Ayrıntısı Ölçüm sayfasında." : "Başlangıç noktan kaydedildi. Hikâye ilerledikçe yeniden ölçeriz."),
        h("div.row", {}, h("button.btn.primary.lg", { onclick: () => navigate("ogren", again ? ["olcum"] : ["akis"]) }, again ? "Karşılaştır" : "Hikâyeye başla"),
          again ? null : h("button.btn.lg", { onclick: () => navigate("ogren") }, "Öğren'e dön"))));
    } catch (error) { if (alive()) { toast(error.message, "error"); navigate("ogren", ["olcum"]); } }
  }
}

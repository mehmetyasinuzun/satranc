// Ogren ile tahta arasindaki bag: rakibin gercekten kullandigi ve senin kartini gordugun teknikler.
//
//   rivalLine(rival)      sahneden / dosyadan sonra: "bu teknikleri kullanan gercek rakibe karsi oyna"
//   fieldNote(id)         brifingde ve oyun sonunda: tanidigin teknikler ve tek bir hatirlama sorusu (Promise)

import { h } from "../ui/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { sound } from "../ui/sound.js";
import { toast } from "../ui/overlays.js";
import { askWidget } from "./learnAsk.js";
import { ttpChip } from "./ttp.js";
import { sheet } from "./common.js";

export function rivalLine(rival) {
  if (!rival) return null;
  return h("div.lf-rival", {}, h("div", {}, h("b", {}, `Sahada: ${rival.name}`),
    h("p.small", {}, "Bu gerçek grup, az önce gördüğün teknikleri kullanıyor. Ona karşı oyna; brifingde karşına çıkacaklar."),
    h("div.row", {}, rival.techniques.map((id) => ttpChip({ id })))),
  h("button.btn", { type: "button", onclick: () => navigate("oyna", [], { yeni: "1", dusman: rival.id }) }, "Ona karşı oyna"));
}

export async function fieldNote(id, { title = "Öğren'den tanıdıkların" } = {}) {
  const d = await api.get(`/api/learn/field/${encodeURIComponent(id)}`);
  if (!d.total) return null;
  if (!d.techniques.length) {
    return sheet(title, [h("p.small", {}, `${d.name} grubunun kullandığı ${d.total} teknik hikâyede geçiyor. Henüz hiçbirini görmedin.`),
      h("button.btn.sm", { type: "button", onclick: () => navigate("ogren", ["akis"]) }, "Hikâyeye git")]);
  }
  const more = d.techniques.length - 6;
  return sheet(title, [
    h("p.small", {}, `${d.name}, kartını gördüğün ${d.techniques.length} tekniği kullanıyor.`),
    h("ul.lf-known", {}, d.techniques.slice(0, 6).map((t) => h("li", {}, ttpChip({ id: t.id, name: t.name, summary_tr: t.summary_tr, url: t.url }), h("span.small.faint", {}, `${t.chapter}: ${t.title}`)))),
    more > 0 ? h("p.small.faint", {}, `ve ${more} tane daha.`) : null,
    d.card ? recall(d.card) : null]);
}

/** Tek soruluk hatirlama. Zamani gelmis kartsa tekrar sayilir; degilse yalnizca alistirmadir. */
function recall(card) {
  const out = h("div.la-result", { role: "status" });
  const shownAt = performance.now();
  const ask = askWidget(card.ask, { onSubmit: async (answer) => {
    try {
      const r = await api.post("/api/learn/answer", { card: card.id, answer, ms: Math.round(performance.now() - shownAt) });
      ask.show(r);
      if (r.correct) sound.correct(); else sound.wrong();
      out.replaceChildren(h(`p.la-verdict.${r.correct ? "ok" : "no"}`, {}, h("b", {}, r.correct ? "Doğru. " : "Henüz değil. "), r.why));
    } catch (error) { ask.unlock(); toast(error.message, "error"); }
  } });
  return h("details.la-tool.lf-recall", {}, h("summary", {}, h("b", {}, "Hatırlıyor musun?"), h("span.small.faint", {}, card.title)), ask.el, out);
}

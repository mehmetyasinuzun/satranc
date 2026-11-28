// Gorev sonu degerlendirmesi (debrief): sunucunun result.debrief'ini belge olarak cizer.
//
// Veri (GET /api/campaign/result/{live_id} -> result.debrief, ayrica gorev dosyasinda last_debrief):
//   { label, lines: [{ kind, analogy, text }], note, techniques: [{id, name, url?}], top_tactic: {key, label} }
// Kural: analogy: true olan satirlar acikca "Benzetme" olarak etiketlenir ve farkli gorunur;
// geri kalanlar oyundan olculmus gerceklerdir.
//
// debriefCard(debrief, { title, compact, animate }) -> HTMLElement   (oyun sonu ekrani da kullanir)

import { h } from "../ui/dom.js";
import * as fx from "../ui/fx.js";

const KIND = {
  outcome: ["Sonuç", "dost"],
  forecast: ["Tahmin", "alt"],
  alarm: ["Alarm", "hasim"],
  plan: ["Plan", "dikkat"],
  board: ["Tahta", "dost"],
  techniques: ["Teknik", "alt"],
};

/** Değerlendirme kartı. Boş ya da eksik veride hiçbir şey uydurmaz: null döner. */
export function debriefCard(debrief, { title = null, compact = false, animate = true } = {}) {
  const lines = (debrief?.lines || []).filter((l) => l && l.text);
  if (!lines.length) return null;
  const facts = lines.filter((l) => !l.analogy);
  const analogies = lines.filter((l) => l.analogy);
  const line = (l) => {
    const [label, kind] = KIND[l.kind] || ["Not", "dost"];
    return h(`li.db-line.db-${kind}${l.analogy ? ".db-analogy" : ""}`, {},
      h("span.db-kind", {}, l.analogy ? "Benzetme" : label),
      h("span.db-text", {}, l.text));
  };
  const techs = (debrief.techniques || []).slice(0, 4);
  const el = h(`section.db${compact ? ".db-compact" : ""}`, { "aria-label": title || debrief.label || "Görev sonu değerlendirmesi" },
    h("header.db-head", {},
      h("span.db-label", {}, title || debrief.label || "Görev sonu değerlendirmesi"),
      debrief.top_tactic?.label ? h("span.db-tactic", {}, "Öne çıkan taktik: ", h("b", {}, debrief.top_tactic.label)) : null),
    facts.length ? h("ol.db-lines", {}, facts.map(line)) : null,
    analogies.length ? h("div.db-analogies", {},
      h("div.db-sub", {}, "Benzetmeler · oyundaki hamleler gerçek bir saldırı değildir"),
      h("ol.db-lines", {}, analogies.map(line))) : null,
    techs.length ? h("div.db-techs", {}, h("span.db-sub", {}, "Kayıtlı teknikler"),
      techs.map((t) => (t.url
        ? h("a.db-tech", { href: t.url, target: "_blank", rel: "noopener noreferrer" }, h("span.mono", {}, t.id), " ", h("span", { lang: "en" }, t.name || ""))
        : h("span.db-tech", {}, h("span.mono", {}, t.id), " ", h("span", { lang: "en" }, t.name || ""))))) : null,
    debrief.note ? h("p.db-note", {}, debrief.note) : null);
  if (animate) requestAnimationFrame(() => { if (el.isConnected) fx.dossier(el, { kind: "dost", sound: false }); });
  return el;
}

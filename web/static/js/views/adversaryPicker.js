// Yeni oyun kurulumunda dusman secimi: arama ve Turkce dosyasi olan kisa liste.
// Secim istege bagli; secilmezse motor tarzsiz oynar ("Stockfish").

import { h, icon } from "../ui/dom.js";
import { fieldNote } from "./learnField.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { sound } from "../ui/sound.js";
import { loadRoster, searchRoster, kindTag, styleSheet } from "./adversaries.js";

/** onChange(actor|null): actor = /api/adversaries kisa kaydi. */
export function createAdversaryPicker({ initial = null, onChange }) {
  let value = null;
  const current = h("div.adp-current");
  const search = h("input", { type: "search", placeholder: "Ad ya da takma ad (ör. Charming Kitten)", "aria-label": "Düşman ara" });
  const results = h("div.adp-results", { role: "group", "aria-label": "Düşman önerileri" });
  const el = h("div.adp", {}, current, h("label.adv-search", {}, icon("search", "sm"), search), results);
  let roster = [];

  function choose(actor, { silent = false } = {}) {
    value = actor;
    if (!silent) sound.tick();
    renderCurrent();
    search.value = "";
    renderResults();
    onChange?.(actor);
  }

  function renderCurrent() {
    current.replaceChildren(value
      ? h("div.adp-pick", {},
        h("div.grow", {}, h("b", {}, value.name), " ", kindTag(value.kind, value.kind_tr),
          h("div.small.faint", {}, `${value.country_tr || "Atfedilen ülke bilinmiyor"}${value.aliases?.length ? ` · ${value.aliases.slice(0, 2).join(", ")}` : ""}`)),
        h("button.btn.sm.ghost", { onclick: () => navigate("dusmanlar", [value.id]) }, "Dosya"),
        h("button.btn.sm.ghost", { onclick: () => choose(null) }, icon("close", "sm"), "Kaldır"))
      : h("div.adp-pick", {}, h("div.grow", {}, h("b", { lang: "en" }, "Stockfish"),
        h("div.small.faint", {}, "Düşman seçilmedi: motor tarzsız, kendi gücünde oynar."))));
  }

  function renderResults() {
    const q = search.value.trim();
    const list = q ? searchRoster(roster, q).slice(0, 6) : roster.filter((a) => a.has_dossier).slice(0, 8);
    results.replaceChildren(
      q ? null : h("div.micro", {}, "Türkçe dosyası olanlar"),
      ...(list.length ? list.map((a) => h(`button.chip${value?.id === a.id ? ".dost" : ""}`, {
        "aria-pressed": String(value?.id === a.id), onclick: () => choose(a),
      }, a.name, h("span.faint", {}, ` · ${a.country_tr || "ülke bilinmiyor"}`)))
        : [h("span.small.faint", {}, "Eşleşen düşman yok.")]),
      q ? null : h("button.chip", { onclick: () => navigate("dusmanlar") }, "Tüm düşmanlar"));
  }

  let timer = null;
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(renderResults, 120); });
  renderCurrent();
  results.append(h("div.busy-line"));
  loadRoster().then((list) => {
    roster = list;
    if (initial) {
      const found = list.find((a) => a.id === initial) || searchRoster(list, initial)[0];
      if (found) choose(found, { silent: true });
    }
    renderResults();
  }).catch((e) => results.replaceChildren(h("span.small.faint", {}, `Düşman listesi alınamadı: ${e.message}`)));

  return { el, get value() { return value; } };
}

/** Brifing icin dusman ozeti: dosya ozeti ve oyun tarzi (dosyaya baglanti ile). */
export async function adversaryBrief(id) {
  const [d, style, known] = await Promise.all([
    api.get(`/api/adversaries/${encodeURIComponent(id)}`),
    api.get(`/api/adversaries/${encodeURIComponent(id)}/style`).catch(() => null),
    fieldNote(id).catch(() => null),
  ]);
  const g = d.group || {};
  const summary = d.dossier?.summary?.text || d.actor?.summary_tr || null;
  const english = !summary && d.facts?.description_en;
  return h("div.adp-brief", {},
    h("div.sheet", {},
      h("header.sheet-head", {}, h("div.micro", {}, "Düşman dosyası")),
      h("div", {}, h("b", {}, g.name || id), " ", kindTag(d.kind, d.kind_tr)),
      h("p.small.faint", {}, `Atfedilen ülke: ${g.country_tr || "bilinmiyor"}`),
      summary ? h("p.small.adp-summary", {}, summary)
        : english ? [h("p.small.faint", {}, "Türkçe dosya yok; ATT&CK'in İngilizce açıklaması:"), h("p.small.adp-summary", { lang: "en" }, english)]
          : h("p.small.adv-unknown-text", {}, "Özet: bilinmiyor"),
      h("button.btn.sm.ghost", { onclick: () => navigate("dusmanlar", [d.id]) }, icon("doc", "sm"), "Dosyanın tamamı")),
    known, styleSheet(style, { compact: true }));
}

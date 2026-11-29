// Nasil oynanir: oyunun kurallari ve sayilari tek sayfada (data/tutorial/how-to-play.json).
// Her bolum ilgili ekrana bir dugmeyle baglanir; sayilarin kaynagi altta yazar.
// Ilk gorev turu buradan (yeniden) baslatilir.

import { h, icon } from "../ui/dom.js";
import { navigate } from "../core/router.js";
import { keyScope, emptyState, skeleton } from "./common.js";
import { startTour, tourActive } from "./tour.js";

let keys = null;
const SCREEN = { sefer: "Sefer", oyna: "Oyna", vaka: "Vaka", dusmanlar: "Düşmanlar" };

export async function mount(el) {
  keys = keyScope("rehber");
  el.append(skeleton(5));
  let guide;
  try {
    guide = await fetch("/static/data/tutorial/how-to-play.json").then((r) => {
      if (!r.ok) throw new Error(`Rehber alınamadı (${r.status})`);
      return r.json();
    });
  } catch (e) {
    el.replaceChildren(emptyState("Rehber alınamadı", e.message));
    return;
  }
  el.replaceChildren();
  const sections = guide.sections || [];
  const start = h("button.btn.primary", { type: "button", "data-tour": "tour-start", onclick: () => startTour({ restart: true }) },
    icon("target", "sm"), tourActive() ? "Turu baştan başlat" : "İlk görev turunu başlat");
  el.append(
    h("div.view-head", {}, h("h1.view-title", {}, guide.title || "Nasıl oynanır"),
      h("span.view-sub", {}, "Kurallar, puanlar ve ekranlar; sayılar oyunun kendi ayarlarından.")),
    h("div.ht-layout", {},
      h("nav.ht-toc", { "aria-label": "Bölümler" }, sections.map((s) => h("a", { href: `#ht-${s.id}`,
        onclick: (e) => { e.preventDefault(); el.querySelector(`#ht-${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, s.title))),
      h("div.ht-main", {},
        h("section.ht-hero", { "aria-label": "İlk görev turu" },
          h("div.grow", {}, h("b", {}, "İlk görev turu"),
            h("p.small.faint", {}, "Haritadan görev dosyasına, oradan oyuna: her adımda gerçek ekranın ilgili yerini gösterir. İstediğin an bırakabilirsin.")),
          start),
        sections.map((s) => h("section.ht-sec", { id: `ht-${s.id}`, "aria-labelledby": `ht-h-${s.id}` },
          h("h2", { id: `ht-h-${s.id}` }, s.title),
          s.paragraphs.map((p) => h("p", {}, p)),
          s.table ? h("div.ht-table-wrap", {}, h("table.data.ht-table", {},
            s.table.caption ? h("caption", {}, s.table.caption) : null,
            h("thead", {}, h("tr", {}, s.table.columns.map((c) => h("th", { scope: "col" }, c)))),
            h("tbody", {}, s.table.rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, String(c)))))))) : null,
          h("div.ht-actions", {},
            SCREEN[s.screen] ? h("button.btn.sm", { type: "button", onclick: () => navigate(s.screen) }, `${SCREEN[s.screen]} ekranını aç`, icon("next", "sm")) : null),
          s.sources?.length ? h("p.ht-src", {}, "Kaynak: ", s.sources.join(" · ")) : null)))));
  keys.key("t", () => start.click(), "İlk görev turu");
}

export function unmount() {
  keys?.dispose();
}

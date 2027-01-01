// Hikayenin girisi: solda metin ve tek ana dugme, sagda sahne. Pano ve Ogren ayni parcayi kullanir.

import { h } from "../ui/dom.js";
import { navigate } from "../core/router.js";
import { scene } from "../ui/scenes.js";

const review = (d, main) => h(`button.btn.lg${main ? ".primary" : ""}`, { onclick: () => navigate("ogren", ["akis"], { mod: "tekrar" }) },
  `${d.due} tekrarı yap`, main ? h("span.kbd", {}, "⏎") : null);

/** d: /api/learn cevabi. Enter, tek ana dugmeyi calistirir. */
export function storyHero(d, keys) {
  const now = d.chapters.find((c) => c.key === d.current) || null;
  const go = now ? h("button.btn.primary.lg", { onclick: () => navigate("ogren", ["akis"]) }, d.started ? "Kaldığın yerden sürdür" : "İlk güne başla", h("span.kbd", {}, "⏎"))
    : d.due ? review(d, true) : null;
  if (go) keys.key("enter", () => go.click(), "Hikâyeyi sürdür");
  return h("section.la-hero.appear", { "aria-label": "Hikâye" },
    h("div.la-hero-art", {}, scene(now ? now.key : "rapor")),
    h("div.la-hero-text", {},
      h("p.la-when", {}, now ? `${d.title} · ${now.when}` : d.title),
      h("h2.la-hero-title", {}, now ? now.title : d.ending ? d.ending.title : "Hikâye tamam"),
      h("p.prose", {}, !d.started ? "Poyraz Liman'ın güvenlik ekibinde ilk günün. Hiçbir şey bilmen gerekmiyor: her bilgi yaklaşık 20 saniye."
        : now ? now.goal : d.ending?.text || "Bütün kartları gördün. Tekrarlar bilgiyi kalıcı kılar."),
      go || (now && d.due) ? h("div.row", {}, go, now && d.due ? review(d, false) : null) : null));
}

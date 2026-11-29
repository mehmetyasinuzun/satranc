// Anlati ekranlari senaryolari (P17): bolum gorunumu, acik dosyalar panosu, gorev dosyasi.
// Ayri dosya: scenarios.js'i baska bir calisan duzenliyor; qa.js iki listeyi birlestirir.

import { ICON_NAMES } from "/static/js/ui/dom.js";
import { runChecks } from "/static/qa/checks.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const start = performance.now();
  while (performance.now() - start < ms) {
    try { const v = fn(); if (v) return v; } catch { /* henuz yok */ }
    await sleep(50);
  }
  return null;
}
async function auditHere(doc, expect, label) {
  for (const a of doc.getAnimations()) {
    if (a.effect?.getComputedTiming?.().iterations !== Infinity) { try { a.finish(); } catch { /* */ } }
  }
  const freeze = doc.createElement("style");
  freeze.textContent = "*, *::before, *::after { transition: none !important; }";
  doc.head.appendChild(freeze);
  await sleep(60);
  const theme = doc.documentElement.dataset.resolvedTheme || "gece";
  const errors = runChecks(doc, { width: doc.defaultView.innerWidth, iconNames: ICON_NAMES, theme }).filter((i) => i.level === "hata");
  freeze.remove();
  expect(!errors.length, `${label}: ${errors.slice(0, 3).map((i) => `${i.check} · ${i.msg} [${i.at}]`).join(" | ")}`);
}

export const STORY_SCENARIOS = [
  {
    name: "Sefer: bölüm, açık dosyalar ve görev dosyası", view: "sefer", widths: [360, 1440],
    async run(doc, expect) {
      expect(await until(() => doc.querySelector(".ch-nav .ch-tab[aria-pressed='true']"), 8000), "Bölüm şeridi yok ya da seçili bölüm yok");
      expect(doc.querySelector(".ch-head .ch-title"), "Bölüm başlığı yok");
      expect(doc.querySelector(".ch-path .ch-step"), "Ana hat yolu yok");
      expect(doc.querySelector(".ch-step.next button, .ch-step.s-won button"), "Ana hatta açılabilir görev yok");
      const board = doc.querySelector("#acik-dosyalar");
      expect(board && /bir yer değil/i.test(board.textContent), "Açık dosyalar panosu yok ya da 'bir yer değil' yazmıyor");
      expect(await until(() => doc.querySelector(".wm.ready"), 8000), "Harita yüklenmedi");
      await auditHere(doc, expect, "Bölüm görünümü");
      const locked = doc.querySelector(".ch-tab.s-locked");
      if (locked) {
        locked.click();
        expect(await until(() => doc.querySelector(".ch-head.s-locked .notice")), "Kilitli bölüm neyin açacağını söylemiyor");
        await auditHere(doc, expect, "Kilitli bölüm");
      }
      const go = doc.querySelector(".cp-current [data-tour='next-mission']");
      expect(go, "Sıradaki görev şeridinde düğme yok");
      go.click();
      const fiction = await until(() => doc.querySelector(".mf-fiction"), 8000);
      expect(fiction && /kurgu/i.test(fiction.textContent), "Görev dosyasında 'kurgu' damgalı senaryo yok");
      const intel = doc.querySelector(".mf-intel");
      expect(intel && /kaynak/i.test(intel.textContent), "Görev dosyasında kaynaklı istihbarat notu yok");
      expect(doc.querySelector(".mf-fiction") !== doc.querySelector(".mf-intel"), "Kurgu ve gerçek ayrı belgeler değil");
      await auditHere(doc, expect, "Görev dosyası");
    },
  },
];

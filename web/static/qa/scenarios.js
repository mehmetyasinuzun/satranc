// Etkilesim senaryolari: kullanicinin gercekten yaptigi akislar adim adim oynatilir.
// Her adim bir beklenti; ilk karsilanmayan beklenti "hata" bulgusu olur.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 3000) {
  const start = performance.now();
  while (performance.now() - start < ms) {
    try { const v = fn(); if (v) return v; } catch { /* henuz yok */ }
    await sleep(50);
  }
  return null;
}

function inViewport(el) {
  const r = el.getBoundingClientRect();
  const win = el.ownerDocument.defaultView;
  return r.left >= -1 && r.top >= -1 && r.right <= win.innerWidth + 1 && r.bottom <= win.innerHeight + 1;
}

export const SCENARIOS = [
  {
    name: "Açılış seçimi", view: "oyna?acilis=1", widths: [375, 1280],
    async run(doc, expect) {
      const card = await until(() => doc.querySelector(".op-card"));
      expect(card, "Önerilen açılış kartları görünmüyor");
      expect(doc.querySelectorAll(".op-card").length <= 6, "Önerilen liste 6 karttan uzun (seçim sade kalmalı)");
      card.click();
      const goal = await until(() => doc.querySelector(".op-goal"));
      expect(goal, "Kart tıklanınca rota paneli açılmadı");
      expect(goal.querySelectorAll(":scope > .lk").length === 4, "Seçim kilitlenme köşeleri (4) yok");
      const start = [...doc.querySelectorAll(".preview .btn.primary")].pop();
      expect(start && !start.disabled, "Açılış seçilince 'Oyunu başlat' etkinleşmedi");
      const chip = await until(() => doc.querySelectorAll(".op-vars .chip")[1], 2500);
      if (chip) {
        chip.click();
        await sleep(80);
        const pressed = doc.querySelector(".op-vars .chip[aria-pressed=true]");
        expect(pressed && pressed.textContent === chip.textContent, "Varyant seçimi işaretlenmedi");
      }
      [...doc.querySelectorAll(".op-goal button")].find((b) => /Başka açılış/.test(b.textContent))?.click();
      expect(await until(() => doc.querySelector(".op-card")), "'Başka açılış seç' seçiciye geri dönmedi");
    },
  },
  {
    name: "Dar ekran: Diğer menüsü", view: "pano", widths: [375],
    async run(doc, expect, win) {
      const more = await until(() => doc.querySelector(".rail-more"));
      expect(more && more.getBoundingClientRect().width > 0, "Alt çubukta 'Diğer' düğmesi görünmüyor");
      const visibleRail = [...doc.querySelectorAll(".rail a")].filter((a) => a.getBoundingClientRect().width > 0);
      expect(visibleRail.length === 4, `Alt çubukta 4 ana bölüm olmalı (${visibleRail.length})`);
      more.click();
      const sheet = await until(() => doc.querySelector(".more-sheet"));
      expect(sheet, "'Diğer' menüsü açılmadı");
      expect(inViewport(sheet), "'Diğer' menüsü ekranın dışına taşıyor");
      [...sheet.querySelectorAll(".more-item")].find((b) => /Keşif/.test(b.textContent))?.click();
      expect(await until(() => /\/kesif\b/.test(win.location.hash)), "Menüden Keşif'e gidilemedi");
      expect(await until(() => /Keşif/.test(doc.querySelector(".rail-more")?.textContent || "")),
        "'Diğer' düğmesi bulunulan bölümü (Keşif) göstermiyor");
    },
  },
  {
    name: "Marka işareti", view: "pano", widths: [1280],
    async run(doc, expect) {
      const mark = await until(() => doc.querySelector(".strip .brand-mark"));
      expect(mark, "Üst şeritte marka işareti yok");
      expect(mark.querySelectorAll(".bm-c").length === 4 && mark.querySelector(".bm-piece"), "İşaret parçaları eksik");
      expect(await until(() => !mark.classList.contains("intro"), 2500), "Giriş animasyonu bitmiyor");
      doc.documentElement.dataset.motion = "full";
      doc.documentElement.toggleAttribute("data-busy", true);
      await sleep(80);
      const scan = mark.querySelector(".bm-scan").getAnimations();
      expect(scan.some((a) => a.effect.getComputedTiming().iterations === Infinity),
        "Meşgulken (motor/analiz) tarama döngüsü çalışmıyor");
      doc.documentElement.toggleAttribute("data-busy", false);
      await sleep(80);
      expect(!mark.querySelector(".bm-scan").getAnimations().length, "Meşgul bittiğinde tarama durmuyor");
      expect(doc.querySelector(".strip .mark")?.getAttribute("aria-label"), "İşaret bağlantısının erişilebilir adı yok");
    },
  },
  {
    name: "Komut paleti", view: "pano", widths: [1280, 375],
    async run(doc, expect, win) {
      const trigger = await until(() => doc.querySelector(".search-trigger"));
      trigger.click();
      const pal = await until(() => doc.querySelector(".palette"));
      expect(pal, "Arama düğmesi paleti açmadı");
      expect(doc.activeElement === pal.querySelector("input"), "Palet açılınca odak arama kutusunda değil");
      expect(inViewport(pal), "Palet ekranın dışına taşıyor");
      doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(await until(() => !doc.querySelector(".palette")), "Esc paleti kapatmadı");
    },
  },
  {
    name: "Tema değişimi", view: "pano", widths: [1280],
    async run(doc, expect) {
      const root = doc.documentElement;
      const btn = await until(() => doc.querySelector('.strip button[aria-label="Tema"]'));
      const tile = doc.querySelector(".strip .mono-tile");
      const bgBefore = doc.defaultView.getComputedStyle(doc.body).backgroundColor;
      const before = root.dataset.resolvedTheme;
      btn.click();
      await sleep(60);
      if (root.dataset.resolvedTheme === before) { btn.click(); await sleep(60); }
      expect(root.dataset.resolvedTheme !== before, "Tema düğmesi temayı değiştirmedi");
      expect(doc.defaultView.getComputedStyle(doc.body).backgroundColor !== bgBefore, "Zemin rengi temayla değişmedi");
      if (tile) expect(doc.defaultView.getComputedStyle(tile).backgroundColor !== "rgba(0, 0, 0, 0)", "Profil harfi zemini kayboldu");
    },
  },
];

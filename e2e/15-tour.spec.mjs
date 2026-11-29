// 15. Ilk gorev turu (P31): ilk acilistaki teklif, isaretli adimlar, gercek girdinin gecmesi,
// sayfa yenilenince surme, oyun ekraninda tahtayi ortmeme, kapatip Nasil oynanir'dan yeniden acma.
// Sert denetimler: kusur geri gelirse test duser.

import { test, expect } from "@playwright/test";
import { goto, press, readyProfile, record, shot } from "./helpers.mjs";

const cardTitle = (page) => page.locator(".tour-card .tour-title");

/** Kart isaret edilen ogeyle cakisiyor mu (piksel alani). */
async function overlap(page, selector) {
  return page.evaluate((sel) => {
    const card = document.querySelector(".tour-card")?.getBoundingClientRect();
    const el = sel && [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length);
    if (!card || !el) return 0;
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(card.right, r.right) - Math.max(card.left, r.left));
    const h = Math.max(0, Math.min(card.bottom, r.bottom) - Math.max(card.top, r.top));
    return Math.round(w * h);
  }, selector);
}

/** Oge kartla ayni ekrana sigar mi (dikeyde); sigmiyorsa basi acik mi; halka ogeyle hizali mi. */
async function fits(page, selector) {
  return page.evaluate((sel) => {
    const card = document.querySelector(".tour-card").getBoundingClientRect();
    const ring = document.querySelector(".tour-ring").getBoundingClientRect();
    const r = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length).getBoundingClientRect();
    const strip = document.getElementById("strip")?.getBoundingClientRect().bottom || 0;
    return {
      fits: r.height + 12 + card.height + 24 <= innerHeight - strip - 8, // tourun place() kurali (halka payi 2x6)
      // ogenin basi: sol ust kosesinden 240x160 px
      headClear: card.top >= r.top + Math.min(r.height, 160) || card.bottom <= r.top
        || card.left >= r.left + Math.min(r.width, 240) || card.right <= r.left,
      // kartin disinda kalan oran (yer hic yoksa: telefon yatay, oyun ekraninin dar yan paneli)
      shown: 1 - (Math.max(0, Math.min(card.right, r.right) - Math.max(card.left, r.left))
        * Math.max(0, Math.min(card.bottom, r.bottom) - Math.max(card.top, r.top))) / (r.width * r.height),
      // ogenin basi ekranda (kaydirma yarisi onu ekranin disina itmez, #77)
      inView: r.top >= strip - 1 && r.top < innerHeight - 20,
      ringOff: Math.round(Math.abs(ring.top + 6 - r.top) + Math.abs(ring.left + 6 - r.left)),
    };
  }, selector);
}

/** Ekrana kartla birlikte sigan oge hic ortulmez; sigmayan ogenin en azindan basi acik kalir; halka ogeyle hizali. */
async function checkAnchor(page, title, sel, log) {
  const o = await overlap(page, sel);
  const fit = await fits(page, sel);
  log.push({ title, overlap: o, fit });
  if (fit.fits || o === 0) expect(o, `${title}: kart işaret edilen ögeyi örtüyor`).toBe(0);
  else expect(fit.headClear || fit.shown >= 0.25, `${title}: ögenin başı kartın altında`).toBe(true);
  expect(fit.inView, `${title}: öge ekranın dışında`).toBe(true);
  expect(fit.ringOff, `${title}: halka ögeyle hizalı değil`).toBeLessThan(3);
  // Kartin dugmeleri kartin ve ekranin icinde tam gorunur (uzun metin onlari kesmez).
  const clipped = await page.evaluate(() => {
    const card = document.querySelector(".tour-card").getBoundingClientRect();
    return [...document.querySelectorAll(".tour-actions button:not([hidden])")].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.top < card.top - 0.5 || r.bottom > card.bottom + 0.5 || r.bottom > innerHeight + 0.5;
    }).map((b) => b.textContent.trim());
  });
  expect(clipped, `${title}: kartın düğmeleri kesiliyor`).toEqual([]);
}

/** Karartma girdiyi almiyor: ogenin ortasindaki isabet ogenin kendisi. */
async function hitsThrough(page, selector) {
  return page.evaluate((sel) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length);
    if (!el) return "yok";
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit && (hit === el || el.contains(hit)) ? "oge" : hit?.className?.baseVal ?? hit?.className ?? hit?.tagName;
  }, selector);
}

test("İlk görev turu", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const log = [];
  await readyProfile(page, testInfo);
  await goto(page, "sefer");

  // 1) Teklif: ekrana gomulu bant, tur baslar.
  const offer = page.locator(".tour-offer");
  await offer.waitFor({ timeout: 20_000 });
  await press(page, offer.getByRole("button", { name: "Turu başlat" }));
  await expect(cardTitle(page)).toHaveText("Durum Odası'na hoş geldin");
  await expect(page.locator(".tour-card")).toHaveAttribute("role", "dialog");
  expect(await page.locator(".tour").evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  await shot(page, testInfo, "tur-1-hos-geldin");

  // 2) Isaretli adimlar: halka gorunur, kart ogeyi ortmez.
  const anchored = [["Üssün: Türkiye", "button.wm-mark.home"], ["Bölümler", "nav.ch-nav"], ["Ana hat ve yan görevler", "section.ch-path"], ["Puan bakiyesi", "a.cp-balance"]];
  for (const [title, sel] of anchored) {
    await press(page, page.locator(".tour-card").getByRole("button", { name: /İleri/ }));
    await expect(cardTitle(page)).toHaveText(title);
    await page.waitForTimeout(1200);
    await checkAnchor(page, title, sel, log);
  }
  await shot(page, testInfo, "tur-2-bakiye");

  // 3) "Dene" adimi: istenen dugme kartin ve karartmanin altinda kalmaz, gercek dokunus gecer.
  await press(page, page.locator(".tour-card").getByRole("button", { name: /İleri/ }));
  await expect(cardTitle(page)).toHaveText("Sıradaki görev");
  await page.waitForTimeout(500);
  expect(await hitsThrough(page, "[data-tour='next-mission']")).toBe("oge");
  await checkAnchor(page, "next-mission", "[data-tour='next-mission']", log);
  await press(page, page.locator("[data-tour='next-mission']"));
  await page.waitForFunction(() => location.hash.includes("sefer/gorev/"), null, { timeout: 15_000 });
  await expect(cardTitle(page)).toHaveText("Olay dosyası: kurgu", { timeout: 15_000 });
  await shot(page, testInfo, "tur-3-senaryo");

  // 4) Sayfa yenilenince tur kaldigi adimdan surer.
  await page.reload();
  await expect(cardTitle(page)).toHaveText("Olay dosyası: kurgu", { timeout: 60_000 });

  // 5) Gorev dosyasi adimlari; istege bagli olanlar oge yoksa atlanir. "Göreve başla"ya kadar ilerle.
  for (let i = 0; i < 8 && (await cardTitle(page).textContent()) !== "Göreve başla"; i++) {
    const t = await cardTitle(page).textContent();
    const next = page.locator(".tour-card").getByRole("button", { name: /İleri|Atla/ });
    await press(page, next);
    await page.waitForFunction((prev) => document.querySelector(".tour-card .tour-title")?.textContent !== prev, t, { timeout: 10_000 });
  }
  await expect(cardTitle(page)).toHaveText("Göreve başla");
  await page.waitForTimeout(500);
  expect(await hitsThrough(page, "[data-tour='mission-start']")).toBe("oge");
  await checkAnchor(page, "mission-start", "[data-tour='mission-start']", log);
  await shot(page, testInfo, "tur-4-basla");
  await press(page, page.locator("[data-tour='mission-start']"));

  // 6) Oyun ekrani: kart dusman plakasini ortmez; tahtanin ortasi dokunulabilir kalir.
  await page.waitForFunction(() => location.hash.includes("/oyna/"), null, { timeout: 30_000 });
  await expect(cardTitle(page)).toHaveText("Karşındaki düşman", { timeout: 30_000 });
  await page.waitForTimeout(800);
  await checkAnchor(page, "Karşındaki düşman", ".nameplate.np-hasim .meta", log);
  const boardHit = await hitsThrough(page, "#main .bd");
  const boardOverlap = await overlap(page, "#main .bd");
  log.push({ step: "oyun", boardHit, boardOverlap });
  // Genis ve yatay ekranda tahtanin yaninda yer var: kart tahtaya hic binmez.
  if (!testInfo.project.name.match(/pixel|iphone$/)) expect(boardOverlap, "kart tahtaya biniyor").toBe(0);
  expect(boardHit, "tur kartı ya da karartma tahtanın ortasını örtüyor").toBe("oge");
  await shot(page, testInfo, "tur-5-oyun");

  // 7) Kapat ve "Nasil oynanir"dan yeniden ac.
  await press(page, page.locator(".tour-card").getByRole("button", { name: "Turu kapat" }));
  await expect(page.locator(".tour")).toHaveCount(0);
  await goto(page, "rehber");
  const start = page.locator("[data-tour='tour-start']");
  await start.waitFor({ timeout: 15_000 });
  await expect(page.locator(".ht-sec").first()).toBeVisible();
  await press(page, start);
  await expect(cardTitle(page)).toHaveText("Durum Odası'na hoş geldin");
  await shot(page, testInfo, "tur-6-yeniden");
  record(testInfo, { log });
});

/** Kart opak ve okunur: arka plan alfasi 1, kart ve atalarinin saydamligi 1, karta saydamlik animasyonu yok,
 *  baslik ve metin arka plana karsi en az 4.5:1 karsitlikta (#65). */
async function legible(page) {
  return page.evaluate(() => {
    const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }; };
    const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const card = document.querySelector(".tour-card");
    const bg = parse(getComputedStyle(card).backgroundColor);
    let opacity = 1;
    for (let n = card; n && n.nodeType === 1; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
    const fades = card.getAnimations().filter((a) => a.effect?.getKeyframes().some((k) => "opacity" in k)).length;
    const text = [".tour-title", ".tour-text"].map((s) => +ratio(parse(getComputedStyle(card.querySelector(s)).color), bg).toFixed(2));
    return { bgAlpha: bg.a, opacity, fades, text };
  });
}

for (const scheme of ["light", "dark"]) {
  test(`Tur kartı opak ve okunur (${scheme === "dark" ? "gece" : "gündüz"})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await readyProfile(page, testInfo);
    await goto(page, "sefer");
    await press(page, page.locator(".tour-offer").getByRole("button", { name: "Turu başlat" }));
    for (let step = 2; step <= 5; step++) {
      await press(page, page.locator(".tour-card").getByRole("button", { name: /İleri/ }));
      // tiklamanin hemen ardindan da (gecis sirasinda) kart opak kalmali
      for (const wait of [0, 400]) {
        await page.waitForTimeout(wait);
        const l = await legible(page);
        expect(l.bgAlpha, `adım ${step}: kart arka planı saydam`).toBe(1);
        expect(l.opacity, `adım ${step}: kart yarı saydam`).toBe(1);
        expect(l.fades, `adım ${step}: kartın saydamlığı oynatılıyor`).toBe(0);
        for (const r of l.text) expect(r, `adım ${step}: metin karşıtlığı düşük`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Tur acikken gelen bildirim (or. "Yeni sürüm var" / Yenile) kartin altinda kalmaz, dokunulabilir.
    await page.evaluate(() => import("/static/js/ui/overlays.js").then(({ toast }) =>
      toast("Deneme bildirimi", "info", { duration: 60_000, action: { label: "Tamam", run: () => {} } })));
    const t = page.locator(".toast", { hasText: "Deneme bildirimi" });
    await t.waitFor();
    await page.waitForTimeout(400);
    const hit = await t.getByRole("button", { name: "Tamam" }).evaluate((b) => {
      const r = b.getBoundingClientRect();
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!e && (e === b || b.contains(e));
    });
    expect(hit, "bildirim tur kartının altında kalıyor").toBe(true);
    // Karartma hedef disini gercekten karartir: dolgu alfasi yeterli.
    const shade = await page.evaluate(() => getComputedStyle(document.querySelector(".tour-shade path")).fill);
    const alpha = Number((shade.match(/[\d.]+/g) || [])[3] ?? 1);
    expect(alpha, "karartma çok zayıf").toBeGreaterThanOrEqual(scheme === "dark" ? 0.7 : 0.4);
    await shot(page, testInfo, `tur-okunur-${scheme}`);
  });
}

// #66: telefonda Sefer; suren oyun siradaki hedefse tek kart, tur teklifi kisa, harita ilk ekranda.
test("Sefer telefonda: tek görev kartı, harita ilk ekranda", async ({ page }, testInfo) => {
  test.skip((page.viewportSize()?.width || 0) >= 600, "yalnız telefon");
  await readyProfile(page, testInfo);
  await goto(page, "sefer");
  const offer = page.locator(".tour-offer");
  await offer.waitFor();
  expect((await offer.boundingBox()).height, "tur teklifi telefonda uzun").toBeLessThanOrEqual(72);
  await expect(offer.getByRole("button", { name: "Şimdi değil" })).toBeVisible();
  await press(page, page.locator("[data-tour='next-mission']"));
  await press(page, page.locator("[data-tour='mission-start']"));
  await page.waitForFunction(() => location.hash.includes("/oyna/"), null, { timeout: 30_000 });
  await goto(page, "sefer");
  const current = page.locator(".cp-current");
  await current.waitFor();
  await expect(current).toHaveClass(/is-running/);
  await expect(page.locator(".resume")).toHaveCount(0);
  await expect(current.getByRole("button", { name: "Göreve dön" })).toBeVisible();
  await expect(current.getByRole("button", { name: "Görev dosyası" })).toBeVisible();
  const layout = await page.evaluate(() => {
    const rail = document.querySelector(".rail")?.getBoundingClientRect();
    const bottom = rail && rail.top > innerHeight / 2 ? rail.top : innerHeight;
    const map = document.querySelector(".tm-stage").getBoundingClientRect();
    const home = document.querySelector(".wm-mark.home")?.getBoundingClientRect();
    return { mapTop: map.top, bottom, homeBottom: home?.bottom ?? 1e9 };
  });
  record(testInfo, { layout });
  expect(layout.mapTop, "harita ilk ekranda başlamıyor").toBeLessThan(layout.bottom - 160);
  expect(layout.homeBottom, "üs (Türkiye) ilk ekranda görünmüyor").toBeLessThanOrEqual(layout.bottom);
  await shot(page, testInfo, "sefer-telefon");
});

// Oyun sonu: once "Görev sonucu", ardindan "Sefer sonucu" kartini isaret eden "Oyun sonu özeti" (end-debrief).
test("Tur oyun sonunda sonucu ve özeti gösterir", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const log = [];
  await readyProfile(page, testInfo);
  await goto(page, "sefer");
  await press(page, page.locator(".tour-offer").getByRole("button", { name: "Turu başlat" }));
  // Kurulum: tur adimlarini beklemeden gorev baslatilir (telefonda ilk adimin karti dugmenin ustunde
  // olabilir; dokunarak gecis ana testte denetlenir), bu yuzden tiklama dogrudan ogeye gonderilir.
  await page.locator("[data-tour='next-mission']").evaluate((b) => b.click());
  await page.locator("[data-tour='mission-start']").evaluate((b) => b.click());
  await page.waitForFunction(() => location.hash.includes("/oyna/"), null, { timeout: 30_000 });
  const resign = page.locator("button.ps-resign");
  await resign.waitFor({ timeout: 30_000 });
  await press(page, resign);
  await press(page, resign);
  await expect(cardTitle(page)).toHaveText("Görev sonucu", { timeout: 30_000 });
  await press(page, page.locator(".tour-card").getByRole("button", { name: /Anladım/ }));
  await expect(cardTitle(page)).toHaveText("Oyun sonu özeti", { timeout: 15_000 });
  await page.waitForTimeout(1200);
  await checkAnchor(page, "Oyun sonu özeti", "[data-tour='end-debrief']", log);
  await shot(page, testInfo, "tur-oyun-sonu-ozet");
  record(testInfo, { log });
});

// #77: Ileri'ye hizli art arda basilinca onceki adimin yumusak kaydirmasi yeni adimin hedefini ekran disina itmez.
test("Tur: İleri'ye hızlı basınca hedef ekranda kalır", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const log = [];
  await readyProfile(page, testInfo);
  await goto(page, "sefer");
  await press(page, page.locator(".tour-offer").getByRole("button", { name: "Turu başlat" }));
  /** Baslik "until" olana dek Ileri/Atla; her basista yalniz baslik degisimini bekler, kaydirmayi beklemez.
   *  Okuma ve basis tek adimda: hedef baslik geldikten sonra fazladan basis gitmez. */
  async function rush(until) {
    for (let i = 0; i < 12; i++) {
      const t = await page.evaluate((u) => {
        const title = document.querySelector(".tour-card .tour-title")?.textContent;
        if (title === u) return null;
        [...document.querySelectorAll(".tour-actions button")].find((b) => /İleri|Atla/.test(b.textContent))?.click();
        return title;
      }, until);
      if (t === null) break;
      await page.waitForFunction((prev) => document.querySelector(".tour-card .tour-title")?.textContent !== prev, t, { timeout: 10_000 });
    }
    await expect(cardTitle(page)).toHaveText(until);
  }
  await rush("Puan bakiyesi");
  await page.waitForTimeout(1500);
  await checkAnchor(page, "hızlı: Puan bakiyesi", "a.cp-balance", log);
  await rush("Sıradaki görev");
  await page.waitForTimeout(1500);
  await checkAnchor(page, "hızlı: Sıradaki görev", "[data-tour='next-mission']", log);
  await page.locator("[data-tour='next-mission']").evaluate((b) => b.click());
  await expect(cardTitle(page)).toHaveText("Olay dosyası: kurgu", { timeout: 15_000 });
  await rush("Göreve başla");
  await page.waitForTimeout(1500);
  await checkAnchor(page, "hızlı: Göreve başla", "[data-tour='mission-start']", log);
  expect(await hitsThrough(page, "[data-tour='mission-start']")).toBe("oge");
  record(testInfo, { log });
});

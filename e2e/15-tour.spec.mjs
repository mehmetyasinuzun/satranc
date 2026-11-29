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
  expect(fit.ringOff, `${title}: halka ögeyle hizalı değil`).toBeLessThan(3);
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

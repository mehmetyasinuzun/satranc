// 9. Kabuk ve gorsel kusurlar icin gerileme testleri (P21): #28 gecis girdiyi yutmaz, #30 haritanin
// ustunden sayfa kayar, #31 guvenli alanlar, #32 tarayici yazi boyutu, #33 dokunma hedefleri,
// #34 klavye acikken bildirim odaktaki alanin ustune binmez. Bunlar "sert" denetimlerdir: kusur
// geri gelirse test duser. Ekran goruntuleri e2e-output/shots/<profil>/ altinda.

import { test, expect } from "@playwright/test";
import { auditLayout, goto, isTouch, readyProfile, record, shot } from "./helpers.mjs";

const chromium = (testInfo) => testInfo.project.name.startsWith("chromium");

test("#28 Sayfa geçişi dokunuşu yutmaz", async ({ page }, testInfo) => {
  await readyProfile(page, testInfo);
  await goto(page, "pano");
  await page.waitForTimeout(600);
  // a) Gecis animasyonu surerken yeni ekranin basligina isabet testi: belge her an dokunulabilir olmali.
  const probe = await page.evaluate(async () => {
    location.hash = "#/dusmanlar";
    const t0 = performance.now();
    const hits = [];
    let animating = false;
    while (performance.now() - t0 < 900) {
      await new Promise((r) => requestAnimationFrame(r));
      const vt = document.getAnimations().some((a) => String(a.effect?.pseudoElement || "").includes("view-transition"));
      const view = document.querySelector("#main > .view-dusmanlar");
      const entering = vt || !!view?.getAnimations().some((a) => a.playState === "running");
      animating ||= entering;
      const title = view?.querySelector(".view-title, .adv-search input");
      if (!title || !entering) continue;
      const r = title.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      hits.push(hit === document.documentElement ? "html" : hit?.closest(".view") ? "view" : hit?.tagName || "yok");
    }
    return { animating, hits };
  });
  // b) Gercek girdi: Sefer acilir acilmaz ana dugmeye dokun/tikla; gorev dosyasi acilmali.
  await goto(page, "pano");
  await page.waitForTimeout(400);
  await page.evaluate(() => { location.hash = "#/sefer"; });
  const go = page.locator(".cp-current .btn.primary");
  await go.waitFor({ state: "attached", timeout: 20_000 });
  const touch = isTouch(testInfo);
  if (touch) await go.tap({ timeout: 5_000 }); else await go.click({ timeout: 5_000 });
  const opened = await page.waitForFunction(() => location.hash.includes("sefer/gorev/"), null, { timeout: 8_000 }).then(() => true, () => false);
  await shot(page, testInfo, "gecis-sirasinda-dokunus");
  record(testInfo, { probe, opened });
  expect(probe.hits.filter((x) => x !== "view"), "geçiş sırasında dokunuş yeni ekrana gitmeli").toEqual([]);
  expect(opened, "ekran açılır açılmaz yapılan dokunuş yutuldu").toBe(true);
});

test("#30 Telefonda haritanın üstünden sayfa kayar", async ({ page }, testInfo) => {
  test.skip(!(isTouch(testInfo) && chromium(testInfo)), "Dokunmatik kaydırma hareketi yalnız Chromium'da üretilebiliyor");
  await readyProfile(page, testInfo);
  await goto(page, "sefer");
  const map = page.locator(".wm").first();
  await map.waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1200);
  const touchAction = await map.evaluate((el) => getComputedStyle(el).touchAction);
  const box = await map.boundingBox();
  const before = await page.evaluate(() => document.getElementById("main").scrollTop + scrollY);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.synthesizeScrollGesture", { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height * 0.8),
    yDistance: -Math.round(box.height * 0.5), gestureSourceType: "touch", speed: 800 });
  await cdp.detach();
  await page.waitForTimeout(400);
  const moved = (await page.evaluate(() => document.getElementById("main").scrollTop + scrollY)) - before;
  await shot(page, testInfo, "harita-ustunden-kaydirma");
  record(testInfo, { touchAction, moved });
  expect(touchAction).toContain("pan-y");
  expect(moved, "tek parmakla yukarı kaydırma sayfayı kaydırmalı").toBeGreaterThan(20);
});

test("#31 Güvenli alanlar dört kenarda", async ({ page }, testInfo) => {
  await readyProfile(page, testInfo);
  const sides = await page.evaluate(() => {
    const found = new Set();
    const walk = (rules) => {
      for (const r of rules) {
        if (r.cssRules && !r.selectorText) walk(r.cssRules);
        else for (const m of r.cssText?.matchAll(/safe-area-inset-(top|bottom|left|right)/g) || []) found.add(m[1]);
      }
    };
    for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { /* */ } }
    return [...found].sort();
  });
  record(testInfo, { sides });
  expect(sides).toEqual(["bottom", "left", "right", "top"]);
});

test("#32 Tarayıcı yazı boyutu ve %200 metin", async ({ page }, testInfo) => {
  test.skip(!chromium(testInfo), "Varsayılan yazı boyutu yalnız Chromium'da (CDP) değiştirilebiliyor");
  await readyProfile(page, testInfo);
  await goto(page, "pano");
  await page.waitForTimeout(800);
  const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  const before = await size();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await page.waitForTimeout(400);
  const after = await size();
  const audits = {};
  for (const view of ["pano", "sefer", "dusmanlar", "dusmanlar/G0059", "vaka"]) {
    await goto(page, view);
    await page.waitForTimeout(1200);
    const a = await auditLayout(page);
    audits[view] = { hscroll: a.hscroll, overflowing: a.overflowing.slice(0, 4) };
    await shot(page, testInfo, `metin-200-${view}`, { fullPage: false });
  }
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
  await cdp.detach();
  record(testInfo, { before, after, audits });
  expect(after / before, "gövde yazısı tarayıcı tercihiyle büyümeli").toBeGreaterThanOrEqual(1.9);
  for (const [view, a] of Object.entries(audits)) {
    expect(a.hscroll, `${view}: %200 metinde yana kayma`).toBe(false);
    expect(a.overflowing, `${view}: %200 metinde ekrandan taşan metin`).toEqual([]);
  }
});

test("#33 Şerit düğmeleri dokunmatikte 44×44", async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), "Yalnız dokunmatik profiller");
  await readyProfile(page, testInfo);
  await goto(page, "pano");
  await page.waitForTimeout(600);
  const small = await page.evaluate(() => [...document.querySelectorAll("#strip button, #strip a")]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.width < 43.5 || r.height < 43.5); })
    .map((el) => { const r = el.getBoundingClientRect(); return `${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)} ${Math.round(r.width)}×${Math.round(r.height)}`; }));
  await shot(page, testInfo, "serit-dokunma-hedefleri");
  record(testInfo, { small });
  expect(small).toEqual([]);
});

test("#34 Klavye açıkken bildirim odaktaki alanı örtmez", async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), "Sanal klavye yalnız dokunmatikte taklit ediliyor");
  await readyProfile(page, testInfo);
  const start = page.viewportSize();
  await goto(page, "dusmanlar");
  const input = page.locator(".adv-search input");
  await input.waitFor({ timeout: 15_000 });
  await input.tap();
  const kb = Math.round(start.height * (start.width > start.height ? 0.55 : 0.42));
  await page.setViewportSize({ width: start.width, height: start.height - kb });
  await page.waitForTimeout(400);
  await page.evaluate(async () => { (await import("/static/js/ui/overlays.js")).toast("Deneme bildirimi: klavye açık", "info"); });
  await page.waitForTimeout(500);
  const covered = await page.evaluate(() => {
    const el = document.activeElement;
    const r = el.getBoundingClientRect();
    const pts = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5]].map(([fx, fy]) => document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy));
    return pts.filter((hit) => hit && hit !== el && !el.contains(hit)).map((hit) => hit.className || hit.tagName);
  });
  await shot(page, testInfo, "klavye-acik-bildirim");
  await page.setViewportSize(start);
  record(testInfo, { covered });
  expect(covered, "bildirim ya da başka öğe odaktaki arama kutusunu örtüyor").toEqual([]);
});

// 2. Ilk acilistan ilk goreve: profil kur, Sefer'i ac, ilk gorev brifingi, brifing vakasi, goreve basla.

import { test, expect } from "@playwright/test";
import { Findings, auditLayout, boardGeom, isTouch, onboard, openApp, press, record, shot, watchConsole } from "./helpers.mjs";

test("İlk açılıştan ilk göreve", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const t = {};
  let s = Date.now();
  await openApp(page);
  t.boot = Date.now() - s;
  shots.push(await shot(page, testInfo, "1-kurulum"));
  s = Date.now();
  await onboard(page, testInfo, "Saha Analisti");
  t.onboarding = Date.now() - s;
  shots.push(await shot(page, testInfo, "2-oyna"));

  // Sefer: ana gezintideki Oyna kapisindan (bes kapi her genislikte gorunur, arkasinda menu yoktur).
  const doors = page.locator(".rail a:visible:not(.brand)");
  f.check(await page.locator('.rail a[data-door="satranc"]').isVisible(), "yuksek", "Satranç kapısı görünmüyor");
  f.check((await doors.count()) >= 5, "yuksek", "Ana gezintide beş kapı yok");
  await press(page, page.locator('.rail a[data-door="oyna"]'));
  await page.waitForFunction(() => /#\/sefer/.test(location.hash), null, { timeout: 20_000 });
  // Siradaki gorev kartinin ana dugmesi (metni anlati calismasiyla degisebiliyor: "Brifinge geç", "Görev dosyası").
  const brief = page.locator(".cp-current .btn.primary").first();
  await expect(brief).toBeVisible({ timeout: 20_000 });
  shots.push(await shot(page, testInfo, "3-sefer"));
  const seferAudit = await auditLayout(page, { minTarget: isTouch(testInfo) ? 44 : 0 });
  f.check(!seferAudit.hscroll, "yuksek", `Sefer: sayfa yana kayıyor (${seferAudit.scrollWidth} > ${seferAudit.width})`);

  await press(page, brief);
  await page.waitForFunction(() => /sefer\/gorev\//.test(location.hash), null, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Göreve (başla|dön)/ }).first()).toBeVisible({ timeout: 20_000 });
  shots.push(await shot(page, testInfo, "4-brifing", { fullPage: true }));

  const option = page.locator(".cs-option:not(:disabled)").first();
  const hasCase = await option.waitFor({ timeout: 10_000 }).then(() => true, () => false);
  f.check(hasCase, "orta", "Brifingde vaka sorusu yok");
  if (hasCase) {
    await option.scrollIntoViewIfNeeded();
    await press(page, option);
    await expect(page.locator(".cs-result .notice")).toBeVisible({ timeout: 15_000 });
    shots.push(await shot(page, testInfo, "5-vaka-cevabi"));
  }
  const briefAudit = await auditLayout(page, { minTarget: isTouch(testInfo) ? 44 : 0 });
  f.check(!briefAudit.hscroll, "yuksek", `Brifing: sayfa yana kayıyor (${briefAudit.scrollWidth} > ${briefAudit.width})`);

  const start = page.getByRole("button", { name: /Göreve (başla|dön)/ }).first();
  await start.scrollIntoViewIfNeeded();
  await press(page, start);
  await page.waitForFunction(() => /oyna\/\d+/.test(location.hash), null, { timeout: 30_000 });
  await page.waitForFunction(() => ["mine", "plan"].includes(document.querySelector(".play-layout")?.dataset.state), null, { timeout: 30_000 });
  const g = await boardGeom(page);
  const vp = page.viewportSize();
  f.check(g && g.x >= -1 && g.x + g.w <= vp.width + 1 && g.y + g.h <= vp.height + 1, "yuksek",
    `Görev açılınca tahta ekrana sığmıyor (${JSON.stringify(g)} / ${vp.width}x${vp.height})`);
  shots.push(await shot(page, testInfo, "6-gorev"));
  const playAudit = await auditLayout(page, { minTarget: isTouch(testInfo) ? 44 : 0 });
  f.check(!playAudit.hscroll, "yuksek", `Görev ekranı yana kayıyor (${playAudit.scrollWidth} > ${playAudit.width})`);

  const errors = log.errors;
  f.check(!errors.length, "orta", `Konsol hataları: ${errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { metrics: t, audits: { sefer: seferAudit, brief: briefAudit, play: playAudit }, errors, shots, findings: f.items });
});

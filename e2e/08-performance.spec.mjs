// 8. Basarim: hamle animasyonu ve harita kaydirmasi sirasinda kare sureleri (telefonlarda; Chromium'da
// CPU 4x yavaslatma), sayfa agirligi ve etkilesime hazir olma suresi tarayici basina (01'deki olcumlerle birlikte).

import { test } from "@playwright/test";
import {
  Findings, goto, isTouch, openGame, readyProfile, record, shot, startFrameProbe, stopFrameProbe, tapSquare,
} from "./helpers.mjs";

async function throttle(page, testInfo, rate) {
  if (!testInfo.project.name.startsWith("chromium")) return null;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  return cdp;
}

/** Haritayi bir parmak/fareyle surukle (bos alandan, isaretlerden uzak). */
async function panMap(page, testInfo, el) {
  const box = await el.boundingBox();
  const a = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.82 };
  const b = { x: a.x - box.width * 0.35, y: a.y - box.height * 0.3 };
  if (testInfo.project.name.startsWith("chromium") && isTouch(testInfo)) {
    const cdp = await page.context().newCDPSession(page);
    const pt = (p) => [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(a) });
    for (let i = 1; i <= 30; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt({ x: a.x + ((b.x - a.x) * i) / 30, y: a.y + ((b.y - a.y) * i) / 30 }) });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    return "cdp-touch";
  }
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) {
    await page.mouse.move(a.x + ((b.x - a.x) * i) / 30, a.y + ((b.y - a.y) * i) / 30);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  return "mouse";
}

test("Başarım", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const shots = [];
  const metrics = {};
  await readyProfile(page, testInfo);
  const rate = isTouch(testInfo) ? 4 : 1;

  // a) Hamle animasyonu: 1.e4 ve motorun yaniti animasyonu boyunca kare sureleri
  await openGame(page, { mode: "free", movetime_ms: 200 });
  const cdp = await throttle(page, testInfo, rate);
  await startFrameProbe(page);
  await tapSquare(page, testInfo, "e2");
  await tapSquare(page, testInfo, "e4");
  await page.waitForFunction(() => ["mine", "plan"].includes(document.querySelector(".play-layout")?.dataset.state)
    && document.getElementById("cmd-last")?.textContent.trim(), null, { timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(800);
  metrics.moveAnimation = { cpuThrottle: cdp ? rate : "yok", ...(await stopFrameProbe(page)) };
  if (cdp) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  // b) Harita kaydirmasi (Sefer)
  await goto(page, "sefer");
  const map = page.locator(".wm").first();
  const hasMap = await map.waitFor({ timeout: 15_000 }).then(() => true, () => false);
  if (hasMap) {
    await map.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1200);
    const scrollBefore = await page.evaluate(() => document.getElementById("main").scrollTop + scrollY);
    if (cdp) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await startFrameProbe(page);
    const method = await panMap(page, testInfo, map);
    await page.waitForTimeout(600);
    metrics.mapPan = { method, cpuThrottle: cdp ? rate : "yok", ...(await stopFrameProbe(page)) };
    if (cdp) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    metrics.mapPan.pageScrolled = (await page.evaluate(() => document.getElementById("main").scrollTop + scrollY)) - scrollBefore;
    shots.push(await shot(page, testInfo, "harita-kaydirildi"));
    // Dikey kaydirma girisimi haritanin ustunden: telefonda sayfa kayabiliyor mu?
    if (isTouch(testInfo) && testInfo.project.name.startsWith("chromium")) {
      const box = await map.boundingBox();
      const before = await page.evaluate(() => document.getElementById("main").scrollTop + scrollY);
      const c2 = await page.context().newCDPSession(page);
      const x = box.x + box.width * 0.5;
      const y0 = box.y + box.height * 0.85;
      await c2.send("Input.synthesizeScrollGesture", { x: Math.round(x), y: Math.round(y0), yDistance: -Math.round(box.height * 0.6), gestureSourceType: "touch", speed: 800 });
      await c2.detach();
      await page.waitForTimeout(400);
      const moved = (await page.evaluate(() => document.getElementById("main").scrollTop + scrollY)) - before;
      metrics.mapSwipeScrollsPage = moved;
      const vp = page.viewportSize();
      f.check(moved > 20 || box.height < vp.height * 0.4, "orta",
        `Telefonda harita (${Math.round(box.height)}px, ekranın %${Math.round((box.height / vp.height) * 100)}'i) üstünden yukarı kaydırma sayfayı kaydırmıyor (touch-action: none); haritanın dışından kaydırmak gerekiyor`);
    }
  }

  // c) Bellek ve kaynaklar (Chromium)
  if (testInfo.project.name.startsWith("chromium")) {
    const c3 = await page.context().newCDPSession(page);
    await c3.send("Performance.enable");
    const { metrics: m } = await c3.send("Performance.getMetrics");
    const pick = Object.fromEntries(m.filter((x) => ["JSHeapUsedSize", "Nodes", "LayoutCount", "RecalcStyleCount", "TaskDuration"].includes(x.name)).map((x) => [x.name, x.value]));
    metrics.chromium = { jsHeapMiB: +(pick.JSHeapUsedSize / 1048576).toFixed(1), nodes: pick.Nodes, layouts: pick.LayoutCount, taskSec: +pick.TaskDuration.toFixed(1) };
    await c3.detach();
  }
  const ma = metrics.moveAnimation;
  f.check(ma.p95Ms <= 50, "orta", `Hamle animasyonunda kare süresi p95 ${ma.p95Ms} ms (CPU ${ma.cpuThrottle}x), ${ma.over50ms} kare 50 ms üstü`);
  if (metrics.mapPan) f.check(metrics.mapPan.p95Ms <= 50, "orta", `Harita kaydırmada kare süresi p95 ${metrics.mapPan.p95Ms} ms (CPU ${metrics.mapPan.cpuThrottle}x), ${metrics.mapPan.over50ms} kare 50 ms üstü`);
  record(testInfo, { metrics, shots, findings: f.items });
});

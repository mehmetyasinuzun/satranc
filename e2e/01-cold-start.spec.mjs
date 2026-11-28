// 1. Soguk acilis: hazir olma suresi, SharedArrayBuffer, konsol hatalari, service worker, yeni surum bildirimi.

import { test, expect } from "@playwright/test";
import { Findings, LIVE, api, openApp, record, shot, waitApp, watchConsole } from "./helpers.mjs";
import { serve, servedRoot } from "./serve.mjs";

test("Soğuk açılış", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const bytes = { total: 0, count: 0 };
  page.on("response", async (res) => {
    const len = Number(res.headers()["content-length"] || 0);
    bytes.total += len;
    bytes.count += 1;
  });
  const timing = await openApp(page);
  const env = await page.evaluate(() => ({
    isolated: globalThis.crossOriginIsolated,
    sab: typeof SharedArrayBuffer !== "undefined",
    cores: navigator.hardwareConcurrency,
    ua: navigator.userAgent,
    nav: performance.getEntriesByType("navigation")[0]?.toJSON?.(),
  }));
  expect(env.isolated, "crossOriginIsolated").toBe(true);
  expect(env.sab, "SharedArrayBuffer").toBe(true);
  await expect(page.locator(".onb"), "ilk açılışta profil kurulumu görünür").toBeVisible();
  const shots = [await shot(page, testInfo, "ilk-ekran")];

  // Motor: ilk konum analizi (Stockfish isciklerini ayaga kaldirir).
  const t = Date.now();
  const res = await api(page, "POST", "/api/analyze/position",
    { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", profile: "scan" });
  const engineFirst = Date.now() - t;
  expect(res.ok, `konum analizi: ${res.error}`).toBe(true);
  expect(res.data.lines.length).toBeGreaterThan(0);

  // Service worker kaydi.
  const sw = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return { supported: false };
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 60_000))]);
    return { supported: true, active: Boolean(reg?.active), scope: reg?.scope };
  });
  f.check(sw.supported && sw.active, "yuksek", `Service worker etkinleşmedi: ${JSON.stringify(sw)}`);

  const transfer = await page.evaluate(() => performance.getEntriesByType("resource")
    .reduce((a, e) => ({ transfer: a.transfer + (e.transferSize || 0), decoded: a.decoded + (e.decodedBodySize || 0), n: a.n + 1 }),
      { transfer: 0, decoded: 0, n: 0 }));

  const errors = log.errors.filter((e) => !/favicon/.test(e));
  f.check(!errors.length, "orta", `Konsol hataları: ${errors.slice(0, 5).join(" | ")}`);
  record(testInfo, {
    metrics: { domReadyMs: timing.domReady, appReadyMs: timing.appReady, engineFirstAnalysisMs: engineFirst,
      responses: bytes.count, headerBytesMiB: +(bytes.total / 1048576).toFixed(1),
      resourceDecodedMiB: +(transfer.decoded / 1048576).toFixed(1), resources: transfer.n, cores: env.cores },
    sw, errors, warnings: log.warnings.slice(0, 20), shots, findings: f.items,
  });
});

test("Yeni sürüm bildirimi", async ({ browser }, testInfo) => {
  test.skip(LIVE, "Yayındaki sitede yeni sürüm üretilemez; yalnız yerelde.");
  const f = new Findings(testInfo);
  // Ayri bir sunucu kopyasi: sw.js surumu degistirilebilir; ayri baglam = ayri koken ve depo.
  const server = await serve({ port: 0, root: servedRoot() });
  const context = await browser.newContext({ ...testInfo.project.use, baseURL: server.url });
  const page = await context.newPage();
  const log = watchConsole(page);
  try {
    await openApp(page, server.url + "/");
    const first = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      // Ilk kurulumda sayfa henuz kontrol altinda degil; kontrol icin bir yenileme gerekir.
      return { active: Boolean(reg.active), controlled: Boolean(navigator.serviceWorker.controller) };
    });
    expect(first.active).toBe(true);
    await page.reload();
    await waitApp(page);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 30_000 });
    server.setSwTag("e2e2");
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
    const toast = page.locator("#toasts").getByText("Yeni sürüm var.");
    const shown = await toast.waitFor({ timeout: 90_000 }).then(() => true, () => false);
    const shots = [await shot(page, testInfo, "yeni-surum")];
    f.check(shown, "yuksek", "Yeni sürüm yayınlanınca 'Yeni sürüm var.' bildirimi çıkmadı");
    let reloaded = false;
    if (shown) {
      const nav = page.waitForEvent("framenavigated", { timeout: 30_000 }).then(() => true, () => false);
      await page.locator("#toasts").getByRole("button", { name: "Yenile" }).click();
      reloaded = await nav;
      f.check(reloaded, "yuksek", "'Yenile' sayfayı yeni sürümle yeniden yüklemedi");
      if (reloaded) {
        await waitApp(page);
      }
    }
    const after = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const url = reg?.active?.scriptURL;
      return { waiting: Boolean(reg?.waiting), url };
    }).catch((e) => ({ error: e.message }));
    f.check(!after.waiting, "orta", "Yenilemeden sonra hâlâ bekleyen service worker var");
    shots.push(await shot(page, testInfo, "yenilendi"));
    record(testInfo, { shown, reloaded, after, errors: log.errors, shots, findings: f.items });
  } finally {
    await context.close();
    await server.close();
  }
});

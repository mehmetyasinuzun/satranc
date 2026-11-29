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
      // #87: bildirim kalici. Arkasindan dort siradan bildirim gelir; yigin en cok 3, guncelleme bildirimi kalir.
      await page.evaluate(async () => {
        const { toast } = await import("/static/js/ui/overlays.js");
        for (const t of ["Kayıt tamamlandı.", "Başarım açıldı.", "Görev güncellendi.", "Puan eklendi."]) toast(t, "success", { duration: 60_000 });
      });
      await page.waitForTimeout(400);
      const stack = await page.evaluate(() => {
        const items = [...document.querySelectorAll("#toasts .toast:not(.leaving)")];
        const box = document.getElementById("toasts").getBoundingClientRect();
        return { n: items.length, texts: items.map((t) => t.textContent),
          inView: items.every((t) => { const r = t.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1; }),
          overflow: document.documentElement.scrollWidth > innerWidth + 1 || box.height > innerHeight };
      });
      expect(stack.n, `yığın: ${stack.texts.join(" | ")}`).toBeLessThanOrEqual(3);
      expect(stack.texts.filter((t) => t.includes("Yeni sürüm var.")), "güncelleme bildirimi kalır").toHaveLength(1);
      expect(stack.inView && !stack.overflow, "yığın ekranda, taşmıyor").toBe(true);
      await expect(page.locator("#toasts").getByRole("button", { name: "Yenile" })).toBeVisible();
      // Ikinci guncelleme (daha yeni surum): yeni bildirim acilmaz, mevcut olan en yeni worker'a baglanir.
      const firstWaiting = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.scriptURL);
      server.setSwTag("e2e3");
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        const before = reg.waiting;
        await reg.update();
        for (let i = 0; i < 600 && (!reg.waiting || reg.waiting === before); i++) await new Promise((r) => setTimeout(r, 100));
      });
      expect(firstWaiting).toBeTruthy();
      await page.waitForTimeout(400);
      await expect(page.locator("#toasts").getByText("Yeni sürüm var."), "tek güncelleme bildirimi").toHaveCount(1);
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
    // #87: tek bildirimin "Yenile"si en yeni surume gecirir (eski, artik gecersiz worker'a degil).
    expect(reloaded, "'Yenile' sayfayı yeniden yükledi").toBe(true);
    expect(await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("satranc-"))), "etkin sürüm en yenisi")
      .toEqual([expect.stringMatching(/-e2e3$/)]);
    shots.push(await shot(page, testInfo, "yenilendi"));
    record(testInfo, { shown, reloaded, after, errors: log.errors, shots, findings: f.items });
  } finally {
    await context.close();
    await server.close();
  }
});

// #79: ilk ziyarette sayfa henuz denetimsizken kurulan worker clients.claim ile sayfayi sonradan
// denetler. O oturumda ikinci bir worker kurulsa bile (yaris: sunucudaki sw.js tam bu sirada
// degisti) yeni profilin tanitimi bildirimle ortulmemeli; bildirim bir sonraki acilista gelir.
test("İlk ziyarette yeni sürüm bildirimi çıkmaz", async ({ browser }, testInfo) => {
  test.skip(LIVE, "Yayındaki sitede yeni sürüm üretilemez; yalnız yerelde.");
  const server = await serve({ port: 0, root: servedRoot() });
  const context = await browser.newContext({ ...testInfo.project.use, baseURL: server.url });
  const page = await context.newPage();
  try {
    await openApp(page, server.url + "/");
    await expect(page.locator(".onb")).toBeVisible();
    // Ilk worker etkinlesir ve clients.claim ile sayfayi denetler (yenileme yok).
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 60_000 });
    // Ayni oturumda ikinci worker: sunucudaki surum degisir, guncelleme denetimi onu kurar.
    server.setSwTag("ilk-ziyaret");
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
      for (let i = 0; i < 600 && !reg.waiting; i++) await new Promise((r) => setTimeout(r, 100));
    });
    expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting)),
      "ikinci worker kurulup beklemede").toBe(true);
    const toast = page.locator("#toasts").getByText("Yeni sürüm var.");
    await page.waitForTimeout(1500);
    await expect(toast, "ilk ziyarette güncelleme bildirimi").toHaveCount(0);
    await expect(page.locator(".onb")).toBeVisible();
    // Sonraki acilista sayfa zaten denetimde ve bekleyen worker var: bildirim simdi gelir.
    await page.reload();
    await waitApp(page);
    await expect(toast, "sonraki açılışta bildirim").toBeVisible({ timeout: 30_000 });
    await shot(page, testInfo, "ilk-ziyaret-sonraki-acilis");
  } finally {
    await context.close();
    await server.close();
  }
});

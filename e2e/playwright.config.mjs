// Gercek tarayici testleri: WebKit (Safari motoru), Firefox, Chromium; telefon, tablet, masaustu.
// Yerelde dist/ e2e/serve.mjs ile COOP/COEP basliklariyla sunulur.
// E2E_URL verilirse (ornegin yayindaki site) sunucu acilmaz, testler o adrese gider; veri yalniz
// test tarayicisinin kendi deposuna yazilir.

import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT || 8797);
const LIVE = process.env.E2E_URL?.replace(/\/$/, "");
// E2E_OUT: cikti klasoru (varsayilan e2e-output); ayni anda iki calistirma birbirinin ciktisini silmesin.
export const OUT = process.env.E2E_OUT || "e2e-output";

// E2E_CHROMIUM: Playwright'in kendi surumu yerine kurulu bir Chromium'un yolu.
const chromium = process.env.E2E_CHROMIUM ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM } } : {};
const touch = (device) => ({ ...device, hasTouch: true, isMobile: device.isMobile ?? true });

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.mjs$/,
  outputDir: `../${OUT}/artifacts`,
  // Her sayfa kendi Pyodide'ini ve motor isciklerini acar: bellek icin isci sayisi sinirli.
  // Yayindaki sitede ayni anda cok WebKit sayfasi indirirken baglanti kopabiliyor (bkz. rapor): 2 isci.
  workers: Number(process.env.E2E_WORKERS || (LIVE ? 2 : 3)),
  fullyParallel: true,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  // Yayinda ag kesintisi (WebKit "network connection was lost") bir test hatasi degil: bir kez yeniden denenir,
  // ozet matriste "(tekrar)" diye gorunur.
  retries: LIVE ? 1 : 0,
  reporter: [["list"], ["./summary-reporter.mjs"], ["html", { outputFolder: `../${OUT}/html`, open: "never" }]],
  use: {
    baseURL: LIVE || `http://127.0.0.1:${PORT}`,
    locale: "tr-TR",
    timezoneId: "Europe/Istanbul",
    serviceWorkers: "allow",
    // Izler disk doldurur (bir yayin kosusu ~6 GB); gerekirse E2E_TRACE=retain-on-failure.
    trace: process.env.E2E_TRACE || "off",
    video: "off",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
  },
  webServer: LIVE ? undefined : {
    command: `node e2e/serve.mjs ${PORT} --snapshot`,
    cwd: "..",
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
  projects: [
    { name: "webkit-iphone", use: { ...devices["iPhone 15"] } },
    { name: "webkit-iphone-land", use: { ...devices["iPhone 15 landscape"] } },
    { name: "webkit-ipad", use: { ...touch(devices["iPad Pro 11"]) } },
    { name: "chromium-pixel", use: { ...devices["Pixel 7"], ...chromium } },
    { name: "firefox-desktop", use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 800 } } },
    { name: "chromium-1280", use: { ...devices["Desktop Chrome"], ...chromium, viewport: { width: 1280, height: 800 } } },
    { name: "chromium-1920", use: { ...devices["Desktop Chrome"], ...chromium, viewport: { width: 1920, height: 1080 } } },
  ],
});

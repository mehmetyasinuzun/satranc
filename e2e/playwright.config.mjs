// Gercek tarayici testleri: WebKit (Safari motoru), Firefox, Chromium; telefon, tablet, masaustu.
// Yerelde dist/ e2e/serve.mjs ile COOP/COEP basliklariyla sunulur.
// E2E_URL verilirse (ornegin yayindaki site) sunucu acilmaz, testler o adrese gider; veri yalniz
// test tarayicisinin kendi deposuna yazilir.

import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT || 8797);
const LIVE = process.env.E2E_URL?.replace(/\/$/, "");
export const OUT = "e2e-output";

const touch = (device) => ({ ...device, hasTouch: true, isMobile: device.isMobile ?? true });

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.mjs$/,
  outputDir: `../${OUT}/artifacts`,
  // Her sayfa kendi Pyodide'ini ve motor isciklerini acar: bellek icin isci sayisi sinirli.
  workers: Number(process.env.E2E_WORKERS || 3),
  fullyParallel: true,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"], ["./summary-reporter.mjs"], ["html", { outputFolder: `../${OUT}/html`, open: "never" }]],
  use: {
    baseURL: LIVE || `http://127.0.0.1:${PORT}`,
    locale: "tr-TR",
    timezoneId: "Europe/Istanbul",
    serviceWorkers: "allow",
    trace: "retain-on-failure",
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
    { name: "chromium-pixel", use: { ...devices["Pixel 7"] } },
    { name: "firefox-desktop", use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 800 } } },
    { name: "chromium-1280", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "chromium-1920", use: { ...devices["Desktop Chrome"], viewport: { width: 1920, height: 1080 } } },
  ],
});

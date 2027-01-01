// Ortak yardimcilar: uygulamayi acmak, profil kurmak, tahtaya gercek girdiyle hamle yapmak,
// ekran goruntusu ve olcum kaydetmek, yerlesim denetimi.

import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = join(ROOT, process.env.E2E_OUT || "e2e-output");
export const LIVE = Boolean(process.env.E2E_URL);

export const MATE_IN_ONE = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"; // Ra8#
export const MISSION_FEN = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"; // 2.Fa6 tahmin sorusu getirir
export const MIDDLE_FEN = "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8";
export const PROMO_FEN = "8/P5k1/8/8/8/8/6K1/8 w - - 0 1"; // a7-a8 terfi

const TR = { ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", Ö: "o", Ş: "s", Ü: "u", â: "a", î: "i", û: "u" };
const slug = (s) => s.replace(/[çğıİöşüÇĞÖŞÜâîû]/g, (c) => TR[c]).replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").toLowerCase();

/** Konsol hatalarini ve yakalanmamis istisnalari toplar. */
export function watchConsole(page) {
  const errors = [];
  const warnings = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
    else if (msg.type() === "warning") warnings.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  return { errors, warnings };
}

/** Ekran goruntusu: e2e-output/shots/<proje>/<senaryo>--<ad>.png; tam yolu doner. */
export async function shot(page, testInfo, name, opts = {}) {
  const dir = join(OUT, "shots", testInfo.project.name);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${slug(testInfo.title)}--${slug(name)}.png`);
  await page.screenshot({ path, ...opts });
  return path;
}

/** Olcum ve bulgulari e2e-output/metrics altina yazar; summarize.mjs bunlari birlestirir. */
export function record(testInfo, data) {
  const dir = join(OUT, "metrics");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${testInfo.project.name}--${slug(testInfo.title)}.json`);
  writeFileSync(path, JSON.stringify({ project: testInfo.project.name, test: testInfo.title, ...data }, null, 2));
}

/** Bulgu: test durmaz, sonunda raporlanir (soft beklenti + ozet kaydi). */
export class Findings {
  constructor(testInfo) {
    this.testInfo = testInfo;
    this.items = [];
  }
  add(severity, message, extra = {}) {
    this.items.push({ severity, message, ...extra });
    this.testInfo.annotations.push({ type: `bulgu-${severity}`, description: message });
  }
  check(ok, severity, message, extra) {
    if (!ok) this.add(severity, message, extra);
    return ok;
  }
}

/** Uygulamayi acar; Pyodide ve uygulama hazir olana dek bekler. Sureleri doner. */
export async function openApp(page, path = "/") {
  const t0 = Date.now();
  await page.goto(path, { waitUntil: "domcontentloaded" });
  const domReady = Date.now() - t0;
  await waitApp(page);
  return { domReady, appReady: Date.now() - t0 };
}

/** Uygulama (Pyodide + arayuz) hazir olana dek bekler; baslatilamazsa hata verir. */
export async function waitApp(page) {
  await page.waitForFunction(() => {
    const main = document.getElementById("main");
    if (!main || main.querySelector("[data-runtime-status]")) {
      const failed = /başlatılamadı/.test(main?.textContent || "");
      if (failed) throw new Error(main.textContent);
      return false;
    }
    return document.querySelector(".onb") || main.querySelector(".view");
  }, null, { timeout: 150_000, polling: 100 }).catch(async (error) => {
    // Takilan acilista hangi adimda kalindigi hata metninde gorunsun (or. "Python çalışma ortamı indiriliyor…").
    const status = await page.locator("[data-runtime-status]").innerText().catch(() => "");
    throw status ? new Error(`Uygulama açılmadı, açılış ekranında kaldı: "${status.replace(/\s+/g, " ").trim()}"`) : error;
  });
}

/** Uygulamanin kendi api istemcisiyle istek (ayni profil, ayni Worker). */
export async function api(page, method, path, body) {
  return page.evaluate(async ([m, p, b]) => {
    const { api } = await import("/static/js/core/api.js");
    const fn = { GET: api.get, POST: api.post, PATCH: api.patch, DELETE: api.del }[m];
    try {
      return { ok: true, data: await fn(p, ...(b === undefined ? [] : [b])) };
    } catch (e) {
      return { ok: false, status: e.status, error: e.message };
    }
  }, [method, path, body]);
}

/** Dokunmatik profilde dokunma, masaustunde tiklama. */
export async function press(page, locator) {
  if (test.info().project.use.hasTouch) await locator.tap();
  else await locator.click();
}

export const isTouch = (testInfo) => Boolean(testInfo.project.use.hasTouch);

/** Ilk acilis akisi (gercek arayuz): ad, seviye, ilk veri = motora karsi oyna. */
export async function onboard(page, testInfo, name = "Deneme Analist") {
  const onb = page.locator(".onb");
  await expect(onb).toBeVisible();
  const input = onb.locator("input[type=text]");
  await press(page, input);
  await input.fill(name);
  await press(page, onb.getByRole("button", { name: /Devam/ }));
  // Ilgi: "Ikisi birden" (satranc seviyesi de sorulur), sonra seviye.
  await press(page, onb.locator(".choice").nth(1));
  await press(page, onb.getByRole("button", { name: /^Devam$/ }));
  await press(page, onb.locator(".choice").first());
  await press(page, onb.getByRole("button", { name: /^Başla$/ }));
  await expect(onb).toBeHidden();
  await page.waitForFunction(() => /ogren/.test(location.hash));
  return name;
}

/** Ilk acilis + bos profil: onboarding'i gecip panoya doner. */
export async function readyProfile(page, testInfo, path = "/") {
  const timing = await openApp(page, path);
  if (await page.locator(".onb").isVisible()) await onboard(page, testInfo);
  return timing;
}

export async function goto(page, view) {
  await page.evaluate((v) => { location.hash = `#/${v}`; }, view);
  await page.waitForFunction((v) => location.hash.includes(v) && document.querySelector("#main .view"), view);
}

/** Yeni oyun (sunucu tarafi) acip oyun ekranina gider; tahta etkilesime hazir olana dek bekler. */
export async function openGame(page, body, ready = ["mine", "plan"]) {
  const res = await api(page, "POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 200, ...body });
  if (!res.ok) throw new Error(`play/new: ${res.error}`);
  const id = res.data.live_id;
  await page.evaluate((i) => { location.hash = `#/oyna/${i}`; }, id);
  if (ready) {
    await page.waitForFunction((r) => r.includes(document.querySelector(".play-layout")?.dataset.state)
      && document.querySelector(".play-layout .bd")?.getBoundingClientRect().width > 50, ready, { timeout: 30_000 });
    await stableBoard(page);
    const g = await boardGeom(page);
    const vp = page.viewportSize();
    if (g && (g.y < -1 || g.y + g.h > vp.height + 1)) {
      // Tahta gorunur alanda degil (onceki ekranin kaydirmasi kaldi ya da tahta sigmiyor): bulgu, sonra goruntuye getir.
      test.info().annotations.push({ type: "bulgu-orta", description:
        `Oyun açılınca tahta görünür alanda değil (tahta y=${Math.round(g.y)}..${Math.round(g.y + g.h)}, ekran ${vp.height}, kaydırma ${Math.round(g.scroll)})` });
      await page.locator(".play-layout .bd").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await stableBoard(page);
    }
  }
  return { id, data: res.data };
}

/**
 * Sayfa gecisi (View Transitions API) bitene dek bekler. Gecis surerken belge isabet testine kapalidir:
 * bu arada yapilan dokunma/tiklama tahtaya ulasmaz (bkz. rapor). Testler girdiden once bunu bekler.
 */
export async function noViewTransition(page, ms = 5000) {
  await page.waitForFunction(() => {
    let active = false;
    try { active = document.documentElement.matches(":active-view-transition"); } catch { /* desteklenmiyor */ }
    return !active && !document.getAnimations().some((a) => String(a.effect?.pseudoElement || "").startsWith("::view-transition"));
  }, null, { timeout: ms, polling: 50 }).catch(() => {});
}

/** Tahta kutusu iki olcumde ayni kalana dek bekler (giris gecisleri, odak kipinin kenar cubugu). */
export async function stableBoard(page, ms = 6000) {
  await noViewTransition(page);
  const end = Date.now() + ms;
  let prev = "";
  let key = boxKey(await boardGeom(page));
  while (key !== prev && Date.now() < end) {
    prev = key;
    await page.waitForTimeout(250);
    key = boxKey(await boardGeom(page));
  }
  return key;
}

export const layoutState = (page) => page.evaluate(() => document.querySelector(".play-layout")?.dataset.state);

/** Tahtanin kutusu ve yonu. */
export async function boardGeom(page) {
  return page.evaluate(() => {
    const bd = document.querySelector(".play-layout .bd") || document.querySelector(".bd");
    if (!bd) return null;
    const r = bd.getBoundingClientRect();
    const scroll = (document.getElementById("main")?.scrollTop || 0) + (window.scrollY || 0);
    return { x: r.left, y: r.top, w: r.width, h: r.height, docY: r.top + scroll, scroll,
      black: /siyah aşağıda/.test(bd.getAttribute("aria-label") || "") };
  });
}

/** Tahta kutusu belge koordinatlarinda (kaydirma disarida): yerlesim kaymasini kaydirmadan ayirir. */
export const boxKey = (g) => (g ? [g.x, g.docY, g.w, g.h].map(Math.round).join(",") : "yok");

/** Ogenin tamami gorunur alanda mi (kaydirmadan erisilebilir mi). */
export async function inView(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
  }).catch(() => false);
}

export function squareXY(g, sq, dy = 0) {
  const f = "abcdefgh".indexOf(sq[0]);
  const r = Number(sq[1]) - 1;
  const x = g.black ? 7 - f : f;
  const y = g.black ? r : 7 - r;
  const z = g.w / 8;
  return { x: g.x + (x + 0.5) * z, y: g.y + (y + 0.5) * z + dy * z };
}

/** Kareye dokun/tikla. Dokunmatikte Playwright'in gercek dokunma olayi kullanilir. */
export async function tapSquare(page, testInfo, sq) {
  const g = await boardGeom(page);
  const p = squareXY(g, sq);
  if (isTouch(testInfo)) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

/** Fareyle surukle-birak (gercek fare olaylari). */
export async function mouseDrag(page, from, to) {
  const g = await boardGeom(page);
  const a = squareXY(g, from);
  const b = squareXY(g, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8);
  await page.mouse.up();
}

/**
 * Dokunmatik surukle-birak. Chromium'da CDP Input.dispatchTouchEvent ile gercek dokunma dizisi gonderilir.
 * WebKit ve Firefox'ta Playwright cok adimli dokunma vermez; bu yuzden tarayicinin kendi TouchEvent'i yerine
 * sayfada pointerType "touch" isaretci olaylari uretilir (yontem kayitta "synthetic" olarak isaretlenir).
 * Tahta dokunmatikte tasi parmagin 0.6 kare ustunde tutar; birakma noktasi buna gore asagi kaydirilir.
 */
export async function touchDrag(page, testInfo, from, to) {
  const g = await boardGeom(page);
  const a = squareXY(g, from);
  const b = squareXY(g, to, 0.6);
  if (testInfo.project.name.startsWith("chromium")) {
    const cdp = await page.context().newCDPSession(page);
    const pt = (p) => [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(a) });
    for (let i = 1; i <= 10; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt({ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 }) });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    return "cdp";
  }
  await page.evaluate(async ([a, b]) => {
    const root = document.querySelector(".play-layout .bd");
    const fire = (type, p) => root.dispatchEvent(new PointerEvent(type, { clientX: p.x, clientY: p.y, button: 0, buttons: type === "pointerup" ? 0 : 1,
      pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true }));
    const capture = root.setPointerCapture;
    root.setPointerCapture = () => {};
    fire("pointerdown", a);
    for (let i = 1; i <= 10; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      fire("pointermove", { x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 });
    }
    fire("pointerup", b);
    root.setPointerCapture = capture;
  }, [a, b]);
  return "synthetic";
}

/** Oyunun sunucudaki hamle listesi (uci). */
export async function gameMoves(page, id) {
  const r = await api(page, "GET", `/api/play/${id}`);
  return r.ok ? r.data.uci || [] : [];
}

/**
 * Ekran denetimi: yana kayma, tasan/kirpilan metin, kucuk dokunma hedefleri.
 * minTarget: dokunmatik profilde 44; masaustunde 0 (denetlenmez).
 */
export async function auditLayout(page, { minTarget = 0 } = {}) {
  return page.evaluate((minTarget) => {
    const W = window.innerWidth;
    const out = { width: W, scrollWidth: document.documentElement.scrollWidth, hscroll: false, overflowing: [], clipped: [], small: [] };
    out.hscroll = document.documentElement.scrollWidth > W + 1 || document.body.scrollWidth > W + 1;
    const visible = (el) => {
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const path = (el) => {
      const parts = [];
      for (let n = el; n && n !== document.body && parts.length < 4; n = n.parentElement) {
        parts.unshift(n.tagName.toLowerCase() + (n.id ? `#${n.id}` : "") + [...n.classList].slice(0, 2).map((c) => `.${c}`).join(""));
      }
      return parts.join(" > ");
    };
    const inScroller = (el) => {
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (/(auto|scroll)/.test(s.overflowX) && n.scrollWidth > n.clientWidth) return true;
      }
      return false;
    };
    const hiddenByDialog = (el) => el.closest("[inert], [aria-hidden=true]");
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el) || hiddenByDialog(el)) continue;
      const r = el.getBoundingClientRect();
      const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (text && (r.right > W + 1 || r.left < -1) && !inScroller(el) && out.overflowing.length < 15) {
        out.overflowing.push({ at: path(el), text: el.textContent.trim().slice(0, 60), left: Math.round(r.left), right: Math.round(r.right) });
      }
      if (text) {
        const s = getComputedStyle(el);
        const clipsX = el.scrollWidth > el.clientWidth + 1 && /(hidden|clip)/.test(s.overflowX) && s.textOverflow !== "ellipsis";
        const clipsY = el.scrollHeight > el.clientHeight + 2 && /(hidden|clip)/.test(s.overflowY) && !s.webkitLineClamp?.match(/\d/);
        if ((clipsX || clipsY) && out.clipped.length < 15 && !el.closest(".sr-only, .bd")) {
          out.clipped.push({ at: path(el), text: el.textContent.trim().slice(0, 60), sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight });
        }
      }
      if (minTarget && el.matches("a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=option], summary")
        && !el.closest(".bd, .sr-only") && !el.disabled) {
        if ((r.width < minTarget - 0.5 || r.height < minTarget - 0.5) && r.right > 0 && r.left < W && r.bottom > 0 && !el.matches(".skip-link")) {
          out.small.push({ at: path(el), name: (el.getAttribute("aria-label") || el.textContent || el.value || "").trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) });
        }
      }
    }
    return out;
  }, minTarget);
}

/** Sonraki kareye kadar bekleme ve kare surelerini kaydetme (requestAnimationFrame). */
export async function startFrameProbe(page) {
  await page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    const tick = (t) => {
      window.__frames.push(t - last);
      last = t;
      if (window.__frames.length < 5000 && window.__probe) requestAnimationFrame(tick);
    };
    window.__probe = true;
    requestAnimationFrame(tick);
  });
}

export async function stopFrameProbe(page) {
  return page.evaluate(() => {
    window.__probe = false;
    const f = window.__frames.slice(1);
    const sorted = [...f].sort((a, b) => a - b);
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] || 0;
    return {
      frames: f.length,
      meanMs: +(f.reduce((a, b) => a + b, 0) / (f.length || 1)).toFixed(1),
      p95Ms: +pct(95).toFixed(1),
      maxMs: +(sorted[sorted.length - 1] || 0).toFixed(1),
      over50ms: f.filter((x) => x > 50).length,
    };
  });
}

/** Tek parmakla dikey kaydirma, gercek dokunma olaylariyla (yalniz Chromium). Input.synthesizeScrollGesture
 *  bazi Chromium surumlerinde bos bir sayfayi bile kaydirmadigi icin kullanilmaz. */
export async function touchSwipe(cdp, page, { x, y, dy, steps = 20 }) {
  const at = (i) => [{ x: Math.round(x), y: Math.round(y + (dy * i) / steps) }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
    await page.waitForTimeout(12);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

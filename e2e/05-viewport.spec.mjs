// 5. Oyun ortasinda yon degisimi ve yeniden boyut; sanal klavye; iPhone guvenli alan; %200 metin.
// Not: Playwright isletim sisteminin sanal klavyesini acamaz. Klavye, odak bir metin kutusundayken gorunur
// alani klavye yuksekligi kadar kisaltarak taklit edilir (iOS'ta gorsel alan, Android'de yerlesim alani kuculur).
// Guvenli alan (env(safe-area-inset-*)) tarayicilarda taklit edilemez; stil kurallari okunarak denetlenir.

import { test, expect } from "@playwright/test";
import {
  Findings, MISSION_FEN, api, auditLayout, boardGeom, boxKey, goto, isTouch, openGame, readyProfile, record, shot,
  stableBoard, tapSquare, watchConsole,
} from "./helpers.mjs";

const fits = (g, vp) => g && g.x >= -1 && g.x + g.w <= vp.width + 1 && g.y >= -1 && g.y + g.h <= vp.height + 1;

test("Yön değişimi ve yeniden boyut", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const steps = [];
  await readyProfile(page, testInfo);
  const game = await openGame(page, { mode: "mission", elo: 1500, movetime_ms: 300, start_fen: MISSION_FEN });
  await tapSquare(page, testInfo, "f1");
  await tapSquare(page, testInfo, "a6");
  const asked = await page.locator(".fc:not([hidden])").waitFor({ timeout: 20_000 }).then(() => true, () => false);
  if (!asked) shots.push(await shot(page, testInfo, "tahmin-sorusu-yok"));
  f.check(asked, "yuksek", "Tahmin sorusu açılmadı (2.Fa6 dokunarak/tıklayarak)");
  const start = page.viewportSize();
  const touch = isTouch(testInfo);
  const sizes = touch
    ? [{ width: start.height, height: start.width, label: "döndür" }, { ...start, label: "geri döndür" }, { width: start.height, height: start.width, label: "yine döndür" }, { ...start, label: "son" }]
    : [{ width: 800, height: 700, label: "800x700" }, { width: 1024, height: 600, label: "1024x600" }, { ...start, label: "geri" }];
  const base = boxKey(await boardGeom(page));
  for (const size of sizes) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(500);
    await stableBoard(page);
    const g = await boardGeom(page);
    // Tahta tamamen gorunur olmali: once mevcut kaydirmayla, olmazsa kaydirinca sigabiliyor mu?
    const vp = page.viewportSize();
    const audit = await auditLayout(page);
    const open = await page.locator(".fc:not([hidden])").isVisible();
    steps.push({ size: size.label, vp, board: boxKey(g), fits: fits(g, vp), boardTallerThanView: g ? g.h > vp.height : null, hscroll: audit.hscroll, forecastOpen: open });
    shots.push(await shot(page, testInfo, `boyut-${size.label}`));
    f.check(g && g.h <= vp.height && g.w <= vp.width, "yuksek", `${size.label} (${vp.width}x${vp.height}): tahta ekrandan büyük (${Math.round(g?.w)}x${Math.round(g?.h)})`);
    f.check(fits(g, vp), "orta", `${size.label} (${vp.width}x${vp.height}): tahta görünür alanda değil (${boxKey(g)})`);
    f.check(g && g.docY + g.h <= vp.height + 1, "orta", `${size.label} (${vp.width}x${vp.height}): tahtanın tamamını görmek için sayfa kaydırılmalı (tahta sayfada ${Math.round(g?.docY)}..${Math.round((g?.docY || 0) + (g?.h || 0))} px, ${Math.round(g?.w)} px boyunda)`);
    f.check(!audit.hscroll, "yuksek", `${size.label}: sayfa yana kayıyor (${audit.scrollWidth} > ${audit.width})`);
    if (asked) f.check(open, "yuksek", `${size.label}: bekleyen tahmin sorusu kayboldu`);
  }
  const back = boxKey(await boardGeom(page));
  f.check(back === base, "orta", `Boyut eski haline dönünce tahta eski yerine/boyuna dönmedi (${base} → ${back})`);
  await api(page, "DELETE", `/api/play/${game.id}`);
  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { steps, base, back, errors: log.errors, shots, findings: f.items });
});

test("Sanal klavye, güvenli alan, %200 metin", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const shots = [];
  const out = {};
  await readyProfile(page, testInfo);
  const touch = isTouch(testInfo);
  const start = page.viewportSize();

  // a) Sanal klavye (taklit): Dusmanlar aramasina odaklan, gorunur alani kisalt.
  if (touch) {
    await goto(page, "dusmanlar");
    const input = page.locator(".adv-search input");
    await input.waitFor({ timeout: 15_000 });
    await input.tap();
    await input.fill("APT");
    const kb = Math.round(start.height * (start.width > start.height ? 0.55 : 0.42));
    await page.setViewportSize({ width: start.width, height: start.height - kb });
    await page.waitForTimeout(500);
    const r = await input.boundingBox();
    const vp = page.viewportSize();
    const covered = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return "odak yok";
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === el || el.contains(hit) ? null : hit?.className || hit?.tagName;
    });
    out.keyboard = { input: r, viewport: vp, coveredBy: covered, focused: await input.evaluate((el) => el === document.activeElement) };
    shots.push(await shot(page, testInfo, "klavye-acik"));
    f.check(r && r.y >= 0 && r.y + r.height <= vp.height, "orta", `Klavye açıkken (taklit) arama kutusu görünür alanın dışında (${JSON.stringify(r)}, ekran ${vp.height})`);
    f.check(!covered, "orta", `Klavye açıkken (taklit) arama kutusunun üstünde başka öğe var: ${covered}`);
    await page.setViewportSize(start);
  }

  // b) Guvenli alan: viewport-fit=cover ve kenardaki sabit ogelerin env(safe-area-inset-*) kullanimi (stil kurallarindan).
  out.safeArea = await page.evaluate(() => {
    const meta = document.querySelector('meta[name="viewport"]')?.content || "";
    const rules = [];
    for (const sheet of document.styleSheets) {
      let list;
      try { list = sheet.cssRules; } catch { continue; }
      const walk = (rs, media = "") => {
        for (const r of rs) {
          if (r.cssRules && !r.selectorText) walk(r.cssRules, r.conditionText || r.media?.mediaText || media);
          else if (r.cssText?.includes("safe-area-inset")) {
            rules.push({ selector: r.selectorText, media, sides: [...new Set(r.cssText.match(/safe-area-inset-(top|bottom|left|right)/g))] });
          }
        }
      };
      walk(list);
    }
    const sides = [...new Set(rules.flatMap((r) => r.sides))];
    const fixedEdges = [...document.querySelectorAll("body *")].filter((el) => {
      const s = getComputedStyle(el);
      if (!["fixed", "sticky"].includes(s.position)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (r.top <= 1 || r.bottom >= innerHeight - 1);
    }).map((el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : "") + [...el.classList].slice(0, 2).map((c) => `.${c}`).join(""));
    return { meta, cover: /viewport-fit=cover/.test(meta), rules, sides, fixedEdges };
  });
  if (out.safeArea.cover) {
    for (const side of ["top", "left", "right"]) {
      f.check(out.safeArea.sides.includes(`safe-area-inset-${side}`), side === "top" ? "dusuk" : "orta",
        `viewport-fit=cover açık ama hiçbir stil safe-area-inset-${side} kullanmıyor: iPhone ${side === "top" ? "ana ekran (PWA) kipinde üst şerit durum çubuğunun" : "yatayda içerik çentik/Dynamic Island'ın"} altına girer`);
    }
  }

  // c) %200 metin: (1) tarayici varsayilan yazi boyutu 32px (yalniz Chromium: CDP Page.setFontSizes),
  //    (2) sayfa yakinlastirma %200 = CSS genisliginin yarisi (tum tarayicilar).
  await goto(page, "pano");
  await page.waitForTimeout(800);
  const sample = () => page.evaluate(() => {
    const el = [...document.querySelectorAll("#main p, #main .prose, #main li, #main span")].find((e) => e.textContent.trim().length > 20 && e.getBoundingClientRect().width > 0);
    return el ? parseFloat(getComputedStyle(el).fontSize) : null;
  });
  const before = await sample();
  if (testInfo.project.name.startsWith("chromium")) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    await page.waitForTimeout(400);
    const after = await sample();
    out.textZoom = { before, after, ratio: after && before ? +(after / before).toFixed(2) : null };
    shots.push(await shot(page, testInfo, "varsayilan-yazi-32px"));
    f.check(out.textZoom.ratio >= 1.5, "orta", `Tarayıcının yazı boyutu tercihi (16→32px) metni büyütmüyor (${before}px → ${after}px): yazı boyutları ve satır yükseklikleri px ile sabit`);
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
    await cdp.detach();
  }
  const half = { width: Math.round(start.width / 2), height: Math.round(start.height / 2) };
  out.zoom200 = {};
  await page.setViewportSize(half);
  for (const view of ["pano", "sefer", "dusmanlar", "ayarlar"]) {
    await goto(page, view);
    await page.waitForTimeout(900);
    const a = await auditLayout(page);
    out.zoom200[view] = { hscroll: a.hscroll, scrollWidth: a.scrollWidth, width: a.width, overflowing: a.overflowing.slice(0, 5), clipped: a.clipped.slice(0, 5) };
    shots.push(await shot(page, testInfo, `zoom200-${view}`));
    // WCAG 1.4.10: 320 CSS px'te yeniden akis sart; daha dar genislikte bulgu dusuk onemlidir.
    f.check(!a.hscroll, half.width >= 320 ? "orta" : "dusuk", `%200 yakınlaştırmada (${half.width}px${half.width < 320 ? ", WCAG'ın 320px sınırının altında" : ""}) ${view} yana kayıyor (${a.scrollWidth}px)`);
    f.check(!a.overflowing.length, "dusuk", `%200 yakınlaştırmada ${view}: ekrandan taşan metin: ${a.overflowing.slice(0, 2).map((o) => `${o.at} "${o.text}"`).join("; ")}`);
  }
  await page.setViewportSize(start);
  record(testInfo, { ...out, shots, findings: f.items });
});

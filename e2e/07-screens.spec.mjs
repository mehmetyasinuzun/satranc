// 7. Diger ekranlar: Dusmanlar listesi ve bir dosya, Vaka cevabi, Pano, Ayarlar, Sefer.
// Her profilde: yana kayma yok, kirpilan metin yok, dokunmatikte dokunma hedefleri en az 44x44.

import { test } from "@playwright/test";
import { Findings, auditLayout, goto, isTouch, press, readyProfile, record, shot, watchConsole } from "./helpers.mjs";

test("Diğer ekranlar", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const audits = {};
  const touch = isTouch(testInfo);
  await readyProfile(page, testInfo);

  const audit = async (name) => {
    await page.waitForTimeout(600);
    const a = await auditLayout(page, { minTarget: touch ? 44 : 0 });
    audits[name] = { hscroll: a.hscroll, scrollWidth: a.scrollWidth, width: a.width, overflowing: a.overflowing, clipped: a.clipped,
      smallTargets: a.small.length, smallSample: a.small.slice(0, 12) };
    shots.push(await shot(page, testInfo, name));
    f.check(!a.hscroll, "yuksek", `${name}: sayfa yana kayıyor (${a.scrollWidth} > ${a.width})`);
    f.check(!a.overflowing.length, "orta", `${name}: ekrandan taşan metin: ${a.overflowing.slice(0, 3).map((o) => `${o.at} "${o.text}" (${o.left}..${o.right})`).join("; ")}`);
    f.check(!a.clipped.length, "dusuk", `${name}: kırpılan metin: ${a.clipped.slice(0, 3).map((o) => `${o.at} "${o.text}" (${o.sw}/${o.cw} × ${o.sh}/${o.ch})`).join("; ")}`);
    if (touch) f.check(!a.small.length, "dusuk", `${name}: 44×44'ten küçük ${a.small.length} dokunma hedefi, ör. ${a.small.slice(0, 4).map((s) => `"${s.name}" ${s.w}×${s.h}`).join(", ")}`);
  };

  await goto(page, "pano");
  await audit("pano");

  await goto(page, "dusmanlar");
  await page.locator(".adv-card").first().waitFor({ timeout: 15_000 });
  await audit("dusmanlar");
  await press(page, page.locator(".adv-card").first());
  await page.locator(".adv-head").waitFor({ timeout: 15_000 });
  await audit("dusman-dosyasi");

  await goto(page, "vaka");
  const option = page.locator(".cs-option").first();
  const t0 = Date.now();
  const loaded = await option.waitFor({ timeout: 60_000 }).then(() => true, () => false);
  const caseMs = Date.now() - t0;
  f.check(!loaded || caseMs < 8000, "orta", `Vaka sorusu ${(caseMs / 1000).toFixed(1)} sn'de yüklendi (iskelet ekranda kaldı)`);
  if (loaded) {
    await audit("vaka-soru");
    await press(page, option);
    const graded = await page.locator(".cs-result .notice").waitFor({ timeout: 15_000 }).then(() => true, () => false);
    f.check(graded, "yuksek", "Vaka cevabı notlanmadı");
    await audit("vaka-cevap");
  } else {
    shots.push(await shot(page, testInfo, "vaka-yuklenmedi"));
    f.add("yuksek", `Vaka sorusu yüklenmedi (ekran: "${(await page.locator("#main").innerText()).slice(0, 160).replace(/\s+/g, " ")}")`);
  }

  await goto(page, "sefer");
  await page.locator(".cp-current").first().waitFor({ timeout: 15_000 }).catch(() => {});
  await audit("sefer");

  await goto(page, "ayarlar");
  await page.waitForTimeout(500);
  await audit("ayarlar");

  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { metrics: { caseLoadMs: caseMs }, audits, errors: log.errors, shots, findings: f.items });
});

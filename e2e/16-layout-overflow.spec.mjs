// 16. Sigan ekran kaymaz (#81): oyun ekrani (gorev kipi, tahmin sorusu acik) ve Sefer, masaustu
// boyutlarinda #main'i 1-2 px tasirmaz. Uzun sayfa elbette kayar; aranan, icerik sigarken olusan
// gereksiz kaydirma (alt-piksel yuvarlama, kenarlik, bosluk payi).

import { test, expect } from "@playwright/test";
import { MISSION_FEN, api, goto, isTouch, openGame, readyProfile, record, shot, stableBoard, tapSquare } from "./helpers.mjs";

const SIZES = [[1280, 800], [1366, 768], [1440, 900], [1920, 1080], [1280, 720]];
// Bundan az tasma "neredeyse sigiyor" demektir: yuvarlama ya da pay hatasi. Gercekten uzun icerik cok daha fazla tasar.
const NEAR_FIT = 24;

/** #main'in tasmasi ve alt kenari en asagida olan ogeler (tani icin). */
const overflow = (page) => page.evaluate(() => {
  const main = document.getElementById("main");
  const top = main.getBoundingClientRect().top - main.scrollTop;
  const deepest = [...main.querySelectorAll("*")]
    .map((el) => ({ el, b: el.getBoundingClientRect() }))
    .filter(({ b }) => b.height > 0)
    .map(({ el, b }) => ({ sel: el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : ""), bottom: +(b.bottom - top).toFixed(2) }))
    .sort((a, b) => b.bottom - a.bottom).slice(0, 4);
  return { over: main.scrollHeight - main.clientHeight, scrollHeight: main.scrollHeight, clientHeight: main.clientHeight,
    clientExact: +main.getBoundingClientRect().height.toFixed(2), deepest };
});

async function measure(page, testInfo, name, prepare) {
  const rows = [];
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    if (prepare) await prepare();
    const m = await overflow(page);
    rows.push({ size: `${width}x${height}`, ...m });
    await shot(page, testInfo, `${name}-${width}x${height}`);
  }
  return rows;
}

test.beforeEach(async ({}, testInfo) => {
  test.skip(isTouch(testInfo), "Masaustu boyutlari: dokunmatik profiller 05-viewport ve 13-play-fixes'te");
});

test("Oyun ekranı sığınca kaymaz", async ({ page }, testInfo) => {
  await readyProfile(page, testInfo);
  const game = await openGame(page, { mode: "mission", elo: 1500, movetime_ms: 300, start_fen: MISSION_FEN });
  await tapSquare(page, testInfo, "f1");
  await tapSquare(page, testInfo, "a6");
  await page.locator(".fc:not([hidden])").waitFor({ timeout: 20_000 });
  const rows = await measure(page, testInfo, "oyun", () => stableBoard(page));
  record(testInfo, { rows });
  await api(page, "DELETE", `/api/play/${game.id}`);
  for (const r of rows) {
    expect(r.over <= 0 || r.over > NEAR_FIT, `${r.size}: #main ${r.over} px taşıyor (${JSON.stringify(r.deepest)})`).toBe(true);
  }
  // Masaustu oyun ekrani tahmin sorusu acikken bile sigmali.
  for (const r of rows) expect(r.over, `${r.size}: oyun ekranı kayıyor`).toBeLessThanOrEqual(0);
});

test("Sefer ekranı sığınca kaymaz", async ({ page }, testInfo) => {
  await readyProfile(page, testInfo);
  await goto(page, "sefer");
  await page.locator(".ch-nav .ch-tab").first().waitFor({ timeout: 20_000 });
  const rows = await measure(page, testInfo, "sefer");
  record(testInfo, { rows });
  for (const r of rows) {
    expect(r.over <= 0 || r.over > NEAR_FIT, `${r.size}: #main ${r.over} px taşıyor (${JSON.stringify(r.deepest)})`).toBe(true);
  }
});

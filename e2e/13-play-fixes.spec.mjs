// 13. Oyun ekrani duzeltmelerinin regresyon testleri (P20): her biri kesin (bulgu degil, hata).
// #21 on-hamle · #22 dokunmatik terfi · #23 yatay telefon · #25/#26 alarm ve tahmin tahtayla birlikte ·
// #27 veri koruma istemi yeni oyunun ustune dusmez · #29 kurulum ekrani kaymaz, ana eylem gorunur.

import { test, expect } from "@playwright/test";
import {
  MATE_IN_ONE, MIDDLE_FEN, MISSION_FEN, PROMO_FEN, api, boardGeom, gameMoves, inView, layoutState,
  isTouch, openGame, press, readyProfile, shot, tapSquare,
} from "./helpers.mjs";
import { skipArrival } from "./feature-helpers.mjs";

/** Sunucuda en az n hamle olana dek bekler. */
async function movesAtLeast(page, id, n, timeout = 30_000) {
  const end = Date.now() + timeout;
  let moves = [];
  while (Date.now() < end) {
    moves = await gameMoves(page, id);
    if (moves.length >= n) return moves;
    await page.waitForTimeout(150);
  }
  return moves;
}

/** Tahtanin tamami gorunur alanda ve sayfa (#main) kaydirilmamis. */
async function boardWhole(page) {
  const g = await boardGeom(page);
  const vp = page.viewportSize();
  return { ok: Boolean(g && g.y >= -1 && g.x >= -1 && g.y + g.h <= vp.height + 1 && g.x + g.w <= vp.width + 1), g, vp };
}

/** Bir noktadaki en ustteki oge bu ogenin icinde mi (baska bir sey ortmuyor mu). */
async function notCovered(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(hit && (el === hit || el.contains(hit)));
  }).catch(() => false);
}

test.beforeEach(async ({ page }, testInfo) => {
  await readyProfile(page, testInfo);
  await skipArrival(page);
});

test("#21 ön-hamle motor düşünürken girilir ve oynanır", async ({ page }, testInfo) => {
  // Tam guc (elo null) movetime'a uyar: motor ~3 sn dusunur.
  const g = await openGame(page, { mode: "free", elo: null, movetime_ms: 3000, start_fen: MIDDLE_FEN });
  await tapSquare(page, testInfo, "h2");
  await tapSquare(page, testInfo, "h3");
  await page.waitForFunction(() => document.querySelector(".play-layout")?.dataset.state === "thinking", null, { timeout: 5000 });
  await tapSquare(page, testInfo, "a2");
  await tapSquare(page, testInfo, "a3");
  await expect(page.locator(".play-layout .bd-sq.premove")).toHaveCount(2, { timeout: 2000 });
  await shot(page, testInfo, "21-on-hamle");
  const moves = await movesAtLeast(page, g.id, 3);
  expect(moves.slice(0, 3)).toEqual(["h2h3", moves[1], "a2a3"]);
  await api(page, "DELETE", `/api/play/${g.id}`);
});

test("#22 terfi seçici dokunuşla açılır, seçilen taş oynanır", async ({ page }, testInfo) => {
  const g = await openGame(page, { mode: "free", start_fen: PROMO_FEN, movetime_ms: 200 });
  await tapSquare(page, testInfo, "a7");
  await tapSquare(page, testInfo, "a8");
  const picker = page.locator(".bd-promo");
  await expect(picker).toBeVisible({ timeout: 4000 });
  // Seciciyi acan dokunus vezir oynatmamis olmali.
  await page.waitForTimeout(500);
  expect(await gameMoves(page, g.id)).toEqual([]);
  await press(page, picker.getByRole("option", { name: "At" }));
  const moves = await movesAtLeast(page, g.id, 1);
  expect(moves[0]).toBe("a7a8n");
  await api(page, "DELETE", `/api/play/${g.id}`);
});

test("#23 oyun ekranı sığar: tahta tam, plaka ve girdi sağlam", async ({ page }, testInfo) => {
  const g = await openGame(page, { mode: "mission", elo: 1320, movetime_ms: 200, adversary: "G1041" });
  const whole = await boardWhole(page);
  expect(whole.ok, `tahta ${JSON.stringify(whole.g)} / ekran ${JSON.stringify(whole.vp)}`).toBe(true);
  expect(whole.g.w, "tahta 200 px'e sıkışmamalı").toBeGreaterThan(220);
  // Dusman plakasinin adi saatin ya da baska bir ogenin altinda kalmamali.
  const enemy = page.locator(".play-layout .nameplate.np-hasim .who").first();
  expect(await notCovered(enemy), "düşman plakasının adı örtülü").toBe(true);
  await shot(page, testInfo, "23-oyun-ekrani");
  await tapSquare(page, testInfo, "e2");
  await tapSquare(page, testInfo, "e4");
  const moves = await movesAtLeast(page, g.id, 1);
  expect(moves[0]).toBe("e2e4");
  await api(page, "DELETE", `/api/play/${g.id}`);
});

test("#26 tahmin sorusu ve 'Tahmini gönder' tahtayla birlikte görünür", async ({ page }, testInfo) => {
  const g = await openGame(page, { mode: "mission", elo: 1500, movetime_ms: 300, start_fen: MISSION_FEN });
  await tapSquare(page, testInfo, "f1");
  await tapSquare(page, testInfo, "a6");
  await page.waitForFunction(() => document.querySelector(".play-layout")?.dataset.state === "read", null, { timeout: 20_000 });
  const st = await api(page, "GET", `/api/play/${g.id}`);
  const question = st.data.mission.forecast_pending.text;
  const legal = st.data.mission.forecast_pending.legal || {};
  // Soru: genis ekranda yandaki kartta, dar ekranda tahtanin ustundeki bantta.
  const shown = await page.evaluate((q) => [...document.querySelectorAll(".fc:not([hidden]) .fc-ask, .board-col > .ps-band .ps-detail")]
    .some((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= -1 && r.bottom <= innerHeight + 1 && el.textContent.includes(q.slice(0, 24)); }), question);
  expect(shown, "soru metni kaydırmadan görünmüyor").toBe(true);
  const from = Object.keys(legal).find((k) => legal[k].includes("a6")) || Object.keys(legal)[0];
  const to = legal[from].includes("a6") ? "a6" : legal[from][0];
  await tapSquare(page, testInfo, from);
  await tapSquare(page, testInfo, to);
  // Dar ekranda (< 1100 px) eylem komuta seridindeki tahmin satirinda, genis ekranda yandaki kartta.
  const narrow = page.viewportSize().width < 1100;
  const send = narrow ? page.locator(".fc-dock-send") : page.locator(".fc .fc-actions .btn.primary");
  await expect(send).toBeEnabled({ timeout: 4000 });
  const where = await send.evaluate((el) => { const r = el.getBoundingClientRect(); return `${el.className} ${[r.top, r.bottom, r.left, r.right].map(Math.round)} / ${innerWidth}x${innerHeight}`; });
  expect(await inView(send), `'Tahmini gönder' kaydırmadan görünmüyor (${where})`).toBe(true);
  expect((await boardWhole(page)).ok, "soru açıkken tahta görünür alanda değil").toBe(true);
  await shot(page, testInfo, "26-tahmin-tahtayla");
  // Dugmenin ortasina gercek dokunus: locator.click/tap once ogeyi "goruntuye getirir" ve #main'in 1-2 px'lik
  // tasmasini kaydirir; olculen kayma uygulamanin degil Playwright'in olurdu.
  const b = await send.boundingBox();
  if (isTouch(testInfo)) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  else await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForFunction(() => ["mine", "plan"].includes(document.querySelector(".play-layout")?.dataset.state), null, { timeout: 20_000 });
  await page.waitForTimeout(400);
  const after = await boardWhole(page);
  // Eskiden ~190 px kayiyordu; WebKit odaklanan dugme icin alt piksel yuvarlamasiyla 1 px kaydirabiliyor.
  expect(after.ok && after.g.scroll <= 2, `gönderdikten sonra tahta kaymış (${JSON.stringify(after.g)})`).toBe(true);
  await api(page, "DELETE", `/api/play/${g.id}`);
});

test("#25 alarm geri sayımı tahtayla birlikte görünür", async ({ page }, testInfo) => {
  const g = await openGame(page, { mode: "mission", elo: 1320, movetime_ms: 300, start_fen: MATE_IN_ONE }, ["alarm"]);
  const countdown = page.locator(".al:not([hidden]) [data-fx-ring], .board-col > .ps-band .ps-count").filter({ visible: true }).first();
  await expect(countdown).toBeVisible({ timeout: 6000 });
  expect(await inView(countdown), "geri sayım görünür alanın dışında").toBe(true);
  expect((await boardWhole(page)).ok, "alarm açıkken tahta görünür alanda değil").toBe(true);
  const a = await countdown.textContent();
  await page.waitForTimeout(1300);
  const b = await countdown.textContent();
  expect(a !== b, `geri sayım işlemiyor (${a} → ${b})`).toBe(true);
  await shot(page, testInfo, "25-alarm-tahtayla");
  await api(page, "DELETE", `/api/play/${g.id}`);
});

test("#27 veri koruma istemi biten oyuna bağlı: yeni oyunun üstüne düşmez", async ({ page }, testInfo) => {
  const prompt = page.locator(".overlay", { hasText: "Kaybolmasın" });
  // Oyun biter, 5 sn icinde yeni oyun acilir: istem hic gelmemeli.
  await openGame(page, { mode: "free", elo: 1320, movetime_ms: 200 });
  const resign = page.getByRole("button", { name: "Terk et" });
  await press(page, resign);
  await press(page, resign);
  await page.waitForFunction(() => document.querySelector(".play-layout")?.dataset.state === "over", null, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  const b = await openGame(page, { mode: "free", elo: 1320, movetime_ms: 200 });
  await page.waitForTimeout(7000);
  expect(await prompt.isVisible(), "önceki oyunun istemi yeni oyunun üstünde açıldı").toBe(false);
  expect(await layoutState(page)).not.toBe("over");
  // Oyun biter ve ekranda kalinirsa istem yine gelir (baglama ozelligi bozmamali).
  await press(page, resign);
  await press(page, resign);
  await page.waitForFunction(() => document.querySelector(".play-layout")?.dataset.state === "over", null, { timeout: 20_000 });
  const persisted = await page.evaluate(() => navigator.storage?.persisted?.() ?? Promise.resolve(true));
  if (!persisted) {
    await expect(prompt).toBeVisible({ timeout: 10_000 });
    await shot(page, testInfo, "27-istem-biten-oyunda");
    await press(page, prompt.getByRole("button", { name: "Şimdi değil" }));
  }
  await api(page, "DELETE", `/api/play/${b.id}`).catch(() => {});
});

test("#29 kurulum ekranı kendiliğinden kaymaz, ana eylem görünür", async ({ page }, testInfo) => {
  await page.evaluate(() => { location.hash = "#/oyna?yeni=1"; });
  await page.locator(".orders .ps-start").waitFor({ timeout: 15_000 });
  await page.waitForTimeout(800);
  const scroll = await page.evaluate(() => document.getElementById("main")?.scrollTop || 0);
  expect(scroll, "kurulum ekranı kendiliğinden kaydı").toBe(0);
  const start = page.locator(".orders .ps-start");
  expect(await inView(start), "ana eylem kaydırmadan görünmüyor").toBe(true);
  // Bir bildirim cikarsa dugmeyi ortmemeli.
  await page.evaluate(async () => (await import("/static/js/ui/overlays.js")).toast("Profil: Deneme Analist", "info"));
  await page.waitForTimeout(400);
  expect(await notCovered(start), "bildirim ana eylemi örtüyor").toBe(true);
  await shot(page, testInfo, "29-kurulum");
});

// 4. Gorev ozellikleri: dokunarak cevaplanan tahmin, gecilen tahmin, plan paneli, alarm (mat bir hamlede),
// terk, oyun sonu; tahta kutusu bunlarin hepsinde ayni kalmali.

import { test, expect } from "@playwright/test";
import {
  Findings, MATE_IN_ONE, MISSION_FEN, api, boardGeom, boxKey, gameMoves, isTouch, layoutState, noViewTransition,
  inView, openGame, press, readyProfile, record, shot, stableBoard, tapSquare, watchConsole,
} from "./helpers.mjs";

const near = (a, b) => {
  if (a === "yok" || b === "yok") return false;
  const x = a.split(",").map(Number);
  const y = b.split(",").map(Number);
  return x.every((v, i) => Math.abs(v - y[i]) <= 1);
};

test("Görev özellikleri", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const boxes = {};
  const touch = isTouch(testInfo);
  await readyProfile(page, testInfo);
  const fc = page.locator(".fc:not([hidden])");

  // a) Tahmin sorusu: gercek girdiyle 2.Fa6, soru dokunarak/tiklayarak cevaplanir.
  const a = await openGame(page, { mode: "mission", elo: 1500, movetime_ms: 300, start_fen: MISSION_FEN });
  boxes.base = await stableBoard(page);
  await tapSquare(page, testInfo, "f1");
  await tapSquare(page, testInfo, "a6");
  const asked = await fc.waitFor({ timeout: 20_000 }).then(() => true, () => false);
  f.check(asked, "yuksek", "Tahmin sorusu açılmadı (2.Fa6 sonrası)");
  if (asked) {
    boxes.forecast = await stableBoard(page);
    shots.push(await shot(page, testInfo, "a-tahmin-sorusu"));
    const state = await api(page, "GET", `/api/play/${a.id}`);
    const legal = state.data?.mission?.forecast_pending?.legal || {};
    // Fili alan hamle varsa onu, yoksa ilk yasal hamleyi tahmin et.
    const from = Object.keys(legal).find((k) => legal[k].includes("a6")) || Object.keys(legal)[0];
    const to = legal[from]?.includes("a6") ? "a6" : legal[from]?.[0];
    await tapSquare(page, testInfo, from);
    await tapSquare(page, testInfo, to);
    // Dar ekranda soru bantta (tahtanin ustu), eylemler komuta seridinde (tahtanin alti); genis ekranda kart yanda.
    const dock = page.locator(".fc-dock-send");
    const docked = page.viewportSize().width < 1100 && await dock.isVisible().catch(() => false);
    const question = state.data?.mission?.forecast_pending?.text || "";
    const bandAsks = await page.locator(".board-col > .ps-band").evaluate((el, q) => {
      const r = el.getBoundingClientRect();
      return r.top >= -1 && r.bottom <= innerHeight + 1 && q && el.textContent.includes(q.slice(0, 24));
    }, question).catch(() => false);
    f.check(await inView(fc) || bandAsks, "orta", "Tahmin sorusu kaydırmadan görünmüyor (tahta ile soru aynı ekrana sığmıyor)");
    const send = docked ? dock : fc.getByRole("button", { name: /Tahmini gönder/ });
    const ready = await expect(send).toBeEnabled({ timeout: 4000 }).then(() => true, () => false);
    f.check(ready, "yuksek", `Tahmin tahtada ${touch ? "dokunarak" : "tıklayarak"} seçilemedi (${from}→${to}); 'Tahmini gönder' etkin değil`);
    if (ready) {
      f.check(await inView(send), "orta", "'Tahmini gönder' düğmesi kaydırmadan görünmüyor; tahta ile düğme aynı ekrana sığmıyor");
      shots.push(await shot(page, testInfo, "a-tahmin-secildi"));
      await press(page, send);
      const back = await page.waitForFunction(() => ["mine", "plan"].includes(document.querySelector(".play-layout")?.dataset.state),
        null, { timeout: 20_000 }).then(() => true, () => false);
      f.check(back, "yuksek", "Tahmin gönderilince sıra oyuncuya dönmedi");
      boxes.forecastDone = await stableBoard(page);
      shots.push(await shot(page, testInfo, "a-tahmin-sonucu"));
      const moves = await gameMoves(page, a.id);
      f.check(moves.length >= 2, "yuksek", `Tahminden sonra düşman oynamadı (hamleler: ${moves.join(" ")})`);
    }
  }

  // b) Plan paneli
  const planBtn = page.getByRole("button", { name: "Harekât planı" });
  await press(page, planBtn);
  const plan = page.locator(".sheet", { hasText: "Harekât planı" }).first();
  const planShown = await plan.waitFor({ timeout: 15_000 }).then(() => true, () => false);
  f.check(planShown, "yuksek", "Plan düğmesi Harekât planı panelini açmadı");
  if (planShown) {
    await plan.scrollIntoViewIfNeeded().catch(() => {});
    const inView = await plan.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0; });
    f.check(inView, "orta", "Harekât planı paneli ekranda görünmüyor (açıldı ama görünür alanda değil)");
    await page.waitForTimeout(800);
    shots.push(await shot(page, testInfo, "b-plan"));
    boxes.plan = boxKey(await boardGeom(page));
    const close = page.getByRole("button", { name: "Planı kapat" });
    if (await close.isVisible()) await press(page, close);
    await page.keyboard.press("Escape");
  }
  await api(page, "POST", `/api/play/${a.id}/resign`);

  // c) Gecilen tahmin
  const b = await openGame(page, { mode: "mission", elo: 1500, movetime_ms: 300, start_fen: MISSION_FEN });
  await tapSquare(page, testInfo, "f1");
  await tapSquare(page, testInfo, "a6");
  if (await fc.waitFor({ timeout: 20_000 }).then(() => true, () => false)) {
    await press(page, fc.getByRole("button", { name: "Geç", exact: true }));
    const back = await page.waitForFunction(() => document.querySelector(".fc[hidden]")
      && ["mine", "plan"].includes(document.querySelector(".play-layout")?.dataset.state), null, { timeout: 20_000 }).then(() => true, () => false);
    f.check(back, "yuksek", "Tahmin geçilince oyun sürmedi");
    boxes.skipped = await stableBoard(page);
    shots.push(await shot(page, testInfo, "c-tahmin-gecildi"));
  } else f.add("yuksek", "İkinci oyunda tahmin sorusu açılmadı");
  await api(page, "DELETE", `/api/play/${b.id}`);

  // d) Alarm: mat bir hamlede; Ra8# gercek girdiyle; oyun sonu dizisi
  const c = await openGame(page, { mode: "mission", elo: 1320, movetime_ms: 300, start_fen: MATE_IN_ONE }, ["alarm", "mine", "plan"]);
  f.check(c.data.alarm, "yuksek", "Mat konumunda alarm kurulmadı (sunucu)");
  const banner = page.locator(".al:not([hidden])");
  const alarmShown = await banner.waitFor({ timeout: 10_000 }).then(() => true, () => false);
  f.check(alarmShown && (await layoutState(page)) === "alarm", "yuksek", "Alarm şeridi görünmedi ya da ekran alarm durumuna geçmedi");
  boxes.alarm = await stableBoard(page);
  if (alarmShown) {
    const al = await banner.boundingBox();
    const g = await boardGeom(page);
    const overlap = al && g && !(al.y + al.height <= g.y + 1 || al.y >= g.y + g.h - 1 || al.x >= g.x + g.w - 1 || al.x + al.width <= g.x + 1);
    f.check(!overlap, "yuksek", `Alarm şeridi tahtanın üstüne biniyor (${JSON.stringify(al)} / ${JSON.stringify(g)})`);
    const vp = page.viewportSize();
    // Geri sayim: genis ekranda alarm panelinin halkasi, dar ekranda tahtanin ustundeki bantta.
    const countdown = page.locator(".al:not([hidden]) [data-fx-ring], .board-col > .ps-band .ps-count").filter({ visible: true }).first();
    const counting = await inView(countdown);
    f.check(counting, "orta", `Alarm geri sayımı görünür alanın dışında (alarm ${JSON.stringify(al)}, ekran ${vp.height})`);
  }
  shots.push(await shot(page, testInfo, "d-alarm"));
  await tapSquare(page, testInfo, "a1");
  await tapSquare(page, testInfo, "a8");
  const over = await page.waitForFunction(() => document.querySelector(".play-layout")?.dataset.state === "over", null, { timeout: 20_000 }).then(() => true, () => false);
  f.check(over, "yuksek", "Ra8# sonrası oyun bitmedi");
  if (over) {
    await page.waitForTimeout(300);
    shots.push(await shot(page, testInfo, "d-sonuc-dizisi"));
    const end = await page.locator(".endcard").waitFor({ timeout: 10_000 }).then(() => true, () => false);
    f.check(end, "yuksek", "Oyun sonu kartı görünmedi");
    const seal = await page.locator(".endcard .fx-seal").waitFor({ timeout: 6000 }).then(() => true, () => false);
    f.check(seal, "dusuk", "Oyun sonu mühürle basılmadı");
    await page.waitForTimeout(2500);
    await noViewTransition(page);
    boxes.over = boxKey(await boardGeom(page));
    shots.push(await shot(page, testInfo, "d-oyun-sonu"));
    const row = await page.locator(".endcard .row").first().boundingBox();
    const vp = page.viewportSize();
    f.check(row && row.y >= 0 && row.y + row.height <= vp.height, "orta", `Oyun sonu eylemleri kaydırmadan görünmüyor (${JSON.stringify(row)}, ekran ${vp.height})`);
  }

  // e) Terk: iki kez bas. Yeni oyun, onceki oyunun bitisinden 5 sn icinde acilir (Rovans gibi):
  // veri koruma istemi (vault.js onGameEnd, 5.2 sn gecikmeli) yeni oyunun ustune dusmemeli.
  const d = await openGame(page, { mode: "mission", elo: 1320, movetime_ms: 300 });
  const vault = page.locator(".overlay", { hasText: "Kaybolmasın" });
  const popped = await vault.waitFor({ timeout: 8000 }).then(() => true, () => false);
  if (popped) {
    const st = await layoutState(page);
    shots.push(await shot(page, testInfo, "e-veri-istemi-yeni-oyunda"));
    f.check(st === "over", "orta", `Önceki oyunun 'İlk görevin kayda geçti' veri koruma istemi yeni oyunun (durum: ${st}) üstünde açıldı; tahta kapandı`);
    await press(page, vault.getByRole("button", { name: "Şimdi değil" }));
    await expect(vault).toBeHidden();
  }
  const resign = page.getByRole("button", { name: "Terk et" });
  await press(page, resign);
  await expect(resign).toContainText(/Emin misin/);
  await press(page, resign);
  const resigned = await page.waitForFunction(() => document.querySelector(".play-layout")?.dataset.state === "over", null, { timeout: 20_000 }).then(() => true, () => false);
  f.check(resigned, "yuksek", "İki kez 'Terk et' oyunu bitirmedi");
  if (resigned) {
    await page.locator(".endcard").waitFor({ timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(2500);
    boxes.resigned = boxKey(await boardGeom(page));
    shots.push(await shot(page, testInfo, "e-terk"));
  }

  for (const [k, v] of Object.entries(boxes)) {
    if (k !== "base" && v) f.check(near(v, boxes.base), "orta", `Tahta kutusu '${k}' adımında değişti (${boxes.base} → ${v})`);
  }
  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { boxes, errors: log.errors, shots, findings: f.items });
});

// 6. Kalicilik: yenileyip geri gel, veri yerinde; yedek indir ve geri yukle (Ayarlar -> Veri).
// Veri koruma ozelligi (core/vault.js) yapim asamasinda: mevcut olani dener, olmayani kayda gecirir.

import { test, expect } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Findings, OUT, api, gameMoves, goto, isTouch, openGame, press, readyProfile, record, shot, tapSquare, waitApp, watchConsole,
} from "./helpers.mjs";

/** Worker'in IndexedDB'ye yazmasini bekler (bridge.js whenSaved + kalici kayit gecikmesi). */
async function saved(page) {
  await page.waitForTimeout(1500);
  await page.evaluate(async () => (await import("/static/js/runtime/bridge.js")).whenSaved());
}

test("Kalıcılık ve yedek", async ({ page }, testInfo) => {
  // Uc tam acilis (ilk, yenileme, geri yukleme sonrasi): Firefox'ta her biri 50-70 sn surebiliyor.
  // P32 olcumu: bos makinede Playwright Firefox'u ilk acilis 7,1 sn, yenileme 7,8 sn, yeni sekme 6,1 sn
  // (Chromium 5,7 / 3,1 / 2,6); tek sekme kilidi beklemesi yok. Zaman asimi uygulamadan degil, paralel
  // yuk altinda Playwright Firefox'unun wasm/Pyodide acilisindan (bkz. p11 raporu): test bu yuzden "yavas".
  test.slow(testInfo.project.name.startsWith("firefox"), "Firefox'ta açılış yavaş");
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const out = {};
  await readyProfile(page, testInfo);

  // a) Bir hamle oyna, yenile: profil, oyun ve hamle yerinde mi?
  const game = await openGame(page, { mode: "free", movetime_ms: 200 });
  await tapSquare(page, testInfo, "e2");
  await tapSquare(page, testInfo, "e4");
  await page.waitForFunction(() => ["mine", "plan"].includes(document.querySelector(".play-layout")?.dataset.state)
    && /e4/.test(document.getElementById("cmd-last")?.textContent || document.body.textContent), null, { timeout: 20_000 }).catch(() => {});
  let before = await gameMoves(page, game.id);
  if (before.length < 2) {
    // Girdi bu profilde calismadiysa (bkz. 03) kalicilik yine de sinanir: hamle API ile.
    f.add("orta", "Kalıcılık denemesinde tahtaya dokunarak hamle yapılamadı; hamle API ile yapıldı");
    await api(page, "POST", `/api/play/${game.id}/move`, { uci: "e2e4" });
    before = await gameMoves(page, game.id);
  }
  await saved(page);
  await page.reload();
  await waitApp(page);
  const onb = await page.locator(".onb").isVisible();
  f.check(!onb, "kritik", "Yenileyince profil kurulumu yeniden açıldı: veri kalıcı değil");
  const state = await api(page, "GET", "/api/state");
  const after = await gameMoves(page, game.id);
  out.reload = { before, after, players: state.data?.players?.length, hash: await page.evaluate(() => location.hash) };
  f.check(after.join(" ") === before.join(" ") && before.length >= 2, "kritik", `Yenileme sonrası oyun hamleleri kayboldu (${before.join(" ")} → ${after.join(" ")})`);
  await page.waitForFunction(() => document.querySelector(".play-layout .bd") || document.querySelector("#main .view"), null, { timeout: 20_000 });
  shots.push(await shot(page, testInfo, "a-yenilendi"));

  // b) Kapat-ac: yeni sekme ayni baglamda (ayni depo) - once eski sekme kapanir (tek sekme kilidi).
  const ctx = page.context();
  await page.close();
  const page2 = await ctx.newPage();
  watchConsole(page2);
  await page2.goto("/");
  await waitApp(page2);
  f.check(!(await page2.locator(".onb").isVisible()), "kritik", "Sekme kapatılıp yeniden açılınca profil kayboldu");
  const again = await gameMoves(page2, game.id);
  f.check(again.length === before.length, "kritik", `Sekme yeniden açılınca oyun kayboldu (${again.join(" ")})`);
  await api(page2, "DELETE", `/api/play/${game.id}`);

  // c) Yedek indir
  await goto(page2, "ayarlar");
  const download = page2.getByRole("button", { name: /Yedeği indir/ }).first();
  const hasBackup = await download.waitFor({ timeout: 15_000 }).then(() => true, () => false);
  f.check(hasBackup, "yuksek", "Ayarlar'da 'Yedeği indir' yok");
  let file = null;
  if (hasBackup) {
    await download.scrollIntoViewIfNeeded();
    shots.push(await shot(page2, testInfo, "c-veri-ayarlari"));
    const wait = page2.waitForEvent("download", { timeout: 30_000 });
    await press(page2, download);
    const dl = await wait.catch((e) => e);
    if (dl instanceof Error) f.add("yuksek", `'Yedeği indir' dosya indirmedi: ${dl.message.split("\n")[0]}`);
    else {
      mkdirSync(join(OUT, "downloads"), { recursive: true });
      file = join(OUT, "downloads", `${testInfo.project.name}-${dl.suggestedFilename()}`);
      await dl.saveAs(file);
      const head = readFileSync(file).subarray(0, 16).toString("latin1");
      out.backup = { name: dl.suggestedFilename(), bytes: readFileSync(file).length, sqlite: head === "SQLite format 3\u0000" };
      f.check(out.backup.sqlite, "yuksek", `İndirilen yedek SQLite değil (${JSON.stringify(head)})`);
    }
  }

  // d) Veriyi degistir (ikinci profil), yedekten yukle: degisiklik geri alinmali.
  if (file) {
    const extra = await api(page2, "POST", "/api/profiles", { name: "Geçici Profil", rating_estimate: 1200 });
    await saved(page2);
    const count = (await api(page2, "GET", "/api/state")).data?.players?.length;
    const picker = page2.locator('input[type="file"]').first();
    await picker.setInputFiles(file);
    const dialog = page2.locator(".overlay, [role=dialog]").filter({ hasText: /yedek/i }).first();
    const shown = await dialog.waitFor({ timeout: 15_000 }).then(() => true, () => false);
    f.check(shown, "yuksek", "Yedek dosyası seçilince onay penceresi açılmadı");
    if (shown) {
      shots.push(await shot(page2, testInfo, "d-geri-yukleme-onayi"));
      const go = dialog.getByRole("button", { name: /Yedeği yükle|Üzerine yaz/ });
      const nav = page2.waitForEvent("load", { timeout: 60_000 }).then(() => true, () => false);
      await press(page2, go);
      const reloaded = await nav;
      f.check(reloaded, "yuksek", "Geri yüklemeden sonra uygulama yeniden açılmadı");
      await waitApp(page2);
      const players = (await api(page2, "GET", "/api/state")).data?.players || [];
      out.restore = { extraCreated: extra.ok, countBefore: count, after: players.map((p) => p.name) };
      f.check(!players.some((p) => p.name === "Geçici Profil"), "yuksek", `Geri yükleme yedekten sonraki değişikliği geri almadı (${players.map((p) => p.name).join(", ")})`);
      shots.push(await shot(page2, testInfo, "d-geri-yuklendi"));
      // Guvenlik kopyasi (varsa): Ayarlar -> Veri'de "Bu kopyaya don" / onceki veri
      await goto(page2, "ayarlar");
      await page2.waitForTimeout(1000);
      out.safetyCopy = await page2.locator(".vault-safety-slot").innerText().catch(() => "yok");
    }
  }

  // e) Kalici depolama satiri (varsa)
  out.storageRow = await page2.getByText(/Kalıcı depolama|Depolama/).first().innerText().catch(() => "yok");
  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { ...out, touch: isTouch(testInfo), errors: log.errors, shots, findings: f.items });
  expect(f.items.filter((i) => i.severity === "kritik"), JSON.stringify(f.items)).toEqual([]);
});

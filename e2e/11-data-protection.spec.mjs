// 11. Veri koruma ayarlari (Ayarlar -> Veri, core/vault.js): depolama satiri, kalici depolama istegi,
// yedek ve PGN indirme, gecersiz dosyanin reddi, geri yukleme onizlemesi (su anki veri ve yedek yan yana)
// ve "Vazgeç" ile verinin degismemesi. Geri yukleme sonunu 06 dener; burada onizleme ve iptal denenir.

import { test, expect } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Findings, OUT, api, auditLayout, goto, isTouch, press, record, shot, watchConsole } from "./helpers.mjs";
import { fullyInView, readyPlayer } from "./feature-helpers.mjs";

async function download(page, button, name) {
  const wait = page.waitForEvent("download", { timeout: 30_000 });
  await press(page, button);
  const dl = await wait.catch((e) => e);
  if (dl instanceof Error) return { error: dl.message.split("\n")[0] };
  const dir = join(OUT, "downloads");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${test.info().project.name}-${name}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  return { file, name: dl.suggestedFilename(), bytes: readFileSync(file).length, head: readFileSync(file).subarray(0, 16).toString("latin1") };
}

test("Veri koruma ve geri yükleme önizlemesi", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const out = {};
  const touch = isTouch(testInfo);
  await readyPlayer(page, testInfo);
  // Yedekte ve PGN'de gorunecek bir oyun: uygulamanin kendi PGN aktarimiyla (canli oyun ancak analizle kayda gecer;
  // aktarim 10 yarim hamleden kisa oyunlari atar: ingest/sources.py min_plies).
  const pgn = '[Event "e2e"]\n[White "Deneme Analist"]\n[Black "Rakip"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 1-0\n';
  const job = await api(page, "POST", "/api/import/pgn", { pgn, username: "Deneme Analist" });
  for (let i = 0; job.ok && i < 60; i++) {
    const st = await api(page, "GET", `/api/jobs/${job.data.id}`);
    if (!st.ok || ["done", "failed", "error"].includes(st.data.status)) break;
    await page.waitForTimeout(500);
  }
  out.games = (await api(page, "GET", "/api/games")).data?.total;
  f.check(out.games >= 1, "orta", `PGN aktarımı oyun kaydetmedi (${out.games})`);
  await goto(page, "ayarlar");

  // a) Depolama satiri ve kalici depolama
  const storage = page.locator(".vault-lines").first();
  const hasStorage = await storage.waitFor({ timeout: 15_000 }).then(() => true, () => false);
  f.check(hasStorage, "yuksek", "Ayarlar'da depolama satırı yok");
  out.storageText = hasStorage ? (await storage.innerText()).replace(/\s+/g, " ").slice(0, 200) : null;
  const persist = page.getByRole("button", { name: /Kalıcı yap/ }).first();
  if (await persist.count()) {
    await persist.scrollIntoViewIfNeeded();
    shots.push(await shot(page, testInfo, "a-depolama"));
    await press(page, persist);
    const toast = page.locator("#toasts .toast").last();
    out.persistToast = await toast.waitFor({ timeout: 6000 }).then(() => toast.innerText(), () => null);
    out.persisted = await page.evaluate(() => navigator.storage?.persisted?.());
    f.check(out.persistToast || out.persisted, "orta", "'Kalıcı yap' sonrası bir sonuç söylenmedi (bildirim yok, durum değişmedi)");
  } else {
    out.persisted = await page.evaluate(() => navigator.storage?.persisted?.());
    out.persistButton = "yok";
  }

  // b) Yedek ve PGN indirme
  const backupBtn = page.getByRole("button", { name: /Yedeği indir/ }).first();
  await backupBtn.scrollIntoViewIfNeeded();
  out.backup = await download(page, backupBtn, "yedek");
  f.check(out.backup.head === "SQLite format 3\u0000", "yuksek", `Yedek indirilemedi ya da SQLite değil: ${out.backup.error || JSON.stringify(out.backup.head)}`);
  const pgnBtn = page.getByRole("button", { name: /PGN/ }).first();
  if (await pgnBtn.count()) {
    out.pgn = await download(page, pgnBtn, "pgn");
    f.check(!out.pgn.error && out.pgn.bytes > 0, "orta", `PGN indirilemedi: ${out.pgn.error || "boş dosya"}`);
    if (out.pgn.file) out.pgnHead = readFileSync(out.pgn.file, "utf8").slice(0, 120);
  } else f.add("dusuk", "Ayarlar'da 'Oyunları PGN olarak indir' yok");

  // c) Gecersiz dosya reddedilir
  const picker = page.locator('input[type="file"]').first();
  const junk = join(OUT, "downloads", `${testInfo.project.name}-gecersiz.sqlite`);
  writeFileSync(junk, "bu bir yedek degil\n");
  await picker.setInputFiles(junk);
  const err = page.locator("#toasts").getByText(/yedeği değil/);
  f.check(await err.waitFor({ timeout: 6000 }).then(() => true, () => false), "orta", "Geçersiz dosya seçilince 'yedeği değil' uyarısı çıkmadı");
  f.check(!(await page.locator(".vault-restore").isVisible()), "yuksek", "Geçersiz dosya için geri yükleme penceresi açıldı");

  // d) Onizleme: once yeni profil ekle (su anki veri yedekten farkli olsun), sonra yedegi sec
  if (out.backup.file) {
    await api(page, "POST", "/api/profiles", { name: "Önizleme Profili", rating_estimate: 1300 });
    await picker.setInputFiles(out.backup.file);
    const dialog = page.locator(".vault-restore");
    const shown = await dialog.waitFor({ timeout: 15_000 }).then(() => true, () => false);
    f.check(shown, "yuksek", "Yedek seçilince önizleme penceresi açılmadı");
    if (shown) {
      await page.waitForTimeout(400);
      shots.push(await shot(page, testInfo, "d-onizleme"));
      const cols = await dialog.locator(".vault-compare > *").allInnerTexts();
      out.preview = cols.map((c) => c.replace(/\s+/g, " ").slice(0, 160));
      const text = (await dialog.textContent()).replace(/\s+/g, " "); // innerText CSS buyuk harfini dondurur
      f.check(/Şu anki veri/.test(text) && /Yedek dosyası/.test(text), "orta", "Önizlemede 'Şu anki veri' ve 'Yedek dosyası' yan yana değil");
      f.check(/2 profil/.test(text) && /1 profil/.test(text) && /1 oyun/.test(text), "dusuk", `Önizleme profil sayılarını göstermiyor (beklenen şu an 2 profil, yedekte 1 profil ve 1 oyun): ${text.slice(0, 200)}`);
      f.check(/kopyası/.test(text), "dusuk", "Önizleme, yüklemeden önce güvenlik kopyası alınacağını söylemiyor");
      const actions = dialog.locator(".vault-actions");
      f.check(await fullyInView(actions), "orta", `Önizlemenin düğmeleri kaydırmadan görünmüyor (${JSON.stringify(await actions.boundingBox())}, ekran ${page.viewportSize().height})`);
      const a = await auditLayout(page, { minTarget: touch ? 44 : 0 });
      f.check(!a.hscroll, "orta", "Önizleme açıkken sayfa yana kayıyor");
      await press(page, dialog.getByRole("button", { name: "Vazgeç" }));
      await expect(dialog).toBeHidden({ timeout: 5000 });
      const players = (await api(page, "GET", "/api/state")).data?.players?.map((p) => p.name) || [];
      out.afterCancel = players;
      f.check(players.includes("Önizleme Profili"), "yuksek", `'Vazgeç' sonrası veri değişti (${players.join(", ")})`);
    }
  }
  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { ...out, errors: log.errors, shots, findings: f.items });
});

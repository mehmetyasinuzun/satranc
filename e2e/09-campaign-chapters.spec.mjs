// 9. Sefer bolumleri ve gorev dosyasi: bolum seridinde gezinme (kilitli bolum ne gerektigini soyler),
// ana hat, acik dosyalar panosu; gorev dosyasinda kurgu damgali senaryo ile kaynakli istihbarat notu ayri belgeler.

import { test, expect } from "@playwright/test";
import { Findings, auditLayout, goto, isTouch, press, record, shot, watchConsole } from "./helpers.mjs";
import { fullyInView, readyPlayer } from "./feature-helpers.mjs";

test("Sefer bölümleri ve görev dosyası", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const out = {};
  const touch = isTouch(testInfo);
  out.boot = await readyPlayer(page, testInfo);
  await goto(page, "sefer");

  const current = page.locator(".ch-nav .ch-tab[aria-pressed='true']");
  await expect(current, "Bölüm şeridinde seçili bölüm").toBeVisible({ timeout: 20_000 });
  out.tabs = await page.locator(".ch-nav .ch-tab").count();
  f.check(out.tabs >= 2, "yuksek", `Bölüm şeridinde ${out.tabs} bölüm var`);
  await expect(page.locator(".ch-head .ch-title")).toBeVisible();
  f.check(await page.locator(".ch-path .ch-step").count() > 0, "yuksek", "Ana hat yolu (görev adımları) yok");
  const board = page.locator("#acik-dosyalar");
  // textContent: .micro etiketleri CSS ile buyuk harfe cevrilir, innerText "BİR YER DEĞİL" doner.
  f.check(/bir yer değil/i.test(await board.textContent().catch(() => "")), "orta", "Açık dosyalar panosu yok ya da 'bir yer değil' demiyor");
  shots.push(await shot(page, testInfo, "a-bolum", { fullPage: true }));
  const a = await auditLayout(page, { minTarget: touch ? 44 : 0 });
  f.check(!a.hscroll, "yuksek", `Sefer bölüm görünümü yana kayıyor (${a.scrollWidth} > ${a.width})`);
  if (touch) {
    const tabs = await page.locator(".ch-nav .ch-tab").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
    f.check(tabs.every(([w, h]) => w >= 44 && h >= 44), "dusuk", `Bölüm sekmeleri 44px'ten küçük: ${JSON.stringify(tabs.slice(0, 4))}`);
  }

  // Kilitli bolume dokun: ne acacagini soylemeli; sonra acik bolume geri don.
  const locked = page.locator(".ch-nav .ch-tab.s-locked").first();
  if (await locked.count()) {
    await locked.scrollIntoViewIfNeeded();
    await press(page, locked);
    const note = page.locator(".ch-head.s-locked .notice");
    const said = await note.waitFor({ timeout: 8000 }).then(() => true, () => false);
    f.check(said, "orta", "Kilitli bölüm neyin açacağını söylemiyor");
    out.lockedNote = said ? (await note.innerText()).slice(0, 160) : null;
    f.check(await locked.getAttribute("aria-pressed") === "true", "dusuk", "Kilitli bölüme dokununca sekme seçili görünmüyor (aria-pressed)");
    shots.push(await shot(page, testInfo, "b-kilitli-bolum"));
    const first = page.locator(".ch-nav .ch-tab").first();
    await first.scrollIntoViewIfNeeded();
    await press(page, first);
    await expect(page.locator(".ch-head:not(.s-locked) .ch-title")).toBeVisible({ timeout: 8000 });
  } else out.lockedNote = "kilitli bölüm yok";

  // Gorev dosyasi
  const go = page.locator(".cp-current .btn.primary").first();
  await expect(go, "Sıradaki görev şeridinde düğme").toBeVisible();
  await press(page, go);
  const fiction = page.locator(".mf-fiction");
  const intel = page.locator(".mf-intel");
  await expect(fiction, "Görev dosyasında senaryo belgesi").toBeVisible({ timeout: 20_000 });
  const fText = await fiction.textContent();
  const iText = await intel.textContent().catch(() => "");
  out.missionFile = { fiction: fText.slice(0, 200), intel: iText.slice(0, 200), fictionLabel: await fiction.getAttribute("aria-label"), intelLabel: await intel.getAttribute("aria-label") };
  f.check(/kurgu/i.test(fText), "yuksek", "Senaryo belgesinde 'kurgu' damgası yok");
  f.check(/kaynak/i.test(iText), "yuksek", "İstihbarat notunda kaynak yok");
  const separate = await page.evaluate(() => {
    const a = document.querySelector(".mf-fiction"), b = document.querySelector(".mf-intel");
    return !!a && !!b && a !== b && !a.contains(b) && !b.contains(a);
  });
  f.check(separate, "yuksek", "Kurgu ve istihbarat notu ayrı belgeler değil (biri ötekinin içinde)");
  f.check(!/kurgu/i.test(iText), "orta", "İstihbarat notu da 'kurgu' diyor: gerçek kayıt ile kurgu karışıyor");
  await fiction.scrollIntoViewIfNeeded();
  shots.push(await shot(page, testInfo, "c-gorev-dosyasi", { fullPage: true }));
  const m = await auditLayout(page, { minTarget: touch ? 44 : 0 });
  f.check(!m.hscroll, "yuksek", `Görev dosyası yana kayıyor (${m.scrollWidth} > ${m.width})`);
  f.check(!m.overflowing.length, "orta", `Görev dosyasında ekrandan taşan metin: ${m.overflowing.slice(0, 2).map((o) => `${o.at} "${o.text}"`).join("; ")}`);
  const start = page.getByRole("button", { name: /Göreve (başla|dön)/ }).first();
  f.check(await start.count() > 0, "yuksek", "Görev dosyasında 'Göreve başla' yok");
  if (await start.count()) {
    await start.scrollIntoViewIfNeeded();
    f.check(await fullyInView(start), "dusuk", "'Göreve başla' düğmesi kaydırınca da tam görünmüyor");
  }

  // Geri: bolum gorunumune donmeli
  await page.goBack();
  const back = await page.locator(".ch-nav").waitFor({ timeout: 15_000 }).then(() => true, () => false);
  f.check(back, "orta", "Tarayıcının geri tuşu görev dosyasından bölüm görünümüne dönmedi");

  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { ...out, errors: log.errors, shots, findings: f.items });
});

// 18. Ogren: sifirdan gelen kisi ilk kurulumda "siber istihbarat"i secer, ilk sahneyi kart kart gecer,
// karar verir; ilerleme sayfa yenilenince durur. Alet dolabi ve teknik gezgini tarayicida calisir.

import { test, expect } from "@playwright/test";
import { Findings, auditLayout, goto, isTouch, openApp, press, record, shot, watchConsole } from "./helpers.mjs";

/** Ekrandaki karti (dogru ya da yanlis) cevaplar. */
async function answer(page) {
  const ask = page.locator(".la-ask");
  const kind = (await ask.getAttribute("class")).match(/k-(\w+)/)[1];
  if (kind === "choice" || kind === "tf") await press(page, ask.locator(".la-opt").first());
  else {
    if (kind === "sort") for (const row of await ask.locator(".la-row").all()) await press(page, row.locator("button").first());
    else if (kind === "order") for (const b of await ask.locator(".la-opt").all()) await press(page, b);
    else if (kind === "match") for (const b of await ask.locator(".la-match .la-opts").last().locator(".la-opt").all()) await press(page, b);
    else await press(page, ask.locator(kind === "spot" ? ".la-line" : ".la-chip").first());
    await press(page, ask.locator(".la-check"));
  }
  await expect(page.locator(".la-verdict")).toBeVisible();
  return kind;
}

test("Öğren: kurulumdan ilk karara", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  await openApp(page);
  const onb = page.locator(".onb");
  await onb.locator("input[type=text]").fill("Sıfırdan Gelen");
  await press(page, onb.getByRole("button", { name: /Devam/ }));
  await expect(onb.locator(".choice").first()).toHaveAttribute("aria-pressed", "true");
  await press(page, onb.getByRole("button", { name: /^Başla$/ }));
  await expect(onb).toBeHidden();
  await expect(page.locator(".la-hero")).toBeVisible();
  shots.push(await shot(page, testInfo, "1-ogren"));
  await press(page, page.locator(".la-hero .btn.primary"));
  await press(page, page.getByRole("button", { name: /^Başla/ }));

  const kinds = new Set();
  let drilled = false;
  for (let i = 0; i < 12; i++) {
    await expect(page.locator(".la-ask, .la-deed, .la-next, .la-drill").first()).toBeVisible();
    if (await page.locator(".la-deed").count()) break;
    if (await page.locator(".la-ask").count()) {
      kinds.add(await answer(page));
      const a = await auditLayout(page, { minTarget: isTouch(testInfo) ? 44 : 0 });
      f.check(!a.hscroll, "yuksek", `Kart yana kayıyor (${[...kinds].pop()})`);
    }
    if (await page.locator(".la-drill").count()) {
      // Tahtada dene: cozumu ac, iki yonlu dersi gor, hikayeye don.
      drilled = true;
      const a = await auditLayout(page, { minTarget: isTouch(testInfo) ? 44 : 0 });
      f.check(!a.hscroll, "yuksek", "Tahta görevi yana kayıyor");
      await press(page, page.getByRole("button", { name: "Çözümü göster" }));
      await expect(page.locator(".la-bridge")).toBeVisible();
      shots.push(await shot(page, testInfo, "2-tahtada"));
    }
    await press(page, page.locator(".la-next"));
    await expect(page.locator(".la-next:disabled, .la-verdict")).toHaveCount(0); // siradaki kart geldi
  }
  expect(kinds.size).toBeGreaterThan(3);
  expect(drilled).toBe(true);
  shots.push(await shot(page, testInfo, "2-karar"));
  await press(page, page.locator(".la-deed").first());
  await expect(page.locator(".la-eyes")).toBeVisible();
  shots.push(await shot(page, testInfo, "3-sonuc"));

  await goto(page, "ogren");
  await expect(page.locator(".la-chapter .la-hat")).toHaveCount(1);
  await expect(page.locator(".la-chapter").first()).toContainText("7/7");
  await page.waitForTimeout(1500); // tarayici ici veritabani diske yazilsin
  await page.reload();
  await expect(page.locator(".la-chapter").first()).toContainText("7/7", { timeout: 60_000 });

  await goto(page, "ogren/aletler");
  await page.getByRole("searchbox").fill("mimikatz");
  await expect(page.locator(".la-job .la-tool")).toHaveCount(1);
  await expect(page.locator(".la-facts")).toContainText("LSASS");
  await goto(page, "ogren/teknikler");
  await page.getByRole("searchbox").fill("T1566.001");
  await press(page, page.locator(".la-techs .ttp-chip").first());
  await expect(page.locator(".ttp-pop.in")).toBeVisible();
  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  expect(log.errors).toEqual([]);
  record(testInfo, { errors: log.errors, shots, findings: f.items });
});

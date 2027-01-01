// 19. Uygulama: dosya masasinda bir dosya bastan sona incelenir (ipucu, satir isaretleme, yarida birakma, rapor),
// sonra on soruluk olcum yapilir ve sonucu ozet sayfasinda durur.

import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { Findings, auditLayout, goto, isTouch, onboard, openApp, press, record, shot, watchConsole } from "./helpers.mjs";

const { labs } = JSON.parse(readFileSync(new URL("../training/learn/labs.json", import.meta.url), "utf8"));
const LAB = labs.find((l) => l.key === "posta");

/** Acik sorunun dogru cevabini ekrandan verir. */
async function solve(page, ask) {
  const box = page.locator(".lb-ask");
  if (ask.type === "lines") {
    for (const n of ask.need) await press(page, page.locator(`.lb-log [data-n="${n}"]`));
    await press(page, page.locator(".lb-pick .btn"));
  } else if (ask.type === "value") {
    await box.locator(".la-value input").fill(ask.accept[0]);
    await press(page, box.locator(".la-check"));
  } else if (ask.type === "choice") await press(page, box.locator(".la-opt", { hasText: ask.options.find((o) => o.ok).t }).first());
  else {
    if (ask.type === "order") for (const t of ask.items) await press(page, box.locator(".la-opt", { hasText: t }).first());
    else if (ask.type === "sort") for (const t of ask.items) await press(page, box.locator(".la-row", { hasText: t.t }).locator(".seg button").nth(t.b));
    else if (ask.type === "build") for (const t of ask.need) await press(page, box.locator(".la-chip").getByText(t, { exact: true }));
    else if (ask.type === "match") for (const t of ask.pairs) for (const [side, text] of [[0, t.a], [1, t.b]]) await press(page, box.locator(".la-match .la-opts").nth(side).locator("button", { hasText: text }));
    await press(page, box.locator(".la-check"));
  }
  await expect(box.locator(".la-verdict.ok")).toBeVisible();
}

test("Dosya masası: baştan sona bir dosya", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  await openApp(page);
  await onboard(page, testInfo, "Masa Başında");
  await goto(page, "ogren/dosya");
  await expect(page.locator(".lb-card")).toHaveCount(labs.length);
  shots.push(await shot(page, testInfo, "1-liste", { fullPage: true }));
  await press(page, page.locator(".lb-card", { hasText: LAB.title }));
  await press(page, page.getByRole("button", { name: /Masaya otur/ }));

  // Suzgec satirlari azaltir ve sayiyi soyler.
  await page.getByRole("searchbox").fill("received");
  await expect(page.locator(".lb-filter [role=status]")).toHaveText(/^3\/\d+ satır$/);
  await page.getByRole("searchbox").fill("");

  for (const [i, step] of LAB.steps.entries()) {
    await expect(page.locator(".lb-ask")).toContainText(`Soru ${i + 1} / ${LAB.steps.length}`);
    if (step.ask.type === "value" && i === 1) {
      await page.locator(".la-value input").fill("bilmem");
      await press(page, page.locator(".la-value .la-check"));
      await expect(page.locator(".lb-hint")).toBeVisible(); // ilk yanlista cevap degil, ipucu gelir
      shots.push(await shot(page, testInfo, "2-ipucu"));
    }
    const a = await auditLayout(page, { minTarget: isTouch(testInfo) ? 44 : 0 });
    f.check(!a.hscroll, "yuksek", `Dosya masası yana kayıyor (soru ${i + 1})`);
    await solve(page, step.ask);
    await expect(page.locator(".lb-side .lb-facts li")).toHaveCount(i + 1);
    if (i === 2) { // yarida birakinca kaldigi yerden surer
      await goto(page, "ogren/dosya");
      await expect(page.locator(".lb-card", { hasText: LAB.title })).toContainText(`3/${LAB.steps.length} adım`);
      await press(page, page.locator(".lb-card", { hasText: LAB.title }));
      continue;
    }
    await press(page, page.locator(".la-next"));
  }
  await expect(page.locator(".lb-report .lb-score")).toContainText("%93"); // tek ipucu, gerisi ilk denemede
  await expect(page.locator(".lb-timeline li")).toHaveCount(LAB.steps.length);
  await expect(page.locator(".lf-rival")).toBeVisible();
  shots.push(await shot(page, testInfo, "3-rapor", { fullPage: true }));
  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  expect(log.errors).toEqual([]);
  record(testInfo, { errors: log.errors, shots, findings: f.items });
});

test("Ölçüm ve sahadaki bağ", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  await openApp(page);
  await onboard(page, testInfo, "Ölçülen Kişi");
  await goto(page, "ogren/olcum/sinav");
  for (let i = 1; i <= 10; i++) {
    await expect(page.locator(".la-stage")).toContainText(`soru ${i} / 10`);
    await press(page, page.locator(".la-opt.is-unknown"));
  }
  await expect(page.locator(".la-title")).toHaveText("0/10");
  await goto(page, "ogren/olcum");
  await expect(page.locator(".lr-compare")).toContainText("0/10");
  await expect(page.locator(".lr-topics li")).toHaveCount(10);
  const a = await auditLayout(page, { minTarget: isTouch(testInfo) ? 44 : 0 });
  f.check(!a.hscroll, "yuksek", "Ölçüm sayfası yana kayıyor");
  shots.push(await shot(page, testInfo, "1-olcum", { fullPage: true }));
  expect(log.errors).toEqual([]);
  record(testInfo, { errors: log.errors, shots, findings: f.items });
});

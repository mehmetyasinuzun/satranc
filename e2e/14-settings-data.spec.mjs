// 14. Ayarlar (P32): oyunsuz profilde PGN disa aktarma kapali ve nedeni yazili; dokunmatikte satirlar ve
// denetimler 44 px; "Hakkında ve lisanslar" satiri calisir.

import { test, expect } from "@playwright/test";
import { goto, isTouch, press, readyProfile } from "./helpers.mjs";
import { skipArrival } from "./feature-helpers.mjs";

test.beforeEach(async ({ page }, testInfo) => {
  await readyProfile(page, testInfo);
  await skipArrival(page);
  await goto(page, "ayarlar");
});

test("PGN dışa aktarma: oyun yokken kapalı, nedeni yazılı", async ({ page }) => {
  const pgn = page.getByRole("button", { name: /Oyunları PGN olarak indir/ });
  await expect(pgn).toBeDisabled({ timeout: 10_000 });
  await expect(page.locator(".vault-pgn-none")).toHaveText("Henüz dışa aktarılacak oyun yok.");
  await expect(page.locator(".vault-pgn-none")).toBeVisible();
});

test("Ayarlar satırları dokunmatikte 44 px; 'Hakkında ve lisanslar' açılır", async ({ page }, testInfo) => {
  await page.locator(".setting-row").first().waitFor();
  if (isTouch(testInfo)) {
    const small = await page.evaluate(() => {
      const out = [];
      const tall = (el) => el.getBoundingClientRect().height >= 43.5;
      for (const row of document.querySelectorAll(".setting-row")) {
        if (!tall(row)) out.push(`satır: ${row.textContent.trim().slice(0, 30)}`);
        for (const c of row.querySelectorAll("button, label.check, input[type=range], select")) {
          if (c.offsetParent && !tall(c)) out.push(`${c.tagName.toLowerCase()}: ${(c.textContent || c.getAttribute("aria-label") || "").trim().slice(0, 30)}`);
        }
      }
      return out;
    });
    expect(small, small.join(" | ")).toEqual([]);
  }
  const row = page.locator(".setting-row", { hasText: "Hakkında ve lisanslar" });
  await row.scrollIntoViewIfNeeded();
  await press(page, row.getByRole("button"));
  await page.waitForFunction(() => location.hash.includes("hakkinda"), null, { timeout: 10_000 });
});

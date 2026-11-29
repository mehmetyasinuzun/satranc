// 17. Bildirimler acik pencerenin denetimlerini ortmez (#83): tanitim penceresi ve onay kutusu
// acikken gelen bildirimler (gercek guncelleme, kayit, basarim) pencerenin disinda kalir; dugmeler
// dokunulabilir. Tur acikken tour.css'in kurali gecerli (yerlesim devreye girmez).

import { test, expect } from "@playwright/test";
import { openApp, press } from "./helpers.mjs";

/** Uc kalici bildirim (biri dugmeli), tanitimi ortmus olan "Yeni sürüm var." dahil. */
async function pushToasts(page) {
  await page.evaluate(async () => {
    const { toast } = await import("/static/js/ui/overlays.js");
    const long = 10 * 60 * 1000;
    toast("Yeni sürüm var.", "info", { duration: long, action: { label: "Yenile", run: () => {} } });
    toast("Kayıt tamamlandı.", "success", { duration: long });
    toast("Başarım açıldı: İlk adım", "success", { duration: long });
  });
  // Giris canlandirmasi bitsin (konum olcumu kaymasin).
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.target?.closest?.("#toasts")).map((a) => a.finished.catch(() => {}))));
}

/** Acik penceredeki gorunur denetimlerden bir bildirimin altinda kalanlar; bildirimler ekranda mi. */
async function covered(page) {
  return page.evaluate(() => {
    const box = [...document.querySelectorAll(".overlay > .modal")].pop();
    if (!box) return { error: "pencere yok" };
    const side = document.documentElement.dataset.toastLayer || null;
    const all = [...document.querySelectorAll("#toasts .toast:not(.leaving)")];
    // Gizli yigin (yer yok) dokunulmaz ve gorunmez olmali; ortme sayilmaz.
    const ghost = all.every((t) => getComputedStyle(t).pointerEvents === "none" && getComputedStyle(t).opacity === "0");
    const toasts = side === "hide" && ghost ? [] : all.map((t) => t.getBoundingClientRect());
    const cut = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const hidden = [...box.querySelectorAll("button, input, select, textarea, a[href], .choice")]
      .filter((el) => el.getClientRects().length)
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.bottom > 0 && r.top < innerHeight && toasts.some((t) => cut(t, r)))
      .map(({ el }) => (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 30));
    const offscreen = toasts.filter((t) => t.top < 0 || t.bottom > innerHeight + 1 || t.left < 0 || t.right > innerWidth + 1).length;
    return { count: all.length, hidden, offscreen, side, ghost,
      hscroll: document.documentElement.scrollWidth > innerWidth + 1 };
  });
}

async function expectClear(page, step) {
  await expect.poll(async () => (await covered(page)).hidden, { message: `${step}: bildirimin altında kalan denetim`, timeout: 5_000 }).toEqual([]);
  const state = await covered(page);
  expect(state.count, `${step}: bildirimler yerinde`).toBe(3);
  // Genis ekranda yer hep var: yigin pencerenin yaninda gorunur kalir.
  if (test.info().project.name.match(/1280|1920|firefox/)) expect(state.side, `${step}: masaüstünde yan sütun`).toMatch(/right|left/);
  expect(state.offscreen, `${step}: ekran dışında bildirim`).toBe(0);
  expect(state.hscroll, `${step}: yatay kaydırma`).toBe(false);
  return state;
}

test("Tanıtım penceresi: bildirimler düğmeleri örtmez", async ({ page }) => {
  await openApp(page);
  const onb = page.locator(".onb");
  await expect(onb).toBeVisible();
  await pushToasts(page);
  const log = [await expectClear(page, "ad")];
  const input = onb.locator("input[type=text]");
  await press(page, input);
  await input.fill("Bildirim Deneme");
  log.push(await expectClear(page, "ad yazılırken"));
  await press(page, onb.getByRole("button", { name: /Devam/ }));
  log.push(await expectClear(page, "deneyim"));
  await press(page, onb.locator(".choice").first());
  await press(page, onb.getByRole("button", { name: /^Devam$/ }));
  log.push(await expectClear(page, "hedef"));
  await press(page, onb.locator(".choice").first());
  await press(page, onb.getByRole("button", { name: "Dosyayı aç" }));
  await expect(onb).toBeHidden();
  // Pencere kapaninca bildirimler olagan yerlerine doner.
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.toastLayer ?? null)).toBe(null);
  test.info().annotations.push({ type: "yerlesim", description: log.map((s) => s.side).join(" → ") });
});

test("Onay kutusu: bildirimler düğmeleri örtmez; tur açıkken yerleşim devreye girmez", async ({ page }) => {
  await openApp(page);
  // Kisa pencere: onay kutusu (dugmeleri sagda ve altta).
  await page.evaluate(async () => {
    const { confirm } = await import("/static/js/ui/overlays.js");
    window.__confirmed = confirm("Deneme", "Bu bir deneme onay kutusudur.", { ok: "Onayla" });
  });
  await pushToasts(page);
  await expectClear(page, "onay");
  // Gizliyken (yer yok) sure islemez: kisa bildirim pencere acikken kaybolmaz, kapaninca gorunur.
  // (Yeni bildirim en eskisini yigindan atar, yigin kisalip gorunur yere sigabilir: denetim yalniz gizli kaldiysa.)
  let hiddenNow = false;
  if ((await covered(page)).side === "hide") {
    await page.evaluate(async () => (await import("/static/js/ui/overlays.js")).toast("Kısa bildirim", "info", { duration: 800 }));
    await page.waitForTimeout(2000);
    hiddenNow = (await covered(page)).side === "hide";
    if (hiddenNow) await expect(page.locator("#toasts").getByText("Kısa bildirim")).toHaveCount(1);
  }
  const ok = page.locator(".overlay .modal").last().getByRole("button", { name: "Onayla" });
  await press(page, ok);
  expect(await page.evaluate(() => window.__confirmed)).toBe(true);
  if (hiddenNow) await expect(page.locator("#toasts").getByText("Kısa bildirim")).toBeVisible();

  // Tur acikken (body:has(.tour)) yerlesim tour.css'e birakilir.
  await page.evaluate(async () => {
    const { confirm } = await import("/static/js/ui/overlays.js");
    document.body.append(Object.assign(document.createElement("div"), { className: "tour" }));
    confirm("Deneme", "Tur açıkken.", { ok: "Tamam" });
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.dataset.toastLayer ?? null)).toBe(null);
});

// Yeni ozellik senaryolarinin (09-12) yardimcilari. helpers.mjs'e dokunmadan onun uzerine kurulur.

import { readyProfile, press } from "./helpers.mjs";

/** Ilk profil acilisindaki giris sekansini (ambience.js .arrival) oyuncu gibi "Geç" ile kapatir. */
export async function skipArrival(page) {
  const arrival = page.locator(".arrival");
  if (await arrival.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    const skip = arrival.locator(".arr-skip");
    if (await skip.isVisible().catch(() => false)) await press(page, skip).catch(() => {});
    await arrival.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    return true;
  }
  return false;
}

/** Profil kur + giris sekansini gec. */
export async function readyPlayer(page, testInfo) {
  const timing = await readyProfile(page, testInfo);
  const arrival = await skipArrival(page);
  return { ...timing, arrival };
}

/** Ogenin tamami gorunur alanda mi. */
export async function fullyInView(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
  }).catch(() => false);
}

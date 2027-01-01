// Yeni ozellik senaryolarinin (09-12) yardimcilari. helpers.mjs'e dokunmadan onun uzerine kurulur.

import { readyProfile, press } from "./helpers.mjs";

/** Profil kur. */
export async function readyPlayer(page, testInfo) {
  return readyProfile(page, testInfo);
}

/** Ogenin tamami gorunur alanda mi. */
export async function fullyInView(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1;
  }).catch(() => false);
}

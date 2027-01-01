// Hash yonlendirici: #/@profil/gorunum/arg1/arg2?anahtar=deger
// Sunucu yalnizca "/" sunar; derin baglantilar sunucu degisikligi gerektirmez.
// Gorunumler ilk ziyarette dinamik yuklenir ve {mount, update, unmount} saglar.

import { store } from "./store.js";
import { hotkeys } from "./hotkeys.js";
import { closeLayers } from "../ui/overlays.js";
import { viewTransition } from "../ui/motion.js";
import { doorOf, sectionTabs } from "./sections.js";

const VIEWS = {
  pano: () => import("../views/home.js"),
  ogren: () => import("../views/learn.js"),
  oyna: () => import("../views/play.js"),
  analiz: () => import("../views/review.js"),
  bulmaca: () => import("../views/puzzles.js"),
  repertuar: () => import("../views/repertoire.js"),
  kesif: () => import("../views/explore.js"),
  istihbarat: () => import("../views/intel.js"),
  dusmanlar: () => import("../views/adversaries.js"),
  sefer: () => import("../views/campaign.js"),
  vaka: () => import("../views/cases.js"),
  patika: () => import("../views/path.js"),
  aktar: () => import("../views/import.js"),
  dosya: () => import("../views/dossier.js"),
  ayarlar: () => import("../views/settings.js"),
  hakkinda: () => import("../views/about.js"),
  rehber: () => import("../views/howto.js"),
};

// mounting: gorunumun suren kurulumu ya da guncellemesi (bitince null).
let current = { name: null, module: null, el: null, key: null, mounting: null };
let root = null;
let token = 0;
// Terk edilmis ama hala veri bekleyen kurulumlar: modul -> soz. Ayni gorunume donulurse once bu biter,
// yoksa eski kurulum yeni ekranin durumunu ezerdi.
const leftovers = new Map();
const LEFTOVER_WAIT = 8000;

export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, "");
  const [pathPart, queryPart = ""] = raw.split("?");
  const segments = pathPart.split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; } // elle bozulmus adres bos ekran acmasin
  });
  let slug = null;
  if (segments[0]?.startsWith("@")) slug = segments.shift().slice(1);
  const view = segments.shift() || "pano";
  const query = Object.fromEntries(new URLSearchParams(queryPart));
  return { slug, view: VIEWS[view] ? view : "pano", args: segments, query };
}

export function href(view, args = [], query = {}) {
  const slug = store.get("profile")?.slug;
  const path = [slug ? `@${slug}` : null, view, ...args.map((a) => encodeURIComponent(a))]
    .filter(Boolean).join("/");
  const search = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  const tail = search.toString();
  return `#/${path}${tail ? `?${tail}` : ""}`;
}

export function navigate(view, args = [], query = {}, { replace = false } = {}) {
  const target = href(view, args, query);
  if (replace) {
    history.replaceState(null, "", target);
    route();
  } else if (location.hash !== target) {
    location.hash = target;
  } else {
    route();
  }
}

/** Adresi gecmise yazmadan ve ekrani yeniden kurmadan degistirir. */
export function replaceHash(view, args = [], query = {}) {
  history.replaceState(null, "", href(view, args, query));
}

/** Gorunum icinde ply gibi kucuk degisiklikler: gecmisi kirletmez. */
export function replaceQuery(query) {
  const parsed = parseHash();
  const next = href(parsed.view, parsed.args, { ...parsed.query, ...query });
  history.replaceState(null, "", next);
}

function settle(promise, limit) {
  return Promise.race([promise.catch(() => {}), new Promise((done) => setTimeout(done, limit))]);
}

/** Kurulum hatasi: eski ekran yeni adreste kalmaz, ne oldugu ve cikis yolu soylenir. */
function showError(el, error) {
  console.error(error);
  const retry = document.createElement("button");
  retry.className = "btn primary";
  retry.textContent = "Yeniden dene";
  retry.addEventListener("click", () => remount());
  const box = document.createElement("div");
  box.className = "empty";
  box.setAttribute("role", "alert");
  const title = document.createElement("p");
  title.className = "prose";
  title.textContent = "Bu bölüm açılamadı.";
  const detail = document.createElement("p");
  detail.className = "small faint";
  detail.textContent = error?.message || "Bilinmeyen hata.";
  box.append(title, detail, retry);
  el.replaceChildren(box);
}

/** Suren is bitince: gorunum bu arada terk edildiyse geriye sayac, dinleyici birakmamasi saglanir. */
function track(owner, promise) {
  const run = Promise.resolve(promise).catch((error) => {
    if (current === owner) showError(owner.el, error);
  });
  owner.mounting = run;
  run.then(() => {
    if (owner.mounting === run) owner.mounting = null;
    if (current !== owner && leftovers.get(owner.module) === run) {
      leftovers.delete(owner.module);
      if (current.module !== owner.module) unmount(owner);
    }
  });
  return run;
}

function unmount(view) {
  try { view.module?.unmount?.(); } catch (error) { console.error(error); }
}

function markRail(view) {
  const door = doorOf(view)?.key || view;
  document.querySelectorAll(".rail a").forEach((a) => {
    a.classList.toggle("active", a.dataset.door === door);
    if (a.dataset.door === door) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  document.dispatchEvent(new CustomEvent("route:active", { detail: view }));
}

/** Kapinin sekmeleri gorunumun ustunde durur; dar ekranda secili sekme gorunur alana kayar. */
function placeTabs(parsed) {
  const old = root.querySelector(":scope > .sub-tabs");
  const tabs = sectionTabs(parsed, href);
  if (old && tabs) old.replaceWith(tabs); else if (tabs) root.prepend(tabs); else old?.remove();
  const now = tabs?.querySelector("[aria-current]");
  if (now) tabs.scrollLeft = now.offsetLeft - (tabs.clientWidth - now.offsetWidth) / 2;
}

/**
 * Adresteki gorunumu acar. Veri yuklemesi gezinmeyi bekletmez: yavas ya da takilan bir istek surerken
 * baska bolume gecilebilir; son gezinme gecerlidir (token).
 */
export async function route() {
  const mine = ++token;
  const parsed = parseHash();
  const key = `${parsed.view}/${parsed.args.join("/")}`;
  store.set("route", parsed);

  if (current.name === parsed.view && current.module?.update) {
    const owner = current;
    if (owner.mounting) await owner.mounting; // ayni gorunumun kurulumu bitmeden guncellenmez
    if (mine !== token || current !== owner) return;
    const changed = key !== owner.key;
    if (changed) placeTabs(parsed);
    owner.key = key;
    await track(owner, (async () => owner.module.update(parsed.args, parsed.query, changed))());
    return;
  }

  let module = null;
  let failure = null;
  try {
    module = await VIEWS[parsed.view]();
  } catch (error) {
    failure = error;
  }
  if (module && leftovers.has(module)) await settle(leftovers.get(module), LEFTOVER_WAIT);
  if (mine !== token) return;

  const leaving = current;
  if (leaving.mounting) leftovers.set(leaving.module, leaving.mounting);
  const el = document.createElement("div");
  el.className = `view view-${parsed.view}`;
  const owner = { name: failure ? null : parsed.view, module, el, key, mounting: null };
  // Gecis yalnizca DOM degisimini sarar; veri yuklemesi gecisin DISINDA surer.
  let mounting = null;
  await viewTransition(() => {
    unmount(leaving);
    if (leaving.name && leaving.name !== parsed.view) closeLayers();
    hotkeys.setScope(parsed.view);
    current = owner;
    root.replaceChildren(el);
    placeTabs(parsed);
    root.scrollTo({ top: 0, behavior: "instant" });
    if (failure) showError(el, failure);
    else mounting = track(owner, (async () => module.mount(el, parsed.args, parsed.query))());
  });
  markRail(parsed.view);
  await mounting;
}

export function startRouter(container) {
  root = container;
  window.addEventListener("hashchange", () => {
    // Geri tusu baska bir profilin adresine donebilir: profil de onunla degisir.
    const { slug } = parseHash();
    if (slug && slug !== store.get("profile")?.slug && onProfile) onProfile(slug);
    else route();
  });
  route();
}

let onProfile = null;
export function setProfileHandler(fn) {
  onProfile = fn;
}

export function remount() {
  current = { ...current, name: null };
  return route();
}

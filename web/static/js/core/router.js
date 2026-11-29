// Hash yonlendirici: #/@profil/gorunum/arg1/arg2?anahtar=deger
// Sunucu yalnizca "/" sunar; derin baglantilar sunucu degisikligi gerektirmez.
// Gorunumler ilk ziyarette dinamik yuklenir ve {mount, update, unmount} saglar.

import { store } from "./store.js";
import { hotkeys } from "./hotkeys.js";
import { viewTransition } from "../ui/motion.js";

const VIEWS = {
  pano: () => import("../views/home.js"),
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

let current = { name: null, module: null, el: null, key: null };
let root = null;
let busy = false;

export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, "");
  const [pathPart, queryPart = ""] = raw.split("?");
  const segments = pathPart.split("/").filter(Boolean).map(decodeURIComponent);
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

/** Gorunum icinde ply gibi kucuk degisiklikler: gecmisi kirletmez. */
export function replaceQuery(query) {
  const parsed = parseHash();
  const next = href(parsed.view, parsed.args, { ...parsed.query, ...query });
  history.replaceState(null, "", next);
}

export async function route() {
  if (busy) {
    queued = true;
    return;
  }
  busy = true;
  try {
    const parsed = parseHash();
    const key = `${parsed.view}/${parsed.args.join("/")}`;
    store.set("route", parsed);
    if (current.name === parsed.view && current.module?.update) {
      await current.module.update(parsed.args, parsed.query, key !== current.key);
      current.key = key;
      return;
    }
    const loader = VIEWS[parsed.view];
    const module = await loader();
    // Gecis yalnizca DOM degisimini sarar; veri yuklemesi gecisin DISINDA surer.
    // Aksi halde tarayici gecis bitene (veri gelene) kadar ekrani boyamaz: iskelet
    // gorunmez, eski sayfa donmus kalir.
    let mounting = null;
    const swap = () => {
      if (current.module?.unmount) {
        try { current.module.unmount(); } catch (error) { console.error(error); }
      }
      hotkeys.setScope(parsed.view);
      root.replaceChildren();
      const el = document.createElement("div");
      el.className = `view view-${parsed.view}`;
      root.appendChild(el);
      current = { name: parsed.view, module, el, key };
      root.scrollTo({ top: 0, behavior: "instant" });
      mounting = module.mount(el, parsed.args, parsed.query);
    };
    await viewTransition(swap);
    await mounting;
    document.querySelectorAll(".rail a").forEach((a) => {
      a.classList.toggle("active", a.dataset.view === parsed.view);
      if (a.dataset.view === parsed.view) {
        a.setAttribute("aria-current", "page");
        if (matchMedia("(max-width: 839px)").matches) a.scrollIntoView({ inline: "center", block: "nearest" });
      } else a.removeAttribute("aria-current");
    });
    document.dispatchEvent(new CustomEvent("route:active", { detail: parsed.view }));
  } catch (error) {
    console.error(error);
    store.set("routeError", error);
  } finally {
    busy = false;
    if (queued) {
      queued = false;
      route();
    }
  }
}
let queued = false;

export function startRouter(container) {
  root = container;
  window.addEventListener("hashchange", route);
  route();
}

export function currentView() {
  return current;
}

export function remount() {
  current = { name: null, module: current.module, el: null, key: null };
  return route();
}

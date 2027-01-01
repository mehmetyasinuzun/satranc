// Kucuk sinyal deposu + profil bazli ayarlar.
// Sunucu satranc icin tek dogruluk kaynagidir; burada yalnizca verilenler tutulur.

const state = new Map();
const listeners = new Map();

export const store = {
  get(key) {
    return state.get(key);
  },
  set(key, value) {
    state.set(key, value);
    for (const fn of listeners.get(key) || []) {
      try { fn(value); } catch (error) { console.error(error); }
    }
  },
  update(key, patch) {
    this.set(key, { ...(state.get(key) || {}), ...patch });
  },
  on(key, fn) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => listeners.get(key)?.delete(fn);
  },
};

// ---------------------------------------------------------------- ayarlar

export const DEFAULT_SETTINGS = {
  theme: "system",          // system | gece | gunduz
  board: "kum",             // kum | harita | gece | murekkep
  coords: "auto",           // auto | inside | outside | off
  moveSpeed: 1,             // 0 | 0.6 | 1 | 1.4
  autoQueen: false,
  premove: true,
  notation: "figurine",     // figurine | turkish | english
  evalView: "self",         // self | white
  motion: "system",         // system | reduced | full
  contrast: "normal",
  volume: { master: 0.6, board: 1, feedback: 0.8, ui: 0.5 },
  muted: false,
  backgroundPing: true,
  layers: { review: ["tehdit"], explore: [], play: [] },
  analysisProfile: "standard",
  density: "comfortable",
  focus: null,              // cti | ikisi | satranc (bkz. core/focus.js); null: ikisi
  pace: null,               // akici | az | tam; null: ilgiye gore
  scenes: true,             // cizgi sahneler acilista cizilsin mi
  showMoveInput: false,
};

function storageKey(profileId) {
  return `satranc.settings.${profileId ?? "guest"}`;
}

export function loadSettings(profileId) {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(storageKey(profileId)) || "{}");
  } catch {
    saved = {};
  }
  const merged = { ...DEFAULT_SETTINGS, ...saved };
  merged.volume = { ...DEFAULT_SETTINGS.volume, ...(saved.volume || {}) };
  merged.layers = { ...DEFAULT_SETTINGS.layers, ...(saved.layers || {}) };
  store.set("settings", merged);
  return merged;
}

export function setting(key) {
  return (store.get("settings") || DEFAULT_SETTINGS)[key];
}

export function saveSetting(key, value) {
  const next = { ...(store.get("settings") || DEFAULT_SETTINGS), [key]: value };
  store.set("settings", next);
  try {
    localStorage.setItem(storageKey(store.get("profile")?.id), JSON.stringify(next));
  } catch {
    /* gizli pencere: ayar oturum boyunca gecerli */
  }
  return next;
}

/** Profil + oyun bazli kucuk hatiralar (son bakilan ply gibi). */
export function remember(key, value) {
  try {
    localStorage.setItem(`satranc.mem.${store.get("profile")?.id}.${key}`, JSON.stringify(value));
  } catch { /* yok say */ }
}

export function recall(key, fallback = null) {
  try {
    const raw = localStorage.getItem(`satranc.mem.${store.get("profile")?.id}.${key}`);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

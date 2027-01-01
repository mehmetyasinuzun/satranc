// API istemcisi.
// - Degistiren isteklere CSRF basligi (X-Satranc) ekler.
// - Gecerli profili X-Profile-Id ile gonderir.
// - Ayni anahtarli eski istegi iptal eder (hizli kesifte eski cevap yenisini ezmesin).
// - Baglanti kopunca ustel geri cekilmeyle yeniden dener ve durumu yayinlar.

import { store } from "./store.js";
import { browserRuntime, bridgeFetch } from "../runtime/bridge.js";

const transport = browserRuntime ? bridgeFetch : (path, init) => fetch(path, init);

export class ApiError extends Error {
  constructor(status, detail, body) {
    super(detail || `HTTP ${status}`);
    this.status = status;
    this.detail = detail;
    this.body = body;
  }
}

const controllers = new Map();

async function request(method, path, body, opts = {}) {
  const headers = { Accept: "application/json" };
  const profile = store.get("profile");
  if (profile?.id) headers["X-Profile-Id"] = String(profile.id);
  if (method !== "GET") headers["X-Satranc"] = "1";
  let payload;
  if (body instanceof ArrayBuffer) {
    headers["Content-Type"] = "application/octet-stream";
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let signal = opts.signal;
  if (opts.key) {
    controllers.get(opts.key)?.abort();
    const controller = new AbortController();
    controllers.set(opts.key, controller);
    signal = controller.signal;
  }
  let response;
  try {
    response = await transport(path, { method, headers, body: payload, signal });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    markOffline();
    throw new ApiError(0, "Sunucuya ulaşılamadı.");
  }
  markOnline();
  if (opts.raw) return response;
  let data = null;
  const text = await response.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    const detail = typeof data === "object" && data ? data.detail : data;
    throw new ApiError(response.status, typeof detail === "string" ? detail : `HTTP ${response.status}`, data);
  }
  return data;
}

export const api = {
  get: (path, opts) => request("GET", path, undefined, opts),
  post: (path, body = {}, opts) => request("POST", path, body, opts),
  patch: (path, body = {}, opts) => request("PATCH", path, body, opts),
  del: (path, opts) => request("DELETE", path, undefined, opts),
  text: async (path) => (await request("GET", path, undefined, { raw: true })).text(),
  blob: async (path) => {
    const response = await request("GET", path, undefined, { raw: true });
    if (!response.ok) throw new ApiError(response.status, `HTTP ${response.status}`);
    return { blob: await response.blob(), name: /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1] };
  },
  upload: (path, buffer, opts) => request("POST", path, buffer, opts),
};

export function qs(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== null && value !== undefined && value !== "") search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

// ---------------------------------------------------------------- baglanti

let retryTimer = null;
let retryDelay = 1;

function markOnline() {
  if (store.get("net")?.ok === false) {
    retryDelay = 1;
    store.set("net", { ok: true });
  } else if (!store.get("net")) {
    store.set("net", { ok: true });
  }
}

function markOffline() {
  if (store.get("net")?.ok === false) return;
  store.set("net", { ok: false, retryIn: retryDelay });
  scheduleRetry();
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(async () => {
    try {
      await transport("/api/meta", { method: "GET" });
      markOnline();
      store.set("reconnected", Date.now());
    } catch {
      retryDelay = Math.min(30, retryDelay * 2);
      store.set("net", { ok: false, retryIn: retryDelay });
      scheduleRetry();
    }
  }, retryDelay * 1000);
}

window.addEventListener("online", () => { retryDelay = 1; scheduleRetry(); });

// ---------------------------------------------------------------- isler

/** Arka plan isini izler; her guncellemede ``onUpdate`` cagrilir. */
export function watchJob(jobId, onUpdate, { interval = 700 } = {}) {
  let stopped = false;
  let failures = 0;
  const tick = async () => {
    if (stopped) return;
    let job = null;
    try {
      job = await api.get(`/api/jobs/${jobId}`);
      failures = 0;
    } catch (error) {
      failures += 1;
      // Is kaybolduysa (sunucu yeniden basladi) ya da baglanti geri gelmediyse sessizce donup kalmaz.
      if (error.status === 404 || failures > 20) {
        onUpdate({ id: jobId, status: "error", error: error.status === 404
          ? "İş artık bulunamıyor. Sunucu yeniden başlamış olabilir; işlemi tekrar başlat."
          : "İşin durumu alınamıyor." });
        return;
      }
    }
    if (stopped) return;
    if (job) {
      // Cagiranin hatasi baglanti hatasi sayilmaz: yoksa ayni sonuc bildirimi tekrar tekrar gelirdi.
      const finished = ["done", "error", "cancelled"].includes(job.status);
      if (!finished) setTimeout(tick, interval);
      onUpdate(job);
      store.set("jobTick", { id: jobId, job });
      return;
    }
    setTimeout(tick, interval);
  };
  tick();
  return () => { stopped = true; };
}

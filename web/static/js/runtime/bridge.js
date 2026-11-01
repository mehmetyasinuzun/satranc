import { KIND, RingWriter, createRing } from "./ring.js";

export const browserRuntime =
  document.querySelector('meta[name="satranc-runtime"]')?.content === "browser";

const ENGINE_URL = "/engine/stockfish-19-lite-single.js";
const DB_NAME = "satranc";
const DB_STORE = "files";
const DB_KEY = "satranc.db";

let started = null;
let worker = null;
let writer = null;
let ready = false;
let failure = null;
let nextId = 1;
const backlog = [];
const outbox = [];
const pending = new Map();
const engines = new Map();
let flushTimer = null;

function status(text, detail = "", ratio = null) {
  if (ready) return;
  const main = document.getElementById("main");
  if (!main || (main.firstElementChild && !main.querySelector("[data-runtime-status]"))) return;
  let view = main.querySelector("[data-runtime-status]");
  if (!view) {
    view = document.createElement("div");
    view.className = "view";
    view.dataset.runtimeStatus = "";
    view.setAttribute("role", "status");
    view.innerHTML = '<div class="empty"><p class="prose"></p><progress max="1" hidden></progress><p class="small faint"></p></div>';
    main.append(view);
  }
  view.querySelector(".prose").textContent = text;
  view.querySelector(".small").textContent = detail;
  const bar = view.querySelector("progress");
  bar.hidden = ratio === null;
  if (ratio !== null) bar.value = ratio;
}

function clearStatus() {
  document.querySelector("[data-runtime-status]")?.remove();
}

function openStore() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadDatabase() {
  try {
    const store = await openStore();
    try {
      return await new Promise((resolve, reject) => {
        const req = store.transaction(DB_STORE).objectStore(DB_STORE).get(DB_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } finally {
      store.close();
    }
  } catch (error) {
    console.warn("[satranc] kayıtlı veri okunamadı:", error);
    return null;
  }
}

let saving = null;
let queued = null;

async function saveDatabase(buffer) {
  queued = buffer;
  if (saving) return;
  while (queued) {
    const data = queued;
    queued = null;
    saving = (async () => {
      const store = await openStore();
      await new Promise((resolve, reject) => {
        const tx = store.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(data, DB_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      store.close();
    })();
    try {
      await saving;
    } catch (error) {
      console.error("[satranc] veri kaydedilemedi:", error);
    }
  }
  saving = null;
}

function holdTabLock() {
  if (!navigator.locks) return Promise.resolve();
  return new Promise((resolve) => {
    const hold = () => {
      resolve();
      return new Promise(() => {});
    };
    navigator.locks.request("satranc-veri", { ifAvailable: true }, (lock) => {
      if (lock) return hold();
      status("Uygulama başka bir sekmede açık.",
        "Veriler tek sekmede tutulur; diğer sekmeyi kapatınca bu sekme kendiliğinden açılır.");
      navigator.locks.request("satranc-veri", () => {
        status("Motor hazırlanıyor…", "", 0);
        return hold();
      });
      return null;
    });
  });
}

function flush() {
  flushTimer = null;
  while (outbox.length) {
    const [kind, chan, text] = outbox[0];
    if (!writer.write(kind, chan, text)) {
      flushTimer = setTimeout(flush, 5);
      return;
    }
    outbox.shift();
    if (kind === KIND.REQUEST) worker.postMessage({ t: "poke" });
  }
}

function push(kind, chan, text) {
  if (outbox.length || !writer.write(kind, chan, text)) {
    outbox.push([kind, chan, text]);
    if (!flushTimer) flushTimer = setTimeout(flush, 5);
    return;
  }
  if (kind === KIND.REQUEST) worker.postMessage({ t: "poke" });
}

function spawnEngine(id) {
  const engine = new Worker(ENGINE_URL);
  engine.onmessage = (event) => {
    if (typeof event.data === "string") push(KIND.ENGINE, id, event.data);
  };
  engine.onerror = (event) => {
    event.preventDefault?.();
    push(KIND.ENGINE, id, `\u0000${event.message || "Motor çalışmayı durdurdu."}`);
  };
  engines.set(id, engine);
}

function onWorkerMessage(event) {
  const msg = event.data;
  switch (msg.t) {
    case "cmd":
      engines.get(msg.id)?.postMessage(msg.line);
      break;
    case "spawn":
      spawnEngine(msg.id);
      break;
    case "kill":
      engines.get(msg.id)?.terminate();
      engines.delete(msg.id);
      break;
    case "res": {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      if (!entry) break;
      const empty = [101, 204, 205, 304].includes(msg.status);
      entry.resolve(new Response(empty ? null : msg.body, {
        status: msg.status,
        headers: JSON.parse(msg.headers || "[]"),
      }));
      break;
    }
    case "persist":
      saveDatabase(msg.data);
      break;
    case "progress":
      status("Motor hazırlanıyor…", msg.text, msg.ratio ?? null);
      break;
    case "ready":
      ready = true;
      clearStatus();
      for (const item of backlog.splice(0)) send(item);
      break;
    case "fatal":
      fail(new Error(msg.message));
      break;
  }
}

function fail(error) {
  failure = error;
  for (const entry of pending.values()) entry.reject(error);
  pending.clear();
  backlog.length = 0;
}

function send([text, raw]) {
  if (raw) worker.postMessage({ t: "req", req: text, body: raw }, [raw]);
  else if (writer.fits(text)) push(KIND.REQUEST, 0, text);
  else worker.postMessage({ t: "req", req: text });
}

async function start() {
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
    throw new Error("Tarayıcı paylaşılan belleğe izin vermiyor (cross-origin isolation kapalı).");
  }
  status("Motor hazırlanıyor…", "Bağlantı kuruluyor…", 0);
  await holdTabLock();
  navigator.storage?.persist?.().catch(() => {});
  const db = await loadDatabase();
  const shared = createRing(8 * 1024 * 1024);
  writer = new RingWriter(shared);
  worker = new Worker(new URL("./pyworker.js", import.meta.url), { type: "module" });
  worker.onmessage = onWorkerMessage;
  worker.onerror = (event) => fail(new Error(event.message || "Çalışma ortamı başlatılamadı."));
  const cores = Math.max(1, navigator.hardwareConcurrency || 2);
  const mobile = navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  worker.postMessage({ t: "init", ring: shared, db, cores, mobile }, db ? [db] : []);
}

export function bridgeFetch(path, { method = "GET", headers = {}, body, signal } = {}) {
  if (!started) {
    started = start().catch((error) => {
      fail(error);
      status("Analiz çekirdeği başlatılamadı.", error.message);
    });
  }
  if (failure) return Promise.reject(failure);
  const id = nextId++;
  const raw = body instanceof ArrayBuffer ? body.slice(0) : null;
  const text = JSON.stringify({ id, method, path, headers, body: raw || body == null ? null : body });
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    signal?.addEventListener("abort", () => {
      if (pending.delete(id)) reject(new DOMException("İstek iptal edildi.", "AbortError"));
    }, { once: true });
    if (ready) send([text, raw]);
    else backlog.push([text, raw]);
  });
}

export async function whenSaved() {
  while (saving) await saving.catch(() => {});
}

export async function storageStatus() {
  if (!navigator.storage?.persisted) return { supported: false, persisted: false };
  return { supported: true, persisted: await navigator.storage.persisted() };
}

export async function requestPersistentStorage() {
  return navigator.storage?.persist ? navigator.storage.persist() : false;
}

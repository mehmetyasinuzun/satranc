import { KIND, RingWriter, createRing } from "./ring.js";

export const browserRuntime =
  document.querySelector('meta[name="satranc-runtime"]')?.content === "browser";

const ENGINE_URL = "/engine/stockfish-19-lite-single.js";
const DB_NAME = "satranc";
const DB_STORE = "files";
const DB_KEY = "satranc.db";
const LOCK = "satranc-veri";
const CHANNEL = "satranc-veri";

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
// Tek yazar: veriyi yalniz kilidi tutan sekme kaydeder. Kilit baska sekmeye gecince bu sekme durur.
let revoked = false;
const storage = { openFailed: false, saveFailed: false };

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

/** Acilis ilerlemesi pencerede "satranc:boot" olayi olarak da yayilir (giris ekrani cubugu icin). */
function bootEvent(detail) {
  window.dispatchEvent(new CustomEvent("satranc:boot", { detail }));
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
  // Okuma bir anlik hata verebilir; bos veritabaniyla acilip kayitli veriyi ezmemek icin birkac kez denenir.
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 300 * attempt));
    try {
      const image = await readDatabase();
      storage.openFailed = false;
      return image;
    } catch (error) {
      console.warn("[satranc] kayıtlı veri okunamadı:", error);
      storage.openFailed = true;
    }
  }
  return null;
}

async function readDatabase() {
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
}

/** Depolama sorunu (gizli pencere, ret, yer yok): oyuncuya bir kez, sade bir dille soylenir. */
function storageIssue(detail) {
  import("../core/vault.js").then((m) => m.warnStorage(detail)).catch(() => {});
}

let saving = null;
let queued = null;
let retryTimer = null;
let retryDelay = 2000;

async function saveDatabase(buffer) {
  if (revoked) return;
  // Kayitli veri okunamadiysa icerigi bilinmiyor: ustune yazmak gercek ilerlemeyi silerdi.
  if (storage.openFailed) return;
  clearTimeout(retryTimer);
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
      storage.saveFailed = false;
      retryDelay = 2000;
    } catch (error) {
      console.error("[satranc] veri kaydedilemedi:", error);
      if (!storage.saveFailed) {
        storage.saveFailed = true;
        storageIssue({ saveFailed: true });
      }
      // Python bu goruntuyu kaydedilmis sayar: yenisi gelmediyse ayni goruntu yeniden denenir.
      if (!queued) {
        retryTimer = setTimeout(() => saveDatabase(data), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 60000);
      }
    }
  }
  saving = null;
}

// ---------------------------------------------------------------- tek sekme kilidi
// Iki sekme ayni veritabanini yazarsa sonra kaydeden oncekinin ilerlemesini ezer. Kilit (Web Locks)
// yalniz bir sekmede durur; ikinci sekme bekler ya da "burada devam et" ile kilidi devralir. Devralmadan
// once eski sekmeden son durumunu kaydetmesi istenir (BroadcastChannel), sonra eski sekme durur.
let channel = null;

function lockPanel(kind, onTakeOver) {
  document.querySelector(".vault-lock")?.remove();
  const panel = document.createElement("div");
  panel.className = "vault-lock";
  panel.setAttribute("role", "alertdialog");
  panel.setAttribute("aria-modal", "true");
  const waiting = kind === "waiting";
  panel.innerHTML = `<div class="vault-lock-card">
      <div class="vault-lock-mark" aria-hidden="true"><span></span></div>
      <p class="vault-lock-kicker">${waiting ? "Veri tek sekmede yazılır" : "Bu sekme durduruldu"}</p>
      <h2 class="vault-lock-title">${waiting ? "Uygulama başka bir sekmede açık" : "Uygulama başka bir sekmede açıldı"}</h2>
      <p class="vault-lock-text">${waiting
        ? "İki sekme aynı anda kaydederse ilerleme bozulabilir. Diğer sekmeyi kapatınca burası kendiliğinden açılır."
        : "İlerlemen bozulmasın diye bu sekme kaydetmeyi bıraktı. Son durum diğer sekmede kayıtlı."}</p>
      <div class="vault-lock-actions"><button class="btn primary" type="button">${waiting ? "Bu sekmede devam et" : "Bu sekmeye geri al"}</button></div>
      <p class="vault-lock-note">${waiting ? "Diğer sekme önce son durumunu kaydeder, sonra durur." : "Geri alınca diğer sekme kendini durdurur."}</p>
    </div>`;
  const button = panel.querySelector("button");
  button.addEventListener("click", () => {
    button.disabled = true;
    button.textContent = waiting ? "Devralınıyor…" : "Yeniden açılıyor…";
    onTakeOver();
  });
  document.body.append(panel);
  requestAnimationFrame(() => panel.classList.add("in"));
  setTimeout(() => button.focus(), 60);
  return panel;
}

/** Kilit baska sekmeye gecti: bu sekme yazmayi birakir, motorlari kapatir ve durumu soyler. */
function revoke() {
  if (revoked) return;
  revoked = true;
  for (const engine of engines.values()) engine.terminate();
  engines.clear();
  worker?.terminate();
  fail(new Error("Uygulama başka bir sekmede açıldı."));
  lockPanel("revoked", () => location.reload());
}

/** Diger sekme devralmak istiyor: son durumu kaydet, haber ver, dur. */
async function yieldTab() {
  if (revoked) return;
  try {
    worker?.postMessage({ t: "flush" });
    await new Promise((r) => setTimeout(r, 250));
    await whenSaved();
  } finally {
    channel?.postMessage({ t: "yielded" });
    revoke();
  }
}

function askToYield() {
  return new Promise((resolve) => {
    const done = () => { channel?.removeEventListener("message", onMessage); resolve(); };
    const onMessage = (event) => { if (event.data?.t === "yielded") done(); };
    channel?.addEventListener("message", onMessage);
    channel?.postMessage({ t: "yield" });
    setTimeout(done, 2000);           // eski sekme donmussa beklemeden devral
  });
}

function holdTabLock() {
  if (!navigator.locks) return Promise.resolve();
  channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null;
  channel?.addEventListener("message", (event) => { if (event.data?.t === "yield" && ready) yieldTab(); });
  return new Promise((resolve) => {
    let held = false;
    const hold = () => {
      held = true;
      document.querySelector(".vault-lock")?.remove();
      resolve();
      return new Promise(() => {});
    };
    const lost = (error) => { if (held && error?.name === "AbortError") revoke(); };
    navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => {
      if (lock) return hold();
      status("Uygulama başka bir sekmede açık.", "Diğer sekmeyi kapatınca bu sekme kendiliğinden açılır.");
      lockPanel("waiting", async () => {
        await askToYield();
        navigator.locks.request(LOCK, { steal: true }, () => {
          status("Motor hazırlanıyor…", "", 0);
          return hold();
        }).catch(lost);
      });
      navigator.locks.request(LOCK, () => {
        if (held) return new Promise(() => {});
        status("Motor hazırlanıyor…", "", 0);
        return hold();
      }).catch(lost);
      return null;
    }).catch(lost);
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
      bootEvent({ text: msg.text, ratio: msg.ratio ?? null, ready: false });
      break;
    case "ready":
      ready = true;
      clearStatus();
      bootEvent({ text: "", ratio: 1, ready: true });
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
  // Kalici depolama acilista istenmez: ilk biten oyundan sonra, nedeni anlatilarak istenir (core/vault.js).
  const db = await loadDatabase();
  checkStorage();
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

/** Gizli pencere / ret / yer darligi isaretleri; varsa bir kez uyarilir. */
async function checkStorage() {
  const { storageRisk } = await import("../core/vaultPolicy.js");
  let persisted = false;
  let quota = null;
  try { persisted = await navigator.storage?.persisted?.() || false; } catch { /* */ }
  try { quota = (await navigator.storage?.estimate?.())?.quota ?? null; } catch { /* */ }
  const risk = storageRisk({ openFailed: storage.openFailed, persisted, quota });
  if (risk) storageIssue({ risk, quota });
}

export async function storageEstimate() {
  try {
    const { usage = null, quota = null } = await navigator.storage?.estimate?.() || {};
    return { usage, quota };
  } catch {
    return { usage: null, quota: null };
  }
}

export function storageProblems() {
  return { ...storage, revoked };
}

export async function storageStatus() {
  if (!navigator.storage?.persisted) return { supported: false, persisted: false };
  return { supported: true, persisted: await navigator.storage.persisted() };
}

export async function requestPersistentStorage() {
  return navigator.storage?.persist ? navigator.storage.persist() : false;
}

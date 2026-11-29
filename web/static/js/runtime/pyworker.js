import { loadPyodide } from "/py/pyodide.mjs";
import { RingReader } from "./ring.js";

const PACKAGES = ["fastapi", "pydantic", "starlette", "anyio", "httpx", "httpcore", "h11", "certifi", "idna"];

let browser = null;
let ring = null;
let taskTimer = null;
let flushTimer = null;

const progress = (text, ratio) => postMessage({ t: "progress", text, ratio });

const host = {
  poll(timeoutMs) {
    return ring.poll(timeoutMs);
  },
  engine_spawn(id) {
    postMessage({ t: "spawn", id });
  },
  engine_send(id, line) {
    postMessage({ t: "cmd", id, line });
  },
  engine_kill(id) {
    postMessage({ t: "kill", id });
  },
  respond(id, status, headers, body) {
    const copy = body.slice();
    postMessage({ t: "res", id, status, headers, body: copy.buffer }, [copy.buffer]);
  },
  persist(bytes) {
    const copy = bytes.slice();
    postMessage({ t: "persist", data: copy.buffer }, [copy.buffer]);
  },
  persist_later(ms) {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      call("flush");
    }, ms);
  },
  schedule() {
    if (taskTimer) return;
    taskTimer = setTimeout(() => {
      taskTimer = null;
      if (call("run_task")) host.schedule();
    }, 0);
  },
  http(method, url, headers, body, timeoutMs) {
    const xhr = new XMLHttpRequest();
    try {
      xhr.open(method, url, false);
      xhr.responseType = "arraybuffer";
      if (timeoutMs > 0) xhr.timeout = timeoutMs;
      for (const [key, value] of Object.entries(JSON.parse(headers))) xhr.setRequestHeader(key, value);
      xhr.send(body ?? null);
    } catch (error) {
      return { status: 0, error: String(error?.message || error || "ağ hatası") };
    }
    if (xhr.status === 0) return { status: 0, error: "Bağlantı kurulamadı (ağ veya CORS)." };
    return {
      status: xhr.status,
      headers: xhr.getAllResponseHeaders(),
      body: new Uint8Array(xhr.response || new ArrayBuffer(0)),
    };
  },
};

function call(name, ...args) {
  try {
    return browser[name](...args);
  } catch (error) {
    console.error(`[satranc] ${name}:`, error);
    return false;
  }
}

/**
 * Onbellekteki bayt kodu arsivi (tools/build-web.mjs), yalnizca acilan app.tar.gz ile ayni surumun
 * onbelleginden: service worker guncellenirken eski ve yeni onbellek bir arada durur ve karma
 * denetimsiz .pyc baska surumun kaynagiyla karismamali. Yoksa null: moduller kaynaktan derlenir.
 */
async function cachedBytecode(bundle) {
  if (!self.caches || !crypto.subtle) return null;
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bundle)).subarray(0, 8);
    const hash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    for (const name of await caches.keys()) {
      if (!name.startsWith("satranc-")) continue;
      const cache = await caches.open(name);
      const index = await cache.match("/__surum.json");
      if (!index || (await index.json())["/py/app.tar.gz"] !== hash) continue;
      const pyc = await cache.match("/py/app-pyc.tar.gz");
      if (pyc) return await pyc.arrayBuffer();
    }
  } catch (error) {
    console.warn("[satranc] bayt kodu önbelleği okunamadı:", error);
  }
  return null;
}

async function init({ ring: shared, db, cores, mobile }) {
  ring = new RingReader(shared);
  // Uygulama paketi ve onbellekteki bayt kodu Pyodide acilirken iner/okunur.
  const bundle = fetch("/py/app.tar.gz", { cache: "no-cache" }).then((res) => {
    if (!res.ok) throw new Error(`Uygulama paketi alınamadı (HTTP ${res.status}).`);
    return res.arrayBuffer();
  });
  const bytecode = bundle.then(cachedBytecode, () => null);
  bundle.catch(() => {});   // hata asagida await ile yuzeye cikar
  progress("Python çalışma ortamı indiriliyor…", 0.05);
  const py = await loadPyodide({ indexURL: "/py/" });
  progress("Analiz modülleri yükleniyor…", 0.55);
  await py.loadPackage(PACKAGES, { messageCallback: () => {} });
  py.unpackArchive(await bundle, "gztar", { extractDir: "/app" });
  const pyc = await bytecode;
  if (pyc) py.unpackArchive(pyc, "gztar", { extractDir: "/app" });
  py.FS.mkdirTree("/data");
  if (db) py.FS.writeFile("/data/satranc.db", new Uint8Array(db));
  py.registerJsModule("satranc_host", host);
  progress("Uygulama başlatılıyor…", 0.85);
  py.runPython("import sys; sys.path.insert(0, '/app')");
  browser = py.pyimport("web.browser");
  browser.boot(cores, mobile);
  postMessage({ t: "ready" });
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (msg.t === "init") {
    try {
      await init(msg);
    } catch (error) {
      console.error("[satranc] başlatılamadı:", error);
      postMessage({ t: "fatal", message: String(error?.message || error) });
    }
    return;
  }
  if (!browser) return;
  if (msg.t === "poke") call("service");
  else if (msg.t === "flush") call("flush");
  else if (msg.t === "req") call("service", msg.req, msg.body);
};

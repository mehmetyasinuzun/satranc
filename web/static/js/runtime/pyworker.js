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

async function init({ ring: shared, db, cores, mobile }) {
  ring = new RingReader(shared);
  progress("Python çalışma ortamı indiriliyor…", 0.05);
  const py = await loadPyodide({ indexURL: "/py/" });
  progress("Analiz modülleri yükleniyor…", 0.55);
  await py.loadPackage(PACKAGES, { messageCallback: () => {} });
  const bundle = await fetch("/py/app.tar.gz", { cache: "no-cache" });
  if (!bundle.ok) throw new Error(`Uygulama paketi alınamadı (HTTP ${bundle.status}).`);
  py.unpackArchive(await bundle.arrayBuffer(), "gztar", { extractDir: "/app" });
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

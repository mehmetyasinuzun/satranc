import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const ring = await import(pathToFileURL(join(ROOT, "web", "static", "js", "runtime", "ring.js")));

if (!isMainThread && workerData.role === "engine") {
  const require = createRequire(import.meta.url);
  const engine = require(join(ROOT, "node_modules", "stockfish", "bin", "stockfish-19-lite-single.js"))();
  engine.listener = (line) => parentPort.postMessage(String(line));
  parentPort.on("message", (line) => engine.processCommand(line));
} else if (!isMainThread) {
  const writer = new ring.RingWriter(workerData.ring);
  const engines = new Map();
  const pending = [];
  const flush = () => {
    while (pending.length && writer.write(...pending[0])) pending.shift();
    if (pending.length) setTimeout(flush, 5);
  };
  parentPort.on("message", (msg) => {
    if (msg.t === "spawn") {
      const engine = new Worker(fileURLToPath(import.meta.url), { workerData: { role: "engine" } });
      engine.on("message", (line) => {
        pending.push([ring.KIND.ENGINE, msg.id, line]);
        if (pending.length === 1) flush();
      });
      engines.set(msg.id, engine);
    } else if (msg.t === "cmd") {
      engines.get(msg.id)?.postMessage(msg.line);
    } else if (msg.t === "kill") {
      engines.get(msg.id)?.terminate();
      engines.delete(msg.id);
    }
  });
  parentPort.postMessage("ready");
} else {
  await main();
}

async function startRuntime(db) {
  const shared = ring.createRing(8 * 1024 * 1024);
  const reader = new ring.RingReader(shared);
  const relay = new Worker(fileURLToPath(import.meta.url), { workerData: { role: "hub", ring: shared } });
  await new Promise((resolve) => relay.once("message", resolve));
  const { loadPyodide } = await import(pathToFileURL(join(DIST, "py", "pyodide.mjs")));
  const py = await loadPyodide({ indexURL: join(DIST, "py") + "/" });
  await py.loadPackage(["fastapi", "pydantic", "starlette", "anyio", "httpx", "httpcore", "h11", "certifi", "idna"], { messageCallback: () => {} });
  py.unpackArchive(new Uint8Array(readFileSync(join(DIST, "py", "app.tar.gz"))), "gztar", { extractDir: "/app" });
  py.FS.mkdirTree("/data");
  if (db) py.FS.writeFile("/data/satranc.db", db);
  const state = { responses: new Map(), persisted: null, nextId: 1 };
  py.registerJsModule("satranc_host", {
    poll: (ms) => reader.poll(ms),
    engine_spawn: (id) => relay.postMessage({ t: "spawn", id }),
    engine_send: (id, line) => relay.postMessage({ t: "cmd", id, line }),
    engine_kill: (id) => relay.postMessage({ t: "kill", id }),
    respond: (id, status, headers, body) => state.responses.set(id, { status, body: body.slice() }),
    persist: (bytes) => { state.persisted = bytes.slice(); },
    persist_later: () => {},
    schedule: () => {},
    http: () => ({ status: 0, error: "çevrimdışı" }),
  });
  py.runPython("import sys; sys.path.insert(0, '/app')");
  const browser = py.pyimport("web.browser");
  const started = Date.now();
  browser.boot(4);
  console.log(`  açılış ${Date.now() - started} ms`);
  const call = (method, path, body, profile) => {
    const id = state.nextId++;
    const headers = { "X-Satranc": "1", Accept: "application/json" };
    if (profile) headers["X-Profile-Id"] = String(profile);
    const raw = body instanceof Uint8Array ? body : null;
    if (body !== undefined) headers["Content-Type"] = raw ? "application/octet-stream" : "application/json";
    const text = JSON.stringify({ id, method, path, headers, body: raw || body === undefined ? null : JSON.stringify(body) });
    if (raw) browser.service(text, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    else browser.service(text);
    const res = state.responses.get(id);
    if (!res) throw new Error(`${method} ${path}: yanıt yok`);
    let data = new TextDecoder().decode(res.body);
    try { data = JSON.parse(data); } catch {}
    return { status: res.status, data, bytes: res.body };
  };
  const drain = () => { while (browser.run_task()) {} browser.flush(); };
  return { call, drain, state, close: () => relay.terminate() };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  ✓ ${message}`);
}

async function main() {
  const demo = readFileSync(join(ROOT, "data", "demo", "demo_games.pgn"), "utf8");
  const sample = demo.split("[Event ").slice(1, 3).map((g) => "[Event " + g).join("\n\n");

  console.log("1. çalışma ortamı");
  const rt = await startRuntime(null);
  let r = rt.call("GET", "/api/state");
  check(r.status === 200 && r.data.needs_onboarding === true, "durum: profil yok");
  check(r.data.engine.available === true && r.data.engine.path === "stockfish.wasm", "motor: stockfish.wasm");
  rt.drain();

  r = rt.call("POST", "/api/profiles", { name: "Duman Testi", rating_estimate: 1500 });
  check(r.status === 200, "profil oluşturuldu");
  const pid = r.data.profile.id;

  r = rt.call("POST", "/api/analyze/position", { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", profile: "scan" });
  check(r.status === 200 && r.data.lines.length > 0, `konum analizi: ${r.data.lines?.[0]?.san ?? "?"}`);

  let t = Date.now();
  r = rt.call("POST", "/api/import/pgn", { pgn: sample, username: "Demo" }, pid);
  check(r.status === 200, "PGN içe aktarma işi başladı");
  const jobId = r.data.id;
  rt.drain();
  r = rt.call("GET", `/api/jobs/${jobId}`, undefined, pid);
  check(r.data.status === "done" && r.data.result.stats.stored === 2, `iş bitti: ${r.data.message} (${Date.now() - t} ms)`);

  r = rt.call("GET", "/api/games", undefined, pid);
  check(r.data.total === 2, "2 oyun kayıtlı");
  const gid = r.data.games[0].id;
  r = rt.call("GET", `/api/games/${gid}`, undefined, pid);
  check(r.data.moves.length > 0 && r.data.eval_curve.length === r.data.moves.length + 1, "oyun ayrıntısı ve değerlendirme eğrisi");
  r = rt.call("GET", `/api/games/${gid}/pgn`, undefined, pid);
  check(r.status === 200 && String(r.data).includes("[%eval"), "açıklamalı PGN");

  r = rt.call("POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 80 }, pid);
  check(r.status === 200, "motora karşı oyun başladı");
  const lid = r.data.live_id;
  r = rt.call("POST", `/api/play/${lid}/move`, { uci: "e2e4" }, pid);
  check(r.status === 200 && r.data.san.length === 2, `motor yanıtladı: ${r.data.san?.join(" ")}`);
  r = rt.call("POST", `/api/play/${lid}/move`, { uci: "a1a8" }, pid);
  check(r.status === 400, "yasadışı hamle reddedildi");

  r = rt.call("GET", "/api/profile", undefined, pid);
  check(r.status === 200 && r.data.profile.games === 2, "oyuncu profili");

  const found = rt.call("GET", "/api/repertoire/search?q=Italian", undefined, pid).data.results;
  r = rt.call("POST", "/api/repertoire", { uci: found[0].uci, color: "white", max_depth: 8 }, pid);
  check(r.status === 200 && r.data.cards > 0, `repertuar kuruldu (${r.data.cards} kart)`);

  r = rt.call("GET", "/api/backup", undefined, pid);
  const backup = r.bytes;
  check(r.status === 200 && new TextDecoder().decode(backup.slice(0, 15)) === "SQLite format 3", `yedek indirildi (${backup.length} bayt)`);

  rt.drain();
  const bytes = rt.state.persisted;
  check(bytes && new TextDecoder().decode(bytes.slice(0, 15)) === "SQLite format 3", `veritabanı anlık görüntüsü (${bytes?.length} bayt)`);
  rt.close();

  console.log("2. yeniden açılış (kalıcılık)");
  const rt2 = await startRuntime(bytes);
  r = rt2.call("GET", "/api/state", undefined, pid);
  check(r.data.needs_onboarding === false && r.data.counts.games === 2, "profil ve oyunlar yeniden yüklendi");
  rt2.close();

  console.log("3. boş tarayıcıya yedekten yükleme");
  const rt3 = await startRuntime(null);
  r = rt3.call("GET", "/api/state");
  check(r.data.needs_onboarding === true, "boş başladı");
  r = rt3.call("POST", "/api/backup/restore", new TextEncoder().encode("bozuk dosya".repeat(20)));
  check(r.status === 400, "geçersiz dosya reddedildi");
  r = rt3.call("POST", "/api/backup/restore", backup);
  check(r.status === 200 && r.data.games === 2, "yedek yüklendi");
  check(rt3.state.persisted && rt3.state.persisted.length > 0, "yükleme hemen kalıcı kaydedildi");
  r = rt3.call("GET", "/api/state", undefined, pid);
  check(r.data.counts.games === 2 && r.data.counts.repertoires === 1, "profil, oyunlar ve repertuar geri geldi");
  rt3.close();
  console.log("duman testi geçti");
  process.exit(0);
}

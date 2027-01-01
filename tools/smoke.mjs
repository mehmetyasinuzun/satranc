import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const MIDDLE = "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8";
const BACK_RANK = "4r1k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"; // 1.Ra2 sonra siyahin Re1# imkani
const MATE_IN_ONE = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"; // Ra8#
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

async function startRuntime(db, { probe = null, quiet = false, pyc = true } = {}) {
  // timing: acilis evreleri (ms); probe(py): web.browser yuklenmeden once olcum icin calisir.
  const timing = {};
  let mark = Date.now();
  const lap = (name) => { timing[name] = Date.now() - mark; mark = Date.now(); };
  const shared = ring.createRing(8 * 1024 * 1024);
  const reader = new ring.RingReader(shared);
  const relay = new Worker(fileURLToPath(import.meta.url), { workerData: { role: "hub", ring: shared } });
  await new Promise((resolve) => relay.once("message", resolve));
  const { loadPyodide } = await import(pathToFileURL(join(DIST, "py", "pyodide.mjs")));
  lap("hub");
  const py = await loadPyodide({ indexURL: join(DIST, "py") + "/" });
  lap("pyodide");
  await py.loadPackage(["fastapi", "pydantic", "starlette", "anyio", "httpx", "httpcore", "h11", "certifi", "idna"], { messageCallback: () => {} });
  lap("packages");
  py.unpackArchive(new Uint8Array(readFileSync(join(DIST, "py", "app.tar.gz"))), "gztar", { extractDir: "/app" });
  // Sicak acilis: service worker onbellegindeki bayt kodu arsivi (P29) varsa acilir.
  if (pyc && existsSync(join(DIST, "py", "app-pyc.tar.gz"))) {
    py.unpackArchive(new Uint8Array(readFileSync(join(DIST, "py", "app-pyc.tar.gz"))), "gztar", { extractDir: "/app" });
  }
  lap("unpack");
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
  if (probe) { timing.probe = probe(py); mark = Date.now(); }
  const browser = py.pyimport("web.browser");
  const started = Date.now();
  browser.boot(4);
  lap("boot");
  if (!quiet) console.log(`  açılış ${Date.now() - started} ms`);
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
  // py: yalnizca duman testinin saat/sema ayarlari icin (uygulama bunu kullanmaz).
  const python = (code) => py.runPython(code);
  return { call, drain, state, python, timing, close: () => relay.terminate() };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  ✓ ${message}`);
}

async function main() {
  if (process.env.SMOKE_ONLY === "acilis") {
    // Yalnizca acilis suresi olcumu (P29): `SMOKE_ONLY=acilis npm run smoke`.
    await startupTiming();
    process.exit(0);
  }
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

  console.log("3b. veri koruma: önizleme, güvenlik kopyası, PGN, kurallar");
  const rt4 = await startRuntime(null);
  r = rt4.call("POST", "/api/backup/preview", backup);
  check(r.status === 200 && r.data.compatible && r.data.games === 2 && r.data.profiles.length === 1 && r.data.profiles[0].name === "Duman Testi",
        `önizleme: ${r.data.profiles?.map((p) => `${p.name} (${p.games} oyun, ${p.puzzles} bulmaca)`).join(", ")}, alındığı tarih ${r.data.saved_at}`);
  r = rt4.call("POST", "/api/backup/preview", new TextEncoder().encode("bozuk dosya".repeat(20)));
  check(r.status === 400, "önizleme: geçersiz dosya reddedildi, hiçbir şey değişmedi");
  r = rt4.call("GET", "/api/backup/summary");
  check(r.status === 200 && r.data.games === 0 && r.data.profiles.length === 0, "şu anki veri özeti (boş tarayıcı)");
  rt4.call("POST", "/api/backup/restore", backup);
  r = rt4.call("GET", "/api/backup/info");
  const stamped = r.data.last_backup;
  r = rt4.call("GET", "/api/backup?safety=1");
  check(r.status === 200 && rt4.call("GET", "/api/backup/info").data.last_backup === stamped,
        "güvenlik kopyası alındı; son yedek tarihi değişmedi");
  r = rt4.call("GET", "/api/backup/pgn", undefined, pid);
  const pgnText = String(r.data);
  check(r.status === 200 && (pgnText.match(/\[Event /g) || []).length === 2 && !pgnText.includes("[%eval"),
        `tüm oyunlar okunur PGN (${(pgnText.match(/\[Event /g) || []).length} oyun)`);
  rt4.close();
  const policy = await import(pathToFileURL(join(ROOT, "web", "static", "js", "core", "vaultPolicy.js")));
  const now = Date.parse("2026-11-28T12:00:00Z");
  const ago = (d) => new Date(now - d * 86400000).toISOString();
  check(policy.backupName("Ayşe Gül", now) === "satranc-ayse-gul-2026-11-28.sqlite"
        && policy.backupName("Ayşe Gül", now, "pgn") === "satranc-ayse-gul-oyunlar-2026-11-28.pgn", "yedek dosya adı: profil ve tarih");
  check(policy.reminderDue({ gamesSince: 5 }, now) && !policy.reminderDue({ gamesSince: 4 }, now)
        && policy.reminderDue({ gamesSince: 1, regionCleared: true }, now), "hatırlatma: 5 oyun ya da temizlenen bölge");
  check(!policy.reminderDue({ gamesSince: 9, lastReminder: ago(3) }, now) && policy.reminderDue({ gamesSince: 9, lastReminder: ago(8) }, now),
        "hatırlatma: en fazla haftada bir");
  check(!policy.reminderDue({ gamesSince: 9, lastBackup: ago(2) }, now) && policy.reminderDue({ gamesSince: 9, lastBackup: ago(10) }, now),
        "hatırlatma: taze yedek varken susar");
  check(policy.storageRisk({ openFailed: true }) === "refused" && policy.storageRisk({ quota: 120 * 2 ** 20 }) === "ephemeral"
        && policy.storageRisk({ quota: 120 * 2 ** 20, persisted: true }) === null && policy.storageRisk({ quota: 60 * 2 ** 30 }) === null,
        "depolama riski: ret, gizli pencere, normal");

  await newFeatures();
  await glossary();
  await caseTiming();
  await licences();
  await startupTiming();
  console.log("duman testi geçti");
  process.exit(0);
}


function timed(fn) {
  const t = Date.now();
  const out = fn();
  return [out, Date.now() - t];
}

function median(values) {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

async function newFeatures() {
  console.log("4. yeni özellikler: boş tarayıcı veritabanı");
  const rt = await startRuntime(null);
  check(rt.python("from profiling.db import get_db, SCHEMA_VERSION; get_db().get_meta('schema_version')") ===
        String(rt.python("SCHEMA_VERSION")), `şema sürümü ${rt.python("SCHEMA_VERSION")}`);
  let r = rt.call("POST", "/api/profiles", { name: "Görev Testi", rating_estimate: 1500 });
  const pid = r.data.profile.id;

  // Dusman kadrosu: paketten yuklenen veri
  r = rt.call("GET", "/api/adversaries?limit=500");
  check(r.status === 200 && r.data.total >= 184, `düşman kadrosu: ${r.data.total} kayıt`);
  r = rt.call("GET", "/api/adversaries/Fancy Bear");
  check(r.status === 200 && r.data.id === "G0007" && r.data.group.name === "APT28", `takma ad: Fancy Bear -> ${r.data.id} (${r.data.source})`);
  r = rt.call("GET", "/api/adversaries/G0007/style");
  check(r.status === 200 && r.data.label && r.data.neutral === false, `tarz: ${r.data.label}`);
  r = rt.call("GET", "/api/adversaries/yok-boyle-biri");
  check(r.status === 404, "bilinmeyen düşman 404");

  // Dusman tarzinda motor cevabi (tek is parcacikli lite motor, multipv 6)
  const styled = [];
  const plain = [];
  let lastStyle = null;
  for (let i = 0; i < 3; i++) {
    r = rt.call("POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 300, start_fen: MIDDLE, adversary: "G0008" }, pid);
    if (i === 0) check(r.status === 200 && r.data.adversary?.id === "G0008", `düşmanlı oyun: ${r.data.adversary?.name} (${r.data.adversary?.style_label})`);
    let ms;
    [r, ms] = timed(() => rt.call("POST", `/api/play/${r.data.live_id}/move`, { uci: "a2a3" }, pid));
    styled.push(ms);
    lastStyle = r.data.engine_style;
    check(r.status === 200 && r.data.engine_move && lastStyle?.anchor_uci && ["style", "engine"].includes(r.data.engine_source),
          `tarzlı cevap: ${r.data.engine_move} (çapa ${lastStyle?.anchor_uci}, ${r.data.engine_source}, ${ms} ms)`);
    r = rt.call("POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 300, start_fen: MIDDLE }, pid);
    [r, ms] = timed(() => rt.call("POST", `/api/play/${r.data.live_id}/move`, { uci: "a2a3" }, pid));
    plain.push(ms);
  }
  check(true, `süre: tarzlı cevap ortanca ${median(styled)} ms, düz cevap ${median(plain)} ms (fark ${median(styled) - median(plain)} ms)`);

  // Gorev kipi: tahmin sorusu, cevap yeniden acilistan sonra
  r = rt.call("POST", "/api/play/new", { color: "white", elo: null, movetime_ms: 200, mode: "mission", start_fen: BACK_RANK }, pid);
  const forecastLid = r.data.live_id;
  r = rt.call("POST", `/api/play/${forecastLid}/move`, { uci: "a1a2" }, pid);
  check(r.status === 200 && r.data.mission?.forecast_pending?.reason === "mate" && r.data.engine_move === null,
        `tahmin sorusu: ${r.data.mission?.forecast_pending?.reason}, motor bekliyor`);
  r = rt.call("POST", `/api/play/${forecastLid}/move`, { uci: "g1f1" }, pid);
  check(r.status === 409, "soru beklerken hamle reddedildi");

  // Alarm: tek hamlede mat konumu
  const alarmNew = [];
  const quietNew = [];
  for (let i = 0; i < 3; i++) {
    let ms;
    [r, ms] = timed(() => rt.call("POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 100, mode: "mission", start_fen: MIDDLE }, pid));
    alarmNew.push(ms);
    [r, ms] = timed(() => rt.call("POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 100, start_fen: MIDDLE }, pid));
    quietNew.push(ms);
  }
  r = rt.call("POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 100, mode: "mission", start_fen: MATE_IN_ONE }, pid);
  check(r.status === 200 && r.data.alarm?.kind === "mate" && r.data.alarm.remaining_ms > 0, `alarm: ${r.data.alarm?.text}`);
  r = rt.call("POST", `/api/play/${r.data.live_id}/move`, { uci: "a1a8" }, pid);
  check(// Ozel konumdan acilan oyunda alarm cozulur ama puan verilmez (ayni mat konumu tekrar tekrar acilip puan toplanamasin).
    r.data.alarm_result?.solved === true && r.data.alarm_result.intel_delta === null, `alarm çözüldü, özel konumda puan yok: ${r.data.alarm_result?.explanation}`);
  check(true, `süre: alarm taraması ortanca ${median(alarmNew) - median(quietNew)} ms (görev ${median(alarmNew)} ms, düz ${median(quietNew)} ms)`);

  // Sefer: durum, ilk gorev, satin alma, kazanilan gorev, eksik tasli savunma
  r = rt.call("GET", "/api/campaign", undefined, pid);
  check(r.status === 200 && r.data.regions[0].key === "tr" && r.data.current === "tr-01-g1041", `sefer: ${r.data.regions.length} bölge, bakiye ${r.data.balance}`);
  let balance = r.data.balance;
  const home = r.data.regions[0].missions;
  const chapters = r.data.chapters;
  check(chapters[0].key === "us" && chapters.length >= 7 && chapters.slice(1).every((c) => c.main.length >= 3 && c.main.length <= 6 && c.period),
        `anlatı: ${chapters.length} bölüm, ana hatlar ${chapters.slice(1).map((c) => c.main.length).join("/")}, açık dosya ${r.data.cases_board.total}`);
  check(chapters[1].status === "locked" && chapters[1].facts.length > 0 && chapters[1].facts.every((f) => f.sources.length > 0),
        `bölüm 1 kilitli: ${chapters[1].title} (${chapters[1].period.from}–${chapters[1].period.to}), kaynaklı bilgiler`);
  r = rt.call("GET", `/api/campaign/missions/${chapters[1].main[0].key}`, undefined, pid);
  check(r.status === 200 && r.data.scenario.fiction === true && r.data.intel.facts.length > 0 &&
        r.data.intel.facts.every((f) => f.sources.every((s) => s.url.startsWith("http"))),
        `görev dosyası: senaryo (kurgu) ve istihbarat notu (${r.data.intel.facts.length} kaynaklı bilgi, ${r.data.intel.techniques.map((t) => t.id).join(" ")})`);
  r = rt.call("POST", `/api/campaign/missions/${home[0].key}/start`, {}, pid);
  const exercise = r.data.live_id;
  check(r.status === 200 && r.data.campaign?.kind === "tatbikat" && r.data.adversary?.id === "G1041", `görev başladı: ${r.data.campaign?.title}`);
  r = rt.call("POST", "/api/campaign/purchase", { item: "hint", live_id: exercise }, pid);
  check(r.status === 200 && r.data.balance === balance - 8 && r.data.effect.uci, `ipucu satın alındı: ${r.data.effect.san}, bakiye ${r.data.balance}`);
  balance = r.data.balance;
  r = rt.call("POST", "/api/campaign/purchase", { item: "time", live_id: exercise }, pid);
  check(r.status === 200 && r.data.balance === balance - 5, `ek süre: +${r.data.effect.seconds} sn, bakiye ${r.data.balance}`);
  rt.python(`from profiling.db import get_db; get_db().update_live_game(${exercise}, black_ms=0)`);
  r = rt.call("POST", `/api/play/${exercise}/move`, { uci: "e2e4" }, pid);
  if (r.data.mission?.forecast_pending) r = rt.call("POST", `/api/play/${exercise}/forecast`, { skip: true }, pid);
  check(r.data.engine_flagged === true && r.data.campaign?.result?.outcome === "win", "düşmanın süresi bitti: görev kazanıldı");
  r = rt.call("GET", `/api/campaign/result/${exercise}`, undefined, pid);
  check(r.status === 200 && r.data.result.delta > 0 && r.data.result.unlocked.some((u) => u.key === home[1].key),
        `sonuç kaydedildi: +${r.data.result.delta}, açılan ${r.data.result.unlocked.map((u) => u.key).join(", ")}`);
  check(r.data.result.debrief?.lines?.length > 0 && r.data.result.debrief.lines.some((l) => l.analogy),
        `görev sonu değerlendirmesi: ${r.data.result.debrief?.lines?.length} satır, benzetmeler etiketli`);
  r = rt.call("POST", `/api/campaign/missions/${home[1].key}/start`, {}, pid);
  const removed = home[1].handicap.removed[0];
  const startBoard = r.data.fens[0].split(" ")[0];
  check(r.status === 200 && r.data.user_color === "black" && r.data.uci.length === 1 && r.data.start_fen &&
        !startBoard.startsWith("rnbqkbnr/pppppppp"),
        `savunma eksik taşla başladı: ${removed.piece} (${removed.square}), düşman ilk hamleyi yaptı`);
  r = rt.call("GET", `/api/campaign/missions/${home[1].key}/case`, undefined, pid);
  check(r.status === 200 && (r.data.case === null || r.data.case.params.pool[0] === home[1].adversary), `brifing vakası: ${r.data.case ? r.data.case.kind_tr : "yok"}`);

  // Vaka sorusu
  r = rt.call("GET", "/api/cases/next", undefined, pid);
  check(r.status === 200 && r.data.case.options.length > 1, `vaka: ${r.data.case.kind_tr} (${r.data.case.options.length} seçenek)`);
  const question = r.data.case;
  r = rt.call("POST", "/api/cases/answer", { question, choice: question.options[0].id }, pid);
  check(r.status === 200 && typeof r.data.correct === "boolean" && (r.data.correct ? r.data.intel_delta > 0 : r.data.intel_delta < 0),
        `vaka cevaplandı: ${r.data.correct ? "doğru" : "yanlış"} (${r.data.points} puan, istihbarat ${r.data.intel_delta})`);
  r = rt.call("POST", "/api/cases/answer", { question, choice: question.options[0].id }, pid);
  check(r.status === 409, "aynı vaka ikinci kez cevaplanamaz");

  // Sure bitti, suresiz devam
  r = rt.call("POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 80, base_sec: 60 }, pid);
  const timeout = r.data.live_id;
  rt.python(`from profiling.db import get_db; get_db().update_live_game(${timeout}, turn_started=str(${Date.now() - 600000}))`);
  r = rt.call("POST", `/api/play/${timeout}/flag`, undefined, pid);
  check(r.data.termination === "Süre bitti" && r.data.can_continue === true, `süre bitti: ${r.data.result}`);
  r = rt.call("POST", `/api/play/${timeout}/continue`, undefined, pid);
  check(r.data.status === "active" && r.data.overtime === true && r.data.clocks === null, "süresiz devam açıldı");
  r = rt.call("POST", `/api/play/${timeout}/move`, { uci: "e2e4" }, pid);
  check(r.status === 200 && r.data.result === "0-1" && r.data.engine_move, `uzatmada oynandı, resmi sonuç ${r.data.result}`);

  rt.drain();
  const snapshot = rt.state.persisted;
  rt.close();

  console.log("5. yeniden açılış: bekleyen tahmin");
  const rt2 = await startRuntime(snapshot);
  r = rt2.call("GET", `/api/play/${forecastLid}`, undefined, pid);
  check(r.data.mission?.forecast_pending?.reason === "mate" && r.data.uci.length === 1, "bekleyen tahmin sorusu geri geldi");
  r = rt2.call("POST", `/api/play/${forecastLid}/forecast`, { uci: "e8e1" }, pid);
  check(r.data.forecast_result?.grade === "exact" && r.data.engine_move === "e8e1", `tahmin notlandı: ${r.data.forecast_result?.grade}`);
  r = rt2.call("GET", "/api/campaign", undefined, pid);
  check(r.data.regions[0].missions[0].status === "won", "sefer ilerlemesi kalıcı");
  rt2.close();

  console.log("6. eski şemalı yedek yeni sürüme yükleniyor");
  const rt3 = await startRuntime(null);
  const oldRaw = rt3.python(`
import sqlite3, tempfile, os
from profiling import db as pdb
path = os.path.join(tempfile.mkdtemp(), "eski.db")
conn = sqlite3.connect(path)
conn.executescript(pdb.BASE_SCHEMA.split("CREATE TABLE IF NOT EXISTS campaign_progress")[0])
for version, columns in pdb.MIGRATIONS:
    if version > 3:
        continue
    for table, column, definition in columns:
        if column not in {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
conn.execute("INSERT INTO meta(key, value) VALUES ('schema_version', '3')")
conn.execute("INSERT INTO players(name, created_at, slug) VALUES ('Eski Yedek', '2026-01-01', 'eski-yedek')")
conn.execute("INSERT INTO live_games(player_id, created_at, user_color, moves_uci, status) VALUES (1, '2026-01-01', 'white', 'e2e4 e7e5', 'active')")
conn.commit(); conn.close()
open(path, "rb").read()
`);
  const old = oldRaw.toJs ? oldRaw.toJs() : oldRaw;
  r = rt3.call("POST", "/api/backup/restore", new Uint8Array(old));
  check(r.status === 200 && r.data.schema_version === 3, `şema 3 yedeği yüklendi (${old.length} bayt)`);
  check(rt3.python("from profiling.db import get_db; get_db().get_meta('schema_version')") === String(rt3.python("from profiling.db import SCHEMA_VERSION; SCHEMA_VERSION")),
        "yüklenen yedek güncel şemaya yükseltildi");
  r = rt3.call("GET", "/api/play/active", undefined, 1);
  check(r.status === 200 && r.data.games.length === 1, "eski yedekteki yarım oyun duruyor");
  r = rt3.call("GET", "/api/campaign", undefined, 1);
  check(r.status === 200 && r.data.balance === 20, "eski profil seferi açabiliyor");
  r = rt3.call("GET", `/api/play/${r.data.active.length ? r.data.active[0].live_id : 1}`, undefined, 1);
  check(r.status === 200 && r.data.uci.length >= 2, "eski oyun yeni durum alanlarıyla açılıyor");
  rt3.close();
}

// 7. TTP sozlugu: teknik ve taktik kayitlari paketten yuklenir (profil gerekmez).
async function glossary() {
  console.log("7. TTP sözlüğü");
  const rt = await startRuntime(null);
  let r = rt.call("GET", "/api/techniques/T1566.001");
  check(r.status === 200 && r.data.summary_tr && r.data.tactics_info[0]?.name_tr === "İlk erişim" && r.data.used_by_count > 0,
        `teknik: ${r.data.id} ${r.data.name_en}: ${r.data.summary_tr}`);
  r = rt.call("GET", "/api/tactics/TA0001");
  check(r.status === 200 && r.data.name_tr === "İlk erişim", `taktik: ${r.data.id} ${r.data.name_tr}`);
  r = rt.call("GET", "/api/techniques/T9999");
  check(r.status === 404, "bilinmeyen teknik 404");
  rt.close();
}

// 8. Vaka hizi (#24): soru, katalog, ozet ve gorev brifingi vakasi boş bir tarayici veritabaninda.
async function caseTiming() {
  console.log("8. vaka hızı (#24)");
  const rt = await startRuntime(null);
  const pid = rt.call("POST", "/api/profiles", { name: "Vaka Hızı", rating_estimate: 1500 }).data.profile.id;
  let [r, ms] = timed(() => rt.call("GET", "/api/cases/next", undefined, pid));
  check(r.status === 200 && r.data.case && ms < 1000, `ilk vaka sorusu ${ms} ms (sınır 1000 ms)`);
  [r, ms] = timed(() => rt.call("GET", "/api/cases/catalog", undefined, pid));
  check(r.status === 200 && r.data.total?.["1"] > 0 && ms < 1000, `katalog ${ms} ms (toplam ${Object.values(r.data.total).join("/")})`);
  [r, ms] = timed(() => rt.call("GET", "/api/cases/summary", undefined, pid));
  check(r.status === 200 && ms < 1000, `özet ${ms} ms`);
  [r, ms] = timed(() => rt.call("GET", "/api/cases/next", undefined, pid));
  check(r.status === 200 && r.data.case && ms < 1000, `ikinci vaka sorusu ${ms} ms`);
  const key = rt.call("GET", "/api/campaign", undefined, pid).data.regions[0].missions[1].key;
  [r, ms] = timed(() => rt.call("GET", `/api/campaign/missions/${key}/case`, undefined, pid));
  check(r.status === 200 && ms < 1000, `görev brifingi vakası ${ms} ms`);
  rt.close();
}

// 9. Lisanslar (#48): bildirim ve kaynak dosyalari dist/'te, Hakkinda ekraninin verisi calisma ortaminda.
async function licences() {
  console.log("9. lisanslar ve Hakkında");
  const { gunzipSync } = await import("node:zlib");
  const notices = readFileSync(join(DIST, "THIRD-PARTY-NOTICES.txt"), "utf8");
  for (const needle of ["GNU GENERAL PUBLIC LICENSE", "Mozilla Public License Version 2.0", "PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2",
    "SIL OPEN FONT LICENSE Version 1.1", "The MITRE Corporation", "Colin M.L. Burnett", "Natural Earth", "CC0 1.0 Universal"]) {
    check(notices.includes(needle), `THIRD-PARTY-NOTICES.txt: ${needle}`);
  }
  const source = readFileSync(join(DIST, "engine", "SOURCE.txt"), "utf8");
  check(/stockfish\.js\/tree\/v\d+\.\d+\.\d+/.test(source) && source.includes("official-stockfish/Stockfish/tree/sf_"),
        "engine/SOURCE.txt: stockfish.js ve Stockfish kaynak adresleri");
  check(readFileSync(join(DIST, "engine", "Copying.txt"), "utf8").includes("Version 3, 29 June 2007"), "engine/Copying.txt: GPL-3.0");
  const bundle = gunzipSync(readFileSync(join(DIST, "py", "app.tar.gz"))).toString("latin1");
  check(bundle.includes("chess/LICENSE.txt") && bundle.includes("GNU GENERAL PUBLIC LICENSE"), "app.tar.gz: chess/LICENSE.txt");
  const sw = readFileSync(join(DIST, "sw.js"), "utf8");
  check(sw.includes('"/THIRD-PARTY-NOTICES.txt"') && sw.includes('"/engine/SOURCE.txt"'), "sw.js: bildirimler çevrimdışı önbellekte");
  const about = readFileSync(join(DIST, "static", "js", "views", "about.js"), "utf8");
  check(about.includes("/THIRD-PARTY-NOTICES.txt") && about.includes("/engine/SOURCE.txt") && about.includes("github.com/mehmetyasinuzun/satranc"),
        "about.js: bildirim, motor kaynağı ve depo bağlantıları");
  const rt = await startRuntime(null);
  let r = rt.call("GET", "/api/adversaries?limit=500");
  const groups = (r.data.adversaries || []).filter((a) => a.kind === "attack-group").length;
  check(r.status === 200 && groups > 0, `Hakkında verisi: ${groups} ATT&CK grubu, ${(r.data.adversaries || []).length - groups} devlet birimi`);
  r = rt.call("GET", "/api/tactics");
  check(r.status === 200 && r.data.tactics.length > 0, `Hakkında verisi: ${r.data.tactics.length} taktik`);
  r = rt.call("GET", "/api/adversaries/attribution");
  check(r.status === 200 && /MITRE/.test(r.data.copyright), "Hakkında verisi: MITRE telif satırı");
  rt.close();
}

// 10. Acilis suresi (P29): evreler, Python iceri aktarmalari, veri dosyalari, ilk istekler.
function importProbe() {
  return `
import importlib, json, time
out = {}
def lap(name, fn):
    t = time.perf_counter()
    try:
        fn()
    except Exception as exc:  # olcum, acilisi durdurmaz
        out[name] = "hata: " + type(exc).__name__ + ": " + str(exc)[:120]
        return
    out[name] = round((time.perf_counter() - t) * 1000)
for name in ["pydantic", "fastapi", "chess", "core.config", "profiling.db", "core.engine", "core.openings",
             "core.adversary", "training.cases", "training.campaign", "web.routes.play", "web.app"]:
    lap("import " + name, lambda name=name: importlib.import_module(name))
import compileall, glob, os, sys
site = [p for p in sys.path if p.endswith("site-packages")][0]
def compile_count(root):
    return sum(1 for _ in glob.glob(root + "/**/*.py", recursive=True))
out["py dosyasi: uygulama"] = compile_count("/app")
out["py dosyasi: paketler"] = compile_count(site)
out["pyc: paketlerde"] = sum(1 for _ in glob.glob(site + "/**/*.pyc", recursive=True))
lap("derleme: uygulama (hepsi)", lambda: compileall.compile_dir("/app", quiet=2))
lap("derleme: paketler (hepsi)", lambda: compileall.compile_dir(site, quiet=2))
from core import adversary, openings
lap("veri: kadro", lambda: adversary._data())
lap("veri: teknik sözlüğü", lambda: adversary._techniques_tr())
lap("veri: açılış kitabı", lambda: openings.book())
json.dumps(out)
`;
}

async function startupTiming() {
  console.log("10. açılış süresi (P29)");
  const kb = (path) => Math.round(statSync(join(DIST, path)).size / 1024);
  check(true, `indirme: pyodide.asm.wasm ${kb("py/pyodide.asm.wasm")} KB, python_stdlib.zip ${kb("py/python_stdlib.zip")} KB, ` +
    `app.tar.gz ${kb("py/app.tar.gz")} KB, motor ${kb("engine/stockfish-19-lite-single.wasm")} KB`);
  const probe = await startRuntime(null, { quiet: true, probe: (py) => JSON.parse(py.runPython(importProbe())) });
  const steps = Object.entries(probe.timing.probe).map(([k, v]) => `${k} ${v}`).join(", ");
  probe.close();
  check(true, `python (ms): ${steps}`);
  const total = (t) => t.hub + t.pyodide + t.packages + t.unpack + t.boot;
  const cold = await startRuntime(null, { quiet: true, pyc: false });
  const c = cold.timing;
  cold.close();
  check(true, `soğuk (bayt kodu yok): pyodide ${c.pyodide}, paketler ${c.packages}, arşiv ${c.unpack}, boot ${c.boot} (toplam ${total(c)} ms)`);
  const rt = await startRuntime(null, { quiet: true });
  const t = rt.timing;
  check(true, `sıcak (bayt kodu önbellekte): pyodide ${t.pyodide}, paketler ${t.packages}, arşiv ${t.unpack}, boot ${t.boot} ` +
    `(toplam ${total(t)} ms; app-pyc ${kb("py/app-pyc.tar.gz")} KB)`);
  const first = [];
  const time = (label, fn) => { const s = Date.now(); const r = fn(); first.push(`${label} ${Date.now() - s}`); return r; };
  time("/api/state", () => rt.call("GET", "/api/state"));
  const pid = time("profil", () => rt.call("POST", "/api/profiles", { name: "Açılış", rating_estimate: 1500 })).data.profile.id;
  time("/api/campaign", () => rt.call("GET", "/api/campaign", undefined, pid));
  time("/api/cases/summary", () => rt.call("GET", "/api/cases/summary", undefined, pid));
  const game = time("oyun", () => rt.call("POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 80 }, pid)).data;
  time("ilk motor hamlesi", () => rt.call("POST", `/api/play/${game.live_id}/move`, { uci: "e2e4" }, pid));
  check(true, `ilk istekler (ms): ${first.join(", ")}`);
  rt.close();
}

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const CACHE = join(ROOT, ".cache", "vendor");
const MODULES = join(ROOT, "node_modules");
const MAX_ASSET = 25 * 1024 * 1024;

const PYODIDE_FILES = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const PYODIDE_PACKAGES = ["fastapi", "pydantic", "starlette", "anyio", "httpx", "httpcore", "h11", "certifi", "idna"];
const CHESS = {
  url: "https://files.pythonhosted.org/packages/93/09/7d04d7581ae3bb8b598017941781bceb7959dd1b13e3ebf7b6a2cd843bc9/chess-1.11.2.tar.gz",
  sha256: "a8b43e5678fdb3000695bdaa573117ad683761e5ca38e591c4826eba6d25bb39",
  prefix: "chess-1.11.2/chess/",
};
const ENGINE_FILES = ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm"];
const APP_SOURCES = ["core", "ingest", "profiling", "training", "web", "data/openings", "data/demo", "data/adversaries", "data/campaign"];
const CONNECT = ["https://lichess.org", "https://api.chess.com", "https://tablebase.lichess.ovh", "https://explorer.lichess.ovh"];

const headers = (scriptHashes) => {
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.map((h) => `'sha256-${h}'`).join(" ")}`.trim(),
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${CONNECT.join(" ")}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  return `/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: same-origin
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Content-Security-Policy: ${csp}

/sw.js
  Cache-Control: no-cache

/static/fonts/*
  Cache-Control: public, max-age=604800

/static/pieces/*
  Cache-Control: public, max-age=604800
`;
};

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

async function download(url, expected) {
  mkdirSync(CACHE, { recursive: true });
  const target = join(CACHE, url.split("/").pop());
  if (existsSync(target) && sha256(readFileSync(target)) === expected) return readFileSync(target);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  const actual = sha256(data);
  if (actual !== expected) throw new Error(`${url}: sha256 uyusmuyor (${actual})`);
  writeFileSync(target, data);
  return data;
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function tarEntry(name, data) {
  const header = Buffer.alloc(512);
  const field = (value, offset, length) => header.write(value, offset, length, "utf8");
  const octal = (value, offset, length) => field(value.toString(8).padStart(length - 1, "0") + "\0", offset, length);
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf("/", name.length - 101 + 155);
    field(name.slice(cut + 1), 0, 100);
    field(name.slice(0, cut), 345, 155);
  } else {
    field(name, 0, 100);
  }
  octal(0o644, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(data.length, 124, 12);
  octal(0, 136, 12);
  header.fill(" ", 148, 156);
  field("0", 156, 1);
  field("ustar\0", 257, 6);
  field("00", 263, 2);
  let sum = 0;
  for (const byte of header) sum += byte;
  octal(sum, 148, 7);
  const padding = Buffer.alloc((512 - (data.length % 512)) % 512);
  return [header, data, padding];
}

function* untar(buffer) {
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) return;
    const text = (start, length) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
    const prefix = text(345, 155);
    const name = (prefix ? `${prefix}/` : "") + text(0, 100);
    const size = parseInt(text(124, 12).trim() || "0", 8);
    const type = text(156, 1);
    offset += 512;
    if (type === "0" || type === "") yield [name, buffer.subarray(offset, offset + size)];
    offset += Math.ceil(size / 512) * 512;
  }
}

function packageClosure(lock, names) {
  const seen = new Set();
  const visit = (name) => {
    const key = name.toLowerCase().replace(/_/g, "-");
    if (seen.has(key)) return;
    const entry = lock.packages[key];
    if (!entry) throw new Error(`Pyodide paketi yok: ${name}`);
    seen.add(key);
    for (const dep of entry.depends || []) visit(dep);
  };
  names.forEach(visit);
  return [...seen].map((key) => lock.packages[key]);
}

async function vendorPyodide() {
  const out = join(DIST, "py");
  mkdirSync(out, { recursive: true });
  const source = join(MODULES, "pyodide");
  for (const name of PYODIDE_FILES) cpSync(join(source, name), join(out, name));
  const lock = JSON.parse(readFileSync(join(source, "pyodide-lock.json"), "utf8"));
  const version = JSON.parse(readFileSync(join(source, "package.json"), "utf8")).version;
  for (const entry of packageClosure(lock, PYODIDE_PACKAGES)) {
    const data = await download(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${entry.file_name}`, entry.sha256);
    writeFileSync(join(out, entry.file_name), data);
  }
}

async function buildAppBundle() {
  const parts = [];
  const add = (name, data) => parts.push(...tarEntry(name, data));
  for (const source of APP_SOURCES) {
    for (const path of walk(join(ROOT, source))) {
      const name = relative(ROOT, path).split(sep).join("/");
      if (name.startsWith("web/static/") || name.includes("__pycache__") || name.endsWith(".pyc")) continue;
      add(name, readFileSync(path));
    }
  }
  const chess = gunzipSync(await download(CHESS.url, CHESS.sha256));
  for (const [name, data] of untar(chess)) {
    if (name.startsWith(CHESS.prefix) && !name.endsWith("/")) add(`chess/${name.slice(CHESS.prefix.length)}`, data);
  }
  parts.push(Buffer.alloc(1024));
  writeFileSync(join(DIST, "py", "app.tar.gz"), gzipSync(Buffer.concat(parts), { level: 9 }));
}

function copyFrontend() {
  cpSync(join(ROOT, "web", "static"), join(DIST, "static"), {
    recursive: true,
    filter: (path) => !relative(join(ROOT, "web", "static"), path).startsWith("qa"),
  });
  const index = readFileSync(join(ROOT, "web", "static", "index.html"), "utf8")
    .replace(/\r\n?/g, "\n")
    .replace("<head>", '<head>\n<meta name="satranc-runtime" content="browser">')
    .replace("</head>", '<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#0A0E13">\n'
      + '<link rel="apple-touch-icon" href="/icons/icon-192.png">\n</head>');
  writeFileSync(join(DIST, "index.html"), index);
  rmSync(join(DIST, "static", "index.html"));
  cpSync(join(ROOT, "web", "static", "img", "favicon.svg"), join(DIST, "favicon.svg"));
  return [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => createHash("sha256").update(m[1]).digest("base64"));
}

function copyEngine() {
  const out = join(DIST, "engine");
  mkdirSync(out, { recursive: true });
  const source = join(MODULES, "stockfish");
  for (const name of ENGINE_FILES) cpSync(join(source, "bin", name), join(out, name));
  cpSync(join(source, "Copying.txt"), join(out, "Copying.txt"));
}

function writeServiceWorker() {
  const pwa = join(ROOT, "web", "pwa");
  cpSync(join(pwa, "manifest.webmanifest"), join(DIST, "manifest.webmanifest"));
  cpSync(join(pwa, "icons"), join(DIST, "icons"), { recursive: true });
  const entries = walk(DIST)
    .map((path) => relative(DIST, path).split(sep).join("/"))
    .filter((name) => !["_headers", ".assetsignore", "sw.js"].includes(name) && !name.endsWith(".map"))
    .sort()
    .map((name) => [name === "index.html" ? "/" : `/${name}`, sha256(readFileSync(join(DIST, name))).slice(0, 16)]);
  const version = sha256(JSON.stringify(entries)).slice(0, 12);
  const source = readFileSync(join(pwa, "sw.js"), "utf8")
    .replace('"__VERSION__"', JSON.stringify(version))
    .replace("__FILES__", JSON.stringify(entries));
  writeFileSync(join(DIST, "sw.js"), source);
  return version;
}

function checkSizes() {
  for (const path of walk(DIST)) {
    const size = statSync(path).size;
    if (size > MAX_ASSET) throw new Error(`${relative(DIST, path)} 25 MiB sinirini asiyor (${size} bayt).`);
  }
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
const scriptHashes = copyFrontend();
copyEngine();
await vendorPyodide();
await buildAppBundle();
const version = writeServiceWorker();
writeFileSync(join(DIST, "_headers"), headers(scriptHashes));
writeFileSync(join(DIST, ".assetsignore"), "*.map\n");
checkSizes();
const files = walk(DIST);
const total = files.reduce((sum, path) => sum + statSync(path).size, 0);
console.log(`dist hazir: ${files.length} dosya, ${(total / 1048576).toFixed(1)} MiB, surum ${version}`);

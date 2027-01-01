import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync, gzipSync, inflateRawSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const CACHE = join(ROOT, ".cache", "vendor");
const MODULES = join(ROOT, "node_modules");
const MAX_ASSET = 25 * 1024 * 1024;

const PYODIDE_FILES = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const PYODIDE_PACKAGES = ["fastapi", "pydantic", "starlette", "anyio", "httpx", "httpcore", "h11", "certifi", "idna"];
// Pyodide kilit dosyasinda fastapi'ye bagli gorunen ama uygulamanin hic yuklemedigi paketler
// (sablon motoru; fastapi.templating kullanilmiyor). Acilista indirilip kurulmasinlar (P29).
const UNUSED_PACKAGES = ["jinja2", "markupsafe"];
const CHESS = {
  url: "https://files.pythonhosted.org/packages/93/09/7d04d7581ae3bb8b598017941781bceb7959dd1b13e3ebf7b6a2cd843bc9/chess-1.11.2.tar.gz",
  sha256: "a8b43e5678fdb3000695bdaa573117ad683761e5ca38e591c4826eba6d25bb39",
  prefix: "chess-1.11.2/chess/",
};
const ENGINE_FILES = ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm"];
const APP_SOURCES = ["core", "ingest", "profiling", "training", "web", "data/openings", "data/demo", "data/adversaries", "data/campaign"];
const REPOSITORY = "https://github.com/mehmetyasinuzun/satranc";
// Lisans metinleri resmi kaynaklarindan, surume sabitlenmis adres ve SHA-256 ile (yeniden yazilmaz, aynen dagitilir).
const LICENSE_TEXTS = {
  mpl: { url: "https://www.mozilla.org/media/MPL/2.0/index.txt", name: "MPL-2.0.txt",
    sha256: "3f3d9e0024b1921b067d6f7f88deb4a60cbe7a78e76c64e3f1d7fc3b779b9d04" },
  cpython: { url: "https://raw.githubusercontent.com/python/cpython/v3.14.2/LICENSE", name: "cpython-3.14.2-LICENSE.txt",
    sha256: "b0e25a78cffb43f4d92de8b61ccfa1f1f98ecbc22330b54b5251e7b6ba010231" },
  cpythonIncorporated: { url: "https://raw.githubusercontent.com/python/cpython/v3.14.2/Doc/license.rst",
    name: "cpython-3.14.2-license.rst", sha256: "c695d550b135e53e38807e76496d1db17d22c40e461d1f3f354c86188d3305dd" },
  emscripten: { url: "https://raw.githubusercontent.com/emscripten-core/emscripten/5.0.3/LICENSE",
    name: "emscripten-5.0.3-LICENSE.txt", sha256: "620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86" },
  musl: { url: "https://raw.githubusercontent.com/emscripten-core/emscripten/5.0.3/system/lib/libc/musl/COPYRIGHT",
    name: "emscripten-5.0.3-musl-COPYRIGHT.txt", sha256: "f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af" },
  libcxx: { url: "https://raw.githubusercontent.com/emscripten-core/emscripten/5.0.3/system/lib/libcxx/LICENSE.TXT",
    name: "emscripten-5.0.3-libcxx-LICENSE.txt", sha256: "539dd7aed86e8a4f12cbdd0e6c50c189c7d74847e4fecc64ce2c6ee3a01da38b" },
  bzip2: { url: "https://sourceware.org/git/?p=bzip2.git;a=blob_plain;f=LICENSE;hb=refs/tags/bzip2-1.0.6",
    name: "bzip2-1.0.6-LICENSE.txt", sha256: "4919cfb14a73cd64fcef67b107613970cf1659a09aa675dba31314f373bc7204" },
  xz: { url: "https://raw.githubusercontent.com/tukaani-project/xz/v5.2.2/COPYING", name: "xz-5.2.2-COPYING.txt",
    sha256: "c4f8e14fafe458d84808a4cd8b69f94673ebe2bf8fc992291629a69ac12218f8" },
  cc0: { url: "https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt", name: "CC0-1.0.txt",
    sha256: "a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499" },
};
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

/static/img/*
  Cache-Control: public, max-age=604800
`;
};

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

async function download(url, expected, name = url.split("/").pop()) {
  mkdirSync(CACHE, { recursive: true });
  const target = join(CACHE, name);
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
  for (const entry of Object.values(lock.packages)) {
    if (entry.depends) entry.depends = entry.depends.filter((dep) => !UNUSED_PACKAGES.includes(dep));
  }
  writeFileSync(join(out, "pyodide-lock.json"), JSON.stringify(lock));
  for (const entry of packageClosure(lock, PYODIDE_PACKAGES)) {
    const data = await download(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${entry.file_name}`, entry.sha256);
    writeFileSync(join(out, entry.file_name), data);
  }
}

// Acilisi hizlandiran onbellekler pakete taze girmeli (P29): acilis kitabi dizini
// (data/openings/_index.json, git disi) ve vaka katalogu (training/case_catalog.json).
// Bayatsa tarayici acilista kitabi bastan kurar (~2,4 sn) ya da katalogu canli sayar
// (~9 sn). Python ile tazelenir; izlenen dosyalara dokunulmaz, taze katalog yalnizca
// pakete girer. Python yoksa uyarilir ve paket oldugu gibi kurulur.
const FRESHEN = `
import json, sys, tempfile
sys.path.insert(0, ".")
from core import openings
from training import cases
openings.book().size  # imza tutmuyorsa kitap kurulur ve _index.json yeniden yazilir
out = {"book": openings.CACHE_PATH, "catalog": None}
try:
    with open(cases.CATALOG_PATH, encoding="utf-8") as fh:
        fresh = json.load(fh).get("fingerprint") == cases.catalog_fingerprint()
except (OSError, ValueError):
    fresh = False
if not fresh:
    data = {"note": "tools/build-web.mjs pakete taze katalog koydu", "fingerprint": cases.catalog_fingerprint(),
            "catalog": cases.count_catalog()}
    fd, path = tempfile.mkstemp(suffix=".json")
    with open(fd, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1, sort_keys=True)
    out["catalog"] = path
print(json.dumps(out))
`;

function pythonExe() {
  for (const candidate of [process.env.SATRANC_PYTHON, join(ROOT, ".venv", "bin", "python"), "python3"]) {
    if (!candidate) continue;
    const probe = spawnSync(candidate, ["-c", "import sys; print(sys.version_info >= (3, 10))"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim() === "True") return candidate;
  }
  return null;
}

function freshCaches() {
  const python = pythonExe();
  if (!python) {
    console.warn("uyari: Python bulunamadi; acilis kitabi ve vaka katalogu onbellekleri tazelenmedi (acilis yavaslayabilir).");
    return {};
  }
  const run = spawnSync(python, ["-c", FRESHEN], { cwd: ROOT, encoding: "utf8", env: { ...process.env, SATRANC_TABLEBASE: "0" } });
  if (run.status !== 0) throw new Error(`onbellek tazeleme basarisiz:\n${run.stderr}`);
  const out = JSON.parse(run.stdout.trim().split("\n").pop());
  if (out.catalog) console.log("vaka katalogu bayatti: pakete taze sayim kondu (training/case_catalog.json'u da yenileyin).");
  return out;
}

// Bayt kodu (P29): tarayici her acilista uygulama ve paket modullerini kaynaktan derliyordu
// (~0,7 sn). Paketle ayni Pyodide (ayni CPython) burada derler; .pyc dosyalari ayri bir
// arsivde (py/app-pyc.tar.gz) _pyc/ altinda, sys.pycache_prefix duzeninde durur ve
// web/browser.py bu dizin varsa oneki acar. Karma tabanli (UNCHECKED_HASH) pyc: arsivden
// zaman damgasiz cikan kaynakla da gecerli. Yalnizca acilista yuklenen moduller derlenir.
// Ayri arsiv ilk ziyareti agirlastirmaz: service worker onu da onbellege alir, calisma
// ortami onbellekte varsa acar (sicak acilis); yoksa kaynaktan derlenir (eski davranis).
const COMPILE = `
import glob, importlib.util, json, os, py_compile, sys
sys.path.insert(0, "/app")
sys.pycache_prefix = "/app/_pyc"
import web.app  # noqa: F401  acilista yuklenen her seyi yukler
targets = set()
for module in list(sys.modules.values()):
    path = getattr(module, "__file__", None) or ""
    if path.endswith(".py") and (path.startswith("/app/") or "/site-packages/" in path):
        targets.add(path)
mode = py_compile.PycInvalidationMode.UNCHECKED_HASH
done = 0
for path in sorted(targets):
    py_compile.compile(path, cfile=importlib.util.cache_from_source(path), doraise=True, invalidation_mode=mode)
    done += 1
json.dumps({"files": done, "magic": importlib.util.MAGIC_NUMBER.hex()})
`;

async function compileBytecode(sources) {
  const { loadPyodide } = await import(pathToFileURL(join(DIST, "py", "pyodide.mjs")));
  const py = await loadPyodide({ indexURL: join(DIST, "py") + "/" });
  await py.loadPackage(PYODIDE_PACKAGES, { messageCallback: () => {} });
  for (const [name, data] of sources) {
    py.FS.mkdirTree(`/app/${dirname(name)}`);
    py.FS.writeFile(`/app/${name}`, data);
  }
  py.FS.mkdirTree("/app/web/static");
  const info = JSON.parse(py.runPython(COMPILE));
  const out = [];
  const collect = (dir) => {
    for (const name of py.FS.readdir(dir)) {
      if (name === "." || name === "..") continue;
      const path = `${dir}/${name}`;
      if (py.FS.isDir(py.FS.stat(path).mode)) collect(path);
      else out.push([path.slice("/app/".length), Buffer.from(py.FS.readFile(path))]);
    }
  };
  collect("/app/_pyc");
  console.log(`bayt kodu: ${info.files} modul derlendi (sihir ${info.magic}), ${(out.reduce((n, [, d]) => n + d.length, 0) / 1048576).toFixed(1)} MiB`);
  return out;
}

async function buildAppBundle() {
  const parts = [];
  const add = (name, data) => parts.push(...tarEntry(name, data));
  const caches = freshCaches();
  const sources = new Map();
  for (const source of APP_SOURCES) {
    for (const path of walk(join(ROOT, source))) {
      const name = relative(ROOT, path).split(sep).join("/");
      if (name.startsWith("web/static/") || name.includes("__pycache__") || name.endsWith(".pyc")) continue;
      if (name === "training/case_catalog.json" && caches.catalog) continue;
      sources.set(name, readFileSync(path));
    }
  }
  if (caches.catalog) {
    sources.set("training/case_catalog.json", readFileSync(caches.catalog));
    rmSync(caches.catalog, { force: true });
  }
  const chess = gunzipSync(await download(CHESS.url, CHESS.sha256));
  for (const [name, data] of untar(chess)) {
    if (name.startsWith(CHESS.prefix) && !name.endsWith("/")) sources.set(`chess/${name.slice(CHESS.prefix.length)}`, data);
    // GPL: lisans metni paketle birlikte kalir (python-chess kaynak dosyalarinda ayrica bildirim yok).
    if (name === `${CHESS.prefix.split("/")[0]}/LICENSE.txt`) sources.set("chess/LICENSE.txt", data);
  }
  for (const [name, data] of sources) add(name, data);
  parts.push(Buffer.alloc(1024));
  writeFileSync(join(DIST, "py", "app.tar.gz"), gzipSync(Buffer.concat(parts), { level: 9 }));
  const pyc = [];
  for (const [name, data] of await compileBytecode(sources)) pyc.push(...tarEntry(name, data));
  pyc.push(Buffer.alloc(1024));
  writeFileSync(join(DIST, "py", "app-pyc.tar.gz"), gzipSync(Buffer.concat(pyc), { level: 9 }));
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
  writeFileSync(join(out, "SOURCE.txt"), engineSource(JSON.parse(readFileSync(join(source, "package.json"), "utf8")).version));
}

function engineSource(version) {
  const header = readFileSync(join(DIST, "engine", ENGINE_FILES[0]), "utf8").slice(0, 2000);
  const net = header.match(/network_name=([\w-]+)/)?.[1];
  if (!net) throw new Error("motor dosyasinin basliginda NNUE agi adi yok");
  const files = ENGINE_FILES.map((name) => `  ${name}  sha256 ${sha256(readFileSync(join(DIST, "engine", name)))}`).join("\n");
  return `Stockfish: Corresponding Source / Karşılık gelen kaynak kod
===========================================================

This directory contains object code (JavaScript and WebAssembly) of the Stockfish
chess engine, as built by the stockfish.js project and published in the npm
package "stockfish" ${version}:

${files}

Stockfish and stockfish.js are free software, licensed under the GNU General Public
License version 3 (see Copying.txt in this directory). This program comes with
ABSOLUTELY NO WARRANTY.

As required by section 6 of the GNU GPL version 3, the Corresponding Source for this
object code is available, at no charge, from:

  stockfish.js ${version} (build scripts and the engine source used for the WASM build):
    https://github.com/nmrugg/stockfish.js/tree/v${version}
  Stockfish 19 (upstream engine source):
    https://github.com/official-stockfish/Stockfish/tree/sf_19
  npm package the files above were copied from, unmodified:
    https://www.npmjs.com/package/stockfish/v/${version}

The NNUE network embedded in the lite build is named in the file header of
${ENGINE_FILES[0]} (${net}, https://tests.stockfishchess.org/nns?network_name=${net}).

This site distributes the files unmodified. The rest of the application is in
${REPOSITORY}; all third-party notices: /THIRD-PARTY-NOTICES.txt

Türkçe: Bu klasördeki dosyalar Stockfish satranç motorunun derlenmiş halidir (GPL
sürüm 3, Copying.txt). Kaynak kodu yukarıdaki adreslerden ücretsiz alınabilir.
`;
}

function* unzip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("zip merkez dizini yok");
  let offset = buffer.readUInt32LE(end + 16);
  for (let i = buffer.readUInt16LE(end + 10); i > 0; i -= 1) {
    const method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + size);
    yield [name, () => (method === 8 ? inflateRawSync(data) : Buffer.from(data))];
  }
}

function wheelNotice(path) {
  const meta = {};
  const licenses = [];
  for (const [name, read] of unzip(readFileSync(path))) {
    const base = name.split("/").pop();
    if (name.endsWith(".dist-info/METADATA")) {
      const text = read().toString("utf8");
      for (const key of ["Name", "Version", "License-Expression", "License", "Home-page"]) {
        const m = text.match(new RegExp(`^${key}: (.+)$`, "m"));
        if (m) meta[key] = m[1].trim();
      }
      meta.classifiers = [...text.matchAll(/^Classifier: License :: (.+)$/gm)].map((m) => m[1].trim());
      meta.urls = [...text.matchAll(/^Project-URL: (.+)$/gm)].map((m) => m[1].trim());
    } else if (name.includes(".dist-info/") && /^(LICEN[CS]E|COPYING|NOTICE)/i.test(base)) {
      licenses.push([name, read().toString("utf8")]);
    }
  }
  licenses.sort(([a], [b]) => (a < b ? -1 : 1));
  const license = meta["License-Expression"] || (meta.License && meta.License.length < 80 ? meta.License : null)
    || meta.classifiers.join("; ") || "(paket meta verisinde yok)";
  return { name: meta.Name, version: meta.Version, file: relative(DIST, path).split(sep).join("/"), license,
    home: meta["Home-page"] || meta.urls.find((u) => /source|repository|home/i.test(u))?.replace(/^[^,]+,\s*/, "") || null,
    licenses };
}

const RULE = "=".repeat(78);
const section = (title, lines, ...texts) => [RULE, title, RULE, "", ...lines, "", ...texts.flatMap((t) => [t.trimEnd(), ""])].join("\n");

async function writeNotices() {
  const text = {};
  for (const [key, entry] of Object.entries(LICENSE_TEXTS)) text[key] = (await download(entry.url, entry.sha256, entry.name)).toString("utf8");
  const pkg = (name) => JSON.parse(readFileSync(join(MODULES, name, "package.json"), "utf8"));
  const stockfish = pkg("stockfish");
  const pyodide = pkg("pyodide");
  const python = JSON.parse(readFileSync(join(DIST, "py", "pyodide-lock.json"), "utf8")).info.python;
  const gpl3 = readFileSync(join(MODULES, "stockfish", "Copying.txt"), "utf8");
  const chessLicense = untarFile(gunzipSync(await download(CHESS.url, CHESS.sha256)), `${CHESS.prefix.split("/")[0]}/LICENSE.txt`);
  const engineHeader = readFileSync(join(DIST, "engine", ENGINE_FILES[0]), "utf8").match(/^\/\*![\s\S]*?\*\//)?.[0] || "";
  const wheels = readdirSync(join(DIST, "py")).filter((n) => n.endsWith(".whl")).sort().map((n) => wheelNotice(join(DIST, "py", n)));
  const read = (path) => readFileSync(join(ROOT, path), "utf8");

  const components = [
    ["Stockfish 19 / stockfish.js " + stockfish.version, "engine/*", "GPL-3.0", "https://github.com/nmrugg/stockfish.js, https://github.com/official-stockfish/Stockfish"],
    ["python-chess 1.11.2", "py/app.tar.gz (chess/)", "GPL-3.0-or-later", "https://github.com/niklasf/python-chess"],
    ["Pyodide " + pyodide.version, "py/pyodide.mjs, py/pyodide.asm.mjs, py/pyodide.asm.wasm, py/python_stdlib.zip, py/pyodide-lock.json", "MPL-2.0", "https://github.com/pyodide/pyodide/tree/" + pyodide.version],
    ["CPython " + python + " (Pyodide içinde)", "py/pyodide.asm.wasm, py/python_stdlib.zip", "PSF-2.0 ve içerdiği yazılımların lisansları", "https://github.com/python/cpython/tree/v" + python],
    ["Pyodide derlemesindeki C kütüphaneleri: bzip2 1.0.6, liblzma (XZ Utils 5.2.2), SQLite 3.39.0", "py/pyodide.asm.wasm", "bzip2 lisansı; kamu malı (liblzma, SQLite)", "https://sourceware.org/bzip2/, https://tukaani.org/xz/, https://sqlite.org/"],
    ["Emscripten 5.0.3 çalışma zamanı (musl libc, libc++)", "py/pyodide.asm.*, engine/*", "MIT / University of Illinois NCSA; musl: MIT; libc++: Apache-2.0 WITH LLVM-exception", "https://github.com/emscripten-core/emscripten/tree/5.0.3"],
    ...wheels.map((w) => [`${w.name} ${w.version}`, w.file, w.license, w.home || "https://pypi.org/project/" + w.name]),
    ["cburnett taş seti (Colin M.L. Burnett)", "static/pieces/*.svg", "GPL-2.0-or-later (burada GPL-3.0 seçeneğiyle)", "https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces, https://github.com/lichess-org/lila/blob/master/COPYING.md"],
    ["IBM Plex", "static/fonts/*.woff2", "OFL-1.1", "https://github.com/IBM/plex"],
    ["MITRE ATT&CK® Enterprise v20.1", "py/app.tar.gz (data/adversaries/)", "MITRE ATT&CK lisansı", "https://github.com/mitre-attack/attack-stix-data"],
    ["Natural Earth", "static/data/world.json", "Kamu malı", "https://www.naturalearthdata.com/"],
    ["lichess-org/chess-openings", "py/app.tar.gz (data/openings/)", "CC0-1.0", "https://github.com/lichess-org/chess-openings"],
  ];
  const index = components.map(([name, files, license, source], i) =>
    `${String(i + 1).padStart(2)}. ${name}\n    Dosyalar: ${files}\n    Lisans:   ${license}\n    Kaynak:   ${source}`);

  const out = [
    "Durum Odası: üçüncü taraf bileşenler ve lisansları / Third-party notices",
    RULE,
    "",
    "Bu dosya, sitede (dist/) dağıtılan ve uygulamanın kendi kodu olmayan her bileşeni,",
    "lisansını ve kaynak adresini listeler. Lisans metinleri aynen, resmi kaynaklarından",
    "alınmıştır; çevrilmemiş ve kısaltılmamıştır.",
    `Uygulamanın kaynak deposu: ${REPOSITORY}`,
    "",
    "This file lists every third-party component distributed with this site, its licence",
    "and where its source is. Licence texts are reproduced verbatim from their official sources.",
    "",
    ...index,
    "",
    section("1. Stockfish / stockfish.js: GNU General Public License v3", [
      "Engine files: engine/stockfish-19-lite-single.js, engine/stockfish-19-lite-single.wasm",
      "Corresponding Source: see engine/SOURCE.txt (stockfish.js v" + stockfish.version + ", Stockfish sf_19).",
      "File header of the shipped engine:", "", engineHeader,
      "", "Licence text (node_modules/stockfish/Copying.txt):"], gpl3),
    section("2. python-chess 1.11.2: GNU General Public License v3 or later", [
      "Author: Niklas Fiekas. Shipped as Python source inside py/app.tar.gz (chess/), with its",
      "licence file chess/LICENSE.txt. From the package README: \"python-chess is licensed under",
      "the GPL 3 (or any later version at your option). Check out LICENSE.txt for the full text.\"",
      "Source: https://github.com/niklasf/python-chess (sdist chess-1.11.2.tar.gz on PyPI).",
      "", "Licence text (chess-1.11.2/LICENSE.txt):"], chessLicense),
    section("3. cburnett chess pieces: Colin M.L. Burnett", [
      "Files: static/pieces/*.svg. Author: Colin M.L. Burnett (Wikipedia/Wikimedia user \"Cburnett\").",
      "The original works on Wikimedia Commons are published by the author under several licences",
      "(GFDL 1.2 or later, CC BY-SA 3.0 Unported, BSD, GNU GPL version 2 or any later version):",
      "\"You may select the license of your choice.\" lichess-org/lila, where this SVG set is taken",
      "from, lists it as GPLv2+. This site uses the pieces under the GNU GPL, version 2 or any later",
      "version, and distributes them under version 3 (full text in section 1).",
      "Sources: https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces",
      "         https://github.com/lichess-org/lila/blob/master/COPYING.md"]),
    section("4. Pyodide " + pyodide.version + ": Mozilla Public License 2.0", [
      "Files: py/pyodide.mjs, py/pyodide.asm.mjs, py/pyodide.asm.wasm, py/python_stdlib.zip, py/pyodide-lock.json",
      "(copied unmodified from the npm package \"pyodide\" " + pyodide.version + "). Source Code Form:",
      "https://github.com/pyodide/pyodide/tree/" + pyodide.version,
      "", "Licence text (https://www.mozilla.org/media/MPL/2.0/index.txt):"], text.mpl),
    section("5. CPython " + python + ": Python Software Foundation License and incorporated software", [
      "Pyodide's interpreter (py/pyodide.asm.wasm) and standard library (py/python_stdlib.zip) are",
      "CPython " + python + ". Source: https://github.com/python/cpython/tree/v" + python,
      "", "LICENSE (https://raw.githubusercontent.com/python/cpython/v3.14.2/LICENSE):"], text.cpython,
      "Licenses and acknowledgements for software incorporated in CPython\n(Doc/license.rst, https://raw.githubusercontent.com/python/cpython/v3.14.2/Doc/license.rst):",
      text.cpythonIncorporated),
    section("6. C libraries compiled into py/pyodide.asm.wasm (not covered above)", [
      "bzip2/libbzip2 1.0.6 (version string found in the binary). Licence (sourceware.org, tag bzip2-1.0.6):"],
      text.bzip2,
      "liblzma from XZ Utils 5.2.2 (version string found in the binary). XZ Utils COPYING (tag v5.2.2):",
      text.xz,
      "SQLite 3.39.0 (2022-06-25, version found in the binary): SQLite is in the public domain;\nsee https://sqlite.org/copyright.html. No licence text is required."),
    section("7. Emscripten 5.0.3 runtime (in py/pyodide.asm.* and engine/*)", [
      "Pyodide's platform is emscripten_5_0_3 (py/pyodide-lock.json). The compiled programs contain",
      "Emscripten runtime code, the musl C library and LLVM libc++ as shipped with Emscripten.",
      "Source: https://github.com/emscripten-core/emscripten/tree/5.0.3",
      "", "Emscripten LICENSE:"], text.emscripten, "musl libc COPYRIGHT (system/lib/libc/musl/COPYRIGHT):", text.musl,
      "LLVM libc++ LICENSE.TXT (system/lib/libcxx/LICENSE.TXT):", text.libcxx),
    section("8. Python packages (py/*.whl)", [
      "Each wheel is distributed unmodified and also contains its own licence file(s); they are",
      "reproduced here verbatim."],
      ...wheels.flatMap((w) => [`---- ${w.name} ${w.version} (${w.file}) · ${w.license}${w.home ? " · " + w.home : ""}`,
        ...w.licenses.map(([name, body]) => `[${name}]\n\n${body}`)])),
    section("9. IBM Plex fonts: SIL Open Font License 1.1", ["Files: static/fonts/*.woff2. Licence (static/fonts/OFL.txt):"], read("web/static/fonts/OFL.txt")),
    section("10. MITRE ATT&CK®", ["Data: py/app.tar.gz (data/adversaries/), derived from MITRE ATT&CK Enterprise v20.1.",
      "Licence and copyright (data/adversaries/LICENSE-MITRE-ATTACK.txt):"], read("data/adversaries/LICENSE-MITRE-ATTACK.txt")),
    section("11. Natural Earth", ["File: static/data/world.json, built by tools/build-world-map.py from Natural Earth",
      "\"Admin 0 - Countries\". Natural Earth data is in the public domain",
      "(https://www.naturalearthdata.com/about/terms-of-use/). Made with Natural Earth."]),
    section("12. Opening book: lichess-org/chess-openings (CC0 1.0)", ["Data: py/app.tar.gz (data/openings/*.tsv).",
      "Source: https://github.com/lichess-org/chess-openings", "", "CC0 1.0 Universal legal code:"], text.cc0),
  ].join("\n");
  writeFileSync(join(DIST, "THIRD-PARTY-NOTICES.txt"), out);
  return components.length;
}

function untarFile(buffer, wanted) {
  for (const [name, data] of untar(buffer)) if (name === wanted) return data.toString("utf8");
  throw new Error(`${wanted} arsivde yok`);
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
const notices = await writeNotices();
const version = writeServiceWorker();
writeFileSync(join(DIST, "_headers"), headers(scriptHashes));
writeFileSync(join(DIST, ".assetsignore"), "*.map\n");
checkSizes();
const files = walk(DIST);
const total = files.reduce((sum, path) => sum + statSync(path).size, 0);
console.log(`ucuncu taraf bildirimleri: ${notices} bilesen`);
console.log(`dist hazir: ${files.length} dosya, ${(total / 1048576).toFixed(1)} MiB, surum ${version}`);

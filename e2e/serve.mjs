// dist/'i Cloudflare ile ayni basliklarla (dist/_headers) sunan kucuk statik sunucu.
// Kullanim: node e2e/serve.mjs [port] [--snapshot]   (varsayilan 8797)
// --snapshot: dist/ once e2e-output/dist-snapshot'a kopyalanir ve oradan sunulur; calisma sirasinda
// baska biri `npm run build` yaparsa testler etkilenmez.
// Testler ayrica serve({ port, swTag, root }) ile ayri bir kopya acabilir: swTag verilirse sw.js
// icindeki surum etiketi degistirilir (yeni surum bildirimini denemek icin).

import { createServer } from "node:http";
import { cpSync, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
export const SNAPSHOT = join(dirname(fileURLToPath(import.meta.url)), "..", process.env.E2E_OUT || "e2e-output", "dist-snapshot");

/** Calisma basinda kullanilacak kok: anlik kopya varsa o, yoksa dist/. */
export const servedRoot = () => (existsSync(join(SNAPSHOT, "index.html")) ? SNAPSHOT : DIST);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
  ".whl": "application/zip",
  ".gz": "application/gzip",
  ".txt": "text/plain; charset=utf-8",
};

/** _headers dosyasini [{pattern, headers}] listesine cevirir (yalniz "/*" ve "/yol/*" kaliplari). */
function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: line.trim(), headers: {} };
      rules.push(current);
    } else if (current) {
      const at = line.indexOf(":");
      current.headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return rules;
}

const matches = (pattern, path) => (pattern.endsWith("*") ? path.startsWith(pattern.slice(0, -1)) : path === pattern);

export function serve({ port = 8797, host = "127.0.0.1", swTag = null, root = DIST } = {}) {
  if (!existsSync(join(root, "index.html"))) throw new Error(`${root} yok: once \`npm run build\`.`);
  const rules = parseHeaders(readFileSync(join(root, "_headers"), "utf8"));
  const state = { swTag };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    let path = decodeURIComponent(url.pathname);
    if (path === "/") path = "/index.html";
    const file = normalize(join(root, path));
    if (!file.startsWith(root + sep) || !existsSync(file) || statSync(file).isDirectory() || path === "/_headers") {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("bulunamadi");
      return;
    }
    const headers = { "Content-Type": TYPES[extname(file)] || "application/octet-stream" };
    for (const rule of rules) if (matches(rule.pattern, path === "/index.html" ? "/" : path)) Object.assign(headers, rule.headers);
    let body = readFileSync(file);
    if (path === "/sw.js" && state.swTag) {
      body = Buffer.from(body.toString("utf8").replace(/(const\s+VERSION\s*=\s*")([^"]*)"/, `$1$2-${state.swTag}"`)
        + `\n// e2e ${state.swTag}\n`);
    }
    headers["Content-Length"] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve({
    url: `http://${host}:${server.address().port}`,
    setSwTag: (tag) => { state.swTag = tag; },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let root = DIST;
  if (process.argv.includes("--snapshot")) {
    rmSync(SNAPSHOT, { recursive: true, force: true });
    cpSync(DIST, SNAPSHOT, { recursive: true });
    root = SNAPSHOT;
  }
  const { url } = await serve({ port: Number(process.argv.find((a) => /^\d+$/.test(a)) || 8797), root });
  console.log(`${root} sunuluyor: ${url}`);
}

const VERSION = "__VERSION__";
const FILES = __FILES__;
const CACHE = `satranc-${VERSION}`;
const INDEX = "/__surum.json";
const ISOLATION = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

async function previousCache() {
  for (const name of await caches.keys()) {
    if (!name.startsWith("satranc-") || name === CACHE) continue;
    const cache = await caches.open(name);
    const index = await cache.match(INDEX);
    if (index) return { cache, hashes: await index.json() };
  }
  return null;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const previous = await previousCache();
    await Promise.all(FILES.map(async ([path, hash]) => {
      if (previous?.hashes[path] === hash) {
        const old = await previous.cache.match(path);
        if (old) return cache.put(path, old);
      }
      const response = await fetch(new Request(path, { cache: "no-cache" }));
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      await cache.put(path, response);
    }));
    await cache.put(INDEX, new Response(JSON.stringify(Object.fromEntries(FILES)), {
      headers: { "Content-Type": "application/json" },
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("satranc-") && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.t === "skip") self.skipWaiting();
});

function isolate(response) {
  if (!response || response.type !== "basic" || response.status !== 200) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(ISOLATION)) if (!headers.has(key)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname === "/sw.js") return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Gezinme de once kendi dosyasini arar (lisans metinleri); yoksa uygulama kabugu acilir.
    const hit = await cache.match(url.pathname) || (request.mode === "navigate" ? await cache.match("/") : null);
    if (hit) return isolate(hit);
    try {
      return isolate(await fetch(request));
    } catch (error) {
      const shell = request.mode === "navigate" ? await cache.match("/") : null;
      if (shell) return isolate(shell);
      throw error;
    }
  })());
});

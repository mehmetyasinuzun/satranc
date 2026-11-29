const VERSION = "d5eb8340c4ec";
const FILES = [["/THIRD-PARTY-NOTICES.txt","760aa1ad8f4307d6"],["/engine/Copying.txt","0b383d5a63da644f"],["/engine/SOURCE.txt","c47792263c3042f2"],["/engine/stockfish-19-lite-single.js","ccb130d7ff294085"],["/engine/stockfish-19-lite-single.wasm","ee4f115bdb2d32ca"],["/favicon.svg","1263349f4a83d220"],["/icons/icon-192.png","9f2706ada5fbafff"],["/icons/icon-512.png","41733765b1241d3f"],["/icons/icon-maskable-512.png","baa76879611cf326"],["/","c761d90485ef57eb"],["/manifest.webmanifest","8b926a7f948108f5"],["/py/annotated_doc-0.0.4-py3-none-any.whl","fe0eb2459fae5e2b"],["/py/annotated_types-0.7.0-py3-none-any.whl","6541523b4b16c195"],["/py/anyio-4.13.0-py3-none-any.whl","ea08c971f29d33d9"],["/py/app-pyc.tar.gz","0d19f638384fc2fd"],["/py/app.tar.gz","197f5c43f5cda3ac"],["/py/certifi-2026.4.22-py3-none-any.whl","c2c0091986db798d"],["/py/fastapi-0.136.1-py3-none-any.whl","365df896a8691060"],["/py/h11-0.16.0-py3-none-any.whl","d920caa25363694b"],["/py/httpcore-1.0.9-py3-none-any.whl","27bc91994ad7e21a"],["/py/httpx-0.28.1-py3-none-any.whl","830cb1ec73bb4c46"],["/py/idna-3.11-py3-none-any.whl","1619419bc899f07c"],["/py/pydantic-2.12.5-py3-none-any.whl","04854875001e07a8"],["/py/pydantic_core-2.41.5-cp314-cp314-pyemscripten_2026_0_wasm32.whl","54703fa42a0d4d57"],["/py/pyodide-lock.json","748223736ca11820"],["/py/pyodide.asm.mjs","f7cdc8ece80678ce"],["/py/pyodide.asm.wasm","cc36e3cab04fdfc9"],["/py/pyodide.mjs","6f1d60f7bf529beb"],["/py/python_stdlib.zip","fa1957e5777068fc"],["/py/sniffio-1.3.1-py3-none-any.whl","1e0f350ca8eac525"],["/py/starlette-1.0.0-py3-none-any.whl","df724767987f398d"],["/py/typing_extensions-4.15.0-py3-none-any.whl","4fec68770a05408e"],["/py/typing_inspection-0.4.2-py3-none-any.whl","deb989630985f7a7"],["/static/css/about.css","6b9aa63a63e08218"],["/static/css/adversaries.css","a45832ed61656801"],["/static/css/ambience.css","8514863419b3e56d"],["/static/css/base.css","d9523d18402b8061"],["/static/css/board.css","23bccbbcd49b973c"],["/static/css/campaign.css","45b8bf7dc5e62629"],["/static/css/fonts.css","b878bf6851edab9d"],["/static/css/forecast.css","4510ae97fc1e231e"],["/static/css/fx.css","20ff796f64c19305"],["/static/css/intent.css","86b623c70f7d2f5f"],["/static/css/matrix.css","35cddf182c643347"],["/static/css/mission.css","453d79090c8d454d"],["/static/css/opening-tree.css","02042b1afcb6807a"],["/static/css/play.css","78e8734a93ec03fa"],["/static/css/room.css","f1bdbdce15dbca40"],["/static/css/story.css","a2aa289f5772aa79"],["/static/css/theatre.css","e1dccae35fe7e252"],["/static/css/tokens.css","13dfa19a60a9b5ae"],["/static/css/touch.css","deee7ba4813318ad"],["/static/css/tour.css","50da88e1418cdb31"],["/static/css/ttp.css","99d11f3e2d079ca4"],["/static/css/views.css","2fcde2901005ad5c"],["/static/data/tutorial/anchors.json","2fcbb4f45bcab965"],["/static/data/tutorial/first-mission.json","114be02b5c884cef"],["/static/data/tutorial/how-to-play.json","a19af3910858b1dc"],["/static/data/world.json","409dfbf8d1b0b579"],["/static/fonts/OFL.txt","7e6b2818edbd8f6a"],["/static/fonts/ibm-plex-mono-latin-400-normal.woff2","3c5a451f9ec27a35"],["/static/fonts/ibm-plex-mono-latin-500-normal.woff2","756026ff72eb76fd"],["/static/fonts/ibm-plex-mono-latin-600-normal.woff2","c4d3deb734a27e6d"],["/static/fonts/ibm-plex-mono-latin-ext-400-normal.woff2","91e8ae155e1cd949"],["/static/fonts/ibm-plex-mono-latin-ext-500-normal.woff2","c8bfbf1336ac25c5"],["/static/fonts/ibm-plex-mono-latin-ext-600-normal.woff2","af115aa5613b8b04"],["/static/fonts/ibm-plex-sans-condensed-latin-500-normal.woff2","bb18d4166211ffb4"],["/static/fonts/ibm-plex-sans-condensed-latin-600-normal.woff2","cdf398f0b57b04f7"],["/static/fonts/ibm-plex-sans-condensed-latin-ext-500-normal.woff2","014fe4e5de5fd409"],["/static/fonts/ibm-plex-sans-condensed-latin-ext-600-normal.woff2","9787d8e13c147dbc"],["/static/fonts/ibm-plex-sans-latin-400-normal.woff2","db71f8a28ad85015"],["/static/fonts/ibm-plex-sans-latin-500-normal.woff2","5ef914e59b0047a2"],["/static/fonts/ibm-plex-sans-latin-600-normal.woff2","31535a91ce3f6b8e"],["/static/fonts/ibm-plex-sans-latin-ext-400-normal.woff2","9a4ad5a9fd17ad03"],["/static/fonts/ibm-plex-sans-latin-ext-500-normal.woff2","b45dda4ca1e499e1"],["/static/fonts/ibm-plex-sans-latin-ext-600-normal.woff2","19d8e8252c984a20"],["/static/fonts/ibm-plex-serif-latin-400-italic.woff2","89d4adfe6643b83c"],["/static/fonts/ibm-plex-serif-latin-400-normal.woff2","256774147c18fde1"],["/static/fonts/ibm-plex-serif-latin-500-normal.woff2","2b3820b69d59d427"],["/static/fonts/ibm-plex-serif-latin-ext-400-italic.woff2","1e439fe1d850e1fd"],["/static/fonts/ibm-plex-serif-latin-ext-400-normal.woff2","f2f749514006a1b5"],["/static/fonts/ibm-plex-serif-latin-ext-500-normal.woff2","a0d9677216afda33"],["/static/img/favicon.svg","1263349f4a83d220"],["/static/js/board/board.js","89a167acc2a42286"],["/static/js/board/extras.js","c2794d5aa2433255"],["/static/js/charts/evalgraph.js","57530a75f16274ca"],["/static/js/charts/radar.js","315da1f3ddb2f30b"],["/static/js/core/api.js","76311cc46b0db64f"],["/static/js/core/fold.js","008af0645a4451e7"],["/static/js/core/format.js","c8577b3a943425e6"],["/static/js/core/hotkeys.js","cd5ca9347d933fb6"],["/static/js/core/router.js","0273ff707f481441"],["/static/js/core/store.js","8bdf4638281bc0d0"],["/static/js/core/vault.js","39a5d23218d163dd"],["/static/js/core/vaultPolicy.js","27f5fe852f0751f8"],["/static/js/main.js","8ab5eafa2f07bf7a"],["/static/js/runtime/bridge.js","d954e838f665ec68"],["/static/js/runtime/pwa.js","06ab6f7d9e5778ec"],["/static/js/runtime/pyworker.js","d3e684acbcf7a99d"],["/static/js/runtime/ring.js","ff2c27a7cf100d97"],["/static/js/shell.js","d880792dfa102908"],["/static/js/ui/ambience.js","a92f9a5a019a5733"],["/static/js/ui/dom.js","093ff6992d4663b3"],["/static/js/ui/fx.js","4e4af389597c7a67"],["/static/js/ui/motion.js","7bd640e0c48de4b1"],["/static/js/ui/overlays.js","699076e3517761e6"],["/static/js/ui/sound.js","16863f1391ef35e8"],["/static/js/views/about.js","e02c2a2a288d09a4"],["/static/js/views/adversaries.js","4338722f894bb833"],["/static/js/views/adversaryPicker.js","d80f88d21e2189bc"],["/static/js/views/alarm.js","16d2182ce77b5c46"],["/static/js/views/campaign.js","587f4c95516c8e55"],["/static/js/views/campaignPlay.js","16276d6853c5d3f7"],["/static/js/views/cases.js","d83822b7d860e178"],["/static/js/views/common.js","68bfe4ed9af3bbea"],["/static/js/views/debrief.js","609b6f00a456bd96"],["/static/js/views/dossier.js","df5c0b86f5de0121"],["/static/js/views/explore.js","77bd191396e7b40b"],["/static/js/views/forecast.js","a204d28dde5fa76d"],["/static/js/views/home.js","67867ae5bc014e7e"],["/static/js/views/howto.js","2bf4e5b102a7d403"],["/static/js/views/import.js","0c7d87441bf28649"],["/static/js/views/intel.js","22a1b2ead61ee73b"],["/static/js/views/intent.js","bab009bb22306c07"],["/static/js/views/matrix.js","aa07501ac8f42876"],["/static/js/views/mission.js","b340aa8353c55972"],["/static/js/views/onboarding.js","0fd4db0f685b49a2"],["/static/js/views/openingPicker.js","a99c9fcdd604470e"],["/static/js/views/openingTree.js","eb5a8a5e5a74b5d4"],["/static/js/views/path.js","9e1d2202e40b13ae"],["/static/js/views/planner.js","289a4c9baa83e4f6"],["/static/js/views/play.js","80ac819f54db8ace"],["/static/js/views/playState.js","b90967fca57cda7b"],["/static/js/views/puzzles.js","30b0e019451cde51"],["/static/js/views/repertoire.js","fc8d6ea4c26ec062"],["/static/js/views/review.js","94e8fdfb6e2c690b"],["/static/js/views/settings.js","cb032b96d1f3f9c2"],["/static/js/views/story.js","d9357ae8ecb16953"],["/static/js/views/theatre.js","7cac50c1cd8e46ad"],["/static/js/views/tour.js","125f5440a476e3f0"],["/static/js/views/ttp.js","1955aa047e52c08e"],["/static/pieces/bB.svg","48ff9dba84dae861"],["/static/pieces/bK.svg","2dc3caba39a67a70"],["/static/pieces/bN.svg","72e1565fbc902401"],["/static/pieces/bP.svg","93e11e46deceff07"],["/static/pieces/bQ.svg","2d0162d1fe776ac5"],["/static/pieces/bR.svg","5928b86919ae815f"],["/static/pieces/wB.svg","8bf4f38cc1706867"],["/static/pieces/wK.svg","09837f1f99dae2d0"],["/static/pieces/wN.svg","43d8bed9cd408363"],["/static/pieces/wP.svg","a8bd79f344ea69a5"],["/static/pieces/wQ.svg","9c0a960b360e08ce"],["/static/pieces/wR.svg","05746153e11de3ff"]];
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
  const key = request.mode === "navigate" ? "/" : url.pathname;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(key);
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

// Acilis: tema, profil, kabuk, yonlendirici.

import { api } from "./core/api.js";
import { loadSettings, store } from "./core/store.js";
import { startRouter, navigate, parseHash, remount } from "./core/router.js";
import { hotkeys } from "./core/hotkeys.js";
import { buildShell, refreshStrip, openPalette, openShortcuts, applyTheme, cycleTheme } from "./shell.js";
import { toggleMute, applyVolume } from "./ui/sound.js";
import { toast } from "./ui/overlays.js";
import { h } from "./ui/dom.js";
import { browserRuntime } from "./runtime/bridge.js";

async function boot() {
  applyTheme();
  paintGrain();
  if (browserRuntime) {
    buildShell();
    import("./runtime/pwa.js").then(({ registerServiceWorker }) => registerServiceWorker());
  }
  let meta;
  let state;
  try {
    [meta, state] = await Promise.all([api.get("/api/meta"), api.get("/api/state")]);
  } catch (error) {
    if (browserRuntime) {
      document.getElementById("main").replaceChildren(h("div.view", null, h("div.empty", null,
        h("p.prose", null, "Analiz çekirdeği başlatılamadı."), h("p.small.faint", null, error.message))));
      return;
    }
    document.getElementById("main").innerHTML =
      `<div class="view"><div class="empty"><p class="prose">Sunucuya ulaşılamadı.</p>
       <p class="small faint">Sunucuyu başlat: <span class="mono">./run.sh</span></p></div></div>`;
    return;
  }
  store.set("meta", meta);
  await selectProfile(state);
  buildShell();
  installGlobalKeys();
  installDropAndPaste();
  if (store.get("state").needs_onboarding && !parseHash().slug) {
    const { openOnboarding } = await import("./views/onboarding.js");
    openOnboarding();
  }
  startRouter(document.getElementById("main"));
  setInterval(refreshState, 15000);
  store.on("reconnected", () => refreshState());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshState(); });
}

/** Profil secimi: hash'teki @slug > son kullanilan > sunucunun onerisi. */
export async function selectProfile(state, profileId = null) {
  const slug = parseHash().slug;
  let player = null;
  const players = state.players || [];
  if (profileId) player = players.find((p) => p.id === profileId);
  if (!player && slug) player = players.find((p) => p.slug === slug);
  if (!player) {
    const last = Number(localStorage.getItem("satranc.lastProfile"));
    player = players.find((p) => p.id === last);
  }
  if (!player) player = state.player || players[0] || null;
  store.set("profile", player);
  if (player) {
    try { localStorage.setItem("satranc.lastProfile", String(player.id)); } catch { /* */ }
  }
  loadSettings(player?.id);
  applyTheme();
  applyVolume();
  if (player && player.id !== state.player?.id) state = await api.get("/api/state");
  store.set("state", state);
  return player;
}

export async function switchProfile(profileId) {
  const state = await api.get("/api/state");
  const player = await selectProfile(state, profileId);
  refreshStrip();
  const parsed = parseHash();
  navigate(parsed.view, parsed.args, parsed.query, { replace: true });
  await remount();
  toast(`Profil: ${player?.name}`, "info");
}

export async function refreshState() {
  try {
    const state = await api.get("/api/state");
    store.set("state", state);
    refreshStrip();
  } catch { /* baglanti durumu api.js'te izleniyor */ }
}

function installGlobalKeys() {
  const go = (view) => () => navigate(view);
  hotkeys.add("global", "mod+k", () => openPalette(), "Komut paleti");
  hotkeys.add("global", "/", () => openPalette(), "Komut paleti");
  hotkeys.add("global", "?", () => openShortcuts(), "Kısayollar");
  hotkeys.add("global", "g h", go("pano"), "Pano");
  hotkeys.add("global", "g o", go("oyna"), "Oyna");
  hotkeys.add("global", "g p", go("patika"), "Eğitim patikası");
  hotkeys.add("global", "g a", go("analiz"), "Analiz arşivi");
  hotkeys.add("global", "g b", go("bulmaca"), "Bulmaca");
  hotkeys.add("global", "g r", go("repertuar"), "Repertuar");
  hotkeys.add("global", "g k", go("kesif"), "Keşif");
  hotkeys.add("global", "g t", go("aktar"), "Aktar");
  hotkeys.add("global", "g d", go("dosya"), "Analist dosyası");
  hotkeys.add("global", "g i", go("istihbarat"), "İstihbarat raporu");
  hotkeys.add("global", "g s", go("ayarlar"), "Ayarlar");
  hotkeys.add("global", "m", () => toast(toggleMute() ? "Ses kapalı · M" : "Ses açık · M", "info"), "Sesi aç/kapa");
  hotkeys.add("global", "D", () => cycleTheme(), "Temayı değiştir");
}

function installDropAndPaste() {
  let overlay = null;
  window.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "drop-overlay";
      overlay.innerHTML = `<div class="drop-frame reticle"><div class="micro">PGN'i bırak</div>
        <div class="faint small">Toplama'ya aktarılır</div></div>`;
      document.body.appendChild(overlay);
    }
  });
  window.addEventListener("dragleave", (e) => {
    if (e.relatedTarget === null && overlay) { overlay.remove(); overlay = null; }
  });
  window.addEventListener("drop", async (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    overlay?.remove();
    overlay = null;
    const file = e.dataTransfer.files[0];
    const text = await file.text();
    store.set("pendingPgn", { text, name: file.name });
    navigate("aktar");
  });
  window.addEventListener("paste", (e) => {
    const target = e.target;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    const text = e.clipboardData?.getData("text")?.trim() || "";
    if (!text) return;
    if (/^([rnbqkpRNBQKP1-8]+\/){7}[rnbqkpRNBQKP1-8]+ [wb] /.test(text)) {
      toast("FEN algılandı", "info", { action: { label: "Keşifte aç ⏎", run: () => navigate("kesif", [], { fen: text }) } });
    } else if (/\[Event |^1\.\s?[a-hNBRQKO]/.test(text)) {
      toast("PGN algılandı", "info", { action: { label: "Aktar ⏎", run: () => {
        store.set("pendingPgn", { text, name: "yapıştırılan" });
        navigate("aktar");
      } } });
    }
  });
}

function paintGrain() {
  // 128px gren karosu bir kez uretilir; dosya yerine tuval.
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255 * 0.035;
    }
    ctx.putImageData(img, 0, 0);
    document.documentElement.style.setProperty("--grain", `url(${c.toDataURL()})`);
    // muhurler icin murekkep maskesi
    const m = document.createElement("canvas");
    m.width = m.height = 64;
    const mc = m.getContext("2d");
    const mi = mc.createImageData(64, 64);
    for (let i = 0; i < mi.data.length; i += 4) {
      mi.data[i] = mi.data[i + 1] = mi.data[i + 2] = 0;
      mi.data[i + 3] = 255 * (0.82 + Math.random() * 0.18);
    }
    mc.putImageData(mi, 0, 0);
    document.documentElement.style.setProperty("--ink-mask", `url(${m.toDataURL()})`);
  } catch { /* gren yalnizca suslemedir */ }
}

boot();

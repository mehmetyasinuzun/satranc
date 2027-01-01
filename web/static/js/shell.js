// Kabuk: durum seridi, ray, profil degistirici, ses paneli, komut paleti.

import { api } from "./core/api.js";
import { store, setting, saveSetting } from "./core/store.js";
import { navigate, href } from "./core/router.js";
import { hotkeys } from "./core/hotkeys.js";
import { score, highlight, translateQuery } from "./core/fold.js";
import { hueOf, monogram } from "./core/format.js";
import { focus } from "./core/focus.js";
import { h, icon, monoTile, brandMark } from "./ui/dom.js";
import { popover, modal, toast, pushLayer } from "./ui/overlays.js";
import { sound, applyVolume, toggleMute, setAmbient } from "./ui/sound.js";

// [gorunum, ad, simge, "Diğer"deki grup, orada gorunen kisa aciklama]
const NAV = [
  ["pano", "Pano", "pano", "ogren", "Bugün ne yapacağın"], ["ogren", "Öğren", "ogren", "ogren", "Hikâye, araçlar, teknikler"],
  ["vaka", "Vaka", "vaka", "ogren", "Kanıttan suçluyu bul"], ["dusmanlar", "Düşmanlar", "dusman", "ogren", "Gerçek tehdit grupları"],
  ["sefer", "Sefer", "sefer", "oyun", "Hikâyeli görevler"], ["oyna", "Oyna", "oyna", "oyun", "Serbest satranç oyunu"],
  ["patika", "Patika", "patika", "antrenman", "Adım adım satranç dersleri"], ["bulmaca", "Bulmaca", "bulmaca", "antrenman", "Kısa taktik soruları"],
  ["repertuar", "Repertuar", "repertuar", "antrenman", "Açılışlarını ezberle"],
  ["analiz", "Analiz", "analiz", "analiz", "Oynadığın oyunları incele"], ["kesif", "Keşif", "kesif", "analiz", "Tahtada serbestçe dene"],
  ["istihbarat", "İstihbarat", "radar", "analiz", "Rakiplerinin eğilimleri"], ["dosya", "Dosya", "dosya", "analiz", "Güçlü ve zayıf yanların"],
  ["aktar", "Aktar", "aktar", "analiz", "Lichess, chess.com, PGN"],
  ["rehber", "Rehber", "doc", "alt", "Nasıl oynanır?"], ["ayarlar", "Ayarlar", "ayarlar", "alt", "Tema, ses, soru sıklığı"],
];
const GROUPS = { ogren: "Siber istihbarat", oyun: "Oyun", antrenman: "Satranç antrenmanı", analiz: "Satranç analizi", alt: "Yardım" };
// Menude az secenek: kisinin ilgisine gore dort bolum (core/focus.js) ve "Diğer". Genis ekranda ayrica
// Pano ile Ayarlar durur. Kalan bolumler "Diğer"de, gruplu ve aciklamali.
const primary = () => focus().primary;
const WIDE = ["pano", "ayarlar"];
const hiddenNav = () => NAV.filter(([v]) => !document.querySelector(`.rail a[data-view="${v}"]`)?.getClientRects().length);

export function applyTheme() {
  const root = document.documentElement;
  const theme = setting("theme") || "system";
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  const dark = theme === "gece" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  root.dataset.resolvedTheme = dark ? "gece" : "gunduz";
  const board = setting("board") || "kum";
  if (board === "kum") delete root.dataset.board; else root.dataset.board = board;
  root.dataset.motion = setting("motion") || "system";
  root.dataset.contrast = setting("contrast") || "normal";
  root.dataset.density = setting("density") || "comfortable";
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

export function cycleTheme() {
  const order = ["system", "gece", "gunduz"];
  const next = order[(order.indexOf(setting("theme") || "system") + 1) % order.length];
  saveSetting("theme", next);
  applyTheme();
  toast({ system: "Tema: sistem", gece: "Tema: koyu", gunduz: "Tema: açık" }[next], "info");
}

function link(view) {
  const [, label, ic] = NAV.find(([v]) => v === view);
  const kind = primary().includes(view) ? "" : WIDE.includes(view) ? ".rail-wide" : ".rail-x";
  return h(`a${kind}`, { href: href(view), "data-view": view }, icon(ic), h("span", {}, label), h("span.badge.hidden", { "data-badge": view }));
}

export function buildShell() {
  const rail = document.getElementById("rail");
  rail.replaceChildren(
    link("pano"), ...primary().map(link),
    h("button.rail-more", { type: "button", "aria-haspopup": "dialog", "aria-label": "Diğer bölümler",
      onclick: (e) => moreSheet(e.currentTarget) }, h("span.more-ic", {}, icon("layers")), h("span.more-label", {}, "Diğer")),
    h("div.grow"), link("ayarlar"),
    // Gorunmez kayitlar: etkin bolum ve rozetler "Diğer" dugmesine buradan yansir.
    ...NAV.map(([v]) => v).filter((v) => !primary().includes(v) && !WIDE.includes(v)).map(link),
  );
  if (!shellBuilt) rail.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-view]");
    if (!a) return;
    e.preventDefault();
    navigate(a.dataset.view);
  });
  // Isaret bir kez kurulur: serit her yenilendiginde giris animasyonu yeniden oynamasin.
  const mark = brandMark(24);
  mark.classList.add("intro");
  setTimeout(() => mark.classList.remove("intro"), 1300);
  document.getElementById("strip").replaceChildren(
    h("div.strip-brand", {}, h("a.mark", { href: href("pano"), "aria-label": "Durum Odası · Pano", title: "Pano" }, mark),
      h("span.wordmark.wordmark-full", {}, "Durum Odası")),
    h("div.strip-live"));
  refreshStrip();
  if (setting("ambient")) setAmbient(true);
  if (shellBuilt) return;
  shellBuilt = true;
  store.on("net", refreshStrip);
  document.addEventListener("route:active", syncMore);
  document.addEventListener("route:active", loadBalance);
  // Yarim kalan ilk gorev turu sayfa yenilense de kaldigi adimdan surer.
  document.addEventListener("route:active", () => import("./views/tour.js").then((t) => t.resumeTour()), { once: true });
  installToastPlacement();
  // Ekranlar bakiye degisince haber verir (vaka cevabi, sefer satin alma): serit hemen tazelenir.
  document.addEventListener("balance:changed", (e) => {
    if (typeof e.detail !== "number" || e.detail === balance) return;
    balance = e.detail;
    balanceAt = Date.now();
    refreshStrip();
  });
}

let shellBuilt = false;

// ---------------------------------------------------------------- bildirimler ve klavye (#34)
// Yazi alani odaktayken bildirimler alanin ustune binmez: gorunur alanda (klavye acikken
// visualViewport) alanin hangi yaninda daha cok yer varsa oraya gecer; iki yanda da yer yoksa
// gorunmez olur ama ekran okuyucu icin canli bolgede kalir.
const TYPING = "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), textarea, select, [contenteditable=true]";
function placeToasts() {
  const root = document.documentElement;
  const el = document.activeElement;
  if (!el?.matches?.(TYPING) || el.closest(".toasts")) {
    delete root.dataset.toastSide;
    delete root.dataset.typing;
    return;
  }
  const vv = window.visualViewport;
  const top = vv ? vv.offsetTop : 0;
  const height = vv ? vv.height : window.innerHeight;
  // Klavye acik ve alan kisa (yatay telefon): alt gezinme cubugu cekilir, alan gorunur alana getirilir.
  const short = height < 360;
  if (short !== (root.dataset.typing === "1")) {
    if (short) root.dataset.typing = "1"; else delete root.dataset.typing;
  }
  let r = el.getBoundingClientRect();
  if (short && (r.top < top || r.bottom > top + height)) {
    el.scrollIntoView({ block: "center", inline: "nearest" });
    r = el.getBoundingClientRect();
  }
  const above = r.top - top;
  const below = top + height - r.bottom;
  if (Math.max(above, below) < 72) {
    root.dataset.toastSide = "hide";
  } else if (below >= above) {
    root.dataset.toastSide = "below";
    root.style.setProperty("--toast-top", `${Math.round(r.bottom + 8)}px`);
    root.style.setProperty("--toast-max", `${Math.round(below - 16)}px`);
  } else {
    root.dataset.toastSide = "above";
    root.style.setProperty("--toast-bottom", `${Math.round(window.innerHeight - r.top + 8)}px`);
    root.style.setProperty("--toast-max", `${Math.round(above - 16)}px`);
  }
}
function installToastPlacement() {
  const later = () => requestAnimationFrame(placeToasts);
  document.addEventListener("focusin", later);
  document.addEventListener("focusout", () => setTimeout(placeToasts, 0));
  window.addEventListener("resize", later);
  window.visualViewport?.addEventListener("resize", later);
  window.visualViewport?.addEventListener("scroll", later);
}

// Sefer bakiyesi seritte durur: her gezinmede (en sik 4 sn'de bir) hafif uctan tazelenir.
let balance = null;
let balanceAt = 0;
let balanceProfile = null;
async function loadBalance() {
  const profile = store.get("profile");
  if (!profile) return;
  if (profile.id !== balanceProfile) { balanceProfile = profile.id; balance = null; balanceAt = 0; }
  if (Date.now() - balanceAt < 4000) return;
  balanceAt = Date.now();
  try {
    const r = await api.get("/api/campaign/ledger?limit=1");
    if (r.balance !== balance) { balance = r.balance; refreshStrip(); }
  } catch { /* sefer yoksa serit bakiyesiz kalir */ }
}

export function refreshStrip() {
  const strip = document.getElementById("strip");
  const state = store.get("state") || {};
  const profile = store.get("profile");
  const net = store.get("net") || { ok: true };
  const counts = state.counts || {};
  const engine = state.engine || {};
  const jobs = state.jobs || [];
  const networkJob = jobs.find((j) => j.network);
  const busyJob = jobs.find((j) => !j.network);

  // Her sey yolundayken bar bos kalir; yalnizca olagan disi durumda yazili uyari.
  const alerts = [];
  if (net.ok === false) {
    alerts.push(h("span.chip-status.alert", { role: "status" }, h("span.dot.bad"), `Sunucuya ulaşılamıyor · ${net.retryIn} sn`));
  } else if (networkJob) {
    alerts.push(h("button.chip-status.alert", { title: "Dış bağlantı açık", onclick: () => navigate("aktar") },
      h("span.dot.warn"), `İndiriliyor · ${networkJob.source === "chesscom" ? "chess.com" : "lichess.org"}`));
  }
  if (!engine.available && state.engine) {
    alerts.push(h("span.chip-status.alert", { title: engine.error || "", role: "status" },
      h("span.dot.bad"), "Motor çalışmıyor"));
  }

  const items = [...alerts];
  // Analiz isi surerken marka isaretindeki tarama dongude akar.
  document.documentElement.toggleAttribute("data-busy", !!busyJob || engineThinking);
  if (busyJob) {
    items.push(h("button.chip-status", { onclick: () => navigate("aktar"), title: busyJob.message || "" },
      h("span.dot.warn"), h("span.chip-text", {}, busyJob.title), busyJob.total ? h("span.tnum", {}, `${busyJob.current}/${busyJob.total}`) : null));
  }
  items.push(h("span.spacer"));
  if (profile) {
    const due = [["bulmaca", counts.puzzles?.due, "bulmaca"], ["repertuar", counts.drill_due, "kart"]].filter(([, n]) => n);
    if (due.length) items.push(h("span.counts.row", {}, due.map(([view, n, unit]) => h("a", { href: href(view), title: `Bugün tekrarı gelen ${n} ${unit}` }, h("b", {}, n), ` ${unit}`))));
  }
  if (profile && balance !== null) {
    items.push(h("a.strip-balance", { href: href("sefer", ["defter"]), title: "Sefer bakiyesi · puan defteri",
      "aria-label": `Sefer bakiyesi ${balance} puan` }, icon("stamp", "sm"), h("b.mono", {}, String(balance)), h("span.hide-sm", {}, " puan")));
  }
  items.push(
    h("button.search-trigger", { onclick: openPalette, "aria-label": "Ara veya komut" },
      icon("search", "sm"), h("span.label", {}, "Ara veya komut"), h("span.kbd", {}, navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K")),
    h("button.icon-btn", { "aria-label": "Ses", title: "Ses (M)", onclick: (e) => soundPanel(e.currentTarget) },
      icon(setting("muted") ? "mute" : "sound")),
    h("button.icon-btn", { "aria-label": "Tema", title: "Tema (⇧D)", onclick: cycleTheme }, icon("theme")),
  );
  if (profile) {
    items.push(h("button.btn.ghost.sm", { onclick: (e) => profileMenu(e.currentTarget), "aria-label": "Profil değiştir" },
      monoTile(monogram(profile.name), hueOf(profile.name)), h("span.hide-sm", {}, profile.name), profile.is_demo ? h("span.chip.dikkat.hide-sm", {}, "örnek veri") : null, icon("down", "sm")));
  }
  const live = strip.querySelector(".strip-live") || strip;
  // 15 saniyelik tazeleme klavye odagini dusurmesin: ayni adli denetim yeniden odaklanir.
  const focused = live.contains(document.activeElement) ? document.activeElement : null;
  const same = (el) => el.tagName === focused.tagName && (el.getAttribute("aria-label") || el.textContent)
    === (focused.getAttribute("aria-label") || focused.textContent);
  live.replaceChildren(...items);
  if (focused) [...live.querySelectorAll("a, button")].find(same)?.focus({ preventScroll: true });
  document.getElementById("app").classList.toggle("is-demo", !!profile?.is_demo);

  const badge = document.querySelector('[data-badge="bulmaca"]');
  if (badge) {
    const due = counts.puzzles?.due || 0;
    badge.textContent = due > 99 ? "99+" : due;
    badge.classList.toggle("hidden", !due);
  }
  const liveGames = (state.active_games || []).length;
  const playBadge = document.querySelector('[data-badge="oyna"]');
  if (playBadge) { playBadge.textContent = liveGames; playBadge.classList.toggle("hidden", !liveGames); }
  syncMore();
  updateTitle();
}

export function updateTitle(prefix = "") {
  const profile = store.get("profile");
  document.title = `${prefix}${prefix ? " · " : ""}Durum Odası${profile ? ` · ${profile.name}` : ""}`;
}

let engineThinking = false;
/** Motor dusunurken marka isareti tarar (oyna ekrani bildirir). */
export function setEngineThinking(on) {
  engineThinking = !!on;
  document.documentElement.toggleAttribute("data-busy", engineThinking
    || !!(store.get("state")?.jobs || []).find((j) => !j.network));
}

// ---------------------------------------------------------------- dar ekran: diger bolumler

/** "Diger" dugmesi bulunulan ikincil bolumu gosterir; boylece kullanici nerede oldugunu kaybetmez. */
export function syncMore() {
  const btn = document.querySelector(".rail-more");
  if (!btn) return;
  const current = document.querySelector(".rail a.active")?.dataset.view;
  const extra = hiddenNav().find(([v]) => v === current);
  btn.classList.toggle("active", !!extra);
  btn.querySelector(".more-ic").replaceChildren(icon(extra ? extra[2] : "layers"));
  btn.querySelector(".more-label").textContent = extra ? extra[1] : "Diğer";
}

function moreSheet(anchor) {
  popover(anchor, (el, close) => {
    el.classList.add("more-sheet");
    const current = document.querySelector(".rail a.active")?.dataset.view;
    const rest = hiddenNav();
    for (const [group, title] of Object.entries(GROUPS)) {
      const items = rest.filter((n) => n[3] === group);
      if (!items.length) continue;
      el.appendChild(h("section.more-group", {}, h("h2.more-title", {}, title), h("div.more-grid", {}, items.map(([view, label, ic, , text]) =>
        h(`button.more-item${view === current ? ".active" : ""}`, { onclick: () => { close(); navigate(view); } },
          icon(ic), h("span.more-t", {}, h("b", {}, label), h("span", {}, text)))))));
    }
  }, { beside: anchor.getBoundingClientRect().left < 20 && innerWidth > 839 });
}

// ---------------------------------------------------------------- profil menusu

function profileMenu(anchor) {
  const state = store.get("state") || {};
  const current = store.get("profile");
  popover(anchor, (el, close) => {
    el.appendChild(h("div.micro", { style: { padding: "6px 14px" } }, "Oyuncu profilleri"));
    for (const p of state.players || []) {
      el.appendChild(h("button.item", {
        onclick: async () => { close(); const { switchProfile } = await import("./main.js"); switchProfile(p.id); },
      }, monoTile(monogram(p.name), hueOf(p.name)),
      h("div", { style: { flex: 1 } }, h("div", {}, p.name),
        h("div.small.faint", {}, p.is_demo ? "örnek veri" : `${p.games} oyun${p.active_games ? ` · ${p.active_games} devam eden` : ""}`)),
      p.id === current?.id ? icon("check", "sm") : null));
    }
    el.appendChild(h("hr"));
    el.appendChild(h("button.item", { onclick: async () => {
      close();
      const { openOnboarding } = await import("./views/onboarding.js");
      openOnboarding({ additional: true });
    } }, icon("plus", "sm"), "Yeni profil"));
    el.appendChild(h("button.item", { onclick: () => { close(); navigate("ayarlar"); } }, icon("ayarlar", "sm"), "Profili düzenle"));
  });
}

// ---------------------------------------------------------------- ses paneli

function soundPanel(anchor) {
  popover(anchor, (el) => {
    const vol = { ...(setting("volume") || {}) };
    const slider = (key, label) => h("label.field", { style: { padding: "6px 14px" } },
      h("span.micro", {}, label),
      h("input", { type: "range", min: 0, max: 100, value: Math.round((vol[key] ?? 0.6) * 100),
        oninput: (e) => { vol[key] = Number(e.target.value) / 100; saveSetting("volume", vol); applyVolume(); },
        onchange: () => sound.move({ piece: "n", to: "e4" }) }));
    el.append(
      h("div.micro", { style: { padding: "6px 14px" } }, "Ses"),
      slider("master", "Ana ses"), slider("board", "Tahta"), slider("feedback", "Geri bildirim"), slider("ui", "Arayüz"),
      h("label.check", { style: { padding: "6px 14px" } },
        h("input", { type: "checkbox", checked: !!setting("ambient"),
          onchange: (e) => { saveSetting("ambient", e.target.checked); setAmbient(e.target.checked); } }),
        "Oda sesi (çok kısık uğultu)"),
      h("div.row", { style: { padding: "6px 14px" } },
        h("button.btn.sm", { onclick: () => sound.preview() }, "Önizle"),
        h("button.btn.sm", { onclick: () => { toggleMute(); refreshStrip(); } }, setting("muted") ? "Sesi aç" : "Sustur"),
        h("span.small.faint", {}, "M")),
    );
  });
}

// ---------------------------------------------------------------- komut paleti

export function openPalette() {
  if (document.querySelector(".palette")) return;
  const input = h("input", { type: "text", placeholder: "Görünüm, eylem, oyun, açılış veya FEN…", "aria-label": "Komut ara" });
  const results = h("div.results", { role: "listbox" });
  const box = h("div.palette", { role: "dialog", "aria-label": "Komut paleti" }, input, results);
  const overlay = h("div.overlay", {}, box);
  let items = [];
  let active = 0;
  let games = [];
  const close = () => { removeLayer(); overlay.remove(); };
  const removeLayer = pushLayer(close, { blocking: true });
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
  document.body.appendChild(overlay);
  input.focus();

  api.get("/api/games?limit=80").then((data) => { games = data.games || []; render(); }).catch(() => {});

  const base = () => {
    const out = [];
    for (const [view, label] of NAV) out.push({ group: "Git", label, run: () => navigate(view) });
    out.push({ group: "Git", label: "Ayarlar", run: () => navigate("ayarlar") });
    out.push({ group: "Eylem", label: "Yeni oyun: Beyaz · 1700", run: () => navigate("oyna", [], { yeni: "1", renk: "white" }) });
    out.push({ group: "Eylem", label: "Yeni oyun: Siyah · 1700", run: () => navigate("oyna", [], { yeni: "1", renk: "black" }) });
    out.push({ group: "Eylem", label: "Bulmaca çöz", run: () => navigate("bulmaca") });
    out.push({ group: "Eylem", label: "Bulmaca üret (20)", run: () => navigate("bulmaca", [], { uret: "20" }) });
    out.push({ group: "Eylem", label: "Bugünkü durumu kaydet", run: () => navigate("dosya", [], { kaydet: "1" }) });
    out.push({ group: "İstihbarat", label: "TTP kataloğu", run: () => navigate("istihbarat", [], { bolum: "ttps" }) });
    out.push({ group: "İstihbarat", label: "Öncü göstergeler", run: () => navigate("istihbarat", [], { bolum: "indicators" }) });
    out.push({ group: "İstihbarat", label: "Rakip hipotezler (ACH)", run: () => navigate("istihbarat", [], { bolum: "ach" }) });
    out.push({ group: "Eylem", label: "Temayı değiştir", hint: "⇧D", run: cycleTheme });
    out.push({ group: "Eylem", label: "İlk görev turunu başlat", run: () => import("./views/tour.js").then((t) => t.startTour({ restart: true })) });
    out.push({ group: "Görünüm", label: "Nasıl oynanır", run: () => navigate("rehber") });
    out.push({ group: "Eylem", label: "Sesi aç/kapa", hint: "M", run: () => { toggleMute(); refreshStrip(); } });
    out.push({ group: "Eylem", label: "Kısayollar", hint: "?", run: openShortcuts });
    for (const p of store.get("state")?.players || []) {
      if (p.id === store.get("profile")?.id) continue;
      out.push({ group: "Eylem", label: `Profil: ${p.name}'e geç`, run: async () => {
        const { switchProfile } = await import("./main.js"); switchProfile(p.id);
      } });
    }
    return out;
  };

  let searchTimer = null;
  let openings = [];
  const render = () => {
    const q = input.value.trim();
    const pool = base();
    for (const g of games) {
      pool.push({ group: "Harekâtlar", label: `${g.codename} · ${g.white} – ${g.black}`,
        sub: `${g.opening_name || ""} ${g.eco || ""}`, run: () => navigate("analiz", [g.id]) });
    }
    for (const o of openings) {
      pool.push({ group: "Açılışlar", label: `${o.eco} ${o.name}`, sub: o.line,
        run: () => navigate("kesif", [], { hat: o.uci.join(" ") }) });
    }
    if (/^([rnbqkpRNBQKP1-8]+\/){7}[rnbqkpRNBQKP1-8]+ [wb]/.test(q)) {
      pool.unshift({ group: "Pozisyon", label: "Keşifte aç", sub: q, run: () => navigate("kesif", [], { fen: q }) });
    }
    const scored = pool.map((item) => ({ item, s: q ? score(q, `${item.label} ${item.sub || ""}`) : 1 }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    const grouped = new Map();
    for (const { item } of scored) {
      const list = grouped.get(item.group) || [];
      if (list.length < 6) list.push(item);
      grouped.set(item.group, list);
    }
    items = [];
    results.replaceChildren();
    const order = ["Pozisyon", "Git", "Eylem", "Harekâtlar", "Açılışlar"];
    for (const group of order) {
      const list = grouped.get(group);
      if (!list) continue;
      results.appendChild(h("div.group.micro", {}, group));
      for (const item of list) {
        const index = items.length;
        items.push(item);
        results.appendChild(h(`div.item${index === active ? ".active" : ""}`, {
          role: "option", "aria-selected": index === active ? "true" : "false",
          onmousemove: () => { if (active !== index) { active = index; render(); } },
          onclick: () => { close(); item.run(); },
        }, h("span", { html: highlight(q, item.label) }),
        item.sub ? h("span.small.faint", {}, item.sub.slice(0, 60)) : null,
        item.hint ? h("span.kbd", {}, item.hint) : null));
      }
    }
    if (!items.length) results.appendChild(h("div.item.faint", {}, "Sonuç yok"));
  };
  input.addEventListener("input", () => {
    active = 0;
    render();
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (q.length >= 3) {
      searchTimer = setTimeout(async () => {
        try {
          const data = await api.get(`/api/repertoire/search?q=${encodeURIComponent(translateQuery(q))}&limit=6`, { key: "palette" });
          openings = data.results || [];
          render();
        } catch { /* */ }
      }, 140);
    } else openings = [];
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(items.length - 1, active + 1); render(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); render(); }
    else if (e.key === "Enter") { e.preventDefault(); const item = items[active]; if (item) { close(); item.run(); } }
  });
  render();
}

// ---------------------------------------------------------------- kisayollar

const KEY_GLYPH = { arrowleft: "←", arrowright: "→", arrowup: "↑", arrowdown: "↓", enter: "⏎", escape: "Esc",
  space: "Boşluk", home: "Home", end: "End" };

function prettyCombo(combo) {
  return combo.split(" ").map((part) => part.split("+").map((k) => k === "mod" ? "⌘" : KEY_GLYPH[k] || k.toUpperCase()).join("")).join(" ");
}

/** Kisayol sayfasi gercek baglamalardan uretilir: yazili olan her tus calisir. */
export function openShortcuts() {
  const list = hotkeys.list();
  const groups = new Map();
  for (const b of list) {
    const title = b.scope === "global" ? "Genel" : `Bu ekran · ${b.scope}`;
    if (!groups.has(title)) groups.set(title, []);
    if (!groups.get(title).some(([k]) => k === b.combo)) groups.get(title).push([b.combo, b.desc]);
  }
  groups.set("Tahta (fare)", [["Sağ tık sürükle", "Ok çiz (⇧ kırmızı, ⌥ sarı)"], ["Sağ tık", "Kareyi işaretle"],
    ["Sürükle / tıkla-tıkla", "Hamle"], ["Oklar + ⏎", "Klavyeyle hamle"]]);
  modal(h("div", {},
    h("div.view-title", { style: { marginBottom: "16px" } }, "Kısayollar"),
    h("div.grid.cols-2", {}, ...[...groups].map(([title, rows]) => h("div", {},
      h("div.micro", { style: { marginBottom: "8px" } }, title),
      h("table.data", {}, h("tbody", {}, ...rows.map(([k, d]) => h("tr", {},
        h("td", {}, h("span.kbd", {}, k.includes(" ") && !k.startsWith("g ") ? k : prettyCombo(k))), h("td", {}, d))))))))),
  { wide: true, label: "Kısayollar" });
}

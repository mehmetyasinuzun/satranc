// Kabuk: durum seridi, ray, profil degistirici, ses paneli, komut paleti.

import { api } from "./core/api.js";
import { store, setting, saveSetting } from "./core/store.js";
import { navigate, href } from "./core/router.js";
import { hotkeys } from "./core/hotkeys.js";
import { score, highlight, translateQuery } from "./core/fold.js";
import { hueOf, monogram } from "./core/format.js";
import { h, icon, monoTile } from "./ui/dom.js";
import { popover, modal, toast, pushLayer } from "./ui/overlays.js";
import { sound, applyVolume, toggleMute } from "./ui/sound.js";

const NAV = [
  ["pano", "Pano", "pano"], ["oyna", "Oyna", "oyna"], ["patika", "Patika", "patika"], ["analiz", "Analiz", "analiz"],
  ["bulmaca", "Bulmaca", "bulmaca"], ["repertuar", "Repertuar", "repertuar"],
  ["kesif", "Keşif", "kesif"], ["istihbarat", "İstihbarat", "radar"], ["dosya", "Dosya", "dosya"],
  ["aktar", "Aktar", "aktar"],
];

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
  toast({ system: "Tema: sistem", gece: "Tema: Gece Vardiyası", gunduz: "Tema: Gündüz Brifingi" }[next], "info");
}

export function buildShell() {
  const rail = document.getElementById("rail");
  rail.replaceChildren(
    ...NAV.map(([view, label, ic]) => h("a", { href: href(view), "data-view": view, title: label },
      icon(ic), h("span", {}, label), h("span.badge.hidden", { "data-badge": view }))),
    h("div.grow"),
    h("a", { href: href("ayarlar"), "data-view": "ayarlar", title: "Ayarlar" }, icon("ayarlar"), h("span", {}, "Ayarlar")),
  );
  rail.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-view]");
    if (!a) return;
    e.preventDefault();
    navigate(a.dataset.view);
  });
  refreshStrip();
  store.on("net", refreshStrip);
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
    alerts.push(h("span.chip-status.alert", { role: "status" }, h("span.dot.bad"), `SUNUCU YOK · ${net.retryIn} sn`));
  } else if (networkJob) {
    alerts.push(h("button.chip-status.alert", { title: "Dış bağlantı açık", onclick: () => navigate("aktar") },
      h("span.dot.warn"), `DIŞ BAĞLANTI · ${networkJob.source === "chesscom" ? "chess.com" : "lichess.org"}`));
  }
  if (!engine.available && state.engine) {
    alerts.push(h("span.chip-status.alert", { title: engine.error || "", role: "status" },
      h("span.dot.bad"), "MOTOR YOK"));
  }

  const items = [
    h("a.mark", { href: href("pano"), "aria-label": "Pano" }, brandMark()),
    h("span.wordmark.wordmark-full", {}, "Durum Odası"),
    ...alerts,
  ];
  if (busyJob) {
    items.push(h("button.chip-status", { onclick: () => navigate("aktar"), title: busyJob.message || "" },
      h("span.dot.warn"), `◔ ${busyJob.title}${busyJob.total ? ` · ${busyJob.current}/${busyJob.total}` : ""}`));
  }
  items.push(h("span.spacer"));
  if (profile) {
    items.push(h("span.counts.row", {},
      h("a", { href: href("bulmaca") }, h("b", {}, counts.puzzles?.due ?? 0), " bulmaca"),
      h("span.faint", {}, "·"),
      h("a", { href: href("repertuar") }, h("b", {}, counts.drill_due ?? 0), " kart")));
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
      monoTile(monogram(profile.name), hueOf(profile.name)), h("span.hide-sm", {}, profile.name), "▾"));
  }
  strip.replaceChildren(...items);
  if (profile?.is_demo) strip.appendChild(h("div.demo-band", { title: "DEMO VERİSİ" }));
  document.getElementById("app").classList.toggle("is-demo", !!profile?.is_demo);

  const badge = document.querySelector('[data-badge="bulmaca"]');
  if (badge) {
    const due = counts.puzzles?.due || 0;
    badge.textContent = due > 99 ? "99+" : due;
    badge.classList.toggle("hidden", !due);
  }
  const live = (state.active_games || []).length;
  const playBadge = document.querySelector('[data-badge="oyna"]');
  if (playBadge) { playBadge.textContent = live; playBadge.classList.toggle("hidden", !live); }
  updateTitle();
}

export function updateTitle(prefix = "") {
  const profile = store.get("profile");
  document.title = `${prefix}${prefix ? " · " : ""}Durum Odası${profile ? ` · ${profile.name}` : ""}`;
}

function brandMark() {
  // 8x8 hat izgarasi, f7 karesinde retikul: "zayif nokta, gozetim altinda".
  const s = (tag, attrs) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  const root = s("svg", { viewBox: "0 0 24 24", width: 22, height: 22, "aria-hidden": "true" });
  for (let i = 0; i <= 8; i++) {
    root.appendChild(s("line", { x1: 2 + i * 2.5, y1: 2, x2: 2 + i * 2.5, y2: 22, stroke: "var(--line-3)", "stroke-width": 0.5 }));
    root.appendChild(s("line", { x1: 2, y1: 2 + i * 2.5, x2: 22, y2: 2 + i * 2.5, stroke: "var(--line-3)", "stroke-width": 0.5 }));
  }
  root.appendChild(s("rect", { x: 14.5, y: 4.5, width: 2.5, height: 2.5, fill: "var(--hasim)" }));
  root.appendChild(s("path", { d: "M13.2 5.6V3.2h2.4M18.3 3.2v2.4M18.3 8.3h-2.4M13.2 6.2v2.1h2", fill: "none",
    stroke: "var(--dost)", "stroke-width": 0.9 }));
  return root;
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
  const removeLayer = pushLayer(close);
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
    out.push({ group: "Eylem", label: "Anlık görüntü kaydet", run: () => navigate("dosya", [], { kaydet: "1" }) });
    out.push({ group: "İstihbarat", label: "TTP kataloğu", run: () => navigate("istihbarat", [], { bolum: "ttps" }) });
    out.push({ group: "İstihbarat", label: "Öncü göstergeler", run: () => navigate("istihbarat", [], { bolum: "indicators" }) });
    out.push({ group: "İstihbarat", label: "Rakip hipotezler (ACH)", run: () => navigate("istihbarat", [], { bolum: "ach" }) });
    out.push({ group: "Eylem", label: "Temayı değiştir", hint: "⇧D", run: cycleTheme });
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

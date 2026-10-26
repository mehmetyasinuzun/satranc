// Ayarlar: profil, gorunum, tahta, hareket, ses ve veri.

import { h, icon, monoTile } from "../ui/dom.js";
import { api } from "../core/api.js";
import { store, setting, saveSetting } from "../core/store.js";
import { navigate } from "../core/router.js";
import { hueOf, monogram } from "../core/format.js";
import { toast, confirm } from "../ui/overlays.js";
import { sound, applyVolume } from "../ui/sound.js";
import { applyTheme } from "../shell.js";
import { keyScope, sheet } from "./common.js";

let keys = null;

export async function mount(el) {
  keys = keyScope("ayarlar");
  const profile = store.get("profile");
  el.append(h("div.view-head", {}, h("h1.view-title", {}, "Ayarlar"),
    h("span.view-sub", {}, "Ayarlar profile özeldir ve bu tarayıcıda saklanır.")),
  h("div.settings.stagger", {},
    profile ? profileSheet(profile) : null,
    appearanceSheet(),
    boardSheet(),
    playSheet(),
    soundSheet(),
    dataSheet(profile)));
}

export function unmount() { keys?.dispose(); }

function row(label, hint, control) {
  return h("div.setting-row", {}, h("div.lbl", {}, label, hint ? h("span.faint", {}, hint) : null), h("div", {}, control));
}

function seg(key, options, after = null) {
  const wrap = h("div.seg");
  const current = setting(key);
  options.forEach(([value, label]) => wrap.appendChild(h("button", { "aria-pressed": String(current === value), onclick: () => {
    saveSetting(key, value);
    wrap.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === value)));
    sound.tick();
    after?.(value);
  } }, label)));
  return wrap;
}

function toggle(key, label) {
  const input = h("input", { type: "checkbox", checked: setting(key) !== false });
  input.addEventListener("change", () => { saveSetting(key, input.checked); sound.tick(); });
  return h("label.check", {}, input, label);
}

function profileSheet(profile) {
  const name = h("input", { type: "text", value: profile.name, maxlength: 40, "aria-label": "Ad" });
  const rating = h("input", { type: "number", value: profile.rating_estimate || "", min: 400, max: 3000, placeholder: "örn. 1400", "aria-label": "Seviye tahmini" });
  const lichess = h("input", { type: "text", value: profile.lichess_username || "", placeholder: "isteğe bağlı", "aria-label": "Lichess kullanıcı adı" });
  const chesscom = h("input", { type: "text", value: profile.chesscom_username || "", placeholder: "isteğe bağlı", "aria-label": "Chess.com kullanıcı adı" });
  const tile = h("span", {}, monoTile(monogram(profile.name), hueOf(profile.name), true));
  name.addEventListener("input", () => tile.replaceChildren(monoTile(monogram(name.value || "?"), hueOf(name.value), true)));
  const save = h("button.btn.primary", { onclick: async () => {
    try {
      const body = { name: name.value.trim(), lichess_username: lichess.value.trim(), chesscom_username: chesscom.value.trim() };
      if (rating.value) body.rating_estimate = Number(rating.value);
      const res = await api.patch(`/api/profiles/${profile.id}`, body);
      store.set("profile", res.profile);
      const { refreshState } = await import("../main.js");
      await refreshState();
      toast("Profil güncellendi.", "success");
      sound.stamp();
      navigate("ayarlar", [], {}, { replace: true });
    } catch (e) { toast(e.message, "error"); }
  } }, "Kaydet");
  return sheet("Profil", [
    row("Ad", "Kod adların ve monogram bundan türetilir.", h("div.row", { style: { flexWrap: "nowrap" } }, tile, name)),
    row("Seviye tahmini", "Motor gücü önerisi için; oyunların bunu düzeltir.", rating),
    row("Lichess", "Aktar ekranında kullanıcı adı hazır gelir.", lichess),
    row("Chess.com", "Aktar ekranında kullanıcı adı hazır gelir.", chesscom),
    h("div.row", { style: { justifyContent: "flex-end", marginTop: "10px" } }, save)]);
}

function appearanceSheet() {
  return sheet("Görünüm", [
    row("Tema", "Gece Vardiyası koyu, Gündüz Brifingi açık.", seg("theme", [["system", "Sistem"], ["gece", "Gece"], ["gunduz", "Gündüz"]], applyTheme)),
    row("Hareket", "Azaltılmış hareket animasyonları kısaltır.", seg("motion", [["system", "Sistem"], ["reduced", "Azaltılmış"], ["full", "Tam"]], applyTheme)),
    row("Kontrast", "", seg("contrast", [["normal", "Normal"], ["high", "Yüksek"]], applyTheme)),
    row("Notasyon", "Hamle listelerinde taş gösterimi.", seg("notation", [["figurine", "♘f3"], ["turkish", "Af3"], ["english", "Nf3"]])),
    row("Değerlendirme", "Grafik ve çubuk kimin açısından.", seg("evalView", [["self", "Benim açım"], ["white", "Beyaz açısı"]])),
    row("Arayüz denetimi", "Her ekranı 5 genişlik ve 2 temada tarar: taşma, okunurluk, dokunma, ikon, hareket. Tutarlılık göstergesi.",
      h("a.btn.sm", { href: "/static/qa/index.html?oto=1", target: "_blank", rel: "noopener" }, icon("shield", "sm"), "Denetimi aç")),
  ]);
}

const BOARDS = [
  ["kum", "Kum masası", "#CFC3A6", "#8F7B58"],
  ["harita", "Harita", "#DCE1D5", "#8E9C86"],
  ["gece", "Gece", "#9AA6AD", "#6E7C85"],
  ["murekkep", "Mürekkep", "#E9E6DF", "#B5AFA3"],
];

function boardSheet() {
  const sw = h("div.swatches", {}, BOARDS.map(([key, label, l, d]) => h("button.swatch", {
    "aria-pressed": String((setting("board") || "kum") === key), onclick: (e) => {
      saveSetting("board", key);
      applyTheme();
      sw.querySelectorAll(".swatch").forEach((b) => b.setAttribute("aria-pressed", "false"));
      e.currentTarget.setAttribute("aria-pressed", "true");
      sound.tick();
    } }, h("span.sw", {}, h("i", { style: { background: l } }), h("i", { style: { background: d } }),
    h("i", { style: { background: d } }), h("i", { style: { background: l } })), label)));
  return sheet("Tahta", [
    row("Renk", "", sw),
    row("Koordinatlar", "Otomatik: geniş tahtada dışarıda.", seg("coords", [["auto", "Otomatik"], ["inside", "İçeride"], ["outside", "Dışarıda"], ["off", "Kapalı"]])),
    row("Taş hızı", "", seg("moveSpeed", [[0, "Anında"], [0.6, "Hızlı"], [1, "Normal"], [1.4, "Yavaş"]])),
    row("Terfi", "", toggle("autoQueen", "Her zaman vezire terfi et")),
  ]);
}

function playSheet() {
  return sheet("Oyun", [
    row("Ön-hamle", "Motor düşünürken hamleni sıraya al.", toggle("premove", "Ön-hamleye izin ver")),
    row("Otomatik analiz", "Oyun bitince her hamle Stockfish ile incelenir.", toggle("autoAnalyze", "Oyun bitince analiz et")),
    row("Keşif derinliği", "", seg("analysisProfile", [["scan", "Hızlı"], ["standard", "Standart"], ["deep", "Derin"]])),
  ]);
}

function soundSheet() {
  const vol = setting("volume") || {};
  const slider = (key, label) => {
    const value = h("span.mono.small", {}, String(Math.round((vol[key] ?? 0.6) * 100)));
    const input = h("input", { type: "range", min: 0, max: 100, value: Math.round((vol[key] ?? 0.6) * 100), "aria-label": `${label} ses düzeyi` });
    input.addEventListener("input", () => {
      const next = { ...(setting("volume") || {}), [key]: Number(input.value) / 100 };
      saveSetting("volume", next);
      applyVolume();
      value.textContent = input.value;
    });
    input.addEventListener("change", () => { if (key === "board") sound.move({ piece: "n", to: "f3" }); else if (key === "feedback") sound.correct(0); else sound.tick(); });
    return h("div.vol-row", {}, h("span", {}, label), input, value);
  };
  const mute = h("input", { type: "checkbox", checked: !setting("muted") });
  mute.addEventListener("change", () => { saveSetting("muted", !mute.checked); applyVolume(); if (mute.checked) sound.preview(); });
  return sheet("Ses", [
    row("Ses", "M tuşu her yerde açar/kapatır.", h("label.check", {}, mute, "Sesler açık")),
    row("Seviyeler", "", h("div.stack", {}, slider("master", "Genel"), slider("board", "Tahta"), slider("feedback", "Geri bildirim"), slider("ui", "Arayüz"))),
    row("Dinle", "", h("button.btn.sm", { onclick: () => sound.preview() }, icon("sound", "sm"), "Örnek")),
  ]);
}

function dataSheet(profile) {
  return sheet("Veri", [
    row("Gizlilik", "Tüm oyunlar, analizler ve profil bu bilgisayardaki SQLite dosyasında. Dışarıya yalnızca Lichess/Chess.com aktarımı bağlanır.",
      h("span.chip.onay", {}, "YEREL")),
    row("Demo profili", "Örnek oyunlarla kurulan profil; kendi verine karışmaz.", h("button.btn.sm", { onclick: async () => {
      if (!(await confirm("Demo'yu sıfırla", "Demo profili silinip örnek oyunlardan yeniden kurulur.", { ok: "Sıfırla" }))) return;
      try {
        await api.post("/api/profiles/demo/reset");
        toast("Demo profili yeniden kuruluyor (arka planda).", "info");
        const { refreshState } = await import("../main.js");
        refreshState();
      } catch (e) { toast(e.message, "error"); }
    } }, "Yeniden kur")),
    profile && !profile.is_demo ? row("Profili sil", "Bu profilin tüm oyunları, bulmacaları ve repertuarı kalıcı olarak silinir.",
      h("button.btn.sm.danger", { onclick: async () => {
        if (!(await confirm("Profili sil", `${profile.name} profili ve tüm verisi kalıcı olarak silinecek. Geri alınamaz.`, { ok: "Kalıcı olarak sil", danger: true }))) return;
        try {
          await api.del(`/api/profiles/${profile.id}`);
          try { localStorage.removeItem("satranc.lastProfile"); } catch { /* */ }
          location.hash = "#/";
          location.reload();
        } catch (e) { toast(e.message, "error"); }
      } }, icon("trash", "sm"), "Sil")) : null,
  ]);
}

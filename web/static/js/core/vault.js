// Veri koruma: veri tarayicida kalir ama korunur.
// - Kalici depolama ilk biten oyundan sonra, nedeni anlatilarak istenir (sayfa acilisinda degil).
// - Anlamli ilerlemeden sonra (birkac oyun ya da temizlenen bolge) haftada en fazla bir kez sakin bir
//   yedek hatirlatmasi; tek tikla indirilir.
// - Geri yuklemede once onizleme (hangi profiller, kac oyun, sefer durumu), sonra onay; mevcut verinin
//   guvenlik kopyasi IndexedDB'de saklanir, istenirse geri donulur.
// - Gizli pencere / depolama reddi / yer darligi bir kez, sade bir dille soylenir.

import { h, icon } from "../ui/dom.js";
import { api } from "./api.js";
import { store } from "./store.js";
import { dateShort, relTime } from "./format.js";
import { toast, modal } from "../ui/overlays.js";
import { browserRuntime, whenSaved, storageStatus, requestPersistentStorage } from "../runtime/bridge.js";
import { backupName, reminderDue, bytes } from "./vaultPolicy.js";

const KEY = "satranc.vault";
const SAFETY_DB = "satranc-guvenlik";
const SAFETY_STORE = "kopya";

function local() {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; }
}
function saveLocal(patch) {
  const next = { ...local(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* gizli pencerede yazilamayabilir */ }
  return next;
}

const profileName = () => store.get("profile")?.name || "profil";

function saveBlob(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name, hidden: true });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

/** Dugmeyi isin suresince mesgul gosterir, bitince kisa bir onay verir (dugme yerinden oynamaz). */
async function busy(button, work, { doing = "Hazırlanıyor…", done = "İndirildi" } = {}) {
  if (!button) return work();
  const label = button.querySelector(".vault-btn-label") || button;
  const before = label.textContent;
  button.style.minWidth = `${button.offsetWidth}px`;
  button.disabled = true;
  button.classList.add("vault-busy");
  label.textContent = doing;
  try {
    const out = await work();
    button.classList.remove("vault-busy");
    button.classList.add("vault-done");
    label.textContent = done;
    setTimeout(() => { button.classList.remove("vault-done"); label.textContent = before; button.disabled = false; }, 1800);
    return out;
  } catch (e) {
    button.classList.remove("vault-busy");
    label.textContent = before;
    button.disabled = false;
    throw e;
  }
}

// ---------------------------------------------------------------- yedek ve PGN

/** Tum verinin yedegi: "satranc-<profil>-<tarih>.sqlite". Hatirlatma sayaci sifirlanir. */
export async function downloadBackup(button = null) {
  try {
    await busy(button, async () => {
      if (browserRuntime) await whenSaved();
      const { blob } = await api.blob("/api/backup");
      saveBlob(blob, backupName(profileName()));
      saveLocal({ gamesSince: 0, regionCleared: false });
    });
    toast("Yedek indirildi. Dosyayı tarayıcının dışında bir yerde sakla.", "success");
    window.dispatchEvent(new CustomEvent("satranc:backup"));
    return true;
  } catch (e) {
    toast(e.message || "Yedek alınamadı.", "error");
    return false;
  }
}

/** Gecerli profilin tum oyunlari, okunabilir tek bir PGN. */
export const NO_PGN = "Henüz dışa aktarılacak oyun yok.";

export async function downloadPgn(button = null) {
  try {
    await busy(button, async () => {
      const { blob } = await api.blob("/api/backup/pgn");
      // Analiz edilmis oyun yoksa bos dosya indirilmez.
      if (!blob.size) throw Object.assign(new Error(NO_PGN), { empty: true });
      saveBlob(blob, backupName(profileName(), Date.now(), "pgn"));
    });
    return true;
  } catch (e) {
    toast(e.message || "PGN alınamadı.", e.empty ? "info" : "error");
    return false;
  }
}

// ---------------------------------------------------------------- guvenlik kopyasi (IndexedDB)

function safetyStore(mode, run) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SAFETY_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(SAFETY_STORE);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const dbh = req.result;
      const tx = dbh.transaction(SAFETY_STORE, mode);
      const out = run(tx.objectStore(SAFETY_STORE));
      tx.oncomplete = () => { dbh.close(); resolve(out instanceof IDBRequest ? out.result : out); };
      tx.onerror = () => { dbh.close(); reject(tx.error); };
    };
  });
}

export async function loadSafetyCopy() {
  try { return (await safetyStore("readonly", (s) => s.get("son"))) || null; } catch { return null; }
}

async function keepSafetyCopy(summary) {
  const { blob } = await api.blob("/api/backup?safety=1");
  const data = await blob.arrayBuffer();
  await safetyStore("readwrite", (s) => s.put({ data, at: new Date().toISOString(), summary }, "son"));
}

export async function dropSafetyCopy() {
  try { await safetyStore("readwrite", (s) => s.delete("son")); } catch { /* */ }
}

// ---------------------------------------------------------------- geri yukleme

function profileLine(p) {
  const bits = [`${p.games} oyun`, `${p.puzzles} bulmaca`];
  if (p.missions_won) bits.push(`${p.missions_won} görev kazanıldı`);
  if (p.balance) bits.push(`${p.balance} puan`);
  return h("li.vault-prof", {},
    h("span.vault-prof-name", {}, p.name, p.is_demo ? h("span.chip.vault-demo", {}, "demo") : null),
    h("span.vault-prof-meta", {}, bits.join(" · ")),
    p.last_game ? h("span.vault-prof-when", {}, `son oyun ${dateShort(p.last_game)}`) : null);
}

function summaryColumn(title, s, extra) {
  return h("section.vault-col", {},
    h("p.vault-col-head", {}, title),
    h("p.vault-col-big", {}, h("b", {}, String(s.profiles.length)), " profil · ", h("b", {}, String(s.games)), " oyun"),
    extra ? h("p.vault-col-sub", {}, extra) : null,
    h("ul.vault-profs", {}, s.profiles.map(profileLine)));
}

/**
 * Dosyadan geri yukleme: onizleme -> onay -> guvenlik kopyasi -> yukleme -> yeniden acilis.
 * ``fromSafety``: guvenlik kopyasina donus (dosya yerine IndexedDB'deki kopya).
 */
export async function restoreFlow(buffer, { fileName = "", fromSafety = false } = {}) {
  const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(16, buffer.byteLength)));
  if (head !== "SQLite format 3\u0000") { toast("Bu dosya bu uygulamanın yedeği değil.", "error"); return false; }
  let incoming;
  let current;
  try {
    [incoming, current] = await Promise.all([api.upload("/api/backup/preview", buffer.slice(0)), api.get("/api/backup/summary")]);
  } catch (e) {
    toast(e.message || "Yedek okunamadı.", "error");
    return false;
  }
  return new Promise((resolve) => {
    const status = h("p.vault-step", { role: "status", "aria-live": "polite" });
    const cancel = h("button.btn", { type: "button", onclick: () => { close(); resolve(false); } }, "Vazgeç");
    const go = h("button.btn.primary.danger", { type: "button", disabled: !incoming.compatible }, icon("undo", "sm"),
      h("span.vault-btn-label", {}, fromSafety ? "Bu kopyaya dön" : "Yedeği yükle"));
    const body = h("div.vault-restore", {},
      h("p.vault-kicker", {}, fromSafety ? "Geri yükleme öncesine dön" : "Yedekten yükle"),
      h("h2.vault-title", {}, fromSafety ? "Önceki verine dönülecek" : "Bu yedek, şu anki verinin yerine geçecek"),
      h("div.vault-compare", {},
        summaryColumn("Şu anki veri", current, "yerine geçilecek"),
        h("div.vault-arrow", { "aria-hidden": "true" }, icon("next", "sm")),
        summaryColumn(fromSafety ? "Güvenlik kopyası" : "Yedek dosyası", incoming,
          [incoming.saved_at ? `alındığı tarih ${dateShort(incoming.saved_at)}` : null, fileName || null, bytes(incoming.size)]
            .filter(Boolean).join(" · "))),
      incoming.compatible ? null : h("p.vault-warn", {}, "Bu yedek uygulamanın daha yeni bir sürümünden; önce uygulamayı güncelle."),
      h("p.vault-safe", {}, icon("check", "sm"),
        "Yüklemeden önce şu anki verinin bir kopyası bu tarayıcıda saklanır; Ayarlar → Veri'den ona geri dönebilirsin."),
      status,
      h("div.vault-actions", {}, cancel, go));
    const { close } = modal(body, { wide: true, label: "Yedekten yükle", onClose: () => resolve(false) });
    go.addEventListener("click", async () => {
      go.disabled = true;
      cancel.disabled = true;
      body.classList.add("vault-working");
      try {
        status.textContent = "Şu anki verinin güvenlik kopyası alınıyor…";
        await keepSafetyCopy(current);
        status.textContent = "Yedek yükleniyor…";
        const result = await api.upload("/api/backup/restore", buffer);
        if (browserRuntime) await whenSaved();
        status.textContent = `Tamam: ${result.players} profil, ${result.games} oyun. Uygulama yeniden açılıyor…`;
        body.classList.add("vault-ok");
        try { localStorage.removeItem("satranc.lastProfile"); } catch { /* */ }
        setTimeout(() => { location.hash = "#/"; location.reload(); }, 900);
        resolve(true);
      } catch (e) {
        status.textContent = "";
        body.classList.remove("vault-working");
        go.disabled = false;
        cancel.disabled = false;
        toast(e.message || "Yedek yüklenemedi; mevcut veri değişmedi.", "error");
      }
    });
  });
}

// ---------------------------------------------------------------- kalici depolama

/** Kalici depolama ister; sonucu sade bir cumleyle dondurur. */
export async function askPersistence() {
  const granted = await requestPersistentStorage().catch(() => false);
  toast(granted ? "Tamam: tarayıcı bu veriyi yer daralınca bile silmeyecek."
    : "Tarayıcı şimdilik izin vermedi. Ara sıra yedek almak en güvenli yol.", granted ? "success" : "info", { duration: 5200 });
  window.dispatchEvent(new CustomEvent("satranc:storage-status"));
  return granted;
}

function persistPrompt(game = {}) {
  return new Promise((resolve) => {
    const later = h("button.btn", { type: "button", onclick: () => { close(); resolve(false); } }, "Şimdi değil");
    const yes = h("button.btn.primary", { type: "button" }, icon("shield", "sm"), h("span.vault-btn-label", {}, "Verimi koru"));
    const body = h("div.vault-prompt", {},
      h("div.vault-seal", { "aria-hidden": "true" }, icon("shield")),
      h("p.vault-kicker", {}, "Dosyan bu tarayıcıda duruyor"),
      h("h2.vault-title", {}, `${game.campaign ? "İlk sefer görevin" : game.mode === "mission" ? "İlk görevin" : "İlk oyunun"} kayda geçti. Kaybolmasın.`),
      h("p.vault-text", {}, "Oyunların, profilin ve sefer ilerlemen yalnızca bu tarayıcıda saklanıyor; hesap yok, sunucu yok. "
        + "Tarayıcıdan bu veriyi “kalıcı” tutmasını isteyelim: yer daralınca bile silmez."),
      h("div.vault-actions", {}, later, yes));
    let answered = null;
    const { close } = modal(body, { label: "Veriyi koru", onClose: () => { openPrompt = null; resolve(answered ?? false); } });
    // Baska bir oyuna gecilirse istem kapanir ve sonraki oyun sonunda yeniden sorulur (#27).
    openPrompt = () => { saveLocal({ persistAsked: null }); close(); };
    yes.addEventListener("click", async () => {
      yes.disabled = true;
      answered = await askPersistence();
      close();
    });
  });
}

// ---------------------------------------------------------------- hatirlatma

async function lastBackup() {
  try { return (await api.get("/api/backup/info")).last_backup || null; } catch { return null; }
}

/** Oyun sonunda yan seritte sakin bir kart: tek tikla yedek. */
function reminderCard(state, last, gamesSince) {
  const later = h("button.btn.ghost.sm", { type: "button" }, "Sonra");
  const save = h("button.btn.primary.sm", { type: "button" }, icon("download", "sm"), h("span.vault-btn-label", {}, "Yedeği indir"));
  const why = state.regionCleared ? "Bir bölgeyi temizledin." : `Son yedekten beri ${gamesSince} oyun oynadın.`;
  const card = h("section.vault-nudge.ps-late", { role: "status" },
    h("div.vault-nudge-mark", { "aria-hidden": "true" }, icon("shield", "sm")),
    h("div.vault-nudge-body", {},
      h("p.vault-nudge-title", {}, "İlerlemeni yedekle"),
      h("p.vault-nudge-text", {}, `${why} ${last ? `Son yedek ${relTime(last)}.` : "Henüz hiç yedek almadın."} `
        + "Dosya bu tarayıcının dışında saklanır."),
      h("div.vault-nudge-actions", {}, save, later)));
  const leave = () => {
    card.classList.add("out");
    setTimeout(() => card.remove(), 260);
  };
  later.addEventListener("click", leave);
  save.addEventListener("click", async () => { if (await downloadBackup(save)) setTimeout(leave, 1400); });
  return card;
}

let gameEndTimer = null;
let openPrompt = null;     // acik kalici depolama istemini kapatir (yeni oyuna gecince)

/**
 * Oyun bitti (play.js). ``rail``: oyun ekraninin yan seridi (kart orada belirir).
 * Sonuc sirasi bitince karar verilir: once kalici depolama (bir kez), sonra gerekiyorsa hatirlatma.
 */
export function onGameEnd(game, { rail = null, delay = 5200 } = {}) {
  if (!game || game.status === "active") return;
  const st = saveLocal({ gamesSince: (local().gamesSince || 0) + 1 });
  clearTimeout(gameEndTimer);
  // Istem biten oyuna baglidir (#27): o oyunun ekrani hala aciksa gosterilir; araya yeni oyun ya da rovans
  // girdiyse (ayni gorunum, yeni oyun) hic gosterilmez.
  const onScreen = () => rail?.isConnected && (!game.live_id || new RegExp(`/oyna/${game.live_id}(?:$|[?/])`).test(location.hash));
  gameEndTimer = setTimeout(async () => {
    gameEndTimer = null;
    if (!onScreen()) return;
    if (browserRuntime && !st.persistAsked) {
      const { supported, persisted } = await storageStatus();
      if (supported && !persisted) {
        if (!onScreen()) return;
        saveLocal({ persistAsked: new Date().toISOString() });
        await persistPrompt(game);
        return;
      }
    }
    const now = local();
    const last = await lastBackup();
    if (!reminderDue({ ...now, lastBackup: last })) return;
    if (!onScreen() || rail.querySelector(".vault-nudge")) return;
    saveLocal({ lastReminder: new Date().toISOString(), regionCleared: false });
    rail.append(reminderCard(now, last, now.gamesSince || 0));
  }, delay);
}

/** Yeni bir oyun ekrani acildi (play.js): bekleyen oyun sonu istemi iptal edilir (#27). */
export function forgetGameEnd() {
  clearTimeout(gameEndTimer);
  gameEndTimer = null;
  openPrompt?.();
}

/** Sefer sonucu (campaignPlay.js): yeni bolge acildiysa bir bolge temizlenmistir. */
export function onCampaignResult(result) {
  if ((result?.unlocked || []).some((u) => u.type === "region")) saveLocal({ regionCleared: true });
}

// ---------------------------------------------------------------- depolama uyarisi

const RISK_TEXT = {
  refused: ["Tarayıcı bu siteye kayıt izni vermiyor",
    "Oyunların ve ilerlemen bu pencere kapanınca kaybolur. Tarayıcının site verisi ayarlarını kontrol et ya da düzenli yedek al."],
  ephemeral: ["Bu pencere gizli ya da özel görünüyor",
    "Gizli pencerede tarayıcı veriyi pencere kapanınca siler. Kalıcı bir dosya için normal bir pencerede aç ya da yedek al."],
  full: ["Tarayıcı veriyi kaydedemedi",
    "Disk ya da tarayıcının ayırdığı alan dolmuş olabilir. Son ilerlemeni kaybetmemek için şimdi yedek al."],
};

/** Bir kez gosterilen sade uyari (alt kenarda, kapatilabilir). */
export function warnStorage(detail = {}) {
  const risk = detail.risk || (detail.saveFailed ? "full" : null);
  if (!risk || document.querySelector(".vault-notice")) return;
  const flag = `warned_${risk}`;
  try { if (sessionStorage.getItem(`${KEY}.${flag}`)) return; sessionStorage.setItem(`${KEY}.${flag}`, "1"); } catch { /* */ }
  const [title, text] = RISK_TEXT[risk];
  const ok = h("button.btn.ghost.sm", { type: "button" }, "Anladım");
  const save = h("button.btn.primary.sm", { type: "button" }, icon("download", "sm"), h("span.vault-btn-label", {}, "Yedeği indir"));
  const note = h("aside.vault-notice", { role: "alert", "data-risk": risk },
    h("div.vault-notice-mark", { "aria-hidden": "true" }, icon("bolt", "sm")),
    h("div.vault-notice-body", {}, h("p.vault-notice-title", {}, title), h("p.vault-notice-text", {}, text)),
    h("div.vault-notice-actions", {}, save, ok));
  const close = () => { note.classList.remove("in"); setTimeout(() => note.remove(), 260); };
  ok.addEventListener("click", close);
  save.addEventListener("click", async () => { if (await downloadBackup(save)) setTimeout(close, 1200); });
  document.body.append(note);
  requestAnimationFrame(() => note.classList.add("in"));
}


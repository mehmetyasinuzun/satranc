// Veri koruma kurallari (DOM'suz; tools/smoke.mjs bunlari dogrudan sinar).

const DAY = 24 * 60 * 60 * 1000;

/** Hatirlatma kurali: bu kadar oyun ya da bir bolge temizlenince, en fazla haftada bir. */
export const REMINDER = { games: 5, quietDays: 7, freshBackupDays: 7 };

const FOLD = { ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", Ö: "o", Ş: "s", Ü: "u" };

/** Dosya adinda kullanilacak profil kisaltmasi: "Ayşe Gül" -> "ayse-gul". */
export function slug(name) {
  const s = String(name || "").replace(/[çğıİöşüÇĞÖŞÜ]/g, (c) => FOLD[c]).toLowerCase()
    .normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s.slice(0, 32) || "profil";
}

function isoDay(now) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "satranc-ayse-2026-11-28.sqlite" / "satranc-ayse-oyunlar-2026-11-28.pgn" */
export function backupName(profileName, now = Date.now(), kind = "sqlite") {
  return kind === "pgn" ? `satranc-${slug(profileName)}-oyunlar-${isoDay(now)}.pgn`
    : `satranc-${slug(profileName)}-${isoDay(now)}.sqlite`;
}

const daysSince = (iso, now) => (iso ? (now - Date.parse(iso)) / DAY : Infinity);

/**
 * Hatirlatma gosterilsin mi? Anlamli ilerleme (oyun sayisi ya da temizlenen bolge) olmali,
 * son yedek taze olmamali ve son hatirlatmanin uzerinden en az bir hafta gecmeli.
 */
export function reminderDue({ gamesSince = 0, regionCleared = false, lastBackup = null, lastReminder = null }, now = Date.now()) {
  if (daysSince(lastReminder, now) < REMINDER.quietDays) return false;
  if (daysSince(lastBackup, now) < REMINDER.freshBackupDays && !regionCleared) return false;
  return gamesSince >= REMINDER.games || regionCleared;
}

/**
 * Depolama gecici mi (gizli pencere ya da tarayicinin reddi)? Kesin isaret yoksa null.
 * ``quota``: navigator.storage.estimate().quota; ``openFailed``: IndexedDB acilamadi.
 */
export function storageRisk({ openFailed = false, saveFailed = false, persisted = false, quota = null }) {
  if (openFailed) return "refused";
  if (saveFailed) return "full";
  if (!persisted && quota !== null && quota > 0 && quota < 400 * 1024 * 1024) return "ephemeral";
  return null;
}

/** 3,2 MB / 1,4 GB */
export function bytes(n) {
  if (!Number.isFinite(n) || n < 0) return "—";
  const units = [["GB", 1024 ** 3], ["MB", 1024 ** 2], ["KB", 1024]];
  for (const [u, size] of units) {
    if (n >= size) return `${(n / size).toFixed(n / size >= 10 ? 0 : 1).replace(".", ",")} ${u}`;
  }
  return `${n} B`;
}

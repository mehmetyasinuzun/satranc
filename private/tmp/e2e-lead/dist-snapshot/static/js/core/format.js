// Bicimlendirme: iki sayi gelenegi bilerek ayri tutulur.
//   degerlendirme  -> satranc gelenegi: "+1.25", "M3", "−0.40" (U+2212)
//   istatistik     -> Turkce: "%71,3", "41,2"

const NF1 = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1, minimumFractionDigits: 0 });
const NF0 = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 });
const RTF = new Intl.RelativeTimeFormat("tr", { numeric: "auto" });

export const MINUS = "−";

export function num(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return digits === 0 ? NF0.format(value) : NF1.format(Number(value.toFixed(digits)));
}

export function pct(value, digits = 0) {
  if (value === null || value === undefined) return "—";
  return `%${digits === 0 ? NF0.format(value) : NF1.format(value)}`;
}

export function signed(value, digits = 1) {
  if (value === null || value === undefined) return "—";
  const text = NF1.format(Math.abs(Number(value.toFixed(digits))));
  return value > 0 ? `+${text}` : value < 0 ? `${MINUS}${text}` : text;
}

const MATE_BASE = 10000;
const MATE_THRESHOLD = MATE_BASE - 1000;

export function evalText(cp) {
  if (cp === null || cp === undefined) return "—";
  if (Math.abs(cp) >= MATE_THRESHOLD) {
    const n = Math.max(1, Math.round((MATE_BASE - Math.abs(cp)) / 10));
    return cp > 0 ? `M${n}` : `${MINUS}M${n}`;
  }
  const v = cp / 100;
  if (Math.abs(v) < 0.005) return "0.00";
  return `${v > 0 ? "+" : MINUS}${Math.abs(v).toFixed(2)}`;
}

/** Lichess kazanma olasiligi egrisi (sunucudakiyle ayni). */
export function cpToWp(cp) {
  const c = Math.max(-1000, Math.min(1000, cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function relTime(iso) {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = (then - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return RTF.format(Math.round(diff), "second");
  if (abs < 3600) return RTF.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return RTF.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return RTF.format(Math.round(diff / 86400), "day");
  if (abs < 86400 * 365) return RTF.format(Math.round(diff / (86400 * 30)), "month");
  return RTF.format(Math.round(diff / (86400 * 365)), "year");
}

export function dateLong(date = new Date()) {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "numeric", month: "long", year: "numeric", weekday: "long",
  }).format(date);
}

export function dateShort(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", year: "numeric" }).format(d);
}

export function clock(ms) {
  if (ms === null || ms === undefined) return "";
  const total = Math.max(0, ms);
  const s = Math.floor(total / 1000);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  if (total < 10000) return `${m}:${String(sec).padStart(2, "0")}.${Math.floor((total % 1000) / 100)}`;
  if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function upperTR(text) {
  return (text || "").toLocaleUpperCase("tr-TR");
}

// ---------------------------------------------------------------- Turkce ekler
// Ek, rakamin okunusuna gore secilir (bir, iki, uc, dort, bes, alti, yedi, sekiz).
const LOC = { 1: "'de", 2: "'de", 3: "'te", 4: "'te", 5: "'te", 6: "'da", 7: "'de", 8: "'de" };
const DAT = { 1: "'e", 2: "'ye", 3: "'e", 4: "'e", 5: "'e", 6: "'ya", 7: "'ye", 8: "'e" };
const ACC = { 1: "'i", 2: "'yi", 3: "'ü", 4: "'ü", 5: "'i", 6: "'yı", 7: "'yi", 8: "'i" };

export const sqDat = (sq) => `${sq}${DAT[sq[1]]}`;
export const sqLoc = (sq) => `${sq}${LOC[sq[1]]}`;
export const sqAcc = (sq) => `${sq}${ACC[sq[1]]}`;

export const PIECE_TR = { p: "piyon", n: "at", b: "fil", r: "kale", q: "vezir", k: "şah" };
const PIECE_ACC = { p: "piyonu", n: "atı", b: "fili", r: "kaleyi", q: "veziri", k: "şahı" };

// ---------------------------------------------------------------- notasyon
const FIGURINE = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘" };
const TR_LETTER = { K: "Ş", Q: "V", R: "K", B: "F", N: "A" };

/** SAN'i ayara gore cevirir: figur, Turkce harf veya Ingilizce. */
export function san(text, mode = "figurine") {
  if (!text) return "";
  if (mode === "english") return text;
  const map = mode === "turkish" ? TR_LETTER : FIGURINE;
  return text.replace(/^[KQRBN]/, (c) => map[c]).replace(/=([QRBN])/, (_, c) => `=${map[c]}`);
}

// Cumle icindeki SAN hamleleri (Qg4, Bxg7+, 2.Nf3): onunde/arkasinda harf olmayan tas hamleleri.
const SAN_IN_TEXT = /(?<![A-Za-zÇĞİÖŞÜçğıöşü])(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[18]=[QRBN])(?:=[QRBN])?[+#]?(?![A-Za-z0-9ÇĞİÖŞÜçğıöşü])/g;

/** Serbest metindeki tum SAN hamlelerini ayardaki gosterime cevirir. */
export function sanInText(text, mode = "figurine") {
  if (!text || mode === "english") return text;
  return String(text).replace(SAN_IN_TEXT, (m) => (/^[a-h]/.test(m) ? m.replace(/=([QRBN])/, (_, c) => `=${(mode === "turkish" ? TR_LETTER : FIGURINE)[c]}`) : san(m, mode)));
}

export function plyLabel(ply) {
  const n = Math.floor((ply + 1) / 2);
  return ply % 2 === 1 ? `${n}.` : `${n}...`;
}

/** SRS araligini insan diliyle anlatir. */
export function interval(days) {
  if (days === null || days === undefined) return "";
  if (days <= 0) return "bu oturumda";
  if (days < 1 / 24) return `${Math.max(1, Math.round(days * 1440))} dakika sonra`;
  if (days < 1) return "bugün içinde";
  if (days < 1.5) return "yarın";
  if (days < 14) return `${Math.round(days)} gün sonra`;
  if (days < 60) return `${Math.round(days / 7)} hafta sonra`;
  return `${Math.round(days / 30)} ay sonra`;
}

/** Analitik guven etiketi (olasilik terimi degil; ICD 203'te iki ayri eksen). */
export function estimative(conf) {
  if (conf === null || conf === undefined) return "veri yok";
  if (conf >= 0.7) return "yüksek güven";
  if (conf >= 0.4) return "orta güven";
  return "düşük güven";
}

export function bandOf(score) {
  if (score === null || score === undefined) return { key: "unknown", label: "veri yok" };
  if (score >= 85) return { key: "strong", label: "güçlü" };
  if (score >= 70) return { key: "solid", label: "iyi" };
  if (score >= 55) return { key: "average", label: "ortalama" };
  if (score >= 40) return { key: "weak", label: "zayıf" };
  return { key: "critical", label: "kritik" };
}

/** FNV-1a ile ad -> renk tonu (her profil esit gorsel agirlikta). */
export function hueOf(name) {
  let h = 0x811c9dc5;
  for (const ch of name || "") {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 360;
}

export function monogram(name) {
  const parts = (name || "?").trim().split(/\s+/);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || "?").slice(0, 2);
  return upperTR(letters);
}

export function piecesLabel(symbol) {
  return PIECE_TR[symbol?.toLowerCase()] || "";
}

export function pieceAcc(symbol) {
  return PIECE_ACC[symbol?.toLowerCase()] || "taşı";
}

// Turkce katlamali bulanik esleme: "kesif" -> "Keşif", "sicilyan" -> "Sicilian".

const MAP = { ı: "i", İ: "i", ş: "s", Ş: "s", ğ: "g", Ğ: "g", ç: "c", Ç: "c", ö: "o", Ö: "o", ü: "u", Ü: "u",
  â: "a", î: "i", û: "u", é: "e", è: "e", á: "a", ñ: "n" };

export function fold(text) {
  return (text || "")
    .replace(/[ıİşŞğĞçÇöÖüÜâîûéèáñ]/g, (c) => MAP[c] || c)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’-]/g, " ");
}

// Turkce adlarin Ingilizce karsiliklari (acilis aramasi icin).
const SYNONYMS = {
  sicilyan: "sicilian", fransiz: "french", italyan: "italian", ispanyol: "ruy lopez",
  vezir: "queen", sah: "king", hint: "indian", savunma: "defense", gambit: "gambit",
  iskandinav: "scandinavian", ingiliz: "english", hollanda: "dutch", slav: "slav",
  karo: "caro", londra: "london", katalan: "catalan", ejderha: "dragon", iskoc: "scotch",
  sicilya: "sicilian", kralice: "queen's", vezirin: "queen's", kral: "king's", sahin: "king's",
  gambiti: "gambit", savunmasi: "defense", acilisi: "opening", acilis: "opening", varyanti: "variation",
  varyasyonu: "variation", saldirisi: "attack", saldiri: "attack", sistemi: "system", hindu: "indian",
  nimzo: "nimzo", grunfeld: "grunfeld", pirc: "pirc", alehin: "alekhine", aljehin: "alekhine",
  modern: "modern", ters: "reversed", rus: "russian", petrov: "petrov", viyana: "vienna", evans: "evans",
  macar: "hungarian", lehce: "polish", hollandali: "dutch", benoni: "benoni", budapeste: "budapest",
  // Arayuz artik Turkce ad gosterdigi icin kullanici Turkce yazar; kitap Ingilizce arar.
  reddi: "declined", kabulu: "accepted", kabul: "accepted", yari: "semi", degisim: "exchange", kapali: "closed",
  acik: "open", klasik: "classical", ilerleme: "advance", fianketto: "fianchetto", kanat: "wing", merkez: "center",
  ana: "main", hat: "line", hatti: "line", oyunu: "game", oyun: "game", piyonu: "pawn", piyon: "pawn", fil: "bishop",
  kale: "rook", ters: "reversed", hizlandirilmis: "accelerated", simetrik: "symmetrical", sakin: "quiet",
  cek: "czech", avusturya: "austrian", isvec: "swedish", leton: "latvian", letonya: "latvian", danimarka: "danish",
  polonya: "polish", alman: "german", yunan: "greek", irlanda: "irish", portekiz: "portuguese", kirpi: "hedgehog",
  zehirli: "poisoned", geciktirilmis: "deferred", dort: "four", karsi: "counter", eski: "old", yeni: "new",
  iki: "two", uc: "three", at: "knight", sah: "king", kirmizi: "red", ejderha: "dragon", ejder: "dragon",
};

export function translateQuery(text) {
  return fold(text).split(/\s+/).map((w) => SYNONYMS[w] || w).join(" ");
}

/** Basit puanlama: tum kelimeler gecmeli; bitisik ve bastan eslesme odullendirilir. */
export function score(query, target) {
  const q = fold(query).trim();
  if (!q) return 1;
  const t = fold(target);
  const words = q.split(/\s+/);
  let total = 0;
  for (const word of words) {
    const index = t.indexOf(word);
    if (index < 0) return 0;
    total += 10 - Math.min(9, index / 4);
    if (index === 0 || t[index - 1] === " ") total += 5;
  }
  if (t.startsWith(q)) total += 20;
  return total;
}

export function highlight(query, target) {
  const q = fold(query).trim().split(/\s+/).filter(Boolean);
  if (!q.length) return escapeHtml(target);
  const t = fold(target);
  const marks = new Array(target.length).fill(false);
  for (const word of q) {
    const index = t.indexOf(word);
    if (index >= 0) for (let i = index; i < index + word.length && i < marks.length; i++) marks[i] = true;
  }
  let out = "";
  let open = false;
  for (let i = 0; i < target.length; i++) {
    if (marks[i] && !open) { out += "<mark>"; open = true; }
    if (!marks[i] && open) { out += "</mark>"; open = false; }
    out += escapeHtml(target[i]);
  }
  return open ? out + "</mark>" : out;
}

export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

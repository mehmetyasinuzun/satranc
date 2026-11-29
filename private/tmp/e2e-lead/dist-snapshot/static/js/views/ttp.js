// TTP karti: bir ATT&CK tekniginin (ya da oyunun satranc tekniginin) yerinde, Turkce aciklamasi.
//
//   ttpChip(technique, opts)  kimlik + ad, kucuk bir dugme. Fareyle uzerine gelince, klavyeyle
//                             odaklaninca ya da dokununca kart acilir: Turkce tek cumle, aciklama,
//                             "Nasil fark edilir", taktikler (Turkce), Ingilizce ad, ATT&CK baglantisi.
//   tacticBadge(tactic)       taktigin Turkce adi (ve ozeti, title olarak).
//   techniqueEntry(tid)       tam kaydi bir kez getirir ve saklar (GET /api/techniques/{tid}).
//
// Gorsel isci dosyalarda, gorev dosyalarinda, degerlendirmede ve vaka masasinda da kullanir:
//   import { ttpChip, tacticBadge } from "./ttp.js";
//   ttpChip({ id: "T1566.001", name: "Spearphishing Attachment" }, { why: "Bu dusmanin notu" })
//   ttpChip({ id: "T-BAG", name: "bağlama", key: "pin" }, { kind: "chess" })
// Tek kart acik kalir; Escape kapatir ve odagi cipe dondurur; dokunmatikte disari dokununca kapanir.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { pushLayer } from "../ui/overlays.js";

const entries = new Map();   // tid -> Promise<kayit>
const tactics = new Map();   // kimlik/kisa ad -> Promise<kayit>

/** Teknigin tam kaydi (bir kez getirilir). Bulunamazsa null. */
export function techniqueEntry(tid) {
  if (!entries.has(tid)) {
    entries.set(tid, api.get(`/api/techniques/${encodeURIComponent(tid)}`).catch(() => null));
  }
  return entries.get(tid);
}

/** Taktigin kaydi: "initial-access" ya da "TA0001". */
export function tacticEntry(id) {
  if (!tactics.has(id)) tactics.set(id, api.get(`/api/tactics/${encodeURIComponent(id)}`).catch(() => null));
  return tactics.get(id);
}

const tacticKey = (t) => (typeof t === "string" ? t : t?.shortname || t?.id || "");
const tacticName = (t) => (typeof t === "string" ? null : t?.name_tr || null);

/** Taktik rozeti: Turkce adi gelene kadar kisa adi yazar, sonra adi ve ozetiyle guncellenir. */
export function tacticBadge(tactic) {
  const key = tacticKey(tactic);
  const name = tacticName(tactic);
  const badge = h("span.ttp-tactic", { "data-tactic": key }, name || key.replace(/-/g, " "));
  if (typeof tactic === "object" && tactic?.summary_tr) badge.title = tactic.summary_tr;
  if (!name && key) {
    tacticEntry(key).then((t) => {
      if (!t) return;
      badge.textContent = t.name_tr || t.name_en || badge.textContent;
      if (t.summary_tr) badge.title = t.summary_tr;
    });
  }
  return badge;
}

// ---------------------------------------------------------------- satranc teknikleri
// Oyunun teknik matrisindeki satirlar ATT&CK degil, satranc teknikleridir (T-MAT, T-BAĞ…).
// Kart ayni dili konusur: ne oldugu ve tahtada nasil fark edildigi.
const CHESS = {
  mate: ["Şahı kaçamayacağı bir saldırıyla oyunu bitirmek.",
    "Şah çekilir ve şahın gidebileceği her kare ya tutulur ya da kendi taşlarıyla kapalıdır; araya taş da girilemez.",
    "Şahın çevresindeki kaçış karelerini say: hepsi tutuluyorsa tek bir şah çekişi oyunu bitirir."],
  mate_threat: ["Bir sonraki hamlede mat edebilecek durumu kurmak.",
    "Doğrudan mat değil, matı zorlayan bir hazırlıktır; karşı taraf her şeyi bırakıp bunu karşılamak zorunda kalır.",
    "Karşı tarafın son hamlesinden sonra 'şimdi şah çekip mat edebilir mi' diye sor."],
  back_rank: ["Arka sırada sıkışmış şaha kale ya da vezirle mat.",
    "Rok yapmış şahın önündeki piyonlar yerinden oynamamışsa şahın kaçacak karesi kalmaz; arka sıraya inen ağır taş mat eder.",
    "Şahın önünde 'nefes deliği' (bir piyonu bir kare ilerletmek) yoksa arka sırayı tutan taşları say."],
  fork: ["Tek taşla aynı anda iki hedefe saldırmak.",
    "En bilinen örneği atın iki ağır taşa birden saldırmasıdır; karşı taraf ancak birini kurtarabilir.",
    "At ya da piyon hamlesinden sonra saldırdığı kareleri say: iki değerli hedef varsa çatal vardır."],
  double_attack: ["Bir hamleyle iki ayrı tehdit yaratmak.",
    "Çatalın genel hâlidir: tehditlerden biri taş, öteki mat ya da başka bir taş olabilir; ikisi birden karşılanamaz.",
    "Hamlenin yarattığı tüm tehditleri listele; birden fazlası tek hamleyle savuşturulamıyorsa çifte saldırıdır."],
  pin: ["Arkasındaki daha değerli taş yüzünden kımıldayamayan taş.",
    "Bağlı taş hareket ederse arkasındaki şah ya da değerli taş açığa çıkar; bu yüzden savunmada işe yaramaz hâle gelir.",
    "Fil, kale ya da vezirin hattında iki taş üst üste diziliyse öndekinin kaçıp kaçamayacağına bak."],
  skewer: ["Bağlamanın tersi: önce değerli taşa saldırıp arkadakini almak.",
    "Önde değerli taş vardır; kaçınca arkasındaki daha az değerli taş alınır.",
    "Uzun menzilli taşın hattında değerli taş öndeyse, kaçtıktan sonra açılan hatta ne kaldığına bak."],
  discovered_attack: ["Bir taş çekilince arkasındaki taşın saldırısını açığa çıkarmak.",
    "Çekilen taş da ayrıca tehdit yaratabilir; karşı taraf iki saldırıyı birden karşılamakta zorlanır.",
    "Kendi uzun menzilli taşının önünde duran taşı oynatınca hangi hattın açıldığına bak."],
  trapped_piece: ["Gidecek güvenli karesi kalmamış taş.",
    "Taş saldırı altındadır ama her kaçış karesi tutulur; sonunda kaybedilir.",
    "Kenardaki ya da düşman kampındaki taşın güvenli karelerini say: sıfırsa kapana kısılmıştır."],
  hanging_piece: ["Hiçbir taşla korunmayan, bedavaya alınabilecek taş.",
    "Korumasız taş taktiklerin ilk hedefidir: çatal ve çifte saldırılar çoğu zaman bunlara yönelir.",
    "Her hamleden önce kendi taşlarını tara: korunmayan ve saldırı altında olan var mı?"],
  promotion: ["Piyonu son sıraya ulaştırıp vezire (ya da başka taşa) çevirmek.",
    "Geçer piyon ilerledikçe değeri artar; son sıraya varınca oyunun dengesini kökten değiştirir.",
    "Önünde düşman piyonu olmayan piyonu ve onu durdurabilecek taşları say."],
  sacrifice: ["Karşılığında hücum, mat ya da konum kazanmak için bilerek taş vermek.",
    "Kaybedilen taş, açılan hatlar, kazanılan tempo ya da açıkta kalan şahla geri alınır; hesap tutmazsa sadece kayıptır.",
    "Taşı verdikten sonra karşılığını somut olarak göster: mat, taşı geri alma ya da kalıcı bir üstünlük."],
  king_attack: ["Şaha taş yığarak saldırıyı sürdürmek.",
    "Tek hamlelik bir taktik değil, şahın çevresinde baskıyı adım adım artıran bir süreçtir.",
    "Şahın çevresindeki karelere bakan saldıran ve savunan taşları say: saldıranlar ağır basıyorsa hücum yürür."],
};

// ---------------------------------------------------------------- kart (tek, paylasilan)

let pop = null;          // { el, chip, close }
let hoverTimer = null;
let leaveTimer = null;
const HOVER_IN = 160;
const HOVER_OUT = 220;
let popSeq = 0;
let refocusing = null;   // Esc sonrasi odak cipe donerken kart yeniden acilmasin

function closePop({ focusChip = false } = {}) {
  if (!pop) return;
  const { el, chip, dropLayer } = pop;
  pop = null;
  dropLayer?.();
  chip.setAttribute("aria-expanded", "false");
  chip.classList.remove("is-open");
  el.classList.remove("in");
  el.classList.add("out");
  setTimeout(() => el.remove(), 160);
  document.removeEventListener("pointerdown", onOutside, true);
  window.removeEventListener("resize", reposition);
  window.removeEventListener("scroll", reposition, true);
  if (focusChip) {
    refocusing = chip;
    chip.focus({ preventScroll: true });
    refocusing = null;
  }
}

function onOutside(e) {
  if (!pop) return;
  if (pop.el.contains(e.target) || pop.chip.contains(e.target)) return;
  closePop();
}

/** Karti cipin altina (sigmazsa ustune) yerlestirir; ekran kenarlarindan en az 8px icerde kalir. */
function reposition() {
  if (!pop) return;
  const { el, chip } = pop;
  if (!chip.isConnected) { closePop(); return; }
  const r = chip.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const margin = 8;
  const width = Math.min(380, vw - margin * 2);
  el.style.width = `${width}px`;
  el.style.maxHeight = "";
  const height = el.offsetHeight;
  const below = vh - r.bottom - margin;
  const above = r.top - margin;
  const placeBelow = below >= Math.min(height, 260) || below >= above;
  const room = (placeBelow ? below : above) - 10;
  if (height > room) el.style.maxHeight = `${Math.max(160, room)}px`;
  const top = placeBelow ? r.bottom + 10 : r.top - 10 - Math.min(height, Math.max(160, room));
  const left = Math.max(margin, Math.min(vw - width - margin, r.left + r.width / 2 - width / 2));
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(Math.max(margin, top))}px`;
  el.dataset.side = placeBelow ? "below" : "above";
  el.style.setProperty("--ttp-arrow", `${Math.round(Math.max(14, Math.min(width - 14, r.left + r.width / 2 - left)))}px`);
}

function section(title, text, cls = "") {
  if (!text) return null;
  return h(`section.ttp-sec${cls}`, {}, h("p.ttp-sec-head", {}, title), h("p.ttp-sec-text", {}, text));
}

/** Kartin icerigi: once eldeki (cip verisi), kayit gelince tamami. */
function fill(body, technique, opts, entry, state) {
  const chess = opts.kind === "chess";
  const id = technique.id || technique.code || "";
  const nameEn = entry?.name_en || (chess ? null : technique.name || technique.name_en);
  const tacticList = entry?.tactics || technique.tactics || [];
  const local = chess ? CHESS[technique.key] : null;
  const summary = local?.[0] || entry?.summary_tr || technique.summary_tr || null;
  const explain = local?.[1] || entry?.explain_tr || null;
  const detect = local?.[2] || entry?.detect_tr || null;
  const url = entry?.url || technique.url || (chess ? null : attackUrl(id));
  const titleId = `ttp-title-${popSeq}`;
  body.replaceChildren(
    h("header.ttp-head", {},
      h("span.ttp-pop-id", {}, id),
      chess ? h("span.ttp-kind", {}, "Satranç tekniği") : h("span.ttp-kind", {}, "ATT&CK tekniği"),
      h("h3.ttp-title", { id: titleId, lang: chess ? "tr" : "en" }, chess ? technique.name || technique.label : (nameEn || id)),
      // Dokunmatikte kart ekranin buyuk kismini kaplayabilir: acik bir kapatma dugmesi.
      h("button.btn.sm.ghost.ttp-close", { type: "button", "aria-label": "Kartı kapat", onclick: () => closePop({ focusChip: true }) }, icon("close", "sm"))),
    tacticList.length ? h("div.ttp-tactics", {}, tacticList.map((t) => tacticBadge(t))) : null,
    summary ? h("p.ttp-summary", {}, summary)
      : state === "loading" ? h("div.ttp-skel", { "aria-hidden": "true" }, h("i"), h("i"), h("i.short"))
        : h("p.ttp-summary.ttp-missing", {}, "Bu tekniğin Türkçe açıklaması henüz yok."),
    opts.why ? section("Bu düşman", opts.why, ".ttp-why") : null,
    section(chess ? "Ne demek" : "Nasıl çalışır", explain),
    section(chess ? "Tahtada nasıl fark edilir" : "Nasıl fark edilir", detect, ".ttp-detect"),
    state === "loading" && !explain ? h("div.ttp-skel", { "aria-hidden": "true" }, h("i"), h("i.short")) : null,
    chess && opts.attack ? h("p.ttp-map", {}, "ATT&CK karşılığı: ", ttpChip(opts.attack, { compact: true })) : null,
    url || entry?.parent ? h("footer.ttp-foot", {},
      entry?.parent ? h("span.ttp-parent", {}, "Üst teknik ", h("b.ttp-mono", {}, entry.parent)) : h("span"),
      url ? h("a.ttp-link", { href: url, target: "_blank", rel: "noopener noreferrer" }, "ATT&CK'te aç", icon("link", "sm")) : null) : null);
  body.closest(".ttp-pop")?.setAttribute("aria-labelledby", titleId);
}

function attackUrl(id) {
  const m = /^T(\d{4})(?:\.(\d{3}))?$/.exec(id || "");
  return m ? `https://attack.mitre.org/techniques/T${m[1]}${m[2] ? `/${m[2]}` : ""}` : null;
}

function openPop(chip, technique, opts, { pinned = false, focus = false } = {}) {
  if (pop?.chip === chip) {
    pop.pinned = pop.pinned || pinned;
    return;
  }
  closePop();
  popSeq += 1;
  const body = h("div.ttp-body");
  const el = h("div.ttp-pop", { role: "dialog", "aria-modal": "false", id: `ttp-pop-${popSeq}`, tabindex: "-1" }, body);
  el.addEventListener("pointerenter", () => clearTimeout(leaveTimer));
  el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !pop?.pinned) scheduleClose(); });
  el.addEventListener("focusout", (e) => {
    if (!pop || el.contains(e.relatedTarget) || chip.contains(e.relatedTarget)) return;
    if (!pop.pinned) closePop();
  });
  pop = { el, chip, pinned };
  chip.setAttribute("aria-expanded", "true");
  chip.setAttribute("aria-controls", el.id);
  chip.classList.add("is-open");
  const chess = opts.kind === "chess";
  fill(body, technique, opts, null, chess ? "done" : "loading");
  document.body.append(el);
  reposition();
  // Baslangic stili hesaplansin, sonra gecis (kare beklemeden: arka plan sekmesinde de acilir).
  void el.offsetWidth;
  el.classList.add("in");
  document.addEventListener("pointerdown", onOutside, true);
  // Esc uygulamanin katman yiginiyla kapatir (en ustteki katman): odak cipe doner.
  pop.dropLayer = pushLayer(() => closePop({ focusChip: true }));
  window.addEventListener("resize", reposition);
  window.addEventListener("scroll", reposition, true);
  if (focus) el.focus({ preventScroll: true });
  const id = technique.id;
  if (!chess && id) {
    techniqueEntry(id).then((entry) => {
      if (pop?.el !== el) return;
      fill(body, technique, opts, entry, entry ? "done" : "failed");
      reposition();
    });
  }
}

function scheduleClose() {
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => { if (pop && !pop.pinned) closePop(); }, HOVER_OUT);
}

/**
 * Teknik cipi. ``technique``: {id, name | name_en, summary_tr?, tactics?, url?} ya da satranc teknigi
 * {id: "T-BAĞ", name: "bağlama", key: "pin"} (opts.kind = "chess").
 * ``opts``: kind ("attack" | "chess"), why (bu dusmana ozgu not), compact (yalniz kimlik), attack (satranc
 * tekniginin ATT&CK karsiligi, varsa).
 */
export function ttpChip(technique, opts = {}) {
  const t = typeof technique === "string" ? { id: technique } : technique || {};
  const chess = opts.kind === "chess";
  const id = t.id || t.code || "";
  const name = chess ? t.name || t.label : t.name || t.name_en || "";
  const chip = h(`button.ttp-chip${chess ? ".ttp-chess" : ""}${opts.compact ? ".ttp-compact" : ""}`, {
    type: "button", "aria-haspopup": "dialog", "aria-expanded": "false",
    "aria-label": `${id}${name ? ` ${name}` : ""}: açıklamayı aç`,
  }, h("span.ttp-id", {}, id), !opts.compact && name ? h("span.ttp-name", { lang: chess ? "tr" : "en" }, name) : null);
  let lastPointer = "mouse";
  chip.addEventListener("pointerdown", (e) => { lastPointer = e.pointerType || "mouse"; });
  chip.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(leaveTimer);
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => openPop(chip, t, opts), HOVER_IN);
  });
  chip.addEventListener("pointerleave", (e) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(hoverTimer);
    if (pop?.chip === chip && !pop.pinned) scheduleClose();
  });
  chip.addEventListener("click", (e) => {
    e.stopPropagation();
    clearTimeout(hoverTimer);
    // Dokunma ve tiklama karti sabitler; acik ve sabitse kapatir.
    if (pop?.chip === chip && pop.pinned) { closePop(); return; }
    openPop(chip, t, opts, { pinned: true, focus: lastPointer !== "mouse" && e.detail === 0 });
    if (pop?.chip === chip) pop.pinned = true;
  });
  chip.addEventListener("focus", () => {
    if (refocusing === chip || !chip.matches(":focus-visible")) return;
    openPop(chip, t, opts);
  });
  chip.addEventListener("blur", (e) => {
    if (pop?.chip !== chip || pop.pinned) return;
    if (pop.el.contains(e.relatedTarget)) return;
    closePop();
  });
  chip.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && pop?.chip === chip) {
      e.preventDefault();
      pop.pinned = true;
      (pop.el.querySelector("a, button") || pop.el).focus();
    }
  });
  return chip;
}

const actors = new Map();

/**
 * Bir dusmanin one cikan teknikleri (bir kez getirilir): Turkce dosyasi varsa imza teknikleri ve
 * notlari, yoksa ATT&CK kaydindaki bilinen ilk teknikler. Her oge {id, name, why?, tactics?}.
 */
export function adversaryTechniques(actorId, { limit = 6 } = {}) {
  if (!actorId) return Promise.resolve([]);
  if (!actors.has(actorId)) {
    actors.set(actorId, api.get(`/api/adversaries/${encodeURIComponent(actorId)}`).then(async (d) => {
      const sig = d?.dossier?.signature_techniques || [];
      if (sig.length) return sig.map((s) => ({ id: s.id, name: s.name, why: s.why || null, signature: true }));
      const all = await api.get(`/api/adversaries/${encodeURIComponent(actorId)}/techniques`);
      return (all?.techniques || []).filter((t) => t.known && !t.parent).map((t) => ({ id: t.id, name: t.name, tactics: t.tactics }));
    }).catch(() => []));
  }
  return actors.get(actorId).then((list) => list.slice(0, limit));
}

/** Teknik listesi: her biri kendi notuyla (varsa) acilan cipler. */
export function signatureChips(list = [], { limit = 6 } = {}) {
  return h("div.ttp-list", {}, list.slice(0, limit).map((s) =>
    ttpChip({ id: s.id, name: s.name, tactics: s.tactics }, { why: s.why })));
}

/** Test ve gorsel isci icin: acik karti kapatir. */
export function closeTtp() { closePop(); }

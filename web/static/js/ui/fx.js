// Efekt kutuphanesi: oyunun imza anlari.
//
// Kurallar:
//  - Her efekt tek bir fonksiyondur ve bir tutamac doner: { el, finished, cancel() }.
//    ``finished`` efekt bitince (ya da iptal edilince) cozulur; ``cancel()`` her an guvenlidir.
//  - Yalniz transform ve opacity (artı SVG cizgi ofseti) hareket eder: yerlesim (layout) tetiklenmez.
//  - Sureler ve egriler tokens.css'ten gelir (--t-*, --e-*).
//  - "Hareketi azalt" acikken her efektin hareketsiz bir karsiligi vardir: ayni bilgi
//    (renk, etiket, sayi) aninda gorunur, sonra kendiliginden kalkar.
//  - Ses: ``sound: false`` ile kapatilir; sessiz ayari sound.js'te zaten uygulanir.
//
// Stiller: css/fx.css (siniflar "fx-" ile baslar).

import { animate, reduced, token, tokenMs } from "./motion.js";
import { h, svg } from "./dom.js";
import { sound } from "./sound.js";

const KINDS = { dost: "dost", hasim: "hasim", dusman: "hasim", onay: "onay", dikkat: "dikkat", alt: "alt" };
const kindOf = (k, fallback = "dost") => KINDS[k] || fallback;

/** Tutamac: animasyonlar ve zamanlayicilar tek yerden iptal edilir. */
function handle(el, cleanup = () => {}) {
  let resolve;
  const anims = new Set();
  const timers = new Set();
  let done = false;
  const api = {
    el,
    finished: new Promise((r) => { resolve = r; }),
    add(anim) { if (anim) anims.add(anim); return anim; },
    after(ms, fn) { const t = setTimeout(() => { timers.delete(t); if (!done) fn(); }, ms); timers.add(t); return t; },
    /** Efekt bitti ama son durusu kalir (ornegin suresi dolan alarm); cancel() temizler. */
    settle() { resolve(); },
    finish() {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      cleanup();
      resolve();
    },
    cancel() {
      if (done) return;
      anims.forEach((a) => { try { a.cancel(); } catch { /* */ } });
      api.finish();
    },
    get done() { return done; },
  };
  return api;
}

/** Konumlandirilmamis kaba efekt katmani eklenebilsin diye "position: relative" verir. */
function host(el) {
  if (getComputedStyle(el).position === "static") el.classList.add("fx-host");
}

/** Bir animasyonun bitisini sozle bekler (azaltilmis harekette null gelir). */
const ended = (anim) => (anim ? anim.finished.catch(() => {}) : Promise.resolve());

// ---------------------------------------------------------------- 1. tarama

/**
 * Dusmani okuma: hedefin (genellikle tahta kabi) uzerinden bir tarama cizgisi gecer,
 * dort kose kilitlenir, istenirse ust kenarda bir etiket belirir; verilen saatler donar.
 * Tutamacin ``end()`` cagrisina kadar durum kalir (tahmin yapilinca cagrilir).
 *
 * @param {HTMLElement} target       Kaplanacak oge (tahtanin .bd-wrap ya da .bd ogesi)
 * @param {object} [o]
 * @param {HTMLElement[]} [o.clocks] Donacak saat ogeleri (.clock)
 * @param {string|null} [o.label]    Ust kenar etiketi ("Düşmanı oku"); varsayilan yok (soru metni ekranda)
 * @param {boolean} [o.sound=true]
 * @returns {{el, finished, cancel(), end()}}
 */
export function scan(target, { clocks = [], label = null, sound: withSound = true } = {}) {
  host(target);
  const beam = h("div.fx-scan-beam");
  const el = h("div.fx-scan", { "aria-hidden": "true" }, h("div.fx-scan-tint"), beam,
    h("div.fx-brackets.hasim", {}, h("i.tl"), h("i.tr"), h("i.br"), h("i.bl")),
    label ? h("span.fx-scan-label", {}, label) : null);
  target.appendChild(el);
  clocks.filter(Boolean).forEach((c) => c.classList.add("fx-frozen"));
  const hd = handle(el, () => {
    clocks.filter(Boolean).forEach((c) => c.classList.remove("fx-frozen"));
    el.remove();
  });
  if (withSound) sound.scan();
  if (!reduced()) {
    const d = tokenMs("--t-scan", 900);
    hd.add(animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: tokenMs("--t-fast", 120) }));
    hd.add(animate(beam, [{ transform: "translateY(-100%)", opacity: 1 }, { transform: "translateY(100%)", opacity: 0.6 }],
      { duration: d, easing: token("--e-inout"), fill: "forwards" }));
    hd.add(animate(el.querySelector(".fx-brackets"), [{ transform: "scale(1.06)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }],
      { duration: tokenMs("--t-view", 320), delay: d * 0.6, easing: token("--e-decel"), fill: "backwards" }));
  } else {
    beam.remove();
  }
  /** Taramayi kapat (tahmin yapildi): kaplama soner, saatler cozulur. */
  hd.end = () => {
    if (hd.done) return;
    const out = animate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: tokenMs("--t-base", 180), fill: "forwards" });
    ended(out).then(() => hd.finish());
  };
  return hd;
}

// ---------------------------------------------------------------- 2. sonuc ve puan

const VERDICT = { hit: ["onay", "Tam isabet"], near: ["dikkat", "Yakın"], miss: ["hasim", "Tutmadı"] };
const VERDICT_PATH = {
  hit: "M5 10.5 8.5 14 15 6.5",
  near: "M4 10h12",
  miss: "M6 6l8 8M14 6l-8 8",
};

/**
 * Tahmin sonucu: kart yukselir, sol kenarda sonuc renginde bir serit akar, kosede
 * isaretli bir rozet belirir. Isabet halkasi genisler; iska yatay sarsilir.
 *
 * @param {HTMLElement} el            Sonuc karti
 * @param {"hit"|"near"|"miss"} kind
 * @param {object} [o]
 * @param {string|null} [o.label]     Rozet metni (varsayilan: İsabet / Yakın / Iska); null = rozet yok
 * @param {boolean} [o.sound=true]
 */
export function reveal(el, kind = "hit", { label, sound: withSound = true } = {}) {
  const [color, text] = VERDICT[kind] || VERDICT.hit;
  host(el);
  el.classList.add("fx-revealed", `fx-${kind}`);
  const edge = h(`span.fx-edge.${color}`, { "aria-hidden": "true" });
  const badge = label === null ? null : h(`span.fx-verdict.${color}`, {},
    svg("svg", { viewBox: "0 0 20 20", "aria-hidden": "true" }, svg("path", { d: VERDICT_PATH[kind] || VERDICT_PATH.hit, pathLength: 1 })),
    h("span", {}, label || text));
  el.append(edge, badge);
  const hd = handle(el);
  if (withSound) sound.reveal(kind);
  if (reduced()) { hd.finish(); return hd; }
  const d = tokenMs("--t-reveal", 640);
  hd.add(animate(el, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
    { duration: d * 0.45, easing: token("--e-decel") }));
  hd.add(animate(edge, [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], { duration: d * 0.5, delay: d * 0.15, easing: token("--e-decel"), fill: "backwards" }));
  if (badge) {
    hd.add(animate(badge, [{ opacity: 0, transform: "scale(.7)" }, { opacity: 1, transform: "scale(1)" }],
      { spring: "stamp", delay: d * 0.35, fill: "backwards" }));
    hd.add(animate(badge.querySelector("path"), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
      { duration: d * 0.4, delay: d * 0.45, easing: token("--e-decel"), fill: "backwards" }));
  }
  if (kind === "hit" && badge) {
    const ring = h("span.fx-ring-burst.onay", { "aria-hidden": "true" });
    badge.appendChild(ring);
    hd.add(animate(ring, [{ transform: "scale(.6)", opacity: 0.9 }, { transform: "scale(2.2)", opacity: 0 }],
      { duration: d, delay: d * 0.45, easing: token("--e-decel"), fill: "both" }));
  }
  if (kind === "miss") {
    hd.add(animate(el, [{ transform: "translateX(0)" }, { transform: "translateX(-5px)" }, { transform: "translateX(4px)" },
      { transform: "translateX(-2px)" }, { transform: "translateX(0)" }], { duration: tokenMs("--t-panel", 240), delay: d * 0.5, easing: "linear" }));
  }
  Promise.all([...[el, edge, badge].filter(Boolean).flatMap((n) => n.getAnimations())].map(ended)).then(() => hd.finish());
  return hd;
}

/**
 * Puan degisimi: sayi eski degerden yenisine sayar; artista onay, azalista dusman renginde
 * kisa bir renk vurgusu ve sayinin ustunden yukselip sonen "+12" fisi.
 *
 * @param {HTMLElement} el       Sayiyi gosteren oge (metni degistirilir)
 * @param {number} to            Yeni deger
 * @param {object} [o]
 * @param {number} [o.from]      Eski deger (varsayilan: ogenin su anki sayisi)
 * @param {(n:number)=>string} [o.format]  Bicim (varsayilan: tam sayi, binlik ayrac nokta)
 * @param {boolean} [o.delta=true]  Fark fisini goster
 * @param {boolean} [o.sound=true]
 */
export function countTo(el, to, { from, format = (n) => Math.round(n).toLocaleString("tr-TR"), delta = true,
  sound: withSound = true } = {}) {
  const start = from ?? (Number(String(el.textContent).replace(/[^\d-]/g, "")) || 0);
  const diff = to - start;
  host(el);
  const hd = handle(el, () => { el.textContent = format(to); });
  if (!diff) { el.textContent = format(to); hd.finish(); return hd; }
  const dir = diff > 0 ? "up" : "down";
  el.classList.remove("fx-up", "fx-down");
  el.classList.add(`fx-${dir}`);
  hd.after(tokenMs("--t-reveal", 640) * 2, () => el.classList.remove(`fx-${dir}`));
  let chip = null;
  if (delta) {
    chip = h(`span.fx-delta.${dir}`, { "aria-hidden": "true" }, `${diff > 0 ? "+" : "−"}${Math.abs(Math.round(diff)).toLocaleString("tr-TR")}`);
    el.appendChild(chip);
  }
  if (withSound) sound.points(diff);
  const cleanupChip = () => chip?.remove();
  if (reduced()) {
    el.textContent = format(to);
    if (chip) { el.appendChild(chip); hd.after(1400, cleanupChip); }
    hd.after(1400, () => hd.finish());
    return hd;
  }
  const total = tokenMs("--t-reveal", 640);
  const t0 = performance.now();
  const text = document.createTextNode(format(start));
  el.replaceChildren(text, chip);
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (now) => {
    if (hd.done) return;
    const t = Math.min(1, (now - t0) / total);
    text.nodeValue = format(start + diff * ease(t));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  if (chip) {
    hd.add(animate(chip, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "translateY(-6px)", offset: 0.25 },
      { opacity: 0, transform: "translateY(-18px)" }], { duration: total * 2, easing: token("--e-decel"), fill: "forwards" }));
  }
  hd.after(total * 2, () => { cleanupChip(); hd.finish(); });
  return hd;
}

// ---------------------------------------------------------------- 3. alarm

/**
 * Acil alarm: ogeye (alarm bandi) dusman renginde bir kenar ve geri sayim halkasi eklenir;
 * baslangicta ve son 5 saniyede kenar atar; istenirse ekran kenarlari kirmizi yanar
 * (orta alan, yani tahta, kapanmaz). Halka saniyede bir azalir.
 *
 * @param {HTMLElement} el          Alarm bandi; icinde [data-fx-ring] varsa halka oraya cizilir
 * @param {object} o
 * @param {number} o.seconds        Sure (sn)
 * @param {() => void} [o.onExpire] Sure dolunca (bant "suresi doldu" durusunda kalir; kaldirmak icin cancel())
 * @param {boolean} [o.vignette=true]  Ekran kenari parlamasi
 * @param {boolean} [o.sound=true]
 * @returns {{el, finished, cancel(), resolve(), remaining(): number}}
 */
export function alarm(el, { seconds = 30, onExpire, vignette = true, sound: withSound = true } = {}) {
  host(el);
  el.classList.add("fx-alarm");
  const arc = svg("circle", { class: "arc", cx: 18, cy: 18, r: 15.5, pathLength: 100 });
  const num = h("span.fx-ring-num", {}, String(seconds));
  const ring = h("span.fx-ring", { role: "timer", "aria-label": `${seconds} saniye` },
    svg("svg", { viewBox: "0 0 36 36", "aria-hidden": "true" }, svg("circle", { class: "track", cx: 18, cy: 18, r: 15.5 }), arc), num);
  (el.querySelector("[data-fx-ring]") || el).prepend(ring);
  const pulse = h("span.fx-alarm-pulse", { "aria-hidden": "true" });
  el.appendChild(pulse);
  const veil = vignette ? h("div.fx-vignette", { "aria-hidden": "true" }) : null;
  if (veil) document.body.appendChild(veil);
  const hd = handle(el, () => {
    el.classList.remove("fx-alarm", "fx-expired", "fx-urgent");
    ring.remove(); pulse.remove(); veil?.remove();
  });
  const t0 = performance.now();
  const total = seconds * 1000;
  let lastWhole = seconds;
  const beat = () => {
    if (reduced()) return;
    hd.add(animate(pulse, [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: tokenMs("--t-ping", 560) }));
    if (veil) hd.add(animate(veil, [{ opacity: 0.35 }, { opacity: 1, offset: 0.3 }, { opacity: 0.35 }], { duration: tokenMs("--t-ping", 560) }));
  };
  const render = (left) => {
    arc.style.strokeDashoffset = String(100 - (left / total) * 100);
    const whole = Math.ceil(left / 1000);
    if (whole !== lastWhole) {
      lastWhole = whole;
      num.textContent = String(whole);
      ring.setAttribute("aria-label", `${whole} saniye`);
      if (whole <= 5 && whole > 0) {
        el.classList.add("fx-urgent");
        beat();
        if (withSound) sound.countdown();
      }
    }
  };
  let raf = 0;
  let iv = 0;
  const expire = () => {
    render(0);
    el.classList.remove("fx-urgent");
    el.classList.add("fx-expired");
    cancelAnimationFrame(raf); clearInterval(iv);
    veil?.remove();
    onExpire?.();
    hd.settle();
  };
  if (withSound) sound.alarm();
  if (veil) veil.style.opacity = "0.35";
  beat();
  hd.after(tokenMs("--t-ping", 560) + 80, beat);
  if (reduced()) {
    // Hareketsiz karsilik: halka saniyede bir adim adim azalir, atim yok.
    render(total);
    iv = setInterval(() => {
      const left = Math.max(0, total - (performance.now() - t0));
      if (left <= 0) expire(); else render(left);
    }, 1000);
  } else {
    const loop = (now) => {
      if (hd.done) return;
      const left = Math.max(0, total - (now - t0));
      if (left <= 0) { expire(); return; }
      render(left);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }
  const stop = () => { cancelAnimationFrame(raf); clearInterval(iv); };
  const baseCancel = hd.cancel;
  hd.cancel = () => { stop(); baseCancel(); };
  /** Tehdit savusturuldu: halka durur, alarm soner. */
  hd.resolve = () => { stop(); hd.finish(); };
  hd.remaining = () => Math.max(0, total - (performance.now() - t0)) / 1000;
  return hd;
}

// ---------------------------------------------------------------- 4. muhur ve dosya

/**
 * Gorev sonucu muhru: yuvarlak, cevresinde yazi olan bir murekkep muhru ogeye basilir.
 * Iner, hafif ezilir, kagit 1px titrer, toz halkasi dagilir.
 *
 * @param {HTMLElement} hostEl     Muhrun eklenecegi kap (muhur akista, inline-block)
 * @param {object} o
 * @param {string} o.text          Orta yazi ("Tamam", "Başarısız")
 * @param {string} [o.ring]        Cevre yazisi ("Durum Odası · Görev raporu")
 * @param {"onay"|"hasim"|"dikkat"|"dost"} [o.kind="onay"]
 * @param {boolean} [o.sound=true]
 */
export function seal(hostEl, { text, ring = "Durum Odası · Görev raporu", kind = "onay", sound: withSound = true } = {}) {
  const k = kindOf(kind, "onay");
  const id = `fx-seal-${Math.random().toString(36).slice(2, 8)}`;
  const art = svg("svg", { viewBox: "0 0 120 120", "aria-hidden": "true" },
    svg("defs", {}, svg("path", { id, d: "M60,60 m-44,0 a44,44 0 1,1 88,0 a44,44 0 1,1 -88,0" })),
    svg("circle", { class: "o", cx: 60, cy: 60, r: 56 }),
    svg("circle", { class: "i", cx: 60, cy: 60, r: 36 }),
    svg("text", { class: "rt" }, svg("textPath", { href: `#${id}`, startOffset: "0", textLength: 272, lengthAdjust: "spacing" }, `${ring.toLocaleUpperCase("tr-TR")} · `)),
    svg("path", { class: "st", d: "M30 60h6M84 60h6" }));
  const el = h(`div.fx-seal.${k}`, { role: "img", "aria-label": text }, art, h("span.fx-seal-text", {}, text));
  hostEl.appendChild(el);
  const hd = handle(el);
  if (withSound) sound.seal(k);
  if (reduced()) { hd.finish(); return hd; }
  hd.add(animate(el, [{ transform: "rotate(-8deg) scale(1.6)", opacity: 0 }, { transform: "rotate(-8deg) scale(1)", opacity: 1 }],
    { spring: "stamp" }));
  const dust = h("span.fx-seal-dust", { "aria-hidden": "true" });
  el.appendChild(dust);
  hd.add(animate(dust, [{ transform: "scale(.8)", opacity: 0.6 }, { transform: "scale(1.35)", opacity: 0 }],
    { duration: tokenMs("--t-stamp", 420) * 1.4, delay: 110, easing: token("--e-decel"), fill: "both" }));
  hd.after(110, () => hd.add(animate(hostEl, [{ transform: "translateY(0)" }, { transform: "translateY(1px)" }, { transform: "translateY(0)" }],
    { duration: tokenMs("--t-instant", 80) })));
  hd.after(tokenMs("--t-stamp", 420) * 1.6, () => { dust.remove(); hd.finish(); });
  return hd;
}

/**
 * Dosya / brifing acilisi: ust kenarda renkli serit soldan saga akar, kart yukaridan
 * acilir, ilk cocuklar sirayla belirir (en fazla 10, 35ms arayla).
 *
 * @param {HTMLElement} el        Acilan panel
 * @param {object} [o]
 * @param {"dost"|"hasim"|"dikkat"} [o.kind="dost"]  Serit rengi (dusman dosyasi icin "hasim")
 * @param {boolean} [o.stagger=true]
 * @param {boolean} [o.sound=true]
 */
export function dossier(el, { kind = "dost", stagger = true, sound: withSound = true } = {}) {
  host(el);
  const bar = h(`span.fx-dossier-bar.${kindOf(kind)}`, { "aria-hidden": "true" });
  el.prepend(bar);
  const hd = handle(el, () => bar.remove());
  if (withSound) sound.page();
  if (reduced()) { hd.after(tokenMs("--t-view", 320), () => hd.finish()); return hd; }
  const d = tokenMs("--t-view", 320);
  hd.add(animate(el, [{ opacity: 0, transform: "translateY(-6px) scaleY(.97)" }, { opacity: 1, transform: "none" }],
    { duration: d, easing: token("--e-decel") }));
  hd.add(animate(bar, [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: d * 1.2, easing: token("--e-inout") }));
  if (stagger) {
    [...el.children].filter((c) => c !== bar).slice(0, 10).forEach((child, i) => {
      hd.add(animate(child, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
        { duration: d * 0.8, delay: 60 + i * 35, easing: token("--e-decel"), fill: "backwards" }));
    });
  }
  hd.after(d * 1.2 + 420, () => hd.finish());
  return hd;
}

// ---------------------------------------------------------------- 5. bolge

/**
 * Harita bolgesini ele gecirme (SVG <path>/<polygon>): sinir cizgisi bir tur cizilir,
 * bolge rengiyle dolar, sinirdan disari bir dalga yayilir. Bitince bolgeye "fx-held"
 * sinifi eklenir (kalici gorunumu harita CSS'i belirler).
 *
 * @param {SVGGeometryElement} region
 * @param {object} [o]
 * @param {"dost"|"hasim"} [o.kind="dost"]
 * @param {boolean} [o.sound=true]
 */
export function territory(region, { kind = "dost", sound: withSound = true } = {}) {
  const k = kindOf(kind);
  const layer = svg("g", { class: `fx-terr ${k}`, "aria-hidden": "true" });
  const fill = region.cloneNode(false);
  const line = region.cloneNode(false);
  const wave = region.cloneNode(false);
  for (const [node, cls] of [[fill, "fill"], [line, "line"], [wave, "wave"]]) {
    node.removeAttribute("id");
    node.removeAttribute("class");
    node.removeAttribute("style");
    node.setAttribute("class", cls);
    node.setAttribute("pathLength", "1");
    layer.appendChild(node);
  }
  region.parentNode.insertBefore(layer, region.nextSibling);
  const hd = handle(layer, () => { layer.remove(); region.classList.add("fx-held"); });
  if (withSound) sound.territory();
  if (reduced()) {
    // Hareketsiz: bolge rengiyle dolu ve sinirli gorunur, kisa sure sonra kalici duruma gecer.
    wave.remove();
    hd.after(tokenMs("--t-reveal", 640), () => hd.finish());
    return hd;
  }
  const d = tokenMs("--t-reveal", 640);
  hd.add(animate(line, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: d, easing: token("--e-inout"), fill: "both" }));
  hd.add(animate(fill, [{ opacity: 0 }, { opacity: 0.75, offset: 0.6 }, { opacity: 0.45 }], { duration: d * 1.2, delay: d * 0.4, fill: "both" }));
  hd.add(animate(wave, [{ transform: "scale(1)", opacity: 0.9 }, { transform: "scale(1.35)", opacity: 0 }],
    { duration: d * 1.1, delay: d * 0.7, easing: token("--e-decel"), fill: "both" }));
  hd.after(d * 1.8 + 40, () => hd.finish());
  return hd;
}

// ---------------------------------------------------------------- 6. dikkat ve geri bildirim

/**
 * Dikkat: ogenin cevresinden bir halka disari yayilir (varsayilan iki kez).
 * Azaltilmis harekette halka sabit gorunur ve kalkar.
 *
 * @param {HTMLElement} el
 * @param {object} [o]
 * @param {"dost"|"hasim"|"dikkat"|"onay"} [o.kind="dost"]
 * @param {number} [o.times=2]   Tekrar (1-3)
 * @param {boolean} [o.sound=false]
 */
export function attention(el, { kind = "dost", times = 2, sound: withSound = false } = {}) {
  host(el);
  const ring = h(`span.fx-ping.${kindOf(kind)}`, { "aria-hidden": "true" });
  el.appendChild(ring);
  const hd = handle(el, () => ring.remove());
  if (withSound) sound.attention();
  const d = tokenMs("--t-ping", 560);
  if (reduced()) { ring.classList.add("still"); hd.after(d * 1.6, () => hd.finish()); return hd; }
  const anim = hd.add(animate(ring, [{ transform: "scale(1)", opacity: 0.9 }, { transform: "scale(1.12)", opacity: 0 }],
    { duration: d, easing: token("--e-decel") }));
  if (anim) anim.effect.updateTiming({ iterations: Math.max(1, Math.min(3, times)) });
  ended(anim).then(() => hd.finish());
  return hd;
}

/**
 * Basari / basarisizlik mikro geri bildirimi (dugme, kart). Basari: onay renginde parlayip
 * hafifce buyur. Basarisizlik: yatay sarsinti ve dusman renginde parlama.
 *
 * @param {HTMLElement} el
 * @param {boolean} ok
 * @param {object} [o]
 * @param {boolean} [o.sound=true]
 */
export function feedback(el, ok, { sound: withSound = true } = {}) {
  host(el);
  const flash = h(`span.fx-flash.${ok ? "onay" : "hasim"}`, { "aria-hidden": "true" });
  el.appendChild(flash);
  const hd = handle(el, () => flash.remove());
  if (withSound) { if (ok) sound.correct(0); else sound.wrong(); }
  const d = tokenMs("--t-panel", 240);
  if (reduced()) { flash.classList.add("still"); hd.after(d * 2, () => hd.finish()); return hd; }
  hd.add(animate(flash, [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: d * 2 }));
  hd.add(ok
    ? animate(el, [{ transform: "scale(1)" }, { transform: "scale(1.035)", offset: 0.35 }, { transform: "scale(1)" }], { duration: d * 1.4, easing: token("--e-standard") })
    : animate(el, [{ transform: "translateX(0)" }, { transform: "translateX(-5px)" }, { transform: "translateX(5px)" },
      { transform: "translateX(-3px)" }, { transform: "translateX(2px)" }, { transform: "translateX(0)" }], { duration: d * 1.2, easing: "linear" }));
  hd.after(d * 2 + 20, () => hd.finish());
  return hd;
}

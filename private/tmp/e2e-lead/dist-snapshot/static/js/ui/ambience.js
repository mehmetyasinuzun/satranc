// Harekat atmosferi: odaya giris, ortam katmani, canli tehdit akisi, vardiya saati.
//
// Kurallar (P13):
//  - Her sey tokenlardan; yalniz transform/opaklik/SVG. Sekme gizliyken durur (motion.loop).
//  - "Hareketi azalt" acikken hic hareket yok: giris tek, hareketsiz bir kart olur; akis durur.
//  - Akis yalnizca GERCEK veriden: MITRE ATT&CK kaydindaki grup adlari, takma adlar, atiflar,
//    faaliyet yillari ve teknik sayilari (/api/adversaries). Hicbir sey uydurulmaz.
//  - Cerceve icinde (denetim, onizleme) giris oynamaz: sayfayi ortmesin.

import { h, svg, brandMark } from "./dom.js";
import { animate, loop, reduced, token, tokenMs } from "./motion.js";
import { sound } from "./sound.js";
import { api } from "../core/api.js";

const framed = (() => { try { return window.top !== window; } catch { return true; } })();

// ---------------------------------------------------------------- vardiya

export function shift(date = new Date()) {
  const hr = date.getHours();
  if (hr >= 6 && hr < 14) return { key: "sabah", label: "Sabah vardiyası" };
  if (hr >= 14 && hr < 22) return { key: "aksam", label: "Akşam vardiyası" };
  return { key: "gece", label: "Gece vardiyası" };
}

const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// ---------------------------------------------------------------- ortam katmani

let ambientEl = null;
/** Ekranin arkasinda cok hafif bir tarama bandi ve kenar karartmasi (bir kez kurulur). */
export function startAmbience() {
  if (ambientEl) return;
  const band = h("div.amb-scan");
  ambientEl = h("div.ambience", { "aria-hidden": "true" }, h("div.amb-vignette"), band);
  document.getElementById("app")?.prepend(ambientEl);
  document.documentElement.dataset.shift = shift().key;
  // 14 sn'de bir yukaridan asagi gecen tarama: odak dagitmaz, oda "canli" kalir.
  loop(band, [{ transform: "translateY(-12vh)" }, { transform: "translateY(112vh)" }], { duration: 14000, easing: "linear" });
  setInterval(() => { document.documentElement.dataset.shift = shift().key; }, 60_000);
}

// ---------------------------------------------------------------- tehdit akisi

let feedItems = null;
async function loadFeed() {
  if (feedItems) return feedItems;
  const data = await api.get("/api/adversaries?limit=500");
  const list = (data.adversaries || []).filter((a) => a.kind === "attack-group");
  // Her calistirmada farkli bir dizi (ama hep kayittaki gercek alanlar).
  const pick = [...list].sort(() => Math.random() - 0.5).slice(0, 28);
  feedItems = pick.map((a) => {
    const facts = [];
    if (a.aliases?.length) facts.push(["takma ad", a.aliases[Math.floor(Math.random() * a.aliases.length)]]);
    facts.push(["atıf", a.country ? a.country_tr : "yok (kaynak ülke belirtmiyor)"]);
    if (a.active_since) facts.push(["ilk kayıt", String(a.active_since)]);
    if (a.technique_count) facts.push(["ATT&CK tekniği", String(a.technique_count)]);
    const [label, value] = facts[Math.floor(Math.random() * facts.length)];
    return { id: a.id, name: a.name, label, value };
  });
  return feedItems;
}

let feedAnim = null;
/** Seritteki canli akis: vardiya saati + ATT&CK kayitlarindan kayan satirlar. Kalici oge doner. */
export function threatFeed() {
  const clock = h("span.feed-clock.mono", { title: shift().label });
  const track = h("span.feed-track");
  const viewport = h("span.feed-view", { "aria-hidden": "true" }, track);
  const el = h("div.strip-feed", { role: "note", "aria-label": "Canlı akış: MITRE ATT&CK kayıtlarından seçmeler" },
    clock, h("span.feed-tag", {}, "Akış"), viewport);
  const tick = () => {
    const now = new Date();
    clock.textContent = `${hhmm(now)} · ${shift().label.split(" ")[0]}`;
    clock.title = shift().label;
  };
  tick();
  setInterval(tick, 30_000);
  loadFeed().then((items) => {
    if (!items.length) return;
    const row = () => items.map((it) => h("a.feed-item", { href: `#/dusmanlar/${it.id}`, tabindex: "-1" },
      h("b", {}, it.name), h("span", {}, ` · ${it.label}: `), h("span.feed-val", {}, it.value)));
    track.replaceChildren(...row(), ...row());
    if (reduced()) return;
    requestAnimationFrame(() => {
      const w = track.scrollWidth / 2;
      feedAnim?.cancel();
      feedAnim = loop(track, [{ transform: "translateX(0)" }, { transform: `translateX(-${w}px)` }], { duration: Math.max(40000, w * 28) });
    });
  }).catch(() => el.classList.add("empty"));
  el.addEventListener("pointerenter", () => feedAnim?.pause());
  el.addEventListener("pointerleave", () => { if (!document.hidden) feedAnim?.play(); });
  return el;
}

// ---------------------------------------------------------------- odaya giris

let arrived = false;
/**
 * Ilk giris (profil basina bir kez): oda "acilir" -- sistem satirlari, harita belirir, isaret
 * kilitlenir, cagri adi basilir. 6 sn'den kisa, her an gecilebilir (tik, Esc, herhangi bir tus).
 * Donus girisi (oturum basina bir kez): ekrani ortmeyen kisa bir tarama ve selam.
 */
export function arrive(profile, { force = null } = {}) {
  if (arrived || framed || !profile) return null;
  arrived = true;
  const firstKey = `satranc.arrived.${profile.id}`;
  let first = force === "first";
  let returning = force === "return";
  try {
    if (!force) {
      first = !localStorage.getItem(firstKey);
      returning = !first && !sessionStorage.getItem("satranc.session");
    }
    localStorage.setItem(firstKey, "1");
    sessionStorage.setItem("satranc.session", "1");
  } catch { /* gizli pencere: giris yine bir kez */ }
  if (first) return firstArrival(profile);
  if (returning) return returnArrival(profile);
  return null;
}

function callSign(profile) {
  return String(profile.name || "Analist").toLocaleUpperCase("tr-TR");
}

function firstArrival(profile) {
  const lines = [
    "Durum Odası · harekât ağı başlatılıyor",
    "Kaynak bağlantısı: MITRE ATT&CK tehdit grubu kayıtları",
    "Harita katmanı: Natural Earth · 176 ülke",
    "Üs: Türkiye · bağlantı kuruldu",
  ];
  const log = h("ol.arr-log", {}, lines.map((t) => h("li", {}, h("span.arr-ok.mono", {}, "▸"), t)));
  const world = svg("svg", { class: "arr-world", viewBox: "0 -256 1000 438", "aria-hidden": "true" });
  const scan = h("div.arr-scan");
  const mark = brandMark(72);
  const sign = h("div.arr-sign", {}, h("small", {}, "Çağrı adı"), h("b", {}, callSign(profile)));
  const bar = h("i");
  const skip = h("button.arr-skip", { type: "button" }, "Geç", h("span.kbd", {}, "Esc"));
  const el = h("div.arrival", { role: "dialog", "aria-modal": "true", "aria-label": "Durum odasına giriş" },
    h("div.arr-map", {}, world, scan),
    h("div.arr-core", {}, h("div.arr-mark", {}, mark), log, h("div.arr-bar", { "aria-hidden": "true" }, bar), sign),
    skip);
  document.body.appendChild(el);
  const timers = [];
  let done = false;
  const anims = [];
  const finish = () => {
    if (done) return;
    done = true;
    timers.forEach(clearTimeout);
    anims.forEach((a) => a?.cancel?.());
    document.removeEventListener("keydown", onKey, true);
    const remove = () => el.remove();
    if (reduced()) { remove(); }
    else {
      const ms = tokenMs("--t-view", 320) * 1.5;
      const out = animate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: token("--e-accel"), fill: "forwards" });
      if (out) out.onfinish = remove;
      setTimeout(remove, ms + 200);   // cizilmeyen sekmede onfinish gelmeyebilir
    }
    document.getElementById("main")?.focus({ preventScroll: true });
  };
  const onKey = (e) => { e.preventDefault(); e.stopPropagation(); finish(); };
  document.addEventListener("keydown", onKey, true);
  el.addEventListener("click", finish);
  skip.focus();

  // Harita silueti: tum kara tek yol, Turkiye ayri (dost).
  import("../views/theatre.js").then(({ loadWorld }) => loadWorld()).then((w) => {
    if (done) return;
    world.setAttribute("viewBox", w.viewBox.join(" "));
    const land = w.countries.filter((c) => c.a2 !== "TR").map((c) => c.d).join("");
    const tr = w.countries.find((c) => c.a2 === "TR");
    world.append(svg("path", { class: "arr-land", d: land }), tr ? svg("path", { class: "arr-home", d: tr.d }) : null);
    if (tr && !reduced()) {
      const ping = svg("circle", { class: "arr-ping", cx: tr.c[0], cy: tr.c[1], r: 6 });
      world.appendChild(ping);
      anims.push(animate(ping, [{ transform: "scale(.5)", opacity: 0.9 }, { transform: "scale(5)", opacity: 0 }],
        { duration: 1400, delay: 2500, easing: token("--e-decel"), fill: "both" }));
    }
  }).catch(() => {});

  if (reduced()) {
    // Hareketsiz karsilik: son kare (isaret, satirlar, cagri adi) bir an gorunur ve kapanir.
    el.classList.add("still");
    timers.push(setTimeout(finish, 2200));
    return { finish };
  }
  mark.classList.add("intro");
  const d = tokenMs("--t-view", 320);
  anims.push(animate(el.querySelector(".arr-map"), [{ opacity: 0 }, { opacity: 1 }], { duration: 1400, delay: 300, fill: "backwards" }));
  anims.push(animate(scan, [{ transform: "translateY(-10%)" }, { transform: "translateY(110%)" }], { duration: 2200, delay: 300, easing: token("--e-inout"), fill: "both" }));
  [...log.children].forEach((li, i) => {
    anims.push(animate(li, [{ opacity: 0, transform: "translateX(-8px)" }, { opacity: 1, transform: "none" }],
      { duration: d, delay: 500 + i * 520, easing: token("--e-decel"), fill: "backwards" }));
    timers.push(setTimeout(() => sound.tick(), 500 + i * 520));
  });
  anims.push(animate(bar, [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: 2600, delay: 400, easing: token("--e-inout"), fill: "both" }));
  anims.push(animate(sign, [{ opacity: 0, transform: "scale(1.4) rotate(-4deg)" }, { opacity: 1, transform: "rotate(-2deg)" }],
    { spring: "stamp", delay: 3000, fill: "backwards" }));
  timers.push(setTimeout(() => sound.seal("dost"), 3000));
  timers.push(setTimeout(finish, 5200));
  return { finish };
}

function returnArrival(profile) {
  if (reduced()) return null;
  const s = shift();
  const el = h("div.arrival-quick", { "aria-hidden": "true" }, h("div.arq-scan"),
    h("div.arq-hello", {}, h("small", {}, s.label), h("b", {}, `Tekrar hoş geldin, ${callSign(profile)}`)));
  document.body.appendChild(el);
  const scan = el.querySelector(".arq-scan");
  const hello = el.querySelector(".arq-hello");
  animate(scan, [{ transform: "translateY(-5vh)", opacity: 0.9 }, { transform: "translateY(105vh)", opacity: 0.4 }], { duration: 900, easing: token("--e-inout"), fill: "both" });
  const a = animate(hello, [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none", offset: 0.15 },
    { opacity: 1, transform: "none", offset: 0.8 }, { opacity: 0, transform: "translateY(-4px)" }], { duration: 2600, fill: "both" });
  document.documentElement.toggleAttribute("data-busy", true);
  setTimeout(() => document.documentElement.toggleAttribute("data-busy", false), 1200);
  if (a) a.onfinish = () => el.remove(); else el.remove();
  setTimeout(() => el.remove(), 2900);
  return null;
}

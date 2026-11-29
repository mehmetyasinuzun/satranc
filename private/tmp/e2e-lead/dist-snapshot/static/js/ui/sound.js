// Ses tasarimi: WebAudio ile anlik sentez, dosya yok.
// Ince detaylar:
//  - Tasin agirligina gore perde (piyon tiz, sah pes), sutuna gore stereo konum.
//  - Rakibin hamlesi %8 daha pes: bakmadan kimin oynadigini duyarsin.
//  - Her seste +/-%3 rastgele perde: uzun oturumda yorgunluk olmaz.
//  - Bulmaca serisi her dogruda bir yarim ton yukselir (en fazla bir oktav).

import { setting, saveSetting } from "../core/store.js";

let ctx = null;
let master = null;
let buses = {};
let noise = null;

function ensure() {
  if (ctx) return ctx;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
  } catch {
    ctx = null;
    return null;
  }
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 4;
  comp.attack.value = 0.003; comp.release.value = 0.12;
  master = ctx.createGain();
  master.connect(comp).connect(ctx.destination);
  for (const name of ["board", "feedback", "ui"]) {
    buses[name] = ctx.createGain();
    buses[name].connect(master);
  }
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noise = buffer;
  applyVolume();
  return ctx;
}

export function applyVolume() {
  if (!ctx) return;
  const vol = setting("volume") || {};
  master.gain.value = setting("muted") ? 0 : vol.master ?? 0.6;
  buses.board.gain.value = vol.board ?? 1;
  buses.feedback.gain.value = vol.feedback ?? 0.8;
  buses.ui.gain.value = vol.ui ?? 0.5;
}

export function unlock() {
  const c = ensure();
  if (c && c.state === "suspended") c.resume();
}
window.addEventListener("pointerdown", unlock, { once: false, passive: true });
window.addEventListener("keydown", unlock, { once: false });

export function toggleMute() {
  const muted = !setting("muted");
  saveSetting("muted", muted);
  applyVolume();
  return muted;
}

const human = () => 1 + (Math.random() * 0.06 - 0.03);

function env(gain, t, peak, attack, decay) {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function tone({ type = "sine", freq, to = null, glide = 0.06, peak = 0.2, attack = 0.003, decay = 0.12,
  at = 0, bus = "board", pan = 0, filter = null }) {
  const c = ensure();
  if (!c || setting("muted")) return;
  const t = c.currentTime + at;
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t + glide);
  const gain = c.createGain();
  env(gain, t, peak, attack, decay);
  let node = osc.connect(gain);
  if (filter) {
    const f = c.createBiquadFilter();
    f.type = filter.type; f.frequency.value = filter.freq; f.Q.value = filter.q ?? 0.7;
    node = node.connect(f);
  }
  if (pan && c.createStereoPanner) {
    const p = c.createStereoPanner(); p.pan.value = pan; node = node.connect(p);
  }
  node.connect(buses[bus]);
  osc.start(t);
  osc.stop(t + attack + decay + 0.05);
  osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch { /* */ } };
}

function hiss({ freq, q = 1, type = "bandpass", peak = 0.3, attack = 0.0015, decay = 0.05, at = 0,
  bus = "board", pan = 0, sweepTo = null, sweep = 0.3 }) {
  const c = ensure();
  if (!c || setting("muted") || !noise) return;
  const t = c.currentTime + at;
  const src = c.createBufferSource();
  src.buffer = noise;
  const f = c.createBiquadFilter();
  f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + sweep);
  const gain = c.createGain();
  env(gain, t, peak, attack, decay);
  let node = src.connect(f).connect(gain);
  if (pan && c.createStereoPanner) {
    const p = c.createStereoPanner(); p.pan.value = pan; node = node.connect(p);
  }
  node.connect(buses[bus]);
  src.start(t, Math.random() * 0.9);
  src.stop(t + attack + decay + 0.05);
}

// Tas agirligi -> govde frekansi (piyon tiz, sah pes).
const BODY = { p: 220, n: 196, b: 185, r: 165, q: 147, k: 131 };

function panFor(square) {
  if (!square) return 0;
  const file = square.charCodeAt(0) - 97;
  return Math.max(-0.6, Math.min(0.6, (file - 3.5) / 3.5 * 0.6));
}

export const sound = {
  move({ piece = "p", to = null, own = true } = {}) {
    const k = (own ? 1 : 0.92) * human();
    const pan = panFor(to);
    hiss({ freq: 1900 * k, q: 4.5, peak: own ? 0.55 : 0.47, decay: 0.048, pan });
    tone({ freq: (BODY[piece] || 196) * k, peak: 0.22, attack: 0.002, decay: 0.07, pan,
      filter: { type: "lowpass", freq: 5200 } });
  },
  capture({ to = null, own = true } = {}) {
    const k = (own ? 1 : 0.92) * human();
    const pan = panFor(to);
    hiss({ freq: 1250 * k, q: 2.2, peak: 0.7, attack: 0.001, decay: 0.085, pan });
    tone({ freq: 140 * k, to: 90 * k, glide: 0.06, peak: 0.35, decay: 0.11, pan });
    tone({ type: "square", freq: 3200, peak: 0.08, attack: 0.001, decay: 0.004, pan,
      filter: { type: "highpass", freq: 2000 } });
  },
  castle({ own = true } = {}) {
    const k = own ? 1 : 0.92;
    hiss({ freq: 1900 * k, q: 4.5, peak: 0.5, decay: 0.048 });
    tone({ freq: 196 * k, peak: 0.2, decay: 0.07 });
    hiss({ freq: 1500 * k, q: 4.5, peak: 0.45, decay: 0.048, at: 0.065 });
    tone({ freq: 165 * k, peak: 0.18, decay: 0.07, at: 0.065 });
  },
  check() {
    tone({ type: "triangle", freq: 740, peak: 0.28, attack: 0.004, decay: 0.12, bus: "feedback" });
    tone({ type: "triangle", freq: 1110, peak: 0.22, attack: 0.004, decay: 0.14, at: 0.09, bus: "feedback" });
  },
  promote() {
    [523.25, 659.25, 783.99].forEach((f, i) =>
      tone({ freq: f, peak: 0.18, attack: 0.003, decay: 0.16, at: i * 0.055, bus: "feedback" }));
    hiss({ freq: 6000, type: "highpass", peak: 0.05, attack: 0.02, decay: 0.18, bus: "feedback" });
  },
  illegal() {
    tone({ type: "square", freq: 98, peak: 0.2, attack: 0.002, decay: 0.09, bus: "feedback",
      filter: { type: "lowpass", freq: 380 } });
    hiss({ freq: 600, q: 1, peak: 0.12, decay: 0.04, bus: "feedback" });
  },
  win() {
    [261.63, 329.63, 392.0, 523.25].forEach((f, i) => {
      tone({ freq: f, peak: 0.12, attack: 0.008, decay: 0.9, at: i * 0.04, bus: "feedback" });
      tone({ type: "triangle", freq: f, peak: 0.07, attack: 0.008, decay: 0.9, at: i * 0.04, bus: "feedback" });
    });
  },
  loss() {
    [220, 174.61, 146.83].forEach((f, i) => tone({ type: "triangle", freq: f, peak: 0.16, attack: 0.01,
      decay: 0.5, at: i * 0.18, bus: "feedback", filter: { type: "lowpass", freq: 1400 } }));
  },
  draw() {
    tone({ freq: 293.66, peak: 0.12, attack: 0.01, decay: 0.7, bus: "feedback" });
    tone({ freq: 440, peak: 0.12, attack: 0.01, decay: 0.7, bus: "feedback" });
  },
  stamp() {
    hiss({ freq: 900, type: "lowpass", peak: 0.35, decay: 0.09, bus: "ui" });
    tone({ freq: 80, peak: 0.3, decay: 0.06, bus: "ui" });
  },
  correct(streak = 0) {
    const k = Math.pow(2, Math.min(streak, 12) / 12);
    tone({ freq: 880 * k, to: 1320 * k, glide: 0.04, peak: 0.25, attack: 0.003, decay: 0.18, bus: "feedback" });
    hiss({ freq: 1900, q: 4.5, peak: 0.33, decay: 0.048, bus: "feedback" });
    if (streak === 5 || streak === 10) this.promote();
  },
  wrong() {
    tone({ type: "sawtooth", freq: 155, peak: 0.07, attack: 0.005, decay: 0.22, bus: "feedback",
      filter: { type: "lowpass", freq: 700 } });
    tone({ type: "sawtooth", freq: 160, peak: 0.07, attack: 0.005, decay: 0.22, bus: "feedback",
      filter: { type: "lowpass", freq: 700 } });
  },
  deviation() {
    tone({ type: "triangle", freq: 1200, peak: 0.12, decay: 0.06, bus: "feedback" });
    tone({ type: "triangle", freq: 900, peak: 0.12, decay: 0.06, at: 0.05, bus: "feedback" });
  },
  page() { hiss({ freq: 3500, q: 0.8, peak: 0.06, attack: 0.01, decay: 0.14, bus: "ui" }); },
  whoosh() { hiss({ freq: 300, q: 1.2, peak: 0.06, attack: 0.12, decay: 0.28, sweepTo: 900, sweep: 0.4, bus: "ui" }); },
  sweep() {
    tone({ freq: 1200, peak: 0.05, decay: 0.06, bus: "ui" });
    hiss({ freq: 400, q: 1.2, peak: 0.04, decay: 0.3, sweepTo: 2400, sweep: 0.3, bus: "ui" });
  },
  tick() { tone({ freq: 2400, peak: 0.04, attack: 0.001, decay: 0.008, bus: "ui" }); },
  lowTime() { tone({ type: "triangle", freq: 1568, peak: 0.08, attack: 0.002, decay: 0.05, bus: "feedback" }); },
  // ---- imza anlari (ui/fx.js). Hepsi kisa, hepsi sessiz ayarina uyar (tone/hiss kontrol eder).
  /** Dusmani okuma: yukselen tarama ve tek bir "kilit" bip'i. */
  scan() {
    hiss({ freq: 500, q: 2.5, peak: 0.07, attack: 0.04, decay: 0.42, sweepTo: 3200, sweep: 0.45, bus: "ui" });
    tone({ type: "sine", freq: 1320, peak: 0.07, attack: 0.004, decay: 0.09, at: 0.46, bus: "ui" });
  },
  /** Tahmin sonucu: isabet iki nota yukari, yakin tek nota, iska asagi kayan bas. */
  reveal(kind = "hit") {
    if (kind === "hit") {
      tone({ freq: 784, peak: 0.16, decay: 0.14, bus: "feedback" });
      tone({ freq: 1175, peak: 0.16, decay: 0.22, at: 0.07, bus: "feedback" });
    } else if (kind === "near") {
      tone({ type: "triangle", freq: 880, peak: 0.14, decay: 0.2, bus: "feedback" });
    } else {
      tone({ type: "triangle", freq: 330, to: 220, glide: 0.18, peak: 0.16, decay: 0.24, bus: "feedback",
        filter: { type: "lowpass", freq: 1600 } });
    }
  },
  /** Puan degisimi: artista kisa tikirti dizisi, azalista tek pes tik. */
  points(delta = 1) {
    if (delta > 0) {
      for (let i = 0; i < 3; i++) tone({ freq: 2093 + i * 220, peak: 0.035, attack: 0.001, decay: 0.03, at: i * 0.05, bus: "ui" });
    } else if (delta < 0) {
      tone({ freq: 523, to: 392, glide: 0.08, peak: 0.08, decay: 0.12, bus: "ui" });
    }
  },
  /** Alarm: iki tonlu kisa uyari, siren degil. */
  alarm() {
    [0, 0.16].forEach((at, i) => tone({ type: "square", freq: i ? 659 : 880, peak: 0.07, attack: 0.004, decay: 0.12, at,
      bus: "feedback", filter: { type: "lowpass", freq: 2400 } }));
  },
  /** Geri sayimin son saniyeleri. */
  countdown() { tone({ type: "triangle", freq: 1760, peak: 0.06, attack: 0.002, decay: 0.04, bus: "feedback" }); },
  /** Muhur: tok darbe, ardindan sonuca gore tek nota. */
  seal(kind = "onay") {
    this.stamp();
    const f = kind === "hasim" ? 196 : kind === "dikkat" ? 330 : 523;
    tone({ type: "triangle", freq: f, peak: 0.12, attack: 0.01, decay: 0.5, at: 0.06, bus: "feedback" });
  },
  /** Bolge ele gecirme: alcak bir dalga ve parlak bir kapanis. */
  territory() {
    hiss({ freq: 220, q: 1.4, peak: 0.08, attack: 0.08, decay: 0.4, sweepTo: 1400, sweep: 0.35, bus: "ui" });
    tone({ freq: 392, peak: 0.12, attack: 0.01, decay: 0.3, at: 0.25, bus: "feedback" });
    tone({ freq: 587, peak: 0.1, attack: 0.01, decay: 0.4, at: 0.33, bus: "feedback" });
  },
  /** Dikkat: tek yumusak "ping". */
  attention() { tone({ freq: 1568, peak: 0.07, attack: 0.003, decay: 0.18, bus: "ui" }); },
  preview() {
    this.move({ piece: "n", to: "f3" });
    setTimeout(() => this.capture({ to: "d5", own: false }), 260);
    setTimeout(() => this.check(), 560);
  },
};

let lastTick = 0;
export function scrubTick() {
  const now = performance.now();
  if (now - lastTick < 30) return;
  lastTick = now;
  sound.tick();
}

// ---------------------------------------------------------------- oda sesi
// Istege bagli, cok kisik ortam: iki alcak sinus (havalandirma ugultusu) + filtreli hava
// gurultusu, yavas bir nefesle. Varsayilan kapali; sessiz ayari ana kazanc uzerinden uyar;
// sekme gizlenince kisilir. Dosya yok, hepsi sentez.
let ambient = null;

export function setAmbient(on) {
  const c = ensure();
  if (!c) return;
  const now = c.currentTime;
  if (on && !ambient) {
    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, now);
    out.gain.exponentialRampToValueAtTime(document.hidden ? 0.0001 : 0.05, now + 2.5);
    const lp = c.createBiquadFilter();
    lp.type = "lowpass"; lp.frequency.value = 420;
    const hum = [55, 82.4, 110.3].map((f, i) => {
      const o = c.createOscillator();
      o.type = "sine"; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = [0.5, 0.22, 0.12][i];
      o.connect(g).connect(lp);
      o.start();
      return o;
    });
    const air = c.createBufferSource();
    air.buffer = noise; air.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = 900; bp.Q.value = 0.6;
    const airGain = c.createGain(); airGain.gain.value = 0.06;
    air.connect(bp).connect(airGain).connect(out);
    air.start();
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = c.createGain(); lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain).connect(out.gain);
    lfo.start();
    lp.connect(out).connect(buses.ui);
    ambient = { out, nodes: [...hum, air, lfo] };
  } else if (!on && ambient) {
    const { out, nodes } = ambient;
    ambient = null;
    out.gain.cancelScheduledValues(now);
    out.gain.setValueAtTime(Math.max(0.0001, out.gain.value), now);
    out.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
    setTimeout(() => nodes.forEach((n) => { try { n.stop(); } catch { /* */ } }), 900);
  }
}

document.addEventListener("visibilitychange", () => {
  if (!ambient || !ctx) return;
  const now = ctx.currentTime;
  ambient.out.gain.cancelScheduledValues(now);
  ambient.out.gain.setValueAtTime(Math.max(0.0001, ambient.out.gain.value), now);
  ambient.out.gain.exponentialRampToValueAtTime(document.hidden ? 0.0001 : 0.05, now + 0.6);
});

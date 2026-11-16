// Alarm: gorev ve sefer oyunlarinda kazandiran bir an (mat ya da materyal) sezilince
// tahtanin ustunde sureli, acil ama engellemeyen bir serit. Cozum gonderilmez; oyuncu
// yalnizca hamlesini yapar. Hamleden sonra sonuc (bulundu mu, zamaninda mi, kazandiran
// hamle, puan) ayni seritte gorunur. Kalan sure sunucu saatinden hesaplanir: yenilemede dogru kalir.

import { h, icon } from "../ui/dom.js";
import { reduced } from "../ui/motion.js";
import { sound } from "../ui/sound.js";
import { fmtSan } from "./common.js";

const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function createAlarm() {
  const el = h("section.al", { hidden: true, "aria-live": "assertive" });
  let timer = null;
  let raisedAt = null;     // ayni alarm icin yeniden cizimi onler
  let ends = 0;

  function stop() { clearInterval(timer); timer = null; }

  function show(alarm) {
    if (raisedAt === alarm.raised_at && timer) return;
    stop();
    raisedAt = alarm.raised_at;
    // Kalan sure: sunucunun soyledigi kalan, istemcinin simdiki zamanina eklenir.
    ends = performance.now() + Math.max(0, Number(alarm.remaining_ms) || 0);
    const time = h("b.al-time.mono", { role: "timer", "aria-live": "off" });
    const bar = h("progress.al-bar", { max: alarm.deadline_ms || 30000, value: alarm.remaining_ms || 0, "aria-hidden": "true" });
    const status = h("span.small");
    el.className = `al al-${alarm.kind}${reduced() ? "" : " al-pulse"}`;
    el.replaceChildren(
      h("div.al-head", {}, icon("bolt", "sm"), h("b", {}, alarm.kind_tr || "Alarm"), h("span.grow"), icon("clock", "sm"), time),
      h("p.al-text", {}, alarm.text),
      bar,
      status);
    el.hidden = false;
    const tick = () => {
      const left = ends - performance.now();
      time.textContent = clock(left);
      bar.value = Math.max(0, left);
      if (left <= 0) {
        status.textContent = "Süre doldu. Yine de bulursan hamleni oyna; zamanında sayılmaz.";
        el.classList.add("al-late");
        el.classList.remove("al-pulse");
        stop();
      } else {
        status.textContent = "Hamleni yap: hiçbir şey engellenmedi, saat de işliyor.";
      }
    };
    tick();
    timer = setInterval(tick, 250);
    sound.page();
  }

  function result(r) {
    stop();
    raisedAt = null;
    const good = r.solved && r.in_time;
    const delta = r.intel_delta ?? 0;
    el.className = `al al-result ${good ? "al-good" : r.solved ? "al-late" : "al-miss"}`;
    el.replaceChildren(
      h("div.al-head", {}, icon(good ? "check" : "close", "sm"),
        h("b", {}, good ? "Alarm: buldun, zamanında" : r.solved ? "Alarm: buldun ama süre dolmuştu" : "Alarm: kazandıran hamle kaçtı"),
        h("span.grow"),
        h("span.mono", {}, `${delta > 0 ? "+" : ""}${delta} puan`)),
      h("p.al-text", {}, r.solution_san ? ["Kazandıran hamle: ", h("b", {}, fmtSan(r.solution_san)),
        r.line_san?.length > 1 ? ` (devam: ${r.line_san.slice(1, 4).map(fmtSan).join(" ")})` : ""] : null),
      r.explanation ? h("p.small", {}, r.explanation) : null,
      h("button.btn.sm.ghost", { onclick: () => { el.hidden = true; } }, icon("close", "sm"), "Kapat"));
    el.hidden = false;
    if (good) sound.correct(2); else sound.wrong();
  }

  return {
    el,
    /** Oyun durumu: acik alarm varsa gosterir; yoksa (ve sonuc gosterilmiyorsa) gizler. */
    onState(state) {
      const alarm = state.status === "active" ? state.alarm : null;
      if (alarm) show(alarm);
      else if (!el.classList.contains("al-result")) { stop(); raisedAt = null; el.hidden = true; }
    },
    /** Hamle yaniti: alarm sonucu varsa gosterilir. */
    onReply(next) { if (next.alarm_result) result(next.alarm_result); },
    /** Yeni hamleden once eski sonuc kapanir. */
    beforeMove() { if (el.classList.contains("al-result")) { el.hidden = true; el.classList.remove("al-result"); } },
    destroy() { stop(); el.remove(); },
  };
}

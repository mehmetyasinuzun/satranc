// Alarm: gorev ve sefer oyunlarinda kazandiran bir an (mat ya da materyal) sezilince
// tahtanin ustunde sureli, acil ama engellemeyen bir serit. Cozum gonderilmez; oyuncu
// yalnizca hamlesini yapar. Hamleden sonra sonuc (bulundu mu, zamaninda mi, kazandiran
// hamle, puan) ayni seritte gorunur. Kalan sure sunucu saatinden hesaplanir: yenilemede dogru kalir.

import { h, icon } from "../ui/dom.js";
import * as fx from "../ui/fx.js";
import { sound } from "../ui/sound.js";
import { fmtSan } from "./common.js";

export function createAlarm() {
  const el = h("section.al", { hidden: true, "aria-live": "assertive" });
  let effect = null;       // fx.alarm tutamaci (halka, kenar parlamasi, son 5 sn atimi)
  let raisedAt = null;     // ayni alarm icin yeniden cizimi onler

  function stop() { effect?.cancel(); effect = null; }

  function show(alarm) {
    if (raisedAt === alarm.raised_at && effect) return;
    stop();
    raisedAt = alarm.raised_at;
    const status = h("span.small.al-status", {}, "Hamleni yap: hiçbir şey engellenmedi, saat de işliyor.");
    el.className = `al al-${alarm.kind}`;
    el.replaceChildren(
      h("div.al-head", {}, h("span.al-ring", { "data-fx-ring": "" }),
        h("div.al-titles", {}, h("b", {}, alarm.kind_tr || "Alarm"), h("p.al-text", {}, alarm.text))),
      status);
    el.hidden = false;
    // Kalan sure sunucudan gelir: yenilemede dogru sure kalir. Sayac fx.alarm'in halkasidir.
    const seconds = Math.max(1, Math.round((Number(alarm.remaining_ms) || 0) / 1000));
    if ((Number(alarm.remaining_ms) || 0) <= 0) {
      el.classList.add("al-late");
      status.textContent = "Süre doldu. Yine de bulursan hamleni oyna; zamanında sayılmaz.";
      return;
    }
    effect = fx.alarm(el, { seconds, onExpire: () => {
      el.classList.add("al-late");
      status.textContent = "Süre doldu. Yine de bulursan hamleni oyna; zamanında sayılmaz.";
    } });
  }

  function result(r) {
    // Tehdit cevaplandi: halka durur (bulunduysa sakin kapanir), sonuc ayni bantta.
    if (effect) { if (r.solved) effect.resolve(); else effect.cancel(); effect = null; }
    raisedAt = null;
    const good = r.solved && r.in_time;
    const paid = typeof r.intel_delta === "number";   // puan yalnizca seferde
    const delta = r.intel_delta ?? 0;
    const pts = h("b.mono.al-points", {}, "0");
    el.className = `al al-result ${good ? "al-good" : r.solved ? "al-late" : "al-miss"}`;
    el.replaceChildren(
      h("div.al-head", {}, icon(good ? "check" : "close", "sm"),
        h("b", {}, good ? "Alarm: buldun, zamanında" : r.solved ? "Alarm: buldun ama süre dolmuştu" : "Alarm: kazandıran hamle kaçtı"),
        h("span.grow"), paid ? [pts, h("span.small", {}, "puan")] : null),
      h("p.al-text", {}, r.solution_san ? ["Kazandıran hamle: ", h("b", {}, fmtSan(r.solution_san)),
        r.line_san?.length > 1 ? ` (devam: ${r.line_san.slice(1, 4).map(fmtSan).join(" ")})` : ""] : null),
      r.explanation ? h("p.small", {}, r.explanation) : null,
      h("button.btn.sm.ghost", { onclick: () => { el.hidden = true; } }, icon("close", "sm"), "Kapat"));
    el.hidden = false;
    effect = fx.countTo(pts, delta, { from: 0, delta: false, format: (n) => `${n > 0 ? "+" : ""}${Math.round(n)}` });
    fx.feedback(el, good, { sound: false });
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

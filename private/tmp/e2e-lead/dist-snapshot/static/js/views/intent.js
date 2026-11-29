// Plan beyani paneli: acilistan sonra oyuncu bir kisa ve bir uzun vadeli plan
// secer; oyun boyunca her hamlenin bu plana uyup uymadigi isaretlenir.
// Secenekler ve olcum sunucudan (core/intent.py) gelir; panel yalnizca gosterir.

import { h, icon } from "../ui/dom.js";
import { sound } from "../ui/sound.js";
import { animate, reduced } from "../ui/motion.js";

const HORIZONS = [
  ["short", "Kısa vade", "2–4 hamlede sonuç veren iş", "target"],
  ["long", "Uzun vade", "Oyunun yapısını belirleyen plan", "flag"],
];

const VERDICT = {
  true: ["fit", "Plana uydu", "check"],
  false: ["miss", "Plana uymadı", "close"],
  null: ["neutral", "Sayılmadı", "clock"],
};

/**
 * board: Board (setArrows ile onizleme cizer)
 * onDeclare({ short, long }): oyuncu iki plani onayladiginda
 * onRedeclare(): "Yeniden beyan et" icin taze secenek istegi (yoksa son secenekler kullanilir)
 */
export function createIntent({ board, onDeclare, onRedeclare = null }) {
  const body = h("div.in-body");
  const el = h("section.in-panel", { "aria-label": "Plan beyanı" }, body);
  let alive = true;
  let offered = null;
  let picked = { short: null, long: null };
  let declared = null;
  let tally = freshTally();
  let drawn = false;

  function freshTally() {
    return { short: { fit: 0, miss: 0, neutral: 0, last: null, info: null },
      long: { fit: 0, miss: 0, neutral: 0, last: null, info: null } };
  }

  function preview(items) {
    const shapes = items.filter(Boolean).flatMap((it) => (it.shapes || []).map((s) => ({ ...s, draw: true })));
    board?.setArrows(shapes);
    drawn = shapes.length > 0;
  }

  function clearPreview() {
    if (drawn) board?.setArrows([]);
    drawn = false;
  }

  // ---------------------------------------------------------------- secim

  function card(item) {
    const active = picked[item.horizon]?.key === item.key;
    return h(`button.in-card${active ? ".in-active" : ""}`, {
      type: "button", "aria-pressed": active ? "true" : "false", dataset: { key: item.key },
      onclick: () => choose(item), onmouseenter: () => preview([item]), onfocus: () => preview([item]),
      onmouseleave: () => preview([picked.short, picked.long]),
    },
    h("b.in-card-title", {}, item.title),
    h("ul.in-why", {}, (item.why || []).map((w) => h("li", {}, w))),
    item.steps?.length ? h("ol.in-steps", {}, item.steps.map((s) => h("li", {}, s))) : null);
  }

  function choose(item) {
    picked = { ...picked, [item.horizon]: item };
    sound.tick();
    renderOffer();
    preview([picked.short, picked.long]);
  }

  function ready() {
    return HORIZONS.every(([key]) => !offered[key]?.length || picked[key]);
  }

  function renderOffer() {
    const empty = !offered.short?.length && !offered.long?.length;
    body.replaceChildren(
      h("div.in-head", {}, h("span.micro", {}, "Plan beyanı"),
        h("span.in-hint", {}, "Kartın üstüne gel: plan tahtada çizilir.")),
      h("p.in-note", {}, offered.note || "Bir kısa ve bir uzun vadeli plan seç."),
      ...(empty ? [] : HORIZONS.map(([key, label, sub, ic]) => h("div.in-group", {},
        h("div.in-group-head", {}, icon(ic, "sm"), h("b", {}, label), h("span.in-sub", {}, sub)),
        offered[key]?.length
          ? h("div.in-cards", {}, offered[key].map(card))
          : h("p.in-sub", {}, "Bu vade için ölçülebilir bir plan yok.")))),
      empty ? null : h("div.in-actions", {},
        h("button.btn.sm.primary", { type: "button", disabled: !ready(), onclick: confirm },
          icon("stamp", "sm"), "Planı beyan et"),
        h("span.in-sub", {}, ready() ? "Hamlelerin bu planlara göre işaretlenecek." : "Her vadeden bir plan seç.")),
    );
  }

  function confirm() {
    if (!ready()) return;
    const choice = { short: picked.short, long: picked.long };
    sound.page();
    setDeclared(choice);
    onDeclare?.(choice);
  }

  // ---------------------------------------------------------------- oyun ici

  function row([key, label, , ic]) {
    const item = declared?.[key];
    if (!item) return null;
    const t = tally[key];
    const measured = t.fit + t.miss;
    const verdict = t.last ? VERDICT[String(t.last.fits)] : null;
    const info = t.info;
    const state = info ? (info.achieved ? ".in-done" : info.valid === false ? ".in-stale" : "") : "";
    return h(`div.in-row${state}`, { dataset: { horizon: key } },
      h("div.in-row-head", {}, icon(ic, "sm"), h("span.micro", {}, label),
        h("span.in-score.mono", { title: "Plana uyan hamle / ölçülen hamle" }, measured ? `${t.fit}/${measured}` : "–")),
      h("b.in-row-title", {}, item.title),
      h("div.in-tally", {},
        h("span.in-pill.in-fit", {}, `uydu ${t.fit}`),
        h("span.in-pill.in-miss", {}, `uymadı ${t.miss}`),
        h("span.in-pill.in-neutral", {}, `sayılmadı ${t.neutral}`)),
      verdict ? h(`p.in-last.in-${verdict[0]}`, {}, icon(verdict[2], "sm"),
        h("span", {}, h("b", {}, `${verdict[1]}. `), t.last.reason || "")) : null,
      info && (info.achieved || info.valid === false)
        ? h(`p.in-flag${info.achieved ? ".in-fit" : ".in-miss"}`, {}, icon(info.achieved ? "check" : "hint", "sm"),
          h("span", {}, info.reason || (info.achieved ? "Plan tamamlandı." : "Plan artık geçerli değil.")))
        : null);
  }

  function renderDeclared() {
    const stale = HORIZONS.some(([key]) => tally[key].info && (tally[key].info.valid === false || tally[key].info.achieved));
    body.replaceChildren(
      h("div.in-head", {}, h("span.micro", {}, "Beyan edilen plan")),
      ...HORIZONS.map(row),
      h("div.in-actions", {},
        h("button.btn.sm.ghost", { type: "button", onclick: () => (drawn ? clearPreview() : preview([declared.short, declared.long])) },
          icon("eye", "sm"), "Planı tahtada göster"),
        h(`button.btn.sm${stale ? ".primary" : ".ghost"}`, { type: "button", onclick: redeclare },
          icon("undo", "sm"), "Yeniden beyan et")),
    );
  }

  function redeclare() {
    if (onRedeclare) { onRedeclare(); return; }
    if (offered) offer(offered);
  }

  function setDeclared(next) {
    declared = { short: next?.short || null, long: next?.long || null };
    picked = { ...declared };
    tally = freshTally();
    clearPreview();
    renderDeclared();
  }

  function mark(result) {
    if (!declared || !result) return;
    const key = result.horizon;
    if (!tally[key]) return;
    const [kind] = VERDICT[String(result.fits ?? null)];
    tally[key][kind] += 1;
    tally[key].last = result;
    renderDeclared();
    const target = body.querySelector(`.in-row[data-horizon="${key}"] .in-last`);
    if (target && !reduced()) animate(target, [{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
  }

  function invalidate(info) {
    if (!declared || !info) return;
    const keys = info.horizon ? [info.horizon] : HORIZONS.map(([key]) => key);
    keys.forEach((key) => { if (tally[key]) tally[key].info = info; });
    renderDeclared();
  }

  function offer(options) {
    offered = options || { short: [], long: [] };
    declared = null;
    picked = { short: null, long: null };
    clearPreview();
    renderOffer();
    if (!reduced()) animate(body, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  }

  return {
    el,
    offer(options) { if (alive) offer(options); },
    setDeclared(next) { if (alive) setDeclared(next); },
    mark(result) { if (alive) mark(result); },
    invalidate(info) { if (alive) invalidate(info); },
    get declared() { return declared; },
    destroy() { alive = false; clearPreview(); el.remove(); },
  };
}

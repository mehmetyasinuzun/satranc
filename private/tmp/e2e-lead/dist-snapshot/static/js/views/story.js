// Anlati ekran parcalari: bolum gezintisi, bolum dosyasi, ana hat yolu, yan gorevler,
// acik dosyalar panosu, gorev dosyasindaki iki belge (SENARYO = kurgu, ISTIHBARAT NOTU = kaynakli
// bilgi) ve "bolum kapandi" anı. Veri: GET /api/campaign (chapters, cases_board) ve
// GET /api/campaign/missions/{key} (scenario, intel). Kurgu ile gercek her zaman ayri gorunur.

import { h, icon } from "../ui/dom.js";
import { animate, reduced, token, tokenMs } from "../ui/motion.js";
import { href, navigate } from "../core/router.js";
import * as fx from "../ui/fx.js";
import { ttpChip, tacticBadge } from "./ttp.js";

const STATUS = { locked: "Kilitli", open: "Açık", cleared: "Kapandı" };
const M_STATUS = { locked: "Kilitli", available: "Sıradaki", won: "Kazanıldı" };
const pad = (n) => String(n).padStart(2, "0");
const period = (c) => (c.period ? `${c.period.from}–${c.period.to}` : "Başlangıç");

// ---------------------------------------------------------------- bolum gezintisi

/** Bölüm şeridi: kapanmış dosyalar yeniden açılır, kilitliler neyin açacağını söyler. */
export function chapterNav(chapters, selected, onPick) {
  const nav = h("nav.ch-nav", { "aria-label": "Bölümler" });
  for (const c of chapters) {
    const b = h(`button.ch-tab.s-${c.status}`, {
      type: "button", "data-key": c.key, "aria-pressed": String(c.key === selected),
      "aria-label": `Bölüm ${c.number}: ${c.title}, ${period(c)}, ${STATUS[c.status].toLocaleLowerCase("tr-TR")}${c.status === "locked" && c.requirement ? `. ${c.requirement}` : ""}`,
      title: c.status === "locked" ? c.requirement || "" : "",
      onclick: () => onPick(c.key),
    },
    h("span.ch-no.mono", { "aria-hidden": "true" }, pad(c.number)),
    h("span.ch-tt", {}, h("b", {}, c.title), h("small", {}, period(c))),
    h("span.ch-st", { "aria-hidden": "true" }, c.status === "cleared" ? icon("check", "sm") : c.status === "locked" ? icon("lock", "sm") : h("i.ch-dot")),
    h("span.ch-bar", { "aria-hidden": "true" }, h("i", { style: { transform: `scaleX(${c.main_total ? c.main_won / c.main_total : 0})` } })));
    nav.appendChild(b);
  }
  return nav;
}

// ---------------------------------------------------------------- bolum dosyasi

function sourceLinks(sources = []) {
  if (!sources.length) return null;
  return h("span.st-src", {}, "Kaynak: ", sources.slice(0, 3).map((s, i) => [i ? ", " : "",
    s.url ? h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", lang: "en" }, s.name || s.url) : h("span", { lang: "en" }, s.name)]));
}

function factList(facts = []) {
  if (!facts.length) return null;
  return h("ul.st-facts", {}, facts.map((f) => h("li", {},
    h("span", {}, f.text), f.quote ? h("q.st-quote", { lang: "en" }, f.quote) : null, sourceLinks(f.sources))));
}

/** Bölümün başlığı, dersi, brifingi ve kaynaklı gerçekleri. */
export function chapterHead(c, { current = false } = {}) {
  const stamp = c.status === "cleared" ? h("span.ch-stamp.closed", {}, "Dosya kapandı")
    : c.status === "locked" ? h("span.ch-stamp.locked", {}, "Kilitli") : current ? h("span.ch-stamp.open", {}, "Açık dosya") : null;
  return h(`section.ch-head.s-${c.status}`, { "aria-label": `Bölüm ${c.number}: ${c.title}` },
    h("div.ch-kicker", {}, h("span.mono", {}, `Bölüm ${pad(c.number)}`), h("span", {}, period(c)), stamp),
    h("h2.ch-title", {}, c.title),
    c.lesson?.title ? h("div.ch-lesson", {}, h("span.micro", {}, "Bu bölümün dersi"), h("b", {}, c.lesson.title), h("p", {}, c.lesson.text)) : null,
    c.briefing ? h("p.ch-brief", {}, c.briefing) : null,
    c.status === "locked" && c.requirement ? h("div.notice.warn", {}, icon("lock", "sm"), h("div", {}, c.requirement)) : null,
    c.facts?.length ? h("details.ch-facts", { open: c.facts.length <= 2 || null }, h("summary", {}, `Kayıtlı bilgi (${c.facts.length})`), factList(c.facts)) : null,
    h("div.ch-progress", {}, h("span.micro", {}, "Ana hat"), h("span.mono", {}, `${c.main_won}/${c.main_total}`),
      c.optional_total ? h("span.small.faint", {}, ` · yan görev ${c.optional_won}/${c.optional_total}`) : null));
}

// ---------------------------------------------------------------- ana hat ve yan gorevler

const year = (m) => (m.timeline?.year ? h("span.st-year.mono", { title: m.timeline.source?.name || "" }, String(m.timeline.year)) : null);

/** Ana hat: izlenecek yol; sıradaki görev belirgin. */
export function mainPath(c, { regionName = (k) => k, current = null } = {}) {
  const steps = (c.main || []).map((m, i) => {
    const next = m.key === current || (m.status === "available" && !current);
    return h(`li.ch-step.s-${m.status}${next ? ".next" : ""}`, {},
      h("span.ch-node", { "aria-hidden": "true" }, m.status === "won" ? icon("check", "sm") : h("span.mono", {}, pad(i + 1))),
      h("div.ch-step-body", {},
        h("div.ch-step-meta", {}, h("span.cp-status", {}, next ? "Sıradaki" : M_STATUS[m.status] || m.status), h("span", {}, regionName(m.region)), year(m)),
        h("b.ch-step-title", {}, m.title),
        h("div.small.faint", {}, "Düşman: ", h("a", { href: href("dusmanlar", [m.adversary]), lang: "en" }, m.adversary_name), ` · ${m.kind_tr} · ödül +${m.reward}`),
        m.status !== "locked"
          ? h("button.btn.sm" + (next ? ".primary" : ""), { type: "button", onclick: () => navigate("sefer", ["gorev", m.key]) },
            m.status === "won" ? "Dosyayı aç" : "Görev dosyası", next ? h("span.kbd", {}, "⏎") : null)
          : h("p.small.faint", {}, icon("lock", "sm"), " ", m.requirement || "Önceki görevi kazan.")));
  });
  return h("section.ch-path", { "aria-label": "Ana hat" }, h("h3.ch-h", {}, "Ana hat", h("small", {}, "sırayla açılır")), h("ol.ch-steps", {}, steps));
}

/** Yan görevler: haritada yan işaretler, burada kısa satırlar. */
export function optionalList(c, { regionName = (k) => k } = {}) {
  const list = c.optional || [];
  if (!list.length) return null;
  return h("section.ch-side", { "aria-label": "Yan görevler" },
    h("h3.ch-h", {}, "Yan görevler", h("small", {}, "bölüm açılınca hepsi açık · puan verir, bölüm açmaz")),
    h("ul.ch-ops", {}, list.map((m) => h(`li.ch-op.s-${m.status}`, {},
      h("button.ch-op-btn", { type: "button", disabled: m.status === "locked" || null, onclick: () => navigate("sefer", ["gorev", m.key]) },
        h("span.ch-op-code.mono", {}, (regionName(m.region, true) || "").slice(0, 2).toUpperCase() || "—"),
        h("span.ch-op-tt", {}, h("b", {}, m.adversary_name), h("small", {}, `${m.kind_tr} · +${m.reward}`)),
        year(m),
        h("span.ch-op-st", {}, m.status === "won" ? icon("check", "sm") : m.status === "locked" ? icon("lock", "sm") : null))))));
}

// ---------------------------------------------------------------- acik dosyalar

/** Atfedilmemiş gruplar panosu: yer değil; bölümler açıldıkça dosyalar açılır. */
export function casesBoard(board, chapters) {
  if (!board) return null;
  const open = (board.missions || []).filter((m) => m.status !== "locked");
  const byChapter = new Map(chapters.map((c) => [c.key, c]));
  const shown = open.slice(0, 12);
  return h("section.cb", { id: "acik-dosyalar", "aria-label": board.title },
    h("header.cb-head", {},
      h("div", {}, h("span.micro", {}, "Atıfsız gruplar · bir yer değil"), h("h3.cb-title", {}, board.title)),
      h("div.cb-count", {}, h("b.mono", {}, String(board.unlocked)), h("small", {}, `/ ${board.total} dosya açık · ${board.won} kapandı`))),
    h("p.cb-text", {}, board.text),
    h("div.cb-grid", { "aria-hidden": "true" }, Array.from({ length: board.total }, (_, i) =>
      h(`i.${i < board.won ? "won" : i < board.unlocked ? "open" : "shut"}`))),
    shown.length ? h("ul.cb-list", {}, shown.map((m) => h(`li.s-${m.status}`, {},
      h("button.cb-item", { type: "button", onclick: () => navigate("sefer", ["gorev", m.key]) },
        h("span.mono", {}, m.adversary), h("b", { lang: "en" }, m.adversary_name),
        h("small", {}, `${byChapter.get(m.chapter)?.title || ""}${m.timeline?.year ? ` · ${m.timeline.year}` : ""}`),
        m.status === "won" ? icon("check", "sm") : null))))
      : h("p.small.faint", {}, "Henüz açık dosya yok: ilk dosyalar 1. bölümle birlikte açılır."),
    open.length > shown.length ? h("p.small.faint", {}, `+${open.length - shown.length} açık dosya daha · bölüm panelinden ulaşılır`) : null);
}

// ---------------------------------------------------------------- gorev dosyasi belgeleri

/** SENARYO: kurgu. Farklı belge dili (mor, kesikli, eğik damga), gerçek bilgi içermez. */
export function fictionDoc(scenario) {
  if (!scenario?.text) return null;
  return h("article.mf-doc.mf-fiction", { "aria-label": "Senaryo: kurgu" },
    h("header.mf-head", {}, h("span.mf-label", {}, scenario.label || "Olay dosyası · SENARYO (kurgu)"), h("span.mf-stamp", { "aria-hidden": "true" }, "Senaryo · kurgu")),
    h("p.mf-text", {}, scenario.text),
    scenario.analogy ? h("p.mf-analogy", {}, h("span.mf-tag", {}, "Benzetme"), scenario.analogy) : null,
    scenario.disclaimer ? h("p.mf-disclaimer", {}, scenario.disclaimer) : null);
}

/** İSTİHBARAT NOTU: kaynaklı gerçek. Düz kenar, kaynak bağlantıları, teknik kimlikleri. */
export function intelDoc(intel) {
  if (!intel) return null;
  return h("article.mf-doc.mf-intel", { "aria-label": "İstihbarat notu: kayıtlı bilgi" },
    h("header.mf-head", {}, h("span.mf-label", {}, intel.label || "İstihbarat notu · KAYITLI BİLGİ"), h("span.mf-stamp", { "aria-hidden": "true" }, "Kaynaklı")),
    intel.note ? h("p.mf-note", {}, intel.note) : null,
    factList(intel.facts),
    intel.techniques?.length ? h("div.mf-techs", {}, h("span.micro", {}, "ATT&CK teknikleri"),
      h("ul", {}, intel.techniques.map((t) => h("li", {},
        ttpChip(t, { why: t.why || null }),
        (t.tactics || []).length ? h("span.mf-tactics", {}, t.tactics.map((x) => tacticBadge(x))) : null,
        t.why ? h("span.small", {}, ` · ${t.why}`) : null, sourceLinks(t.sources))))) : null,
    intel.attribution ? h("p.mf-attr", {}, intel.attribution) : null);
}

// ---------------------------------------------------------------- bolum kapandi

/**
 * Bölüm kapandı anı: harita üstünde mühür + sonraki bölümün dosyası açılır. Kısa (~2,6 sn), tıklayınca geçer.
 * host: haritanın sahnesi (göreli konumlu); onNext: sonraki bölüme geçiş (harita ve panel).
 */
export function chapterClosed(host, closed, next, { onNext } = {}) {
  const layer = h("div.ch-closed", { role: "status", "aria-live": "polite" },
    h("div.ch-closed-card", {},
      h("span.micro", {}, `Bölüm ${pad(closed.number)} · ${period(closed)}`),
      h("b.ch-closed-title", {}, closed.title),
      h("div.ch-closed-seal"),
      next ? h("p.ch-closed-next", {}, "Yeni dosya açıldı: ", h("b", {}, `Bölüm ${pad(next.number)} · ${next.title}`)) : h("p.ch-closed-next", {}, "Tüm bölümler kapandı.")));
  host.appendChild(layer);
  const seal = fx.seal(layer.querySelector(".ch-closed-seal"), { text: "Kapandı", ring: "Durum Odası · Bölüm dosyası", kind: "onay" });
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    seal.cancel?.();
    // Katman once kalkar, sonraki bolum bir sonraki karede kurulur (iki agir is ayni karede birikmesin).
    const end = () => { layer.remove(); requestAnimationFrame(() => setTimeout(() => onNext?.(), 0)); };
    if (reduced()) { end(); return; }
    const out = animate(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: tokenMs("--t-view", 320), easing: token("--e-accel"), fill: "forwards" });
    if (out) out.onfinish = end; else end();
    setTimeout(() => { if (layer.isConnected) end(); }, tokenMs("--t-view", 320) + 200);
  };
  layer.addEventListener("click", finish);
  if (!reduced()) {
    animate(layer, [{ opacity: 0 }, { opacity: 1 }], { duration: tokenMs("--t-base", 180) });
    animate(layer.querySelector(".ch-closed-card"), [{ opacity: 0, transform: "translateY(10px) scale(.98)" }, { opacity: 1, transform: "none" }],
      { duration: tokenMs("--t-view", 320), easing: token("--e-decel") });
  }
  setTimeout(finish, reduced() ? 2400 : 2800);
  return { finish };
}

// Istihbarat: oyunlardan CTI tarzi cikarimlar. Her yargi iki eksende:
// olasilik (iddianin dogru olma ihtimali) ve guven (dayanagin saglamligi).
// Metinlerin hepsi sunucuda olculmus sayilardan sablonla kurulur.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { store } from "../core/store.js";
import { navigate } from "../core/router.js";
import { num, pct, bandOf, plyLabel } from "../core/format.js";
import { stampIn, reduced } from "../ui/motion.js";
import { miniBoard } from "../board/extras.js";
import { keyScope, sheet, emptyState, skeleton, fmtSan } from "./common.js";
import { ttpChip } from "./ttp.js";
import { renderMatrix } from "./matrix.js";

let keys = null;
let el = null;

const STATUS = {
  indicator: ["GÖSTERGE", "hasim"], weak_signal: ["ZAYIF SİNYAL", "dikkat"],
  inconclusive: ["BELİRSİZ", ""], protective: ["RİSK DEĞİL", "onay"],
};
const TTP_STATUS = {
  new: ["YENİ", "hasim"], persistent: ["SÜREN", "dikkat"], declining: ["AZALAN", "dost"],
  closing: ["KAPANIYOR", "onay"], watch: ["İZLEMEDE", ""],
};
const CONF = { low: ["DAYANAK: AZ VERİ", "c-low"], medium: ["DAYANAK: ORTA VERİ", "c-mid"], high: ["DAYANAK: BOL VERİ", "c-high"] };

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("istihbarat");
  await render(query);
}

export async function update(args, query) {
  el.replaceChildren();
  await render(query);
}

export function unmount() { keys?.dispose(); }

async function render(query) {
  const f = { window: query.pencere ? Number(query.pencere) : null, color: query.renk || null };
  el.append(skeleton(6));
  let data;
  try {
    data = await api.get(`/api/profile/intel${qs(f)}`);
  } catch (e) {
    el.replaceChildren(emptyState("Rapor üretilemedi", e.message));
    return;
  }
  el.replaceChildren();
  const intel = data.intel || {};
  const games = data.games || {};
  el.append(header(f, data));
  if (!intel.games) {
    el.append(emptyState("Kaynak yok", "İstihbarat raporu oyunlarından kurulur. Birkaç oyun oyna ya da aktar.", [
      h("button.btn.primary", { onclick: () => navigate("oyna", [], { yeni: "1" }) }, "Oyun başlat")]));
    return;
  }
  el.append(
    blufBlock(intel),
    section("Temel yargılar", "ky", `${intel.judgments.length} yargı · etki × güvene göre sıralı`),
    judgmentsBlock(intel.judgments),
    section("Düşman dosyaları", "dossiers", "Karşılaştığın düşmanlar: sana karşı kullandıkları teknikler ve imzaları"),
    dossierBlock(intel.dossiers || [], games),
    section("Öncü göstergeler", "indicators", "Hangi koşullar hatalarından önce geliyor"),
    indicatorsBlock(intel.indicators),
    h("div.grid.cols-2", { style: { alignItems: "start" } },
      h("div", {}, section("Kim kimi cezalandırıyor", "exploitation", "Hata cezalandırma dengesi"), exploitationBlock(intel.exploitation)),
      h("div", {}, section("Saldırı zinciri", "chains", "İlk kırılmadan sonuca"), chainsBlock(intel.chains, games))),
    section("Sana karşı işleyen teknikler", "ttps", "TTP kataloğu · yeni, süren, kapanan"),
    ttpBlock(intel.ttps, games),
    section("Teknik matrisi", "matrix", "Evrelere göre düşmanın sana karşı ve senin kullandığın teknikler · tüm geçmiş"),
    matrixBlock(f),
    section("Neden kaybediyorum?", "ach", "Rakip hipotezler analizi (ACH) · en az çelişen önde"),
    achBlock(intel.ach, games),
    h("div.grid.cols-2", { style: { alignItems: "start" } },
      h("div", {}, section("Habersiz gelen hatalar", "sensors", "Sensör kapsamı"), sensorsBlock(intel.sensors)),
      h("div", {}, section("Nedeni bulunan hatalar", "attribution", "Atıf kapsamı"), attributionBlock(intel.attribution))),
    section("Ölçüm kartları", "cti", "CTI boyutları · olay sayısı ve %95 aralıkla"),
    ctiBlock(data.cti),
    methodBlock(intel),
  );
  keys.key("1", () => jump("ky"), "Temel yargılar");
  keys.key("2", () => jump("indicators"), "Öncü göstergeler");
  keys.key("3", () => jump("chains"), "Saldırı zinciri");
  keys.key("4", () => jump("ttps"), "TTP kataloğu");
  keys.key("5", () => jump("ach"), "ACH matrisi");
  if (query.bolum) setTimeout(() => jump(query.bolum), 150);
}

function jump(id) {
  document.getElementById(`intel-${id}`)?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
}

/** Tum gecmisin teknik matrisi; bir hucre secilince ornek hamleler ve oyunlarina baglanti. */
function matrixBlock(f) {
  const slot = h("div", {}, h("div.skel.w80"), h("div.skel.w60"));
  const detail = h("div.ms-mx-detail.chips");
  api.get(`/api/profile/matrix${qs({ window: f.window, color: f.color })}`).then((data) => {
    slot.replaceChildren(renderMatrix(data, {
      hideEmptyRows: true,
      onCell: (c) => detail.replaceChildren(
        ...[["red", "Düşman"], ["blue", "Sen"]].flatMap(([side, who]) => (c[`${side}_examples`] || []).slice(0, 4).map((e) =>
          h(`button.chip.${side === "red" ? "hasim" : "dost"}`, { onclick: () => navigate("analiz", [String(e.game_id)], { ply: String(e.ply) }) },
            `${who} · ${plyLabel(e.ply)}${fmtSan(e.san || "")}${e.opponent ? ` · ${e.opponent}` : ""}`)))),
    }), detail);
  }).catch((e) => slot.replaceChildren(h("p.faint", {}, `Teknik matrisi alınamadı: ${e.message}`)));
  return sheet(null, [slot], { cls: "intel-mx" });
}

function section(title, id, sub = "") {
  return h("div.section-title", { id: `intel-${id}` }, h("h2", {}, title), h("div.line"), sub ? h("span.small.faint", {}, sub) : null);
}

function header(f, data) {
  const seg = (options, current, key) => {
    const wrap = h("div.seg");
    options.forEach(([value, label]) => wrap.appendChild(h("button", {
      "aria-pressed": String(String(current ?? "") === String(value)),
      onclick: () => navigate("istihbarat", [], { pencere: key === "pencere" ? value || null : f.window, renk: key === "renk" ? value || null : f.color }),
    }, label)));
    return wrap;
  };
  const p = data.profile || {};
  const stamp = h("span.stamp.small", {}, "HİZMETE ÖZEL");
  requestAnimationFrame(() => stampIn(stamp));
  return h("div.intel-head", {},
    h("div", {},
      h("div.row", {}, h("h1.view-title", {}, "İstihbarat"), stamp),
      h("div.view-sub", {}, `Kaynak: ${p.games || 0} oyun · ${p.user_moves || 0} hamle · yöntem: deterministik (Stockfish + kural) · ${store.get("profile")?.name || ""}`)),
    h("div", { style: { flex: 1 } }),
    seg([["", "Tümü"], [20, "Son 20"], [50, "Son 50"]], f.window, "pencere"),
    seg([["", "İki renk"], ["white", "Beyaz"], ["black", "Siyah"]], f.color, "renk"));
}

function blufBlock(intel) {
  return h("section.brief.intel-bluf.appear", {},
    h("div", {},
      h("div.dateline", {}, h("span.classif", {}, "ÖZET"), h("span.micro", {}, "Değerlendirme özeti · en güçlü üç yargı")),
      h("ol.bluf-list", {}, intel.bluf.map((line) => h("li", {}, line))),
      h("div.small.faint", { style: { marginTop: "10px" } },
        "Okuma: olasılık, iddianın doğru olma ihtimalidir; dayanak, kaç olaya dayandığıdır (az veri: yargı yeni oyunlarla değişebilir).")));
}

function likelihoodClass(p) {
  if (p >= 0.8) return "l-high";
  if (p >= 0.55) return "l-mid";
  if (p > 0.45) return "l-even";
  return "l-low";
}

function judgmentsBlock(items) {
  if (!items.length) return h("p.faint", {}, "Henüz yargı üretecek kadar olay yok.");
  return h("div.ky-list.stagger", {}, items.map((j) => h("section.sheet.ky", {},
    h("div.ky-head", {}, h("span.ky-id", {}, j.id), h("span.chip", {}, j.topic), h("span", { style: { flex: 1 } }),
      h(`span.lk.${likelihoodClass(j.probability)}`, { title: `P ≈ ${pct(j.probability * 100)}` }, `OLASILIK: ${j.likelihood.toLocaleUpperCase("tr-TR")}`),
      h(`span.cf.${CONF[j.confidence][1]}`, {}, CONF[j.confidence][0])),
    h("p.ky-text", {}, j.text),
    j.evidence?.length ? h("ul.ky-ev", {}, j.evidence.map((e) => h("li", {}, e))) : null,
    j.link?.section ? h("button.pill-link", { onclick: () => jump(j.link.section) }, "Kanıta git", icon("next", "sm")) : null)));
}

const THREAT = { high: ["YÜKSEK TEHDİT", "hasim"], medium: ["ORTA TEHDİT", "dikkat"], low: ["DÜŞÜK TEHDİT", "onay"] };
const PHASE_TR = { opening: "açılışta", middlegame: "orta oyunda", endgame: "finalde" };

function dossierBlock(items, games) {
  if (!items.length) return sheet(null, [h("p.faint", {}, "Henüz düşman kaydı yok.")]);
  return h("div.dossier-grid.stagger", {}, items.map((d) => {
    const [tl, tk] = THREAT[d.threat] || ["—", ""];
    const total = d.wins + d.draws + d.losses || 1;
    return h("section.sheet.actor", {},
      h("div.actor-head", {},
        h("div", {}, h("div.actor-code.mono", {}, d.codename || d.name.toLocaleUpperCase("tr-TR")),
          h("div.small.faint", { lang: "en" }, `${d.name}${d.elo ? ` · ~${d.elo}` : ""} · ${d.games} oyun`)),
        h(`span.chip${tk ? `.${tk}` : ""}`, {}, tl)),
      h("div.actor-record", {},
        h("span.w", { style: { flex: d.wins / total } }), h("span.d", { style: { flex: d.draws / total } }),
        h("span.l", { style: { flex: d.losses / total } })),
      h("div.row.between.small", {}, h("span", {}, `${d.wins} zafer · ${d.draws} berabere · ${d.losses} yenilgi`),
        d.your_accuracy != null ? h("span.faint", {}, `isabetin %${Math.round(d.your_accuracy)}`) : null),
      h("dl.kv.actor-kv", {},
        h("dt", {}, "İmza tekniği"), h("dd", {}, d.signature || "—"),
        h("dt", {}, "Kırılma"), h("dd", {}, d.breach_phase ? `çoğunlukla ${PHASE_TR[d.breach_phase] || d.breach_phase}` : "—"),
        h("dt", {}, "Seni cezalandırıyor"), h("dd", {}, d.exploits_you.n ? `%${Math.round((d.exploits_you.rate || 0) * 100)} (${d.exploits_you.k}/${d.exploits_you.n})` : "—"),
        h("dt", {}, "Sen onu cezalandırıyorsun"), h("dd", {}, d.you_exploit.n ? `%${Math.round((d.you_exploit.rate || 0) * 100)} (${d.you_exploit.k}/${d.you_exploit.n})` : "—")),
      d.ttps.length ? h("div.chips", {}, d.ttps.map((t) => h("span.intel-ttp", {},
        ttpChip({ id: t.code, name: t.label, key: t.key }, { kind: "chess" }), h("span.mono.faint", {}, ` · ${t.count}`)))) : null,
      h("button.pill-link", { onclick: () => navigate("analiz", [String(d.last_game)]) },
        `Son karşılaşma: ${games[String(d.last_game)]?.codename || `#${d.last_game}`}`, icon("next", "sm")));
  }));
}

function rateBar(rate, base, ci) {
  const pctW = (v) => `${Math.max(0, Math.min(100, (v || 0) * 100))}%`;
  return h("div.rbar", {},
    ci ? h("span.ci", { style: { left: pctW(ci[0]), width: `calc(${pctW(ci[1])} - ${pctW(ci[0])})` } }) : null,
    h("span.fill", { style: { width: pctW(rate) } }),
    base !== null && base !== undefined ? h("i.base", { style: { left: pctW(base) }, title: `taban ${pct((base || 0) * 100)}` }) : null);
}

function indicatorsBlock(ind) {
  const base = ind.base?.rate || 0;
  const rows = ind.rows.filter((r) => r.n >= 5);
  return sheet(null, [
    h("div.row.between", { style: { marginBottom: "8px" } },
      h("span.small.faint", {}, ind.note),
      h("span.small", {}, `Taban ciddi hata oranı: `, h("b.mono", {}, pct(base * 100, 1)), ` (${ind.base.k}/${ind.base.n})`)),
    h("table.data.ind-table", {},
      h("tr", {}, h("th", {}, "Koşul"), h("th", { style: { width: "34%" } }, "Ciddi hata oranı (çizgi = taban, gölge = %95 aralık)"),
        h("th.num", {}, "Olay"), h("th.num", {}, "Kat"), h("th", {}, "Durum")),
      rows.map((r) => h(`tr.st-${r.status}`, {},
        h("td", {}, r.label),
        h("td", {}, rateBar(r.rate, base, r.ci)),
        h("td.num.mono", {}, `${r.k}/${r.n}`),
        h("td.num.mono", {}, r.lift ? `${num(r.lift, 1)}×` : "—"),
        h("td", {}, h(`span.chip${STATUS[r.status][1] ? `.${STATUS[r.status][1]}` : ""}`, {}, STATUS[r.status][0]))))),
    ind.has_clock ? null : h("p.small.faint", { style: { marginTop: "8px" } },
      "Süre baskısı göstergesi, saatli oynadığın oyunlar biriktikçe tabloya eklenir."),
  ]);
}

function exploitationBlock(exp) {
  const oe = exp.opponent_exploits, ye = exp.you_exploit;
  const side = (title, r, kind, sub) => h(`div.ex-side.${kind}`, {},
    h("div.micro", {}, title),
    h("div.figure.xl", {}, r.n ? pct((r.rate || 0) * 100) : "—"),
    h("div.small.faint", {}, `${r.k}/${r.n} · %95 aralık ${pct(r.ci[0] * 100)}–${pct(r.ci[1] * 100)}`),
    rateBar(r.rate, null, r.ci),
    h("div.small", { style: { marginTop: "6px" } }, sub));
  const missed = exp.missed_punishments || [];
  return sheet(null, [
    h("div.ex-grid", {},
      side("Düşman seni cezalandırdı", oe, "hasim", "Senin ciddi hatandan sonra düşmanın, kazanma şansını en çok %5 düşüren cevabı."),
      side("Sen düşmanı cezalandırdın", ye, "dost", "Düşmanın ciddi hatasından sonra senin doğru cevabın.")),
    h("p.small", { style: { marginTop: "10px" } }, `Fark: ${exp.likelihood} düşman lehine · ${CONF[exp.confidence][0].toLocaleLowerCase("tr-TR")}`),
    missed.length ? h("div", {}, h("div.micro", { style: { margin: "12px 0 6px" } }, "Kaçırdığın cezalandırmalar"),
      h("div.examples", {}, missed.slice(0, 4).map((x) => h("div.example", { role: "link", tabindex: "0",
        onclick: () => navigate("analiz", [String(x.game_id)], { ply: x.ply }) },
      miniBoard(x.fen, { size: 140, orientation: x.color || "white", move: x.uci, best: x.best_uci }),
      h("div.mv", {}, h("span.cls-mistake", {}, `${plyLabel(x.ply)}${fmtSan(x.san)}`), x.best_san ? h("span.faint", {}, `→ ${fmtSan(x.best_san)}`) : null))))) : null,
  ]);
}

function chainsBlock(ch, games) {
  const max = Math.max(1, ...ch.stages.map((s) => s.count));
  const phaseTr = { opening: "açılış", middlegame: "orta oyun", endgame: "final" };
  return sheet(null, [
    h("div.kc", {}, ch.stages.map((s, i) => h("div.kc-stage", { title: s.detail },
      h("div.kc-bar", {}, h("span", { style: { height: `${(s.count / max) * 100}%`, animationDelay: `${i * 80}ms` } })),
      h("div.kc-n.mono", {}, String(s.count)),
      h("div.kc-l", {}, s.label),
      i < ch.stages.length - 1 ? h("div.kc-arrow", {}, "›") : null))),
    h("p.small.faint", {}, `${ch.games} oyunun ${ch.breached} tanesinde dengedeyken kırılma oldu; ${ch.clean} oyun kırılmasız.`
      + (Object.keys(ch.lost_breach_phase).length ? ` Kayıplarda ilk kırılma: ${Object.entries(ch.lost_breach_phase).map(([k, v]) => `${phaseTr[k] || k} ${v}`).join(", ")}.` : "")),
    h("div.kc-games", {}, ch.items.slice().sort((a, b) => (a.score ?? 1) - (b.score ?? 1)).map((c) => {
      const g = games[String(c.game_id)] || {};
      return h("div.kc-game", { role: "link", tabindex: "0", onclick: () => navigate("analiz", [String(c.game_id)], { ply: c.ply }) },
        h("span.code", {}, g.codename || `#${c.game_id}`),
        h("span.kc-dots", {}, ch.stages.map((s) => h(`i${c.stages[s.key] ? ".on" : ""}`, { title: s.label }))),
        h("span.mono.small", {}, `${plyLabel(c.ply)}${fmtSan(c.san)}`),
        h("span.small.faint", {}, `%${num(c.wp_before, 0)}→%${num(c.wp_after, 0)}`));
    })),
  ]);
}

function ttpBlock(tt, games) {
  if (!tt.rows.length) return sheet(null, [h("p.faint", {}, "Ciddi hatalarında belirgin bir düşman tekniği saptanmadı.")]);
  const stampCell = (status) => {
    const [label, kind] = TTP_STATUS[status];
    return h(`span.stamp.small${kind ? `.${kind === "hasim" ? "" : kind}` : ".dim"}`, { style: { transform: "rotate(-3deg)" } }, label);
  };
  const trend = (r) => {
    const max = Math.max(r.early_per_100, r.late_per_100, 0.5);
    return h("div.ttp-trend", { title: `erken ${r.early_per_100}/100 → geç ${r.late_per_100}/100 hamle` },
      h("span", { style: { height: `${(r.early_per_100 / max) * 100}%` } }),
      h("span.late", { style: { height: `${(r.late_per_100 / max) * 100}%` } }));
  };
  return h("div.grid.ttp-grid", {},
    sheet("Kırmızı · düşmanın sana karşı kullandığı", [h("table.data", {},
      h("tr", {}, h("th", {}, "Kod"), h("th", {}, "Teknik"), h("th.num", {}, "Olay"), h("th.num", {}, "Oyun"),
        h("th", {}, "Erken → geç"), h("th", {}, "Son görülme"), h("th", {}, "Durum")),
      tt.rows.map((r) => h("tr", {},
        h("td", { colspan: 2 }, ttpChip({ id: r.code, name: r.label, key: r.key }, { kind: "chess" })), h("td.num.mono", {}, String(r.count)), h("td.num.mono", {}, String(r.games)),
        h("td", {}, trend(r)),
        h("td", {}, h("button.pill-link", { onclick: () => navigate("analiz", [String(r.last.game_id)], { ply: r.last.ply }) },
          games[String(r.last.game_id)]?.codename || `#${r.last.game_id}`)),
        h("td", {}, stampCell(r.status))))),
    h("p.small.faint", { style: { marginTop: "8px" } },
      `Durum, oyunların tarih sırasına göre ilk ${tt.early_games} ve son ${tt.late_games} oyununda 100 hamle başına sıklıktan; en az 3 olay ve 6 oyun gerekir.`),
    h("div.row", { style: { marginTop: "10px" } },
      h("button.btn.sm", { onclick: () => navigate("bulmaca", [], { beceri: "tactics_defense" }) }, icon("shield", "sm"), "Kırmızı takım tatbikatı"))]),
    sheet("Mavi · senin kaçırdığın fırsatlar", [
      tt.blue.length ? h("div.stack", {}, tt.blue.map((b) => h("div.row.between", {},
        ttpChip({ id: b.code, name: b.label, key: b.key }, { kind: "chess" }), h("span.mono", {}, String(b.count)))))
        : h("p.faint.small", {}, "Kaçırılan taktik fırsat kaydı yok."),
      h("div.row", { style: { marginTop: "10px" } },
        h("button.btn.sm", { onclick: () => navigate("bulmaca", [], { beceri: "tactics_offense" }) }, icon("target", "sm"), "Mavi takım tatbikatı"))]));
}

function achBlock(ac, games) {
  if (!ac.games.length) return sheet(null, [h("p.faint", {}, "Kaybedilen ya da berabere biten, içinde dengenin yakalandığı oyun yok.")]);
  const ranking = new Map(ac.ranking.map((c, i) => [c, i + 1]));
  const sorted = ac.matrix.slice().sort((a, b) => (ranking.get(a.code) || 99) - (ranking.get(b.code) || 99));
  const cell = (v) => h(`td.ach-cell.${v}`, {}, { c: "T", i: "Ç", na: "–" }[v]);
  return sheet(null, [
    h("div.ach-wrap", {}, h("table.data.ach", {},
      h("tr", {}, h("th", {}, "#"), h("th", {}, "Hipotez"),
        ac.games.map((id) => h("th.ach-g", { title: games[String(id)]?.opening_name || "" },
          h("button.pill-link", { onclick: () => navigate("analiz", [String(id)]) }, (games[String(id)]?.codename || `#${id}`).split("·")[0]))),
        h("th.num", {}, "T"), h("th.num", {}, "Ç")),
      sorted.map((hyp) => h(`tr${hyp.testable ? "" : ".untestable"}`, {},
        h("td.mono", {}, ranking.get(hyp.code) ? String(ranking.get(hyp.code)) : "—"),
        h("td", { title: hyp.rule }, h("b", {}, `${hyp.code} `), hyp.name,
          hyp.testable ? null : h("div.small.faint", {}, `test edilemez: ${hyp.untestable_reason}`)),
        ac.games.map((id) => cell(hyp.cells[String(id)] || "na")),
        h("td.num.mono", {}, String(hyp.consistent)), h("td.num.mono", {}, String(hyp.inconsistent)))))),
    h("p.small.faint", { style: { marginTop: "8px" } }, ac.note),
  ]);
}

function sensorsBlock(sen) {
  const s = sen.silent_share;
  return sheet(null, [
    h("div.row", { style: { gap: "24px", alignItems: "baseline" } },
      h("div", {}, h("div.micro", {}, "Uyarısız kırılma"), h("div.figure", {}, s.n ? pct((s.rate || 0) * 100) : "—"),
        h("div.small.faint", {}, `${s.k}/${s.n} ciddi hata`)),
      h("div", {}, h("div.micro", {}, "Tehdide yanıt"), h("div.figure", {}, sen.dwell.median ?? "—", h("small", {}, " hamle")),
        h("div.small.faint", {}, `${sen.dwell.episodes} olay · en uzun ${sen.dwell.max ?? "—"} · 2+ hamle: ${sen.dwell.long}`))),
    rateBar(s.rate, 0.5, s.ci),
    h("p.small", { style: { marginTop: "8px" } },
      "Uyarı: önceki hamlede düşman tehdidi, şah/korumasız taş baskısı, çoklu tehdit ya da kritik an. Uyarısız hatalar 'tehdit var mı' kontrolüyle yakalanmaz; plan ve hesap derinliği ister."),
    sen.silent_examples?.length ? h("div.chips", { style: { marginTop: "8px" } }, sen.silent_examples.map((x) =>
      h("button.chip", { onclick: () => navigate("analiz", [String(x.game_id)], { ply: x.ply }) }, `${plyLabel(x.ply)}${fmtSan(x.san)} −${num(x.wp_loss, 0)}`))) : null,
  ]);
}

function attributionBlock(att) {
  return sheet(null, [
    h("div.row", { style: { gap: "24px", alignItems: "baseline" } },
      h("div", {}, h("div.micro", {}, "Atıf kapsamı"), h("div.figure", {}, pct(att.coverage * 100))),
      h("div.small.faint", {}, `${att.bad_moves} ciddi hatanın ${att.unattributed} tanesine neden atanamadı; ${att.rescued_by_reply} tanesi düşmanın cevabındaki taktikten geriye doğru atandı.`)),
    rateBar(att.coverage, 0.7, null),
    h("p.small", { style: { marginTop: "8px" } }, att.coverage < 0.7
      ? "Kapsam %70'in altında: 'pozisyonel zayıflık' gibi genel hükümler düşük güvenle okunmalı."
      : "Kapsam yeterli: bulgular büyük ölçüde somut nedenlere dayanıyor."),
    att.examples?.length ? h("div.chips", { style: { marginTop: "8px" } }, att.examples.map((x) =>
      h("button.chip", { onclick: () => navigate("analiz", [String(x.game_id)], { ply: x.ply }) }, `${plyLabel(x.ply)}${fmtSan(x.san)} −${num(x.wp_loss, 0)}`))) : null,
  ]);
}

export function ctiBlock(cti) {
  const meta = store.get("meta")?.cti_dimensions || {};
  return h("div.cti-grid.stagger", {}, Object.entries(cti || {}).map(([key, m]) => {
    const band = m.band || bandOf(m.score).key;
    const d = m.detail || {};
    const enough = d.enough !== false && m.reliable;
    const card = h(`section.sheet.cti-card${enough ? "" : ".thin"}`, {},
      h("div.row.between", {}, h("span.micro", {}, m.name), h(`span.cf.${m.confidence >= 0.7 ? "c-high" : m.confidence >= 0.4 ? "c-mid" : "c-low"}`, {},
        m.confidence_label.toLocaleUpperCase("tr-TR"))),
      h("div.row", { style: { margin: "8px 0", alignItems: "baseline" } },
        h(`span.score.band-${band}`, {}, m.score === null ? "—" : num(m.score, 0)),
        h("span.faint.small", {}, enough ? m.band_label : `${m.band_label} · yetersiz veri`)),
      d.n ? h("div.small.mono", {}, `${d.k}/${d.n} olay · %95 aralık ${pct(d.ci[0] * 100)}–${pct(d.ci[1] * 100)}`) : null,
      d.n ? rateBar(d.rate, null, d.ci) : null,
      h("p.small", { style: { marginTop: "8px" } }, m.verdict || ""),
      h("details.small.faint", {}, h("summary", {}, "Nasıl ölçülüyor"), h("p", {}, d.measure || meta[key]?.measure || ""),
        h("p", {}, d.analyst_note || meta[key]?.analyst_note || "")));
    return card;
  }));
}

function methodBlock(intel) {
  return h("details.sheet.method", { style: { marginTop: "24px" } },
    h("summary.micro", { style: { cursor: "pointer" } }, "Yöntem ve ölçekler"),
    h("div.grid.cols-2", { style: { marginTop: "10px" } },
      h("div", {}, h("b", {}, "Olasılık ölçeği (ICD 203 tarzı)"),
        h("ul.small", {}, ["neredeyse hiç < %5", "çok düşük olasılıkla %5–20", "düşük olasılıkla %20–45", "yaklaşık eşit %45–55",
          "muhtemelen %55–80", "kuvvetle muhtemel %80–95", "neredeyse kesin > %95"].map((t) => h("li", {}, t)))),
      h("div", {}, h("b", {}, "Güven"),
        h("p.small", {}, "Olay sayısına ve atıf kapsamına dayanır (oyun sayısına değil): 5'ten az olay ya da 15'ten az gözlem düşük; 15'ten az olay ya da 40'tan az gözlem orta; üstü yüksek. Atıf kapsamı %70'in altındaysa bir kademe düşer."),
        h("p.small", {}, "Oranlar Wilson %95 aralığıyla verilir. Yalnızca sonucu belli olmamış pozisyonlar (kazanma şansı %10–90) ve kitap dışı hamleler sayılır."))),
    h("p.small.faint", {}, `${intel.games} oyun, ${intel.user_moves} hamle. Hiçbir yargı dil modeliyle üretilmez; her cümle ölçülen sayılardan şablonla kurulur.`));
}


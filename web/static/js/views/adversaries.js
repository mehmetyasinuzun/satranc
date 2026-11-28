// Dusmanlar: MITRE ATT&CK tehdit gruplari ve katalog disi devlet birimleri.
// Liste (ulke, tur, arama) ve aktor basina dosya. Atif ve tarihler kaynagin kendi
// ifadesiyle verilir; verisi olmayan alan "bilinmiyor" yazar, bosluk doldurulmaz.
// Oyun tarzi bir benzetmedir ve oyle gosterilir. Veri: web/routes/adversaries.py.

import { h, icon } from "../ui/dom.js";
import { api, qs } from "../core/api.js";
import { navigate, replaceQuery, href } from "../core/router.js";
import { modal } from "../ui/overlays.js";
import { keyScope, sheet, emptyState, skeleton } from "./common.js";
import * as fx from "../ui/fx.js";

let keys = null;
let el = null;
let roster = null;       // tum kisa kayitlar (bir kez yuklenir)
let countries = null;
let opening = null;      // dosya acilis efekti (iptal edilebilir)

const UNKNOWN = "bilinmiyor";
const STATE_KINDS = new Set(["state-intelligence-unit", "state-cyber-command"]);
const MOTIVE_TR = { espionage: "casusluk", financial: "maddi kazanç", sabotage: "sabotaj", destruction: "yıkım",
  disruption: "aksatma", hacktivism: "hacktivizm", extortion: "şantaj", "intellectual property theft": "fikrî mülkiyet hırsızlığı" };
const SOFTWARE_TR = { malware: "zararlı yazılım", tool: "araç" };
const WORDING_TR = { "since at least": "en az", since: "", "as early as": "en erken" };

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("dusmanlar");
  await render(args, query);
}

export async function update(args, query) {
  opening?.cancel();
  el.replaceChildren();
  await render(args, query);
}

export function unmount() { keys?.dispose(); opening?.cancel(); }

/** Kayitta olmayan alan: ozur metni degil, durust bir bosluk. */
function blank(label = "kayıtta yok") {
  return h("span.adv-blank", {}, label);
}

async function render(args, query) {
  if (args[0]) await renderDossier(args[0]);
  else await renderList(query);
}

/** Tur etiketi: ATT&CK grubu ile devlet birimi gorsel olarak ayrilir. */
export function kindTag(kind, kindTr) {
  return h(`span.adv-kind${STATE_KINDS.has(kind) ? ".adv-state" : ""}`, {}, kindTr || UNKNOWN);
}

// Yilin ayrilma eki okunusa gore: 2008'den, 2014'ten, 2009'dan, 2010'dan, 2000'den.
const ABL_DIGIT = ["", "den", "den", "ten", "ten", "ten", "dan", "den", "den", "dan"];
const ABL_TENS = ["", "dan", "den", "dan", "tan", "den", "tan", "ten", "den", "dan"];
export function sinceYear(year) {
  const y = Number(year);
  const suffix = y % 10 ? ABL_DIGIT[y % 10] : y % 100 ? ABL_TENS[(y % 100) / 10] : "den";
  return `${y}'${suffix} beri`;
}

const lower = (text) => String(text || "").toLocaleLowerCase("tr-TR");

/** Ad, takma ad ya da kimlikle siralı arama: tam > on ek > icerme. */
export function searchRoster(list, term) {
  const q = lower(term).trim();
  if (!q) return list;
  const score = (a) => {
    const names = [a.name, a.id, ...(a.aliases || [])].map(lower);
    if (names.some((n) => n === q)) return 3;
    if (names.some((n) => n.startsWith(q))) return 2;
    return names.some((n) => n.includes(q)) ? 1 : 0;
  };
  return list.map((a) => [a, score(a)]).filter(([, s]) => s).sort((x, y) => y[1] - x[1]).map(([a]) => a);
}

export async function loadRoster() {
  if (!roster) roster = (await api.get("/api/adversaries?limit=500")).adversaries || [];
  return roster;
}

export function showAttribution() {
  const body = h("div.adv-license", {}, h("div.busy-line"));
  modal(h("div", {}, h("h2.adv-modal-title", {}, "MITRE ATT&CK atfı ve lisansı"), body), { wide: true, label: "MITRE ATT&CK lisansı" });
  api.get("/api/adversaries/attribution")
    .then((a) => body.replaceChildren(h("p", {}, h("b", { lang: "en" }, a.copyright)), h("pre.adv-pre", { lang: "en" }, document.createTextNode(a.license || ""))))
    .catch((e) => body.replaceChildren(h("p.faint", {}, `Lisans metni alınamadı: ${e.message}`)));
}

// ====================================================================== liste

async function renderList(query) {
  el.append(skeleton(5));
  try {
    [roster, countries] = await Promise.all([loadRoster(), countries || api.get("/api/adversaries/countries").then((r) => r.countries)]);
  } catch (e) {
    el.replaceChildren(emptyState("Düşman listesi alınamadı", e.message));
    return;
  }
  el.replaceChildren();
  const f = { q: query.ara || "", country: query.ulke || "", kind: query.tur || "", dossier: query.dosya === "1" };
  const total = roster.length;
  const attackCount = roster.filter((a) => a.kind === "attack-group").length;

  const search = h("input", { type: "search", value: f.q, placeholder: "Ad, takma ad ya da kimlik (ör. Charming Kitten)",
    "aria-label": "Düşman ara" });
  const results = h("div.adv-results", { "aria-live": "polite" });
  const count = h("span.small.faint");
  const kindSeg = h("div.seg", { role: "group", "aria-label": "Tür" },
    [["", "Tümü"], ["attack", "ATT&CK grupları"], ["state", "Devlet birimleri"]].map(([value, label]) =>
      h("button", { "aria-pressed": String(f.kind === value), "data-v": value, onclick: () => set({ kind: value }) }, label)));
  const dossierBox = h("input", { type: "checkbox", checked: f.dossier });
  dossierBox.addEventListener("change", () => set({ dossier: dossierBox.checked }));
  const countryList = h("div.adv-countries.chips", { role: "group", "aria-label": "Atfedilen ülke" });

  function set(next) {
    Object.assign(f, next);
    replaceQuery({ ara: f.q || null, ulke: f.country || null, tur: f.kind || null, dosya: f.dossier ? "1" : null });
    draw();
  }

  function draw() {
    kindSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === f.kind)));
    countryList.replaceChildren(
      h("button.chip", { "aria-pressed": String(!f.country), onclick: () => set({ country: "" }) }, `Tüm ülkeler · ${total}`),
      ...countries.map((c) => h(`button.chip${c.code === "unknown" ? ".adv-unknown" : ""}`, {
        "aria-pressed": String(f.country === c.code), onclick: () => set({ country: c.code }),
        title: c.code === "unknown" ? "Kaynak bu grupları bir ülkeye atfetmiyor" : null,
      }, `${c.name_tr} · ${c.count}`)));
    let list = searchRoster(roster, f.q);
    if (f.country) list = list.filter((a) => (f.country === "unknown" ? !a.country : a.country === f.country));
    if (f.kind === "attack") list = list.filter((a) => a.kind === "attack-group");
    if (f.kind === "state") list = list.filter((a) => STATE_KINDS.has(a.kind));
    if (f.dossier) list = list.filter((a) => a.has_dossier);
    count.textContent = `${list.length} düşman`;
    if (!list.length) { results.replaceChildren(h("p.faint", {}, "Bu süzgeçlerle eşleşen düşman yok.")); return; }
    // Arama ya da ulke secilmemisse liste atfedilen ulkeye gore kumelenir: bir bakista kim nerede.
    if (f.q || f.country) { results.replaceChildren(h("div.adv-grid", {}, list.map((a) => card(a, f.q)))); return; }
    const groups = new Map();
    for (const a of list) {
      const key = a.country || "unknown";
      if (!groups.has(key)) groups.set(key, { code: a.country, name: a.country_tr || "Atıf yok", items: [] });
      groups.get(key).items.push(a);
    }
    const ordered = [...groups.values()].sort((x, y) => (!x.code) - (!y.code) || y.items.length - x.items.length);
    results.replaceChildren(...ordered.map((g) => h("section.adv-group", { "aria-label": `${g.name}: ${g.items.length} düşman` },
      h("h2.adv-group-h", {}, h(`span.adv-cc${g.code ? "" : ".none"}`, { "aria-hidden": "true" }, g.code || "—"),
        h("span", {}, g.code ? `Atıf: ${g.name}` : "Atıf yok: kaynak bir ülkeye bağlamıyor"), h("span.mono.faint", {}, String(g.items.length))),
      h("div.adv-grid", {}, g.items.map((a) => card(a, f.q))))));
  }

  let timer = null;
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => set({ q: search.value }), 160); });

  el.append(
    h("div.view-head", {},
      h("h1.view-title", {}, "Düşmanlar"),
      h("span.view-sub", {}, `${attackCount} MITRE ATT&CK tehdit grubu ve ${total - attackCount} devlet siber birimi. Atıf, kaynağın kendi ifadesiyle verilir.`)),
    h("div.adv-filters", {},
      h("label.adv-search", {}, icon("search", "sm"), search),
      kindSeg,
      h("label.check.small", {}, dossierBox, "Yalnızca Türkçe dosyası olanlar"),
      count),
    sheet("Atfedilen ülke", [countryList,
      h("p.small.faint", {}, "“Bilinmiyor”: kaynak bu grubu bir ülkeye atfetmiyor. Atıf bir iddiadır; dosyada hangi ifadeyle yapıldığı yazar.")]),
    results,
    h("p.small.faint.adv-foot", {}, "Grup verisi MITRE ATT&CK'ten türetilmiştir. ",
      h("button.linklike", { onclick: () => showAttribution() }, "Atıf ve lisans metni")));
  draw();
  keys.key("/", () => search.focus(), "Düşman ara");
}

function card(a, q = "") {
  const aliases = (a.aliases || []).slice(0, 3);
  // Arama takma adla eslestiyse hangi adla bulundugu yazar (APT35 -> Magic Hound gibi).
  const term = lower(q).trim();
  const matched = term && !lower(a.name).includes(term) ? (a.aliases || []).find((x) => lower(x).includes(term)) : null;
  return h(`a.adv-card${STATE_KINDS.has(a.kind) ? ".adv-card-state" : ""}`, { href: href("dusmanlar", [a.id]) },
  h("div.adv-card-head", {}, h("b.adv-name", {}, a.name), STATE_KINDS.has(a.kind) ? kindTag(a.kind, a.kind_tr) : null),
  matched ? h("div.small", {}, "Takma adı: ", h("b", {}, matched)) : null,
  h("div.adv-meta", {},
    h("span", {}, a.country_tr ? `Atıf: ${a.country_tr}` : "Atıf yok"),
    a.active_since ? h("span", {}, sinceYear(a.active_since)) : null,
    a.technique_count ? h("span", {}, `${a.technique_count} teknik`) : null),
  aliases.length ? h("div.adv-aliases.small.faint", {}, aliases.join(" · ") + ((a.aliases || []).length > 3 ? " …" : "")) : null,
  a.has_dossier ? h("span.chip.onay.adv-tr", {}, "Türkçe dosya") : null);
}

// ====================================================================== dosya

const sinceText = (since) => {
  if (!since?.value) return UNKNOWN;
  const pre = WORDING_TR[since.wording] ?? "";
  return `${pre ? `${pre} ` : ""}${sinceYear(since.value)}`;
};

/** Atif ifadesi: eslesen sozcuk (+ "-sponsored" gibi ek) ve kesinlik nitelemesi ("suspected", "likely"). */
function wordingQuote(item) {
  const words = (item.wording || []).filter((w) => w && w !== "is a");
  const glued = item.matched + words.filter((w) => w.startsWith("-")).join("");
  const hedges = words.filter((w) => !w.startsWith("-"));
  return [h("q", { lang: "en" }, glued), ...hedges.map((w) => [", ", h("q", { lang: "en" }, w)])];
}

function cites(list, sourceUrl) {
  if (!list?.length) return null;
  return h("span.adv-cite", {}, "Kaynak: ", list.map((key, i) => {
    const url = sourceUrl(key);
    return [i ? ", " : "", url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, key === "attack" ? "MITRE ATT&CK" : key)
      : h("span", {}, key === "attack" ? "MITRE ATT&CK" : key)];
  }));
}

function statements(items, sourceUrl, render = (s) => s.text) {
  if (!items?.length) return h("p", {}, blank());
  return h("ul.adv-statements", {}, items.map((s) => h("li", {}, h("span", {}, render(s)), cites(s.cite, sourceUrl))));
}

let sectionNo = 0;
function section(title, ...body) {
  sectionNo += 1;
  return h("section.adv-section", {}, h("h2.adv-h", {}, h("span.adv-no.mono", { "aria-hidden": "true" }, `§${sectionNo}`), title), ...body);
}

function field(label, value) {
  return [h("dt", {}, label), h("dd", {}, value === null || value === undefined || value === "" ? blank() : value)];
}

async function renderDossier(id) {
  el.append(skeleton(6));
  let d;
  try {
    d = await api.get(`/api/adversaries/${encodeURIComponent(id)}`);
  } catch (e) {
    el.replaceChildren(emptyState("Düşman bulunamadı", e.message,
      [h("button.btn.primary", { onclick: () => navigate("dusmanlar") }, "Düşman listesine dön")]));
    return;
  }
  const [sources, techniques, style] = await Promise.all([
    api.get(`/api/adversaries/${d.id}/sources`).then((r) => r.sources || []).catch(() => []),
    api.get(`/api/adversaries/${d.id}/techniques`).then((r) => r.techniques || []).catch(() => []),
    api.get(`/api/adversaries/${d.id}/style`).catch(() => null),
  ]);
  el.replaceChildren();
  const g = d.group || {};
  const dos = d.dossier || null;
  const facts = d.facts || null;
  const actor = d.actor || null;
  const ex = facts?.extracted || {};
  const byName = new Map(sources.map((s) => [s.name, s.url]));
  const sourceUrl = (key) => (key === "attack" ? g.url || byName.get("MITRE ATT&CK") : byName.get(key)) || null;

  // --- kimlik
  const aliasNodes = dos?.aliases?.length
    ? dos.aliases.map((a) => h("span.chip", { title: a.vendor ? `Adlandıran: ${a.vendor}` : null }, a.alias, a.vendor ? h("span.faint", {}, ` · ${a.vendor}`) : null))
    : actor?.aliases?.length ? actor.aliases.map((a) => h("span.chip", {}, a.alias))
      : (g.aliases || []).map((a) => h("span.chip", {}, a));
  const country = ex.country;
  const countryNode = g.country_tr && g.country
    ? h("div", {}, h("b", {}, g.country_tr),
      country?.matched ? h("span.small.faint", {}, " · kaynaktaki ifade: ", wordingQuote(country)) : null,
      // Ingilizce kanit cumlesi kaynak alintisidir: acilir kutuda, Turkce bilgiden sonra (#13).
      country?.sentence ? h("details.adv-src", {}, h("summary", {}, "Kaynaktaki cümle (İngilizce)"),
        h("blockquote.adv-quote", { lang: "en" }, country.sentence)) : null,
      actor?.parent ? h("p.small", {}, "Bağlı olduğu kurum: ", h("span", { lang: "en" }, actor.parent.text), " ",
        actor.parent.source_url ? h("a", { href: actor.parent.source_url, target: "_blank", rel: "noopener noreferrer" }, "(kaynak)") : null) : null)
    : null;
  const sponsor = ex.sponsor ? h("div", {},
    h("span", {}, ex.sponsor.wording?.length ? "Kaynak bunu kesin değil, nitelemeyle yazıyor." : "Kaynakta belirtiliyor."),
    h("details.adv-src", {}, h("summary", {}, "Kaynaktaki ifade (İngilizce)"),
      h("q", { lang: "en" }, ex.sponsor.text),
      ex.sponsor.wording?.length ? h("span.small.faint", {}, " · niteleme: ", h("q", { lang: "en" }, ex.sponsor.wording.join(", "))) : null)) : null;
  // Amac: once ATT&CK'in motivasyon alani; yoksa Turkce dosyanin "Amac" bolumunun ilk cumlesi (#13).
  const firstSentence = (text) => String(text || "").split(/(?<=[.!?])\s/)[0];
  const motives = (g.motivations || []).map((m) => MOTIVE_TR[m] || m).join(", ")
    || (dos?.mission?.length ? firstSentence(dos.mission[0].text) : "");

  const playBtn = h("button.btn.primary", { onclick: () => navigate("oyna", [], { dusman: d.id, yeni: "1" }) },
    icon("oyna", "sm"), "Bu düşmana karşı oyna");

  sectionNo = 0;
  const state = STATE_KINDS.has(d.kind);
  const doc = h("article.adv-doc", { "aria-label": `${g.name || d.id} dosyası` },
    h("header.adv-doc-band", {},
      h("span", {}, state ? "Açık kaynak · devlet birimi dosyası" : "Açık kaynak · tehdit grubu dosyası"),
      h("span.mono", {}, `Dosya ${d.id}`),
      h("span", {}, dos ? "Türkçe dosya" : "Türkçe dosya henüz yazılmadı")),
    h("div.adv-stamps", {},
      h(`span.adv-stamp${g.country ? "" : ".none"}`, {}, h("small", {}, "Atıf"), h("b", {}, g.country_tr || "yok")),
      country?.matched ? h("span.adv-stamp.quote", {}, h("small", {}, "Kaynaktaki ifade"), h("b", { lang: "en" }, wordingQuote(country))) : null,
      h("span.adv-stamp.kind", {}, h("small", {}, "Tür"), h("b", {}, d.kind_tr || "kayıtta yok"))),
    state
      ? h("div.notice", {}, icon("pin", "sm"), h("div", {}, "Bu bir devlet birimi; MITRE ATT&CK grup kataloğunda yer almaz. Bilgiler açık kaynak haberlerden derlenmiştir."))
      : null,
    h("div.adv-main", {},
        summarySection(d, sourceUrl),
        section("Hedefler", targetsBlock(dos, ex, sourceUrl)),
        dos?.mission?.length ? section("Amaç", statements(dos.mission, sourceUrl)) : null,
        section("Tarihçe", historyBlock(dos, actor, sourceUrl)),
        section("Operasyonlar", operationsBlock(dos, facts, sourceUrl)),
        section("İmza teknikleri", signatureBlock(dos, techniques, sourceUrl)),
        section("Yazılım", softwareBlock(facts)),
        dos?.relations?.length ? section("İlişkiler", statements(dos.relations, sourceUrl, (r) => r.text || r.name)) : null,
        section("Kaynaklar", sourcesBlock(sources, actor))));
  el.append(
    h("div.adv-back", {}, h("button.btn.ghost.sm", { onclick: () => navigate("dusmanlar") }, icon("back", "sm"), "Düşmanlar")),
    h("div.view-head.adv-head", {},
      h("h1.view-title", { lang: "en" }, g.name || d.id),
      kindTag(d.kind, d.kind_tr),
      h("span.mono.faint", {}, d.id),
      h("span.grow"),
      playBtn),
    h("div.adv-layout", {},
      doc,
      h("aside.adv-side", {},
        sheet("Künye", [h("dl.kv.adv-kv", {},
          field("Tür", d.kind_tr),
          field("Atfedilen ülke", countryNode),
          ex.sponsor ? field("Kimin adına", sponsor) : null,
          field("Faaliyet başlangıcı", ex.active_since ? sinceText(ex.active_since) : g.active_since ? sinceYear(g.active_since) : actor?.established || null),
          field("Amaç", motives || null),
          field("Takma adlar", aliasNodes.length ? h("div.chips", {}, aliasNodes) : null))]),
        styleSheet(style),
        h("p.small.faint", {}, "Grup verisi MITRE ATT&CK'ten türetilmiştir. ",
          h("button.linklike", { onclick: () => showAttribution() }, "Atıf ve lisans metni")))));
  opening = fx.dossier(doc, { kind: state ? "dikkat" : "hasim", sound: false });
  keys.key("escape", () => navigate("dusmanlar"), "Düşman listesine dön");
}

function summarySection(d, sourceUrl) {
  if (d.dossier?.summary) {
    return section("Özet", h("p.prose", {}, d.dossier.summary.text), cites(d.dossier.summary.cite, sourceUrl));
  }
  if (d.actor?.summary_tr) return section("Özet", h("p.prose", {}, d.actor.summary_tr));
  if (d.facts?.description_en) {
    return section("Özet",
      h("p.small.faint", {}, "Kaynak metin: MITRE ATT&CK açıklaması (İngilizce)."),
      h("blockquote.adv-quote", { lang: "en" }, d.facts.description_en));
  }
  return section("Özet", h("p", {}, blank()));
}

function targetsBlock(dos, ex, sourceUrl) {
  if (dos?.targets?.length) return statements(dos.targets, sourceUrl);
  const values = [...(ex.targets || []), ...(ex.sectors || [])].map((t) => t.value || t.matched).filter(Boolean);
  const uniq = [...new Set(values)];
  if (!uniq.length) return h("p", {}, blank());
  return h("div", {}, h("p.small.faint", {}, "ATT&CK açıklamasından çıkarılan hedefler (İngilizce):"),
    h("div.chips", {}, uniq.map((v) => h("span.chip", { lang: "en" }, v))));
}

function historyBlock(dos, actor, sourceUrl) {
  if (dos?.history?.length) return statements(dos.history, sourceUrl);
  if (actor?.facts?.length) {
    return h("ul.adv-statements", {}, actor.facts.map((f) => h("li", {},
      h("span", {}, f.text_tr || h("span", { lang: "en" }, f.text_en)),
      h("span.adv-cite", {}, "Kaynak: ",
        f.source_url ? h("a", { href: f.source_url, target: "_blank", rel: "noopener noreferrer" }, f.source_name || "bağlantı") : f.source_name || UNKNOWN,
        f.published ? ` · ${f.published}` : ""))));
  }
  return h("p", {}, blank());
}

function operationsBlock(dos, facts, sourceUrl) {
  if (dos?.operations?.length) {
    return statements(dos.operations, sourceUrl, (o) => [h("b", {}, `${o.year ? `${o.year} · ` : ""}${o.name || ""}`), o.name ? ": " : "", o.text]);
  }
  if (facts?.campaigns?.length) {
    return h("ul.adv-statements", {}, facts.campaigns.map((c) => h("li", { lang: "en" }, [c.id, c.name].filter(Boolean).join(" · "))));
  }
  return h("p", {}, blank());
}

function signatureBlock(dos, techniques, sourceUrl) {
  const url = (id) => techniques.find((t) => t.id === id)?.url || `https://attack.mitre.org/techniques/${id.replace(".", "/")}`;
  const sig = dos?.signature_techniques?.length
    ? h("ul.adv-statements", {}, dos.signature_techniques.map((t) => h("li", {},
      h("div", {}, h("a.mono", { href: url(t.id), target: "_blank", rel: "noopener noreferrer" }, t.id), " ", h("b", { lang: "en" }, t.name)),
      t.why ? h("span", {}, t.why) : null, cites(t.cite, sourceUrl))))
    : h("p", {}, blank("seçilmiş imza tekniği kayıtta yok"));
  const all = techniques.length
    ? h("details.adv-all", {}, h("summary", {}, `ATT&CK'te kayıtlı tüm teknikler (${techniques.length})`),
      h("ul.adv-techs", {}, techniques.map((t) => h("li", {},
        h("a.mono", { href: t.url, target: "_blank", rel: "noopener noreferrer" }, t.id), " ",
        h("span", { lang: "en" }, t.parent_name ? `${t.parent_name}: ${t.name}` : t.name)))))
    : h("p", {}, blank("kayıtlı teknik yok"));
  return h("div", {}, sig, all);
}

function softwareBlock(facts) {
  const list = facts?.software || [];
  if (!list.length) return h("p", {}, blank());
  return h("div.chips", {}, list.map((s) => h("span.chip", { title: SOFTWARE_TR[s.type] || s.type || "" },
    h("span", { lang: "en" }, s.name), h("span.faint", {}, ` · ${SOFTWARE_TR[s.type] || s.type || UNKNOWN}`))));
}

function sourcesBlock(sources, actor) {
  const list = [...sources];
  if (!list.length && actor?.facts?.length) {
    for (const f of actor.facts) if (f.source_url) list.push({ name: f.source_name, url: f.source_url, title: f.published || "" });
  }
  if (!list.length) return h("p", {}, blank());
  return h("ol.adv-sources", {}, list.map((s) => h("li", {},
    s.url ? h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", lang: "en" }, s.name || s.url) : h("span", { lang: "en" }, s.name),
    s.title ? h("span.small.faint", { lang: "en" }, ` · ${s.title}`) : null)));
}

/** Oyun tarzi: etiketi, ekseni ve benzetme notu (dosya ve brifing ortak). */
export function styleSheet(style, { compact = false } = {}) {
  if (!style) return sheet("Oyun tarzı", [h("p", {}, blank())]);
  const axes = (style.describe?.axes || []).filter((a) => a.weight > 0).slice(0, compact ? 3 : 5);
  return sheet("Oyun tarzı", [
    h("div.adv-style-label", {}, h("b", {}, style.label || UNKNOWN), style.neutral ? h("span.small.faint", {}, " · nötr") : null),
    style.neutral
      ? h("p.small", {}, "Bu düşmanın tarz çıkarılacak kadar kayıtlı tekniği yok: motor kendi gücündeki hamleyi oynar.")
      : h("p.small", {}, style.describe?.description || ""),
    axes.length && !style.neutral ? h("ul.adv-axes", {}, axes.map((a) => h("li", {},
      h("span", {}, a.label), h("span.adv-bar", { "aria-hidden": "true" }, h("i", { class: `adv-w${Math.max(1, Math.min(10, Math.round(a.weight * 10)))}` })),
      h("span.mono.small", {}, `%${Math.round(a.weight * 100)}`)))) : null,
    h("p.adv-analogy.small", {}, style.analogy_note || "Bu tarz bir benzetmedir."),
  ], { cls: "adv-style" });
}

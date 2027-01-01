// Dosya masasi: bastan sona incelenen kayitlar.
//
//   #/ogren/dosya          butun dosyalar
//   #/ogren/dosya/<ad>     masa: solda kayitlar (sekme, suzgec, isaretleme), sagda soru ve vaka notu
// Dogru cevap istemcide yoktur. Veri ve notlama: web/routes/practice.py, training/labs.py.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { navigate, href } from "../core/router.js";
import { scene } from "../ui/scenes.js";
import { sound } from "../ui/sound.js";
import { toast, confirm } from "../ui/overlays.js";
import { sheet } from "./common.js";
import { askWidget } from "./learnAsk.js";
import { ttpChip } from "./ttp.js";
import { rivalLine } from "./learnField.js";

/** Dosyanin tek satirlik durumu. */
export const labState = (lab) => (lab.best != null ? `En iyi puan %${lab.best}` : lab.at ? `${lab.at}/${lab.steps} adım` : `${lab.minutes} dakika`);

export async function labList(body, query, alive) {
  const d = await api.get("/api/learn/labs");
  if (!alive()) return;
  const now = d.labs.find((l) => l.ready && l.best == null) || d.labs.find((l) => l.best == null);
  const card = (lab) => h(`a.lb-card${lab === now ? ".is-now" : ""}`, { href: href("ogren", ["dosya", lab.key]) },
    h("div.lb-card-art", {}, scene(lab.chapter)),
    h("div.lb-card-text", {}, h("span.small.faint", {}, lab.when), h("b", {}, lab.title),
      h("span.small", {}, `${lab.files} kayıt, ${lab.lines} satır, ${lab.steps} soru`),
      h("span.lb-state", {}, lab.best != null && lab.best >= d.pass ? icon("check", "sm") : null, labState(lab)),
      lab.ready ? null : h("span.small.faint", {}, `Önce oku: ${lab.chapter_title}`)));
  body.replaceChildren(h("p.prose", {}, "Kayıtları baştan sona sen okursun. İlk yanlışta ipucu, ikincide cevap gelir. Yarım bırakabilirsin; kaldığın yerden sürer."),
    h("div.lb-list", {}, d.labs.map(card)));
}

export async function labDesk(body, key, { alive, keys }) {
  const d = await api.get(`/api/learn/labs/${encodeURIComponent(key)}`);
  if (!alive()) return;
  const marked = new Set();          // acik soruda isaretlenen satirlar (yalniz sorunun kaydinda)
  let file = d.question?.file || d.evidence[0].key;
  let question = d.question;
  let proceed = null;
  keys.key("enter", () => proceed?.click(), "Devam");
  keys.key("escape", () => navigate("ogren", ["dosya"]), "Masadan kalk");

  const tabs = h("div.lb-tabs", { role: "tablist", "aria-label": "Kayıtlar" });
  const about = h("p.small.faint.lb-about");
  const filter = h("input", { type: "search", placeholder: "Satırlarda ara: ad, IP, saat…", "aria-label": "Satırlarda ara", autocomplete: "off", spellcheck: "false" });
  const count = h("span.small.faint", { role: "status" });
  const log = h("div.lb-log");
  const pickBar = h("div.lb-pick", { hidden: true });   // satir secimi kayitlarin dibinde gonderilir: parmak zaten orada
  const side = h("div.lb-ask", { "aria-live": "polite" });
  const factList = h("ol.lb-facts");
  const factBox = h("details.lb-notes", { open: matchMedia("(min-width: 1000px)").matches }, h("summary", {}, h("b", {}, "Vaka notu"), h("span.la-count")), factList);
  const progress = h("div.la-dots", { role: "img" });
  const desk = h("div.lb-desk", {},
    h("section.lb-evidence", { "aria-label": "Kayıtlar" }, tabs, about, h("div.lb-filter", {}, filter, count), log, pickBar),
    h("aside.lb-side", {}, side, factBox));
  body.replaceChildren(h("div.la-bar-top", {}, h("button.icon-btn", { "aria-label": "Masadan kalk", title: "Çık (Esc)", onclick: () => navigate("ogren", ["dosya"]) }, icon("close")),
    h("h1.lb-title", {}, d.title), progress), desk);

  const source = () => d.evidence.find((f) => f.key === file);
  const wantsLines = () => question?.ask.type === "lines" && question.file === file;

  function drawTabs() {
    tabs.replaceChildren(...d.evidence.map((f) => h("button", { type: "button", role: "tab", "aria-selected": String(f.key === file), onclick: () => open(f.key) },
      f.name, question?.file === f.key ? h("span.lb-here", { title: "Soru bu kayıtla ilgili" }) : null)));
  }
  function open(next) {
    if (next === file) return;
    file = next;
    filter.value = "";
    drawTabs();
    drawLog();
  }
  function drawLog() {
    const f = source();
    about.textContent = f.about;
    const q = filter.value.trim().toLocaleLowerCase("tr");
    const pick = wantsLines();
    let shown = 0;
    log.classList.toggle("is-pick", pick);
    log.replaceChildren(...f.lines.map((text, i) => {
      if (q && !text.toLocaleLowerCase("tr").includes(q)) return null;
      shown++;
      const inner = [h("span.lb-n", { "aria-hidden": "true" }, String(i + 1)), h("span.lb-t", {}, text || " ")];
      if (!pick) return h("div.lb-line", { "data-n": i }, inner);
      const b = h("button.lb-line", { type: "button", "data-n": i, "aria-pressed": String(marked.has(i)), onclick: () => {
        if (marked.has(i)) marked.delete(i); else marked.add(i);
        b.setAttribute("aria-pressed", String(marked.has(i)));
        sound.tick();
        side.dispatchEvent(new CustomEvent("marked"));
      } }, inner);
      return b;
    }).filter(Boolean));
    if (!shown) log.append(h("p.small.faint.lb-none", {}, "Bu kelime hiçbir satırda geçmiyor."));
    count.textContent = q ? `${shown}/${f.lines.length} satır` : `${f.lines.length} satır`;
  }
  filter.addEventListener("input", drawLog);

  function drawFacts() {
    factBox.querySelector(".la-count").textContent = `${d.facts.length}/${d.steps}`;
    factList.replaceChildren(...(d.facts.length ? d.facts.map((f) => h(`li${f.points ? "" : ".was-shown"}`, {}, h("span.lb-when", {}, f.when || ""), h("span", {}, f.text))).reverse()
      : [h("li.faint", {}, "Her cevap buraya bir bulgu olarak yazılır.")]));
    progress.replaceChildren(...Array.from({ length: d.steps }, (_, i) => h(`i${i < d.facts.length ? (d.facts[i].points ? ".on" : ".off") : ""}`)));
    progress.setAttribute("aria-label", `${d.facts.length} / ${d.steps} adım`);
  }
  const verdict = (ok, lead, text) => h(`p.la-verdict.${ok ? "ok" : "no"}`, {}, h("b", {}, lead), " ", text);
  const button = (label, fn) => { proceed = h("button.btn.primary.lg.la-next", { type: "button", onclick: fn }, label, h("span.kbd", {}, "⏎")); return proceed; };

  function ask() {
    proceed = null;
    marked.clear();
    const mine = question;
    const moved = mine.file !== file;
    file = mine.file;
    if (moved) filter.value = "";
    const result = h("div.la-result", { role: "status" });
    const head = h("p.small.faint", {}, `Soru ${mine.step + 1} / ${d.steps} · ${source().name}`);
    const lines = mine.ask.type === "lines";
    const widget = lines ? linesAsk() : askWidget(mine.ask, { onSubmit: send });
    function linesAsk() {
      const go = h("button.btn.primary", { type: "button", disabled: true, onclick: () => send([...marked]) }, "Gönder");
      const said = h("span.small", { role: "status" });
      const sync = () => { go.disabled = !marked.size; said.textContent = marked.size ? `${marked.size} satır işaretli` : "Satırlara dokunarak işaretle"; };
      side.addEventListener("marked", sync);
      pickBar.replaceChildren(said, go);
      pickBar.hidden = false;
      sync();
      return { el: h("div.la-ask", {}, h("p.la-q", {}, mine.ask.q), h("p.la-help", {}, mine.ask.need > 1 ? `Kayıtta ${mine.ask.need} satır işaretle.` : "Kayıtta bir satır işaretle.")),
        show: (r) => { side.removeEventListener("marked", sync); pickBar.hidden = true; reveal(r.solution); }, unlock: sync, lock: () => { go.disabled = true; } };
    }
    async function send(answer) {
      widget.lock?.();
      try {
        const r = await api.post(`/api/learn/labs/${d.key}/answer`, { step: mine.step, answer });
        if (!alive()) return;
        if (r.retry) {
          sound.wrong();
          widget.unlock();
          result.replaceChildren(verdict(false, "Henüz değil.", r.progress || ""), r.hint ? h("p.lb-hint", {}, icon("hint", "sm"), h("span", {}, r.hint)) : h("p.small.faint", {}, "Bu dosyada ipucu yok. Bir hakkın daha var."));
          result.scrollIntoView({ block: "nearest" });
          return;
        }
        widget.show(r);
        if (r.correct) sound.correct(); else sound.wrong();
        d.facts.push(r.fact);
        drawFacts();
        question = r.question;
        result.replaceChildren(verdict(r.correct, r.correct ? "Doğru." : "Cevap şuydu.", r.why), h("div.la-foot", {}, r.fact.ttp ? ttpChip({ id: r.fact.ttp }) : h("span"),
          button(r.report ? "Raporu aç" : "Sıradaki soru", () => { if (r.report) report(r); else ask(); })));
        proceed.scrollIntoView({ block: "nearest" });
        proceed.focus({ preventScroll: true });
      } catch (error) {
        if (!alive()) return;
        widget.unlock();
        toast(error.message, "error");
      }
    }
    side.replaceChildren(head, widget.el, result);
    drawTabs();
    drawLog();
    log.scrollTop = 0;
    if (d.hint && d.tries) { result.replaceChildren(h("p.lb-hint", {}, icon("hint", "sm"), h("span", {}, d.hint))); d.hint = null; }
    if (mine.step && !matchMedia("(min-width: 1000px)").matches) side.scrollIntoView({ block: "start", behavior: "instant" });
  }

  /** Dogru satirlari kayitta gosterir: suzgec varsa kalkar ki satir gorunsun. */
  function reveal(solution) {
    if (filter.value) { filter.value = ""; }
    drawLog();
    log.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    for (const n of solution) log.querySelector(`[data-n="${n}"]`)?.classList.add("is-key");
    const first = log.querySelector(".is-key");
    if (first) log.scrollTop = first.offsetTop - log.clientHeight / 3;
  }

  function report(r) {
    const rep = r.report;
    proceed = null;
    if (r.reward) document.dispatchEvent(new CustomEvent("balance:changed", { detail: r.reward.balance }));
    sound.stamp();
    const again = h("button.btn.lg", { onclick: async () => {
      if (!await confirm("Dosyayı baştan aç", "Cevapların silinir, en iyi puanın kalır.", { ok: "Baştan aç" })) return;
      try { await api.post(`/api/learn/labs/${d.key}/restart`); navigate("ogren", ["dosya", d.key]); } catch (error) { toast(error.message, "error"); }
    } }, "Baştan aç");
    body.replaceChildren(h("div.la-flow.lb-report", {}, scene(d.chapter), h("p.la-when", {}, "Dosya kapandı"), h("h1.la-title", {}, d.title),
      h("p.lb-score", {}, h("b", {}, `%${rep.score}`), h("span", {}, `${d.steps} sorunun ${rep.first_try} tanesi ilk denemede doğru.`, rep.passed ? "" : " Basamak için %60 gerekiyor; kayıtları bir kez daha oku.")),
      r.rank_up ? h("div.la-ending", {}, h("p.la-when", {}, "Yeni basamak"), h("h2.la-title", {}, r.rank_up.title), h("p.la-text", {}, r.rank_up.text)) : null,
      h("p.la-text", {}, rep.closing),
      sheet("Vaka raporun", [h("ol.lb-facts.lb-timeline", {}, d.facts.map((f) => h(`li${f.points ? "" : ".was-shown"}`, {}, h("span.lb-when", {}, f.when || ""), h("span", {}, f.text))))]),
      rep.techniques.length ? h("div.row", {}, rep.techniques.map((t) => ttpChip(t))) : null,
      r.reward ? h("p", {}, h("span.la-delta.up", {}, `Sefer puanı +${r.reward.delta}`)) : null,
      rivalLine(rep.rival),
      h("div.row", {}, button("Hikâyeye dön", () => navigate("ogren")), again)));
    document.getElementById("main")?.scrollTo?.({ top: 0, behavior: "instant" });
  }

  drawFacts();
  if (d.report) { report({ report: d.report }); return; }
  if (!d.at && !d.tries) {
    side.replaceChildren(h("p.la-when", {}, d.when), h("p.la-text", {}, d.brief),
      h("p.small.faint", {}, `${d.evidence.length} kayıt, ${d.steps} soru, yaklaşık ${d.minutes} dakika.`), button("Masaya otur", ask));
    drawTabs();
    drawLog();
  } else ask();
}

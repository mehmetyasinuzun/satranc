// Toplama: Lichess, Chess.com ve PGN kanallari + is kuyrugu.
// Uygulama ici oyunlar zaten otomatik islenir; bu ekran baska platformda
// oynayanlar icindir.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { navigate } from "../core/router.js";
import { toast } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import { keyScope, sheet, jobCard, followJob } from "./common.js";

let keys = null;
let el = null;
let watchers = [];
let poll = null;

const SPEEDS = [["bullet", "Kurşun"], ["blitz", "Yıldırım"], ["rapid", "Hızlı"], ["classical", "Klasik"]];

export async function mount(root, args, query) {
  el = root;
  keys = keyScope("aktar");
  const player = store.get("profile") || {};
  const jobsBox = h("div.jobs-list");
  el.append(
    h("div.view-head", {}, h("h1.view-title", {}, "Aktar"),
      h("span.view-sub", {}, "Başka platformlarda oynadığın oyunları getir. Uygulamada oynadığın oyunlar zaten otomatik işlenir.")),
    h("div.channels.stagger", {},
      platformChannel("lichess", "Lichess", "li", player.lichess_username, "lichess.org genel API'si; yalnızca herkese açık oyunlar okunur.", jobsBox),
      platformChannel("chesscom", "Chess.com", "c.", player.chesscom_username, "api.chess.com aylık arşivleri; yalnızca herkese açık oyunlar.", jobsBox),
      pgnChannel(jobsBox)),
    h("div.section-title", {}, h("h2", {}, "İşlem kuyruğu"), h("div.line")),
    jobsBox);
  if (query.kanal) setTimeout(() => el.querySelector(`[data-channel="${query.kanal}"] input, [data-channel="${query.kanal}"] textarea`)?.focus(), 80);
  await loadJobs(jobsBox);
  poll = setInterval(() => loadJobs(jobsBox), 4000);
}

export async function update(args, query) {
  if (!store.get("pendingPgn") && !query.kanal) return;
  unmount();
  el.replaceChildren();
  await mount(el, args, query); // birakilan dosya acik ekranda da alinir
}

export function unmount() {
  keys?.dispose();
  watchers.forEach((stop) => stop());
  watchers = [];
  clearInterval(poll);
}

function analysisSeg(state) {
  const seg = h("div.seg");
  for (const [k, label] of [["scan", "Hızlı"], ["standard", "Standart"]]) {
    seg.appendChild(h("button", { "data-k": k, "aria-pressed": String(state.profile === k), onclick: () => {
      state.profile = k;
      seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === k)));
    } }, label));
  }
  return seg;
}

function platformChannel(key, name, mark, username, note, jobsBox) {
  const state = { speeds: new Set(["blitz", "rapid"]), profile: "scan", max: 20, rated: false };
  const input = h("input", { type: "text", placeholder: `${name} kullanıcı adı`, value: username || "", autocomplete: "off",
    spellcheck: "false", "aria-label": `${name} kullanıcı adı` });
  const max = h("select", { style: { width: "auto" }, "aria-label": "Oyun sayısı" },
    [10, 20, 50, 100, 200].map((n) => h("option", { value: n, selected: n === 20 }, `son ${n} oyun`)));
  max.addEventListener("change", () => { state.max = Number(max.value); });
  const speedChips = h("div.chips", {}, SPEEDS.map(([k, label]) => {
    const chip = h(`button.chip${state.speeds.has(k) ? ".solid" : ""}`, { "aria-pressed": String(state.speeds.has(k)), onclick: () => {
      if (state.speeds.has(k)) state.speeds.delete(k); else state.speeds.add(k);
      chip.classList.toggle("solid", state.speeds.has(k));
      chip.setAttribute("aria-pressed", String(state.speeds.has(k)));
    } }, label);
    return chip;
  }));
  const rated = h("input", { type: "checkbox" });
  rated.addEventListener("change", () => { state.rated = rated.checked; });
  const go = h("button.btn.primary", { onclick: () => submit() }, "Getir ve analiz et");
  async function submit() {
    const user = input.value.trim();
    if (!user) { input.focus(); toast("Kullanıcı adı gerekli.", "error"); return; }
    go.disabled = true;
    try {
      const job = await api.post(`/api/import/${key}`, { username: user, max_games: state.max, speeds: [...state.speeds],
        rated_only: state.rated, profile: state.profile });
      sound.whoosh();
      addJob(jobsBox, job, true);
      const { refreshState } = await import("../main.js");
      refreshState();
    } catch (e) { toast(e.message, "error"); }
    go.disabled = false;
  }
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  return sheet(null, [h("div.channel", { "data-channel": key },
    h("div.chan-head", {}, h("span.ch-mark", {}, mark), h("b", {}, name), h("span.ch-net", {}, "internetten")),
    input,
    h("div.row", {}, max, h("label.check.small", {}, rated, "yalnızca puanlı")),
    speedChips,
    h("div.row.between", {}, h("span.micro", {}, "Analiz"), analysisSeg(state)),
    h("p.small.faint", {}, note),
    h("div.grow"),
    go)]);
}

function pgnChannel(jobsBox) {
  const state = { profile: "scan" };
  const pending = store.get("pendingPgn");
  const text = h("textarea", { rows: 6, placeholder: "PGN metnini yapıştır ya da dosyayı bu alana bırak…", "aria-label": "PGN metni" });
  const file = h("input", { type: "file", accept: ".pgn,.txt,application/x-chess-pgn", style: { display: "none" } });
  const drop = h("button.dropzone", { type: "button", onclick: () => file.click() }, icon("doc"), h("div", {}, "PGN dosyası seç ya da bırak"),
    h("div.small", {}, "Çok oyunlu dosyalar desteklenir (en çok 2000 oyun)."));
  const name = h("input", { type: "text", placeholder: "PGN'deki adın (rengini bulmak için)", value: store.get("profile")?.name || "" });
  const color = h("select", { style: { width: "auto" }, "aria-label": "Hangi renkle oynadın" }, h("option", { value: "" }, "Renk: addan bul"),
    h("option", { value: "white" }, "Hep beyaz"), h("option", { value: "black" }, "Hep siyah"));
  const go = h("button.btn.primary", { onclick: () => submit() }, "İçe aktar ve analiz et");
  const setText = (t, label) => {
    text.value = t;
    const count = (t.match(/\[Event /g) || []).length || (t.trim() ? 1 : 0);
    drop.replaceChildren(icon("check"), h("div", {}, label || "PGN hazır"), h("div.small", {}, `${count} oyun algılandı`));
  };
  if (pending) { setText(pending.text, pending.name); store.set("pendingPgn", null); }
  file.addEventListener("change", async () => { const f = file.files[0]; if (f) setText(await f.text(), f.name); });
  for (const target of [drop, text]) {
    target.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add("over"); });
    target.addEventListener("dragleave", () => drop.classList.remove("over"));
    target.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove("over");
      const f = e.dataTransfer.files[0];
      if (f) setText(await f.text(), f.name);
    });
  }
  text.addEventListener("input", () => { if (text.value.trim()) setText(text.value, "Yapıştırılan PGN"); });
  async function submit() {
    if (!text.value.trim()) { toast("PGN metni boş.", "error"); return; }
    go.disabled = true;
    try {
      const job = await api.post("/api/import/pgn", { pgn: text.value, username: name.value.trim(), color: color.value || null,
        profile: state.profile });
      sound.whoosh();
      addJob(jobsBox, job, true);
      text.value = "";
    } catch (e) { toast(e.message, "error"); }
    go.disabled = false;
  }
  return sheet(null, [h("div.channel", { "data-channel": "pgn" },
    h("div.chan-head", {}, h("span.ch-mark", {}, "PGN"), h("b", {}, "Dosya"), h("span.ch-net.local", {}, "cihazından")),
    drop, file, text, h("div.row", {}, h("div", { style: { flex: 1 } }, name), color),
    h("div.row.between", {}, h("span.micro", {}, "Analiz"), analysisSeg(state)),
    h("div.grow"), go)]);
}

const cards = new Map();

async function loadJobs(box) {
  let jobs = [];
  try { jobs = (await api.get("/api/jobs")).jobs; } catch { return; }
  if (!jobs.length && !box.childElementCount) {
    box.replaceChildren(h("p.small.faint", {}, "Kuyruk boş. Her aktarılan oyun önce hızlı taranır, şüpheli anlar bir kademe daha derin incelenir."));
    return;
  }
  if (box.firstElementChild?.tagName === "P") box.replaceChildren();
  for (const job of jobs) {
    if (cards.has(job.id) && box.contains(cards.get(job.id).el)) { cards.get(job.id).update(job); continue; }
    addJob(box, job, false);
  }
}

function addJob(box, job, fresh) {
  if (box.firstElementChild?.tagName === "P") box.replaceChildren();
  const card = jobCard(job);
  card.update(job);
  cards.set(job.id, card);
  box.prepend(card.el);
  if (["running", "queued", "cancelling"].includes(job.status)) {
    watchers.push(followJob(job, { card, toastDone: fresh, onDone: async (done) => {
      const { refreshState } = await import("../main.js");
      refreshState();
      const added = done.result?.stats?.stored ?? 0;
      if (fresh && added) {
        toast(`${added} yeni oyun analiz edildi.`, "success", { action: { label: "Dosyayı aç", run: () => navigate("dosya") } });
      }
    } }));
  }
}

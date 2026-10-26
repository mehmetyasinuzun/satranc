// Ilk kurulum: kimlik -> seviye -> ilk veri. Uc adim, her biri tek karar.

import { h, icon, monoTile, brandMark } from "../ui/dom.js";
import { modal, toast } from "../ui/overlays.js";
import { api } from "../core/api.js";
import { store, saveSetting } from "../core/store.js";
import { hueOf, monogram } from "../core/format.js";
import { navigate } from "../core/router.js";
import { animate } from "../ui/motion.js";
import { sound } from "../ui/sound.js";

const LEVELS = [
  { key: 800, title: "Yeni başlıyorum", text: "Kuralları biliyorum, taktik görüşüm gelişiyor." },
  { key: 1200, title: "Kulüp oyuncusu", text: "Açılış prensiplerini biliyorum, taş kaptırmamaya çalışıyorum." },
  { key: 1600, title: "Deneyimli", text: "Birkaç açılışım var, planla oynamaya çalışıyorum." },
  { key: 2000, title: "Turnuva oyuncusu", text: "Repertuarım ve oyun sonu bilgim sağlam." },
];

const FIRST = [
  { key: "play", title: "Motora karşı oyna", text: "Oyun bitince her hamle analiz edilir; profilin oyun oyun kurulur.", icon: "oyna" },
  { key: "lichess", title: "Lichess'ten aktar", text: "Kullanıcı adınla son oyunların çekilir.", icon: "aktar" },
  { key: "chesscom", title: "Chess.com'dan aktar", text: "Aylık arşivlerden son oyunların çekilir.", icon: "aktar" },
  { key: "pgn", title: "PGN dosyası yükle", text: "Turnuva ya da kulüp oyunlarını sürükle-bırak.", icon: "doc" },
];

export function openOnboarding({ additional = false } = {}) {
  const players = store.get("state")?.players || [];
  const hasAny = players.length > 0;
  const demo = players.find((p) => p.is_demo);
  const data = { name: "", rating: 1200, first: "play" };
  let step = 0;
  const body = h("div.onb");
  const m = modal(body, { dismissable: additional || hasAny, label: "Profil oluştur" });

  const stepsHead = () => h("div.steps-head", {}, [0, 1, 2].map((i) => h(`i${i <= step ? ".on" : ""}`)));

  function render() {
    body.replaceChildren(stepsHead(), [identity, level, first][step]());
    const target = body.lastChild;
    animate(target, [{ opacity: 0, transform: "translateX(12px)" }, { opacity: 1, transform: "none" }], { spring: "panel" });
    // Klavyeyle ilerleyen icin odak her adimda anlamli bir ogeye gecer.
    requestAnimationFrame(() => (target.querySelector("input, .choice[aria-pressed='true'], .btn.primary") || target).focus?.());
  }

  function identity() {
    const tile = h("span", {}, monoTile("?", 210, true));
    const input = h("input", { type: "text", maxlength: 40, placeholder: "Adın ya da takma adın", value: data.name, autofocus: true });
    const next = h("button.btn.primary", { disabled: !data.name.trim() }, "Devam", h("span.kbd", {}, "⏎"));
    const sync = () => {
      data.name = input.value;
      tile.replaceChildren(monoTile(monogram(data.name.trim() || "?"), hueOf(data.name.trim()), true));
      next.disabled = !data.name.trim();
    };
    input.addEventListener("input", sync);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && data.name.trim()) go(1); });
    next.addEventListener("click", () => go(1));
    sync();
    const mark = additional ? null : brandMark(56);
    mark?.classList.add("intro");
    return h("div.stack", {},
      mark ? h("div.onb-brand", {}, mark) : null,
      h("div.micro", {}, additional ? "Yeni profil" : "Durum Odası'na hoş geldin"),
      h("h2", {}, "Dosyayı kimin adına açalım?"),
      h("p.faint", {}, "Her profilin kendi oyunları, bulmacaları ve gelişim geçmişi olur. Aynı bilgisayarı birden fazla kişi kullanabilir."),
      h("div.badge-line", {}, tile, h("div", { style: { flex: 1 } }, input)),
      h("div.foot", {},
        !additional && demo ? h("button.btn.ghost", { onclick: () => { m.close(); toast("Demo profilindesin. Kendi profilini profil menüsünden açabilirsin.", "info"); } },
          "Önce demoyu gez") : h("span"),
        next));
  }

  function level() {
    const grid = h("div.choice-grid", {}, LEVELS.map((l) => {
      const b = h("button.choice", { "aria-pressed": String(data.rating === l.key), onclick: () => {
        data.rating = l.key;
        grid.querySelectorAll(".choice").forEach((c) => c.setAttribute("aria-pressed", "false"));
        b.setAttribute("aria-pressed", "true");
        sound.tick();
      } }, h("b", {}, l.title), h("span.small", {}, l.text), h("span.micro", {}, `~${l.key}`));
      return b;
    }));
    return h("div.stack", {},
      h("div.micro", {}, "Seviye"),
      h("h2", {}, "Kendini nerede görüyorsun?"),
      h("p.faint", {}, "Yalnızca başlangıç ayarı: motorun gücü buna göre önerilir. Profil oyunlarınla kendini düzeltir."),
      grid,
      h("div.foot", {}, h("button.btn.ghost", { onclick: () => go(0) }, "Geri"),
        h("button.btn.primary", { onclick: () => go(2) }, "Devam")));
  }

  function first() {
    const grid = h("div.choice-grid", {}, FIRST.map((f) => {
      const b = h("button.choice", { "aria-pressed": String(data.first === f.key), onclick: () => {
        data.first = f.key;
        grid.querySelectorAll(".choice").forEach((c) => c.setAttribute("aria-pressed", "false"));
        b.setAttribute("aria-pressed", "true");
        sound.tick();
      } }, h("div.row.tight", {}, icon(f.icon, "sm"), h("b", {}, f.title)), h("span.small", {}, f.text));
      return b;
    }));
    const create = h("button.btn.primary", { onclick: submit }, "Dosyayı aç");
    return h("div.stack", {},
      h("div.micro", {}, "İlk veri"),
      h("h2", {}, "Nereden başlayalım?"),
      h("p.faint", {}, "Sistem seni oynadığın oyunlardan tanır. Profil ~8 oyundan sonra güvenilir hâle gelir, 20 oyunda tam güvene ulaşır."),
      grid,
      h("div.foot", {}, h("button.btn.ghost", { onclick: () => go(1) }, "Geri"), create));
  }

  function go(n) {
    step = n;
    sound.page();
    render();
  }

  async function submit(e) {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const { profile } = await api.post("/api/profiles", { name: data.name.trim(), rating_estimate: data.rating });
      const { switchProfile } = await import("../main.js");
      m.close();
      await switchProfile(profile.id);
      saveSetting("engineElo", Math.max(800, Math.min(2400, data.rating + 100)));
      sound.stamp();
      const routes = {
        play: ["oyna", [], { yeni: "1" }],
        lichess: ["aktar", [], { kanal: "lichess" }],
        chesscom: ["aktar", [], { kanal: "chesscom" }],
        pgn: ["aktar", [], { kanal: "pgn" }],
      };
      const [view, args, query] = routes[data.first];
      navigate(view, args, query);
    } catch (error) {
      btn.disabled = false;
      toast(error.message, "error");
    }
  }

  render();
  return m;
}

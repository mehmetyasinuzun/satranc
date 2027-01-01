// Ilk kurulum: ad -> ne ariyorsun -> (satranc oynayacaksa) seviye. Her adim tek karar.

import { h, icon, monoTile, brandMark } from "../ui/dom.js";
import { modal, toast } from "../ui/overlays.js";
import { api } from "../core/api.js";
import { store, saveSetting } from "../core/store.js";
import { hueOf, monogram } from "../core/format.js";
import { navigate } from "../core/router.js";
import { FOCUS } from "../core/focus.js";
import { animate } from "../ui/motion.js";
import { sound } from "../ui/sound.js";
import { buildShell } from "../shell.js";

const LEVELS = [
  { key: 800, title: "Yeni başlıyorum", text: "Kuralları biliyorum, taktik görüşüm gelişiyor." },
  { key: 1200, title: "Kulüp oyuncusu", text: "Açılış prensiplerini biliyorum, taş kaptırmamaya çalışıyorum." },
  { key: 1600, title: "Deneyimli", text: "Birkaç açılışım var, planla oynamaya çalışıyorum." },
  { key: 2000, title: "Turnuva oyuncusu", text: "Repertuarım ve oyun sonu bilgim sağlam." },
];

export function openOnboarding({ additional = false } = {}) {
  const players = store.get("state")?.players || [];
  const hasAny = players.length > 0;
  const demo = players.find((p) => p.is_demo);
  const data = { name: "", rating: 1200, focus: "cti" };
  let step = 0;
  const body = h("div.onb");
  const m = modal(body, { dismissable: additional || hasAny, label: "Profil oluştur" });

  const stepsHead = () => h("div.steps-head", {}, (data.focus === "cti" ? [0, 1] : [0, 1, 2]).map((i) => h(`i${i <= step ? ".on" : ""}`)));

  function render() {
    body.replaceChildren(stepsHead(), [identity, interest, level][step]());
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
      h("h2", {}, additional ? "Yeni profil" : "Sana nasıl seslenelim?"),
      h("p.faint", {}, "Oyunların ve ilerlemen bu profile kaydedilir. Aynı cihazda birden fazla profil açabilirsin."),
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
      h("h2", {}, "Satrançta seviyen ne?"),
      h("p.faint", {}, "Rakibin gücünü buna göre öneririz. Sonradan değiştirebilirsin."),
      grid,
      h("div.foot", {}, h("button.btn.ghost", { onclick: () => go(1) }, "Geri"),
        h("div.row", {}, h("button.btn", { onclick: (e) => submit(e, ["aktar", [], {}]) }, "Oyunlarımı aktar"),
          h("button.btn.primary", { onclick: submit }, "Başla"))));
  }

  function interest() {
    const last = () => data.focus === "cti";
    const next = h("button.btn.primary");
    const sync = () => { next.textContent = last() ? "Başla" : "Devam"; };
    const grid = h("div.choice-grid.onb-focus", {}, Object.entries(FOCUS).map(([key, f]) => {
      const b = h("button.choice", { "aria-pressed": String(data.focus === key), onclick: () => {
        data.focus = key;
        grid.querySelectorAll(".choice").forEach((c) => c.setAttribute("aria-pressed", "false"));
        b.setAttribute("aria-pressed", "true");
        sound.tick();
        sync();
      } }, h("div.row.tight", {}, icon(f.icon, "sm"), h("b", {}, f.title)), h("span.small", {}, f.text));
      return b;
    }));
    next.addEventListener("click", (e) => (last() ? submit(e) : go(2)));
    sync();
    return h("div.stack", {},
      h("h2", {}, "Buraya ne için geldin?"),
      h("p.faint", {}, "Hiçbir bölüm kapanmaz, yalnızca sıralama değişir. Ayarlar'dan istediğin an değiştirirsin."),
      grid,
      h("div.foot", {}, h("button.btn.ghost", { onclick: () => go(0) }, "Geri"), next));
  }

  function go(n) {
    step = n;
    sound.page();
    render();
  }

  async function submit(e, target = null) {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const { profile } = await api.post("/api/profiles", { name: data.name.trim(), rating_estimate: data.rating });
      const { switchProfile } = await import("../main.js");
      m.close();
      await switchProfile(profile.id);
      saveSetting("engineElo", Math.max(800, Math.min(2400, data.rating + 100)));
      sound.stamp();
      saveSetting("focus", data.focus);
      buildShell();
      const [view, args, query] = target || (data.focus === "satranc" ? ["oyna", [], { yeni: "1" }] : ["ogren", [], {}]);
      navigate(view, args, query);
    } catch (error) {
      btn.disabled = false;
      toast(error.message, "error");
    }
  }

  render();
  return m;
}

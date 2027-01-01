// Kart sorulari: her tur icin kucuk, dokunmaya uygun bir etkilesim.
//
//   const ask = askWidget(card.ask, { onSubmit(answer) });
//   ask.el             soru alani
//   ask.show(result)   sunucunun notunu isaretler (dogru/yanlis parcalar ve dogru cevap)
//   ask.key(n)         klavyeden n. secenek (1'den baslar)
// Dogru cevap istemcide yoktur; yalnizca cevap gonderildikten sonra gelir.

import { h } from "../ui/dom.js";
import { sound } from "../ui/sound.js";

const mark = (el, ok) => { if (ok === undefined || ok === null) return; el.classList.add(ok ? "is-right" : "is-wrong");
  el.append(h("span.sr-only", {}, ok ? " (doğru)" : " (yanlış)")); };

export function askWidget(ask, { onSubmit }) {
  let locked = false;
  const send = (answer) => { if (!locked) { locked = true; lock(); onSubmit(answer); } };
  const lock = () => el.querySelectorAll("button, input").forEach((b) => { b.disabled = true; });
  const check = (label = "Kontrol et") => h("button.btn.primary.la-check", { type: "button", disabled: true }, label);
  const make = { choice, tf, sort, order, spot, match, build, value }[ask.type];
  const view = make();
  const el = h(`div.la-ask.k-${ask.type}`, {}, h("p.la-q", {}, ask.q), view.body);
  return {
    el,
    show: view.show,
    unlock() { locked = false; el.querySelectorAll("button, input").forEach((b) => { b.disabled = false; }); view.sync?.(); },
    key(n) { if (!locked) view.keys?.()[n - 1]?.click(); },
  };

  function choice() {
    const buttons = ask.options.map((o, i) => h("button.la-opt", { type: "button", onclick: () => send(o.id) },
      h("span.la-key", { "aria-hidden": "true" }, i + 1), h("span", {}, o.t)));
    return { body: h("div.la-opts", {}, buttons), keys: () => buttons,
      show: (r) => ask.options.forEach((o, i) => {
        if (o.id === r.solution) mark(buttons[i], true);
        else if (r.parts[o.id] === false) mark(buttons[i], false);
      }) };
  }

  function tf() {
    const options = [[true, "Doğru"], [false, "Yanlış"]];
    const buttons = options.map(([v, t], i) => h("button.la-opt", { type: "button", onclick: () => { picked = v; send(v); } },
      h("span.la-key", { "aria-hidden": "true" }, i + 1), t));
    let picked = null;
    return { body: h("div.la-opts.la-two", {}, buttons), keys: () => buttons,
      show: (r) => options.forEach(([v], i) => { if (v === r.solution) mark(buttons[i], true); else if (v === picked) mark(buttons[i], false); }) };
  }

  function sort() {
    const given = new Map();
    const go = check();
    go.addEventListener("click", () => send(Object.fromEntries(given)));
    const sync = () => { go.disabled = given.size < ask.items.length; };
    const rows = ask.items.map((item) => {
      const buttons = ask.buckets.map((name, b) => h("button", { type: "button", "aria-pressed": "false", onclick: () => {
        given.set(item.id, b);
        buttons.forEach((x, i) => x.setAttribute("aria-pressed", String(i === b)));
        sound.tick();
        sync();
      } }, name));
      return h("div.la-row", {}, h("span.la-row-t", {}, item.t), h("div.seg", { role: "group", "aria-label": item.t }, buttons));
    });
    return { body: [h("div.la-rows", {}, rows), go], sync,
      show: (r) => ask.items.forEach((item, i) => {
        mark(rows[i], r.parts[item.id]);
        if (!r.parts[item.id]) rows[i].append(h("span.la-fix", {}, `Doğrusu: ${ask.buckets[r.solution[item.id]]}`));
      }) };
  }

  function order() {
    const picked = [];
    const go = check();
    go.addEventListener("click", () => send(picked.slice()));
    const buttons = ask.items.map((item) => h("button.la-opt", { type: "button", "aria-pressed": "false", onclick: () => {
      const at = picked.indexOf(item.id);
      if (at >= 0) picked.splice(at, 1); else picked.push(item.id);
      sound.tick();
      sync();
    } }, h("span.la-key", {}, ""), h("span", {}, item.t)));
    const sync = () => {
      ask.items.forEach((item, i) => {
        const at = picked.indexOf(item.id);
        buttons[i].firstChild.textContent = at >= 0 ? String(at + 1) : "";
        buttons[i].setAttribute("aria-pressed", String(at >= 0));
      });
      go.disabled = picked.length < ask.items.length;
    };
    const list = h("div.la-opts", {}, buttons);
    return { body: [h("p.la-help", {}, "Sırayla dokun. Geri almak için yeniden dokun."), list, go], keys: () => buttons, sync,
      show: (r) => {
        const byId = new Map(ask.items.map((item, i) => [item.id, buttons[i]]));
        r.solution.forEach((id, i) => {
          const b = byId.get(id);
          const mine = picked.indexOf(id) + 1;
          b.firstChild.textContent = String(i + 1);
          mark(b, r.parts[id]);
          if (!r.parts[id]) b.append(h("span.la-fix", {}, `sen: ${mine}`));
          list.append(b);
        });
      } };
  }

  function spot() {
    const marked = new Set();
    const go = check("İşaretlediklerim bunlar");
    go.addEventListener("click", () => send([...marked]));
    const buttons = ask.lines.map((line) => {
      const b = h("button.la-line", { type: "button", "aria-pressed": "false", onclick: () => {
        if (marked.has(line.id)) marked.delete(line.id); else marked.add(line.id);
        b.setAttribute("aria-pressed", String(marked.has(line.id)));
        sound.tick();
        sync();
      } }, line.t);
      return b;
    });
    const sync = () => { go.disabled = !marked.size; };
    return { body: [h("p.la-help", {}, "Şüpheli satırlara dokun."), h("div.la-log", {}, buttons), go], keys: () => buttons, sync,
      show: (r) => ask.lines.forEach((line, i) => {
        const bad = r.solution.includes(line.id);
        if (bad || !r.parts[line.id]) mark(buttons[i], r.parts[line.id]);
        if (bad) buttons[i].classList.add("is-bad");
      }) };
  }

  function match() {
    const pairs = new Map();   // sol -> sag
    let active = ask.left[0].id;
    const go = check();
    go.addEventListener("click", () => send(Object.fromEntries(pairs)));
    const left = ask.left.map((l, i) => h("button.la-opt", { type: "button", onclick: () => { active = l.id; sound.tick(); sync(); } },
      h("span.la-key", {}, String.fromCharCode(65 + i)), h("span", {}, l.t)));
    const right = ask.right.map((r) => h("button.la-opt", { type: "button", onclick: () => {
      for (const [k, v] of pairs) if (v === r.id) pairs.delete(k);
      pairs.set(active, r.id);
      active = ask.left.find((l) => !pairs.has(l.id))?.id ?? active;
      sound.tick();
      sync();
    } }, h("span.la-key", {}, ""), h("span", {}, r.t)));
    const sync = () => {
      ask.left.forEach((l, i) => {
        left[i].setAttribute("aria-pressed", String(l.id === active && pairs.size < ask.left.length));
        left[i].classList.toggle("is-set", pairs.has(l.id));
      });
      ask.right.forEach((r, i) => {
        const at = ask.left.findIndex((l) => pairs.get(l.id) === r.id);
        right[i].firstChild.textContent = at >= 0 ? String.fromCharCode(65 + at) : "";
        right[i].classList.toggle("is-set", at >= 0);
      });
      go.disabled = pairs.size < ask.left.length;
    };
    sync();
    return { body: [h("p.la-help", {}, "Seçili harfin karşılığına dokun."),
      h("div.la-match", {}, h("div.la-opts", {}, left), h("div.la-opts", {}, right)), go], sync,
      keys: () => right,
      show: (r) => ask.right.forEach((x, i) => {
        const at = ask.left.findIndex((l) => l.id === x.id);
        right[i].firstChild.textContent = String.fromCharCode(65 + at);
        mark(right[i], r.parts[x.id]);
      }) };
  }

  function build() {
    const picked = new Set();
    const bar = h("div.la-bar", { "aria-live": "polite" });
    const go = check("Ara");
    go.addEventListener("click", () => send([...picked]));
    const chips = ask.chips.map((c) => h("button.la-chip", { type: "button", "aria-pressed": "false", onclick: () => {
      if (picked.has(c.id)) picked.delete(c.id); else picked.add(c.id);
      sound.tick();
      sync();
    } }, c.t));
    const sync = () => {
      ask.chips.forEach((c, i) => chips[i].setAttribute("aria-pressed", String(picked.has(c.id))));
      bar.textContent = [...picked].map((id) => ask.chips.find((c) => c.id === id).t).join(" ") || " ";
      bar.classList.toggle("empty", !picked.size);
      go.disabled = !picked.size;
    };
    sync();
    return { body: [h("p.la-help", {}, `${ask.need} parça seç.`), bar, h("div.la-chips", {}, chips), go], keys: () => chips, sync,
      show: (r) => ask.chips.forEach((c, i) => {
        if (r.solution.includes(c.id)) mark(chips[i], true);
        else if (r.parts[c.id] === false) mark(chips[i], false);
      }) };
  }

  function value() {
    const input = h("input", { type: "text", "aria-label": ask.label, placeholder: ask.label, autocomplete: "off", autocapitalize: "off", spellcheck: "false", maxlength: "120" });
    const go = h("button.btn.primary.la-check", { type: "submit", disabled: true }, "Kontrol et");
    const sync = () => { go.disabled = !input.value.trim(); };
    input.addEventListener("input", sync);
    const form = h("form.la-value", { onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) send(input.value); } }, input, go);
    return { body: form, sync, keys: () => [],
      show: (r) => { input.classList.add(r.correct ? "is-right" : "is-wrong"); if (!r.correct) form.append(h("span.la-fix", {}, `Doğrusu: ${r.solution}`)); } };
  }
}

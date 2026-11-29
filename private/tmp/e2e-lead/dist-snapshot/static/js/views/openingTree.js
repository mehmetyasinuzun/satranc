// Acilis haritasi: simdiki acilis kok, kitaptaki dallar acilip kapanan bir agac.
// Veri core/opening_tree.py'nin overview()/tree() ciktisidir. Gambit dallari
// simsekle isaretlenir; altta "buradan gidebilecegin gambitler" listesi durur.
// Bilesendir, rota degildir: tahtaya cizim cagirana birakilir (onPreview/onPick).
// Klavye: ok tuslari agacta gezer (WAI-ARIA tree), Enter/Bosluk dali secer.

import { h, icon } from "../ui/dom.js";
import { fmtSan } from "./common.js";

const SIDE = { white: "beyaz", black: "siyah" };
const SIDE_GEN = { white: "Beyazın", black: "Siyahın" };

/** "1.e4 e5 2.f4" metnindeki SAN parcalarini kullanicinin gosterim ayarina cevirir. */
function fmtLine(text) {
  return String(text || "").split(" ").map((token) => {
    const m = token.match(/^(\d+\.(?:…)?)(.+)$/);
    return m ? m[1] + fmtSan(m[2]) : fmtSan(token);
  }).join(" ");
}

function gambitTag(node) {
  if (!node.gambit) return null;
  const materialOnly = node.gambit_by === "material";
  const title = materialOnly
    ? `${SIDE_GEN[node.side]} hamlesi materyal bırakıyor`
    : `${SIDE_GEN[node.side]} gambiti${node.gambit_name ? `: ${node.gambit_name}` : ""}`;
  return h(`span.ot-tag${materialOnly ? ".ot-tag-soft" : ""}`, { title },
    icon("bolt", "sm"), materialOnly ? "materyal verir" : "gambit", h("span.ot-tag-side", {}, `· ${SIDE[node.side]}`));
}

function linesLabel(node) {
  if (node.leaf) return "kitap biter";
  return `${node.lines} hat`;
}

/**
 * @param {object} data  overview()/tree() kok dugumu (istege bagli `gambits` listesiyle)
 * @param {{onPick?: Function, onPreview?: Function}} handlers
 *   onPreview(node) uzerine gelince/odaklaninca, ayrilinca onPreview(null);
 *   onPick(node) tiklayinca ya da Enter/Bosluk ile. Gambit kayitlari da ayni
 *   bicimde (moves, san, fen) gelir.
 */
export function renderOpeningTree(data, { onPick, onPreview } = {}) {
  const root = data || {};
  const items = [];   // gorunur sira icin tum treeitem ogeleri
  let active = null;

  const preview = (node) => onPreview?.(node);
  const pick = (node) => onPick?.(node);

  function setActive(li, { focus = true } = {}) {
    if (!li) return;
    if (active && active !== li) active.tabIndex = -1;
    active = li;
    li.tabIndex = 0;
    if (focus) li.focus();
  }

  function visible() {
    return items.filter((li) => !li.closest(".ot-group[hidden]"));
  }

  function toggle(li, open) {
    const group = li.querySelector(":scope > .ot-group");
    if (!group) return;
    const next = open ?? group.hidden;
    group.hidden = !next;
    li.setAttribute("aria-expanded", String(next));
  }

  function item(node, level) {
    const kids = node.children || [];
    const hasKids = kids.length > 0;
    const li = h(`li.ot-item${node.gambit ? ".ot-is-gambit" : ""}${node.named === false ? ".ot-inherit" : ""}`, {
      role: "treeitem", tabindex: "-1", "aria-level": String(level),
      "aria-expanded": hasKids ? "false" : null,
      "aria-label": [fmtSan(node.san), node.name, linesLabel(node), node.gambit ? "gambit" : null].filter(Boolean).join(", "),
    });
    const twist = hasKids
      ? h("span.ot-twist", { "aria-hidden": "true", onclick: (e) => { e.stopPropagation(); toggle(li); setActive(li); } }, icon("next", "sm"))
      : h("span.ot-twist.ot-twist-none", { "aria-hidden": "true" });
    const row = h("div.ot-row", {
      onclick: () => { setActive(li); pick(node); },
      onmouseenter: () => preview(node),
    },
    twist,
    h("span.ot-san", {}, fmtSan(node.san)),
    h("span.ot-name", {}, node.name || "Adsız hat", node.eco ? h("span.ot-eco", {}, node.eco) : null),
    gambitTag(node),
    h("span.ot-lines", {}, linesLabel(node)));
    li.appendChild(row);
    li._node = node;
    items.push(li);
    if (hasKids) {
      const group = h("ul.ot-group", { role: "group", hidden: true }, kids.map((k) => item(k, level + 1)),
        node.more ? h("li.ot-more", { role: "none" }, `+${node.more} dal daha`) : null);
      li.appendChild(group);
    }
    return li;
  }

  const children = root.children || [];
  const tree = h("ul.ot-tree", { role: "tree", "aria-label": "Açılış dalları" },
    children.map((n) => item(n, 1)),
    root.more ? h("li.ot-more", { role: "none" }, `+${root.more} dal daha`) : null);

  tree.addEventListener("focusin", (e) => {
    const li = e.target.closest?.(".ot-item");
    if (li && li._node) { setActive(li, { focus: false }); preview(li._node); }
  });

  tree.addEventListener("keydown", (e) => {
    const li = e.target.closest?.(".ot-item");
    if (!li) return;
    const list = visible();
    const at = list.indexOf(li);
    const group = li.querySelector(":scope > .ot-group");
    const parent = li.parentElement?.closest(".ot-item");
    let handled = true;
    switch (e.key) {
      case "ArrowDown": setActive(list[at + 1]); break;
      case "ArrowUp": setActive(list[at - 1]); break;
      case "Home": setActive(list[0]); break;
      case "End": setActive(list[list.length - 1]); break;
      case "ArrowRight":
        if (group?.hidden) toggle(li, true);
        else if (group) setActive(group.querySelector(":scope > .ot-item"));
        break;
      case "ArrowLeft":
        if (group && !group.hidden) toggle(li, false);
        else if (parent) setActive(parent);
        break;
      case "Enter": case " ": pick(li._node); break;
      default: handled = false;
    }
    if (handled) e.preventDefault();
  });

  const first = items[0];
  if (first) first.tabIndex = 0;

  const head = h("header.ot-head", {},
    h("div.micro", {}, "Açılış haritası"),
    h("div.ot-root", {},
      h("b.ot-root-name", {}, root.name || "Başlangıç konumu"),
      root.eco ? h("span.ot-eco", {}, root.eco) : null),
    root.text ? h("div.ot-root-path", {}, fmtLine(root.text)) : null);

  const empty = children.length ? null
    : h("p.ot-empty", {}, root.in_book === false
      ? "Kitaptan çıkıldı: bu konumdan bilinen adlı bir dal yok."
      : "Kitap bu hatta burada bitiyor.");

  const gambits = (root.gambits || []).slice(0, 8);
  const gambitList = gambits.length ? h("section.ot-gambits", { "aria-label": "Ulaşılabilen gambitler" },
    h("div.micro", {}, "Buradan gidebileceğin gambitler"),
    h("ul.ot-glist", {}, gambits.map((g) => h("li", {},
      h("button.ot-gambit", {
        type: "button",
        onclick: () => pick(g),
        onmouseenter: () => preview(g),
        onfocus: () => preview(g),
      },
      h("span.ot-gname", {}, icon("bolt", "sm"), g.name),
      h("span.ot-gline", {}, fmtLine(g.text)),
      h("span.ot-gnote", {}, gambitNote(g))))))) : null;

  const el = h("section.ot", {}, head, tree, empty, gambitList);
  el.addEventListener("mouseleave", () => preview(null));
  el.addEventListener("focusout", (e) => { if (!el.contains(e.relatedTarget)) preview(null); });
  return el;
}

function gambitNote(g) {
  const who = `${SIDE_GEN[g.side]} gambiti`;
  if (!g.cooperate || !g.replies?.length) return `${who} · sıradaki hamleyle`;
  const replies = g.replies.map(fmtSan).join(", ");
  return `${who} · ${SIDE[g.cooperate]} ${replies} oynarsa`;
}

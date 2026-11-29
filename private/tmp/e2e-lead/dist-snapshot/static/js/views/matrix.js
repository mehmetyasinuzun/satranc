// Teknik matrisi: sutunlar oyunun evreleri, satirlar teknikler. Her hucre iki
// tarafli sayar: kirmizi = rakibin sana karsi, mavi = senin kullandigin.
// Bilesendir (yonlendirilen gorunum degil); veri profiling/matrix.py'den gelir.

import { h } from "../ui/dom.js";
import { ttpChip } from "./ttp.js";

const LEVELS = 4;

function level(n, max) {
  if (!n || !max) return 0;
  return Math.max(1, Math.min(LEVELS, Math.ceil((n / max) * LEVELS)));
}

function cellLabel(stage, tech, cell) {
  const where = `${stage.label} evresi, ${tech.code} ${tech.label}`;
  if (!cell.red && !cell.blue) return `${where}: kullanılmadı`;
  return `${where}: düşman ${cell.red} kez, sen ${cell.blue} kez kullandı`;
}

function counter(side, n, max) {
  return h(`span.mx-count.mx-${side}.mx-i${level(n, max)}`, { "aria-hidden": "true" }, n ? String(n) : "·");
}

/** Matris tablosu. ``onCell(cell)`` dolu bir hucre secilince cagrilir. */
export function renderMatrix(data, { onCell, hideEmptyRows = false } = {}) {
  const stages = data?.stages || [];
  const techniques = data?.techniques || [];
  const totals = data?.totals || {};
  const max = totals.max_cell || 0;
  const byKey = new Map((data?.cells || []).map((c) => [`${c.stage}|${c.technique}`, c]));
  const blank = (stage, technique) => ({ stage, technique, red: 0, blue: 0, red_examples: [], blue_examples: [] });
  let active = null;

  const activate = (btn, cell) => {
    active?.classList.remove("is-active");
    active?.setAttribute("aria-pressed", "false");
    active = btn;
    btn.classList.add("is-active");
    btn.setAttribute("aria-pressed", "true");
    onCell?.(cell);
  };

  const head = h("thead", {},
    h("tr", {},
      h("th.mx-corner", { scope: "col" }, "Teknik"),
      stages.map((s) => h("th.mx-stage", { scope: "col", title: s.hint }, s.label)),
      h("th.mx-sum", { scope: "col" }, "Toplam")));

  const rows = [];
  for (const t of techniques) {
    const sum = totals.by_technique?.[t.key] || { red: 0, blue: 0 };
    if (hideEmptyRows && !sum.red && !sum.blue) continue;
    const typical = new Set(t.stages || []);
    rows.push(h("tr", {},
      // Satir basi bir cip: uzerine gelince / dokununca teknigin ne oldugu ve tahtada nasil fark edildigi acilir.
      h("th.mx-tech", { scope: "row" }, ttpChip({ id: t.code, name: t.label, key: t.key }, { kind: "chess", attack: t.attack || null })),
      stages.map((s) => {
        const cell = byKey.get(`${s.key}|${t.key}`) || blank(s.key, t.key);
        const label = cellLabel(s, t, cell);
        if (!cell.red && !cell.blue) {
          return h(`td.mx-cell.mx-empty${typical.has(s.key) ? "" : ".mx-atypical"}`, { title: label },
            h("span.mx-dash", { "aria-hidden": "true" }, "–"), h("span.mx-sr", {}, "kullanılmadı"));
        }
        const btn = h("button.mx-hit", { type: "button", "aria-label": label, "aria-pressed": "false", title: label },
          counter("red", cell.red, max), counter("blue", cell.blue, max));
        btn.addEventListener("click", () => activate(btn, cell));
        return h("td.mx-cell", {}, btn);
      }),
      h("td.mx-sum", {}, h("span.mx-red-ink", {}, String(sum.red)), " / ", h("span.mx-blue-ink", {}, String(sum.blue)))));
  }

  const foot = h("tfoot", {},
    h("tr", {},
      h("th", { scope: "row" }, "Toplam"),
      stages.map((s) => {
        const v = totals.by_stage?.[s.key] || { red: 0, blue: 0 };
        return h("td.mx-sum", {}, h("span.mx-red-ink", {}, String(v.red)), " / ", h("span.mx-blue-ink", {}, String(v.blue)));
      }),
      h("td.mx-sum", {}, h("span.mx-red-ink", {}, String(totals.red || 0)), " / ",
        h("span.mx-blue-ink", {}, String(totals.blue || 0)))));

  const table = h("table.mx-table", {},
    h("caption.mx-sr", {}, "Teknik matrisi: evrelere göre düşmanın ve senin kullandığın teknikler"),
    head, h("tbody", {}, rows), foot);
  table.addEventListener("keydown", (e) => move(e, table));

  const empty = !totals.red && !totals.blue;
  if (empty) {
    return h("div.mx", {}, h("p.mx-none", {}, totals.games === 1
      ? "Bu oyunda sayılacak bir teknik yok." : "Bu oyunlarda henüz sayılacak bir teknik yok."));
  }
  return h("div.mx", {},
    h("div.mx-legend", {},
      h("span.mx-key.mx-red", {}, "Düşman"), h("span", {}, "sana karşı kullandığı"),
      h("span.mx-key.mx-blue", {}, "Sen"), h("span", {}, "senin kullandığın"),
      onCell ? h("span.mx-note", {}, "Örnek hamleler için hücreyi seç.") : null),
    h("div.mx-scroll", { tabindex: "0", role: "region", "aria-label": "Teknik matrisi, yatay kaydırılabilir" }, table));
}

// Ok tuslari: ayni satir/sutundaki bir sonraki dolu hucreye gecer.
function move(e, table) {
  const dirs = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
  const d = dirs[e.key];
  const td = e.target.closest?.("td.mx-cell");
  if (!d || !td) return;
  const grid = [...table.tBodies[0].rows].map((tr) => [...tr.cells]);
  let r = grid.findIndex((row) => row.includes(td));
  let c = grid[r].indexOf(td);
  for (;;) {
    r += d[0]; c += d[1];
    const next = grid[r]?.[c];
    if (!next || !next.classList.contains("mx-cell")) return;
    const btn = next.querySelector("button.mx-hit");
    if (btn) { e.preventDefault(); btn.focus(); return; }
  }
}

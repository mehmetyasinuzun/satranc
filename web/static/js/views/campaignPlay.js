// Sefer oyununda ekran parcalari: bakiye, puanla alinan ipucu / plan / ek sure ve oyun
// sonunda sefer sonucu (sonuc, puan satirlari, acilanlar, siradaki gorev).
// Seferde ipucu ve plan ucretsiz uclardan alinmaz (409); geri alma yoktur.

import { h, icon } from "../ui/dom.js";
import { api } from "../core/api.js";
import { navigate, href } from "../core/router.js";
import { toast, tooltip } from "../ui/overlays.js";
import { sound } from "../ui/sound.js";
import * as fx from "../ui/fx.js";
import { onCampaignResult } from "../core/vault.js";

// Bakiye baglantisi (puan defteri). campaign.js'e bagli kalmamak icin burada: oyun ekrani
// sefer ekranlarinin modullerini yuklemez.
function balanceChip(balance) {
  return h("a.cp-balance", { href: href("sefer", ["defter"]), title: "Puan defterini aç" },
    icon("stamp", "sm"), h("span", {}, "Bakiye "), h("b.mono", {}, String(balance ?? 0)), h("span", {}, " puan"));
}

/** hooks: { ui (play.js dugmeleri), applyState(state) } */
export function createCampaignPlay({ liveId, hooks }) {
  let info = null;           // state.campaign
  let balance = 0;
  const chipSlot = h("span");
  const timeBtn = h("button.btn.sm", { onclick: () => buyTime() }, icon("clock", "sm"), "");
  const note = h("span.small.faint.cp-play-note");
  const resultSlot = h("div");
  const el = h("div.cp-play", {}, h("div.cp-play-bar", {}, chipSlot, timeBtn, note), resultSlot);
  const { hintBtn, planBtn, takebackBtn } = hooks.ui;
  tooltip(takebackBtn, "Seferde geri alma yok: her hamle kayda geçer.");

  function label(btn, text) {
    const span = btn.querySelector(".lbl");
    if (span) { span.textContent = text; return; }
    const last = btn.lastChild;
    if (last?.nodeType === Node.TEXT_NODE) last.textContent = text; else btn.append(text);
  }

  function draw(state) {
    const prices = info?.prices || {};
    chipSlot.replaceChildren(balanceChip(balance));
    label(hintBtn, `İpucu · ${prices.hint ?? "?"}`);
    label(planBtn, `Plan · ${prices.plan ?? "?"}`);
    const active = state?.status === "active";
    const short = (p) => balance < (p ?? Infinity);
    if (active && short(prices.hint)) hintBtn.disabled = true;
    if (active && short(prices.plan)) planBtn.disabled = true;
    hintBtn.title = short(prices.hint) ? `Bakiye yetmiyor: ipucu ${prices.hint} puan` : `İpucu satın al: ${prices.hint} puan · H`;
    planBtn.title = short(prices.plan) ? `Bakiye yetmiyor: plan ${prices.plan} puan` : `Harekât planı satın al: ${prices.plan} puan · P`;
    takebackBtn.disabled = true;
    const timed = !!state?.clocks && !state?.overtime;
    timeBtn.hidden = !active || !timed;
    label(timeBtn, `+60 sn · ${prices.time ?? "?"}`);
    timeBtn.disabled = !active || short(prices.time) || !(info?.time_purchases_left > 0);
    timeBtn.title = !(info?.time_purchases_left > 0) ? "Bu oyunda ek süre hakkın bitti"
      : short(prices.time) ? `Bakiye yetmiyor: ek süre ${prices.time} puan` : `Saatine 60 saniye ekle (${info.time_purchases_left} hak kaldı)`;
    const reasons = [];
    if (active && short(prices.hint)) reasons.push(`ipucu ${prices.hint}`);
    if (active && short(prices.plan)) reasons.push(`plan ${prices.plan}`);
    note.textContent = !active ? "" : reasons.length
      ? `Bakiye yetmiyor (${reasons.join(", ")} puan). Doğru tahmin ve alarm puan kazandırır.`
      : "İpucu, plan ve ek süre puanla alınır.";
  }

  function setBalance(value, state) {
    if (value === undefined || value === null) return;
    balance = value;
    draw(state || hooks.state());
  }

  async function buy(item) {
    try {
      const r = await api.post("/api/campaign/purchase", { item, live_id: liveId });
      balance = r.balance;
      sound.tick();
      toast(r.ledger ? `${r.ledger.reason}: ${r.ledger.delta} puan · bakiye ${r.balance}` : "Bu konumda zaten almıştın: puan düşülmedi.", "info", { duration: 2200 });
      draw(hooks.state());
      return r;
    } catch (e) {
      toast(e.message, "error");
      throw e;
    }
  }

  async function buyTime() {
    timeBtn.disabled = true;
    try {
      const r = await buy("time");
      if (r.state) hooks.applyState(r.state, { animate: false });
    } catch { draw(hooks.state()); }
  }

  async function fetchResult() {
    for (let i = 0; i < 12; i++) {
      try { return await api.get(`/api/campaign/result/${liveId}`); } catch (e) {
        if (e.status !== 409) throw e;
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    throw new Error("Sefer sonucu henüz hazır değil.");
  }

  const handles = [];
  return {
    el,
    destroy() { handles.forEach((x) => x.cancel()); },
    onState(state) {
      info = state.campaign || info;
      if (info) balance = info.balance;
      draw(state);
    },
    onReply(next) {
      const fr = next.forecast_result || next.forecast_line_result;
      setBalance(fr?.intel_balance ?? next.alarm_result?.intel_balance, next);
    },
    /** Seferde ipucu satin alinir; donen ipucu normal ipucu yukudur. */
    async buyHint() { return (await buy("hint")).effect; },
    async buyPlan() { return (await buy("plan")).effect; },
    /** Oyun sonu: sefer sonucu karti ve sonuc kartina "Sefere don" / "Siradaki gorev". */
    async showResult(endRow, { card = null, animate = true } = {}) {
      resultSlot.replaceChildren(h("div.busy-line"));
      const back = h("button.btn", { onclick: () => navigate("sefer") }, icon("back", "sm"), "Sefere dön");
      endRow?.prepend(back);
      let r;
      try {
        r = await fetchResult();
      } catch (e) {
        resultSlot.replaceChildren(h("p.small.faint", {}, `Sefer sonucu alınamadı: ${e.message}`));
        return;
      }
      balance = r.balance;
      draw({ status: "finished" });
      const res = r.result || {};
      let next = null;
      try { next = (await api.get("/api/campaign")).current; } catch { /* siradaki gorev dugmesi cikmaz */ }
      if (next) {
        endRow?.prepend(h("button.btn.primary", { onclick: () => navigate("sefer", ["gorev", next]) }, "Sıradaki görev"));
      }
      const unlocked = res.unlocked || [];
      onCampaignResult(res);
      // Sonuc kartinda olay sirasi: muhurden sonra puan sayar, acilanlar tek tek gelir.
      if (card) {
        const deltaEl = h("b.mono.ps-cp-delta", {}, "0");
        const balEl = h("b.mono", {}, String(r.balance - (res.delta || 0)));
        const block = h("div.ps-cp-outcome", {},
          h("div.ps-cp-points", {}, h("span.small", {}, "İstihbarat puanı"), deltaEl,
            h("span.small.faint", {}, "· bakiye"), balEl),
          unlocked.length ? h("ul.ps-cp-unlocked", {}, unlocked.map((u) => h("li", {}, icon("check", "sm"),
            u.type === "region" ? `Yeni bölge açıldı: ${u.name || u.key}` : `Yeni görev açıldı: ${u.title || u.key}`))) : null);
        endRow?.before(block);
        const run = () => {
          handles.push(fx.countTo(deltaEl, res.delta || 0, { from: 0, delta: false, format: (n) => `${n > 0 ? "+" : ""}${Math.round(n)}`, sound: animate }));
          handles.push(fx.countTo(balEl, r.balance, { from: r.balance - (res.delta || 0), delta: false, sound: false }));
          if (unlocked.length) handles.push(fx.dossier(block.querySelector(".ps-cp-unlocked"), { kind: "dost", sound: animate }));
        };
        // Muhur yaklasik 2 sn sonra basilir (play.js); puan ondan sonra sayar.
        if (animate) setTimeout(run, 2600); else run();
      }
      resultSlot.replaceChildren(h("section.sheet.cp-result", { "data-tour": "end-debrief" },
        h("header.sheet-head", {}, h("div.micro", {}, "Sefer sonucu")),
        h("div.cp-result-head", {},
          h(`b.cp-outcome.cp-${res.outcome}`, {}, res.outcome_tr || res.outcome || "Sonuç"),
          h("span", {}, r.mission?.title || ""),
          h("span.grow"),
          h(`b.mono.${(res.delta || 0) >= 0 ? "cp-plus" : "cp-minus"}`, {}, `${res.delta > 0 ? "+" : ""}${res.delta ?? 0} puan`)),
        res.termination ? h("p.small.faint", {}, `Bitiş: ${res.termination}`) : null,
        unlocked.length ? h("div.notice.good", {}, icon("check", "sm"), h("div", {},
          h("div.msg", {}, "Açıldı"),
          h("ul.cp-unlocked", {}, unlocked.map((u) => h("li", {},
            u.type === "region" ? `Yeni bölge: ${u.name || u.key}` : `Yeni görev: ${u.title || u.key}`))))) : null,
        (r.points || []).length ? h("table.data.cp-ledger", {},
          h("thead", {}, h("tr", {}, h("th", {}, "Bu oyunda"), h("th.num", {}, "Puan"))),
          h("tbody", {}, r.points.map((p) => h("tr", {}, h("td", {}, p.reason),
            h(`td.num.mono.${p.delta >= 0 ? "cp-plus" : "cp-minus"}`, {}, `${p.delta > 0 ? "+" : ""}${p.delta}`))))) : null,
        h("p.small", {}, `Bakiye: ${r.balance} puan · `,
          h("button.linklike", { onclick: () => navigate("sefer", ["defter"]) }, "Puan defteri"))));
      if (res.outcome === "win") sound.correct(3);
    },
  };
}

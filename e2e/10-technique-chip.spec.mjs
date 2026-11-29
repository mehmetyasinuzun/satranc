// 10. Teknik cipi (views/ttp.js): dusman gorevinde yan seritteki teknik cipine dokun/tikla, kart acilir,
// ekranda kalir, disari dokununca (masaustunde Esc ile) kapanir. Ayrica dusman tarzli motorun yanit suresi.

import { test, expect } from "@playwright/test";
import { Findings, api, boardGeom, isTouch, openGame, press, record, shot, squareXY, watchConsole } from "./helpers.mjs";
import { fullyInView, readyPlayer } from "./feature-helpers.mjs";

const ADVERSARY = "G0034"; // Sandworm Team: teknik listesinde T1485 var (QA senaryosuyla ayni)

/** Tarzli (dusmanli) oyunda motor yanit suresi: 3 hamle, sunucu yaniti icinde motorun hamlesi dahil. */
async function styledReplies(page) {
  const g = await api(page, "POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 300, mode: "free", adversary: ADVERSARY });
  if (!g.ok) return { error: g.error };
  const times = [];
  let state = g.data;
  for (let i = 0; i < 3; i++) {
    const legal = state.board?.legal_moves || {};
    const pref = ["e2e4", "g1f3", "f1c4", "d2d4", "b1c3"].find((u) => legal[u.slice(0, 2)]?.includes(u.slice(2, 4)));
    const from = Object.keys(legal)[0];
    const uci = pref || (from ? from + legal[from][0] : null);
    if (!uci) break;
    const t = Date.now();
    const r = await api(page, "POST", `/api/play/${g.data.live_id}/move`, { uci });
    times.push(Date.now() - t);
    if (!r.ok || r.data.status !== "active") break;
    state = r.data;
  }
  await api(page, "DELETE", `/api/play/${g.data.live_id}`);
  return { times, meanMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null };
}

test("Teknik cipi ve tarzlı motor", async ({ page }, testInfo) => {
  const f = new Findings(testInfo);
  const log = watchConsole(page);
  const shots = [];
  const out = {};
  const touch = isTouch(testInfo);
  await readyPlayer(page, testInfo);
  out.styledReply = await styledReplies(page);
  f.check(!out.styledReply.error, "yuksek", `Düşmanlı oyun açılamadı: ${out.styledReply.error}`);
  f.check((out.styledReply.meanMs ?? 0) < 4000, "orta", `Düşman tarzlı motor yanıtı yavaş: ortalama ${out.styledReply.meanMs} ms`);

  const game = await openGame(page, { mode: "mission", elo: 1320, movetime_ms: 300, adversary: ADVERSARY });
  const chip = page.locator(".ps-rail .ms-ttp .ttp-chip").first();
  const exists = await chip.waitFor({ state: "attached", timeout: 15_000 }).then(() => true, () => false);
  f.check(exists, "yuksek", "Yan şeritte düşmanın teknik cipleri yok");
  if (exists) {
    if (!(await chip.isVisible())) {
      // Odak kipinde yan serit cekmecede: oyuncu "Panel"i acar.
      out.openedDrawer = true;
      await press(page, page.getByRole("button", { name: "Kontrol paneli" }));
      await page.waitForTimeout(400);
    }
    await chip.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    out.chipSize = await chip.boundingBox();
    if (touch) f.check(out.chipSize && out.chipSize.height >= 32, "dusuk", `Teknik cipi dokunmak için küçük (${Math.round(out.chipSize?.width)}×${Math.round(out.chipSize?.height)})`);
    await press(page, chip);
    const pop = page.locator(".ttp-pop.in");
    const opened = await pop.waitFor({ timeout: 6000 }).then(() => true, () => false);
    f.check(opened, "yuksek", `Teknik cipine ${touch ? "dokununca" : "tıklayınca"} kart açılmadı`);
    if (opened) {
      await page.waitForTimeout(450);
      shots.push(await shot(page, testInfo, "a-teknik-karti"));
      out.card = { text: (await pop.innerText()).slice(0, 240), role: await pop.getAttribute("role"), expanded: await chip.getAttribute("aria-expanded") };
      f.check(await fullyInView(pop), "orta", `Teknik kartı ekrandan taşıyor (${JSON.stringify(await pop.boundingBox())})`);
      f.check(out.card.role === "dialog" && out.card.expanded === "true", "dusuk", "Kart rolü ya da cipin aria-expanded bilgisi eksik");
      f.check(/T\d{4}/.test(out.card.text) && out.card.text.length > 40, "orta", `Kartta teknik kimliği ya da açıklaması yok: "${out.card.text.slice(0, 80)}"`);
      // Disari dokun: kartin disindaki bos bir kareye (tahta) ya da kenar bosluguna.
      const box = await pop.boundingBox();
      const g = await boardGeom(page);
      const candidates = ["a5", "h4", "d5", "e4"].map((sq) => squareXY(g, sq));
      const vp = page.viewportSize();
      const inBox = (p) => p.x >= box.x - 4 && p.x <= box.x + box.width + 4 && p.y >= box.y - 4 && p.y <= box.y + box.height + 4;
      // Telefonda kart neredeyse tum ekrani kaplar: tahta karelerinin hepsi altinda kalabilir. O zaman ust seridin
      // sag ucu (bos alan, kartin ustu) ya da kartin alti kullanilir.
      out.cardCovers = +((box.width * box.height) / (vp.width * vp.height)).toFixed(2);
      const outside = candidates.find((p) => !inBox(p) && p.y > 0 && p.y < vp.height)
        || (box.y > 40 ? { x: vp.width - 12, y: box.y - 16 } : { x: vp.width / 2, y: Math.min(vp.height - 8, box.y + box.height + 16) });
      out.outsideTap = outside;
      f.check(out.cardCovers < 0.6 || /kapat/i.test(await pop.innerHTML()), "orta",
        `Teknik kartı ekranın %${Math.round(out.cardCovers * 100)}'ini kaplıyor ve kapatma düğmesi yok: kapatmak için dar bir kenara dokunmak gerekiyor`);
      if (touch) await page.touchscreen.tap(outside.x, outside.y);
      else await page.mouse.click(outside.x, outside.y);
      const closed = await page.locator(".ttp-pop").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
      f.check(closed, "orta", `Kartın dışına ${touch ? "dokununca" : "tıklayınca"} kart kapanmadı`);
      if (!touch) {
        await chip.click();
        await pop.waitFor({ timeout: 4000 }).catch(() => {});
        await page.keyboard.press("Escape");
        const esc = await page.locator(".ttp-pop").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
        const focus = await chip.evaluate((el) => el === document.activeElement);
        f.check(esc && focus, "dusuk", `Esc kartı kapatmadı ya da odak cipe dönmedi (kapandı: ${esc}, odak: ${focus})`);
      }
    }
  }
  await api(page, "DELETE", `/api/play/${game.id}`);
  f.check(!log.errors.length, "orta", `Konsol hataları: ${log.errors.slice(0, 4).join(" | ")}`);
  record(testInfo, { metrics: { styledReplyMeanMs: out.styledReply.meanMs }, ...out, errors: log.errors, shots, findings: f.items });
  expect(exists).toBe(true);
});

// 12. Guc saglamasi: ayni 14 konumda motor 600 ve 2000 seviyesinde birer hamle oynar; her hamlenin kaybi
// uygulamanin kendi analiz ucuyla (/api/analyze/position) kazanma yuzdesi olarak olculur. 600 seviyesi gozle
// gorulur bicimde daha cok hata yapmali. Motor tarayicidan bagimsiz oldugu icin iki profilde kosar.

import { test } from "@playwright/test";
import { Findings, api, record } from "./helpers.mjs";
import { readyPlayer } from "./feature-helpers.mjs";

// data/demo/demo_games.pgn'den, 16. ve 24. yarim hamleden sonra, beyaz oynar, sah yok, >15 yasal hamle.
const POSITIONS = [
  "rnbqnrk1/pp2ppbp/6p1/3N4/3PP3/5N2/PPQ2PPP/R1B1KB1R w KQ - 1 9",
  "4nr1k/rp3pbp/2n3p1/8/3PP3/5N2/PP3PPP/R1B1KB1R w KQ - 0 13",
  "r1bqrbk1/pppn1ppp/4pn2/1N1p4/P2P4/4PN2/1PP1BPPP/R1BQ1RK1 w - - 3 9",
  "r1b1rbk1/pp1n1ppp/2p1p3/3p2q1/P2P4/1P2P3/2P1BPPP/RNBQ1RK1 w - - 0 13",
  "rn2kb1r/ppp2p2/3qbnp1/4p2p/3pP3/P4NN1/1PPPBPPP/R1BQ1RK1 w kq - 0 9",
  "r3k2r/pppn1pbn/3q2p1/4p2p/3pP3/P4NN1/1PPP1PPP/R1BQ1RK1 w kq - 2 13",
  "rn2kb1r/ppq1ppp1/2p2n1p/5b2/2PP4/1Q3N2/PP2BPPP/RNB2RK1 w kq - 0 9",
  "rnq2rk1/pp2ppb1/2p2n1p/5bp1/2PP4/1Q3NBP/PP2BPP1/RN1R2K1 w - - 1 13",
  "rnb1kb1r/pp1p1ppp/7n/2ppP3/q7/5N1P/PPPB1PP1/RN1QKB1R w KQkq - 4 9",
  "rnb1k2r/p2pbppp/1p6/2ppP3/1q6/2N1BN1P/PPP1BPP1/R2QK2R w KQkq - 2 13",
  "rn1q1rk1/pb3ppp/1ppbpn2/3p4/2PP4/3BPN2/PP1N1PPP/R1BQR1K1 w - - 4 9",
  "rn1q1rk1/pb1n1ppp/1p1Pp3/2p1P1b1/3P4/3B1N2/PP1N1PPP/R1BQR1K1 w - - 1 13",
  "rn2k2r/pppqbppp/4bn2/8/3pP3/P2P2P1/1PP2PBP/R1BQK1NR w KQkq - 1 9",
  "r3kb1r/1ppq1p1p/2n1bnpB/p7/3pP3/P2P2PP/1PP1QPB1/1R2K1NR w Kkq - 2 13",
];
const LEVELS = [600, 2000];

/** Konumdan sonra hamle (uci) ile olusan FEN: uygulamanin kendi ucuyla. */
async function after(page, fen, uci) {
  const r = await api(page, "POST", "/api/analyze/apply", { fen, uci, profile: "scan" });
  return r.ok ? r.data.fen || r.data.board?.fen : null;
}

test("Motor gücü: 600 ile 2000 farkı", async ({ page }, testInfo) => {
  test.skip(!["chromium-1280", "webkit-iphone"].includes(testInfo.project.name), "Motor tarayıcıdan bağımsız; iki profilde yeter.");
  test.setTimeout(600_000);
  const f = new Findings(testInfo);
  await readyPlayer(page, testInfo);
  const rows = [];
  for (const fen of POSITIONS) {
    const best = await api(page, "POST", "/api/analyze/position", { fen, profile: "standard", multipv: 1 });
    if (!best.ok || !best.data.lines?.length) { rows.push({ fen, error: best.error || "çizgi yok" }); continue; }
    const wpBest = best.data.lines[0].wp; // beyazin (oynayan) kazanma yuzdesi
    const row = { fen, best: best.data.lines[0].san, wpBest };
    for (const elo of LEVELS) {
      // Oyuncu siyah: motor (beyaz) acilista hemen bir hamle oynar.
      const t = Date.now();
      const g = await api(page, "POST", "/api/play/new", { color: "black", elo, movetime_ms: 300, mode: "free", start_fen: fen });
      const ms = Date.now() - t;
      const uci = g.ok ? g.data.uci?.[0] : null;
      if (!uci) { row[elo] = { error: g.error || "motor oynamadı" }; continue; }
      const fenAfter = g.data.board?.fen || await after(page, fen, uci);
      const ev = await api(page, "POST", "/api/analyze/position", { fen: fenAfter, profile: "standard", multipv: 1 });
      // Siyahin (simdi oynayan) kazanma yuzdesi -> beyazinki 100 - wp; cizgi yoksa oyun bitti (mat): beyaz kazandi.
      const wpWhite = ev.ok && ev.data.lines?.length ? 100 - ev.data.lines[0].wp : 100;
      row[elo] = { uci, san: g.data.san?.[0], loss: Math.max(0, +(wpBest - wpWhite).toFixed(1)), ms };
      await api(page, "DELETE", `/api/play/${g.data.live_id}`);
    }
    rows.push(row);
  }
  const stat = (elo) => {
    const xs = rows.map((r) => r[elo]?.loss).filter((x) => typeof x === "number");
    return {
      n: xs.length,
      meanLoss: +(xs.reduce((a, b) => a + b, 0) / (xs.length || 1)).toFixed(1),
      mistakes: xs.filter((x) => x >= 10).length, // >=10 puan kazanma yuzdesi kaybi
      blunders: xs.filter((x) => x >= 20).length,
      meanReplyMs: Math.round(rows.map((r) => r[elo]?.ms).filter(Boolean).reduce((a, b) => a + b, 0) / (xs.length || 1)),
    };
  };
  const low = stat(600);
  const high = stat(2000);
  f.check(low.n >= 10 && high.n >= 10, "yuksek", `Yeterli ölçüm yok (600: ${low.n}, 2000: ${high.n})`);
  f.check(low.meanLoss >= high.meanLoss + 5, "yuksek", `600 seviyesi 2000'den belirgin kötü oynamıyor: ortalama kayıp ${low.meanLoss} vs ${high.meanLoss} (kazanma yüzdesi puanı)`);
  f.check(low.mistakes > high.mistakes, "orta", `600 seviyesi 2000'den çok hata yapmıyor: ${low.mistakes} vs ${high.mistakes} hata (≥10 puan)`);
  record(testInfo, { metrics: { level600: low, level2000: high }, rows, findings: f.items });
});

// Etkilesim senaryolari: kullanicinin gercekten yaptigi akislar adim adim oynatilir.
// Her adim bir beklenti; ilk karsilanmayan beklenti "hata" bulgusu olur.

import { ICON_NAMES } from "/static/js/ui/dom.js";
import { runChecks } from "/static/qa/checks.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 3000) {
  const start = performance.now();
  while (performance.now() - start < ms) {
    try { const v = fn(); if (v) return v; } catch { /* henuz yok */ }
    await sleep(50);
  }
  return null;
}

function inViewport(el) {
  const r = el.getBoundingClientRect();
  const win = el.ownerDocument.defaultView;
  return r.left >= -1 && r.top >= -1 && r.right <= win.innerWidth + 1 && r.bottom <= win.innerHeight + 1;
}

/** Senaryo icinden sunucuya istek: iframe'in profiliyle. */
async function call(win, method, url, body) {
  const pid = win.localStorage.getItem("satranc.lastProfile") || "";
  const res = await win.fetch(url, { method, headers: { "X-Satranc": "1", "X-Profile-Id": pid, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(`${url}: ${data.detail || res.status}`);
  return data;
}

/** Senaryonun ulastigi ekran durumunu ekran denetimleriyle (tasma, ad, karsitlik...) olcer. */
async function auditHere(doc, expect, label) {
  for (const a of doc.getAnimations()) {
    if (a.effect?.getComputedTiming?.().iterations !== Infinity) { try { a.finish(); } catch { /* */ } }
  }
  const freeze = doc.createElement("style");
  freeze.textContent = "*, *::before, *::after { transition: none !important; }";
  doc.head.appendChild(freeze);
  await sleep(60);
  const theme = doc.documentElement.dataset.resolvedTheme || "gece";
  const errors = runChecks(doc, { width: doc.defaultView.innerWidth, iconNames: ICON_NAMES, theme }).filter((i) => i.level === "hata");
  freeze.remove();
  expect(!errors.length, `${label}: ${errors.slice(0, 3).map((i) => `${i.check} · ${i.msg} [${i.at}]`).join(" | ")}`);
}

// Gorev denetimi icin bilinen konum: 1.e4 e5 sonrasi 2.Fa6 fili asar, tahmin sorusu gelir.
const MISSION_FEN = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";

export const SCENARIOS = [
  {
    name: "Oyun ekranı yeniden boyutlanır", view: "pano", widths: [1440],
    async run(doc, expect, win) {
      // Bekleyen tahminli bir gorev oyunu: 1440 -> 375 -> 1440, yenilemeden; tahta sigmali, soru acik kalmali.
      const game = await call(win, "POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 300, mode: "mission", start_fen: MISSION_FEN });
      const moved = await call(win, "POST", `/api/play/${game.live_id}/move`, { uci: "f1a6" });
      expect(moved.forecast_prompt, "Bilinen konumda tahmin sorusu gelmedi (sunucu)");
      win.location.hash = `#/oyna/${game.live_id}`;
      expect(await until(() => doc.querySelector(".fc:not([hidden])"), 6000), "Bekleyen tahmin sorusu açılmadı");
      const frame = win.frameElement;
      const board = () => [...doc.querySelectorAll(".bd")].map((b) => b.getBoundingClientRect()).find((r) => r.width > 100);
      const fits = () => { const r = board(); return r && r.left >= -1 && r.right <= win.innerWidth + 1; };
      const wide = board().width;
      for (const [w, label] of [[375, "375"], [1440, "1440 geri"], [375, "375 tekrar"]]) {
        frame.width = w;
        // Tarayici "resize" olayini cizim adiminda gonderir; denetim sanal zamanla kare cizmeyebilir,
        // bu yuzden olay elle gonderilir (duzeltmeden once bu olayi dinleyen yoktu; tahta kirpiliyordu).
        win.dispatchEvent(new win.Event("resize"));
        expect(await until(() => win.innerWidth === w && fits() && (w > 600 || board().width < wide), 3000),
          `Genişlik ${label}: tahta yeniden ölçülmedi (${Math.round(board()?.left)}–${Math.round(board()?.right)} / ${win.innerWidth})`);
        expect(doc.querySelector(".fc:not([hidden])") && doc.querySelector(".play-layout")?.dataset.state === "read",
          `Genişlik ${label}: bekleyen tahmin sorusu kayboldu`);
        expect(doc.documentElement.scrollWidth <= win.innerWidth + 1, `Genişlik ${label}: sayfa yana kayıyor`);
      }
      frame.width = 1440;
      await call(win, "DELETE", `/api/play/${game.live_id}`);
    },
  },
  {
    name: "Sefer: brifing ve görev", view: "sefer", widths: [360, 1440],
    async run(doc, expect, win) {
      expect(await until(() => doc.querySelector(".wm-mark.home"), 6000), "Haritada üs (Türkiye) görünmüyor");
      expect(doc.querySelector(".cp-balance"), "Bakiye görünmüyor");
      const go = await until(() => [...doc.querySelectorAll(".cp-current button")].find((b) => /Görev dosyası/.test(b.textContent)));
      expect(go, "Sıradaki görev kartında 'Görev dosyası' yok");
      go.click();
      expect(await until(() => /Görev dosyası/i.test(doc.querySelector(".view-title")?.textContent || ""), 6000), "Görev dosyası açılmadı");
      const option = await until(() => doc.querySelector(".cs-option:not(:disabled)"), 4000);
      if (option) {
        option.click();
        expect(await until(() => doc.querySelector(".cs-result .notice"), 6000), "Brifing sorusu notlanmadı");
      }
      await auditHere(doc, expect, "Sefer brifingi");
      [...doc.querySelectorAll("button")].find((b) => /Göreve (başla|dön)/.test(b.textContent))?.click();
      expect(await until(() => doc.querySelector(".cp-play-bar .cp-balance"), 8000), "Sefer oyununda bakiye görünmüyor");
      expect(/İpucu · \d+/.test(doc.querySelector(".cmd-actions")?.textContent || ""), "İpucu düğmesi fiyatı göstermiyor");
      await auditHere(doc, expect, "Sefer oyunu");
      const id = win.location.hash.match(/oyna\/(\d+)/)?.[1];
      if (id) await call(win, "POST", `/api/play/${id}/resign`);
    },
  },
  {
    name: "Alarm", view: "pano", widths: [360, 1440],
    async run(doc, expect, win) {
      const game = await call(win, "POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 300, mode: "mission",
        start_fen: "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1" });
      expect(game.alarm, "Mat konumunda alarm kurulmadı (sunucu)");
      win.location.hash = `#/oyna/${game.live_id}`;
      const banner = await until(() => doc.querySelector(".al:not([hidden])"), 6000);
      expect(banner && /^\d+$/.test(banner.querySelector(".fx-ring-num")?.textContent || ""), "Alarm şeridi ya da geri sayım halkası görünmüyor");
      const bd = doc.querySelector(".bd")?.getBoundingClientRect();
      const al = banner.getBoundingClientRect();
      expect(bd && (al.bottom <= bd.top + 1 || al.top >= bd.bottom - 1 || al.left >= bd.right - 1 || al.right <= bd.left + 1),
        "Alarm şeridi tahtanın üstüne biniyor");
      expect(doc.querySelector(".play-layout")?.dataset.state === "alarm", "Oyun ekranı alarm durumuna geçmedi");
      await auditHere(doc, expect, "Alarm");
      await call(win, "DELETE", `/api/play/${game.live_id}`);
    },
  },
  {
    name: "Vaka", view: "vaka", widths: [360, 1440],
    async run(doc, expect) {
      const option = await until(() => doc.querySelector(".cs-option"), 6000);
      expect(option, "Vaka sorusu yüklenmedi");
      expect(doc.querySelectorAll(".cs-option").length === 4, "Dört seçenek yok");
      expect(/\d:\d\d/.test(doc.querySelector(".cs-time")?.textContent || ""), "Süre sayacı görünmüyor");
      option.click();
      expect(await until(() => doc.querySelector(".cs-result .notice"), 6000), "Cevap notlanmadı");
      expect(doc.querySelector(".cs-why, .cs-sources"), "Açıklama ya da kaynak gösterilmedi");
      await auditHere(doc, expect, "Vaka cevabı");
    },
  },
  {
    name: "Düşman dosyası", view: "dusmanlar", widths: [360, 1440],
    async run(doc, expect, win) {
      const search = await until(() => doc.querySelector('.adv-search input'), 6000);
      expect(search, "Düşmanlar ekranında arama kutusu yok");
      search.value = "Charming Kitten";
      search.dispatchEvent(new win.Event("input", { bubbles: true }));
      const card = await until(() => doc.querySelectorAll(".adv-card").length === 1 && doc.querySelector(".adv-card"), 3000);
      expect(card && /Magic Hound/.test(card.textContent) && /Charming Kitten/.test(card.textContent),
        "'Charming Kitten' takma adıyla APT35 (Magic Hound) bulunamadı");
      await auditHere(doc, expect, "Düşman listesi (arama)");
      card.click();
      expect(await until(() => /Magic Hound/.test(doc.querySelector(".adv-head")?.textContent || ""), 6000), "Dosya açılmadı");
      expect(await until(() => doc.querySelector(".adv-style"), 4000), "Dosyada oyun tarzı yok");
      expect(/benzetme/i.test(doc.querySelector(".adv-analogy")?.textContent || ""), "Tarzın bir benzetme olduğu yazmıyor");
      await auditHere(doc, expect, "Düşman dosyası");
      [...doc.querySelectorAll("button")].find((b) => /Atıf ve lisans/.test(b.textContent))?.click();
      expect(await until(() => /MITRE/.test(doc.querySelector(".adv-license")?.textContent || ""), 4000), "MITRE atıf ve lisans metni açılmadı");
      doc.activeElement?.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(300);
      [...doc.querySelectorAll(".adv-head button")].find((b) => /Bu düşmana karşı oyna/.test(b.textContent))?.click();
      expect(await until(() => /Magic Hound/.test(doc.querySelector(".adp-current")?.textContent || ""), 6000),
        "Dosyadan oyuna geçince düşman seçili gelmedi");
      await auditHere(doc, expect, "Kurulum: düşman seçili");
    },
  },
  {
    name: "Görev brifingi", view: "oyna", widths: [360, 1440],
    async run(doc, expect) {
      const mission = await until(() => doc.querySelector('.seg button[data-mode="mission"]'));
      expect(mission, "Oyun türlerinde 'Görev' yok");
      mission.click();
      expect(await until(() => doc.querySelector(".ms-points")), "Görev seçilince görev tarifi görünmedi");
      const start = [...doc.querySelectorAll(".preview .btn.primary")].pop();
      expect(/Brifinge geç/.test(start?.textContent || ""), "Görevde başlat düğmesi 'Brifinge geç' olmalı");
      start.click();
      expect(await until(() => doc.querySelector(".ms-brief")), "Brifing açılmadı");
      expect(await until(() => doc.querySelector(".ms-brief .ot-tree .ot-item"), 8000), "Brifingde açılış haritası yüklenmedi");
      expect(!doc.querySelector(".orders:not(.ms-brief)"), "Brifing açıkken ayarlar da görünüyor");
      await auditHere(doc, expect, "Brifing");
      [...doc.querySelectorAll(".ms-brief button")].find((b) => /Ayarlara dön/.test(b.textContent))?.click();
      expect(await until(() => doc.querySelector(".orders:not(.ms-brief)")), "'Ayarlara dön' ayarları geri getirmedi");
    },
  },
  {
    name: "Görev: tahmin ve rapor", view: "oyna", widths: [360, 1440],
    async run(doc, expect, win) {
      const game = await call(win, "POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 300, mode: "mission", start_fen: MISSION_FEN });
      const moved = await call(win, "POST", `/api/play/${game.live_id}/move`, { uci: "f1a6" });
      expect(moved.forecast_prompt, "Bilinen konumda tahmin sorusu gelmedi (sunucu)");
      win.location.hash = `#/oyna/${game.live_id}`;
      const panel = await until(() => doc.querySelector(".fc:not([hidden])"), 6000);
      expect(panel, "Bekleyen tahmin sorusu ekranda açılmadı");
      expect(doc.querySelector(".ms-pause:not([hidden])"), "Tahmin sırasında 'Saatler durdu' notu yok");
      expect(/Düşmanı oku/.test(doc.getElementById("cmd-turn")?.textContent || ""), "Durum bandı tahmin sırasını söylemiyor");
      expect(doc.querySelector(".play-layout")?.dataset.state === "read", "Oyun ekranı 'düşmanı oku' durumunda değil");
      expect(doc.querySelectorAll(".nameplate .clock.fx-frozen").length >= 1 || !doc.querySelector(".nameplate .clock:not(.hidden)"),
        "Tahmin sırasında saatler donmuş görünmüyor");
      await auditHere(doc, expect, "Tahmin sorusu");
      [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "Geç")?.click();
      // Tahmin gecilince sira oyuncuya doner: bant "Sıra sende" ya da (teori disinda) "Planını beyan et" der.
      expect(await until(() => doc.querySelector(".fc[hidden]") && ["mine", "plan"].includes(doc.querySelector(".play-layout")?.dataset.state), 10000),
        "Tahmin geçilince oyun sürmedi");
      await call(win, "POST", `/api/play/${game.live_id}/resign`);
      win.location.hash = "#/pano";
      await until(() => doc.querySelector(".view-pano, #main .view:not(.view-oyna)"), 3000);
      win.location.hash = `#/oyna/${game.live_id}`;
      expect(await until(() => doc.querySelector(".ms-report .ms-rep-list li"), 6000), "Görev raporu ya da tahmin kaydı görünmüyor");
      expect(doc.querySelector(".play-layout")?.dataset.state === "over", "Oyun ekranı 'oyun bitti' durumunda değil");
      expect(await until(() => doc.querySelector(".endcard .fx-seal"), 4000), "Görev sonucu mühürle basılmadı");
      await auditHere(doc, expect, "Görev raporu");
    },
  },
  {
    // Tahta oyun boyunca tek boyut ve tek yerde: tahmin sorusu, cevabi, alarm ve oyun sonu tahtayi oynatmaz.
    name: "Oyun ekranı: tahta yerinde kalır", view: "pano", widths: [375, 1280],
    async run(doc, expect, win) {
      const box = () => {
        const r = doc.querySelector(".play-layout .bd")?.getBoundingClientRect();
        return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(",") : "yok";
      };
      const state = () => doc.querySelector(".play-layout")?.dataset.state;
      // Ayni oyunu yeniden acmak icin baska bir oyundan gecilir (panoya donulmez): odak kipi hic kapanmaz,
      // uygulama kenar cubugu kayma gecisine girmez; olculen fark yalniz oyun ekraninindir.
      const hop = await call(win, "POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 300, mode: "mission" });
      const open = async (id, ready) => {
        win.location.hash = `#/oyna/${hop.live_id}`;
        await until(() => doc.querySelector(".play-layout .bd") && win.location.hash.endsWith(`/${hop.live_id}`), 6000);
        await sleep(200);
        win.location.hash = `#/oyna/${id}`;
        await until(ready, 8000);
        // Basliksiz tarayicida olcum yeniden boyutlanmada calisir: tahta kare ve yerlesik olana dek beklenir.
        win.dispatchEvent(new win.Event("resize"));
        await until(() => {
          const r = doc.querySelector(".play-layout .bd")?.getBoundingClientRect();
          return r && r.height > 0 && Math.abs(r.width - r.height) < 1;
        }, 4000);
        // Odak kipine geciste uygulama kenar cubugu kayarak kapanir: kutu iki olcumde ayni kalana dek beklenir.
        let prev = "";
        for (let i = 0; i < 20 && box() !== prev; i++) { prev = box(); await sleep(250); }
        return box();
      };
      const game = await call(win, "POST", "/api/play/new", { color: "white", elo: 1500, movetime_ms: 300, mode: "mission", start_fen: MISSION_FEN });
      const base = await open(game.live_id, () => ["mine", "plan"].includes(state()));
      expect(base !== "yok", "Oyun tahtası görünmüyor");
      await call(win, "POST", `/api/play/${game.live_id}/move`, { uci: "f1a6" });
      const asked = await open(game.live_id, () => doc.querySelector(".fc:not([hidden])") && state() === "read");
      expect(asked === base, `Tahmin sorusu tahtayı oynattı (${base} → ${asked})`);
      [...doc.querySelectorAll(".fc button")].find((b) => b.textContent.trim() === "Geç")?.click();
      await until(() => doc.querySelector(".fc[hidden]") && ["mine", "plan"].includes(state()), 10000);
      await sleep(300);
      expect(box() === base, `Tahmin kapanınca tahta yer değiştirdi (${base} → ${box()})`);
      const alarm = await call(win, "POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 300, mode: "mission",
        start_fen: "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1" });
      const alarmed = await open(alarm.live_id, () => state() === "alarm");
      expect(alarmed === base, `Alarm tahtayı oynattı (${base} → ${alarmed})`);
      await call(win, "DELETE", `/api/play/${alarm.live_id}`);
      await call(win, "POST", `/api/play/${game.live_id}/resign`);
      const ended = await open(game.live_id, () => state() === "over" && doc.querySelector(".endcard"));
      expect(ended === base, `Oyun sonu tahtayı oynattı (${base} → ${ended})`);
      const row = doc.querySelector(".endcard .row")?.getBoundingClientRect();
      expect(row && row.top >= 0 && row.bottom <= win.innerHeight, "Oyun sonu eylemleri kaydırmadan görünmüyor");
      expect(!doc.querySelector(".fc:not([hidden]) .fc-result"), "Oyun bitince eski tahmin sonucu ekranda kaldı");
      await auditHere(doc, expect, "Oyun sonu");
      await call(win, "DELETE", `/api/play/${hop.live_id}`);
    },
  },
  {
    // Kurulum ekranindan yeni oyuna: tahta ilk karesinden ilk hamlesine kadar tek boy ve tek yerde (kenar cubugu
    // kayarak kapanmaz, olcum gecikmez). Ilk hamle tahtaya gercek isaretci olaylariyla yapilir.
    name: "Oyun ekranı: ilk hamlede tahta yerinde", view: "oyna", widths: [375, 1280, 1440],
    async run(doc, expect, win) {
      await until(() => doc.querySelector(".view-oyna"), 6000);
      const game = await call(win, "POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 300, mode: "mission" });
      const boxes = [];
      let watching = true;
      const watch = async () => {
        while (watching) {
          const r = doc.querySelector(".play-layout .bd")?.getBoundingClientRect() || doc.querySelector(".ps-skel-board")?.getBoundingClientRect();
          if (r && r.width > 0 && r.height > 0) {
            const k = [r.left, r.top, r.width, r.height].map(Math.round).join(",");
            if (boxes[boxes.length - 1] !== k) boxes.push(k);
          }
          await sleep(16);
        }
      };
      const watcher = watch();
      win.location.hash = `#/oyna/${game.live_id}`;
      expect(await until(() => ["mine", "plan"].includes(doc.querySelector(".play-layout")?.dataset.state), 8000), "Oyun açılmadı");
      await sleep(600);
      const root = doc.querySelector(".play-layout .bd");
      root.setPointerCapture = () => {};
      const at = (sq) => {
        const r = root.getBoundingClientRect();
        const z = r.width / 8;
        return { clientX: r.left + ("abcdefgh".indexOf(sq[0]) + 0.5) * z, clientY: r.top + (8 - Number(sq[1]) + 0.5) * z };
      };
      for (const sq of ["e2", "e4"]) {
        for (const type of ["pointerdown", "pointerup"]) {
          root.dispatchEvent(new win.PointerEvent(type, { ...at(sq), button: 0, pointerId: 1, pointerType: "mouse", bubbles: true }));
        }
        await sleep(60);
      }
      let played = null;
      for (let i = 0; i < 40 && !(played?.san?.length >= 2); i++) {
        played = await call(win, "GET", `/api/play/${game.live_id}`);
        await sleep(250);
      }
      expect(played?.san?.[0] === "e4", `İlk hamle oynanmadı (${played?.san?.join(" ") || "hamle yok"})`);
      await sleep(400);
      watching = false;
      await watcher;
      expect(boxes.length === 1, `Tahta ilk karesinden ilk hamleye kadar yer ya da boy değiştirdi: ${boxes.join(" → ")}`);
      await call(win, "DELETE", `/api/play/${game.live_id}`);
    },
  },
  {
    // Veri koruma: Ayarlar -> Veri satirlari, yedekten yuklemede onizleme (iki sutun, onay), hicbir sey yuklenmeden vazgecilir.
    name: "Ayarlar: veri koruma ve geri yükleme önizlemesi", view: "ayarlar", widths: [375, 1280],
    async run(doc, expect, win) {
      const download = await until(() => [...doc.querySelectorAll("button")].find((b) => /Yedeği indir/.test(b.textContent)), 6000);
      expect(download, "Ayarlar → Veri: 'Yedeği indir' yok");
      expect([...doc.querySelectorAll("button")].some((b) => /PGN olarak indir/.test(b.textContent)), "Ayarlar → Veri: PGN dışa aktarma yok");
      expect(await until(() => /Son yedek|Henüz yedek alınmadı/.test(doc.body.textContent), 4000), "Son yedek tarihi görünmüyor");
      const res = await win.fetch("/api/backup?safety=1", { headers: { "X-Profile-Id": String(win.localStorage.getItem("satranc.lastProfile") || "") } });
      const file = new win.File([await res.arrayBuffer()], "satranc-denetim-2026-11-28.sqlite", { type: "application/vnd.sqlite3" });
      const input = doc.querySelector("input[type=file][accept*=sqlite]");
      const dt = new win.DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new win.Event("change", { bubbles: true }));
      const box = await until(() => doc.querySelector(".vault-restore"), 20000);
      expect(box, `Yedekten yüklerken önizleme açılmadı (dosya ${file.size} bayt, girdi ${input ? "var" : "yok"}, `
        + `uyarı: ${[...doc.querySelectorAll(".toast")].map((t) => t.textContent).join(" / ") || "yok"})`);
      expect(box && box.querySelectorAll(".vault-col").length === 2 && box.querySelectorAll(".vault-prof").length >= 2,
        "Önizleme şu anki veriyi ve yedeği profil profil göstermiyor");
      expect([...(box?.querySelectorAll("button") || [])].some((b) => /Yedeği yükle/.test(b.textContent)), "Önizlemede onay düğmesi yok");
      expect(/kopyası bu tarayıcıda saklanır/.test(box?.textContent || ""), "Önizleme güvenlik kopyasını söylemiyor");
      await auditHere(doc, expect, "Geri yükleme önizlemesi");
      [...box.querySelectorAll("button")].find((b) => b.textContent.trim() === "Vazgeç")?.click();
      expect(await until(() => !doc.querySelector(".vault-restore"), 3000), "Vazgeç önizlemeyi kapatmadı");
    },
  },
  {
    // Anlamli ilerlemeden sonra oyun sonunda yan seritte sakin bir yedek hatirlatmasi.
    name: "Oyun sonu: yedek hatırlatması", view: "oyna", widths: [375, 1280],
    async run(doc, expect, win) {
      win.localStorage.setItem("satranc.vault", JSON.stringify({ gamesSince: 6, persistAsked: new Date().toISOString() }));
      const game = await call(win, "POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 300, mode: "mission" });
      win.location.hash = `#/oyna/${game.live_id}`;
      const resign = await until(() => doc.querySelector(".ps-resign:not(:disabled)"), 8000);
      resign.click();
      await sleep(250);
      resign.click();
      const card = await until(() => doc.querySelector(".ps-rail .vault-nudge"), 12000);
      expect(card, "Oyun sonunda yedek hatırlatması çıkmadı");
      expect(card && [...card.querySelectorAll("button")].some((b) => /Yedeği indir/.test(b.textContent)), "Hatırlatmada tek tık yedek düğmesi yok");
      await auditHere(doc, expect, "Yedek hatırlatması");
      [...(card?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "Sonra")?.click();
      win.localStorage.removeItem("satranc.vault");
      await call(win, "DELETE", `/api/play/${game.live_id}`);
    },
  },
  // ---------------------------------------------------------------- P19b: TTP karti (views/ttp.js)
  {
    // Teknik cipi: tiklayinca kart acilir, ekranda kalir, Esc kapatir ve odak cipe doner; matristeki satranc
    // teknigi cipi disari dokununca kapanir. (Teknik ucu henuz yoksa kart "aciklama yok" der; yine de acilir.)
    name: "TTP kartı: teknik cipi ve açıklama", view: "pano", widths: [375, 1280],
    async run(doc, expect, win) {
      const pop = () => doc.querySelector(".ttp-pop.in");
      const inView = (el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= win.innerWidth && r.top >= 0 && r.bottom <= win.innerHeight; };
      // Acilis tanitimi (gorsel isci) ilk tusu kendisi yakalar: once oyuncu gibi gecilir.
      const intro = doc.querySelector(".arrival");
      if (intro) { intro.click(); await until(() => !doc.querySelector(".arrival"), 3000); }
      const game = await call(win, "POST", "/api/play/new", { color: "white", elo: 1320, movetime_ms: 300, mode: "mission", adversary: "G0034" });
      win.location.hash = `#/oyna/${game.live_id}`;
      const chip = await until(() => doc.querySelector(".ps-rail .ms-ttp .ttp-chip"), 10000);
      expect(chip, "Yan şeritte düşmanın teknik cipleri yok");
      if (chip) {
        chip.scrollIntoView({ block: "center", behavior: "instant" });
        await sleep(150);
        chip.click();
        const card = await until(pop, 4000);
        expect(card, "Teknik cipine tıklayınca kart açılmadı");
        expect(chip.getAttribute("aria-expanded") === "true", "Cip açık olduğunu bildirmiyor (aria-expanded)");
        if (card) {
          await sleep(400);
          expect(inView(card), "Teknik kartı ekranın dışına taşıyor");
          expect(/T1485/.test(card.textContent) && card.getAttribute("role") === "dialog", "Kartta teknik kimliği ya da rolü yok");
          chip.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          const closed = await until(() => !doc.querySelector(".ttp-pop"), 2000);
          expect(closed && doc.activeElement === chip, `Esc kartı kapatmadı ya da odak cipe dönmedi (kart ${closed ? "kapandı" : "açık"}, `
            + `odak ${doc.activeElement?.tagName}.${doc.activeElement?.className || ""}, tanıtım ${doc.querySelector(".arrival") ? "var" : "yok"})`);
          chip.click();
          if (await until(pop, 3000)) { await sleep(400); await auditHere(doc, expect, "TTP kartı"); }
        }
      }
      await call(win, "DELETE", `/api/play/${game.live_id}`);
      win.location.hash = "#/istihbarat";
      const row = await until(() => doc.querySelector(".mx-tech .ttp-chip"), 10000);
      if (row) {
        row.scrollIntoView({ block: "center", behavior: "instant" });
        await sleep(150);
        row.click();
        const card = await until(pop, 3000);
        expect(card && /Tahtada nasıl fark edilir/i.test(card.textContent), "Matristeki satranç tekniği kartı açılmadı");
        if (card) {
          await sleep(400);
          expect(inView(card), "Satranç tekniği kartı ekranın dışına taşıyor");
          doc.body.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true, clientX: 2, clientY: 2 }));
          expect(await until(() => !doc.querySelector(".ttp-pop"), 2000), "Dışarı dokununca kart kapanmadı");
        }
      }
    },
  },
  {
    name: "Açılış seçimi", view: "oyna?acilis=1", widths: [375, 1280],
    async run(doc, expect) {
      const card = await until(() => doc.querySelector(".op-card"));
      expect(card, "Önerilen açılış kartları görünmüyor");
      expect(doc.querySelectorAll(".op-card").length <= 6, "Önerilen liste 6 karttan uzun (seçim sade kalmalı)");
      card.click();
      const goal = await until(() => doc.querySelector(".op-goal"));
      expect(goal, "Kart tıklanınca rota paneli açılmadı");
      expect(goal.querySelectorAll(":scope > .lk").length === 4, "Seçim kilitlenme köşeleri (4) yok");
      const start = [...doc.querySelectorAll(".preview .btn.primary")].pop();
      expect(start && !start.disabled, "Açılış seçilince 'Oyunu başlat' etkinleşmedi");
      const chip = await until(() => doc.querySelectorAll(".op-vars .chip")[1], 2500);
      if (chip) {
        chip.click();
        await sleep(80);
        const pressed = doc.querySelector(".op-vars .chip[aria-pressed=true]");
        expect(pressed && pressed.textContent === chip.textContent, "Varyant seçimi işaretlenmedi");
      }
      [...doc.querySelectorAll(".op-goal button")].find((b) => /Başka açılış/.test(b.textContent))?.click();
      expect(await until(() => doc.querySelector(".op-card")), "'Başka açılış seç' seçiciye geri dönmedi");
    },
  },
  {
    name: "Dar ekran: Diğer menüsü", view: "pano", widths: [375],
    async run(doc, expect, win) {
      const more = await until(() => doc.querySelector(".rail-more"));
      expect(more && more.getBoundingClientRect().width > 0, "Alt çubukta 'Diğer' düğmesi görünmüyor");
      const visibleRail = [...doc.querySelectorAll(".rail a")].filter((a) => a.getBoundingClientRect().width > 0);
      expect(visibleRail.length === 4, `Alt çubukta 4 ana bölüm olmalı (${visibleRail.length})`);
      more.click();
      const sheet = await until(() => doc.querySelector(".more-sheet"));
      expect(sheet, "'Diğer' menüsü açılmadı");
      expect(inViewport(sheet), "'Diğer' menüsü ekranın dışına taşıyor");
      [...sheet.querySelectorAll(".more-item")].find((b) => /Keşif/.test(b.textContent))?.click();
      expect(await until(() => /\/kesif\b/.test(win.location.hash)), "Menüden Keşif'e gidilemedi");
      expect(await until(() => /Keşif/.test(doc.querySelector(".rail-more")?.textContent || "")),
        "'Diğer' düğmesi bulunulan bölümü (Keşif) göstermiyor");
    },
  },
  {
    name: "Marka işareti", view: "pano", widths: [1280],
    async run(doc, expect) {
      const mark = await until(() => doc.querySelector(".strip .brand-mark"));
      expect(mark, "Üst şeritte marka işareti yok");
      expect(mark.querySelectorAll(".bm-c").length === 4 && mark.querySelector(".bm-piece"), "İşaret parçaları eksik");
      expect(await until(() => !mark.classList.contains("intro"), 2500), "Giriş animasyonu bitmiyor");
      doc.documentElement.dataset.motion = "full";
      doc.documentElement.toggleAttribute("data-busy", true);
      await sleep(80);
      const scan = mark.querySelector(".bm-scan").getAnimations();
      expect(scan.some((a) => a.effect.getComputedTiming().iterations === Infinity),
        "Meşgulken (motor/analiz) tarama döngüsü çalışmıyor");
      doc.documentElement.toggleAttribute("data-busy", false);
      await sleep(80);
      expect(!mark.querySelector(".bm-scan").getAnimations().length, "Meşgul bittiğinde tarama durmuyor");
      expect(doc.querySelector(".strip .mark")?.getAttribute("aria-label"), "İşaret bağlantısının erişilebilir adı yok");
    },
  },
  {
    name: "Komut paleti", view: "pano", widths: [1280, 375],
    async run(doc, expect, win) {
      const trigger = await until(() => doc.querySelector(".search-trigger"));
      trigger.click();
      const pal = await until(() => doc.querySelector(".palette"));
      expect(pal, "Arama düğmesi paleti açmadı");
      expect(doc.activeElement === pal.querySelector("input"), "Palet açılınca odak arama kutusunda değil");
      expect(inViewport(pal), "Palet ekranın dışına taşıyor");
      doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(await until(() => !doc.querySelector(".palette")), "Esc paleti kapatmadı");
    },
  },
  {
    name: "Tema değişimi", view: "pano", widths: [1280],
    async run(doc, expect) {
      const root = doc.documentElement;
      const btn = await until(() => doc.querySelector('.strip button[aria-label="Tema"]'));
      const tile = doc.querySelector(".strip .mono-tile");
      const bgBefore = doc.defaultView.getComputedStyle(doc.body).backgroundColor;
      const before = root.dataset.resolvedTheme;
      btn.click();
      await sleep(60);
      if (root.dataset.resolvedTheme === before) { btn.click(); await sleep(60); }
      expect(root.dataset.resolvedTheme !== before, "Tema düğmesi temayı değiştirmedi");
      expect(doc.defaultView.getComputedStyle(doc.body).backgroundColor !== bgBefore, "Zemin rengi temayla değişmedi");
      if (tile) expect(doc.defaultView.getComputedStyle(tile).backgroundColor !== "rgba(0, 0, 0, 0)", "Profil harfi zemini kayboldu");
    },
  },
];

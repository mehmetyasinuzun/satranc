// Hakkinda ve lisanslar: oyun ne, bilgi nereden geliyor, hangi bilesen hangi lisansla dagitiliyor.
// Sayilar canli: dusman kadrosu /api/adversaries, taktikler /api/tactics, MITRE satiri
// /api/adversaries/attribution. Tam lisans metinleri tarayici derlemesinin kokundeki
// THIRD-PARTY-NOTICES.txt dosyasinda (tools/build-web.mjs uretir); yerel sunucu surumunde bu
// dosya yoktur, ekran bunu soyler. Rota: #/hakkinda

import { h } from "../ui/dom.js";
import { api } from "../core/api.js";
import { sheet } from "./common.js";
import { loadRoster, showAttribution } from "./adversaries.js";

const REPOSITORY = "https://github.com/mehmetyasinuzun/satranc";
const NOTICES = "/THIRD-PARTY-NOTICES.txt";
const ENGINE_SOURCE = "/engine/SOURCE.txt";

// [ad, ne icin, lisans, adres]
const COMPONENTS = [
  ["Stockfish 19 (stockfish.js)", "Satranç motoru, WebAssembly", "GPL-3.0",
    "https://github.com/official-stockfish/Stockfish"],
  ["python-chess", "Satranç kuralları, PGN, UCI", "GPL-3.0-or-later", "https://github.com/niklasf/python-chess"],
  ["Pyodide", "Tarayıcıda Python", "MPL-2.0", "https://github.com/pyodide/pyodide"],
  ["CPython", "Pyodide içindeki Python yorumlayıcısı ve standart kütüphane", "PSF-2.0",
    "https://github.com/python/cpython"],
  ["Emscripten çalışma zamanı", "Derlenmiş motor ve yorumlayıcıdaki musl libc ve libc++", "MIT / NCSA, Apache-2.0 WITH LLVM-exception",
    "https://github.com/emscripten-core/emscripten"],
  ["FastAPI, Starlette, Pydantic ve bağımlılıkları", "Uygulama katmanı", "MIT, BSD-3-Clause, MPL-2.0, PSF-2.0",
    "https://pypi.org/project/fastapi/"],
  ["cburnett taş seti", "Tahta taşları, Colin M.L. Burnett", "GPL-2.0-or-later",
    "https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces"],
  ["IBM Plex", "Yazı tipleri", "OFL-1.1", "https://github.com/IBM/plex"],
  ["MITRE ATT&CK® Enterprise v20.1", "Tehdit grupları, teknikler, taktikler", "MITRE ATT&CK lisansı",
    "https://attack.mitre.org/"],
  ["Chapter Zero, Alparslan Akyıldız", "Öğren bölümünün konu kaynaklarından; metin alınmadı, kartlar kendi cümlelerimizle yazıldı", "CC BY-NC-ND 4.0",
    "https://github.com/alparslanakyildiz/ChapterZero"],
  ["Natural Earth", "Sefer haritası", "Kamu malı", "https://www.naturalearthdata.com/"],
  ["lichess-org/chess-openings", "Açılış kitabı", "CC0-1.0", "https://github.com/lichess-org/chess-openings"],
];

const RULES = [
  ["Kaynak zorunlu", "Düşmanlar hakkındaki her bilgi MITRE ATT&CK kaydına ya da kaydın kaynak listesindeki bir rapora bağlıdır; kaynağı yanında yazar."],
  ["İhtiyat korunur", "Kaynak “şüpheleniliyor” diyorsa oyun da öyle der; bir şüphe kesin bilgiye çevrilmez."],
  ["Bilinmeyen bilinmiyor kalır", "Kaynağı olmayan alan doldurulmaz, “bilinmiyor” yazar."],
  ["Öğren kaynaklıdır", "Poyraz Liman hikâyesi kurgudur; araçlar, teknikler ve kanunlar gerçektir, kartların altında kaynağı yazar. Saldırı araçları ne, neden ve nasıl yakalanır düzeyinde anlatılır; komut verilmez."],
  ["Kurgu etiketlidir", "Görev senaryoları oyun için yazılmış kurgudur ve her yerde öyle işaretlenir. Oyun tarzı ve görev sonu benzetmeleri “benzetme” diye yazar."],
];

function ext(href, text) {
  return h("a.ab-link", { href, target: "_blank", rel: "noopener noreferrer" }, text);
}

export async function mount(el) {
  const counts = h("p.ab-counts.faint", {}, "Kadro yükleniyor…");
  const mitre = h("p.ab-mitre", { lang: "en" }, "");
  const noticesNote = h("p.small.faint.ab-note");
  el.append(
    h("div.view-head", {}, h("h1.view-title", {}, "Hakkında ve lisanslar"),
      h("span.view-sub", {}, "Oyunun ne olduğu, bilgilerin nereden geldiği ve kullanılan bileşenlerin lisansları.")),
    h("div.ab-wrap.stagger", {},
      sheet("Durum Odası", [
        h("p.ab-lead", {}, "Siber tehdit istihbaratını sıfırdan öğreten bir oyun. Öğren bölümünde kısa kartlarla bir hikâyeyi izlersin; seferde karşındaki her rakip, ",
          "MITRE ATT&CK'te kayıtlı gerçek bir tehdit grubu; tahtada onun kayıtlı tekniklerinden türetilen bir tarzla oynar. ",
          "Türkiye'deki üsten başlayıp dünya haritası üzerinde bölüm bölüm ilerlersin; her görevden önce düşmanın ",
          "kaynaklı dosyasını okur, oyunda hamlesini tahmin eder, planını beyan edersin."),
        counts,
        h("p.small.faint", {}, "Oyun tarayıcıda çalışır; oyunların ve ilerlemen bu cihazda kalır. ",
          "Hamle değerlendirmesi Stockfish'ten, yorum ve ölçümler kural tabanlı koddan gelir."),
        h("p.ab-actions", {}, ext(REPOSITORY, "Kaynak kod: github.com/mehmetyasinuzun/satranc")),
      ]),
      sheet("Bilgiler nereden geliyor", [
        h("dl.ab-rules", {}, ...RULES.flatMap(([term, text]) => [h("dt", {}, term), h("dd", {}, text)])),
      ]),
      sheet("Bileşenler ve lisanslar", [
        h("ul.ab-list", {}, ...COMPONENTS.map(([name, what, license, href]) => h("li.ab-item", {},
          h("div.ab-item-head", {}, ext(href, name), h("span.ab-license.mono", {}, license)),
          h("div.ab-what.faint", {}, what)))),
        h("p.ab-actions", {},
          h("a.btn.ghost.sm", { href: NOTICES, target: "_blank", rel: "noopener" }, "Tüm lisans metinleri"),
          h("a.btn.ghost.sm", { href: ENGINE_SOURCE, target: "_blank", rel: "noopener" }, "Stockfish kaynak kodu")),
        noticesNote,
      ]),
      sheet("Atıflar", [
        h("p", {}, "Tehdit grupları, teknikler ve kampanyalar MITRE ATT&CK® verisinden türetilmiştir. ",
          "MITRE ATT&CK ve ATT&CK, The MITRE Corporation'ın tescilli markalarıdır."),
        mitre,
        h("p.ab-actions", {}, h("button.btn.ghost.sm", { type: "button", onclick: showAttribution }, "MITRE ATT&CK lisansını göster")),
        h("p", {}, "Harita verisi: ", ext("https://www.naturalearthdata.com/", "Natural Earth"),
          " (kamu malı). Made with Natural Earth."),
        h("p.small.faint", {}, "Siyasi bir harita değildir: sınırlar Natural Earth'ün varsayılan görünümüdür ve hiçbir ülke ya da halk düşman olarak gösterilmez."),
      ])));

  loadRoster().then((list) => {
    const groups = list.filter((a) => a.kind === "attack-group").length;
    const units = list.length - groups;
    return api.get("/api/tactics").then((t) => (t.tactics || []).length).catch(() => null).then((tactics) => {
      counts.textContent = `Kadroda ${groups} MITRE ATT&CK tehdit grubu ve ${units} devlet siber birimi`
        + (tactics ? `; teknik sözlüğünde ${tactics} ATT&CK taktiği` : "") + ".";
    });
  }).catch(() => { counts.textContent = ""; });
  api.get("/api/adversaries/attribution").then((a) => { mitre.textContent = a.copyright || ""; }).catch(() => {});
  fetch(NOTICES, { method: "HEAD" }).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
  }).catch(() => {
    noticesNote.textContent = "Lisans metinleri dosyası tarayıcı derlemesinde (npm run build) üretilir; "
      + "bu sürümde bulunamadı. Aynı metinler kaynak depoda tools/build-web.mjs ile üretilir.";
  });
}

export function unmount() {}

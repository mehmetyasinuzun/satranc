// Bes kapi ve icindeki sekmeler. Menude gizli bolum yoktur: her ekran bir kapinin altinda, adiyla gorunur.
// Ekranlarin adresleri degismez; yalnizca nereden ulasildigi burada tanimlidir.

import { focusKey } from "./focus.js";

export const DOORS = [
  { key: "pano", label: "Pano", icon: "pano", views: [["pano", "Pano"]] },
  { key: "ogren", label: "Öğren", icon: "ogren", views: [["ogren", "Öğren"]] },
  { key: "arastir", label: "Araştır", icon: "vaka", views: [["vaka", "Vaka"], ["dusmanlar", "Düşmanlar"]] },
  { key: "oyna", label: "Oyna", icon: "sefer", views: [["sefer", "Sefer"], ["oyna", "Serbest oyun"]] },
  { key: "satranc", label: "Satranç", icon: "oyna", views: [["patika", "Dersler"], ["bulmaca", "Bulmaca"],
    ["repertuar", "Açılışlar"], ["analiz", "Oyunların"], ["kesif", "Serbest tahta"], ["dosya", "Gelişimin"]] },
];
/** Sekmesi olmayan ekranlar: hangi sekmenin altinda sayilirlar. */
const UNDER = { aktar: "analiz", istihbarat: "dosya" };
/** Menunun altinda duran ekranlar. */
export const FOOT = [["rehber", "Rehber", "doc"], ["ayarlar", "Ayarlar", "ayarlar"]];
/** Komut paletinde gorunen butun ekranlar. */
export const ALL = [...DOORS.flatMap((d) => d.views), ["istihbarat", "Rakiplerin ve eğilimlerin"], ["aktar", "Oyun aktar"],
  ...FOOT.map(([view, label]) => [view, label])];

const tabOf = (view) => UNDER[view] || view;
export const doorOf = (view) => DOORS.find((d) => d.views.some(([v]) => v === tabOf(view))) || null;

/** Kapi hangi ekrani acar: satranc icin gelen "Oyna"da dogrudan serbest oyunu bulur. */
export const landing = (door) => (door.key === "oyna" && focusKey() === "satranc" ? "oyna" : door.views[0][0]);

/** Ekranin ustundeki sekmeler. Bir kaydin icindeyken (oyun, gorev, ders) yer kaplamaz: null. */
export function sectionTabs({ view, args }, href) {
  const door = doorOf(view);
  if (!door || door.views.length < 2 || args.length) return null;
  const nav = document.createElement("nav");
  nav.className = "sub-tabs";
  nav.setAttribute("aria-label", `${door.label} bölümleri`);
  for (const [target, label] of door.views) {
    const a = document.createElement("a");
    a.href = href(target);
    a.textContent = label;
    a.dataset.tab = target;
    if (target === tabOf(view)) a.setAttribute("aria-current", "page");
    nav.append(a);
  }
  return nav;
}

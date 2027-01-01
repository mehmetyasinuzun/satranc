// "Ne ariyorsun?": kisinin ilgisine gore menudeki dort bolum, Pano sirasi ve oyun ici soru sikligi.
// Hicbir bolumu kapatmaz; yalnizca neyin one ciktigini belirler. Ayarlar'dan her an degisir.

import { setting } from "./store.js";

export const FOCUS = {
  cti: { title: "Siber istihbarat öğrenmek", text: "Sıfırdan başla: 20 saniyelik kartlar, gerçek araçlar, tek bir hikâye. Satranç bilmen gerekmez.",
    icon: "ogren", primary: ["ogren", "vaka", "dusmanlar", "sefer"], pace: "az" },
  ikisi: { title: "İkisi birden", text: "Hikâyede öğren, satrançta uygula. Rakiplerin gerçek tehdit aktörleri.",
    icon: "sefer", primary: ["ogren", "sefer", "oyna", "vaka"], pace: "az" },
  satranc: { title: "Satranç oynamak ve gelişmek", text: "Oyun, analiz, bulmaca ve repertuar önde. Oyun sırasında soru sorulmaz.",
    icon: "oyna", primary: ["oyna", "analiz", "bulmaca", "sefer"], pace: "akici" },
};

export const PACES = {
  akici: { label: "Sorma", text: "Oyun hiç kesilmez." },
  az: { label: "Ara sıra", text: "Yalnızca önemli anlarda kısa soru." },
  tam: { label: "Sık", text: "Plan, tahmin ve alarm sorularının hepsi." },
};

export const focusKey = () => (FOCUS[setting("focus")] ? setting("focus") : "ikisi");
export const focus = () => FOCUS[focusKey()];
/** Yeni oyunda soru sikligi: kisi secmediyse ilgisine gore. */
export const defaultPace = () => (PACES[setting("pace")] ? setting("pace") : focus().pace);

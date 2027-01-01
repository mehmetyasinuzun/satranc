// "Ne ariyorsun?": kisinin ilgisine gore Pano sirasi, "Oyna" kapisinin actigi ekran ve oyun ici soru sikligi.
// Hicbir bolumu kapatmaz; yalnizca neyin one ciktigini belirler. Ayarlar'dan her an degisir.

import { setting } from "./store.js";

export const FOCUS = {
  cti: { title: "Siber istihbarat öğrenmek", text: "Sıfırdan başla: 20 saniyelik kartlar, gerçek araçlar, tek bir hikâye. Satranç bilmen gerekmez.",
    icon: "ogren", pace: "az" },
  ikisi: { title: "İkisi birden", text: "Hikâyede öğren, satrançta uygula. Rakiplerin gerçek tehdit aktörleri.",
    icon: "sefer", pace: "az" },
  satranc: { title: "Satranç oynamak ve gelişmek", text: "Oyun, analiz, bulmaca ve repertuar önde. Oyun sırasında soru sorulmaz.",
    icon: "oyna", pace: "akici" },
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

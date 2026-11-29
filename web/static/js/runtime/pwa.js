import { toast } from "../ui/overlays.js";
import { whenSaved } from "./bridge.js";

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  let requested = false;
  // Guncelleme yalnizca sayfa acilirken zaten bir worker'in denetimindeyse bildirilir. Ilk ziyarette
  // kurulan worker sayfayi clients.claim ile sonradan denetler; o oturumda kurulan ikinci bir worker
  // (sunucudaki sw.js tam o sirada degisti) yeni profilin tanitimini ortmesin (#79): bildirim bir
  // sonraki acilista registration.waiting ile gelir.
  const controlledAtLoad = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", async () => {
    if (!requested) return;
    requested = false;
    await whenSaved();
    location.reload();
  });
  navigator.serviceWorker.register("/sw.js").then((registration) => {
    const offer = (worker) => {
      if (!worker || !controlledAtLoad) return;
      // Kalici ve tek: sonraki bildirimler onu atmaz; ikinci teklif ayni bildirimi en yeni worker'a baglar.
      toast("Yeni sürüm var.", "info", {
        sticky: true,
        key: "surum",
        action: { label: "Yenile", run: () => { requested = true; worker.postMessage({ t: "skip" }); } },
      });
    };
    if (registration.waiting) offer(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed") offer(worker);
      });
    });
    setInterval(() => registration.update().catch(() => {}), 30 * 60 * 1000);
  }).catch((error) => console.warn("[satranc] service worker kaydedilemedi:", error));
}

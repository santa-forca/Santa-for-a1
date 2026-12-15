// Santa Força — registro e atualização do service worker.
//
// Objetivo: versão nova do app (avisos, tema, logo) chega sem o usuário
// precisar limpar cache nem reinstalar o PWA:
// - updateViaCache: "none" -> o navegador sempre confere o sw.js no servidor;
// - reg.update() na abertura, ao voltar para a aba e de hora em hora;
// - versão nova encontrada é ativada na hora (SKIP_WAITING) e a página
//   recarrega uma única vez já rodando o código novo.
// App nativo (Capacitor/APK): NÃO registra service worker. Os arquivos já
// estão dentro do APK e um SW no WebView serviria versão velha por cima da
// nova. Site/PWA (navegador) continua registrando normalmente abaixo.
// Detecção: API oficial do Capacitor quando presente + protocolo interno
// (capacitor:// no iOS, ionic:// em builds antigas). No Android o Capacitor
// serve de https://localhost, por isso o protocolo sozinho não basta.
const sfIsNativeApp = (() => {
  try {
    const cap = window.Capacitor;
    if (cap) {
      if (typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) return true;
      if (typeof cap.getPlatform === "function" && cap.getPlatform() !== "web") return true;
    }
  } catch { /* sem Capacitor legível: segue como site */ }
  return /^(capacitor|ionic):$/.test(window.location.protocol);
})();

if (sfIsNativeApp) {
  // Limpa registro/cache de versões antigas que já tenham registrado SW
  // dentro do app, para o APK novo nunca abrir código velho do cache.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations()
      .then(regs => Promise.all(regs.map(reg => reg.unregister())))
      .catch(() => {});
  }
  if ("caches" in window) {
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("santa-forca")).map(k => caches.delete(k))))
      .catch(() => {});
  }
} else if ("serviceWorker" in navigator) {
  // Só recarrega se já havia um SW controlando a página (atualização).
  // Na primeira instalação não há o que atualizar — nada de reload à toa.
  const hadController = !!navigator.serviceWorker.controller;
  let refreshing = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
      .then(reg => {
        const activateWaiting = () => {
          if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
        };

        // Já existe versão nova aguardando de uma visita anterior.
        activateWaiting();

        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              activateWaiting();
            }
          });
        });

        const checkForUpdate = () => reg.update().catch(() => {});
        checkForUpdate();
        // App aberto por horas (PWA) também recebe a versão nova.
        setInterval(checkForUpdate, 60 * 60 * 1000);
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") checkForUpdate();
        });
        window.addEventListener("online", checkForUpdate);
      })
      .catch(err => console.warn("PWA indisponível neste contexto:", err));
  });
}

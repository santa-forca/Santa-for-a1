/* Santa Força — demonstração REMOVIDA (site e aplicativo), por ordem do dono em 15/12/2026.
 * Este arquivo continua carregando porque está na allowlist do APK e no
 * precache do site; ele só garante que nenhum botão/nota de demonstração
 * apareça e que uma chamada antiga de entrada seja recusada com clareza.
 * Nenhum dado de exemplo é criado e nenhuma conta fictícia é publicada. */
(() => {
  const removeDemoEntry = () => {
    document.getElementById('sfDemoButton')?.remove();
    document.getElementById('sfDemoNote')?.remove();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', removeDemoEntry);
  else removeDemoEntry();
  window.SF_IS_NATIVE_APP = () => {
    try {
      const cap = window.Capacitor;
      if (cap?.isNativePlatform?.()) return true;
      const platform = String(cap?.getPlatform?.() || '').toLowerCase();
      if (platform === 'android' || platform === 'ios') return true;
      if (platform === 'web') return false;
      const protocol = String(window.location?.protocol || '').toLowerCase();
      return protocol === 'capacitor:' || protocol === 'ionic:' || !!window.webkit?.messageHandlers?.bridge;
    } catch { return false; }
  };
  window.SF_ENTER_DEMO = () => {
    removeDemoEntry();
    const message = 'A demonstração foi removida. Entre com sua conta ou crie sua conta gratuita de atleta.';
    const status = document.getElementById('loginStatus');
    if (status) status.textContent = message;
    if (typeof window.toast === 'function') window.toast(message);
    return false;
  };
  window.SF_EXIT_DEMO = () => { delete window.SF_DEMO_MODE; removeDemoEntry(); };
})();

/* Santa Força — modo demonstração do atleta (sem conta, dados de exemplo).
   Entra no aplicativo de verdade como atleta, sem ADM e sem tocar no servidor. */
(() => {
  const $ = id => document.getElementById(id);
  const dayKey = offset => {
    const d = new Date(); d.setDate(d.getDate() + offset);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  };
  function enterDemo() {
    const account = {
      id: 'demonstracao', userId: 'demonstracao', email: '', role: 'student',
      displayName: 'Atleta (demonstração)', fullName: 'Atleta (demonstração)',
      nickname: 'atleta', athleteId: null, demo: true
    };
    window.SF_DEMO_MODE = true;
    if (typeof window.sfEnterAuthenticatedApp === 'function') window.sfEnterAuthenticatedApp(account);
    const now = new Date().toISOString();
    const trainings = [
      { id: 'demo-treino-1', name: 'Treinamento da equipe', date: dayKey(0), time: '19:00', place: 'Quadra do projeto', focus: 'Fundamentos', createdAt: now },
      { id: 'demo-treino-2', name: 'Treino físico e fundamentos', date: dayKey(2), time: '19:00', place: 'Quadra do projeto', focus: 'Condicionamento', createdAt: now }
    ];
    const games = [
      { id: 'demo-jogo-1', opponent: 'Visitantes', date: dayKey(4), time: '16:00', place: 'Ginásio municipal', us: null, them: null, roster: '', createdAt: now }
    ];
    const notices = [
      { id: 'demo-aviso-1', title: 'Uniforme novo chegou!', body: 'Os uniformes da temporada já estão disponíveis. Retirar com a comissão antes do treino. (Exemplo da demonstração)', date: dayKey(0), publishedAt: now }
    ];
    window.SF_REMINDERS = [{
      id: 'demo-lembrete-1', title: 'Lembrete: trazer documento',
      body: 'Quem ainda não entregou a cópia do documento, trazer no próximo treino. (Exemplo)',
      kind: 'Outro', date: dayKey(0), time: '19:00', createdAt: now
    }];
    setTimeout(() => {
      if (!window.SF_AUTH_USER?.demo) return;
      if (window.SF_APP_DATA) { window.SF_APP_DATA.trainings = trainings; window.SF_APP_DATA.games = games; window.SF_APP_DATA.notices = notices; }
      window.SF_CLOUD_NOTICES = notices;
      window.sfEnhancements?.setCloudData?.({ trainings, games, notices, notifications: notices });
      if (typeof window.SF_APP_REFRESH === 'function') window.SF_APP_REFRESH();
      window.sfUIv2?.refresh?.();
      window.dispatchEvent(new CustomEvent('sf:reminders-updated', { detail: { count: 1 } }));
      window.sfAvisosUI?.refresh?.();
      if (typeof window.toast === 'function') window.toast('Demonstração: você está vendo o aplicativo como atleta, com dados de exemplo.');
    }, 350);
  }
  function addButton() {
    const create = $('showCreateAccount');
    if (!create || $('sfDemoButton')) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'sfDemoButton'; btn.className = 'secondary-btn';
    btn.style.cssText = 'width:100%;margin-top:12px';
    btn.textContent = '👀 Ver demonstração (sem conta)';
    btn.onclick = enterDemo;
    create.insertAdjacentElement('afterend', btn);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton);
  else addButton();
  window.SF_ENTER_DEMO = enterDemo;
})();

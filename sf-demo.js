/* Santa Força — modo demonstração do atleta (sem conta, dados de exemplo).
   Entra no aplicativo de verdade como atleta, sem ADM e sem tocar no servidor.
   Sair da demonstração NÃO encerra uma sessão real guardada neste aparelho:
   nunca chama SF_AUTH.signOut(); apenas limpa o estado fictício e, se houver
   sessão real salva, pede a restauração dela (SF_AUTH.restoreSession). */
(() => {
  const $ = id => document.getElementById(id);
  const dayKey = offset => {
    const d = new Date(); d.setDate(d.getDate() + offset);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  };

  let demoActive = false;
  let seedTimer = null;
  let snapshot = null; // estado anterior à demo, para restaurar ao sair

  const isDemoUser = () => !!window.SF_AUTH_USER?.demo;

  function takeSnapshot() {
    const data = window.SF_APP_DATA || {};
    snapshot = {
      reminders: Array.isArray(window.SF_REMINDERS) ? window.SF_REMINDERS : null,
      cloudNotices: Array.isArray(window.SF_CLOUD_NOTICES) ? window.SF_CLOUD_NOTICES : null,
      cloudTrainings: Array.isArray(window.SF_CLOUD_TRAININGS) ? window.SF_CLOUD_TRAININGS : null,
      trainings: Array.isArray(data.trainings) ? data.trainings : null,
      games: Array.isArray(data.games) ? data.games : null,
      notices: Array.isArray(data.notices) ? data.notices : null
    };
  }

  /* Remove tudo que a demonstração criou, sem tocar em sessão real alguma.
     Com restore=true volta ao estado anterior à demo (tela de entrada);
     com restore=false apenas apaga os exemplos (uma conta real assumiu). */
  function clearDemoState(restore) {
    if (seedTimer) { clearTimeout(seedTimer); seedTimer = null; }
    demoActive = false;
    delete window.SF_DEMO_MODE;
    // Chaves locais criadas em nome do usuário fictício da demonstração
    // (perfil salvo só no aparelho e leituras de lembretes de exemplo).
    try {
      localStorage.removeItem('sf-profile:demonstracao');
      localStorage.removeItem('sf-reminders-read:demonstracao');
    } catch { /* armazenamento indisponível: nada a limpar */ }
    const snap = restore ? snapshot : null;
    snapshot = null;
    window.SF_REMINDERS = snap?.reminders || [];
    window.SF_CLOUD_NOTICES = snap?.cloudNotices || [];
    window.SF_CLOUD_TRAININGS = snap?.cloudTrainings || [];
    if (window.SF_APP_DATA) {
      window.SF_APP_DATA.trainings = snap?.trainings || [];
      window.SF_APP_DATA.games = snap?.games || [];
      window.SF_APP_DATA.notices = snap?.notices || [];
    }
    window.sfEnhancements?.setCloudData?.({
      trainings: window.SF_APP_DATA?.trainings || [],
      games: window.SF_APP_DATA?.games || [],
      notices: window.SF_CLOUD_NOTICES,
      notifications: window.SF_CLOUD_NOTICES
    });
    window.dispatchEvent(new CustomEvent('sf:reminders-updated', { detail: { count: window.SF_REMINDERS.length } }));
    window.sfAvisosUI?.refresh?.();
    window.sfUIv2?.refresh?.();
  }

  function exitDemo() {
    if (!demoActive && !isDemoUser()) return;
    // Limpa o usuário fictício e avisa os módulos (chat, avisos, nuvem) pelo
    // mesmo evento do logout real — mas sem chamar SF_AUTH.signOut(), para
    // não encerrar uma sessão real guardada neste aparelho.
    delete window.SF_AUTH_USER;
    delete window.SF_ADMIN_SESSION;
    window.dispatchEvent(new Event('sf:signed-out'));
    clearDemoState(true);
    document.body.classList.remove('app-authenticated', 'sf-role-student');
    delete document.body.dataset.sfRole;
    const chatWindow = $('chatWindow');
    if (chatWindow) { chatWindow.hidden = true; chatWindow.classList.remove('open', 'minimized'); chatWindow.setAttribute('aria-hidden', 'true'); }
    document.body.classList.remove('chat-open');
    const signOut = $('sfSignOut');
    if (signOut) { signOut.hidden = true; signOut.textContent = 'Sair da conta'; }
    const label = $('authModeLabel');
    if (label) label.innerHTML = '<span class="status-dot"></span>Conta Santa Força';
    const greeting = $('dashboardGreeting');
    if (greeting) greeting.textContent = 'Olá!';
    if ($('loginPassword')) $('loginPassword').value = '';
    if ($('loginScreen')) $('loginScreen').hidden = false;
    if ($('loginStatus')) $('loginStatus').textContent =
      'Demonstração encerrada. Entre com sua conta ou crie sua conta gratuita de atleta.';
    syncDemoButton();
    if (typeof window.toast === 'function') window.toast('Demonstração encerrada. Nenhuma conta foi criada.');
    // Se havia uma sessão real guardada, ela continua válida: restaura e
    // volta para a conta. Sem sessão guardada, fica na tela de entrada.
    try { window.SF_AUTH?.restoreSession?.()?.catch?.(() => {}); } catch { /* segue na tela de entrada */ }
  }

  function enterDemo() {
    if (demoActive || isDemoUser()) return;
    if (window.SF_AUTH_USER) return; // conta real já aberta: não sobrescrever
    takeSnapshot();
    const account = {
      id: 'demonstracao', userId: 'demonstracao', email: '', role: 'student',
      displayName: 'Atleta (demonstração)', fullName: 'Atleta (demonstração)',
      nickname: 'atleta', athleteId: null, demo: true
    };
    demoActive = true;
    window.SF_DEMO_MODE = true;
    if (typeof window.sfEnterAuthenticatedApp === 'function') window.sfEnterAuthenticatedApp(account);
    const now = new Date().toISOString();
    const trainings = [
      { id: 'demo-treino-1', name: 'Treinamento da equipe (exemplo)', date: dayKey(0), time: '19:00', place: 'Quadra do projeto', focus: 'Fundamentos', createdAt: now },
      { id: 'demo-treino-2', name: 'Treino físico e fundamentos (exemplo)', date: dayKey(2), time: '19:00', place: 'Quadra do projeto', focus: 'Condicionamento', createdAt: now }
    ];
    const games = [
      { id: 'demo-jogo-1', opponent: 'Visitantes (exemplo)', date: dayKey(4), time: '16:00', place: 'Ginásio municipal', us: null, them: null, roster: '', createdAt: now }
    ];
    const notices = [
      { id: 'demo-aviso-1', title: 'Uniforme novo chegou! (exemplo)', body: 'Os uniformes da temporada já estão disponíveis. Retirar com a comissão antes do treino. (Exemplo da demonstração)', date: dayKey(0), publishedAt: now }
    ];
    window.SF_REMINDERS = [{
      id: 'demo-lembrete-1', title: 'Lembrete de exemplo: trazer documento',
      body: 'Quem ainda não entregou a cópia do documento, trazer no próximo treino. (Exemplo da demonstração)',
      kind: 'Outro', date: dayKey(0), time: '19:00', createdAt: now
    }];
    seedTimer = setTimeout(() => {
      seedTimer = null;
      if (!demoActive || !isDemoUser()) return;
      if (window.SF_APP_DATA) { window.SF_APP_DATA.trainings = trainings; window.SF_APP_DATA.games = games; window.SF_APP_DATA.notices = notices; }
      window.SF_CLOUD_NOTICES = notices;
      window.SF_CLOUD_TRAININGS = trainings;
      window.sfEnhancements?.setCloudData?.({ trainings, games, notices, notifications: notices });
      if (typeof window.SF_APP_REFRESH === 'function') window.SF_APP_REFRESH();
      window.sfUIv2?.refresh?.();
      window.dispatchEvent(new CustomEvent('sf:reminders-updated', { detail: { count: 1 } }));
      window.sfAvisosUI?.refresh?.();
      if (typeof window.toast === 'function') window.toast('Demonstração: você está vendo o aplicativo como atleta, com dados de exemplo e sem conta.');
    }, 350);
  }

  /* Se uma sessão real guardada terminar de restaurar durante a demo, a
     conta real assume a tela: apaga o estado fictício para o SF_DEMO_MODE
     e os exemplos não vazarem para dentro da conta de verdade. */
  window.addEventListener('sf:authenticated', event => {
    if (!demoActive || event.detail?.demo) return;
    clearDemoState(false);
    if (typeof window.toast === 'function') window.toast('Sua conta já estava conectada neste aparelho. A demonstração foi encerrada.');
  });

  /* Botão da demonstração: some ao abrir o cadastro e volta ao voltar para
     a tela de entrada (inclusive após criar a conta). */
  function syncDemoButton() {
    const btn = $('sfDemoButton'), note = $('sfDemoNote'), createForm = $('createAccountForm');
    if (!btn) return;
    const registering = !!createForm && !createForm.hidden;
    btn.hidden = registering;
    if (note) note.hidden = registering;
  }
  function addButton() {
    const create = $('showCreateAccount');
    if (!create || $('sfDemoButton')) { syncDemoButton(); return; }
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'sfDemoButton'; btn.className = 'secondary-btn';
    btn.style.cssText = 'width:100%;margin-top:12px';
    btn.textContent = '👀 Ver demonstração (sem conta)';
    btn.onclick = enterDemo;
    const note = document.createElement('p');
    note.id = 'sfDemoNote'; note.className = 'login-foot';
    note.style.cssText = 'margin-top:8px';
    note.textContent = 'Demonstração: visão do atleta com dados de exemplo. Sem conta, sem ADM e sem enviar nada ao servidor.';
    create.insertAdjacentElement('afterend', note);
    create.insertAdjacentElement('afterend', btn);
    const createForm = $('createAccountForm'), loginForm = $('loginForm');
    if (typeof MutationObserver === 'function') {
      const observer = new MutationObserver(syncDemoButton);
      if (createForm) observer.observe(createForm, { attributes: true, attributeFilter: ['hidden'] });
      if (loginForm) observer.observe(loginForm, { attributes: true, attributeFilter: ['hidden'] });
    }
    syncDemoButton();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton);
  else addButton();
  window.SF_ENTER_DEMO = enterDemo;
  window.SF_EXIT_DEMO = exitDemo;
})();

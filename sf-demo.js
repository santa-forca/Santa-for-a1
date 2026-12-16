/* Santa Força — demonstração do atleta SOMENTE NO SITE (sem conta).
 * Recolocada no site em 16/12/2026 a pedido de Carlos (tinha sido
 * removida em 15/12/2026). Continua fora do aplicativo/APK.
 *
 * Regra do dono: o APLICATIVO nativo (APK/Capacitor) NÃO tem modo
 * demonstração, é aplicativo normal. Somente o site mantém a
 * demonstração, isolada e somente leitura, com dados de exemplo
 * rotulados. Este arquivo continua carregando no APK justamente para
 * esconder o botão e recusar a entrada direta com mensagem honesta
 * se algo tentar abrir a demo dentro do aplicativo.
 *
 * RECOMENDAÇÃO PARA O WORKFLOW DO APK (quem mexe nele é outro agente):
 * tirar "demo.html" da WWW_ALLOWLIST de .github/workflows/android-apk.yml
 * (e, por coerência, do PRECACHE de sw.js quando ele for revisado):
 * demo.html é página do site e não tem uso dentro do APK. Manter
 * "sf-demo.js" na allowlist: é ele que bloqueia a demo no nativo.
 * O sw.js usa Promise.allSettled no precache, então a ausência de
 * demo.html no www não quebra a instalação do service worker.
 *
 * Isolamento: ao entrar, TUDO que estava em SF_APP_DATA (atletas,
 * arquivados, chamada, treinos, jogos, avisos e qualquer outra chave)
 * e nos globais de avisos/lembretes vai para um snapshot em memória e
 * a tela passa a mostrar só exemplos rotulados — nenhum dado local
 * real do aparelho aparece na demonstração. Ao sair, o snapshot volta
 * como estava. Sair da demonstração NÃO encerra uma sessão real
 * guardada neste aparelho: nunca chama SF_AUTH.signOut(); apenas limpa
 * o estado fictício e, se houver sessão real salva, pede a restauração
 * dela (SF_AUTH.restoreSession). */
(() => {
  const $ = id => document.getElementById(id);
  const dayKey = offset => {
    const d = new Date(); d.setDate(d.getDate() + offset);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  };
  const clone = value => {
    if (value == null || typeof value !== 'object') return value;
    try { return structuredClone(value); } catch { /* cai para JSON */ }
    try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
  };

  /* Plataforma nativa Capacitor, de forma confiável e sem falso
     positivo no site: a ponte nativa injeta window.Capacitor antes dos
     scripts da página; no site nenhum script do Capacitor é carregado.
     Aceita os sinais oficiais (isNativePlatform/getPlatform), o
     protocolo capacitor:/ionic: (iOS) e a ponte webkit do iOS. NÃO usa
     hostname "localhost" sozinho: o site em desenvolvimento também
     roda em localhost e lá a demonstração continua valendo. */
  function isNativeApp() {
    try {
      const cap = window.Capacitor;
      if (cap) {
        if (typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return true;
        if (typeof cap.getPlatform === 'function') {
          const platform = String(cap.getPlatform() || '').toLowerCase();
          if (platform === 'android' || platform === 'ios') return true;
          if (platform === 'web') return false;
        }
      }
      const protocol = String(window.location?.protocol || '').toLowerCase();
      if (protocol === 'capacitor:' || protocol === 'ionic:') return true;
      if (window.webkit?.messageHandlers?.bridge) return true;
    } catch { /* sem ponte: trata como site */ }
    return false;
  }
  window.SF_IS_NATIVE_APP = isNativeApp;

  let demoActive = false;
  let snapshot = null; // estado anterior à demo, para restaurar ao sair

  const isDemoUser = () => !!window.SF_AUTH_USER?.demo;

  /* Chaves locais com escopo da conta fictícia que outras camadas podem
     ter criado durante a demo (leituras do sininho etc.). São só da
     demonstração — nunca da conta real — e somem ao sair. */
  const DEMO_LOCAL_KEYS = [
    'sf-profile:demonstracao',
    'sf-reminders-read:demonstracao',
    'sf-notices-seen-v1:demonstracao',
    'sf-avisos-ui:v1:demonstracao',
    'sf-reminders-seen:demo',
    'sf-live-match:demo',
    'sf-modules-pending-v1:demo',
    'sf-modules-failed-v1:demo'
  ];

  function takeSnapshot() {
    snapshot = {
      appData: clone(window.SF_APP_DATA || {}),
      reminders: clone(Array.isArray(window.SF_REMINDERS) ? window.SF_REMINDERS : []),
      cloudNotices: clone(Array.isArray(window.SF_CLOUD_NOTICES) ? window.SF_CLOUD_NOTICES : []),
      cloudTrainings: clone(Array.isArray(window.SF_CLOUD_TRAININGS) ? window.SF_CLOUD_TRAININGS : [])
    };
  }

  /* Dados de exemplo da demonstração, todos rotulados. Os ids
     demo-atleta-1..6 são o contrato com modules-v21.js (estatísticas,
     avaliações e escalação de exemplo apontam para eles). */
  function demoData() {
    const now = new Date().toISOString();
    const athletes = [
      { id: 'demo-atleta-1', name: 'Atleta exemplo 1', position: 'Armador', jerseyNumber: 10, category: 'Exemplo' },
      { id: 'demo-atleta-2', name: 'Atleta exemplo 2', position: 'Ala-armador', jerseyNumber: 7, category: 'Exemplo' },
      { id: 'demo-atleta-3', name: 'Atleta exemplo 3', position: 'Ala', jerseyNumber: 9, category: 'Exemplo' },
      { id: 'demo-atleta-4', name: 'Atleta exemplo 4', position: 'Ala-pivô', jerseyNumber: 12, category: 'Exemplo' },
      { id: 'demo-atleta-5', name: 'Atleta exemplo 5', position: 'Pivô', jerseyNumber: 15, category: 'Exemplo' },
      { id: 'demo-atleta-6', name: 'Atleta exemplo 6', position: 'Ala', jerseyNumber: 8, category: 'Exemplo' }
    ];
    const trainings = [
      { id: 'demo-treino-passado', name: 'Treinamento da equipe (exemplo)', date: dayKey(-2), time: '19:00', place: 'Quadra do projeto', focus: 'Fundamentos', createdAt: now },
      { id: 'demo-treino-1', name: 'Treinamento da equipe (exemplo)', date: dayKey(0), time: '19:00', place: 'Quadra do projeto', focus: 'Fundamentos', createdAt: now },
      { id: 'demo-treino-2', name: 'Treino físico e fundamentos (exemplo)', date: dayKey(2), time: '19:00', place: 'Quadra do projeto', focus: 'Condicionamento', createdAt: now }
    ];
    const games = [
      { id: 'demo-jogo-passado', opponent: 'Visitantes (exemplo)', date: dayKey(-3), time: '16:00', place: 'Ginásio municipal', us: 68, them: 54, roster: '', competitionId: 'demo-competicao-1', createdAt: now },
      { id: 'demo-jogo-1', opponent: 'Visitantes (exemplo)', date: dayKey(4), time: '16:00', place: 'Ginásio municipal', us: null, them: null, roster: '', competitionId: 'demo-competicao-1', createdAt: now }
    ];
    const notices = [
      { id: 'demo-aviso-1', title: 'Uniforme novo chegou! (exemplo)', body: 'Os uniformes da temporada já estão disponíveis. Retirar com a comissão antes do treino. (Exemplo da demonstração)', date: dayKey(0), publishedAt: now }
    ];
    const reminders = [{
      id: 'demo-lembrete-1', title: 'Lembrete de exemplo: trazer documento',
      body: 'Quem ainda não entregou a cópia do documento, trazer no próximo treino. (Exemplo da demonstração)',
      kind: 'Outro', date: dayKey(0), time: '19:00', createdAt: now
    }];
    const attendance = {
      'demo-treino-passado': {
        'demo-atleta-1': 'presente', 'demo-atleta-2': 'presente',
        'demo-atleta-3': 'presente', 'demo-atleta-4': 'presente',
        'demo-atleta-5': 'presente', 'demo-atleta-6': 'ausente'
      }
    };
    return { athletes, trainings, games, notices, reminders, attendance };
  }

  function publishState(data) {
    window.SF_REMINDERS = data.reminders;
    window.SF_CLOUD_NOTICES = data.notices;
    window.SF_CLOUD_TRAININGS = data.cloudTrainings || data.trainings;
    window.sfEnhancements?.setCloudData?.({
      trainings: data.trainings,
      games: data.games,
      notices: data.notices,
      notifications: data.notices
    });
    if (typeof window.SF_APP_REFRESH === 'function') window.SF_APP_REFRESH();
    window.dispatchEvent(new CustomEvent('sf:reminders-updated', { detail: { count: data.reminders.length } }));
    window.sfAvisosUI?.refresh?.();
    window.sfUIv2?.refresh?.();
  }

  /* Remove tudo que a demonstração criou, sem tocar em sessão real alguma.
     Com restore=true volta ao estado anterior à demo (tela de entrada);
     com restore=false apenas apaga os exemplos (uma conta real assumiu). */
  function clearDemoState(restore) {
    demoActive = false;
    delete window.SF_DEMO_MODE;
    try { DEMO_LOCAL_KEYS.forEach(key => localStorage.removeItem(key)); }
    catch { /* armazenamento indisponível: nada a limpar */ }
    const snap = restore ? snapshot : null;
    snapshot = null;
    const appData = snap?.appData || {};
    if (window.SF_APP_DATA) {
      // Apaga as chaves que só a demo tinha e devolve as do snapshot:
      // nenhum exemplo fica para trás nem dado real some.
      Object.keys(window.SF_APP_DATA).forEach(key => {
        if (!(key in appData)) delete window.SF_APP_DATA[key];
      });
      Object.assign(window.SF_APP_DATA, clone(appData));
      if (!restore) {
        Object.assign(window.SF_APP_DATA, {
          athletes: [], archivedAthletes: [], trainings: [], archivedTrainings: [],
          attendance: {}, attendanceRows: [], games: [], notices: []
        });
      }
    }
    publishState({
      reminders: snap?.reminders || [],
      notices: snap?.cloudNotices || [],
      trainings: Array.isArray(window.SF_APP_DATA?.trainings) ? window.SF_APP_DATA.trainings : [],
      cloudTrainings: snap?.cloudTrainings || [],
      games: Array.isArray(window.SF_APP_DATA?.games) ? window.SF_APP_DATA.games : []
    });
  }

  function exitDemo() {
    if (!demoActive && !isDemoUser()) return;
    // Limpa o usuário fictício e avisa os módulos (avisos, nuvem) pelo
    // mesmo evento do logout real — mas sem chamar SF_AUTH.signOut(), para
    // não encerrar uma sessão real guardada neste aparelho.
    delete window.SF_AUTH_USER;
    delete window.SF_ADMIN_SESSION;
    window.dispatchEvent(new Event('sf:signed-out'));
    clearDemoState(true);
    document.body.classList.remove('app-authenticated', 'sf-role-student');
    delete document.body.dataset.sfRole;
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
    if (window.SF_AUTH?.isPasswordRecovery?.()) {
      const message = 'Termine de trocar sua senha primeiro; a demonstração fica para depois.';
      if ($('loginStatus')) $('loginStatus').textContent = message;
      if (typeof window.toast === 'function') window.toast(message);
      return;
    }
    if (isNativeApp()) {
      // Aplicativo nativo não tem demonstração: recusa honesta, sem
      // criar usuário fictício nem tocar em dado algum.
      const message = 'O aplicativo não tem modo demonstração. Entre com sua conta ou crie sua conta gratuita de atleta.';
      if ($('loginStatus')) $('loginStatus').textContent = message;
      if (typeof window.toast === 'function') window.toast(message);
      syncDemoButton();
      return false;
    }
    if (demoActive || isDemoUser()) return false;
    if (window.SF_AUTH_USER) return false; // conta real já aberta: não sobrescrever
    takeSnapshot();
    const data = demoData();
    demoActive = true;
    window.SF_DEMO_MODE = true;
    // Troca o estado inteiro pelos exemplos ANTES de entrar, de forma
    // síncrona: em nenhum instante a tela da demo mostra atleta, chamada
    // ou qualquer dado local real deste aparelho.
    if (window.SF_APP_DATA) {
      Object.keys(window.SF_APP_DATA).forEach(key => delete window.SF_APP_DATA[key]);
      Object.assign(window.SF_APP_DATA, {
        athletes: data.athletes,
        archivedAthletes: [],
        trainings: data.trainings,
        archivedTrainings: [],
        attendance: data.attendance,
        attendanceRows: [],
        games: data.games,
        notices: data.notices
      });
    }
    window.SF_REMINDERS = data.reminders;
    window.SF_CLOUD_NOTICES = data.notices;
    window.SF_CLOUD_TRAININGS = data.trainings;
    const account = {
      id: 'demonstracao', userId: 'demonstracao', email: '', role: 'student',
      displayName: 'Atleta (demonstração)', fullName: 'Atleta (demonstração)',
      nickname: 'atleta', athleteId: null, demo: true
    };
    if (typeof window.sfEnterAuthenticatedApp === 'function') window.sfEnterAuthenticatedApp(account);
    publishState(data);
    if (typeof window.toast === 'function') window.toast('Demonstração: você está vendo o aplicativo como atleta, com dados de exemplo e sem conta.');
    return true;
  }

  /* Se uma sessão real guardada terminar de restaurar durante a demo, a
     conta real assume a tela: apaga o estado fictício para o SF_DEMO_MODE
     e os exemplos não vazarem para dentro da conta de verdade. */
  window.addEventListener('sf:authenticated', event => {
    if (!demoActive || event.detail?.demo) return;
    clearDemoState(false);
    if (typeof window.toast === 'function') window.toast('Sua conta já estava conectada neste aparelho. A demonstração foi encerrada.');
  });

  /* Botão da demonstração: só existe no site. No aplicativo nativo ele
     nem é criado (e some se já existir). No site, some ao abrir o
     cadastro e volta ao voltar para a tela de entrada. */
  function syncDemoButton() {
    const btn = $('sfDemoButton'), note = $('sfDemoNote'), createForm = $('createAccountForm');
    if (isNativeApp()) {
      if (btn) btn.remove();
      if (note) note.remove();
      return;
    }
    if (!btn) return;
    const registering = !!createForm && !createForm.hidden;
    const forgotForm = $('forgotPasswordForm'), recoveryForm = $('passwordRecoveryForm');
    const recovering = !!window.SF_AUTH?.isPasswordRecovery?.()
      || (!!forgotForm && !forgotForm.hidden)
      || (!!recoveryForm && !recoveryForm.hidden);
    btn.hidden = registering || recovering;
    if (note) note.hidden = registering || recovering;
  }
  function addButton() {
    if (isNativeApp()) { syncDemoButton(); return; }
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
    note.textContent = 'Demonstração do site, somente leitura: visão do atleta com dados de exemplo. Sem conta, sem ADM, nada é salvo neste aparelho nem enviado ao servidor.';
    create.insertAdjacentElement('afterend', note);
    create.insertAdjacentElement('afterend', btn);
    const createForm = $('createAccountForm'), loginForm = $('loginForm');
    if (typeof MutationObserver === 'function') {
      const observer = new MutationObserver(syncDemoButton);
      [createForm, loginForm, $('forgotPasswordForm'), $('passwordRecoveryForm')]
        .forEach(form => { if (form) observer.observe(form, { attributes: true, attributeFilter: ['hidden'] }); });
    }
    syncDemoButton();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton);
  else addButton();
  // Ponte Cordova/Capacitor tardia: se o nativo só aparecer depois, o
  // botão some na hora (a entrada direta já é recusada em enterDemo).
  document.addEventListener('deviceready', syncDemoButton);
  window.SF_ENTER_DEMO = enterDemo;
  window.SF_EXIT_DEMO = exitDemo;
})();

/* Santa Força — camada de interface e navegação (ui-v2)
 * Responsabilidades deste arquivo:
 *  - navegação (bottomNav/sideNav, atalhos de configurações);
 *  - badges de notificação sincronizados com os avisos da nuvem
 *    (window.SF_CLOUD_NOTICES + evento "sf:notices-updated");
 *  - resumo do dashboard (próximo treino, atividades recentes, frequência).
 * Tema: preto/vermelho/branco. Nenhum diálogo nativo do navegador é usado.
 */
(() => {
  'use strict';

  // Evita listeners duplicados se o arquivo for carregado duas vezes
  // (ex.: cópia inline antiga + este arquivo). Uma versão antiga sem
  // "version" não bloqueia esta; esta, sim, bloqueia repetições dela mesma.
  if (window.sfUIv2 && window.sfUIv2.version >= 2) return;

  const $ = id => document.getElementById(id);
  const read = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const write = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  };
  const esc = value =>
    String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  const objects = value =>
    (Array.isArray(value) ? value : []).filter(item => item && typeof item === 'object');
  const role = () => String(window.SF_AUTH_USER?.role || '').trim().toLowerCase();
  const isAdmin = () => !window.SF_AUTH_USER?.demo && (role() === 'admin' || role() === 'administrator');
  const isAuthenticatedUI = () =>
    !!window.SF_AUTH_USER || document.body?.classList.contains('app-authenticated');

  /* ------------------------------------------------------------------ */
  /* Estilos gerados — somente preto/vermelho/branco                         */
  /* ------------------------------------------------------------------ */
  function injectGeneratedStyles() {
    if ($('sf-ui-v2-generated-style')) return;
    const style = document.createElement('style');
    style.id = 'sf-ui-v2-generated-style';
    style.textContent = [
      // Badges de notificação: vermelho com texto branco e borda preta.
      '#topNotificationCount,#dashboardNotificationCount{background:var(--orange,#da030a);color:#fff;border:1px solid var(--black,#000000)}',
      '#topNotificationCount[hidden],#dashboardNotificationCount[hidden]{display:none!important}',
      // Itens gerados por este arquivo (recentes, frequência, busca, atalhos).
      '.dashboard-recent-item .recent-item-icon{background:#222222;color:var(--orange2,#ff6b6b)}',
      '.dashboard-recent-item>i{color:var(--orange2,#ff6b6b)}',
      '.personal-attendance-row{background:#111111;border-color:#3d3d3d}',
      '.personal-attendance-row strong{color:var(--orange2,#ff6b6b)}',
      '.personal-attendance-row strong[data-status="absent"]{color:var(--muted,#c9c9c9)}',
      '.settings-search-wrap>span{color:var(--orange2,#ff6b6b)}',
      '.settings-search-wrap input:focus{border-color:var(--orange,#da030a);outline:2px solid rgba(218,3,10,.55);outline-offset:1px}',
      '.settings-admin-grid button span{color:var(--orange2,#ff6b6b)}',
      '.settings-admin-grid button:hover,.settings-admin-grid button:focus-visible{border-color:var(--orange,#da030a);color:var(--cream,#ffffff)}',
      // Item de navegação atual (aria-current sincronizado abaixo).
      '#bottomNav button[aria-current="page"],#sideNav button[aria-current="page"]{color:var(--orange2,#ff6b6b)}'
    ].join('\n');
    document.head.append(style);
  }

  /* ------------------------------------------------------------------ */
  /* Avisos (cloud) e badges de notificação                              */
  /* ------------------------------------------------------------------ */
  // Fonte oficial: avisos da nuvem. O localStorage só é usado quando a
  // camada cloud ainda não publicou nada (modo local/demonstração);
  // um array vindo da nuvem — mesmo vazio — é autoritativo e não deve
  // ser substituído por avisos locais de outra conta.
  function getNotices() {
    if (Array.isArray(window.SF_CLOUD_NOTICES)) return objects(window.SF_CLOUD_NOTICES);
    if (window.SF_AUTH_USER) return []; // conta/demo: nunca aviso local global de outra conta
    return objects(read('sf-notices', []));
  }

  const noticeKey = notice =>
    notice.id != null && notice.id !== ''
      ? 'id:' + notice.id
      : 't:' + [notice.title || '', notice.publishedAt || notice.date || '',
          String(notice.body || '').length, String(notice.body || '').slice(0, 80)].join('|');

  // "Lidos" por conta neste aparelho: admin e atleta no mesmo celular
  // não compartilham o estado de leitura.
  function seenStorageKey() {
    const user = window.SF_AUTH_USER || {};
    return 'sf-notices-seen-v1:' + (user.id || user.email || 'local');
  }
  function readSeen() {
    const stored = read(seenStorageKey(), []);
    return new Set(Array.isArray(stored) ? stored.filter(k => typeof k === 'string') : []);
  }
  function markNoticesSeen(notices = getNotices()) {
    if (window.SF_AUTH_USER?.demo) return; // demonstração não grava visto
    // União (não substituição): abrir a central durante o carregamento
    // da nuvem não apaga o que já tinha sido lido.
    const seen = readSeen();
    notices.forEach(notice => seen.add(noticeKey(notice)));
    write(seenStorageKey(), [...seen].slice(-300));
  }

  const isPageActive = page => !!$('page-' + page)?.classList.contains('active');

  function updateNotificationBadges(notices = getNotices()) {
    // Badge do sininho tem um dono só (sf-avisos-ui: comunicados + lembretes).
    if (window.sfAvisosUI) return 0;
    // Novo aviso chegando enquanto a central está aberta já nasce lido.
    if (isAuthenticatedUI() && isPageActive('notifications')) markNoticesSeen(notices);
    const seen = readSeen();
    const unread = notices.filter(notice => !seen.has(noticeKey(notice))).length;
    const label = unread > 99 ? '99+' : String(unread);

    ['topNotificationCount', 'dashboardNotificationCount'].forEach(id => {
      const badge = $(id);
      if (!badge) return;
      badge.textContent = label;
      badge.hidden = unread === 0;
    });

    const suffix = unread ? ` (${unread} ${unread === 1 ? 'aviso não lido' : 'avisos não lidos'})` : '';
    const top = $('topNotifications');
    if (top) top.setAttribute('aria-label', 'Abrir notificações' + suffix);
    document.querySelectorAll('.notification-bell').forEach(bell =>
      bell.setAttribute('aria-label', 'Ver notificações' + suffix));
    return unread;
  }

  /* ------------------------------------------------------------------ */
  /* Datas                                                               */
  /* ------------------------------------------------------------------ */
  // Data local (não UTC): à noite em UTC-3, toISOString() já virou o dia
  // seguinte e o treino de hoje sumia do "próximo treinamento".
  function localToday() {
    const ms = window.SF_SERVER_NOW_MS?.() ?? Date.now();
    try {
      const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(ms));
      const get=t=>parts.find(x=>x.type===t)?.value;
      return `${get('year')}-${get('month')}-${get('day')}`;
    } catch { const now=new Date(ms);const pad=n=>String(n).padStart(2,'0');return `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`; }
  }
  function parseDateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + 'T12:00:00');
    if (Number.isNaN(date.getTime())) return null;
    const [y, m, d] = value.split('-').map(Number);
    // Rejeita datas que "transbordam" (ex.: 2026-02-30 vira 02/03).
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
      ? date
      : null;
  }
  // Chave de ordenação tolerante: ISO e dd/mm/aaaa (avisos locais antigos).
  function sortKey(value) {
    const text = String(value || '');
    const br = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return br ? `${br[3]}-${br[2]}-${br[1]}` : text;
  }

  /* ------------------------------------------------------------------ */
  /* Dashboard                                                           */
  /* ------------------------------------------------------------------ */
  function updateGreeting() {
    const greeting = $('dashboardGreeting');
    if (!greeting) return;
    const user = window.SF_AUTH_USER || {};
    const profile = (window.SF_AUTH_USER?.id && !window.SF_AUTH_USER.demo ? read('sf-profile:' + window.SF_AUTH_USER.id, {}) : {}) || {};
    const name = String(
      user.displayName || user.fullName || user.nickname ||
      (user.email ? String(user.email).split('@')[0] : '') ||
      profile.nickname || profile.fullName || ''
    ).trim();
    // Sem nome conhecido, mantém o texto atual em vez de inventar um.
    if (name) greeting.textContent = 'Olá, ' + name + '!';
  }

  function syncAdminTools() {
    const tools = $('sfAdminTools');
    if (tools) tools.hidden = !isAdmin();
  }

  function renderDashboardV2() {
    // showPage pode ter sido definido depois deste arquivo.
    wrapShowPage();
    const notices = getNotices();
    // Badges primeiro: mesmo que algum bloco do dashboard falhe,
    // o contador de avisos continua correto.
    updateNotificationBadges(notices);
    updateGreeting();
    syncAdminTools();

    const stored = window.SF_AUTH_USER ? { athletes: [], trainings: [], attendance: {} } : read('santa-forca-demo-v1:guest', { athletes: [], trainings: [], attendance: {} });
    const data = (window.SF_APP_DATA && typeof window.SF_APP_DATA === 'object')
      ? window.SF_APP_DATA
      : (stored && typeof stored === 'object' ? stored : {});
    const athletes = objects(data.athletes);
    const trainings = objects(data.trainings);
    const attendance = data.attendance && typeof data.attendance === 'object' && !Array.isArray(data.attendance)
      ? data.attendance
      : {};

    let present = 0;
    let absent = 0;
    Object.values(attendance).forEach(record => {
      if (!record || typeof record !== 'object') return;
      Object.values(record).forEach(value => {
        if (value === 'presente') present++;
        if (value === 'ausente') absent++;
      });
    });

    const participation = $('dashboardParticipation');
    if (participation) {
      participation.textContent = (present + absent)
        ? `${present} presentes · ${absent} ausências`
        : 'Sem chamadas registradas';
    }

    const todayStr = localToday();
    const upcomingGames = objects(data.games)
      .filter(g => parseDateOnly(g.date) && g.date >= todayStr)
      .map(g => ({ name: `Jogo: Santa Força × ${g.opponent || 'Adversário'}`, date: g.date, time: g.time, place: g.place }));
    const upcoming = [...trainings, ...upcomingGames]
      .filter(t => !t.archivedAt && (!parseDateOnly(t.date) || t.date >= todayStr))
      .sort((a, b) =>
        (parseDateOnly(a.date) ? a.date : '9999-12-31')
          .localeCompare(parseDateOnly(b.date) ? b.date : '9999-12-31') ||
        String(a.time || '').localeCompare(String(b.time || '')));

    const title = $('dashboardNextTitle');
    const meta = $('dashboardNextMeta');
    if (title && meta) {
      if (upcoming.length) {
        const t = upcoming[0];
        title.textContent = t.name || 'Treinamento';
        const parsed = parseDateOnly(t.date);
        const date = parsed
          ? parsed.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
          : 'Data a definir';
        meta.textContent = [date, t.time || 'Horário a definir', t.place || 'Local a definir'].join(' · ');
      } else {
        title.textContent = 'Nenhuma atividade agendada';
        meta.textContent = isAdmin() ? 'Agende um treino ou jogo para acompanhar aqui.' : 'Quando o ADM marcar treino ou jogo, aparece aqui.';
      }
    }

    const recent = [];
    if (isAdmin()) {
      athletes
        .slice()
        .sort((a, b) => sortKey(b.createdAt).localeCompare(sortKey(a.createdAt)))
        .slice(0, 4)
        .forEach(a => recent.push({ sort: sortKey(a.createdAt), icon: '♟', title: 'Atleta cadastrado', detail: a.name || 'Participante' }));
    }

    trainings
      .slice()
      .sort((a, b) => sortKey(b.createdAt || b.date).localeCompare(sortKey(a.createdAt || a.date)))
      .slice(0, 5)
      .forEach(t => {
        const parsed = parseDateOnly(t.date);
        recent.push({
          sort: sortKey(t.createdAt || t.date),
          icon: '◉',
          title: 'Treinamento programado',
          detail: (t.name || 'Atividade') + (parsed ? ' · ' + parsed.toLocaleDateString('pt-BR') : '')
        });
      });

    const trainingById = new Map(trainings.map(t => [t.id, t.name || 'Treinamento']));
    const orderedAttendance = objects(data.attendanceRows)
      .slice()
      .sort((a, b) => sortKey(b.marked_at).localeCompare(sortKey(a.marked_at)));

    orderedAttendance.slice(0, 4).forEach(row => {
      const own = role() === 'student';
      const athlete = athletes.find(a => a.id === row.athlete_id);
      recent.push({
        sort: sortKey(row.marked_at),
        icon: '✓',
        title: row.status === 'present' ? 'Presença registrada' : 'Ausência registrada',
        detail: (own ? 'Sua participação' : (athlete?.name || 'Atleta')) + ' · ' + (trainingById.get(row.training_id) || 'Treinamento')
      });
    });

    const personalAttendance = $('dashboardPersonalAttendance');
    if (personalAttendance) {
      if (role() === 'student') {
        personalAttendance.innerHTML =
          orderedAttendance
            .slice(0, 5)
            .map(row => {
              const marked = row.marked_at ? new Date(row.marked_at) : null;
              const date = marked && !Number.isNaN(marked.getTime())
                ? marked.toLocaleDateString('pt-BR')
                : 'Data não informada';
              const label = row.status === 'present' ? 'Presente' : 'Ausente';
              return `<div class="personal-attendance-row"><span><b>${esc(trainingById.get(row.training_id) || 'Treinamento')}</b><small>${esc(date)}</small></span><strong data-status="${esc(row.status)}">${label}</strong></div>`;
            })
            .join('') || '<div class="empty-state">Sua frequência ainda não possui registros.</div>';
      } else {
        personalAttendance.innerHTML = '';
      }
    }

    notices.slice(0, 3).forEach(n =>
      recent.push({
        sort: sortKey(n.publishedAt || n.date),
        icon: '✦',
        title: 'Comunicado publicado',
        detail: n.title || ''
      })
    );

    recent.sort((a, b) => String(b.sort || '').localeCompare(String(a.sort || '')));

    const box = $('dashboardRecent');
    if (box) {
      box.innerHTML = recent.length
        ? recent
            .slice(0, 4)
            .map(item =>
              `<article class="dashboard-recent-item"><span class="recent-item-icon">${esc(item.icon)}</span><div><b>${esc(item.title)}</b><small>${esc(item.detail)}</small></div><i>•</i></article>`)
            .join('')
        : '<div class="empty-state">Nenhuma atividade registrada ainda. Cadastre atletas ou agende um treinamento para começar.</div>';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Navegação                                                           */
  /* ------------------------------------------------------------------ */
  // Submódulos da Central esportiva mantêm "Modalidades" como item atual.
  const MODULE_PAGES = new Set(['sports-hub', 'performance', 'assessments',
    'training-plans', 'exercises', 'lineup', 'live-score', 'competitions',
    'gallery', 'documents', 'assistant', 'reminders']);
  const currentPage = () => {
    const active = document.querySelector('.page.active');
    return active ? active.id.replace(/^page-/, '') : '';
  };
  // Navegação única: limpa os dois conjuntos (data-page e data-sf-page)
  // das duas barras e deixa vermelho/aria-current só no item da tela atual.
  function syncNavState() {
    const current = currentPage();
    document.querySelectorAll(
      '#bottomNav [data-page], #sideNav [data-page], ' +
      '#bottomNav [data-sf-page], #sideNav [data-sf-page]'
    ).forEach(button => {
      const target = button.dataset.page || button.dataset.sfPage;
      const on = target === current ||
        (target === 'sports-hub' && MODULE_PAGES.has(current));
      button.classList.toggle('active', on);
      if (on) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    return current;
  }

  /* ------------------------------------------------------------------ */
  /* Botão voltar: navega dentro do app antes de sair                    */
  /* Cada troca de tela vira uma entrada no histórico (com a rolagem da  */
  /* tela anterior); voltar fecha diálogo/painel aberto ou retorna à    */
  /* tela anterior restaurando a rolagem. Sem o plugin @capacitor/app   */
  /* no build, quem entrega o voltar do Android é o histórico do        */
  /* WebView; se o plugin existir, o listener abaixo assume.            */
  /* ------------------------------------------------------------------ */
  let navDepth = 0;
  let navSuppressPush = false;
  let navLastPage = '';
  function navRecord(page) {
    if (!page || page === navLastPage) return;
    const previous = navLastPage;
    navLastPage = page;
    if (!previous || navSuppressPush) return;
    try {
      history.replaceState(
        { sfPage: previous, sfScroll: window.scrollY || 0 }, '');
      history.pushState({ sfPage: page, sfScroll: 0 }, '');
      navDepth += 1;
    } catch { /* histórico indisponível: navegação segue sem voltar interno */ }
  }
  function navGoTo(page, scrollY) {
    // Página que não existe mais no documento (ex.: entrada antiga de
    // Novidades): showPage apagaria todas as páginas e deixaria a tela
    // vazia; cai para o Início. Páginas da Central são criadas pelo
    // clique no botão do módulo, por isso ficam fora desta guarda.
    if (page && !MODULE_PAGES.has(page) && !$('page-' + page)) page = 'dashboard';
    navSuppressPush = true;
    window.__sfNavRestoreY = typeof scrollY === 'number' ? scrollY : 0;
    try {
      if (MODULE_PAGES.has(page)) {
        document.querySelector('[data-sf-page="' + page + '"]')?.click();
      } else if (typeof window.showPage === 'function') {
        window.showPage(page);
        handlePageHooks(page);
      }
    } finally {
      navSuppressPush = false;
      navLastPage = page;
      syncNavState();
    }
  }
  // Escape entregue na própria camada: o recorte de foto escuta no
  // overlay dele (#sfPhotoCropper.onkeydown) e não receberia um evento
  // disparado no document; prompt/modal/confirmação escutam no document
  // em captura e recebem do mesmo jeito pelo caminho do evento.
  function navEscape(el) {
    el.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Escape', bubbles: true, cancelable: true }));
  }
  function navCloseTopLayer() {
    // Recorte de foto (z-index mais alto): voltar cancela o recorte,
    // sem navegar para a tela de trás nem salvar foto nenhuma.
    const crop = document.querySelector('#sfPhotoCropper:not([hidden])');
    if (crop) { navEscape(crop); return true; }
    const modal = document.querySelector('.sf-modal-overlay, .sf-confirm-overlay');
    if (modal) { navEscape(modal); return true; }
    const panel = document.querySelector('.sf-panel');
    if (panel) { window.sfControls?.closeAll?.(); return true; }
    // sfPrompt: overlay sem classe própria (role=dialog + aria-modal +
    // campo de texto), às vezes dentro de um <dialog> aberto — fecha o
    // prompt (resolve null) antes do diálogo de trás. O cartão do
    // recorte também tem campo (zoom), mas já foi tratado acima e é
    // excluído aqui para o recorte fechado não fingir prompt aberto.
    const prompt = [...document.querySelectorAll(
      'div[role="dialog"][aria-modal="true"]')]
      .find(el => !el.classList.contains('sf-crop-card')
        && !el.classList.contains('sf-modal-card')
        && el.querySelector('input, textarea'));
    if (prompt) { navEscape(prompt); return true; }
    const dialog = document.querySelector('dialog[open]');
    if (dialog) {
      // "cancel" primeiro: quem espera a resposta do diálogo (ex.:
      // sfDialog de confirmação/texto) resolve como cancelado em vez
      // de ficar pendurado com o diálogo fechado por fora.
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      if (dialog.open) dialog.close();
      return true;
    }
    return false;
  }
  window.addEventListener('popstate', event => {
    const state = event.state || {};
    // Diálogo/painel aberto consome o voltar (e a entrada é reposta).
    if (navCloseTopLayer()) {
      try {
        history.pushState({ sfPage: navLastPage, sfScroll: 0 }, '');
        navDepth += 1;
      } catch { /* idem */ }
      return;
    }
    if (navDepth > 0) navDepth -= 1;
    const page = state.sfPage || 'dashboard';
    if (page !== currentPage()) navGoTo(page, state.sfScroll);
  });
  // Plugin do Capacitor (se um dia entrar no build): mesmo comportamento.
  try {
    const appPlugin = window.Capacitor?.Plugins?.App;
    appPlugin?.addListener?.('backButton', ({ canGoBack } = {}) => {
      if (navCloseTopLayer()) return;
      if (canGoBack || navDepth > 0) history.back();
      // Sem histórico interno (ex.: plugin assumiu o voltar): sair de
      // uma função de Novidades volta ao hub — o hub desmonta a função
      // e desliga a câmera — em vez de fechar o app direto da função.
      else if (/^novidade-/.test(currentPage())) navGoTo('novidades', 0);
      else if (currentPage() === 'novidades') navGoTo('dashboard', 0);
      else appPlugin.exitApp?.();
    });
  } catch { /* sem plugin: vale o histórico */ }
  // Observa trocas de tela de qualquer módulo (showPage, data-go,
  // data-sf-page, navegação programática) p/ barra e histórico únicos.
  const navObserver = new MutationObserver(mutations => {
    if (!mutations.some(m => m.target.classList?.contains('page'))) return;
    const page = syncNavState();
    if (page) navRecord(page);
  });
  const navMain = document.querySelector('main');
  if (navMain) {
    navObserver.observe(navMain,
      { subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  try {
    navLastPage = currentPage() || 'dashboard';
    history.replaceState({ sfPage: navLastPage, sfScroll: 0 }, '');
  } catch { /* idem */ }
  // Teclado do celular: altura visível real (--sf-vvh) p/ as telas.
  const syncViewportHeight = () => {
    const h = window.visualViewport?.height || window.innerHeight;
    if (h) document.documentElement.style.setProperty('--sf-vvh', h + 'px');
  };
  window.visualViewport?.addEventListener('resize', syncViewportHeight);
  window.visualViewport?.addEventListener('scroll', syncViewportHeight);
  window.addEventListener('resize', syncViewportHeight);
  syncViewportHeight();

  function handlePageHooks(page) {
    if (page === 'profile') window.sfEnhancements?.loadProfile?.();
    if (page === 'calendar') window.sfEnhancements?.renderCalendar?.();
    if (page === 'games') window.sfEnhancements?.renderGames?.();
    if (page === 'notices') window.sfEnhancements?.renderNotices?.();
    if (page === 'notifications') {
      window.sfEnhancements?.renderNotifications?.();
      markNoticesSeen();
      updateNotificationBadges();
    }
  }

  function goToPage(page) {
    if (typeof window.showPage === 'function') {
      window.showPage(page);
    } else {
      // Fallback sem o núcleo do index.html: troca a página manualmente
      // em vez de deixar o botão morto.
      document.querySelectorAll('.page').forEach(p =>
        p.classList.toggle('active', p.id === 'page-' + page));
      document.querySelectorAll(
        '#bottomNav [data-page], #sideNav [data-page], ' +
        '#bottomNav [data-sf-page], #sideNav [data-sf-page]').forEach(b =>
        b.classList.toggle('active',
          (b.dataset.page || b.dataset.sfPage) === page));
    }
    handlePageHooks(page);
    syncNavState();
  }

  // Observa navegações feitas por qualquer outro módulo (data-go, etc.)
  // para manter aria-current e limpar o badge ao abrir a central.
  function wrapShowPage() {
    if (typeof window.showPage !== 'function' || window.showPage.__sfUiV2Wrapped) return;
    const original = window.showPage;
    const wrapped = function (page) {
      const result = original.apply(this, arguments);
      syncNavState();
      // Só marca como lido se a página realmente abriu (ex.: área
      // bloqueada para atleta não conta como leitura).
      if (page === 'notifications' && isAuthenticatedUI() && isPageActive('notifications')) {
        markNoticesSeen();
        updateNotificationBadges();
      }
      return result;
    };
    wrapped.__sfUiV2Wrapped = true;
    window.showPage = wrapped;
  }

  // Delegação: funciona também para botões de navegação criados depois.
  // A troca de página em si é do handler do index.html ([data-page]);
  // aqui só rodam os hooks da página, sem navegar duas vezes.
  document.addEventListener('click', event => {
    const navButton = event.target.closest?.('#bottomNav [data-page], #sideNav [data-page]');
    if (navButton) {
      if (typeof window.showPage !== 'function') goToPage(navButton.dataset.page);
      else handlePageHooks(navButton.dataset.page);
      // aria-current depois que o handler do index trocar a página ativa.
      queueMicrotask(syncNavState);
      return;
    }

    // Sino do topo/dashboard: o data-go global já navega; este clique
    // (gesto do usuário) marca os avisos como lidos e zera o badge.
    const bell = event.target.closest?.('#topNotifications, .notification-bell, [data-go="notifications"]');
    if (bell) {
      if (bell.id === 'topNotifications' && !bell.hasAttribute('data-go')) goToPage('notifications');
      else queueMicrotask(() => { markNoticesSeen(); updateNotificationBadges(); });
      return;
    }

    if (event.target.closest?.('[data-sf-page]')) {
      queueMicrotask(syncNavState);
      return;
    }
    const settingButton = event.target.closest?.('[data-open-setting]');
    if (settingButton) {
      const target = $(settingButton.dataset.openSetting);
      if (target) {
        if (target.closest('#page-settings') && !isPageActive('settings')) goToPage('settings');
        if ('open' in target) target.open = true;
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  });

  /* ------------------------------------------------------------------ */
  /* Configurações: busca + ferramentas do administrador                 */
  /* ------------------------------------------------------------------ */
  const settings = $('page-settings');
  if (settings) {
    const stack = settings.querySelector('.settings-stack');
    if (stack && !$('settingsSearch')) {
      const wrap = document.createElement('div');
      wrap.className = 'settings-search-wrap';
      wrap.innerHTML =
        '<span aria-hidden="true">⌕</span><input id="settingsSearch" type="search" placeholder="Buscar configurações..." aria-label="Buscar configurações">';
      stack.prepend(wrap);
      const searchInput = wrap.querySelector('input');
      // Seções escondidas pela busca vs. escondidas por papel/permissão:
      // buscar nunca pode reexibir uma seção que o papel não pode ver
      // (ex.: gestão administrativa para atleta), nem casar com texto
      // interno escondido dentro de uma seção visível.
      const searchHidden = new Set();
      const searchOpened = new Set();
      const ADMIN_ONLY_SECTIONS = new Set(['sfAdminTools', 'setting-project', 'sfRosterPending']);
      const normalizeSearch = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
      const emptyState = document.createElement('p');
      emptyState.className = 'settings-search-empty';
      emptyState.textContent = 'Nenhuma configuração encontrada. Tente outra palavra.';
      emptyState.hidden = true;
      wrap.after(emptyState);
      // Só o texto visível conta: blocos [hidden] (texto interno, backup
      // de ADM, etc.) saem da cópia antes de comparar.
      const visibleSectionText = section => {
        const clone = section.cloneNode(true);
        clone.querySelectorAll('[hidden]').forEach(el => el.remove());
        return normalizeSearch(clone.textContent);
      };
      const isPermissionHidden = section =>
        ADMIN_ONLY_SECTIONS.has(section.id) ? !isAdmin()
          : section.hidden && !searchHidden.has(section);
      const applySettingsSearch = () => {
        const q = normalizeSearch(searchInput?.value.trim());
        let visibleCount = 0;
        settings.querySelectorAll('details.settings-accordion, #sfMoreLinks').forEach(section => {
          const baseHidden = isPermissionHidden(section);
          const match = !q || visibleSectionText(section).includes(q);
          if (!baseHidden && match) visibleCount += 1;
          section.hidden = baseHidden || !match;
          if (!baseHidden && !match) searchHidden.add(section);
          else searchHidden.delete(section);
          if (q && match && !baseHidden && section.tagName === 'DETAILS' && !section.open) {
            section.open = true;
            searchOpened.add(section);
          }
          if (!q && searchOpened.has(section)) {
            section.open = false;
            searchOpened.delete(section);
          }
        });
        emptyState.hidden = !q || visibleCount > 0;
      };
      searchInput?.addEventListener('input', applySettingsSearch);
      // Troca de conta: a busca da conta anterior não pode vazar para a
      // próxima (era assim que seção de ADM reaparecia para atleta).
      const resetSettingsSearch = () => {
        if (searchInput) searchInput.value = '';
        searchOpened.forEach(section => { section.open = false; });
        searchOpened.clear();
        // Devolve a visibilidade que a busca tirou; quem esconde por
        // papel é o applySettingsSearch/syncAdminTools logo abaixo.
        searchHidden.forEach(section => { section.hidden = false; });
        searchHidden.clear();
        emptyState.hidden = true;
        syncAdminTools();
        applySettingsSearch();
      };
      ['sf:app-auth-ready', 'sf:authenticated', 'sf:signed-out'].forEach(eventName =>
        window.addEventListener(eventName, () => setTimeout(resetSettingsSearch, 0)));
    }
    if (stack && !$('sfAdminTools')) {
      const details = document.createElement('details');
      details.className = 'settings-accordion';
      details.id = 'sfAdminTools';
      details.innerHTML =
        '<summary class="settings-summary">Gestão administrativa</summary><div class="panel"><p class="eyebrow">GESTÃO DA EQUIPE</p><h3>Gerenciar o projeto</h3><div class="dashboard-shortcut-grid settings-admin-grid"><button type="button" data-go="athletes"><span>♟</span><b>Atletas</b><small>Cadastros e participantes</small></button><button type="button" data-go="trainings"><span aria-hidden="true">◉</span><b>Treinamentos</b><small>Agenda e atividades</small></button><button type="button" data-go="attendance"><span>✓</span><b>Frequência</b><small>Lista de presença</small></button><button type="button" data-go="reports"><span>▤</span><b>Relatórios</b><small>Indicadores e exportação</small></button><button type="button" data-go="games"><span aria-hidden="true">★</span><b>Jogos</b><small>Partidas e resultados</small></button><button type="button" data-go="notices"><span>✦</span><b>Comunicados</b><small>Avisos do projeto</small></button></div></div>';
      stack.append(details);
      // Botões gerados aqui navegam por conta própria (o data-go global
      // do index também os alcança; a navegação repetida é idempotente).
      details.querySelectorAll('[data-go]').forEach(button =>
        button.addEventListener('click', () => goToPage(button.dataset.go)));
    }
  }
  syncAdminTools();

  /* ------------------------------------------------------------------ */
  /* Eventos: nuvem, autenticação e outras abas                          */
  /* ------------------------------------------------------------------ */
  window.addEventListener('sf:data-restored', () => {
    renderDashboardV2();
    window.sfEnhancements?.loadProfile?.();
    window.sfEnhancements?.renderCalendar?.();
  });
  // Realtime de avisos: sem este listener o badge só mudava quando a
  // camada cloud chamava sfUIv2.refresh() diretamente.
  window.addEventListener('sf:notices-updated', renderDashboardV2);
  window.addEventListener('sf:cloud-loaded', renderDashboardV2);
  window.addEventListener('sf:cloud-failed', renderDashboardV2);
  window.addEventListener('sf:signed-out', renderDashboardV2);
  window.addEventListener('sf:authenticated', renderDashboardV2);
  window.addEventListener('sf:app-auth-ready', renderDashboardV2);
  window.addEventListener('storage', event => {
    if (!event.key || event.key === 'sf-notices' ||
        event.key.startsWith('sf-notices-seen-v1:') || event.key === 'sf-profile') {
      renderDashboardV2();
    }
  });

  if (typeof window.renderDashboard === 'function' && !window.renderDashboard.__sfUiV2Wrapped) {
    const legacy = window.renderDashboard;
    const wrapped = function () {
      try {
        return legacy.apply(this, arguments);
      } finally {
        // Mesmo se o dashboard legado falhar, badges/resumo atualizam.
        renderDashboardV2();
      }
    };
    wrapped.__sfUiV2Wrapped = true;
    window.renderDashboard = wrapped;
  }

  injectGeneratedStyles();
  wrapShowPage();
  window.sfUIv2 = {
    version: 2,
    refresh: renderDashboardV2,
    updateBadges: () => updateNotificationBadges(),
    markNoticesSeen: () => { markNoticesSeen(); return updateNotificationBadges(); }
  };
  renderDashboardV2();
  syncNavState();
})();

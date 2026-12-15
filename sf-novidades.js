/* Santa Força — hub de Novidades (integração dos módulos novos).
 *
 * Contrato com os módulos (sf-carteirinha.js, sf-presenca-qr.js,
 * sf-aniversariantes.js, sf-patrocinadores.js, sf-desafios.js): cada um
 * registra uma entrada com
 *   window.SF_NOVIDADES.push({ id, titulo, descricao, icone,
 *     publico: 'atleta' | 'adm' | 'ambos', montar(el, ctx) })
 * e este hub monta a grade conforme o papel da conta, abre cada função
 * em página própria (page-novidade-<id>) com botão voltar e entrega o
 * ctx real: { esc, toast, isAdmin(), isDemo(), user(),
 *              client: async () => supabase|null,
 *              athleteId: async () => uuid|null, confirm }
 * (mais voltar/abrirHub/abrir/atualizarSelos como cortesia).
 *
 * Regras respeitadas aqui:
 *  - Barra inferior intacta: nada é acrescentado/removido dela; nas
 *    páginas de Novidades o item "Modalidades" fica como atual (é uma
 *    das entradas), sem dois itens vermelhos ao mesmo tempo.
 *  - Demonstração do site: somente leitura e SEM rede — ctx.client()
 *    e ctx.athleteId() devolvem null, ctx.confirm() recusa com aviso,
 *    e tudo aparece rotulado como exemplo. O aplicativo não tem demo;
 *    quem barra a demo no nativo continua sendo o sf-demo.js.
 *  - Troca de conta: ao mudar uid/papel/demo, a função aberta é
 *    desmontada (cleanup devolvido por montar(), se houver), o
 *    conteúdo é limpo e a grade é refeita para o novo papel. Nada da
 *    conta anterior fica na tela.
 *  - Sair da função por qualquer caminho (barra inferior/lateral,
 *    sininho, voltar do Android/histórico, troca de conta, navegação
 *    programática) desmonta a função aberta — é isso que desliga a
 *    câmera da Presença QR. Voltar pelo histórico para a função
 *    remonta a tela (sem religar a câmera sozinha) e voltar para o
 *    hub repõe a grade: nunca tela vazia.
 *  - Módulo ausente não quebra nada: a grade mostra só os registrados;
 *    sem nenhum, mostra estado vazio honesto (sem botão decorativo).
 *  - Selos de desafios no perfil: lê window.SF_DESAFIOS_SELOS (array de
 *    strings ou de { titulo|nome, icone, descricao }) e desenha em
 *    #sfDesafiosSelos, se existir. O módulo de desafios pode avisar
 *    mudança com o evento 'sf:desafios-selos' ou chamando
 *    window.SF_NOVIDADES_HUB.atualizarSelos().
 */
(() => {
  'use strict';
  if (window.SF_NOVIDADES_HUB) return; // script ligado duas vezes não duplica

  /* ---------- registro dos módulos ---------- */
  if (!Array.isArray(window.SF_NOVIDADES)) window.SF_NOVIDADES = [];
  const registro = window.SF_NOVIDADES;
  // Módulos carregam DEPOIS deste arquivo (ordem no index.html): cada
  // push novo refaz a grade, sem precisar recarregar a página.
  const pushOriginal = registro.push.bind(registro);
  registro.push = (...itens) => {
    const resultado = pushOriginal(...itens);
    queueRender();
    return resultado;
  };

  /* ---------- utilidades / globals existentes ---------- */
  const $ = (id) => (document.getElementById ? document.getElementById(id) : null);
  const esc = (v = '') => (typeof window.esc === 'function'
    ? window.esc(v)
    : String(v).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c])));
  const toast = (msg) => {
    if (typeof window.toast === 'function') window.toast(msg);
    else if (window.console) console.info('[Santa Força]', msg);
  };
  const user = () => window.SF_AUTH_USER || null;
  const isDemo = () => !!(user() && user().demo) || window.SF_DEMO_MODE === true;
  const isAdmin = () => {
    const u = user();
    if (!u || u.demo) return false;
    if (window.SF_ADMIN_SESSION === true) return true;
    const papel = String(u.role || u.profile?.role || '').trim().toLowerCase();
    return papel === 'admin' || papel === 'administrator' || papel === 'administrador';
  };
  const assinaturaConta = () => {
    const u = user();
    if (!u) return 'sem-conta';
    return [u.demo ? 'demo' : 'conta', u.id || u.email || '', String(u.role || '')].join('|');
  };
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /* ---------- ctx entregue aos módulos ---------- */
  let athleteCache = { uid: null, valor: null, promessa: null };

  async function client() {
    const u = user();
    if (!u || u.demo || isDemo()) return null; // demo: sem rede, sempre
    if (!window.SF_AUTH || typeof window.SF_AUTH.getClient !== 'function') return null;
    const uid = u.id;
    try {
      const sb = await window.SF_AUTH.getClient();
      // Trocou de conta enquanto o cliente carregava: não entrega o
      // cliente (com a sessão nova) para a tela da conta antiga.
      if (!user() || user().id !== uid || user().demo) return null;
      return sb || null;
    } catch {
      return null;
    }
  }

  async function athleteId() {
    const u = user();
    if (!u || u.demo || isDemo()) return null;
    if (UUID_RE.test(String(u.athleteId || ''))) return u.athleteId;
    if (athleteCache.uid === u.id) {
      if (athleteCache.valor) return athleteCache.valor;
      if (athleteCache.promessa) return athleteCache.promessa;
    }
    const uid = u.id;
    athleteCache = { uid, valor: null, promessa: null };
    athleteCache.promessa = (async () => {
      try {
        const sb = await client();
        if (!sb || !user() || user().id !== uid) return null;
        const { data, error } = await sb
          .from('profiles').select('athlete_id').eq('user_id', uid).maybeSingle();
        if (error || !user() || user().id !== uid) return null;
        const id = data && UUID_RE.test(String(data.athlete_id || ''))
          ? data.athlete_id : null;
        if (athleteCache.uid === uid) athleteCache.valor = id;
        return id;
      } catch {
        return null;
      } finally {
        if (athleteCache.uid === uid) athleteCache.promessa = null;
      }
    })();
    return athleteCache.promessa;
  }

  function confirm(msg, opts) {
    if (isDemo()) {
      toast('Demonstração somente leitura: nada é salvo nem enviado ao servidor.');
      return Promise.resolve(false);
    }
    if (typeof window.sfConfirm === 'function') return window.sfConfirm(msg, opts);
    if (typeof window.confirm === 'function') {
      const texto = (msg && typeof msg === 'object')
        ? (msg.message || msg.title || 'Confirmar?') : String(msg || 'Confirmar?');
      return Promise.resolve(window.confirm(texto));
    }
    return Promise.resolve(false);
  }

  const ctx = {
    esc,
    toast,
    isAdmin,
    isDemo,
    user: () => (user() ? { ...user() } : null),
    client,
    athleteId,
    confirm,
    voltar: () => voltar(),
    abrirHub: () => abrirHub(),
    abrir: (id) => abrir(id),
    atualizarSelos: () => renderSelos()
  };

  /* ---------- filtragem por público ---------- */
  function modulosValidos() {
    const porId = new Map();
    for (const m of registro) {
      if (!m || typeof m !== 'object') continue;
      const id = String(m.id || '').trim();
      if (!id || typeof m.montar !== 'function') continue;
      porId.set(id, { ...m, id }); // registro repetido: vale o último
    }
    return [...porId.values()];
  }
  function podeVer(m) {
    const publico = String(m.publico || 'ambos').trim().toLowerCase();
    if (isAdmin()) return publico === 'adm' || publico === 'ambos';
    if (user() || isDemo()) return publico === 'atleta' || publico === 'ambos';
    return false; // sem conta (tela de entrada): nada de novidade
  }
  const modulosVisiveis = () => modulosValidos().filter(podeVer);

  /* ---------- estilo (preto/vermelho/branco, cabe no celular) ---------- */
  function ensureStyle() {
    if (!document.head || $('sf-novidades-style')) return;
    const style = document.createElement('style');
    style.id = 'sf-novidades-style';
    style.textContent = `
      .sf-novidades-grade{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .sf-novidades-card{min-width:0;min-height:104px;text-align:left;padding:14px 12px;
        border:1px solid #51292c;border-radius:16px;color:#ffffff;cursor:pointer;
        background:linear-gradient(145deg,#1e1e1e,#121212);
        -webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
      .sf-novidades-card:active{border-color:#e10012}
      .sf-novidades-card .sf-nov-icone{display:grid;place-items:center;width:40px;height:40px;
        border-radius:12px;background:#3a060b;color:#ff525d;font-size:21px;margin-bottom:9px}
      .sf-novidades-card .sf-nov-icone svg{width:23px;height:23px;fill:none;stroke:currentColor;stroke-width:1.8}
      .sf-novidades-card b{display:block;font-size:14px;overflow-wrap:anywhere}
      .sf-novidades-card small{display:block;color:#b8b8b8;font-size:11.5px;line-height:1.45;margin-top:4px;overflow-wrap:anywhere}
      .sf-novidades-exemplo{display:inline-block;margin-top:8px;border:1px solid #e10012;color:#ff6670;
        border-radius:999px;padding:2px 8px;font-size:10px;font-weight:800;letter-spacing:.04em}
      .sf-novidades-aviso{border:1px dashed #93000c;border-radius:14px;padding:13px 14px;
        color:#e8e8e8;line-height:1.55;font-size:13px;margin:0 0 14px;background:#101010}
      .sf-novidades-vazio{border:1px solid #3b1b1d;border-radius:14px;padding:16px;color:#cfcfcf;
        line-height:1.55;font-size:13.5px;background:#121212}
      .sf-novidades-secao{margin:0 0 23px}
      .sf-desafios-selos{margin:0 auto 14px;max-width:420px;text-align:left}
      .sf-desafios-selos h3{margin:0 0 8px;font-size:13px;letter-spacing:.03em}
      .sf-desafios-selos-lista{display:flex;flex-wrap:wrap;gap:8px}
      .sf-desafios-selo{display:inline-flex;align-items:center;gap:7px;border:1px solid #892830;
        background:#181818;color:#ffffff;border-radius:999px;padding:7px 11px;font-size:12px;font-weight:700;
        -webkit-user-select:none;user-select:none}
      .sf-desafios-selo small{color:#ff6670;font-weight:800}
      @media(max-width:380px){.sf-novidades-grade{gap:8px}.sf-novidades-card{padding:12px 10px;min-height:96px}}
    `;
    document.head.append(style);
  }

  /* ---------- páginas ---------- */
  const mainEl = () => document.querySelector('main.main') || document.querySelector('main');
  const paginaId = (id) => 'page-novidade-' + String(id).replace(/[^a-zA-Z0-9_-]/g, '-');

  function ensureHubPage() {
    const main = mainEl();
    if (!main) return null;
    let page = $('page-novidades');
    if (!page) {
      page = document.createElement('section');
      page.className = 'page sf-novidades-page';
      page.id = 'page-novidades';
      page.innerHTML = `
        <div class="page-heading"><div>
          <p class="eyebrow">SANTA FORÇA · NOVIDADES</p>
          <h1>Novidades</h1>
          <p class="muted">Carteirinha, presença, aniversariantes, patrocinadores e desafios em um só lugar.</p>
        </div><button class="secondary-btn" type="button" data-sf-novidades-inicio>‹ Início</button></div>
        <div id="sfNovidadesHub"></div>`;
      main.append(page);
    }
    return page;
  }

  function ensureDetailPage(modulo) {
    const main = mainEl();
    if (!main) return null;
    const id = paginaId(modulo.id);
    let page = $(id);
    if (!page) {
      page = document.createElement('section');
      page.className = 'page sf-novidades-page';
      page.id = id;
      main.append(page);
    }
    page.innerHTML = `
      <div class="page-heading"><div>
        <p class="eyebrow">SANTA FORÇA · NOVIDADES</p>
        <h1>${esc(modulo.titulo || modulo.id)}</h1>
        ${modulo.descricao ? `<p class="muted">${esc(modulo.descricao)}</p>` : ''}
      </div><button class="secondary-btn" type="button" data-sf-novidades-voltar>‹ Novidades</button></div>
      ${isDemo() ? '<p class="sf-novidades-aviso"><strong>Demonstração somente leitura.</strong> O que você vê aqui é exemplo rotulado: nada é salvo neste aparelho nem enviado ao servidor.</p>' : ''}
      <div class="sf-novidade-conteudo"></div>`;
    return page;
  }

  function marcarModalidadesAtual() {
    // Nas páginas de Novidades, "Modalidades" é o item atual da barra
    // inferior (e do menu lateral): um só item vermelho/aria-current.
    document.querySelectorAll(
      '#bottomNav [data-page], #sideNav [data-page], ' +
      '#bottomNav [data-sf-page], #sideNav [data-sf-page]'
    ).forEach((b) => {
      const alvo = b.dataset.page || b.dataset.sfPage;
      const on = alvo === 'sports-hub';
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }

  function irPara(pagina) {
    if (typeof window.showPage === 'function') window.showPage(pagina);
    else {
      document.querySelectorAll('.page').forEach((p) =>
        p.classList.toggle('active', p.id === 'page-' + pagina));
    }
    marcarModalidadesAtual();
    // ui-v2.js sincroniza a barra num microtask/observer: reafirma
    // depois dele para não ficar sem item atual nem com dois.
    if (typeof queueMicrotask === 'function') queueMicrotask(marcarModalidadesAtual);
    setTimeout(marcarModalidadesAtual, 0);
  }

  /* ---------- grade ---------- */
  function iconeHtml(icone) {
    const raw = String(icone || '✦').trim();
    if (/^<svg[\s>]/i.test(raw)) return raw; // ícone do próprio módulo (código do app)
    return esc(raw.slice(0, 4));
  }
  function gradeHtml(modulos) {
    if (!user() && !isDemo()) {
      return '<div class="sf-novidades-vazio">Entre com sua conta para ver as novidades do Santa Força.</div>';
    }
    if (!modulos.length) {
      return '<div class="sf-novidades-vazio">Nenhuma novidade disponível para o seu acesso nesta versão ainda.</div>';
    }
    const demo = isDemo();
    return (demo
      ? '<p class="sf-novidades-aviso"><strong>Demonstração somente leitura.</strong> Exemplos rotulados, sem conta e sem rede: nada é salvo nem enviado ao servidor.</p>'
      : '')
      + '<div class="sf-novidades-grade">'
      + modulos.map((m) => `
        <button type="button" class="sf-novidades-card" data-sf-novidade="${esc(m.id)}"
          aria-label="Abrir ${esc(m.titulo || m.id)}">
          <span class="sf-nov-icone" aria-hidden="true">${iconeHtml(m.icone)}</span>
          <b>${esc(m.titulo || m.id)}</b>
          ${m.descricao ? `<small>${esc(m.descricao)}</small>` : ''}
          ${demo ? '<span class="sf-novidades-exemplo">EXEMPLO DA DEMONSTRAÇÃO</span>' : ''}
        </button>`).join('')
      + '</div>';
  }

  function ensureDashboardSection() {
    const dashboard = $('page-dashboard');
    if (!dashboard) return null;
    let secao = $('sfNovidadesDashboard');
    if (!secao) {
      secao = document.createElement('section');
      secao.className = 'sf-novidades-secao';
      secao.id = 'sfNovidadesDashboard';
      secao.innerHTML = `
        <div class="section-title-row"><div>
          <span class="eyebrow">NOVIDADES</span><h2>Novidades do Santa Força</h2>
        </div></div>
        <div id="sfNovidadesDashboardGrade"></div>`;
      const hub = $('sfModuleHub');
      if (hub && hub.parentElement === dashboard) dashboard.insertBefore(secao, hub);
      else dashboard.append(secao);
    }
    return secao;
  }

  function injectSportsHub() {
    // Entrada também em Modalidades (Central esportiva), cujo conteúdo
    // é redesenhado pelo modules-v21.js: reinsere se ele redesenhar.
    const conteudo = $('sf-sports-hub-content');
    if (!conteudo || conteudo.querySelector('[data-sf-novidades-card]')) return;
    if (!modulosVisiveis().length) return;
    const card = document.createElement('section');
    card.className = 'sf-module-panel sf-novidades-secao';
    card.setAttribute('data-sf-novidades-card', '1');
    card.innerHTML = `
      <h3>Novidades do Santa Força</h3>
      <p class="muted">${isDemo()
        ? 'Exemplos da demonstração, somente leitura e sem rede.'
        : 'Carteirinha, presença, aniversariantes, patrocinadores e desafios.'}</p>
      <div class="sf-novidades-grade" style="margin-top:10px">
        <button type="button" class="sf-novidades-card" data-sf-novidades
          aria-label="Abrir Novidades do Santa Força">
          <span class="sf-nov-icone" aria-hidden="true">✦</span>
          <b>Novidades</b><small>Abrir as funções novas do projeto</small>
          ${isDemo() ? '<span class="sf-novidades-exemplo">EXEMPLO DA DEMONSTRAÇÃO</span>' : ''}
        </button>
      </div>`;
    if (conteudo.firstChild) conteudo.insertBefore(card, conteudo.firstChild);
    else conteudo.append(card);
  }

  /* ---------- abrir / voltar / desmontar ---------- */
  let aberto = null; // { id, cleanup }
  function desmontarAberto() {
    if (!aberto) return;
    const { id, cleanup } = aberto;
    aberto = null;
    try {
      if (typeof cleanup === 'function') cleanup();
      else if (cleanup && typeof cleanup.desmontar === 'function') cleanup.desmontar();
      else if (cleanup && typeof cleanup.destroy === 'function') cleanup.destroy();
    } catch (e) { console.warn('Novidades: falha ao desmontar', id, e); }
    const page = $(paginaId(id));
    const conteudo = page && page.querySelector('.sf-novidade-conteudo');
    if (conteudo) conteudo.innerHTML = '';
  }

  async function abrir(id) {
    sincronizarConta();
    const modulo = modulosVisiveis().find((m) => m.id === String(id));
    if (!modulo) {
      toast(user() || isDemo()
        ? 'Esta novidade não está disponível para o seu acesso.'
        : 'Entre com sua conta para ver as novidades.');
      return false;
    }
    desmontarAberto();
    const page = ensureDetailPage(modulo);
    if (!page) return false;
    const conteudo = page.querySelector('.sf-novidade-conteudo');
    const assinatura = assinaturaConta();
    aberto = { id: modulo.id, cleanup: null };
    irPara(paginaId(modulo.id).replace(/^page-/, ''));
    try {
      const retorno = modulo.montar(conteudo, ctx);
      const cleanup = (retorno && typeof retorno.then === 'function')
        ? await retorno : retorno;
      // Conta trocou (ou voltou) enquanto montava: desmonta na hora.
      if (!aberto || aberto.id !== modulo.id || assinaturaConta() !== assinatura) {
        try {
          if (typeof cleanup === 'function') cleanup();
          else if (cleanup && typeof cleanup.desmontar === 'function') cleanup.desmontar();
        } catch { /* já saindo */ }
        if (conteudo) conteudo.innerHTML = '';
        return false;
      }
      aberto.cleanup = cleanup || null;
      return true;
    } catch (e) {
      console.error('Novidades: falha ao abrir', modulo.id, e);
      if (conteudo) {
        conteudo.innerHTML = '<div class="sf-novidades-vazio">Não foi possível abrir esta função agora. '
          + 'Volte para Novidades e tente de novo; se continuar, avise a administração.</div>';
      }
      toast('Não foi possível abrir esta função agora.');
      return false;
    }
  }

  function voltar() {
    desmontarAberto();
    render();
    irPara('novidades');
  }
  function abrirHub() {
    sincronizarConta();
    desmontarAberto();
    render();
    irPara('novidades');
  }

  /* Troca de página feita por fora deste hub (barra inferior/lateral,
   * sininho, voltar do Android via histórico, showPage programático,
   * entrada/saída de conta): se a página ativa deixou de ser a função
   * aberta, desmonta na hora — o cleanup para a câmera da Presença QR
   * e limpa o conteúdo, em vez de deixar a função viva escondida.
   * Se o histórico trouxe de volta uma função já desmontada, remonta
   * (a câmera NÃO religa sozinha: montar só desenha a tela); se a
   * função não é do acesso atual, mostra aviso honesto com o botão
   * voltar do cabeçalho. Hub com a grade vazia é refeito. */
  function restaurarDetalhe(page) {
    const modulo = modulosValidos().find((m) => paginaId(m.id) === page.id);
    if (modulo && podeVer(modulo)) { abrir(modulo.id); return; }
    const conteudo = page.querySelector('.sf-novidade-conteudo');
    if (conteudo) {
      conteudo.innerHTML = '<div class="sf-novidades-vazio">'
        + (user() || isDemo()
          ? 'Esta novidade não está disponível para o seu acesso. '
            + 'Volte para Novidades para ver as funções do seu acesso.'
          : 'Entre com sua conta para ver as novidades do Santa Força.')
        + '</div>';
    }
  }
  function aoTrocarPagina() {
    sincronizarConta(); // troca de conta sem evento também desmonta
    const ativa = document.querySelector('.page.active');
    const ativaId = ativa ? ativa.id : '';
    if (aberto && ativaId !== paginaId(aberto.id)) desmontarAberto();
    if (!ativa) return;
    if (ativaId === 'page-novidades') {
      const hub = $('sfNovidadesHub');
      if (!hub || !String(hub.innerHTML || '').trim()) render();
      return;
    }
    if (/^page-novidade-/.test(ativaId)
      && (!aberto || paginaId(aberto.id) !== ativaId)) {
      restaurarDetalhe(ativa);
    }
  }

  /* ---------- selos de desafios no perfil ---------- */
  function selosNormalizados() {
    const bruto = window.SF_DESAFIOS_SELOS;
    const lista = Array.isArray(bruto) ? bruto : [];
    return lista.map((s) => {
      if (typeof s === 'string') return { titulo: s, icone: '★', descricao: '' };
      if (s && typeof s === 'object') {
        return {
          titulo: String(s.titulo || s.nome || s.name || '').trim(),
          icone: String(s.icone || s.icon || '★').trim(),
          descricao: String(s.descricao || s.description || '').trim()
        };
      }
      return null;
    }).filter((s) => s && s.titulo);
  }
  function renderSelos() {
    const host = $('sfDesafiosSelos');
    if (!host) return;
    const selos = selosNormalizados();
    if (!selos.length && isDemo()) {
      host.hidden = false;
      host.innerHTML = `<h3>Selos de desafios</h3>
        <div class="sf-desafios-selos-lista">
          <span class="sf-desafios-selo"><span aria-hidden="true">★</span>
            Selo de exemplo <small>DEMONSTRAÇÃO</small></span>
        </div>`;
      return;
    }
    if (!selos.length || (!user() && !isDemo())) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    host.innerHTML = `<h3>Selos de desafios</h3>
      <div class="sf-desafios-selos-lista">${selos.map((s) => `
        <span class="sf-desafios-selo" ${s.descricao ? `title="${esc(s.descricao)}"` : ''}>
          <span aria-hidden="true">${iconeHtml(s.icone)}</span>${esc(s.titulo)}
        </span>`).join('')}</div>`;
  }

  /* ---------- render geral + troca de conta ---------- */
  let ultimaAssinatura = assinaturaConta();
  function sincronizarConta() {
    const atual = assinaturaConta();
    if (atual === ultimaAssinatura) return false;
    ultimaAssinatura = atual;
    desmontarAberto();
    athleteCache = { uid: null, valor: null, promessa: null };
    // Limpa páginas de detalhe da conta anterior (dado pessoal fora).
    document.querySelectorAll('.sf-novidade-conteudo').forEach((el) => { el.innerHTML = ''; });
    const ativa = document.querySelector('.page.active');
    if (ativa && /^page-novidade-/.test(ativa.id || '')) irPara('novidades');
    render();
    return true;
  }

  let renderAgendado = false;
  function queueRender() {
    if (renderAgendado) return;
    renderAgendado = true;
    const run = () => { renderAgendado = false; render(); };
    if (typeof queueMicrotask === 'function') queueMicrotask(run);
    else setTimeout(run, 0);
  }

  function render() {
    // Aviso de aniversário do dia: RPC idempotente no servidor (dedupe
    // por conta/dia no módulo); só conta real, sem rede na demo.
    try {
      const u = user();
      if (u && !u.demo && window.SF_ANIVERSARIANTES?.gerarAvisos) {
        window.SF_ANIVERSARIANTES.gerarAvisos(ctx());
      }
    } catch (_) { /* aviso é bônus: nunca quebra a navegação */ }
    ensureStyle();
    ensureHubPage();
    const modulos = modulosVisiveis();
    const hub = $('sfNovidadesHub');
    if (hub) hub.innerHTML = gradeHtml(modulos);
    const secao = ensureDashboardSection();
    if (secao) {
      // Sem módulo para este papel, a seção some do painel (a página
      // Novidades continua explicando o estado vazio, sem enfeite).
      secao.hidden = !modulos.length;
      const grade = $('sfNovidadesDashboardGrade');
      if (grade) grade.innerHTML = gradeHtml(modulos);
    }
    injectSportsHub();
    renderSelos();
  }

  /* ---------- eventos ---------- */
  document.addEventListener('click', (e) => {
    const alvo = e.target && e.target.closest ? e.target : null;
    if (!alvo) return;
    const voltarBtn = alvo.closest('[data-sf-novidades-voltar]');
    if (voltarBtn) { e.preventDefault(); voltar(); return; }
    const inicioBtn = alvo.closest('[data-sf-novidades-inicio]');
    if (inicioBtn) {
      e.preventDefault();
      desmontarAberto();
      if (typeof window.showPage === 'function') window.showPage('dashboard');
      return;
    }
    const card = alvo.closest('[data-sf-novidade]');
    if (card) { e.preventDefault(); abrir(card.dataset.sfNovidade); return; }
    if (alvo.closest('[data-sf-novidades]')) { e.preventDefault(); abrirHub(); return; }
    // Modalidades redesenha a Central: injeta a entrada depois dela.
    if (alvo.closest('[data-sf-page="sports-hub"]')) {
      setTimeout(injectSportsHub, 0);
      setTimeout(injectSportsHub, 80);
    }
    // Abrir o Perfil atualiza os selos (o módulo pode ter publicado).
    if (alvo.closest('[data-page="profile"], [data-go="profile"]')) {
      setTimeout(renderSelos, 0);
    }
  });

  ['sf:authenticated', 'sf:app-auth-ready', 'sf:signed-out'].forEach((nome) => {
    window.addEventListener(nome, () => {
      // SF_AUTH_USER pode ser publicado logo depois do evento em
      // alguns caminhos: confere já e de novo no próximo tick.
      sincronizarConta();
      setTimeout(() => { sincronizarConta(); render(); }, 0);
    });
  });
  window.addEventListener('sf:desafios-selos', renderSelos);
  window.addEventListener('load', render);

  // Central esportiva redesenhada por outro módulo: reinsere a entrada.
  // Troca da página ativa (classe "active" numa .page), venha de onde
  // vier: desmonta a função que ficou para trás / restaura a que o
  // histórico trouxe de volta (ver aoTrocarPagina).
  if (typeof MutationObserver === 'function' && mainEl()) {
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((m) => m.type === 'childList')) injectSportsHub();
      if (mutations.some((m) => m.type === 'attributes'
        && m.target && m.target.classList
        && m.target.classList.contains('page'))) aoTrocarPagina();
    });
    observer.observe(mainEl(), {
      subtree: true, childList: true,
      attributes: true, attributeFilter: ['class']
    });
  }

  window.SF_NOVIDADES_HUB = Object.freeze({
    abrir, voltar, abrirHub, render, atualizarSelos: renderSelos,
    ctx, modulosVisiveis
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', render, { once: true });
  } else {
    render();
  }
  setTimeout(render, 0); // módulos registrados logo depois deste script
})();

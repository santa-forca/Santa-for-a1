'use strict';
/* Santa Força — testes do hub de Novidades (agente integração).
 * DOM falso mínimo + checagens estáticas de index.html, sw.js,
 * workflow do APK, demo.html e MIGRACAO-NOVIDADES.sql.
 * Rode com: node teste-novidades.js
 * Não acessa rede nem Supabase de verdade: o cliente é falso.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
let passed = 0;
function ok(label, condition) {
  assert.ok(condition, label);
  passed++;
  console.log('ok -', label);
}
const tick = () => new Promise((r) => setTimeout(r, 5));

/* ---------- DOM falso mínimo ---------- */
class El {
  constructor(tag = 'div', registry = null) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.parentElement = null;
    this._registry = registry;
    this._classes = new Set();
    this._html = '';
    this._attrs = {};
    this.classList = {
      add: (...c) => c.forEach((x) => this._classes.add(x)),
      remove: (...c) => c.forEach((x) => this._classes.delete(x)),
      toggle: (c, f) => {
        if (f === undefined) f = !this._classes.has(c);
        if (f) this._classes.add(c); else this._classes.delete(c);
        return f;
      },
      contains: (c) => this._classes.has(c)
    };
  }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this._classes].join(' '); }
  set innerHTML(v) {
    this._html = String(v);
    this.children = this.children.filter((c) => c._keep);
    if (this._registry) {
      for (const m of this._html.matchAll(/id="([^"]+)"/g)) {
        if (!this._registry.has(m[1])) {
          const el = new El('div', this._registry);
          el.id = m[1];
          el.parentElement = this;
          this._registry.set(m[1], el);
          this.children.push(el);
        }
      }
      if (this._html.includes('sf-novidade-conteudo')) {
        const c = new El('div', this._registry);
        c.className = 'sf-novidade-conteudo';
        c.parentElement = this;
        this._conteudo = c;
        this.children.push(c);
      }
    }
  }
  get innerHTML() { return this._html; }
  get firstChild() { return this.children[0] || null; }
  append(...els) {
    els.forEach((e) => {
      e.parentElement = this;
      this.children.push(e);
      if (e.id && this._registry) this._registry.set(e.id, e);
    });
  }
  insertBefore(el, ref) {
    el.parentElement = this;
    const i = this.children.indexOf(ref);
    if (i >= 0) this.children.splice(i, 0, el); else this.children.push(el);
    if (el.id && this._registry) this._registry.set(el.id, el);
    return el;
  }
  setAttribute(name, value) { this._attrs[name] = String(value); }
  getAttribute(name) { return this._attrs[name]; }
  removeAttribute(name) { delete this._attrs[name]; }
  querySelector(sel) {
    if (sel === '.sf-novidade-conteudo') return this._conteudo || null;
    if (sel === '[data-sf-novidades-card]') {
      return this.children.find((c) => c._attrs['data-sf-novidades-card']) || null;
    }
    return null;
  }
  querySelectorAll() { return []; }
  addEventListener() {}
  closest() { return null; }
}

function makeWorld(user) {
  const registry = new Map();
  const main = new El('main', registry);
  const head = new El('head', registry);
  const body = new El('body', registry);
  const dashboard = new El('section', registry);
  dashboard.id = 'page-dashboard';
  dashboard.className = 'page active';
  registry.set('page-dashboard', dashboard);
  main.append(dashboard);
  const selos = new El('div', registry);
  selos.id = 'sfDesafiosSelos';
  selos.hidden = true;
  registry.set('sfDesafiosSelos', selos);

  const navButtons = ['dashboard', 'calendar', 'profile', 'settings']
    .map((p) => { const b = new El('button', registry); b.dataset.page = p; return b; });
  const modalities = new El('button', registry);
  modalities.dataset.sfPage = 'sports-hub';
  navButtons.push(modalities);

  const winListeners = {};
  const docListeners = {};
  const toasts = [];
  const pages = () => [...registry.values()].filter((e) => e._classes.has('page'));
  const fakeClient = { __fakeSupabase: true };
  const win = {
    console, setTimeout, queueMicrotask,
    SF_AUTH_USER: user,
    SF_ADMIN_SESSION: !!(user && user.role === 'admin'),
    toast: (m) => toasts.push(String(m)),
    sfConfirm: async () => true,
    SF_AUTH: { getClient: async () => fakeClient },
    showPage(page) {
      pages().forEach((p) => p.classList.toggle('active', p.id === 'page-' + page));
    },
    addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
    dispatch(type) { (winListeners[type] || []).forEach((fn) => fn({ type })); }
  };
  win.window = win;
  const document = {
    head, body, readyState: 'complete',
    getElementById: (id) => registry.get(id) || null,
    createElement: (tag) => new El(tag, registry),
    querySelector(sel) {
      if (sel === 'main.main' || sel === 'main') return main;
      if (sel === '.page.active') return pages().find((p) => p._classes.has('active')) || null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '.page') return pages();
      if (sel.includes('#bottomNav')) return navButtons;
      if (sel === '.sf-novidade-conteudo') {
        return pages().map((p) => p._conteudo).filter(Boolean);
      }
      return [];
    },
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); }
  };
  win.document = document;
  const sandbox = { window: win, document, console, setTimeout, queueMicrotask };
  vm.createContext(sandbox);
  vm.runInContext(read('sf-novidades.js'), sandbox, { filename: 'sf-novidades.js' });
  return { win, document, registry, dashboard, selos, navButtons, modalities, toasts, fakeClient };
}

const ATLETA = {
  id: '11111111-1111-4111-8111-111111111111', role: 'student',
  athleteId: '22222222-2222-4222-8222-222222222222', demo: false
};
const ADM = {
  id: '33333333-3333-4333-8333-333333333333', role: 'admin',
  athleteId: null, demo: false
};

async function main() {
  /* 1. Sem módulos registrados: estado vazio honesto, sem erro */
  {
    const w = makeWorld({ ...ATLETA });
    await tick();
    ok('hub expõe SF_NOVIDADES_HUB e SF_NOVIDADES[]',
      !!w.win.SF_NOVIDADES_HUB && Array.isArray(w.win.SF_NOVIDADES));
    const hub = w.registry.get('sfNovidadesHub');
    ok('sem módulos, grade mostra estado vazio honesto',
      hub && hub.innerHTML.includes('Nenhuma novidade disponível'));
    ok('sem módulos, seção do painel fica escondida',
      w.registry.get('sfNovidadesDashboard').hidden === true);
  }

  /* 2. Atleta: vê atleta+ambos, não vê adm; ctx real; voltar desmonta */
  {
    const w = makeWorld({ ...ATLETA });
    await tick();
    let ctxRecebido = null;
    let desmontou = 0;
    w.win.SF_NOVIDADES.push(
      { id: 'carteirinha', titulo: 'Carteirinha', descricao: 'QR pessoal',
        icone: '▣', publico: 'atleta',
        montar(el, ctx) { ctxRecebido = ctx; el.innerHTML = '<p>cartão</p>';
          return () => { desmontou++; }; } },
      { id: 'presenca-qr', titulo: 'Presença QR', descricao: 'Só ADM',
        icone: '◎', publico: 'adm', montar(el) { el.innerHTML = 'adm'; } },
      { id: 'desafios', titulo: 'Desafios', descricao: 'Selos',
        icone: '★', publico: 'ambos', montar(el) { el.innerHTML = 'desafios'; } }
    );
    await tick();
    const grade = w.registry.get('sfNovidadesDashboardGrade').innerHTML;
    ok('atleta vê carteirinha e desafios na grade do painel',
      grade.includes('Carteirinha') && grade.includes('Desafios'));
    ok('atleta NÃO vê módulo só do ADM', !grade.includes('Presença QR'));
    ok('seção do painel visível para atleta com módulos',
      w.registry.get('sfNovidadesDashboard').hidden === false);

    const abriu = await w.win.SF_NOVIDADES_HUB.abrir('carteirinha');
    ok('abrir função do atleta funciona', abriu === true);
    ok('página própria da função fica ativa',
      w.registry.get('page-novidade-carteirinha')._classes.has('active'));
    ok('Modalidades é o item atual da barra (um só)',
      w.modalities._classes.has('active')
      && w.navButtons.filter((b) => b._classes.has('active')).length === 1);
    ok('ctx tem o contrato completo',
      ['esc', 'toast', 'isAdmin', 'isDemo', 'user', 'client', 'athleteId', 'confirm']
        .every((k) => typeof ctxRecebido[k] === 'function'));
    ok('ctx.isAdmin/isDemo do atleta',
      ctxRecebido.isAdmin() === false && ctxRecebido.isDemo() === false);
    ok('ctx.user devolve a conta', ctxRecebido.user().id === ATLETA.id);
    ok('ctx.client devolve o cliente Supabase real (falso no teste)',
      (await ctxRecebido.client()) === w.fakeClient);
    ok('ctx.athleteId devolve a ficha do perfil logado',
      (await ctxRecebido.athleteId()) === ATLETA.athleteId);
    ok('ctx.esc escapa HTML', ctxRecebido.esc('<b>') === '&lt;b&gt;');
    ok('ctx.confirm usa o sfConfirm do app', (await ctxRecebido.confirm('Oi?')) === true);

    const recusou = await w.win.SF_NOVIDADES_HUB.abrir('presenca-qr');
    ok('atleta não abre função só do ADM', recusou === false
      && w.toasts.some((t) => t.includes('não está disponível')));

    w.win.SF_NOVIDADES_HUB.voltar();
    ok('voltar desmonta a função aberta', desmontou === 1);
    ok('voltar retorna à página Novidades',
      w.registry.get('page-novidades')._classes.has('active'));
  }

  /* 3. ADM: vê adm+ambos, não vê só-atleta */
  {
    const w = makeWorld({ ...ADM });
    await tick();
    w.win.SF_NOVIDADES.push(
      { id: 'carteirinha', titulo: 'Carteirinha', publico: 'atleta', montar() {} },
      { id: 'presenca-qr', titulo: 'Presença QR', publico: 'adm',
        montar(el, ctx) { el.innerHTML = ctx.isAdmin() ? 'adm-ok' : 'erro'; } },
      { id: 'patrocinadores', titulo: 'Patrocinadores', publico: 'ambos', montar() {} }
    );
    await tick();
    const grade = w.registry.get('sfNovidadesDashboardGrade').innerHTML;
    ok('ADM vê presença QR e patrocinadores',
      grade.includes('Presença QR') && grade.includes('Patrocinadores'));
    ok('ADM não vê módulo só do atleta na grade', !grade.includes('Carteirinha'));
    ok('ADM abre a presença QR', (await w.win.SF_NOVIDADES_HUB.abrir('presenca-qr')) === true);
  }

  /* 4. Demonstração: somente leitura, sem rede, exemplos rotulados */
  {
    const w = makeWorld({ id: 'demonstracao', role: 'student', demo: true });
    w.win.SF_DEMO_MODE = true;
    await tick();
    let ctxDemo = null;
    w.win.SF_NOVIDADES.push(
      { id: 'carteirinha', titulo: 'Carteirinha', publico: 'atleta',
        montar(el, ctx) { ctxDemo = ctx; el.innerHTML = 'exemplo'; } },
      { id: 'presenca-qr', titulo: 'Presença QR', publico: 'adm', montar() {} }
    );
    await tick();
    const grade = w.registry.get('sfNovidadesDashboardGrade').innerHTML;
    ok('demo rotula exemplos e esconde função do ADM',
      grade.includes('EXEMPLO DA DEMONSTRAÇÃO') && !grade.includes('Presença QR'));
    ok('demo abre exemplo do atleta',
      (await w.win.SF_NOVIDADES_HUB.abrir('carteirinha')) === true);
    ok('demo: ctx.isDemo true e isAdmin false',
      ctxDemo.isDemo() === true && ctxDemo.isAdmin() === false);
    ok('demo: client() é null (sem rede)', (await ctxDemo.client()) === null);
    ok('demo: athleteId() é null (sem rede)', (await ctxDemo.athleteId()) === null);
    ok('demo: confirm() recusa escrita', (await ctxDemo.confirm('Salvar?')) === false);
    ok('demo: selo de exemplo rotulado no perfil',
      w.selos.hidden === false && w.selos.innerHTML.includes('DEMONSTRAÇÃO'));
  }

  /* 5. Troca de conta desmonta e limpa a função aberta */
  {
    const w = makeWorld({ ...ATLETA });
    await tick();
    let desmontou = 0;
    w.win.SF_NOVIDADES.push({
      id: 'carteirinha', titulo: 'Carteirinha', publico: 'ambos',
      montar(el) { el.innerHTML = '<p>dado pessoal</p>';
        return { desmontar() { desmontou++; } }; }
    });
    await tick();
    await w.win.SF_NOVIDADES_HUB.abrir('carteirinha');
    const conteudo = w.registry.get('page-novidade-carteirinha')._conteudo;
    ok('antes da troca, conteúdo pessoal está na tela',
      conteudo.innerHTML.includes('dado pessoal'));
    w.win.SF_AUTH_USER = { ...ADM };
    w.win.SF_ADMIN_SESSION = true;
    w.win.dispatch('sf:authenticated');
    await tick();
    ok('troca de conta desmonta a função aberta', desmontou === 1);
    ok('troca de conta limpa o conteúdo da conta anterior',
      conteudo.innerHTML === '');
    w.win.SF_AUTH_USER = null;
    w.win.SF_ADMIN_SESSION = false;
    w.win.dispatch('sf:signed-out');
    await tick();
    ok('logout esconde a seção de novidades do painel',
      w.registry.get('sfNovidadesDashboard').hidden === true);
  }

  /* 6. Módulo que quebra não derruba o hub; selos reais no perfil */
  {
    const w = makeWorld({ ...ATLETA });
    await tick();
    w.win.SF_NOVIDADES.push({
      id: 'quebrado', titulo: 'Quebrado', publico: 'ambos',
      montar() { throw new Error('boom'); }
    });
    await tick();
    const abriu = await w.win.SF_NOVIDADES_HUB.abrir('quebrado');
    const conteudo = w.registry.get('page-novidade-quebrado')._conteudo;
    ok('módulo que lança erro mostra aviso e mantém o voltar',
      abriu === false && conteudo.innerHTML.includes('Não foi possível abrir'));
    w.win.SF_DESAFIOS_SELOS = [
      { titulo: 'Semana perfeita', icone: '★', descricao: 'Presença em tudo' },
      'Primeiro selo'
    ];
    w.win.SF_NOVIDADES_HUB.atualizarSelos();
    ok('selos de SF_DESAFIOS_SELOS aparecem no perfil',
      w.selos.hidden === false
      && w.selos.innerHTML.includes('Semana perfeita')
      && w.selos.innerHTML.includes('Primeiro selo'));
  }

  /* 7. Checagens estáticas de integração */
  const index = read('index.html');
  const scripts = ['sf-novidades.js', 'sf-carteirinha.js', 'sf-presenca-qr.js',
    'sf-aniversariantes.js', 'sf-patrocinadores.js', 'sf-desafios.js'];
  ok('index carrega os 6 JS novos (hub antes dos módulos)',
    scripts.every((s) => index.includes(`src="./${s}"`))
    && index.indexOf('sf-novidades.js') < index.indexOf('sf-carteirinha.js')
    && index.indexOf('sf-desafios.js') < index.indexOf('sf-demo.js'));
  ok('index tem atalho Novidades no painel do atleta e do ADM',
    (index.match(/data-sf-novidades>/g) || []).length >= 2);
  ok('index tem o espaço de selos no perfil', index.includes('id="sfDesafiosSelos"'));
  const bottom = index.slice(index.indexOf('id="bottomNav"'),
    index.indexOf('</nav>', index.indexOf('id="bottomNav"')));
  ok('barra inferior sem chat (Início/Modalidades/Calendário/Perfil/Ajustes)',
    ['Início', 'Modalidades', 'Calendário', 'Perfil', 'Ajustes']
      .every((t) => bottom.includes(`<small>${t}</small>`))
    && !bottom.includes('Chat') && !bottom.includes('Novidades')
    && !index.includes('id="chatFab"') && !index.includes('id="page-chat"')
    && !index.includes('src="./sf-chat.js"'));

  const sw = read('sw.js');
  ok('sw.js precacheia os 6 JS e subiu o cache',
    scripts.every((s) => sw.includes(`"./${s}"`))
    && /santa-forca-shell-v3(2[8-9]|[3-9]\d)/.test(sw));

  const workflow = read('.github/workflows/android-apk.yml');
  ok('workflow allowlist inclui os 6 JS e roda este teste',
    scripts.every((s) => new RegExp(`^\\s+${s.replace('.', '\\.')}$`, 'm').test(workflow))
    && workflow.includes('node teste-novidades.js'));

  const demo = read('demo.html');
  ok('demo.html só redireciona, sem novidades/dados de exemplo nem rede',
    demo.includes('url=./index.html')
    && demo.includes("location.replace('./index.html')")
    && !demo.includes('id="novidades"')
    && !demo.includes('EXEMPLOS DA DEMONSTRAÇÃO')
    && !demo.includes('Carteirinha (exemplo)')
    && !demo.includes('supabase.co/rest')
    && !demo.includes('fetch('));

  const sql = read('MIGRACAO-NOVIDADES.sql');
  ok('SQL: qr_token único com backfill e default',
    sql.includes('add column if not exists qr_token uuid')
    && sql.includes('set qr_token = gen_random_uuid() where qr_token is null')
    && sql.includes('athletes_qr_token_unique'));
  ok('SQL: RPCs do contrato presentes',
    ['sf_meu_qr_token', 'sf_registrar_presenca_qr', 'sf_aniversariantes',
     'sf_gerar_avisos_aniversario'].every((f) => sql.includes(`function public.${f}`)));
  ok('SQL: presença QR só ADM, hoje em America/Fortaleza, sem duplicar',
    sql.includes('Somente o administrador pode registrar presença pelo QR')
    && sql.includes("at time zone 'America/Fortaleza'")
    && sql.includes('ja_registrado')
    && sql.includes('attendance_game_athlete_unique'));
  ok('SQL: attendance ganha game_id com exatamente um evento',
    sql.includes('add column if not exists game_id uuid')
    && sql.includes('num_nonnulls(training_id, game_id) = 1'));
  const aniversario = sql.slice(sql.indexOf('function public.sf_aniversariantes'),
    sql.indexOf('function public.sf_gerar_avisos_aniversario'));
  ok('SQL: aniversariantes sem birth_date completa; idade só ADM/própria pessoa',
    aniversario.includes('dia integer') && aniversario.includes('mes integer')
    && !/returns table \([^)]*birth_date/.test(aniversario)
    && aniversario.includes('public.is_sf_admin()')
    && aniversario.includes('public.sf_owns_athlete(c.id)'));
  ok('SQL: aviso de aniversário com dedupe',
    sql.includes('sf_birthday_notice_log')
    && sql.includes('on conflict (notice_date, athlete_id) do nothing')
    && sql.includes('insert into public.notices'));
  ok('SQL: tabelas novas com RLS, realtime e storage sponsors/',
    ['sf_sponsors', 'sf_challenges', 'sf_challenge_progress']
      .every((t) => sql.includes(`create table if not exists public.${t}`)
        && sql.includes(`enable row level security`))
    && sql.includes('alter publication supabase_realtime add table')
    && sql.includes("name like ''sponsors/%''"));
  ok('SQL: execute revogado de anon/public nas RPCs',
    (sql.match(/revoke all on function public\.sf_(meu_qr_token|registrar_presenca_qr|aniversariantes|gerar_avisos_aniversario)/g) || []).length >= 4
    && sql.includes('from public, anon'));
  ok('SQL: ordem depois do check-up e do apagar arquivado',
    sql.includes('MIGRACAO-CHECKUP-COMPLETO.sql')
    && sql.includes('MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql')
    && sql.trimStart().startsWith('-- Santa Força — MIGRACAO-NOVIDADES.sql')
    && /\nbegin;/.test(sql) && /\ncommit;/.test(sql));

  console.log(`\n${passed} testes passaram.`);
}

main().catch((e) => { console.error(e); process.exit(1); });

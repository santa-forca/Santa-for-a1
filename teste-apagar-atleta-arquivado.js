'use strict';
/* Harness do fluxo "Apagar atleta arquivado" (ADM, só arquivado).
   Roda sem navegador: stub mínimo de DOM + SF_DATA falso, carregando o
   sf-cloud-app.js real e trechos reais do index.html (sfIsAdmin,
   deleteArchivedAthlete e renderAthletes extraídos do arquivo).
   Uso: node teste-apagar-atleta-arquivado.js  (exit 0 = tudo passou) */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const root = __dirname;

let passed = 0;
function ok(cond, label) {
  assert(cond, label);
  passed++;
  console.log('  ok -', label);
}

// ---------- DOM mínimo ----------
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {};
    this.style = {}; this._classes = new Set(); this._html = ''; this._text = '';
    this.listeners = {}; this.isConnected = true; this.hidden = false; this.value = '';
    this.classList = {
      add: (...c) => c.forEach(x => this._classes.add(x)),
      remove: (...c) => c.forEach(x => this._classes.delete(x)),
      toggle: (c, f) => { if (f === undefined) f = !this._classes.has(c); f ? this._classes.add(c) : this._classes.delete(c); return f; },
      contains: c => this._classes.has(c)
    };
  }
  set innerHTML(v) { this._html = String(v); } get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v); } get textContent() { return this._text; }
  append(...els) { els.forEach(e => { e.isConnected = true; this.children.push(e); }); }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  querySelector() { return null; } querySelectorAll() { return []; }
  closest() { return null; } focus() {} remove() { this.isConnected = false; }
}
const registry = new Map();
const docListeners = {};
global.document = {
  head: new El('head'), body: new El('body'), hidden: false, readyState: 'complete',
  getElementById: id => { if (!registry.has(id)) { const el = new El(); el.id = id; registry.set(id, el); } return registry.get(id); },
  createElement: t => new El(t),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: (t, fn, cap) => { (docListeners[t] = docListeners[t] || []).push({ fn, cap: !!cap }); }
};
global.document.body.dataset = {};
const store = new Map();
global.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
global.window = global;
global.addEventListener = () => {};
global.dispatchEvent = () => true;
global.CustomEvent = class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } };

const toasts = [];
global.toast = m => toasts.push(String(m));

// ---------- Estado + SF_DATA falso ----------
const ATIVO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ARQ = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let table;               // linhas "do servidor"
let removeCalls, confirmCalls, confirmAnswer, removeBehavior;
function resetServer() {
  table = [
    { id: ATIVO, name: 'Atleta Ativo', archived_at: null },
    { id: ARQ, name: 'Atleta Arquivado', archived_at: '2026-12-01T12:00:00Z' }
  ];
  removeCalls = []; confirmCalls = []; confirmAnswer = true; removeBehavior = 'ok';
  toasts.length = 0;
  global.SF_APP_DATA = {
    athletes: [{ id: ATIVO, name: 'Atleta Ativo', archivedAt: null }],
    archivedAthletes: [{ id: ARQ, name: 'Atleta Arquivado', archivedAt: '2026-12-01T12:00:00Z' }],
    trainings: [], archivedTrainings: [], attendance: {}, games: [], notices: []
  };
  const banner = global.document.getElementById('cloudStateBanner');
  banner.textContent = ''; banner.dataset = {}; banner.hidden = true;
}
global.SF_DATA = {
  async list(tableName, options = {}) {
    assert.strictEqual(tableName, 'athletes');
    const rows = options.filters?.id ? table.filter(r => r.id === options.filters.id) : table;
    return rows.map(r => ({ ...r }));
  },
  async remove(tableName, id) {
    removeCalls.push([tableName, id]);
    if (removeBehavior === 'fk') {
      const e = new Error('update or delete on table "athletes" violates foreign key constraint "attendance_athlete_id_fkey" on table "attendance"');
      e.code = '23503'; throw e;
    }
    if (removeBehavior === 'norows') {
      const e = new Error('Excluir o registro em "athletes" não afetou nenhuma linha (permissão/RLS ou registro inexistente).');
      e.code = 'SF_NO_ROWS'; throw e;
    }
    if (removeBehavior === 'slow') await sleep(60);
    const i = table.findIndex(r => r.id === id);
    if (i < 0) { const e = new Error('sem linhas'); e.code = 'SF_NO_ROWS'; throw e; }
    table.splice(i, 1);
    return true;
  },
  async createSignedUrl() { return ''; }
};
global.sfConfirm = async (message, options) => { confirmCalls.push({ message, options }); return confirmAnswer; };
global.SF_APP_REFRESH = () => {};

// Carrega o sf-cloud-app.js real (registra o listener de clique em captura)
eval(fs.readFileSync(path.join(root, 'sf-cloud-app.js'), 'utf8'));

function fakeButton(id) {
  const b = new El('button');
  b.dataset.deleteArchivedAthlete = id;
  b.textContent = 'Apagar';
  b.closest = sel => (sel === '[data-delete-archived-athlete]' ? b : null);
  return b;
}
async function clickDelete(id) {
  const button = fakeButton(id);
  const event = {
    target: button, prevented: false, stopped: false,
    preventDefault() { this.prevented = true; },
    stopImmediatePropagation() { this.stopped = true; }
  };
  for (const { fn } of (docListeners.click || [])) fn(event);
  return { button, event };
}
async function waitFor(cond, label) {
  for (let i = 0; i < 100; i++) { if (cond()) return; await sleep(10); }
  throw new Error('timeout esperando: ' + label);
}
const bannerText = () => global.document.getElementById('cloudStateBanner').textContent;
const stillArchived = () => global.SF_APP_DATA.archivedAthletes.some(a => a.id === ARQ);

(async () => {
  console.log('== sf-cloud-app.js: clique em Apagar (cartão arquivado) ==');

  // 1) ADM + arquivado + confirma: só sai da tela após o servidor confirmar
  resetServer(); removeBehavior = 'slow';
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' }; global.SF_CLOUD_READY = true;
  {
    const { button } = await clickDelete(ARQ);
    await sleep(20); // confirmação já respondida, remove ainda pendente
    ok(removeCalls.length === 1 && removeCalls[0][0] === 'athletes' && removeCalls[0][1] === ARQ,
      'ADM+arquivado: chama SF_DATA.remove("athletes", id)');
    ok(stillArchived(), 'sucesso só após confirmação: cartão continua enquanto o servidor não responde');
    ok(button.disabled && button.textContent === 'Apagando...', 'botão desabilitado "Apagando..." durante a exclusão');
    await waitFor(() => !stillArchived(), 'cartão sair após refresh');
    ok(!table.some(r => r.id === ARQ), 'linha apagada no servidor falso');
    ok(toasts.some(t => /apagado para sempre/.test(t)), 'toast de sucesso após confirmação do servidor');
    ok(confirmCalls.length === 1, 'confirmação pedida uma vez');
    const { message, options } = confirmCalls[0];
    ok(message.includes('Atleta Arquivado') && message.includes('todo o histórico dele') &&
       message.includes('não tem volta') && message.includes('conta de login da pessoa não é apagada'),
      'confirmação avisa: ficha + todo o histórico, sem volta, conta de login preservada');
    ok(options && options.danger === true && options.alwaysConfirm === true &&
       options.confirmText === 'Apagar para sempre' && options.cancelText === 'Cancelar',
      'confirmação no design do app (danger/alwaysConfirm/textos pt-BR)');
  }

  // 2) ADM cancela na confirmação: nada é chamado
  resetServer(); confirmAnswer = false;
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' }; global.SF_CLOUD_READY = true;
  await clickDelete(ARQ); await sleep(30);
  ok(removeCalls.length === 0 && stillArchived(), 'cancelar na confirmação: remove não é chamado e cartão permanece');

  // 3) Não-ADM (atleta): bloqueado antes da confirmação
  resetServer();
  global.SF_AUTH_USER = { id: 'alu-1', role: 'student' }; global.SF_CLOUD_READY = true;
  await clickDelete(ARQ);
  await waitFor(() => toasts.length > 0, 'aviso não-ADM');
  ok(removeCalls.length === 0 && confirmCalls.length === 0 && stillArchived(),
    'não-ADM: sem confirmação, sem remove, cartão permanece');
  ok(/Somente o administrador/.test(toasts.join(' ') + bannerText()), 'não-ADM: aviso honesto em pt-BR');

  // 4) ADM tentando apagar atleta ATIVO (botão velho/forjado): bloqueado
  resetServer();
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' }; global.SF_CLOUD_READY = true;
  await clickDelete(ATIVO);
  await waitFor(() => toasts.length > 0, 'aviso ativo');
  ok(removeCalls.length === 0 && confirmCalls.length === 0 &&
     global.SF_APP_DATA.athletes.some(a => a.id === ATIVO),
    'ADM+ativo: bloqueado, remove não é chamado');
  ok(/Só atleta arquivado pode ser apagado/.test(toasts.join(' ') + bannerText()),
    'ADM+ativo: aviso manda arquivar primeiro');

  // 5) Demonstração somente leitura: bloqueada com aviso próprio
  resetServer();
  global.SF_AUTH_USER = { id: 'demo', role: 'student', demo: true }; global.SF_CLOUD_READY = false;
  {
    const { event } = await clickDelete(ARQ); await sleep(20);
    ok(event.prevented && event.stopped, 'demo: clique interceptado (não cai no handler local)');
    ok(removeCalls.length === 0 && confirmCalls.length === 0 && stillArchived(),
      'demo: nada apagado, sem confirmação');
    ok(/Demonstração somente leitura/.test(toasts.join(' ') + bannerText()), 'demo: aviso de somente leitura');
  }

  // 6) Erro FK (antes da migração): cartão permanece, aviso cita a migração
  resetServer(); removeBehavior = 'fk';
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' }; global.SF_CLOUD_READY = true;
  {
    const { button } = await clickDelete(ARQ);
    await waitFor(() => toasts.length > 0, 'aviso FK');
    ok(stillArchived() && table.some(r => r.id === ARQ), 'erro FK: cartão e linha permanecem');
    ok(/atualização do servidor/.test(toasts.join(' ') + bannerText()),
      'erro FK: aviso honesto cita a migração pendente');
    ok(!button.disabled && button.textContent === 'Apagar', 'erro FK: botão volta a "Apagar" habilitado');
  }

  // 7) Erro genérico/0 linhas (RLS): cartão permanece
  resetServer(); removeBehavior = 'norows';
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' }; global.SF_CLOUD_READY = true;
  await clickDelete(ARQ);
  await waitFor(() => toasts.length > 0, 'aviso 0 linhas');
  ok(stillArchived(), 'erro do servidor (0 linhas): cartão permanece');
  ok(/Não foi possível|não concluída|não foi confirmada|tente novamente/i.test(toasts.join(' ') + bannerText()) && !/apagado para sempre|excluído/i.test(toasts.join(' ')), 'erro do servidor: mensagem honesta, sem sucesso falso');

  // 8) Sem conta: a interceptação da nuvem NÃO segura o clique (handler local avisa)
  resetServer();
  delete global.SF_AUTH_USER; global.SF_CLOUD_READY = false;
  {
    const { event } = await clickDelete(ARQ); await sleep(20);
    ok(!event.prevented && removeCalls.length === 0 && stillArchived(),
      'sem conta: nuvem não intercepta e nada é apagado (handler local testado abaixo)');
  }

  console.log('== index.html: render do botão + handler local ==');
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const extract = (start, end) => {
    const i = indexHtml.indexOf(start); assert(i >= 0, 'trecho não encontrado: ' + start);
    const j = indexHtml.indexOf(end, i); assert(j > i, 'fim não encontrado: ' + end);
    return indexHtml.slice(i, j);
  };
  // Stubs do escopo do index.html
  global.state = global.SF_APP_DATA;
  global.esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  global.$ = id => global.document.getElementById(id);
  global.openAthlete = () => {}; global.deleteAthlete = () => {};
  global.renderAll = () => {};
  let reloadCalls = 0;
  global.loadCloudAthletes = async () => {
    reloadCalls++;
    global.state.archivedAthletes = table.filter(r => r.archived_at)
      .map(r => ({ id: r.id, name: r.name, archivedAt: r.archived_at }));
    global.state.athletes = table.filter(r => !r.archived_at)
      .map(r => ({ id: r.id, name: r.name, archivedAt: null }));
  };
  const code =
    extract('function sfIsAdmin(){', '\n}\n') + '\n}\n' +
    extract('function renderAthletes(){', '$("athleteSearch").addEventListener') +
    '\nglobal.__del = deleteArchivedAthlete; global.__render = renderAthletes;';
  eval(code);
  const search = global.document.getElementById('athleteSearch'); search.value = '';
  const listHtml = () => global.document.getElementById('athleteList').innerHTML;

  // 9) Botão só para ADM e só no arquivado
  resetServer(); global.state = global.SF_APP_DATA;
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' }; delete global.SF_ADMIN_SESSION;
  global.__render();
  ok(listHtml().includes('data-delete-archived-athlete="' + ARQ + '"') && listHtml().includes('>Apagar</button>'),
    'render ADM: botão "Apagar" no cartão arquivado, ao lado de Desarquivar');
  ok(listHtml().includes('data-restore-athlete="' + ARQ + '"'), 'render ADM: Desarquivar continua no cartão');
  ok(!listHtml().includes('data-delete-archived-athlete="' + ATIVO + '"'),
    'render ADM: atleta ativo NÃO ganha botão Apagar');
  ok(/athlete-delete-archived-btn/.test(listHtml()), 'render ADM: botão usa a classe vermelha própria');

  for (const [label, user] of [
    ['atleta (não-ADM)', { id: 'alu-1', role: 'student' }],
    ['demonstração', { id: 'demo', role: 'student', demo: true }],
    ['sem conta (local)', null]
  ]) {
    resetServer(); global.state = global.SF_APP_DATA;
    if (user) global.SF_AUTH_USER = user; else delete global.SF_AUTH_USER;
    delete global.SF_ADMIN_SESSION;
    global.__render();
    ok(!listHtml().includes('data-delete-archived-athlete'),
      `render ${label}: botão Apagar não aparece`);
  }

  // 10) Handler local: demo e sem conta bloqueiam sem apagar
  resetServer(); global.state = global.SF_APP_DATA;
  global.SF_AUTH_USER = { id: 'demo', role: 'student', demo: true };
  await global.__del(ARQ, fakeButton(ARQ));
  ok(removeCalls.length === 0 && stillArchived() && /Demonstração somente leitura/.test(toasts.join(' ')),
    'handler local demo: bloqueado com aviso, nada apagado');

  resetServer(); global.state = global.SF_APP_DATA;
  delete global.SF_AUTH_USER;
  await global.__del(ARQ, fakeButton(ARQ));
  ok(removeCalls.length === 0 && stillArchived() && /Sem conta conectada/.test(toasts.join(' ')),
    'handler local sem conta: bloqueado com aviso, nada apagado');

  // 11) Handler local ADM: erro mantém, sucesso recarrega depois
  resetServer(); global.state = global.SF_APP_DATA; removeBehavior = 'fk';
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' };
  await global.__del(ARQ, fakeButton(ARQ));
  ok(stillArchived() && /atualização do servidor/.test(toasts.join(' ')),
    'handler local ADM + erro FK: cartão permanece e aviso cita a migração');

  resetServer(); global.state = global.SF_APP_DATA; reloadCalls = 0;
  global.SF_AUTH_USER = { id: 'adm-1', role: 'admin' };
  await global.__del(ARQ, fakeButton(ARQ));
  ok(removeCalls.length === 1 && reloadCalls === 1 && !stillArchived(),
    'handler local ADM + sucesso: remove no servidor e só então recarrega a lista');

  console.log('== Migração SQL (checagem estática) ==');
  const sql = fs.readFileSync(path.join(root, 'MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql'), 'utf8');
  ok(/information_schema\.table_constraints/.test(sql) && /drop constraint %I/.test(sql),
    'SQL: nome da FK de attendance localizado dinamicamente');
  ok(/references public\.athletes\(id\) on delete cascade/.test(sql),
    'SQL: FK attendance recriada ON DELETE CASCADE');
  ok(/create policy sf_athletes_delete_admin\s+on public\.athletes for delete to authenticated\s+using \(public\.is_sf_admin\(\) and archived_at is not null\)/.test(sql),
    'SQL: policy de delete exige is_sf_admin() AND archived_at IS NOT NULL');
  ok(/grant select, insert, update, delete on public\.athletes to authenticated/.test(sql),
    'SQL: grants mantidos');
  ok(/begin;/.test(sql) && /commit;/.test(sql), 'SQL: transação única (falha = nada aplicado)');

  console.log(`\nTODOS OS ${passed} TESTES PASSARAM`);
})().catch(error => { console.error('\nFALHOU:', error); process.exit(1); });

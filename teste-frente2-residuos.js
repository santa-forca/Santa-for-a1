'use strict';
/* Frente 2 (resíduos da varredura final): token do diálogo Perfil,
 * rebaixamento ADM->atleta limpando fila/falhas/cache mesmo reabrindo
 * o app e dono original nos caminhos secundários de fila/cache.
 * Roda com: node teste-frente2-residuos.js */
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0;
const ok = (label, cond) => { assert(cond, label); passed++; console.log('ok -', label); };

const read = f => fs.readFileSync(__dirname + '/' + f, 'utf8');
const index = read('index.html');
const modules = read('modules-v21.js');
const auth = read('auth-supabase.js');
const cloudApp = read('sf-cloud-app.js');
const enh = read('enhancements.js');
const avisos = read('sf-avisos-ui.js');
const desafios = read('sf-desafios.js');
const patrocinadores = read('sf-patrocinadores.js');

/* ---------- estático: token do diálogo Perfil ---------- */
ok('Perfil: token/geração por abertura',
  /const requestToken=\+\+sfAthleteProfileRequest/.test(index));
ok('Perfil: resposta só pinta se token+conta+diálogo atuais',
  /requestToken===sfAthleteProfileRequest/.test(index) &&
  /uidAtOpen/.test(index) && /stillCurrent\(\)/.test(index));
ok('Perfil: fechar invalida busca em voo',
  /athleteProfileDialog[\s\S]{0,200}addEventListener\("close"[\s\S]{0,120}sfAthleteProfileRequest\+\+/.test(index));

/* ---------- estático: dono original ---------- */
const queueCalls = modules.split('\n').filter(l => l.includes('queuePending({'));
ok('módulos: toda fila secundária carrega ownerUid (' + queueCalls.length + ' chamadores)',
  queueCalls.length > 0 && queueCalls.every(c => /ownerUid/.test(c)));
ok('auth: marca rebaixamento antes de sobrescrever cache da conta',
  /sf-role-demoted:/.test(auth) && auth.indexOf('sf-role-demoted:') < auth.indexOf('cacheAccount(account);', auth.indexOf('publishAccount')));
ok('cloud-app: diário com dono capturado na origem',
  /rememberApplied\?\.\("athletes", pendingId, ownerUid\)/.test(cloudApp) &&
  /rememberApplied\?\.\("notices", pendingId, authUserId\)/.test(cloudApp));
ok('notice_reads: fila de exclusão não apaga sob sessão nova',
  /flushNoticeDeleteQueue[\s\S]{0,900}SF_AUTH_USER\?\.id\|\|''\)!==String\(uid\)/.test(enh));
ok('notice_reads: evento de outra conta é ignorado (ownerUid)',
  /ownerUid:e\?\.detail\?\.ownerUid/.test(enh) && /ownerUid \}/.test(avisos));
ok('desafios: escrita confere dono+papel capturados',
  /exigirMesmoDono\(dono\)/.test(desafios) && /created_by: uid/.test(desafios) &&
  /const uid = dono\.uid/.test(desafios));
ok('patrocinadores: escopo com papel + guardia antes de cada escrita',
  /ehAdmin\(\) \? 'admin' : 'atleta'/.test(patrocinadores) &&
  /guardia: function/.test(patrocinadores) && /podeEscrever\(\)/.test(patrocinadores));

/* ---------- simulação de reabertura (contexto novo = app reaberto) ---------- */
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {};
    this.style = {}; this._classes = new Set(); this._html = ''; this.listeners = {};
    this.hidden = false; this.value = ''; this.checked = false; this.disabled = false;
    this.classList = {
      add: (...c) => c.forEach(x => this._classes.add(x)),
      remove: (...c) => c.forEach(x => this._classes.delete(x)),
      toggle: (c, f) => { if (f === undefined) f = !this._classes.has(c); f ? this._classes.add(c) : this._classes.delete(c); return f; },
      contains: c => this._classes.has(c)
    };
  }
  set innerHTML(v) { this._html = String(v); } get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v); } get textContent() { return this._text || ''; }
  append(...els) { els.forEach(e => this.children.push(e)); }
  appendChild(e) { this.children.push(e); return e; }
  insertAdjacentHTML() {}
  querySelector() { return null; } querySelectorAll() { return []; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  closest() { return null; } focus() {} remove() {} scrollIntoView() {}
  showModal() { this.open = true; } close() { this.open = false; }
  setAttribute() {} removeAttribute() {} getBoundingClientRect() { return { left: 0, top: 0, width: 300 }; }
}

const U = '11111111-1111-4111-8111-111111111111';
const OUTRO = '22222222-2222-4222-8222-222222222222';

function abrirApp({ user, seed }) {
  const store = new Map(Object.entries(seed || {}));
  const registry = new Map();
  const main = new El('main');
  const listeners = {};
  const upserts = [];
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: { onLine: true },
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    },
    document: {
      head: new El('head'), body: new El('body'), readyState: 'complete', hidden: false,
      getElementById: id => { if (!registry.has(id)) { const el = new El(); el.id = id; registry.set(id, el); } return registry.get(id); },
      createElement: t => new El(t),
      querySelector: sel => sel === 'main' ? main : null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
    Event: class { constructor(type) { this.type = type; } },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    FormData: class { constructor() { this.m = new Map(); } get() { return null; } entries() { return this.m.entries(); } },
    toast: () => {}, sfConfirm: async () => true, scrollTo: () => {},
    SF_AUTH_USER: user,
    SF_CLOUD_READY: true,
    SF_APP_DATA: { athletes: [], trainings: [], attendance: {}, games: [] },
    SF_DATA: {
      async list() { return []; },
      async listAll() { return { rows: [], truncated: false }; },
      async upsert(table, row) { upserts.push({ table, row }); return [row]; },
      async update(table, id, changes) { return { id, ...changes }; },
      async remove() { return true; },
      async removeWhere() { return true; },
      async subscribe() { return () => {}; },
      async createSignedUrl(p) { return 'https://signed.example/' + p; },
      async removePrivate() { return true; },
      async uploadPrivate(f, folder) { return { path: folder + '/' + f.name }; }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); };
  sandbox.dispatchEvent = ev => { (listeners[ev.type] || []).forEach(fn => fn(ev)); return true; };
  vm.createContext(sandbox);
  vm.runInContext(modules, sandbox, { filename: 'modules-v21.js' });
  return { sandbox, store, upserts };
}

const opLegada = (qid, ownerUid) => ({
  op: 'upsert', table: 'sf_reminders', qid, ...(ownerUid ? { ownerUid } : {}),
  queuedAt: new Date().toISOString(),
  row: { id: '44444444-4444-4444-8444-444444444444', title: 'Legada ' + qid },
  label: 'lembrete'
});

(async () => {
  /* Reabriu já rebaixado: marcador persistido de ADM + papel atleta */
  const seedRebaixado = {
    ['sf-modules-role:' + U]: 'admin',
    ['sf-modules-pending-v1:' + U]: JSON.stringify([opLegada('p1', U)]),
    ['sf-modules-failed-v1:' + U]: JSON.stringify([opLegada('f1', U)]),
    ['sf-live-match:' + U]: JSON.stringify({ ownerUid: U, home: 10, away: 8 }),
    ['sf-draft-ids-v1:' + U]: JSON.stringify({ gallery: 'x' }),
    ['sf-modules-applied-v1:' + U]: JSON.stringify(['sf_reminders:1']),
    ['sf-core-applied-v1:' + U]: JSON.stringify(['athletes:1']),
    ['sf-cache-sf-gallery:' + U]: JSON.stringify([{ id: 'foto-adm' }]),
    ['sf-exercises-custom:' + U]: JSON.stringify([{ id: 'ex-adm' }]),
    'sf-modules-pending-v1': JSON.stringify([opLegada('legada-dono', U), opLegada('legada-sem-dono'), opLegada('legada-outro', OUTRO)]),
    'sf-live-match': JSON.stringify({ ownerUid: U, home: 1, away: 0 })
  };
  const app1 = abrirApp({ user: { id: U, role: 'student', email: 'u@sf.example' }, seed: seedRebaixado });
  app1.sandbox.dispatchEvent(new app1.sandbox.CustomEvent('sf:authenticated'));
  await sleep(30);
  const s1 = app1.store;
  ok('rebaixado reabrindo: fila/falhas/placar/rascunhos/diários limpos',
    !s1.has('sf-modules-pending-v1:' + U) && !s1.has('sf-modules-failed-v1:' + U) &&
    !s1.has('sf-live-match:' + U) && !s1.has('sf-draft-ids-v1:' + U) &&
    !s1.has('sf-modules-applied-v1:' + U) && !s1.has('sf-core-applied-v1:' + U));
  ok('rebaixado reabrindo: cache da era ADM limpo',
    !s1.has('sf-cache-sf-gallery:' + U) && !s1.has('sf-exercises-custom:' + U));
  const legada1 = JSON.parse(s1.get('sf-modules-pending-v1') || '[]');
  ok('rebaixado: op legada do dono descartada; sem dono e de outro preservadas sem sincronizar',
    legada1.map(o => o.qid).join(',') === 'legada-sem-dono,legada-outro' && !s1.has('sf-live-match'));
  ok('rebaixado: marcador atualizado p/ o papel atual',
    s1.get('sf-modules-role:' + U) === 'student');
  ok('rebaixado: nada da fila de ADM sincronizou como atleta', app1.upserts.length === 0);

  /* Marca do auth (fechou ADM, servidor rebaixou) sem marcador de módulos */
  const app2 = abrirApp({
    user: { id: U, role: 'student', email: 'u@sf.example' },
    seed: {
      ['sf-role-demoted:' + U]: '1',
      ['sf-modules-pending-v1:' + U]: JSON.stringify([opLegada('p2', U)]),
      ['sf-cache-sf-gallery:' + U]: JSON.stringify([{ id: 'foto-adm' }])
    }
  });
  app2.sandbox.dispatchEvent(new app2.sandbox.CustomEvent('sf:authenticated'));
  await sleep(30);
  ok('marca do auth: fila e cache de ADM limpos ao reabrir rebaixado',
    !app2.store.has('sf-modules-pending-v1:' + U) &&
    !app2.store.has('sf-cache-sf-gallery:' + U) &&
    !app2.store.has('sf-role-demoted:' + U));

  /* Atleta legítimo: cache de leitura preservado, artefato de ADM não */
  const app3 = abrirApp({
    user: { id: U, role: 'student', email: 'u@sf.example' },
    seed: {
      ['sf-modules-role:' + U]: 'student',
      ['sf-modules-pending-v1:' + U]: JSON.stringify([opLegada('p3', U)]),
      ['sf-cache-sf-gallery:' + U]: JSON.stringify([{ id: 'foto-atleta' }])
    }
  });
  app3.sandbox.dispatchEvent(new app3.sandbox.CustomEvent('sf:authenticated'));
  await sleep(30);
  ok('atleta legítimo: cache preservado, fila de ADM limpa',
    app3.store.has('sf-cache-sf-gallery:' + U) &&
    !app3.store.has('sf-modules-pending-v1:' + U));

  /* ADM reabrindo: op legada SEM dono não é adotada pela conta logada */
  const app4 = abrirApp({
    user: { id: U, role: 'admin', email: 'u@sf.example' },
    seed: { 'sf-modules-pending-v1': JSON.stringify([opLegada('sem-dono'), opLegada('do-dono', U)]) }
  });
  await app4.sandbox.SF_MODULES_CLOUD.reload();
  await sleep(30);
  const legada4 = JSON.parse(app4.store.get('sf-modules-pending-v1') || '[]');
  ok('legada sem dono não é adotada nem sincronizada p/ a conta logada',
    legada4.map(o => o.qid).join(',') === 'sem-dono' &&
    !app4.upserts.some(u => u.row && u.row.title === 'Legada sem-dono'));
  ok('legada do dono ADM migra e sincroniza como dele',
    app4.upserts.some(u => u.row && u.row.title === 'Legada do-dono'));

  console.log('\n' + passed + ' verificações passaram.');
})().catch(e => { console.error(e); process.exit(1); });

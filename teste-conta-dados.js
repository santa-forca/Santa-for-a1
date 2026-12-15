'use strict';
/* Harness agente 4: troca de conta, fila offline e perfil.
 * Roda com: node teste-conta-dados.js */
const fs = require('fs');
const assert = require('assert');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0;
const ok = (label, cond) => { assert(cond, label); passed++; console.log('ok -', label); };

/* ---------- estático: estado/backup/demo ---------- */
const index = fs.readFileSync(__dirname + '/index.html', 'utf8');
const enh = fs.readFileSync(__dirname + '/enhancements.js', 'utf8');
const avisos = fs.readFileSync(__dirname + '/sf-avisos-ui.js', 'utf8');
ok('estado inicial vazio (sem chave global de conta anterior)',
  /const state = \{athletes:\[\]/.test(index) && !/const state = loadState\(\)/.test(index));
ok('cache local escopado por UID', /sfStateKey\(\)/.test(index) && /DB_KEY\+":"/.test(index));
ok('backup schema 2 com dono e fila/sininho (sem chat)',
  /schemaVersion:2/.test(index) && /ownerUid:uid/.test(index) &&
  /sf-modules-pending-v1/.test(index) && !/sf-chat-drafts/.test(index) &&
  /sf-avisos-ui:v1/.test(index) && /"sf-profile"/.test(index));
ok('backup não exporta URL assinada', /photoUrl/.test(index) && /sfBackupSanitize/.test(index));
ok('restaurar limpa tela e recarrega da nuvem',
  /SF_CLOUD_READY=false;sfClearAccountState/.test(index));
ok('perfil marca pendingSync antes de enviar e tenta de novo online',
  /pendingSync:true/.test(enh) && /addEventListener\('online',\(\)=>syncProfileFromCloud\(true\)\)/.test(enh));
ok('demo não grava visto do sininho', /SF_AUTH_USER\?\.demo\) return; \/\/ demonstração não grava visto/.test(avisos));

/* ---------- DOM/localStorage fakes ---------- */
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
const registry = new Map();
const main = new El('main');
const docListeners = {};
global.document = {
  head: new El('head'), body: new El('body'), readyState: 'complete', hidden: false,
  getElementById: id => { if (!registry.has(id)) { const el = new El(); el.id = id; registry.set(id, el); } return registry.get(id); },
  createElement: t => new El(t),
  querySelector: sel => sel === 'main' ? main : null,
  querySelectorAll: () => [],
  addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
};
const store = new Map();
global.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k)
};
let online = true;
Object.defineProperty(global, 'navigator', { value: { get onLine() { return online; } }, configurable: true });
global.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
global.FormData = class { constructor(f) { this.m = f._data; } get(k) { return this.m.get(k); } getAll(k) { return [this.m.get(k)].filter(x => x !== undefined); } entries() { return this.m.entries(); } };
const winListeners = {};
global.window = global;
global.addEventListener = (t, fn, cap) => { (winListeners[t] = winListeners[t] || []).push({ fn, cap: !!cap }); };
global.dispatchEvent = ev => { (winListeners[ev.type] || []).forEach(l => l.fn(ev)); return true; };
global.scrollTo = () => {};
const toasts = [];
global.toast = m => toasts.push(String(m));
global.sfConfirm = async () => true;

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const R1 = '33333333-3333-4333-8333-333333333333';

/* SF_DATA controlável: list/upsert podem demorar e trocar a conta no meio */
let listDelay = 0, upsertHook = null;
const tables = {
  player_game_stats: [], physical_assessments: [], training_plans: [], competitions: [],
  sf_reminders: [{ id: R1, title: 'Lembrete U1', kind: 'Outro', remind_at: new Date().toISOString(), body: '', related: '', athlete_id: null, created_by: U1, created_at: new Date().toISOString() }],
  team_media: [], team_documents: [], exercise_library: [], games: [], game_score_events: []
};
global.SF_DATA = {
  async list(table, opts = {}) {
    if (listDelay) await sleep(listDelay);
    let rows = (tables[table] || []).slice();
    for (const [k, v] of Object.entries(opts.filters || {})) rows = rows.filter(r => r[k] === v);
    if (opts.limit != null) rows = rows.slice(0, opts.limit);
    return rows.map(r => ({ ...r }));
  },
  async listAll(table, opts = {}) { return { rows: await this.list(table, opts), truncated: false }; },
  async upsert(table, row) {
    if (upsertHook) await upsertHook(table, row);
    const i = tables[table].findIndex(r => r.id === row.id);
    if (i >= 0) tables[table][i] = { ...row }; else tables[table].push({ ...row });
    return [row];
  },
  async update(table, id, changes) { const r = tables[table].find(x => x.id === id); Object.assign(r, changes); return { ...r }; },
  async remove(table, id) { tables[table] = tables[table].filter(r => r.id !== id); return true; },
  async removeWhere() { return true; },
  async subscribe() { return () => {}; },
  async createSignedUrl(p) { return 'https://signed.example/' + p; },
  async removePrivate() { return true; },
  async uploadPrivate(f, folder) { return { path: folder + '/' + f.name, fileName: f.name, mimeType: f.type, fileSize: f.size }; },
};
global.SF_AUTH_USER = { id: U1, role: 'admin', email: 'u1@sf.example' };
global.SF_CLOUD_READY = true;
global.SF_APP_DATA = { athletes: [], trainings: [], attendance: {}, games: [] };

eval(fs.readFileSync(__dirname + '/modules-v21.js', 'utf8'));

(async () => {
  await sleep(30);
  await window.SF_MODULES_CLOUD.reload();
  ok('carga inicial U1', window.SF_MODULES_CLOUD.reminders().some(r => r.title === 'Lembrete U1'));

  /* GRAVE2: carga em voo da U1 não vaza para U2 */
  listDelay = 60;
  const loadU1 = window.SF_MODULES_CLOUD.reload();
  await sleep(10);
  global.SF_AUTH_USER = { id: U2, role: 'admin', email: 'u2@sf.example' };
  tables.sf_reminders = [{ id: R1, title: 'Lembrete U2', kind: 'Outro', remind_at: new Date().toISOString(), body: '', related: '', athlete_id: null, created_by: U2, created_at: new Date().toISOString() }];
  const loadU2 = window.SF_MODULES_CLOUD.reload();
  await Promise.all([loadU1, loadU2]);
  listDelay = 0;
  ok('carga em voo não vaza para conta nova',
    window.SF_MODULES_CLOUD.reminders().every(r => r.title !== 'Lembrete U1'));
  const cacheU2 = store.get('sf-cache-sf-reminders:' + U2) || '';
  ok('cache da conta nova sem dado da anterior', !cacheU2.includes('Lembrete U1'));

  /* GRAVE3: flush troca de conta no meio não toca filas da nova */
  global.SF_AUTH_USER = { id: U1, role: 'admin', email: 'u1@sf.example' };
  const op = { op: 'upsert', table: 'sf_reminders', qid: 'q1', ownerUid: U1, queuedAt: new Date().toISOString(),
    row: { id: '44444444-4444-4444-8444-444444444444', title: 'Fila U1', kind: 'Outro', remind_at: new Date().toISOString(), body: '', related: '', athlete_id: null, created_by: U1 },
    label: 'lembrete' };
  store.set('sf-modules-pending-v1:' + U1, JSON.stringify([op]));
  store.set('sf-modules-pending-v1:' + U2, JSON.stringify([{ ...op, qid: 'q2', ownerUid: U2 }]));
  store.set('sf-modules-failed-v1:' + U2, JSON.stringify([]));
  upsertHook = async () => { global.SF_AUTH_USER = { id: U2, role: 'admin', email: 'u2@sf.example' }; await sleep(5); };
  await window.SF_MODULES_CLOUD.flush();
  upsertHook = null;
  ok('flush abortado mantém op na fila da dona',
    JSON.parse(store.get('sf-modules-pending-v1:' + U1)).length === 1);
  ok('flush não tocou fila/falhas da conta nova',
    JSON.parse(store.get('sf-modules-pending-v1:' + U2)).length === 1 &&
    JSON.parse(store.get('sf-modules-failed-v1:' + U2)).length === 0);

  /* Perfil offline -> pendingSync -> retry online confirma */
  global.SF_AUTH_USER = { id: U1, role: 'student', email: 'u1@sf.example' };
  let profileUpdateFails = true;
  const profileRow = { nickname: 'antigo', full_name: 'Nome Antigo', display_name: '', jersey_number: 7, position: 'Ala', bio: '', photo_data: 'data:image/jpeg;base64,VELHA', updated_at: '2026-12-01T00:00:00Z' };
  const fakeClient = {
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: { ...profileRow }, error: null }; },
        update(row) {
          this._row = row;
          return { eq: () => ({ select: async () => {
            if (profileUpdateFails) return { data: null, error: { message: 'Failed to fetch' } };
            Object.assign(profileRow, row, { updated_at: '2026-12-15T00:00:00Z' });
            return { data: [{ user_id: U1, updated_at: profileRow.updated_at }], error: null };
          } }) };
        }
      };
    }
  };
  global.SF_AUTH = { getClient: async () => fakeClient };
  eval(fs.readFileSync(__dirname + '/enhancements.js', 'utf8'));
  await sleep(20);
  const el = id => registry.get(id) || document.getElementById(id);
  el('profileNickname').value = 'novo'; el('profileFullName').value = 'Nome Novo';
  el('profileNumber').value = '10'; el('profilePosition').value = 'Armador'; el('profileBio').value = 'bio';
  const saveBtn = el('saveProfile');
  for (const fn of saveBtn.listeners.click || []) await fn();
  let local = JSON.parse(store.get('sf-profile:' + U1));
  ok('edição offline fica pendingSync neste aparelho', local.pendingSync === true && local.nickname === 'novo');
  profileUpdateFails = false;
  await window.sfEnhancements.syncProfileFromCloud(true);
  local = JSON.parse(store.get('sf-profile:' + U1));
  ok('retry confirma e limpa pendingSync', local.pendingSync === false && profileRow.nickname === 'novo');

  /* Troca de conta durante salvamento não grava na conta nova */
  profileUpdateFails = false;
  global.SF_AUTH = { getClient: async () => { global.SF_AUTH_USER = { id: U2, role: 'student', email: 'u2@sf.example' }; return fakeClient; } };
  el('profileNickname').value = 'invasor';
  for (const fn of saveBtn.listeners.click || []) await fn();
  ok('salvamento com troca de conta não grava na nova',
    !store.has('sf-profile:' + U2) && profileRow.nickname === 'novo');

  console.log(`\n${passed} verificações passaram.`);
})().catch(e => { console.error('FALHOU:', e); process.exit(1); });

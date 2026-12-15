'use strict';
/* Frente 1: baseline do sininho sem apagar não lido real, janela
 * futura de 30 dias e toast/seletor em America/Fortaleza.
 * Roda com: node teste-sininho-frente1.js
 * (vale também com TZ=Asia/Tokyo: fuso do aparelho não pode mandar) */
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
let passed = 0;
const ok = (label, cond) => { assert(cond, label); passed++; console.log('ok -', label); };
const tick = () => new Promise(r => setTimeout(r, 10));

/* ---------- estático: toast e seletor em America/Fortaleza ---------- */
const avisos = fs.readFileSync(__dirname + '/sf-avisos-ui.js', 'utf8');
const controls = fs.readFileSync(__dirname + '/sf-controls.js', 'utf8');
const cloud = fs.readFileSync(__dirname + '/sf-cloud-app.js', 'utf8');
ok('toast: hoje calculado em America/Fortaleza',
  avisos.includes('const SF_TZ = "America/Fortaleza"') && avisos.includes('timeZone: SF_TZ'));
ok('toast: data do treino formatada com timeZone do projeto',
  /toLocaleDateString\("pt-BR", \{ weekday: "short", day: "2-digit", month: "short", timeZone: SF_TZ \}\)/.test(avisos));
ok('toast de jogo novo sem data ISO crua',
  cloud.includes('formatTrainingWhen(inserted)') && !cloud.includes('` · ${inserted.date}`'));
ok('seletor: hoje/agora via fortalezaNow (sem new Date local)',
  controls.includes("timeZone: 'America/Fortaleza'") &&
  !/var now = new Date\(\)/.test(controls) && !/var n = new Date\(\)/.test(controls));
ok('janela do sininho coerente nos dois contadores (30 dias)',
  avisos.includes('BELL_EVENT_WINDOW_DAYS = 30') &&
  fs.readFileSync(__dirname + '/enhancements.js', 'utf8').includes('BELL_EVENT_WINDOW_DAYS=30'));

/* ---------- fortalezaNow do seletor (fuso do aparelho não manda) ---------- */
{
  const sandbox = { module: { exports: {} }, console };
  try { vm.runInNewContext(controls, sandbox); } catch { /* sfPrompt exige window; helpers já exportados */ }
  const h = sandbox.module.exports;
  // 2026-12-16T02:30Z = 15/12 23:30 em Fortaleza (UTC-3), 16/12 em Tóquio.
  const p = h.fortalezaNow(Date.parse('2026-12-16T02:30:00Z'));
  ok('fortalezaNow: 02:30Z vira 15/12 23:30 (month 0-11)',
    p.year === 2026 && p.month === 11 && p.day === 15 && p.hour === 23 && p.minute === 30);
}

/* ---------- harness da central de avisos (enhancements.js) ---------- */
class El {
  constructor() {
    this.children = []; this.dataset = {}; this.style = {}; this.listeners = {};
    this.hidden = false; this.value = ''; this.disabled = false; this._classes = new Set();
    this.classList = {
      add: (...c) => c.forEach(x => this._classes.add(x)),
      remove: (...c) => c.forEach(x => this._classes.delete(x)),
      toggle: (c, f) => { f ? this._classes.add(c) : this._classes.delete(c); },
      contains: c => this._classes.has(c)
    };
  }
  set innerHTML(v) { this._html = String(v); } get innerHTML() { return this._html || ''; }
  set textContent(v) { this._text = String(v); } get textContent() { return this._text || ''; }
  append(...els) { this.children.push(...els); }
  appendChild(e) { this.children.push(e); return e; }
  querySelector() { return null; } querySelectorAll() { return []; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  setAttribute() {} removeAttribute() {} focus() {} scrollIntoView() {}
  showModal() { this.open = true; } close() { this.open = false; }
}
const NOW = Date.parse('2026-12-15T15:00:00Z'); // 15/12 12:00 em Fortaleza
const U = '11111111-1111-4111-8111-111111111111';
const N_OLD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const N_NEW = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const N_NODATE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function makeEnv({ reads = [], readsError = null, createdAt = null, createdError = false }) {
  const registry = new Map();
  const store = new Map();
  const timers = [];
  const upserts = [];
  const listeners = {};
  const client = {
    auth: {
      getUser: async () => createdError
        ? { data: null, error: { message: 'sem rede' } }
        : { data: { user: { id: U, created_at: createdAt } }, error: null }
    },
    from() {
      const q = {
        select: () => q, eq: () => q, order: () => q, delete: () => q,
        range: async () => readsError
          ? { data: null, error: { message: 'Failed to fetch' } }
          : { data: reads.map(id => ({ notice_id: id })), error: null },
        in: async () => ({ error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        upsert: async (rows) => { upserts.push(...rows.map(r => r.notice_id)); return { error: null }; }
      };
      return q;
    }
  };
  const sandbox = {
    console, CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts?.detail; } },
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    },
    document: {
      head: new El(), body: new El(), readyState: 'complete', hidden: false,
      getElementById: id => { if (!registry.has(id)) registry.set(id, new El()); return registry.get(id); },
      createElement: () => new El(),
      querySelector: sel => sel === 'main' ? new El() : null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    setTimeout: (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; },
    clearTimeout: t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    setInterval: () => ({ unref() {} }), clearInterval: () => {},
    requestAnimationFrame: fn => fn(),
    toast: () => {},
    SF_AUTH_USER: { id: U, role: 'student', email: 'a@sf.example' },
    SF_AUTH: { getClient: async () => client },
    SF_MODULE_STATUS: { notices: { status: 'ready' }, trainings: { status: 'ready' }, games: { status: 'ready' } },
    SF_SERVER_NOW_MS: () => NOW,
    SF_REMINDERS: []
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); };
  sandbox.dispatchEvent = ev => { (listeners[ev.type] || []).forEach(fn => fn(ev)); return true; };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(__dirname + '/enhancements.js', 'utf8'), sandbox);
  return { sandbox, store, timers, upserts,
    fire: type => (listeners[type] || []).forEach(fn => fn({ type })) };
}
const notices = [
  { id: N_OLD, title: 'Antigo', body: 'x', date: '01/12/2026', publishedAt: '2026-12-01T12:00:00Z' },
  { id: N_NEW, title: 'Novo', body: 'y', date: '12/12/2026', publishedAt: '2026-12-12T12:00:00Z' },
  { id: N_NODATE, title: 'Sem data', body: 'z', date: '', publishedAt: '' }
];

(async () => {
  /* Conta nova (criada 10/12): só o comunicado anterior à conta é baseline. */
  {
    const env = makeEnv({ createdAt: '2026-12-10T12:00:00Z' });
    env.sandbox.sfEnhancements.setCloudData({ notices, trainings: [], games: [] });
    env.fire('sf:authenticated');
    await tick(); await tick();
    ok('conta nova: baseline marca só o comunicado pré-conta',
      env.upserts.length === 1 && env.upserts[0] === N_OLD);
    ok('conta nova: pós-conta e sem-data continuam não lidos',
      env.sandbox.SF_NOTICES_UNREAD() === 2);
  }

  /* Conta antiga, notice_reads vazio (nunca leu / aparelho novo): nada some. */
  {
    const env = makeEnv({ createdAt: '2026-01-01T12:00:00Z' });
    env.sandbox.sfEnhancements.setCloudData({ notices, trainings: [], games: [] });
    env.fire('sf:authenticated');
    await tick(); await tick();
    ok('conta antiga sem lidas: nenhum comunicado marcado em massa',
      env.upserts.length === 0);
    ok('conta antiga sem lidas: não lidos reais contam no sininho',
      env.sandbox.SF_NOTICES_UNREAD() === 3);
  }

  /* Falha de rede: não marca, não finge READY, retry limitado e depois
   * libera a contagem sem apagar não lido. */
  {
    const env = makeEnv({ readsError: true, createdError: true });
    env.sandbox.sfEnhancements.setCloudData({ notices, trainings: [], games: [] });
    env.fire('sf:authenticated');
    await tick(); await tick();
    ok('falha de leitura: nada marcado como lido', env.upserts.length === 0);
    ok('falha de leitura: SF_NOTICE_READS_READY não finge prontidão',
      env.sandbox.SF_NOTICE_READS_READY === false);
    ok('falha de leitura: contagem aguardando confirmação (não chuta)',
      env.sandbox.SF_NOTICES_UNREAD() === 0);
    let retries = 0;
    for (let i = 0; i < 10; i++) {
      const t = env.timers.find(x => [5000, 15000, 45000, 120000].includes(x.ms));
      if (!t) break;
      env.timers.splice(env.timers.indexOf(t), 1);
      retries++; t.fn(); await tick(); await tick();
    }
    ok('retry honesto com teto (4 tentativas, sem loop)', retries === 4);
    ok('esgotado o retry: contagem liberada sem apagar não lido',
      env.sandbox.SF_NOTICES_UNREAD() === 3 && env.upserts.length === 0);
  }

  /* Janela futura: hoje e +30 contam; ontem e +31 ficam fora do sininho. */
  {
    const env = makeEnv({ createdAt: '2026-01-01T12:00:00Z' });
    env.sandbox.sfEnhancements.setCloudData({
      notices: [],
      trainings: [
        { id: 't-ontem', name: 'Ontem', date: '2026-12-14', time: '19:00', place: 'Quadra' },
        { id: 't-hoje', name: 'Hoje', date: '2026-12-15', time: '19:00', place: 'Quadra' },
        { id: 't-30', name: 'Em 30 dias', date: '2027-01-14', time: '19:00', place: 'Quadra' },
        { id: 't-31', name: 'Em 31 dias', date: '2027-01-15', time: '19:00', place: 'Quadra' }
      ],
      games: [
        { id: 'g-30', opponent: 'A', date: '2027-01-14', time: '20:00', place: 'Quadra' },
        { id: 'g-31', opponent: 'B', date: '2027-01-15', time: '20:00', place: 'Quadra' }
      ]
    });
    env.fire('sf:authenticated');
    await tick(); await tick();
    ok('sininho futuro: hoje + treino/jogo em 30 dias contam, +31 não',
      env.sandbox.SF_EVENTS_UNREAD() === 3);
  }

  console.log(`\n${passed} verificações passaram.`);
})().catch(e => { console.error('FALHOU:', e); process.exit(1); });

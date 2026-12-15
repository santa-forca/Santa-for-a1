'use strict';
/* Frente 5: corrida de perfil A/B (token de requisição), backup reduzido
 * com aviso, erros Supabase em pt-BR, Apelido e datas ISO legíveis.
 * Roda com: node teste-frente5.js */
const fs = require('fs');
const assert = require('assert');
const vm = require('vm');
let n = 0;
const ok = (nome, cond) => { assert(cond, nome); n++; console.log('ok -', nome); };
const index = fs.readFileSync(__dirname + '/index.html', 'utf8');
const auth = fs.readFileSync(__dirname + '/auth-supabase.js', 'utf8');
const enh = fs.readFileSync(__dirname + '/enhancements.js', 'utf8');

/* ---------- estático ---------- */
ok('sem "Nickname" visível (Apelido)', !/Nickname não definido|Informe um nickname/.test(enh) &&
  enh.includes("'Apelido não definido'") && enh.includes("toast('Informe um apelido.')"));
ok('perfil leitura vs lápis preservado (loadProfile fecha editor; botão abre)',
  enh.includes("if($('profileEditor'))$('profileEditor').hidden=true;") &&
  enh.includes("$('profileEditor').hidden=false;$('profileEditor').scrollIntoView"));
ok('backup sem copiaReferenciaNuvem com dados pessoais',
  !index.includes('copiaReferenciaNuvem') && index.includes('resumoReferenciaNuvem') &&
  index.includes('sfBackupReduceLocalData(localData)'));
ok('backup avisa antes de baixar e revalida a conta',
  index.includes('Exportar cópia — atenção aos dados') &&
  index.includes('A conta mudou durante a confirmação; nada foi exportado.'));
ok('erro cru do Supabase não vai para a tela de cadastro/login',
  !auth.includes('throw new Error(error.message') && auth.includes('translateAuthError(error'));
ok('datas ISO formatadas nos cartões/listas',
  enh.includes('esc(fmtDataBR(g.date))') && enh.includes('esc(fmtDataBR(n.date)') &&
  index.includes('esc(formatDateBR(t.date))') && index.includes('esc(formatDateBR(r.training?.date)'));

/* ---------- tradutor de erros (extraído do arquivo real) ---------- */
const tradutorSrc = auth.slice(auth.indexOf('function translateAuthError'),
  auth.indexOf('let clientPromise'));
const translateAuthError = vm.runInNewContext(tradutorSrc + ';translateAuthError', { console });
const casos = [
  [{ code: 'invalid_credentials', message: 'Invalid login credentials' }, /E-mail ou senha inválidos/],
  [{ message: 'Email not confirmed' }, /ainda não foi confirmado/],
  [{ message: 'User already registered' }, /Já existe uma conta com este e-mail/],
  [{ code: 'weak_password', message: 'Password should be at least 6 characters' }, /senha é fraca/],
  [{ message: 'Email rate limit exceeded' }, /limitados temporariamente/],
  [{ message: 'For security purposes, you can only request this after 51 seconds' }, /limitados temporariamente/],
  [{ message: 'Unable to validate email address: invalid format' }, /e-mail informado parece inválido/],
  [{ message: 'Failed to fetch' }, /Sem conexão com o servidor/],
  [{ code: 'signup_disabled', message: 'Signups not allowed for this instance' }, /cadastro de novas contas está temporariamente desativado/],
  [{ message: 'Some totally unknown server error' }, /Não foi possível criar a conta agora/]
];
for (const [erro, esperado] of casos) {
  const msg = translateAuthError(erro, 'Não foi possível criar a conta agora. Confira os dados, verifique a conexão e tente de novo.');
  ok('traduz: ' + (erro.code || erro.message), esperado.test(msg) && !/Invalid|already|fetch|rate limit/i.test(msg));
}

/* ---------- datas legíveis (helpers reais) ---------- */
const fmtDataBR = vm.runInNewContext(
  enh.slice(enh.indexOf('const fmtDataBR='), enh.indexOf('const withTimeout=')) + ';fmtDataBR', {});
ok('fmtDataBR ISO -> dd/mm/aaaa', fmtDataBR('2026-12-15') === '15/12/2026');
ok('fmtDataBR mantém já legível', fmtDataBR('15/12/2026') === '15/12/2026');
ok('fmtDataBR vazio', fmtDataBR('') === '' && fmtDataBR(null) === '');
ok('fmtDataBR datetime ISO sem T cru', /^\d{2}\/\d{2}\/\d{4}$/.test(fmtDataBR('2026-12-15T12:00:00')));
const formatDateBR = vm.runInNewContext(
  index.slice(index.indexOf('function formatDateBR'), index.indexOf('function dateParts')) + ';formatDateBR', {});
ok('formatDateBR ISO -> dd/mm/aaaa', formatDateBR('2026-01-05') === '05/01/2026');

/* ---------- redução do backup (funções reais) ---------- */
const backupSrc = index.slice(index.indexOf('const BACKUP_SENSITIVE_KEYS'),
  index.indexOf('$("exportData").onclick'));
const sfBackupReduceLocalData = vm.runInNewContext(
  backupSrc + ';sfBackupReduceLocalData', {});
const reduzido = sfBackupReduceLocalData({
  'sf-profile': JSON.stringify({ nickname: 'ADM', photo: 'data:image/jpeg;base64,XXXX', contact: '839999', pendingSync: false }),
  'sf-notif-prints': JSON.stringify({ a: 'Título|corpo do aviso|2026-12-15' }),
  'sf-modules-pending-v1': '[{"op":"athlete","contact":"839999"}]',
  'sf-prefs': '{"tema":"vermelho"}'
});
ok('backup: foto confirmada e contato fora do perfil exportado',
  !reduzido['sf-profile'].includes('base64') && !reduzido['sf-profile'].includes('839999'));
ok('backup: impressões do sininho (corpo dos avisos) fora', !('sf-notif-prints' in reduzido));
ok('backup: fila offline sanitizada, estrutura restaurável fica',
  !reduzido['sf-modules-pending-v1'].includes('839999') &&
  reduzido['sf-modules-pending-v1'].includes('"op":"athlete"') &&
  reduzido['sf-prefs'].includes('vermelho'));
const pendente = sfBackupReduceLocalData({
  'sf-profile': JSON.stringify({ nickname: 'ADM', photo: 'data:image/jpeg;base64,YYYY', photoPending: true })
});
ok('backup: foto pendente fica (senão a restauração a perderia)',
  pendente['sf-profile'].includes('base64,YYYY'));

/* ---------- corrida de perfil A/B com o enhancements.js real ---------- */
class El {
  constructor() {
    this.children = []; this.dataset = {}; this.style = {}; this.hidden = false;
    this.value = ''; this.textContent = ''; this._html = ''; this.listeners = {};
    const classes = new Set();
    this.classList = { add: c => classes.add(c), remove: c => classes.delete(c),
      toggle: (c, f) => f ? classes.add(c) : classes.delete(c), contains: c => classes.has(c) };
  }
  set innerHTML(v) { this._html = v; } get innerHTML() { return this._html; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  querySelectorAll() { return []; } querySelector() { return new El(); }
  append() {} appendChild() {} removeAttribute() {} setAttribute() {}
  scrollIntoView() {} focus() {} click() {} reset() {} close() {}
}
const els = new Map();
const listeners = {};
const storage = new Map();
const deferreds = new Map(); // userId -> [{resolve}]
const fetchCount = new Map();
const client = { from: () => ({ select: () => ({ eq: (_c, uid) => ({
  maybeSingle: () => new Promise(resolve => {
    fetchCount.set(uid, (fetchCount.get(uid) || 0) + 1);
    (deferreds.get(uid) || deferreds.set(uid, []).get(uid)).push(resolve);
  })
}) }) }) };
const sandbox = {
  console, setTimeout, clearTimeout, setInterval: () => ({ unref() {} }),
  toast: () => {}, showPage: () => {}, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
  Event: class { constructor(t) { this.type = t; } },
  localStorage: {
    getItem: k => storage.has(k) ? storage.get(k) : null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k)
  },
  document: {
    getElementById: id => els.get(id) || els.set(id, new El()).get(id),
    querySelector: () => new El(), querySelectorAll: () => [],
    createElement: () => new El(), head: new El(), body: new El(),
    addEventListener: () => {}, hidden: false
  }
};
sandbox.window = sandbox;
sandbox.window.addEventListener = (t, f) => { (listeners[t] ||= []).push(f); };
sandbox.window.dispatchEvent = e => { (listeners[e.type] || []).forEach(f => f(e)); return true; };
sandbox.window.SF_AUTH = { getClient: async () => client };
vm.createContext(sandbox);
vm.runInContext(enh, sandbox, { filename: 'enhancements.js' });
const row = nome => ({ data: { nickname: nome, full_name: nome, display_name: nome,
  jersey_number: 10, position: 'Armador', bio: '', photo_data: '',
  updated_at: '2026-12-15T00:00:00Z' }, error: null });
const tick = () => new Promise(r => setTimeout(r, 0));

(async () => {
  const sync = sandbox.window.sfEnhancements.syncProfileFromCloud;
  // A começa a sincronizar (leitura em voo), troca para B antes de voltar.
  sandbox.window.SF_AUTH_USER = { id: 'A', role: 'student', displayName: 'Conta A' };
  const syncA = sync(true); await tick(); await tick();
  sandbox.window.SF_AUTH_USER = { id: 'B', role: 'student', displayName: 'Conta B' };
  const syncB = sync(true); await tick(); await tick();
  ok('corrida: leitura de B começou mesmo com A em voo', fetchCount.get('B') === 1);
  // A responde atrasada: não pode escrever nem apagar a promessa de B.
  deferreds.get('A').shift()(row('Perfil A')); await syncA; await tick();
  ok('corrida: resposta atrasada de A não grava cache nem tela de B',
    !storage.has('sf-profile:A') &&
    els.get('profileDisplayName').textContent !== 'Perfil A');
  const syncB2 = sync(true); await tick();
  ok('corrida: finally de A não apaga a promessa de B (sem 2ª leitura)',
    fetchCount.get('B') === 1 && syncB2 === syncB);
  deferreds.get('B').shift()(row('Perfil B')); await syncB; await tick();
  ok('corrida: perfil de B aplicado na tela e no cache de B',
    els.get('profileDisplayName').textContent === 'Perfil B' &&
    JSON.parse(storage.get('sf-profile:B')).nickname === 'Perfil B');
  // Sair invalida requisição em voo.
  sandbox.window.SF_AUTH_USER = { id: 'C', role: 'student', displayName: 'Conta C' };
  const syncC = sync(true); await tick(); await tick();
  sandbox.window.dispatchEvent(new sandbox.Event('sf:signed-out'));
  deferreds.get('C').shift()(row('Perfil C')); await syncC; await tick();
  ok('corrida: sair invalida a leitura em voo (nada aplicado)',
    !storage.has('sf-profile:C') &&
    els.get('profileDisplayName').textContent === 'Perfil B');
  console.log(`\n${n} verificações passaram.`);
  process.exit(0); // timers do withTimeout do app segurariam o node
})().catch(err => { console.error(err); process.exit(1); });

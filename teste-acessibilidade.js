'use strict';
/* Santa Força — testes de acessibilidade (Configurações > Aparência).
 * Extrai do index.html o script inicial (antes da pintura) e o bloco de
 * preferências (setPref/savePrefs/applyPrefs/applyPrefClasses) e roda num
 * DOM/localStorage falsos: ligar/desligar cada opção aplica a classe no
 * corpo e no html, sincroniza aria-checked, persiste em sf-prefs (por
 * conta quando há conta) e a demonstração não grava nada.
 * Rode com: node teste-acessibilidade.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
let passed = 0;
function ok(label, condition) { assert.ok(condition, label); passed++; console.log('ok -', label); }

/* ---------- extração do código real ---------- */
const early = html.match(/<script id="sf-acessibilidade-inicial">([\s\S]*?)<\/script>/)[1];
const prefsStart = html.indexOf('function setPref(');
const prefsEnd = html.indexOf('\napplyPrefs();\nlet notificationPrefs', prefsStart);
const prefsCode = html.slice(prefsStart, prefsEnd);

/* ---------- fakes ---------- */
function classList() {
  const set = new Set();
  return { toggle: (c, f) => { f ? set.add(c) : set.delete(c); return !!f; },
           contains: c => set.has(c), remove: (...c) => c.forEach(x => set.delete(x)),
           add: (...c) => c.forEach(x => set.add(x)) };
}
function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return { getItem: k => (map.has(k) ? map.get(k) : null),
           setItem: (k, v) => map.set(String(k), String(v)),
           removeItem: k => map.delete(k),
           key: i => [...map.keys()][i] ?? null,
           get length() { return map.size; }, _map: map };
}
const TOGGLES = ['reduceMotion','compactMode','highContrast','readingMode','keyboardFocus',
  'largeTouchTargets','highlightLinks','readableFont','boldText','reduceTransparency'];
const CLASS_OF = { reduceMotion:'reduce-motion', compactMode:'compact-mode', highContrast:'high-contrast',
  readingMode:'reading-mode', keyboardFocus:'keyboard-focus', largeTouchTargets:'large-touch-targets',
  highlightLinks:'highlight-links', readableFont:'readable-font', boldText:'bold-text',
  reduceTransparency:'reduce-transparency' };

function makeWorld({ seed = {}, media = {}, user = null } = {}) {
  const storage = makeStorage(seed);
  const els = {};
  for (const id of [...TOGGLES, 'fontScale', 'prefsSyncStatus']) {
    els[id] = { id, checked: false, value: '1', textContent: '', onchange: null,
      _attrs: { role: id === 'fontScale' ? null : 'switch' },
      getAttribute(k) { return this._attrs[k] ?? null; },
      setAttribute(k, v) { this._attrs[k] = v; } };
  }
  const vars = {};
  const document = {
    body: { classList: classList() },
    documentElement: { classList: classList(),
      style: { setProperty: (k, v) => { vars[k] = v; } } },
  };
  const sandbox = {
    console, setTimeout, clearTimeout, JSON, Object, Array, String, Number, parseFloat,
    localStorage: storage, document, vars, els,
    $: id => els[id] || null,
    toast: () => {},
    matchMedia: q => ({ matches: !!media[q], addEventListener: () => {} }),
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.window.matchMedia = sandbox.matchMedia;
  sandbox.window.addEventListener = () => {};
  if (user) sandbox.SF_AUTH_USER = user;
  vm.createContext(sandbox);
  return { sandbox, storage, els, document, vars,
           run: code => vm.runInContext(code, sandbox) };
}

/* ---------- 1. painel e CSS presentes ---------- */
for (const id of TOGGLES) ok(`interruptor #${id} no painel`, html.includes(`id="${id}" type="checkbox" role="switch"`));
for (const cls of Object.values(CLASS_OF)) ok(`CSS de body.${cls}`, html.includes(`body.${cls}`));
ok('tamanho do texto com opção menor e maior', html.includes('<option value="0.9">') && html.includes('<option value="1.3">'));

/* ---------- 2. script inicial: aplica antes da pintura ---------- */
{
  // chave global antiga (de outra conta/visitante) NUNCA é lida sem sessão
  const w = makeWorld({ seed: { 'sf-prefs': JSON.stringify({ highContrast: true, readableFont: true, fontScale: '1.2' }) } });
  w.run(early);
  ok('inicial: chave global não vaza sem conta', !w.document.body.classList.contains('high-contrast') && !w.document.body.classList.contains('readable-font'));
  ok('inicial: foco do teclado ligado por padrão', w.document.body.classList.contains('keyboard-focus'));
  ok('inicial: escala padrão sem conta', !w.vars['--user-font-scale'] || w.vars['--user-font-scale'] === '1');
}
{
  const w = makeWorld({ seed: {
    'sb-x-auth-token': JSON.stringify({ user: { id: 'u1' } }),
    'sf-prefs:u1': JSON.stringify({ boldText: true }),
    'sf-prefs': JSON.stringify({ boldText: false, highContrast: true }),
  } });
  w.run(early);
  ok('inicial: com sessão, lê as preferências da conta', w.document.body.classList.contains('bold-text') && !w.document.body.classList.contains('high-contrast'));
}
{
  // sessão de atleta sem prefs próprias + global do ADM: volta ao padrão
  const w = makeWorld({ seed: {
    'sb-x-auth-token': JSON.stringify({ user: { id: 'atleta' } }),
    'sf-prefs:adm': JSON.stringify({ boldText: true, fontScale: '1.3' }),
    'sf-prefs': JSON.stringify({ boldText: true, highContrast: true }),
  } });
  w.run(early);
  ok('inicial: atleta não herda acessibilidade do ADM', !w.document.body.classList.contains('bold-text') && !w.document.body.classList.contains('high-contrast') && (!w.vars['--user-font-scale'] || w.vars['--user-font-scale'] === '1'));
}
{
  const w = makeWorld({ media: { '(prefers-reduced-motion: reduce)': true, '(prefers-contrast: more)': true } });
  w.run(early);
  ok('inicial: respeita prefers-reduced-motion', w.document.body.classList.contains('reduce-motion'));
  ok('inicial: respeita prefers-contrast', w.document.body.classList.contains('high-contrast'));
}

/* ---------- 3. ligar/desligar cada opção: classe + aria + persistência ---------- */
{
  const w = makeWorld({ user: { id: 'u1' } });
  w.run(prefsCode); w.run('applyPrefs()');
  for (const id of TOGGLES) {
    const el = w.els[id];
    el.checked = id === 'keyboardFocus' ? false : true; // keyboardFocus já nasce ligado
    el.onchange();
    const expectOn = el.checked;
    ok(`${id}: classe ${expectOn ? 'liga' : 'desliga'}`, w.document.body.classList.contains(CLASS_OF[id]) === expectOn);
    ok(`${id}: aria-checked sincronizado`, el.getAttribute('aria-checked') === String(expectOn));
    const saved = JSON.parse(w.storage.getItem('sf-prefs:u1'));
    ok(`${id}: persistido em sf-prefs:<uid>`, saved[id] === expectOn);
  }
  // exclusão mútua compacta x toques maiores (a última ligada vence)
  w.els.compactMode.checked = true; w.els.compactMode.onchange();
  ok('compacta desliga toques maiores', !w.document.body.classList.contains('large-touch-targets') && w.els.largeTouchTargets.checked === false);
  w.els.largeTouchTargets.checked = true; w.els.largeTouchTargets.onchange();
  ok('toques maiores desliga compacta', !w.document.body.classList.contains('compact-mode') && w.els.compactMode.checked === false);
  // tamanho do texto
  w.els.fontScale.value = '1.3'; w.els.fontScale.onchange();
  ok('fonte 1.3 aplicada e salva', w.vars['--user-font-scale'] === '1.3' && JSON.parse(w.storage.getItem('sf-prefs:u1')).fontScale === '1.3');

  // "reabrir o app": mundo novo com o mesmo armazenamento restaura tudo
  const seed = { ...Object.fromEntries(w.storage._map),
    'sb-x-auth-token': JSON.stringify({ user: { id: 'u1' } }) };
  const w2 = makeWorld({ seed, user: { id: 'u1' } });
  w2.run(early); w2.run(prefsCode); w2.run('applyPrefs()');
  ok('reabertura: classes restauradas', w2.document.body.classList.contains('large-touch-targets') && w2.document.body.classList.contains('bold-text'));
  ok('reabertura: interruptores marcados', w2.els.largeTouchTargets.checked && w2.els.boldText.checked && w2.els.fontScale.value === '1.3');
}

/* ---------- 4. por conta e demonstração ---------- */
{
  const w = makeWorld({ user: { id: 'u9' } });
  w.run(prefsCode); w.run('applyPrefs()');
  w.els.highlightLinks.checked = true; w.els.highlightLinks.onchange();
  ok('conta: grava em sf-prefs:<uid>', JSON.parse(w.storage.getItem('sf-prefs:u9')).highlightLinks === true);
  ok('conta: não vaza para a chave do visitante', w.storage.getItem('sf-prefs') === null);
}
{
  const w = makeWorld({ user: { id: 'demo', demo: true } });
  w.run(prefsCode); w.run('applyPrefs()');
  w.els.reduceTransparency.checked = true; w.els.reduceTransparency.onchange();
  ok('demo: efeito vale na tela', w.document.body.classList.contains('reduce-transparency'));
  ok('demo: nada é gravado (somente leitura)', w.storage.length === 0);
}
{
  const w = makeWorld({ user: { id: 'u2' }, seed: { 'sf-prefs:u2': JSON.stringify({ fontScale: '9' }) } });
  w.run(prefsCode); w.run('applyPrefs()');
  ok('escala inválida salva volta ao padrão', w.vars['--user-font-scale'] === '1');
}

{ // troca de conta no mesmo celular: ADM -> sair -> atleta -> ADM
  const w = makeWorld({ user: { id: 'adm' } });
  w.run(prefsCode); w.run('applyPrefs()');
  w.els.boldText.checked = true; w.els.boldText.onchange();
  w.els.fontScale.value = '1.3'; w.els.fontScale.onchange();
  ok('troca: ADM salvou nas próprias chaves', JSON.parse(w.storage.getItem('sf-prefs:adm')).boldText === true && w.storage.getItem('sf-prefs') === null);
  delete w.sandbox.SF_AUTH_USER; w.run('applyPrefs()'); // saiu: padrão
  ok('troca: ao sair, tela volta ao padrão', !w.document.body.classList.contains('bold-text') && w.vars['--user-font-scale'] === '1' && w.els.boldText.checked === false);
  w.sandbox.SF_AUTH_USER = { id: 'atleta' }; w.run('applyPrefs()');
  ok('troca: atleta entra no padrão, sem herdar do ADM', !w.document.body.classList.contains('bold-text') && w.vars['--user-font-scale'] === '1');
  w.els.readableFont.checked = true; w.els.readableFont.onchange();
  ok('troca: atleta salva só na chave dele', JSON.parse(w.storage.getItem('sf-prefs:atleta')).readableFont === true && JSON.parse(w.storage.getItem('sf-prefs:adm')).readableFont === undefined);
  w.sandbox.SF_AUTH_USER = { id: 'adm' }; w.run('applyPrefs()');
  ok('troca: ADM volta com as próprias escolhas', w.document.body.classList.contains('bold-text') && !w.document.body.classList.contains('readable-font') && w.vars['--user-font-scale'] === '1.3');
}
console.log(`\n${passed} verificações passaram.`);

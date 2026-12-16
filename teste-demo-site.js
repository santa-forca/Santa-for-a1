'use strict';
/* Santa Força — testes da demonstração SOMENTE NO SITE.
 * Simula site x aplicativo nativo (Capacitor) e confere:
 *  1. no nativo o botão da demo não existe e a entrada direta é recusada;
 *  2. no site a demo entra só com dados de exemplo rotulados, sem mostrar
 *     dado local real do aparelho (atletas, chamada, módulos etc.);
 *  3. a demo não grava escrita local (preferências/perfil/notificação e
 *     formulários/ações dos módulos recusam sem tocar no localStorage);
 *  4. módulos na demo não mandam cadastrar nem prometem registro salvo;
 *  5. demo.html NÃO tem chat (sem página, navegação, abas nem exemplos
 *     de conversa) e continua somente leitura, isolada e sem rede;
 *     sw.js/workflow não carregam sf-chat.js e mantêm o QR de presença.
 * Rode com: node teste-demo-site.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
let passed = 0;
function ok(label, condition) {
  assert.ok(condition, label);
  passed++;
  console.log('ok -', label);
}

/* ---------- DOM/localStorage fakes ---------- */
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.isConnected = false;
    this.listeners = {};
    this._classes = new Set();
    this._html = '';
    this._text = '';
    this.classList = {
      add: (...c) => c.forEach(x => this._classes.add(x)),
      remove: (...c) => c.forEach(x => this._classes.delete(x)),
      toggle: (c, f) => { if (f === undefined) f = !this._classes.has(c); f ? this._classes.add(c) : this._classes.delete(c); return f; },
      contains: c => this._classes.has(c)
    };
  }
  set innerHTML(v) {
    this._html = String(v);
    if (this._registry) {
      for (const m of this._html.matchAll(/id="([^"]+)"/g)) {
        if (!this._registry.has(m[1])) { const el = new El(); el.id = m[1]; el._registry = this._registry; el.isConnected = true; this._registry.set(m[1], el); }
        else this._registry.get(m[1]).isConnected = true;
      }
    }
  }
  get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text || ''; }
  append(...els) { els.forEach(e => { e.isConnected = true; this.children.push(e); }); }
  appendChild(el) { this.append(el); return el; }
  insertAdjacentElement(pos, el) { el.isConnected = true; this.children.push(el); this._inserted = this._inserted || []; this._inserted.push(el); }
  insertAdjacentHTML(pos, html) {
    this._html += html;
    for (const m of html.matchAll(/id="([^"]+)"/g)) {
      if (!this._registry.has(m[1])) { const el = new El('section'); el.id = m[1]; el._registry = this._registry; this._registry.set(m[1], el); }
    }
  }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  setAttribute(name, value) { this[name] = value; }
  getAttribute(name) { return this[name]; }
  removeAttribute() {}
  closest() { return null; }
  focus() {}
  scrollIntoView() {}
  remove() { this.isConnected = false; this._removed = true; if (this.id && this._registry) this._registry.delete(this.id); }
}

function makeWorld({ native = null, protocol = 'https:' } = {}) {
  const registry = new Map();
  const main = new El('main'); main._registry = registry;
  const body = new El('body'); body._registry = registry;
  const head = new El('head'); head._registry = registry;
  const store = new Map();
  const toasts = [];
  const winListeners = {};
  const docListeners = {};
  const document = {
    head, body, main, readyState: 'complete', hidden: false,
    getElementById(id) {
      if (!registry.has(id)) { const el = new El(); el.id = id; el._registry = registry; registry.set(id, el); }
      return registry.get(id);
    },
    createElement(tag) { const el = new El(tag); el._registry = registry; return el; },
    querySelector(sel) { return sel === 'main.main' || sel === 'main' ? main : null; },
    querySelectorAll() { return []; },
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); }
  };
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    document,
    location: { protocol, hostname: 'santa-forca.github.io' },
    navigator: { onLine: true },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    },
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
    Event: class { constructor(type) { this.type = type; } },
    MutationObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    FormData: class { constructor(form) { this.m = form._data || new Map(); } get(k) { return this.m.get(k); } getAll(k) { return [this.m.get(k)].filter(x => x !== undefined); } entries() { return this.m.entries(); } },
    toast: msg => toasts.push(String(msg)),
    scrollTo() {},
    addEventListener(type, fn, cap) { (winListeners[type] = winListeners[type] || []).push({ fn, cap: !!cap }); },
    dispatchEvent(event) {
      (winListeners[event.type] || []).slice().forEach(({ fn }) => fn(event));
      return true;
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  if (native === 'capacitor') {
    sandbox.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  } else if (native === 'platform') {
    sandbox.Capacitor = { getPlatform: () => 'ios' };
  } else if (native === 'webkit') {
    sandbox.webkit = { messageHandlers: { bridge: {} } };
  } else if (native === 'web') {
    sandbox.Capacitor = { isNativePlatform: () => false, getPlatform: () => 'web' };
  }
  vm.createContext(sandbox);
  return { sandbox, registry, store, toasts, docListeners, winListeners, main };
}

function load(world, file) {
  vm.runInContext(read(file), world.sandbox, { filename: file });
}

const REAL_ATHLETE = 'Atleta Real Secreto';
function seedRealDevice(world) {
  const s = world.sandbox;
  s.SF_APP_DATA = {
    athletes: [{ id: 'real-1', name: REAL_ATHLETE, position: 'Pivô', jerseyNumber: 99 }],
    archivedAthletes: [{ id: 'real-2', name: 'Arquivado Real', archivedAt: '2026-01-01' }],
    trainings: [{ id: 'real-treino', name: 'Treino Real Secreto', date: '2026-12-14', time: '18:00' }],
    archivedTrainings: [{ id: 'real-treino-arq', name: 'Treino Arquivado Real', date: '2026-01-01' }],
    attendance: { 'real-treino': { 'real-1': 'presente' } },
    attendanceRows: [{ athlete_id: 'real-1' }],
    games: [{ id: 'real-jogo', opponent: 'Adversário Real Secreto', date: '2026-12-20', us: 10, them: 9 }],
    notices: [{ id: 'real-aviso', title: 'Aviso Real Secreto', body: 'segredo' }],
    chaveExtraReal: { segredo: true }
  };
  s.SF_REMINDERS = [{ id: 'real-lembrete', title: 'Lembrete Real Secreto', date: '2026-12-14', createdAt: new Date().toISOString() }];
  s.SF_CLOUD_NOTICES = s.SF_APP_DATA.notices;
  s.SF_CLOUD_TRAININGS = s.SF_APP_DATA.trainings;
  world.store.set('santa-forca-demo-v1', JSON.stringify({ athletes: [{ id: 'real-1', name: REAL_ATHLETE }] }));
  world.store.set('sf-prefs', JSON.stringify({ largeText: true }));
  world.store.set('sf-notifications', JSON.stringify({ notifyAdmin: false }));
  world.store.set('sf-profile:real-uid', JSON.stringify({ nickname: 'real' }));
  s.sfEnterAuthenticatedApp = account => { s.SF_AUTH_USER = { ...account }; };
}

/* ---------- 1. Nativo: sem botão, entrada recusada ---------- */
for (const variant of [
  { native: 'capacitor', label: 'Capacitor.isNativePlatform' },
  { native: 'platform', label: 'Capacitor.getPlatform ios' },
  { native: 'webkit', label: 'ponte webkit iOS' },
  { native: null, protocol: 'capacitor:', label: 'protocolo capacitor:' }
]) {
  const world = makeWorld(variant);
  seedRealDevice(world);
  const before = JSON.stringify(world.sandbox.SF_APP_DATA);
  const storeBefore = JSON.stringify([...world.store.entries()]);
  load(world, 'sf-demo.js');
  ok(`nativo (${variant.label}): botão da demo não é criado`, !world.registry.has('sfDemoButton'));
  ok(`nativo (${variant.label}): SF_IS_NATIVE_APP detecta`, world.sandbox.SF_IS_NATIVE_APP() === true);
  const entered = world.sandbox.SF_ENTER_DEMO();
  ok(`nativo (${variant.label}): entrada direta recusada`, entered === false && !world.sandbox.SF_AUTH_USER && !world.sandbox.SF_DEMO_MODE);
  ok(`nativo (${variant.label}): mensagem honesta`, world.toasts.some(m => /não tem modo demonstração/.test(m)));
  ok(`nativo (${variant.label}): dados e localStorage intactos`,
    JSON.stringify(world.sandbox.SF_APP_DATA) === before &&
    JSON.stringify([...world.store.entries()]) === storeBefore);
}

/* ---------- 2. Site: demo isolada, só exemplos, snapshot restaurado ---------- */
for (const variant of [{ native: null, label: 'site sem Capacitor' }, { native: 'web', label: 'Capacitor web' }]) {
  const world = makeWorld(variant);
  seedRealDevice(world);
  world.store.set('sf-profile:demonstracao', JSON.stringify({ nickname: 'velho' }));
  const realStore = new Map(world.store);
  load(world, 'sf-demo.js');
  ok(`site (${variant.label}): botão da demo existe`, world.registry.has('sfDemoButton'));
  ok(`site (${variant.label}): não é nativo`, world.sandbox.SF_IS_NATIVE_APP() === false);
  const entered = world.sandbox.SF_ENTER_DEMO();
  const data = world.sandbox.SF_APP_DATA;
  ok(`site (${variant.label}): demo entra como atleta fictício`,
    entered === true && world.sandbox.SF_AUTH_USER.demo === true && world.sandbox.SF_DEMO_MODE === true);
  const visible = JSON.stringify(data) + JSON.stringify(world.sandbox.SF_REMINDERS) +
    JSON.stringify(world.sandbox.SF_CLOUD_NOTICES) + JSON.stringify(world.sandbox.SF_CLOUD_TRAININGS);
  ok(`site (${variant.label}): nenhum dado real aparece na demo`,
    !visible.includes('Secreto') && !visible.includes(REAL_ATHLETE) && !visible.includes('Arquivado Real') && !('chaveExtraReal' in data));
  ok(`site (${variant.label}): atletas/chamada de exemplo rotulados`,
    data.athletes.length === 6 && data.athletes.every(a => /exemplo/.test(a.name)) &&
    data.attendance['demo-treino-passado']['demo-atleta-1'] === 'presente' &&
    data.trainings.every(t => /exemplo/.test(t.name)) &&
    data.games.every(g => /exemplo/.test(g.opponent)) &&
    /exemplo/.test(world.sandbox.SF_REMINDERS[0].title));
  ok(`site (${variant.label}): entrar na demo não grava localStorage`,
    [...realStore.entries()].every(([k, v]) => world.store.get(k) === v));

  world.sandbox.SF_EXIT_DEMO();
  const restored = world.sandbox.SF_APP_DATA;
  ok(`site (${variant.label}): sair restaura o snapshot real e limpa a demo`,
    restored.athletes[0].name === REAL_ATHLETE &&
    restored.attendance['real-treino']['real-1'] === 'presente' &&
    restored.chaveExtraReal.segredo === true &&
    !world.sandbox.SF_AUTH_USER && !world.sandbox.SF_DEMO_MODE &&
    !world.store.has('sf-profile:demonstracao') &&
    world.store.get('sf-prefs') === realStore.get('sf-prefs'));
}

/* ---------- 3/4. Módulos na demo: exemplos, sem cadastro, sem escrita ---------- */
{
  const world = makeWorld();
  const s = world.sandbox;
  // aparelho com dados locais reais em todas as chaves dos módulos
  const realRows = [{ id: 'real-1', athleteId: 'real-1', title: 'Registro Real Secreto', name: 'Registro Real Secreto', pts: 99, date: '2026-12-01', createdAt: new Date().toISOString(), kind: 'Outro', body: 'segredo' }];
  ['sf-player-stats', 'sf-assessments', 'sf-training-plans', 'sf-competitions', 'sf-reminders',
   'sf-gallery', 'sf-documents', 'sf-exercises-custom', 'sf-lineups', 'sf-games'].forEach(k =>
    world.store.set(k, JSON.stringify(realRows)));
  world.store.set('sf-live-match:demo', JSON.stringify({ gameId: 'real-jogo', opponent: 'Placar Real Secreto', home: 99, away: 1 }));
  // estado de exemplo como o sf-demo.js deixa ao entrar
  s.SF_AUTH_USER = { id: 'demonstracao', role: 'student', demo: true };
  s.SF_DEMO_MODE = true;
  s.SF_CLOUD_READY = true; // mesmo com nuvem marcada pronta, demo não lê nuvem/local
  s.SF_DATA = { list: async () => { throw new Error('demo não pode consultar a nuvem'); } };
  s.SF_APP_DATA = {
    athletes: [1, 2, 3, 4, 5, 6].map(i => ({ id: `demo-atleta-${i}`, name: `Atleta exemplo ${i}`, position: 'Ala', jerseyNumber: i })),
    trainings: [{ id: 'demo-treino-1', name: 'Treinamento da equipe (exemplo)', date: '2026-12-14', time: '19:00', place: 'Quadra do projeto' }],
    attendance: { 'demo-treino-passado': { 'demo-atleta-1': 'presente' } },
    games: [
      { id: 'demo-jogo-passado', opponent: 'Visitantes (exemplo)', date: '2026-12-11', us: 68, them: 54, competitionId: 'demo-competicao-1' },
      { id: 'demo-jogo-1', opponent: 'Visitantes (exemplo)', date: '2026-12-18', us: null, them: null, competitionId: 'demo-competicao-1' }
    ],
    notices: []
  };
  s.SF_REMINDERS = [{ id: 'demo-lembrete-1', title: 'Lembrete de exemplo: trazer documento', date: '2026-12-14', createdAt: new Date().toISOString() }];
  const storeBefore = JSON.stringify([...world.store.entries()].sort());
  load(world, 'modules-v21.js');
  const render = page => {
    s.sfModulesV21.render(page);
    const box = world.registry.get(`sf-${page}-content`);
    const extra = ['sfExerciseList', 'sfLineupList']
      .map(id => world.registry.get(id)?.innerHTML || '').join('');
    return (box ? box.innerHTML : '') + extra;
  };
  const pages = {
    'sports-hub': /somente leitura/,
    performance: /Atleta exemplo 1/,
    assessments: /Avaliação de exemplo|Atleta exemplo 1/,
    'training-plans': /Fundamentos da semana \(exemplo\)/,
    exercises: /Drible de controle/,
    lineup: /Escalação de exemplo/,
    'live-score': /Visitantes \(exemplo\)/,
    competitions: /Copa Santa Força \(exemplo\)/,
    gallery: /Foto de exemplo/,
    documents: /Regulamento \(exemplo\)/,
    assistant: /dados de exemplo/,
    reminders: /Lembrete de exemplo/
  };
  for (const [page, pattern] of Object.entries(pages)) {
    const html = render(page);
    ok(`módulo ${page}: mostra exemplo rotulado`, pattern.test(html));
    ok(`módulo ${page}: não mostra dado local real`, !html.includes('Secreto') && !html.includes('Registro Real'));
    ok(`módulo ${page}: não manda cadastrar`, !/Cadastre|Registre resultados|Adicione uma partida/.test(html));
    ok(`módulo ${page}: não promete registro salvo`, !/salvos na nuvem|salvo na nuvem|ficam só neste aparelho|demonstração local/.test(html));
  }

  // formulário e ação diretos na demo: recusados sem gravar nada
  const submitHandlers = world.docListeners.submit || [];
  const clickHandlers = world.docListeners.click || [];
  assert.ok(submitHandlers.length && clickHandlers.length, 'listeners dos módulos registrados');
  const form = { dataset: { sfForm: 'stats' }, _data: new Map([['athleteId', 'demo-atleta-1'], ['date', '2026-12-14'], ['pts', '10']]), querySelectorAll: () => [] };
  submitHandlers.forEach(fn => fn({ target: { closest: sel => (sel === '[data-sf-form]' ? form : null) }, preventDefault() {} }));
  const actionButton = { dataset: { sfAction: 'delete-stat', id: 'demo-stat-1' }, disabled: false };
  clickHandlers.forEach(fn => fn({ target: { closest: sel => (sel === '[data-sf-action]' ? actionButton : null) }, preventDefault() {} }));
  ok('módulos: formulário/ação na demo recusados com mensagem somente leitura',
    world.toasts.some(m => /somente leitura/.test(m)));
  ok('módulos: demo não grava nenhuma chave local',
    JSON.stringify([...world.store.entries()].sort()) === storeBefore);
}

/* ---------- 3. Preferências/perfil/notificação: guardas no código ---------- */
{
  const index = read('index.html');
  const savePrefs = index.slice(index.indexOf('function savePrefs'), index.indexOf('function savePrefs') + 320);
  ok('preferências: savePrefs na demo retorna sem gravar',
    savePrefs.indexOf('SF_AUTH_USER?.demo') > -1 &&
    savePrefs.indexOf('SF_AUTH_USER?.demo') < savePrefs.indexOf('localStorage.setItem'));
  const testNotif = index.slice(index.indexOf("$('testNotification')"), index.indexOf("$('testNotification')") + 420);
  ok('testar notificação: demo recusa antes de pedir permissão do sistema',
    testNotif.indexOf('SF_AUTH_USER?.demo') > -1 &&
    testNotif.indexOf('SF_AUTH_USER?.demo') < testNotif.indexOf('requestPermission') &&
    /nenhuma permissão foi pedida/.test(testNotif));
  const save = index.slice(index.indexOf('function save(){'), index.indexOf('function save(){') + 260);
  ok('estado principal: save() na demo não sobrescreve o banco local real',
    save.indexOf('SF_AUTH_USER?.demo') > -1 && save.indexOf('SF_AUTH_USER?.demo') < save.indexOf('localStorage.setItem'));
  const theme = index.slice(index.indexOf('function applyTheme'), index.indexOf('function applyTheme') + 300);
  ok('tema: applyTheme na demo não grava sf-theme', /!window\.SF_AUTH_USER\?\.demo/.test(theme));

  const enh = read('enhancements.js');
  ok('perfil: demo usa perfil de exemplo sem ler perfil local',
    /demoProfile=!!window\.SF_AUTH_USER\?\.demo/.test(enh) &&
    /Atleta \(demonstração\)/.test(enh) &&
    /Perfil de exemplo · sem conta · somente leitura/.test(enh));
  ok('perfil: salvar/editar/foto na demo recusam sem gravar',
    (enh.match(/Demonstração somente leitura/g) || []).length >= 4 &&
    enh.indexOf("$('saveProfile')") < enh.length &&
    /saveProfile'\)\?\.addEventListener\('click',async\(\)=>\{\s*if\(window\.SF_AUTH_USER\?\.demo\)/.test(enh));
  ok('perfil: versão adiada de conta real não grava na chave da demo',
    /deferredCloudProfile&&!profileSaveInFlight&&!window\.SF_AUTH_USER\?\.demo/.test(enh));
  ok('avisos: leituras da demo ficam só em memória',
    /saveReminderReads=\(\)=>\{const k=reminderReadKey\(\);if\(k&&canSaveNotifState\(\)\)write\(k,/.test(enh) &&
    /canSaveNotifState=\(\)=>!!notifUserKey&&!notifDemoState/.test(enh));
}

/* ---------- 5. demo.html: SEM chat, somente leitura, guarda nativa ---------- */
{
  const demo = read('demo.html');
  ok('demo.html: nenhuma página/aba/painel de chat nem função showChat',
    !/id="chat"/.test(demo) && !demo.includes('id="chatGrupo"') &&
    !demo.includes('id="chatDirect"') && !demo.includes('id="tabGrupo"') &&
    !demo.includes('id="tabDirect"') && !/showChat/.test(demo) &&
    !/chat-tabs|chat-panel/.test(demo));
  ok('demo.html: nenhum CSS/exemplo de mensagem (.msg) sobrou',
    !/\.msg\b/.test(demo) && !/class="msg/.test(demo));
  ok('demo.html: sem item Chat na navegação e sem promessa de conversa',
    !/show\('chat'/.test(demo) && !/>Chat</.test(demo) &&
    !/CHAT DE EXEMPLO|conversa individual|Grupo geral|conversa com a administração/i.test(demo) &&
    !demo.includes('sf-chat.js'));
  ok('demo.html: páginas restantes e navegação de 4 itens intactas',
    ['inicio', 'novidades', 'avisos', 'calendario', 'perfil']
      .every(id => demo.includes(`id="${id}"`)) &&
    ((demo.match(/<nav[\s\S]*?<\/nav>/) || [''])[0].match(/<button/g) || []).length === 4 &&
    />Início</.test(demo) && />Avisos</.test(demo) &&
    />Calendário</.test(demo) && />Perfil</.test(demo));
  ok('demo.html: somente leitura e sem rede (sem fetch/XHR/WebSocket/form)',
    /somente leitura/.test(demo) &&
    !/fetch\(|XMLHttpRequest|WebSocket|sendBeacon/.test(demo) &&
    !/<form[\s>]/.test(demo));
  ok('demo.html: guarda nativa esconde a demonstração no aplicativo',
    demo.includes('sf-native-blocked') && /O aplicativo não tem demonstração/.test(demo) &&
    /isNativePlatform/.test(demo));
  ok('recomendação da allowlist registrada (tirar demo.html, manter sf-demo.js)',
    /tirar "demo\.html" da WWW_ALLOWLIST/.test(read('sf-demo.js')) &&
    /tirar "demo\.html" da WWW_ALLOWLIST/.test(demo) &&
    /Manter\s*\n?\s*\*?\s*"sf-demo\.js"/.test(read('sf-demo.js')));

  // show() continua alternando as páginas restantes de verdade
  const world = makeWorld();
  const pages = ['inicio', 'novidades', 'avisos', 'calendario', 'perfil'].map(id => {
    const el = world.sandbox.document.getElementById(id); el.id = id; return el;
  });
  const buttons = [new El('button'), new El('button'), new El('button'), new El('button')];
  world.sandbox.document.querySelectorAll = sel =>
    sel === '.page' ? pages : (sel === 'nav button' ? buttons : []);
  const script = demo.match(/<script>\nfunction show\([\s\S]*?<\/script>/)[0]
    .replace(/<\/?script>/g, '');
  vm.runInContext(script, world.sandbox);
  world.sandbox.show('perfil', buttons[3]);
  ok('demo.html: navegação mostra Perfil e marca só o botão dele',
    pages[4].classList.contains('active') &&
    pages.slice(0, 4).every(pg => !pg.classList.contains('active')) &&
    buttons[3].classList.contains('active') &&
    buttons.slice(0, 3).every(b => !b.classList.contains('active')));
  world.sandbox.show('avisos', buttons[1]);
  ok('demo.html: sininho/avisos apaga o contador ao abrir Avisos',
    pages[2].classList.contains('active') &&
    world.registry.get('bellBadge').style.display === 'none');

  // Cache/allowlist: chat fora, QR de presença dentro e atualizado.
  const sw = read('sw.js');
  ok('sw.js: precache sem sf-chat.js, com sf-presenca-qr.js, demo.html e cache v340',
    !sw.includes('sf-chat.js') && sw.includes('"./sf-presenca-qr.js"') &&
    sw.includes('santa-forca-shell-v340') && sw.includes('"./demo.html"'));
  // Sem zoom de página (pinça/toque duplo) no app, no site e na demo.
  const indexHtml = read('index.html');
  const tema = read('sf-theme-azul.css');
  const controles = read('sf-controls.js');
  const viewportSemZoom = html =>
    /maximum-scale=1/.test(html) && /user-scalable=no/.test(html);
  ok('zoom: viewport sem ampliação no index.html e na demo.html',
    viewportSemZoom(indexHtml) && viewportSemZoom(demo));
  ok('zoom: touch-action pan-x pan-y (rolagem sim, pinça não) e sem manipulation',
    tema.includes('html, body { touch-action: pan-x pan-y; }') &&
    demo.includes('touch-action:pan-x pan-y') &&
    !indexHtml.includes('touch-action:manipulation') &&
    !demo.includes('touch-action:manipulation'));
  ok('zoom: guarda de pinça no app e na demo, recorte de foto liberado',
    controles.includes("addEventListener('touchmove'") &&
    controles.includes("closest('.sf-crop-view')") &&
    demo.includes("addEventListener('touchmove'"));
  const workflow = read('.github/workflows/android-apk.yml');
  const allowlist = workflow.match(/WWW_ALLOWLIST: \|([\s\S]*?)\n\njobs:/)[1];
  ok('workflow: allowlist sem sf-chat.js e com sf-presenca-qr.js',
    !/^\s+sf-chat\.js\s*$/m.test(allowlist) &&
    /^\s+sf-presenca-qr\.js\s*$/m.test(allowlist));
  ok('workflow: sf-chat.js barrado como arquivo morto no www e no APK',
    (workflow.match(/'sf-chat\.js'/g) || []).length >= 2);
  ok('workflow: WebView sem zoom (setSupportZoom(false) na MainActivity)',
    workflow.includes('settings.setSupportZoom(false)') &&
    workflow.includes('settings.setBuiltInZoomControls(false)'));
  ok('workflow: AndroidManifest gerado declara permissão de câmera (QR)',
    workflow.includes('android.permission.CAMERA') &&
    workflow.includes('android.hardware.camera'));
}


/* ---------- login/esqueci-senha intactos com a demo de volta ---------- */
{
  const indexHtml = read('index.html');
  const auth = read('auth-supabase.js');
  ok('login/cadastro/sininho continuam no index', indexHtml.includes('id="loginForm"') && indexHtml.includes('id="createAccountForm"') && indexHtml.includes('id="topNotifications"'));
  ok('esqueci senha tem tela própria com e-mail próprio', indexHtml.includes('id="forgotPasswordForm"') && indexHtml.includes('id="forgotEmail"') && indexHtml.includes('Enviar link de recuperação') && indexHtml.includes('id="forgotBackToLogin"'));
  ok('abertura normal não auto-abre recovery (login normal)', auth.includes('recoveryAutoOpen = false') && auth.includes('shouldAutoOpenPasswordRecovery') && indexHtml.includes('Abertura normal: login, nunca a tela de senha'));
  ok('esqueci senha só abre pelo botão', indexHtml.includes('id="forgotPasswordForm" hidden') && indexHtml.includes('$("forgotPassword")?.addEventListener("click",sfShowForgotPassword)'));
  ok('botão demo some nas telas de esqueci/recuperar senha', read('sf-demo.js').includes("const forgotForm = $('forgotPasswordForm'), recoveryForm = $('passwordRecoveryForm');"));
}

console.log(`\n${passed} verificações passaram.`);

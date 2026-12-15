'use strict';
/* Santa Força — testes do chat (sf-chat.js), sem rede e sem DOM real.
 * Carrega o arquivo com um DOM vazio: ele expõe só os helpers puros em
 * SF_CHAT._test. Cobre paginação (editar/excluir mensagem antiga fora da
 * janela, buraco entre páginas), idempotência persistida por conta,
 * reenvio após exclusão, lista direta do atleta, teclado, limites da
 * paginação e escopo dos rascunhos.
 * Rode com: node teste-chat.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

let passed = 0;
function ok(label, condition) {
  assert.ok(condition, label);
  passed++;
  console.log('ok -', label);
}

const sandbox = {
  window: {},
  document: { getElementById: () => null, querySelector: () => null },
  console
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, 'sf-chat.js'), 'utf8'), sandbox);
const T = sandbox.window.SF_CHAT._test;
ok('helpers puros expostos sem DOM', !!T);

const msg = (n, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  conversation_id: T.GROUP_ID,
  sender_id: 'atleta-1',
  body: `mensagem ${n}`,
  created_at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
  edited_at: null, deleted_at: null, ...extra
});
const ids = list => list.map(m => m.id);

/* ---------- paginação: editar/excluir antiga fora da janela ---------- */
const janela = [msg(101), msg(102), msg(103)]; // janela carregada (recentes)
const editadaAntiga = msg(5, { body: 'editada', edited_at: '2026-01-02T00:00:00Z' });
let lista = T.applyRealtimeEvent(janela, { eventType: 'UPDATE', new: editadaAntiga });
ok('UPDATE de mensagem antiga fora da janela não entra sozinho na lista',
  ids(lista).join() === ids(janela).join());
ok('cursor de paginação continua sendo a mais antiga da janela',
  lista[0].id === msg(101).id);
const excluidaAntiga = msg(7, { body: '', deleted_at: '2026-01-02T00:00:00Z' });
lista = T.applyRealtimeEvent(janela, { eventType: 'UPDATE', new: excluidaAntiga });
ok('exclusão (soft) de antiga fora da janela também não quebra a paginação',
  ids(lista).join() === ids(janela).join());
lista = T.applyRealtimeEvent(janela,
  { eventType: 'UPDATE', new: msg(102, { body: 'corrigida' }) });
ok('UPDATE de mensagem da janela atualiza no lugar, sem reordenar',
  lista.length === 3 && lista[1].body === 'corrigida' && lista[0].id === msg(101).id);
lista = T.applyRealtimeEvent(janela, { eventType: 'INSERT', new: msg(104) });
ok('INSERT de mensagem nova entra no fim', lista.length === 4 && lista[3].id === msg(104).id);

/* ---------- paginação: refresh sem buraco inalcançável ---------- */
const antigas = [msg(1), msg(2), msg(3)];
const recentes = [msg(103), msg(102)]; // desc, como o servidor devolve
let merged = T.mergeLatestWindow([...antigas, msg(101), msg(102)], recentes, true, null);
ok('refresh com sobreposição mantém páginas antigas carregadas',
  ids(merged).includes(msg(1).id) && ids(merged).includes(msg(103).id));
merged = T.mergeLatestWindow(antigas, recentes, true, null);
ok('refresh após mais de uma página nova descarta antigas (sem buraco no meio)',
  ids(merged).join() === [msg(102).id, msg(103).id].join());
merged = T.mergeLatestWindow(antigas, [msg(3), msg(2), msg(1)], false, null);
ok('conversa inteira na janela substitui tudo', merged.length === 3);

/* ---------- limites da paginação ditos na tela ---------- */
ok('rótulo mostra carregadas + anteriores',
  T.paginationLabel(100, true, false).includes('100 mensagens carregadas') &&
  T.paginationLabel(100, true, false).includes('anteriores'));
ok('rótulo avisa busca só nas carregadas',
  T.paginationLabel(100, true, true).includes('busca vale só'));
ok('rótulo marca início da conversa', T.paginationLabel(3, false, false).includes('início'));

/* ---------- idempotência persistida por conta ---------- */
const conv = '11111111-1111-4111-8111-111111111111';
const pendId = '22222222-2222-4222-8222-222222222222';
const fp = T.pendingFingerprint('oi, chego às 19h', null);
ok('resumo do rascunho é estável para o mesmo texto',
  fp === T.pendingFingerprint('oi, chego às 19h', null));
ok('resumo muda se o texto muda', fp !== T.pendingFingerprint('oi, chego às 20h', null));
ok('resumo muda se o anexo muda',
  T.pendingFingerprint('', { name: 'a.pdf', size: 10, lastModified: 1, type: 'application/pdf' }) !==
  T.pendingFingerprint('', { name: 'b.pdf', size: 10, lastModified: 1, type: 'application/pdf' }));
ok('resumo não guarda o texto do rascunho', !fp.includes('chego'));
const store = T.parsePendingStore({
  [conv]: { id: pendId, fingerprint: fp },
  'não-uuid': { id: pendId, fingerprint: fp },
  [T.GROUP_ID]: { id: 'lixo', fingerprint: fp },
  '33333333-3333-4333-8333-333333333333': { id: pendId, fingerprint: 'texto puro' }
});
ok('pendente persistido válido é relido ao reabrir',
  store[conv] && store[conv].id === pendId && store[conv].fingerprint === fp);
ok('pendente inválido/adulterado é descartado', Object.keys(store).length === 1);
ok('chaves locais são escopadas por conta (rascunho, cursor, pendente)',
  T.draftsKey('conta-a') !== T.draftsKey('conta-b') &&
  T.pendingKey('conta-a') !== T.pendingKey('conta-b') &&
  T.lastReadKey('conta-a') !== T.lastReadKey('conta-b') &&
  T.draftsKey('conta-a').endsWith(':conta-a'));

/* ---------- reenvio: resposta perdida / mensagem excluída ---------- */
const payload = { conversation_id: conv, sender_id: 'atleta-1', body: 'oi' };
ok('linha já gravada = sucesso sem duplicar',
  T.existingSendOutcome({ ...payload, deleted_at: null }, payload) === 'success');
ok('linha gravada e excluída depois = reenvio com id novo (não fica preso)',
  T.existingSendOutcome({ conversation_id: conv, sender_id: 'atleta-1', body: '',
    deleted_at: '2026-01-02T00:00:00Z' }, payload) === 'deleted');
ok('linha de outra conversa/remetente não decide nada',
  T.existingSendOutcome({ conversation_id: T.GROUP_ID, sender_id: 'atleta-1' }, payload) === null &&
  T.existingSendOutcome(null, payload) === null);
ok('erro definitivo permite limpar anexo órfão; rede não',
  T.isDefinitiveInsertError({ code: '23514' }) &&
  !T.isDefinitiveInsertError({ code: '42501' }) &&
  !T.isDefinitiveInsertError({ message: 'Failed to fetch' }));

/* ---------- lista direta: atleta vê só a administração que atende ---------- */
const admins = [
  { user_id: 'adm-novo', display_name: 'Bruno', role: 'admin' },
  { user_id: 'adm-antigo', display_name: 'Ana', role: 'admin' }
];
const listaAtleta = T.directContactsForList(admins, false);
ok('atleta vê uma única entrada da administração',
  listaAtleta.length === 1 && listaAtleta[0].aggregate === true &&
  listaAtleta[0].user_id === null);
ok('busca do atleta ainda encontra a administração',
  listaAtleta[0].searchText.includes('administração'));
ok('sem ADM no servidor, lista do atleta fica vazia',
  T.directContactsForList([], false).length === 0);
const atletas = [{ user_id: 'a1', display_name: 'Caio', role: 'student' },
  { user_id: 'a2', display_name: 'Duda', role: 'student' }];
ok('ADM continua vendo cada atleta', T.directContactsForList(atletas, true).length === 2);

/* ---------- teclado virtual ---------- */
const kb = T.keyboardMetrics(800, 500, 0);
ok('teclado aberto é detectado com altura ocupada',
  kb.open && kb.visibleHeight === 500 && kb.keyboardHeight === 300);
ok('sem teclado, nada encolhe', !T.keyboardMetrics(800, 800, 0).open);
ok('deslocamento da viewport entra na conta',
  T.keyboardMetrics(800, 500, 100).keyboardHeight === 200);

console.log(`\n${passed} verificações do chat passaram.`);

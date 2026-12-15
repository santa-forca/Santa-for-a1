'use strict';
/* Frente leves: carga parcial, datas ISO legiveis, backup sanitizado,
 * sininho offline honesto, toast de lembrete editado, painel na virada
 * do dia, atleta arquivado na escalacao, desafios com timeout e texto
 * preservado, limites de formulario. Roda com: node teste-frente-leves.js */
const fs = require('fs');
const assert = require('assert');
const vm = require('vm');
let n = 0;
const ok = (nome, cond) => { assert(cond, nome); n++; console.log('ok -', nome); };
const read = f => fs.readFileSync(__dirname + '/' + f, 'utf8');
const index = read('index.html');
const modules = read('modules-v21.js');
const cloud = read('sf-cloud-app.js');
const enh = read('enhancements.js');
const desafios = read('sf-desafios.js');

/* ---------- backup sanitizado (funcoes reais) ---------- */
const backupSrc = index.slice(index.indexOf('const BACKUP_SENSITIVE_KEYS'),
  index.indexOf('$("exportData").onclick'));
const sfBackupReduceLocalData = vm.runInNewContext(
  backupSrc + ';sfBackupReduceLocalData', {});
const reduzido = sfBackupReduceLocalData({
  'sf-profile': JSON.stringify({ nickname: 'ADM', photo: 'data:image/jpeg;base64,XXXX', contact: '839999', birth_date: '2012-03-04', notes: 'interna', pendingSync: true }),
  'sf-notif-prints': JSON.stringify({ a: 'Titulo|corpo' }),
  'sf-modules-pending-v1': JSON.stringify([{ op: 'upsert', table: 'athletes', row: { id: 'x', name: 'Atleta', contact: '839999', birth_date: '2012-03-04', notes: 'interna', guardian_contact: '838888' } },
    { op: 'update', table: 'physical_assessments', id: 'y', changes: { notes: 'nota interna', height_cm: 170 } }]),
  'sf-prefs': '{"tema":"vermelho"}'
});
ok('backup: perfil pendente sem contato/nascimento/notas/foto',
  !reduzido['sf-profile'].includes('839999') && !reduzido['sf-profile'].includes('2012-03-04') &&
  !reduzido['sf-profile'].includes('interna') && !reduzido['sf-profile'].includes('base64') &&
  reduzido['sf-profile'].includes('ADM'));
ok('backup: fila offline sanitizada mas restauravel (estrutura fica)',
  !reduzido['sf-modules-pending-v1'].includes('839999') &&
  !reduzido['sf-modules-pending-v1'].includes('838888') &&
  !reduzido['sf-modules-pending-v1'].includes('2012-03-04') &&
  !reduzido['sf-modules-pending-v1'].includes('interna') &&
  reduzido['sf-modules-pending-v1'].includes('Atleta') &&
  reduzido['sf-modules-pending-v1'].includes('170'));
ok('backup: impressoes do sininho fora e preferencias ficam',
  !('sf-notif-prints' in reduzido) && reduzido['sf-prefs'].includes('vermelho'));
const fotoPendente = sfBackupReduceLocalData({
  'sf-profile': JSON.stringify({ nickname: 'ADM', photo: 'data:image/jpeg;base64,YYYY', photoPending: true, contact: '839999' })
});
ok('backup: foto pendente do proprio perfil fica, contato nao',
  fotoPendente['sf-profile'].includes('base64,YYYY') && !fotoPendente['sf-profile'].includes('839999'));
ok('backup: aviso honesto sobre fila sanitizada',
  index.includes('fila offline pendente vai SEM contato do responsável'));

/* ---------- datas ISO legiveis ---------- */
ok('modulos: helper fmtDataBR e usos nas listas/opcoes',
  modules.includes('const fmtDataBR=') &&
  modules.includes('esc(fmtDataBR(x.date))') &&
  modules.includes('esc(fmtDataBR(g.date)') &&
  modules.includes('esc(fmtDataBR(m.date))') &&
  !modules.includes('${esc(x.date)}') && !modules.includes('${esc(g.date)}'));
const fmtSrc = modules.slice(modules.indexOf('const fmtDataBR='),
  modules.indexOf('const fortalezaWallMs='));
const fmtDataBR = vm.runInNewContext(
  "const SF_TZ='America/Fortaleza';" + fmtSrc + ';fmtDataBR', {});
ok('fmtDataBR 2026-12-20 -> 20/12/2026', fmtDataBR('2026-12-20') === '20/12/2026');
ok('fmtDataBR vazio/texto legivel passa', fmtDataBR('') === '' && fmtDataBR('20/12/2026') === '20/12/2026');

/* ---------- carga parcial ---------- */
ok('cloud: banner de carga parcial + retry, sem "tudo sincronizado" falso',
  cloud.includes('Carga parcial:') && cloud.includes('scheduleCloudRetry(loadUid);') &&
  cloud.includes('window.SF_CLOUD_READY && !moduleError'));
ok('cloud: escrita barra modulo truncado (carga parcial)',
  cloud.includes('window.SF_LIST_TRUNCATED?.[name]'));
ok('modulos: escalacao barra carga parcial de atletas/jogos',
  modules.includes("['athletes','games'].filter(n=>window.SF_MODULE_STATUS") &&
  modules.includes('nada foi salvo sobre lista incompleta'));

/* ---------- sininho offline honesto + virada do dia ---------- */
ok('sininho: aviso offline/carga parcial e vazio honesto',
  enh.includes('offlineWarn') && enh.includes('contador pode estar incompleto') &&
  enh.includes('isso não quer dizer que não haja avisos novos') &&
  enh.includes("window.addEventListener('offline'"));
ok('virada do dia: painel/UI atualizam e evento dispara',
  enh.includes('window.SF_APP_REFRESH?.()') && enh.includes('sf:day-rollover') &&
  index.includes('timeZone:"America/Fortaleza"'));

/* ---------- lembrete editado / escalacao arquivada ---------- */
ok('toast distingue registro editado (lembrete incluso)',
  modules.includes('editingRecord') && modules.includes('atualizado na nuvem') &&
  modules.includes('editado guardado neste aparelho SEM internet'));
ok('escalacao: arquivado nomeado, aviso na lista e na edicao, barra ao salvar',
  modules.includes('(arquivado)') && modules.includes('avisoFora') &&
  modules.includes('está arquivado e não pode entrar na escalação') &&
  modules.includes('não aparece(m) nas opções'));

/* ---------- desafios: timeout + texto preservado ---------- */
ok('desafios: timeout em cliente/athleteId/queries',
  desafios.includes('const TIMEOUT_MS = 15000') &&
  desafios.includes('await comTimeout(query)') &&
  desafios.includes('comTimeout(ctx.client(), 10000)') &&
  desafios.includes("e.code = 'SF_TIMEOUT'"));
ok('desafios: snapshot preserva digitado em erro, sucesso limpa',
  desafios.includes('capturarRascunho') && desafios.includes('restaurarRascunho') &&
  desafios.includes('rascunho = capturarRascunho();') &&
  desafios.includes('rascunho = null;'));

/* ---------- limites de formulario ---------- */
ok('limites: markup coerente (plano/competicao/lembrete/convocados/projeto)',
  modules.includes('name="title" required maxlength="120" placeholder="Ex.: Fundamentos de base"') &&
  modules.includes('name="teams" maxlength="2000"') &&
  modules.includes('name="title" required maxlength="90" placeholder="Ex.: Treino amanhã"') &&
  modules.includes('name="season" maxlength="4"') &&
  enh.includes('id="gameRoster" maxlength="500"') &&
  index.includes('id="projectName" maxlength="60"'));
ok('limites: validacao coerente (equipes/lembrete/ficha/treino/jogo/capacidade)',
  modules.includes('teams.length>32') &&
  modules.includes('O título do lembrete deve ter até 90 caracteres') &&
  cloud.includes('A altura deve estar entre 80 e 240 cm') &&
  cloud.includes('A data de nascimento não pode ser futura') &&
  cloud.includes('O nome do treinamento deve ter até 80 caracteres') &&
  cloud.includes('A lista de convocados deve ter até 500 caracteres') &&
  index.includes('n<=9999'));

/* ---------- desafios: comTimeout real ---------- */
(async () => {
  const sandbox = { window: {}, console, setTimeout, clearTimeout, Promise, Date, Intl };
  sandbox.window = sandbox;
  vm.runInNewContext(desafios, sandbox);
  const comTimeout = sandbox.SF_DESAFIOS._test.comTimeout;
  ok('comTimeout resolve valor normal', await comTimeout(Promise.resolve(42), 1000) === 42);
  let erro = null;
  const segura = setInterval(() => {}, 1000); // timer do comTimeout tem unref
  try { await comTimeout(new Promise(() => {}), 20); } catch (e) { erro = e; }
  clearInterval(segura);
  ok('comTimeout estoura com SF_TIMEOUT honesto',
    erro && erro.code === 'SF_TIMEOUT' && /demorou demais/.test(erro.message));
  console.log(`\n${n} testes passaram.`);
})().catch(e => { console.error(e); process.exit(1); });

'use strict';
/* Santa Força — testes dos Desafios de treino (sf-desafios.js), sem rede.
 * Cliente Supabase falso com RLS simulada (atleta x ADM), DOM mínimo.
 * Rode com: node teste-desafios.js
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
const tick = () => new Promise(r => setTimeout(r, 10));

/* ---------- cliente falso com RLS simulada ---------- */
function bancoInicial() {
  return {
    sf_challenges: [
      { id: 'c1', title: '100 arremessos', description: 'Na semana', goal: 100, unit: 'arremessos', ends_at: '2999-01-01', active: true, created_by: 'adm', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'c2', title: 'Desafio secreto desativado', description: '', goal: 10, unit: 'voltas', ends_at: '2999-01-01', active: false, created_by: 'adm', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'c3', title: 'Desafio vencido', description: '', goal: 50, unit: 'flexões', ends_at: '2000-01-01', active: true, created_by: 'adm', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
    ],
    sf_challenge_progress: [
      { id: 'p-outro', challenge_id: 'c1', athlete_id: 'atleta-2', progress: 100, completed_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }
    ],
    athletes: [
      { id: 'atleta-1', name: 'Ana Atleta' },
      { id: 'atleta-2', name: 'Beto Atleta' }
    ],
    seq: 100
  };
}
function clienteFalso(db, papel, meuAtletaId) {
  const admin = papel === 'admin';
  class Q {
    constructor(table) { this.table = table; this.op = 'select'; this.filters = []; this.row = null; }
    select() { return this; }
    eq(col, val) { this.filters.push(r => String(r[col]) === String(val)); return this; }
    in(col, vals) { this.filters.push(r => vals.map(String).includes(String(r[col]))); return this; }
    not(col, op, val) { if (op === 'is' && val === null) this.filters.push(r => r[col] != null); return this; }
    is(col, val) { this.filters.push(r => (r[col] ?? null) === val); return this; }
    order(col, { ascending } = {}) { this.ord = [col, ascending]; return this; }
    limit(n) { this.lim = n; return this; }
    insert(row) { this.op = 'insert'; this.row = row; return this; }
    update(row) { this.op = 'update'; this.row = row; return this; }
    delete() { this.op = 'delete'; return this; }
    upsert(row) { this.op = 'upsert'; this.row = row; return this; }
    executar() {
      const linhas = db[this.table];
      const negado = { data: null, error: { code: '42501', message: 'row-level security' } };
      const passa = r => this.filters.every(f => f(r));
      if (this.op === 'select') {
        let out = linhas.filter(passa);
        if (this.table === 'sf_challenges' && !admin) out = out.filter(r => r.active);
        if (this.table === 'sf_challenge_progress' && !admin) {
          out = out.filter(r => String(r.athlete_id) === String(meuAtletaId));
        }
        if (this.ord) {
          const [col, asc] = this.ord;
          out = out.slice().sort((a, b) =>
            String(a[col] ?? '').localeCompare(String(b[col] ?? '')) * (asc ? 1 : -1));
        }
        if (this.lim) out = out.slice(0, this.lim);
        return { data: out.map(r => ({ ...r })), error: null };
      }
      if (this.table === 'sf_challenges') {
        if (!admin) return negado;
        if (this.op === 'insert') {
          if (this.row.id && linhas.some(r => String(r.id) === String(this.row.id))) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
          const novo = { id: 'c' + (++db.seq), created_at: '2026-01-03T00:00:00Z', ...this.row };
          linhas.push(novo);
          if (db.perderRespostaInsert) { // gravou, mas a resposta se perdeu
            db.perderRespostaInsert = false;
            return { data: null, error: { code: '', message: 'Failed to fetch' } };
          }
          return { data: [{ ...novo }], error: null };
        }
        if (this.op === 'update') {
          const afetadas = linhas.filter(passa);
          afetadas.forEach(r => Object.assign(r, this.row));
          return { data: afetadas.map(r => ({ ...r })), error: null };
        }
        if (this.op === 'delete') {
          const apagadas = linhas.filter(passa);
          const ids = apagadas.map(r => r.id);
          db.sf_challenges = linhas.filter(r => !ids.includes(r.id));
          db.sf_challenge_progress = db.sf_challenge_progress.filter(p => !ids.includes(p.challenge_id));
          return { data: apagadas.map(r => ({ ...r })), error: null };
        }
      }
      if (this.table === 'sf_challenge_progress') {
        if (this.op === 'insert') {
          if (!admin && String(this.row.athlete_id) !== String(meuAtletaId)) return negado;
          if (linhas.some(r => r.challenge_id === this.row.challenge_id &&
              String(r.athlete_id) === String(this.row.athlete_id))) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
          const novo = { id: 'p' + (++db.seq), ...this.row };
          linhas.push(novo); return { data: [{ ...novo }], error: null };
        }
        if (this.op === 'upsert') {
          if (!admin && String(this.row.athlete_id) !== String(meuAtletaId)) return negado;
          let ex = linhas.find(r => r.challenge_id === this.row.challenge_id &&
            String(r.athlete_id) === String(this.row.athlete_id));
          if (ex) Object.assign(ex, this.row);
          else { ex = { id: 'p' + (++db.seq), ...this.row }; linhas.push(ex); }
          return { data: [{ ...ex }], error: null };
        }
        if (this.op === 'update') {
          // outro aparelho grava entre a leitura e este UPDATE (corrida CAS)
          if (db.antesDoUpdateProgresso) {
            const hook = db.antesDoUpdateProgresso; db.antesDoUpdateProgresso = null; hook();
          }
          const afetadas = linhas.filter(passa);
          afetadas.forEach(r => Object.assign(r, this.row));
          return { data: afetadas.map(r => ({ ...r })), error: null };
        }
      }
      return { data: [], error: null };
    }
    then(resolve, reject) {
      try { resolve(this.executar()); } catch (e) { reject(e); }
    }
  }
  return { from: table => new Q(table) };
}

/* ---------- carrega o módulo ---------- */
const sandbox = { window: {}, document: undefined, console, FormData };
sandbox.window = sandbox; // window === global, como no navegador
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, 'sf-desafios.js'), 'utf8'), sandbox);
const T = sandbox.SF_DESAFIOS._test;

const esc = v => String(v ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function elFalso() {
  const listeners = {};
  return {
    innerHTML: '', listeners,
    addEventListener(tipo, fn) { (listeners[tipo] = listeners[tipo] || []).push(fn); },
    querySelector() { return null; },
    clicar(dataset) { (listeners.click || []).slice().forEach(fn => fn({ target: { closest: () => ({ dataset }) } })); },
    enviar(dataset, campos) {
      const form = {
        dataset,
        elements: Object.entries(campos).map(([name, value]) => ({ name, value })),
        closest() { return form; }
      };
      (listeners.submit || []).slice().forEach(fn => fn({ target: form, preventDefault() {} }));
    }
  };
}
function ctxFalso({ db, papel = 'student', atleta = 'atleta-1', demo = false, confirmar = true }) {
  const toasts = [];
  return {
    toasts,
    esc,
    toast: m => toasts.push(m),
    isAdmin: () => papel === 'admin',
    isDemo: () => demo,
    user: () => ({ id: papel === 'admin' ? 'adm' : 'user-1', role: papel }),
    client: async () => {
      if (demo) throw new Error('demo não pode usar rede');
      return clienteFalso(db, papel, atleta);
    },
    athleteId: async () => atleta,
    confirm: async () => confirmar
  };
}

(async () => {
  /* ---------- contrato ---------- */
  const mod = sandbox.SF_NOVIDADES.find(m => m.id === 'desafios');
  ok('registra em SF_NOVIDADES com contrato completo',
    !!mod && mod.titulo && mod.descricao && /<svg/.test(mod.icone) &&
    mod.publico === 'ambos' && typeof mod.montar === 'function');
  ok('expõe SF_DESAFIOS_SELOS', typeof sandbox.SF_DESAFIOS_SELOS === 'function');

  /* ---------- meta / conclusão (puro) ---------- */
  const desafio = { id: 'c1', title: 'X', goal: 100, unit: 'arremessos', ends_at: '2026-12-20', active: true };
  let r = T.calcularProgresso({ desafio, atual: { progress: 40 }, modo: 'somar', valor: 20, hoje: '2026-12-15' });
  ok('somar incrementa sem concluir', r.progress === 60 && !r.completed_at);
  r = T.calcularProgresso({ desafio, atual: { progress: 90 }, modo: 'somar', valor: '25', hoje: '2026-12-15', agoraISO: '2026-12-15T10:00:00Z' });
  ok('progresso trava na meta e conclui com completed_at',
    r.progress === 100 && r.completed_at === '2026-12-15T10:00:00Z' && r.concluiuAgora && r.passouDaMeta);
  r = T.calcularProgresso({ desafio, atual: { progress: 80 }, modo: 'definir', valor: '30,5', hoje: '2026-12-15' });
  ok('corrigir para baixo antes de concluir é permitido (vírgula decimal)', r.progress === 30.5);
  r = T.calcularProgresso({ desafio, atual: { progress: 100, completed_at: '2026-12-14T00:00:00Z' }, modo: 'definir', valor: 10, hoje: '2026-12-15' });
  ok('depois de concluído atleta não altera (só ADM desfaz)', !!r.erro && /administração/.test(r.erro));
  ok('somar zero/negativo e definir negativo são recusados',
    !!T.calcularProgresso({ desafio, atual: null, modo: 'somar', valor: 0, hoje: '2026-12-15' }).erro &&
    !!T.calcularProgresso({ desafio, atual: null, modo: 'definir', valor: -1, hoje: '2026-12-15' }).erro);
  ok('desfazer (ADM) exige progresso abaixo da meta',
    !!T.validarDesfazer({ desafio, valor: 100 }).erro &&
    T.validarDesfazer({ desafio, valor: 70 }).valor.completed_at === null);

  /* ---------- prazo ---------- */
  ok('no dia do prazo ainda registra; no dia seguinte encerra',
    !T.encerrado(desafio, '2026-12-20') && T.encerrado(desafio, '2026-12-21') &&
    !T.calcularProgresso({ desafio, atual: null, modo: 'somar', valor: 1, hoje: '2026-12-20' }).erro &&
    /Prazo encerrado/.test(T.calcularProgresso({ desafio, atual: null, modo: 'somar', valor: 1, hoje: '2026-12-21' }).erro));
  ok('desafio desativado não aceita progresso',
    !!T.calcularProgresso({ desafio: { ...desafio, active: false }, atual: null, modo: 'somar', valor: 1, hoje: '2026-12-15' }).erro);
  ok('validação do desafio (meta>0, unidade, data real)',
    !!T.validarDesafio({ title: 'A', goal: 0, unit: 'x', ends_at: '2026-12-20' }).erro &&
    !!T.validarDesafio({ title: 'A', goal: 10, unit: '', ends_at: '2026-12-20' }).erro &&
    !!T.validarDesafio({ title: 'A', goal: 10, unit: 'x', ends_at: '2026-02-30' }).erro &&
    T.validarDesafio({ title: ' A ', goal: '10,5', unit: ' km ', ends_at: '2026-12-20', active: true }).valor.goal === 10.5);

  /* ---------- selos (puro) ---------- */
  const selos = T.selosDeLinhas(
    [{ challenge_id: 'c1', completed_at: '2026-01-02T00:00:00Z' },
     { challenge_id: 'c9', completed_at: null }],
    [{ id: 'c1', title: '100 arremessos' }]);
  ok('selos só de concluídos, com título e data',
    selos.length === 1 && selos[0].titulo === '100 arremessos' && !!selos[0].concluido_em);

  /* ---------- demo: sem rede, rotulado, somente leitura ---------- */
  const elDemo = elFalso();
  const ctxDemo = ctxFalso({ db: bancoInicial(), demo: true });
  await mod.montar(elDemo, ctxDemo);
  ok('demo mostra exemplos rotulados e selo de exemplo, sem rede',
    /Demonstração somente leitura/.test(elDemo.innerHTML) &&
    /exemplo/.test(elDemo.innerHTML) && /Meus selos/.test(elDemo.innerHTML) &&
    !/data-sfd-form="progresso"/.test(elDemo.innerHTML) &&
    !/Novo desafio/.test(elDemo.innerHTML));
  const selosDemo = await sandbox.SF_DESAFIOS_SELOS('qualquer', ctxDemo);
  ok('SF_DESAFIOS_SELOS na demo devolve exemplo marcado', selosDemo[0]?.exemplo === true);

  /* ---------- atleta: vê vigentes, registra, conclui, selo ---------- */
  const db = bancoInicial();
  const el = elFalso();
  const ctx = ctxFalso({ db });
  await mod.montar(el, ctx);
  ok('atleta vê vigente e encerrado, mas não o desativado',
    /100 arremessos/.test(el.innerHTML) && /Desafio vencido/.test(el.innerHTML) &&
    /Encerrado/.test(el.innerHTML) && !/secreto desativado/.test(el.innerHTML));
  ok('atleta não vê progresso de outro atleta nem formulário do ADM',
    !/Beto Atleta/.test(el.innerHTML) && !/Novo desafio/.test(el.innerHTML) &&
    !/Participantes/.test(el.innerHTML));

  el.clicar({ sfd: 'somar', id: 'c1', valor: '10' });
  await tick();
  ok('botão +10 registra progresso próprio',
    db.sf_challenge_progress.find(p => p.athlete_id === 'atleta-1')?.progress === 10);

  el.enviar({ sfdForm: 'progresso', id: 'c1' }, { valor: '95', modo: 'somar' });
  await tick();
  const meu = db.sf_challenge_progress.find(p => p.athlete_id === 'atleta-1');
  ok('ao passar da meta trava em 100, conclui e mostra selo + histórico',
    meu.progress === 100 && !!meu.completed_at &&
    /Meus selos de conquista/.test(el.innerHTML) && /Meu histórico/.test(el.innerHTML) &&
    ctx.toasts.some(t => /Parabéns/.test(t)));

  el.enviar({ sfdForm: 'progresso', id: 'c3' }, { valor: '10', modo: 'somar' });
  await tick();
  ok('prazo vencido recusa progresso novo',
    !db.sf_challenge_progress.some(p => p.challenge_id === 'c3') &&
    ctx.toasts.some(t => /Prazo encerrado/.test(t)));

  const antes = db.sf_challenges.length;
  el.enviar({ sfdForm: 'desafio' }, { title: 'Invasão', goal: '10', unit: 'x', ends_at: '2999-01-01' });
  await tick();
  ok('atleta não cria desafio (nem forçando o formulário)',
    db.sf_challenges.length === antes &&
    ctx.toasts.some(t => /Somente a administração/.test(t)));

  const selosAna = await sandbox.SF_DESAFIOS_SELOS('atleta-1', ctx);
  ok('SF_DESAFIOS_SELOS(atleta) lê da nuvem (cliente falso)',
    selosAna.length === 1 && selosAna[0].titulo === '100 arremessos');
  ok('SF_DESAFIOS_SELOS sem athleteId devolve []',
    (await sandbox.SF_DESAFIOS_SELOS(null, ctx)).length === 0);

  /* ---------- ADM: cria, vê todos, desfaz, exclui ---------- */
  const elAdm = elFalso();
  const ctxAdm = ctxFalso({ db, papel: 'admin', atleta: null });
  await mod.montar(elAdm, ctxAdm);
  ok('ADM vê formulário, desativado e botão de participantes',
    /Novo desafio/.test(elAdm.innerHTML) && /secreto desativado/.test(elAdm.innerHTML) &&
    /Participantes \(2 · 2 concluíram\)/.test(elAdm.innerHTML));

  elAdm.enviar({ sfdForm: 'desafio' },
    { title: '<script>alert(1)</script> Treino', description: 'Desc', goal: '30', unit: 'minutos', ends_at: '2999-12-31', active: 'on' });
  await tick();
  const criado = db.sf_challenges.find(c => /Treino/.test(c.title));
  ok('ADM cria desafio (created_by do ADM)',
    !!criado && criado.goal === 30 && criado.created_by === 'adm');
  ok('título é escapado na tela (sem HTML injetado)',
    !elAdm.innerHTML.includes('<script>alert') && elAdm.innerHTML.includes('&lt;script&gt;'));

  elAdm.clicar({ sfd: 'participantes', id: 'c1' });
  await tick();
  ok('ADM vê quem concluiu e progresso de cada um, com nomes',
    /Ana Atleta/.test(elAdm.innerHTML) && /Beto Atleta/.test(elAdm.innerHTML) &&
    /concluiu/.test(elAdm.innerHTML) && /Desfazer conclusão/.test(elAdm.innerHTML));

  const idAna = db.sf_challenge_progress.find(p => p.athlete_id === 'atleta-1').id;
  elAdm.enviar({ sfdForm: 'desfazer', id: idAna, desafio: 'c1' }, { valor: '70' });
  await tick();
  const anaDepois = db.sf_challenge_progress.find(p => p.id === idAna);
  ok('ADM desfaz conclusão com progresso corrigido abaixo da meta',
    anaDepois.progress === 70 && anaDepois.completed_at === null);

  elAdm.clicar({ sfd: 'alternar', id: criado.id });
  await tick();
  ok('ADM desativa desafio', db.sf_challenges.find(c => c.id === criado.id).active === false);

  elAdm.clicar({ sfd: 'excluir', id: criado.id });
  await tick();
  ok('ADM exclui desafio (com confirmação)',
    !db.sf_challenges.some(c => c.id === criado.id));

  // atleta sem vínculo: vê, mas não registra
  const elSem = elFalso();
  await mod.montar(elSem, ctxFalso({ db, atleta: null }));
  ok('atleta sem ficha vinculada vê aviso e não tem formulário de progresso',
    /não está vinculada/.test(elSem.innerHTML) &&
    !/data-sfd-form="progresso"/.test(elSem.innerHTML));

  /* ---------- abrir/fechar/reabrir não duplica listener nem cadastro ---------- */
  const dbRe = bancoInicial();
  const elRe = elFalso();
  const ctxRe = ctxFalso({ db: dbRe });
  await mod.montar(elRe, ctxRe);
  await mod.montar(elRe, ctxRe);
  await mod.montar(elRe, ctxRe);
  ok('remontar no mesmo elemento não empilha listeners',
    elRe.listeners.click.length === 1 && elRe.listeners.submit.length === 1);
  elRe.clicar({ sfd: 'somar', id: 'c1', valor: '10' });
  await tick();
  ok('um toque após reabrir 3x soma uma vez só',
    dbRe.sf_challenge_progress.find(p => p.athlete_id === 'atleta-1')?.progress === 10);

  const elReAdm = elFalso();
  const ctxReAdm = ctxFalso({ db: dbRe, papel: 'admin', atleta: null });
  await mod.montar(elReAdm, ctxReAdm);
  await mod.montar(elReAdm, ctxReAdm);
  await mod.montar(elReAdm, ctxReAdm);
  const antesReAdm = dbRe.sf_challenges.length;
  elReAdm.enviar({ sfdForm: 'desafio' },
    { title: 'Desafio reaberto', goal: '20', unit: 'voltas', ends_at: '2999-12-31', active: 'on' });
  await tick();
  ok('um cadastro após reabrir 3x cria um desafio só',
    dbRe.sf_challenges.length === antesReAdm + 1 &&
    dbRe.sf_challenges.filter(c => c.title === 'Desafio reaberto').length === 1);

  // cadastro cuja resposta se perdeu: retentativa reusa o UUID, sem duplicar
  dbRe.perderRespostaInsert = true;
  elReAdm.enviar({ sfdForm: 'desafio' },
    { title: 'Desafio sem resposta', goal: '15', unit: 'minutos', ends_at: '2999-12-31', active: 'on' });
  await tick();
  elReAdm.enviar({ sfdForm: 'desafio' },
    { title: 'Desafio sem resposta', goal: '15', unit: 'minutos', ends_at: '2999-12-31', active: 'on' });
  await tick();
  ok('retentativa de cadastro sem resposta não duplica (UUID estável)',
    dbRe.sf_challenges.filter(c => c.title === 'Desafio sem resposta').length === 1 &&
    ctxReAdm.toasts.some(t => /Desafio criado/.test(t)));

  /* ---------- progresso simultâneo não perde incremento ---------- */
  const dbSim = bancoInicial();
  dbSim.sf_challenge_progress.push(
    { id: 'p-ana', challenge_id: 'c1', athlete_id: 'atleta-1', progress: 40, completed_at: null, updated_at: '2026-01-02T00:00:00Z' });
  const elA = elFalso(), elB = elFalso();
  await mod.montar(elA, ctxFalso({ db: dbSim }));
  await mod.montar(elB, ctxFalso({ db: dbSim })); // tela B com total velho (40)
  elA.clicar({ sfd: 'somar', id: 'c1', valor: '10' });
  await tick();
  elB.clicar({ sfd: 'somar', id: 'c1', valor: '10' });
  await tick();
  ok('somar com tela velha soma sobre o total fresco (40+10+10=60)',
    dbSim.sf_challenge_progress.find(p => p.id === 'p-ana').progress === 60);

  // corrida de verdade: outro aparelho grava entre a leitura e o UPDATE
  dbSim.antesDoUpdateProgresso = () => {
    dbSim.sf_challenge_progress.find(p => p.id === 'p-ana').progress += 5;
  };
  elA.clicar({ sfd: 'somar', id: 'c1', valor: '10' });
  await tick(); await tick();
  ok('corrida leitura/escrita: CAS relê e soma sem perder (60+5+10=75)',
    dbSim.sf_challenge_progress.find(p => p.id === 'p-ana').progress === 75);

  // definir total com tela velha não sobrescreve incremento alheio
  const elC = elFalso(), elD = elFalso();
  const ctxD = ctxFalso({ db: dbSim });
  await mod.montar(elC, ctxFalso({ db: dbSim }));
  await mod.montar(elD, ctxD);
  elC.clicar({ sfd: 'somar', id: 'c1', valor: '5' });
  await tick(); // total real: 80; tela D ainda vê 75
  elD.enviar({ sfdForm: 'progresso', id: 'c1' }, { valor: '70', modo: 'definir' });
  await tick();
  ok('definir total com tela velha é recusado sem sobrescrever',
    dbSim.sf_challenge_progress.find(p => p.id === 'p-ana').progress === 80 &&
    ctxD.toasts.some(t => /mudou em outro aparelho/.test(t)));

  /* ---------- 0 linhas afetadas não anuncia sucesso ---------- */
  const dbZero = bancoInicial();
  const elZero = elFalso();
  const ctxZero = ctxFalso({ db: dbZero, papel: 'admin', atleta: null });
  await mod.montar(elZero, ctxZero);
  dbZero.sf_challenges = dbZero.sf_challenges.filter(c => c.id !== 'c1'); // apagado em outro aparelho
  elZero.clicar({ sfd: 'alternar', id: 'c1' });
  await tick();
  ok('alternar desafio já excluído (0 linhas) não anuncia sucesso',
    ctxZero.toasts.some(t => /não foi desativado/.test(t)) &&
    !ctxZero.toasts.some(t => /Desafio desativado/.test(t)));

  const dbZero2 = bancoInicial();
  dbZero2.sf_challenge_progress.push(
    { id: 'p-ana2', challenge_id: 'c1', athlete_id: 'atleta-1', progress: 100, completed_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' });
  const elZero2 = elFalso();
  const ctxZero2 = ctxFalso({ db: dbZero2, papel: 'admin', atleta: null });
  await mod.montar(elZero2, ctxZero2);
  dbZero2.sf_challenge_progress = dbZero2.sf_challenge_progress.filter(p => p.id !== 'p-ana2');
  elZero2.enviar({ sfdForm: 'desfazer', id: 'p-ana2', desafio: 'c1' }, { valor: '70' });
  await tick();
  ok('desfazer conclusão já removida (0 linhas) não anuncia sucesso',
    ctxZero2.toasts.some(t => /não foi desfeita/.test(t)) &&
    !ctxZero2.toasts.some(t => /Conclusão desfeita/.test(t)));

  console.log(`\n${passed} testes passaram.`);
})().catch(e => { console.error('FALHOU:', e.message); process.exit(1); });

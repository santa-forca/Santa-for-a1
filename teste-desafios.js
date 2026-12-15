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
          const novo = { id: 'c' + (++db.seq), created_at: '2026-01-03T00:00:00Z', ...this.row };
          linhas.push(novo); return { data: [novo], error: null };
        }
        if (this.op === 'update') { linhas.filter(passa).forEach(r => Object.assign(r, this.row)); return { data: [], error: null }; }
        if (this.op === 'delete') {
          const ids = linhas.filter(passa).map(r => r.id);
          db.sf_challenges = linhas.filter(r => !ids.includes(r.id));
          db.sf_challenge_progress = db.sf_challenge_progress.filter(p => !ids.includes(p.challenge_id));
          return { data: [], error: null };
        }
      }
      if (this.table === 'sf_challenge_progress') {
        if (this.op === 'upsert') {
          if (!admin && String(this.row.athlete_id) !== String(meuAtletaId)) return negado;
          const ex = linhas.find(r => r.challenge_id === this.row.challenge_id &&
            String(r.athlete_id) === String(this.row.athlete_id));
          if (ex) Object.assign(ex, this.row);
          else linhas.push({ id: 'p' + (++db.seq), ...this.row });
          return { data: [], error: null };
        }
        if (this.op === 'update') { // desfazer conclusão: só ADM
          if (!admin) return negado;
          linhas.filter(passa).forEach(r => Object.assign(r, this.row));
          return { data: [], error: null };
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
    addEventListener(tipo, fn) { listeners[tipo] = fn; },
    querySelector() { return null; },
    clicar(dataset) { listeners.click({ target: { closest: () => ({ dataset }) } }); },
    enviar(dataset, campos) {
      const form = {
        dataset,
        elements: Object.entries(campos).map(([name, value]) => ({ name, value })),
        closest() { return form; }
      };
      listeners.submit({ target: form, preventDefault() {} });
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

  console.log(`\n${passed} testes passaram.`);
})().catch(e => { console.error('FALHOU:', e.message); process.exit(1); });

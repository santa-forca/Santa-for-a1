'use strict';
/* Santa Força — testes de Patrocinadores (sf-patrocinadores.js), sem rede.
 * Cliente Supabase falso em memória (tabela sf_sponsors + storage
 * sf-team-media). Cobre: validação de link/entrada/imagem, escape,
 * ordenação, CRUD completo, falhas honestas (upload, registro, remoção),
 * signed URL, demonstração sem rede e descarte por troca de conta.
 * Rode com: node teste-patrocinadores.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const api = require('./sf-patrocinadores.js');

let passed = 0;
function ok(label, condition) {
  assert.ok(condition, label);
  passed++;
  console.log('ok -', label);
}
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms));

/* ---------- cliente Supabase falso ---------- */
function clienteFalso(opcoes = {}) {
  const db = {
    rows: (opcoes.rows || []).map(r => ({ ...r })),
    storage: new Map(Object.entries(opcoes.storage || {})),
    calls: { upload: [], remove: [], signed: [], insert: 0, update: 0, delete: 0, select: 0 },
    fail: opcoes.fail || {}
  };
  function builder() {
    const q = { mode: 'select', filters: [], payload: null };
    const exec = () => {
      const match = row => q.filters.every(([c, v]) => row[c] === v);
      if (q.mode === 'insert') {
        db.calls.insert++;
        if (db.fail.insert) return { data: null, error: { message: 'insert recusado (fake)' } };
        const row = { created_at: '2026-12-15T00:00:00.000Z', ...q.payload };
        db.rows.push(row);
        return { data: { ...row }, error: null };
      }
      if (q.mode === 'update') {
        db.calls.update++;
        if (db.fail.update) return { data: null, error: { message: 'update recusado (fake)' } };
        const row = db.rows.find(match);
        if (!row) return { data: null, error: { message: 'nenhuma linha (fake)', code: 'PGRST116' } };
        Object.assign(row, q.payload);
        return { data: { ...row }, error: null };
      }
      if (q.mode === 'delete') {
        db.calls.delete++;
        if (db.fail.delete) return { data: null, error: { message: 'delete recusado (fake)' } };
        if (db.fail.deleteZero) return { data: [], error: null };
        const removed = db.rows.filter(match);
        db.rows = db.rows.filter(r => !match(r));
        return { data: removed.map(r => ({ ...r })), error: null };
      }
      db.calls.select++;
      if (db.fail.select) return { data: null, error: { message: 'select recusado (fake)' } };
      return { data: db.rows.filter(match).map(r => ({ ...r })), error: null };
    };
    const b = {
      select() { return b; },
      order() { return b; },
      eq(col, val) { q.filters.push([col, val]); return b; },
      insert(row) { q.mode = 'insert'; q.payload = row; return b; },
      update(row) { q.mode = 'update'; q.payload = row; return b; },
      delete() { q.mode = 'delete'; return b; },
      single() { return Promise.resolve(exec()); },
      then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); }
    };
    return b;
  }
  const client = {
    from(table) {
      assert.strictEqual(table, 'sf_sponsors');
      return builder();
    },
    storage: {
      from(bucket) {
        assert.strictEqual(bucket, 'sf-team-media');
        return {
          async upload(p, file, opts) {
            db.calls.upload.push({ path: p, type: file.type, opts });
            if (db.fail.upload) return { data: null, error: { message: 'upload recusado (fake)' } };
            db.storage.set(p, file);
            return { data: { path: p }, error: null };
          },
          async remove(paths) {
            db.calls.remove.push(...paths);
            if (db.fail.remove) return { data: null, error: { message: 'remove recusado (fake)' } };
            paths.forEach(p => db.storage.delete(p));
            return { data: paths.map(p => ({ name: p })), error: null };
          },
          async createSignedUrl(p, ttl) {
            db.calls.signed.push({ path: p, ttl });
            if (db.fail.signed || !db.storage.has(p)) {
              return { data: null, error: { message: 'objeto não encontrado (fake)' } };
            }
            return { data: { signedUrl: 'https://signed.example/' + p + '?ttl=' + ttl }, error: null };
          }
        };
      }
    }
  };
  return { client, db };
}

const uuidSeq = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
};
const logo = (name = 'logo.png', type = 'image/png', size = 1234) => ({ name, type, size });

async function main() {
  /* ---------- contrato ---------- */
  const registrados = globalThis.SF_NOVIDADES.filter(m => m.id === 'patrocinadores');
  ok('registra exatamente um módulo patrocinadores', registrados.length === 1);
  const mod = registrados[0];
  ok('contrato: titulo/descricao/icone/publico/montar',
    !!mod.titulo && !!mod.descricao && /<svg/.test(mod.icone) &&
    mod.publico === 'ambos' && typeof mod.montar === 'function');

  /* ---------- validação de link ---------- */
  ok('link https válido normaliza', api.validarLink(' https://www.empresa.com.br/apoio ') === 'https://www.empresa.com.br/apoio');
  ok('link vazio é permitido (sem site)', api.validarLink('') === '' && api.validarLink(null) === '');
  for (const ruim of [
    'http://empresa.com.br', 'javascript:alert(1)', 'data:text/html,x',
    '//empresa.com.br', 'empresa.com.br', 'https://', 'https://sem-ponto',
    'https://user:senha@empresa.com.br', 'https://empresa .com.br',
    'ftp://empresa.com.br', 'https://.empresa.com.br'
  ]) {
    ok('link recusado: ' + ruim, api.validarLink(ruim) === null);
  }

  /* ---------- validação de entrada/imagem ---------- */
  ok('nome obrigatório', !!api.validarEntrada({ name: '  ' }).erro);
  ok('link inválido recusado na entrada', !!api.validarEntrada({ name: 'X', link_url: 'http://x.com' }).erro);
  ok('ordem não inteira recusada', !!api.validarEntrada({ name: 'X', sort_order: '1.5' }).erro);
  ok('ordem fora da faixa recusada', !!api.validarEntrada({ name: 'X', sort_order: 100000 }).erro);
  const entradaOk = api.validarEntrada({ name: ' X ', description: ' d ', link_url: 'https://x.com', sort_order: '3', active: true });
  ok('entrada válida normalizada', !entradaOk.erro && entradaOk.dados.name === 'X' &&
    entradaOk.dados.sort_order === 3 && entradaOk.dados.active === true);
  ok('inativo respeitado', api.validarEntrada({ name: 'X', active: false }).dados.active === false);
  ok('imagem SVG recusada (bucket não aceita)', !!api.validarImagem(logo('l.svg', 'image/svg+xml')));
  ok('imagem grande recusada', !!api.validarImagem(logo('l.png', 'image/png', 6 * 1024 * 1024)));
  ok('imagem PNG ok e ausência ok', api.validarImagem(logo()) === null && api.validarImagem(null) === null);

  /* ---------- ordenação ---------- */
  const desordenados = [
    { id: 'c', name: 'C', sort_order: 2, created_at: '2026-01-01' },
    { id: 'b', name: 'B', sort_order: 1, created_at: '2026-01-02' },
    { id: 'a', name: 'A', sort_order: 1, created_at: '2026-01-01' },
    { id: 'd', name: 'D', sort_order: -1, created_at: '2026-01-03' }
  ];
  ok('ordena por sort_order e depois cadastro',
    api.ordenarPatrocinadores(desordenados).map(r => r.id).join(',') === 'd,a,b,c');
  ok('ordenação não altera o original', desordenados[0].id === 'c');

  /* ---------- escape / cartão ---------- */
  const malicioso = {
    id: 'x1', name: '<script>alert(1)</script>', description: '"><img src=x onerror=alert(1)>',
    link_url: 'https://empresa.com.br/?a="b"', image_path: 'sponsors/abc', active: true
  };
  const html = api.cartaoHtml(malicioso, 'https://signed.example/logo?x="1"', {});
  ok('escape no nome/descrição/URL', !html.includes('<script>') && !html.includes('onerror=alert(1)>') &&
    html.includes('&lt;script&gt;'));
  ok('link abre fora com rel seguro', html.includes('target="_blank"') && html.includes('rel="noopener noreferrer"'));
  const htmlLinkRuim = api.cartaoHtml({ ...malicioso, link_url: 'javascript:alert(1)' }, '', {});
  ok('link inválido vindo do banco não vira âncora', !htmlLinkRuim.includes('javascript:') && !htmlLinkRuim.includes('<a '));
  const htmlInativo = api.cartaoHtml({ ...malicioso, active: false }, '', { admin: true });
  ok('ADM vê selo de inativo e ações', htmlInativo.includes('Inativo') && htmlInativo.includes('data-sfpat-excluir'));
  const htmlAtleta = api.cartaoHtml(malicioso, '', { admin: false });
  ok('atleta não vê ações de ADM', !htmlAtleta.includes('data-sfpat-excluir'));

  /* ---------- CRUD completo com cliente falso ---------- */
  {
    const { client, db } = clienteFalso();
    const uuidFn = uuidSeq();
    const criado = await api.salvarPatrocinador(client,
      { name: 'Padaria Central', description: 'Lanche dos treinos', link_url: 'https://padaria.example.com', sort_order: 2, active: true },
      { arquivo: logo(), userId: 'adm-uid', uuidFn });
    ok('cria com upload em sponsors/<uuid>', db.calls.upload.length === 1 &&
      /^sponsors\/[0-9a-f-]{36}$/.test(db.calls.upload[0].path) &&
      criado.linha.image_path === db.calls.upload[0].path);
    ok('created_by gravado e sem aviso', criado.linha.created_by === 'adm-uid' && criado.aviso === '');

    await api.salvarPatrocinador(client,
      { name: 'Oculto', description: '', link_url: '', sort_order: 1, active: false },
      { uuidFn });
    const visaoAtleta = await api.listarPatrocinadores(client, { admin: false });
    ok('atleta lista só ativos', visaoAtleta.length === 1 && visaoAtleta[0].name === 'Padaria Central');
    const visaoAdmin = await api.listarPatrocinadores(client, { admin: true });
    ok('ADM lista todos, ordenados', visaoAdmin.map(r => r.name).join(',') === 'Oculto,Padaria Central');

    const assinadas = await api.assinarImagens(client, visaoAdmin);
    ok('signed URL gerada com TTL de 1h', assinadas[criado.linha.id].includes('ttl=3600') &&
      db.calls.signed.every(c => c.ttl === 3600));

    // Editar trocando a imagem: antiga removida só após confirmar.
    const caminhoAntigo = criado.linha.image_path;
    const editado = await api.salvarPatrocinador(client,
      { name: 'Padaria Central II', description: 'Novo apoio', link_url: 'https://padaria.example.com', sort_order: 2, active: true },
      { existente: criado.linha, arquivo: logo('nova.jpg', 'image/jpeg'), uuidFn });
    ok('edição troca imagem e remove a antiga', editado.linha.image_path !== caminhoAntigo &&
      !db.storage.has(caminhoAntigo) && db.storage.has(editado.linha.image_path) && editado.aviso === '');

    // Editar sem imagem mantém a atual.
    const semTroca = await api.salvarPatrocinador(client,
      { name: 'Padaria Central II', description: 'Novo apoio', link_url: '', sort_order: 5, active: false },
      { existente: editado.linha, uuidFn });
    ok('edição sem imagem mantém image_path e desativa',
      semTroca.linha.image_path === editado.linha.image_path && semTroca.linha.active === false);

    // Excluir remove registro e imagem.
    const exclusao = await api.excluirPatrocinador(client, semTroca.linha);
    ok('exclusão remove registro e imagem', exclusao.aviso === '' &&
      !db.rows.some(r => r.id === semTroca.linha.id) && !db.storage.has(semTroca.linha.image_path));
  }

  /* ---------- falhas honestas ---------- */
  {
    // Upload falha: nenhum registro é criado.
    const { client, db } = clienteFalso({ fail: { upload: true } });
    await assert.rejects(
      api.salvarPatrocinador(client, { name: 'X', link_url: 'https://x.com' }, { arquivo: logo(), uuidFn: uuidSeq() }),
      /Nada foi cadastrado/);
    ok('upload que falha não cria registro', db.rows.length === 0 && db.calls.insert === 0);
  }
  {
    // Registro falha depois do upload: imagem recém-subida é removida.
    const { client, db } = clienteFalso({ fail: { insert: true } });
    await assert.rejects(
      api.salvarPatrocinador(client, { name: 'X', link_url: 'https://x.com' }, { arquivo: logo(), uuidFn: uuidSeq() }),
      /imagem enviada foi removida/);
    ok('insert que falha limpa a imagem enviada', db.rows.length === 0 && db.storage.size === 0);
  }
  {
    // Registro e limpeza falham: erro avisa o caminho que ficou.
    const { client, db } = clienteFalso({ fail: { insert: true, remove: true } });
    await assert.rejects(
      api.salvarPatrocinador(client, { name: 'X', link_url: 'https://x.com' }, { arquivo: logo(), uuidFn: uuidSeq() }),
      /não pôde ser removida/);
    ok('órfão inevitável é avisado com o caminho', db.storage.size === 1);
  }
  {
    // Update falha com imagem nova: nova sai, antiga e registro ficam.
    const existente = { id: 'id-1', name: 'Antigo', image_path: 'sponsors/antiga', active: true, sort_order: 0 };
    const { client, db } = clienteFalso({ rows: [existente], storage: { 'sponsors/antiga': logo() }, fail: { update: true } });
    await assert.rejects(
      api.salvarPatrocinador(client, { name: 'Novo', link_url: 'https://x.com' },
        { existente, arquivo: logo('n.png'), uuidFn: uuidSeq() }),
      /imagem enviada foi removida/);
    ok('update que falha mantém registro e imagem antigos',
      db.rows[0].name === 'Antigo' && db.storage.has('sponsors/antiga') && db.storage.size === 1);
  }
  {
    // Link inválido: nem upload acontece.
    const { client, db } = clienteFalso();
    await assert.rejects(
      api.salvarPatrocinador(client, { name: 'X', link_url: 'http://x.com' }, { arquivo: logo() }),
      /Link inválido/);
    ok('link inválido não sobe imagem nem grava', db.calls.upload.length === 0 && db.rows.length === 0);
  }
  {
    // Delete recusado / 0 linhas: imagem não é tocada.
    const linha = { id: 'id-2', name: 'Y', image_path: 'sponsors/y', active: true };
    for (const fail of [{ delete: true }, { deleteZero: true }]) {
      const { client, db } = clienteFalso({ rows: [linha], storage: { 'sponsors/y': logo() }, fail });
      await assert.rejects(api.excluirPatrocinador(client, linha), /Nada foi apagado/);
      ok('delete não confirmado mantém imagem ' + JSON.stringify(fail),
        db.storage.has('sponsors/y') && db.calls.remove.length === 0);
    }
    // Delete ok, remoção da imagem falha: aviso honesto.
    const { client, db } = clienteFalso({ rows: [linha], storage: { 'sponsors/y': logo() }, fail: { remove: true } });
    const res = await api.excluirPatrocinador(client, linha);
    ok('delete ok + imagem que fica gera aviso', /Registro excluído, mas a imagem/.test(res.aviso) &&
      db.rows.length === 0 && db.storage.has('sponsors/y'));
  }
  {
    // Signed URL que falha vira '' sem quebrar a lista.
    const { client } = clienteFalso({ fail: { signed: true } });
    const mapa = await api.assinarImagens(client, [{ id: 'a', image_path: 'sponsors/a' }, { id: 'b', image_path: null }]);
    ok('falha de signed URL vira placeholder', mapa.a === '' && mapa.b === '');
  }

  /* ---------- montar: demonstração sem rede ---------- */
  {
    let chamadasClient = 0;
    const el = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
    mod.montar(el, {
      esc: api.escPadrao, toast: () => {},
      isDemo: () => true, isAdmin: () => true, // mesmo "ADM" na demo: somente leitura
      user: () => ({ id: 'demo' }),
      client: async () => { chamadasClient++; throw new Error('rede proibida na demo'); },
      athleteId: async () => null,
      confirm: async () => true
    });
    await tick();
    ok('demo não chama client (sem rede)', chamadasClient === 0);
    ok('demo mostra exemplos rotulados', el.innerHTML.includes('Exemplo da demonstração') &&
      el.innerHTML.includes('somente leitura'));
    ok('demo sem formulário nem exclusão', !el.innerHTML.includes('data-sfpat-form') &&
      !el.innerHTML.includes('data-sfpat-excluir'));
  }

  /* ---------- montar: atleta, vazio, sem sessão, troca de conta ---------- */
  const ctxBase = (extra) => Object.assign({
    esc: api.escPadrao, toast: () => {}, isDemo: () => false,
    isAdmin: () => false, user: () => ({ id: 'atleta-1' }),
    athleteId: async () => 'atleta-uuid', confirm: async () => true
  }, extra);
  const elFalso = () => ({ innerHTML: '', querySelectorAll: () => [], querySelector: () => null });

  {
    const { client } = clienteFalso({
      rows: [
        { id: 'a', name: 'Ativo SA', description: '', link_url: 'https://ativo.example.com', image_path: null, active: true, sort_order: 1 },
        { id: 'b', name: 'Inativo SA', description: '', link_url: '', image_path: null, active: false, sort_order: 0 }
      ]
    });
    const el = elFalso();
    mod.montar(el, ctxBase({ client: async () => client }));
    await tick(30);
    ok('atleta vê ativo e não vê inativo nem formulário',
      el.innerHTML.includes('Ativo SA') && !el.innerHTML.includes('Inativo SA') &&
      !el.innerHTML.includes('data-sfpat-form'));
  }
  {
    const { client } = clienteFalso();
    const el = elFalso();
    mod.montar(el, ctxBase({ client: async () => client }));
    await tick(30);
    ok('estado vazio honesto sem patrocinador', el.innerHTML.includes('Ainda não há patrocinadores ativos'));
  }
  {
    const el = elFalso();
    mod.montar(el, ctxBase({ client: async () => null }));
    await tick(30);
    ok('sem sessão pede login, sem inventar dados', el.innerHTML.includes('Entre com a sua conta'));
  }
  {
    // Conta troca enquanto carrega: resultado da conta antiga é descartado.
    const { client } = clienteFalso({
      rows: [{ id: 'a', name: 'Da Conta Antiga', description: '', link_url: '', image_path: null, active: true, sort_order: 0 }]
    });
    let usuario = { id: 'conta-a' };
    const el = elFalso();
    mod.montar(el, ctxBase({
      user: () => usuario,
      client: async () => { await tick(25); return client; }
    }));
    usuario = { id: 'conta-b' };
    await tick(60);
    ok('troca de conta descarta o resultado antigo', !el.innerHTML.includes('Da Conta Antiga'));
  }

  /* ---------- convenções do arquivo ---------- */
  const fonte = fs.readFileSync(path.join(__dirname, 'sf-patrocinadores.js'), 'utf8');
  ok('CSS com prefixo próprio sfpat-', fonte.includes('.sfpat-card') && !/\.sf-module/.test(fonte));
  ok('sem seleção de texto, exceto campos de digitar',
    fonte.includes('user-select:none') && fonte.includes('.sfpat input,.sfpat textarea'));
  ok('sem alert/confirm nativos', !/\balert\s*\(/.test(fonte) && !/window\.confirm/.test(fonte));

  console.log(`\n${passed} testes passaram.`);
}

main().catch(err => {
  console.error('FALHOU:', err && err.stack || err);
  process.exit(1);
});

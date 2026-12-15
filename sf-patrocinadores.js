/* Santa Força — Patrocinadores (módulo de novidades sf-patrocinadores.js)
 *
 * Contrato (integração): registra em window.SF_NOVIDADES um item
 *   { id:'patrocinadores', titulo, descricao, icone, publico:'ambos',
 *     montar(el, ctx) }
 * ctx = { esc, toast, isAdmin(), isDemo(), user(),
 *         client: async () => supabase|null,
 *         athleteId: async () => uuid|null, confirm }
 *
 * Dados: public.sf_sponsors (criada pela integração — SQL no
 * RELATORIO-w4.md). Imagem/logo no bucket PRIVADO sf-team-media, caminho
 * sponsors/<uuid>, exibida por signed URL (1h, renovada antes de vencer e
 * ao falhar o carregamento), mesmo padrão da galeria/documentos
 * (modules-v21.js + sf-data-supabase.js: uploadPrivate/createSignedUrl/
 * removePrivate sobre o mesmo bucket).
 *
 * Regras honestas:
 *  - Demonstração (site): exemplos rotulados, SOMENTE leitura, sem rede
 *    (ctx.client nem é chamado).
 *  - Atleta vê só patrocinadores ativos; ADM vê todos e cadastra/edita/
 *    exclui. O RLS do servidor é a autoridade; o cliente só reflete.
 *  - Upload que falha NÃO cria registro. Registro que falha depois do
 *    upload tenta remover a imagem recém-enviada e avisa se ela ficou.
 *  - Excluir remove o registro e tenta remover a imagem; se a imagem
 *    ficar, o ADM é avisado (nada é dado como apagado sem confirmação).
 *  - Link só HTTPS válido (cliente e CHECK no SQL). Abre fora do app
 *    (target=_blank, rel=noopener noreferrer).
 *  - Escopo de conta: resultado de operação assíncrona é descartado se a
 *    conta trocar no meio (não pinta nem avisa na conta nova).
 *  - Sem patrocinador: estado vazio honesto, sem inventar parceiro.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  var TABLE = 'sf_sponsors';
  var BUCKET = 'sf-team-media';
  var SIGNED_TTL_SECONDS = 3600;          // igual à galeria/documentos
  var RENEW_BEFORE_MS = 5 * 60 * 1000;    // renova 5 min antes de vencer
  var MAX_IMAGE_BYTES = 5 * 1024 * 1024;  // logo: teto próprio (bucket: 50 MB)
  // Mesma lista de imagens do bucket sf-team-media (SVG NÃO é aceito lá).
  var IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

  /* ---------------- helpers puros ---------------- */

  function escPadrao(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function novoUuid() {
    try {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) { /* cai no gerador manual */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  /* Link do patrocinador: só HTTPS, com host de verdade, sem usuário/senha
   * embutidos (disfarce de destino) e sem espaços. Devolve a URL normalizada
   * ou null. Campo vazio é permitido (patrocinador sem site) e vira ''. */
  function validarLink(valor) {
    var texto = String(valor == null ? '' : valor).trim();
    if (!texto) return '';
    if (/\s/.test(texto)) return null;
    var url;
    try { url = new URL(texto); } catch (e) { return null; }
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    var host = url.hostname.toLowerCase();
    if (!host || (host.indexOf('.') === -1 && host !== 'localhost')) return null;
    if (!/^[a-z0-9.-]+$/.test(host) || host.indexOf('..') !== -1 ||
        host.charAt(0) === '.' || host.charAt(host.length - 1) === '.') return null;
    return url.href;
  }

  /* Valida o formulário. Devolve { erro } ou { dados } prontos p/ o banco. */
  function validarEntrada(entrada) {
    entrada = entrada || {};
    var nome = String(entrada.name == null ? '' : entrada.name).trim();
    if (!nome) return { erro: 'Informe o nome do patrocinador.' };
    if (nome.length > 80) return { erro: 'O nome deve ter até 80 caracteres.' };
    var descricao = String(entrada.description == null ? '' : entrada.description).trim();
    if (descricao.length > 300) return { erro: 'A descrição deve ter até 300 caracteres.' };
    var linkBruto = String(entrada.link_url == null ? '' : entrada.link_url).trim();
    var link = validarLink(linkBruto);
    if (link === null) {
      return { erro: 'Link inválido: use um endereço completo começando com https:// (ex.: https://www.empresa.com.br).' };
    }
    var ordem = entrada.sort_order;
    if (ordem === '' || ordem == null) ordem = 0;
    ordem = Number(ordem);
    if (!Number.isInteger(ordem) || ordem < -9999 || ordem > 9999) {
      return { erro: 'A ordem deve ser um número inteiro entre -9999 e 9999 (menor aparece primeiro).' };
    }
    return {
      dados: {
        name: nome,
        description: descricao,
        link_url: link,
        active: entrada.active !== false && entrada.active !== 'false' && entrada.active !== 0,
        sort_order: ordem
      }
    };
  }

  function validarImagem(arquivo) {
    if (!arquivo) return null; // imagem é opcional
    if (IMAGE_TYPES.indexOf(arquivo.type) === -1) {
      return 'Formato de imagem não aceito. Use JPG, PNG, WEBP ou GIF (SVG não é aceito no armazenamento).';
    }
    if (!arquivo.size || arquivo.size > MAX_IMAGE_BYTES) {
      return 'A imagem deve ter até 5 MB.';
    }
    return null;
  }

  /* Ordem de exibição: sort_order, depois cadastro mais antigo, depois nome.
   * Não altera o array recebido. */
  function ordenarPatrocinadores(linhas) {
    return (Array.isArray(linhas) ? linhas.slice() : []).sort(function (a, b) {
      var oa = Number(a && a.sort_order) || 0;
      var ob = Number(b && b.sort_order) || 0;
      if (oa !== ob) return oa - ob;
      var ca = String((a && a.created_at) || '');
      var cb = String((b && b.created_at) || '');
      if (ca !== cb) return ca < cb ? -1 : 1;
      return String((a && a.name) || '').localeCompare(String((b && b.name) || ''), 'pt-BR');
    });
  }

  function mensagemErro(erro, padrao) {
    var msg = erro && (erro.message || erro.error_description);
    return msg ? String(msg) : padrao;
  }

  /* ---------------- acesso a dados (cliente Supabase do ctx) ---------------- */

  async function listarPatrocinadores(client, opcoes) {
    opcoes = opcoes || {};
    var query = client.from(TABLE)
      .select('id,name,description,link_url,image_path,active,sort_order,created_by,created_at,updated_at')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (!opcoes.admin) query = query.eq('active', true); // atleta: só ativos (RLS reforça)
    var resp = await query;
    if (resp && resp.error) throw new Error(mensagemErro(resp.error, 'Não foi possível carregar os patrocinadores.'));
    return ordenarPatrocinadores((resp && resp.data) || []);
  }

  async function assinarImagem(client, caminho) {
    if (!caminho) return '';
    var resp = await client.storage.from(BUCKET).createSignedUrl(caminho, SIGNED_TTL_SECONDS);
    if (resp && resp.error) throw new Error(mensagemErro(resp.error, 'Não foi possível gerar o link da imagem.'));
    return (resp && resp.data && resp.data.signedUrl) || '';
  }

  /* Assina todas as imagens; falha individual vira '' (placeholder na tela,
   * nunca quebra a lista inteira). */
  async function assinarImagens(client, linhas) {
    var mapa = {};
    await Promise.all((linhas || []).map(async function (linha) {
      if (!linha.image_path) { mapa[linha.id] = ''; return; }
      try { mapa[linha.id] = await assinarImagem(client, linha.image_path); }
      catch (e) { mapa[linha.id] = ''; }
    }));
    return mapa;
  }

  async function removerImagem(client, caminho) {
    if (!caminho) return true;
    var resp = await client.storage.from(BUCKET).remove([caminho]);
    if (resp && resp.error) throw new Error(mensagemErro(resp.error, 'Não foi possível remover a imagem.'));
    return true;
  }

  /* Cria ou edita. Ordem que não deixa órfão silencioso:
   *  1) valida tudo ANTES de qualquer rede;
   *  2) se há imagem nova, sobe primeiro — se o upload falhar, nenhum
   *     registro é criado/alterado;
   *  3) grava o registro — se falhar, tenta apagar a imagem recém-subida
   *     e avisa no erro se ela ficou no armazenamento;
   *  4) na edição com imagem nova confirmada, tenta apagar a antiga e
   *     devolve aviso (não desfaz a edição já confirmada).
   * Retorna { linha, aviso } — aviso é texto p/ o ADM ou ''. */
  async function salvarPatrocinador(client, entrada, opcoes) {
    opcoes = opcoes || {};
    // Guardia do dono original (uid+papel capturados na tela): troca de
    // conta/rebaixamento entre upload e gravacao aborta sem escrever
    // sob a sessao nova. Sem guardia (teste/uso direto), segue como antes.
    var podeEscrever = function () {
      return typeof opcoes.guardia !== 'function' || !!opcoes.guardia();
    };
    var erroContaMudou = function () {
      return new Error('A conta mudou (ou perdeu a permissão) antes de concluir. Nada foi salvo; confira a tela e tente de novo com a conta atual.');
    };
    var existente = opcoes.existente || null;
    var arquivo = opcoes.arquivo || null;

    var validacao = validarEntrada(entrada);
    if (validacao.erro) throw new Error(validacao.erro);
    var erroImagem = validarImagem(arquivo);
    if (erroImagem) throw new Error(erroImagem);

    var dados = validacao.dados;
    var novoCaminho = null;

    if (arquivo) {
      if (!podeEscrever()) throw erroContaMudou();
      novoCaminho = 'sponsors/' + (opcoes.uuidFn ? opcoes.uuidFn() : novoUuid());
      var up = await client.storage.from(BUCKET).upload(novoCaminho, arquivo, {
        contentType: arquivo.type,
        upsert: false
      });
      if (up && up.error) {
        throw new Error('A imagem não foi enviada (' +
          mensagemErro(up.error, 'falha no envio') +
          '). Nada foi cadastrado; tente de novo.');
      }
      if (up && up.data && up.data.path) novoCaminho = up.data.path;
    }

    var registro = {
      name: dados.name,
      description: dados.description,
      link_url: dados.link_url,
      active: dados.active,
      sort_order: dados.sort_order,
      image_path: novoCaminho || (existente ? (existente.image_path || null) : null),
      updated_at: new Date().toISOString()
    };

    var linha;
    try {
      if (!podeEscrever()) {
        // Imagem ja subiu, mas limpar sob a sessao nova e proibido:
        // avisa o caminho p/ remocao manual em vez de fingir limpeza.
        throw new Error('A conta mudou (ou perdeu a permissão) durante o envio. O cadastro não foi salvo' +
          (novoCaminho ? ' e a imagem enviada (' + novoCaminho + ') ficou no armazenamento; avise o responsável técnico para apagá-la.' : '.'));
      }
      var resp;
      if (existente && existente.id) {
        resp = await client.from(TABLE).update(registro).eq('id', existente.id).select().single();
      } else {
        registro.id = opcoes.uuidFn ? opcoes.uuidFn() : novoUuid();
        if (opcoes.userId) registro.created_by = opcoes.userId;
        resp = await client.from(TABLE).insert(registro).select().single();
      }
      if (resp && resp.error) throw resp.error;
      linha = (resp && resp.data) || Object.assign({}, registro);
    } catch (erro) {
      if (/^A conta mudou/.test(erro && erro.message || '')) throw erro;
      var detalhe = mensagemErro(erro, 'o servidor não confirmou o cadastro');
      if (novoCaminho && !podeEscrever()) {
        throw new Error('Não foi possível salvar o patrocinador (' + detalhe +
          ') e a conta mudou antes da limpeza: a imagem enviada (' + novoCaminho +
          ') ficou no armazenamento. Avise o responsável técnico para apagá-la.');
      }
      if (novoCaminho) {
        try {
          await removerImagem(client, novoCaminho);
          throw new Error('Não foi possível salvar o patrocinador (' + detalhe +
            '). A imagem enviada foi removida; nada ficou cadastrado.');
        } catch (erroLimpeza) {
          if (erroLimpeza && /nada ficou cadastrado/.test(erroLimpeza.message || '')) throw erroLimpeza;
          throw new Error('Não foi possível salvar o patrocinador (' + detalhe +
            ') e a imagem enviada (' + novoCaminho + ') não pôde ser removida do armazenamento. ' +
            'Avise o responsável técnico para apagá-la.');
        }
      }
      throw new Error('Não foi possível salvar o patrocinador (' + detalhe + '). Nada foi alterado.');
    }

    var aviso = '';
    if (novoCaminho && existente && existente.image_path && existente.image_path !== novoCaminho && !podeEscrever()) {
      aviso = 'Patrocinador salvo, mas a conta mudou antes da limpeza e a imagem antiga (' +
        existente.image_path + ') não foi removida do armazenamento.';
    } else if (novoCaminho && existente && existente.image_path && existente.image_path !== novoCaminho) {
      try { await removerImagem(client, existente.image_path); }
      catch (e) {
        aviso = 'Patrocinador salvo, mas a imagem antiga (' + existente.image_path +
          ') não pôde ser removida do armazenamento.';
      }
    }
    return { linha: linha, aviso: aviso };
  }

  /* Exclui o registro e tenta remover a imagem. Se o registro não sair
   * (erro ou 0 linhas por RLS), a imagem NÃO é tocada. Retorna { aviso }. */
  async function excluirPatrocinador(client, linha, opcoes) {
    opcoes = opcoes || {};
    var podeEscrever = function () {
      return typeof opcoes.guardia !== 'function' || !!opcoes.guardia();
    };
    if (!linha || !linha.id) throw new Error('Patrocinador inválido para exclusão.');
    if (!podeEscrever()) {
      throw new Error('A conta mudou (ou perdeu a permissão) antes de excluir. Nada foi apagado.');
    }
    var resp = await client.from(TABLE).delete().eq('id', linha.id).select();
    if (resp && resp.error) {
      throw new Error('Não foi possível excluir (' +
        mensagemErro(resp.error, 'o servidor recusou') + '). Nada foi apagado.');
    }
    if (Array.isArray(resp && resp.data) && resp.data.length === 0) {
      throw new Error('O servidor não confirmou a exclusão (registro não encontrado ou sem permissão). Nada foi apagado.');
    }
    var aviso = '';
    if (linha.image_path && !podeEscrever()) {
      aviso = 'Registro excluído, mas a conta mudou antes da limpeza e a imagem (' +
        linha.image_path + ') não foi removida do armazenamento.';
    } else if (linha.image_path) {
      try { await removerImagem(client, linha.image_path); }
      catch (e) {
        aviso = 'Registro excluído, mas a imagem (' + linha.image_path +
          ') não pôde ser removida do armazenamento.';
      }
    }
    return { aviso: aviso };
  }

  /* ---------------- exemplos da demonstração (sem rede) ---------------- */

  var EXEMPLOS_DEMO = [
    {
      id: 'demo-patrocinador-1', name: 'Padaria Exemplo do Bairro',
      description: 'Patrocinador de exemplo da demonstração: apoiaria o lanche dos treinos.',
      link_url: 'https://example.com', image_path: null, active: true,
      sort_order: 1, created_at: '2026-01-01T00:00:00.000Z', demo: true
    },
    {
      id: 'demo-patrocinador-2', name: 'Material Esportivo Exemplo',
      description: 'Exemplo somente leitura: na conta real, aqui aparecem os patrocinadores cadastrados pelo ADM.',
      link_url: 'https://example.com', image_path: null, active: true,
      sort_order: 2, created_at: '2026-01-02T00:00:00.000Z', demo: true
    }
  ];

  /* ---------------- apresentação ---------------- */

  var CSS = [
    '.sfpat{box-sizing:border-box;width:100%;max-width:100%;color:#fff;',
    'font-family:inherit;-webkit-user-select:none;user-select:none}',
    '.sfpat *{box-sizing:border-box;max-width:100%}',
    '.sfpat input,.sfpat textarea{-webkit-user-select:text;user-select:text}',
    '.sfpat-note{background:#161616;border:1px solid #333;border-left:4px solid #d92323;',
    'border-radius:12px;padding:10px 12px;font-size:.9rem;line-height:1.45;margin:0 0 12px}',
    '.sfpat-bar{display:flex;gap:8px;align-items:center;justify-content:space-between;',
    'flex-wrap:wrap;margin:0 0 12px}',
    '.sfpat-bar h3{margin:0;font-size:1.05rem}',
    '.sfpat-btn{appearance:none;border:1px solid #444;background:#1c1c1c;color:#fff;',
    'border-radius:999px;padding:8px 14px;font-size:.9rem;cursor:pointer;min-height:40px}',
    '.sfpat-btn:active{transform:scale(.98)}',
    '.sfpat-btn-main{background:#d92323;border-color:#d92323;font-weight:700}',
    '.sfpat-btn-danger{background:transparent;border-color:#d92323;color:#ff6b6b}',
    '.sfpat-btn[disabled]{opacity:.55;cursor:wait}',
    '.sfpat-grid{display:grid;grid-template-columns:1fr;gap:12px}',
    '@media(min-width:560px){.sfpat-grid{grid-template-columns:1fr 1fr}}',
    '.sfpat-card{background:#111;border:1px solid #2c2c2c;border-radius:16px;',
    'padding:14px;display:flex;flex-direction:column;gap:8px;overflow:hidden}',
    '.sfpat-card-inativo{opacity:.65;border-style:dashed}',
    '.sfpat-logo{width:100%;height:120px;border-radius:12px;background:#fff;',
    'display:flex;align-items:center;justify-content:center;overflow:hidden}',
    '.sfpat-logo img{width:100%;height:100%;object-fit:contain;display:block}',
    '.sfpat-logo-sem{font-size:2.4rem;font-weight:800;color:#d92323;background:#1c1c1c;',
    'width:100%;height:100%;display:flex;align-items:center;justify-content:center}',
    '.sfpat-nome{margin:0;font-size:1.05rem;overflow-wrap:anywhere}',
    '.sfpat-desc{margin:0;color:#d8d8d8;font-size:.92rem;line-height:1.45;overflow-wrap:anywhere}',
    '.sfpat-link{color:#ff5252;font-weight:700;text-decoration:none;overflow-wrap:anywhere}',
    '.sfpat-badge{display:inline-block;background:#d92323;color:#fff;border-radius:999px;',
    'padding:2px 10px;font-size:.72rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase}',
    '.sfpat-badge-cinza{background:#333;color:#eee}',
    '.sfpat-acoes{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}',
    '.sfpat-vazio{background:#111;border:1px dashed #444;border-radius:16px;',
    'padding:22px 16px;text-align:center;color:#d8d8d8;line-height:1.5}',
    '.sfpat-form{background:#111;border:1px solid #2c2c2c;border-radius:16px;',
    'padding:14px;display:flex;flex-direction:column;gap:10px;margin:0 0 14px}',
    '.sfpat-form h3{margin:0;font-size:1rem}',
    '.sfpat-campo{display:flex;flex-direction:column;gap:4px;font-size:.88rem;color:#eee}',
    '.sfpat-campo input,.sfpat-campo textarea{width:100%;background:#1c1c1c;color:#fff;',
    'border:1px solid #444;border-radius:10px;padding:10px;font-size:1rem;font-family:inherit}',
    '.sfpat-campo input[type=file]{padding:8px;font-size:.9rem}',
    '.sfpat-linha{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end}',
    '.sfpat-linha .sfpat-campo{flex:1 1 120px}',
    '.sfpat-check{display:flex;gap:10px;align-items:center;font-size:.95rem;min-height:44px;cursor:pointer}',
    '.sfpat-check input{appearance:none;width:26px;height:26px;flex:0 0 auto;margin:0;',
    'border:2px solid #666;border-radius:7px;background:#1c1c1c;cursor:pointer;position:relative}',
    '.sfpat-check input:checked{background:#d92323;border-color:#d92323}',
    '.sfpat-check input:checked::after{content:"";position:absolute;left:7px;top:3px;',
    'width:7px;height:13px;border:solid #fff;border-width:0 3px 3px 0;transform:rotate(42deg)}',
    '.sfpat-status{font-size:.9rem;line-height:1.45;min-height:1.2em}',
    '.sfpat-status-erro{color:#ff8a8a}'
  ].join('');

  function injetarCss() {
    if (typeof document === 'undefined' || !document.createElement) return;
    if (document.getElementById && document.getElementById('sfpat-style')) return;
    var style = document.createElement('style');
    style.id = 'sfpat-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  var ICONE = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>' +
    '<path d="M18.4 5.6a9 9 0 0 1 0 12.8"/></svg>';

  function inicial(nome) {
    var m = String(nome || '').match(/[\p{L}\p{N}]/u);
    return m ? m[0].toUpperCase() : '?';
  }

  /* HTML de um cartão. escFn é o esc() do app (ctx.esc). */
  function cartaoHtml(linha, urlImagem, opcoes) {
    opcoes = opcoes || {};
    var esc = opcoes.esc || escPadrao;
    var link = validarLink(linha.link_url);
    var partes = [];
    partes.push('<article class="sfpat-card' + (linha.active ? '' : ' sfpat-card-inativo') + '">');
    partes.push('<div class="sfpat-logo">');
    if (urlImagem) {
      partes.push('<img data-sfpat-img="' + esc(linha.id) + '" src="' + esc(urlImagem) +
        '" alt="Logo de ' + esc(linha.name) + '" loading="lazy">');
    } else {
      partes.push('<div class="sfpat-logo-sem" aria-hidden="true">' + esc(inicial(linha.name)) + '</div>');
    }
    partes.push('</div>');
    if (linha.demo) partes.push('<span class="sfpat-badge">Exemplo da demonstração</span>');
    if (opcoes.admin && !linha.active) partes.push('<span class="sfpat-badge sfpat-badge-cinza">Inativo — atletas não veem</span>');
    partes.push('<h4 class="sfpat-nome">' + esc(linha.name) + '</h4>');
    if (linha.description) partes.push('<p class="sfpat-desc">' + esc(linha.description) + '</p>');
    if (link) {
      partes.push('<a class="sfpat-link" href="' + esc(link) + '" target="_blank" ' +
        'rel="noopener noreferrer">Visitar site do patrocinador ↗</a>');
    }
    if (opcoes.admin && !linha.demo) {
      partes.push('<div class="sfpat-acoes">' +
        '<button type="button" class="sfpat-btn" data-sfpat-editar="' + esc(linha.id) + '">Editar</button>' +
        '<button type="button" class="sfpat-btn sfpat-btn-danger" data-sfpat-excluir="' + esc(linha.id) + '">Excluir</button>' +
        '</div>');
    }
    partes.push('</article>');
    return partes.join('');
  }

  /* ---------------- montagem ---------------- */

  function montar(el, ctx) {
    ctx = ctx || {};
    var esc = typeof ctx.esc === 'function' ? ctx.esc : escPadrao;
    var toast = typeof ctx.toast === 'function' ? ctx.toast : function () {};
    var seguro = function (fn, padrao) {
      try { return typeof fn === 'function' ? fn() : padrao; } catch (e) { return padrao; }
    };
    var ehDemo = function () { return !!seguro(ctx.isDemo, false); };
    var ehAdmin = function () { return !ehDemo() && !!seguro(ctx.isAdmin, false); };
    var escopo = function () {
      if (ehDemo()) return 'demo';
      var u = seguro(ctx.user, null);
      if (!u) return 'sem-conta';
      // Papel no escopo: rebaixamento do mesmo uid invalida acao em voo.
      return String(u.id || u.email || 'conta') + '|' + (ehAdmin() ? 'admin' : 'atleta');
    };

    injetarCss();

    var estado = {
      linhas: [], assinadas: {}, carregando: true, erro: '',
      editandoId: null, ocupado: false, geracao: 0, timer: null,
      escopoAtual: escopo()
    };

    function vigente(geracao, escopoCapturado) {
      return geracao === estado.geracao && escopoCapturado === escopo();
    }

    function agendarRenovacao() {
      if (estado.timer) clearTimeout(estado.timer);
      estado.timer = null;
      if (ehDemo() || !estado.linhas.some(function (l) { return l.image_path; })) return;
      var geracao = estado.geracao;
      var escopoCapturado = escopo();
      estado.timer = setTimeout(function () {
        renovarAssinadas(geracao, escopoCapturado).catch(function () {});
      }, Math.max(1000, SIGNED_TTL_SECONDS * 1000 - RENEW_BEFORE_MS));
      if (estado.timer && estado.timer.unref) estado.timer.unref();
    }

    async function renovarAssinadas(geracao, escopoCapturado) {
      if (!vigente(geracao, escopoCapturado)) return;
      var client = await ctx.client();
      if (!client || !vigente(geracao, escopoCapturado)) return;
      var novas = await assinarImagens(client, estado.linhas);
      if (!vigente(geracao, escopoCapturado)) return; // conta trocou: descarta
      estado.assinadas = novas;
      // Troca só o src das imagens: não re-renderiza (formulário do ADM
      // em preenchimento não pode ser apagado pela renovação).
      var imgs = el.querySelectorAll ? el.querySelectorAll('img[data-sfpat-img]') : [];
      Array.prototype.forEach.call(imgs, function (img) {
        var url = novas[img.getAttribute('data-sfpat-img')];
        if (url && img.getAttribute('src') !== url) {
          img.removeAttribute('data-sfpat-retentou');
          img.setAttribute('src', url);
        }
      });
      agendarRenovacao();
    }

    function formularioHtml() {
      var editando = estado.linhas.filter(function (l) { return l.id === estado.editandoId; })[0] || null;
      return '<form class="sfpat-form" data-sfpat-form novalidate>' +
        '<h3>' + (editando ? 'Editar patrocinador' : 'Cadastrar patrocinador') + '</h3>' +
        '<label class="sfpat-campo">Nome *' +
          '<input name="name" maxlength="80" required autocomplete="off" value="' +
          esc(editando ? editando.name : '') + '" placeholder="Ex.: Padaria do Bairro"></label>' +
        '<label class="sfpat-campo">Descrição' +
          '<textarea name="description" rows="2" maxlength="300" placeholder="Como esse patrocinador apoia o Santa Força">' +
          esc(editando ? (editando.description || '') : '') + '</textarea></label>' +
        '<label class="sfpat-campo">Link do site (https://)' +
          '<input name="link_url" type="url" inputmode="url" autocomplete="off" value="' +
          esc(editando ? (editando.link_url || '') : '') + '" placeholder="https://www.empresa.com.br"></label>' +
        '<label class="sfpat-campo">' + (editando && editando.image_path
            ? 'Trocar imagem/logo (opcional — vazio mantém a atual)'
            : 'Imagem/logo (opcional, JPG/PNG/WEBP/GIF até 5 MB)') +
          '<input name="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>' +
        '<div class="sfpat-linha">' +
          '<label class="sfpat-campo">Ordem (menor primeiro)' +
            '<input name="sort_order" type="number" step="1" min="-9999" max="9999" value="' +
            esc(editando ? String(editando.sort_order || 0) : '0') + '"></label>' +
          '<label class="sfpat-check"><input name="active" type="checkbox"' +
            (!editando || editando.active ? ' checked' : '') + '> Ativo (atletas veem)</label>' +
        '</div>' +
        '<p class="sfpat-status" data-sfpat-status role="status"></p>' +
        '<div class="sfpat-acoes">' +
          '<button type="submit" class="sfpat-btn sfpat-btn-main" data-sfpat-salvar>' +
            (editando ? 'Salvar alterações' : 'Cadastrar') + '</button>' +
          (editando ? '<button type="button" class="sfpat-btn" data-sfpat-cancelar>Cancelar edição</button>' : '') +
        '</div></form>';
    }

    function render() {
      var admin = ehAdmin();
      var demo = ehDemo();
      var html = '<section class="sfpat" aria-label="Patrocinadores do Santa Força">';
      if (demo) {
        html += '<p class="sfpat-note">Demonstração somente leitura: os patrocinadores abaixo são ' +
          'exemplos. Na conta real aparecem os parceiros cadastrados pela administração.</p>';
      } else if (admin) {
        html += formularioHtml();
      }
      html += '<div class="sfpat-bar"><h3>Quem apoia o Santa Força</h3>' +
        (demo ? '' : '<button type="button" class="sfpat-btn" data-sfpat-atualizar>Atualizar</button>') +
        '</div>';
      if (estado.carregando) {
        html += '<div class="sfpat-vazio">Carregando patrocinadores…</div>';
      } else if (estado.erro) {
        html += '<div class="sfpat-vazio">' + esc(estado.erro) +
          '<br><br><button type="button" class="sfpat-btn" data-sfpat-atualizar>Tentar de novo</button></div>';
      } else if (!estado.linhas.length) {
        html += '<div class="sfpat-vazio">' + (admin
          ? 'Nenhum patrocinador cadastrado ainda. Use o formulário acima para cadastrar o primeiro.'
          : 'Ainda não há patrocinadores ativos cadastrados. Quando um parceiro apoiar o Santa Força, ele aparece aqui.') +
          '</div>';
      } else {
        html += '<div class="sfpat-grid">' + estado.linhas.map(function (linha) {
          return cartaoHtml(linha, estado.assinadas[linha.id] || '', { esc: esc, admin: admin });
        }).join('') + '</div>';
      }
      html += '</section>';
      el.innerHTML = html;
      ligarEventos();
    }

    function definirStatus(texto, ehErro) {
      var alvo = el.querySelector ? el.querySelector('[data-sfpat-status]') : null;
      if (alvo) {
        alvo.textContent = texto || '';
        alvo.className = 'sfpat-status' + (ehErro ? ' sfpat-status-erro' : '');
      }
    }

    function ligarEventos() {
      if (!el.querySelectorAll) return;
      Array.prototype.forEach.call(el.querySelectorAll('[data-sfpat-atualizar]'), function (btn) {
        btn.addEventListener('click', function () { carregar(); });
      });
      Array.prototype.forEach.call(el.querySelectorAll('[data-sfpat-editar]'), function (btn) {
        btn.addEventListener('click', function () {
          estado.editandoId = btn.getAttribute('data-sfpat-editar');
          render();
          var form = el.querySelector('[data-sfpat-form]');
          if (form && form.scrollIntoView) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
      Array.prototype.forEach.call(el.querySelectorAll('[data-sfpat-excluir]'), function (btn) {
        btn.addEventListener('click', function () {
          excluir(btn.getAttribute('data-sfpat-excluir'));
        });
      });
      Array.prototype.forEach.call(el.querySelectorAll('img[data-sfpat-img]'), function (img) {
        img.addEventListener('error', function () {
          // Signed URL vencida/revogada: renova uma vez antes de desistir.
          if (img.getAttribute('data-sfpat-retentou')) return;
          img.setAttribute('data-sfpat-retentou', '1');
          renovarAssinadas(estado.geracao, escopo()).catch(function () {});
        });
      });
      var cancelar = el.querySelector ? el.querySelector('[data-sfpat-cancelar]') : null;
      if (cancelar) cancelar.addEventListener('click', function () {
        estado.editandoId = null;
        render();
      });
      var form = el.querySelector ? el.querySelector('[data-sfpat-form]') : null;
      if (form) form.addEventListener('submit', function (evento) {
        evento.preventDefault();
        salvar(form);
      });
    }

    async function carregar() {
      var geracao = ++estado.geracao;
      var escopoCapturado = escopo();
      estado.escopoAtual = escopoCapturado;
      if (ehDemo()) {
        // Sem rede: nem ctx.client() é chamado na demonstração.
        estado.linhas = ordenarPatrocinadores(EXEMPLOS_DEMO);
        estado.assinadas = {};
        estado.carregando = false;
        estado.erro = '';
        render();
        return;
      }
      estado.carregando = true;
      estado.erro = '';
      render();
      try {
        var client = await ctx.client();
        if (!vigente(geracao, escopoCapturado)) return;
        if (!client) {
          estado.linhas = [];
          estado.erro = 'Entre com a sua conta para ver os patrocinadores do Santa Força.';
          estado.carregando = false;
          render();
          return;
        }
        var linhas = await listarPatrocinadores(client, { admin: ehAdmin() });
        if (!vigente(geracao, escopoCapturado)) return;
        var assinadas = await assinarImagens(client, linhas);
        if (!vigente(geracao, escopoCapturado)) return;
        estado.linhas = linhas;
        estado.assinadas = assinadas;
        estado.carregando = false;
        render();
        agendarRenovacao();
      } catch (erro) {
        if (!vigente(geracao, escopoCapturado)) return;
        estado.carregando = false;
        estado.erro = 'Não foi possível carregar os patrocinadores (' +
          mensagemErro(erro, 'falha de conexão') + '). Verifique a internet e tente de novo.';
        render();
      }
    }

    async function salvar(form) {
      if (estado.ocupado || ehDemo() || !ehAdmin()) return;
      var campo = function (nome) {
        var alvo = form.querySelector('[name="' + nome + '"]');
        return alvo ? alvo.value : '';
      };
      var entrada = {
        name: campo('name'),
        description: campo('description'),
        link_url: campo('link_url'),
        sort_order: campo('sort_order'),
        active: !!(form.querySelector('[name="active"]') || {}).checked
      };
      var inputImagem = form.querySelector('[name="image"]');
      var arquivo = inputImagem && inputImagem.files && inputImagem.files[0]
        ? inputImagem.files[0] : null;
      var existente = estado.linhas.filter(function (l) { return l.id === estado.editandoId; })[0] || null;

      // Valida antes de qualquer rede: link inválido não sobe imagem.
      var validacao = validarEntrada(entrada);
      var erroImagem = validarImagem(arquivo);
      if (validacao.erro || erroImagem) {
        definirStatus(validacao.erro || erroImagem, true);
        toast(validacao.erro || erroImagem);
        return;
      }

      var geracao = estado.geracao;
      var escopoCapturado = escopo();
      var usuario = seguro(ctx.user, null);
      estado.ocupado = true;
      definirStatus(arquivo ? 'Enviando imagem e salvando…' : 'Salvando…', false);
      var btn = form.querySelector('[data-sfpat-salvar]');
      if (btn) btn.disabled = true;
      try {
        var client = await ctx.client();
        if (!client) throw new Error('Sessão indisponível. Entre de novo e tente outra vez; nada foi salvo.');
        if (!vigente(geracao, escopoCapturado)) return; // trocou ao obter cliente: nao escreve
        var resultado = await salvarPatrocinador(client, entrada, {
          existente: existente,
          arquivo: arquivo,
          userId: usuario && usuario.id ? usuario.id : null,
          guardia: function () { return vigente(geracao, escopoCapturado); }
        });
        if (!vigente(geracao, escopoCapturado)) return; // conta trocou: descarta
        estado.editandoId = null;
        toast(resultado.aviso || (existente
          ? 'Patrocinador atualizado.'
          : 'Patrocinador cadastrado.'));
        await carregar();
      } catch (erro) {
        if (!vigente(geracao, escopoCapturado)) return;
        definirStatus(mensagemErro(erro, 'Não foi possível salvar.'), true);
        toast(mensagemErro(erro, 'Não foi possível salvar o patrocinador.'));
      } finally {
        estado.ocupado = false;
        if (btn && vigente(geracao, escopoCapturado)) btn.disabled = false;
      }
    }

    async function excluir(id) {
      if (estado.ocupado || ehDemo() || !ehAdmin()) return;
      var linha = estado.linhas.filter(function (l) { return l.id === id; })[0];
      if (!linha) return;
      var geracao = estado.geracao;
      var escopoCapturado = escopo();
      var confirmado = false;
      if (typeof ctx.confirm === 'function') {
        try {
          confirmado = !!(await ctx.confirm(
            'Excluir o patrocinador "' + linha.name + '"? O cadastro e a imagem serão removidos.',
            { title: 'Excluir patrocinador', confirmText: 'Excluir', cancelText: 'Cancelar', danger: true }
          ));
        } catch (e) { confirmado = false; }
      }
      if (!confirmado || !vigente(geracao, escopoCapturado)) return;
      estado.ocupado = true;
      try {
        var client = await ctx.client();
        if (!client) throw new Error('Sessão indisponível. Entre de novo e tente outra vez; nada foi apagado.');
        if (!vigente(geracao, escopoCapturado)) return; // trocou ao obter cliente: nao apaga
        var resultado = await excluirPatrocinador(client, linha, {
          guardia: function () { return vigente(geracao, escopoCapturado); }
        });
        if (!vigente(geracao, escopoCapturado)) return;
        if (estado.editandoId === id) estado.editandoId = null;
        toast(resultado.aviso || 'Patrocinador excluído.');
        await carregar();
      } catch (erro) {
        if (!vigente(geracao, escopoCapturado)) return;
        toast(mensagemErro(erro, 'Não foi possível excluir o patrocinador.'));
      } finally {
        estado.ocupado = false;
      }
    }

    carregar();
    // Devolvido p/ integração/teste poder recarregar sem remontar.
    return { recarregar: carregar };
  }

  /* ---------------- registro no contrato ---------------- */

  var modulo = {
    id: 'patrocinadores',
    titulo: 'Patrocinadores',
    descricao: 'Quem apoia o Santa Força: parceiros, logos e links oficiais.',
    icone: ICONE,
    publico: 'ambos',
    montar: montar
  };

  root.SF_NOVIDADES = Array.isArray(root.SF_NOVIDADES) ? root.SF_NOVIDADES : [];
  if (!root.SF_NOVIDADES.some(function (m) { return m && m.id === modulo.id; })) {
    root.SF_NOVIDADES.push(modulo);
  }

  var api = {
    modulo: modulo,
    validarLink: validarLink,
    validarEntrada: validarEntrada,
    validarImagem: validarImagem,
    ordenarPatrocinadores: ordenarPatrocinadores,
    listarPatrocinadores: listarPatrocinadores,
    salvarPatrocinador: salvarPatrocinador,
    excluirPatrocinador: excluirPatrocinador,
    assinarImagem: assinarImagem,
    assinarImagens: assinarImagens,
    cartaoHtml: cartaoHtml,
    escPadrao: escPadrao,
    EXEMPLOS_DEMO: EXEMPLOS_DEMO,
    TABLE: TABLE, BUCKET: BUCKET, SIGNED_TTL_SECONDS: SIGNED_TTL_SECONDS
  };
  root.SF_PATROCINADORES = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

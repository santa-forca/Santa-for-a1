/* Santa Força — Desafios de treino (agente 5/6)
 * Contrato SF_NOVIDADES: window.SF_NOVIDADES.push({id:'desafios',titulo,
 * descricao,icone,publico:'ambos',montar(el,ctx)}).
 * ctx = {esc,toast,isAdmin(),isDemo(),user(),client:async()=>supabase|null,
 *        athleteId:async()=>uuid|null,confirm(msg)=>boolean|Promise<boolean>}
 * Tabelas (criadas pela integração — ver RELATORIO-w5.md):
 *   public.sf_challenges(id,title,description,goal,unit,ends_at,active,
 *                        created_by,created_at,updated_at)
 *   public.sf_challenge_progress(id,challenge_id,athlete_id,progress,
 *                        completed_at,updated_at,unique(challenge_id,athlete_id))
 * Regras:
 *  - ADM cria/edita/exclui/ativa-desativa desafio e vê o progresso de todos.
 *  - Atleta registra o PRÓPRIO progresso (somar ou definir/corrigir o total)
 *    só em desafio ativo e dentro do prazo (o dia do prazo ainda vale).
 *  - Progresso nunca passa da meta: ao atingir, trava na meta e grava
 *    completed_at (selo de conquista). Corrigir para baixo é permitido
 *    ANTES de concluir; depois de concluído o atleta não mexe mais —
 *    só o ADM desfaz (informando um progresso abaixo da meta).
 *  - Prazo vencido: desafio aparece como encerrado e não aceita progresso.
 *  - Demonstração (site): exemplos rotulados, somente leitura, sem rede.
 * Selo p/ o perfil: window.SF_DESAFIOS_SELOS(athleteId)
 *   -> Promise<[{titulo,concluido_em}]> (integração liga no perfil).
 */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;
  if (root.__SF_DESAFIOS__) return;
  root.__SF_DESAFIOS__ = true;

  const escPadrao = v => String(v ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- helpers puros (testáveis) ---------------- */
  const parseNumero = v => {
    if (typeof v === 'number') return v;
    const s = String(v ?? '').trim().replace(/\s+/g, '').replace(',', '.');
    if (!s) return NaN;
    return Number(s);
  };
  const fmtNum = v => {
    const n = parseNumero(v);
    if (!Number.isFinite(n)) return '0';
    return n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  };
  const hojeISO = (agora) => {
    let ms;
    if (agora != null) ms = agora instanceof Date ? agora.getTime() : Number(agora);
    else { try { ms = root.SF_SERVER_NOW_MS ? root.SF_SERVER_NOW_MS() : Date.now(); } catch { ms = Date.now(); } }
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const dataISO = v => {
    const s = String(v ?? '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const dataValida = s => {
    if (!dataISO(s)) return false;
    const [a, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(a, m - 1, d));
    return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  const fmtData = v => {
    const s = dataISO(v);
    if (!s) return 'sem prazo';
    const [a, m, d] = s.split('-');
    return `${d}/${m}/${a}`;
  };
  const fmtDataHora = v => {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d)) return fmtData(v);
    return d.toLocaleDateString('pt-BR') + ' ' +
      d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };
  // Prazo é inclusivo: no dia de ends_at ainda dá para registrar.
  const encerrado = (desafio, hoje) => {
    const fim = dataISO(desafio?.ends_at);
    return !!fim && fim < (hoje || hojeISO());
  };
  const vigente = (desafio, hoje) => !!desafio?.active && !encerrado(desafio, hoje);

  function validarDesafio(dados) {
    const titulo = String(dados?.title ?? dados?.titulo ?? '').trim();
    const descricao = String(dados?.description ?? dados?.descricao ?? '').trim();
    const meta = parseNumero(dados?.goal ?? dados?.meta);
    const unidade = String(dados?.unit ?? dados?.unidade ?? '').trim();
    const prazo = dataISO(dados?.ends_at ?? dados?.prazo);
    if (!titulo) return { erro: 'Informe o título do desafio.' };
    if (titulo.length > 90) return { erro: 'Título muito longo (máximo 90 caracteres).' };
    if (descricao.length > 600) return { erro: 'Descrição muito longa (máximo 600 caracteres).' };
    if (!Number.isFinite(meta) || meta <= 0) return { erro: 'A meta precisa ser um número maior que zero.' };
    if (meta > 1000000) return { erro: 'Meta grande demais. Confira o valor.' };
    if (!unidade) return { erro: 'Informe a unidade da meta (ex.: arremessos, minutos, voltas).' };
    if (unidade.length > 30) return { erro: 'Unidade muito longa (máximo 30 caracteres).' };
    if (!dataValida(prazo)) return { erro: 'Informe uma data de prazo válida.' };
    return {
      valor: {
        title: titulo, description: descricao, goal: meta, unit: unidade,
        ends_at: prazo, active: dados?.active !== false && dados?.ativo !== false
      }
    };
  }

  /* Calcula o novo progresso. modo 'somar' (incremento > 0) ou 'definir'
   * (total >= 0, permite corrigir para baixo antes de concluir).
   * Retorna {progress, completed_at, concluiuAgora} ou {erro}. */
  function calcularProgresso({ desafio, atual, modo, valor, hoje, agoraISO }) {
    const meta = parseNumero(desafio?.goal);
    if (!Number.isFinite(meta) || meta <= 0) return { erro: 'Desafio sem meta válida.' };
    if (!desafio?.active) return { erro: 'Este desafio está desativado e não aceita progresso.' };
    if (encerrado(desafio, hoje)) return { erro: 'Prazo encerrado: este desafio não aceita mais progresso.' };
    if (atual?.completed_at) {
      return { erro: 'Desafio já concluído: o progresso não pode ser alterado pelo atleta. Só a administração pode desfazer a conclusão.' };
    }
    const anterior = Math.max(0, parseNumero(atual?.progress) || 0);
    const v = parseNumero(valor);
    if (!Number.isFinite(v)) return { erro: 'Informe um número válido.' };
    let novo;
    if (modo === 'definir') {
      if (v < 0) return { erro: 'O progresso não pode ser negativo.' };
      novo = v;
    } else {
      if (v <= 0) return { erro: 'Para somar, informe um valor maior que zero. Para corrigir o total, use "Definir total".' };
      novo = anterior + v;
    }
    const travado = Math.min(novo, meta); // nunca passa da meta
    const concluiu = travado >= meta;
    return {
      progress: travado,
      completed_at: concluiu ? (agoraISO || new Date().toISOString()) : null,
      concluiuAgora: concluiu,
      passouDaMeta: novo > meta
    };
  }

  /* Desfazer conclusão (só ADM): exige novo progresso abaixo da meta. */
  function validarDesfazer({ desafio, valor }) {
    const meta = parseNumero(desafio?.goal);
    const v = parseNumero(valor);
    if (!Number.isFinite(v) || v < 0) return { erro: 'Informe o progresso corrigido (zero ou mais).' };
    if (Number.isFinite(meta) && v >= meta) {
      return { erro: 'Para desfazer a conclusão, o progresso precisa ficar abaixo da meta.' };
    }
    return { valor: { progress: v, completed_at: null } };
  }

  const percentual = (progresso, meta) => {
    const m = parseNumero(meta), p = parseNumero(progresso);
    if (!Number.isFinite(m) || m <= 0 || !Number.isFinite(p)) return 0;
    return Math.max(0, Math.min(100, Math.round((p / m) * 100)));
  };

  /* Selos a partir das linhas de progresso + desafios (concluídos). */
  function selosDeLinhas(progressos, desafios) {
    const porId = new Map((desafios || []).map(d => [String(d.id), d]));
    return (progressos || [])
      .filter(p => p && p.completed_at)
      .map(p => ({
        titulo: porId.get(String(p.challenge_id))?.title || 'Desafio concluído',
        concluido_em: p.completed_at
      }))
      .sort((a, b) => String(b.concluido_em).localeCompare(String(a.concluido_em)));
  }

  /* ---------------- demonstração (sem rede) ---------------- */
  function dadosDemo(hoje) {
    const base = new Date((hoje || hojeISO()) + 'T12:00:00');
    const em = dias => {
      const d = new Date(base); d.setDate(d.getDate() + dias);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const desafios = [
      { id: 'demo-1', title: '100 arremessos na semana', description: 'Exemplo: complete 100 arremessos livres ou de média distância até o prazo.', goal: 100, unit: 'arremessos', ends_at: em(5), active: true },
      { id: 'demo-2', title: 'Condicionamento: 60 minutos', description: 'Exemplo: some 60 minutos de corrida ou bicicleta nos treinos.', goal: 60, unit: 'minutos', ends_at: em(2), active: true },
      { id: 'demo-3', title: 'Desafio encerrado (exemplo)', description: 'Exemplo de desafio com prazo vencido: não aceita progresso novo.', goal: 50, unit: 'flexões', ends_at: em(-3), active: true }
    ];
    const progressos = [
      { id: 'demo-p1', challenge_id: 'demo-1', athlete_id: 'demo-atleta', progress: 40, completed_at: null, updated_at: new Date().toISOString() },
      { id: 'demo-p2', challenge_id: 'demo-2', athlete_id: 'demo-atleta', progress: 60, completed_at: new Date().toISOString(), updated_at: new Date().toISOString() }
    ];
    return { desafios, progressos };
  }

  /* ---------------- acesso aos dados ---------------- */
  let ultimoCtx = null; // p/ SF_DESAFIOS_SELOS reaproveitar o cliente do montar

  async function obterCliente(ctx) {
    if (ctx?.client) { try { return await ctx.client(); } catch { return null; } }
    try { return root.SF_AUTH?.getClient ? await root.SF_AUTH.getClient() : null; } catch { return null; }
  }
  const ehDemo = ctx => {
    try { if (ctx?.isDemo) return !!ctx.isDemo(); } catch { /* segue */ }
    return !!root.SF_AUTH_USER?.demo;
  };
  const ehAdmin = ctx => {
    try { if (ctx?.isAdmin) return !!ctx.isAdmin(); } catch { /* segue */ }
    return root.SF_AUTH_USER?.role === 'admin' && !root.SF_AUTH_USER?.demo;
  };

  function erroAmigavel(error) {
    const cod = String(error?.code || '');
    const msg = String(error?.message || error || '');
    if (cod === '42P01' || cod === 'PGRST205' || /sf_challenges|sf_challenge_progress/.test(msg) && /does not exist|not find|schema cache/i.test(msg)) {
      return 'Os desafios ainda não foram ativados no servidor. Avise a administração.';
    }
    if (cod === '42501' || /row-level security|permission denied/i.test(msg)) {
      return 'Sem permissão para esta ação na sua conta. Nada foi salvo.';
    }
    return 'Não foi possível concluir agora. Confira a conexão e tente de novo; nada foi salvo.';
  }
  async function executar(query) {
    const { data, error } = await query;
    if (error) throw new Error(erroAmigavel(error));
    return data;
  }

  async function carregar(ctx) {
    if (ehDemo(ctx)) {
      const { desafios, progressos } = dadosDemo();
      return { demo: true, isAdmin: false, desafios, progressos, nomes: {}, meuAtletaId: 'demo-atleta' };
    }
    const client = await obterCliente(ctx);
    if (!client) throw new Error('Conexão com a conta indisponível. Reabra o aplicativo e tente de novo.');
    const admin = ehAdmin(ctx);
    let meuAtletaId = null;
    try { meuAtletaId = ctx?.athleteId ? await ctx.athleteId() : (root.SF_AUTH_USER?.athleteId || null); } catch { meuAtletaId = null; }

    let qDesafios = client.from('sf_challenges')
      .select('id,title,description,goal,unit,ends_at,active,created_by,created_at,updated_at')
      .order('ends_at', { ascending: true });
    if (!admin) qDesafios = qDesafios.eq('active', true); // RLS também filtra
    if (qDesafios.limit) qDesafios = qDesafios.limit(500);
    const desafios = (await executar(qDesafios)) || [];

    let progressos = [];
    if (admin) {
      let q = client.from('sf_challenge_progress')
        .select('id,challenge_id,athlete_id,progress,completed_at,updated_at')
        .order('updated_at', { ascending: false });
      if (q.limit) q = q.limit(2000);
      progressos = (await executar(q)) || [];
    } else if (meuAtletaId) {
      progressos = (await executar(client.from('sf_challenge_progress')
        .select('id,challenge_id,athlete_id,progress,completed_at,updated_at')
        .eq('athlete_id', meuAtletaId))) || [];
    }

    const nomes = {};
    if (admin && progressos.length) {
      try {
        const atletas = await executar(client.from('athletes').select('id,name').limit(1000));
        (atletas || []).forEach(a => { nomes[String(a.id)] = a.name || ''; });
      } catch { /* nomes são enfeite: sem eles mostramos o código curto */ }
    }
    return { demo: false, isAdmin: admin, desafios, progressos, nomes, meuAtletaId, client };
  }

  /* Selo de conquista p/ o perfil. athleteId obrigatório; ctx opcional
   * (integração pode passar o mesmo ctx do montar). Sem rede na demo. */
  root.SF_DESAFIOS_SELOS = async (athleteId, ctx) => {
    const c = ctx || ultimoCtx;
    if (ehDemo(c)) {
      const { desafios, progressos } = dadosDemo();
      return selosDeLinhas(progressos, desafios).map(s => ({ ...s, exemplo: true }));
    }
    if (!athleteId) return [];
    const client = await obterCliente(c);
    if (!client) return [];
    try {
      const progressos = await executar(client.from('sf_challenge_progress')
        .select('challenge_id,completed_at')
        .eq('athlete_id', athleteId)
        .not('completed_at', 'is', null)
        .order('completed_at', { ascending: false }));
      if (!progressos?.length) return [];
      const ids = [...new Set(progressos.map(p => p.challenge_id))];
      const desafios = await executar(client.from('sf_challenges')
        .select('id,title').in('id', ids));
      return selosDeLinhas(progressos, desafios || []);
    } catch { return []; } // selo é enfeite do perfil: nunca quebra a tela
  };

  /* ---------------- CSS (prefixo sfd-) ---------------- */
  const CSS = `
.sfd{--sfd-red:#da030a;--sfd-line:#3d3d3d;--sfd-mut:#b8b8b8;color:#fff;max-width:100%;box-sizing:border-box;-webkit-user-select:none;user-select:none}
.sfd *{box-sizing:border-box;max-width:100%}
.sfd input,.sfd textarea{-webkit-user-select:text;user-select:text}
.sfd-note{background:#111;border:1px solid var(--sfd-line);border-left:3px solid var(--sfd-red);border-radius:12px;padding:12px 14px;margin:0 0 14px;line-height:1.5;font-size:14px}
.sfd h3.sfd-sec{font:600 18px Oswald,sans-serif;letter-spacing:.04em;margin:20px 0 10px;text-transform:uppercase}
.sfd-card{background:#000;border:1px solid var(--sfd-line);border-radius:14px;padding:14px;margin:0 0 12px}
.sfd-card.sfd-done{border-color:var(--sfd-red)}
.sfd-card.sfd-off{opacity:.72}
.sfd-head{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
.sfd-title{font:600 18px Oswald,sans-serif;margin:0;overflow-wrap:anywhere}
.sfd-desc{color:#d6d6d6;line-height:1.5;margin:8px 0;overflow-wrap:anywhere}
.sfd-meta{color:var(--sfd-mut);font-size:13px;line-height:1.6}
.sfd-tag{display:inline-block;border:1px solid var(--sfd-red);color:#ff6b6b;border-radius:999px;padding:3px 9px;font-size:12px;font-weight:700;white-space:nowrap}
.sfd-tag.sfd-tag-ok{background:var(--sfd-red);color:#fff}
.sfd-tag.sfd-tag-mut{border-color:var(--sfd-line);color:var(--sfd-mut)}
.sfd-bar{height:12px;background:#1c1c1c;border:1px solid var(--sfd-line);border-radius:999px;overflow:hidden;margin:10px 0 6px}
.sfd-bar>i{display:block;height:100%;background:var(--sfd-red);border-radius:999px}
.sfd-prog{font-size:14px}.sfd-prog b{color:#ff6b6b}
.sfd-form{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}
.sfd-form .sfd-wide{grid-column:1/-1}
.sfd label{display:block;font-size:13px;color:var(--sfd-mut)}
.sfd input,.sfd select,.sfd textarea{width:100%;margin-top:5px;background:#111;color:#fff;border:1px solid var(--sfd-line);border-radius:10px;padding:11px;font-size:16px}
.sfd textarea{min-height:70px;resize:vertical}
.sfd-check{display:flex!important;align-items:center;gap:9px;color:#fff!important;font-size:15px!important}
.sfd-check input{width:22px;height:22px;margin:0;accent-color:var(--sfd-red)}
.sfd-btn{background:var(--sfd-red);color:#fff;border:1px solid var(--sfd-red);border-radius:10px;padding:11px 16px;font-weight:700;font-size:15px;cursor:pointer}
.sfd-btn2{background:#111;color:#fff;border:1px solid var(--sfd-line);border-radius:10px;padding:10px 14px;font-weight:600;font-size:14px;cursor:pointer}
.sfd-btn3{background:transparent;color:#ff6b6b;border:1px solid var(--sfd-line);border-radius:10px;padding:9px 12px;font-weight:600;font-size:14px;cursor:pointer}
.sfd-btn:disabled,.sfd-btn2:disabled,.sfd-btn3:disabled{opacity:.45;cursor:default}
.sfd-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.sfd-quick{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.sfd-seals{display:flex;gap:10px;flex-wrap:wrap}
.sfd-seal{display:flex;gap:10px;align-items:center;background:#111;border:1px solid var(--sfd-red);border-radius:14px;padding:10px 14px;min-width:0}
.sfd-seal-ico{flex:0 0 38px;width:38px;height:38px;border-radius:50%;background:var(--sfd-red);display:grid;place-items:center}
.sfd-seal b{display:block;overflow-wrap:anywhere}.sfd-seal small{color:var(--sfd-mut)}
.sfd-part{border-top:1px solid var(--sfd-line);padding:10px 0}
.sfd-part:first-of-type{border-top:0}
.sfd-part-head{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
.sfd-undo{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:end}
.sfd-undo label{flex:1 1 140px}
.sfd-empty{color:var(--sfd-mut);border:1px dashed var(--sfd-line);border-radius:12px;padding:16px;text-align:center;line-height:1.5}
@media(max-width:560px){.sfd-form{grid-template-columns:1fr}.sfd-actions>*{flex:1 1 auto}}`;
  function garantirCSS() {
    if (typeof document === 'undefined' || !document.createElement) return;
    if (document.getElementById?.('sf-desafios-style')) return;
    const st = document.createElement('style');
    st.id = 'sf-desafios-style'; st.textContent = CSS;
    (document.head || document.documentElement)?.append?.(st);
  }

  const ICO_SELO = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="9" r="6" stroke="#fff" stroke-width="2"/><path d="M12 5.5l1.1 2.3 2.5.3-1.8 1.7.5 2.5L12 11.1l-2.3 1.2.5-2.5-1.8-1.7 2.5-.3z" fill="#fff"/><path d="M8.5 14L7 21l5-2.6L17 21l-1.5-7" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
  const ICO = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="5" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/></svg>';

  /* ---------------- render (string pura) ---------------- */
  function renderHTML(st, esc) {
    esc = esc || escPadrao;
    const hoje = st.hoje || hojeISO();
    if (st.loading) return '<div class="sfd"><p class="sfd-note">Carregando desafios…</p></div>';
    if (st.error) {
      return `<div class="sfd"><p class="sfd-note">${esc(st.error)}</p>
        <div class="sfd-actions"><button type="button" class="sfd-btn" data-sfd="recarregar">Tentar de novo</button></div></div>`;
    }
    const desafios = st.desafios || [];
    const progressos = st.progressos || [];
    const meu = id => progressos.find(p => String(p.challenge_id) === String(id) &&
      String(p.athlete_id) === String(st.meuAtletaId));
    const selos = selosDeLinhas(progressos.filter(p =>
      String(p.athlete_id) === String(st.meuAtletaId)), desafios);

    let h = '<div class="sfd">';
    if (st.demo) {
      h += '<p class="sfd-note"><b>Demonstração somente leitura.</b> Os desafios abaixo são exemplos: nada é registrado nem salvo. Crie sua conta de atleta para participar de verdade.</p>';
    } else if (!st.isAdmin && !st.meuAtletaId) {
      h += '<p class="sfd-note">Sua conta ainda não está vinculada a uma ficha de atleta, então você pode ver os desafios, mas ainda não registrar progresso. Fale com a administração.</p>';
    }

    if (selos.length) {
      h += `<h3 class="sfd-sec">Meus selos de conquista${st.demo ? ' (exemplo)' : ''}</h3><div class="sfd-seals">` +
        selos.map(s => `<div class="sfd-seal"><span class="sfd-seal-ico">${ICO_SELO}</span>
          <span><b>${esc(s.titulo)}</b><small>Concluído em ${esc(fmtDataHora(s.concluido_em))}${st.demo ? ' · exemplo' : ''}</small></span></div>`).join('') +
        '</div>';
    }

    if (st.isAdmin && !st.demo) {
      const ed = st.editing || null;
      h += `<h3 class="sfd-sec">${ed ? 'Editar desafio' : 'Novo desafio'}</h3>
      <form class="sfd-card sfd-form" data-sfd-form="desafio">
        <label class="sfd-wide">Título<input name="title" required maxlength="90" placeholder="Ex.: 100 arremessos na semana" value="${esc(ed?.title || '')}"></label>
        <label class="sfd-wide">Descrição<textarea name="description" maxlength="600" placeholder="Explique o desafio para os atletas.">${esc(ed?.description || '')}</textarea></label>
        <label>Meta<input name="goal" required inputmode="decimal" placeholder="Ex.: 100" value="${esc(ed?.goal ?? '')}"></label>
        <label>Unidade<input name="unit" required maxlength="30" placeholder="Ex.: arremessos" value="${esc(ed?.unit || '')}"></label>
        <label>Prazo (data final)<input name="ends_at" type="date" required value="${esc(dataISO(ed?.ends_at))}"></label>
        <label class="sfd-check"><input name="active" type="checkbox" ${!ed || ed.active ? 'checked' : ''}> Desafio ativo</label>
        <div class="sfd-actions sfd-wide">
          <button type="submit" class="sfd-btn" ${st.busy ? 'disabled' : ''}>${ed ? 'Salvar alterações' : 'Criar desafio'}</button>
          ${ed ? '<button type="button" class="sfd-btn2" data-sfd="cancelar-edicao">Cancelar edição</button>' : ''}
        </div>
      </form>`;
    }

    const vigentes = desafios.filter(d => vigente(d, hoje));
    const encerrados = desafios.filter(d => !vigente(d, hoje));
    const cartao = d => {
      const p = st.meuAtletaId ? meu(d.id) : null;
      const fim = encerrado(d, hoje);
      const concluido = !!p?.completed_at;
      const pct = percentual(p?.progress || 0, d.goal);
      const participantes = progressos.filter(x => String(x.challenge_id) === String(d.id));
      const concluidos = participantes.filter(x => x.completed_at).length;
      let c = `<article class="sfd-card${concluido ? ' sfd-done' : ''}${!d.active || fim ? ' sfd-off' : ''}">
        <div class="sfd-head"><h4 class="sfd-title">${esc(d.title)}${st.demo ? ' <span class="sfd-tag sfd-tag-mut">exemplo</span>' : ''}</h4>
        ${concluido ? '<span class="sfd-tag sfd-tag-ok">Concluído ✓</span>'
          : fim ? '<span class="sfd-tag sfd-tag-mut">Encerrado</span>'
          : !d.active ? '<span class="sfd-tag sfd-tag-mut">Desativado</span>'
          : '<span class="sfd-tag">Em andamento</span>'}</div>
        ${d.description ? `<p class="sfd-desc">${esc(d.description)}</p>` : ''}
        <p class="sfd-meta">Meta: <b>${esc(fmtNum(d.goal))} ${esc(d.unit)}</b> · Prazo: ${esc(fmtData(d.ends_at))}${fim ? ' (vencido)' : ''}</p>`;
      if (st.meuAtletaId || st.demo) {
        c += `<div class="sfd-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Seu progresso"><i style="width:${pct}%"></i></div>
          <p class="sfd-prog">Seu progresso: <b>${esc(fmtNum(p?.progress || 0))} de ${esc(fmtNum(d.goal))} ${esc(d.unit)}</b> (${pct}%)${concluido ? ` · concluído em ${esc(fmtDataHora(p.completed_at))}` : ''}</p>`;
      }
      if (!st.demo && !st.isAdmin && st.meuAtletaId && vigente(d, hoje) && !concluido) {
        c += `<div class="sfd-quick">
            <button type="button" class="sfd-btn2" data-sfd="somar" data-id="${esc(d.id)}" data-valor="1" ${st.busy ? 'disabled' : ''}>+1</button>
            <button type="button" class="sfd-btn2" data-sfd="somar" data-id="${esc(d.id)}" data-valor="5" ${st.busy ? 'disabled' : ''}>+5</button>
            <button type="button" class="sfd-btn2" data-sfd="somar" data-id="${esc(d.id)}" data-valor="10" ${st.busy ? 'disabled' : ''}>+10</button>
          </div>
          <form class="sfd-form" data-sfd-form="progresso" data-id="${esc(d.id)}">
            <label>Valor (${esc(d.unit)})<input name="valor" required inputmode="decimal" placeholder="Ex.: 20"></label>
            <label>Como registrar<select name="modo">
              <option value="somar">Somar ao meu progresso</option>
              <option value="definir">Definir total (corrigir)</option>
            </select></label>
            <div class="sfd-actions sfd-wide"><button type="submit" class="sfd-btn" ${st.busy ? 'disabled' : ''}>Registrar progresso</button></div>
          </form>`;
      } else if (!st.demo && concluido) {
        c += '<p class="sfd-meta">Selo garantido! O progresso concluído só pode ser desfeito pela administração.</p>';
      } else if (!st.demo && fim) {
        c += '<p class="sfd-meta">Prazo vencido: não aceita progresso novo.</p>';
      }
      if (st.isAdmin && !st.demo) {
        c += `<div class="sfd-actions">
            <button type="button" class="sfd-btn2" data-sfd="editar" data-id="${esc(d.id)}">Editar</button>
            <button type="button" class="sfd-btn2" data-sfd="alternar" data-id="${esc(d.id)}">${d.active ? 'Desativar' : 'Ativar'}</button>
            <button type="button" class="sfd-btn3" data-sfd="excluir" data-id="${esc(d.id)}">Excluir</button>
            <button type="button" class="sfd-btn2" data-sfd="participantes" data-id="${esc(d.id)}">
              Participantes (${participantes.length} · ${concluidos} concluíram)</button>
          </div>`;
        if (String(st.expandedId) === String(d.id)) {
          c += participantes.length
            ? participantes.slice().sort((a, b) => (b.progress || 0) - (a.progress || 0)).map(x => {
              const nome = st.nomes?.[String(x.athlete_id)] || ('Atleta ' + String(x.athlete_id).slice(0, 8));
              return `<div class="sfd-part"><div class="sfd-part-head"><b>${esc(nome)}</b>
                <span>${esc(fmtNum(x.progress))} de ${esc(fmtNum(d.goal))} ${esc(d.unit)} (${percentual(x.progress, d.goal)}%)${x.completed_at ? ' · <b>concluiu</b> em ' + esc(fmtDataHora(x.completed_at)) : ''}</span></div>
                <div class="sfd-bar"><i style="width:${percentual(x.progress, d.goal)}%"></i></div>
                ${x.completed_at ? `<form class="sfd-undo" data-sfd-form="desfazer" data-id="${esc(x.id)}" data-desafio="${esc(d.id)}">
                  <label>Progresso corrigido (abaixo da meta)<input name="valor" required inputmode="decimal" placeholder="Ex.: ${esc(fmtNum(Math.max(0, (parseNumero(d.goal) || 1) - 1)))}"></label>
                  <button type="submit" class="sfd-btn3" ${st.busy ? 'disabled' : ''}>Desfazer conclusão</button></form>` : ''}
                </div>`;
            }).join('')
            : '<p class="sfd-meta">Nenhum atleta registrou progresso ainda.</p>';
        }
      }
      return c + '</article>';
    };

    h += '<h3 class="sfd-sec">Desafios vigentes</h3>' +
      (vigentes.length ? vigentes.map(cartao).join('')
        : `<div class="sfd-empty">${st.isAdmin && !st.demo ? 'Nenhum desafio vigente. Crie o primeiro no formulário acima.' : 'Nenhum desafio vigente no momento. Fique de olho: a administração publica novos desafios aqui.'}</div>`);
    if (encerrados.length) {
      h += '<h3 class="sfd-sec">Encerrados e desativados</h3>' + encerrados.map(cartao).join('');
    }

    // Histórico do atleta (todos os progressos dele, inclusive encerrados)
    if ((st.meuAtletaId || st.demo) && !st.isAdmin) {
      const meus = progressos.filter(p => String(p.athlete_id) === String(st.meuAtletaId));
      if (meus.length) {
        const porId = new Map(desafios.map(d => [String(d.id), d]));
        h += '<h3 class="sfd-sec">Meu histórico</h3><div class="sfd-card">' + meus
          .slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
          .map(p => {
            const d = porId.get(String(p.challenge_id));
            return `<div class="sfd-part"><div class="sfd-part-head"><b>${esc(d?.title || 'Desafio')}</b>
              <span>${esc(fmtNum(p.progress))}${d ? ' de ' + esc(fmtNum(d.goal)) + ' ' + esc(d.unit) : ''}${p.completed_at ? ' · concluído em ' + esc(fmtDataHora(p.completed_at)) : ''}</span></div></div>`;
          }).join('') + '</div>';
      }
    }
    return h + '</div>';
  }

  /* ---------------- montar ---------------- */
  async function montar(el, ctx) {
    ultimoCtx = ctx || ultimoCtx;
    garantirCSS();
    const esc = ctx?.esc || escPadrao;
    const toast = m => { try { (ctx?.toast || root.toast)?.(m); } catch { /* sem toast */ } };
    const confirmar = async msg => {
      if (ctx?.confirm) { try { return !!(await ctx.confirm(msg)); } catch { return false; } }
      if (typeof root.sfConfirm === 'function') { try { return !!(await root.sfConfirm(msg)); } catch { return false; } }
      return false; // sem confirmação disponível, não faz ação destrutiva
    };
    const st = { loading: true, busy: false, editing: null, expandedId: null, hoje: hojeISO() };
    const desenhar = () => { el.innerHTML = renderHTML(st, esc); };

    async function recarregar() {
      st.loading = true; st.error = null; desenhar();
      try {
        Object.assign(st, await carregar(ctx), { loading: false, hoje: hojeISO() });
      } catch (e) {
        st.loading = false; st.error = e.message || 'Não foi possível carregar os desafios.';
      }
      desenhar();
    }

    async function acao(fn) {
      if (st.busy) return;
      st.busy = true; desenhar();
      try { await fn(); }
      catch (e) { toast(e.message || 'Não foi possível concluir. Nada foi salvo.'); }
      finally { st.busy = false; desenhar(); }
    }
    const cliente = async () => {
      const c = st.client || await obterCliente(ctx);
      if (!c) throw new Error('Conexão com a conta indisponível. Nada foi salvo.');
      return c;
    };
    const desafioPorId = id => (st.desafios || []).find(d => String(d.id) === String(id));

    async function registrar(desafioId, modo, valor) {
      if (st.demo) { toast('Demonstração somente leitura: nada é registrado.'); return; }
      const d = desafioPorId(desafioId);
      if (!d) throw new Error('Desafio não encontrado. Recarregue a tela.');
      if (st.isAdmin) throw new Error('O registro de progresso é do atleta; a administração cria, acompanha e pode desfazer conclusões.');
      if (!st.meuAtletaId) throw new Error('Sua conta ainda não está vinculada a uma ficha de atleta.');
      const atual = (st.progressos || []).find(p => String(p.challenge_id) === String(d.id) &&
        String(p.athlete_id) === String(st.meuAtletaId));
      const calc = calcularProgresso({ desafio: d, atual, modo, valor, hoje: hojeISO() });
      if (calc.erro) throw new Error(calc.erro);
      const c = await cliente();
      await executar(c.from('sf_challenge_progress').upsert({
        challenge_id: d.id, athlete_id: st.meuAtletaId,
        progress: calc.progress, completed_at: calc.completed_at,
        updated_at: new Date().toISOString()
      }, { onConflict: 'challenge_id,athlete_id' }));
      toast(calc.concluiuAgora
        ? `Parabéns! Você concluiu "${d.title}" e ganhou o selo de conquista.`
        : `Progresso registrado: ${fmtNum(calc.progress)} de ${fmtNum(d.goal)} ${d.unit}.`);
      await recarregar();
    }

    el.addEventListener?.('click', ev => {
      const b = ev.target?.closest?.('[data-sfd]');
      if (!b) return;
      const { sfd, id, valor } = b.dataset || {};
      if (sfd === 'recarregar') recarregar();
      else if (sfd === 'somar') acao(() => registrar(id, 'somar', valor));
      else if (sfd === 'cancelar-edicao') { st.editing = null; desenhar(); }
      else if (sfd === 'participantes') {
        st.expandedId = String(st.expandedId) === String(id) ? null : id; desenhar();
      } else if (sfd === 'editar') {
        if (!st.isAdmin) return;
        st.editing = desafioPorId(id) || null; desenhar();
        el.querySelector?.('[data-sfd-form="desafio"]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      } else if (sfd === 'alternar') acao(async () => {
        if (!st.isAdmin) throw new Error('Somente a administração pode ativar ou desativar desafios.');
        const d = desafioPorId(id); if (!d) return;
        const c = await cliente();
        await executar(c.from('sf_challenges')
          .update({ active: !d.active, updated_at: new Date().toISOString() }).eq('id', d.id));
        toast(d.active ? 'Desafio desativado: os atletas não veem mais.' : 'Desafio ativado para os atletas.');
        await recarregar();
      });
      else if (sfd === 'excluir') acao(async () => {
        if (!st.isAdmin) throw new Error('Somente a administração pode excluir desafios.');
        const d = desafioPorId(id); if (!d) return;
        if (!await confirmar(`Excluir o desafio "${d.title}"? O progresso e os selos de todos os atletas neste desafio serão apagados junto.`)) return;
        const c = await cliente();
        await executar(c.from('sf_challenges').delete().eq('id', d.id));
        if (st.editing?.id === d.id) st.editing = null;
        toast('Desafio excluído.');
        await recarregar();
      });
    });

    el.addEventListener?.('submit', ev => {
      const form = ev.target?.closest?.('[data-sfd-form]') || ev.target;
      const tipo = form?.dataset?.sfdForm;
      if (!tipo) return;
      ev.preventDefault?.();
      const fd = {};
      try { new FormData(form).forEach((v, k) => { fd[k] = v; }); }
      catch { (form.elements || []).forEach?.(i => { if (i.name) fd[i.name] = i.type === 'checkbox' ? i.checked : i.value; }); }
      if (tipo === 'progresso') {
        acao(() => registrar(form.dataset.id, fd.modo === 'definir' ? 'definir' : 'somar', fd.valor));
      } else if (tipo === 'desafio') acao(async () => {
        if (st.demo) { toast('Demonstração somente leitura: nada é salvo.'); return; }
        if (!st.isAdmin) throw new Error('Somente a administração pode criar ou editar desafios.');
        const v = validarDesafio({ ...fd, active: fd.active === 'on' || fd.active === true });
        if (v.erro) throw new Error(v.erro);
        const c = await cliente();
        const agora = new Date().toISOString();
        if (st.editing) {
          await executar(c.from('sf_challenges')
            .update({ ...v.valor, updated_at: agora }).eq('id', st.editing.id));
          toast('Desafio atualizado.');
        } else {
          let uid = null;
          try { uid = ctx?.user?.()?.id || root.SF_AUTH_USER?.id || null; } catch { uid = null; }
          await executar(c.from('sf_challenges')
            .insert({ ...v.valor, created_by: uid, updated_at: agora }));
          toast('Desafio criado e já visível para os atletas.');
        }
        st.editing = null;
        await recarregar();
      });
      else if (tipo === 'desfazer') acao(async () => {
        if (!st.isAdmin) throw new Error('Somente a administração pode desfazer uma conclusão.');
        const d = desafioPorId(form.dataset.desafio);
        const v = validarDesfazer({ desafio: d, valor: fd.valor });
        if (v.erro) throw new Error(v.erro);
        if (!await confirmar('Desfazer esta conclusão? O selo do atleta neste desafio será removido.')) return;
        const c = await cliente();
        await executar(c.from('sf_challenge_progress')
          .update({ ...v.valor, updated_at: new Date().toISOString() }).eq('id', form.dataset.id));
        toast('Conclusão desfeita. O atleta pode registrar progresso de novo.');
        await recarregar();
      });
    });

    await recarregar();
  }

  root.SF_NOVIDADES = root.SF_NOVIDADES || [];
  if (!root.SF_NOVIDADES.some(m => m && m.id === 'desafios')) {
    root.SF_NOVIDADES.push({
      id: 'desafios',
      titulo: 'Desafios de treino',
      descricao: 'Metas de treino com prazo, progresso e selo de conquista.',
      icone: ICO,
      publico: 'ambos',
      montar
    });
  }

  root.SF_DESAFIOS = {
    montar,
    _test: {
      parseNumero, fmtNum, hojeISO, dataValida, encerrado, vigente,
      validarDesafio, calcularProgresso, validarDesfazer, percentual,
      selosDeLinhas, dadosDemo, renderHTML, carregar, erroAmigavel
    }
  };
})();

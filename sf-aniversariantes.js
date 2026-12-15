/* Santa Força — Novidades: Aniversariantes (agente 3/6).
 *
 * Contrato: registra-se em window.SF_NOVIDADES como
 *   { id:'aniversariantes', titulo, descricao, icone (svg), publico:'ambos',
 *     montar(el, ctx) }
 * ctx = { esc, toast, isAdmin(), isDemo(), user(),
 *         client: async () => supabase|null,
 *         athleteId: async () => uuid|null, confirm }
 *
 * Fonte de dados (privacidade): atleta comum NÃO lê a ficha dos colegas
 * (RLS de athletes/profiles só entrega a própria linha), então a lista vem
 * da RPC public.sf_aniversariantes() — SQL completo no RELATORIO-w3.md —
 * que devolve só atletas ATIVOS com data cadastrada, SEM a data completa:
 *   athlete_id uuid, nome text, apelido text, foto text,
 *   dia int, mes int, idade int
 * `idade` = idade que a pessoa COMPLETA no próximo aniversário, e a RPC só
 * a preenche para ADM ou para a própria pessoa (null para os demais):
 * dia/mês + idade revelaria o ano de nascimento de menores. Este cliente
 * repete a regra (defesa em profundidade): atleta comum vê dia/mês dos
 * colegas, sem idade/ano; ADM e a própria pessoa veem a idade.
 * `foto` = profiles.photo_data (foto de perfil escolhida pela pessoa),
 * nunca athletes.photo_path (caminho privado, só dono/ADM assinam a URL).
 *
 * 29/02: em ano não bissexto o aniversário é celebrado em 28/02 (último dia
 * do mês de nascimento; a tela avisa "(29/02 → celebrado em 28/02)").
 * A RPC de aviso no servidor usa a MESMA regra.
 *
 * Aviso no sininho (sem duplicar): um único canal — a RPC idempotente
 * public.sf_gerar_avisos_aniversario() insere, no dia, UM lembrete geral
 * (sf_reminders, athlete_id null, kind 'Aniversário') por aniversariante,
 * com trava única (data, atleta) em sf_birthday_notice_log. O aviso
 * entra em notices, que o sininho já recebe,
 * como manda a regra do dono. NÃO há aviso local derivado: ele duplicaria
 * o do servidor e teria estado de leitura divergente. Este módulo chama a
 * RPC ao abrir a tela e expõe SF_ANIVERSARIANTES.gerarAvisos(ctx) para a
 * integração chamar também no login/carga da nuvem (ver RELATORIO-w3.md).
 * Chamada repetida na mesma sessão/conta/dia é deduplicada aqui; entre
 * aparelhos/contas, quem garante é a trava no servidor.
 *
 * Demonstração (site): exemplos fictícios rotulados, gerados a partir de
 * hoje, sem rede e sem gerar aviso.
 */
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  if (root.__sfAniversariantesLoaded) return;
  root.__sfAniversariantesLoaded = true;

  const JANELA_PADRAO = 60; // dias; alternável para 30 na tela
  const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const DIAS_NO_MES = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // fev=29: nascimento válido

  /* ================= núcleo puro (testado em teste-aniversariantes.js) ================= */

  const ehBissexto = (ano) => (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;

  // Dia em que se celebra dia/mês de nascimento no ano dado (29/02 -> 28/02
  // em ano não bissexto; decisão documentada no cabeçalho e no relatório).
  function diaCelebrado(dia, mes, ano) {
    if (mes === 2 && dia === 29 && !ehBissexto(ano)) return { dia: 28, mes: 2, ajustado: true };
    return { dia, mes, ajustado: false };
  }

  const diaValido = (dia, mes) =>
    Number.isInteger(dia) && Number.isInteger(mes) &&
    mes >= 1 && mes <= 12 && dia >= 1 && dia <= DIAS_NO_MES[mes - 1];

  // Meia-noite local de uma Date (ou de hoje), sem mexer no original.
  function soData(d) {
    const x = d instanceof Date ? d : new Date(d);
    return new Date(x.getFullYear(), x.getMonth(), x.getDate());
  }
  const chaveData = (d) => [d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0")].join("-");

  /* Próxima ocorrência do aniversário a partir de `hoje` (inclusive).
   * Retorna { data, diasAte, ano, diaCelebrado, mesCelebrado, ajustado }
   * ou null para dia/mês inválidos. Virada de ano tratada: se já passou
   * neste ano, vale o ano seguinte. diasAte por diferença de calendário
   * (meia-noite local), imune a horário de verão. */
  function proximoAniversario(dia, mes, hoje) {
    dia = Number(dia); mes = Number(mes);
    if (!diaValido(dia, mes)) return null;
    const base = soData(hoje || new Date());
    for (const ano of [base.getFullYear(), base.getFullYear() + 1]) {
      const c = diaCelebrado(dia, mes, ano);
      const data = new Date(ano, c.mes - 1, c.dia);
      const diasAte = Math.round((data - base) / 86400000);
      if (diasAte >= 0) {
        return { data, diasAte, ano, diaCelebrado: c.dia, mesCelebrado: c.mes, ajustado: c.ajustado };
      }
    }
    return null; // inalcançável: ano+1 sempre está no futuro
  }

  /* Normaliza linhas da RPC, filtra a janela e ordena por proximidade
   * (empate: nome). mostrarIdadePara(row) decide, por linha, se a idade
   * pode aparecer (ADM/própria pessoa/demo); sem ela, idade nunca sai.
   * Linha repetida (mesmo athlete_id) entra uma vez só. */
  function prepararLista(rows, opcoes = {}) {
    const hoje = opcoes.hoje || new Date();
    const janela = Number.isFinite(opcoes.janelaDias) ? opcoes.janelaDias : JANELA_PADRAO;
    const mostrarIdadePara = typeof opcoes.mostrarIdadePara === "function"
      ? opcoes.mostrarIdadePara : () => false;
    const vistos = new Set();
    const itens = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || typeof row !== "object") continue;
      const id = String(row.athlete_id ?? row.id ?? "").trim();
      if (id) { if (vistos.has(id)) continue; vistos.add(id); }
      const prox = proximoAniversario(row.dia, row.mes, hoje);
      if (!prox || prox.diasAte > janela) continue;
      // idade = a que completa no próximo aniversário (contrato da RPC).
      // Aceita também idade_completa; idade_atual é convertida (+1 se o
      // aniversário ainda vem; hoje já virou a idade).
      let idade = null;
      const bruta = row.idade_completa ?? row.idade;
      if (Number.isFinite(Number(bruta)) && bruta !== null && bruta !== "") idade = Number(bruta);
      else if (Number.isFinite(Number(row.idade_atual)) && row.idade_atual !== null && row.idade_atual !== "") {
        idade = Number(row.idade_atual) + (prox.diasAte > 0 ? 1 : 0);
      }
      if (idade !== null && (idade < 1 || idade > 110)) idade = null;
      if (!mostrarIdadePara(row)) idade = null;
      itens.push({
        athleteId: id || null,
        nome: String(row.nome ?? row.name ?? "").trim() || "Atleta",
        apelido: String(row.apelido ?? row.nickname ?? "").trim(),
        foto: fotoSegura(row.foto ?? row.photo ?? ""),
        dia: Number(row.dia), mes: Number(row.mes),
        idade, ...prox
      });
    }
    itens.sort((a, b) => a.diasAte - b.diasAte ||
      a.nome.localeCompare(b.nome, "pt-BR"));
    return itens;
  }

  // Só foto de perfil embutida (data:image) ou https; caminho de storage,
  // javascript:, http e afins viram avatar de iniciais.
  function fotoSegura(foto) {
    const f = String(foto || "").trim();
    if (!f || f.length > 600000) return "";
    if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(f)) return f;
    if (/^https:\/\/[^\s"'<>]+$/.test(f)) return f;
    return "";
  }

  function iniciais(nome) {
    const partes = String(nome || "").trim().split(/\s+/).filter(Boolean);
    if (!partes.length) return "SF";
    return (partes[0][0] + (partes.length > 1 ? partes[partes.length - 1][0] : "")).toUpperCase();
  }

  function rotuloQuando(item) {
    if (item.diasAte === 0) return "Hoje";
    if (item.diasAte === 1) return "Amanhã";
    return `Em ${item.diasAte} dias`;
  }
  const rotuloData = (item) => `${item.diaCelebrado} de ${MESES[item.mesCelebrado - 1]}`;

  /* Dedupe da chamada de geração de avisos: uma vez por conta/dia/sessão,
   * com a promessa em voo compartilhada (abrir a tela + hook de login ao
   * mesmo tempo = uma chamada só). Falha NÃO marca como feito: a próxima
   * abertura tenta de novo (o servidor é idempotente de qualquer forma).
   * rpc: async () => resultado; agora: () => Date. */
  function criarGeradorAvisos(rpc, agora) {
    const feitos = new Set();
    const emVoo = new Map();
    return function gerarAvisos(contaId) {
      const conta = String(contaId || "").trim();
      if (!conta) return Promise.resolve({ gerado: false, motivo: "sem-conta" });
      const chave = `${conta}|${chaveData(soData((agora || (() => new Date()))()))}`;
      if (feitos.has(chave)) return Promise.resolve({ gerado: false, motivo: "ja-chamado-hoje" });
      if (emVoo.has(chave)) return emVoo.get(chave);
      const p = Promise.resolve()
        .then(() => rpc())
        .then((resultado) => { feitos.add(chave); return { gerado: true, resultado }; })
        .catch((erro) => ({ gerado: false, motivo: "erro", erro }))
        .finally(() => emVoo.delete(chave));
      emVoo.set(chave, p);
      return p;
    };
  }

  /* ================= apresentação ================= */

  const ICONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21h16"/><path d="M5 21v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6"/><path d="M5 17c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 5 0"/><path d="M12 13V9"/><path d="M12 5.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z"/></svg>';

  const CSS = `
.sf-aniv{box-sizing:border-box;max-width:100%;color:#fff;-webkit-user-select:none;user-select:none;font-family:inherit}
.sf-aniv *{box-sizing:border-box;max-width:100%}
.sf-aniv-cab{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:12px}
.sf-aniv-cab h2{margin:0;font-size:1.25rem;line-height:1.2}
.sf-aniv-cab p{margin:4px 0 0;color:#d8d8d8;font-size:.9rem}
.sf-aniv-acoes{display:flex;gap:8px;flex-wrap:wrap}
.sf-aniv-btn{appearance:none;border:1px solid #555;background:#161616;color:#fff;border-radius:999px;padding:8px 14px;font:inherit;font-size:.9rem;cursor:pointer;min-height:40px}
.sf-aniv-btn[aria-pressed="true"]{background:#c8102e;border-color:#c8102e;font-weight:700}
.sf-aniv-btn:focus-visible{outline:2px solid #fff;outline-offset:2px}
.sf-aniv-demo{background:#2a0d12;border:1px solid #c8102e;border-radius:12px;padding:10px 12px;margin-bottom:12px;font-size:.9rem}
.sf-aniv-hoje-titulo{margin:6px 0 10px;font-size:1rem;text-transform:uppercase;letter-spacing:.06em;color:#ff5a6e}
.sf-aniv-destaques{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;margin-bottom:18px}
.sf-aniv-card{background:linear-gradient(160deg,#3d0710,#141414 65%);border:1px solid #c8102e;border-radius:16px;padding:16px 12px;text-align:center;overflow:hidden}
.sf-aniv-foto{width:76px;height:76px;border-radius:50%;object-fit:cover;border:3px solid #c8102e;background:#222;display:block;margin:0 auto 10px}
.sf-aniv-iniciais{width:76px;height:76px;border-radius:50%;border:3px solid #c8102e;background:#222;color:#fff;display:flex;align-items:center;justify-content:center;font-size:1.5rem;font-weight:800;margin:0 auto 10px}
.sf-aniv-card strong{display:block;font-size:1.05rem;overflow-wrap:anywhere}
.sf-aniv-apelido{display:block;color:#ffb3bc;font-size:.9rem;overflow-wrap:anywhere}
.sf-aniv-card small{display:block;color:#e8e8e8;margin-top:6px}
.sf-aniv-selo{display:inline-block;background:#c8102e;color:#fff;font-weight:800;border-radius:999px;padding:3px 12px;margin-bottom:10px;font-size:.85rem;text-transform:uppercase;letter-spacing:.05em}
.sf-aniv-lista{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.sf-aniv-item{display:flex;align-items:center;gap:12px;background:#141414;border:1px solid #333;border-radius:14px;padding:10px 12px;min-width:0}
.sf-aniv-item .sf-aniv-foto,.sf-aniv-item .sf-aniv-iniciais{width:48px;height:48px;border-width:2px;font-size:1rem;margin:0;flex:0 0 auto}
.sf-aniv-item-texto{flex:1 1 auto;min-width:0}
.sf-aniv-item-texto strong{display:block;overflow-wrap:anywhere}
.sf-aniv-item-texto small{display:block;color:#cfcfcf;overflow-wrap:anywhere}
.sf-aniv-quando{flex:0 0 auto;text-align:right}
.sf-aniv-quando strong{display:block;color:#ff5a6e}
.sf-aniv-quando small{color:#cfcfcf}
.sf-aniv-vazio{background:#141414;border:1px dashed #555;border-radius:14px;padding:22px 16px;text-align:center;color:#e8e8e8}
.sf-aniv-vazio p{margin:0 0 6px}
.sf-aniv-vazio small{color:#bdbdbd}
.sf-aniv-nota{color:#bdbdbd;font-size:.85rem;margin-top:14px}
.sf-aniv-erro{background:#2a0d12;border:1px solid #c8102e;border-radius:14px;padding:16px;text-align:center}
.sf-aniv-erro p{margin:0 0 12px}
@media (max-width:420px){.sf-aniv-destaques{grid-template-columns:repeat(auto-fill,minmax(132px,1fr))}.sf-aniv-quando small{display:none}}`;

  function garantirCss() {
    if (typeof document === "undefined" || document.getElementById("sf-aniv-css")) return;
    const style = document.createElement("style");
    style.id = "sf-aniv-css";
    style.textContent = CSS;
    document.head.append(style);
  }

  // "Hoje" é o dia em America/Fortaleza (fuso do projeto), pelo relógio
  // do servidor quando a camada de dados o expõe, senão o do aparelho:
  // aniversário não entra/sai na virada do fuso do celular. O retorno é
  // uma Date de meia-noite local com ano/mês/dia de Fortaleza, para o
  // núcleo puro (proximoAniversario/prepararLista) seguir igual.
  const SF_TZ = "America/Fortaleza";
  let sfTzFmt = null;
  function fortalezaParts(ms) {
    const d = new Date(ms);
    try {
      sfTzFmt = sfTzFmt || new Intl.DateTimeFormat("en-US", {
        timeZone: SF_TZ, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
      });
      const out = {};
      for (const part of sfTzFmt.formatToParts(d)) {
        if (part.type !== "literal") out[part.type] = Number(part.value);
      }
      if ([out.year, out.month, out.day].every(Number.isFinite)) return out;
    } catch { /* WebView sem o fuso: cai para o relógio do aparelho */ }
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
      hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() };
  }
  function hojeLocal() {
    let ms;
    try { ms = root.SF_SERVER_NOW_MS?.() ?? Date.now(); }
    catch { ms = Date.now(); }
    const p = fortalezaParts(ms);
    return new Date(p.year, p.month - 1, p.day);
  }

  /* Geração do aviso do dia, deduplicada por conta/dia nesta sessão.
   * A RPC pode ainda não existir (integração pendente): erro é silencioso
   * para a pessoa (console), a lista funciona sem ela. */
  const gerarAvisosDedup = criarGeradorAvisos(async () => {
    const client = await ultimoCtx?.client?.();
    if (!client?.rpc) throw new Error("sem cliente Supabase");
    const { data, error } = await client.rpc("sf_gerar_avisos_aniversario");
    if (error) throw error;
    return data;
  }, hojeLocal);
  let ultimoCtx = null;

  // Virada do dia com o app aberto: se já conhecemos o contexto (hook de
  // login ou tela aberta), gera o aviso do novo dia sem esperar reabrir
  // o app. Dedupe por conta/dia aqui + trava no servidor: sem duplicar.
  let ultimoDiaAviso = chaveData(hojeLocal());
  function verificarViradaAviso() {
    const dia = chaveData(hojeLocal());
    if (dia === ultimoDiaAviso) return;
    ultimoDiaAviso = dia;
    if (ultimoCtx) gerarAvisos(ultimoCtx);
  }
  if (typeof document !== "undefined") {
    setInterval(verificarViradaAviso, 60000)?.unref?.();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) verificarViradaAviso();
    });
  }

  async function gerarAvisos(ctx) {
    if (!ctx || ctx.isDemo?.()) return { gerado: false, motivo: "demo" };
    ultimoCtx = ctx;
    const conta = ctx.user?.()?.id || "";
    const r = await gerarAvisosDedup(conta);
    if (!r.gerado && r.motivo === "erro") {
      console.warn("Santa Força: aviso de aniversário não gerado (RPC pendente?)", r.erro?.message || r.erro);
    }
    return r;
  }

  /* Exemplos da demonstração: fictícios e rotulados, relativos a hoje
   * (um hoje, próximos dentro da janela e um fora, para a tela mostrar o
   * filtro). Nenhuma rede, nenhum aviso. */
  function exemplosDemo(hoje) {
    const em = (dias) => { const d = new Date(hoje); d.setDate(d.getDate() + dias); return { dia: d.getDate(), mes: d.getMonth() + 1 }; };
    return [
      { athlete_id: "demo-aniv-1", nome: "Atleta Exemplo Um", apelido: "Exemplo", foto: "", ...em(0), idade: 15 },
      { athlete_id: "demo-aniv-2", nome: "Atleta Exemplo Dois", apelido: "", foto: "", ...em(6), idade: 14 },
      { athlete_id: "demo-aniv-3", nome: "Atleta Exemplo Três", apelido: "Exemplo", foto: "", ...em(23), idade: 16 },
      { athlete_id: "demo-aniv-4", nome: "Atleta Exemplo Quatro", apelido: "", foto: "", ...em(80), idade: 15 }
    ];
  }

  async function montar(el, ctx) {
    garantirCss();
    const esc = ctx.esc || ((s) => String(s ?? ""));
    const demo = !!ctx.isDemo?.();
    const admin = !!ctx.isAdmin?.();
    let janela = JANELA_PADRAO;
    let rows = null;        // linhas cruas da RPC (ou exemplos)
    let meuId = null;       // athlete_id da própria pessoa
    let erro = "";
    let carregando = true;
    let destruido = false;
    let ultimoDia = chaveData(hojeLocal());
    let recarregandoVirada = false;

    const avatar = (item) => item.foto
      ? `<img class="sf-aniv-foto" src="${esc(item.foto)}" alt="Foto de ${esc(item.nome)}" loading="lazy">`
      : `<span class="sf-aniv-iniciais" aria-hidden="true">${esc(iniciais(item.nome))}</span>`;
    const linhaIdade = (item) => item.idade
      ? (item.diasAte === 0 ? `Completa ${item.idade} anos hoje` : `Completa ${item.idade} anos`)
      : "";
    const notaAjuste = (item) => item.ajustado ? " · nasceu em 29/02, celebrado em 28/02 neste ano" : "";
    const seloVoce = (item) => meuId && item.athleteId === meuId ? " · Você" : "";

    function render() {
      if (destruido) return;
      const cab = `<div class="sf-aniv-cab"><div><h2>Aniversariantes</h2>
        <p>Quem faz aniversário nos próximos ${janela} dias.</p></div>
        <div class="sf-aniv-acoes" role="group" aria-label="Período">
          <button type="button" class="sf-aniv-btn" data-janela="30" aria-pressed="${janela === 30}">30 dias</button>
          <button type="button" class="sf-aniv-btn" data-janela="60" aria-pressed="${janela === 60}">60 dias</button>
          ${demo ? "" : '<button type="button" class="sf-aniv-btn" data-acao="atualizar">Atualizar</button>'}
        </div></div>`;
      let corpo = "";
      if (carregando) {
        corpo = '<div class="sf-aniv-vazio" role="status"><p>Carregando aniversariantes…</p></div>';
      } else if (erro) {
        corpo = `<div class="sf-aniv-erro" role="alert"><p>${esc(erro)}</p>
          <button type="button" class="sf-aniv-btn" data-acao="atualizar">Tentar de novo</button></div>`;
      } else {
        const itens = prepararLista(rows, {
          hoje: hojeLocal(), janelaDias: janela,
          // Idade só para ADM, para a própria pessoa e nos exemplos da demo.
          mostrarIdadePara: (row) => demo || admin ||
            (!!meuId && String(row.athlete_id ?? row.id ?? "") === meuId)
        });
        const deHoje = itens.filter((i) => i.diasAte === 0);
        const proximos = itens.filter((i) => i.diasAte > 0);
        if (!itens.length) {
          corpo = `<div class="sf-aniv-vazio"><p>Nenhum aniversário nos próximos ${janela} dias.</p>
            <small>${rows && rows.length
              ? "Quando alguém da equipe estiver perto de fazer aniversário, aparece aqui."
              : "Ainda não há atletas ativos com data de nascimento cadastrada. O ADM cadastra a data na ficha do atleta."}</small></div>`;
        } else {
          if (deHoje.length) {
            corpo += `<h3 class="sf-aniv-hoje-titulo">Hoje tem aniversário</h3>
              <div class="sf-aniv-destaques">${deHoje.map((i) => `
                <article class="sf-aniv-card"><span class="sf-aniv-selo">Hoje</span>
                  ${avatar(i)}<strong>${esc(i.nome)}${esc(seloVoce(i))}</strong>
                  ${i.apelido ? `<span class="sf-aniv-apelido">“${esc(i.apelido)}”</span>` : ""}
                  <small>${esc(rotuloData(i))}${linhaIdade(i) ? ` · ${esc(linhaIdade(i))}` : ""}${esc(notaAjuste(i))}</small>
                </article>`).join("")}</div>`;
          }
          if (proximos.length) {
            corpo += `<ul class="sf-aniv-lista">${proximos.map((i) => `
              <li class="sf-aniv-item">${avatar(i)}
                <span class="sf-aniv-item-texto"><strong>${esc(i.nome)}${esc(seloVoce(i))}</strong>
                <small>${i.apelido ? `“${esc(i.apelido)}” · ` : ""}${esc(rotuloData(i))}${linhaIdade(i) ? ` · ${esc(linhaIdade(i))}` : ""}${esc(notaAjuste(i))}</small></span>
                <span class="sf-aniv-quando"><strong>${esc(rotuloQuando(i))}</strong>
                <small>${String(i.diaCelebrado).padStart(2, "0")}/${String(i.mesCelebrado).padStart(2, "0")}</small></span>
              </li>`).join("")}</ul>`;
          }
        }
      }
      el.innerHTML = `<section class="sf-aniv" aria-label="Aniversariantes">${cab}
        ${demo ? '<div class="sf-aniv-demo"><strong>Demonstração:</strong> aniversariantes de exemplo, fictícios. Nada é buscado na nuvem nem salvo aqui.</div>' : ""}
        ${corpo}
        <p class="sf-aniv-nota">${demo
          ? "Na conta real, a lista vem das fichas dos atletas ativos e, no dia, a equipe recebe o aviso no sininho."
          : "No dia do aniversário, a equipe recebe o aviso no sininho. Quem nasceu em 29/02 celebra em 28/02 nos anos sem 29/02."}</p>
      </section>`;
      el.querySelectorAll("[data-janela]").forEach((b) => b.addEventListener("click", () => {
        janela = Number(b.dataset.janela) || JANELA_PADRAO; render();
      }));
      el.querySelectorAll("[data-acao='atualizar']").forEach((b) =>
        b.addEventListener("click", () => carregar(true)));
    }

    async function carregar(forcarAviso, opcoes = {}) {
      // Recarga automática da virada não apaga a lista que já está na
      // tela: se falhar, mantém as linhas e só redesenha com o novo
      // "hoje" (diasAte/hoje atualizam; tenta de novo no próximo minuto).
      const automatico = !!opcoes.automatico && rows !== null;
      if (!automatico) { carregando = true; erro = ""; render(); }
      if (demo) { // somente leitura, sem rede
        rows = exemplosDemo(hojeLocal());
        carregando = false; ultimoDia = chaveData(hojeLocal()); render(); return true;
      }
      try {
        const client = await ctx.client();
        if (!client?.rpc) {
          if (automatico) { render(); return false; }
          erro = "Entre com a sua conta para ver os aniversariantes da equipe.";
          carregando = false; render(); return false;
        }
        meuId = (await ctx.athleteId().catch(() => null)) || null;
        const { data, error } = await client.rpc("sf_aniversariantes");
        if (error) throw error;
        rows = Array.isArray(data) ? data : [];
        carregando = false; ultimoDia = chaveData(hojeLocal()); render();
        // Aviso do dia no sininho: idempotente no servidor, deduplicado
        // nesta sessão; não bloqueia nem quebra a lista se falhar. Se a
        // chamada anterior falhou, "Atualizar" tenta de novo (falha não
        // marca como feito no dedupe).
        void forcarAviso;
        gerarAvisos(ctx);
        return true;
      } catch (e) {
        console.warn("Santa Força: falha ao carregar aniversariantes", e?.message || e);
        if (automatico) { render(); return false; }
        erro = "Não foi possível carregar os aniversariantes agora. Verifique a conexão e tente de novo.";
        carregando = false; render();
        return false;
      }
    }

    // Tela aberta na virada do dia (Fortaleza): recarrega a lista (idade
    // que completa e "hoje" mudam) e gera o aviso do novo dia.
    async function verificarVirada() {
      if (destruido || recarregandoVirada) return;
      if (chaveData(hojeLocal()) === ultimoDia) return;
      recarregandoVirada = true;
      try { await carregar(false, { automatico: true }); }
      finally { recarregandoVirada = false; }
    }
    const viradaTimer = setInterval(verificarVirada, 60000);
    viradaTimer?.unref?.();
    const aoVoltar = () => { if (!document.hidden) verificarVirada(); };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", aoVoltar);
    }

    render();
    carregar(false);
    return () => {
      destruido = true;
      clearInterval(viradaTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", aoVoltar);
      }
    };
  }

  root.SF_NOVIDADES = root.SF_NOVIDADES || [];
  if (!root.SF_NOVIDADES.some((n) => n && n.id === "aniversariantes")) {
    root.SF_NOVIDADES.push({
      id: "aniversariantes",
      titulo: "Aniversariantes",
      descricao: "Quem faz aniversário hoje e nos próximos dias, com aviso no sininho no dia.",
      icone: ICONE,
      publico: "ambos",
      montar
    });
  }

  // Para a integração ligar no login/carga da nuvem e para os testes.
  root.SF_ANIVERSARIANTES = {
    gerarAvisos, montar,
    _core: { ehBissexto, diaCelebrado, proximoAniversario, prepararLista,
      fotoSegura, iniciais, rotuloQuando, criarGeradorAvisos, exemplosDemo,
      hojeLocal, fortalezaParts }
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.SF_ANIVERSARIANTES;
  }
})();

/* Santa Força — camada de dados remotos. RLS no Supabase é a autoridade final.
 *
 * Contrato público (window.SF_DATA):
 *   list(table, { select, filters, order, limit, offset }) -> Promise<rows[]>
 *     Sem limit: pagina sozinho (500/página) até acabar — nunca devolve só
 *     a 1ª página em silêncio. rows.truncated=true se bater o teto de
 *     segurança. Com limit/offset: uma página só, como pedido.
 *   listAll(table, { select, filters, order }) -> Promise<{rows,truncated}>
 *   serverNowMs() / syncServerClock() -> relógio de referência do servidor
 *   insert(table, row|rows)                                 -> Promise<rows[]>
 *   upsert(table, row|rows, onConflict)                     -> Promise<rows[]>
 *   update(table, id, changes, idColumn = "id")             -> Promise<row>
 *   remove(table, id, idColumn = "id")                      -> Promise<true>
 *   removeWhere(table, filters)                             -> Promise<true>
 *   subscribe(table, callback, filter?, options?)           -> Promise<unsubscribe>
 *   rpc("sf_score_start"|"sf_score_point"|"sf_score_finish"|"sf_score_cancel", params)                 -> Promise<result>
 *     Contrato do placar transacional (servidor, outro agente):
 *     sf_live_score_transition(p_action text, p_game_id uuid,
 *       p_period text, p_base_home int, p_base_away int,
 *       p_event_id uuid, p_side text, p_points int) returns jsonb
 *     p_action: start|point|finish|cancel. A função deve travar a linha
 *     de games (FOR UPDATE), conferir papel admin, recusar ponto fora de
 *     "Ao vivo" e devolver {game_id,status,home_score,away_score,
 *     current_period,live_base_home,live_base_away}. Sem a função no
 *     banco (PGRST202), o cliente cai para as etapas antigas avisando
 *     que não houve transação — nunca finge atomicidade.
 *
 * Vínculo de conta: cada operação captura o UID (e o papel, nas escritas
 * de admin) no início e reconfere antes de disparar a consulta — se a
 * conta trocou no meio (getClient é assíncrono e o cliente Supabase já
 * responde pela sessão nova), a operação é abortada com SF_STALE_SESSION
 * em vez de ler/gravar sob a conta errada. Leituras também descartam o
 * resultado se a conta trocou durante a consulta; escritas já disparadas
 * devolvem o resultado (quem chama decide não pintar na sessão nova).
 * subscribe é amarrado ao UID da assinatura (options.expectedUserId ou a
 * conta atual): troca de conta/logout encerra o canal e nenhum evento da
 * conta anterior é entregue à nova.
 *
 * Erros do PostgREST/RLS nunca são engolidos: são relançados como Error com
 * mensagem em português (visível em toast/banner de quem chama) preservando
 * code/details/hint/status do erro original. UPDATE/DELETE que afetam 0
 * linhas (id inexistente ou RLS filtrando a linha) também viram erro
 * visível, em vez de falso sucesso.
 */
(() => {
  "use strict";

  /* Tabelas conhecidas do app. notices e trainings estão incluídas em todas
   * as listas: leitura para membros autenticados, escrita só do admin e
   * assinatura Realtime liberada (ver subscribe). */
  const TABLES = new Set([
    "profiles", "athletes", "trainings", "attendance", "games", "notices",
    "competitions", "sf_project_settings", "player_game_stats",
    "physical_assessments", "training_plans", "exercise_library",
    "team_lineups", "tactical_plays", "sf_reminders", "team_media",
    "team_documents", "game_score_events", "conversations",
    "conversation_members", "messages", "notice_reads"
  ]);
  const ADMIN_WRITE = new Set([
    "athletes", "trainings", "attendance", "games", "notices", "competitions",
    "sf_project_settings", "player_game_stats", "physical_assessments",
    "training_plans", "exercise_library", "team_lineups", "tactical_plays",
    "sf_reminders", "team_media", "team_documents", "game_score_events"
  ]);
  /* Leitura de membro autenticado. Inclui sf_project_settings, team_media,
   * team_documents e game_score_events, cujas políticas SELECT são
   * "to authenticated using (true)" — antes list() nessas tabelas falhava
   * no cliente mesmo com o banco liberando. A RLS continua decidindo o que
   * cada conta realmente enxerga (ex.: atleta só vê a própria ficha). */
  const MEMBER_READ = new Set([
    "profiles", "athletes", "trainings", "attendance", "games", "notices",
    "competitions", "sf_project_settings", "player_game_stats",
    "physical_assessments", "exercise_library", "training_plans",
    "team_lineups", "tactical_plays", "sf_reminders", "team_media",
    "team_documents", "game_score_events", "conversations",
    "conversation_members", "messages", "notice_reads"
  ]);

  const COLUMN_RE = /^[a-z_][a-z0-9_]*$/i;
  const account = () => window.SF_AUTH_USER || null;
  let uidCounter = 0;
  function uid() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
      }
    } catch { /* contexto sem crypto seguro: usa o fallback abaixo */ }
    uidCounter += 1;
    return `${Date.now().toString(36)}-${uidCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /* Conta capturada no início da operação: {uid, role}. */
  function captureAccount() {
    const acc = account();
    return acc && !acc.demo && acc.id ? { uid: acc.id, role: acc.role } : null;
  }
  function staleSessionError() {
    const error = new Error(
      "A conta mudou durante a operação; nada foi lido nem gravado sob a conta nova.");
    error.code = "SF_STALE_SESSION";
    error.sfDataError = true;
    return error;
  }
  function assertSameUid(captured) {
    if (!captured || account()?.id !== captured.uid || account()?.demo) {
      throw staleSessionError();
    }
  }
  function assertSameAccount(captured) {
    assertSameUid(captured);
    if (account()?.role !== captured.role) throw staleSessionError();
  }

  /* Timeout honesto: nenhuma operação fica pendurada para sempre.
   * Usa abortSignal do PostgREST quando existe; o Promise.race é a
   * garantia final. Em escrita, timeout NÃO prova que não gravou:
   * o erro diz isso (SF_TIMEOUT) para ninguém repetir no escuro —
   * formulários com UUID estável e a fila offline conferem antes. */
  const READ_TIMEOUT_MS = 20000;
  const WRITE_TIMEOUT_MS = 30000;
  function timeoutError(write) {
    const error = new Error(write
      ? "Tempo esgotado aguardando o servidor. Não dá para saber se a gravação chegou: confira a lista antes de repetir (o reenvio usa o mesmo identificador quando houver)."
      : "Tempo esgotado aguardando o servidor. Confira a conexão e tente de novo.");
    error.code = "SF_TIMEOUT";
    error.sfDataError = true;
    error.sfTimeout = true;
    return error;
  }
  async function withTimeout(query, ms, write = false) {
    let timer = null;
    let builder = query;
    try {
      if (typeof AbortController !== "undefined" && builder && typeof builder.abortSignal === "function") {
        const controller = new AbortController();
        builder = builder.abortSignal(controller.signal);
        timer = setTimeout(() => { try { controller.abort(); } catch { /* idem */ } }, ms);
      }
    } catch { /* sem abortSignal: o race abaixo ainda limita a espera */ }
    try {
      return await Promise.race([
        Promise.resolve(builder),
        new Promise((_, reject) => setTimeout(() => reject(timeoutError(write)), ms))
      ]);
    } catch (error) {
      if (error?.name === "AbortError" || /abort/i.test(String(error?.message || ""))) {
        throw timeoutError(write);
      }
      throw error;
    } finally { if (timer) clearTimeout(timer); }
  }

  async function client(captured) {
    if (!window.SF_AUTH?.isConfigured?.()) throw new Error("Entre na sua conta antes de acessar os dados.");
    if (!account() || account().demo) throw new Error("Entre com uma conta autenticada para acessar dados online.");
    const expected = captured || captureAccount();
    if (expected) assertSameUid(expected);
    const sb = await window.SF_AUTH.getClient();
    if (!sb || typeof sb.from !== "function") throw new Error("Conexão com a conta indisponível. Reabra o aplicativo e entre novamente.");
    if (expected) assertSameUid(expected);
    return sb;
  }

  function assertTable(table) {
    if (!TABLES.has(table)) throw new Error(`Tabela não permitida nesta versão: ${String(table)}.`);
  }
  function assertColumn(column, label = "Coluna") {
    if (typeof column !== "string" || !COLUMN_RE.test(column)) {
      throw new Error(`${label} inválida: ${String(column)}.`);
    }
    return column;
  }
  function assertId(id, label = "Identificador do registro") {
    if (id === null || id === undefined || (typeof id === "string" && !id.trim())) {
      throw new Error(`${label} não informado.`);
    }
    return id;
  }
  function assertRows(rows) {
    const list = Array.isArray(rows) ? rows : [rows];
    if (!list.length || list.some(row => !row || typeof row !== "object" || Array.isArray(row) || !Object.keys(row).length)) {
      throw new Error("Informe ao menos um registro válido para gravar.");
    }
    return rows;
  }
  function assertChanges(changes) {
    if (!changes || typeof changes !== "object" || Array.isArray(changes) || !Object.keys(changes).length) {
      throw new Error("Nenhuma alteração foi informada.");
    }
    return changes;
  }
  /* Devolve a conta capturada: quem chama reconfere UID+papel logo antes
     de disparar a escrita (assertSameAccount). */
  function assertAdminWrite(table, action) {
    const captured = captureAccount();
    if (!captured || captured.role !== "admin" || !ADMIN_WRITE.has(table)) {
      throw new Error(`Somente o administrador pode ${action} estes dados (${table}).`);
    }
    return captured;
  }
  function assertAdminAccount(action) {
    const captured = captureAccount();
    if (!captured || captured.role !== "admin") {
      throw new Error(`Somente o administrador pode ${action}.`);
    }
    return captured;
  }

  /* Traduz o erro do Supabase para uma mensagem visível e acionável,
   * sem perder code/details/hint/status para diagnóstico. */
  function toDataError(error, actionLabel) {
    if (error && error.sfDataError) return error;
    const original = String(error?.message || error || "erro desconhecido").trim();
    const code = error?.code || null;
    const status = error?.status || error?.statusCode || null;
    const isRls = code === "42501" || status === 401 || status === 403 ||
      /row-level security|permission denied|violates row-level|new row violates/i.test(original);
    const isMissingTable = code === "42P01" || code === "PGRST205" ||
      /relation .* does not exist|could not find the table/i.test(original);
    let message;
    if (isRls) {
      message = `${actionLabel} não foi permitido para esta conta. ` +
        "Confira se você entrou com a conta certa (administrador para gravar) e tente de novo.";
    } else if (isMissingTable) {
      message = `${actionLabel} ainda não está disponível. ` +
        "Nada foi alterado; tente de novo mais tarde.";
    } else if (code === "PGRST116") {
      message = `${actionLabel} não encontrou o registro. Ele pode ter sido removido ou não estar disponível para esta conta.`;
    } else {
      message = `${actionLabel} não foi concluído. Confira a conexão e tente de novo.`;
    }
    // Código/detalhes ficam nas propriedades do erro (console), não na tela.
    const wrapped = new Error(message);
    wrapped.sfDataError = true;
    wrapped.code = code;
    wrapped.details = error?.details || null;
    wrapped.hint = error?.hint || null;
    wrapped.status = status;
    wrapped.rls = isRls;
    wrapped.cause = error;
    return wrapped;
  }

  function noRowsError(actionLabel, table) {
    const error = new Error(
      `${actionLabel} não alterou nenhum registro. ` +
      "O registro pode não existir ou não estar disponível para esta conta; nada foi alterado."
    );
    error.sfDataError = true;
    error.code = "SF_NO_ROWS";
    error.rls = true;
    return error;
  }

  /* Aplica filtros { coluna: valor }: null vira IS NULL, array vira IN,
   * undefined é ignorado (antes virava eq.undefined e quebrava a consulta).
   * Retorna false quando um filtro IN vazio torna o resultado vazio. */
  function applyFilters(query, filters) {
    for (const [column, value] of Object.entries(filters || {})) {
      assertColumn(column, "Coluna de filtro");
      if (value === undefined) continue;
      if (value === null) query = query.is(column, null);
      else if (Array.isArray(value)) {
        if (!value.length) return null;
        query = query.in(column, value);
      } else query = query.eq(column, value);
    }
    return query;
  }

  /* ---- Relógio de referência do servidor -------------------------------
   * O relógio do aparelho pode estar adiantado/atrasado e não pode decidir
   * sozinho se um lembrete de 24h venceu. O cabeçalho Date da resposta do
   * gateway do Supabase é legível no navegador (header CORS-safelisted) e
   * vira a âncora: serverNowMs() avança pelo relógio monotônico
   * (performance.now), imune a troca de hora no aparelho durante a sessão.
   * O deslocamento (offset) fica salvo para valer já na abertura seguinte,
   * mesmo offline, até a próxima sincronização. Sem rede e sem offset
   * salvo, cai no relógio do aparelho (única referência disponível). */
  const CLOCK_OFFSET_KEY = "sf-server-clock-offset-ms";
  let clockAnchor = null; // { serverMs, perfMs }
  let clockSyncPromise = null;
  function persistedClockOffset() {
    try {
      const value = Number(localStorage.getItem(CLOCK_OFFSET_KEY));
      return Number.isFinite(value) ? value : 0;
    } catch { return 0; }
  }
  function serverNowMs() {
    if (clockAnchor && typeof performance !== "undefined" && performance.now) {
      return clockAnchor.serverMs + (performance.now() - clockAnchor.perfMs);
    }
    return Date.now() + persistedClockOffset();
  }
  async function syncServerClock() {
    if (clockSyncPromise) return clockSyncPromise;
    const base = String(window.SF_SUPABASE_CONFIG?.projectUrl || "").replace(/\/+$/, "");
    if (!base || typeof fetch !== "function") return null;
    clockSyncPromise = (async () => {
      try {
        const startedAt = Date.now();
        const response = await withTimeout(fetch(`${base}/rest/v1/`, { method: "GET", cache: "no-store" }), 8000);
        const endedAt = Date.now();
        const serverMs = Date.parse(response.headers.get("date") || "");
        if (!Number.isFinite(serverMs)) return null;
        // Date tem resolução de 1s; soma metade do RTT como estimativa.
        const anchored = serverMs + Math.max(0, (endedAt - startedAt) / 2);
        clockAnchor = {
          serverMs: anchored,
          perfMs: typeof performance !== "undefined" && performance.now ? performance.now() : 0
        };
        try { localStorage.setItem(CLOCK_OFFSET_KEY, String(Math.round(anchored - endedAt))); } catch { /* segue em memória */ }
        window.dispatchEvent(new CustomEvent("sf:server-clock", { detail: { serverNowMs: anchored } }));
        return anchored;
      } catch { return null; /* offline: mantém offset salvo/relógio local */ }
      finally { clockSyncPromise = null; }
    })();
    return clockSyncPromise;
  }
  window.SF_SERVER_NOW_MS = serverNowMs;
  window.SF_SYNC_SERVER_CLOCK = syncServerClock;
  // Relógio do servidor só com conta real: sem conta/demo não faz fetch.
  const syncClockIfRealAccount = () => {
    const u = window.SF_AUTH_USER;
    if (u && !u.demo) syncServerClock();
  };
  if (typeof window.addEventListener === "function") {
    window.addEventListener("online", syncClockIfRealAccount);
    window.addEventListener("sf:authenticated", syncClockIfRealAccount);
  }

  const PAGE_SIZE = 500;
  const MAX_PAGES = 40; // teto de segurança: 20.000 registros por lista
  // Coluna de desempate estável por tabela (profiles/settings não têm id uuid).
  const TIEBREAK_COLUMN = { profiles: "user_id", sf_project_settings: "id", conversation_members: "conversation_id", notice_reads: "notice_id" };
  function buildListQuery(sb, table, options) {
    let q = sb.from(table).select(typeof options.select === "string" && options.select.trim() ? options.select : "*");
    if (options.filters) {
      q = applyFilters(q, options.filters);
      if (!q) return null; // filtro IN vazio: nenhum registro pode atender
    }
    const order = options.order
      ? (typeof options.order === "string" ? { column: options.order } : options.order)
      : null;
    if (order) {
      q = q.order(assertColumn(order.column, "Coluna de ordenação"), {
        ascending: order.ascending !== false,
        ...(order.nullsFirst !== undefined ? { nullsFirst: !!order.nullsFirst } : {})
      });
    }
    // Desempate estável entre páginas: ordenar só por coluna com repetidos
    // (nome, data) podia repetir/pular linha ao paginar por offset.
    const tiebreak = TIEBREAK_COLUMN[table] || "id";
    if (order?.column !== tiebreak) q = q.order(tiebreak, { ascending: true });
    return q;
  }
  async function listPage(sb, table, options, offset, limit, captured) {
    const q = buildListQuery(sb, table, options);
    if (!q) return [];
    assertSameUid(captured);
    const { data, error } = await withTimeout(q.range(offset, offset + limit - 1), READ_TIMEOUT_MS);
    if (error) throw toDataError(error, `Consultar "${table}"`);
    /* Leitura da conta anterior não é entregue à conta nova. */
    assertSameUid(captured);
    return data || [];
  }
  /* Paginação real até o fim. truncated=true só no teto de segurança —
   * quem chama TEM que avisar na tela (nada some em silêncio). */
  async function listAll(table, options = {}, captured = captureAccount()) {
    assertTable(table);
    if (!MEMBER_READ.has(table)) throw new Error(`Acesso de leitura não disponível para "${table}".`);
    const sb = await client(captured);
    const rows = [];
    const seen = new Set();
    let truncated = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const batch = await listPage(sb, table, options, page * PAGE_SIZE, PAGE_SIZE, captured);
      let added = 0;
      for (const row of batch) {
        const key = row?.id != null ? String(row.id) : row?.user_id && row?.conversation_id ? `c:${row.conversation_id}:${row.user_id}` : row?.user_id && row?.notice_id ? `n:${row.notice_id}:${row.user_id}` : row?.user_id ? `u:${row.user_id}` : null;
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        rows.push(row); added++;
      }
      if (batch.length < PAGE_SIZE) break;
      if (!added) { truncated = true; break; } // fonte ignorou offset
      if (page === MAX_PAGES - 1) truncated = true;
    }
    return { rows, truncated };
  }
  async function list(table, options = {}) {
    assertTable(table);
    if (!MEMBER_READ.has(table)) throw new Error(`Acesso de leitura não disponível para "${table}".`);
    const captured = captureAccount();
    const hasLimit = Number.isFinite(options.limit);
    const hasOffset = Number.isFinite(options.offset) && options.offset > 0;
    if (!hasLimit && !hasOffset) {
      // Sem teto pedido: busca TUDO paginando. Antes, sem limit o PostgREST
      // cortava em ~1000 e com limit:100 o sininho perdia aviso em silêncio.
      const { rows, truncated } = await listAll(table, options, captured);
      rows.truncated = truncated;
      return rows;
    }
    const sb = await client(captured);
    const limit = hasLimit ? Math.max(1, Math.min(Math.trunc(options.limit), PAGE_SIZE)) : PAGE_SIZE;
    const offset = hasOffset ? Math.trunc(options.offset) : 0;
    return listPage(sb, table, options, offset, limit, captured);
  }

  async function insert(table, rows) {
    assertTable(table);
    const captured = assertAdminWrite(table, "cadastrar");
    assertRows(rows);
    const sb = await client(captured);
    assertSameAccount(captured);
    const { data, error } = await withTimeout(sb.from(table).insert(rows).select(), WRITE_TIMEOUT_MS, true);
    if (error) throw toDataError(error, `Cadastrar em "${table}"`);
    if (!data || !data.length) {
      throw toDataError(
        new Error("o registro criado não foi confirmado. Confira a lista antes de tentar de novo para não duplicar."),
        `Cadastrar em "${table}"`
      );
    }
    return data;
  }

  async function update(table, id, changes, idColumn = "id") {
    assertTable(table);
    assertId(id);
    assertChanges(changes);
    assertColumn(idColumn, "Coluna de identificação");
    if (table === "profiles") {
      const forbidden = ["role", "athlete_id", "user_id", "id"];
      if (Object.keys(changes).some(k => forbidden.includes(k))) {
        throw new Error("Campos de permissão e vínculo não podem ser alterados pelo aplicativo.");
      }
      const captured = captureAccount();
      if (!captured || (captured.role !== "student" && captured.role !== "admin")) throw new Error("Sessão inválida.");
      // Atleta só altera o próprio perfil; a RLS continua sendo a autoridade.
      if (captured.role === "student" && String(id) !== String(captured.uid)) {
        throw new Error("Você só pode alterar o seu próprio perfil.");
      }
      const sb = await client(captured);
      assertSameAccount(captured);
      const { data, error } = await withTimeout(sb.from("profiles").update(changes).eq("user_id", id).select(), WRITE_TIMEOUT_MS, true);
      if (error) throw toDataError(error, `Editar "profiles"`);
      if (!data || !data.length) throw noRowsError("Editar o perfil", "profiles");
      return data[0];
    }
    const captured = assertAdminWrite(table, "editar");
    const sb = await client(captured);
    assertSameAccount(captured);
    const { data, error } = await withTimeout(sb.from(table).update(changes).eq(idColumn, id).select(), WRITE_TIMEOUT_MS, true);
    if (error) throw toDataError(error, `Editar em "${table}"`);
    if (!data || !data.length) throw noRowsError("Editar o registro", table);
    if (data.length > 1) {
      throw new Error(`A edição em "${table}" afetou ${data.length} registros; "${idColumn}" não identifica um único registro.`);
    }
    return data[0];
  }

  async function upsert(table, rows, onConflict) {
    assertTable(table);
    const captured = assertAdminWrite(table, "gravar");
    assertRows(rows);
    if (!onConflict || typeof onConflict !== "string") {
      throw new Error("Informe a chave de conflito para evitar registros duplicados.");
    }
    onConflict.split(",").forEach(column => assertColumn(column.trim(), "Coluna de conflito"));
    const sb = await client(captured);
    assertSameAccount(captured);
    const { data, error } = await withTimeout(sb.from(table).upsert(rows, { onConflict }).select(), WRITE_TIMEOUT_MS, true);
    if (error) throw toDataError(error, `Gravar em "${table}"`);
    if (!data || !data.length) {
      throw toDataError(
        new Error("o registro gravado não foi confirmado. Confira a lista antes de tentar de novo."),
        `Gravar em "${table}"`
      );
    }
    return data;
  }

  async function remove(table, id, idColumn = "id") {
    assertTable(table);
    const captured = assertAdminWrite(table, "excluir");
    assertId(id);
    assertColumn(idColumn, "Coluna de identificação");
    const sb = await client(captured);
    assertSameAccount(captured);
    // .select() confirma quantas linhas saíram: sem isso, DELETE filtrado
    // pela RLS (0 linhas) parecia sucesso e a tela anunciava a exclusão.
    const { data, error } = await withTimeout(sb.from(table).delete().eq(idColumn, id).select(), WRITE_TIMEOUT_MS, true);
    if (error) throw toDataError(error, `Excluir de "${table}"`);
    if (!data || !data.length) throw noRowsError("Excluir o registro", table);
    return true;
  }

  async function removeWhere(table, filters) {
    assertTable(table);
    const captured = assertAdminWrite(table, "excluir");
    const entries = Object.entries(filters || {}).filter(([, value]) => value !== undefined);
    if (!entries.length) throw new Error("A exclusão exige pelo menos um filtro específico.");
    const sb = await client(captured);
    // 0 linhas aqui pode ser legítimo (ex.: limpar chamada ainda vazia),
    // por isso não é erro; erro de RLS/grants continua sendo lançado.
    let query = applyFilters(sb.from(table).delete(), Object.fromEntries(entries));
    if (!query) return true; // filtro IN vazio: nada a excluir
    assertSameAccount(captured);
    const { error } = await withTimeout(query.select(), WRITE_TIMEOUT_MS, true);
    if (error) throw toDataError(error, `Excluir de "${table}"`);
    return true;
  }

  function assertStoragePath(path) {
    if (typeof path !== "string" || !path.trim() || path.startsWith("/") ||
        path.split("/").some(part => part === ".." || part === "")) {
      throw new Error("Caminho de arquivo inválido.");
    }
    return path;
  }

  async function uploadPrivate(file, folder = "team") {
    const captured = assertAdminAccount("enviar arquivos");
    const maxBytes = 50 * 1024 * 1024;
    // File ou Blob com nome (ex.: foto comprimida/legado convertido).
    if (!file || typeof file.size !== "number" || !file.size || file.size > maxBytes || typeof file.name !== "string" || !file.name) throw new Error("Arquivo inválido ou maior que 50 MB.");
    // Mesma lista do bucket sf-team-media (MIGRACAO-MODULOS-NUVEM.sql):
    // galeria, documentos da equipe e vídeos da biblioteca.
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain", "text/csv", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "video/mp4", "video/webm", "video/quicktime"];
    if (!allowed.includes(file.type)) throw new Error("Formato não permitido. Use JPG, PNG, WEBP, GIF, PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, TXT, CSV, MP4, WEBM ou MOV.");
    if (typeof folder !== "string" || !/^[a-z0-9][a-z0-9/_-]*$/i.test(folder) || folder.includes("..")) {
      throw new Error("Pasta de destino inválida.");
    }
    const sb = await client(captured);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${folder}/${Date.now()}-${uid()}-${safeName}`;
    assertSameAccount(captured);
    const { data, error } = await withTimeout(sb.storage.from("sf-team-media").upload(path, file, { contentType: file.type, upsert: false }), 120000, true);
    if (error) throw toDataError(error, "Enviar arquivo para o armazenamento privado");
    return { path: data.path, fileName: file.name, mimeType: file.type, fileSize: file.size };
  }

  async function createSignedUrl(path, expiresIn = 3600) {
    if (!path) return null;
    assertStoragePath(path);
    const captured = captureAccount();
    const sb = await client(captured);
    assertSameUid(captured);
    const { data, error } = await withTimeout(sb.storage.from("sf-team-media").createSignedUrl(path, expiresIn), READ_TIMEOUT_MS);
    if (error) throw toDataError(error, "Gerar link temporário do arquivo");
    /* URL assinada gerada para a conta anterior não vai para a nova. */
    assertSameUid(captured);
    return data?.signedUrl || null;
  }

  async function removePrivate(path) {
    const captured = assertAdminAccount("remover arquivos");
    if (!path) return true;
    assertStoragePath(path);
    const sb = await client(captured);
    assertSameAccount(captured);
    const { error } = await withTimeout(sb.storage.from("sf-team-media").remove([path]), WRITE_TIMEOUT_MS, true);
    if (error) throw toDataError(error, "Remover arquivo do armazenamento privado");
    return true;
  }

  async function downloadPrivate(path) {
    assertStoragePath(path);
    const captured = captureAccount();
    const sb = await client(captured);
    assertSameUid(captured);
    const { data, error } = await withTimeout(sb.storage.from("sf-team-media").download(path), 120000);
    if (error) throw toDataError(error, "Baixar arquivo do armazenamento privado");
    assertSameUid(captured);
    return data;
  }

  /* RPC transacional do placar (contrato no topo). Só esta função é
   * liberada por aqui; UID/papel conferidos antes de disparar. Função
   * ausente no banco vira erro SF_RPC_MISSING para o cliente cair nas
   * etapas antigas sem fingir transação. */
  async function rpc(name, params = {}) {
    if (!["sf_score_start","sf_score_point","sf_score_finish","sf_score_cancel"].includes(name)) throw new Error(`RPC não permitida nesta versão: ${String(name)}.`);
    const captured = assertAdminAccount("alterar o placar ao vivo");
    const sb = await client(captured);
    assertSameAccount(captured);
    if (typeof sb.rpc !== "function") {
      const e = new Error("Cliente Supabase sem suporte a RPC."); e.code = "SF_RPC_MISSING"; e.sfDataError = true; throw e;
    }
    const { data, error } = await withTimeout(sb.rpc(name, params), WRITE_TIMEOUT_MS, true);
    if (error) {
      const missing = error.code === "PGRST202" || error.code === "42883" ||
        /could not find the function|function .* does not exist/i.test(String(error.message || ""));
      if (missing) {
        const e = new Error("A função transacional do placar ainda não existe no banco.");
        e.code = "SF_RPC_MISSING"; e.sfDataError = true; e.cause = error; throw e;
      }
      throw toDataError(error, "Alterar o placar ao vivo");
    }
    return data;
  }

  /* Diário local por conta dos registros do núcleo já confirmados na
   * nuvem (mesma ideia do diário dos módulos): reenvio de formulário
   * cujo registro foi apagado por outro ADM não recria o registro. */
  const appliedKeyFor = (uid) => `sf-core-applied-v1:${encodeURIComponent(String(uid))}`;
  function rememberApplied(table, id, ownerUid) {
    /* ownerUid capturado na origem da gravação: se a conta trocou
     * enquanto a rede respondia, o diário vai para a dona original,
     * nunca para a conta nova. Sem ownerUid, vale a conta atual. */
    const uid = ownerUid ? String(ownerUid) : captureAccount()?.uid;
    if (!uid || !table || !id) return;
    try {
      const key = appliedKeyFor(uid);
      const list = JSON.parse(localStorage.getItem(key) || "[]").filter(x => x !== `${table}:${id}`);
      list.push(`${table}:${id}`);
      localStorage.setItem(key, JSON.stringify(list.slice(-500)));
    } catch { /* diário é proteção extra; a conferência no servidor continua */ }
  }
  function wasApplied(table, id, ownerUid) {
    const uid = ownerUid ? String(ownerUid) : captureAccount()?.uid;
    if (!uid || !table || !id) return false;
    try {
      return JSON.parse(localStorage.getItem(appliedKeyFor(uid)) || "[]")
        .includes(`${table}:${id}`);
    } catch { return false; }
  }

  /* filter: string do PostgREST ("id=eq.<uuid>") ou
   * { column, operator = "eq", value }. Retorna undefined sem filtro. */
  function normalizeRealtimeFilter(filter) {
    if (filter === undefined || filter === null || filter === "") return undefined;
    if (typeof filter === "string") {
      if (!/^[a-z_][a-z0-9_]*=(eq|neq|gt|gte|lt|lte|in|like|ilike|is)\..+/i.test(filter.trim())) {
        throw new Error(`Filtro Realtime inválido: "${filter}". Use o formato coluna=eq.valor.`);
      }
      return filter.trim();
    }
    if (typeof filter === "object" && !Array.isArray(filter)) {
      const column = assertColumn(filter.column, "Coluna do filtro Realtime");
      const operator = String(filter.operator || "eq").toLowerCase();
      if (!["eq", "neq", "gt", "gte", "lt", "lte", "in", "like", "ilike", "is"].includes(operator)) {
        throw new Error(`Operador de filtro Realtime não suportado: ${operator}.`);
      }
      assertId(filter.value, "Valor do filtro Realtime");
      const value = Array.isArray(filter.value) ? `(${filter.value.join(",")})` : String(filter.value);
      return `${column}=${operator}.${value}`;
    }
    throw new Error("Filtro Realtime inválido. Use uma string coluna=eq.valor ou { column, value }.");
  }

  /* Assina INSERT/UPDATE/DELETE de uma tabela (notices, trainings, ...).
   *
   * - Cada assinatura usa um canal próprio e único: assinar "notices" e
   *   "trainings" ao mesmo tempo não colide, e cancelar uma não derruba a
   *   outra. unsubscribe é idempotente e cancela reconexão pendente.
   * - A Promise só resolve depois que o canal confirma SUBSCRIBED. Se a
   *   conexão inicial falhar (RLS, tabela fora da publicação
   *   supabase_realtime, rede), tenta de novo com espera crescente e, ao
   *   esgotar maxInitialAttempts, REJEITA com erro visível — antes ela
   *   resolvia na hora e a falha ficava silenciosa.
   * - Na primeira conexão, callback recebe uma única vez
   *   { eventType: "SUBSCRIBED", table } para quem chama recarregar a
   *   lista e fechar a janela entre a carga inicial e a assinatura (sem
   *   tratar como registro novo/toast). Depois de conectado,
   *   CHANNEL_ERROR/TIMED_OUT/CLOSED disparam reconexão automática com
   *   backoff (1s, 2s, 4s... até 30s). Ao reconectar, callback recebe
   *   { eventType: "RECONNECTED", table } para quem chama recarregar a
   *   lista e não perder mudanças do período offline. Falhas também vão
   *   para options.onError/onStatus, para o console e para o evento
   *   window "sf:realtime-status".
   * - A assinatura é amarrada ao UID dono (options.expectedUserId ou a
   *   conta atual no momento da chamada): logout/troca de conta encerra o
   *   canal, cancela reconexão e nenhum evento/status da conta anterior é
   *   entregue depois da troca. Reconexão só acontece sob o mesmo UID e
   *   com o JWT da sessão desse UID.
   * - options: { events?: ["INSERT"|"UPDATE"|"DELETE"|"*"], onStatus?,
   *              onError?, maxInitialAttempts?, retryDelaysMs?,
   *              subscribeTimeoutMs?, expectedUserId? }
   *
   * Pré-requisito no banco (fora do alcance deste arquivo): a tabela precisa
   * estar na publicação supabase_realtime e a política SELECT precisa
   * permitir a conta; sem isso o canal responde CHANNEL_ERROR e o erro
   * acima aparece para o usuário em vez de fingir que assinou. */
  function subscribe(table, callback, filter, options = {}) {
    return new Promise((resolveFirst, rejectFirst) => {
      let stopped = false;
      let settled = false;
      let everSubscribed = false;
      let channelSubscribed = false; // SUBSCRIBED duplicado do mesmo canal é ignorado
      let attempt = 0;      // conexões tentadas antes do primeiro SUBSCRIBED
      let retryStreak = 0;  // falhas seguidas, para o backoff da reconexão
      let events = ["*"];
      let pgFilter;
      let channel = null;
      let sbRef = null;
      let retryTimer = null;
      let timeoutTimer = null;
      let attemptSeq = 0;
      /* UID dono desta assinatura, capturado na chamada. */
      const ownerUid = options.expectedUserId
        ? String(options.expectedUserId)
        : (account() && !account().demo ? account().id : null);
      const ownerCurrent = () =>
        !!ownerUid && account()?.id === ownerUid && !account()?.demo;

      const delays = Array.isArray(options.retryDelaysMs) && options.retryDelaysMs.length
        ? options.retryDelaysMs.map(d => Math.max(0, Number(d) || 0))
        : [1000, 2000, 4000, 8000, 15000, 30000];
      const maxInitialAttempts = Math.max(1, Math.trunc(options.maxInitialAttempts) || 3);
      const subscribeTimeoutMs = Math.max(1000, Math.trunc(options.subscribeTimeoutMs) || 15000);

      function notifyStatus(status, error) {
        const detail = { table, status, error: error ? error.message : null };
        try { options.onStatus?.(status, error || null); } catch { /* ouvinte não pode derrubar o canal */ }
        if (error) {
          try { options.onError?.(error); } catch { /* idem */ }
          console.error(`Santa Força: Realtime de "${table}" — ${status}: ${error.message}`);
        }
        try {
          window.dispatchEvent(new CustomEvent("sf:realtime-status", { detail }));
        } catch { /* ambiente sem CustomEvent */ }
      }

      function clearTimers() {
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
      }

      function dropChannel() {
        const current = channel;
        channel = null;
        if (current && sbRef && typeof sbRef.removeChannel === "function") {
          try {
            const result = sbRef.removeChannel(current);
            if (result && typeof result.catch === "function") result.catch(() => {});
          } catch { /* canal já encerrado */ }
        }
      }

      function unsubscribe() {
        if (stopped) return;
        stopped = true;
        channelSubscribed = false;
        attemptSeq += 1; // invalida callbacks de status ainda em voo
        clearTimers();
        dropChannel();
        notifyStatus("CLOSED", null);
        if (!settled) {
          settled = true;
          const error = new Error(`Assinatura Realtime de "${table}" cancelada antes de conectar.`);
          error.code = "SF_SUBSCRIBE_CANCELLED";
          rejectFirst(error);
        }
      }

      /* Conta trocou/saiu: encerra de vez (sem reconectar sob outra
         conta) e rejeita se a assinatura inicial ainda não resolveu. */
      function stopForAccountChange() {
        if (stopped) return;
        stopped = true;
        channelSubscribed = false;
        attemptSeq += 1;
        clearTimers();
        dropChannel();
        notifyStatus("CLOSED", null);
        if (!settled) { settled = true; rejectFirst(staleSessionError()); }
      }

      function failAttempt(error, status) {
        if (stopped) return;
        if (!ownerCurrent()) { stopForAccountChange(); return; }
        channelSubscribed = false;
        clearTimers();
        dropChannel();
        notifyStatus(status, error);
        if (!everSubscribed && attempt >= maxInitialAttempts) {
          stopped = true;
          if (!settled) { settled = true; rejectFirst(error); }
          return;
        }
        retryStreak += 1;
        const delay = delays[Math.min(retryStreak - 1, delays.length - 1)] ?? 30000;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (ownerCurrent()) connect(); else stopForAccountChange();
        }, delay);
      }

      function realtimeError(status, cause) {
        if (cause?.message) console.error("Santa Força: atualizações", table, status, cause.message);
        const error = new Error(
          "As atualizações automáticas não conectaram. " +
          "Verifique a conexão; o aplicativo tenta de novo sozinho."
        );
        error.code = status;
        error.rls = status === "CHANNEL_ERROR";
        error.cause = cause || null;
        return error;
      }

      async function connect() {
        if (stopped) return;
        if (!ownerCurrent()) { stopForAccountChange(); return; }
        attempt += 1;
        const myAttempt = ++attemptSeq;
        let sb;
        try {
          sb = await client({ uid: ownerUid });
          // O Realtime avalia a RLS com o JWT da sessão; garante o token
          // atual no socket antes de assinar (e a cada reconexão).
          if (typeof sb.auth?.getSession === "function" && typeof sb.realtime?.setAuth === "function") {
            const { data, error } = await sb.auth.getSession();
            if (error) throw toDataError(error, "Confirmar a sessão para o Realtime");
            const token = data?.session?.access_token;
            if (!token) throw new Error("Sessão expirada. Entre novamente para receber atualizações em tempo real.");
            /* JWT de outra conta (troca no meio do getSession): não assina. */
            const sessionUid = data?.session?.user?.id;
            if (sessionUid && sessionUid !== ownerUid) throw staleSessionError();
            if (!ownerCurrent()) throw staleSessionError();
            sb.realtime.setAuth(token);
          }
        } catch (error) {
          if (stopped || myAttempt !== attemptSeq) return;
          if (!ownerCurrent() || error?.code === "SF_STALE_SESSION") {
            // Logout/troca no meio da (re)conexão: encerra em vez de
            // tentar para sempre ou assinar sob a conta nova.
            stopForAccountChange();
            return;
          }
          failAttempt(error.sfDataError ? error : toDataError(error, `Assinar atualizações de "${table}"`), "CHANNEL_ERROR");
          return;
        }
        if (stopped || myAttempt !== attemptSeq) return;
        if (!ownerCurrent()) { stopForAccountChange(); return; }
        sbRef = sb;
        if (typeof sb.channel !== "function") {
          failAttempt(new Error("Atualizações automáticas indisponíveis neste aparelho."), "CHANNEL_ERROR");
          return;
        }

        const myChannel = sb.channel(`sf-${table}-${uid()}`);
        channel = myChannel;
        const deliver = payload => {
          if (stopped) return;
          if (!ownerCurrent()) { stopForAccountChange(); return; }
          try { callback(payload); }
          catch (error) { console.error(`Santa Força: erro ao tratar atualização de "${table}"`, error); }
        };
        for (const event of events) {
          myChannel.on("postgres_changes",
            { event, schema: "public", table, ...(pgFilter ? { filter: pgFilter } : {}) },
            deliver);
        }

        timeoutTimer = setTimeout(() => {
          if (stopped || channel !== myChannel) return;
          if (!ownerCurrent()) { stopForAccountChange(); return; }
          attemptSeq += 1;
          failAttempt(realtimeError("TIMED_OUT", null), "TIMED_OUT");
        }, subscribeTimeoutMs);

        try {
          myChannel.subscribe((status, cause) => {
            if (stopped || channel !== myChannel) return; // canal antigo/stale
            if (!ownerCurrent()) { stopForAccountChange(); return; }
            if (status === "SUBSCRIBED") {
              if (channelSubscribed) return; // status repetido: não duplicar refresh
              channelSubscribed = true;
              clearTimers();
              const reconnected = everSubscribed;
              everSubscribed = true;
              attempt = 0;
              retryStreak = 0;
              notifyStatus("SUBSCRIBED", null);
              if (!settled) { settled = true; resolveFirst(unsubscribe); }
              // Primeira conexão: SUBSCRIBED (uma vez) fecha a janela entre
              // a carga inicial e a assinatura. Reconexões: RECONNECTED.
              deliver({
                eventType: reconnected ? "RECONNECTED" : "SUBSCRIBED",
                schema: "public", table, new: {}, old: {}, errors: null
              });
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
              attemptSeq += 1;
              failAttempt(realtimeError(status, cause), status);
            }
          });
        } catch (error) {
          if (channel === myChannel) failAttempt(realtimeError("CHANNEL_ERROR", error), "CHANNEL_ERROR");
        }
      }

      // Erro de uso (tabela/filtro/callback/evento): rejeita a Promise na
      // hora, sem conectar nem tentar de novo — e sem lançar síncrono, para
      // quem chama tratar no mesmo catch da conexão.
      try {
        assertTable(table);
        if (!MEMBER_READ.has(table)) throw new Error(`Assinatura Realtime não disponível para "${table}".`);
        if (typeof callback !== "function") throw new Error("Informe uma função para receber as atualizações Realtime.");
        const requested = Array.isArray(options.events) && options.events.length ? options.events : ["*"];
        events = [...new Set(requested.map(e => String(e).toUpperCase()))];
        if (events.some(e => !["*", "INSERT", "UPDATE", "DELETE"].includes(e))) {
          throw new Error(`Evento Realtime inválido: ${events.join(", ")}. Use INSERT, UPDATE, DELETE ou *.`);
        }
        pgFilter = normalizeRealtimeFilter(filter);
        if (!ownerUid) {
          throw new Error("Entre com uma conta autenticada para assinar atualizações em tempo real.");
        }
        if (!ownerCurrent()) throw staleSessionError();
      } catch (error) {
        stopped = true;
        /* Troca de conta antes de assinar não é falha do canal. */
        if (error?.code !== "SF_STALE_SESSION") notifyStatus("CHANNEL_ERROR", error);
        settled = true;
        rejectFirst(error);
        return;
      }
      connect();
    });
  }

  window.SF_DATA = Object.freeze({
    list, listAll, serverNowMs, syncServerClock,
    insert, upsert, update, remove, removeWhere,
    uploadPrivate, createSignedUrl, removePrivate, downloadPrivate,
    rpc, rememberApplied, wasApplied,
    subscribe,
    tables: Object.freeze([...TABLES])
  });
})();

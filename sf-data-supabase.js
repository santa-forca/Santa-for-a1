/* Santa Força — camada de dados remotos. RLS no Supabase é a autoridade final.
 *
 * Contrato público (window.SF_DATA):
 *   list(table, { select, filters, order, limit, offset }) -> Promise<rows[]>
 *   insert(table, row|rows)                                 -> Promise<rows[]>
 *   upsert(table, row|rows, onConflict)                     -> Promise<rows[]>
 *   update(table, id, changes, idColumn = "id")             -> Promise<row>
 *   remove(table, id, idColumn = "id")                      -> Promise<true>
 *   removeWhere(table, filters)                             -> Promise<true>
 *   subscribe(table, callback, filter?, options?)           -> Promise<unsubscribe>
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
    "conversation_members", "messages"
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
    "conversation_members", "messages"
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

  async function client() {
    if (!window.SF_AUTH?.isConfigured?.()) throw new Error("Conecte o Supabase antes de acessar os dados.");
    if (!account() || account().demo) throw new Error("Entre com uma conta autenticada para acessar dados online.");
    const sb = await window.SF_AUTH.getClient();
    if (!sb || typeof sb.from !== "function") throw new Error("Cliente Supabase indisponível. Recarregue o aplicativo e entre novamente.");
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
  function assertAdminWrite(table, action) {
    if (!account() || account().demo || account().role !== "admin" || !ADMIN_WRITE.has(table)) {
      throw new Error(`Somente o administrador pode ${action} estes dados (${table}).`);
    }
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
      message = `${actionLabel} foi negado pelo Supabase (permissão/RLS): ${original} ` +
        "Confira se a conta tem o papel exigido (administrador para gravar) e se as políticas RLS e grants da tabela foram aplicados no banco.";
    } else if (isMissingTable) {
      message = `${actionLabel} falhou porque a tabela não existe no Supabase: ${original} ` +
        "Aplique a migração SQL correspondente antes de usar este recurso.";
    } else if (code === "PGRST116") {
      message = `${actionLabel} não encontrou o registro (inexistente ou ocultado pela RLS): ${original}`;
    } else {
      message = `${actionLabel} falhou: ${original}`;
    }
    const parts = [
      code ? `Código: ${code}` : "",
      error?.details ? `Detalhes: ${error.details}` : "",
      error?.hint ? `Dica: ${error.hint}` : ""
    ].filter(Boolean);
    if (parts.length) message += ` (${parts.join(" | ")})`;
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
      `${actionLabel} em "${table}" não afetou nenhum registro. ` +
      "O registro pode não existir ou a política RLS pode estar bloqueando esta conta; nada foi alterado."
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

  async function list(table, options = {}) {
    assertTable(table);
    if (!MEMBER_READ.has(table)) throw new Error(`Acesso de leitura não disponível para "${table}".`);
    const sb = await client();
    let q = sb.from(table).select(typeof options.select === "string" && options.select.trim() ? options.select : "*");
    if (options.filters) {
      q = applyFilters(q, options.filters);
      if (!q) return []; // filtro IN vazio: nenhum registro pode atender
    }
    if (options.order) {
      const order = typeof options.order === "string" ? { column: options.order } : options.order;
      q = q.order(assertColumn(order.column, "Coluna de ordenação"), {
        ascending: order.ascending !== false,
        ...(order.nullsFirst !== undefined ? { nullsFirst: !!order.nullsFirst } : {})
      });
    }
    const hasLimit = Number.isFinite(options.limit);
    const limit = hasLimit ? Math.max(1, Math.min(Math.trunc(options.limit), 500)) : null;
    if (Number.isFinite(options.offset) && options.offset > 0) {
      const offset = Math.trunc(options.offset);
      q = q.range(offset, offset + (limit || 500) - 1);
    } else if (limit !== null) {
      q = q.limit(limit);
    }
    const { data, error } = await q;
    if (error) throw toDataError(error, `Consultar "${table}"`);
    return data || [];
  }

  async function insert(table, rows) {
    assertTable(table);
    assertAdminWrite(table, "cadastrar");
    assertRows(rows);
    const sb = await client();
    const { data, error } = await sb.from(table).insert(rows).select();
    if (error) throw toDataError(error, `Cadastrar em "${table}"`);
    if (!data || !data.length) {
      throw toDataError(
        new Error("o banco não devolveu o registro criado (SELECT de retorno bloqueado pela RLS?). Confira a tabela antes de tentar de novo para não duplicar."),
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
      const acc = account();
      if (!acc || acc.demo || (acc.role !== "student" && acc.role !== "admin")) throw new Error("Sessão inválida.");
      // Atleta só altera o próprio perfil; a RLS continua sendo a autoridade.
      if (acc.role === "student" && String(id) !== String(acc.id)) {
        throw new Error("Você só pode alterar o seu próprio perfil.");
      }
      const sb = await client();
      const { data, error } = await sb.from("profiles").update(changes).eq("user_id", id).select();
      if (error) throw toDataError(error, `Editar "profiles"`);
      if (!data || !data.length) throw noRowsError("Editar o perfil", "profiles");
      return data[0];
    }
    assertAdminWrite(table, "editar");
    const sb = await client();
    const { data, error } = await sb.from(table).update(changes).eq(idColumn, id).select();
    if (error) throw toDataError(error, `Editar em "${table}"`);
    if (!data || !data.length) throw noRowsError("Editar o registro", table);
    if (data.length > 1) {
      throw new Error(`A edição em "${table}" afetou ${data.length} registros; "${idColumn}" não identifica um único registro.`);
    }
    return data[0];
  }

  async function upsert(table, rows, onConflict) {
    assertTable(table);
    assertAdminWrite(table, "gravar");
    assertRows(rows);
    if (!onConflict || typeof onConflict !== "string") {
      throw new Error("Informe a chave de conflito para evitar registros duplicados.");
    }
    onConflict.split(",").forEach(column => assertColumn(column.trim(), "Coluna de conflito"));
    const sb = await client();
    const { data, error } = await sb.from(table).upsert(rows, { onConflict }).select();
    if (error) throw toDataError(error, `Gravar em "${table}"`);
    if (!data || !data.length) {
      throw toDataError(
        new Error("o banco não devolveu o registro gravado (SELECT de retorno bloqueado pela RLS?). Confira a tabela antes de tentar de novo."),
        `Gravar em "${table}"`
      );
    }
    return data;
  }

  async function remove(table, id, idColumn = "id") {
    assertTable(table);
    assertAdminWrite(table, "excluir");
    assertId(id);
    assertColumn(idColumn, "Coluna de identificação");
    const sb = await client();
    // .select() confirma quantas linhas saíram: sem isso, DELETE filtrado
    // pela RLS (0 linhas) parecia sucesso e a tela anunciava a exclusão.
    const { data, error } = await sb.from(table).delete().eq(idColumn, id).select();
    if (error) throw toDataError(error, `Excluir de "${table}"`);
    if (!data || !data.length) throw noRowsError("Excluir o registro", table);
    return true;
  }

  async function removeWhere(table, filters) {
    assertTable(table);
    assertAdminWrite(table, "excluir");
    const entries = Object.entries(filters || {}).filter(([, value]) => value !== undefined);
    if (!entries.length) throw new Error("A exclusão exige pelo menos um filtro específico.");
    const sb = await client();
    // 0 linhas aqui pode ser legítimo (ex.: limpar chamada ainda vazia),
    // por isso não é erro; erro de RLS/grants continua sendo lançado.
    let query = applyFilters(sb.from(table).delete(), Object.fromEntries(entries));
    if (!query) return true; // filtro IN vazio: nada a excluir
    const { error } = await query.select();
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
    if (account()?.role !== "admin" || account()?.demo) throw new Error("Somente o administrador pode enviar arquivos.");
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
    const sb = await client();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${folder}/${Date.now()}-${uid()}-${safeName}`;
    const { data, error } = await sb.storage.from("sf-team-media").upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw toDataError(error, "Enviar arquivo para o armazenamento privado");
    return { path: data.path, fileName: file.name, mimeType: file.type, fileSize: file.size };
  }

  async function createSignedUrl(path, expiresIn = 3600) {
    if (!path) return null;
    assertStoragePath(path);
    const sb = await client();
    const { data, error } = await sb.storage.from("sf-team-media").createSignedUrl(path, expiresIn);
    if (error) throw toDataError(error, "Gerar link temporário do arquivo");
    return data?.signedUrl || null;
  }

  async function removePrivate(path) {
    if (account()?.role !== "admin" || account()?.demo) throw new Error("Somente o administrador pode remover arquivos.");
    if (!path) return true;
    assertStoragePath(path);
    const sb = await client();
    const { error } = await sb.storage.from("sf-team-media").remove([path]);
    if (error) throw toDataError(error, "Remover arquivo do armazenamento privado");
    return true;
  }

  async function downloadPrivate(path) {
    assertStoragePath(path);
    const sb = await client();
    const { data, error } = await sb.storage.from("sf-team-media").download(path);
    if (error) throw toDataError(error, "Baixar arquivo do armazenamento privado");
    return data;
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
   * - options: { events?: ["INSERT"|"UPDATE"|"DELETE"|"*"], onStatus?,
   *              onError?, maxInitialAttempts?, retryDelaysMs?,
   *              subscribeTimeoutMs? }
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

      function failAttempt(error, status) {
        if (stopped) return;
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
        retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
      }

      function realtimeError(status, cause) {
        const hint = status === "CHANNEL_ERROR"
          ? ` Verifique se "${table}" está na publicação supabase_realtime e se a política RLS SELECT permite esta conta.`
          : " Verifique a conexão e tente novamente.";
        const error = new Error(
          `Não foi possível assinar as atualizações de "${table}" (${status})` +
          `${cause?.message ? `: ${cause.message}` : "."}${hint}`
        );
        error.code = status;
        error.rls = status === "CHANNEL_ERROR";
        error.cause = cause || null;
        return error;
      }

      async function connect() {
        if (stopped) return;
        attempt += 1;
        const myAttempt = ++attemptSeq;
        let sb;
        try {
          sb = await client();
          // O Realtime avalia a RLS com o JWT da sessão; garante o token
          // atual no socket antes de assinar (e a cada reconexão).
          if (typeof sb.auth?.getSession === "function" && typeof sb.realtime?.setAuth === "function") {
            const { data, error } = await sb.auth.getSession();
            if (error) throw toDataError(error, "Confirmar a sessão para o Realtime");
            const token = data?.session?.access_token;
            if (!token) throw new Error("Sessão expirada. Entre novamente para receber atualizações em tempo real.");
            sb.realtime.setAuth(token);
          }
        } catch (error) {
          if (stopped || myAttempt !== attemptSeq) return;
          if (!account() || account().demo) {
            // Logout no meio da reconexão: encerra em vez de tentar para sempre.
            stopped = true;
            clearTimers();
            dropChannel();
            notifyStatus("CLOSED", null);
            if (!settled) { settled = true; rejectFirst(error); }
            return;
          }
          failAttempt(error.sfDataError ? error : toDataError(error, `Assinar atualizações de "${table}"`), "CHANNEL_ERROR");
          return;
        }
        if (stopped || myAttempt !== attemptSeq) return;
        sbRef = sb;
        if (typeof sb.channel !== "function") {
          failAttempt(new Error("Cliente Supabase sem suporte a Realtime."), "CHANNEL_ERROR");
          return;
        }

        const myChannel = sb.channel(`sf-${table}-${uid()}`);
        channel = myChannel;
        const deliver = payload => {
          if (stopped) return;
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
          attemptSeq += 1;
          failAttempt(realtimeError("TIMED_OUT", null), "TIMED_OUT");
        }, subscribeTimeoutMs);

        try {
          myChannel.subscribe((status, cause) => {
            if (stopped || channel !== myChannel) return; // canal antigo/stale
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
      } catch (error) {
        stopped = true;
        notifyStatus("CHANNEL_ERROR", error);
        settled = true;
        rejectFirst(error);
        return;
      }
      connect();
    });
  }

  window.SF_DATA = Object.freeze({
    list, insert, upsert, update, remove, removeWhere,
    uploadPrivate, createSignedUrl, removePrivate, downloadPrivate,
    subscribe,
    tables: Object.freeze([...TABLES])
  });
})();

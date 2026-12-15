/* Santa Força — chat real (Supabase).
 *
 * Grupo geral (conversa fixa, todas as contas autenticadas) + conversa
 * individual atleta <-> ADM (criada/validada no servidor pela RPC
 * sf_ensure_direct_conversation; ver MIGRACAO-CHAT-REAL.sql).
 *
 * Conta real: histórico, envio e anexos vivem no Supabase
 * (public.messages + bucket privado sf-chat-media). Se o envio falhar, a
 * mensagem NÃO aparece na tela e o texto/anexo ficam no campo para tentar
 * de novo — com o MESMO id de cliente (pendingId por conversa), para a
 * tentativa repetida não duplicar a mensagem nem o anexo no servidor.
 * O pendingId (só id + resumo do rascunho, sem o texto) fica persistido
 * por conta neste aparelho até o servidor confirmar: fechar o app depois
 * de uma resposta perdida e reenviar o mesmo rascunho reaproveita o id.
 * A conversa individual é só entre o atleta e o administrador que atende
 * (o mais antigo, regra do servidor): a lista do atleta mostra uma única
 * entrada da administração, nunca os demais ADMs como se abrissem outra
 * conversa, e nenhuma direta alheia é listada/aberta pelo cliente.
 * Mensagem nova chega por Realtime (SF_DATA.subscribe em
 * public.messages, filtrado pela RLS) com o app aberto; ao reabrir, o
 * histórico é recarregado do servidor.
 *
 * Demonstração (conta fictícia, sem servidor): chat SOMENTE LEITURA com
 * mensagens de exemplo rotuladas "(exemplo)" no grupo e na conversa com a
 * Administração. Nada é enviado, nenhuma RPC/rede/localStorage/badge é
 * tocado na demo; campo, anexo e envio ficam desligados com aviso claro.
 * Ao sair da demonstração (sf:signed-out) os exemplos são apagados.
 *
 * Não lidas: o cursor last_read (created_at+id da última mensagem vista)
 * e os rascunhos ficam no localStorage DESTE aparelho, por conta+conversa
 * (sf-chat-last-read:v1:<uid> / sf-chat-drafts:v1:<uid>). A contagem em si
 * é sempre recalculada no servidor a partir desse cursor — por isso o
 * badge sobrevive a fechar/abrir o app. Mensagem anterior à entrada na
 * conversa (conversation_members.joined_at) nunca conta como não lida.
 * Limite honesto: em outro aparelho (ou após limpar os dados do app) não
 * há cursor salvo e o histórico posterior à entrada conta como não lido
 * até a conversa ser aberta; sincronizar o
 * last_read entre aparelhos exigiria coluna nova no servidor
 * (ex.: conversation_members.last_read_at/last_read_id + RPC), que NÃO é
 * fingida aqui.
 *
 * Anexos órfãos: se o upload sobe e o INSERT falha de forma definitiva
 * (permissão/validação), o cliente remove o arquivo. Em falha ambígua
 * (rede/resposta perdida), troca de conta no meio do upload ou rascunho
 * abandonado depois do upload, o arquivo pode ficar sem mensagem que o
 * referencie — removê-lo às cegas poderia apagar o anexo de uma mensagem
 * que chegou ao servidor. A limpeza segura desses casos é no servidor
 * (objetos chat/... sem linha em messages, após uma folga de tempo);
 * ela não é fingida no cliente.
 */
(() => {
  "use strict";

  const GROUP_ID = "00000000-0000-0000-0000-000000000001";
  const BUCKET = "sf-chat-media";
  const PAGE_SIZE = 100;
  const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
  const ATTACHMENT_MIMES = {
    "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"],
    "image/webp": [".webp"], "image/gif": [".gif"],
    "application/pdf": [".pdf"], "text/plain": [".txt"]
  };

  /* ---------- demonstração somente leitura (exemplos fictícios) ----------
     IDs próprios da demo (nunca os do servidor): sair da demonstração ou
     entrar numa conta real apaga tudo isto da memória. Os horários são
     relativos ao momento de entrar, para o separador dizer "HOJE" sem
     fingir uma data real; o conteúdo é constante e rotulado "(exemplo)". */
  const DEMO_GROUP_ID = "demo-grupo-exemplo";
  const DEMO_DIRECT_ID = "demo-direct-exemplo";
  const DEMO_ADMIN_ID = "demo-administracao-exemplo";
  const DEMO_ATHLETE_ID = "demo-atleta-exemplo";
  const DEMO_SELF_ID = "demonstracao"; // id da conta fictícia (sf-demo.js)
  const DEMO_TOAST = "Demonstração somente leitura: nada é enviado. " +
    "Entre com sua conta para conversar de verdade.";
  const DEMO_PROFILES = [
    { user_id: DEMO_ADMIN_ID, display_name: "Administração (exemplo)", role: "admin" },
    { user_id: DEMO_ATHLETE_ID, display_name: "Atleta (exemplo)", role: "student" },
    { user_id: DEMO_SELF_ID, display_name: "Você (exemplo)", role: "student" }
  ];
  /* minutesAgo: só para ordenar/exibir como conversa de hoje. */
  const DEMO_MESSAGES = [
    { id: "demo-msg-grupo-1", conversation_id: DEMO_GROUP_ID, sender_id: DEMO_ADMIN_ID,
      minutesAgo: 95, body: "Boa tarde, equipe! (exemplo) Treino hoje às 19h, não atrasem." },
    { id: "demo-msg-grupo-2", conversation_id: DEMO_GROUP_ID, sender_id: DEMO_ATHLETE_ID,
      minutesAgo: 90, body: "Presença confirmada! (exemplo)" },
    { id: "demo-msg-grupo-3", conversation_id: DEMO_GROUP_ID, sender_id: DEMO_SELF_ID,
      minutesAgo: 85, body: "Chego um pouco antes pra ajudar a montar a quadra. (exemplo)" },
    { id: "demo-msg-grupo-4", conversation_id: DEMO_GROUP_ID, sender_id: DEMO_ADMIN_ID,
      minutesAgo: 80, body: "Perfeito. Em 4 dias tem jogo, conto com todos. (exemplo)" },
    { id: "demo-msg-direct-1", conversation_id: DEMO_DIRECT_ID, sender_id: DEMO_ADMIN_ID,
      minutesAgo: 60, body: "Olá! (exemplo) Esta é a conversa individual com a administração: " +
        "só você e a ADM veem o que é dito aqui." },
    { id: "demo-msg-direct-2", conversation_id: DEMO_DIRECT_ID, sender_id: DEMO_SELF_ID,
      minutesAgo: 55, body: "Entendi, obrigado! (exemplo)" },
    { id: "demo-msg-direct-3", conversation_id: DEMO_DIRECT_ID, sender_id: DEMO_ADMIN_ID,
      minutesAgo: 50, body: "Na demonstração esta conversa é só de leitura e nada é enviado. " +
        "Com sua conta de atleta, você fala com a administração por aqui. (exemplo)" }
  ];
  function buildDemoMessages(now = Date.now()) {
    return DEMO_MESSAGES.map(({ minutesAgo, ...m }) => ({
      ...m, attachment_path: null, attachment_mime: null, attachment_name: null,
      created_at: new Date(now - minutesAgo * 60000).toISOString(),
      edited_at: null, deleted_at: null
    }));
  }

  /* ---------- helpers puros (testáveis sem DOM) ---------- */
  function displayName(profile, fallback) {
    if (!profile) return fallback || "Membro do time";
    const name = [profile.full_name, profile.display_name, profile.nickname]
      .map(v => String(v || "").trim()).find(Boolean);
    if (name) return name;
    return profile.role === "admin" ? "Administrador" : (fallback || "Atleta");
  }
  /* Comparação por codepoint (não localeCompare): a ordem de id precisa
     bater com a do Postgres (uuid byte a byte) para o cursor de
     paginação/last_read não pular nem repetir mensagens. */
  function cmpStr(a, b) {
    const x = String(a || ""), y = String(b || "");
    return x < y ? -1 : x > y ? 1 : 0;
  }
  /* Cursor composto (created_at, id): mensagens com o mesmo timestamp
     têm ordem total e a paginação não pula nenhuma. */
  function cmpCursor(a, b) {
    return cmpStr(a?.created_at, b?.created_at) || cmpStr(a?.id, b?.id);
  }
  function sortMessages(list) {
    return [...list].sort(cmpCursor);
  }
  function isAfterCursor(message, cursor) {
    if (!cursor) return true;
    return cmpCursor(message, cursor) > 0;
  }
  /* Substituição de janela do histórico (não é só merge): o que o servidor
     devolveu manda na janela buscada; mensagem local dentro da janela e
     ausente da resposta foi apagada no servidor e sai da tela. Fora da
     janela (páginas antigas já carregadas) é preservado, assim como o que
     chegou por Realtime durante a busca (keepIds). complete=true quando a
     busca trouxe a conversa inteira: substitui tudo. */
  function replaceHistory(current, rows, { complete = false, keepBefore = null,
      keepFrom = null, keepIds = null } = {}) {
    const rowIds = new Set((rows || []).map(r => r.id));
    const kept = (current || []).filter(m => {
      if (rowIds.has(m.id)) return false;
      if (keepIds && keepIds.has(m.id)) return true;
      if (complete) return false;
      if (keepBefore && cmpCursor(m, keepBefore) < 0) return true;
      if (keepFrom && cmpCursor(m, keepFrom) >= 0) return true;
      return false;
    });
    return sortMessages([...kept, ...(rows || [])]);
  }
  /* Janela mais recente (refresh sem paginar): páginas antigas já
     carregadas só são mantidas se encostam na janela nova (alguma
     mensagem atual dentro/depois do início dela). Se chegaram mais de
     uma página de mensagens novas enquanto a pessoa estava fora, manter
     as antigas criaria um buraco inalcançável no meio (o cursor de
     paginação é a mensagem mais antiga carregada): nesse caso as
     antigas saem da memória e voltam pelo "carregar anteriores", sem
     trecho do histórico sumir em silêncio. */
  function mergeLatestWindow(current, rows, hasMore, arrivedIds) {
    const overlaps = !hasMore || !rows?.length ||
      (current || []).some(m => cmpCursor(m, rows[rows.length - 1]) >= 0);
    return replaceHistory(current, rows, {
      complete: !hasMore,
      keepBefore: overlaps && hasMore && rows.length ? rows[rows.length - 1] : null,
      keepIds: arrivedIds
    });
  }
  /* direct_key do servidor: "direct:<student>:<admin>". */
  function otherFromDirectKey(directKey, uid) {
    const parts = String(directKey || "").split(":");
    if (parts.length !== 3 || parts[0] !== "direct") return null;
    if (parts[1] === uid) return parts[2];
    if (parts[2] === uid) return parts[1];
    return null;
  }
  function badgeText(count) {
    const n = Number(count) || 0;
    return n > 99 ? "99+" : String(n);
  }
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
  /* Cursor vindo do localStorage/servidor só entra num filtro PostgREST se
     tiver formato válido (nada de interpolar texto arbitrário). */
  function validCursor(cursor) {
    if (!cursor) return null;
    const at = String(cursor.created_at || cursor.at || "");
    const id = String(cursor.id || "");
    return ISO_RE.test(at) && UUID_RE.test(id) ? { created_at: at, id } : null;
  }
  /* Insere/substitui por id (dedupe entre retorno do INSERT e Realtime). */
  function mergeMessage(list, message) {
    if (!message || !message.id) return sortMessages(list || []);
    const next = (list || []).filter(m => m.id !== message.id);
    next.push(message);
    return sortMessages(next);
  }
  function applyRealtimeEvent(list, payload) {
    if (!payload) return list || [];
    if (payload.eventType === "INSERT") {
      return mergeMessage(list, payload.new);
    }
    if (payload.eventType === "UPDATE") {
      /* Editar/excluir mensagem antiga que NÃO está na janela carregada
         não pode inseri-la sozinha no topo da lista: ela viraria o
         cursor de paginação e todo o histórico entre ela e a janela
         atual ficaria inalcançável ("some" o meio da conversa). Fora da
         janela, o conteúdo certo chega ao paginar/recarregar. */
      if (!payload.new?.id ||
          !(list || []).some(m => m.id === payload.new.id)) return list || [];
      return mergeMessage(list, payload.new);
    }
    if (payload.eventType === "DELETE" && payload.old && payload.old.id) {
      return (list || []).filter(m => m.id !== payload.old.id);
    }
    return list || [];
  }
  function attachmentMime(file) {
    const type = String(file?.type || "").toLowerCase();
    if (ATTACHMENT_MIMES[type]) return type;
    const name = String(file?.name || "").toLowerCase();
    for (const [mime, exts] of Object.entries(ATTACHMENT_MIMES)) {
      if (exts.some(ext => name.endsWith(ext))) return mime;
    }
    return "";
  }
  function validateAttachment(file) {
    if (!file) return "Nenhum arquivo selecionado.";
    if (!file.size) return "O arquivo está vazio.";
    if (file.size > MAX_ATTACHMENT_BYTES) return "Arquivo maior que 10 MB. Escolha um arquivo menor.";
    if (!attachmentMime(file)) return "Formato não permitido. Use imagem (JPG, PNG, WEBP, GIF), PDF ou TXT.";
    return "";
  }
  function isMissingBackend(error) {
    const code = String(error?.code || "");
    const msg = String(error?.message || "");
    return ["42P01", "PGRST202", "PGRST205", "PGRST204"].includes(code) ||
      /could not find the (table|function)|relation .* does not exist|bucket not found/i.test(msg);
  }
  function friendlyError(error, action) {
    if (isMissingBackend(error)) {
      return "O chat online ainda não está disponível. Nada foi enviado.";
    }
    const msg = String(error?.message || error || "").trim();
    // Erro cru do servidor não vai para a tela; fica no console.
    if (!msg || /supabase|\brls\b|\.sql|postgrest|pgrst|relation .* does not exist|row-level|permission denied|violates|bucket/i.test(msg)) {
      if (msg) console.error("Santa Força: chat", msg);
      return `${action}. Confira a conexão e tente de novo.`;
    }
    return `${action}: ${msg}`;
  }

  /* Chaves locais sempre escopadas pela conta dona: rascunho, cursor e
     envio pendente de uma conta nunca aparecem para outra neste aparelho. */
  const lastReadKey = uid => `sf-chat-last-read:v1:${uid}`;
  const draftsKey = uid => `sf-chat-drafts:v1:${uid}`;
  const pendingKey = uid => `sf-chat-pending:v1:${uid}`;
  /* Resumo do rascunho (texto+anexo) sem guardar o texto: dois hashes
     independentes sobre a mesma entrada; serve só para reconhecer "é o
     mesmo rascunho" ao reabrir o app e reaproveitar o pendingId. */
  function pendingFingerprint(text, file) {
    const raw = [String(text || ""), file?.name || "", file?.size || 0,
      file?.lastModified || 0, file?.type || ""].join("\n");
    let h1 = 0x811c9dc5, h2 = 5381;
    for (let i = 0; i < raw.length; i++) {
      const c = raw.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = (Math.imul(h2, 33) ^ c) >>> 0;
    }
    return `${raw.length}:${h1.toString(36)}:${h2.toString(36)}`;
  }
  /* Envio pendente vindo do localStorage só vale com conversa/id UUID e
     resumo no formato esperado; qualquer outra coisa é descartada. */
  function parsePendingStore(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.entries(raw).forEach(([conv, entry]) => {
      if (UUID_RE.test(conv) && entry && UUID_RE.test(String(entry.id || "")) &&
          /^\d+:[a-z0-9]+:[a-z0-9]+$/.test(String(entry.fingerprint || ""))) {
        out[conv] = { id: entry.id, fingerprint: entry.fingerprint };
      }
    });
    return out;
  }
  /* Linha já existente com o pendingId: "success" = este envio já chegou
     (resposta perdida/edição em outro aparelho) e não deve duplicar;
     "deleted" = chegou e foi excluída depois — reenviar preso no mesmo
     id nunca funcionaria (a exclusão zera o body), então o reenvio ganha
     id novo; null = não é este envio. */
  function existingSendOutcome(existing, payload) {
    if (!existing || existing.conversation_id !== payload.conversation_id ||
        existing.sender_id !== payload.sender_id) return null;
    return existing.deleted_at ? "deleted" : "success";
  }
  /* INSERT recusado de forma definitiva (permissão, validação, FK,
     backend ausente): a mensagem certamente não entrou, então remover o
     anexo já enviado é seguro. Erro de rede/timeout é ambíguo e fica de
     fora — o anexo é reaproveitado na nova tentativa. */
  function isDefinitiveInsertError(error) {
    const code = String(error?.code || "");
    /* 42501 (permissão) fica de fora: a linha pode existir mas estar
       invisível pela RLS, e o anexo pertencer a ela. */
    return ["23503", "23514", "22001", "42P01",
      "PGRST202", "PGRST204", "PGRST205"].includes(code) ||
      isMissingBackend(error);
  }
  /* Lista da aba Conversas: ADM vê cada atleta; atleta vê UMA entrada da
     administração (quem atende é o ADM mais antigo, decidido no
     servidor) — listar todos os ADMs prometia conversas que o clique
     não abre. O nome de quem atende aparece ao abrir a conversa. */
  function directContactsForList(contacts, admin) {
    const list = Array.isArray(contacts) ? contacts : [];
    if (admin) return list;
    if (!list.length) return [];
    return [{ user_id: null, role: "admin", aggregate: true,
      display_name: "Administração do Santa Força",
      searchText: ["administração", "administrador",
        ...list.map(c => displayName(c))].join(" ").toLowerCase() }];
  }
  /* Teclado virtual: quanto da tela continua visível e quanto o teclado
     ocupa embaixo, para o campo de escrever/confirmar não ficar escondido. */
  function keyboardMetrics(innerHeight, viewportHeight, viewportOffsetTop) {
    const visible = Math.max(0, Number(viewportHeight) || 0);
    const covered = Math.max(0,
      (Number(innerHeight) || 0) - visible - (Number(viewportOffsetTop) || 0));
    return { open: covered > 80, visibleHeight: visible, keyboardHeight: covered };
  }
  /* Limite da paginação dito na tela (nada de histórico cortado em
     silêncio): quantas estão carregadas e se há anteriores/busca parcial. */
  function paginationLabel(loadedCount, hasMore, searching) {
    const n = Number(loadedCount) || 0;
    if (!n) return "";
    const base = n === 1 ? "1 mensagem carregada" : `${n} mensagens carregadas`;
    if (hasMore) {
      return searching
        ? `${base} · a busca vale só para elas; carregue as anteriores para buscar mais`
        : `${base} · há mensagens anteriores`;
    }
    return `${base} · início da conversa`;
  }

  const testApi = { GROUP_ID, DEMO_GROUP_ID, DEMO_DIRECT_ID, DEMO_ADMIN_ID,
    buildDemoMessages, displayName, sortMessages, mergeMessage,
    applyRealtimeEvent, attachmentMime, validateAttachment, isMissingBackend,
    cmpCursor, isAfterCursor, replaceHistory, mergeLatestWindow,
    otherFromDirectKey, badgeText, validCursor, lastReadKey, draftsKey,
    pendingKey, pendingFingerprint, parsePendingStore, existingSendOutcome,
    isDefinitiveInsertError, directContactsForList, keyboardMetrics,
    paginationLabel };

  const $ = id => document.getElementById(id);
  const els = {
    window: $("chatWindow"), messages: $("chatMessages"), directList: $("directList"),
    form: $("chatForm"), input: $("chatInput"), attach: $("chatAttach"),
    file: $("chatFile"), search: $("chatSearch"), newDirect: $("newDirectChat"),
    foot: document.querySelector(".chat-foot"),
    headTitle: document.querySelector(".chat-head b"),
    headSub: document.querySelector(".chat-head small")
  };
  if (!els.window || !els.messages || !els.form) {
    window.SF_CHAT = Object.freeze({ _test: testApi });
    return;
  }

  /* Remove resquícios do chat demonstrativo local (não é histórico real). */
  try {
    ["sf-chat-demo", "sf-chat-muted", "sf-pinned-message"]
      .forEach(k => localStorage.removeItem(k));
  } catch { /* armazenamento indisponível: segue sem ele */ }

  const toast = msg => {
    if (typeof window.toast === "function") window.toast(msg);
    else console.warn("[chat]", msg);
  };
  const account = () => window.SF_AUTH_USER || null;
  const isAdmin = () => account()?.role === "admin" && !account()?.demo;
  /* Demo vale pela conta fictícia OU pelo estado semeado (transições):
     em nenhum dos dois casos o chat toca rede, RPC ou localStorage. */
  const isDemo = () => !!account()?.demo || state.demoActive;

  const state = {
    startedFor: null,       // uid para o qual o chat foi iniciado
    demoActive: false,      // exemplos da demonstração semeados em memória
    mode: "group",          // 'group' | 'direct-list' | 'direct'
    conversationId: GROUP_ID,
    conversationTitle: "Grupo geral",
    otherUserId: null,
    messagesByConv: new Map(),
    hasMoreByConv: new Map(),
    profiles: new Map(),    // user_id -> {display_name, full_name, nickname, role}
    contacts: [],
    contactsLoaded: false,
    unreadByConv: new Map(),
    lastReadByConv: new Map(),  // conv -> {created_at, id} (persistido)
    joinedAtByConv: new Map(),  // conv -> joined_at (piso das não lidas)
    draftsByConv: new Map(),    // conv -> texto (persistido)
    editDrafts: new Map(),      // messageId -> texto de edição em andamento
    filesByConv: new Map(),     // conv -> File aguardando envio (memória)
    convOther: new Map(),       // conv -> otherUserId (direct)
    otherConv: new Map(),       // otherUserId -> conv (direct)
    knownConvs: new Set([GROUP_ID]),
    loadSeqByConv: new Map(),
    recountTimers: new Map(),
    editingId: null,
    editingConv: null,
    sending: false,
    loading: false,
    loadError: "",
    loadErrorRetry: null,   // ação do "tentar novamente" do aviso de erro
    realtimeOk: null,       // null = ligando, true/false
    unsubscribe: null,
    realtimeSubscribing: false, // assinatura inicial em andamento
    realtimeRetryTimer: null,   // retry da assinatura inicial que falhou
    realtimeRetryDelay: 5000,   // backoff 5s -> 10s -> ... -> 60s
    realtimeGeneration: 0,      // invalida assinatura de sessão anterior
    pendingIds: new Map(),  // conv -> {id, fingerprint} do envio em aberto
    signedUrls: new Map(),  // "<uid>:<path>" -> {url, at, uid} (limpo no stop)
    sessionGeneration: 0,   // sobe a cada stop(): invalida operação em voo
    startingGeneration: null, // geração cuja carga inicial ainda roda
    refreshAfterInitial: false // SUBSCRIBED chegou durante a carga inicial
  };

  /* ---------- estilos mínimos dos itens novos (tema existente) ---------- */
  const style = document.createElement("style");
  style.textContent = `
    .sf-direct-item{display:flex;align-items:center;gap:10px;width:100%;text-align:left;
      background:#111111;border:1px solid #3d3d3d;border-radius:12px;padding:11px 12px;
      margin:0 0 8px;color:#ffffff;cursor:pointer}
    .sf-direct-item:hover{border-color:#ff6b6b}
    .sf-direct-item .chat-avatar{flex:0 0 auto}
    .sf-direct-item b{display:block;font-size:14px}
    .sf-direct-item small{color:#c9c9c9}
    .sf-direct-unread{margin-left:auto;background:#da030a;color:#fff;border-radius:20px;
      min-width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;
      font-size:11px;padding:0 6px}
    .sf-chat-status{padding:8px 12px;font-size:11px;color:#c9c9c9}
    .sf-demo-banner{border:1px dashed #ff6b6b;background:#1a1a1a;color:#ffffff;
      border-radius:12px;padding:10px 12px;font-size:12px;line-height:1.5;margin:0 0 4px}
    .sf-demo-banner b{display:block;color:#ff6b6b;letter-spacing:.04em}
    .sf-chat-chip{display:flex;align-items:center;gap:8px;margin:0 10px 8px;padding:8px 10px;
      border:1px solid #3d3d3d;border-radius:10px;background:#111111;color:#ffffff;font-size:12px}
    .sf-chat-chip button{margin-left:auto;background:none;border:0;color:#ff6b6b;cursor:pointer}
    .sf-chat-more{display:block;margin:4px auto 10px;background:#111111;color:#ff6b6b;
      border:1px solid #3d3d3d;border-radius:20px;padding:7px 14px;cursor:pointer;font-size:12px}
    .sf-chat-nav-badge{position:absolute;top:2px;right:calc(50% - 20px);background:#da030a;
      color:#fff;border-radius:20px;min-width:17px;height:17px;font-size:11px;
      display:inline-flex;align-items:center;justify-content:center;padding:0 4px}
    .sf-tab-unread{background:#da030a;color:#fff;border-radius:20px;min-width:18px;
      height:18px;display:inline-flex;align-items:center;justify-content:center;
      font-size:10px;padding:0 5px;margin-left:6px;vertical-align:middle}
    .sf-attachment-error{display:flex;align-items:center;gap:8px;flex-wrap:wrap;
      color:#fca5a5;font-size:12px}
    .sf-attachment-error .sf-chat-more{margin:0}
    .sf-chat-error{display:flex;align-items:center;gap:8px;flex-wrap:wrap;
      border:1px solid #da030a;background:#111111;color:#ffffff;
      border-radius:12px;padding:10px 12px;font-size:12px;line-height:1.5}
    .sf-chat-error .sf-chat-more{margin:0 0 0 auto}
    .sf-chat-page-info{text-align:center;font-size:11px;color:#c9c9c9}
    /* Interface do chat não seleciona texto ao segurar o dedo; só o texto
       da mensagem e os campos de digitar selecionam. */
    #chatWindow{user-select:none;-webkit-user-select:none}
    #chatWindow .chat-message p,#chatWindow input{
      user-select:text;-webkit-user-select:text}
    /* Teclado virtual aberto: a janela encolhe para a área visível e o
       campo de escrever/confirmar fica acima do teclado. */
    #chatWindow.sf-chat-keyboard{
      max-height:calc(var(--sf-chat-vvh,100dvh) - 12px)!important;
      bottom:calc(var(--sf-chat-kb,0px) + 6px)!important}
    #page-chat #chatWindow.sf-chat-keyboard{
      height:calc(var(--sf-chat-vvh,100dvh) - 12px)!important;
      min-height:0!important}
    #navChat{position:relative}`;
  document.head.append(style);

  const chip = document.createElement("div");
  chip.className = "sf-chat-chip";
  chip.hidden = true;
  els.form.parentNode.insertBefore(chip, els.form);

  /* Banner claro da demonstração (grupo, lista e direct de exemplo). */
  function demoBanner() {
    const el = document.createElement("div");
    el.className = "sf-demo-banner";
    const b = document.createElement("b");
    b.textContent = "DEMONSTRAÇÃO · CHAT DE EXEMPLO";
    const span = document.createElement("span");
    span.textContent = "Mensagens fictícias, somente leitura: nada é enviado " +
      "ao servidor. Entre com sua conta para conversar de verdade.";
    el.append(b, span);
    return el;
  }

  /* ---------- vínculo de sessão (troca de conta) ----------
     Toda operação assíncrona captura {uid, generation} no início e só
     grava em estado/tela se, ao voltar de cada await, a conta continuar
     sendo a mesma e nenhum stop() (logout/troca/demo) tiver acontecido.
     Resultado de conta antiga é descartado em silêncio (SF_STALE_SESSION),
     nunca pintado nem persistido na sessão nova. */
  function captureSession() {
    const acc = account();
    if (!acc || acc.demo || state.demoActive) return null;
    return { uid: acc.id, generation: state.sessionGeneration };
  }
  function isCurrentSession(session) {
    return !!session && session.generation === state.sessionGeneration &&
      account()?.id === session.uid && !account()?.demo && !state.demoActive &&
      (state.startedFor === session.uid || state.startedFor === null);
  }
  function staleSessionError() {
    const error = new Error(
      "A conta mudou durante a operação; o resultado da conta anterior foi descartado.");
    error.code = "SF_STALE_SESSION";
    return error;
  }
  function isStaleSession(error, session) {
    return error?.code === "SF_STALE_SESSION" ||
      (!!session && !isCurrentSession(session));
  }
  function assertCurrentSession(session) {
    if (!isCurrentSession(session)) throw staleSessionError();
  }

  /* ---------- Supabase ---------- */
  async function client(session) {
    const acc = account();
    if (!acc || acc.demo) throw new Error("Entre com uma conta autenticada para usar o chat.");
    const expected = session || { uid: acc.id, generation: state.sessionGeneration };
    if (acc.id !== expected.uid) throw staleSessionError();
    if (!window.SF_AUTH?.getClient) throw new Error("Conexão com a conta indisponível. Reabra o aplicativo.");
    const sb = await window.SF_AUTH.getClient();
    if (!sb?.from) throw new Error("Conexão com a conta indisponível. Reabra o aplicativo.");
    /* getClient é assíncrono: se a conta trocou no meio, este cliente
       já responde pela sessão nova — não entrega para a operação antiga. */
    assertCurrentSession(expected);
    return sb;
  }
  async function rpc(name, args, session) {
    const expected = session || captureSession();
    const sb = await client(expected);
    assertCurrentSession(expected);
    const { data, error } = await sb.rpc(name, args || {});
    if (error) throw error;
    assertCurrentSession(expected);
    return data;
  }

  async function loadProfiles(ids, session) {
    const expected = session || captureSession();
    if (!expected || !isCurrentSession(expected)) return;
    const missing = [...new Set(ids || [])].filter(id => id && !state.profiles.has(id));
    if (!missing.length) return;
    try {
      const rows = await rpc("sf_chat_profiles", { p_ids: missing }, expected);
      assertCurrentSession(expected);
      (rows || []).forEach(r => state.profiles.set(r.user_id, r));
    } catch (error) {
      if (isStaleSession(error, expected)) return;
      /* Migração pendente ou RLS: tenta leitura direta (pode vir parcial);
         sem nome, a UI usa rótulo genérico honesto. */
      try {
        const sb = await client(expected);
        assertCurrentSession(expected);
        const { data } = await sb.from("profiles")
          .select("user_id,display_name,full_name,nickname,role").in("user_id", missing);
        assertCurrentSession(expected);
        (data || []).forEach(r => state.profiles.set(r.user_id, r));
      } catch { /* segue sem nomes (ou conta trocou: nada é gravado) */ }
    }
  }

  async function loadContacts(session) {
    const expected = session || captureSession();
    if (!expected) throw staleSessionError();
    const rows = await rpc("sf_chat_contacts", {}, expected);
    assertCurrentSession(expected);
    state.contacts = Array.isArray(rows) ? rows : [];
    state.contacts.forEach(r => state.profiles.set(r.user_id, r));
    state.contactsLoaded = true;
    return state.contacts;
  }

  /* ---------- persistência local por conta (last_read, rascunhos e
     envio pendente — sempre sob a chave da conta dona) ---------- */
  function readLocalJson(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  function writeLocalJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* segue em memória */ }
  }
  function loadPersisted(uid) {
    state.lastReadByConv.clear();
    Object.entries(readLocalJson(lastReadKey(uid))).forEach(([conv, cursor]) => {
      const valid = validCursor(cursor);
      if (valid && UUID_RE.test(conv)) state.lastReadByConv.set(conv, valid);
    });
    state.draftsByConv.clear();
    Object.entries(readLocalJson(draftsKey(uid))).forEach(([conv, text]) => {
      if (UUID_RE.test(conv) && typeof text === "string" && text) {
        state.draftsByConv.set(conv, text);
      }
    });
    /* Envio pendente sobrevive a fechar o app: reenviar o mesmo rascunho
       reaproveita o id e não duplica mensagem/anexo se a resposta da
       tentativa anterior só se perdeu. */
    state.pendingIds.clear();
    Object.entries(parsePendingStore(readLocalJson(pendingKey(uid))))
      .forEach(([conv, entry]) => state.pendingIds.set(conv,
        { id: entry.id, fingerprint: entry.fingerprint, uid }));
  }
  function persistPending() {
    if (!state.startedFor || isDemo() || account()?.id !== state.startedFor) return;
    const store = {};
    state.pendingIds.forEach((entry, conv) => {
      if (entry.uid === state.startedFor) {
        store[conv] = { id: entry.id, fingerprint: entry.fingerprint };
      }
    });
    writeLocalJson(pendingKey(state.startedFor), store);
  }
  function persistLastRead() {
    /* Só persiste sob a conta dona do estado em memória. */
    if (!state.startedFor || isDemo() || account()?.id !== state.startedFor) return;
    writeLocalJson(lastReadKey(state.startedFor),
      Object.fromEntries(state.lastReadByConv));
  }
  function persistDrafts() {
    if (!state.startedFor || isDemo() || account()?.id !== state.startedFor) return;
    writeLocalJson(draftsKey(state.startedFor),
      Object.fromEntries(state.draftsByConv));
  }

  /* ---------- conversas conhecidas / não lidas (contagem no servidor) ---------- */
  function registerConversation(conversationId, otherUserId) {
    if (!conversationId) return;
    state.knownConvs.add(conversationId);
    if (otherUserId && conversationId !== GROUP_ID) {
      state.convOther.set(conversationId, otherUserId);
      state.otherConv.set(otherUserId, conversationId);
    }
  }
  /* Descobre grupo + directs de que a conta participa (memberships), para
     contar não lidas e mapear o badge de cada contato da lista — mesmo
     sem nunca ter aberto aquela conversa neste aparelho. */
  async function discoverConversations(session) {
    const expected = session || captureSession();
    if (!expected) throw staleSessionError();
    const uid = expected.uid;
    const sb = await client(expected);
    assertCurrentSession(expected);
    const { data: memberships, error } = await sb.from("conversation_members")
      .select("conversation_id,joined_at").eq("user_id", uid).is("left_at", null);
    if (error) throw error;
    assertCurrentSession(expected);
    (memberships || []).forEach(m => {
      if (m.joined_at) state.joinedAtByConv.set(m.conversation_id, m.joined_at);
    });
    const ids = [...new Set((memberships || []).map(m => m.conversation_id))];
    ids.forEach(id => registerConversation(id));
    if (ids.length) {
      assertCurrentSession(expected);
      const { data: convs, error: convError } = await sb.from("conversations")
        .select("id,kind,direct_key").in("id", ids);
      if (convError) throw convError;
      assertCurrentSession(expected);
      const unresolved = [];
      (convs || []).forEach(c => {
        if (c.kind !== "direct") return;
        const other = otherFromDirectKey(c.direct_key, uid);
        if (other) registerConversation(c.id, other);
        else unresolved.push(c.id);
      });
      if (unresolved.length) {
        /* direct_key ausente (conversa antiga): resolve pelo outro membro. */
        assertCurrentSession(expected);
        const { data: members } = await sb.from("conversation_members")
          .select("conversation_id,user_id").in("conversation_id", unresolved)
          .is("left_at", null);
        assertCurrentSession(expected);
        (members || []).forEach(m => {
          if (m.user_id !== uid) registerConversation(m.conversation_id, m.user_id);
        });
      }
    }
    assertCurrentSession(expected);
    return [...state.knownConvs];
  }
  async function countUnread(conversationId, session) {
    const expected = session || captureSession();
    if (!expected) throw staleSessionError();
    const sb = await client(expected);
    let q = sb.from("messages").select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId)
      .neq("sender_id", expected.uid)
    // Piso seguro: histórico anterior à entrada não é não lido. Sem saber
    // o joined_at, busca a membership; se não der, lança (a contagem
    // anterior é mantida) em vez de contar o histórico inteiro.
    let joinedAt = state.joinedAtByConv.get(conversationId);
    if (!joinedAt) {
      const { data: membership, error: membershipError } = await sb
        .from("conversation_members").select("joined_at")
        .eq("conversation_id", conversationId).eq("user_id", expected.uid)
        .is("left_at", null).maybeSingle();
      assertCurrentSession(expected);
      if (membershipError) throw membershipError;
      if (!membership?.joined_at) return 0; // não é membro: nada a contar
      joinedAt = membership.joined_at;
      state.joinedAtByConv.set(conversationId, joinedAt);
    }
    q = q.gte("created_at", joinedAt).is("deleted_at", null);
    const cursor = validCursor(state.lastReadByConv.get(conversationId));
    if (cursor) {
      q = q.or(`created_at.gt.${cursor.created_at},` +
        `and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`);
    }
    assertCurrentSession(expected);
    const { count, error } = await q;
    if (error) throw error;
    assertCurrentSession(expected);
    return count || 0;
  }
  /* Contagem de não lidas de VÁRIAS conversas numa consulta só (antes era
     uma consulta por conversa a cada refreshAll): o filtro OR monta, por
     conversa, "desta conversa e depois do cursor dela"; voltam só os
     conversation_id das não lidas. Teto de segurança: se as não lidas
     passarem do teto (ex.: primeiro acesso sem cursor e histórico enorme),
     devolve null e quem chama cai para a contagem exata por conversa —
     o badge nunca fica aproximado. Conversas em lotes de 20 para a URL
     do PostgREST não crescer sem limite (ADM com muitos directs). */
  const UNREAD_BATCH_CAP = 1000;
  async function countUnreadBatch(ids, session) {
    if (ids.length === 1) {
      return new Map([[ids[0], await countUnread(ids[0], session)]]);
    }
    const counts = new Map(ids.map(id => [id, 0]));
    const sb = await client(session);
    for (let i = 0; i < ids.length; i += 20) {
      const chunk = ids.slice(i, i + 20);
      // Piso joined_at também no lote: sem ele, histórico anterior à
      // entrada contava como não lido. Sem joined_at conhecido, devolve
      // null e quem chama usa a contagem exata por conversa.
      if (chunk.some(id => !state.joinedAtByConv.get(id))) return null;
      const orParts = chunk.map(id => {
        const cursor = validCursor(state.lastReadByConv.get(id));
        const joinedAt = state.joinedAtByConv.get(id);
        return cursor
          ? `and(conversation_id.eq.${id},created_at.gte.${joinedAt},or(created_at.gt.${cursor.created_at},` +
            `and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})))`
          : `and(conversation_id.eq.${id},created_at.gte.${joinedAt})`;
      });
      assertCurrentSession(session);
      const { data, error } = await sb.from("messages").select("conversation_id")
        .neq("sender_id", session.uid).is("deleted_at", null)
        .or(orParts.join(",")).limit(UNREAD_BATCH_CAP + 1);
      if (error) throw error;
      assertCurrentSession(session);
      if ((data || []).length > UNREAD_BATCH_CAP) return null;
      (data || []).forEach(row => {
        if (counts.has(row.conversation_id)) {
          counts.set(row.conversation_id, counts.get(row.conversation_id) + 1);
        }
      });
    }
    return counts;
  }
  async function refreshUnreadCounts(conversationIds, session) {
    const expected = session || captureSession();
    if (!expected || !isCurrentSession(expected)) return;
    const ids = [...new Set(conversationIds || [...state.knownConvs])]
      .filter(id => UUID_RE.test(String(id)));
    if (!ids.length) { renderBadge(); return; }
    try {
      let counts = await countUnreadBatch(ids, expected);
      if (!counts) {
        /* Acima do teto do lote: contagem exata, uma por conversa. */
        counts = new Map();
        await Promise.all(ids.map(async id => {
          counts.set(id, await countUnread(id, expected));
        }));
      }
      assertCurrentSession(expected);
      ids.forEach(id => {
        const count = counts.get(id) || 0;
        if (count) state.unreadByConv.set(id, count);
        else state.unreadByConv.delete(id);
      });
    } catch (error) {
      if (isStaleSession(error, expected)) return;
      /* Lote falhou (rede/servidor): tenta o caminho por conversa antes
         de desistir; o que falhar mantém a contagem anterior. */
      await Promise.all(ids.map(async id => {
        try {
          const count = await countUnread(id, expected);
          assertCurrentSession(expected);
          if (count) state.unreadByConv.set(id, count);
          else state.unreadByConv.delete(id);
        } catch { /* mantém a contagem anterior desta conversa */ }
      }));
      if (!isCurrentSession(expected)) return;
    }
    renderBadge();
    if (state.mode === "direct-list") renderDirectList();
  }
  function scheduleRecount(conversationId, session) {
    const expected = session || captureSession();
    if (!expected) return;
    clearTimeout(state.recountTimers.get(conversationId));
    state.recountTimers.set(conversationId, setTimeout(() => {
      state.recountTimers.delete(conversationId);
      if (isCurrentSession(expected)) {
        refreshUnreadCounts([conversationId], expected).catch(() => {});
      }
    }, 600));
  }

  /* Busca uma página com cursor composto (created_at, id): mensagens de
     mesmo timestamp não são puladas nem repetidas entre páginas.
     Busca PAGE_SIZE+1 para saber se há página anterior de verdade. */
  async function fetchMessages(conversationId, beforeCursor, session) {
    const expected = session || captureSession();
    if (!expected) throw staleSessionError();
    const sb = await client(expected);
    let q = sb.from("messages")
      .select("id,conversation_id,sender_id,body,attachment_path,attachment_mime,attachment_name,created_at,edited_at,deleted_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(PAGE_SIZE + 1);
    const cursor = validCursor(beforeCursor);
    if (cursor) {
      q = q.or(`created_at.lt.${cursor.created_at},` +
        `and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
    }
    assertCurrentSession(expected);
    const { data, error } = await q;
    if (error) throw error;
    assertCurrentSession(expected);
    const all = data || [];
    return { rows: all.slice(0, PAGE_SIZE), hasMore: all.length > PAGE_SIZE };
  }

  async function loadConversation(conversationId, { older = false, session } = {}) {
    const expected = session || captureSession();
    if (!expected) throw staleSessionError();
    const seq = (state.loadSeqByConv.get(conversationId) || 0) + 1;
    state.loadSeqByConv.set(conversationId, seq);
    const before = state.messagesByConv.get(conversationId) || [];
    const snapshotIds = new Set(before.map(m => m.id));
    const cursor = older && before.length ? before[0] : null;
    if (older && !cursor) return before;
    const { rows, hasMore } = await fetchMessages(conversationId, cursor, expected);
    /* Conta trocou durante a busca: nada desta carga entra na sessão nova
       (a sequência também é monotônica entre sessões — ver stop()). */
    assertCurrentSession(expected);
    /* Uma carga mais nova da mesma conversa venceu; não sobrescreve. */
    if (state.loadSeqByConv.get(conversationId) !== seq) {
      return state.messagesByConv.get(conversationId) || [];
    }
    const current = state.messagesByConv.get(conversationId) || [];
    const arrivedDuring = new Set(current.map(m => m.id)
      .filter(id => !snapshotIds.has(id)));
    let merged;
    if (!older) {
      /* Janela mais recente substitui: apagada no servidor some da tela;
         páginas antigas já carregadas ficam só se encostam na janela
         (mergeLatestWindow evita buraco inalcançável no meio). */
      merged = mergeLatestWindow(current, rows, hasMore, arrivedDuring);
      /* Sem página anterior no servidor, não há "carregar anteriores",
         mesmo que páginas antigas estivessem em memória (foram apagadas). */
      state.hasMoreByConv.set(conversationId, hasMore);
    } else {
      merged = replaceHistory(current, rows, {
        keepBefore: hasMore && rows.length ? rows[rows.length - 1] : null,
        keepFrom: cursor,
        keepIds: arrivedDuring
      });
      state.hasMoreByConv.set(conversationId, hasMore);
    }
    state.messagesByConv.set(conversationId, merged);
    await loadProfiles(rows.map(r => r.sender_id), expected);
    assertCurrentSession(expected);
    return merged;
  }

  /* ---------- status / badge ---------- */
  function setStatus(text) {
    if (els.foot) els.foot.textContent = text;
  }
  function refreshStatus() {
    if (isDemo()) {
      setStatus("Demonstração · somente leitura · nada é enviado ao servidor");
      return;
    }
    if (!account()) { setStatus("Entre com sua conta para usar o chat."); return; }
    if (state.loadError) { setStatus(state.loadError); return; }
    if (state.realtimeOk === true) setStatus("Online · mensagens salvas no servidor");
    else if (state.realtimeOk === false) {
      setStatus("Sem tempo real agora · o histórico carrega ao abrir a conversa");
    } else setStatus("Conectando ao chat…");
  }
  function totalUnread() {
    return [...state.unreadByConv.values()].reduce((a, b) => a + b, 0);
  }
  function chatNotifyMuted() {
    return !!(window.SF_NOTIFY_PREF && !window.SF_NOTIFY_PREF("notifyChat"));
  }
  function setBadgeEl(el, count, muted) {
    if (!el) return;
    el.hidden = !count || muted;
    el.textContent = count ? badgeText(count) : "";
  }
  function renderBadge() {
    /* Demo/sem conta: badge nenhum (exemplo não é mensagem não lida). */
    const total = isDemo() || !account() ||
      (state.startedFor && account().id !== state.startedFor) ? 0 : totalUnread();
    const muted = chatNotifyMuted();
    /* Toggle "Mensagens do chat" vale para TODOS os badges: botão
       flutuante, navegação e abas (a contagem continua existindo e
       volta a aparecer se o toggle for religado). */
    setBadgeEl(document.querySelector("#chatFab .chat-badge"), total, muted);
    const nav = $("navChat");
    if (nav) {
      let badge = nav.querySelector(".sf-chat-nav-badge");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "sf-chat-nav-badge";
        nav.append(badge);
      }
      setBadgeEl(badge, total, muted);
    }
    document.querySelectorAll("[data-chat-tab]").forEach(btn => {
      let badge = btn.querySelector(".sf-tab-unread");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "sf-tab-unread";
        btn.append(badge);
      }
      const count = !total ? 0 : btn.dataset.chatTab === "group"
        ? (state.unreadByConv.get(GROUP_ID) || 0)
        : [...state.unreadByConv.entries()]
            .filter(([id]) => id !== GROUP_ID)
            .reduce((sum, [, n]) => sum + n, 0);
      setBadgeEl(badge, count, muted);
    });
  }
  /* Marca lida até a mensagem mais recente conhecida da conversa e
     persiste o cursor. Sem mensagem conhecida, não inventa cursor:
     a contagem do servidor decide (conversa vazia = 0). */
  function markRead(conversationId, upToMessage) {
    if (isDemo()) return; // exemplo não gera cursor nem badge
    if (state.startedFor && account()?.id !== state.startedFor) return;
    const list = state.messagesByConv.get(conversationId) || [];
    const latest = upToMessage || list[list.length - 1];
    const cursor = validCursor(latest);
    if (cursor) {
      const previous = state.lastReadByConv.get(conversationId);
      if (!previous || cmpCursor(cursor, previous) > 0) {
        state.lastReadByConv.set(conversationId, cursor);
        persistLastRead();
      }
    }
    if (state.unreadByConv.delete(conversationId)) renderBadge();
    else renderBadge();
  }
  /* Visível de verdade: app em primeiro plano, janela aberta e não
     minimizada; no modo página, a página do chat precisa estar ativa
     (a classe "open" sozinha fica ligada ao navegar para outra página). */
  function chatVisible() {
    if (document.visibilityState !== "visible") return false;
    if (els.window.hidden || els.window.classList.contains("minimized")) return false;
    const page = $("page-chat");
    if (page && page.contains(els.window)) return page.classList.contains("active");
    return els.window.classList.contains("open");
  }
  function viewingConversation(conversationId) {
    return conversationId === state.conversationId &&
      state.mode !== "direct-list" && chatVisible();
  }
  function markReadIfViewing(conversationId) {
    if (viewingConversation(conversationId)) markRead(conversationId);
  }

  /* ---------- renderização ---------- */
  function fmtTime(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" :
      d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }
  function dayLabel(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const today = new Date(); const yesterday = new Date(Date.now() - 864e5);
    const same = (a, b) => a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (same(d, today)) return "HOJE";
    if (same(d, yesterday)) return "ONTEM";
    return d.toLocaleDateString("pt-BR");
  }

  const signedUrlKey = (uid, path) => `${uid}:${path}`;
  async function signedUrl(path, session, { force = false } = {}) {
    const expected = session || captureSession();
    if (!expected) throw staleSessionError();
    const key = signedUrlKey(expected.uid, path);
    const cached = state.signedUrls.get(key);
    if (!force && cached && cached.uid === expected.uid &&
        Date.now() - cached.at < 50 * 60 * 1000) return cached.url;
    const sb = await client(expected);
    assertCurrentSession(expected);
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error) throw error;
    /* URL assinada é credencial temporária da conta que pediu: se a conta
       trocou no meio, não cacheia nem entrega para a sessão nova. */
    assertCurrentSession(expected);
    if (!data?.signedUrl) throw new Error("O servidor não devolveu o link do anexo.");
    state.signedUrls.set(key,
      { url: data.signedUrl, at: Date.now(), uid: expected.uid });
    return data.signedUrl;
  }

  function renderAttachment(bubble, message) {
    if (!message.attachment_path || message.deleted_at) return;
    const session = captureSession();
    if (!session) return; // demo/sem conta: anexo de exemplo não existe
    const isImage = String(message.attachment_mime || "").startsWith("image/");
    const holder = document.createElement("div");
    holder.className = isImage ? "" : "chat-file-card";
    bubble.append(holder);
    /* Erro honesto com nova tentativa no design do app — nunca preso em
       "Carregando anexo…": vale para a URL assinada falhar e para a
       imagem não carregar (link expirado/removido no servidor). */
    const showError = () => {
      if (!isCurrentSession(session)) return;
      holder.innerHTML = "";
      const wrap = document.createElement("div");
      wrap.className = "sf-attachment-error";
      const span = document.createElement("span");
      span.textContent = "Não foi possível carregar o anexo agora.";
      const retry = document.createElement("button");
      retry.type = "button"; retry.className = "sf-chat-more";
      retry.textContent = "Tentar novamente";
      retry.onclick = () => load();
      wrap.append(span, retry);
      holder.append(wrap);
    };
    const load = () => {
      holder.innerHTML = "";
      const label = document.createElement(isImage ? "small" : "span");
      label.textContent = "Carregando anexo…";
      holder.append(label);
      signedUrl(message.attachment_path, session).then(url => {
        /* Troca de conta: URL da conta antiga não pinta na tela nova.
           (Holder de uma re-renderização antiga pintar fora da tela é
           inofensivo; a tela atual tem o próprio holder.) */
        if (!isCurrentSession(session)) return;
        holder.innerHTML = "";
        /* Abrir anexo (PDF/TXT/imagem) renova o link assinado na hora do
           clique: o link da renderização pode ter vencido com a conversa
           aberta, e clicar nele só mostrava erro do servidor. A janela é
           aberta já no clique (sem bloqueio de pop-up) e recebe o link
           novo; se a renovação falhar, volta o erro com nova tentativa. */
        const openFresh = event => {
          event?.preventDefault();
          /* Sem "noopener" aqui: com ele window.open devolve null e o
             link renovado não teria onde abrir. O opener é cortado já. */
          const win = window.open("about:blank", "_blank");
          if (win) win.opener = null;
          signedUrl(message.attachment_path, session, { force: true })
            .then(fresh => {
              if (!isCurrentSession(session)) { win?.close(); return; }
              if (win) win.location.href = fresh;
              else window.open(fresh, "_blank", "noopener");
            })
            .catch(error => {
              win?.close();
              if (!isStaleSession(error, session)) showError();
            });
        };
        if (isImage) {
          const img = document.createElement("img");
          img.alt = message.attachment_name || "Imagem anexada";
          img.className = "chat-attachment"; img.loading = "lazy";
          img.onerror = () => {
            state.signedUrls.delete(
              signedUrlKey(session.uid, message.attachment_path));
            showError();
          };
          img.onclick = openFresh;
          img.src = url;
          holder.append(img);
        } else {
          const icon = document.createElement("span"); icon.textContent = "📎";
          const wrap = document.createElement("div");
          const link = document.createElement("a");
          link.href = url; link.target = "_blank"; link.rel = "noopener";
          link.onclick = openFresh;
          link.textContent = message.attachment_name || "Abrir arquivo";
          const small = document.createElement("small");
          small.textContent = "Arquivo do servidor · link temporário";
          wrap.append(link, small);
          holder.append(icon, wrap);
        }
      }).catch(error => {
        if (isStaleSession(error, session)) return;
        showError();
      });
    };
    load();
  }

  /* Aviso de erro de carga COM o histórico/lista já carregados embaixo:
     falhar ao recarregar nunca esconde o que a pessoa já estava lendo. */
  function loadErrorBanner() {
    const el = document.createElement("div");
    el.className = "sf-chat-error";
    el.setAttribute("role", "status");
    const span = document.createElement("span");
    span.textContent = state.loadError;
    const retry = document.createElement("button");
    retry.type = "button"; retry.className = "sf-chat-more";
    retry.textContent = state.loading ? "Tentando de novo…" : "Tentar novamente";
    retry.disabled = state.loading;
    retry.onclick = () => (state.loadErrorRetry || refreshCurrent)();
    el.append(span, retry);
    return el;
  }

  /* scroll: "auto" (padrão) só desce se já estava no fim — mensagem nova
     não arrasta quem está lendo o histórico; "bottom" força (abrir
     conversa / enviar a própria); "keep" preserva a posição (paginar). */
  function renderMessages({ scroll = "auto" } = {}) {
    const box = els.messages;
    const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    const prevScrollTop = box.scrollTop;
    const prevScrollHeight = box.scrollHeight;
    box.innerHTML = "";

    if (state.mode === "direct-list") { box.hidden = true; return; }
    box.hidden = false;
    /* Conta trocou e o start() da nova ainda não rodou: nunca mostrar
       mensagens da conta anterior sob a conta nova. */
    if (state.startedFor && account() && !account().demo &&
        account().id !== state.startedFor) {
      const el = document.createElement("div");
      el.className = "chat-empty"; el.textContent = "Trocando de conta…";
      box.append(el); return;
    }

    if (isDemo()) box.append(demoBanner());
    const title = document.createElement("div");
    title.className = "chat-date";
    title.textContent = state.mode === "group"
      ? (isDemo() ? "GRUPO GERAL (EXEMPLO)" : "GRUPO GERAL")
      : state.conversationTitle.toUpperCase();
    box.append(title);

    const all = state.messagesByConv.get(state.conversationId) || [];
    const q = String(els.search?.value || "").trim().toLowerCase();
    if (state.loading && !all.length && !state.loadError) {
      const el = document.createElement("div");
      el.className = "chat-empty"; el.textContent = "Carregando mensagens…";
      box.append(el); return;
    }
    /* Erro de carga vira aviso com nova tentativa; o histórico já
       carregado continua visível embaixo (antes ele sumia da tela). */
    if (state.loadError && !isDemo()) box.append(loadErrorBanner());

    if (!isDemo() && all.length && state.hasMoreByConv.has(state.conversationId)) {
      const info = document.createElement("div");
      info.className = "sf-chat-page-info";
      info.textContent = paginationLabel(all.length,
        !!state.hasMoreByConv.get(state.conversationId), !!q);
      box.append(info);
    }
    if (state.hasMoreByConv.get(state.conversationId)) {
      const more = document.createElement("button");
      more.type = "button"; more.className = "sf-chat-more";
      more.textContent = "Carregar mensagens anteriores";
      more.onclick = async () => {
        const session = captureSession();
        const conversationId = state.conversationId;
        more.disabled = true;
        try {
          await loadConversation(conversationId, { older: true, session });
          if (isCurrentSession(session) &&
              state.conversationId === conversationId) {
            renderMessages({ scroll: "keep" });
          }
        } catch (error) {
          more.disabled = false;
          more.textContent = "Tentar carregar mensagens anteriores de novo";
          if (!isStaleSession(error, session)) {
            toast(friendlyError(error, "Não foi possível carregar mensagens anteriores"));
          }
        }
      };
      box.append(more);
    }

    const visible = q ? all.filter(m =>
      String(m.body || "").toLowerCase().includes(q) ||
      displayName(state.profiles.get(m.sender_id)).toLowerCase().includes(q)) : all;

    if (!visible.length) {
      const el = document.createElement("div");
      el.className = "chat-empty";
      el.textContent = state.loadError && !all.length && !isDemo()
        ? "As mensagens não carregaram agora. Toque em tentar novamente."
        : q
        ? (isDemo() ? "Nenhuma mensagem de exemplo corresponde à busca."
                    : "Nenhuma mensagem carregada corresponde à busca.")
        : isDemo() ? "Nenhuma mensagem de exemplo aqui."
        : (state.mode === "group"
          ? "Nenhuma mensagem no grupo ainda. Escreva a primeira."
          : "Nenhuma mensagem nesta conversa ainda.");
      box.append(el);
    }

    let lastDay = "";
    visible.forEach(m => {
      const day = dayLabel(m.created_at);
      if (day && day !== lastDay) {
        lastDay = day;
        const sep = document.createElement("div");
        sep.className = "chat-date"; sep.textContent = day;
        box.append(sep);
      }
      const mine = m.sender_id === account()?.id;
      const profile = state.profiles.get(m.sender_id);
      const author = mine ? (isDemo() ? "Você (exemplo)" : "Você")
        : displayName(profile);
      const article = document.createElement("article");
      article.className = "chat-message" + (mine ? " mine" : "");
      article.dataset.messageId = m.id;
      const avatar = document.createElement("div");
      avatar.className = "chat-avatar";
      avatar.textContent = (author || "?").trim().charAt(0).toUpperCase() || "?";
      const bubble = document.createElement("div");
      bubble.className = "chat-bubble";
      const head = document.createElement("b");
      head.textContent = author + " ";
      const meta = document.createElement("small");
      meta.textContent = [profile?.role === "admin" && !mine ? "ADM" : "",
        fmtTime(m.created_at), m.edited_at && !m.deleted_at ? "editada" : ""]
        .filter(Boolean).join(" · ");
      head.append(meta);
      bubble.append(head);
      const p = document.createElement("p");
      p.textContent = m.deleted_at ? "Mensagem excluída" : (m.body || "");
      if (m.deleted_at) p.style.fontStyle = "italic";
      bubble.append(p);
      renderAttachment(bubble, m);
      if (mine && !m.deleted_at && !isDemo()) {
        const actions = document.createElement("div");
        actions.className = "chat-message-actions";
        const edit = document.createElement("button");
        edit.type = "button"; edit.textContent = "Editar";
        edit.onclick = () => beginEdit(m);
        const del = document.createElement("button");
        del.type = "button"; del.textContent = "Excluir";
        del.onclick = () => deleteMessage(m);
        actions.append(edit, del);
        bubble.append(actions);
      }
      article.append(avatar, bubble);
      box.append(article);
    });

    if (scroll === "bottom" || (scroll === "auto" && wasNearBottom)) {
      box.scrollTop = box.scrollHeight;
    } else if (scroll === "keep") {
      /* Conteúdo cresceu acima (página anterior): mantém o ponto lido. */
      box.scrollTop = prevScrollTop + (box.scrollHeight - prevScrollHeight);
    } else {
      box.scrollTop = prevScrollTop;
    }
  }

  function renderDirectList() {
    const list = els.directList;
    list.innerHTML = "";
    if (isDemo()) {
      /* Conversas da demo: só a Administração (exemplo), sem RPC/rede,
         sem badge; a busca filtra o exemplo pelo nome. */
      list.append(demoBanner());
      const hint = document.createElement("p");
      hint.className = "form-hint";
      hint.textContent = "Conversa individual de exemplo, somente leitura. " +
        "Com sua conta, você fala com a administração por aqui.";
      list.append(hint);
      const q = String(els.search?.value || "").trim().toLowerCase();
      const name = "Administração (exemplo)";
      if (q && !name.toLowerCase().includes(q)) {
        const el = document.createElement("div");
        el.className = "empty-state";
        el.textContent = "Nenhuma conversa de exemplo corresponde à busca.";
        list.append(el); return;
      }
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "sf-direct-item";
      const avatar = document.createElement("span");
      avatar.className = "chat-avatar"; avatar.textContent = "A";
      const texts = document.createElement("span");
      const b = document.createElement("b"); b.textContent = name;
      const small = document.createElement("small");
      small.textContent = "Administrador · conversa de exemplo · somente leitura";
      texts.append(b, small);
      btn.append(avatar, texts);
      btn.onclick = () => openDirect(DEMO_ADMIN_ID);
      list.append(btn);
      return;
    }
    const hint = document.createElement("p");
    hint.className = "form-hint";
    hint.textContent = isAdmin()
      ? "Conversas individuais com cada atleta. Em cada conversa, somente você e aquele atleta veem o que é dito."
      : "Conversa individual somente entre você e o administrador que atende: só vocês dois veem o que é dito aqui.";
    list.append(hint);

    /* Erro ao recarregar não esconde os contatos já carregados. */
    if (state.loadError) list.append(loadErrorBanner());
    if (!state.contactsLoaded) {
      const el = document.createElement("div");
      el.className = "empty-state";
      el.textContent = state.loadError
        ? "Os contatos não carregaram agora. Toque em tentar novamente."
        : "Carregando contatos…";
      list.append(el); return;
    }
    const q = String(els.search?.value || "").trim().toLowerCase();
    /* Atleta: uma entrada só da administração (directContactsForList);
       ADM: um item por atleta. */
    const contacts = directContactsForList(state.contacts, isAdmin())
      .filter(c => !q || (c.searchText || displayName(c).toLowerCase()).includes(q));
    if (!contacts.length) {
      const el = document.createElement("div");
      el.className = "empty-state";
      el.textContent = q
        ? "Nenhuma conversa corresponde à busca."
        : isAdmin()
        ? "Nenhum atleta com conta ainda. Quando um atleta se cadastrar, ele aparece aqui."
        : "Nenhuma conta de administrador encontrada no servidor.";
      list.append(el); return;
    }
    contacts.forEach(contact => {
      const name = displayName(contact);
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "sf-direct-item";
      const avatar = document.createElement("span");
      avatar.className = "chat-avatar";
      avatar.textContent = name.trim().charAt(0).toUpperCase() || "?";
      const texts = document.createElement("span");
      const b = document.createElement("b"); b.textContent = name;
      const small = document.createElement("small");
      small.textContent = contact.aggregate
        ? "Administrador que atende · conversa individual · só você e ele veem"
        : contact.role === "admin" ? "Administrador · conversa individual" : "Atleta · conversa individual";
      texts.append(b, small);
      btn.append(avatar, texts);
      const convId = contact.user_id ? state.otherConv.get(contact.user_id) : null;
      /* Entrada única do atleta: não lidas da conversa direta dele
         (todas as não-grupo conhecidas são essa conversa). */
      const unread = contact.aggregate
        ? [...state.unreadByConv.entries()]
            .filter(([id]) => id !== GROUP_ID)
            .reduce((sum, [, n]) => sum + n, 0)
        : convId ? (state.unreadByConv.get(convId) || 0) : 0;
      if (unread && !chatNotifyMuted()) {
        const badge = document.createElement("span");
        badge.className = "sf-direct-unread";
        badge.textContent = badgeText(unread);
        badge.setAttribute("aria-label", `${unread} mensagens não lidas`);
        btn.append(badge);
      }
      btn.onclick = () => openDirect(contact.user_id);
      list.append(btn);
    });
  }

  function render(opts = {}) {
    /* Abas com papel de aba de verdade (leitor de tela + setas do
       teclado), sem mudar o visual: aria-selected acompanha o modo e só
       a aba ativa entra na ordem do Tab. */
    document.querySelectorAll("[data-chat-tab]").forEach(b => {
      const active = (b.dataset.chatTab === "group") === (state.mode === "group");
      b.classList.toggle("active", active);
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", active ? "true" : "false");
      b.tabIndex = active ? 0 : -1;
      b.parentElement?.setAttribute("role", "tablist");
      b.parentElement?.setAttribute("aria-label", "Conversas do chat");
    });
    els.directList.hidden = state.mode !== "direct-list";
    const demo = isDemo();
    const acc = account();
    /* Demo e sem conta: campo, anexo e envio desligados de verdade. */
    const composing = state.mode !== "direct-list" && !!acc && !demo;
    els.input.disabled = !composing;
    els.attach.disabled = !composing;
    const submit = els.form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = !composing || state.sending;
    els.input.placeholder = demo
      ? "Demonstração somente leitura — mensagens de exemplo"
      : !acc ? "Entre com sua conta para usar o chat"
      : state.mode === "group" ? "Escreva para o grupo..." :
        state.mode === "direct" ? `Mensagem para ${state.conversationTitle}...` :
          "Escolha uma conversa acima";
    if (els.search) {
      els.search.placeholder = demo
        ? "Buscar nas mensagens de exemplo"
        : "Buscar conversa ou mensagem carregada";
    }
    if (els.headTitle) {
      els.headTitle.textContent = demo
        ? "Chat Santa Força (demonstração)" : "Chat Santa Força";
    }
    if (els.headSub) {
      els.headSub.textContent = demo
        ? "Demonstração · chat de exemplo (somente leitura)"
        : !acc ? "Entre com sua conta"
        : state.mode === "group" ? "Grupo geral do time" :
          state.mode === "direct" ? `Conversa com ${state.conversationTitle}` :
            "Conversas individuais";
    }
    if (state.mode === "direct-list") renderDirectList();
    renderMessages(opts);
    renderBadge();
    refreshStatus();
  }

  /* ---------- rascunhos por conversa ---------- */
  function saveDraft() {
    if (isDemo() || state.mode === "direct-list" || state.editingId) return;
    const text = els.input.value;
    if (text) state.draftsByConv.set(state.conversationId, text);
    else state.draftsByConv.delete(state.conversationId);
    persistDrafts();
  }
  function restoreDraft() {
    els.input.value = isDemo() || state.mode === "direct-list" ? "" :
      (state.draftsByConv.get(state.conversationId) || "");
    renderChip();
  }
  /* Sai da conversa atual sem perder nada: rascunho fica guardado na
     conversa dele e edição em andamento fica guardada na mensagem. */
  function leaveConversation() {
    if (isDemo()) return; // nada a guardar: sem rascunho nem edição na demo
    if (state.editingId) {
      state.editDrafts.set(state.editingId, els.input.value);
      cancelEdit();
    } else {
      saveDraft();
    }
  }

  /* ---------- navegação entre conversas ---------- */
  async function refreshCurrent(session) {
    if (isDemo()) { render(); return; } // exemplo já está em memória
    const expected = session || captureSession();
    if (!expected || !isCurrentSession(expected)) { render(); return; }
    if (state.mode === "direct-list") {
      state.loading = true; render();
      try {
        /* Contatos e descoberta em paralelo (antes eram sequenciais);
           a contagem em lote vem depois, já com as conversas conhecidas. */
        await Promise.all([
          loadContacts(expected),
          discoverConversations(expected).catch(error => {
            if (isStaleSession(error, expected)) throw error;
          })
        ]);
        assertCurrentSession(expected);
        await refreshUnreadCounts(undefined, expected);
        assertCurrentSession(expected);
        state.loadError = ""; state.loadErrorRetry = null;
      } catch (error) {
        if (!isStaleSession(error, expected)) {
          state.loadErrorRetry = null;
          state.loadError = friendlyError(error, "Não foi possível carregar os contatos");
        }
      } finally {
        if (isCurrentSession(expected)) { state.loading = false; render(); }
      }
      return;
    }
    const conversationId = state.conversationId;
    const mode = state.mode;
    state.loading = true; render();
    try {
      if (mode === "group") await rpc("sf_ensure_group_conversation", {}, expected);
      await loadConversation(conversationId, { session: expected });
      assertCurrentSession(expected);
      state.loadError = ""; state.loadErrorRetry = null;
      /* Só marca lida se a conversa está sendo vista de verdade (app em
         primeiro plano e chat aberto nela). Carregar em segundo plano
         — ex.: ao entrar no app — não apaga o badge. */
      markReadIfViewing(conversationId);
    } catch (error) {
      if (!isStaleSession(error, expected)) {
        state.loadErrorRetry = null;
        state.loadError = friendlyError(error, "Não foi possível carregar as mensagens");
      }
    } finally {
      if (isCurrentSession(expected)) { state.loading = false; render(); }
    }
  }

  /* Recarrega o que pode estar velho, sem a rajada antiga (histórico de
     TODAS as conversas conhecidas + uma contagem por conversa):
     - histórico só das conversas já carregadas em memória + a atual
       (conversa nunca aberta não tem tela velha; ao abrir, carrega do
       servidor — e a contagem abaixo cobre o badge dela);
     - não lidas de todas as conhecidas numa consulta em lote
       (countUnreadBatch), com queda para contagem exata se passar do teto;
     - descoberta e contatos em paralelo.
     Usado na (re)assinatura do Realtime e na volta da conexão: fecha a
     janela carga -> assinatura sem recarregar o mundo. Chamadas durante
     um refresh da MESMA conta coalescem numa repetição ao final (evento
     que chega no meio não se perde); refresh de conta antiga nunca
     bloqueia nem grava na conta nova. */
  let refreshAllToken = null;
  let refreshAllQueued = false;
  async function refreshAll() {
    const session = captureSession();
    if (!session || isDemo()) return;
    if (refreshAllToken) {
      if (refreshAllToken.session.uid === session.uid &&
          refreshAllToken.session.generation === session.generation) {
        refreshAllQueued = true;
      }
      return;
    }
    const token = { session };
    refreshAllToken = token;
    try {
      do {
        refreshAllQueued = false;
        await refreshAllOnce(session);
      } while (refreshAllQueued && isCurrentSession(session));
    } catch (error) {
      if (!isStaleSession(error, session)) {
        console.warn("[chat] atualização completa falhou:",
          error?.message || error);
      }
    } finally {
      if (refreshAllToken === token) refreshAllToken = null;
    }
  }
  async function refreshAllOnce(session) {
    try {
      await Promise.all([
        discoverConversations(session).catch(error => {
          if (isStaleSession(error, session)) throw error;
        }),
        loadContacts(session).catch(error => {
          if (isStaleSession(error, session)) throw error;
        })
      ]);
      assertCurrentSession(session);
      const historyIds = [...new Set([...state.messagesByConv.keys(),
        state.conversationId])].filter(id => UUID_RE.test(String(id)));
      if (historyIds.includes(GROUP_ID)) {
        await rpc("sf_ensure_group_conversation", {}, session)
          .catch(error => { if (isStaleSession(error, session)) throw error; });
      }
      const queue = [...historyIds];
      const workers = Array.from({ length: Math.min(4, queue.length) },
        async () => {
          while (queue.length) {
            const id = queue.shift();
            try {
              await loadConversation(id, { session });
              if (id === state.conversationId) {
                state.loadError = ""; state.loadErrorRetry = null;
              }
            } catch (error) {
              if (isStaleSession(error, session)) throw error;
              if (id === state.conversationId && state.mode !== "direct-list") {
                state.loadErrorRetry = null;
                state.loadError = friendlyError(error,
                  "Não foi possível carregar as mensagens");
              }
            }
          }
        });
      await Promise.all(workers);
      assertCurrentSession(session);
      markReadIfViewing(state.conversationId);
      await refreshUnreadCounts([...state.knownConvs], session);
      assertCurrentSession(session);
      /* A conversa vista foi marcada lida acima; a contagem do servidor
         já reflete o cursor novo, mas garante o zero local. */
      if (viewingConversation(state.conversationId)) {
        state.unreadByConv.delete(state.conversationId);
      }
      render();
    } catch (error) {
      if (!isStaleSession(error, session)) throw error;
      /* Conta trocou no meio: descarta em silêncio. */
    }
  }

  function openGroup() {
    if (account()?.demo && !state.demoActive) startDemo();
    leaveConversation();
    state.mode = "group";
    state.conversationId = isDemo() ? DEMO_GROUP_ID : GROUP_ID;
    state.conversationTitle = isDemo() ? "Grupo geral (exemplo)" : "Grupo geral";
    state.otherUserId = null;
    state.loadError = ""; state.loadErrorRetry = null; // erro da tela anterior não vaza para esta
    restoreDraft();
    render({ scroll: "bottom" });
    if (!isDemo()) refreshCurrent();
  }
  function openDirectList() {
    if (account()?.demo && !state.demoActive) startDemo();
    leaveConversation();
    state.mode = "direct-list";
    state.loadError = ""; state.loadErrorRetry = null; // erro da tela anterior não vaza para esta
    restoreDraft();
    render();
    if (!isDemo()) refreshCurrent();
  }
  async function openDirect(otherUserId) {
    if (account()?.demo && !state.demoActive) startDemo();
    if (isDemo()) {
      /* Direct de exemplo: abre da memória, sem RPC/rede/localStorage. */
      if (otherUserId !== DEMO_ADMIN_ID) { toast(DEMO_TOAST); return; }
      state.mode = "direct";
      state.conversationId = DEMO_DIRECT_ID;
      state.otherUserId = DEMO_ADMIN_ID;
      state.conversationTitle = "Administração (exemplo)";
      state.loadError = ""; state.loadErrorRetry = null;
      restoreDraft();
      render({ scroll: "bottom" });
      return;
    }
    const session = captureSession();
    if (!session) { toast("Entre com sua conta para usar o chat."); return; }
    const admin = isAdmin();
    leaveConversation();
    state.loading = true; render();
    try {
      const rows = await rpc("sf_ensure_direct_conversation",
        { p_other: admin ? otherUserId : null }, session);
      assertCurrentSession(session);
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row?.conversation_id) throw new Error("O servidor não devolveu a conversa.");
      state.mode = "direct";
      state.conversationId = row.conversation_id;
      state.otherUserId = row.other_user_id;
      state.conversationTitle = row.other_name ||
        displayName(state.profiles.get(row.other_user_id));
      registerConversation(row.conversation_id, row.other_user_id);
      state.loadError = ""; state.loadErrorRetry = null;
      restoreDraft();
      render({ scroll: "bottom" });
      await refreshCurrent(session);
    } catch (error) {
      if (!isStaleSession(error, session)) {
        state.loadError = friendlyError(error, "Não foi possível abrir a conversa individual");
        state.loadErrorRetry = () => openDirect(otherUserId);
        toast(state.loadError);
        render();
      }
    } finally {
      if (isCurrentSession(session)) { state.loading = false; render(); }
    }
  }

  /* ---------- enviar / editar / excluir ---------- */
  function pendingFile() {
    return isDemo() || state.mode === "direct-list" ? null :
      (state.filesByConv.get(state.conversationId) || null);
  }
  function renderChip() {
    const file = pendingFile();
    chip.innerHTML = "";
    chip.hidden = !file;
    if (!file) return;
    const span = document.createElement("span");
    span.textContent = `📎 ${file.name}`;
    const remove = document.createElement("button");
    remove.type = "button"; remove.textContent = "Remover";
    remove.onclick = () => {
      state.filesByConv.delete(state.conversationId);
      renderChip();
    };
    chip.append(span, remove);
  }
  function cancelEdit() {
    state.editingId = null;
    state.editingConv = null;
    const submit = els.form.querySelector('button[type="submit"]');
    if (submit) {
      submit.textContent = "➤";
      submit.setAttribute("aria-label", "Enviar mensagem");
    }
  }
  function beginEdit(message) {
    if (isDemo()) { toast(DEMO_TOAST); return; }
    /* O rascunho da conversa é guardado antes e volta depois da edição;
       o anexo aguardando envio também não é descartado. */
    if (state.editingId && state.editingId !== message.id) {
      state.editDrafts.set(state.editingId, els.input.value);
    } else if (!state.editingId) {
      saveDraft();
    }
    state.editingId = message.id;
    state.editingConv = message.conversation_id;
    els.input.value = state.editDrafts.has(message.id)
      ? state.editDrafts.get(message.id) : (message.body || "");
    els.input.focus();
    const submit = els.form.querySelector('button[type="submit"]');
    if (submit) {
      submit.textContent = "✓";
      submit.setAttribute("aria-label", "Confirmar edição da mensagem");
    }
    toast("Edite o texto e confirme no botão de envio.");
  }
  async function deleteMessage(message) {
    if (isDemo()) { toast(DEMO_TOAST); return; }
    const session = captureSession();
    if (!session) { toast("Entre com sua conta para usar o chat."); return; }
    const confirmFn = typeof window.sfConfirm === "function"
      ? window.sfConfirm
      : () => { toast("Confirmação indisponível no momento. Reabra o aplicativo e tente de novo."); return Promise.resolve(false); };
    if (!(await confirmFn("Excluir esta mensagem para todos?"))) return;
    /* A confirmação pode atravessar uma troca de conta: não exclui
       mensagem da conta anterior já sob a conta nova. */
    if (!isCurrentSession(session)) return;
    try {
      const sb = await client(session);
      assertCurrentSession(session);
      const { data, error } = await sb.from("messages")
        .update({ body: "", deleted_at: new Date().toISOString() })
        .eq("id", message.id).select().single();
      if (error) throw error;
      /* Anexo: aguarda a remoção no storage antes de anunciar sucesso.
         Se a remoção falhar, a mensagem já saiu da conversa, mas o
         arquivo continua no servidor — isso é dito, não escondido. */
      let attachmentError = null;
      if (message.attachment_path) {
        for (const key of [...state.signedUrls.keys()]) {
          if (key.endsWith(`:${message.attachment_path}`)) {
            state.signedUrls.delete(key);
          }
        }
        try {
          const { error: removeError } = await sb.storage.from(BUCKET)
            .remove([message.attachment_path]);
          if (removeError) attachmentError = removeError;
        } catch (removeError) { attachmentError = removeError; }
      }
      if (!isCurrentSession(session)) return;
      const list = state.messagesByConv.get(message.conversation_id) || [];
      state.messagesByConv.set(message.conversation_id, mergeMessage(list, data));
      render();
      toast(attachmentError
        ? "Mensagem excluída, mas não foi possível remover o anexo do " +
          "servidor agora. Avise a administração."
        : "Mensagem excluída.");
    } catch (error) {
      if (!isStaleSession(error, session)) {
        toast(friendlyError(error, "Não foi possível excluir a mensagem"));
      }
    }
  }

  function safeFileName(name) {
    const clean = String(name || "arquivo").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
    return clean || "arquivo";
  }
  /* UUID v4 de verdade sempre: o id vai para a coluna uuid do servidor. */
  function newId() {
    try { return crypto.randomUUID(); } catch { /* contexto sem randomUUID */ }
    const bytes = new Uint8Array(16);
    try { crypto.getRandomValues(bytes); }
    catch { for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256); }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-` +
      `${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  /* Idempotência do envio: pendingId por conversa, estável enquanto o
     rascunho (texto+anexo) for o mesmo; só é limpo após sucesso. Se a
     pessoa mudar o texto/anexo depois de uma falha, é outro rascunho e
     ganha outro id — a tentativa anterior, se tiver chegado ao servidor,
     continua sendo aquela mensagem, sem ser reescrita em silêncio.
     O pendente é persistido por conta (id + resumo do rascunho) ANTES do
     envio: fechar o app com a resposta perdida não perde o id, e ao
     reabrir o mesmo rascunho (texto restaurado; anexo reselecionado)
     reaproveita o id em vez de duplicar mensagem/anexo. */
  function pendingMessageId(conversationId, text, file, uid) {
    const fingerprint = pendingFingerprint(text, file);
    const pending = state.pendingIds.get(conversationId);
    /* Id pendente é da conta que começou o envio: outra conta com o
       mesmo rascunho ganha id próprio (não colide com o da anterior). */
    if (pending && pending.fingerprint === fingerprint && pending.uid === uid) {
      return pending.id;
    }
    const id = newId();
    state.pendingIds.set(conversationId, { id, fingerprint, uid });
    persistPending();
    return id;
  }
  function clearPendingMessageId(conversationId, id) {
    if (state.pendingIds.get(conversationId)?.id === id) {
      state.pendingIds.delete(conversationId);
      persistPending();
    }
  }
  /* Reenvio cuja tentativa anterior chegou e foi excluída: o pendente
     passa a apontar para o id novo antes da nova tentativa (persistido),
     para uma nova resposta perdida continuar idempotente. */
  function replacePendingMessageId(conversationId, oldId, uid) {
    const pending = state.pendingIds.get(conversationId);
    const id = newId();
    if (pending?.id === oldId && pending.uid === uid) {
      state.pendingIds.set(conversationId, { ...pending, id });
      persistPending();
    }
    return id;
  }
  function isDuplicateError(error) {
    return String(error?.code || "") === "23505" ||
      Number(error?.statusCode || error?.status) === 409 ||
      /duplicate key|already exists|resource already exists/i
        .test(String(error?.message || error || ""));
  }

  /* Envio direto em public.messages (sem RPC de envio no schema): a
     coluna id aceita o UUID do cliente (PK com default gen_random_uuid,
     grant de INSERT + policy sender_id=auth.uid()). Repetir o insert com
     o mesmo id cai no conflito de PK e devolve a linha que já existe —
     nunca duplica. Upsert NÃO é usado: exigiria UPDATE das colunas do
     payload, que o grant/policy não permitem (só body/edited_at/
     deleted_at). Anexo: caminho determinístico derivado do id da
     mensagem; upload repetido do mesmo rascunho encontra o arquivo já
     lá (sem policy de UPDATE no bucket, upsert não é opção) e segue. */
  async function sendMessage(text, conversationId, file, messageId, session,
      retriedAfterDelete = false) {
    const expected = session || captureSession();
    if (!expected) throw staleSessionError();
    const uid = expected.uid;
    const sb = await client(expected);
    const id = UUID_RE.test(String(messageId || "")) ? messageId : newId();
    let attachment = null;
    if (file) {
      /* Caminho e remetente são do UID capturado no início do envio,
         nunca de account() relido no meio do upload. */
      const path = `chat/${conversationId}/${uid}/${id}-${safeFileName(file.name)}`;
      assertCurrentSession(expected);
      const { error } = await sb.storage.from(BUCKET)
        .upload(path, file, { contentType: attachmentMime(file), upsert: false });
      if (error && !isDuplicateError(error)) throw error;
      /* Conta trocou durante o upload: não insere a mensagem sob a conta
         nova (o anexo fica órfão no caminho da conta antiga, sem ser
         referenciado por mensagem nenhuma). */
      assertCurrentSession(expected);
      /* Duplicado aqui = a tentativa anterior deste mesmo rascunho já
         subiu o anexo; o caminho determinístico aponta para ele. */
      attachment = { attachment_path: path, attachment_mime: attachmentMime(file),
        attachment_name: file.name };
    }
    const payload = {
      id,
      conversation_id: conversationId,
      sender_id: uid,
      body: text,
      ...(attachment || {})
    };
    assertCurrentSession(expected);
    const { data, error } = await sb.from("messages").insert(payload).select().single();
    if (!error) return data;
    /* Falha pode ser só a resposta que se perdeu (mensagem gravada) ou o
       conflito de PK da repetição: procura a linha pelo id e, se for
       exatamente este envio, trata como sucesso. O anexo NÃO é removido
       no erro — se a mensagem chegou, ele pertence a ela; se não chegou,
       a próxima tentativa reaproveita o mesmo caminho. */
    /* Só procura a linha existente se ainda for a mesma conta: sob outra
       conta a leitura não enxerga esta mensagem (RLS) e não decide nada. */
    if (!isCurrentSession(expected)) throw error;
    let existing = null;
    try {
      const { data } = await sb.from("messages")
        .select("id,conversation_id,sender_id,body,attachment_path,attachment_mime,attachment_name,created_at,edited_at,deleted_at")
        .eq("id", id).maybeSingle();
      existing = data || null;
    } catch { /* sem leitura agora: devolve o erro original do insert */ }
    const outcome = existingSendOutcome(existing, payload);
    if (outcome === "success") return existing;
    if (outcome === "deleted" && !retriedAfterDelete) {
      /* A tentativa anterior chegou e a mensagem foi excluída depois
         (body zerado): insistir no mesmo id prendia o rascunho para
         sempre. É um envio novo, com id novo persistido como pendente;
         o anexo antigo da mensagem excluída é removido ao final, se
         ainda estiver lá. */
      const freshId = replacePendingMessageId(conversationId, id, uid);
      const saved = await sendMessage(text, conversationId, file, freshId,
        expected, true);
      if (existing.attachment_path &&
          existing.attachment_path !== saved.attachment_path &&
          isCurrentSession(expected)) {
        try {
          await sb.storage.from(BUCKET).remove([existing.attachment_path]);
        } catch { /* órfão restante: limpeza é do servidor (ver topo) */ }
      }
      return saved;
    }
    /* Recusa definitiva sem linha gravada: o anexo enviado nesta
       tentativa não pertence a mensagem nenhuma e é removido já.
       Falha ambígua mantém o arquivo para a nova tentativa reaproveitar
       o mesmo caminho determinístico. */
    if (!existing && attachment && isDefinitiveInsertError(error) &&
        isCurrentSession(expected)) {
      try {
        await sb.storage.from(BUCKET).remove([attachment.attachment_path]);
      } catch { /* órfão restante: limpeza é do servidor (ver topo) */ }
    }
    throw error;
  }

  els.input.addEventListener("input", () => {
    if (state.editingId) state.editDrafts.set(state.editingId, els.input.value);
    else saveDraft();
  });

  els.form.addEventListener("submit", async event => {
    event.preventDefault();
    if (isDemo()) { toast(DEMO_TOAST); return; }
    if (state.sending || state.mode === "direct-list") return;
    /* Sessão capturada no clique: tudo que voltar depois de um await só
       mexe em tela/estado se a conta continuar sendo esta. */
    const session = captureSession();
    if (!session) { toast("Entre com sua conta para usar o chat."); return; }
    const rawText = els.input.value;
    const text = rawText.trim();
    if (state.editingId) {
      if (!text) { toast("A mensagem editada não pode ficar vazia."); return; }
      const editingId = state.editingId;
      state.sending = true;
      try {
        const sb = await client(session);
        assertCurrentSession(session);
        const { data, error } = await sb.from("messages")
          .update({ body: text, edited_at: new Date().toISOString() })
          .eq("id", editingId).select().single();
        if (error) throw error;
        if (!isCurrentSession(session)) return;
        const list = state.messagesByConv.get(data.conversation_id) || [];
        state.messagesByConv.set(data.conversation_id, mergeMessage(list, data));
        state.editDrafts.delete(editingId);
        if (state.editingId === editingId) {
          cancelEdit();
          /* Volta o rascunho que estava na conversa antes da edição —
             a menos que a pessoa tenha digitado outra coisa durante o
             envio da edição, que é preservada como novo rascunho. */
          if (els.input.value === rawText) restoreDraft();
          else saveDraft();
        }
        render();
        toast("Mensagem editada.");
      } catch (error) {
        /* Edição falhou: texto editado continua no campo para tentar de novo. */
        if (!isStaleSession(error, session)) {
          toast(friendlyError(error, "Não foi possível editar a mensagem"));
        }
      } finally {
        /* Só a sessão dona do envio destrava o botão: o finally de um
           envio da conta antiga não pode destravar envio da conta nova
           (stop() já zerou o estado na troca). */
        if (isCurrentSession(session)) {
          state.sending = false;
          const submit = els.form.querySelector('button[type="submit"]');
          if (submit) submit.disabled = isDemo() || !account() ||
            state.mode === "direct-list";
        }
      }
      return;
    }
    const conversationId = state.conversationId;
    const file = pendingFile();
    if (!text && !file) return;
    const messageId = pendingMessageId(conversationId, text, file, session.uid);
    state.sending = true;
    const submit = els.form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const saved = await sendMessage(text, conversationId, file, messageId, session);
      /* Enviou sob a conta antiga e a conta trocou depois: a mensagem é
         da conta antiga; nada dela entra na tela/rascunho da nova. */
      if (!isCurrentSession(session)) return;
      /* Limpa o pendente original e também o id novo, se o reenvio após
         exclusão trocou o id no caminho (saved.id). */
      clearPendingMessageId(conversationId, messageId);
      clearPendingMessageId(conversationId, saved.id);
      const list = state.messagesByConv.get(saved.conversation_id) || [];
      state.messagesByConv.set(saved.conversation_id, mergeMessage(list, saved));
      /* Só limpa o que foi enviado: texto/anexo novos digitados durante
         o envio (ou rascunho de outra conversa) são preservados. */
      if (state.filesByConv.get(conversationId) === file) {
        state.filesByConv.delete(conversationId);
      }
      if (state.conversationId === conversationId && !state.editingId) {
        if (els.input.value === rawText) {
          els.input.value = "";
          state.draftsByConv.delete(conversationId);
          persistDrafts();
        } else {
          saveDraft();
        }
        renderChip();
      } else if (state.draftsByConv.get(conversationId) === rawText) {
        state.draftsByConv.delete(conversationId);
        persistDrafts();
      }
      state.loadError = ""; state.loadErrorRetry = null;
      render({ scroll: "bottom" });
    } catch (error) {
      /* Nada de mensagem falsa: texto, anexo e pendingId permanecem —
         reenviar repete o mesmo id e não duplica no servidor. Troca de
         conta no meio não vira toast de erro na conta nova. */
      if (!isStaleSession(error, session)) {
        toast(friendlyError(error, "Mensagem não enviada"));
        refreshStatus();
      }
    } finally {
      if (isCurrentSession(session)) {
        state.sending = false;
        if (submit) submit.disabled = isDemo() || !account() ||
          state.mode === "direct-list";
      }
    }
  });

  els.attach.addEventListener("click", () => {
    if (isDemo()) { toast(DEMO_TOAST); return; }
    els.file.click();
  });
  els.file.addEventListener("change", () => {
    const file = els.file.files?.[0];
    els.file.value = "";
    if (isDemo()) { if (file) toast(DEMO_TOAST); return; }
    if (!file) return;
    const problem = validateAttachment(file);
    if (problem) { toast(problem); return; }
    if (state.mode === "direct-list") return;
    state.filesByConv.set(state.conversationId, file);
    renderChip();
    els.input.focus();
    toast("Anexo pronto. Toque em enviar para mandar ao servidor.");
  });

  const chatTabs = [...document.querySelectorAll("[data-chat-tab]")];
  chatTabs.forEach((btn, index) => {
    btn.disabled = false;
    btn.addEventListener("click", () =>
      btn.dataset.chatTab === "group" ? openGroup() : openDirectList());
    btn.addEventListener("keydown", event => {
      const target = event.key === "ArrowRight" ? chatTabs[(index + 1) % chatTabs.length]
        : event.key === "ArrowLeft"
          ? chatTabs[(index - 1 + chatTabs.length) % chatTabs.length]
        : event.key === "Home" ? chatTabs[0]
        : event.key === "End" ? chatTabs[chatTabs.length - 1] : null;
      if (!target) return;
      event.preventDefault();
      target.focus();
      target.click();
    });
  });
  els.attach.setAttribute("aria-label", "Anexar arquivo ou imagem");
  els.newDirect?.addEventListener("click", openDirectList);
  els.search?.addEventListener("input", () => render());

  /* Teclado virtual não pode esconder o campo de escrever/confirmar
     (inclusive confirmar a correção de uma mensagem): com o campo focado,
     a janela do chat encolhe para a área visível (visualViewport) e o
     formulário é trazido para a vista; ao desfocar, volta ao tamanho
     normal. Sem visualViewport, pelo menos rola o campo para a vista. */
  function adjustForKeyboard() {
    const focused = document.activeElement === els.input;
    const vv = window.visualViewport;
    if (!focused || !vv) {
      els.window.classList.remove("sf-chat-keyboard");
      return;
    }
    const metrics = keyboardMetrics(window.innerHeight, vv.height, vv.offsetTop);
    if (!metrics.open) {
      els.window.classList.remove("sf-chat-keyboard");
      return;
    }
    els.window.style.setProperty("--sf-chat-vvh", `${metrics.visibleHeight}px`);
    els.window.style.setProperty("--sf-chat-kb", `${metrics.keyboardHeight}px`);
    els.window.classList.add("sf-chat-keyboard");
    requestAnimationFrame(() =>
      els.form.scrollIntoView({ block: "end", behavior: "auto" }));
  }
  els.input.addEventListener("focus", () => {
    adjustForKeyboard();
    setTimeout(adjustForKeyboard, 350); // animação do teclado
    if (!window.visualViewport) {
      setTimeout(() => els.form.scrollIntoView({ block: "end" }), 350);
    }
  });
  els.input.addEventListener("blur", () =>
    setTimeout(adjustForKeyboard, 80));
  window.visualViewport?.addEventListener("resize", adjustForKeyboard);
  /* Abrir a página do chat recarrega o histórico e marca lida somente a
     conversa aberta — e somente se ela está visível em primeiro plano. */
  const onOpenChat = () => setTimeout(() => {
    if (account()?.demo) {
      if (!state.demoActive) startDemo(); else render();
      return;
    }
    if (account() && state.startedFor) {
      markReadIfViewing(state.conversationId);
      refreshCurrent();
    }
  }, 60);
  $("navChat")?.addEventListener("click", onOpenChat);
  $("chatFab")?.addEventListener("click", onOpenChat);
  document.querySelectorAll("[data-go='chat']").forEach(b =>
    b.addEventListener("click", onOpenChat));

  /* ---------- Realtime ---------- */
  function onRealtime(payload, session) {
    if (isDemo() || !state.startedFor) return;
    /* Evento de assinatura da conta anterior nunca entra na conta nova. */
    if (session && !isCurrentSession(session)) return;
    const expected = session || captureSession();
    if (!expected) return;
    /* (Re)assinou / reconectou: recarrega histórico carregado + contagens
       (o que chegou, foi editado ou apagado enquanto estava fora não fica
       velho) — em silêncio, sem toast. Se a carga inicial desta sessão
       ainda está rodando (realtime liga antes dela), agenda o refresh
       para logo depois dela: a janela carga -> assinatura continua
       fechada, sem duas cargas disputando a mesma conversa. */
    if (payload?.eventType === "RECONNECTED" ||
        payload?.eventType === "SUBSCRIBED") {
      if (state.startingGeneration === expected.generation) {
        state.refreshAfterInitial = true;
      } else {
        refreshAll();
      }
      return;
    }
    const row = payload?.new?.id ? payload.new : payload?.old;
    const conversationId = row?.conversation_id ||
      [...state.messagesByConv.entries()]
        .find(([, list]) => list.some(m => m.id === row?.id))?.[0];
    if (!conversationId) return;
    const wasKnown = state.knownConvs.has(conversationId);
    registerConversation(conversationId,
      payload.new?.sender_id && payload.new.sender_id !== expected.uid
        ? payload.new.sender_id : null);
    if (!wasKnown) discoverConversations(expected).catch(() => {});
    const list = state.messagesByConv.get(conversationId) || [];
    state.messagesByConv.set(conversationId, applyRealtimeEvent(list, payload));
    if (payload.eventType === "INSERT" && payload.new.sender_id !== expected.uid) {
      loadProfiles([payload.new.sender_id], expected).then(() => {
        if (isCurrentSession(expected) &&
            conversationId === state.conversationId && state.mode !== "direct-list") render();
      });
      if (viewingConversation(conversationId)) {
        /* Vista em primeiro plano: avança o last_read persistido. */
        markRead(conversationId, payload.new);
      } else {
        /* Outra conversa, chat fechado/minimizado ou app em segundo
           plano: conta como não lida (e confirma no servidor). */
        state.unreadByConv.set(conversationId,
          (state.unreadByConv.get(conversationId) || 0) + 1);
        renderBadge();
        if (state.mode === "direct-list") renderDirectList();
        scheduleRecount(conversationId, expected);
      }
    } else if (payload.eventType === "UPDATE" || payload.eventType === "DELETE") {
      /* Apagar/editar pode mudar a contagem de não lidas. */
      if (viewingConversation(conversationId)) markRead(conversationId);
      else scheduleRecount(conversationId, expected);
    } else if (payload.eventType === "INSERT" &&
        viewingConversation(conversationId)) {
      markRead(conversationId, payload.new);
    }
    if (conversationId === state.conversationId && state.mode !== "direct-list") render();
  }

  /* Assinatura inicial: se falhar (SF_DATA já tentou as dele), tenta de
     novo com backoff 5s -> 10s -> 20s -> 40s -> 60s enquanto for a MESMA
     conta — igual ao padrão de sf-cloud-app.js. stop()/logout cancela o
     timer e invalida a geração, então assinatura de sessão anterior
     nunca é reaproveitada nem vaza para outra conta. Depois de assinado,
     a reconexão automática é do SF_DATA (RECONNECTED -> refreshAll). */
  function scheduleRealtimeRetry(uid) {
    clearTimeout(state.realtimeRetryTimer);
    const delay = state.realtimeRetryDelay;
    state.realtimeRetryDelay = Math.min(state.realtimeRetryDelay * 2, 60000);
    state.realtimeRetryTimer = setTimeout(() => {
      state.realtimeRetryTimer = null;
      if (state.startedFor === uid && !state.unsubscribe) startRealtime();
    }, delay);
  }
  async function startRealtime() {
    const uid = state.startedFor;
    if (!uid || isDemo() || state.unsubscribe || state.realtimeSubscribing) return;
    clearTimeout(state.realtimeRetryTimer);
    state.realtimeRetryTimer = null;
    if (!window.SF_DATA?.subscribe) {
      state.realtimeOk = false;
      refreshStatus();
      scheduleRealtimeRetry(uid);
      return;
    }
    const generation = state.realtimeGeneration;
    const session = { uid, generation: state.sessionGeneration };
    state.realtimeSubscribing = true;
    try {
      const unsubscribe = await window.SF_DATA.subscribe("messages",
        payload => onRealtime(payload, session), undefined, {
        events: ["INSERT", "UPDATE", "DELETE"],
        expectedUserId: uid,
        onStatus: status => {
          if (generation !== state.realtimeGeneration ||
              state.startedFor !== uid) return;
          if (status === "SUBSCRIBED") state.realtimeOk = true;
          if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
            state.realtimeOk = false;
          }
          refreshStatus();
        }
      });
      if (generation !== state.realtimeGeneration || state.startedFor !== uid) {
        try { unsubscribe(); } catch { /* já fechado */ }
        return;
      }
      state.unsubscribe = unsubscribe;
      state.realtimeOk = true;
      state.realtimeRetryDelay = 5000;
    } catch (error) {
      if (generation === state.realtimeGeneration && state.startedFor === uid) {
        state.realtimeOk = false;
        console.warn("[chat] Realtime indisponível, tentando de novo:",
          error?.message || error);
        scheduleRealtimeRetry(uid);
      }
    } finally {
      if (generation === state.realtimeGeneration) {
        state.realtimeSubscribing = false;
      }
    }
    refreshStatus();
  }

  /* ---------- ciclo de vida da conta ---------- */
  function stop() {
    /* Cancela retry/assinatura em voo: nada de Realtime da sessão
       anterior (nem da demo) sobrevivendo ao logout/troca de conta.
       sessionGeneration sobe: toda operação assíncrona em voo da sessão
       anterior (carga, envio, contagem, URL assinada) descarta o
       resultado ao voltar, em vez de gravar na sessão nova. */
    state.sessionGeneration += 1;
    state.startingGeneration = null;
    state.refreshAfterInitial = false;
    refreshAllToken = null;
    refreshAllQueued = false;
    /* URLs assinadas são credencial temporária da conta anterior. */
    state.signedUrls.clear();
    state.realtimeGeneration += 1;
    clearTimeout(state.realtimeRetryTimer);
    state.realtimeRetryTimer = null;
    state.realtimeRetryDelay = 5000;
    state.realtimeSubscribing = false;
    if (state.unsubscribe) { try { state.unsubscribe(); } catch { /* já fechado */ } }
    state.unsubscribe = null;
    state.startedFor = null;
    /* Sair da demo apaga os exemplos; modo/conversa/título voltam ao
       padrão para a próxima conta não herdar a tela da demonstração. */
    state.demoActive = false;
    state.mode = "group";
    state.conversationId = GROUP_ID;
    state.conversationTitle = "Grupo geral";
    state.otherUserId = null;
    state.loading = false;
    state.sending = false;
    state.pendingIds.clear();
    if (els.search) els.search.value = "";
    state.messagesByConv.clear();
    state.hasMoreByConv.clear();
    state.profiles.clear();
    state.contacts = [];
    state.contactsLoaded = false;
    state.unreadByConv.clear();
    /* last_read/rascunhos/envio pendente persistem no aparelho por conta
       (não apaga no logout nem ao fechar o app); só a cópia em memória
       sai, para outra conta não herdar — a dona relê ao entrar. */
    state.lastReadByConv.clear();
    state.joinedAtByConv.clear();
    state.draftsByConv.clear();
    state.editDrafts.clear();
    state.filesByConv.clear();
    state.convOther.clear();
    state.otherConv.clear();
    state.knownConvs = new Set([GROUP_ID]);
    /* loadSeqByConv NÃO é limpo: a sequência por conversa é monotônica
       entre sessões, para uma carga antiga nunca colidir com o número de
       sequência de uma carga da conta nova. */
    state.recountTimers.forEach(t => clearTimeout(t));
    state.recountTimers.clear();
    state.loadError = ""; state.loadErrorRetry = null;
    state.realtimeOk = null;
    els.input.value = "";
    cancelEdit(); renderChip(); renderBadge();
  }
  async function start() {
    const acc = account();
    if (!acc || acc.demo) return;
    if (state.startedFor === acc.id) return;
    stop();
    state.startedFor = acc.id;
    const session = { uid: acc.id, generation: state.sessionGeneration };
    state.startingGeneration = session.generation;
    loadPersisted(acc.id);
    state.mode = "group";
    state.conversationId = GROUP_ID;
    state.conversationTitle = "Grupo geral";
    state.otherUserId = null;
    restoreDraft();
    render();
    /* Realtime liga JÁ, antes das cargas: mensagem que chega durante a
       carga inicial entra ao vivo (e o SUBSCRIBED agenda um refreshAll
       logo após a carga inicial, fechando a janela carga -> assinatura
       sem disputar com ela). Antes, o realtime só ligava depois de três
       cargas sequenciais e tudo que chegava nesse intervalo esperava. */
    startRealtime();
    try {
      /* Em paralelo: (descoberta -> contagem em lote p/ o badge),
         histórico do grupo e contatos. O histórico carrega sem marcar
         lida se o chat não estiver visível. */
      await Promise.all([
        (async () => {
          await discoverConversations(session).catch(error => {
            if (isStaleSession(error, session)) throw error;
          });
          await refreshUnreadCounts(undefined, session);
        })(),
        refreshCurrent(session),
        loadContacts(session).then(() => {
          if (isCurrentSession(session) && state.mode === "direct-list") render();
        }).catch(error => {
          if (isStaleSession(error, session)) throw error;
          /* erro de contatos aparece ao abrir a aba Conversas */
        })
      ]);
    } catch (error) {
      if (!isStaleSession(error, session)) {
        console.warn("[chat] carga inicial incompleta:",
          error?.message || error);
      }
    } finally {
      if (state.startingGeneration === session.generation) {
        state.startingGeneration = null;
      }
      /* SUBSCRIBED chegou durante a carga inicial: refresh agora fecha
         a janela (edições/exclusões do intervalo não ficam velhas). */
      if (isCurrentSession(session) && state.refreshAfterInitial) {
        state.refreshAfterInitial = false;
        refreshAll();
      }
    }
  }

  /* Demonstração: semeia os exemplos em memória e mostra o grupo.
     Sem rede, sem RPC, sem localStorage, sem badge, sem Realtime. */
  function startDemo() {
    if (!account()?.demo) return;
    if (state.demoActive) { render(); return; }
    stop();
    state.demoActive = true;
    DEMO_PROFILES.forEach(p => state.profiles.set(p.user_id, p));
    const messages = buildDemoMessages();
    state.messagesByConv.set(DEMO_GROUP_ID,
      messages.filter(m => m.conversation_id === DEMO_GROUP_ID));
    state.messagesByConv.set(DEMO_DIRECT_ID,
      messages.filter(m => m.conversation_id === DEMO_DIRECT_ID));
    state.mode = "group";
    state.conversationId = DEMO_GROUP_ID;
    state.conversationTitle = "Grupo geral (exemplo)";
    state.otherUserId = null;
    state.loadError = ""; state.loadErrorRetry = null;
    els.input.value = "";
    render({ scroll: "bottom" });
  }

  /* Padrão do app: conta real publica "sf:authenticated" e a UI dispara
     "sf:app-auth-ready" ao entrar (a demo só dispara o segundo, via
     sfEnterAuthenticatedApp). Os dois caminhos são idempotentes aqui:
     start() ignora a mesma conta e startDemo() ignora demo já semeada.
     Sair (logout ou sair da demo) é "sf:signed-out": limpa tudo. */
  window.addEventListener("sf:authenticated", event => {
    if (event?.detail?.demo || account()?.demo) startDemo();
    else start();
  });
  window.addEventListener("sf:app-auth-ready", () => {
    if (account()?.demo) startDemo();
    else if (account()) start();
  });
  window.addEventListener("sf:signed-out", () => { stop(); render(); });
  /* Voltou ao primeiro plano: se está vendo a conversa, marca lida e
     recarrega (Realtime pode ter caído em segundo plano); se não está,
     só atualiza as contagens — nada é marcado lido escondido. */
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !state.startedFor) return;
    if (viewingConversation(state.conversationId)) {
      markRead(state.conversationId);
      refreshAll();
    } else {
      refreshUnreadCounts().catch(() => {});
    }
  });
  window.addEventListener("online", () => {
    if (!state.startedFor || isDemo()) return;
    /* Voltou a conexão sem canal (assinatura inicial falhou): tenta
       assinar já, sem esperar o backoff; e recarrega tudo. */
    if (!state.unsubscribe) startRealtime();
    refreshAll();
  });
  /* Toggle de notificações do chat: badge reage na hora (flutuante,
     navegação, abas e lista). */
  $("notifyChat")?.addEventListener("change", () => {
    renderBadge();
    if (state.mode === "direct-list") renderDirectList();
  });
  if (account()?.demo) startDemo();
  else if (account()) start();
  else render();

  /* Compatibilidade com chamadas antigas de navegação. */
  window.renderChat = () => render();
  window.setChatMode = mode => (mode === "direct" ? openDirectList() : openGroup());
  window.SF_CHAT = Object.freeze({
    openGroup, openDirectList, openDirect, refresh: refreshCurrent,
    refreshAll, refreshBadge: renderBadge, _test: testApi
  });
})();

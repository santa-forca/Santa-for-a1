/* Santa Força — chat real (Supabase).
 *
 * Grupo geral (conversa fixa, todas as contas autenticadas) + conversa
 * individual atleta <-> ADM (criada/validada no servidor pela RPC
 * sf_ensure_direct_conversation; ver MIGRACAO-CHAT-REAL.sql).
 *
 * Sem demonstração: histórico, envio e anexos vivem no Supabase
 * (public.messages + bucket privado sf-chat-media). Se o envio falhar, a
 * mensagem NÃO aparece na tela e o texto/anexo ficam no campo para tentar
 * de novo. Mensagem nova chega por Realtime (SF_DATA.subscribe em
 * public.messages, filtrado pela RLS) com o app aberto; ao reabrir, o
 * histórico é recarregado do servidor.
 *
 * Não lidas: o cursor last_read (created_at+id da última mensagem vista)
 * e os rascunhos ficam no localStorage DESTE aparelho, por conta+conversa
 * (sf-chat-last-read:v1:<uid> / sf-chat-drafts:v1:<uid>). A contagem em si
 * é sempre recalculada no servidor a partir desse cursor — por isso o
 * badge sobrevive a fechar/abrir o app. Limite honesto: em outro aparelho
 * (ou após limpar os dados do app) não há cursor salvo e o histórico de
 * terceiros conta como não lido até a conversa ser aberta; sincronizar o
 * last_read entre aparelhos exigiria coluna nova no servidor
 * (ex.: conversation_members.last_read_at/last_read_id + RPC), que NÃO é
 * fingida aqui.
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
    if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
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
      return "O chat online ainda não foi ativado no servidor (migração MIGRACAO-CHAT-REAL.sql pendente). " +
        "Nada foi enviado.";
    }
    const msg = String(error?.message || error || "erro desconhecido").trim();
    return `${action}: ${msg}`;
  }

  const testApi = { GROUP_ID, displayName, sortMessages, mergeMessage,
    applyRealtimeEvent, attachmentMime, validateAttachment, isMissingBackend,
    cmpCursor, isAfterCursor, replaceHistory, otherFromDirectKey, badgeText,
    validCursor };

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
  const isAdmin = () => account()?.role === "admin";

  const state = {
    startedFor: null,       // uid para o qual o chat foi iniciado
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
    realtimeOk: null,       // null = ligando, true/false
    unsubscribe: null,
    signedUrls: new Map()   // path -> {url, at}
  };

  /* ---------- estilos mínimos dos itens novos (tema existente) ---------- */
  const style = document.createElement("style");
  style.textContent = `
    .sf-direct-item{display:flex;align-items:center;gap:10px;width:100%;text-align:left;
      background:#12161d;border:1px solid #25456d;border-radius:12px;padding:11px 12px;
      margin:0 0 8px;color:#fff;cursor:pointer}
    .sf-direct-item:hover{border-color:#4f96f4}
    .sf-direct-item .chat-avatar{flex:0 0 auto}
    .sf-direct-item b{display:block;font-size:14px}
    .sf-direct-item small{color:#9db8d8}
    .sf-direct-unread{margin-left:auto;background:#2563eb;color:#fff;border-radius:20px;
      min-width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;
      font-size:11px;padding:0 6px}
    .sf-chat-status{padding:8px 12px;font-size:11px;color:#9db8d8}
    .sf-chat-chip{display:flex;align-items:center;gap:8px;margin:0 10px 8px;padding:8px 10px;
      border:1px solid #25456d;border-radius:10px;background:#12161d;color:#dbeafe;font-size:12px}
    .sf-chat-chip button{margin-left:auto;background:none;border:0;color:#93c5fd;cursor:pointer}
    .sf-chat-more{display:block;margin:4px auto 10px;background:#12161d;color:#93c5fd;
      border:1px solid #25456d;border-radius:20px;padding:7px 14px;cursor:pointer;font-size:12px}
    .sf-chat-nav-badge{position:absolute;top:2px;right:calc(50% - 20px);background:#2563eb;
      color:#fff;border-radius:20px;min-width:17px;height:17px;font-size:9px;
      display:inline-flex;align-items:center;justify-content:center;padding:0 4px}
    .sf-tab-unread{background:#2563eb;color:#fff;border-radius:20px;min-width:18px;
      height:18px;display:inline-flex;align-items:center;justify-content:center;
      font-size:10px;padding:0 5px;margin-left:6px;vertical-align:middle}
    #navChat{position:relative}`;
  document.head.append(style);

  const chip = document.createElement("div");
  chip.className = "sf-chat-chip";
  chip.hidden = true;
  els.form.parentNode.insertBefore(chip, els.form);

  /* ---------- Supabase ---------- */
  async function client() {
    if (!account() || account().demo) throw new Error("Entre com uma conta autenticada para usar o chat.");
    if (!window.SF_AUTH?.getClient) throw new Error("Cliente Supabase indisponível. Recarregue o aplicativo.");
    const sb = await window.SF_AUTH.getClient();
    if (!sb?.from) throw new Error("Cliente Supabase indisponível. Recarregue o aplicativo.");
    return sb;
  }
  async function rpc(name, args) {
    const sb = await client();
    const { data, error } = await sb.rpc(name, args || {});
    if (error) throw error;
    return data;
  }

  async function loadProfiles(ids) {
    const missing = [...new Set(ids || [])].filter(id => id && !state.profiles.has(id));
    if (!missing.length) return;
    try {
      const rows = await rpc("sf_chat_profiles", { p_ids: missing });
      (rows || []).forEach(r => state.profiles.set(r.user_id, r));
    } catch {
      /* Migração pendente ou RLS: tenta leitura direta (pode vir parcial);
         sem nome, a UI usa rótulo genérico honesto. */
      try {
        const sb = await client();
        const { data } = await sb.from("profiles")
          .select("user_id,display_name,full_name,nickname,role").in("user_id", missing);
        (data || []).forEach(r => state.profiles.set(r.user_id, r));
      } catch { /* segue sem nomes */ }
    }
  }

  async function loadContacts() {
    const rows = await rpc("sf_chat_contacts");
    state.contacts = Array.isArray(rows) ? rows : [];
    state.contacts.forEach(r => state.profiles.set(r.user_id, r));
    state.contactsLoaded = true;
    return state.contacts;
  }

  /* ---------- persistência local por conta (last_read + rascunhos) ---------- */
  const lastReadKey = uid => `sf-chat-last-read:v1:${uid}`;
  const draftsKey = uid => `sf-chat-drafts:v1:${uid}`;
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
  }
  function persistLastRead() {
    if (!state.startedFor) return;
    writeLocalJson(lastReadKey(state.startedFor),
      Object.fromEntries(state.lastReadByConv));
  }
  function persistDrafts() {
    if (!state.startedFor) return;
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
  async function discoverConversations() {
    const sb = await client();
    const uid = account().id;
    const { data: memberships, error } = await sb.from("conversation_members")
      .select("conversation_id").eq("user_id", uid).is("left_at", null);
    if (error) throw error;
    const ids = [...new Set((memberships || []).map(m => m.conversation_id))];
    ids.forEach(id => registerConversation(id));
    if (ids.length) {
      const { data: convs, error: convError } = await sb.from("conversations")
        .select("id,kind,direct_key").in("id", ids);
      if (convError) throw convError;
      const unresolved = [];
      (convs || []).forEach(c => {
        if (c.kind !== "direct") return;
        const other = otherFromDirectKey(c.direct_key, uid);
        if (other) registerConversation(c.id, other);
        else unresolved.push(c.id);
      });
      if (unresolved.length) {
        /* direct_key ausente (conversa antiga): resolve pelo outro membro. */
        const { data: members } = await sb.from("conversation_members")
          .select("conversation_id,user_id").in("conversation_id", unresolved)
          .is("left_at", null);
        (members || []).forEach(m => {
          if (m.user_id !== uid) registerConversation(m.conversation_id, m.user_id);
        });
      }
    }
    return [...state.knownConvs];
  }
  async function countUnread(conversationId) {
    const sb = await client();
    let q = sb.from("messages").select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId)
      .neq("sender_id", account().id)
      .is("deleted_at", null);
    const cursor = validCursor(state.lastReadByConv.get(conversationId));
    if (cursor) {
      q = q.or(`created_at.gt.${cursor.created_at},` +
        `and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`);
    }
    const { count, error } = await q;
    if (error) throw error;
    return count || 0;
  }
  async function refreshUnreadCounts(conversationIds) {
    const ids = conversationIds || [...state.knownConvs];
    await Promise.all(ids.map(async id => {
      try {
        const count = await countUnread(id);
        if (count) state.unreadByConv.set(id, count);
        else state.unreadByConv.delete(id);
      } catch { /* mantém a contagem anterior; erro de carga aparece na conversa */ }
    }));
    renderBadge();
    if (state.mode === "direct-list") renderDirectList();
  }
  function scheduleRecount(conversationId) {
    clearTimeout(state.recountTimers.get(conversationId));
    state.recountTimers.set(conversationId, setTimeout(() => {
      state.recountTimers.delete(conversationId);
      refreshUnreadCounts([conversationId]).catch(() => {});
    }, 600));
  }

  /* Busca uma página com cursor composto (created_at, id): mensagens de
     mesmo timestamp não são puladas nem repetidas entre páginas.
     Busca PAGE_SIZE+1 para saber se há página anterior de verdade. */
  async function fetchMessages(conversationId, beforeCursor) {
    const sb = await client();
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
    const { data, error } = await q;
    if (error) throw error;
    const all = data || [];
    return { rows: all.slice(0, PAGE_SIZE), hasMore: all.length > PAGE_SIZE };
  }

  async function loadConversation(conversationId, { older = false } = {}) {
    const seq = (state.loadSeqByConv.get(conversationId) || 0) + 1;
    state.loadSeqByConv.set(conversationId, seq);
    const before = state.messagesByConv.get(conversationId) || [];
    const snapshotIds = new Set(before.map(m => m.id));
    const cursor = older && before.length ? before[0] : null;
    if (older && !cursor) return before;
    const { rows, hasMore } = await fetchMessages(conversationId, cursor);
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
         páginas antigas já carregadas (antes da janela) ficam. */
      merged = replaceHistory(current, rows, {
        complete: !hasMore,
        keepBefore: hasMore && rows.length ? rows[rows.length - 1] : null,
        keepIds: arrivedDuring
      });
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
    await loadProfiles(rows.map(r => r.sender_id));
    return merged;
  }

  /* ---------- status / badge ---------- */
  function setStatus(text) {
    if (els.foot) els.foot.textContent = text;
  }
  function refreshStatus() {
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
    const total = totalUnread();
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
      const count = btn.dataset.chatTab === "group"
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

  async function signedUrl(path) {
    const cached = state.signedUrls.get(path);
    if (cached && Date.now() - cached.at < 50 * 60 * 1000) return cached.url;
    const sb = await client();
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error) throw error;
    state.signedUrls.set(path, { url: data.signedUrl, at: Date.now() });
    return data.signedUrl;
  }

  function renderAttachment(bubble, message) {
    if (!message.attachment_path || message.deleted_at) return;
    const isImage = String(message.attachment_mime || "").startsWith("image/");
    const holder = document.createElement("div");
    holder.className = isImage ? "" : "chat-file-card";
    const label = document.createElement(isImage ? "small" : "span");
    label.textContent = "Carregando anexo…";
    holder.append(label);
    bubble.append(holder);
    signedUrl(message.attachment_path).then(url => {
      holder.innerHTML = "";
      if (isImage) {
        const img = document.createElement("img");
        img.src = url; img.alt = message.attachment_name || "Imagem anexada";
        img.className = "chat-attachment"; img.loading = "lazy";
        img.onclick = () => window.open(url, "_blank", "noopener");
        holder.append(img);
      } else {
        const icon = document.createElement("span"); icon.textContent = "📎";
        const wrap = document.createElement("div");
        const link = document.createElement("a");
        link.href = url; link.target = "_blank"; link.rel = "noopener";
        link.textContent = message.attachment_name || "Abrir arquivo";
        const small = document.createElement("small");
        small.textContent = "Arquivo do servidor · link temporário";
        wrap.append(link, small);
        holder.append(icon, wrap);
      }
    }).catch(() => {
      label.textContent = "Não foi possível carregar o anexo agora.";
    });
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

    const title = document.createElement("div");
    title.className = "chat-date";
    title.textContent = state.mode === "group" ? "GRUPO GERAL" :
      state.conversationTitle.toUpperCase();
    box.append(title);

    if (state.loading && !(state.messagesByConv.get(state.conversationId) || []).length) {
      const el = document.createElement("div");
      el.className = "chat-empty"; el.textContent = "Carregando mensagens…";
      box.append(el); return;
    }
    if (state.loadError) {
      const el = document.createElement("div");
      el.className = "chat-empty";
      const p = document.createElement("p"); p.textContent = state.loadError;
      const retry = document.createElement("button");
      retry.type = "button"; retry.className = "secondary-btn"; retry.textContent = "Tentar novamente";
      retry.onclick = () => refreshCurrent();
      el.append(p, retry); box.append(el); return;
    }

    if (state.hasMoreByConv.get(state.conversationId)) {
      const more = document.createElement("button");
      more.type = "button"; more.className = "sf-chat-more";
      more.textContent = "Carregar mensagens anteriores";
      more.onclick = async () => {
        more.disabled = true;
        try {
          await loadConversation(state.conversationId, { older: true });
          renderMessages({ scroll: "keep" });
        } catch (error) { toast(friendlyError(error, "Não foi possível carregar mensagens anteriores")); }
      };
      box.append(more);
    }

    const q = String(els.search?.value || "").trim().toLowerCase();
    const all = state.messagesByConv.get(state.conversationId) || [];
    const visible = q ? all.filter(m =>
      String(m.body || "").toLowerCase().includes(q) ||
      displayName(state.profiles.get(m.sender_id)).toLowerCase().includes(q)) : all;

    if (!visible.length) {
      const el = document.createElement("div");
      el.className = "chat-empty";
      el.textContent = q ? "Nenhuma mensagem carregada corresponde à busca." :
        (state.mode === "group"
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
      const author = mine ? "Você" : displayName(profile);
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
      if (mine && !m.deleted_at) {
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
    const hint = document.createElement("p");
    hint.className = "form-hint";
    hint.textContent = isAdmin()
      ? "Conversas individuais com cada atleta. Somente você e o atleta veem a conversa."
      : "Conversa individual somente entre você e a administração do Santa Força.";
    list.append(hint);

    if (state.loadError) {
      const el = document.createElement("div");
      el.className = "empty-state"; el.textContent = state.loadError;
      list.append(el); return;
    }
    if (!state.contactsLoaded) {
      const el = document.createElement("div");
      el.className = "empty-state"; el.textContent = "Carregando contatos…";
      list.append(el); return;
    }
    const q = String(els.search?.value || "").trim().toLowerCase();
    const contacts = state.contacts.filter(c =>
      !q || displayName(c).toLowerCase().includes(q));
    if (!contacts.length) {
      const el = document.createElement("div");
      el.className = "empty-state";
      el.textContent = isAdmin()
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
      small.textContent = contact.role === "admin" ? "Administrador · conversa individual" : "Atleta · conversa individual";
      texts.append(b, small);
      btn.append(avatar, texts);
      const convId = state.otherConv.get(contact.user_id);
      const unread = convId ? (state.unreadByConv.get(convId) || 0) : 0;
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
    document.querySelectorAll("[data-chat-tab]").forEach(b =>
      b.classList.toggle("active",
        (b.dataset.chatTab === "group") === (state.mode === "group")));
    els.directList.hidden = state.mode !== "direct-list";
    const composing = state.mode !== "direct-list";
    els.input.disabled = !composing;
    els.attach.disabled = !composing;
    els.input.placeholder = state.mode === "group" ? "Escreva para o grupo..." :
      state.mode === "direct" ? `Mensagem para ${state.conversationTitle}...` :
        "Escolha uma conversa acima";
    if (els.headTitle) els.headTitle.textContent = "Chat Santa Força";
    if (els.headSub) {
      els.headSub.textContent = state.mode === "group" ? "Grupo geral do time" :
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
    if (state.mode === "direct-list" || state.editingId) return;
    const text = els.input.value;
    if (text) state.draftsByConv.set(state.conversationId, text);
    else state.draftsByConv.delete(state.conversationId);
    persistDrafts();
  }
  function restoreDraft() {
    els.input.value = state.mode === "direct-list" ? "" :
      (state.draftsByConv.get(state.conversationId) || "");
    renderChip();
  }
  /* Sai da conversa atual sem perder nada: rascunho fica guardado na
     conversa dele e edição em andamento fica guardada na mensagem. */
  function leaveConversation() {
    if (state.editingId) {
      state.editDrafts.set(state.editingId, els.input.value);
      cancelEdit();
    } else {
      saveDraft();
    }
  }

  /* ---------- navegação entre conversas ---------- */
  async function refreshCurrent() {
    if (state.mode === "direct-list") {
      state.loading = true; render();
      try {
        await loadContacts();
        await discoverConversations().catch(() => {});
        await refreshUnreadCounts();
        state.loadError = "";
      } catch (error) {
        state.loadError = friendlyError(error, "Não foi possível carregar os contatos");
      } finally { state.loading = false; render(); }
      return;
    }
    const conversationId = state.conversationId;
    state.loading = true; render();
    try {
      if (state.mode === "group") await rpc("sf_ensure_group_conversation");
      await loadConversation(conversationId);
      state.loadError = "";
      /* Só marca lida se a conversa está sendo vista de verdade (app em
         primeiro plano e chat aberto nela). Carregar em segundo plano
         — ex.: ao entrar no app — não apaga o badge. */
      markReadIfViewing(conversationId);
    } catch (error) {
      state.loadError = friendlyError(error, "Não foi possível carregar as mensagens");
    } finally { state.loading = false; render(); }
  }

  /* Recarrega TUDO: contatos, descoberta de conversas, histórico de
     todas as conversas conhecidas e contagens de não lidas. Usado na
     reconexão do Realtime e na volta da conexão — não só a conversa
     aberta, para apagadas/contagens das outras não ficarem velhas. */
  let refreshingAll = false;
  async function refreshAll() {
    if (refreshingAll || !state.startedFor) return;
    refreshingAll = true;
    try {
      await discoverConversations().catch(() => {});
      await loadContacts().catch(() => {});
      const ids = [...new Set([...state.knownConvs,
        ...state.messagesByConv.keys(), state.conversationId])];
      const queue = [...ids];
      const workers = Array.from({ length: Math.min(4, queue.length) },
        async () => {
          while (queue.length) {
            const id = queue.shift();
            try {
              if (id === GROUP_ID) await rpc("sf_ensure_group_conversation");
              await loadConversation(id);
              if (id === state.conversationId) state.loadError = "";
            } catch (error) {
              if (id === state.conversationId && state.mode !== "direct-list") {
                state.loadError = friendlyError(error,
                  "Não foi possível carregar as mensagens");
              }
            }
          }
        });
      await Promise.all(workers);
      markReadIfViewing(state.conversationId);
      await refreshUnreadCounts(ids);
      /* A conversa vista foi marcada lida acima; a contagem do servidor
         já reflete o cursor novo, mas garante o zero local. */
      if (viewingConversation(state.conversationId)) {
        state.unreadByConv.delete(state.conversationId);
      }
      render();
    } finally { refreshingAll = false; }
  }

  function openGroup() {
    leaveConversation();
    state.mode = "group";
    state.conversationId = GROUP_ID;
    state.conversationTitle = "Grupo geral";
    state.otherUserId = null;
    restoreDraft();
    render({ scroll: "bottom" });
    refreshCurrent();
  }
  function openDirectList() {
    leaveConversation();
    state.mode = "direct-list";
    restoreDraft();
    render();
    refreshCurrent();
  }
  async function openDirect(otherUserId) {
    leaveConversation();
    state.loading = true; render();
    try {
      const rows = await rpc("sf_ensure_direct_conversation",
        { p_other: isAdmin() ? otherUserId : null });
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row?.conversation_id) throw new Error("O servidor não devolveu a conversa.");
      state.mode = "direct";
      state.conversationId = row.conversation_id;
      state.otherUserId = row.other_user_id;
      state.conversationTitle = row.other_name ||
        displayName(state.profiles.get(row.other_user_id));
      registerConversation(row.conversation_id, row.other_user_id);
      state.loadError = "";
      restoreDraft();
      render({ scroll: "bottom" });
      await refreshCurrent();
    } catch (error) {
      state.loadError = friendlyError(error, "Não foi possível abrir a conversa individual");
      toast(state.loadError);
      render();
    } finally { state.loading = false; render(); }
  }

  /* ---------- enviar / editar / excluir ---------- */
  function pendingFile() {
    return state.mode === "direct-list" ? null :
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
    if (submit) submit.textContent = "➤";
  }
  function beginEdit(message) {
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
    if (submit) submit.textContent = "✓";
    toast("Edite o texto e confirme no botão de envio.");
  }
  async function deleteMessage(message) {
    const confirmFn = typeof window.sfConfirm === "function"
      ? window.sfConfirm : msg => Promise.resolve(window.confirm(msg));
    if (!(await confirmFn("Excluir esta mensagem para todos?"))) return;
    try {
      const sb = await client();
      const { data, error } = await sb.from("messages")
        .update({ body: "", deleted_at: new Date().toISOString() })
        .eq("id", message.id).select().single();
      if (error) throw error;
      if (message.attachment_path) {
        state.signedUrls.delete(message.attachment_path);
        sb.storage.from(BUCKET).remove([message.attachment_path]).catch(() => {});
      }
      const list = state.messagesByConv.get(message.conversation_id) || [];
      state.messagesByConv.set(message.conversation_id, mergeMessage(list, data));
      render();
      toast("Mensagem excluída.");
    } catch (error) {
      toast(friendlyError(error, "Não foi possível excluir a mensagem"));
    }
  }

  function safeFileName(name) {
    const clean = String(name || "arquivo").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
    return clean || "arquivo";
  }
  function newId() {
    try { return crypto.randomUUID(); } catch {
      return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    }
  }

  async function sendMessage(text, conversationId, file) {
    const sb = await client();
    let attachment = null;
    if (file) {
      const path = `chat/${conversationId}/${account().id}/${newId()}-${safeFileName(file.name)}`;
      const { error } = await sb.storage.from(BUCKET)
        .upload(path, file, { contentType: attachmentMime(file), upsert: false });
      if (error) throw error;
      attachment = { attachment_path: path, attachment_mime: attachmentMime(file),
        attachment_name: file.name };
    }
    const payload = {
      conversation_id: conversationId,
      sender_id: account().id,
      body: text,
      ...(attachment || {})
    };
    const { data, error } = await sb.from("messages").insert(payload).select().single();
    if (error) {
      if (attachment) {
        await sb.storage.from(BUCKET).remove([attachment.attachment_path]).catch(() => {});
      }
      throw error;
    }
    return data;
  }

  els.input.addEventListener("input", () => {
    if (state.editingId) state.editDrafts.set(state.editingId, els.input.value);
    else saveDraft();
  });

  els.form.addEventListener("submit", async event => {
    event.preventDefault();
    if (state.sending || state.mode === "direct-list") return;
    const rawText = els.input.value;
    const text = rawText.trim();
    if (state.editingId) {
      if (!text) { toast("A mensagem editada não pode ficar vazia."); return; }
      const editingId = state.editingId;
      const editingConv = state.editingConv;
      state.sending = true;
      try {
        const sb = await client();
        const { data, error } = await sb.from("messages")
          .update({ body: text, edited_at: new Date().toISOString() })
          .eq("id", editingId).select().single();
        if (error) throw error;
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
        toast(friendlyError(error, "Não foi possível editar a mensagem"));
      } finally { state.sending = false; }
      return;
    }
    const conversationId = state.conversationId;
    const file = pendingFile();
    if (!text && !file) return;
    state.sending = true;
    const submit = els.form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const saved = await sendMessage(text, conversationId, file);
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
      state.loadError = "";
      render({ scroll: "bottom" });
    } catch (error) {
      /* Nada de mensagem falsa: texto e anexo permanecem para reenviar. */
      toast(friendlyError(error, "Mensagem não enviada"));
      refreshStatus();
    } finally {
      state.sending = false;
      if (submit) submit.disabled = false;
    }
  });

  els.attach.addEventListener("click", () => els.file.click());
  els.file.addEventListener("change", () => {
    const file = els.file.files?.[0];
    els.file.value = "";
    if (!file) return;
    const problem = validateAttachment(file);
    if (problem) { toast(problem); return; }
    if (state.mode === "direct-list") return;
    state.filesByConv.set(state.conversationId, file);
    renderChip();
    els.input.focus();
    toast("Anexo pronto. Toque em enviar para mandar ao servidor.");
  });

  document.querySelectorAll("[data-chat-tab]").forEach(btn => {
    btn.disabled = false;
    btn.addEventListener("click", () =>
      btn.dataset.chatTab === "group" ? openGroup() : openDirectList());
  });
  els.newDirect?.addEventListener("click", openDirectList);
  els.search?.addEventListener("input", () => render());
  /* Abrir a página do chat recarrega o histórico e marca lida somente a
     conversa aberta — e somente se ela está visível em primeiro plano. */
  const onOpenChat = () => setTimeout(() => {
    if (account() && !account().demo && state.startedFor) {
      markReadIfViewing(state.conversationId);
      refreshCurrent();
    }
  }, 60);
  $("navChat")?.addEventListener("click", onOpenChat);
  $("chatFab")?.addEventListener("click", onOpenChat);
  document.querySelectorAll("[data-go='chat']").forEach(b =>
    b.addEventListener("click", onOpenChat));

  /* ---------- Realtime ---------- */
  function onRealtime(payload) {
    /* Reconectou: recarrega TODAS as conversas e contagens (o que chegou,
       foi editado ou apagado enquanto estava fora não fica velho). */
    if (payload?.eventType === "RECONNECTED") { refreshAll(); return; }
    const row = payload?.new?.id ? payload.new : payload?.old;
    const conversationId = row?.conversation_id ||
      [...state.messagesByConv.entries()]
        .find(([, list]) => list.some(m => m.id === row?.id))?.[0];
    if (!conversationId) return;
    const wasKnown = state.knownConvs.has(conversationId);
    registerConversation(conversationId,
      payload.new?.sender_id && payload.new.sender_id !== account()?.id
        ? payload.new.sender_id : null);
    if (!wasKnown) discoverConversations().catch(() => {});
    const list = state.messagesByConv.get(conversationId) || [];
    state.messagesByConv.set(conversationId, applyRealtimeEvent(list, payload));
    if (payload.eventType === "INSERT" && payload.new.sender_id !== account()?.id) {
      loadProfiles([payload.new.sender_id]).then(() => {
        if (conversationId === state.conversationId && state.mode !== "direct-list") render();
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
        scheduleRecount(conversationId);
      }
    } else if (payload.eventType === "UPDATE" || payload.eventType === "DELETE") {
      /* Apagar/editar pode mudar a contagem de não lidas. */
      if (viewingConversation(conversationId)) markRead(conversationId);
      else scheduleRecount(conversationId);
    } else if (payload.eventType === "INSERT" &&
        viewingConversation(conversationId)) {
      markRead(conversationId, payload.new);
    }
    if (conversationId === state.conversationId && state.mode !== "direct-list") render();
  }

  async function startRealtime() {
    if (state.unsubscribe || !window.SF_DATA?.subscribe) {
      if (!window.SF_DATA?.subscribe) state.realtimeOk = false;
      refreshStatus();
      return;
    }
    try {
      state.unsubscribe = await window.SF_DATA.subscribe("messages", onRealtime, undefined, {
        events: ["INSERT", "UPDATE", "DELETE"],
        onStatus: status => {
          if (status === "SUBSCRIBED") state.realtimeOk = true;
          if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status) &&
              state.startedFor) state.realtimeOk = false;
          refreshStatus();
        }
      });
      state.realtimeOk = true;
    } catch (error) {
      state.realtimeOk = false;
      console.warn("[chat] Realtime indisponível:", error?.message || error);
    }
    refreshStatus();
  }

  /* ---------- ciclo de vida da conta ---------- */
  function stop() {
    if (state.unsubscribe) { try { state.unsubscribe(); } catch { /* já fechado */ } }
    state.unsubscribe = null;
    state.startedFor = null;
    state.messagesByConv.clear();
    state.hasMoreByConv.clear();
    state.profiles.clear();
    state.contacts = [];
    state.contactsLoaded = false;
    state.unreadByConv.clear();
    /* last_read/rascunhos persistem no aparelho por conta (não apaga no
       logout); só a cópia em memória sai, para outra conta não herdar. */
    state.lastReadByConv.clear();
    state.draftsByConv.clear();
    state.editDrafts.clear();
    state.filesByConv.clear();
    state.convOther.clear();
    state.otherConv.clear();
    state.knownConvs = new Set([GROUP_ID]);
    state.loadSeqByConv.clear();
    state.recountTimers.forEach(t => clearTimeout(t));
    state.recountTimers.clear();
    state.loadError = "";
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
    loadPersisted(acc.id);
    state.mode = "group";
    state.conversationId = GROUP_ID;
    state.conversationTitle = "Grupo geral";
    state.otherUserId = null;
    restoreDraft();
    render();
    /* Badge correto já na entrada (sem abrir o chat): descobre as
       conversas e conta as não lidas no servidor a partir do last_read
       salvo. O histórico do grupo carrega sem marcar lida se o chat
       não estiver visível. */
    await discoverConversations().catch(() => {});
    await refreshUnreadCounts().catch(() => {});
    await refreshCurrent();
    loadContacts().then(() => { if (state.mode === "direct-list") render(); })
      .catch(() => { /* erro aparece ao abrir a aba Conversas */ });
    startRealtime();
  }

  window.addEventListener("sf:authenticated", () => start());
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
    if (state.startedFor) refreshAll();
  });
  /* Toggle de notificações do chat: badge reage na hora (flutuante,
     navegação, abas e lista). */
  $("notifyChat")?.addEventListener("change", () => {
    renderBadge();
    if (state.mode === "direct-list") renderDirectList();
  });
  if (account() && !account().demo) start(); else render();

  /* Compatibilidade com chamadas antigas de navegação. */
  window.renderChat = () => render();
  window.setChatMode = mode => (mode === "direct" ? openDirectList() : openGroup());
  window.SF_CHAT = Object.freeze({
    openGroup, openDirectList, openDirect, refresh: refreshCurrent,
    refreshAll, refreshBadge: renderBadge, _test: testApi
  });
})();

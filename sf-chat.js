/* Santa Força — chat real (Supabase).
 *
 * Grupo geral (conversa fixa, todas as contas autenticadas) + conversa
 * individual atleta <-> ADM (criada/validada no servidor pela RPC
 * sf_ensure_direct_conversation; ver MIGRACAO-CHAT-REAL.sql).
 *
 * Sem demonstração e sem localStorage: histórico, envio e anexos vivem no
 * Supabase (public.messages + bucket privado sf-chat-media). Se o envio
 * falhar, a mensagem NÃO aparece na tela e o texto/anexo ficam no campo
 * para tentar de novo. Mensagem nova chega por Realtime (SF_DATA.subscribe
 * em public.messages, filtrado pela RLS) com o app aberto; ao reabrir, o
 * histórico é recarregado do servidor.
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
  function sortMessages(list) {
    return [...list].sort((a, b) =>
      String(a.created_at || "").localeCompare(String(b.created_at || "")) ||
      String(a.id).localeCompare(String(b.id)));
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
    applyRealtimeEvent, attachmentMime, validateAttachment, isMissingBackend };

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
    editingId: null,
    pendingFile: null,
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

  async function fetchMessages(conversationId, beforeIso) {
    const sb = await client();
    let q = sb.from("messages")
      .select("id,conversation_id,sender_id,body,attachment_path,attachment_mime,attachment_name,created_at,edited_at,deleted_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(PAGE_SIZE);
    if (beforeIso) q = q.lt("created_at", beforeIso);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  async function loadConversation(conversationId, { older = false } = {}) {
    const current = state.messagesByConv.get(conversationId) || [];
    const before = older && current.length ? current[0].created_at : null;
    const rows = await fetchMessages(conversationId, before);
    state.hasMoreByConv.set(conversationId, rows.length === PAGE_SIZE);
    let merged = current;
    rows.forEach(r => { merged = mergeMessage(merged, r); });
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
  function renderBadge() {
    const total = totalUnread();
    const fabBadge = document.querySelector("#chatFab .chat-badge");
    if (fabBadge) { fabBadge.hidden = !total; fabBadge.textContent = total ? String(total) : ""; }
    const nav = $("navChat");
    if (nav) {
      let badge = nav.querySelector(".sf-chat-nav-badge");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "sf-chat-nav-badge";
        nav.append(badge);
      }
      badge.hidden = !total || (window.SF_NOTIFY_PREF && !window.SF_NOTIFY_PREF('notifyChat'));
      badge.textContent = total ? String(total) : "";
    }
  }
  function markRead(conversationId) {
    if (state.unreadByConv.delete(conversationId)) renderBadge();
  }
  function chatVisible() {
    if (els.window.hidden) return false;
    const page = $("page-chat");
    return !!(page?.classList.contains("active") || els.window.classList.contains("open"));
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

  function renderMessages({ keepScroll = false } = {}) {
    const box = els.messages;
    const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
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
          renderMessages({ keepScroll: true });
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

    if (!keepScroll && (wasNearBottom || !q)) box.scrollTop = box.scrollHeight;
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
      btn.onclick = () => openDirect(contact.user_id);
      list.append(btn);
    });
  }

  function render() {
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
    renderMessages();
    refreshStatus();
  }

  /* ---------- navegação entre conversas ---------- */
  async function refreshCurrent() {
    if (state.mode === "direct-list") {
      state.loading = true; render();
      try {
        await loadContacts();
        state.loadError = "";
      } catch (error) {
        state.loadError = friendlyError(error, "Não foi possível carregar os contatos");
      } finally { state.loading = false; render(); }
      return;
    }
    state.loading = true; render();
    try {
      if (state.mode === "group") await rpc("sf_ensure_group_conversation");
      await loadConversation(state.conversationId);
      state.loadError = "";
      markRead(state.conversationId);
    } catch (error) {
      state.loadError = friendlyError(error, "Não foi possível carregar as mensagens");
    } finally { state.loading = false; render(); }
  }

  function openGroup() {
    state.mode = "group";
    state.conversationId = GROUP_ID;
    state.conversationTitle = "Grupo geral";
    state.otherUserId = null;
    cancelEdit();
    render();
    refreshCurrent();
  }
  function openDirectList() {
    state.mode = "direct-list";
    cancelEdit();
    render();
    refreshCurrent();
  }
  async function openDirect(otherUserId) {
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
      state.loadError = "";
      cancelEdit();
      render();
      await refreshCurrent();
    } catch (error) {
      state.loadError = friendlyError(error, "Não foi possível abrir a conversa individual");
      toast(state.loadError);
      render();
    } finally { state.loading = false; render(); }
  }

  /* ---------- enviar / editar / excluir ---------- */
  function renderChip() {
    chip.innerHTML = "";
    chip.hidden = !state.pendingFile;
    if (!state.pendingFile) return;
    const span = document.createElement("span");
    span.textContent = `📎 ${state.pendingFile.name}`;
    const remove = document.createElement("button");
    remove.type = "button"; remove.textContent = "Remover";
    remove.onclick = () => { state.pendingFile = null; renderChip(); };
    chip.append(span, remove);
  }
  function cancelEdit() {
    state.editingId = null;
    const submit = els.form.querySelector('button[type="submit"]');
    if (submit) submit.textContent = "➤";
  }
  function beginEdit(message) {
    state.editingId = message.id;
    state.pendingFile = null; renderChip();
    els.input.value = message.body || "";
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

  async function sendMessage(text) {
    const sb = await client();
    const conversationId = state.conversationId;
    let attachment = null;
    if (state.pendingFile) {
      const file = state.pendingFile;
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

  els.form.addEventListener("submit", async event => {
    event.preventDefault();
    if (state.sending || state.mode === "direct-list") return;
    const text = els.input.value.trim();
    if (state.editingId) {
      if (!text) { toast("A mensagem editada não pode ficar vazia."); return; }
      state.sending = true;
      try {
        const sb = await client();
        const { data, error } = await sb.from("messages")
          .update({ body: text, edited_at: new Date().toISOString() })
          .eq("id", state.editingId).select().single();
        if (error) throw error;
        const list = state.messagesByConv.get(data.conversation_id) || [];
        state.messagesByConv.set(data.conversation_id, mergeMessage(list, data));
        els.input.value = "";
        cancelEdit();
        render();
        toast("Mensagem editada.");
      } catch (error) {
        toast(friendlyError(error, "Não foi possível editar a mensagem"));
      } finally { state.sending = false; }
      return;
    }
    if (!text && !state.pendingFile) return;
    state.sending = true;
    const submit = els.form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const saved = await sendMessage(text);
      const list = state.messagesByConv.get(saved.conversation_id) || [];
      state.messagesByConv.set(saved.conversation_id, mergeMessage(list, saved));
      els.input.value = "";
      state.pendingFile = null; renderChip();
      state.loadError = "";
      render();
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
    state.pendingFile = file;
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
  /* Abrir a página do chat recarrega o histórico e limpa o badge da
     conversa aberta. */
  const onOpenChat = () => setTimeout(() => {
    if (account() && !account().demo) {
      markRead(state.conversationId);
      refreshCurrent();
    }
  }, 60);
  $("navChat")?.addEventListener("click", onOpenChat);
  $("chatFab")?.addEventListener("click", onOpenChat);
  document.querySelectorAll("[data-go='chat']").forEach(b =>
    b.addEventListener("click", onOpenChat));

  /* ---------- Realtime ---------- */
  function onRealtime(payload) {
    if (payload?.eventType === "RECONNECTED") { refreshCurrent(); return; }
    const row = payload?.new?.id ? payload.new : payload?.old;
    const conversationId = row?.conversation_id ||
      [...state.messagesByConv.entries()]
        .find(([, list]) => list.some(m => m.id === row?.id))?.[0];
    if (!conversationId) return;
    const list = state.messagesByConv.get(conversationId) || [];
    state.messagesByConv.set(conversationId, applyRealtimeEvent(list, payload));
    if (payload.eventType === "INSERT" && payload.new.sender_id !== account()?.id) {
      loadProfiles([payload.new.sender_id]).then(() => {
        if (conversationId === state.conversationId && state.mode !== "direct-list") render();
      });
      const isOpen = conversationId === state.conversationId &&
        state.mode !== "direct-list" && chatVisible();
      if (!isOpen) {
        state.unreadByConv.set(conversationId,
          (state.unreadByConv.get(conversationId) || 0) + 1);
        renderBadge();
      }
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
    state.pendingFile = null;
    state.loadError = "";
    state.realtimeOk = null;
    cancelEdit(); renderChip(); renderBadge();
  }
  async function start() {
    const acc = account();
    if (!acc || acc.demo) return;
    if (state.startedFor === acc.id) return;
    stop();
    state.startedFor = acc.id;
    state.mode = "group";
    state.conversationId = GROUP_ID;
    state.conversationTitle = "Grupo geral";
    render();
    await refreshCurrent();
    loadContacts().then(() => { if (state.mode === "direct-list") render(); })
      .catch(() => { /* erro aparece ao abrir a aba Conversas */ });
    startRealtime();
  }

  window.addEventListener("sf:authenticated", () => start());
  window.addEventListener("sf:signed-out", () => { stop(); render(); });
  if (account() && !account().demo) start(); else render();

  /* Compatibilidade com chamadas antigas de navegação. */
  window.renderChat = () => render();
  window.setChatMode = mode => (mode === "direct" ? openDirectList() : openGroup());
  window.SF_CHAT = Object.freeze({
    openGroup, openDirectList, openDirect, refresh: refreshCurrent, _test: testApi
  });
})();

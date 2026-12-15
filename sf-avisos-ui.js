/* Santa Força — camada de avisos (UI): badges do sininho + toast de novidades.
 *
 * Responsabilidade única: reagir aos eventos da camada de dados
 * (sf-cloud-app.js), sem buscar nada na rede e sem gravar dados do projeto.
 * O único estado próprio é "o que este atleta já viu" (localStorage, por conta),
 * para o badge contar não lidos e o toast não repetir a cada recarga.
 *
 * Contrato esperado do sf-cloud-app.js (ver relatório do agente DESIGN 5/5):
 *   window.dispatchEvent(new CustomEvent("sf:notices-updated",   { detail }))
 *   window.dispatchEvent(new CustomEvent("sf:trainings-updated", { detail }))
 * disparados DEPOIS de atualizar window.SF_CLOUD_NOTICES / SF_CLOUD_TRAININGS
 * (ou SF_APP_DATA.notices / .trainings) e de chamar sfEnhancements.setCloudData.
 * detail mínimo: { count }. detail completo (opcional, preferido):
 *   { count, notices|trainings: [...], added: [...], updated: [...],
 *     source: "realtime" | "initial" | "mutation", eventType: "INSERT"|... }
 * Sem detail.added, esta camada descobre os novos comparando os ids com os
 * já conhecidos neste aparelho. A carga inicial pode vir só via
 * "sf:cloud-loaded" (detail { role }), que também é escutado aqui.
 * Quem mostra toast de aviso/treino novo é ESTA camada: o sf-cloud-app.js
 * não deve chamar toast() para isso, senão o atleta vê o aviso duplicado.
 */
(() => {
  "use strict";
  if (window.sfAvisosUI) return; // script ligado duas vezes não duplica listeners

  const MAX_IDS = 2000; // teto alto: id visto não pode cair e ressuscitar aviso
  const TOAST_MS = 8000;
  const MAX_TOASTS = 3;

  /* ---------- utilidades ---------- */
  const asArray = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : null);
  const text = (v) => String(v ?? "").trim();
  const role = () => text(window.SF_AUTH_USER?.role).toLowerCase();
  const isStudent = () => role() === "student";

  function identity() {
    const u = window.SF_AUTH_USER || {};
    return text(u.id || u.email || u.athleteId) || "anon";
  }

  /* ---------- estado "já vi" por conta ---------- */
  let storeKey = "";
  let store = null;
  const emptyStore = () => ({
    initNotices: false, initTrainings: false,
    knownNotices: [], seenNotices: [], knownNoticePrints: {}, // id -> impressão (p/ detectar edição)
    knownTrainings: {}, seenTrainings: [] // knownTrainings: id -> impressão (p/ detectar remarcação)
  });

  function loadStore() {
    storeKey = "sf-avisos-ui:v1:" + identity();
    if (window.SF_AUTH_USER?.demo) { store = emptyStore(); return store; }
    try {
      const raw = JSON.parse(localStorage.getItem(storeKey));
      store = raw && typeof raw === "object" ? { ...emptyStore(), ...raw } : emptyStore();
    } catch { store = emptyStore(); }
    if (!Array.isArray(store.knownNotices)) store.knownNotices = [];
    if (!Array.isArray(store.seenNotices)) store.seenNotices = [];
    if (!Array.isArray(store.seenTrainings)) store.seenTrainings = [];
    if (!store.knownTrainings || typeof store.knownTrainings !== "object" || Array.isArray(store.knownTrainings)) {
      store.knownTrainings = {};
    }
    if (!store.knownNoticePrints || typeof store.knownNoticePrints !== "object" || Array.isArray(store.knownNoticePrints)) {
      store.knownNoticePrints = {};
    }
    return store;
  }
  function saveStore() {
    if (window.SF_AUTH_USER?.demo) return; // demonstração não grava visto neste aparelho
    try { localStorage.setItem(storeKey, JSON.stringify(store)); } catch { /* badge segue em memória */ }
  }
  loadStore();

  /* ---------- normalização (aceita item mapeado ou linha crua do Supabase) ---------- */
  const noticeKey = (n) =>
    text(n.id) || ["n", text(n.title), text(n.publishedAt || n.published_at || n.date)].join("|");
  const trainingKey = (t) =>
    text(t.id) || ["t", text(t.name || t.title), text(t.date || t.training_date), text(t.time || t.training_time)].join("|");
  const trainingPrint = (t) => [
    text(t.name || t.title), text(t.date || t.training_date),
    text(t.time || t.training_time).slice(0, 5), text(t.place)
  ].join("|");

  function normalizeNotices(list) {
    const seen = new Set(), out = [];
    for (const n of list || []) {
      const key = noticeKey(n);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key, id: n.id ?? null,
        title: text(n.title) || "Comunicado",
        body: text(n.body),
        when: text(n.publishedAt || n.published_at || n.date),
        // Edição muda título/corpo (não há updated_at em notices): a
        // impressão é o que faz o comunicado editado voltar a não lido.
        print: [text(n.title), text(n.body), text(n.updatedAt || n.updated_at)].join("|")
      });
    }
    // Mais novo primeiro, venha a lista em qualquer ordem.
    return out.sort((a, b) => b.when.localeCompare(a.when));
  }

  function normalizeTrainings(list) {
    const seen = new Set(), out = [];
    for (const t of list || []) {
      if (t.archivedAt || t.archived_at) continue;
      const key = trainingKey(t);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key, id: t.id ?? null,
        name: text(t.name || t.title) || "Treinamento",
        date: text(t.date || t.training_date),
        time: text(t.time || t.training_time).slice(0, 5),
        place: text(t.place),
        print: trainingPrint(t)
      });
    }
    return out.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.time.localeCompare(b.time));
  }

  // "Hoje" do toast/sininho é o dia em America/Fortaleza (fuso do
  // projeto), não o do aparelho: viagem/fuso errado não muda o dia
  // do treino nem a data mostrada no aviso.
  const SF_TZ = "America/Fortaleza";
  let sfTzFmt = null;
  const fortalezaParts = (ms) => {
    const d = new Date(ms);
    try {
      sfTzFmt = sfTzFmt || new Intl.DateTimeFormat("en-US", {
        timeZone: SF_TZ, year: "numeric", month: "2-digit", day: "2-digit"
      });
      const out = {};
      for (const part of sfTzFmt.formatToParts(d)) {
        if (part.type !== "literal") out[part.type] = Number(part.value);
      }
      if ([out.year, out.month, out.day].every(Number.isFinite)) return out;
    } catch { /* WebView sem o fuso: relógio do aparelho */ }
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  };
  const dateKeyPlus = (days) => {
    const p = fortalezaParts(window.SF_SERVER_NOW_MS?.() ?? Date.now());
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
    return [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, "0"),
      String(d.getUTCDate()).padStart(2, "0")].join("-");
  };
  const todayKey = () => dateKeyPlus(0);
  const isUpcoming = (t) => !t.date || t.date >= todayKey();
  // Janela do sininho (mesma da central em enhancements.js): hoje até
  // +30 dias. Treino mais longe entra no contador quando se aproximar;
  // o toast de treino novo continua avisando na publicação.
  const BELL_EVENT_WINDOW_DAYS = 30;
  const isInBellWindow = (t) =>
    !!t.date && t.date >= todayKey() && t.date <= dateKeyPlus(BELL_EVENT_WINDOW_DAYS);

  function formatTrainingWhen(t) {
    let date = "data a definir";
    if (/^\d{4}-\d{2}-\d{2}/.test(t.date)) {
      const d = new Date(t.date.slice(0, 10) + "T12:00:00Z");
      if (!Number.isNaN(d.getTime())) {
        date = d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short", timeZone: SF_TZ });
      }
    } else if (t.date) date = t.date;
    return [date, t.time || null, t.place || null].filter(Boolean).join(" · ");
  }

  /* ---------- listas correntes + não lidos ---------- */
  let currentNotices = [];
  let currentTrainings = [];
  let hasNotices = false;   // já recebemos uma lista autoritativa nesta sessão?
  let hasTrainings = false;

  // Lidas gravadas na conta (notice_reads, via enhancements.js) semeiam o
  // "visto" local: trocar de aparelho não ressuscita não lidos.
  function seedSeenFromAccount(ids) {
    if (!window.SF_AUTH_USER) return; // leitura de conta anterior não semeia atrás do login
    const list = Array.isArray(ids) ? ids : (window.SF_NOTICE_READ_IDS ? window.SF_NOTICE_READ_IDS() : []);
    if (!list.length) return;
    const before = store.seenNotices.length;
    store.seenNotices = [...new Set([...store.seenNotices, ...list.map(String)])].slice(-MAX_IDS);
    if (store.seenNotices.length !== before) { saveStore(); updateBadges(); }
  }
  const noticesPending = () =>
    // Conta real, aparelho sem base e lidas da conta ainda não chegaram:
    // não contar tudo como não lido (1º login não nasce com sininho cheio).
    !!(window.SF_AUTH_USER && !window.SF_AUTH_USER.demo) &&
    !store.initNotices && window.SF_NOTICE_READS_READY === false &&
    !(window.SF_NOTICES_UNREAD && window.SF_NOTICE_READS_READY);
  const unreadNotices = () => {
    if (noticesPending()) return [];
    const seen = new Set(store.seenNotices);
    return currentNotices.filter((n) => !seen.has(n.key));
  };
  const unreadTrainings = () => {
    const seen = new Set(store.seenTrainings);
    return currentTrainings.filter((t) => isInBellWindow(t) && !seen.has(t.key));
  };
  // Sininho recebe tudo: comunicados + lembretes + treinos/jogos. Com a
  // central presente ela conta comunicados (baseline + notice_reads);
  // sem ela, vale o "visto" local deste aparelho.
  // Sem conta, contador zero atrás da tela de login — lista antiga em
  // memória ou republicada deslogado nunca volta a contar.
  const unreadCount = () => !window.SF_AUTH_USER ? 0 : (window.SF_NOTICES_UNREAD ? window.SF_NOTICES_UNREAD() : unreadNotices().length) + (window.SF_REMINDERS_UNREAD ? window.SF_REMINDERS_UNREAD() : 0) + (window.SF_EVENTS_UNREAD ? window.SF_EVENTS_UNREAD() : unreadTrainings().length);

  /* ---------- badges do sininho (e dos itens de navegação já criados) ---------- */
  const BADGE_SELECTOR = [
    "#topNotificationCount", "#dashboardNotificationCount",
    ".top-notification-button i", ".notification-bell i",
    "[data-badge-for='notices']", "[data-badge-for='notifications']", ".sf-nav-badge"
  ].join(",");
  const BELL_SELECTOR = "#topNotifications, .top-notification-button, .notification-bell";

  function ensureBellBadges() {
    document.querySelectorAll(BELL_SELECTOR).forEach((bell) => {
      if (!bell.querySelector("i, .sf-avisos-badge")) {
        const badge = document.createElement("i");
        badge.className = "sf-avisos-badge";
        badge.hidden = true;
        bell.append(badge);
      }
    });
  }

  function updateBadges(pulse = false) {
    if (!document.body) return;
    ensureBellBadges();
    const count = unreadCount();
    const label = count > 99 ? "99+" : String(count);
    document.querySelectorAll(BADGE_SELECTOR).forEach((badge) => {
      if (badge.textContent !== label) badge.textContent = label;
      badge.hidden = count === 0;
    });
    document.querySelectorAll(BELL_SELECTOR).forEach((bell) => {
      bell.setAttribute("aria-label",
        count ? `Abrir notificações, ${count} não lida${count > 1 ? "s" : ""}` : "Abrir notificações");
      if (pulse && count > 0) {
        bell.classList.remove("sf-avisos-pulse");
        void bell.offsetWidth; // reinicia a animação
        bell.classList.add("sf-avisos-pulse");
        setTimeout(() => bell.classList.remove("sf-avisos-pulse"), 1000);
      }
    });
  }

  // enhancements.updateBadges()/ui-v2 contam o total e podem rodar depois de
  // nós (ex.: ao abrir a página). Reafirma o não-lidos logo em seguida.
  function reassertBadges() {
    updateBadges();
    requestAnimationFrame(() => updateBadges());
    setTimeout(() => updateBadges(), 120);
    setTimeout(() => updateBadges(), 400);
  }

  /* ---------- re-render das listas via sfEnhancements ---------- */
  const pendingRenders = new Set();
  let renderTimer = null;
  let renderRetries = 0;

  function flushRenders() {
    renderTimer = null;
    const enh = window.sfEnhancements;
    if (!enh && renderRetries < 20) { // script ligado antes do enhancements.js
      renderRetries += 1;
      renderTimer = setTimeout(flushRenders, 250);
      return;
    }
    renderRetries = 0;
    const kinds = [...pendingRenders];
    pendingRenders.clear();
    const call = (fn) => { try { fn?.(); } catch (err) { console.warn("Santa Força: falha ao redesenhar lista", err); } };
    if (kinds.includes("notices")) { call(enh?.renderNotices); call(enh?.renderNotifications); }
    if (kinds.includes("trainings")) call(enh?.renderCalendar);
    call(window.sfUIv2?.refresh); // dashboard: recentes / próximo treino
    reassertBadges();             // badge por último: ui-v2 conta o total
  }

  function scheduleRender(kind) {
    pendingRenders.add(kind);
    if (!renderTimer) renderTimer = setTimeout(flushRenders, 60);
  }

  /* ---------- toast no design do app (preto/vermelho/branco) ---------- */
  const ICONS = {
    notices: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>',
    trainings: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>'
  };

  function ensureStyle() {
    if (document.getElementById("sf-avisos-ui-style")) return;
    const style = document.createElement("style");
    style.id = "sf-avisos-ui-style";
    style.textContent = `
      #sfAvisosToasts{position:fixed;right:16px;bottom:calc(96px + env(safe-area-inset-bottom));
        z-index:1200;display:grid;gap:10px;width:min(380px,calc(100vw - 24px));pointer-events:none}
      .sf-avisos-toast{pointer-events:auto;display:flex;gap:12px;align-items:flex-start;
        background:linear-gradient(145deg,var(--sf-panel-2,#1a1a1a),var(--sf-panel,#111111));
        border:1px solid rgba(255,107,107,.52);border-radius:16px;padding:14px 14px 12px;
        color:var(--sf-text,#ffffff);font-family:'DM Sans',sans-serif;
        box-shadow:0 18px 44px rgba(0,0,0,.55),0 0 0 1px rgba(218,3,10,.10),0 0 26px rgba(218,3,10,.16);
        animation:sfAvisosIn .28s cubic-bezier(.2,.9,.3,1.2)}
      .sf-avisos-toast.leaving{opacity:0;transform:translateY(8px);transition:.22s ease}
      @keyframes sfAvisosIn{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:none}}
      .sf-avisos-icon{flex:0 0 38px;width:38px;height:38px;border-radius:12px;display:grid;place-items:center;
        background:linear-gradient(145deg,#222222,#111111);border:1px solid rgba(255,107,107,.45);
        color:var(--sf-orange-bright,#ff6b6b)}
      .sf-avisos-icon svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;
        stroke-linecap:round;stroke-linejoin:round}
      .sf-avisos-copy{flex:1;min-width:0}
      .sf-avisos-eyebrow{margin:0 0 3px;font-size:11px;font-weight:800;letter-spacing:1.8px;
        color:var(--sf-orange-bright,#ff6b6b)}
      .sf-avisos-title{margin:0;font:600 calc(18px * var(--user-font-scale,1))/1.2 Oswald,sans-serif;letter-spacing:.2px;overflow-wrap:anywhere}
      .sf-avisos-body{margin:4px 0 0;font-size:calc(13.5px * var(--user-font-scale,1));line-height:1.45;color:var(--sf-muted,#c9c9c9);
        overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      .sf-avisos-actions{display:flex;gap:8px;margin-top:10px}
      .sf-avisos-open{border:1px solid rgba(255,107,107,.55);background:linear-gradient(145deg,#b8020a,#8f0207);
        color:#fff;border-radius:10px;min-height:44px;padding:10px 16px;font:700 14px 'DM Sans',sans-serif;cursor:pointer}
      .sf-avisos-open:focus-visible,.sf-avisos-close:focus-visible{outline:2px solid #ff6b6b;outline-offset:2px}
      .sf-avisos-close{flex:0 0 40px;width:40px;height:40px;border-radius:9px;cursor:pointer;
        background:transparent;border:1px solid rgba(255,107,107,.3);color:var(--sf-muted,#c9c9c9);font-size:15px;line-height:1}
      .sf-avisos-badge{position:absolute;right:-5px;top:-5px;background:#da030a;color:#fff;font-style:normal;
        border-radius:50%;font-size:11px;min-width:17px;height:17px;display:grid;place-items:center;border:1px solid #000000}
      .sf-avisos-pulse i,.sf-avisos-pulse .sf-avisos-badge{animation:sfAvisosPulse .45s ease 2}
      @keyframes sfAvisosPulse{50%{transform:scale(1.45)}}
      @media (max-width:600px){#sfAvisosToasts{left:12px;right:12px;width:auto;
        bottom:calc(88px + env(safe-area-inset-bottom))}}
      @media (prefers-reduced-motion:reduce){.sf-avisos-toast{animation:none}
        .sf-avisos-pulse i{animation:none}}`;
    (document.head || document.documentElement).append(style);
  }

  function toastBox() {
    if (!document.body) return null;
    ensureStyle();
    let box = document.getElementById("sfAvisosToasts");
    if (!box) {
      box = document.createElement("div");
      box.id = "sfAvisosToasts";
      box.setAttribute("aria-live", "polite");
    }
    // Com diálogo aberto, o aviso entra nele (camada superior), senão
    // ficaria atrás do diálogo e o atleta não veria.
    const host = document.querySelector("dialog[open]") || document.body;
    if (box.parentElement !== host) host.append(box);
    return box;
  }

  function dismissToast(el) {
    if (!el || el.classList.contains("leaving")) return;
    clearTimeout(el._sfTimer);
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 240);
  }

  function showToast({ kind, eyebrow, title, body, page }) {
    // Configurações > Notificações manda de verdade no aviso na tela.
    const prefId={notices:"notifyAdmin",trainings:"notifyTraining",games:"notifyGames",reminders:"notifyReminders"}[kind]||"notifyAdmin";
    if (window.SF_NOTIFY_PREF && !window.SF_NOTIFY_PREF(prefId)) return;
    const box = toastBox();
    if (!box) return;
    while (box.children.length >= MAX_TOASTS) dismissToast(box.firstElementChild);

    const el = document.createElement("article");
    el.className = "sf-avisos-toast";
    el.dataset.kind = kind;

    const icon = document.createElement("span");
    icon.className = "sf-avisos-icon";
    icon.innerHTML = ICONS[kind] || ICONS.notices; // SVG fixo, sem dado do usuário

    const copy = document.createElement("div");
    copy.className = "sf-avisos-copy";
    const eyebrowEl = document.createElement("p");
    eyebrowEl.className = "sf-avisos-eyebrow";
    eyebrowEl.textContent = eyebrow;
    const titleEl = document.createElement("h3");
    titleEl.className = "sf-avisos-title";
    titleEl.textContent = title;
    copy.append(eyebrowEl, titleEl);
    if (body) {
      const bodyEl = document.createElement("p");
      bodyEl.className = "sf-avisos-body";
      bodyEl.textContent = body;
      copy.append(bodyEl);
    }
    const actions = document.createElement("div");
    actions.className = "sf-avisos-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "sf-avisos-open";
    open.textContent = kind === "trainings" ? "Ver no calendário" : "Ver aviso";
    open.addEventListener("click", () => {
      markRead(kind);
      navigate(page);
      scheduleRender(kind);
      dismissToast(el);
    });
    actions.append(open);
    copy.append(actions);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "sf-avisos-close";
    close.setAttribute("aria-label", "Fechar aviso");
    close.textContent = "×";
    close.addEventListener("click", () => dismissToast(el));

    el.append(icon, copy, close);
    box.append(el);

    const arm = () => { clearTimeout(el._sfTimer); el._sfTimer = setTimeout(() => dismissToast(el), TOAST_MS); };
    el.addEventListener("pointerenter", () => clearTimeout(el._sfTimer));
    el.addEventListener("pointerleave", arm);
    el.addEventListener("focusin", () => clearTimeout(el._sfTimer));
    el.addEventListener("focusout", arm);
    arm();
  }

  function navigate(page) {
    if (typeof window.showPage === "function") { window.showPage(page); return; }
    document.querySelector(`[data-page="${page}"], [data-go="${page}"]`)?.click();
  }

  const activePage = () => document.querySelector(".page.active")?.id.replace(/^page-/, "") || "";

  /* ---------- marcar como lido ---------- */
  function markRead(kind) {
    if (!window.SF_AUTH_USER) return; // clique atrás do login não grava "visto" de ninguém
    if (storeKey !== "sf-avisos-ui:v1:" + identity()) {
      // Trocou de conta e a lista em memória ainda é da anterior:
      // recarrega o visto da conta nova e NÃO marca os ids antigos nela.
      loadStore(); currentNotices = []; currentTrainings = [];
      hasNotices = hasTrainings = false; updateBadges(); return;
    }
    const ownerUid = String(window.SF_AUTH_USER.id || "");
    if (kind === "notices" || kind === "all") {
      store.seenNotices = [...new Set([...store.seenNotices, ...currentNotices.map((n) => n.key)])].slice(-MAX_IDS);
    }
    if (kind === "trainings" || kind === "all") {
      store.seenTrainings = [...new Set([...store.seenTrainings, ...currentTrainings.map((t) => t.key)])].slice(-MAX_IDS);
    }
    saveStore();
    reassertBadges();
    const ids = [];
    if (kind === "notices" || kind === "all") ids.push(...currentNotices.map((n) => String(n.key)));
    if (kind === "trainings" || kind === "all") ids.push(...currentTrainings.map((t) => "training:" + t.key));
    if (ids.length) window.dispatchEvent(new CustomEvent("sf:avisos-read", { detail: { kind, ids, ownerUid } }));
  }

  /* ---------- sincronização: descobre novos, badge, toast, re-render ---------- */
  function pickList(detail, kind) {
    const fromDetail = asArray(detail?.[kind]) || asArray(detail?.items);
    if (fromDetail) return fromDetail;
    if (kind === "notices") return asArray(window.SF_CLOUD_NOTICES) || asArray(window.SF_APP_DATA?.notices);
    return asArray(window.SF_CLOUD_TRAININGS) || asArray(window.SF_APP_DATA?.trainings);
  }

  function detailItems(detail, kind) {
    const added = asArray(detail?.added) || asArray(detail?.newItems) ||
      asArray(kind === "notices" ? detail?.newNotices : detail?.newTrainings);
    const single = detail?.[kind === "notices" ? "notice" : "training"];
    const list = added || (single && typeof single === "object" ? [single] : []);
    return kind === "notices" ? normalizeNotices(list) : normalizeTrainings(list);
  }

  function sync(kind, detail = {}, { authoritative = true } = {}) {
    if (!window.SF_AUTH_USER) {
      // Evento atrasado/republicação deslogado não repovoa o sininho.
      currentNotices = []; currentTrainings = [];
      hasNotices = hasTrainings = false;
      updateBadges();
      return;
    }
    if (storeKey !== "sf-avisos-ui:v1:" + identity()) { // trocou de conta
      loadStore();
      currentNotices = []; currentTrainings = [];
      hasNotices = hasTrainings = false;
    }
    // Conta real só sincroniza módulo CONFIRMADO pela nuvem: lista de
    // carga em andamento/que falhou (abriu offline) não vira base
    // vazia — senão a recarga de recuperação trata tudo que já existia
    // como novidade e dispara toast falso em rajada.
    const moduleStatus = window.SF_MODULE_STATUS?.[kind]?.status;
    if (!window.SF_AUTH_USER.demo && moduleStatus && moduleStatus !== "ready") {
      scheduleRender(kind);
      updateBadges();
      return;
    }
    const raw = pickList(detail, kind);
    if (!raw) { scheduleRender(kind); updateBadges(); return; }
    if (!authoritative && !raw.length && !window.SF_CLOUD_READY) return; // ainda carregando: não vira "base vazia"

    const announced = detailItems(detail, kind);
    const items = kind === "notices" ? normalizeNotices(raw) : normalizeTrainings(raw);
    // detail.added pode chegar antes de a lista global incluir o item.
    for (const item of announced) if (!items.some((x) => x.key === item.key)) items.unshift(item);

    const firstSync = kind === "notices" ? !store.initNotices : !store.initTrainings;
    let fresh = [];
    let changed = [];

    if (kind === "notices") {
      const known = new Set(store.knownNotices);
      const prints = store.knownNoticePrints;
      fresh = firstSync ? [] : items.filter((n) => !known.has(n.key));
      // Comunicado editado (impressão mudou) volta a não lido e avisa.
      changed = firstSync ? [] : items.filter((n) => known.has(n.key) && prints[n.key] && prints[n.key] !== n.print);
      currentNotices = items;
      hasNotices = true;
      store.initNotices = true;
      store.knownNotices = items.map((n) => n.key).slice(0, MAX_IDS);
      store.knownNoticePrints = Object.fromEntries(items.slice(0, MAX_IDS).map((n) => [n.key, n.print]));
      const changedKeys = new Set(changed.map((n) => n.key));
      store.seenNotices = store.seenNotices.filter((k) => !changedKeys.has(k) && (known.has(k) || items.some((n) => n.key === k)));
      if (firstSync) {
        // 1ª base neste aparelho: semeia só com as lidas confirmadas
        // da conta (notice_reads). Nunca marca tudo como visto sem
        // certeza — nem sem a central (enhancements): conta antiga em
        // aparelho novo pode ter não lido de verdade. Quem decide o
        // baseline (comunicado anterior à criação da conta) é a
        // central; aqui, na dúvida, o não lido fica.
        seedSeenFromAccount();
      }
    } else {
      const known = store.knownTrainings;
      fresh = firstSync ? [] : items.filter((t) => !(t.key in known));
      changed = firstSync ? [] : items.filter((t) => t.key in known && known[t.key] !== t.print);
      currentTrainings = items;
      hasTrainings = true;
      store.initTrainings = true;
      store.knownTrainings = Object.fromEntries(items.slice(0, MAX_IDS).map((t) => [t.key, t.print]));
      const keys = new Set(items.map((t) => t.key));
      const changedKeys = new Set(changed.map((t) => t.key));
      // Treino remarcado volta a não lido (badge), não só toast.
      store.seenTrainings = store.seenTrainings.filter((k) => keys.has(k) && !changedKeys.has(k));
      // Sem baseline de treinos: treino de hoje/futuro é aviso vigente e
      // conta no sininho no 1º login até a pessoa abrir o calendário.
    }
    saveStore();

    // Atleta já está olhando a lista: conta como lido, sem toast.
    const watching = kind === "notices"
      ? ["notices", "notifications"].includes(activePage())
      : activePage() === "calendar";
    if (watching && (fresh.length || changed.length)) markRead(kind);

    scheduleRender(kind);
    updateBadges(fresh.length > 0 || changed.length > 0);

    if (!isStudent() || watching || document.hidden) return; // toast é para o atleta
    const upcomingFresh = kind === "trainings" ? fresh.filter(isUpcoming) : fresh;
    if (upcomingFresh.length === 1) {
      const item = upcomingFresh[0];
      showToast(kind === "notices"
        ? { kind, eyebrow: "NOVO COMUNICADO", title: item.title, body: item.body, page: "notifications" }
        : { kind, eyebrow: "NOVO TREINO", title: item.name, body: formatTrainingWhen(item), page: "calendar" });
    } else if (upcomingFresh.length > 1) {
      const first = upcomingFresh[0];
      showToast(kind === "notices"
        ? { kind, eyebrow: "NOVOS COMUNICADOS", title: `${upcomingFresh.length} avisos novos`,
            body: `Mais recente: ${first.title}`, page: "notifications" }
        : { kind, eyebrow: "NOVOS TREINOS", title: `${upcomingFresh.length} treinos no calendário`,
            body: `Próximo: ${first.name} · ${formatTrainingWhen(first)}`, page: "calendar" });
    } else if (kind === "notices" && changed.length) {
      const item = changed[0];
      showToast({ kind, eyebrow: "COMUNICADO ATUALIZADO", title: item.title,
        body: item.body, page: "notifications" });
    } else if (kind === "trainings" && changed.filter(isUpcoming).length) {
      const item = changed.filter(isUpcoming)[0];
      showToast({ kind, eyebrow: "TREINO ATUALIZADO", title: item.name,
        body: formatTrainingWhen(item), page: "calendar" });
    }
  }

  /* ---------- eventos ---------- */
  const onNotices = (e) => sync("notices", e?.detail || {});
  const onTrainings = (e) => sync("trainings", e?.detail || {});
  window.addEventListener("sf:notices-updated", onNotices);
  window.addEventListener("sf:notice-reads-loaded", (e) => { seedSeenFromAccount(e?.detail?.ids); reassertBadges(); });
  window.addEventListener("sf:notifications-changed", () => reassertBadges());
  window.addEventListener("sf:games-updated", () => reassertBadges());
  window.addEventListener("sf:reminders-updated", () => reassertBadges());
  window.addEventListener("sf:trainings-updated", onTrainings);
  window.addEventListener("sf:training-updated", onTrainings); // alias defensivo
  window.addEventListener("sf:cloud-loaded", (e) => {
    sync("notices", e?.detail || {});
    sync("trainings", e?.detail || {});
  });
  window.addEventListener("sf:module-status", (e) => {
    const { module, status } = e?.detail || {};
    if (status !== "ready") return; // não apagar o estado de erro/carregando da lista
    if (module === "notices") scheduleRender("notices");
    if (module === "trainings") scheduleRender("trainings");
  });
  window.addEventListener("sf:signed-out", () => {
    currentNotices = []; currentTrainings = [];
    hasNotices = hasTrainings = false;
    pendingRenders.clear();
    window.SF_REMINDERS = [];
    document.querySelectorAll("#sfAvisosToasts .sf-avisos-toast").forEach(dismissToast);
    loadStore();
    updateBadges(); // zero: unreadCount não conta sem conta
  });

  // Abrir sininho/comunicados/notificações lê os avisos; abrir o calendário lê os treinos.
  document.addEventListener("click", (e) => {
    const target = e.target.closest?.("[data-page], [data-go], #topNotifications, .notification-bell, #clearNotifications");
    if (!target) return;
    const page = target.dataset?.page || target.dataset?.go || "";
    if (page === "notices" || page === "notifications" || target.id === "topNotifications" ||
        target.id === "clearNotifications" || target.classList?.contains("notification-bell")) {
      setTimeout(() => markRead("notices"), 0);
    }
    if (page === "calendar") setTimeout(() => markRead("trainings"), 0);
  }, true);

  /* ---------- início: script pode entrar antes ou depois da carga da nuvem ---------- */
  function init() {
    ensureStyle();
    // Só sincroniza do global se já houver dado (ou carga concluída): lista
    // vazia pré-carga não pode virar base, senão o 1º login vira enxurrada.
    sync("notices", {}, { authoritative: false });
    sync("trainings", {}, { authoritative: false });
    if (!hasNotices && !hasTrainings) updateBadges();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();

  window.sfAvisosUI = {
    refresh: () => { sync("notices", {}, { authoritative: false }); sync("trainings", {}, { authoritative: false }); },
    markRead,
    markAllRead: () => markRead("all"),
    unreadCount,
    updateBadges: () => updateBadges()
  };
})();

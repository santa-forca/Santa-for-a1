/* Santa Força — integração dos fluxos principais com o Supabase.
 * A origem remota é obrigatória para registros compartilhados. O cache local legado
 * nunca é promovido automaticamente para a nuvem e nunca substitui uma consulta que falhou.
 */
(() => {
  "use strict";

  const DB_KEY = "santa-forca-demo-v1";
  const $ = (id) => document.getElementById(id);
  const state = () => window.SF_APP_DATA || null;
  const isAdmin = () => window.SF_AUTH_USER?.role === "admin";
  const isStudent = () => window.SF_AUTH_USER?.role === "student";
  const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let toastTimer = null;
  function toast(message) {
    if (typeof window.toast === "function") { window.toast(message); return; }
    const el = $("toast");
    if (!el) { banner(message, "info"); return; }
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
  }
  // Confirmação no padrão do app (window.sfConfirm, quando existir) com
  // fallback para o confirm() nativo. Aceita retorno booleano ou Promise.
  async function sfConfirm(message, options) {
    if (typeof window.sfConfirm === "function") {
      try { return !!(await window.sfConfirm(message, options)); }
      catch (error) { console.warn("Santa Força: sfConfirm falhou, usando confirm nativo", error); }
    }
    toast("Confirmação indisponível no momento. Reabra o aplicativo e tente de novo.");
    return false;
  }
  let busy = false;
  let loadQueued = false;
  // Recuperação da carga inicial: abrir sem internet não pode deixar o
  // núcleo (e o Realtime principal) morto até fechar e abrir o app.
  // Falha total agenda nova tentativa com espera crescente e o evento
  // "online" recarrega na hora; tudo coalescido (sem rajada de cargas).
  let cloudRetryTimer = null;
  let cloudRetryDelay = 5000;
  let cloudOnlineTimer = null;
  let lastCloudAttemptAt = 0;
  const MODULE_NAMES = ["athletes", "trainings", "attendance", "games", "notices"];
  window.SF_MODULE_STATUS = window.SF_MODULE_STATUS || {};
  MODULE_NAMES.forEach((name) => {
    if (!window.SF_MODULE_STATUS[name]) {
      window.SF_MODULE_STATUS[name] = { status: "loading", error: null };
    }
  });

  function setModuleStatus(name, status, error = null) {
    if (!MODULE_NAMES.includes(name)) return;
    window.SF_MODULE_STATUS[name] = {
      status,
      error: status === "error" ? String(error || "Erro desconhecido") : null
    };
    window.dispatchEvent(new CustomEvent("sf:module-status", {
      detail: { module: name, ...window.SF_MODULE_STATUS[name] }
    }));
  }

  function renderGamesContainerState() {
    const box = $("gameList") || $("gamesList");
    if (!box) return;
    const st = window.SF_MODULE_STATUS.games;
    if (st.status === "loading") {
      box.innerHTML = `<div class="sf-module-state">Carregando jogos...</div>`;
    } else if (st.status === "error") {
      box.innerHTML = `<div class="sf-module-state sf-module-state--error">Erro ao carregar jogos: ${escHtml(st.error)}</div>`;
    }
  }

  function renderNoticesContainerState() {
    const box = $("noticeList") || $("noticesList");
    if (!box) return;
    const st = window.SF_MODULE_STATUS.notices;
    if (st.status === "loading") {
      box.innerHTML = `<div class="sf-module-state">Carregando comunicados...</div>`;
    } else if (st.status === "error") {
      box.innerHTML = `<div class="sf-module-state sf-module-state--error">Erro ao carregar comunicados: ${escHtml(st.error)}</div>`;
    }
  }

  let cloudNotices = [];
  let cloudGames = [];
  let cloudAttendanceRows = [];
  // Truncamento honesto: se uma lista bater o teto de segurança da
  // paginação, fica registrado aqui, vai no evento e aparece em banner —
  // registro nenhum some da tela/sininho em silêncio.
  window.SF_LIST_TRUNCATED = window.SF_LIST_TRUNCATED || {};
  const TRUNCATED_LABELS = { notices: "comunicados", trainings: "treinos", athletes: "atletas", attendance: "chamadas", games: "jogos", exercise_library: "exercícios", team_lineups: "escalações" };
  function noteTruncation(table, truncated, count) {
    const was = !!window.SF_LIST_TRUNCATED[table];
    if (truncated) window.SF_LIST_TRUNCATED[table] = true;
    else delete window.SF_LIST_TRUNCATED[table];
    if (truncated && !was) {
      banner(`Mostrando os ${count} registros mais recentes de ${TRUNCATED_LABELS[table] || table}; há registros mais antigos na nuvem além do limite de leitura desta tela.`, "error");
    }
    return !!truncated;
  }
  const truncatedTables = () => Object.keys(window.SF_LIST_TRUNCATED).filter(t => window.SF_LIST_TRUNCATED[t]);

  // SUBSCRIBED (assinatura confirmada) e RECONNECTED (reconexão) são só
  // sinal de "relê a tabela": o refresh acontece, mas sem toast de
  // novidade — o que já existia antes da assinatura não é novo.
  const isSilentRealtime = (payload) =>
    payload?.eventType === "SUBSCRIBED" || payload?.eventType === "RECONNECTED";

  // Realtime genérico (notices, trainings, athletes, attendance, games,
  // exercise_library, team_lineups, sf_project_settings): assina a tabela,
  // coalesce rajadas de eventos, serializa refreshes e não perde evento que
  // chega durante um loadCloudState (busy) — agenda nova leitura quando a
  // carga terminar. Cada tabela tem seu próprio canal (SF_DATA.subscribe cria
  // um canal único por assinatura) e start() é idempotente: chamar de novo
  // com canal ativo/assinando não duplica a assinatura. Depois de conectado,
  // a reconexão automática (com backoff e evento RECONNECTED -> refresh) é
  // do SF_DATA.subscribe; aqui só repetimos a tentativa inicial que falhou,
  // com espera crescente (5s, 10s, 20s... até 60s) e erro visível no banner
  // a cada falha — nada fica silencioso. stop() invalida a geração, então
  // sair e entrar de novo nunca reaproveita uma assinatura pendente da
  // sessão anterior.
  function createRealtime(table, label, refresh) {
    let unsubscribe = null;
    let subscribing = null;
    let generation = 0;
    let debounce = null;
    let retry = null;
    let retryDelay = 5000;
    let refreshing = false;
    let ownerId = null;
    let refreshQueued = false;
    let lastPayload = null;

    async function runRefresh(payload) {
      if (refreshing) { refreshQueued = true; lastPayload = payload || lastPayload; return; }
      refreshing = true;
      try {
        // Espera a carga completa terminar para não ser sobrescrito por ela.
        for (let i = 0; busy && i < 100 && window.SF_AUTH_USER && !window.SF_AUTH_USER.demo; i++) {
          await new Promise(resolve => setTimeout(resolve, 300));
        }
        if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo) return;
        await refresh(payload);
      } catch (error) {
        console.error(`Santa Força: falha ao atualizar ${label} em tempo real`, error);
        setModuleStatus(table, "error", error?.message || String(error));
        if (table === "notices") renderNoticesContainerState();
        if (table === "games") renderGamesContainerState();
        banner(failMessage(error, `Não foi possível atualizar ${label} em tempo real.`), "error");
      } finally {
        refreshing = false;
        if (refreshQueued) { refreshQueued = false; const next = lastPayload; lastPayload = null; runRefresh(next); }
      }
    }

    function schedule(payload) {
      lastPayload = payload || lastPayload;
      clearTimeout(debounce);
      debounce = setTimeout(() => { const next = lastPayload; lastPayload = null; runRefresh(next); }, 250);
    }

    async function start() {
      // Troca de conta sem sf:signed-out: canal da conta anterior morre
      // e reassina para a conta nova (senão o núcleo fica sem realtime).
      if ((unsubscribe || subscribing) && ownerId && window.SF_AUTH_USER?.id && ownerId !== window.SF_AUTH_USER.id) stop();
      if (unsubscribe || subscribing) return;
      if (!window.SF_CLOUD_READY || !window.SF_DATA?.subscribe) {
        // Carga inicial ainda não confirmou a nuvem (ex.: abriu offline):
        // não é desistência — a recarga de recuperação liga os canais
        // assim que os dados chegarem.
        const account = window.SF_AUTH_USER;
        if (account && !account.demo) scheduleCloudRetry(account.id);
        return;
      }
      const gen = ++generation;
      const accountId = window.SF_AUTH_USER?.id;
      ownerId = accountId || null;
      subscribing = window.SF_DATA.subscribe(table, schedule);
      try {
        const stop = await subscribing;
        if (gen !== generation || !window.SF_AUTH_USER || window.SF_AUTH_USER.id !== accountId) {
          if (typeof stop === "function") stop();
        } else {
          unsubscribe = stop;
          retryDelay = 5000;
          // Assinatura confirmada (SUBSCRIBED): refresh silencioso para
          // fechar a janela entre a carga inicial e a assinatura, sem
          // toast de novidade (isSilentRealtime nos refreshes).
          schedule({ eventType: "SUBSCRIBED", table });
        }
      } catch (error) {
        console.error(`Santa Força: não foi possível iniciar o Realtime de ${label}`, error);
        banner(failMessage(error, `Não foi possível ativar a atualização automática de ${label}. Tentando novamente…`), "error");
        if (gen === generation) {
          clearTimeout(retry);
          // Retry da assinatura inicial só enquanto for a mesma conta;
          // stop() (logout) limpa o timer e invalida a geração.
          retry = setTimeout(() => {
            if (gen === generation && window.SF_AUTH_USER?.id === accountId && window.SF_CLOUD_READY) start();
          }, retryDelay);
          retry?.unref?.();
          retryDelay = Math.min(retryDelay * 2, 60000);
        }
      } finally {
        if (gen === generation) subscribing = null;
      }
    }

    function stop() {
      generation += 1;
      clearTimeout(debounce); clearTimeout(retry);
      debounce = retry = null;
      retryDelay = 5000;
      refreshQueued = false; lastPayload = null; ownerId = null;
      const fn = unsubscribe;
      unsubscribe = null;
      subscribing = null;
      if (typeof fn === "function") {
        try { fn(); } catch (error) { console.warn(`Falha ao encerrar canal de ${label}`, error); }
      }
    }

    return { start, stop, refreshNow: (payload) => runRefresh(payload) };
  }

  function syncEnhancements(appState) {
    if (window.sfEnhancements?.setCloudData) {
      window.sfEnhancements.setCloudData({
        // Calendário/avisos só com treinos ativos: arquivado fica no
        // histórico de chamada/relatório, nunca na agenda.
        trainings: (appState.trainings || []).filter(t => !t.archivedAt),
        games: cloudGames,
        // renderNotices/renderNotifications fazem .reverse(): recebem em ordem
        // cronológica para o aviso mais novo aparecer primeiro.
        notices: [...cloudNotices].reverse(),
        notifications: [...cloudNotices].reverse().map(n => ({ title: n.title, body: n.body, date: n.date }))
      });
    }
  }

  function renderSharedViews() {
    if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
    if (window.sfUIv2?.refresh) window.sfUIv2.refresh();
  }

  // A tabela notices é a fonte oficial; localStorage não é usado aqui.
  // cloudNotices fica do mais novo para o mais antigo (dashboard usa slice(0,3));
  // appState.notices fica cronológico (a lista faz reverse ao renderizar).
  async function refreshCloudNotices(payload = null) {
    const userId = window.SF_AUTH_USER?.id;
    const previousIds = new Set(cloudNotices.map(n => n.id));
    // Sem teto de 100 — aviso antigo não some do sininho em silêncio.
    const { rows, truncated } = await listRemoteAll("notices", {
      order: { column: "published_at", ascending: false }
    });
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== userId) return;
    cloudNotices = rows.map(mapNotice);
    appState.notices = [...cloudNotices].reverse();
    window.SF_CLOUD_NOTICES = cloudNotices;
    setModuleStatus("notices", "ready", null);
    syncEnhancements(appState);
    if (!window.sfEnhancements?.setCloudData) {
      window.sfEnhancements?.renderNotices?.();
      window.sfEnhancements?.renderNotifications?.();
    }
    renderSharedViews();
    renderNoticesContainerState();
    window.dispatchEvent(new CustomEvent("sf:notices-updated", { detail: { count: cloudNotices.length, truncated } }));
    // Atleta é avisado na hora; o ADM que publicou já recebe o retorno no form.
    if (isStudent()) {
      const inserted = payload?.eventType === "INSERT" && payload.new
        ? cloudNotices.find(n => n.id === payload.new.id)
        : (payload && !isSilentRealtime(payload) ? cloudNotices.find(n => !previousIds.has(n.id)) : null);
      if (inserted && !window.sfAvisosUI) toast(`Novo comunicado: ${inserted.title}`);
      else if (payload?.eventType === "UPDATE" && payload.new && !window.sfAvisosUI) {
        const edited = cloudNotices.find(n => n.id === payload.new.id);
        if (edited) toast(`Comunicado atualizado: ${edited.title}`);
      }
    }
  }

  function formatTrainingWhen(training) {
    const date = training.date
      ? new Date(`${training.date}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: SF_TZ })
      : "data a definir";
    return [date, training.time || null, training.place || null].filter(Boolean).join(" · ");
  }

  // Regra do dono: no dia do treino/jogo marcado no calendário, o atleta
  // recebe o aviso automático "hoje tem..." (banner na tela inicial +
  // toast ao abrir). Passou o dia, o aviso some sozinho no dia seguinte.
  // O registro do treino/jogo continua no calendário/histórico (chamada e
  // placar não são apagados); só o aviso do dia expira.
  // "Hoje" é o dia em America/Fortaleza (fuso do projeto), não o do
  // aparelho: atleta viajando ou com o celular em outro fuso não pode
  // ver o treino/jogo de hoje entrar/sair na hora errada. O instante
  // vem do relógio do servidor quando sincronizado.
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
  function serverNowMs() {
    try { return window.SF_SERVER_NOW_MS?.() ?? Date.now(); }
    catch { return Date.now(); }
  }
  function localToday() {
    const p = fortalezaParts(serverNowMs());
    const pad = (n) => String(n).padStart(2, "0");
    return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  }
  function todayEvents() {
    const today = localToday();
    const appState = state() || {};
    // key = impressão (nome/horário/local): remarcou, re-avisa.
    const trainings = (appState.trainings || [])
      .filter(t => t.date === today && !t.archivedAt)
      .map(t => ({ id: `treino:${t.id}`, key: `treino:${t.id}|${t.name}|${t.time || ""}|${t.place || ""}`, label: `Hoje tem treino: ${t.name}`, meta: [t.time, t.place].filter(Boolean).join(" · ") }));
    const games = (cloudGames.length ? cloudGames : (appState.games || []))
      .filter(g => g.date === today)
      .map(g => ({ id: `jogo:${g.id}`, key: `jogo:${g.id}|${g.opponent}|${g.time || ""}|${g.place || ""}`, label: `Hoje tem jogo: Santa Força × ${g.opponent}`, meta: [g.time, g.place].filter(Boolean).join(" · ") }));
    return [...trainings, ...games];
  }
  function renderTodayBanner(events) {
    let el = $("sfTodayBanner");
    if (!events.length || !isStudent()) { if (el) el.remove(); return; }
    if (!el) {
      const anchorEl = $("cloudStateBanner");
      if (!anchorEl) return;
      el = document.createElement("div");
      el.id = "sfTodayBanner";
      el.className = "sf-today-banner";
      el.setAttribute("role", "status");
      anchorEl.after(el);
    }
    el.innerHTML = events.map(e =>
      `<div class="sf-today-banner-item"><strong>${escHtml(e.label)}</strong>${e.meta ? `<span>${escHtml(e.meta)}</span>` : ""}</div>`
    ).join("");
  }
  const todayToastPending = new Set();
  function checkTodayEvents() {
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo) { renderTodayBanner([]); return; }
    const events = todayEvents();
    renderTodayBanner(events);
    if (!isStudent() || !events.length || document.hidden) return;
    const prefOk = e => !window.SF_NOTIFY_PREF || window.SF_NOTIFY_PREF(String(e.id).startsWith("jogo:") ? "notifyGames" : "notifyTraining");
    if (!events.some(prefOk)) return; // sem marcar visto
    const seenKey = `sf-today-seen:${window.SF_AUTH_USER.id}:${localToday()}`;
    // visto = última impressão mostrada por evento (A->B->A re-avisa).
    let seen = {};
    try { const raw = JSON.parse(localStorage.getItem(seenKey) || "{}"); if (raw && typeof raw === "object" && !Array.isArray(raw)) seen = raw; } catch { seen = {}; }
    const fresh = events.filter(e => prefOk(e) && seen[e.id] !== e.key && !todayToastPending.has(e.key));
    fresh.forEach((e, i) => {
      todayToastPending.add(e.key);
      setTimeout(() => {
        todayToastPending.delete(e.key);
        if (document.hidden) return; // não mostrou: não marca, tenta de novo
        toast(`${e.label}${e.meta ? ` · ${e.meta}` : ""}`);
        // Marca visto ao MOSTRAR, não ao agendar o toast.
        let current = {};
        try { const raw = JSON.parse(localStorage.getItem(seenKey) || "{}"); if (raw && typeof raw === "object" && !Array.isArray(raw)) current = raw; } catch { current = {}; }
        current[e.id] = e.key;
        try { localStorage.setItem(seenKey, JSON.stringify(current)); } catch { /* toast sem memória é aceitável */ }
      }, 800 + i * 3600);
    });
  }
  // Virada do dia com o app aberto: aviso de hoje entra/some sozinho.
  setInterval(checkTodayEvents, 60000)?.unref?.();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkTodayEvents(); });

  // ADM lança/edita/arquiva treino -> atleta recebe na hora: calendário,
  // lista de treinos e próxima atividade (dashboard) são redesenhados.
  async function refreshCloudTrainings(payload = null) {
    const userId = window.SF_AUTH_USER?.id;
    const previousIds = new Set((state()?.trainings || []).map(t => t.id));
    const { rows, truncated } = await listRemoteAll("trainings", {
      order: { column: "training_date", ascending: true }
    });
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== userId) return;
    appState.trainings = rows.filter(row => !row.archived_at).map(mapTraining);
    appState.archivedTrainings = rows.filter(row => !!row.archived_at).map(mapTraining);
    window.SF_CLOUD_TRAININGS = appState.trainings;
    setModuleStatus("trainings", "ready", null);
    syncEnhancements(appState);
    if (!window.sfEnhancements?.setCloudData) window.sfEnhancements?.renderCalendar?.();
    renderSharedViews();
    window.dispatchEvent(new CustomEvent("sf:trainings-updated", { detail: { count: appState.trainings.length, truncated } }));
    checkTodayEvents();
    if (isStudent()) {
      const inserted = payload?.eventType === "INSERT" && payload.new
        ? appState.trainings.find(t => t.id === payload.new.id)
        : (payload && !isSilentRealtime(payload) ? appState.trainings.find(t => !previousIds.has(t.id)) : null);
      if (inserted && !window.sfAvisosUI) toast(`Novo treino no calendário: ${inserted.name} · ${formatTrainingWhen(inserted)}`);
      else if (payload?.eventType === "UPDATE" && !window.sfAvisosUI) toast("Calendário de treinos atualizado.");
    }
  }

  // Fotos das fichas: link assinado temporário por atleta (mesmo caminho da
  // carga inicial). Falha de foto não derruba a lista: fica sem foto e avisa
  // no console, como já acontecia no loadCloudState.
  let athletePhotoTimer = null;
  function scheduleAthletePhotoRenewal(ownerId) {
    clearTimeout(athletePhotoTimer);
    // URL assinada vale 1h: renova aos 55min (e na volta à aba, abaixo)
    // para a foto da ficha não quebrar com o app aberto.
    athletePhotoTimer = setTimeout(async () => {
      if (window.SF_AUTH_USER?.id !== ownerId || window.SF_AUTH_USER?.demo) return;
      const appState = state();
      if (!appState) return;
      const all = [...(appState.athletes || []), ...(appState.archivedAthletes || [])];
      if (!all.some(a => a.photoPath)) return;
      await withAthletePhotoUrls(all);
      if (window.SF_AUTH_USER?.id !== ownerId) return;
      renderSharedViews();
      scheduleAthletePhotoRenewal(ownerId);
    }, 55 * 60 * 1000);
    athletePhotoTimer?.unref?.();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo) return;
    const appState = state();
    const all = [...(appState?.athletes || []), ...(appState?.archivedAthletes || [])];
    if (all.some(a => a.photoPath && !a.photoUrl)) {
      withAthletePhotoUrls(all).then(() => renderSharedViews()).catch(() => {});
    }
  });

  async function withAthletePhotoUrls(athletes) {
    return Promise.all(athletes.map(async athlete => {
      if (!athlete.photoPath || !window.SF_DATA?.createSignedUrl) return athlete;
      try { athlete.photoUrl = await window.SF_DATA.createSignedUrl(athlete.photoPath, 3600); }
      catch (photoError) { console.warn("Santa Força: não foi possível carregar a foto do atleta", photoError); }
      return athlete;
    }));
  }

  // Consulta de fichas idêntica à do loadCloudState: ADM vê o elenco todo;
  // atleta só a própria ficha (a RLS também só entrega essa linha, inclusive
  // nos eventos Realtime); sem vínculo, nenhuma ficha de terceiro é pedida.
  function athleteQuery(account) {
    if (account.role === "student") {
      // select "*" (a RLS só entrega a própria linha): lista explícita de
      // colunas quebrava a ficha inteira se uma coluna nova (peso, camisa,
      // archived_at) ainda não existisse no banco.
      return account.athleteId
        ? listRemoteAll("athletes", { filters: { id: account.athleteId } })
        : Promise.resolve({ rows: [], truncated: false });
    }
    return listRemoteAll("athletes", { order: { column: "name", ascending: true } });
  }

  // Ativos e arquivados são listas separadas: arquivado sai do elenco,
  // da chamada nova e do dashboard, mas continua em archivedAthletes para
  // a lista "Atletas arquivados" (desarquivar), histórico e relatório.
  async function splitAthletes(rows) {
    const mapped = rows.map(mapAthlete);
    const [active, archived] = await Promise.all([
      withAthletePhotoUrls(mapped.filter(a => !a.archivedAt)),
      withAthletePhotoUrls(mapped.filter(a => a.archivedAt))
    ]);
    return { active, archived };
  }

  function attendanceQuery(account) {
    if (account.role === "student") {
      return account.athleteId
        ? listRemoteAll("attendance", { filters: { athlete_id: account.athleteId }, order: { column: "marked_at", ascending: false } })
        : Promise.resolve({ rows: [], truncated: false });
    }
    return listRemoteAll("attendance", { order: { column: "marked_at", ascending: false } });
  }

  function gamesQuery(account) {
    return listRemoteAll("games", {
      select: account.role === "student" ? "id,opponent,game_date,game_time,place,home_score,away_score,created_at" : "*",
      order: { column: "game_date", ascending: true }
    });
  }

  // ADM cadastra/edita ficha -> elenco (e a ficha do próprio atleta) atualiza
  // sem recarregar o app. A lista inteira é relida da nuvem, nunca montada a
  // partir do payload do evento.
  async function refreshCloudAthletes(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    const { rows, truncated } = await athleteQuery(account);
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    const split = await splitAthletes(rows);
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.id !== account.id) return;
    appState.athletes = split.active;
    appState.archivedAthletes = split.archived;
    scheduleAthletePhotoRenewal(account.id);
    setModuleStatus("athletes", "ready", null);
    renderSharedViews();
    window.dispatchEvent(new CustomEvent("sf:athletes-updated", { detail: { count: appState.athletes.length, truncated, eventType: payload?.eventType || null } }));
    if (isStudent() && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE")) {
      toast("Sua ficha foi atualizada pelo projeto.");
    }
  }

  // Chamada lançada pelo ADM -> frequência do atleta (e a tela de chamada do
  // ADM em outro aparelho) atualiza na hora.
  async function refreshCloudAttendance(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    const { rows, truncated } = await attendanceQuery(account);
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    appState.attendance = convertAttendance(rows);
    cloudAttendanceRows = rows;
    appState.attendanceRows = rows;
    setModuleStatus("attendance", "ready", null);
    renderSharedViews();
    window.dispatchEvent(new CustomEvent("sf:attendance-updated", { detail: { count: rows.length, truncated, eventType: payload?.eventType || null } }));
    if (isStudent() && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE")) {
      toast("Sua frequência foi atualizada.");
    }
  }

  // Jogo criado/editado/placar lançado -> calendário de jogos de todos
  // atualiza (lista do enhancements + dashboard), sem duplicar partida.
  async function refreshCloudGames(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    const previousIds = new Set(cloudGames.map(g => g.id));
    const { rows, truncated } = await gamesQuery(account);
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    cloudGames = rows.map(row => mapGame(row, account.role !== "student"));
    appState.games = cloudGames;
    setModuleStatus("games", "ready", null);
    syncEnhancements(appState);
    if (!window.sfEnhancements?.setCloudData) window.sfEnhancements?.renderGames?.();
    renderSharedViews();
    renderGamesContainerState();
    window.dispatchEvent(new CustomEvent("sf:games-updated", { detail: { count: cloudGames.length, truncated, eventType: payload?.eventType || null } }));
    checkTodayEvents();
    if (isStudent()) {
      const inserted = payload?.eventType === "INSERT" && payload.new
        ? cloudGames.find(g => g.id === payload.new.id)
        : (payload && !isSilentRealtime(payload) ? cloudGames.find(g => !previousIds.has(g.id)) : null);
      // Data do toast formatada em America/Fortaleza (nunca ISO crua).
      if (inserted) toast(`Novo jogo no calendário: Santa Força × ${inserted.opponent}${inserted.date ? ` · ${formatTrainingWhen(inserted)}` : ""}`);
      else if (payload?.eventType === "UPDATE") toast("Calendário de jogos atualizado.");
    }
  }

  // As telas de exercícios/escalação (modules-v21.js) buscam os dados ao
  // renderizar; aqui só disparamos a re-renderização se a tela estiver aberta
  // e ninguém estiver digitando nela (re-renderizar apagaria busca/formulário
  // em andamento — nesse caso o evento sf:*-updated e o toast avisam, e a
  // tela relê a nuvem ao ser reaberta).
  function canRerenderModulePage(pageId) {
    const page = $(pageId);
    if (!page || !page.classList.contains("active")) return false;
    const active = document.activeElement;
    if (active && page.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return false;
    return true;
  }

  async function refreshCloudExercises(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    // Relê a biblioteca para validar a consulta (erro aqui vira banner, não
    // silêncio) e informar a contagem; a tela refaz a própria leitura ao
    // renderizar, incluindo os links assinados dos vídeos.
    const { rows, truncated } = await listRemoteAll("exercise_library", { order: { column: "created_at", ascending: false } });
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    const searchTerm = $("sfExerciseSearch")?.value || "";
    const category = $("sfExerciseCategory")?.value || "";
    if (!searchTerm && !category && canRerenderModulePage("page-exercises")) {
      window.sfModulesV21?.render?.("exercises");
    }
    window.dispatchEvent(new CustomEvent("sf:exercise-library-updated", { detail: { count: rows.length, truncated, eventType: payload?.eventType || null } }));
    if (isStudent() && payload?.eventType === "INSERT" && payload.new?.is_published !== false) {
      toast(`Novo exercício na biblioteca: ${payload.new?.name || "material de treino"}`);
    }
  }

  async function refreshCloudLineups(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    const { rows, truncated } = await listRemoteAll("team_lineups", { order: { column: "created_at", ascending: false } });
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    if (canRerenderModulePage("page-lineup")) {
      window.sfModulesV21?.render?.("lineup");
    }
    window.dispatchEvent(new CustomEvent("sf:team-lineups-updated", { detail: { count: rows.length, truncated, eventType: payload?.eventType || null } }));
    if (isStudent() && payload?.eventType === "INSERT") toast("Nova escalação publicada.");
    else if (isStudent() && payload?.eventType === "UPDATE") toast("Escalação atualizada.");
  }

  // Configurações do projeto (linha única id=true): atualiza os campos da
  // tela de configurações sem atropelar o que o ADM estiver digitando, e o
  // espelho local que o index.html usa para pré-preencher os campos.
  async function refreshCloudProjectSettings(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    const rows = await listRemote("sf_project_settings", {
      select: "project_name,project_description,athlete_limit,updated_at",
      filters: { id: true },
      limit: 1
    });
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    const settings = rows[0] || null;
    if (!settings) {
      // Sem linha de configurações, o limite é DESCONHECIDO: não manter
      // um valor antigo fingindo que ele vale para esta sessão.
      delete window.SF_PROJECT_SETTINGS;
      return;
    }
    // Forma pública normalizada, consumida pela checagem de capacidade
    // do cadastro manual de atleta (athleteLimit null = sem limite).
    // Limite 0/negativo = SEM limite, igual ao servidor
    // (sf_athletes_capacity_guard_fn: "v_limit <= 0" não barra ninguém);
    // tratar 0 como teto barraria todo cadastro novo no cliente.
    const rawLimit = Number(settings.athlete_limit);
    const normalized = {
      name: settings.project_name || "Santa Força",
      description: settings.project_description || "",
      athleteLimit: settings.athlete_limit == null || !Number.isFinite(rawLimit) || rawLimit <= 0
        ? null
        : rawLimit
    };
    window.SF_PROJECT_SETTINGS = normalized;
    const setField = (id, value) => {
      const el = $(id);
      if (el && document.activeElement !== el) el.value = value;
    };
    setField("projectName", settings.project_name || "Santa Força");
    setField("projectDescription", settings.project_description || "");
    const capacity = $("projectCapacity");
    if (capacity && document.activeElement !== capacity) {
      const label = normalized.athleteLimit == null ? "Sem limite definido" : `${normalized.athleteLimit} atletas`;
      if ([...capacity.options].some(option => option.value === label)) {
        capacity.value = label;
      } else if (normalized.athleteLimit != null) {
        // Limite fora das opções rápidas: usa o campo livre, sem inventar opção.
        capacity.value = "__custom__";
        const custom = $("projectCapacityCustom");
        if (custom) custom.value = normalized.athleteLimit;
        const wrap = $("projectCapacityCustomWrap");
        if (wrap) wrap.hidden = false;
      }
    }
    try {
      localStorage.setItem("sf-project-name", settings.project_name || "Santa Força");
      localStorage.setItem("sf-project-description", settings.project_description || "");
      localStorage.setItem("sf-project-capacity", normalized.athleteLimit == null ? "Sem limite definido" : `${normalized.athleteLimit} atletas`);
    } catch { /* espelho local é só pré-preenchimento; a fonte é a nuvem */ }
    window.dispatchEvent(new CustomEvent("sf:project-settings", { detail: normalized }));
    window.dispatchEvent(new CustomEvent("sf:project-settings-updated", { detail: { settings: normalized, eventType: payload?.eventType || null } }));
  }

  // Um canal por tabela, todos no mesmo padrão. start/stop em conjunto:
  // ligam após a carga inicial (loadCloudState) e desligam no logout.
  const realtimeChannels = [
    createRealtime("notices", "comunicados", refreshCloudNotices),
    createRealtime("trainings", "treinos", refreshCloudTrainings),
    createRealtime("athletes", "atletas", refreshCloudAthletes),
    createRealtime("attendance", "frequência", refreshCloudAttendance),
    createRealtime("games", "jogos", refreshCloudGames),
    createRealtime("exercise_library", "biblioteca de exercícios", refreshCloudExercises),
    createRealtime("team_lineups", "escalações", refreshCloudLineups),
    createRealtime("sf_project_settings", "configurações do projeto", refreshCloudProjectSettings)
  ];
  const startAllRealtime = () => realtimeChannels.forEach(channel => channel.start());
  const stopAllRealtime = () => realtimeChannels.forEach(channel => channel.stop());

  let bannerTimer = null;
  function banner(message, kind = "info") {
    const el = $("cloudStateBanner");
    if (!el) return;
    el.hidden = false;
    el.dataset.kind = kind;
    el.textContent = message;
    clearTimeout(bannerTimer);
    if (kind === "success") bannerTimer = setTimeout(() => { el.hidden = true; }, 6000);
  }

  function failMessage(error, fallback) {
    const msg = String(error?.message || "").trim();
    // Erro cru do servidor (nome de tecnologia/tabela/código) nunca vai
    // para a tela do atleta: fica só no console, p/ diagnóstico do ADM.
    if (!msg || /supabase|\brls\b|\.sql|postgrest|pgrst|relation .* does not exist|row-level|permission denied|violates/i.test(msg)) {
      if (msg) console.error("Santa Força:", msg);
      return fallback;
    }
    return `${fallback} ${msg}`;
  }

  function ageFromBirthDate(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!m) return "";
    const birth = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const daysInMonth = [31, leap(birth.year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (birth.month < 1 || birth.month > 12 || birth.day < 1 || birth.day > daysInMonth[birth.month - 1]) return "";
    const today = fortalezaParts(serverNowMs());
    let age = today.year - birth.year;
    // 29/02 em ano não bissexto: celebrado em 28/02 (regra dos
    // aniversariantes), então a idade vira em 28/02, não em 01/03.
    const celebratedDay = birth.month === 2 && birth.day === 29 && !leap(today.year) ? 28 : birth.day;
    const beforeBirthday = today.month < birth.month ||
      (today.month === birth.month && today.day < celebratedDay);
    if (beforeBirthday) age -= 1;
    return age >= 0 && age <= 110 ? String(age) : "";
  }

  function mapAthlete(row) {
    return {
      id: row.id,
      name: row.name || "",
      age: ageFromBirthDate(row.birth_date),
      birthDate: row.birth_date || "",
      category: row.category || "A definir",
      modality: row.modality || "Basquete",
      position: row.position || "",
      height: row.height ?? row.height_cm ?? "",
      weight: row.weight_kg ?? row.weight ?? "",
      jerseyNumber: row.jersey_number ?? "",
      archivedAt: row.archived_at || null,
      photoPath: row.photo_path || "",
      photoUrl: "",
      contact: row.contact || "",
      notes: row.notes || "",
      createdAt: row.created_at || ""
    };
  }

  function mapTraining(row) {
    return {
      id: row.id,
      name: row.title || "Treinamento",
      date: row.training_date || "",
      time: row.training_time ? String(row.training_time).slice(0, 5) : "",
      place: row.place || "",
      focus: row.focus || "",
      archivedAt: row.archived_at || null,
      createdAt: row.created_at || ""
    };
  }

  function mapGame(row, includeRoster = true) {
    const roster = includeRoster ? (Array.isArray(row.roster) ? row.roster.join(", ") : (row.roster || "")) : "";
    return {
      id: row.id,
      opponent: row.opponent || "Adversário",
      date: row.game_date || "",
      time: row.game_time ? String(row.game_time).slice(0, 5) : "",
      place: row.place || "",
      us: row.home_score ?? null,
      them: row.away_score ?? null,
      roster
    };
  }

  function mapNotice(row) {
    const date = row.published_at ? new Date(row.published_at).toLocaleDateString("pt-BR", { timeZone: SF_TZ }) : "";
    return { id: row.id, title: row.title || "Comunicado", body: row.body || "", date, publishedAt: row.published_at || "" };
  }

  function convertAttendance(rows) {
    const grouped = {};
    for (const row of rows) {
      if (!grouped[row.training_id]) grouped[row.training_id] = {};
      grouped[row.training_id][row.athlete_id] = row.status === "present" ? "presente" : "ausente";
    }
    return grouped;
  }

  async function listRemote(table, options = {}) {
    if (!window.SF_DATA) throw new Error("A conexão com a conta não foi carregada. Reabra o aplicativo.");
    return window.SF_DATA.list(table, options);
  }
  // Lista principal SEM teto silencioso: pagina até o fim (SF_DATA.listAll)
  // e devolve {rows, truncated}. Sem listAll (camada antiga), list() já
  // pagina e expõe rows.truncated.
  async function listRemoteAll(table, options = {}) {
    if (!window.SF_DATA) throw new Error("A conexão com a conta não foi carregada. Reabra o aplicativo.");
    if (typeof window.SF_DATA.listAll === "function") {
      const paged = await window.SF_DATA.listAll(table, options);
      noteTruncation(table, paged.truncated, paged.rows.length);
      return paged;
    }
    const rows = await window.SF_DATA.list(table, options);
    noteTruncation(table, !!rows.truncated, rows.length);
    return { rows, truncated: !!rows.truncated };
  }

  function cancelCloudRetry(resetDelay = false) {
    clearTimeout(cloudRetryTimer);
    cloudRetryTimer = null;
    if (resetDelay) cloudRetryDelay = 5000;
  }

  // Nova tentativa da carga do núcleo enquanto a MESMA conta estiver
  // conectada e a nuvem ainda não tiver confirmado (SF_CLOUD_READY
  // falso). Logout cancela; sucesso cancela e zera a espera. A recarga
  // em si não gera toast de novidade: quem avisa é o sininho, comparando
  // com o que a conta já conhecia (carga que falhou não vira "base").
  function scheduleCloudRetry(accountId) {
    if (cloudRetryTimer || !accountId) return;
    const delay = cloudRetryDelay;
    cloudRetryDelay = Math.min(cloudRetryDelay * 2, 60000);
    cloudRetryTimer = setTimeout(() => {
      cloudRetryTimer = null;
      const account = window.SF_AUTH_USER;
      if (!account || account.demo || account.id !== accountId) return;
      const moduleError = MODULE_NAMES.some(name => window.SF_MODULE_STATUS[name]?.status === "error");
      if (window.SF_CLOUD_READY && !moduleError) { cloudRetryDelay = 5000; return; }
      if (busy) { scheduleCloudRetry(accountId); return; }
      loadCloudState();
    }, delay);
    cloudRetryTimer?.unref?.();
  }

  // Volta da conexão / volta para o app: se o núcleo não confirmou a
  // nuvem (ou algum módulo ficou em erro), recarrega uma única vez.
  // Se já está tudo pronto, só reafirma os canais Realtime (start é
  // idempotente: canal ativo/assinando não duplica nem relê a tabela).
  function recoverCloudCore() {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo || busy) return;
    const moduleError = MODULE_NAMES.some(name => window.SF_MODULE_STATUS[name]?.status === "error");
    if (window.SF_CLOUD_READY && !moduleError) { startAllRealtime(); return; }
    cancelCloudRetry(true);
    loadCloudState();
  }

  async function loadCloudState() {
    const appState = state();
    const account = window.SF_AUTH_USER;
    if (!appState || !account || account.demo) return;
    if (busy) {
      // Uma recarga enfileirada no máximo: online/pageshow repetidos
      // durante a carga não viram rajada de cargas em sequência.
      if (!loadQueued) {
        loadQueued = true;
        setTimeout(() => { loadQueued = false; loadCloudState(); }, 800)?.unref?.();
      }
      return;
    }
    busy = true;
    lastCloudAttemptAt = Date.now();
    cancelCloudRetry(); // esta tentativa substitui a agendada; se falhar, reagenda
    const loadUid = account.id;
    window.SF_CLOUD_READY = false;
    // Status "loading" ANTES de limpar a tela: lista vazia de carga em
    // andamento nunca é tratada como base autoritativa pelo sininho.
    MODULE_NAMES.forEach((m) => setModuleStatus(m, "loading", null));
    // Limpa o estado legado em memória assim que uma conta real entra. Isso evita
    // exibir por alguns instantes dados locais de outra conta enquanto a nuvem carrega.
    appState.athletes = [];
    appState.trainings = [];
    appState.archivedAthletes = [];
    appState.archivedTrainings = [];
    appState.attendance = {};
    appState.attendanceRows = [];
    appState.games = [];
    appState.notices = [];
    cloudAttendanceRows = [];
    cloudGames = [];
    cloudNotices = [];
    window.SF_CLOUD_NOTICES = [];
    window.SF_CLOUD_TRAININGS = [];
    if (window.sfEnhancements?.setCloudData) window.sfEnhancements.setCloudData({ trainings: [], games: [], notices: [], notifications: [] });
    if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
    if (window.sfUIv2?.refresh) window.sfUIv2.refresh();
    renderGamesContainerState();
    renderNoticesContainerState();
    banner("Conectando à sua conta e carregando os dados do projeto…", "info");

    try {
      const student = account.role === "student";
      // Conta de atleta não depende de aprovação nem de vínculo administrativo.
      // Sem athlete_id, libera os módulos compartilhados, mas não consulta fichas/frequências de terceiros.
      // (athleteQuery/attendanceQuery/gamesQuery são as mesmas consultas que
      // os refreshes Realtime usam, para a tela nunca divergir da carga inicial.)
      const [athleteRes, trainingRes, attendanceRes, gameRes, noticeRes] = await Promise.allSettled([
        athleteQuery(account),
        listRemoteAll("trainings", { order: { column: "training_date", ascending: true } }),
        attendanceQuery(account),
        gamesQuery(account),
        // Sem teto de 100 — o sininho recebe todos os comunicados.
        listRemoteAll("notices", { order: { column: "published_at", ascending: false } })
      ]);
      if (!window.SF_AUTH_USER || window.SF_AUTH_USER.id !== loadUid) return; // trocou de conta durante a carga

      if (athleteRes.status === "fulfilled") {
        const split = await splitAthletes(athleteRes.value.rows);
        if (!window.SF_AUTH_USER || window.SF_AUTH_USER.id !== loadUid) return;
        appState.athletes = split.active;
        appState.archivedAthletes = split.archived;
        scheduleAthletePhotoRenewal(loadUid);
        setModuleStatus("athletes", "ready", null);
      } else {
        appState.athletes = [];
        appState.archivedAthletes = [];
        setModuleStatus("athletes", "error", athleteRes.reason?.message || String(athleteRes.reason));
      }

      if (trainingRes.status === "fulfilled") {
        appState.trainings = trainingRes.value.rows.filter(row => !row.archived_at).map(mapTraining);
        appState.archivedTrainings = trainingRes.value.rows.filter(row => !!row.archived_at).map(mapTraining);
        setModuleStatus("trainings", "ready", null);
      } else {
        appState.trainings = [];
        appState.archivedTrainings = [];
        setModuleStatus("trainings", "error", trainingRes.reason?.message || String(trainingRes.reason));
      }

      if (attendanceRes.status === "fulfilled") {
        appState.attendance = convertAttendance(attendanceRes.value.rows);
        cloudAttendanceRows = attendanceRes.value.rows;
        appState.attendanceRows = attendanceRes.value.rows;
        setModuleStatus("attendance", "ready", null);
      } else {
        appState.attendance = {};
        cloudAttendanceRows = [];
        appState.attendanceRows = [];
        setModuleStatus("attendance", "error", attendanceRes.reason?.message || String(attendanceRes.reason));
      }

      if (gameRes.status === "fulfilled") {
        cloudGames = gameRes.value.rows.map(row => mapGame(row, !student));
        appState.games = cloudGames;
        setModuleStatus("games", "ready", null);
      } else {
        cloudGames = [];
        appState.games = [];
        setModuleStatus("games", "error", gameRes.reason?.message || String(gameRes.reason));
      }

      if (noticeRes.status === "fulfilled") {
        cloudNotices = noticeRes.value.rows.map(mapNotice);
        appState.notices = [...cloudNotices].reverse(); // cronológico p/ renderNotices (reverse)
        setModuleStatus("notices", "ready", null);
      } else {
        cloudNotices = [];
        appState.notices = [];
        setModuleStatus("notices", "error", noticeRes.reason?.message || String(noticeRes.reason));
      }

      // Sem nenhum módulo compartilhado confirmado (treinos, jogos e
      // comunicados falharam — típico de abrir sem internet), a nuvem
      // NÃO está pronta: nada de "sincronizado", nada de sf:cloud-loaded
      // com lista vazia virando base do sininho, e o Realtime principal
      // só liga na recarga de recuperação (retry agendado + "online").
      const coreFailed = [trainingRes, gameRes, noticeRes].every(r => r.status === "rejected");
      const failedModules = MODULE_NAMES.filter(name => window.SF_MODULE_STATUS[name]?.status === "error");
      window.SF_CLOUD_READY = !coreFailed;
      window.SF_CLOUD_NOTICES = cloudNotices;
      window.SF_CLOUD_TRAININGS = appState.trainings;
      syncEnhancements(appState);
      if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
      renderGamesContainerState();
      renderNoticesContainerState();
      if (window.sfUIv2?.refresh) window.sfUIv2.refresh();
      if (coreFailed) {
        banner("Sem conexão com o servidor agora. Confira a internet: o aplicativo tenta de novo sozinho e sincroniza quando a conexão voltar, sem precisar fechar e abrir.", "error");
        window.dispatchEvent(new CustomEvent("sf:cloud-failed", { detail: { message: "Sem conexão com o servidor.", failedModules } }));
        scheduleCloudRetry(loadUid);
        return;
      }
      if (failedModules.length) {
        // Carga parcial: parte confirmou, parte nao. Banner honesto e
        // nova tentativa sozinha (backoff) ate completar — nunca
        // "tudo sincronizado" com lista faltando.
        banner(`Carga parcial: ${failedModules.map(name => MODULE_LABELS[name] || name).join(", ")} ainda não confirmou na nuvem. O que aparece pode estar incompleto; o aplicativo tenta de novo sozinho.`, "error");
        scheduleCloudRetry(loadUid);
      } else cancelCloudRetry(true);
      if (failedModules.length) { /* banner de carga parcial acima */ }
      else if (truncatedTables().length) banner(`Dados sincronizados, mas estas listas passaram do limite de leitura e mostram só os registros mais recentes: ${truncatedTables().map(t => TRUNCATED_LABELS[t] || t).join(", ")}. Há registros mais antigos na nuvem.`, "error");
      else banner(`Dados sincronizados. ${student ? (account.athleteId ? "Você está vendo sua ficha e frequência, além dos conteúdos compartilhados." : "Sua conta está ativa. Agenda, jogos e comunicados compartilhados estão disponíveis; a ficha e a frequência aparecerão quando houver identificação.") : "Tudo sincronizado."}`, "success");
      // Globais já atualizados ANTES do evento: quem escuta (sininho)
      // lê a lista desta carga, nunca a vazia da tentativa anterior.
      window.SF_CLOUD_TRAININGS = appState.trainings;
      window.dispatchEvent(new CustomEvent("sf:cloud-loaded", { detail: { role: account.role, failedModules, truncated: truncatedTables() } }));
      startAllRealtime();
      checkTodayEvents();
    } catch (error) {
      if (!window.SF_AUTH_USER || window.SF_AUTH_USER.id !== loadUid) return; // conta nova não é limpa por erro da anterior
      window.SF_CLOUD_READY = false;
      appState.athletes = [];
      appState.trainings = [];
      appState.archivedAthletes = [];
      appState.archivedTrainings = [];
      appState.attendance = {};
      appState.attendanceRows = [];
      cloudAttendanceRows = [];
      cloudGames = [];
      appState.games = [];
      appState.notices = [];
      window.SF_CLOUD_NOTICES = [];
      window.SF_CLOUD_TRAININGS = [];
      MODULE_NAMES.forEach((m) => setModuleStatus(m, "error", error?.message || String(error)));
      if (window.sfEnhancements?.setCloudData) window.sfEnhancements.setCloudData({ trainings: [], games: [], notices: [], notifications: [] });
      if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
      window.dispatchEvent(new CustomEvent("sf:cloud-failed", { detail: { message: error?.message || "Falha de sincronização" } }));
      banner(failMessage(error, "Não foi possível carregar os dados do projeto. O aplicativo não mostrará dados antigos como se fossem atuais e tenta de novo sozinho quando a conexão voltar."), "error");
      console.error("Santa Força: falha ao carregar dados do Supabase", error);
      if (window.SF_AUTH_USER?.id === loadUid) scheduleCloudRetry(loadUid);
    } finally {
      busy = false;
    }
  }

  const MODULE_LABELS = { athletes: "atletas", trainings: "treinos", attendance: "chamada", games: "jogos", notices: "comunicados" };
  function requireAdmin(modules = []) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) throw new Error("Entre com a conta de administrador para publicar. Nenhum dado foi enviado.");
    if (!isAdmin()) throw new Error(`Somente o administrador pode publicar. Sua conta está como ${account.role === "student" ? "atleta" : (account.role || "sem papel definido")}; nenhum dado foi enviado.`);
    if (!window.SF_CLOUD_READY) throw new Error("Os dados do projeto ainda não foram carregados. Aguarde a sincronização e tente novamente; nenhum dado foi enviado.");
    // Carga parcial não libera escrita sobre elenco/lista incompleta:
    // cada gravação exige o(s) módulo(s) dela confirmado(s) na nuvem.
    const pending = modules.filter(name => window.SF_MODULE_STATUS[name]?.status !== "ready" || window.SF_LIST_TRUNCATED?.[name]);
    if (pending.length) {
      throw new Error(`A carga de ${pending.map(name => MODULE_LABELS[name] || name).join(", ")} ainda não foi confirmada na nuvem (carga parcial). Aguarde a sincronização completa e tente de novo; nada foi enviado para não gravar sobre uma lista incompleta.`);
    }
    return account; // dono capturado na origem p/ diario/cache pos-rede
  }

  // Idempotência de cadastro novo: o UUID nasce no cliente e fica no
  // dataset do formulário (form.reset() não apaga dataset) até o
  // Supabase confirmar. Se a resposta se perder (rede caiu depois de
  // gravar), a nova tentativa faz upsert pelo MESMO id e cai na mesma
  // linha em vez de duplicar. Só limpa após sucesso confirmado.
  const CLIENT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function newClientUuid() {
    try { return crypto.randomUUID(); }
    catch {
      return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
      });
    }
  }
  function pendingIdFor(form) {
    if (!form?.dataset) return newClientUuid();
    const owner = String(window.SF_AUTH_USER?.id || "");
    // Pendência de formulário é da conta que começou: troca de conta
    // (ou logout) descarta id/foto/tentativa em vez de reaproveitar.
    if (form.dataset.sfPendingOwner !== owner) {
      delete form.dataset.sfPendingId;
      delete form.dataset.sfPendingAttempted;
      delete form.dataset.sfPendingPhotoPath;
      delete form.dataset.sfPendingPhotoKey;
      delete form.dataset.sfPendingPhotoFor;
      form.dataset.sfPendingOwner = owner;
    }
    if (!CLIENT_UUID_RE.test(form.dataset.sfPendingId || "")) {
      form.dataset.sfPendingId = newClientUuid();
      delete form.dataset.sfPendingAttempted;
    }
    return form.dataset.sfPendingId;
  }
  function clearPendingId(form) {
    if (form?.dataset) {
      delete form.dataset.sfPendingId;
      delete form.dataset.sfPendingAttempted;
      delete form.dataset.sfPendingOwner;
    }
  }
  /* Anti-ressurreição fora da fila: na 1ª tentativa marca o formulário;
   * no reenvio, confere o servidor antes do upsert. Se o registro já
   * esteve na nuvem (diário) ou a tentativa anterior pode ter chegado
   * e agora ele não existe, outro ADM pode ter apagado — recriar em
   * silêncio é proibido. O id é descartado: salvar de novo, já avisado,
   * cria um registro novo de propósito. */
  function noteCreateFailure(form, error) {
    // Recusa com código do servidor = não gravou: retry livre.
    // Rede/timeout = pode ter gravado: mantém a marca anti-ressurreição.
    if (form?.dataset && error?.code && error.code !== "SF_TIMEOUT") {
      delete form.dataset.sfPendingAttempted;
    }
  }
  async function guardCreateRetry(table, form, pendingId, label) {
    if (!pendingId) return;
    const attempted = form?.dataset?.sfPendingAttempted === "1";
    if (attempted || window.SF_DATA?.wasApplied?.(table, pendingId)) {
      const rows = await window.SF_DATA.list(table, { filters: { id: pendingId }, limit: 1 });
      const existing = rows && rows[0];
      if (!existing) {
        clearPendingId(form);
        throw new Error(`Este ${label} não está mais na nuvem: ele pode ter sido apagado por outro administrador depois da tentativa anterior, então não foi recriado automaticamente. Confira a lista; se quiser cadastrar de novo, salve outra vez.`);
      }
      if (existing.archived_at) {
        clearPendingId(form);
        throw new Error(`Este ${label} foi arquivado por outro administrador depois da tentativa anterior e não foi desarquivado pelo reenvio. Desarquive pela lista de arquivados, se for o caso.`);
      }
    }
    if (form?.dataset) form.dataset.sfPendingAttempted = "1";
  }

  // Coluna ainda não criada no banco (migração pendente): o PostgREST
  // responde PGRST204/42703. Só essas colunas podem ser retiradas numa
  // segunda tentativa — e o ADM é avisado do que NÃO foi salvo.
  const OPTIONAL_ATHLETE_COLUMNS = ["weight_kg", "jersey_number", "archived_at"];
  function missingAthleteColumn(error) {
    const text = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`;
    const isMissing = error?.code === "PGRST204" || error?.code === "42703" ||
      /could not find the .* column|column .* does not exist/i.test(text);
    if (!isMissing) return null;
    return OPTIONAL_ATHLETE_COLUMNS.find(column => text.includes(column)) || "";
  }

  async function saveAthlete(form) {
    const ownerUid = String(requireAdmin(["athletes"])?.id || "");
    const id = $("athleteId").value;
    const name = $("athleteName").value.trim();
    if (!name) throw new Error("Informe o nome do atleta.");
    if (name.length > 100) throw new Error("O nome do atleta deve ter até 100 caracteres. Nada foi salvo.");
    if (($("athletePosition")?.value || "").trim().length > 60) throw new Error("A posição deve ter até 60 caracteres. Nada foi salvo.");
    if (($("athleteContact")?.value || "").trim().length > 60) throw new Error("O contato do responsável deve ter até 60 caracteres. Nada foi salvo.");
    if (($("athleteNotes")?.value || "").trim().length > 1200) throw new Error("As observações devem ter até 1200 caracteres. Nada foi salvo.");
    const jerseyRaw = ($("athleteJerseyNumber")?.value || "").trim();
    if (jerseyRaw && !/^\d{1,3}$/.test(jerseyRaw)) {
      throw new Error("O número da camisa deve ser um número inteiro entre 0 e 999.");
    }
    const birthDate = $("athleteAge")?.value || "";
    if (birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
      throw new Error("A data de nascimento está em formato inválido. Selecione novamente a data.");
    }
    if (birthDate) {
      const [by, bm, bd] = birthDate.split("-").map(Number);
      const bDate = new Date(Date.UTC(by, bm - 1, bd));
      const realDate = bDate.getUTCFullYear() === by && bDate.getUTCMonth() === bm - 1 && bDate.getUTCDate() === bd;
      if (!realDate || by < 1900) throw new Error("Confira a data de nascimento: ela não existe no calendário. Nada foi salvo.");
      if (birthDate > new Date().toISOString().slice(0, 10)) throw new Error("A data de nascimento não pode ser futura. Nada foi salvo.");
    }
    const numberOrNull = (elementId) => {
      const raw = ($(elementId)?.value || "").trim().replace(",", ".");
      if (!raw) return null;
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error("Confira altura e peso: use apenas números.");
      return value;
    };
    // Peso validado ANTES de subir foto/gravar (mesma faixa do CHECK da
    // coluna weight_kg): fora dela, nada é enviado e o formulário fica.
    const heightValue = numberOrNull("athleteHeight");
    const weightValue = numberOrNull("athleteWeight");
    if (heightValue != null && (heightValue < 80 || heightValue > 240)) {
      throw new Error("A altura deve estar entre 80 e 240 cm. Confira a altura digitada; nada foi salvo.");
    }
    if (weightValue != null && (weightValue < 20 || weightValue > 250)) {
      throw new Error("O peso deve estar entre 20 e 250 kg. Confira o peso digitado; nada foi salvo.");
    }
    // Atleta NOVO (sem id): UUID do cliente estável no formulário para
    // upsert idempotente. Edição e desarquivamento não passam por aqui.
    const pendingId = id ? null : pendingIdFor(form);
    if (!id) {
      // Capacidade: só barra com limite CONHECIDO (SF_PROJECT_SETTINGS
      // publicado pela leitura das configurações). Limite desconhecido
      // não vira chute: o cadastro segue e quem decide é o servidor.
      const limit = window.SF_PROJECT_SETTINGS?.athleteLimit;
      const appState = state();
      const knownActive = Array.isArray(appState?.athletes)
        ? appState.athletes.filter(a => !a.archivedAt)
        : null;
      // Retry do MESMO cadastro (pendingId já conhecido no elenco ou nos
      // arquivados) não é atleta novo: não barra pelo próprio registro.
      const isRetryOfKnown = knownActive?.some(a => a.id === pendingId) ||
        (Array.isArray(appState?.archivedAthletes) && appState.archivedAthletes.some(a => a.id === pendingId));
      if (!isRetryOfKnown && typeof limit === "number" && Number.isFinite(limit) && limit > 0 &&
          knownActive && knownActive.length >= limit) {
        throw new Error(`Limite de atletas atingido: o projeto permite ${limit} atleta(s) ativo(s) e já há ${knownActive.length} no elenco. Arquive um atleta ou aumente a capacidade nas configurações antes de cadastrar um novo. Nada foi salvo.`);
      }
    }
    if (!id) await guardCreateRetry("athletes", form, pendingId, "atleta");
    const photoFile = $("athletePhoto")?.files?.[0] || null;
    let photoPath = null;
    if (photoFile) {
      if (!["image/jpeg","image/png","image/webp"].includes(photoFile.type) || photoFile.size > 2 * 1024 * 1024) {
        throw new Error("A foto deve ser JPG, PNG ou WEBP e ter no máximo 2 MB.");
      }
      // SF_DATA.uploadPrivate não aceita caminho determinístico (gera
      // data+uid+nome e não faz upsert no storage), então a tentativa
      // repetida reaproveita o caminho já enviado para ESTE cadastro e
      // ESTE arquivo, em vez de subir a foto de novo a cada retry.
      const photoKey = `${photoFile.name}|${photoFile.size}|${photoFile.lastModified || ""}|${photoFile.type}`;
      const photoFor = id || pendingId;
      if (form?.dataset?.sfPendingPhotoPath && form.dataset.sfPendingPhotoKey === photoKey &&
          form.dataset.sfPendingPhotoFor === photoFor) {
        photoPath = form.dataset.sfPendingPhotoPath;
      } else {
        const uploaded = await window.SF_DATA.uploadPrivate(photoFile, "athlete-photos");
        photoPath = uploaded.path;
        if (form?.dataset) {
          form.dataset.sfPendingPhotoPath = photoPath;
          form.dataset.sfPendingPhotoKey = photoKey;
          form.dataset.sfPendingPhotoFor = photoFor;
        }
      }
    }
    // TODOS os campos do formulário. Campo ausente do DOM (nascimento,
    // categoria e modalidade são injetados por sf-v224-repair.js) não entra
    // no payload: assim editar a ficha nunca apaga o valor já gravado.
    const payload = {
      ...(pendingId ? { id: pendingId } : {}),
      name,
      height: heightValue,
      weight_kg: weightValue,
      jersey_number: jerseyRaw === "" ? null : Number(jerseyRaw),
      position: $("athletePosition").value.trim() || null,
      contact: $("athleteContact").value.trim() || null,
      notes: $("athleteNotes").value.trim() || null
    };
    if ($("athleteAge")) payload.birth_date = birthDate || null;
    if ($("athleteCategory")) payload.category = $("athleteCategory").value.trim() || null;
    if ($("athleteModality")) payload.modality = $("athleteModality").value.trim() || "Basquete";
    if (photoPath) payload.photo_path = photoPath;
    // O que o ADM digitou nas colunas opcionais, para saber depois se a
    // migração ausente realmente descartou algum valor informado.
    const attemptedOptional = { weight_kg: payload.weight_kg, jersey_number: payload.jersey_number };
    const dropped = [];
    let saved = null;
    for (;;) {
      try {
        saved = id
          ? await window.SF_DATA.update("athletes", id, payload)
          : await window.SF_DATA.upsert("athletes", payload, "id");
        break;
      } catch (error) {
        noteCreateFailure(form, error);
        const column = missingAthleteColumn(error);
        if (column === null || (column && !(column in payload))) throw error;
        // Sem identificar a coluna, retira as opcionais restantes de uma vez.
        const remove = column ? [column] : OPTIONAL_ATHLETE_COLUMNS.filter(c => c in payload);
        if (!remove.length) throw error;
        remove.forEach(c => { delete payload[c]; dropped.push(c); });
      }
    }
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("A gravação da ficha não foi confirmada. Confira se você entrou como administrador e tente de novo; nada foi dado como salvo.");
    }
    if (pendingId) window.SF_DATA?.rememberApplied?.("athletes", pendingId, ownerUid); // diario do dono original, mesmo se a conta trocou na rede
    // Refresh direcionado: loadCloudState retorna em silêncio se já houver
    // carga em andamento (busy) e a lista ficava com os valores antigos.
    try { await refreshCloudAthletes(); }
    catch (error) { console.warn("Ficha salva, mas a lista não atualizou", error); }
    const droppedWithValue = dropped.filter(c => attemptedOptional[c] != null);
    if (droppedWithValue.length) {
      // Peso/camisa digitados NÃO foram salvos (migração ausente): NÃO
      // fechar nem limpar o formulário — o que foi digitado fica na
      // tela e o pendingId continua, para salvar de novo na MESMA
      // ficha depois da migração, sem duplicar o atleta.
      const labels = { weight_kg: "peso", jersey_number: "número da camisa", archived_at: "arquivamento" };
      const message = `Ficha salva parcialmente, mas ${droppedWithValue.map(c => labels[c] || c).join(" e ")} NÃO foi salvo ainda. O formulário ficou aberto com o que você digitou: toque em salvar de novo nesta mesma ficha daqui a pouco.`;
      banner(message, "error");
      toast(message);
      return;
    }
    clearPendingId(form);
    if (form?.dataset) {
      delete form.dataset.sfPendingPhotoPath;
      delete form.dataset.sfPendingPhotoKey;
      delete form.dataset.sfPendingPhotoFor;
    }
    $("athleteDialog").close();
    form.reset();
    banner("Ficha do atleta salva.", "success");
  }

  async function setAthleteArchived(id, archived) {
    requireAdmin(["athletes"]);
    const appState = state();
    const item = (archived ? appState?.athletes : appState?.archivedAthletes)?.find(a => a.id === id);
    if (archived && !(await sfConfirm(`Arquivar o cadastro de ${item?.name || "atleta"}? O registro e o histórico de frequência ficarão preservados e poderão ser desarquivados.`))) return;
    if (!archived) {
      // Desarquivar ocupa vaga: mesma regra do cadastro novo e do
      // servidor (limite nulo/0 = sem limite; conta só ativos). Avisa
      // em pt-BR antes de tentar, sem gastar a ida ao Supabase.
      const limit = window.SF_PROJECT_SETTINGS?.athleteLimit;
      const activeCount = Array.isArray(appState?.athletes)
        ? appState.athletes.filter(a => !a.archivedAt).length
        : null;
      if (typeof limit === "number" && Number.isFinite(limit) && limit > 0 &&
          activeCount != null && activeCount >= limit) {
        throw new Error(`Não foi possível desarquivar ${item?.name || "o atleta"}: o projeto já tem ${activeCount} atleta(s) ativo(s), que é o limite de ${limit}. Arquive outro atleta ou aumente a capacidade nas configurações e tente de novo. Nada foi alterado.`);
      }
    }
    try {
      const updated = await window.SF_DATA.update("athletes", id, { archived_at: archived ? new Date().toISOString() : null });
      // Retorno vazio = nenhuma linha alterada (RLS/id inexistente):
      // erro em pt-BR, nunca sucesso falso.
      if (!updated || (Array.isArray(updated) && !updated.length)) {
        throw new Error(archived
          ? "Não foi possível arquivar o atleta: a alteração não foi confirmada. Confira sua conta de administrador e tente de novo; nada foi arquivado."
          : "Não foi possível desarquivar o atleta: a alteração não foi confirmada. Confira sua conta de administrador e tente de novo; nada foi alterado.");
      }
    } catch (error) {
      if (missingAthleteColumn(error) !== null) {
        throw new Error("Arquivar ainda não é possível neste momento. Nenhum dado foi alterado; tente de novo mais tarde.");
      }
      // Trava de capacidade do servidor (outro ADM ocupou a vaga entre a
      // checagem daqui e a gravação): mensagem amigável em pt-BR, sem
      // expor o erro cru do banco.
      if (/capacidade do projeto atingida/i.test(String(error?.message || ""))) {
        throw new Error(archived
          ? "Não foi possível arquivar: a capacidade do projeto foi atingida. Atualize a lista e tente de novo; nada foi alterado."
          : `Não foi possível desarquivar ${item?.name || "o atleta"}: a capacidade do projeto já foi atingida por atletas ativos. Arquive outro atleta ou aumente a capacidade nas configurações e tente de novo. Nada foi alterado.`);
      }
      throw error;
    }
    try { await refreshCloudAthletes(); }
    catch (error) { console.warn("Arquivamento salvo, mas a lista não atualizou", error); }
    banner(archived ? "Atleta arquivado. Histórico preservado; desarquive na lista de arquivados." : "Atleta desarquivado e de volta ao elenco.", "success");
    toast(archived ? "Atleta arquivado." : "Atleta desarquivado.");
  }

  // Apagar atleta ARQUIVADO de verdade (só ADM, só arquivado).
  // SF_DATA.remove usa .select() e lança erro se 0 linhas saírem (RLS ou
  // id inexistente): o cartão só sai da tela depois dessa confirmação do
  // servidor, via refreshCloudAthletes. Em erro, a mensagem é honesta e
  // nada muda na lista. A conta de login NÃO é apagada: profiles.athlete_id
  // vira null (ON DELETE SET NULL) e auth/profiles ficam intactos.
  const deletingArchivedAthletes = new Set();
  async function deleteArchivedAthlete(id, button) {
    const account = window.SF_AUTH_USER;
    if (account?.demo) {
      throw new Error("Demonstração somente leitura: atletas arquivados não podem ser apagados aqui. Nada foi apagado.");
    }
    if (!account) {
      throw new Error("Sem conta conectada não é possível apagar atleta arquivado. Entre com a conta de administrador; nada foi apagado.");
    }
    if (!isAdmin()) {
      throw new Error("Somente o administrador pode apagar atleta arquivado. Nada foi apagado.");
    }
    requireAdmin();
    const appState = state();
    const item = (appState?.archivedAthletes || []).find(a => a.id === id);
    if (!item) {
      throw new Error((appState?.athletes || []).some(a => a.id === id)
        ? "Só atleta arquivado pode ser apagado. Arquive o cadastro primeiro; nada foi apagado."
        : "Este atleta arquivado não está mais na lista. Atualize a tela; nada foi apagado.");
    }
    if (deletingArchivedAthletes.has(id)) {
      toast("Este atleta já está sendo apagado. Aguarde a confirmação do servidor.");
      return;
    }
    if (typeof window.sfConfirm !== "function") {
      throw new Error("Confirmação indisponível agora. Recarregue o aplicativo e tente de novo; nada foi apagado.");
    }
    const confirmed = await window.sfConfirm(
      `Apagar para sempre o perfil arquivado de ${item.name || "atleta"}? Isso apaga a ficha e todo o histórico dele (chamadas, estatísticas, avaliações e lembretes) e não tem volta. A conta de login da pessoa não é apagada; ela só perde o vínculo com esta ficha.`,
      { title: "Apagar atleta arquivado", confirmText: "Apagar para sempre", cancelText: "Cancelar", danger: true, alwaysConfirm: true }
    ).catch(() => false);
    if (!confirmed) return;
    deletingArchivedAthletes.add(id);
    if (button) { button.disabled = true; button.textContent = "Apagando..."; }
    try {
      try {
        if (window.SF_AUTH_USER?.id !== account.id || !isAdmin()) throw new Error("A conta mudou durante a confirmação. Nada foi apagado.");
        const fresh = await window.SF_DATA.list("athletes", { select: "id,archived_at", filters: { id }, limit: 1 });
        if (!fresh?.[0]?.archived_at) throw new Error("Este atleta não está mais arquivado no servidor. Nada foi apagado; atualize a lista.");
        if (window.SF_AUTH_USER?.id !== account.id || !isAdmin()) throw new Error("A conta mudou durante a conferência. Nada foi apagado.");
        await window.SF_DATA.remove("athletes", id);
      } catch (error) {
        // Antes da MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql, a FK de
        // attendance é RESTRICT: quem tem chamada não apaga. Avisa em
        // pt-BR, sem fingir sucesso; o cartão permanece na lista.
        if (error?.code === "23503" || /foreign key constraint/i.test(String(error?.message || ""))) {
          throw new Error("Não foi possível apagar: o servidor ainda bloqueia a exclusão de quem tem chamada registrada. A atualização do servidor para apagar arquivado ainda precisa ser aplicada. Nada foi apagado e o cartão continua na lista.");
        }
        throw new Error(`Não foi possível apagar o atleta arquivado: ${error?.message || "o servidor não confirmou a exclusão."} Nada foi apagado e o cartão continua na lista.`);
      }
      // Servidor confirmou a exclusão: só agora a lista é recarregada.
      try {
        await refreshCloudAthletes();
      } catch (refreshError) {
        console.warn("Atleta apagado, mas a lista não recarregou", refreshError);
        const current = state();
        if (current) {
          current.archivedAthletes = (current.archivedAthletes || []).filter(a => a.id !== id);
          renderSharedViews();
        }
        banner("Perfil arquivado apagado para sempre. A lista não recarregou agora; atualize a tela para conferir. A conta de login da pessoa não foi apagada.", "success");
        toast("Perfil arquivado apagado para sempre.");
        return;
      }
      banner("Perfil arquivado apagado para sempre. A conta de login da pessoa não foi apagada.", "success");
      toast("Perfil arquivado apagado para sempre.");
    } finally {
      deletingArchivedAthletes.delete(id);
      if (button && button.isConnected) { button.disabled = false; button.textContent = "Apagar"; }
    }
  }

  async function saveTraining(form) {
    const ownerUid = String(requireAdmin(["trainings"])?.id || "");
    const id = $("trainingId").value;
    const name = $("trainingName").value.trim();
    const date = $("trainingDate").value;
    if (!name || !date) throw new Error("Informe o nome e a data do treinamento.");
    if (name.length > 80) throw new Error("O nome do treinamento deve ter até 80 caracteres. Nada foi salvo.");
    if (($("trainingPlace")?.value || "").trim().length > 100) throw new Error("O local deve ter até 100 caracteres. Nada foi salvo.");
    if (($("trainingFocus")?.value || "").trim().length > 300) throw new Error("O foco deve ter até 300 caracteres. Nada foi salvo.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("A data está em formato inválido. Selecione novamente a data do treinamento.");
    const pendingId = id ? null : pendingIdFor(form);
    if (!id) await guardCreateRetry("trainings", form, pendingId, "treinamento");
    const payload = {
      ...(pendingId ? { id: pendingId } : {}),
      title: name,
      training_date: date,
      training_time: $("trainingTime").value || null,
      place: $("trainingPlace").value.trim() || null,
      focus: $("trainingFocus").value.trim() || null
      // Sem archived_at: editar nunca desarquiva; desarquivar é ação
      // explícita na lista de arquivados.
    };
    let saved;
    try {
      saved = id
        ? await window.SF_DATA.update("trainings", id, payload)
        : await window.SF_DATA.upsert("trainings", payload, "id");
    } catch (error) { noteCreateFailure(form, error); throw error; }
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("A gravação do treinamento não foi confirmada. Confira se você entrou como administrador e tente de novo; nada foi dado como salvo.");
    }
    if (pendingId) window.SF_DATA?.rememberApplied?.("trainings", pendingId, ownerUid); // diario do dono original, mesmo se a conta trocou na rede
    // Refresh direcionado: não apaga o estado nem depende de loadCloudState,
    // que retorna em silêncio se já houver uma carga em andamento (busy).
    try { await refreshCloudTrainings(); }
    catch (error) { console.warn("Treino salvo, mas a lista não atualizou", error); }
    clearPendingId(form);
    $("trainingDialog").close();
    form.reset();
    banner("Treinamento publicado e disponível na agenda do projeto.", "success");
    toast(id ? "Treinamento atualizado no calendário." : "Treinamento publicado no calendário.");
  }

  async function archiveTraining(id) {
    requireAdmin(["trainings"]);
    const item = state()?.trainings.find(training => training.id === id);
    if (!item || !(await sfConfirm(`Arquivar “${item.name}”? O histórico de frequência será preservado.`))) return;
    const updated = await window.SF_DATA.update("trainings", id, { archived_at: new Date().toISOString() });
    // Retorno vazio = nenhuma linha alterada: erro, sem sucesso falso.
    if (!updated || (Array.isArray(updated) && !updated.length)) {
      throw new Error("Não foi possível arquivar o treinamento: a alteração não foi confirmada. Confira sua conta de administrador e tente de novo; nada foi arquivado.");
    }
    try { await refreshCloudTrainings(); } catch (error) { console.warn("Treino arquivado, mas a lista não atualizou", error); }
    banner("Treinamento arquivado. O histórico de chamadas foi preservado.", "success");
  }

  async function unarchiveTraining(id) {
    requireAdmin(["trainings"]);
    const item = (state()?.archivedTrainings || []).find(training => training.id === id);
    if (!item) throw new Error("Treinamento arquivado não encontrado na lista atual. Recarregue e tente de novo.");
    const updated = await window.SF_DATA.update("trainings", id, { archived_at: null });
    if (!updated || (Array.isArray(updated) && !updated.length)) {
      throw new Error("Não foi possível desarquivar o treinamento: o Supabase não confirmou a alteração. Nada foi alterado.");
    }
    try { await refreshCloudTrainings(); } catch (error) { console.warn("Treino desarquivado, mas a lista não atualizou", error); }
    banner("Treinamento desarquivado e de volta à agenda.", "success");
    toast("Treinamento desarquivado.");
  }

  async function saveAttendance(button) {
    requireAdmin(["athletes","trainings","attendance"]);
    const trainingId = $("attendanceTraining")?.value;
    const athleteId = button.dataset.athlete;
    if (!trainingId || !athleteId) throw new Error("Selecione um treinamento e um atleta.");
    const status = button.dataset.mark === "presente" ? "present" : "absent";
    button.disabled = true;
    try {
      await window.SF_DATA.upsert("attendance", {
        training_id: trainingId,
        athlete_id: athleteId,
        status,
        marked_by: window.SF_AUTH_USER.id
      }, "training_id,athlete_id");
      await loadCloudState();
    } finally { button.disabled = false; }
  }

  async function clearAttendance() {
    requireAdmin(["trainings","attendance"]);
    const trainingId = $("attendanceTraining")?.value;
    if (!trainingId) return;
    if (!(await sfConfirm("Remover todos os registros desta chamada? Esta ação não poderá ser desfeita."))) return;
    await window.SF_DATA.removeWhere("attendance", { training_id: trainingId });
    await loadCloudState();
  }

  async function saveNotice(form) {
    requireAdmin(["notices"]);
    const authUserId = window.SF_AUTH_USER?.id;
    // published_by é uuid FK para auth.users: sem UUID válido o INSERT é
    // recusado pelo banco — falhar aqui, com erro visível no formulário.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(authUserId || "")) {
      throw new Error("Sua sessão não tem um identificador de usuário válido para assinar o comunicado (published_by). Saia e entre novamente com a conta de administrador.");
    }
    const title = $("noticeTitle").value.trim();
    const body = $("noticeBody").value.trim();
    if (!title || !body) throw new Error("Preencha o título e a mensagem do comunicado.");
    if (title.length > 90) throw new Error("O título do comunicado deve ter até 90 caracteres. Nada foi salvo.");
    if (body.length > 800) throw new Error("A mensagem do comunicado deve ter até 800 caracteres. Nada foi salvo.");
    const id = form.dataset.editId;
    // Schema public.notices: title, body, published_at (default now()),
    // published_by. Na edição preserva o autor/data originais.
    const pendingId = id ? null : pendingIdFor(form);
    if (!id) await guardCreateRetry("notices", form, pendingId, "comunicado");
    const payload = id ? { title, body } : { id: pendingId, title, body, published_by: authUserId };
    let saved;
    try {
      saved = id
        ? await window.SF_DATA.update("notices", id, payload)
        : await window.SF_DATA.upsert("notices", payload, "id");
    } catch (error) { noteCreateFailure(form, error); throw error; }
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("A publicação do comunicado não foi confirmada. Confira se você entrou como administrador e tente de novo; nada foi dado como salvo.");
    }
    if (pendingId) window.SF_DATA?.rememberApplied?.("notices", pendingId, authUserId); // diario do dono original
    // Refresh direcionado em vez de loadCloudState: este retorna em silêncio
    // se já houver carga em andamento (busy), e o aviso sumia da tela mesmo
    // tendo sido gravado. Falha aqui não desfaz a publicação já confirmada.
    let refreshed = true;
    try { await refreshCloudNotices(); }
    catch (error) { refreshed = false; console.warn("Comunicado publicado, mas a lista não atualizou", error); }
    clearPendingId(form);
    $("noticeDialog").close();
    form.reset();
    delete form.dataset.editId;
    if (refreshed) {
      banner(id ? "Comunicado atualizado e visível para os atletas." : "Comunicado publicado e visível para os atletas.", "success");
      toast(id ? "Comunicado atualizado." : "Comunicado publicado.");
    } else {
      banner("Comunicado publicado, mas a lista não atualizou neste aparelho. Reabra a tela de comunicados para conferir.", "error");
      toast("Comunicado publicado; lista não atualizada.");
    }
  }

  async function deleteNotice(id) {
    requireAdmin(["notices"]);
    if (!(await sfConfirm("Excluir este comunicado publicado?"))) return;
    await window.SF_DATA.remove("notices", id);
    try { await refreshCloudNotices(); } catch (error) { console.warn("Comunicado excluído, mas a lista não atualizou", error); }
    toast("Comunicado excluído.");
  }

  async function saveGame(form) {
    const ownerUid = String(requireAdmin(["games"])?.id || "");
    const id = form.dataset.editId;
    const opponent = $("gameOpponent").value.trim();
    const date = $("gameDate").value;
    if (!opponent || !date) throw new Error("Informe o adversário e a data do jogo.");
    if (opponent.length > 80) throw new Error("O adversário deve ter até 80 caracteres. Nada foi salvo.");
    if (($("gamePlace")?.value || "").trim().length > 100) throw new Error("O local deve ter até 100 caracteres. Nada foi salvo.");
    const roster = $("gameRoster").value.trim();
    if (roster.length > 500) throw new Error("A lista de convocados deve ter até 500 caracteres. Nada foi salvo.");
    const scoreCheck = [["gameUs", "Pontos Santa Força"], ["gameThem", "Pontos adversário"]];
    for (const [scoreId, scoreLabel] of scoreCheck) {
      const rawScore = ($(scoreId)?.value || "").trim();
      if (rawScore !== "" && (!/^\d+$/.test(rawScore) || Number(rawScore) > 300)) {
        throw new Error(`${scoreLabel}: use um número inteiro entre 0 e 300. Nada foi salvo.`);
      }
    }
    const pendingId = id ? null : pendingIdFor(form);
    if (!id) await guardCreateRetry("games", form, pendingId, "jogo");
    const payload = {
      ...(pendingId ? { id: pendingId } : {}),
      opponent,
      game_date: date,
      game_time: $("gameTime").value || null,
      place: $("gamePlace").value.trim() || null,
      home_score: $("gameUs").value === "" ? null : Number($("gameUs").value),
      away_score: $("gameThem").value === "" ? null : Number($("gameThem").value),
      roster: roster ? roster.split(",").map(value => value.trim()).filter(Boolean) : []
    };
    let saved;
    try {
      saved = id
        ? await window.SF_DATA.update("games", id, payload)
        : await window.SF_DATA.upsert("games", payload, "id");
    } catch (error) { noteCreateFailure(form, error); throw error; }
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("A gravação do jogo não foi confirmada. Confira se você entrou como administrador e tente de novo. Nada foi dado como salvo.");
    }
    if (pendingId) window.SF_DATA?.rememberApplied?.("games", pendingId, ownerUid); // diario do dono original, mesmo se a conta trocou na rede
    clearPendingId(form);
    $("gameDialog").close();
    form.reset();
    delete form.dataset.editId;
    await loadCloudState();
  }

  async function deleteGame(id) {
    requireAdmin(["games"]);
    if (!(await sfConfirm("Excluir este jogo do calendário compartilhado?"))) return;
    await window.SF_DATA.remove("games", id);
    await loadCloudState();
  }

  async function finishLiveGame() {
    const ownerUid = String(requireAdmin(["games"])?.id || "");
    let match = null;
    const liveKey = `sf-live-match:${encodeURIComponent(ownerUid)}`;
    try { match = JSON.parse(localStorage.getItem(liveKey) || "null"); } catch { /* estado inválido */ }
    if (match?.ownerUid && String(match.ownerUid) !== String(window.SF_AUTH_USER?.id || "")) match = null;
    if (!match || !match.opponent || !match.date) throw new Error("Não existe uma partida válida em andamento para finalizar.");
    const payload = {
      opponent: String(match.opponent).trim(),
      game_date: match.date,
      game_time: null,
      place: match.place ? String(match.place).trim() : null,
      home_score: Number.isFinite(Number(match.home)) ? Number(match.home) : null,
      away_score: Number.isFinite(Number(match.away)) ? Number(match.away) : null,
      roster: []
    };
    if (!payload.opponent || !payload.game_date) throw new Error("Adversário e data são obrigatórios.");
    if (!match.gameId) throw new Error("Este placar não está vinculado a um evento do calendário. Cancele e inicie a partida selecionando um evento.");
    await window.SF_DATA.update("games", match.gameId, {
      home_score: payload.home_score,
      away_score: payload.away_score,
      status: "Encerrada"
    });
    localStorage.removeItem(liveKey); // cache do dono capturado, nao da conta nova
    if (String(window.SF_AUTH_USER?.id || "") !== ownerUid) return; // trocou: nao recarrega/avisa na conta nova
    await loadCloudState();
    window.sfModulesV21?.render?.("live-score");
    banner("Resultado atualizado no evento original do calendário. Nenhuma partida duplicada foi criada.", "success");
  }

  function showFormError(form, error) {
    const dialog = form?.closest("dialog");
    if (!dialog) return;
    let box = dialog.querySelector("[data-sf-form-error]");
    if (!box) {
      box = document.createElement("div");
      box.setAttribute("data-sf-form-error", "");
      box.setAttribute("role", "alert");
      box.setAttribute("aria-live", "assertive");
      box.style.cssText = "display:block;margin:10px 0;padding:12px;border:1px solid #a94b4b;border-radius:10px;background:#321b1b;color:#ffd0cc;font-size:13px;line-height:1.45;overflow-wrap:anywhere";
      const submit = form.querySelector('[type="submit"]');
      if (submit?.parentElement) submit.parentElement.insertBefore(box, submit);
      else form.appendChild(box);
    }
    box.textContent = `Não foi possível salvar: ${error?.message || String(error || "Erro desconhecido")}`;
    box.hidden = false;
    if (typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
  }

  function runSafely(action, form = null) {
    return Promise.resolve().then(action).catch(error => {
      console.error("Santa Força: operação Supabase não concluída", error);
      if (form) showFormError(form, error);
      banner(failMessage(error, "A operação não foi confirmada."), "error");
      toast(failMessage(error, "A operação não foi confirmada."));
      return false;
    });
  }

  // Intercepta os formulários antes dos handlers legados locais. Nenhum sucesso é
  // informado enquanto o Supabase não confirmar a gravação.
  document.addEventListener("submit", event => {
    const form = event.target;
    const handlers = {
      athleteForm: saveAthlete,
      trainingForm: saveTraining,
      noticeForm: saveNotice,
      gameForm: saveGame
    };
    const handler = form && handlers[form.id];
    if (!handler) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!window.SF_CLOUD_READY) {
      const error = new Error("A conexão com a sua conta ainda não está pronta (ou a sincronização falhou). Aguarde o aviso de dados sincronizados e tente novamente; nada foi publicado.");
      showFormError(form, error);
      banner(error.message, "error");
      toast(error.message);
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    const oldError = form.querySelector("[data-sf-form-error]");
    if (oldError) oldError.remove();
    if (submit) submit.disabled = true;
    runSafely(() => handler(form), form).finally(() => { if (submit) submit.disabled = false; });
  }, true);

  // Ações da lista também usam a base remota. Arquivar atleta grava
  // archived_at (histórico preservado, FK intacta) e desarquivar limpa a
  // coluna; apagar arquivado exclui a linha de athletes (só ADM, só
  // arquivado). Sem conta conectada, os handlers locais do index.html
  // cuidam — no apagar, eles apenas avisam o bloqueio, sem apagar nada.
  document.addEventListener("click", event => {
    const target = event.target;
    const athleteDelete = target.closest?.("[data-delete-athlete]");
    const athleteRestore = target.closest?.("[data-restore-athlete]");
    const athleteDeleteArchived = target.closest?.("[data-delete-archived-athlete]");
    const trainingDelete = target.closest?.("[data-delete-training]");
    const trainingRestore = target.closest?.("[data-restore-training]");
    const mark = target.closest?.("[data-mark]");
    const clear = target.closest?.("#clearCall");
    const noticeDelete = target.closest?.("[data-del-notice]");
    const gameDelete = target.closest?.("[data-del-game]");
    const liveFinish = target.closest?.('[data-sf-action="finish-live"]');

    if ((athleteDelete || athleteRestore || athleteDeleteArchived) && !window.SF_AUTH_USER) return; // modo local
    const action = athleteDeleteArchived ? () => deleteArchivedAthlete(athleteDeleteArchived.dataset.deleteArchivedAthlete, athleteDeleteArchived)
      : athleteDelete ? () => setAthleteArchived(athleteDelete.dataset.deleteAthlete, true)
      : athleteRestore ? () => setAthleteArchived(athleteRestore.dataset.restoreAthlete, false)
      : trainingDelete ? () => archiveTraining(trainingDelete.dataset.deleteTraining)
      : trainingRestore ? () => unarchiveTraining(trainingRestore.dataset.restoreTraining)
      : mark ? () => saveAttendance(mark)
      : clear ? () => clearAttendance()
      : noticeDelete ? () => deleteNotice(noticeDelete.dataset.delNotice)
      : gameDelete ? () => deleteGame(gameDelete.dataset.delGame)
      : liveFinish ? () => finishLiveGame()
      : null;
    if (action) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (athleteDeleteArchived && window.SF_AUTH_USER?.demo) {
        const message = "Demonstração somente leitura: atletas arquivados não podem ser apagados aqui. Nada foi apagado.";
        banner(message, "error");
        toast(message);
        return;
      }
      if (!window.SF_CLOUD_READY) {
        banner("A conexão com a sua conta ainda não está pronta. A ação não foi salva neste aparelho.", "error");
        toast("A conexão ainda não está pronta. Nada foi salvo.");
        return;
      }
      runSafely(action);
    }
  }, true);

  window.addEventListener("sf:app-auth-ready", loadCloudState);
  // Recuperação do núcleo: a volta da internet recarrega os dados e
  // liga o Realtime principal mesmo se o app abriu offline (antes, só
  // os módulos ouviam "online" e o núcleo ficava morto). Debounce
  // curto coalesce o liga/desliga da conexão; recoverCloudCore ignora
  // quem está deslogado/demonstração e não recarrega o que já está pronto.
  window.addEventListener("online", () => {
    clearTimeout(cloudOnlineTimer);
    cloudOnlineTimer = setTimeout(() => { cloudOnlineTimer = null; recoverCloudCore(); }, 250);
    cloudOnlineTimer?.unref?.();
  });
  // Volta do cache de navegação / aba visível de novo (celular que
  // dormiu offline): se a nuvem nunca confirmou, tenta de novo — com
  // trava de tempo para não virar rajada a cada troca de aba.
  const recoverIfStale = () => {
    if (!window.SF_CLOUD_READY && Date.now() - lastCloudAttemptAt >= 4000) recoverCloudCore();
  };
  window.addEventListener("pageshow", event => { if (event.persisted) recoverIfStale(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) recoverIfStale(); });
  window.addEventListener("sf:signed-out", () => {
    clearTimeout(athletePhotoTimer);
    window.SF_CLEAR_FORM_PENDINGS?.();
    stopAllRealtime();
    cancelCloudRetry(true);
    clearTimeout(cloudOnlineTimer); cloudOnlineTimer = null;
    delete window.SF_PROJECT_SETTINGS;
    window.SF_CLOUD_TRAININGS = [];
    window.SF_CLOUD_READY = false;
    // Lembretes da conta anterior não ficam atrás da tela de login:
    // limpa e avisa a central para o contador do sininho zerar.
    window.SF_REMINDERS = [];
    MODULE_NAMES.forEach((m) => setModuleStatus(m, "loading", null));
    cloudAttendanceRows = []; cloudGames = []; cloudNotices = [];
    window.SF_CLOUD_NOTICES = [];
    const appState = state();
    if (appState) {
      appState.athletes = []; appState.trainings = []; appState.archivedAthletes = [];
      appState.archivedTrainings = []; appState.attendance = {}; appState.attendanceRows = []; cloudAttendanceRows = []; cloudGames = []; appState.games = []; appState.notices = [];
      window.SF_CLOUD_NOTICES = [];
      if (window.sfEnhancements?.setCloudData) window.sfEnhancements.setCloudData({ trainings: [], games: [], notices: [], notifications: [] });
      if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
    }
    window.dispatchEvent(new CustomEvent("sf:reminders-updated", { detail: { count: 0 } }));
    banner("Entre com sua conta para carregar os dados do projeto.", "info");
  });

  const style = document.createElement("style");
  style.textContent = `
    .cloud-state-banner{margin:0 0 16px;padding:12px 14px;border:1px solid #b8020a;border-radius:12px;background:#111111;color:#ffffff;font-size:12px;line-height:1.5;overflow-wrap:anywhere}
    .cloud-state-banner[data-kind="success"]{border-color:#356b51;background:#14251d;color:#bde7cd}
    .cloud-state-banner[data-kind="error"]{border-color:#754040;background:#2b1919;color:#ffc7c0}
    .cloud-state-banner[hidden]{display:none!important}
    body.sf-role-student #page-games [data-edit-game],body.sf-role-student #page-games [data-del-game]{display:none!important}
    .dashboard-personal-attendance{display:grid;gap:8px;margin-top:14px}
    .personal-attendance-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;background:#111111;border:1px solid #333333;border-radius:10px}
    .personal-attendance-row span{display:grid;gap:3px;min-width:0}
    .personal-attendance-row b{font-size:12px;overflow-wrap:anywhere}
    .personal-attendance-row small{color:#b8b8b8;font-size:10px}
    .personal-attendance-row strong{font-size:11px;color:#ff6b6b;white-space:nowrap}
    .personal-attendance-row strong[data-status="absent"]{color:#efa1a1}
  `;
  document.head.append(style);
  window.SF_CLOUD_APP = Object.freeze({
    reload: loadCloudState,
    isReady: () => !!window.SF_CLOUD_READY,
    // Refreshes direcionados (os mesmos que o Realtime dispara), para outras
    // telas relerem uma tabela sem recarregar o estado inteiro.
    refresh: Object.freeze({
      notices: refreshCloudNotices,
      trainings: refreshCloudTrainings,
      athletes: refreshCloudAthletes,
      attendance: refreshCloudAttendance,
      games: refreshCloudGames,
      exercise_library: refreshCloudExercises,
      team_lineups: refreshCloudLineups,
      sf_project_settings: refreshCloudProjectSettings
    })
  });
  window.SF_CLOUD_READY = false;
})();

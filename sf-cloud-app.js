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
  async function sfConfirm(message) {
    if (typeof window.sfConfirm === "function") {
      try { return !!(await window.sfConfirm(message)); }
      catch (error) { console.warn("Santa Força: sfConfirm falhou, usando confirm nativo", error); }
    }
    return window.confirm(message);
  }
  let busy = false;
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
      if (!window.SF_CLOUD_READY || !window.SF_DATA?.subscribe || unsubscribe || subscribing) return;
      const gen = ++generation;
      const accountId = window.SF_AUTH_USER?.id;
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
      refreshQueued = false; lastPayload = null;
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
    const rows = await listRemote("notices", {
      order: { column: "published_at", ascending: false },
      limit: 100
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
    window.dispatchEvent(new CustomEvent("sf:notices-updated", { detail: { count: cloudNotices.length } }));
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
      ? new Date(`${training.date}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" })
      : "data a definir";
    return [date, training.time || null, training.place || null].filter(Boolean).join(" · ");
  }

  // Regra do dono: no dia do treino/jogo marcado no calendário, o atleta
  // recebe o aviso automático "hoje tem..." (banner na tela inicial +
  // toast ao abrir). Passou o dia, o aviso some sozinho no dia seguinte.
  // O registro do treino/jogo continua no calendário/histórico (chamada e
  // placar não são apagados); só o aviso do dia expira.
  function localToday() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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
      `<div class="sf-today-banner-item"><strong>🏀 ${escHtml(e.label)}</strong>${e.meta ? `<span>${escHtml(e.meta)}</span>` : ""}</div>`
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
    const rows = await listRemote("trainings", {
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
    window.dispatchEvent(new CustomEvent("sf:trainings-updated", { detail: { count: appState.trainings.length } }));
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
        ? listRemote("athletes", { filters: { id: account.athleteId } })
        : Promise.resolve([]);
    }
    return listRemote("athletes", { order: { column: "name", ascending: true } });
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
        ? listRemote("attendance", { filters: { athlete_id: account.athleteId }, order: { column: "marked_at", ascending: false } })
        : Promise.resolve([]);
    }
    return listRemote("attendance", { order: { column: "marked_at", ascending: false } });
  }

  function gamesQuery(account) {
    return listRemote("games", {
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
    const rows = await athleteQuery(account);
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    const split = await splitAthletes(rows);
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.id !== account.id) return;
    appState.athletes = split.active;
    appState.archivedAthletes = split.archived;
    setModuleStatus("athletes", "ready", null);
    renderSharedViews();
    window.dispatchEvent(new CustomEvent("sf:athletes-updated", { detail: { count: appState.athletes.length, eventType: payload?.eventType || null } }));
    if (isStudent() && (payload?.eventType === "INSERT" || payload?.eventType === "UPDATE")) {
      toast("Sua ficha foi atualizada pelo projeto.");
    }
  }

  // Chamada lançada pelo ADM -> frequência do atleta (e a tela de chamada do
  // ADM em outro aparelho) atualiza na hora.
  async function refreshCloudAttendance(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    const rows = await attendanceQuery(account);
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    appState.attendance = convertAttendance(rows);
    cloudAttendanceRows = rows;
    appState.attendanceRows = rows;
    setModuleStatus("attendance", "ready", null);
    renderSharedViews();
    window.dispatchEvent(new CustomEvent("sf:attendance-updated", { detail: { count: rows.length, eventType: payload?.eventType || null } }));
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
    const rows = await gamesQuery(account);
    const appState = state();
    if (!appState || !window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    cloudGames = rows.map(row => mapGame(row, account.role !== "student"));
    appState.games = cloudGames;
    setModuleStatus("games", "ready", null);
    syncEnhancements(appState);
    if (!window.sfEnhancements?.setCloudData) window.sfEnhancements?.renderGames?.();
    renderSharedViews();
    renderGamesContainerState();
    window.dispatchEvent(new CustomEvent("sf:games-updated", { detail: { count: cloudGames.length, eventType: payload?.eventType || null } }));
    checkTodayEvents();
    if (isStudent()) {
      const inserted = payload?.eventType === "INSERT" && payload.new
        ? cloudGames.find(g => g.id === payload.new.id)
        : (payload && !isSilentRealtime(payload) ? cloudGames.find(g => !previousIds.has(g.id)) : null);
      if (inserted) toast(`Novo jogo no calendário: Santa Força × ${inserted.opponent}${inserted.date ? ` · ${inserted.date}` : ""}`);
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
    const rows = await listRemote("exercise_library", { order: { column: "created_at", ascending: false } });
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    const searchTerm = $("sfExerciseSearch")?.value || "";
    const category = $("sfExerciseCategory")?.value || "";
    if (!searchTerm && !category && canRerenderModulePage("page-exercises")) {
      window.sfModulesV21?.render?.("exercises");
    }
    window.dispatchEvent(new CustomEvent("sf:exercise-library-updated", { detail: { count: rows.length, eventType: payload?.eventType || null } }));
    if (isStudent() && payload?.eventType === "INSERT" && payload.new?.is_published !== false) {
      toast(`Novo exercício na biblioteca: ${payload.new?.name || "material de treino"}`);
    }
  }

  async function refreshCloudLineups(payload = null) {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) return;
    const rows = await listRemote("team_lineups", { order: { column: "created_at", ascending: false } });
    if (!window.SF_AUTH_USER || window.SF_AUTH_USER.demo || window.SF_AUTH_USER.id !== account.id) return;
    if (canRerenderModulePage("page-lineup")) {
      window.sfModulesV21?.render?.("lineup");
    }
    window.dispatchEvent(new CustomEvent("sf:team-lineups-updated", { detail: { count: rows.length, eventType: payload?.eventType || null } }));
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
    const normalized = {
      name: settings.project_name || "Santa Força",
      description: settings.project_description || "",
      athleteLimit: settings.athlete_limit == null || !Number.isFinite(Number(settings.athlete_limit))
        ? null
        : Number(settings.athlete_limit)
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
      const label = settings.athlete_limit == null ? "Sem limite definido" : `${settings.athlete_limit} atletas`;
      if (![...capacity.options].some(option => option.value === label || option.text === label)) {
        capacity.add(new Option(label, label));
      }
      capacity.value = label;
    }
    try {
      localStorage.setItem("sf-project-name", settings.project_name || "Santa Força");
      localStorage.setItem("sf-project-description", settings.project_description || "");
      localStorage.setItem("sf-project-capacity", settings.athlete_limit == null ? "Sem limite definido" : `${settings.athlete_limit} atletas`);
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
    return msg ? `${fallback} ${msg}` : fallback;
  }

  function ageFromBirthDate(value) {
    if (!value) return "";
    const date = new Date(`${value}T12:00:00`);
    if (Number.isNaN(date.getTime())) return "";
    const now = new Date();
    let age = now.getFullYear() - date.getFullYear();
    const beforeBirthday = now.getMonth() < date.getMonth() ||
      (now.getMonth() === date.getMonth() && now.getDate() < date.getDate());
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
    const date = row.published_at ? new Date(row.published_at).toLocaleDateString("pt-BR") : "";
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
    if (!window.SF_DATA) throw new Error("A camada de dados Supabase não foi carregada.");
    return window.SF_DATA.list(table, options);
  }

  async function loadCloudState() {
    const appState = state();
    const account = window.SF_AUTH_USER;
    if (!appState || !account || account.demo) return;
    if (busy) { setTimeout(loadCloudState, 800); return; }
    busy = true;
    const loadUid = account.id;
    window.SF_CLOUD_READY = false;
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
    if (window.sfEnhancements?.setCloudData) window.sfEnhancements.setCloudData({ trainings: [], games: [], notices: [], notifications: [] });
    if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
    if (window.sfUIv2?.refresh) window.sfUIv2.refresh();
    banner("Conectando ao Supabase e carregando os dados compartilhados…", "info");

    try {
      const student = account.role === "student";
      // Conta de atleta não depende de aprovação nem de vínculo administrativo.
      // Sem athlete_id, libera os módulos compartilhados, mas não consulta fichas/frequências de terceiros.
      // (athleteQuery/attendanceQuery/gamesQuery são as mesmas consultas que
      // os refreshes Realtime usam, para a tela nunca divergir da carga inicial.)
      MODULE_NAMES.forEach((m) => setModuleStatus(m, "loading", null));
      renderGamesContainerState();
      renderNoticesContainerState();

      const [athleteRes, trainingRes, attendanceRes, gameRes, noticeRes] = await Promise.allSettled([
        athleteQuery(account),
        listRemote("trainings", { order: { column: "training_date", ascending: true } }),
        attendanceQuery(account),
        gamesQuery(account),
        listRemote("notices", { order: { column: "published_at", ascending: false }, limit: 100 })
      ]);
      if (!window.SF_AUTH_USER || window.SF_AUTH_USER.id !== loadUid) return; // trocou de conta durante a carga

      if (athleteRes.status === "fulfilled") {
        const split = await splitAthletes(athleteRes.value);
        if (!window.SF_AUTH_USER || window.SF_AUTH_USER.id !== loadUid) return;
        appState.athletes = split.active;
        appState.archivedAthletes = split.archived;
        setModuleStatus("athletes", "ready", null);
      } else {
        appState.athletes = [];
        appState.archivedAthletes = [];
        setModuleStatus("athletes", "error", athleteRes.reason?.message || String(athleteRes.reason));
      }

      if (trainingRes.status === "fulfilled") {
        appState.trainings = trainingRes.value.filter(row => !row.archived_at).map(mapTraining);
        appState.archivedTrainings = trainingRes.value.filter(row => !!row.archived_at).map(mapTraining);
        setModuleStatus("trainings", "ready", null);
      } else {
        appState.trainings = [];
        appState.archivedTrainings = [];
        setModuleStatus("trainings", "error", trainingRes.reason?.message || String(trainingRes.reason));
      }

      if (attendanceRes.status === "fulfilled") {
        appState.attendance = convertAttendance(attendanceRes.value);
        cloudAttendanceRows = attendanceRes.value;
        appState.attendanceRows = attendanceRes.value;
        setModuleStatus("attendance", "ready", null);
      } else {
        appState.attendance = {};
        cloudAttendanceRows = [];
        appState.attendanceRows = [];
        setModuleStatus("attendance", "error", attendanceRes.reason?.message || String(attendanceRes.reason));
      }

      if (gameRes.status === "fulfilled") {
        cloudGames = gameRes.value.map(row => mapGame(row, !student));
        appState.games = cloudGames;
        setModuleStatus("games", "ready", null);
      } else {
        cloudGames = [];
        appState.games = [];
        setModuleStatus("games", "error", gameRes.reason?.message || String(gameRes.reason));
      }

      if (noticeRes.status === "fulfilled") {
        cloudNotices = noticeRes.value.map(mapNotice);
        appState.notices = [...cloudNotices].reverse(); // cronológico p/ renderNotices (reverse)
        setModuleStatus("notices", "ready", null);
      } else {
        cloudNotices = [];
        appState.notices = [];
        setModuleStatus("notices", "error", noticeRes.reason?.message || String(noticeRes.reason));
      }

      window.SF_CLOUD_READY = true;
      window.SF_CLOUD_NOTICES = cloudNotices;
      syncEnhancements(appState);
      if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
      renderGamesContainerState();
      renderNoticesContainerState();
      if (window.sfUIv2?.refresh) window.sfUIv2.refresh();
      const allFailed=[athleteRes,trainingRes,attendanceRes,gameRes,noticeRes].every(r=>r.status==="rejected");
      if (allFailed) { window.SF_CLOUD_READY=false; banner("Sem conexão com o servidor agora. Confira a internet e abra o aplicativo de novo.", "error"); }
      else banner(`Dados sincronizados com o Supabase. ${student ? (account.athleteId ? "Você está vendo sua ficha e frequência, além dos conteúdos compartilhados." : "Sua conta está ativa. Agenda, jogos e comunicados compartilhados estão disponíveis; a ficha e a frequência aparecerão quando houver identificação segura do cadastro.") : "Cadastros, agenda e chamadas foram carregados do banco."}`, "success");
      window.dispatchEvent(new CustomEvent("sf:cloud-loaded", { detail: { role: account.role } }));
      window.SF_CLOUD_TRAININGS = appState.trainings;
      startAllRealtime();
      checkTodayEvents();
    } catch (error) {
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
      if (window.sfEnhancements?.setCloudData) window.sfEnhancements.setCloudData({ trainings: [], games: [], notices: [], notifications: [] });
      if (typeof window.SF_APP_REFRESH === "function") window.SF_APP_REFRESH();
      window.dispatchEvent(new CustomEvent("sf:cloud-failed", { detail: { message: error?.message || "Falha de sincronização" } }));
      banner(failMessage(error, "Não foi possível carregar os dados compartilhados. O aplicativo não exibirá o cache local como se fosse a base oficial. Verifique a sessão, o esquema e as políticas RLS do Supabase."), "error");
      console.error("Santa Força: falha ao carregar dados do Supabase", error);
    } finally {
      busy = false;
    }
  }

  function requireAdmin() {
    const account = window.SF_AUTH_USER;
    if (!account || account.demo) throw new Error("Entre com a conta de administrador para publicar. Nenhum dado foi enviado.");
    if (!isAdmin()) throw new Error(`Somente o administrador pode publicar. Sua conta está como ${account.role === "student" ? "atleta" : (account.role || "sem papel definido")}; nenhum dado foi enviado.`);
    if (!window.SF_CLOUD_READY) throw new Error("Os dados do Supabase ainda não foram carregados. Aguarde a sincronização e tente novamente; nenhum dado foi enviado.");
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
    if (!CLIENT_UUID_RE.test(form.dataset.sfPendingId || "")) {
      form.dataset.sfPendingId = newClientUuid();
    }
    return form.dataset.sfPendingId;
  }
  function clearPendingId(form) {
    if (form?.dataset) delete form.dataset.sfPendingId;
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
    requireAdmin();
    const id = $("athleteId").value;
    const name = $("athleteName").value.trim();
    if (!name) throw new Error("Informe o nome do atleta.");
    const jerseyRaw = ($("athleteJerseyNumber")?.value || "").trim();
    if (jerseyRaw && !/^\d{1,3}$/.test(jerseyRaw)) {
      throw new Error("O número da camisa deve ser um número inteiro entre 0 e 999.");
    }
    const birthDate = $("athleteAge")?.value || "";
    if (birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
      throw new Error("A data de nascimento está em formato inválido. Selecione novamente a data.");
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
      if (!isRetryOfKnown && typeof limit === "number" && Number.isFinite(limit) && limit >= 0 &&
          knownActive && knownActive.length >= limit) {
        throw new Error(`Limite de atletas atingido: o projeto permite ${limit} atleta(s) ativo(s) e já há ${knownActive.length} no elenco. Arquive um atleta ou aumente a capacidade nas configurações antes de cadastrar um novo. Nada foi salvo.`);
      }
    }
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
        const column = missingAthleteColumn(error);
        if (column === null || (column && !(column in payload))) throw error;
        // Sem identificar a coluna, retira as opcionais restantes de uma vez.
        const remove = column ? [column] : OPTIONAL_ATHLETE_COLUMNS.filter(c => c in payload);
        if (!remove.length) throw error;
        remove.forEach(c => { delete payload[c]; dropped.push(c); });
      }
    }
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("O Supabase não confirmou a gravação da ficha (verifique o papel admin e as políticas RLS da tabela athletes).");
    }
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
      const message = `Ficha salva parcialmente, mas ${droppedWithValue.map(c => labels[c] || c).join(" e ")} NÃO foi salvo: a coluna ainda não existe no Supabase. O formulário ficou aberto com o que você digitou. Execute MIGRACAO-ARQUIVAR-ATLETA-E-FICHA.sql no SQL Editor e toque em salvar de novo nesta mesma ficha.`;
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
    banner("Ficha do atleta salva no Supabase.", "success");
  }

  async function setAthleteArchived(id, archived) {
    requireAdmin();
    const appState = state();
    const item = (archived ? appState?.athletes : appState?.archivedAthletes)?.find(a => a.id === id);
    if (archived && !(await sfConfirm(`Arquivar o cadastro de ${item?.name || "atleta"}? O registro e o histórico de frequência ficarão preservados e poderão ser desarquivados.`))) return;
    try {
      const updated = await window.SF_DATA.update("athletes", id, { archived_at: archived ? new Date().toISOString() : null });
      // Retorno vazio = nenhuma linha alterada (RLS/id inexistente):
      // erro em pt-BR, nunca sucesso falso.
      if (!updated || (Array.isArray(updated) && !updated.length)) {
        throw new Error(archived
          ? "Não foi possível arquivar o atleta: o Supabase não confirmou a alteração (nenhuma linha foi atualizada). Confira sua conta de administrador e tente de novo; nada foi arquivado."
          : "Não foi possível desarquivar o atleta: o Supabase não confirmou a alteração (nenhuma linha foi atualizada). Confira sua conta de administrador e tente de novo; nada foi alterado.");
      }
    } catch (error) {
      if (missingAthleteColumn(error) !== null) {
        throw new Error("Arquivar ainda não é possível: a coluna archived_at não existe no Supabase. Execute MIGRACAO-ARQUIVAR-ATLETA-E-FICHA.sql no SQL Editor. Nenhum dado foi alterado.");
      }
      throw error;
    }
    try { await refreshCloudAthletes(); }
    catch (error) { console.warn("Arquivamento salvo, mas a lista não atualizou", error); }
    banner(archived ? "Atleta arquivado. Histórico preservado; desarquive na lista de arquivados." : "Atleta desarquivado e de volta ao elenco.", "success");
    toast(archived ? "Atleta arquivado." : "Atleta desarquivado.");
  }

  async function saveTraining(form) {
    requireAdmin();
    const id = $("trainingId").value;
    const name = $("trainingName").value.trim();
    const date = $("trainingDate").value;
    if (!name || !date) throw new Error("Informe o nome e a data do treinamento.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("A data está em formato inválido. Selecione novamente a data do treinamento.");
    const pendingId = id ? null : pendingIdFor(form);
    const payload = {
      ...(pendingId ? { id: pendingId } : {}),
      title: name,
      training_date: date,
      training_time: $("trainingTime").value || null,
      place: $("trainingPlace").value.trim() || null,
      focus: $("trainingFocus").value.trim() || null,
      archived_at: null
    };
    const saved = id
      ? await window.SF_DATA.update("trainings", id, payload)
      : await window.SF_DATA.upsert("trainings", payload, "id");
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("O Supabase não confirmou a gravação do treinamento (verifique o papel admin e as políticas RLS da tabela trainings).");
    }
    // Refresh direcionado: não apaga o estado nem depende de loadCloudState,
    // que retorna em silêncio se já houver uma carga em andamento (busy).
    try { await refreshCloudTrainings(); }
    catch (error) { console.warn("Treino salvo, mas a lista não atualizou", error); }
    clearPendingId(form);
    $("trainingDialog").close();
    form.reset();
    banner("Treinamento publicado no Supabase e disponível na agenda compartilhada.", "success");
    toast(id ? "Treinamento atualizado no calendário." : "Treinamento publicado no calendário.");
  }

  async function archiveTraining(id) {
    requireAdmin();
    const item = state()?.trainings.find(training => training.id === id);
    if (!item || !(await sfConfirm(`Arquivar “${item.name}”? O histórico de frequência será preservado.`))) return;
    const updated = await window.SF_DATA.update("trainings", id, { archived_at: new Date().toISOString() });
    // Retorno vazio = nenhuma linha alterada: erro, sem sucesso falso.
    if (!updated || (Array.isArray(updated) && !updated.length)) {
      throw new Error("Não foi possível arquivar o treinamento: o Supabase não confirmou a alteração (nenhuma linha foi atualizada). Confira sua conta de administrador e tente de novo; nada foi arquivado.");
    }
    try { await refreshCloudTrainings(); } catch (error) { console.warn("Treino arquivado, mas a lista não atualizou", error); }
    banner("Treinamento arquivado. O histórico de chamadas foi preservado.", "success");
  }

  async function saveAttendance(button) {
    requireAdmin();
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
    requireAdmin();
    const trainingId = $("attendanceTraining")?.value;
    if (!trainingId) return;
    if (!(await sfConfirm("Remover todos os registros desta chamada? Esta ação não poderá ser desfeita."))) return;
    await window.SF_DATA.removeWhere("attendance", { training_id: trainingId });
    await loadCloudState();
  }

  async function saveNotice(form) {
    requireAdmin();
    const authUserId = window.SF_AUTH_USER?.id;
    // published_by é uuid FK para auth.users: sem UUID válido o INSERT é
    // recusado pelo banco — falhar aqui, com erro visível no formulário.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(authUserId || "")) {
      throw new Error("Sua sessão não tem um identificador de usuário válido para assinar o comunicado (published_by). Saia e entre novamente com a conta de administrador.");
    }
    const title = $("noticeTitle").value.trim();
    const body = $("noticeBody").value.trim();
    if (!title || !body) throw new Error("Preencha o título e a mensagem do comunicado.");
    const id = form.dataset.editId;
    // Schema public.notices: title, body, published_at (default now()),
    // published_by. Na edição preserva o autor/data originais.
    const pendingId = id ? null : pendingIdFor(form);
    const payload = id ? { title, body } : { id: pendingId, title, body, published_by: authUserId };
    const saved = id
      ? await window.SF_DATA.update("notices", id, payload)
      : await window.SF_DATA.upsert("notices", payload, "id");
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("O Supabase não confirmou a publicação do comunicado (verifique o papel admin e as políticas RLS da tabela notices).");
    }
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
      banner("Comunicado publicado no Supabase, mas a lista não atualizou neste aparelho. Reabra a tela de comunicados para conferir.", "error");
      toast("Comunicado publicado; lista não atualizada.");
    }
  }

  async function deleteNotice(id) {
    requireAdmin();
    if (!(await sfConfirm("Excluir este comunicado publicado?"))) return;
    await window.SF_DATA.remove("notices", id);
    try { await refreshCloudNotices(); } catch (error) { console.warn("Comunicado excluído, mas a lista não atualizou", error); }
    toast("Comunicado excluído.");
  }

  async function saveGame(form) {
    requireAdmin();
    const id = form.dataset.editId;
    const opponent = $("gameOpponent").value.trim();
    const date = $("gameDate").value;
    if (!opponent || !date) throw new Error("Informe o adversário e a data do jogo.");
    const roster = $("gameRoster").value.trim();
    const pendingId = id ? null : pendingIdFor(form);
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
    const saved = id
      ? await window.SF_DATA.update("games", id, payload)
      : await window.SF_DATA.upsert("games", payload, "id");
    if (!saved || (Array.isArray(saved) && !saved.length)) {
      throw new Error("O Supabase não confirmou a gravação do jogo (verifique o papel admin e as políticas RLS da tabela games). Nada foi dado como salvo.");
    }
    clearPendingId(form);
    $("gameDialog").close();
    form.reset();
    delete form.dataset.editId;
    await loadCloudState();
  }

  async function deleteGame(id) {
    requireAdmin();
    if (!(await sfConfirm("Excluir este jogo do calendário compartilhado?"))) return;
    await window.SF_DATA.remove("games", id);
    await loadCloudState();
  }

  async function finishLiveGame() {
    requireAdmin();
    let match = null;
    try { match = JSON.parse(localStorage.getItem("sf-live-match") || "null"); } catch { /* estado inválido */ }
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
      away_score: payload.away_score
    });
    localStorage.removeItem("sf-live-match");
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
      banner(failMessage(error, "A operação não foi confirmada pelo Supabase."), "error");
      toast(error?.message || "A operação não foi confirmada pelo Supabase.");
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
      const error = new Error("A conexão com o Supabase ainda não está pronta (ou a sincronização falhou). Aguarde o aviso de dados sincronizados e tente novamente; nada foi publicado.");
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
  // coluna; sem conta conectada, os handlers locais do index.html cuidam.
  document.addEventListener("click", event => {
    const target = event.target;
    const athleteDelete = target.closest?.("[data-delete-athlete]");
    const athleteRestore = target.closest?.("[data-restore-athlete]");
    const trainingDelete = target.closest?.("[data-delete-training]");
    const mark = target.closest?.("[data-mark]");
    const clear = target.closest?.("#clearCall");
    const noticeDelete = target.closest?.("[data-del-notice]");
    const gameDelete = target.closest?.("[data-del-game]");
    const liveFinish = target.closest?.('[data-sf-action="finish-live"]');

    if ((athleteDelete || athleteRestore) && !window.SF_AUTH_USER) return; // modo local
    const action = athleteDelete ? () => setAthleteArchived(athleteDelete.dataset.deleteAthlete, true)
      : athleteRestore ? () => setAthleteArchived(athleteRestore.dataset.restoreAthlete, false)
      : trainingDelete ? () => archiveTraining(trainingDelete.dataset.deleteTraining)
      : mark ? () => saveAttendance(mark)
      : clear ? () => clearAttendance()
      : noticeDelete ? () => deleteNotice(noticeDelete.dataset.delNotice)
      : gameDelete ? () => deleteGame(gameDelete.dataset.delGame)
      : liveFinish ? () => finishLiveGame()
      : null;
    if (action) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (!window.SF_CLOUD_READY) {
        banner("A conexão com o Supabase ainda não está pronta. A ação não foi salva localmente.", "error");
        toast("Supabase ainda não está pronto. Nada foi salvo.");
        return;
      }
      runSafely(action);
    }
  }, true);

  window.addEventListener("sf:app-auth-ready", loadCloudState);
  window.addEventListener("sf:signed-out", () => {
    stopAllRealtime();
    delete window.SF_PROJECT_SETTINGS;
    window.SF_CLOUD_TRAININGS = [];
    window.SF_CLOUD_READY = false;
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
    banner("Entre com sua conta para carregar os dados do projeto.", "info");
  });

  const style = document.createElement("style");
  style.textContent = `
    .cloud-state-banner{margin:0 0 16px;padding:12px 14px;border:1px solid #2e609c;border-radius:12px;background:#0b1220;color:#cfe4ff;font-size:12px;line-height:1.5;overflow-wrap:anywhere}
    .cloud-state-banner[data-kind="success"]{border-color:#356b51;background:#14251d;color:#bde7cd}
    .cloud-state-banner[data-kind="error"]{border-color:#754040;background:#2b1919;color:#ffc7c0}
    .cloud-state-banner[hidden]{display:none!important}
    body.sf-role-student #page-games [data-edit-game],body.sf-role-student #page-games [data-del-game]{display:none!important}
    .dashboard-personal-attendance{display:grid;gap:8px;margin-top:14px}
    .personal-attendance-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;background:#121416;border:1px solid #34302a;border-radius:10px}
    .personal-attendance-row span{display:grid;gap:3px;min-width:0}
    .personal-attendance-row b{font-size:12px;overflow-wrap:anywhere}
    .personal-attendance-row small{color:#9a9da3;font-size:10px}
    .personal-attendance-row strong{font-size:11px;color:#e5c978;white-space:nowrap}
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

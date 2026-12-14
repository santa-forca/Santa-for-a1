/* Santa Força 2.2.2 — autenticação Supabase.
 * O papel sempre é lido de public.profiles; o cliente nunca escolhe permissões.
 *
 * Contrato com o restante do app:
 * - window.SF_AUTH_USER.id é SEMPRE o uid de auth.users (nunca athlete_id),
 *   pois é ele que vai para colunas como notices.published_by (FK auth.users)
 *   e attendance.marked_by. O vínculo esportivo fica em SF_AUTH_USER.athleteId.
 * - SF_AUTH_USER/SF_ADMIN_SESSION são definidos ANTES do evento
 *   "sf:authenticated" ser disparado, em TODOS os caminhos de entrada
 *   (login manual, restauração de sessão, confirmação de e-mail/recuperação
 *   via onAuthStateChange). É esse evento que faz a UI entrar no app e
 *   disparar "sf:app-auth-ready", que por sua vez carrega a nuvem e liga o
 *   Realtime dos avisos. Antes, o login manual não disparava o evento e
 *   módulos que só ouvem "sf:authenticated" nunca carregavam nesse caminho.
 * - "sf:signed-out" é disparado uma única vez quando uma conta publicada é
 *   encerrada (logout, expiração, logout em outra aba), para a UI e o
 *   Realtime desligarem junto com a sessão.
 */
(() => {
  "use strict";
  // Lido a cada uso: se supabase-config.js carregar depois deste arquivo,
  // a configuração ainda é enxergada.
  const config = () => window.SF_SUPABASE_CONFIG || {};
  let clientPromise = null;
  const configured = () => /^https:\/\//i.test(String(config().projectUrl || "").trim()) &&
    typeof config().publishableKey === "string" && config().publishableKey.trim().length > 10;

  // Estado da conta publicada para o app. authGeneration/publishAttempt
  // impedem que uma consulta de perfil lenta (ex.: restauração) sobrescreva
  // uma conta mais nova (ex.: login manual feito enquanto ela carregava),
  // o que trocaria SF_AUTH_USER.id/role e quebraria published_by/RLS.
  let currentAccount = null;
  let publishedSignature = "";
  let authGeneration = 0;
  let publishAttempt = 0;
  // >0 durante signIn/signUpAthlete: o SIGNED_IN dessas operações não pode
  // publicar a conta antes da validação do papel (login) nem entrar no app
  // sozinho ao cadastrar (cadastro), como a tela de entrada espera.
  let authFlowInFlight = 0;
  let restorePromise = null;
  // Sessão criada pelo cadastro (sem confirmação de e-mail): não publicar
  // automaticamente nesta página, nem se o evento chegar atrasado ou a
  // conexão voltar; o login explícito (ou recarregar a página) publica.
  let suppressedUserId = null;

  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

  function normalizeRole(raw) {
    const role = String(raw || "").trim().toLowerCase();
    if (["admin", "administrator", "administrador"].includes(role)) return "admin";
    if (["student", "athlete", "atleta", "aluno"].includes(role)) return "student";
    return null;
  }

  function accountFrom(user, profile) {
    // id = uid do Supabase Auth. athlete_id é outro registro (ficha
    // esportiva) e nunca pode ocupar este campo.
    return {
      id: user.id, userId: user.id, email: user.email || "", role: profile.role,
      displayName: profile.display_name || profile.full_name || profile.nickname || "",
      fullName: profile.full_name || "", nickname: profile.nickname || "",
      athleteId: profile.athlete_id || null,
      birthDate: profile.birth_date || "", contact: profile.contact || "",
      demo: false
    };
  }

  function signatureOf(account) {
    return account ? [account.id, account.role, account.athleteId || "", account.email].join("|") : "";
  }

  function publishAccount(account) {
    const signature = signatureOf(account);
    currentAccount = account;
    // Definidos antes do evento: quem ouve "sf:authenticated" (UI, carga
    // cloud, Realtime) já encontra SF_AUTH_USER.id/role corretos.
    window.SF_AUTH_USER = account;
    window.SF_ADMIN_SESSION = account.role === "admin";
    if (signature === publishedSignature) return account; // já publicado: não recarregar tudo
    publishedSignature = signature;
    window.dispatchEvent(new CustomEvent("sf:authenticated", { detail: account }));
    return account;
  }

  function clearAccount(force = false) {
    const hadAccount = !!currentAccount || !!publishedSignature || (force && !!window.SF_AUTH_USER);
    currentAccount = null;
    publishedSignature = "";
    if (!hadAccount) return; // ex.: sessão demo ou tela de login: nada a encerrar
    delete window.SF_AUTH_USER;
    delete window.SF_ADMIN_SESSION;
    window.dispatchEvent(new Event("sf:signed-out"));
  }

  async function getClient() {
    if (!configured()) throw new Error("Supabase não configurado. Confira supabase-config.js.");
    if (!clientPromise) {
      clientPromise = (async () => {
        // Tenta provedores ESM alternativos caso o CDN principal esteja indisponível.
        const sources = [
          "https://esm.sh/@supabase/supabase-js@2",
          "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm",
          "https://esm.run/@supabase/supabase-js@2"
        ];
        let sdk = null;
        let lastError = null;
        for (const source of sources) {
          try {
            sdk = await import(source);
            if (typeof sdk.createClient === "function") break;
            sdk = null;
            throw new Error("O módulo carregado não exportou createClient.");
          } catch (error) {
            lastError = error;
          }
        }
        if (!sdk) {
          throw new Error(
            "Não foi possível carregar a biblioteca do Supabase. " +
            "Verifique a conexão com a internet ou a disponibilidade dos CDNs. " +
            (lastError?.message || "")
          );
        }
        const cfg = config();
        const client = sdk.createClient(
          String(cfg.projectUrl).trim().replace(/\/+$/, ""),
          cfg.publishableKey.trim(),
          { auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true } }
        );
        attachAuthListener(client);
        return client;
      })().catch(error => {
        // Permite tentar novamente em vez de manter uma Promise rejeitada para sempre.
        clientPromise = null;
        throw error;
      });
    }
    return clientPromise;
  }

  // Sem este listener, expiração de sessão, falha de refresh ou logout em
  // outra aba deixavam SF_AUTH_USER e o canal Realtime obsoletos: o atleta
  // parava de receber avisos e o ADM tentava publicar com sessão morta.
  function attachAuthListener(client) {
    if (typeof client.auth?.onAuthStateChange !== "function") return;
    client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        suppressedUserId = null;
        authGeneration += 1;
        publishAttempt += 1;
        clearAccount();
        return;
      }
      if (event === "PASSWORD_RECOVERY") {
        window.dispatchEvent(new Event("sf:password-recovery"));
      }
      if (!session?.user) {
        // Cliente criado sem sessão, mas havia conta publicada (sessão
        // removida/expirada): a UI não pode continuar "logada".
        if (event === "INITIAL_SESSION" && currentAccount) {
          authGeneration += 1;
          publishAttempt += 1;
          clearAccount();
        }
        return;
      }
      if (!["INITIAL_SESSION", "SIGNED_IN", "TOKEN_REFRESHED", "USER_UPDATED", "PASSWORD_RECOVERY"].includes(event)) return;
      // Login/cadastro em andamento cuidam da publicação (com validação de
      // papel); restauração em andamento idem. TOKEN_REFRESHED/USER_UPDATED
      // sempre republicam se papel/vínculo mudaram (assinatura deduplica).
      if (authFlowInFlight > 0 && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) return;
      if (suppressedUserId && session.user.id === suppressedUserId && event !== "PASSWORD_RECOVERY") return;
      if (event === "INITIAL_SESSION" && (restorePromise || currentAccount)) return;
      const generation = authGeneration;
      const attempt = ++publishAttempt;
      const user = session.user;
      // Adia para fora do callback: chamar o Supabase dentro de
      // onAuthStateChange pode travar no lock interno de autenticação.
      setTimeout(() => {
        publishFromUser(user, generation, attempt).catch(error =>
          console.warn("Sessão Santa Força não publicada:", error?.message || error));
      }, 0);
    });
  }

  async function publishFromUser(user, generation, attempt) {
    const client = await getClient();
    let profile;
    try {
      profile = await profileFor(client, user);
    } catch (error) {
      // Perfil ausente/papel inválido é permanente: manter a sessão só
      // deixaria o app preso fora da tela de login e sem avisos.
      if (error?.sfPermanent && generation === authGeneration && attempt === publishAttempt) {
        try { await client.auth.signOut({ scope: "local" }); } catch { /* limpa abaixo */ }
        if (generation === authGeneration) clearAccount();
      }
      throw error;
    }
    if (generation !== authGeneration || attempt !== publishAttempt) return null; // conta substituída
    return publishAccount(accountFrom(user, profile));
  }

  // Colunas em ordem de preferência: se alguma migração (birth_date/contact,
  // athlete_id) não foi aplicada no banco, o PostgREST rejeita a consulta
  // inteira e ninguém conseguia logar. Recua para as colunas essenciais.
  const PROFILE_SELECTS = [
    "user_id, role, display_name, full_name, nickname, athlete_id, birth_date, contact",
    "user_id, role, display_name, full_name, nickname, athlete_id",
    "user_id, role, display_name, full_name, nickname",
    "user_id, role"
  ];

  function isMissingColumnError(error) {
    return error?.code === "42703" || error?.code === "PGRST204" ||
      /column .* does not exist|could not find the .* column/i.test(String(error?.message || ""));
  }

  async function profileFor(client, user) {
    let selectIndex = 0;
    // O gatilho que cria o perfil pode demorar um instante após o cadastro/
    // confirmação; tenta de novo antes de declarar o perfil ausente.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      let data = null;
      let error = null;
      while (selectIndex < PROFILE_SELECTS.length) {
        ({ data, error } = await client.from("profiles")
          .select(PROFILE_SELECTS[selectIndex])
          .eq("user_id", user.id).maybeSingle());
        if (!error || !isMissingColumnError(error) || selectIndex === PROFILE_SELECTS.length - 1) break;
        selectIndex += 1;
      }
      if (error) {
        const parts = [
          error.message,
          error.code ? `Código: ${error.code}` : "",
          error.details ? `Detalhes: ${error.details}` : "",
          error.hint ? `Dica: ${error.hint}` : ""
        ].filter(Boolean);
        throw new Error(`Falha ao consultar public.profiles: ${parts.join(" | ")}`);
      }
      if (data) {
        const role = normalizeRole(data.role);
        if (!role) {
          const invalid = new Error("Papel de acesso inválido no perfil.");
          invalid.sfPermanent = true;
          throw invalid;
        }
        return { ...data, role };
      }
      if (attempt < 3) await delay(1000);
    }
    const missing = new Error("A conta foi criada, mas o perfil ainda não apareceu. Verifique o gatilho de profiles.");
    missing.sfPermanent = true;
    throw missing;
  }

  async function signIn(email, password, requestedRole) {
    const role = normalizeRole(requestedRole);
    if (!role) throw new Error("Selecione Administrador ou Atleta.");
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanEmail || !password) throw new Error("Informe e-mail e senha.");
    suppressedUserId = null;
    authFlowInFlight += 1;
    const generation = ++authGeneration;
    publishAttempt += 1;
    try {
      const client = await getClient();
      const { data, error } = await client.auth.signInWithPassword({ email: cleanEmail, password });
      if (error || !data?.user) throw new Error("E-mail ou senha inválidos, ou conta indisponível.");
      try {
        const profile = await profileFor(client, data.user);
        if (profile.role !== role) throw new Error(profile.role === "admin"
          ? "Esta conta é administrativa. Selecione Administrador."
          : "Esta conta é de atleta. Selecione Atleta.");
        if (generation !== authGeneration) {
          throw new Error("O acesso foi substituído por outra sessão. Tente novamente.");
        }
        publishAttempt += 1; // invalida publicações pendentes de eventos antigos
        // Publica SF_AUTH_USER (id = auth uid) e dispara "sf:authenticated"
        // também no login manual, igual à restauração de sessão.
        return publishAccount(accountFrom(data.user, profile));
      } catch (err) {
        // Não manter sessão que não pode entrar nesta tela. Escopo local:
        // o padrão global revogaria as sessões dos outros aparelhos (ex.:
        // ADM selecionando "Atleta" por engano derrubava o próprio acesso).
        // Se outra sessão já substituiu esta, não tocar nela.
        if (generation === authGeneration) {
          try { await client.auth.signOut({ scope: "local" }); } catch { /* preserva o erro original */ }
          if (generation === authGeneration) clearAccount();
        }
        throw err;
      }
    } finally {
      authFlowInFlight -= 1;
    }
  }

  // Cadastro público, quando habilitado no Supabase, sempre recebe role=student pelo trigger.
  function authRedirectUrl() {
    const configuredUrl = typeof config().authRedirectUrl === "string" ? config().authRedirectUrl.trim() : "";
    const current = configuredUrl || window.location.href.split("#")[0];
    try {
      const url = new URL(current);
      const localHost = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
      if (url.protocol !== "https:" || localHost) return null;
      return url.href;
    } catch { return null; }
  }

  async function signUpAthlete({ email, password, fullName, nickname = "", birthDate = "", contact = "" }) {
    const client = await getClient();
    if (!email || !password || password.length < 8 || !fullName?.trim() || !birthDate || !contact?.trim()) {
      throw new Error("Informe nome, e-mail, senha, data de nascimento e contato.");
    }
    const redirectTo = authRedirectUrl();
    const options = { data: { full_name: fullName.trim(), nickname: nickname.trim(), birth_date: birthDate, contact: contact.trim() } };
    if (redirectTo) options.emailRedirectTo = redirectTo;
    authFlowInFlight += 1; // cadastro não entra no app sozinho; a tela pede o login
    let result;
    try {
      result = await client.auth.signUp({ email: String(email).trim().toLowerCase(), password, options });
    } finally {
      authFlowInFlight -= 1;
    }
    const { data, error } = result;
    if (error) {
      const message = String(error.message || "");
      if (/rate limit|too many requests/i.test(message)) {
        throw new Error("O Supabase limitou temporariamente os envios de e-mail. Aguarde o período de bloqueio ou ajuste o provedor SMTP/limites no painel Supabase; o aplicativo não pode contornar esse limite.");
      }
      throw new Error(error.message || "Não foi possível criar a conta.");
    }
    // Sem confirmação de e-mail, o cadastro já cria sessão e substitui a
    // anterior: a conta publicada antiga não pode continuar valendo.
    if (data.session && data.user?.id) suppressedUserId = data.user.id;
    if (data.session && currentAccount && data.user?.id !== currentAccount.id) {
      authGeneration += 1;
      publishAttempt += 1;
      clearAccount();
    }
    return { userId: data.user?.id || null, needsEmailConfirmation: !data.session,
      message: "Cadastro recebido. O banco cria automaticamente o perfil e a ficha esportiva do atleta, vinculando os dois registros. O acesso fica disponível após a confirmação do e-mail, se ela estiver habilitada no Supabase." };
  }

  async function resetPassword(email) {
    const client = await getClient();
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanEmail) throw new Error("Informe o e-mail da conta.");
    const redirectTo = authRedirectUrl();
    const options = redirectTo ? { redirectTo } : {};
    const { error } = await client.auth.resetPasswordForEmail(cleanEmail, options);
    if (error) throw new Error(error.message || "Não foi possível enviar o e-mail de recuperação.");
    return true;
  }

  async function updatePassword(password) {
    const client = await getClient();
    if (!password || password.length < 8) throw new Error("A nova senha precisa ter pelo menos 8 caracteres.");
    const { data } = await client.auth.getSession();
    if (!data?.session?.user) {
      throw new Error("O link de recuperação expirou ou já foi usado. Solicite um novo e-mail de recuperação.");
    }
    const { error } = await client.auth.updateUser({ password });
    if (error) throw new Error(error.message || "Não foi possível atualizar a senha.");
    return true;
  }

  async function signOut() {
    suppressedUserId = null;
    authGeneration += 1;
    publishAttempt += 1;
    let failure = null;
    try {
      const client = await getClient();
      // Local: sair neste aparelho não derruba os demais.
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) failure = error;
    } catch (error) {
      failure = error;
    }
    // Mesmo se a rede/CDN falhar, a UI e o Realtime precisam encerrar junto;
    // antes o erro impedia o "sf:signed-out" e o app ficava "logado" sem sessão.
    clearAccount(true);
    if (failure) throw new Error("Falha ao encerrar a sessão no Supabase neste aparelho.");
  }

  async function restoreSession() {
    if (!configured()) return null;
    if (restorePromise) return restorePromise;
    const generation = authGeneration;
    const attempt = ++publishAttempt;
    restorePromise = (async () => {
      // Falha passageira de rede ao abrir o app não pode deixar o atleta
      // sem sessão/Realtime até o login manual: tenta algumas vezes.
      for (let tryNumber = 1; tryNumber <= 3; tryNumber += 1) {
        try {
          const client = await getClient();
          const { data, error } = await client.auth.getSession();
          if (error) throw error;
          if (generation !== authGeneration || attempt !== publishAttempt) return currentAccount;
          if (!data?.session?.user) {
            if (currentAccount) clearAccount(); // sessão sumiu/expirou: UI acompanha
            return null;
          }
          if (suppressedUserId && data.session.user.id === suppressedUserId) return null;
          const profile = await profileFor(client, data.session.user);
          if (generation !== authGeneration || attempt !== publishAttempt) return currentAccount;
          return publishAccount(accountFrom(data.session.user, profile));
        } catch (err) {
          if (generation !== authGeneration || attempt !== publishAttempt) return currentAccount;
          if (err?.sfPermanent) {
            // Sessão válida mas sem perfil/papel: encerra localmente para a
            // tela de login voltar, em vez de prender o usuário fora do app.
            try {
              const client = await getClient();
              await client.auth.signOut({ scope: "local" });
            } catch { /* limpa abaixo */ }
            if (generation === authGeneration) clearAccount();
            console.warn("Sessão Santa Força não restaurada:", err?.message || err);
            return null;
          }
          if (tryNumber === 3 || currentAccount) {
            console.warn("Sessão Santa Força não restaurada:", err?.message || err);
            return currentAccount;
          }
          await delay(1200 * tryNumber);
          if (generation !== authGeneration || attempt !== publishAttempt) return currentAccount;
        }
      }
      return currentAccount;
    })().finally(() => { restorePromise = null; });
    return restorePromise;
  }

  async function getClientForApp() { return getClient(); }
  window.SF_AUTH = Object.freeze({
    isConfigured: configured, getClient: getClientForApp, signIn, signUpAthlete,
    resetPassword, updatePassword, signOut, restoreSession,
    getCurrentAccount: () => currentAccount
  });

  // Se este script rodar depois do DOMContentLoaded (carregamento tardio),
  // esperar pelo evento significaria nunca restaurar a sessão.
  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", () => { restoreSession(); }, { once: true });
  } else {
    queueMicrotask(() => { restoreSession(); });
  }
  // Volta do cache de navegação (bfcache) pode trazer sessão já encerrada
  // em outra aba; e, se a restauração falhou offline, a volta da conexão
  // tenta de novo para o Realtime dos avisos ligar sem login manual.
  window.addEventListener("pageshow", event => { if (event.persisted) restoreSession(); });
  window.addEventListener("online", () => { if (!currentAccount) restoreSession(); });
})();

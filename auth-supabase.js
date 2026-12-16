/* Santa Força 2.2.2 — autenticação Supabase.
 * O papel sempre é lido de public.profiles; o cliente nunca escolhe permissões.
 *
 * Contrato com o restante do app:
 * - window.SF_AUTH_USER.id é SEMPRE o uid de auth.users (nunca athlete_id),
 *   pois é ele que vai para colunas como notices.published_by (FK auth.users)
 *   e attendance.marked_by. O vínculo esportivo fica em SF_AUTH_USER.athleteId.
 * - SF_AUTH_USER/SF_ADMIN_SESSION são definidos ANTES do evento
 *   "sf:authenticated" ser disparado, em TODOS os caminhos de entrada
 *   (login manual, restauração de sessão e confirmação de e-mail via
 *   onAuthStateChange). É esse evento que faz a UI entrar no app e
 *   disparar "sf:app-auth-ready", que por sua vez carrega a nuvem e liga o
 *   Realtime dos avisos. Antes, o login manual não disparava o evento e
 *   módulos que só ouvem "sf:authenticated" nunca carregavam nesse caminho.
 * - Recuperação de senha é a exceção: type=recovery/PASSWORD_RECOVERY liga
 *   o gate (recoveryMode) antes de qualquer publicação e dispara somente
 *   "sf:password-recovery" — nunca "sf:authenticated". A sessão do link só
 *   serve para trocar a senha; depois disso é exigido um login novo. Se a
 *   pessoa desistir e entrar manualmente, o login validado limpa o gate.
 *   O gate é amarrado ao UID da sessão criada pelo link (recoveryUserId):
 *   uma trava antiga no aparelho nunca troca a senha de uma sessão normal
 *   de outra conta, e um login manual que falha não destrói a sessão de
 *   recuperação (dá para voltar e concluir a troca sem novo link).
 * - "sf:signed-out" é disparado uma única vez quando uma conta publicada é
 *   encerrada (logout, expiração, logout em outra aba), para a UI e o
 *   Realtime desligarem junto com a sessão.
 * - Abertura offline com sessão local válida: o último perfil confirmado
 *   fica em cache POR UID (sf-account-cache:<uid>, sem token). Se a
 *   consulta a profiles falhar por rede, a conta é publicada a partir
 *   desse cache (offlineCached=true) e revalidada ao voltar a conexão,
 *   no foco e a cada minuto — inclusive rebaixamento de papel com o app
 *   aberto. Sem cache, dispara "sf:auth-offline" para a tela explicar,
 *   em vez de prender a pessoa no login sem motivo.
 * - Logout com signOut falho (offline/CDN) apaga a sessão local e deixa
 *   marca persistente: a conta encerrada pelo usuário nunca volta por
 *   restauração/pageshow/online, só por login manual novo.
 */
(() => {
  "use strict";
  // Lido a cada uso: se supabase-config.js carregar depois deste arquivo,
  // a configuração ainda é enxergada.
  const config = () => window.SF_SUPABASE_CONFIG || {};

  // Erros do Supabase Auth/PostgREST chegam em inglês e técnicos
  // ("Invalid login credentials", "User already registered"...). A tela
  // de entrada/cadastro só mostra pt-BR claro: traduz por código e por
  // mensagem conhecida; o desconhecido vira orientação genérica, nunca
  // o texto cru do servidor. O original fica no console para diagnóstico.
  function translateAuthError(error, fallback) {
    const code = String(error?.code || "").toLowerCase();
    const message = String(error?.message || "");
    const byCode = {
      invalid_credentials: "E-mail ou senha inválidos, ou conta indisponível.",
      email_not_confirmed: "Seu e-mail ainda não foi confirmado. Abra a mensagem de confirmação enviada para ele e toque no link; depois entre normalmente.",
      user_already_exists: "Já existe uma conta com este e-mail. Entre com sua senha ou toque em \"Esqueci minha senha\".",
      email_exists: "Já existe uma conta com este e-mail. Entre com sua senha ou toque em \"Esqueci minha senha\".",
      weak_password: "A senha é fraca demais. Use pelo menos 8 caracteres, misturando letras e números.",
      over_email_send_rate_limit: "Os envios de e-mail foram limitados temporariamente. Aguarde um pouco e tente de novo.",
      over_request_rate_limit: "Muitas tentativas em pouco tempo. Aguarde um pouco e tente de novo.",
      signup_disabled: "O cadastro de novas contas está temporariamente desativado. Fale com a administração do projeto.",
      email_address_invalid: "O e-mail informado parece inválido. Confira e tente de novo.",
      email_address_not_authorized: "Este e-mail não está autorizado para cadastro. Confira o endereço ou fale com a administração do projeto.",
      validation_failed: "Confira os dados informados e tente de novo.",
      user_banned: "Esta conta está bloqueada. Fale com a administração do projeto.",
      same_password: "A nova senha precisa ser diferente da senha atual.",
      session_not_found: "Sua sessão expirou. Entre novamente com e-mail e senha.",
      refresh_token_not_found: "Sua sessão expirou. Entre novamente com e-mail e senha.",
      unexpected_failure: "O servidor recusou o cadastro por um erro interno ao criar seu perfil. Avise a administração do projeto para corrigir no servidor e tente de novo depois.",
      "23502": "O servidor recusou o cadastro por um erro interno ao criar seu perfil. Avise a administração do projeto para corrigir no servidor e tente de novo depois.",
      "23505": "Já existe uma conta com este e-mail. Entre com sua senha ou toque em \"Esqueci minha senha\".",
      check_violation: "O projeto atingiu o limite de atletas ativos. Fale com a administração do projeto."
    };
    if (byCode[code]) return byCode[code];
    if (/invalid login credentials/i.test(message)) return byCode.invalid_credentials;
    if (/email not confirmed/i.test(message)) return byCode.email_not_confirmed;
    if (/user already registered|already been registered/i.test(message)) return byCode.user_already_exists;
    if (/password should be at least|password is too weak|weak password/i.test(message)) return byCode.weak_password;
    if (/rate limit|too many requests|only request this after/i.test(message)) return byCode.over_email_send_rate_limit;
    if (/signups? not allowed|signup.*disabled/i.test(message)) return byCode.signup_disabled;
    if (/unable to validate email|invalid format|invalid email/i.test(message)) return byCode.email_address_invalid;
    if (/capacidade do projeto atingida|limite máximo de .* atletas/i.test(message)) return byCode.check_violation;
    if (/database error|error saving new user|null value in column/i.test(message)) return byCode.unexpected_failure;
    if (/failed to fetch|network|load failed|fetch failed/i.test(message)) {
      return "Sem conexão com o servidor agora. Verifique a internet e tente de novo.";
    }
    console.warn("Erro de autenticação não traduzido:", code || message || error);
    return fallback;
  }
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

  /* Sessão encerrada pelo usuário NUNCA volta sem login novo.
   *
   * Se o signOut falhar (sem internet, CDN fora do ar), o token pode
   * sobreviver no aparelho e restoreSession (pageshow/online/reload)
   * ressuscitaria a conta que a pessoa acabou de encerrar. Para isso
   * não acontecer: o logout grava esta marca persistente ANTES de
   * tentar o signOut e apaga a sessão local mesmo se o remoto falhar.
   * Enquanto a marca existir para aquele usuário, nenhuma restauração
   * ou evento publica a conta; só um login manual validado limpa a
   * marca. SignOut confirmado limpa a marca na hora (sessão morta de
   * verdade não precisa de trava). */
  const SIGNED_OUT_STORAGE_KEY = "sf-signed-out:v1";
  function readSignedOutMark() {
    try {
      const raw = window.localStorage?.getItem(SIGNED_OUT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : { userId: null };
    } catch { return null; }
  }
  function signedOutMarkFor(userId) {
    const mark = readSignedOutMark();
    return !!mark && (!mark.userId || !userId || String(mark.userId) === String(userId));
  }
  function setSignedOutMark(userId) {
    try {
      window.localStorage?.setItem(SIGNED_OUT_STORAGE_KEY,
        JSON.stringify({ userId: userId || null, at: new Date().toISOString() }));
    } catch { /* sem storage, a limpeza da sessão local abaixo ainda vale */ }
  }
  function clearSignedOutMark() {
    try { window.localStorage?.removeItem(SIGNED_OUT_STORAGE_KEY); } catch { /* idem */ }
  }
  // Apaga o token persistido pelo Supabase neste aparelho (chaves
  // sb-<projeto>-auth-token*), sem tocar em preferência alguma do app.
  function purgeLocalAuthStorage() {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      try {
        if (!storage) continue;
        for (const key of Object.keys(storage)) {
          if (/^sb-.*-auth-token($|-)/.test(key) || key === "supabase.auth.token") {
            storage.removeItem(key);
          }
        }
      } catch { /* storage indisponível: a marca acima continua barrando */ }
    }
  }

  /* Gate total da recuperação de senha.
   *
   * O link chega com type=recovery no hash (implicit) ou na query (PKCE).
   * Ele é detectado já na avaliação deste script, antes de restoreSession
   * poder publicar a sessão que o detectSessionInUrl vai criar. Como o
   * Supabase consome/limpa o hash ao processar o link, recarregar a página
   * no meio da troca perderia o sinal da URL e a sessão persistida seria
   * restaurada como login comum; por isso o gate também fica marcado no
   * localStorage (só o UID da sessão do link, nenhum token) até a troca
   * terminar, um login manual validado acontecer ou o logout ser
   * confirmado. */
  const RECOVERY_STORAGE_KEY = "sf-password-recovery:v1";
  const RECOVERY_GATE_TTL_MS = 30 * 60 * 1000;
  let recoveryMode = false;
  // Só o link aberto NESTA página abre a tela de nova senha sozinho.
  // Trava vinda do localStorage (visita normal/reload) nunca auto-abre:
  // mostra o login com botão explícito para continuar a troca.
  let recoveryAutoOpen = false;
  let recoveryExpiresAt = 0;
  let recoveryEventDispatched = false;
  // UID da sessão criada pelo link de recuperação. Só essa sessão pode
  // trocar a senha: sem vínculo (trava antiga "1") ou com UID diferente
  // (sessão normal de outra conta), updatePassword recusa.
  let recoveryUserId = null;
  // access_token que veio no hash do link (só em memória, nunca gravado).
  // A sessão só é vinculada ao gate por este caminho se o token dela for
  // exatamente esse: link expirado/inválido sobre uma sessão normal já
  // aberta, ou "?type=recovery" digitado à mão, não vincula nada. O outro
  // caminho de vínculo é o evento PASSWORD_RECOVERY do Supabase.
  let recoveryLinkAccessToken = null;
  let signInPromise = null;
  let updatePasswordPromise = null;

  function recoveryUrlInfo() {
    try {
      const url = new URL(window.location.href);
      const rawHash = url.hash.replace(/^#/, "");
      const hashQuery = rawHash.includes("?")
        ? rawHash.slice(rawHash.indexOf("?") + 1)
        : rawHash;
      const hashParams = new URLSearchParams(hashQuery);
      const isRecovery = url.searchParams.get("type") === "recovery" ||
        hashParams.get("type") === "recovery";
      return { isRecovery,
        accessToken: isRecovery ? hashParams.get("access_token") : null };
    } catch {
      const href = String(window.location?.href || "");
      const isRecovery = /[?&#]type=recovery(?:&|$)/.test(href);
      const match = href.match(/[#&]access_token=([^&]+)/);
      return { isRecovery,
        accessToken: isRecovery && match ? decodeURIComponent(match[1]) : null };
    }
  }

  function urlHasPasswordRecovery() {
    return recoveryUrlInfo().isRecovery;
  }

  function persistRecoveryMode() {
    try {
      if (recoveryMode) {
        // Só o UID vinculado (nenhum token): é ele que permite recarregar
        // no meio da troca e ainda assim só aceitar a sessão do link.
        window.localStorage?.setItem(RECOVERY_STORAGE_KEY,
          JSON.stringify({ v: 3, userId: recoveryUserId,
            expiresAt: recoveryExpiresAt, autoOpen: recoveryAutoOpen }));
      } else {
        window.localStorage?.removeItem(RECOVERY_STORAGE_KEY);
      }
    } catch { /* sem storage, o gate em memória + URL ainda barram esta página */ }
  }

  function bindRecoverySession(session) {
    if (recoveryLinkAccessToken && session?.access_token === recoveryLinkAccessToken) {
      bindRecoveryUser(session.user?.id);
    }
  }

  function bindRecoveryUser(userId) {
    if (!recoveryMode || !userId) return;
    if (recoveryUserId !== userId) {
      recoveryUserId = userId;
      persistRecoveryMode();
    }
  }

  // Remove só os parâmetros de autenticação/recuperação da URL, preservando
  // rota/âncora e demais parâmetros do app. Nunca chamar antes de o cliente
  // Supabase processar o link, senão o detectSessionInUrl perde os tokens.
  function clearRecoveryUrl() {
    try {
      const url = new URL(window.location.href);
      const authParams = ["access_token", "refresh_token", "provider_token",
        "provider_refresh_token", "expires_in", "expires_at", "token_type", "type"];
      const recoveryOnlyParams = ["code", "error", "error_code", "error_description"];
      const strip = params => {
        const isRecovery = params.get("type") === "recovery";
        for (const key of [...params.keys()]) {
          if (authParams.includes(key) || (isRecovery && recoveryOnlyParams.includes(key))) {
            params.delete(key);
          }
        }
      };
      strip(url.searchParams);
      const rawHash = url.hash.replace(/^#/, "");
      let hashPrefix = "";
      let hashQuery = rawHash;
      const queryIndex = rawHash.indexOf("?");
      if (queryIndex >= 0) {
        hashPrefix = rawHash.slice(0, queryIndex);
        hashQuery = rawHash.slice(queryIndex + 1);
      } else if (rawHash.startsWith("/")) {
        hashPrefix = rawHash;
        hashQuery = "";
      }
      const hashParams = new URLSearchParams(hashQuery);
      strip(hashParams);
      const nextHashQuery = hashParams.toString();
      const nextHash = hashPrefix && nextHashQuery
        ? `${hashPrefix}?${nextHashQuery}`
        : (hashPrefix || nextHashQuery);
      url.hash = nextHash ? `#${nextHash}` : "";
      if (url.href !== window.location.href) {
        window.history.replaceState(null, "", url.href);
      }
    } catch { /* URL exótica (ex.: file://): o gate em memória continua valendo */ }
  }

  function dispatchPasswordRecovery() {
    if (recoveryEventDispatched) return; // um aviso por entrada no gate
    recoveryEventDispatched = true;
    window.dispatchEvent(new Event("sf:password-recovery"));
  }

  function enterPasswordRecovery(dispatch = true, userId = null) {
    const wasRecoveryMode = recoveryMode;
    recoveryMode = true;
    recoveryAutoOpen = true;
    if (!wasRecoveryMode || recoveryExpiresAt <= Date.now()) {
      recoveryExpiresAt = Date.now() + RECOVERY_GATE_TTL_MS;
    }
    if (userId) recoveryUserId = userId;
    persistRecoveryMode();
    // Invalida publicações em voo (restauração/listener) desta sessão. Com
    // login/cadastro manual em andamento, quem manda na geração é esse
    // fluxo: o PASSWORD_RECOVERY do link antigo não pode fazê-lo falhar.
    if (!wasRecoveryMode && authFlowInFlight === 0) {
      authGeneration += 1;
      publishAttempt += 1;
    }
    if (currentAccount || publishedSignature) clearAccount();
    if (dispatch) dispatchPasswordRecovery();
  }

  function clearRecoveryMode() {
    recoveryMode = false;
    recoveryAutoOpen = false;
    recoveryExpiresAt = 0;
    recoveryEventDispatched = false;
    recoveryUserId = null;
    recoveryLinkAccessToken = null;
    persistRecoveryMode();
    clearRecoveryUrl();
  }

  // "Voltar para login": mantém a sessão do link só atrás de botão
  // explícito até expirar; próximas aberturas normais caem no login.
  function dismissPasswordRecovery() {
    if (!recoveryMode) return;
    recoveryAutoOpen = false;
    recoveryEventDispatched = false;
    persistRecoveryMode();
  }

  function syncRecoveryModeFromUrl(dispatch = false) {
    const info = recoveryUrlInfo();
    if (info.isRecovery) {
      if (info.accessToken) recoveryLinkAccessToken = info.accessToken;
      enterPasswordRecovery(dispatch);
    }
    return recoveryMode;
  }

  // Estado inicial: link nesta URL ou trava persistida de uma troca em
  // andamento. A trava antiga ("1", sem UID) continua barrando a
  // publicação, mas não autoriza trocar senha de sessão nenhuma.
  (() => {
    const info = recoveryUrlInfo();
    recoveryLinkAccessToken = info.accessToken;
    recoveryMode = info.isRecovery;
    recoveryAutoOpen = info.isRecovery;
    if (info.isRecovery) recoveryExpiresAt = Date.now() + RECOVERY_GATE_TTL_MS;
    try {
      const stored = window.localStorage?.getItem(RECOVERY_STORAGE_KEY);
      if (stored && !info.isRecovery) {
        const parsed = JSON.parse(stored);
        const expiresAt = Number(parsed?.expiresAt || 0);
        if (parsed?.v === 3 && expiresAt > Date.now()) {
          // Troca ainda válida, mas visita normal NUNCA auto-abre a tela:
          // login primeiro, continuação só por botão explícito.
          recoveryMode = true;
          recoveryAutoOpen = false;
          recoveryExpiresAt = expiresAt;
          if (typeof parsed.userId === "string" && parsed.userId) {
            recoveryUserId = parsed.userId;
          }
        } else {
          // Trava antiga (sem validade) ou expirada: limpa para não
          // prender o site na tela de senha para sempre. A sessão do
          // link, se ainda existir, não é publicada como login comum.
          if (typeof parsed?.userId === "string" && parsed.userId) {
            suppressedUserId = parsed.userId;
          }
          window.localStorage?.removeItem(RECOVERY_STORAGE_KEY);
        }
      }
    } catch {
      try { window.localStorage?.removeItem(RECOVERY_STORAGE_KEY); } catch {}
    }
    if (recoveryMode) persistRecoveryMode();
  })();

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
      preferences: profile.preferences,
      demo: false
    };
  }

  function signatureOf(account) {
    return account ? [account.id, account.role, account.athleteId || "", account.email].join("|") : "";
  }

  const ACCOUNT_CACHE_PREFIX = "sf-account-cache:";
  function cacheAccount(account) {
    if (!account?.id || account.demo) return;
    try {
      window.localStorage?.setItem(ACCOUNT_CACHE_PREFIX + encodeURIComponent(String(account.id)),
        JSON.stringify({ ...account, cachedAt: new Date().toISOString() }));
    } catch { /* cache é só para abertura offline */ }
  }
  function cachedAccount(userId) {
    if (!userId) return null;
    try {
      const parsed = JSON.parse(window.localStorage?.getItem(
        ACCOUNT_CACHE_PREFIX + encodeURIComponent(String(userId))) || "null");
      if (!parsed || String(parsed.id) !== String(userId) || !normalizeRole(parsed.role)) return null;
      return { ...parsed, role: normalizeRole(parsed.role), demo: false, offlineCached: true };
    } catch { return null; }
  }
  function dispatchAuthOffline() {
    try {
      window.dispatchEvent(new CustomEvent("sf:auth-offline", { detail: {
        message: "Sem conexão para confirmar sua conta agora. Sua sessão continua guardada neste aparelho: conecte na internet e o aplicativo entra sozinho, sem precisar digitar a senha de novo."
      } }));
    } catch { /* tela de login continua visível */ }
  }

  function publishAccount(account) {
    // Defesa final do gate: nenhum caminho publica conta em recuperação.
    // O login manual limpa o gate antes de chamar publishAccount.
    if (recoveryMode) return null;
    // Idem para sessão encerrada pelo usuário com signOut falho: só o
    // login manual validado (que limpa a marca) publica de novo.
    if (signedOutMarkFor(account.id)) return null;
    const signature = signatureOf(account);
    currentAccount = account;
    if (!account.offlineCached) {
      /* Rebaixamento ADM->atleta detectado contra o cache da abertura
       * anterior (inclusive fechar/reabrir o app): marca persistida por
       * UID para os módulos limparem fila/falhas/cache de ADM antes de
       * qualquer flush/carga como atleta. Promoção limpa a marca. */
      try {
        const previous = cachedAccount(account.id);
        const demotedKey = "sf-role-demoted:" + encodeURIComponent(String(account.id));
        if (previous?.role === "admin" && account.role !== "admin") {
          window.localStorage?.setItem(demotedKey, "1");
        } else if (account.role === "admin") {
          window.localStorage?.removeItem(demotedKey);
        }
      } catch { /* marcador dos módulos continua como segunda fonte */ }
      cacheAccount(account);
    }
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

  /* SDK do Supabase: versão EXATA embutida, nunca faixa flutuante.
   *
   * Antes era `import("@supabase/supabase-js@2")` de CDNs ESM: qualquer
   * publicação nova da linha 2.x entrava sozinha (podia quebrar login/
   * realtime sem ninguém testar) e, sem internet na primeira abertura, o
   * app nem carregava a biblioteca. Agora o bundle UMD oficial da versão
   * abaixo vai DENTRO do www/site (supabase-js-<versão>.umd.js, ao lado
   * deste arquivo — precisa estar na allowlist do workflow e no precache
   * do sw.js; ver SUPABASE-SDK.md) e é carregado local primeiro, então o
   * login não depende de CDN. Só se o arquivo local faltar/falhar é que
   * entram os CDNs, na MESMA versão exata e com SRI (sha384 do arquivo
   * oficial), para um CDN comprometido não injetar código diferente.
   * Os CDNs ESM antigos (esm.sh, +esm, esm.run) saíram porque transformam
   * o pacote: os bytes servidos não são os do arquivo oficial, logo não
   * há SRI estável para conferir.
   * Para atualizar: seguir SUPABASE-SDK.md (trocar arquivo, versão e SRI
   * juntos, e testar login/realtime/recuperação antes de publicar). */
  const SDK_VERSION = "2.120.0";
  const SDK_LOCAL_FILE = `supabase-js-${SDK_VERSION}.umd.js`;
  const SDK_CDN_INTEGRITY =
    "sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV";
  // Capturado já na avaliação deste script (depois, currentScript é null):
  // o SDK local é irmão deste arquivo no www e no site, qualquer que seja
  // o caminho base (Capacitor, GitHub Pages em subpasta, file://).
  const authScriptSrc = document.currentScript?.src || "";

  function sdkFromGlobal() {
    const sdk = window.supabase;
    return sdk && typeof sdk.createClient === "function" ? sdk : null;
  }

  function loadSdkScript(source) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      let settled = false;
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        script.onload = script.onerror = null;
        settle(value);
      };
      // Sem teto, um CDN pendurado travaria a restauração de sessão para
      // sempre. Se o script chegar depois do teto, ele só define o mesmo
      // global da mesma versão e a próxima tentativa o reaproveita.
      const timer = setTimeout(
        () => finish(reject, new Error(`tempo esgotado ao carregar ${source.url}`)),
        15000
      );
      script.src = source.url;
      if (source.integrity) {
        // SRI + CORS: se os bytes do CDN não baterem com o hash, o
        // navegador recusa executar e dispara onerror.
        script.integrity = source.integrity;
        script.crossOrigin = "anonymous";
      }
      script.async = true;
      script.onload = () => {
        const sdk = sdkFromGlobal();
        if (sdk) finish(resolve, sdk);
        else finish(reject, new Error(`${source.url} carregou, mas não expôs createClient.`));
      };
      script.onerror = () =>
        finish(reject, new Error(`falha ao carregar ${source.url}`));
      (document.head || document.documentElement).appendChild(script);
    });
  }

  async function loadSupabaseSdk() {
    // Já carregado (ex.: <script> no index.html ou tentativa anterior que
    // terminou após o teto de tempo): não baixar de novo.
    const existing = sdkFromGlobal();
    if (existing) return existing;
    let localUrl;
    try {
      localUrl = new URL(SDK_LOCAL_FILE, authScriptSrc || window.location.href).href;
    } catch {
      localUrl = `./${SDK_LOCAL_FILE}`;
    }
    const sources = [
      { url: localUrl },
      {
        url: `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@${SDK_VERSION}/dist/umd/supabase.js`,
        integrity: SDK_CDN_INTEGRITY
      },
      {
        url: `https://unpkg.com/@supabase/supabase-js@${SDK_VERSION}/dist/umd/supabase.js`,
        integrity: SDK_CDN_INTEGRITY
      }
    ];
    let lastError = null;
    for (const source of sources) {
      try {
        return await loadSdkScript(source);
      } catch (error) {
        lastError = error;
        console.warn("SDK do Supabase não carregou de", source.url, error?.message || error);
      }
    }
    if (lastError) console.error("Santa Força: conexão não carregou", lastError);
    throw new Error(
      "Não foi possível conectar à sua conta. " +
      "Verifique a conexão com a internet e tente de novo."
    );
  }

  async function getClient() {
    if (!configured()) throw new Error("A conexão com a conta não está configurada. Reabra o aplicativo.");
    if (!clientPromise) {
      clientPromise = (async () => {
        const sdk = await loadSupabaseSdk();
        const cfg = config();
        // Timeout em toda chamada HTTP do SDK (auth/rest/storage): sem
        // isso uma rede pendurada prende login/restauração para sempre.
        // Upload/download de arquivo ganha teto maior.
        const timedFetch = (input, init = {}) => {
          const url = String(typeof input === "string" ? input : input?.url || "");
          const ms = url.includes("/storage/v1/") ? 120000 : 25000;
          if (typeof AbortController === "undefined" || init.signal) return fetch(input, init);
          const controller = new AbortController();
          const timer = setTimeout(() => { try { controller.abort(); } catch { /* idem */ } }, ms);
          return fetch(input, { ...init, signal: controller.signal })
            .finally(() => clearTimeout(timer));
        };
        const client = sdk.createClient(
          String(cfg.projectUrl).trim().replace(/\/+$/, ""),
          cfg.publishableKey.trim(),
          { auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
            global: { fetch: timedFetch } }
        );
        attachDeepLinkListener(client);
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
      if (event === "TOKEN_REFRESHED" && session?.access_token) {
        // O socket Realtime avalia a RLS com o JWT: sem setAuth ele segue
        // com o token vencido e os canais param de receber eventos.
        try {
          const result = client.realtime?.setAuth?.(session.access_token);
          if (result && typeof result.catch === "function") result.catch(() => {});
        } catch { /* a reconexão do SF_DATA.subscribe refaz o setAuth */ }
      }
      if (event === "SIGNED_OUT") {
        suppressedUserId = null;
        authGeneration += 1;
        publishAttempt += 1;
        // Sem sessão não há o que barrar: encerra também o gate.
        clearRecoveryMode();
        clearAccount();
        return;
      }
      if (event === "PASSWORD_RECOVERY") {
        // Liga o gate antes de qualquer publicação, amarrado ao UID da
        // sessão que o link criou, e avisa só a tela de troca de senha:
        // nada de SF_AUTH_USER nem "sf:authenticated".
        enterPasswordRecovery(true, session?.user?.id || null);
        return;
      }
      // INITIAL_SESSION/SIGNED_IN/TOKEN_REFRESHED/USER_UPDATED da sessão do
      // link (a URL ainda pode trazer type=recovery) nunca publicam conta.
      syncRecoveryModeFromUrl(false);
      if (recoveryMode) {
        // Sessão que surgiu do link com credenciais nesta página: vincula
        // o UID ao gate (cobre o caminho em que PASSWORD_RECOVERY não veio).
        bindRecoverySession(session);
        if (currentAccount || publishedSignature) clearAccount();
        return;
      }
      if (session?.user && signedOutMarkFor(session.user.id)) {
        // Sessão que sobreviveu a um logout falho: não publica. A
        // limpeza (signOut local + expurgo) é do restoreSession.
        if (currentAccount || publishedSignature) clearAccount();
        return;
      }
      if (session?.user && readSignedOutMark()) {
        // Sessão de OUTRA conta (login novo em outra aba, confirmação):
        // a marca era da conta anterior e não barra esta.
        clearSignedOutMark();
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
      if (!["INITIAL_SESSION", "SIGNED_IN", "TOKEN_REFRESHED", "USER_UPDATED"].includes(event)) return;
      // Login/cadastro em andamento cuidam da publicação (com validação de
      // papel); restauração em andamento idem. TOKEN_REFRESHED/USER_UPDATED
      // sempre republicam se papel/vínculo mudaram (assinatura deduplica).
      if (authFlowInFlight > 0 && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) return;
      if (suppressedUserId && session.user.id === suppressedUserId) return;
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
    if (recoveryMode) return null;
    const client = await getClient();
    if (recoveryMode) return null;
    let profile;
    try {
      profile = await profileFor(client, user);
    } catch (error) {
      // Perfil ausente/papel inválido é permanente: manter a sessão só
      // deixaria o app preso fora da tela de login e sem avisos. Em
      // recuperação, porém, a sessão do link é preservada para a troca.
      if (error?.sfPermanent && !recoveryMode &&
          generation === authGeneration && attempt === publishAttempt) {
        try { await client.auth.signOut({ scope: "local" }); } catch { /* limpa abaixo */ }
        if (generation === authGeneration) clearAccount();
      }
      throw error;
    }
    if (recoveryMode || generation !== authGeneration || attempt !== publishAttempt) return null; // gate ou conta substituída
    return publishAccount(accountFrom(user, profile));
  }

  // Colunas em ordem de preferência: se alguma migração (birth_date/contact,
  // athlete_id) não foi aplicada no banco, o PostgREST rejeita a consulta
  // inteira e ninguém conseguia logar. Recua para as colunas essenciais.
  const PROFILE_SELECTS = [
    "user_id, role, display_name, full_name, nickname, athlete_id, birth_date, contact, preferences",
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
        console.warn("Falha ao consultar o perfil da conta:", error?.message || error);
        throw new Error(translateAuthError(error,
          "Não foi possível consultar seu perfil agora. Verifique a conexão e tente entrar de novo."));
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
      if (attempt < 3) await delay(400);
    }
    const missing = new Error("A conta foi criada, mas o perfil ainda não apareceu. Verifique o gatilho de profiles.");
    missing.sfPermanent = true;
    throw missing;
  }

  // Login manual. O papel NÃO é parâmetro: vem de public.profiles no
  // servidor. Chamadores antigos que passem um terceiro argumento são
  // simplesmente ignorados pelo JavaScript.
  // Chamadas simultâneas (toque duplo, submit repetido) compartilham a
  // mesma Promise: uma só autenticação, uma só publicação da conta.
  function signIn(email, password) {
    if (signInPromise) return signInPromise;
    signInPromise = (async () => {
      const cleanEmail = String(email || "").trim().toLowerCase();
      if (!cleanEmail || !password) throw new Error("Informe e-mail e senha.");
      // Quem está no meio da recuperação e tenta entrar com a senha atual:
      // se o login falhar, o gate e a sessão do link precisam sobreviver
      // para a troca poder continuar sem pedir outro e-mail.
      const recoverySnapshot = recoveryMode
        ? { userId: recoveryUserId, linkAccessToken: recoveryLinkAccessToken,
            autoOpen: recoveryAutoOpen, expiresAt: recoveryExpiresAt }
        : null;
      // Uma sessão mais nova que substitua este login assume o desfecho:
      // nesse caso o gate antigo não é restaurado por cima dela.
      let preserveRecovery = true;
      const restoreRecoverySnapshot = () => {
        if (!recoverySnapshot || !preserveRecovery) return;
        recoveryMode = true;
        recoveryUserId = recoverySnapshot.userId;
        recoveryLinkAccessToken = recoverySnapshot.linkAccessToken;
        recoveryAutoOpen = recoverySnapshot.autoOpen;
        recoveryExpiresAt = recoverySnapshot.expiresAt;
        persistRecoveryMode();
      };
      authFlowInFlight += 1;
      const generation = ++authGeneration;
      publishAttempt += 1;
      try {
        const client = await getClient();
        const { data, error } = await client.auth.signInWithPassword({ email: cleanEmail, password });
        if (error || !data?.user) {
          // Credencial recusada não encerra sessão nenhuma: a sessão de
          // recuperação (se houver) continua ativa e vinculada ao gate.
          restoreRecoverySnapshot();
          throw new Error(translateAuthError(error, "E-mail ou senha inválidos, ou conta indisponível."));
        }
        try {
          const profile = await profileFor(client, data.user);
          if (generation !== authGeneration) {
            preserveRecovery = false;
            throw new Error("O acesso foi substituído por outra sessão. Tente novamente.");
          }
          publishAttempt += 1; // invalida publicações pendentes de eventos antigos
          suppressedUserId = null;
          // Login manual validado (credenciais + perfil): quem desistiu da
          // recuperação entra normalmente e o gate/hash são limpos.
          clearRecoveryMode();
          // Login manual validado é o único caminho que desfaz a marca de
          // sessão encerrada pelo usuário.
          clearSignedOutMark();
          // Publica SF_AUTH_USER (id = auth uid) e dispara
          // "sf:authenticated" também no login manual, igual à restauração
          // de sessão. publishAccount deduplica pela assinatura, então a
          // UI entra uma única vez mesmo se o chamador também tentar.
          return publishAccount(accountFrom(data.user, profile));
        } catch (err) {
          if (recoverySnapshot && generation === authGeneration) {
            // Havia recuperação em andamento: não dar signOut, senão a
            // sessão do link morre junto e só restaria pedir outro e-mail.
            // O gate continua barrando a publicação e updatePassword só
            // aceita o UID vinculado, então nada fica exposto.
            restoreRecoverySnapshot();
          } else if (generation === authGeneration) {
            // Não manter sessão que não pode entrar nesta tela. Escopo
            // local: o padrão global revogaria as sessões dos outros
            // aparelhos. Se outra sessão já substituiu esta, não tocar nela.
            try { await client.auth.signOut({ scope: "local" }); } catch { /* preserva o erro original */ }
            if (generation === authGeneration) clearAccount();
          }
          throw err;
        }
      } catch (err) {
        // Falha antes da validação (ex.: SDK/rede ao criar o cliente)
        // também não pode derrubar a recuperação em andamento.
        restoreRecoverySnapshot();
        throw err;
      } finally {
        authFlowInFlight -= 1;
      }
    })().finally(() => { signInPromise = null; });
    return signInPromise;
  }

  /* Links de confirmação/recuperação no aplicativo: para o e-mail abrir
   * o APK (e não o site) são necessários, fora deste arquivo, o
   * intent-filter Android para o esquema abaixo, o plugin
   * @capacitor/app e a URL na lista de Redirect URLs do Supabase.
   * authRedirectUrl() detecta o APK (Capacitor nativo) e pede o
   * retorno para "br.com.santaforca.app://auth"; no site pede a URL
   * HTTPS atual. Este cliente processa o link ao abrir nos dois. */
  let deepLinkAttached = false;
  function attachDeepLinkListener(client) {
    if (deepLinkAttached) return;
    const app = window.Capacitor?.Plugins?.App;
    if (!app || typeof app.addListener !== "function") return;
    deepLinkAttached = true;
    const handleDeepLink = async ({ url } = {}) => {
      try {
        const parsed = new URL(String(url || ""));
        const hash = new URLSearchParams(parsed.hash.replace(/^#/, ""));
        const type = parsed.searchParams.get("type") || hash.get("type");
        if (type === "recovery") enterPasswordRecovery(true);
        const code = parsed.searchParams.get("code");
        if (code && typeof client.auth.exchangeCodeForSession === "function") {
          await client.auth.exchangeCodeForSession(code);
        } else if (hash.get("access_token") && hash.get("refresh_token")) {
          await client.auth.setSession({
            access_token: hash.get("access_token"),
            refresh_token: hash.get("refresh_token")
          });
        }
        if (type !== "recovery") restoreSession();
      } catch (error) {
        console.warn("Link de acesso não processado:", error?.message || error);
      }
    };
    app.addListener("appUrlOpen", handleDeepLink);
    // App fechado aberto pelo link do e-mail: o evento pode ter passado
    // antes do listener; getLaunchUrl entrega a URL que abriu o APK.
    if (typeof app.getLaunchUrl === "function") {
      app.getLaunchUrl().then(result => {
        if (result?.url) return handleDeepLink({ url: result.url });
      }).catch(() => {});
    }
  }

  // Cadastro público, quando habilitado no Supabase, sempre recebe role=student pelo trigger.
  function authRedirectUrl() {
    const configuredUrl = typeof config().authRedirectUrl === "string" ? config().authRedirectUrl.trim() : "";
    // No APK, o link do e-mail abre o aplicativo (deep link já liberado
    // no Supabase e intent-filter do build). No site, continua abrindo
    // a página HTTPS atual, onde a mesma tela de nova senha aparece.
    try {
      const cap = window.Capacitor;
      if (cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) {
        return "br.com.santaforca.app://auth";
      }
    } catch { /* sem Capacitor legível: segue como site */ }
    // Esquema do aplicativo (deep link) configurado explicitamente.
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(configuredUrl) && !/^https?:\/\//i.test(configuredUrl)) {
      return configuredUrl;
    }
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
      throw new Error(translateAuthError(error,
        "Não foi possível criar a conta agora. Confira os dados, verifique a conexão e tente de novo."));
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
      message: "Cadastro recebido. Seu perfil e sua ficha esportiva de atleta são criados automaticamente. O acesso fica disponível após a confirmação do e-mail, se ela for pedida." };
  }

  async function resetPassword(email) {
    const client = await getClient();
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanEmail) throw new Error("Digite seu e-mail para receber o link de recuperação.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error("O e-mail informado parece inválido. Confira e tente de novo.");
    const redirectTo = authRedirectUrl();
    const options = redirectTo ? { redirectTo } : {};
    const { error } = await client.auth.resetPasswordForEmail(cleanEmail, options);
    if (error) throw new Error(translateAuthError(error, "Não foi possível enviar o e-mail de recuperação. Verifique a conexão e tente de novo."));
    return true;
  }

  // Confere, sem trocar nada, se a sessão atual é mesmo a do link:
  // "ready" (UID confere), "expired" (sem sessão), "unbound" (trava sem
  // UID, ex.: versão antiga), "mismatch" (sessão de outra conta — trava
  // velha sobre sessão normal), "error" (não deu para confirmar) ou
  // "none" (sem recuperação em andamento). A tela usa isso para orientar
  // a pessoa em vez de deixar o erro só para o envio do formulário.
  async function confirmPasswordRecovery() {
    if (!recoveryMode) return { status: "none" };
    let client;
    try {
      client = await getClient();
    } catch {
      return { status: "error" };
    }
    const { data, error } = await client.auth.getSession().catch(() => ({ data: null, error: true }));
    if (error) return { status: "error" };
    const userId = data?.session?.user?.id || null;
    if (!userId) return { status: "expired" };
    // Sessão cujo token é o do link: vincula o UID (cobre o caminho em
    // que PASSWORD_RECOVERY não disparou).
    bindRecoverySession(data.session);
    if (!recoveryUserId) return { status: "unbound" };
    if (userId !== recoveryUserId) return { status: "mismatch" };
    return { status: "ready" };
  }

  // Troca a senha somente da sessão vinculada ao link. Erro na troca NÃO
  // limpa gate nem sessão: a tela mantém o formulário e a pessoa tenta de
  // novo sem recarregar e sem pedir outro e-mail.
  function updatePassword(password, confirmation) {
    if (updatePasswordPromise) return updatePasswordPromise;
    updatePasswordPromise = (async () => {
      // Sem o gate, esta função viraria troca de senha de qualquer sessão
      // restaurada; ela só existe para a sessão do link de recuperação.
      if (!recoveryMode) {
        throw new Error("A nova senha só pode ser definida pelo link de recuperação enviado ao seu e-mail. Solicite um novo link ou entre normalmente com a senha atual.");
      }
      if (!password || password.length < 8) throw new Error("A nova senha precisa ter pelo menos 8 caracteres.");
      if (confirmation !== undefined && confirmation !== password) {
        throw new Error("A confirmação não é igual à nova senha. Digite a mesma senha nos dois campos.");
      }
      // Criar o cliente faz o detectSessionInUrl processar o link, caso a
      // restauração ainda não tenha rodado; getSession aguarda essa etapa.
      const client = await getClient();
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) {
        throw new Error("Não foi possível confirmar o link de recuperação. Verifique a conexão e tente novamente.");
      }
      const sessionUserId = data?.session?.user?.id || null;
      if (!sessionUserId) {
        throw new Error("O link de recuperação expirou ou já foi usado. Solicite um novo e-mail de recuperação ou entre com a senha atual.");
      }
      bindRecoverySession(data.session);
      if (!recoveryUserId) {
        throw new Error("Não foi possível confirmar que esta sessão veio do link de recuperação, então a senha não foi alterada. Solicite um novo link de recuperação ou entre normalmente com a senha atual.");
      }
      if (sessionUserId !== recoveryUserId) {
        // Trava antiga sobre uma sessão normal: nunca trocar a senha dela.
        throw new Error("Esta sessão não é a do link de recuperação, então a senha não foi alterada. Entre normalmente com sua senha ou solicite um novo link de recuperação.");
      }
      const { error } = await client.auth.updateUser({ password });
      if (error) {
        throw new Error(translateAuthError(error, "Não foi possível atualizar a senha.") +
          " Você pode corrigir e tentar de novo sem recarregar a página.");
      }
      // Senha trocada: a sessão do link morre aqui e o próximo acesso exige
      // login novo com a senha recém-criada.
      authGeneration += 1;
      publishAttempt += 1;
      suppressedUserId = null;
      let signOutError = null;
      try {
        const result = await client.auth.signOut({ scope: "local" });
        signOutError = result?.error || null;
      } catch (err) {
        signOutError = err;
      }
      clearAccount(true);
      if (signOutError) {
        // Não limpar o gate: se a sessão local sobreviveu à falha, a
        // restauração continua barrada até o login manual com a nova senha.
        throw new Error("A senha foi atualizada, mas não foi possível encerrar a sessão de recuperação neste aparelho. Entre manualmente com a nova senha ou tente sair novamente antes de usar o aplicativo.");
      }
      clearRecoveryMode();
      clearAccount(true);
      return true;
    })().finally(() => { updatePasswordPromise = null; });
    return updatePasswordPromise;
  }

  async function signOut() {
    suppressedUserId = null;
    authGeneration += 1;
    publishAttempt += 1;
    // Marca ANTES da tentativa: se o signOut falhar, nenhuma
    // restauração (pageshow/online/reload) ressuscita esta sessão.
    if (!recoveryMode) setSignedOutMark(currentAccount?.id || window.SF_AUTH_USER?.id || null);
    let failure = null;
    try {
      const client = await getClient();
      // Local: sair neste aparelho não derruba os demais.
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) failure = error;
    } catch (error) {
      failure = error;
    }
    if (failure && !recoveryMode) {
      // Remoto falhou: a sessão LOCAL morre aqui mesmo assim (token
      // apagado do aparelho) e a marca fica até um login manual novo.
      // Em recuperação, o token do link NÃO é expurgado.
      purgeLocalAuthStorage();
    }
    // Mesmo se a rede/CDN falhar, a UI e o Realtime precisam encerrar junto;
    // antes o erro impedia o "sf:signed-out" e o app ficava "logado" sem sessão.
    clearAccount(true);
    if (failure) {
      // Gate de recuperação preservado: se a sessão do link sobreviveu,
      // ela continua sem poder ser restaurada como login comum.
      throw new Error("Não foi possível encerrar a sessão por completo. Neste aparelho você já saiu: para voltar, entre novamente com e-mail e senha.");
    }
    // SignOut confirmado: sessão morta de verdade, marca desnecessária.
    clearSignedOutMark();
    // Cancelar a recuperação saindo da conta também limpa gate e hash.
    clearRecoveryMode();
  }

  async function restoreSession() {
    if (!configured()) return null;
    if (restorePromise) return restorePromise;
    // Link de recuperação tem prioridade sobre a marca de logout falho:
    // a sessão do link não é a sessão encerrada; ela limpa a marca e
    // segue para a troca de senha (gate continua barrando o app).
    syncRecoveryModeFromUrl(false);
    if (recoveryMode) clearSignedOutMark();
    if (!recoveryMode && readSignedOutMark()) {
      // Usuário encerrou a sessão e o signOut falhou: restauração
      // (load, pageshow do bfcache, volta da conexão) NÃO traz a conta
      // de volta. Aproveita para tentar limpar a sessão sobrevivente
      // neste aparelho; voltar só com login manual novo.
      restorePromise = (async () => {
        try {
          const client = await getClient();
          const { data } = await client.auth.getSession();
          const sessionUserId = data?.session?.user?.id;
          if (sessionUserId && signedOutMarkFor(sessionUserId)) {
            let cleanupFailed = false;
            try {
              const result = await client.auth.signOut({ scope: "local" });
              cleanupFailed = !!result?.error;
            } catch { cleanupFailed = true; }
            if (cleanupFailed) purgeLocalAuthStorage();
          } else if (sessionUserId) {
            // Sessão de outra conta: a marca não é dela (o listener de
            // auth publica essa conta; aqui só não barramos).
            clearSignedOutMark();
          }
        } catch {
          purgeLocalAuthStorage();
        }
        if (currentAccount || publishedSignature) clearAccount();
        return null;
      })().finally(() => { restorePromise = null; });
      return restorePromise;
    }
    // Reconfere a URL: o gate precisa estar ligado antes de qualquer
    // publicação, mesmo se o hash só apareceu depois deste script rodar.
    syncRecoveryModeFromUrl(false);
    if (recoveryMode) {
      const generation = authGeneration;
      restorePromise = (async () => {
        try {
          // Criar o cliente + getSession faz o detectSessionInUrl
          // processar o link (e disparar PASSWORD_RECOVERY) sem publicar
          // conta, consultar perfil ou ligar Realtime de dados.
          const client = await getClient();
          const { data, error } = await client.auth.getSession();
          if (error) throw error;
          bindRecoverySession(data?.session);
        } catch (error) {
          console.warn("Recuperação de senha Santa Força não confirmada:", error?.message || error);
        }
        // Login manual/logout durante a confirmação assumem o desfecho.
        if (generation !== authGeneration || authFlowInFlight > 0 || !recoveryMode) {
          return currentAccount;
        }
        if (currentAccount || publishedSignature) clearAccount();
        // Só o link desta página auto-abre. Trava persistida em visita
        // normal fica atrás do botão explícito na tela de login.
        if (recoveryAutoOpen) dispatchPasswordRecovery();
        return null;
      })().finally(() => { restorePromise = null; });
      return restorePromise;
    }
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
          syncRecoveryModeFromUrl(false);
          if (recoveryMode) {
            if (currentAccount || publishedSignature) clearAccount();
            return null;
          }
          if (!data?.session?.user) {
            if (currentAccount) clearAccount(); // sessão sumiu/expirou: UI acompanha
            return null;
          }
          if (suppressedUserId && data.session.user.id === suppressedUserId) return null;
          let profile;
          try {
            profile = await profileFor(client, data.session.user);
          } catch (profileError) {
            // Offline com sessão local ainda válida (expires_at no
            // futuro): entra pelo último perfil confirmado DESTE uid
            // e revalida quando a conexão voltar. Erro permanente
            // (sem perfil/papel inválido) não usa cache.
            const expiresAt = Number(data.session.expires_at || 0) * 1000;
            const cached = !profileError?.sfPermanent && expiresAt > Date.now()
              ? cachedAccount(data.session.user.id) : null;
            if (!cached) throw profileError;
            if (generation !== authGeneration || attempt !== publishAttempt) return currentAccount;
            if (recoveryMode) return null;
            return publishAccount(cached);
          }
          if (generation !== authGeneration || attempt !== publishAttempt) return currentAccount;
          if (recoveryMode) return null;
          return publishAccount(accountFrom(data.session.user, profile));
        } catch (err) {
          if (generation !== authGeneration || attempt !== publishAttempt) return currentAccount;
          if (recoveryMode) return null;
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
            if (!currentAccount) dispatchAuthOffline();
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
    resetPassword, updatePassword, confirmPasswordRecovery, signOut, restoreSession,
    // A UI pode consultar no load (ex.: reload no meio da troca, quando o
    // evento já passou) em vez de depender só de "sf:password-recovery".
    isPasswordRecovery: () => recoveryMode,
    shouldAutoOpenPasswordRecovery: () => recoveryMode && recoveryAutoOpen,
    dismissPasswordRecovery,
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
  window.addEventListener("online", () => { if (!currentAccount) restoreSession(); else revalidateAccount(); });

  /* Revalidação de papel com o app aberto: rebaixamento/promocão feita
   * por outro ADM (ou perfil alterado) não espera o token renovar.
   * Assinatura diferente republica a conta (sf:authenticated) e as
   * camadas recarregam/limpam o que era da permissão anterior. */
  let revalidating = false;
  async function revalidateAccount() {
    if (!currentAccount || recoveryMode || revalidating || authFlowInFlight > 0) return;
    if (typeof document !== "undefined" && document.hidden) return;
    revalidating = true;
    const uid = currentAccount.id;
    const generation = authGeneration;
    try {
      const client = await getClient();
      const { data, error } = await client.auth.getSession();
      if (error || !data?.session?.user || data.session.user.id !== uid) return;
      const profile = await profileFor(client, data.session.user);
      if (generation !== authGeneration || currentAccount?.id !== uid || recoveryMode) return;
      publishAccount(accountFrom(data.session.user, profile));
    } catch (error) {
      if (error?.sfPermanent && generation === authGeneration && currentAccount?.id === uid) {
        try { const client = await getClient(); await client.auth.signOut({ scope: "local" }); } catch { /* limpa abaixo */ }
        if (generation === authGeneration) clearAccount();
      }
      // Rede fora: mantém a conta atual e tenta de novo no próximo ciclo.
    } finally { revalidating = false; }
  }
  const revalidateTimer = setInterval(revalidateAccount, 60000);
  revalidateTimer?.unref?.();
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", () => { if (!document.hidden) revalidateAccount(); });
  }
  window.addEventListener("focus", revalidateAccount);
})();

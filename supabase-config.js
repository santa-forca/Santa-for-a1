/* Santa Força — configuração pública do Supabase.
 * Publishable key é própria para frontend e continua protegida por RLS.
 * Nunca inserir Secret key (sb_secret_...) nem service_role neste arquivo:
 * ele é servido ao navegador e precacheado pelo service worker.
 *
 * As opções do cliente NÃO ficam aqui: auth-supabase.js passa ao
 * createClient apenas auth { autoRefreshToken, persistSession,
 * detectSessionInUrl } (todos true) e usa os padrões do supabase-js v2
 * para realtime (ex.: eventsPerSecond padrão). Adicionar opções neste
 * objeto sem o consumidor lê-las não tem efeito algum.
 *
 * A versão do SDK também não fica aqui: ela é exata e embutida
 * (supabase-js-2.120.0.umd.js, carregado local primeiro por
 * auth-supabase.js, com fallback de CDN fixado + SRI). Origem,
 * integridade e como atualizar: SUPABASE-SDK.md.
 */
window.SF_SUPABASE_CONFIG = Object.freeze({
  projectUrl: "https://eaiblezrfjlnlldfzmgy.supabase.co",
  publishableKey: "sb_publishable_syI6nPJtLUEGk3d2KB4sMw_D5IrxrEj",
  // Opcional: URL de retorno dos e-mails de confirmação/recuperação.
  // Vazio = automático: no APK o link volta para
  // "br.com.santaforca.app://auth" (deep link liberado no Supabase,
  // intent-filter + @capacitor/app no build); no site volta para a
  // URL HTTPS atual. Preencher aqui força um destino único.
  authRedirectUrl: ""
});

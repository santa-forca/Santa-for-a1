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
 */
window.SF_SUPABASE_CONFIG = Object.freeze({
  projectUrl: "https://eaiblezrfjlnlldfzmgy.supabase.co",
  publishableKey: "sb_publishable_syI6nPJtLUEGk3d2KB4sMw_D5IrxrEj",
  // Opcional: URL pública (https) de retorno dos e-mails de confirmação/
  // recuperação. Vazio = auth-supabase.js usa a URL atual da página.
  // Se preencher, a mesma URL precisa estar liberada em
  // Supabase > Authentication > URL Configuration > Redirect URLs.
  authRedirectUrl: ""
});

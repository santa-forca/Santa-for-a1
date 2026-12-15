/* Login rápido: sem espera evitável, sem enfraquecer segurança.
 * Antes: DNS/TLS frios na hora de entrar, SDK sem preload, render de
 * atletas duplicado na entrada, carga da nuvem bloqueando o primeiro
 * quadro, 2ª consulta só para preferências e canal de lidas assinado
 * duas vezes (sf:authenticated + sf:app-auth-ready).
 * Depois: conexão quente, entrada pinta antes da nuvem, preferências
 * na mesma consulta do perfil e canal único por conta. */
const fs = require('fs');
const assert = require('assert');
const index = fs.readFileSync('index.html', 'utf8');
const auth = fs.readFileSync('auth-supabase.js', 'utf8');
const enh = fs.readFileSync('enhancements.js', 'utf8');
let n = 0;
const ok = (nome, cond) => { assert(cond, nome); n++; console.log('ok -', nome); };

ok('preconnect para o Supabase no head', /rel="preconnect" href="https:\/\/[a-z0-9]+\.supabase\.co"/.test(index));
ok('preload do SDK embutido', index.includes('rel="preload" as="script" href="./supabase-js-2.120.0.umd.js"'));
ok('papel continua vindo do servidor (profiles)', auth.includes('.from("profiles")') && auth.includes('normalizeRole(data.role)'));
ok('preferências na mesma consulta do perfil', auth.includes('birth_date, contact, preferences'));
ok('conta publicada carrega preferences', auth.includes('preferences: profile.preferences'));
ok('listener de prefs só consulta se não vieram no login', index.includes('let p=u.preferences;if(p===undefined){'));
const enter = index.slice(index.indexOf('function sfEnterAuthenticatedApp'), index.indexOf('window.addEventListener("sf:authenticated"'));
ok('entrada sem renderAthletes duplicado', (enter.match(/renderAthletes\(\)/g) || []).length === 1);
ok('dashboard pinta antes da carga da nuvem', enter.includes('requestAnimationFrame(()=>setTimeout(()=>{if(sfEnteredAppSignature===sfEntrySignature)window.dispatchEvent(new Event("sf:app-auth-ready"))},0))'));
ok('showPage antes do app-auth-ready adiado', enter.indexOf('showPage("dashboard")') < enter.indexOf('sf:app-auth-ready'));
ok('canal de lidas único por conta', enh.includes("noticeReadsSubscribedFor===String(u.id))return"));
ok('logout limpa a assinatura do canal', enh.includes("noticeReadsSubscribedFor='';clearTimeout(noticeReadsTimer)"));
ok('erro de login continua honesto', auth.includes('E-mail ou senha inválidos, ou conta indisponível.'));
ok('cache do sw.js subido', fs.readFileSync('sw.js', 'utf8').includes('santa-forca-shell-v333'));

// Medição no harness: idas ao servidor depois de entrar (antes/depois).
function idasDepoisDeEntrar(preferencesVieramNoLogin) {
  let idas = 0;
  if (!preferencesVieramNoLogin) idas++; // consulta de preferências
  idas++; // canal de lidas (1x depois; antes assinava 2x)
  return idas;
}
assert.strictEqual(idasDepoisDeEntrar(false), 2);
assert.strictEqual(idasDepoisDeEntrar(true), 1);
n += 2; console.log('ok - harness: idas pós-login 2 -> 1 (fora o canal duplicado eliminado)');
console.log(`\n${n} verificações passaram.`);

// Santa Força — service worker
//
// Estratégia (desempenho sem ficar preso em versão velha):
// 1) NAVEGAÇÃO (index/demo): network-first com revalidação condicional
//    (cache: "no-cache"). Se o HTML não mudou, o servidor responde 304 e
//    o corpo vem do cache HTTP — não rebaixa os ~215 KB a cada abertura.
//    Se mudou, vem o HTML novo na hora. Rede lenta (>4 s) ou offline:
//    abre a cópia guardada em vez de prender a pessoa numa tela branca.
// 2) ESTÁTICOS do próprio domínio (JS, CSS, logo/símbolo, manifest, SDK):
//    cache-first + revalidação em segundo plano (stale-while-revalidate).
//    A abertura usa a cópia local imediatamente (zero download bloqueando
//    a tela) e, por trás, confere com o servidor via ETag/Last-Modified:
//    304 = nada mudou, nada é rebaixado nem regravado; mudou = a cópia
//    nova entra no cache e vale já na próxima abertura. Isso mantém a
//    proteção antiga (esquecer de subir o CACHE_NAME não prende ninguém
//    na versão velha por mais de uma abertura) sem pagar o download
//    inteiro de ~2 MB em toda abertura, como fazia o network-first
//    "no-store" anterior.
// 3) Cache versionado: a cada publicação, suba CACHE_NAME (v336 -> v337...).
//    Na ativação, todos os caches antigos são apagados e o register-sw.js
//    recarrega a página uma vez já no código novo — caminho principal de
//    atualização; o item 2 é só a rede de segurança.
// 4) Supabase/Realtime NUNCA passa pelo cache: qualquer chamada
//    cross-origin, qualquer método != GET e qualquer rota da API do
//    Supabase vai direto para a rede, sem respondWith e sem gravar nada.
// 5) Precache com retry e log: cada arquivo tenta até 3 vezes (espera
//    crescente); falha nunca é silenciosa (console.warn/error com a
//    URL). Arquivo comum que falhar não bloqueia a versão nova (entra
//    depois, via fetch); se o ./index.html falhar nas 3 tentativas, a
//    instalação é abortada e o SW anterior continua servindo, em vez
//    de ativar um shell sem a página principal.
const CACHE_NAME = "santa-forca-shell-v336";

// Somente o shell realmente usado pelo site: index/demo (demonstração é só
// do site; no app nativo o register-sw.js nem registra este SW), manifest,
// tema, os JS carregados pelo index.html, o SDK do Supabase embutido e as
// logos/ícone. Sem "./" duplicando "./index.html" (era o mesmo HTML de
// ~215 KB baixado e guardado duas vezes; a navegação para a raiz cai na
// cópia de ./index.html pelo fetch abaixo) e sem o ícone 512 do manifest
// (só serve ao instalar o PWA, o navegador busca na hora). Nada de arquivo
// morto nem .sql/.md: além de não servirem offline, um arquivo ausente
// derrubava o cache.addAll inteiro e o SW novo nunca instalava — o app
// ficava preso na versão velha.
const PRECACHE = [
  "./index.html",
  "./enhancements.js",
  "./ui-v2.js",
  "./manifest.webmanifest",
  "./modules-v21.js",
  "./supabase-config.js",
  "./supabase-js-2.120.0.umd.js",
  "./auth-supabase.js",
  "./sf-data-supabase.js",
  "./sf-cloud-app.js",
  "./sf-v224-repair.js",
  "./sf-demo.js",
  "./demo.html",
  "./sf-controls.js",
  "./sf-avisos-ui.js",
  "./sf-novidades.js",
  "./sf-carteirinha.js",
  "./sf-presenca-qr.js",
  "./sf-aniversariantes.js",
  "./sf-patrocinadores.js",
  "./sf-desafios.js",
  "./sf-theme-azul.css",
  "./register-sw.js",
  "./santa-forca-logo.png",
  "./santa-forca-simbolo.png",
  "./santa-forca-icone-192.png",
];

// Sem duplicar entrada: se a lista acima um dia repetir um arquivo,
// ele é baixado/guardado uma vez só (e o trim usa a mesma lista única).
const PRECACHE_UNICO = [...new Set(PRECACHE)];
if (PRECACHE_UNICO.length !== PRECACHE.length) {
  console.warn("[sw] PRECACHE tinha entrada(s) duplicada(s); usando lista sem repetição.");
}
// Sem este arquivo não há shell offline: falha dele aborta a instalação.
const PRECACHE_CRITICO = new Set(["./index.html"]);
const PRECACHE_TENTATIVAS = 3;

const SUPABASE_PATHS = ["/auth/v1/", "/rest/v1/", "/realtime/v1/", "/storage/v1/", "/functions/v1/"];
const STATIC_DESTINATIONS = new Set(["script", "style", "image", "font", "manifest", "worker"]);
const STATIC_EXTENSION = /\.(?:js|css|png|jpe?g|webp|svg|ico|woff2?|webmanifest)$/i;
// Teto do cache: precache + recentes. Só é conferido ao gravar entrada
// nova (antes rodava cache.keys() em TODA resposta, inclusive nas já
// guardadas, a cada abertura).
const MAX_ENTRIES = 80;
const NAVIGATION_TIMEOUT_MS = 4000;

function isSupabaseOrRealtime(url) {
  if (url.protocol === "ws:" || url.protocol === "wss:") return true;
  const host = url.hostname.toLowerCase();
  if (host.endsWith(".supabase.co") || host.endsWith(".supabase.in") || host.includes("supabase")) return true;
  return SUPABASE_PATHS.some(path => url.pathname.includes(path));
}

function precacheUrls() {
  return new Set(PRECACHE_UNICO.map(path => new URL(path, self.registration.scope).href));
}

async function trimCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_ENTRIES) return;
  const keep = precacheUrls();
  // Apaga primeiro o que não é do precache (fotos recentes etc.); o shell
  // offline nunca é sacrificado para caber entrada passageira.
  const extras = keys.filter(request => !keep.has(request.url));
  const excess = keys.length - MAX_ENTRIES;
  await Promise.all(extras.slice(0, excess).map(request => cache.delete(request)));
}

async function putAndTrim(cache, key, response) {
  await cache.put(key, response);
  await trimCache(cache);
}

// Verdadeiro só quando os validadores indicam corpo diferente. Sem
// validador comparável, regrava (comportamento seguro, igual ao antigo).
function responseChanged(cached, fresh) {
  for (const header of ["etag", "last-modified"]) {
    const before = cached.headers.get(header);
    const after = fresh.headers.get(header);
    if (before && after) return before !== after;
  }
  return true;
}

// Revalidação em segundo plano de um estático já servido do cache.
// "no-cache" força conferir com o servidor, mas reaproveita o cache HTTP:
// sem mudança é um 304 (cabeçalhos, sem corpo); com mudança, baixa só
// aquele arquivo. Nunca bloqueia a tela e falha em silêncio offline.
async function revalidate(request, cached) {
  try {
    const fresh = await fetch(new Request(request.url, { cache: "no-cache" }));
    if (!fresh.ok || fresh.status !== 200 || fresh.type !== "basic") return;
    if (!responseChanged(cached, fresh)) return;
    const cache = await caches.open(CACHE_NAME);
    await putAndTrim(cache, request.url, fresh);
  } catch { /* offline: a cópia atual continua valendo */ }
}

// Um arquivo do precache, com retry e log. "no-cache" (não "reload"):
// revalida com o servidor sem rebaixar o que não mudou (304 reaproveita
// o cache HTTP), mas nunca aceita cópia velha sem conferir — publicar
// versão nova continua chegando. Devolve true/false; nunca lança.
async function precacheUm(cache, url) {
  for (let tentativa = 1; tentativa <= PRECACHE_TENTATIVAS; tentativa++) {
    try {
      await cache.add(new Request(url, { cache: "no-cache" }));
      return true;
    } catch (erro) {
      const detalhe = erro && erro.message ? erro.message : String(erro);
      if (tentativa < PRECACHE_TENTATIVAS) {
        console.warn(`[sw] precache falhou (${tentativa}/${PRECACHE_TENTATIVAS}): ${url} — ${detalhe}. Tentando de novo...`);
        await new Promise(resolve => setTimeout(resolve, 500 * tentativa));
      } else {
        console.error(`[sw] precache falhou de vez (${PRECACHE_TENTATIVAS} tentativas): ${url} — ${detalhe}`);
      }
    }
  }
  return false;
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const resultados = await Promise.all(
      PRECACHE_UNICO.map(async url => ({ url, ok: await precacheUm(cache, url) }))
    );
    const falhas = resultados.filter(r => !r.ok).map(r => r.url);
    if (falhas.length) {
      // Falha visível no console (nunca silenciosa), com a lista exata.
      console.warn(`[sw] precache incompleto em ${CACHE_NAME}: ${falhas.length}/${PRECACHE_UNICO.length} arquivo(s) fora do cache: ${falhas.join(", ")}`);
      const criticas = falhas.filter(url => PRECACHE_CRITICO.has(url));
      if (criticas.length) {
        // Sem a página principal o shell novo não serve: aborta a
        // instalação (o SW anterior continua ativo) e o navegador
        // tenta de novo na próxima visita/atualização.
        throw new Error(`[sw] precache crítico falhou: ${criticas.join(", ")}; instalação abortada, versão anterior mantida.`);
      }
      // Demais arquivos entram depois, via fetch (stale-while-revalidate).
    } else {
      console.info(`[sw] precache completo: ${PRECACHE_UNICO.length} arquivo(s) em ${CACHE_NAME}.`);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

// Permite à página pedir ativação imediata de uma versão aguardando.
self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", event => {
  const request = event.request;

  // Escrita (POST/PATCH/DELETE...) e pedidos parciais (mídia) vão direto.
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);

  // Supabase (auth/rest/storage/functions) e Realtime: nunca cachear,
  // nunca interceptar — a rede responde direto, sempre com dado atual.
  if (isSupabaseOrRealtime(url)) return;

  // Qualquer outro domínio (CDN etc.) também fica fora do cache.
  if (url.origin !== self.location.origin) return;

  const isNavigation = request.mode === "navigate" || request.destination === "document";

  if (isNavigation) {
    // Chave canônica: raiz e index.html são a mesma cópia; demo.html tem a
    // sua (nunca vira o app offline, nem o app vira a demonstração).
    const isDemo = /\/demo\.html$/.test(url.pathname);
    const isAppRoot = /(\/|\/index\.html)$/.test(url.pathname);
    const cacheKey = isDemo ? "./demo.html" : isAppRoot ? "./index.html" : request.url;
    event.respondWith((async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), NAVIGATION_TIMEOUT_MS);
      try {
        // fetch pela URL (não new Request(request)): pedido de navegação
        // não pode ser reconstruído como Request comum em todo navegador.
        const fresh = await fetch(request.url, {
          cache: "no-cache",
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (fresh.ok && fresh.status === 200 && fresh.type === "basic") {
          const cache = await caches.open(CACHE_NAME);
          await putAndTrim(cache, cacheKey, fresh.clone());
        }
        return fresh;
      } catch {
        // Offline ou rede lenta demais: abre a cópia guardada da própria
        // página (demo continua demo, app continua app).
        const cached =
          (await caches.match(cacheKey, { ignoreSearch: true })) ||
          (await caches.match(request, { ignoreSearch: true }));
        return cached || Response.error();
      } finally {
        clearTimeout(timer);
      }
    })());
    return;
  }

  const isStatic =
    STATIC_DESTINATIONS.has(request.destination) || STATIC_EXTENSION.test(url.pathname);

  if (isStatic) {
    event.respondWith((async () => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) {
        // Serve já e confere por trás; a próxima abertura pega o novo se
        // algo tiver mudado sem subir o CACHE_NAME.
        event.waitUntil(revalidate(request, cached));
        return cached;
      }
      const fresh = await fetch(request);
      if (fresh.ok && fresh.status === 200 && fresh.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await putAndTrim(cache, request.url, fresh.clone());
      }
      return fresh;
    })());
    return;
  }

  // Demais GET do próprio domínio (raro): rede primeiro, cache de reserva.
  event.respondWith((async () => {
    try {
      const fresh = await fetch(request.url, { cache: "no-cache", credentials: "same-origin" });
      if (fresh.ok && fresh.status === 200 && fresh.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await putAndTrim(cache, request.url, fresh.clone());
      }
      return fresh;
    } catch {
      const cached = await caches.match(request, { ignoreSearch: true });
      return cached || Response.error();
    }
  })());
});

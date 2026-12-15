// Santa Força — service worker
//
// Estratégia anti-versão-velha:
// 1) NETWORK-FIRST para tudo do próprio domínio (HTML, JS, CSS, tema, logo,
//    manifest): com internet, o navegador sempre busca a versão nova no
//    servidor (cache: "no-store", ignorando também o cache HTTP) e só usa o
//    cache como reserva offline. Assim, avisos/tema/logo novos chegam mesmo
//    se alguém esquecer de subir a versão do cache abaixo.
// 2) Cache versionado: a cada publicação, suba CACHE_NAME (v320 -> v321...).
//    Na ativação, todos os caches antigos são apagados.
// 3) Supabase/Realtime NUNCA passa pelo cache: qualquer chamada cross-origin,
//    qualquer método != GET e qualquer rota da API do Supabase vai direto
//    para a rede, sem respondWith e sem gravar nada.
const CACHE_NAME = "santa-forca-shell-v328";

// Somente o shell realmente usado pelo site: index/demo (demonstração é só
// do site; no app nativo o register-sw.js nem registra este SW), manifest,
// tema, os JS carregados pelo index.html, o SDK do Supabase embutido e as
// logos/ícones. Nada de arquivo morto nem .sql/.md: além de não servirem
// offline, um arquivo ausente
// derrubava o cache.addAll inteiro e o SW novo nunca instalava — o app
// ficava preso na versão velha.
const PRECACHE = [
  "./",
  "./index.html",
  "./enhancements.js",
  "./ui-v2.js",
  "./manifest.webmanifest",
  "./modules-v21.js",
  "./sf-chat.js",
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
  "./santa-forca-icone-512.png",
];

const SUPABASE_PATHS = ["/auth/v1/", "/rest/v1/", "/realtime/v1/", "/storage/v1/", "/functions/v1/"];

function isSupabaseOrRealtime(url) {
  if (url.protocol === "ws:" || url.protocol === "wss:") return true;
  const host = url.hostname.toLowerCase();
  if (host.endsWith(".supabase.co") || host.endsWith(".supabase.in") || host.includes("supabase")) return true;
  return SUPABASE_PATHS.some(path => url.pathname.includes(path));
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // cache: "reload" força buscar no servidor, sem reaproveitar cópia
    // velha do cache HTTP. allSettled: um asset que falhe não impede a
    // instalação da versão nova (ele entra depois, via fetch network-first).
    await Promise.allSettled(
      PRECACHE.map(url => cache.add(new Request(url, { cache: "reload" })))
    );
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

  event.respondWith((async () => {
    try {
      // Network-first de verdade: no-store ignora o cache HTTP do
      // navegador, então JS/CSS/tema/logo/HTML vêm sempre do servidor.
      const fresh = await Promise.race([
        fetch(new Request(request, { cache: "no-store" })),
        new Promise((_, reject) => setTimeout(() => reject(new Error("tempo esgotado")), 8000)),
      ]);
      if (fresh.ok && fresh.status === 200 && fresh.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        // Só a raiz/index grava em ./index.html; demo.html e demais
        // navegações gravam na própria URL (não viram o app offline).
        const isAppRoot = isNavigation && /(\/|\/index\.html)$/.test(url.pathname);
        await cache.put(isAppRoot ? "./index.html" : request, fresh.clone());
        // Teto do cache: mantém no máximo 80 entradas (precache + recentes).
        const keys = await cache.keys();
        if (keys.length > 80) await Promise.all(keys.slice(0, keys.length - 80).map(k => cache.delete(k)));
      }
      return fresh;
    } catch {
      // Offline: só aqui o cache entra, como reserva.
      const cached =
        (await caches.match(request, { ignoreSearch: true })) ||
        (isNavigation ? await caches.match("./index.html") : null);
      return cached || Response.error();
    }
  })());
});

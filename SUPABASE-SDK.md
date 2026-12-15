# SDK do Supabase embutido (versão exata)

## O que mudou

Antes, `auth-supabase.js` fazia `import()` de `@supabase/supabase-js@2`
(faixa flutuante) em CDNs ESM (`esm.sh`, `cdn.jsdelivr.net/.../+esm`,
`esm.run`), sem SRI. Problemas: qualquer publicação nova da linha 2.x
entrava sozinha, sem teste, podendo quebrar login/realtime; e sem
internet na primeira abertura o app não conseguia nem carregar a
biblioteca para logar.

Agora o SDK vai **embutido** no projeto, em versão exata:

- Arquivo: `supabase-js-2.120.0.umd.js` (raiz do repositório, ao lado de
  `auth-supabase.js`).
- É o `dist/umd/supabase.js` oficial do pacote
  `@supabase/supabase-js@2.120.0` — bundle UMD autocontido (auth,
  postgrest, realtime, storage e functions dentro do mesmo arquivo),
  que expõe o global `supabase` com `createClient`. O corpo do arquivo
  é o oficial byte a byte; só foi acrescentado um cabeçalho com
  origem/versão e o aviso de licença MIT (o bundle minificado não traz
  o aviso, e a licença exige incluí-lo nas cópias).
- `auth-supabase.js` carrega **local primeiro** (URL derivada do próprio
  `auth-supabase.js`, então funciona no Capacitor, no GitHub Pages em
  subpasta e em `file://`). Só se o arquivo local faltar ou falhar é que
  ele tenta os CDNs, na **mesma versão exata** e com **SRI**:
  - `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js`
  - `https://unpkg.com/@supabase/supabase-js@2.120.0/dist/umd/supabase.js`
  - SRI dos dois: `sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV`
    (conferido: os dois CDNs servem bytes idênticos aos do pacote npm).
  Os CDNs ESM antigos saíram porque transformam o pacote — os bytes
  servidos não são os do arquivo oficial, então não há SRI estável.
- Cada fonte tem teto de 15 s; se todas falharem, o erro diz isso
  explicitamente (nada de fingir que conectou) e a próxima tentativa
  (a restauração de sessão já tenta de novo, e o evento `online`
  também) pode reaproveitar um carregamento que termine atrasado.

A versão 2.120.0 é a que a faixa flutuante `@2` resolvia no dia da
correção (14/12/2026), ou seja: o comportamento é o mesmo que já estava
em produção, só que agora fixado e testável.

## Origem e integridade (conferido em 14/12/2026)

- Tarball oficial: `https://registry.npmjs.org/@supabase/supabase-js/-/supabase-js-2.120.0.tgz`
- Integridade do tarball (a mesma publicada no registro npm):
  `sha512-OYTEJXaNElU3rx1lyIIsaA2kiGGN0yKDCWRhoYfL528hHyHAjiHaQw8Hulte+xRTaUkYLOCs2USyaGiL9xgRlA==`
- `dist/umd/supabase.js` original: 222.811 bytes,
  SHA-256 `41d8bb734a812c41b876a55beb410fe817b5f3910effa2c0cae5199efdd1e474`
- `supabase-js-2.120.0.umd.js` neste repositório (cabeçalho + original):
  225.128 bytes,
  SHA-256 `6dafa536fd6112871f182bc759c92a28e9a7b5e622a1b7351664e62693838cba`
- Licença: MIT, Copyright (c) 2020 Supabase (texto completo no
  cabeçalho do arquivo embutido).
- Custo: ~225 KB a mais no APK e no site (sem compressão; o GitHub
  Pages e o Android comprimem na entrega/instalação).

## O que a allowlist/workflow e o service worker precisam ganhar

Sem isto o APK sai **sem** o SDK local e volta a depender de CDN (o
fallback segura o login com internet, mas perde o ganho offline):

1. `.github/workflows/android-apk.yml`, em `WWW_ALLOWLIST`, adicionar:
   `supabase-js-2.120.0.umd.js`
2. No mesmo workflow, a conferência "todo JS/CSS da allowlist precisa
   ser carregado pelo index.html" precisa de exceção para este arquivo,
   igual à que já existe para o `sw.js`: quem carrega o SDK é o
   `auth-supabase.js` (dinamicamente), não um `<script>` no
   `index.html`. Sugestão: tratar como o `sw.js`, conferindo com
   `grep -qF 'supabase-js-' auth-supabase.js` (o nome é montado a
   partir de `SDK_VERSION`). Alternativa: adicionar
   `<script src="./supabase-js-2.120.0.umd.js"></script>` antes do
   `auth-supabase.js` no `index.html` — o loader detecta o global já
   carregado e não baixa de novo; mas aí o SDK é parseado em toda
   abertura, mesmo sem uso, e perde-se a simplicidade do carregamento
   sob demanda.
3. `sw.js`: adicionar `"./supabase-js-2.120.0.umd.js"` ao `PRECACHE` e
   subir o `CACHE_NAME` (ex.: v318 → v319), para o site também ter o
   SDK offline já na primeira visita. (Sem isso ele ainda entra no
   cache via fetch network-first depois do primeiro uso online.)
4. `SUPABASE-SDK.md` (este arquivo) **não** entra no www/APK: é só
   documentação da raiz, como os demais `.md`.

## Como atualizar o SDK (quando for decidido)

1. Escolher a versão exata nova e baixar o tarball oficial:
   `npm pack @supabase/supabase-js@<versão>`
2. Conferir a integridade do tarball contra o registro:
   `npm view @supabase/supabase-js@<versão> dist.integrity` e comparar
   com o sha512 do arquivo baixado.
3. Extrair `package/dist/umd/supabase.js`, conferir tamanho e SHA-256,
   calcular o SRI novo (`sha384-...` em base64) e confirmar que
   jsDelivr/unpkg servem os mesmos bytes naquela versão.
4. Criar `supabase-js-<versão>.umd.js` com o mesmo cabeçalho (versão,
   origem, hashes e licença atualizados) e apagar o arquivo da versão
   antiga — nunca deixar dois SDKs no repositório.
5. Em `auth-supabase.js`, trocar `SDK_VERSION` e `SDK_CDN_INTEGRITY`
   (o nome do arquivo local e as URLs de CDN derivam da versão).
6. Atualizar allowlist do workflow, precache do `sw.js` (+
   `CACHE_NAME`), o comentário em `supabase-config.js` e este arquivo.
7. Testar antes de publicar: `node --check` nos arquivos, login,
   restauração de sessão, realtime (avisos/chat) e recuperação de
   senha, no site e no APK.

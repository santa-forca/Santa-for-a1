> **Documento histórico da versão 2.2.6** (inclusive o nome do cache do service worker citado abaixo). Para gerar/instalar o APK atual, siga `APK-BUILD-INSTRUCOES.md`; a versão vigente está em `manifest.webmanifest`.

# Santa Força 2.2.6 — instalação e atualização

## Publicar os arquivos do aplicativo

1. Faça uma cópia de segurança do repositório/hospedagem atual.
2. Extraia o ZIP e copie o conteúdo da pasta do projeto para a mesma raiz em que está o `index.html`, mantendo a estrutura de pastas.
3. Publique os arquivos atualizados, incluindo `index.html`, `modules-v21.js`, `sf-cloud-app.js`, `sf-data-supabase.js`, `sw.js`, `manifest.webmanifest` e `MIGRACAO-2.2.6-PERFIS-BIBLIOTECA.sql`.
4. Aguarde a hospedagem publicar os arquivos e faça uma recarga forçada no navegador. O Service Worker usa o cache `santa-forca-shell-v306` para descartar a versão anterior.

## Atualização do banco Supabase

1. Faça backup do banco atual.
2. No SQL Editor do Supabase, confira se existem `public.athletes`, `public.exercise_library`, `public.team_lineups`, `public.games`, o bucket `sf-team-media` e as tabelas `public.team_media` e `public.team_documents`, além das funções `public.is_sf_admin()` e `public.sf_owns_athlete(uuid)`.
3. Revise o arquivo `MIGRACAO-2.2.6-PERFIS-BIBLIOTECA.sql` com o esquema efetivamente utilizado no projeto.
4. Só então execute essa migração. Ela é idempotente para as colunas e políticas que altera, mas pressupõe que as tabelas e a função administrativa já existam.
5. Não execute novamente `supabase_setup.sql` em um banco que já contém dados. Não execute migrações históricas 2.2.5 sem revisar o estado atual.

## Armazenamento de fotos e vídeos

O bucket `sf-team-media` permanece privado. A leitura é limitada ao administrador, aos vídeos de exercícios publicados e à própria foto do atleta vinculado. O aplicativo permite fotos JPG/PNG/WEBP até 2 MB e vídeos MP4/WEBM/MOV até 50 MB. O envio é exclusivo do administrador; atletas autenticados podem visualizar apenas os materiais publicados. A reprodução utiliza URLs assinadas, não links públicos permanentes.

## Limites de validação

A atualização foi validada estaticamente com `node --check` nos arquivos JS e nos scripts inline. Não foi possível autenticar contra o Supabase remoto nem testar as políticas RLS, Storage, câmera ou reprodução em um Android físico nesta execução. Use `TESTES-2.2.6.md` para validar esses pontos com as contas reais autorizadas.

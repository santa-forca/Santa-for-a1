# Santa Força — correção de avisos, calendário, tema, logo e controles

> **NOTA DE ATUALIZAÇÃO (nova identidade):** as paletas e logos anteriores descritas abaixo foram substituídas pela nova paleta **preto, vermelho (#da030a) e branco** e pela **logo nova (escudo SANTA FORÇA branco sobre preto, bola vermelha, igreja/cacto/estrela brancos)**. O texto abaixo fica como registro histórico daquela correção e não descreve a regra visual atual.

Data: 14/12/2026. Trabalho feito por agentes por arquivo (design e APK com 5 agentes cada), integrado e validado localmente. **Nada foi publicado no GitHub nem alterado no Supabase real.**

## Causa raiz: ADM publica aviso e atleta não vê

Não era uma causa só; eram várias somadas:

1. **Realtime provavelmente desligado no banco**: nenhuma migração do repositório adicionava `public.notices` (nem `trainings`) à publicação `supabase_realtime`. Sem isso, o Supabase não entrega eventos e o atleta só veria o aviso ao reabrir o app.
2. **Subscribe fingia sucesso**: `sf-data-supabase.js` resolvia a assinatura sem ouvir o status do canal; erro de RLS/publicação ficava silencioso.
3. **Refresh pós-publicação sumia**: `saveNotice` chamava `loadCloudState()`, que retorna sem fazer nada se já houver carga em andamento.
4. **Erro invisível**: sem conexão pronta, o erro ia para um banner atrás do diálogo modal — o ADM clicava em publicar, nada era enviado e nada aparecia.
5. **Ordem invertida**: a lista fazia `.reverse()` sobre consulta já descendente; o aviso novo ia para o fim.
6. **Login manual não disparava o evento de autenticação pronta**, então carga cloud/realtime podiam não iniciar.
7. **Treinos não tinham realtime** — só avisos; calendário do atleta não atualizava com o app aberto.
8. **Cópias inline antigas** de enhancements/modules/ui-v2 dentro do `index.html` venciam os arquivos externos corrigidos. Na integração, as cópias inline foram substituídas pelo carregamento dos arquivos externos.
9. **Service worker cache-first** prendia versão velha do app (e precache com arquivo inexistente impedia a instalação do SW novo).

## Correções aplicadas

- **Avisos**: publicação com validação de papel/UUID, confirmação do retorno do Supabase, erro visível dentro do formulário, refresh direcionado, ordem mais-novo-primeiro, realtime com reconexão/retry e erro visível, toast + badge de não lidos para o atleta (`sf-avisos-ui.js`).
- **Calendário/treinos**: realtime de `trainings` igual ao de avisos; ADM lança treino e o atleta recebe na hora (calendário, próxima atividade, toast "Novo treino").
- **Auth**: login/restauração disparam o evento de auth pronta uma única vez; `SF_AUTH_USER.id` é sempre o auth uid (para `published_by`/RLS); logout local; listener de mudança de sessão.
- **Dados**: erros RLS em português e visíveis; update/delete sem linha afetada viram erro (sem falso sucesso).
- **Tema**: interface/layout mantidos; dourado/amarelo trocado por **preto, azul e branco** em `index.html`, `styles.css`, `ui-v2.css`, camada `sf-theme-azul.css`, `theme-customizer.js` (padrão Preto e Azul, migração de preferência dourada salva), manifest e SVGs.
- **Logo nova**: `santa-forca-logo.png` (completa) e `santa-forca-simbolo.png` (só SF) gerados da arte enviada; usados no topo, login, banner/hero, favicon, manifest, brand/hero SVG e ícones/splash Android em `res/`.
- **Controles no design do app**: `sf-controls.js` substitui selects, data/hora e diálogos nativos (confirm/alert/prompt) por componentes preto/azul/branco, mantendo valores e eventos dos campos originais.
- **Service worker**: network-first (versão nova sempre chega com internet), cache v308, Supabase/realtime nunca cacheado, precache com os arquivos novos.
- **APK**: workflow corrigido (falha cedo se faltar arquivo novo, confere conteúdo do APK, versionCode crescente, ícone/splash azuis). O build é Capacitor (não Cordova); `config.xml` criado como referência. Instruções em `APK-BUILD-INSTRUCOES.md` e auditoria em `APK-PERMISSOES-PLUGINS.md`.

## O que o usuário precisa fazer (obrigatório para o online funcionar)

1. **Rodar a migração no Supabase**: abrir o projeto → **SQL Editor** → **New query** → colar todo o conteúdo de `MIGRACAO-CORRECAO-AVISOS-CALENDARIO.sql` → **Run**. É idempotente (pode rodar de novo). Ela garante tabelas/colunas, RLS (autenticados leem; só admin escreve) e adiciona `notices` + `trainings` ao realtime.
2. **Enviar os arquivos corrigidos para o GitHub** (commit + push), incluindo os arquivos novos (`sf-controls.js`, `sf-avisos-ui.js`, `sf-theme-azul.css`, logos, `res/`, migração e relatórios).
3. **Gerar o novo APK**: GitHub → **Actions** → **Gerar APK Android** → **Run workflow** → baixar o artifact e instalar. Detalhes em `APK-BUILD-INSTRUCOES.md`.
4. **Testar com dois celulares** seguindo `QA-CHECKLIST.md`: ADM publica aviso e treino; atleta com app aberto deve ver na hora, com badge e aviso na tela.

## Testes realizados

- `node --check` em todos os JS da raiz e nos scripts inline restantes do `index.html`: OK.
- Harnesses com DOM/Supabase simulados: publicação de aviso/treino pelo ADM, recebimento realtime pelo atleta, bloqueio de atleta publicando, logout encerrando assinaturas, badges/toasts, controles customizados (data/hora), auth (9 cenários), camada de dados (40 verificações).
- SQL validado com parser oficial do PostgreSQL (39 comandos, sem erro de sintaxe).
- Logo/ícones/splash conferidos visualmente.

## Limites honestos

- Não foi testado contra o Supabase real nem em aparelho físico; a confirmação final é rodar a migração + testar nos dois celulares.
- Notificação com o app **fechado** (push) ainda não existe: hoje o aviso chega com o app aberto (realtime) ou ao abrir. Push real exige plugin + Firebase (caminhos descritos em `APK-PERMISSOES-PLUGINS.md`).
- O APK gerado é debug (instala direto no celular; não serve para Play Store sem assinatura própria).
- Escolhas de tema alternativo nas Configurações ficam neutralizadas visualmente pela camada azul enquanto ela estiver ativa.

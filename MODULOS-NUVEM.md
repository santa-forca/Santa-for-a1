# Módulos esportivos na nuvem (frente 3 — "Santa Força 100% online")

Estatísticas individuais, avaliações físicas, planos de treino, competições,
lembretes, galeria, documentos e placar ao vivo deixaram de ser só
`localStorage`: com conta real (ADM/atleta), a fonte oficial é o Supabase.

## Para ativar (ordem)

1. Executar **`MIGRACAO-MODULOS-NUVEM.sql`** no SQL Editor do Supabase
   (depois das migrações do núcleo; é idempotente e não apaga dados).
   Ela cria/repara `player_game_stats`, `physical_assessments`,
   `training_plans`, `competitions` (+ `games.competition_id`, `status`,
   `current_period`, `live_base_home/away`), `sf_reminders`, `team_media`,
   `team_documents`, `game_score_events`, o bucket privado `sf-team-media`
   com políticas de Storage, RLS de todos os módulos e a publicação
   `supabase_realtime` (placar obrigatório + demais módulos).
2. Publicar o app atualizado (subir a versão do cache em `sw.js` na
   integração, como pede o comentário do próprio arquivo).
3. No aparelho do ADM, abrir a **Central esportiva** e, se houver o aviso,
   tocar em **"Enviar registros locais antigos para a nuvem"** — os dados
   que estavam só naquele aparelho sobem uma única vez (estatísticas e
   avaliações sem atleta da nuvem vinculado são puladas e avisadas).

## Como funciona

- **Leitura:** ADM vê tudo; atleta lê as próprias estatísticas/avaliações,
  lembretes gerais ou endereçados a ele e o conteúdo compartilhado
  (planos, competições, placar, galeria, documentos). Quem decide é o RLS;
  a tela do atleta é somente leitura (sem formulários nem excluir).
- **Escrita:** só ADM, sempre confirmada pelo Supabase antes do aviso de
  sucesso. Erro do servidor (RLS, tabela ausente, validação) aparece na
  tela e nada é dado como salvo.
- **Offline honesto:** leitura usa cache local (`sf-cache-*`) com aviso na
  tela; gravação sem internet (estatística, avaliação, plano, competição,
  lembrete, ponto do placar, vínculo) entra na fila
  `sf-modules-pending-v1`, marcada como pendente, e sincroniza sozinha
  quando a conexão voltar (botão manual na Central esportiva). Upload de
  foto/documento e finalizar/cancelar placar exigem conexão e avisam.
- **Placar ao vivo:** cada ponto é um `game_score_events`; o placar é
  `games.live_base_* + soma dos eventos`, chega por Realtime aos outros
  aparelhos e, ao finalizar, grava `home_score/away_score` +
  `status='Encerrada'` no evento do calendário. Cancelar apaga os eventos
  e restaura o placar anterior.
- **Galeria/documentos:** arquivo no bucket privado `sf-team-media`
  (foto comprimida em JPEG; documento até 10 MB), metadados em
  `team_media`/`team_documents`, abertura por URL assinada de 1 hora.
  Vídeo da galeria continua sendo link externo (YouTube/Vimeo/MP4),
  agora salvo na nuvem (`kind='video'`).
- **Demonstração sem conta:** existe somente no site, local e rotulada
  como demonstração. O aplicativo nativo (APK) não tem modo demonstração:
  nele, só conta real.
- **Limite atual:** cada módulo carrega os 500 registros mais recentes.

## Teste

`node teste-modulos-nuvem.js` — harness com DOM/Supabase simulados:
leitura da nuvem, gravação online, fila offline + sincronização, erro do
servidor sem fingir sucesso, vínculo competição, placar ao vivo +
finalizar, galeria/documentos com URL assinada e exclusão do arquivo,
migração do legado local e atleta em somente leitura.

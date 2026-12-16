# Ordem das migrações SQL do Santa Força

Índice COMPLETO dos 19 arquivos `.sql` da raiz do repositório: ordem segura
para um banco novo e situação de cada um no Supabase atual do projeto.

> ⚠️ **Não reaplicar no banco atual fora desta ordem** — e, em geral, não
> reaplicar nada sem ler o cabeçalho do arquivo. Várias migrações são
> idempotentes, mas elas recriam políticas/RPCs: rodar uma antiga por último
> **desfaz** correções das novas (ex.: reaplicar só o check-up reabre apagar
> atleta ativo via API; reaplicar o chat/capacidade depois das correções da
> base sobrescreve RPCs corrigidas). Se um dia for preciso reaplicar algo,
> repetir a sequência inteira a partir daquele ponto, na ordem da tabela,
> com backup recente conferido antes.

Legenda da coluna **Situação**:

- **✅ aplicada** — já rodou no Supabase atual; não rodar de novo.
- **✅ aplicada em 15/12/2026** — idem, com a data registrada.
- **◐ absorvida/substituída** — correção pontual cujo efeito já está garantido
  por migração posterior da lista; **não rodar separada no banco atual**.
  Num banco novo ela pode rodar na posição indicada (é idempotente) ou ser
  pulada, desde que as posteriores rodem — o resultado final é o mesmo.
- **⛔ NÃO EXECUTAR** — fora da ordem; ver aviso no fim.

| # | Arquivo | Situação | Observação |
|---|---------|----------|------------|
| 1 | `supabase_setup.sql` | ✅ aplicada | Esquema inicial (profiles, athletes, games, trainings, notices etc.). |
| 2 | `MIGRACAO-2.2.1-TABELAS-AUSENTES.sql` | ✅ aplicada | Cria `notices` e `team_media` se faltarem. |
| 3 | `MIGRACAO-CORRECAO-AVISOS-CALENDARIO.sql` | ✅ aplicada | Leitura de avisos/treinos pelo atleta, escrita só ADM, Realtime de `notices`/`trainings`. |
| 4 | `MIGRACAO-SF-224-INCREMENTAL.sql` | ✅ aplicada | 2.2.4 incremental: `sf_project_settings`, vínculo atleta↔conta. |
| 5 | `MIGRACAO-CADASTRO-AUTOMATICO-ATLETAS.sql` | ◐ absorvida | Trigger de cadastro automático; redefinido/garantido depois por 2.2.5, capacidade e correções da base. |
| 6 | `MIGRACAO-2.2.5-COMPLETA.sql` | ✅ aplicada | Ficha esportiva, `project_settings`, grupo geral do chat (histórico). |
| 7 | `MIGRACAO-2.2.6-PERFIS-BIBLIOTECA.sql` | ✅ aplicada | Perfis completos, biblioteca de vídeos, escalações por evento, bucket `sf-team-media`. |
| 8 | `MIGRACAO-PERFIL-NUVEM.sql` | ◐ absorvida | Perfil na conta (`photo_data` etc.); garantido depois pelo check-up/novidades. |
| 9 | `MIGRACAO-ARQUIVAR-ATLETA-E-FICHA.sql` | ◐ substituída | Substituída pela nº 14 (`MIGRACAO-CAPACIDADE-E-ARQUIVAR.sql`), que é a versão completa dela. |
| 10 | `MIGRACAO-LIMPEZA-CONTA.sql` | ◐ absorvida | `notice_reads` e `profiles.preferences`; garantidos depois pelas correções da base (nº 15) e pelo check-up (nº 16). |
| 11 | `MIGRACAO-REALTIME-TABELAS.sql` | ✅ aplicada | Realtime + RLS canônica de athletes/attendance/games/exercise_library/team_lineups/sf_project_settings. |
| 12 | `MIGRACAO-MODULOS-NUVEM.sql` | ✅ aplicada | Estatísticas, lembretes, placar ao vivo, avaliações, planos, competições, galeria/documentos na nuvem. |
| 13 | `MIGRACAO-CHAT-REAL.sql` | ✅ aplicada (histórico) | Chat foi **removido do aplicativo e do site**; as tabelas continuam no banco. Num banco novo, manter nesta posição porque as nº 15/16 pressupõem essas RPCs/tabelas — rodar **não** reativa chat no app. |
| 14 | `MIGRACAO-CAPACIDADE-E-ARQUIVAR.sql` | ✅ aplicada | Arquivar atleta, ficha (peso/camisa) e trava de capacidade no servidor. |
| 15 | `MIGRACAO-CORRECOES-BASE.sql` | ✅ aplicada | Obrigatoriamente **depois** da nº 13 e da nº 14 (cabeçalho dela): fonte única de capacidade, preferências, checks. |
| 16 | `MIGRACAO-CHECKUP-COMPLETO.sql` | ✅ aplicada em 15/12/2026 | Check-up consolidado (acesso do arquivado, placar atômico, lembrete vencido etc.). Canonicaliza políticas — nunca rodar sozinha nem por último. |
| 17 | `MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql` | ✅ aplicada em 15/12/2026 | ADM apaga atleta **arquivado** (ficha + histórico; conta de login fica). Tem que vir **depois** do check-up: é ela que fecha a política de DELETE de `athletes`. |
| 18 | `MIGRACAO-NOVIDADES.sql` | ✅ aplicada em 15/12/2026 | Carteirinha/QR, presença por QR, aniversariantes, patrocinadores, desafios. Depende do check-up e do apagar arquivado. |
| 19 | `MIGRACAO-CORRECAO-CADASTRO-PROFILES-ID.sql` | ✅ aplicada em 15/12/2026 | Corrige cadastro: coluna legada `profiles.id` NOT NULL sem padrão derrubava todo cadastro novo (erro 23502). Aplicada no Supabase em 15/12/2026 com sucesso (`profiles.id` com padrão `gen_random_uuid()`). |
| — | `LIMPEZA-CHAT-FUTURO.sql` | ⛔ NÃO EXECUTAR | Roteiro opcional futuro, **todo comentado**, não aplicado. Ver aviso abaixo. |

## As três de 15/12/2026

Aplicadas no Supabase atual em **15/12/2026, exatamente nesta ordem**:
`MIGRACAO-CHECKUP-COMPLETO.sql` → `MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql` →
`MIGRACAO-NOVIDADES.sql`. Não reaplicar o check-up sozinho nem por último:
ele reabriria apagar atleta ativo via API. Se um dia reaplicar, repetir
exatamente check-up → apagar arquivado → novidades, com backup antes e as
consultas de verificação do fim de cada arquivo.

## ⛔ LIMPEZA-CHAT-FUTURO.sql — não executar

É só um roteiro opcional para uma limpeza futura dos dados do chat removido,
**inteiro comentado** (executar como está não faz nada) e **não aplicado**.
Não executar, não descomentar e não incluir em nenhuma sequência de
migrações sem ordem explícita do dono do projeto e backup/exportação antes —
apagar conversas/mensagens/anexos não tem volta.

## Arquivo SQL novo

Migração nova entra **no fim da tabela** (novo número, depois da nº 18),
nunca no meio: o meio da lista é história já aplicada. Atualizar este índice
na mesma entrega, com a situação (aplicada ou pendente) e a data quando rodar.

# Santa Força — QA / Checklist pós-correção

> **HISTÓRICO (14/12/2026):** retrato de antes das correções dos dez
> agentes. `app.js`, `cordova*.js` e `theme-customizer.js` já foram
> apagados; menções a eles abaixo são do estado antigo, não do atual.

> **Snapshot:** 2026-12-14 22:33 UTC (19:33 America/Fortaleza), sobre o estado atual da pasta.
> **⚠️ Outros agentes estão corrigindo em paralelo** — durante este QA, `app.js` (22:33:29),
> `sw.js` (22:33:37), `register-sw.js` (22:33:40) e `theme-customizer.js` (22:33:42) foram
> alterados. Tudo abaixo deve ser **revalidado após as correções terminarem**; itens marcados
> *(já mudou durante o QA)* mostram o antes/depois observado.

## 1. Sintaxe — `node --check` (resultado real)

Todos os 14 `.js` da pasta: **OK, zero falhas**
(`app.js`, `auth-supabase.js`, `cordova.js` e `cordova_plugins.js` vazios/0 bytes,
`enhancements.js`, `modules-v21.js`, `register-sw.js`, `sf-cloud-app.js`,
`sf-data-supabase.js`, `sf-v224-repair.js`, `supabase-config.js`, `sw.js`,
`theme-customizer.js`, `ui-v2.js`).

Os **6 scripts inline do `index.html`** também foram extraídos e passaram no `node --check`
(1.011 / 47.515 / 38.161 / 9.389 / 259 / 61.964 bytes). Sintaxe não é o problema;
os riscos são de integração (seção 3).

**Repetir ao final das correções:**
```bash
cd ~/workspace/santa-forca/repo && for f in *.js; do node --check "$f" && echo "OK $f"; done
```

## 2. Inventário de UI nativa (select / date / time / confirm / alert / prompt)

Contagem de **ocorrências** (não linhas — vários arquivos são minificados em linhas longas):

| Arquivo | `<select>` | `type=date` | `type=time` | `confirm(` | `alert(` | `prompt(` | `<input>` total |
|---|---:|---:|---:|---:|---:|---:|---:|
| `index.html` | 28 | 4 | 2 | 21 | 3 | 2 | 70 |
| `modules-v21.js` | 23 | 0 | 0 | 10 | 0 | 0 | 8 |
| `enhancements.js` | 1 | 1 | 1 | 5 | 0 | 1 | 12 |
| `theme-customizer.js` | 5 | 0 | 0 | 0 | 0 | 0 | 1 (+1 `type=color`) |
| `sf-cloud-app.js` | 0 | 0 | 0 | 4 | 0 | 0 | 0 |
| `sf-v224-repair.js` | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| `ui-v2.js` | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| demais `.js` | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

### ⚠️ O que realmente roda vs. o que é cópia morta
O `index.html` só carrega 5 scripts externos: `supabase-config.js`, `auth-supabase.js`,
`sf-data-supabase.js`, `sf-cloud-app.js`, `sf-v224-repair.js`.
`enhancements.js`, `modules-v21.js`, `ui-v2.js`, `theme-customizer.js` e `app.js`
**não são carregados** — o conteúdo deles vive **copiado inline dentro do `index.html`**
(por isso os números do `index.html` ≈ soma dos externos). Consequências:

- Corrigir só o `.js` externo **não muda o app**; corrigir só o inline deixa o externo divergente.
- A UI nativa que o usuário vê é a do `index.html` + `sf-cloud-app.js` (4 `confirm`) +
  `sf-v224-repair.js` (1 `alert`).

### UI nativa em runtime (index.html), onde aparece
- **`<select>` (28):** presença (`attendanceTraining`), capacidade do projeto, tamanho do
  texto, posição em quadra (`profilePosition`, **duplicado** — ver IDs abaixo) e os módulos
  inline: atleta/partida em estatísticas e avaliação, posição/objetivo/exercícios (multiple)
  no plano de treino, categoria de exercício, modalidade/categoria/posições na biblioteca,
  evento do calendário, 5 posições + reservas da escalação, formato/estado da competição,
  período do placar, tipo/atividade relacionada do lembrete.
- **`type=date` (4):** `reportFrom`, `reportTo`, `trainingDate`, `gameDate`.
- **`type=time` (2):** `trainingTime`, `gameTime`. (Nos módulos, data/hora entram via
  helper `field(...,'time',...)` — conferir se gera `type=time` também.)
- **`confirm(` (21):** exclusões/arquivamentos locais legados (atleta, treino, jogo, aviso,
  exercício, mídia, documento, conversa etc.). Os 4 do `sf-cloud-app.js` são os que valem
  para treino/aviso/jogo/chamada na nuvem (o handler em captura intercepta antes do legado).
- **`alert(` (3):** "Senha atualizada…", `alert(e.message)` na troca de senha e aviso de
  autenticação Supabase. **`prompt(` (2):** nova senha (mín. 8) e motivo de denúncia.
  São os piores candidatos a UI nativa feia/insegura (senha em `prompt` aparece em texto claro).

### IDs duplicados no index.html (bug estrutural)
33 IDs aparecem 2× (bloco de perfil inteiro: `profilePosition`, `profilePhoto`, `saveProfile`…;
calendário: `calendarGrid`, `calendarPrev`…) — são as duas cópias inline (enhancements).
`getElementById` pega sempre o **primeiro**; a segunda cópia é código morto ou escreve na
primeira. Qualquer correção de perfil/calendário precisa saber qual cópia está viva.

## 3. Mapa dos fluxos ADM → atleta

### 3.1 Aviso (comunicado)
```
ADM: noticeForm (index.html inline, handler local grava em localStorage)
       └─ INTERCEPTADO em captura por sf-cloud-app.js:saveNotice (stopImmediatePropagation)
            requireAdmin() + SF_CLOUD_READY → SF_DATA.insert('notices',{title,body,published_by})
            → loadCloudState() recarrega tudo no aparelho do ADM
Supabase: tabela notices (published_at default now()); RLS: SELECT p/ authenticated (true),
          escrita só is_sf_admin()  [supabase_setup.sql / MIGRACAO-2.2.1]
Atleta: loadCloudState() no login (sf:app-auth-ready) busca notices (desc, limit 100)
        → appState.notices + sfEnhancements.setCloudData() → renderNotices() (#noticeList)
        + Realtime: SF_DATA.subscribe('notices') → refreshCloudNotices() redesenha sem reload
```

**Falhas prováveis:**
1. **🔴 Realtime provavelmente nunca dispara:** nenhum SQL do repo adiciona `notices` à
   publicação `supabase_realtime` (só `messages`, `athletes`, `project_settings` em
   `MIGRACAO-2.2.5-COMPLETA.sql` / `MIGRACAO-SF-224-INCREMENTAL.sql`). O próprio
   `CORRECAO-AVISOS-REALTIME.md` lista isso como pré-requisito manual no painel.
   Sem isso, atleta só vê aviso novo ao **reabrir/relogar** o app. Verificar no painel
   Supabase (Database → Replication) ou rodar
   `alter publication supabase_realtime add table public.notices;`
2. **Ordem invertida na tela:** a consulta vem `published_at desc` (mais novo primeiro),
   mas `renderNotices()` faz `state.notices.slice().reverse()` → exibe **mais antigo primeiro**.
   Aviso novo nasce no fim da lista; com muitos avisos, parece que "não chegou".
3. **Sem push:** app fechado = sem notificação (documentado; não é bug, é expectativa).
4. Se `SF_CLOUD_READY=false` (sync ainda carregando/falhou), publicar é **bloqueado com banner**
   e nada é salvo localmente — correto por design, mas testar se o banner é visível no celular.
5. Excluir aviso: `confirm` do `sf-cloud-app.js` intercepta em captura; o `confirm` legado
   inline não deve aparecer (se aparecerem 2 confirms, a interceptação quebrou).

### 3.2 Treino
```
ADM: trainingForm (trainingName/trainingDate[type=date]/trainingTime[type=time]/place/focus)
       └─ INTERCEPTADO por sf-cloud-app.js:saveTraining → valida data AAAA-MM-DD
            → SF_DATA.insert/update('trainings',{title,training_date,training_time,place,focus,archived_at:null})
            → loadCloudState() no aparelho do ADM; banner "publicado… agenda compartilhada"
Supabase: tabela trainings; RLS SELECT p/ authenticated (true), escrita só ADM
Atleta: loadCloudState() no login busca trainings (training_date asc), separa arquivados
        → appState.trainings → renderTrainings() (#trainingList) + calendário via setCloudData()
```

**Falhas prováveis:**
1. **🔴 Treino NÃO tem Realtime** — só `notices` assina canal. Treino criado/editado/arquivado
   pelo ADM **não aparece no celular do atleta aberto**; exige fechar/reabrir ou relogar.
   É a assimetria mais provável de gerar "publiquei e o atleta não viu".
2. **Calendário do atleta pode mostrar treino arquivado:** `setCloudData()` recebe
   `trainings + archivedTrainings` juntos para o módulo de calendário, enquanto a lista
   principal usa só ativos. Conferir se arquivado some das duas telas.
3. `loadCloudState()` tem trava `busy`: se uma carga já está em andamento, a chamada
   pós-salvar retorna em silêncio e a tela pode ficar com dado velho até a próxima carga.
4. Data/hora dependem do picker nativo (`type=date/time`); formato inválido é barrado por
   regex, mas horário vazio vira `null` → atleta vê "Horário não definido" (esperado).
5. Atleta sem `athlete_id` vinculado: agenda/avisos liberados, ficha/frequência não —
   comportamento intencional, validar a mensagem exibida.

### 3.3 Transversais
- **Service worker:** no início do QA, `sw.js` (v306) precacheava `./MIGRACAO-3.0.sql`,
  arquivo **inexistente** → `cache.addAll` falharia inteiro e o SW nunca instalaria
  (celulares presos em versão antiga). *(Já mudou durante o QA: v307, sem o arquivo —
  revalidar que todos os itens do PRECACHE existem.)* Como JS/CSS são cache-first,
  **toda correção exige bump do `CACHE_NAME`**, senão o celular não recebe.
- **Dupla fonte de verdade** (inline × `.js` externo morto) e IDs duplicados: maior risco
  de "corrigi e não mudou nada".
- Papel vem de `profiles.role` (`admin`/`student`) via `auth-supabase.js`; escrita é
  barrada em 3 camadas (UI/`requireAdmin`, `SF_DATA` ADMIN_WRITE, RLS). Atleta tentando
  publicar deve falhar nas três.

## 4. Checklist manual pós-correção — 2 celulares

Pré: Celular A = conta ADM, Celular B = conta atleta (student), mesma versão publicada,
ambos com internet. Anotar versão/cache exibida e horário de cada passo.

### Preparação
- [ ] A e B: fechar e reabrir o app; confirmar banner "Dados sincronizados com o Supabase".
- [ ] B: deixar o app **aberto** na tela de Comunicados durante os testes 1–3.

### Aviso ADM → atleta
- [ ] 1. A publica aviso "TESTE QA 1 + hora atual". **Esperado:** aparece em B **sem**
      fechar/reabrir (Realtime) em poucos segundos, **no topo** da lista.
      Se só aparecer após reabrir → publication `supabase_realtime` sem `notices` (falha 3.1.1).
      Se aparecer no fim → ordem invertida (falha 3.1.2).
- [ ] 2. A edita o aviso; B reflete a edição sem reload.
- [ ] 3. A exclui o aviso: **um único** `confirm`; some de B sem reload.
- [ ] 4. B (atleta) não vê botão "Publicar aviso" nem editar/excluir; se vir, tentar salvar
      deve ser barrado com mensagem (nunca salvar local fingindo sucesso).
- [ ] 5. A publica com B offline (modo avião); B volta online e reabre → aviso presente.

### Treino ADM → atleta
- [ ] 6. A cria treino para amanhã com horário/local/foco. **Registrar:** aparece em B com
      app aberto? (Hoje o esperado pelo código é **não** — só após reabrir/relogar; se a
      correção prometeu tempo real, este é o teste que prova.)
- [ ] 7. B reabre o app → treino na lista **e** no calendário, data/hora/local corretos.
- [ ] 8. A edita horário/local; B reabre → valores novos (sem duplicar o treino).
- [ ] 9. A arquiva o treino (`confirm` único); B reabre → some da lista **e** do calendário.
- [ ] 10. A cria treino sem horário → B mostra "Horário não definido", sem quebrar a tela.
- [ ] 11. B não consegue criar/editar/arquivar treino (botões ausentes ou barrados).

### Regressão rápida (UI nativa / cache)
- [ ] 12. A: abrir formulário de treino e de jogo — picker de data/hora abre e salva certo.
- [ ] 13. Trocar de conta no mesmo celular (ADM → atleta): nenhum dado da conta anterior
      visível durante/após a carga.
- [ ] 14. Publicar correção nova (bump de cache) e confirmar que A e B recebem sem
      limpar dados do navegador.
- [ ] 15. Repetir `node --check` em todos os `.js` + conferir que nenhum item do
      PRECACHE do `sw.js` aponta para arquivo inexistente.

## 5. Resumo para o pai
- Sintaxe: 14/14 `.js` + 6 inline OK.
- UI nativa em runtime concentrada no `index.html` (28 select, 4 date, 2 time, 21 confirm,
  3 alert, 2 prompt); arquivos externos homônimos estão mortos/divergentes.
- Aviso: fluxo completo existe, mas Realtime depende de `notices` na publication
  (ausente nos SQLs) e a lista exibe em ordem invertida.
- Treino: sem Realtime — atleta só vê ao reabrir; calendário pode exibir arquivados.
- SW: precache com arquivo inexistente observado no início e corrigido em paralelo (v307);
  revalidar no fechamento.

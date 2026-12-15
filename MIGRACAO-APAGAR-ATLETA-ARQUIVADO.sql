-- Santa Força — apagar atleta ARQUIVADO de verdade (somente ADM)
--
-- O que esta migração faz (e só isso):
--   1. Troca a chave estrangeira attendance.athlete_id -> athletes(id)
--      de ON DELETE RESTRICT para ON DELETE CASCADE. Hoje, com RESTRICT,
--      apagar um atleta que já teve chamada registrada falha no banco;
--      com CASCADE, as chamadas dele são apagadas junto com a ficha,
--      que é exatamente o "apagar todo o histórico" confirmado no app.
--   2. Recria a política de DELETE de public.athletes exigindo
--      administrador E atleta arquivado:
--          public.is_sf_admin() AND archived_at IS NOT NULL
--      A política antiga (sf_athletes_delete_admin, só is_sf_admin())
--      permitia ao ADM apagar até atleta ATIVO por chamada direta à API;
--      depois desta migração, atleta ativo não apaga nem assim — primeiro
--      arquiva, depois apaga. Grants de tabela são mantidos como estão
--      nas migrações anteriores (authenticated com select/insert/update/
--      delete; quem decide linha a linha é o RLS).
--
-- O que acontece com os vínculos ao apagar um atleta arquivado:
--   * attendance.athlete_id            -> CASCADE  (chamadas somem junto)
--   * player_game_stats.athlete_id     -> CASCADE  (já era assim)
--   * physical_assessments.athlete_id  -> CASCADE  (já era assim)
--   * sf_reminders.athlete_id          -> CASCADE  (já era assim)
--   * game_score_events.athlete_id     -> SET NULL (evento de placar fica,
--                                                   sem vínculo com a ficha)
--   * profiles.athlete_id              -> SET NULL (a CONTA DE LOGIN da
--      pessoa NÃO é apagada: auth.users e profiles ficam intactos, só o
--      vínculo com a ficha apagada é limpo)
--
-- Idempotente: pode rodar mais de uma vez; na segunda vez a FK já está
-- CASCADE e a política é apenas recriada igual. Esta migração, por si só,
-- NÃO apaga nenhum registro — ela só muda a regra da FK e a política.
-- (A troca da FK valida as linhas existentes de attendance e segura um
-- lock breve na tabela; em projeto pequeno é questão de segundos.)
--
-- ORDEM DE APLICAÇÃO:
--   1. Conferir backup recente do projeto no Supabase.
--   2. Anotar os totais para comparar depois:
--        select count(*) from public.athletes;
--        select count(*) from public.attendance;
--   3. Rodar este arquivo inteiro no SQL Editor do Supabase
--      (Supabase > SQL Editor > New query > colar > Run). Tudo roda numa
--      transação: se algo falhar, nada é aplicado.
--   4. Conferir com as consultas de verificação no fim deste arquivo:
--      a FK de attendance precisa estar CASCADE, a única política de
--      DELETE de athletes precisa exigir is_sf_admin() e
--      archived_at IS NOT NULL, e os totais do passo 2 não podem mudar.
--   5. Só então liberar/publicar a versão do app com o botão "Apagar" no
--      cartão do arquivado (ou, se o app já estiver publicado, o botão
--      passa a funcionar para quem tem chamada registrada). Antes desta
--      migração, apagar arquivado COM chamada falha no servidor e o app
--      avisa sem apagar nada; arquivado SEM chamada já apagaria, mas a
--      política antiga ainda deixaria apagar ativo via API direta.
--   6. Teste final com um atleta arquivado descartável: apagar pelo app
--      e conferir que ele some da lista, que as chamadas dele somem de
--      attendance e que a conta de login dele (se tiver) continua
--      existindo em profiles, com athlete_id nulo.
--
-- Atenção: depois que um atleta arquivado é apagado pelo app, não tem
-- volta (só restaurando backup). É por isso que o app pede confirmação
-- reforçada antes de excluir.

begin;

-- ---------------------------------------------------------------------
-- 0. Pré-condições garantidas sem sobrescrever o que já existe:
--    coluna archived_at (migração de arquivar) e função is_sf_admin().
--    Se is_sf_admin() já existir, ela é mantida como está.
-- ---------------------------------------------------------------------
alter table public.athletes
  add column if not exists archived_at timestamptz;

create index if not exists athletes_archived_at_idx
  on public.athletes (archived_at);

do $$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'is_sf_admin'
      and pg_get_function_identity_arguments(p.oid) = ''
  ) then
    execute $fn$
      create function public.is_sf_admin()
      returns boolean
      language sql
      stable
      security definer
      set search_path = public
      as $body$
        select exists (
          select 1
          from public.profiles
          where user_id = auth.uid()
            and role = 'admin'
        )
      $body$
    $fn$;
  end if;
end $$;

grant execute on function public.is_sf_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 1. FK attendance.athlete_id -> athletes(id): RESTRICT vira CASCADE.
--    O nome da constraint é localizado dinamicamente (não assume
--    attendance_athlete_id_fkey): qualquer FK dessa coluna para
--    athletes(id) que não seja CASCADE é removida e recriada como
--    CASCADE. Se não houver FK nenhuma (instalação reparada em que a
--    coluna nasceu sem FK), ela é criada já como CASCADE — nesse caso,
--    se existirem chamadas órfãs apontando para atleta inexistente, a
--    criação falha, a transação inteira volta atrás e nada muda:
--    corrigir os órfãos e rodar de novo.
-- ---------------------------------------------------------------------
do $$
declare
  fk record;
  v_has_cascade boolean := false;
  v_name text := 'attendance_athlete_id_fkey';
begin
  for fk in
    select tc.constraint_name, rc.delete_rule
    from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu
      on kcu.constraint_schema = tc.constraint_schema
     and kcu.constraint_name = tc.constraint_name
     and kcu.table_schema = tc.table_schema
     and kcu.table_name = tc.table_name
    join information_schema.referential_constraints rc
      on rc.constraint_schema = tc.constraint_schema
     and rc.constraint_name = tc.constraint_name
    join information_schema.constraint_column_usage ccu
      on ccu.constraint_schema = tc.constraint_schema
     and ccu.constraint_name = tc.constraint_name
    where tc.constraint_type = 'FOREIGN KEY'
      and tc.table_schema = 'public'
      and tc.table_name = 'attendance'
      and kcu.column_name = 'athlete_id'
      and ccu.table_schema = 'public'
      and ccu.table_name = 'athletes'
      and ccu.column_name = 'id'
  loop
    if fk.delete_rule = 'CASCADE' then
      v_has_cascade := true;
    else
      execute format(
        'alter table public.attendance drop constraint %I',
        fk.constraint_name
      );
    end if;
  end loop;

  if not v_has_cascade then
    -- Nome canônico, salvo se já estiver ocupado por outra constraint
    -- da mesma tabela.
    if exists (
      select 1
      from pg_constraint
      where conrelid = 'public.attendance'::regclass
        and conname = v_name
    ) then
      v_name := 'attendance_athlete_id_sf_fkey';
    end if;

    execute format(
      'alter table public.attendance '
      || 'add constraint %I foreign key (athlete_id) '
      || 'references public.athletes(id) on delete cascade',
      v_name
    );
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Política de DELETE de athletes: só ADM e só arquivado.
--    Políticas permissivas se somam (OR): para a restrição valer de
--    verdade, TODAS as políticas de DELETE existentes em athletes são
--    removidas e recriada só a canônica abaixo. As políticas de
--    select/insert/update não são tocadas.
-- ---------------------------------------------------------------------
alter table public.athletes enable row level security;

do $$
declare
  p record;
begin
  for p in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'athletes'
      and cmd = 'DELETE'
  loop
    execute format('drop policy if exists %I on public.athletes', p.policyname);
  end loop;
end $$;

create policy sf_athletes_delete_admin
  on public.athletes for delete to authenticated
  using (public.is_sf_admin() and archived_at is not null);

-- Grants mantidos (mesmos da MIGRACAO-REALTIME-TABELAS.sql): sem acesso
-- anônimo; authenticated tem os comandos e o RLS decide linha a linha.
revoke all on public.athletes from public, anon;
grant select, insert, update, delete on public.athletes to authenticated;

commit;

-- ---------------------------------------------------------------------
-- VERIFICAÇÃO (rodar depois, fora da transação; só leitura):
--
-- 1) A FK de attendance precisa estar CASCADE:
--    select tc.constraint_name, rc.delete_rule
--    from information_schema.table_constraints tc
--    join information_schema.key_column_usage kcu
--      on kcu.constraint_schema = tc.constraint_schema
--     and kcu.constraint_name = tc.constraint_name
--    join information_schema.referential_constraints rc
--      on rc.constraint_schema = tc.constraint_schema
--     and rc.constraint_name = tc.constraint_name
--    where tc.constraint_type = 'FOREIGN KEY'
--      and tc.table_schema = 'public'
--      and tc.table_name = 'attendance'
--      and kcu.column_name = 'athlete_id';
--    -- Esperado: uma linha, delete_rule = 'CASCADE'.
--
-- 2) A única política de DELETE de athletes precisa exigir ADM e
--    arquivado:
--    select policyname, cmd, roles, qual
--    from pg_policies
--    where schemaname = 'public'
--      and tablename = 'athletes'
--      and cmd = 'DELETE';
--    -- Esperado: uma linha, sf_athletes_delete_admin, qual contendo
--    -- is_sf_admin() e (archived_at IS NOT NULL).
--
-- 3) Conferir todos os vínculos que apontam para athletes:
--    select tc.table_name, kcu.column_name, rc.delete_rule
--    from information_schema.table_constraints tc
--    join information_schema.key_column_usage kcu
--      on kcu.constraint_schema = tc.constraint_schema
--     and kcu.constraint_name = tc.constraint_name
--    join information_schema.referential_constraints rc
--      on rc.constraint_schema = tc.constraint_schema
--     and rc.constraint_name = tc.constraint_name
--    join information_schema.constraint_column_usage ccu
--      on ccu.constraint_schema = tc.constraint_schema
--     and ccu.constraint_name = tc.constraint_name
--    where tc.constraint_type = 'FOREIGN KEY'
--      and tc.table_schema = 'public'
--      and ccu.table_schema = 'public'
--      and ccu.table_name = 'athletes'
--    order by tc.table_name, kcu.column_name;
--    -- Esperado: attendance/player_game_stats/physical_assessments/
--    -- sf_reminders = CASCADE; game_score_events/profiles = SET NULL.
--
-- 4) Os totais anotados antes não podem ter mudado com a migração:
--    select count(*) from public.athletes;
--    select count(*) from public.attendance;
-- ---------------------------------------------------------------------

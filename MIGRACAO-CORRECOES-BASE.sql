-- Santa Força — correções da base (Supabase) e coerência código x banco (14/12/2026)
-- Origem: varredura ao vivo somente leitura de 14/12/2026 (23 tabelas com
-- RLS, buckets privados, 2 atletas ativos, athlete_limit NULL) cruzada
-- com o código e os SQL deste repositório.
-- Idempotente e transacional; não apaga dados de atletas/contas.
-- ORDEM OBRIGATÓRIA: aplicar DEPOIS de MIGRACAO-CHAT-REAL.sql e de
-- MIGRACAO-CAPACIDADE-E-ARQUIVAR.sql (pressupõe sf_project_settings e
-- as RPCs do chat; rodar antes faz a migração antiga sobrescrever as
-- RPCs e a renovação de joined_at se perde).
-- Corrige divergências achadas na varredura completa:
--  1) capacidade tinha DUAS fontes: project_settings.max_athletes (cadastro
--     por e-mail, contando arquivados) e sf_project_settings.athlete_limit
--     (app + trava nova, contando só ativos). Fonte oficial agora é
--     sf_project_settings.athlete_limit (null ou <= 0 = sem limite),
--     contando só atletas ativos, em TODOS os caminhos.
--  2) profiles.preferences (preferências da conta) garantida com grant.
--  3) reentrada em conversa atualiza joined_at (histórico do período fora
--     não volta como não lido no chat).
--  4) check de camisa duplicado removido (fica athletes_jersey_number_faixa).
begin;

-- 1a) Preferências por conta -------------------------------------------------
alter table public.profiles
  add column if not exists preferences jsonb not null default '{}'::jsonb;
grant update (preferences) on public.profiles to authenticated;

-- 1b) Capacidade: função booleana antiga passa a ler a fonte oficial -------
-- Mesmo nome e mesmo retorno (boolean): quem já chama não quebra.
create or replace function public.sf_check_athlete_capacity()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when (select athlete_limit from public.sf_project_settings where id = true) is null then true
    when (select athlete_limit from public.sf_project_settings where id = true) <= 0 then true
    else (select count(*) from public.athletes where archived_at is null)
         < (select athlete_limit from public.sf_project_settings where id = true)
  end;
$$;
grant execute on function public.sf_check_athlete_capacity() to anon, authenticated;

-- 1c) Cadastro automático por e-mail usa a mesma fonte e conta só ativos ---
create or replace function public.sf_create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_nickname text;
  v_birth_raw text;
  v_birth_date date;
  v_contact text;
  v_athlete_id uuid;
  v_role text;
  v_max integer;
  v_count bigint;
begin
  v_name := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Novo atleta'
  );
  v_nickname := coalesce(nullif(btrim(new.raw_user_meta_data ->> 'nickname'), ''), '');
  v_contact := nullif(btrim(new.raw_user_meta_data ->> 'contact'), '');
  v_birth_raw := nullif(btrim(new.raw_user_meta_data ->> 'birth_date'), '');

  if v_birth_raw ~ '^\d{4}-\d{2}-\d{2}$' then
    v_birth_date := v_birth_raw::date;
  else
    v_birth_date := null;
  end if;

  insert into public.profiles (user_id, display_name, full_name, nickname, role)
  values (new.id, coalesce(nullif(v_nickname, ''), v_name), v_name, v_nickname, 'student')
  on conflict (user_id) do update
    set full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
        display_name = coalesce(nullif(public.profiles.display_name, ''), excluded.display_name),
        nickname = coalesce(nullif(public.profiles.nickname, ''), excluded.nickname),
        updated_at = now();

  select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.display_name), ''), v_name),
         p.athlete_id, p.role
    into v_name, v_athlete_id, v_role
    from public.profiles p
   where p.user_id = new.id;

  if v_role = 'student' and v_athlete_id is null then
    -- Mesma trava dos outros caminhos: serializa cadastros simultâneos,
    -- lê sf_project_settings.athlete_limit e conta só atletas ativos.
    perform pg_advisory_xact_lock(hashtext('sf_athlete_capacity'));
    select athlete_limit into v_max from public.sf_project_settings where id = true;
    if v_max is not null and v_max > 0 then
      select count(*) into v_count from public.athletes where archived_at is null;
      if v_count >= v_max then
        -- DECISÃO MANTIDA do comportamento original: projeto cheio barra
        -- a criação da conta inteira (não cria conta sem ficha). Para
        -- liberar, o ADM aumenta o limite ou arquiva alguém.
        raise exception 'Capacidade do projeto atingida: já são % atletas ativos (limite de %).', v_count, v_max
          using errcode = 'check_violation';
      end if;
    end if;

    insert into public.athletes (name, birth_date, contact, category)
    values (v_name, v_birth_date, v_contact, 'A definir')
    returning id into v_athlete_id;

    update public.profiles
       set athlete_id = v_athlete_id, updated_at = now()
     where user_id = new.id and role = 'student' and athlete_id is null;
  end if;

  return new;
end;
$$;
revoke all on function public.sf_create_profile_for_auth_user()
  from public, anon, authenticated;

-- 1d) Espelho legado: project_settings.max_athletes acompanha a fonte
-- oficial para nenhuma tela/consulta antiga divergir. (A tabela antiga
-- continua existindo; quem manda é sf_project_settings.)
do $$
begin
  if to_regclass('public.project_settings') is not null then
    update public.project_settings ps
       set max_athletes = case
             when s.athlete_limit is null or s.athlete_limit <= 0 then null
             else s.athlete_limit
           end
      from public.sf_project_settings s
     where ps.id = 'default' and s.id = true;
  end if;
end $$;
-- Espelho contínuo (não só foto única): toda mudança no limite oficial
-- reflete na tabela legada, para nenhuma consulta antiga divergir.
create or replace function public.sf_mirror_legacy_capacity()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if to_regclass('public.project_settings') is not null then
    update public.project_settings
       set max_athletes = case when new.athlete_limit is null or new.athlete_limit <= 0
                               then null else new.athlete_limit end
     where id = 'default';
  end if;
  return new;
end;
$$;
revoke all on function public.sf_mirror_legacy_capacity() from public, anon, authenticated;
drop trigger if exists sf_mirror_legacy_capacity_trg on public.sf_project_settings;
create trigger sf_mirror_legacy_capacity_trg
  after insert or update of athlete_limit on public.sf_project_settings
  for each row execute function public.sf_mirror_legacy_capacity();

-- 3) Reentrada em conversa renova joined_at ----------------------------------
create or replace function public.sf_ensure_group_conversation()
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_group constant uuid := '00000000-0000-0000-0000-000000000001'::uuid;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Entre com uma conta autenticada.'; end if;
  if not exists (select 1 from public.profiles where user_id = v_uid) then
    raise exception 'Perfil não encontrado para esta conta.';
  end if;
  insert into public.conversations (id, kind, title, created_by)
  values (v_group, 'group', 'Grupo Geral · Santa Força', v_uid)
  on conflict (id) do nothing;
  insert into public.conversation_members (conversation_id, user_id)
  values (v_group, v_uid)
  on conflict (conversation_id, user_id) do update
    set joined_at = case when public.conversation_members.left_at is not null
                         then now() else public.conversation_members.joined_at end,
        left_at = null;
  return v_group;
end;
$$;
revoke execute on function public.sf_ensure_group_conversation() from public, anon;
grant execute on function public.sf_ensure_group_conversation() to authenticated;

create or replace function public.sf_ensure_direct_conversation(p_other uuid default null)
returns table (conversation_id uuid, other_user_id uuid, other_name text, other_role text)
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_my_role text;
  v_admin uuid;
  v_student uuid;
  v_other uuid;
  v_key text;
  v_conv uuid;
begin
  if v_uid is null then raise exception 'Entre com uma conta autenticada.'; end if;
  select role into v_my_role from public.profiles where user_id = v_uid;
  if v_my_role is null then raise exception 'Perfil não encontrado para esta conta.'; end if;

  if v_my_role = 'admin' then
    if p_other is null then raise exception 'Informe o atleta da conversa.'; end if;
    if not exists (select 1 from public.profiles where user_id = p_other and role = 'student') then
      raise exception 'A conversa individual é somente entre ADM e atleta.';
    end if;
    v_admin := v_uid; v_student := p_other; v_other := p_other;
  elsif v_my_role = 'student' then
    select user_id into v_admin from public.profiles
    where role = 'admin' order by created_at asc, user_id asc limit 1;
    if v_admin is null then
      raise exception 'Nenhuma conta de administrador encontrada para a conversa individual.';
    end if;
    if p_other is not null and p_other <> v_admin then
      raise exception 'A conversa individual do atleta é somente com o administrador.';
    end if;
    v_student := v_uid; v_other := v_admin;
  else
    raise exception 'Papel de conta não reconhecido para o chat.';
  end if;

  v_key := 'direct:' || v_student::text || ':' || v_admin::text;
  insert into public.conversations (kind, title, created_by, direct_key)
  values ('direct', null, v_uid, v_key)
  on conflict (direct_key) where direct_key is not null do nothing
  returning id into v_conv;
  if v_conv is null then
    select id into v_conv from public.conversations where direct_key = v_key;
  end if;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_conv, v_student), (v_conv, v_admin)
  on conflict (conversation_id, user_id) do update
    -- Só a linha de QUEM CHAMOU renova; abrir a conversa não mexe no
    -- joined_at/left_at do outro participante.
    set joined_at = case when public.conversation_members.user_id = v_uid
                          and public.conversation_members.left_at is not null
                         then now() else public.conversation_members.joined_at end,
        left_at = case when public.conversation_members.user_id = v_uid
                       then null else public.conversation_members.left_at end;

  return query
    select v_conv, v_other,
           coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.display_name), ''),
                    nullif(btrim(p.nickname), ''),
                    case when p.role = 'admin' then 'Administrador' else 'Atleta' end),
           p.role
    from public.profiles p where p.user_id = v_other;
end;
$$;
revoke execute on function public.sf_ensure_direct_conversation(uuid) from public, anon;
grant execute on function public.sf_ensure_direct_conversation(uuid) to authenticated;

-- 4) Check de camisa duplicado: mantém só o da faixa oficial ------------------
do $$
begin
  if exists (select 1 from pg_constraint
              where conrelid = 'public.athletes'::regclass
                and conname = 'athletes_jersey_number_faixa')
     and exists (select 1 from pg_constraint
              where conrelid = 'public.athletes'::regclass
                and conname = 'athletes_jersey_number_check') then
    alter table public.athletes drop constraint athletes_jersey_number_check;
  end if;
end $$;


-- 5) Storage: política ampla anulava a restritiva ---------------------------
-- sf_media_read deixava qualquer authenticated ler TODOS os objetos de
-- sf-team-media, inclusive foto de outro atleta. Sai a ampla e a restritiva
-- sf_private_media_read_members é recriada igual à do repositório
-- (MIGRACAO-2.2.6-PERFIS-BIBLIOTECA.sql): ADM, vídeo de exercício publicado,
-- foto do próprio atleta, galeria e documentos da equipe.
drop policy if exists sf_media_read on storage.objects;
drop policy if exists sf_private_media_read_members on storage.objects;
create policy sf_private_media_read_members on storage.objects
  for select to authenticated using (
    bucket_id = 'sf-team-media' and (
      public.is_sf_admin()
      or exists (
        select 1 from public.exercise_library e
        where e.is_published = true and e.video_path = storage.objects.name
      )
      or exists (
        select 1 from public.athletes a
        where a.photo_path = storage.objects.name and public.sf_owns_athlete(a.id)
      )
      or exists (
        select 1 from public.team_media m
        where m.storage_path = storage.objects.name
      )
      or exists (
        select 1 from public.team_documents d
        where d.storage_path = storage.objects.name
      )
    )
  );
-- Outras políticas duplicadas de storage vistas ao vivo: sem os nomes e
-- definições exatos no repositório, NÃO são dropadas no escuro. Conferir
-- antes/depois com a consulta de verificação no fim deste arquivo e
-- remover só a que for comprovadamente igual a uma mantida.

-- 6) project_settings legada: sem leitura anon -------------------------------
-- Conferido no código em 14/12/2026: nenhum JS/HTML lê project_settings
-- (só sf_project_settings). A política sf_project_settings_read_all
-- (anon, qual=true) e os grants anon saem; authenticated mantém leitura
-- por segurança de telas antigas, escrita continua só ADM pelas policies.
drop policy if exists sf_project_settings_read_all on public.project_settings;
revoke all on public.project_settings from anon, public;
grant select on public.project_settings to authenticated;

-- 7) EXECUTE de funções: anon/public fora ------------------------------------
-- Ao vivo, anon executava 10 funções public. Nenhuma é chamada pelo app
-- sem login (cadastro usa trigger em auth.users; chat/capacidade exigem
-- conta). Revoga de anon e public em todas as listadas que existirem e
-- mantém authenticated nas usadas por políticas/RPC do app. Funções de
-- trigger/evento (handle_new_user, rls_auto_enable) ficam sem EXECUTE
-- para anon/authenticated: quem as chama é o Postgres, não o cliente.
do $$
declare
  r record;
  manter_authenticated text[] := array[
    'is_sf_admin','sf_chat_can_read','sf_chat_can_write',
    'sf_chat_conv_from_path','sf_check_athlete_capacity',
    'sf_is_conversation_member','sf_owns_athlete','is_admin'
  ];
begin
  for r in
    select p.oid::regprocedure as assinatura, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('handle_new_user','is_admin','is_sf_admin',
                         'rls_auto_enable','sf_chat_can_read','sf_chat_can_write',
                         'sf_chat_conv_from_path','sf_check_athlete_capacity',
                         'sf_is_conversation_member','sf_owns_athlete')
  loop
    execute format('revoke all on function %s from public, anon', r.assinatura);
    if r.proname = any (manter_authenticated) then
      execute format('grant execute on function %s to authenticated', r.assinatura);
    else
      execute format('revoke all on function %s from authenticated', r.assinatura);
    end if;
  end loop;
end $$;

-- 8) Realtime: tabelas que faltavam na publicação ----------------------------
-- O app escuta messages e as tabelas do núcleo/módulos (já publicadas).
-- conversations/conversation_members entram para a descoberta de conversa
-- nova poder ser em tempo real; notice_reads para o lido do sininho
-- sincronizar entre aparelhos; tactical_plays por ser tabela de módulo
-- lida pelo app. profiles NÃO entra: o código não escuta profiles e papel/
-- perfil mudam raramente (recarrega no login) — decisão documentada.
do $$
declare
  t text;
begin
  foreach t in array array['conversations','conversation_members',
                           'notice_reads','tactical_plays']
  loop
    if to_regclass('public.' || t) is not null
       and not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime'
                          and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- 9) Duplicidades NÃO removidas no escuro (pendente de conferência) ----------
-- Vistas ao vivo, sem prova suficiente no repositório para dropar:
--  * dois gatilhos de criação de perfil em auth.users e handle_new_user
--    sem gatilho: manter os dois pode duplicar perfil/atleta em cadastro
--    novo — conferir nomes/definições ao vivo e manter só
--    sf_auth_user_profile_created (o do repositório) se o outro fizer o
--    mesmo; handle_new_user sem gatilho é inofensiva após o item 7.
--  * is_admin x is_sf_admin: políticas podem usar qualquer uma; só
--    remover is_admin depois de grep em pg_policies provar que nada a usa.
--  * políticas sobrepostas em profiles/messages/conversations: remover
--    só a que for idêntica em comando, papéis e qual/with_check a uma
--    mantida (consulta de verificação abaixo lista todas).
--  * leitura ampla authenticated em team_documents, team_media,
--    tactical_plays, trainings, training_plans, notices, games e
--    competitions: MANTIDA de propósito — é o que permite ao atleta ver
--    módulos, agenda, jogos e comunicados; o código espera essa leitura
--    e a escrita continua restrita ao ADM pelas demais políticas.

commit;

-- Verificação ANTES de aplicar (somente leitura, opcional):
--   select policyname, cmd, roles, qual from pg_policies
--    where schemaname = 'storage' and tablename = 'objects' order by 1;
--   select proname, proacl from pg_proc p join pg_namespace n
--     on n.oid = p.pronamespace where n.nspname = 'public' order by 1;
--   select tablename from pg_publication_tables
--    where pubname = 'supabase_realtime' and schemaname = 'public' order by 1;
--   select tgname from pg_trigger where tgrelid = 'auth.users'::regclass
--      and not tgisinternal;
--
-- Verificação DEPOIS de aplicar (somente leitura):
--   select public.sf_check_athlete_capacity();
--   select athlete_limit from public.sf_project_settings where id = true;
--   select count(*) filter (where archived_at is null) as ativos,
--          count(*) as total from public.athletes;
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'profiles'
--      and column_name = 'preferences';
--   select policyname from pg_policies where schemaname = 'storage'
--      and tablename = 'objects' and policyname = 'sf_media_read'; -- 0 linhas
--   select has_function_privilege('anon', 'public.sf_check_athlete_capacity()', 'execute');
--   -- esperado: false; authenticated: true
--   select tablename from pg_publication_tables
--    where pubname = 'supabase_realtime' and schemaname = 'public'
--      and tablename in ('conversations','conversation_members',
--                        'notice_reads','tactical_plays'); -- 4 linhas

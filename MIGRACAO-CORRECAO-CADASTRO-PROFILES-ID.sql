-- Santa Força — correção do cadastro de conta (15/12/2026)
-- Causa confirmada ao vivo: POST /auth/v1/signup retornava HTTP 500,
-- código 23502: null value in column "id" of relation "profiles".
-- A tabela profiles do banco atual tem uma coluna legada "id" NOT NULL
-- sem valor padrão, e o gatilho sf_create_profile_for_auth_user insere
-- o perfil sem preencher "id" — todo cadastro novo falhava e a tela
-- mostrava só o erro genérico.
-- Correção: dar valor padrão gen_random_uuid() à coluna (se existir) e
-- recriar o gatilho preenchendo "id" explicitamente quando a coluna
-- existir. Idempotente, transacional, não apaga dado nenhum.
-- Aplicar no Supabase (SQL Editor) DEPOIS das migrações 1..18 do
-- SQL-ORDEM.md. Não reaplicar migrações antigas por cima desta.
begin;

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'profiles'
       and column_name = 'id'
  ) then
    execute 'alter table public.profiles alter column id set default gen_random_uuid()';
    -- Linhas antigas sem id (se houver) ganham um; nenhuma é apagada.
    execute 'update public.profiles set id = gen_random_uuid() where id is null';
  end if;
end $$;

-- Gatilho de cadastro: mesma lógica da MIGRACAO-CORRECOES-BASE.sql,
-- com o insert do perfil montado para preencher "id" quando a coluna
-- legada existir (banco novo sem a coluna continua funcionando).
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
  v_has_id boolean;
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
    begin
      v_birth_date := v_birth_raw::date;
    exception when others then
      v_birth_date := null;
    end;
  else
    v_birth_date := null;
  end if;

  select exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'profiles'
       and column_name = 'id'
  ) into v_has_id;

  if v_has_id then
    insert into public.profiles (id, user_id, display_name, full_name, nickname, role)
    values (gen_random_uuid(), new.id, coalesce(nullif(v_nickname, ''), v_name), v_name, v_nickname, 'student')
    on conflict (user_id) do update
      set full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
          display_name = coalesce(nullif(public.profiles.display_name, ''), excluded.display_name),
          nickname = coalesce(nullif(public.profiles.nickname, ''), excluded.nickname),
          updated_at = now();
  else
    insert into public.profiles (user_id, display_name, full_name, nickname, role)
    values (new.id, coalesce(nullif(v_nickname, ''), v_name), v_name, v_nickname, 'student')
    on conflict (user_id) do update
      set full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
          display_name = coalesce(nullif(public.profiles.display_name, ''), excluded.display_name),
          nickname = coalesce(nullif(public.profiles.nickname, ''), excluded.nickname),
          updated_at = now();
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.display_name), ''), v_name),
         p.athlete_id, p.role
    into v_name, v_athlete_id, v_role
    from public.profiles p
   where p.user_id = new.id;

  if v_role = 'student' and v_athlete_id is null then
    perform pg_advisory_xact_lock(hashtext('sf_athlete_capacity'));
    select athlete_limit into v_max from public.sf_project_settings where id = true;
    if v_max is not null and v_max > 0 then
      select count(*) into v_count from public.athletes where archived_at is null;
      if v_count >= v_max then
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

drop trigger if exists sf_auth_user_profile_created on auth.users;
create trigger sf_auth_user_profile_created
after insert on auth.users
for each row execute function public.sf_create_profile_for_auth_user();

commit;

-- Verificação depois de aplicar (somente leitura):
--   select column_name, column_default from information_schema.columns
--    where table_schema='public' and table_name='profiles' and column_name='id';
--   -- esperado: gen_random_uuid()
--   select tgname from pg_trigger where tgrelid='auth.users'::regclass and not tgisinternal;
--   -- conferir se há gatilho duplicado de perfil além de sf_auth_user_profile_created

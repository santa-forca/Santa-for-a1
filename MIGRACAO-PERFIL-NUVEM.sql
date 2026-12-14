-- Santa Força — perfil salvo na conta (Supabase), não só no aparelho
-- =====================================================================
-- Objetivo: foto, nickname, nome, número da camisa, posição e bio do
-- perfil ficam gravados em public.profiles, ligados ao user_id da conta.
-- Assim, desinstalar/reinstalar o app (ou trocar de celular) não apaga
-- o perfil: ao entrar na conta, o app busca esses dados do banco.
--
-- Idempotente: pode rodar mais de uma vez; não apaga dados existentes.
-- Pressupõe public.profiles com user_id (uuid, PK) e role
-- ('admin'/'student'), como em supabase_setup.sql. Se a tabela não
-- existir, ela é criada no formato mínimo compatível.
--
-- Foto: sem bucket de Storage configurado no projeto, a foto vai como
-- dataURL JPEG comprimido (máx. 640px no app) na coluna photo_data.
-- O limite de tamanho abaixo protege o banco de imagens gigantes.
--
-- Como executar: Supabase > SQL Editor > New query > colar > Run.

begin;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  role text not null check (role in ('admin','student')) default 'student',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Colunas do perfil pessoal (só acrescenta as que faltarem).
alter table public.profiles add column if not exists display_name text not null default '';
alter table public.profiles add column if not exists nickname text not null default '';
alter table public.profiles add column if not exists full_name text not null default '';
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists photo_data text;
alter table public.profiles add column if not exists jersey_number smallint;
alter table public.profiles add column if not exists position text not null default '';
alter table public.profiles add column if not exists bio varchar(240) not null default '';
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

-- Limites de sanidade (adicionados uma única vez).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_jersey_number_range') then
    alter table public.profiles
      add constraint profiles_jersey_number_range
      check (jersey_number is null or jersey_number between 0 and 999);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_photo_data_size') then
    alter table public.profiles
      add constraint profiles_photo_data_size
      check (photo_data is null or char_length(photo_data) <= 400000);
  end if;
end $$;

-- Critério de administrador do projeto (mesmo das outras migrações).
create or replace function public.is_sf_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where user_id = auth.uid() and role = 'admin'
  );
$$;

grant execute on function public.is_sf_admin() to authenticated;

-- RLS: cada usuário lê e atualiza SOMENTE o próprio perfil;
-- administrador lê todos (e pode corrigir). Ninguém escreve no
-- perfil de outra pessoa sendo atleta, e role nunca é editável
-- pelo cliente (sem privilégio de UPDATE nessa coluna, abaixo).
alter table public.profiles enable row level security;

drop policy if exists "profile_read_self_or_admin" on public.profiles;
create policy "profile_read_self_or_admin"
  on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.is_sf_admin());

drop policy if exists "profile_update_admin" on public.profiles;
drop policy if exists "profile_update_self_or_admin" on public.profiles;
create policy "profile_update_self_or_admin"
  on public.profiles for update to authenticated
  using (user_id = auth.uid() or public.is_sf_admin())
  with check (user_id = auth.uid() or public.is_sf_admin());

-- Privilégios: sem acesso anônimo; insert/delete continuam só pelo
-- gatilho/servidor; update apenas nas colunas do perfil pessoal.
revoke all on public.profiles from public, anon;
revoke insert, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, nickname, full_name, avatar_path, photo_data,
              jersey_number, position, bio, updated_at)
  on public.profiles to authenticated;
revoke update (role, user_id) on public.profiles from authenticated;

commit;

-- Verificação opcional:
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'profiles'
--  order by column_name;
-- select policyname, cmd, roles from pg_policies
--  where schemaname = 'public' and tablename = 'profiles';

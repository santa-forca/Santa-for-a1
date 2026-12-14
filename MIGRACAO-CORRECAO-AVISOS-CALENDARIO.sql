-- Santa Força — correção de avisos (notices) e calendário (trainings)
-- =====================================================================
-- Objetivo: garantir que atletas autenticados LEIAM avisos e treinos,
-- que só o administrador ESCREVA, e que as duas tabelas emitam eventos
-- pelo Supabase Realtime (publicação supabase_realtime).
--
-- Idempotente: pode ser executado mais de uma vez sem duplicar tabelas,
-- colunas, políticas, índices ou entradas na publicação, e sem apagar
-- registros existentes. Não altera os arquivos SQL antigos do projeto.
--
-- Pressupostos (já existentes no projeto — ver supabase_setup.sql):
--   * public.profiles existe, com user_id (uuid) e role ('admin'/'student');
--   * administrador = profiles.role = 'admin' (função public.is_sf_admin());
--   * se notices/trainings já existirem, os tipos das colunas atuais são
--     compatíveis com os definidos abaixo (esta migração só acrescenta
--     colunas ausentes; não converte tipos nem apaga dados).
--
-- Como executar: Supabase > SQL Editor > New query > colar este arquivo
-- inteiro > Run. Depois, fechar e reabrir o app nos aparelhos.

begin;

-- ---------------------------------------------------------------------
-- 1. Critério de administrador do projeto (mesmo do supabase_setup.sql):
--    conta autenticada cujo perfil tem role = 'admin'.
--    SECURITY DEFINER evita recursão de RLS ao consultar profiles.
-- ---------------------------------------------------------------------
create or replace function public.is_sf_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where user_id = auth.uid()
      and role = 'admin'
  );
$$;

grant execute on function public.is_sf_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 2. Tabela de avisos com as colunas usadas pelo código
--    (sf-cloud-app.js: id, title, body, published_at, published_by;
--     leitura ordenada por published_at desc, limite de 100).
-- ---------------------------------------------------------------------
create table if not exists public.notices (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  published_at timestamptz not null default now(),
  published_by uuid references auth.users(id)
);

-- Reparo de instalações em que a tabela já existia incompleta.
-- Os defaults ''/now() só servem para preencher linhas antigas ao
-- acrescentar uma coluna ausente; o app sempre envia title/body.
alter table public.notices add column if not exists id uuid not null default gen_random_uuid();
alter table public.notices add column if not exists title text not null default '';
alter table public.notices add column if not exists body text not null default '';
alter table public.notices add column if not exists published_at timestamptz not null default now();
alter table public.notices add column if not exists published_by uuid references auth.users(id);
alter table public.notices alter column published_at set default now();

-- ---------------------------------------------------------------------
-- 3. Tabela do calendário/treinos (criada só se ainda não existir;
--    colunas usadas em sf-cloud-app.js: id, title, training_date,
--    training_time, place, focus, archived_at, created_at).
-- ---------------------------------------------------------------------
create table if not exists public.trainings (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  training_date date not null,
  training_time time,
  place text,
  focus text,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.trainings add column if not exists id uuid not null default gen_random_uuid();
alter table public.trainings add column if not exists title text not null default '';
alter table public.trainings add column if not exists training_date date;
alter table public.trainings add column if not exists training_time time;
alter table public.trainings add column if not exists place text;
alter table public.trainings add column if not exists focus text;
alter table public.trainings add column if not exists archived_at timestamptz;
alter table public.trainings add column if not exists created_at timestamptz not null default now();

-- ---------------------------------------------------------------------
-- 4. RLS ligado nas duas tabelas.
-- ---------------------------------------------------------------------
alter table public.notices enable row level security;
alter table public.trainings enable row level security;

-- Remove TODAS as políticas anteriores destas duas tabelas antes de
-- recriar as corretas. Isso é necessário porque políticas permissivas
-- se somam (OR): uma política antiga ampla continuaria liberando
-- escrita para não-administradores mesmo com as novas no lugar.
-- (Não afeta políticas de outras tabelas nem apaga registros.)
do $$
declare
  p record;
begin
  for p in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename in ('notices', 'trainings')
  loop
    execute format('drop policy if exists %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Avisos: qualquer conta autenticada lê; só admin insere/edita/exclui.
create policy sf_notices_read_authenticated
  on public.notices for select to authenticated
  using (true);

create policy sf_notices_insert_admin
  on public.notices for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_notices_update_admin
  on public.notices for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

create policy sf_notices_delete_admin
  on public.notices for delete to authenticated
  using (public.is_sf_admin());

-- Treinos/calendário: qualquer conta autenticada lê (inclusive
-- arquivados, que o app separa na tela); só admin escreve/arquiva.
create policy sf_trainings_read_authenticated
  on public.trainings for select to authenticated
  using (true);

create policy sf_trainings_insert_admin
  on public.trainings for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_trainings_update_admin
  on public.trainings for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

create policy sf_trainings_delete_admin
  on public.trainings for delete to authenticated
  using (public.is_sf_admin());

-- Privilégios de tabela: sem acesso anônimo. As contas autenticadas
-- recebem os comandos, mas quem decide linha a linha é o RLS acima
-- (atleta só passa no SELECT; escrita exige is_sf_admin()).
revoke all on public.notices from public, anon;
revoke all on public.trainings from public, anon;
grant select, insert, update, delete on public.notices to authenticated;
grant select, insert, update, delete on public.trainings to authenticated;

-- ---------------------------------------------------------------------
-- 5. Índices das consultas do app:
--    avisos mais recentes primeiro; treinos em ordem de data/hora.
-- ---------------------------------------------------------------------
create index if not exists notices_published_at_idx
  on public.notices (published_at desc);

create index if not exists notices_published_by_idx
  on public.notices (published_by);

create index if not exists trainings_training_date_time_idx
  on public.trainings (training_date, training_time);

-- ---------------------------------------------------------------------
-- 6. Realtime: incluir notices e trainings na publicação
--    supabase_realtime (só acrescenta se ainda não estiverem lá).
--    Sem isso, o app só vê aviso/treino novo ao recarregar os dados.
--    O RLS continua valendo para quem recebe os eventos.
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notices'
  ) then
    alter publication supabase_realtime add table public.notices;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'trainings'
  ) then
    alter publication supabase_realtime add table public.trainings;
  end if;
end $$;

commit;

-- Verificação opcional (executar separado, se quiser conferir):
-- select tablename from pg_publication_tables
--  where pubname = 'supabase_realtime' and schemaname = 'public'
--    and tablename in ('notices', 'trainings') order by tablename;
-- select tablename, policyname, cmd, roles
--   from pg_policies
--  where schemaname = 'public' and tablename in ('notices', 'trainings')
--  order by tablename, cmd;

-- Santa Força — Realtime das tabelas restantes
-- =====================================================================
-- Objetivo: athletes, attendance, games, exercise_library, team_lineups
-- e sf_project_settings passam a emitir eventos pelo Supabase Realtime
-- (publicação supabase_realtime), como notices/trainings já fazem (ver
-- MIGRACAO-CORRECAO-AVISOS-CALENDARIO.sql). O app assina as 8 tabelas em
-- sf-cloud-app.js e relê a tabela alterada a cada evento.
--
-- Também confere/garante a RLS coerente com o app:
--   * atleta autenticado lê só o que deve (a própria ficha, a própria
--     frequência, jogos, exercícios publicados, escalações e as
--     configurações do projeto);
--   * escrita (insert/update/delete) só do administrador
--     (profiles.role = 'admin', função public.is_sf_admin());
--   * nenhum acesso anônimo.
-- O Realtime avalia a RLS com o JWT de cada conta: atleta não recebe
-- evento de ficha/frequência de outro atleta nem de exercício não
-- publicado.
--
-- Idempotente: pode ser executado mais de uma vez sem duplicar tabelas,
-- colunas, políticas, índices ou entradas na publicação, e sem apagar
-- registros existentes.
--
-- ATENÇÃO — políticas recriadas: na seção 4, TODAS as políticas atuais
-- destas 6 tabelas são removidas e recriadas no padrão canônico abaixo.
-- Isso é necessário porque políticas permissivas se somam (OR): uma
-- política antiga ampla continuaria liberando leitura/escrita indevida
-- mesmo com as novas no lugar (mesmo motivo da migração de
-- avisos/calendário). Se existia alguma política personalizada nestas
-- tabelas fora do padrão do projeto, ela será substituída — confira
-- antes com a consulta de verificação no fim do arquivo. Políticas de
-- outras tabelas (profiles, notices, trainings, chat etc.) não são
-- tocadas, e nenhum dado é apagado.
--
-- Pressupostos (já existentes no projeto — ver supabase_setup.sql):
--   * public.profiles existe, com user_id, role ('admin'/'student') e
--     athlete_id (vínculo da conta com a ficha em athletes);
--   * se as 6 tabelas já existirem, os tipos das colunas atuais são
--     compatíveis com os definidos abaixo (esta migração só acrescenta
--     colunas ausentes; não converte tipos nem apaga dados).
--
-- Como executar: Supabase > SQL Editor > New query > colar este arquivo
-- inteiro > Run. Depois, fechar e reabrir o app nos aparelhos.

begin;

-- ---------------------------------------------------------------------
-- 1. Critérios de acesso do projeto (mesmos do supabase_setup.sql):
--    administrador = perfil com role = 'admin'; dono da ficha = conta
--    student vinculada àquela ficha em profiles.athlete_id.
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

create or replace function public.sf_owns_athlete(p_athlete_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.user_id = auth.uid()
      and p.athlete_id = p_athlete_id
      and p.role = 'student'
  );
$$;

grant execute on function public.is_sf_admin() to authenticated;
grant execute on function public.sf_owns_athlete(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Tabelas com as colunas usadas pelo código (criadas só se ainda não
--    existirem; definições iguais às do supabase_setup.sql e da
--    MIGRACAO-SF-224-INCREMENTAL.sql).
-- ---------------------------------------------------------------------
create table if not exists public.athletes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  birth_date date,
  category text,
  modality text not null default 'Basquete',
  position text,
  height numeric,
  photo_path text,
  contact text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  training_id uuid not null references public.trainings(id) on delete restrict,
  athlete_id uuid not null references public.athletes(id) on delete restrict,
  status text not null check (status in ('present', 'absent')),
  marked_by uuid references auth.users(id),
  marked_at timestamptz not null default now(),
  unique (training_id, athlete_id)
);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  opponent text not null,
  game_date date not null,
  game_time time,
  place text,
  home_score integer check (home_score between 0 and 300),
  away_score integer check (away_score between 0 and 300),
  roster jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.exercise_library (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  modality text not null default 'Basquete',
  category text not null,
  duration text not null default '',
  positions text not null default 'Todas',
  description text not null default '',
  video_url text,
  video_path text,
  is_published boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.team_lineups (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  starters uuid[] not null,
  bench uuid[] not null default '{}',
  game_id uuid references public.games(id) on delete set null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (cardinality(starters) = 5)
);

create table if not exists public.sf_project_settings (
  id boolean primary key default true check (id),
  project_name text not null default 'Santa Força',
  project_description text not null default '',
  athlete_limit integer null check (athlete_limit is null or athlete_limit >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

-- Reparo de instalações em que alguma tabela já existia incompleta.
-- Os defaults só servem para preencher linhas antigas ao acrescentar uma
-- coluna ausente; o app sempre envia os campos obrigatórios.
alter table public.athletes add column if not exists name text not null default '';
alter table public.athletes add column if not exists birth_date date;
alter table public.athletes add column if not exists category text;
alter table public.athletes add column if not exists modality text not null default 'Basquete';
alter table public.athletes add column if not exists position text;
alter table public.athletes add column if not exists height numeric;
alter table public.athletes add column if not exists photo_path text;
alter table public.athletes add column if not exists contact text;
alter table public.athletes add column if not exists notes text;
alter table public.athletes add column if not exists jersey_number smallint;
alter table public.athletes add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.athletes add column if not exists created_at timestamptz not null default now();
alter table public.athletes add column if not exists updated_at timestamptz not null default now();

alter table public.attendance add column if not exists training_id uuid;
alter table public.attendance add column if not exists athlete_id uuid;
alter table public.attendance add column if not exists status text;
alter table public.attendance add column if not exists marked_by uuid references auth.users(id);
alter table public.attendance add column if not exists marked_at timestamptz not null default now();

alter table public.games add column if not exists opponent text not null default '';
alter table public.games add column if not exists game_date date;
alter table public.games add column if not exists game_time time;
alter table public.games add column if not exists place text;
alter table public.games add column if not exists home_score integer;
alter table public.games add column if not exists away_score integer;
alter table public.games add column if not exists roster jsonb not null default '[]'::jsonb;
alter table public.games add column if not exists created_at timestamptz not null default now();

alter table public.exercise_library add column if not exists name text not null default '';
alter table public.exercise_library add column if not exists modality text not null default 'Basquete';
alter table public.exercise_library add column if not exists category text not null default '';
alter table public.exercise_library add column if not exists duration text not null default '';
alter table public.exercise_library add column if not exists positions text not null default 'Todas';
alter table public.exercise_library add column if not exists description text not null default '';
alter table public.exercise_library add column if not exists video_url text;
alter table public.exercise_library add column if not exists video_path text;
alter table public.exercise_library add column if not exists is_published boolean not null default true;
alter table public.exercise_library add column if not exists created_by uuid references auth.users(id);
alter table public.exercise_library add column if not exists created_at timestamptz not null default now();

alter table public.team_lineups add column if not exists title text not null default '';
alter table public.team_lineups add column if not exists starters uuid[] not null default '{}';
alter table public.team_lineups add column if not exists bench uuid[] not null default '{}';
alter table public.team_lineups add column if not exists game_id uuid references public.games(id) on delete set null;
alter table public.team_lineups add column if not exists created_by uuid references auth.users(id);
alter table public.team_lineups add column if not exists created_at timestamptz not null default now();

alter table public.sf_project_settings add column if not exists project_name text not null default 'Santa Força';
alter table public.sf_project_settings add column if not exists project_description text not null default '';
alter table public.sf_project_settings add column if not exists athlete_limit integer;
alter table public.sf_project_settings add column if not exists updated_at timestamptz not null default now();
alter table public.sf_project_settings add column if not exists updated_by uuid references auth.users(id);

-- Linha única de configurações (id = true), se ainda não existir.
insert into public.sf_project_settings (id) values (true)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 3. RLS ligado nas 6 tabelas.
-- ---------------------------------------------------------------------
alter table public.athletes enable row level security;
alter table public.attendance enable row level security;
alter table public.games enable row level security;
alter table public.exercise_library enable row level security;
alter table public.team_lineups enable row level security;
alter table public.sf_project_settings enable row level security;

-- ---------------------------------------------------------------------
-- 4. Políticas canônicas (ver o aviso no cabeçalho): remove TODAS as
--    políticas anteriores destas 6 tabelas e recria as corretas, porque
--    políticas permissivas se somam (OR). Não afeta outras tabelas nem
--    apaga registros.
-- ---------------------------------------------------------------------
do $$
declare
  p record;
begin
  for p in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename in ('athletes', 'attendance', 'games',
                        'exercise_library', 'team_lineups',
                        'sf_project_settings')
  loop
    execute format('drop policy if exists %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Fichas: ADM lê/escreve o elenco todo; atleta lê só a própria ficha
-- (contato, nascimento e observações dos colegas não vazam). Escrita de
-- ficha é só do ADM — o atleta edita o próprio PERFIL em profiles, que
-- esta migração não toca.
create policy sf_athletes_read_self_or_admin
  on public.athletes for select to authenticated
  using (public.is_sf_admin() or public.sf_owns_athlete(id));

create policy sf_athletes_insert_admin
  on public.athletes for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_athletes_update_admin
  on public.athletes for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

create policy sf_athletes_delete_admin
  on public.athletes for delete to authenticated
  using (public.is_sf_admin());

-- Frequência: ADM lê/escreve todas as chamadas; atleta lê só os próprios
-- registros. Marcar presença é só do ADM.
create policy sf_attendance_read_self_or_admin
  on public.attendance for select to authenticated
  using (public.is_sf_admin() or public.sf_owns_athlete(athlete_id));

create policy sf_attendance_insert_admin
  on public.attendance for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_attendance_update_admin
  on public.attendance for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

create policy sf_attendance_delete_admin
  on public.attendance for delete to authenticated
  using (public.is_sf_admin());

-- Jogos: qualquer conta autenticada lê o calendário/placares; só ADM
-- cadastra, edita placar ou exclui.
create policy sf_games_read_authenticated
  on public.games for select to authenticated
  using (true);

create policy sf_games_insert_admin
  on public.games for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_games_update_admin
  on public.games for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

create policy sf_games_delete_admin
  on public.games for delete to authenticated
  using (public.is_sf_admin());

-- Biblioteca de exercícios: atleta lê só o publicado; ADM lê tudo
-- (inclusive rascunho) e é o único que escreve.
create policy sf_exercise_library_read_published_or_admin
  on public.exercise_library for select to authenticated
  using (is_published or public.is_sf_admin());

create policy sf_exercise_library_insert_admin
  on public.exercise_library for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_exercise_library_update_admin
  on public.exercise_library for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

create policy sf_exercise_library_delete_admin
  on public.exercise_library for delete to authenticated
  using (public.is_sf_admin());

-- Escalações: qualquer conta autenticada lê; só ADM monta/exclui.
create policy sf_team_lineups_read_authenticated
  on public.team_lineups for select to authenticated
  using (true);

create policy sf_team_lineups_insert_admin
  on public.team_lineups for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_team_lineups_update_admin
  on public.team_lineups for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

create policy sf_team_lineups_delete_admin
  on public.team_lineups for delete to authenticated
  using (public.is_sf_admin());

-- Configurações do projeto: qualquer conta autenticada lê (nome,
-- descrição, limite de atletas); só ADM altera. Sem política de delete:
-- a linha única não é excluída pelo app.
create policy sf_project_settings_read_authenticated
  on public.sf_project_settings for select to authenticated
  using (true);

create policy sf_project_settings_insert_admin
  on public.sf_project_settings for insert to authenticated
  with check (public.is_sf_admin());

create policy sf_project_settings_update_admin
  on public.sf_project_settings for update to authenticated
  using (public.is_sf_admin())
  with check (public.is_sf_admin());

-- Privilégios de tabela: sem acesso anônimo. As contas autenticadas
-- recebem os comandos, mas quem decide linha a linha é o RLS acima
-- (atleta só passa nos SELECT permitidos; escrita exige is_sf_admin()).
revoke all on public.athletes from public, anon;
revoke all on public.attendance from public, anon;
revoke all on public.games from public, anon;
revoke all on public.exercise_library from public, anon;
revoke all on public.team_lineups from public, anon;
revoke all on public.sf_project_settings from public, anon;
grant select, insert, update, delete on public.athletes to authenticated;
grant select, insert, update, delete on public.attendance to authenticated;
grant select, insert, update, delete on public.games to authenticated;
grant select, insert, update, delete on public.exercise_library to authenticated;
grant select, insert, update, delete on public.team_lineups to authenticated;
grant select, insert, update on public.sf_project_settings to authenticated;

-- ---------------------------------------------------------------------
-- 5. Índices das consultas do app (elenco por nome; frequência por
--    atleta; jogos por data; biblioteca/escalações por criação).
-- ---------------------------------------------------------------------
create index if not exists athletes_name_idx
  on public.athletes (name);

create index if not exists attendance_athlete_marked_idx
  on public.attendance (athlete_id, marked_at desc);

create index if not exists games_game_date_idx
  on public.games (game_date);

create index if not exists exercise_library_created_at_idx
  on public.exercise_library (created_at desc);

create index if not exists team_lineups_created_at_idx
  on public.team_lineups (created_at desc);

-- ---------------------------------------------------------------------
-- 6. REPLICA IDENTITY FULL: sem isso, o evento DELETE (e o "old" do
--    UPDATE) carrega só a chave primária, e o Realtime não consegue
--    avaliar políticas SELECT que dependem de outras colunas
--    (sf_owns_athlete(athlete_id), is_published) — o atleta deixaria de
--    receber, por exemplo, a exclusão da própria frequência ou de um
--    exercício publicado. Com FULL, a linha antiga completa vai no WAL
--    e a RLS continua decidindo quem recebe cada evento. Custo: um
--    pouco mais de WAL; as tabelas do projeto são pequenas.
-- ---------------------------------------------------------------------
alter table public.athletes replica identity full;
alter table public.attendance replica identity full;
alter table public.games replica identity full;
alter table public.exercise_library replica identity full;
alter table public.team_lineups replica identity full;
alter table public.sf_project_settings replica identity full;

-- ---------------------------------------------------------------------
-- 7. Realtime: incluir as 6 tabelas na publicação supabase_realtime
--    (só acrescenta as que ainda não estiverem lá). Sem isso, o app só
--    vê a mudança ao recarregar os dados. A RLS continua valendo para
--    quem recebe os eventos.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  foreach t in array array['athletes', 'attendance', 'games',
                           'exercise_library', 'team_lineups',
                           'sf_project_settings']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;

-- Verificação opcional (executar separado, se quiser conferir):
-- select tablename from pg_publication_tables
--  where pubname = 'supabase_realtime' and schemaname = 'public'
--    and tablename in ('athletes', 'attendance', 'games',
--                      'exercise_library', 'team_lineups',
--                      'sf_project_settings', 'notices', 'trainings')
--  order by tablename;
-- select tablename, policyname, cmd, roles, qual, with_check
--   from pg_policies
--  where schemaname = 'public'
--    and tablename in ('athletes', 'attendance', 'games',
--                      'exercise_library', 'team_lineups',
--                      'sf_project_settings')
--  order by tablename, cmd, policyname;
-- select relname, relreplident from pg_class
--  where relnamespace = 'public'::regnamespace
--    and relname in ('athletes', 'attendance', 'games',
--                    'exercise_library', 'team_lineups',
--                    'sf_project_settings');
--   (relreplident = 'f' significa REPLICA IDENTITY FULL)

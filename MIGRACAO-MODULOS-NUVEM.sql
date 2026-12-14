-- Santa Força — MÓDULOS LOCAIS → NUVEM (frente 3 da missão "100% online")
-- =====================================================================
-- Migra para o Supabase os módulos que viviam só no localStorage:
--   1. player_game_stats      (estatísticas individuais)
--   2. sf_reminders           (lembretes)
--   3. game_score_events      (placar ao vivo + Realtime) e colunas de
--                             estado ao vivo em public.games
--   4. physical_assessments   (avaliações físicas)
--   5. training_plans         (planos de treino)
--   6. competitions           (+ games.competition_id)
--   7. team_media / team_documents + bucket privado sf-team-media
--                             (galeria e documentos)
--
-- ORDEM DE EXECUÇÃO: este arquivo é autossuficiente e deve ser executado
-- DEPOIS das migrações já existentes do núcleo (profiles/athletes/games/
-- trainings/notices — ex.: supabase_setup.sql e
-- MIGRACAO-CORRECAO-AVISOS-CALENDARIO.sql). Ele NÃO depende de
-- MIGRACAO-2.2.1/2.2.6 terem rodado: cria/repara tudo o que usa.
-- Se alguma tabela já existir (supabase_setup.sql já as definia), esta
-- migração só acrescenta colunas/índices/políticas que faltarem.
--
-- Idempotente: pode rodar mais de uma vez. Não apaga registros, não
-- recria tabelas existentes e não afrouxa segurança — pelo contrário:
-- remove políticas antigas DESTAS tabelas antes de recriar as corretas,
-- porque políticas permissivas se somam (OR) e uma política antiga ampla
-- continuaria liberando o que a nova quer restringir.
--
-- Papéis: ADM = profiles.role = 'admin' (public.is_sf_admin()).
-- Atleta = role 'student', vinculado à ficha por profiles.athlete_id
-- (public.sf_owns_athlete()). Escrita de todos estes módulos é só do ADM;
-- o atleta LÊ: as próprias estatísticas, as próprias avaliações,
-- lembretes gerais ou endereçados a ele, e os conteúdos compartilhados
-- (planos, competições, placar, galeria, documentos).
--
-- Como executar: Supabase > SQL Editor > New query > colar > Run.
-- Depois, fechar e reabrir o app. Registros antigos que estavam só no
-- aparelho NÃO sobem sozinhos: o ADM usa o botão "Enviar registros
-- locais antigos para a nuvem" na Central esportiva do app.

begin;

-- ---------------------------------------------------------------------
-- 0. Pré-requisitos do núcleo (só cria se faltarem; não altera dados)
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  role text not null check (role in ('admin','student')) default 'student',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.athletes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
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
alter table public.profiles add column if not exists athlete_id uuid
  references public.athletes(id) on delete set null;
create unique index if not exists profiles_athlete_id_unique
  on public.profiles(athlete_id) where athlete_id is not null;

create or replace function public.is_sf_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles
                     where user_id = auth.uid() and role = 'admin'); $$;
grant execute on function public.is_sf_admin() to authenticated;

create or replace function public.sf_owns_athlete(p_athlete_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles p
                     where p.user_id = auth.uid()
                       and p.athlete_id = p_athlete_id
                       and p.role = 'student'); $$;
grant execute on function public.sf_owns_athlete(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 1. Competições (+ vínculo da partida) — criada antes de games.*
-- ---------------------------------------------------------------------
create table if not exists public.competitions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  season text not null default '',
  format text not null default 'Fase de grupos',
  status text not null default 'Programada'
    check (status in ('Programada','Em andamento','Encerrada')),
  teams text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.competitions add column if not exists title text not null default '';
alter table public.competitions add column if not exists season text not null default '';
alter table public.competitions add column if not exists format text not null default 'Fase de grupos';
alter table public.competitions add column if not exists status text not null default 'Programada';
alter table public.competitions add column if not exists teams text[] not null default '{}';
alter table public.competitions add column if not exists created_at timestamptz not null default now();
alter table public.competitions add column if not exists updated_at timestamptz not null default now();

-- Partida: competição, estado do placar ao vivo e placar-base.
-- live_base_* guarda o placar que a partida já tinha ao iniciar o ao
-- vivo (null = começou 0×0 sem placar prévio); o placar atual é
-- base + soma de game_score_events. Cancelar o ao vivo restaura a base.
alter table public.games add column if not exists competition_id uuid
  references public.competitions(id) on delete set null;
alter table public.games add column if not exists status text not null default 'Agendada';
alter table public.games add column if not exists current_period text not null default '';
alter table public.games add column if not exists live_base_home smallint
  check (live_base_home is null or live_base_home between 0 and 300);
alter table public.games add column if not exists live_base_away smallint
  check (live_base_away is null or live_base_away between 0 and 300);
create index if not exists games_competition_id_idx on public.games(competition_id);
create index if not exists games_status_idx on public.games(status);

-- ---------------------------------------------------------------------
-- 2. Estatísticas individuais por partida
-- ---------------------------------------------------------------------
create table if not exists public.player_game_stats (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  game_id uuid references public.games(id) on delete set null,
  game_date date not null default current_date,
  points smallint not null default 0 check (points between 0 and 200),
  assists smallint not null default 0 check (assists between 0 and 100),
  rebounds smallint not null default 0 check (rebounds between 0 and 100),
  steals smallint not null default 0 check (steals between 0 and 50),
  blocks smallint not null default 0 check (blocks between 0 and 50),
  fouls smallint not null default 0 check (fouls between 0 and 10),
  field_goals_made smallint not null default 0 check (field_goals_made between 0 and 100),
  field_goals_attempted smallint not null default 0 check (field_goals_attempted between 0 and 150),
  threes_made smallint not null default 0 check (threes_made between 0 and 50),
  threes_attempted smallint not null default 0 check (threes_attempted between 0 and 80),
  created_at timestamptz not null default now(),
  check (field_goals_made <= field_goals_attempted),
  check (threes_made <= threes_attempted),
  check (threes_made <= field_goals_made),
  check (threes_attempted <= field_goals_attempted)
);
alter table public.player_game_stats add column if not exists game_id uuid
  references public.games(id) on delete set null;
alter table public.player_game_stats add column if not exists created_at timestamptz not null default now();
create index if not exists player_game_stats_athlete_date_idx
  on public.player_game_stats(athlete_id, game_date desc);
create index if not exists player_game_stats_game_idx
  on public.player_game_stats(game_id);

-- ---------------------------------------------------------------------
-- 3. Avaliações físicas (dado restrito: ADM + o próprio atleta)
-- ---------------------------------------------------------------------
create table if not exists public.physical_assessments (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  measured_on date not null default current_date,
  height_cm numeric(5,1) check (height_cm between 80 and 240),
  weight_kg numeric(5,1) check (weight_kg between 20 and 250),
  wingspan_cm numeric(5,1) check (wingspan_cm between 80 and 260),
  vertical_jump_cm numeric(5,1) check (vertical_jump_cm between 0 and 120),
  sprint_20m_seconds numeric(5,2) check (sprint_20m_seconds between 1 and 30),
  agility_seconds numeric(5,2) check (agility_seconds between 1 and 60),
  notes varchar(400) not null default '',
  recorded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.physical_assessments add column if not exists notes varchar(400) not null default '';
alter table public.physical_assessments add column if not exists recorded_by uuid references auth.users(id);
alter table public.physical_assessments add column if not exists created_at timestamptz not null default now();
create index if not exists physical_assessments_athlete_date_idx
  on public.physical_assessments(athlete_id, measured_on desc);

-- ---------------------------------------------------------------------
-- 4. Planos de treino (exercise_ids: ids da biblioteca, como texto)
-- ---------------------------------------------------------------------
create table if not exists public.training_plans (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  position text not null default 'Todas as posições',
  goal text not null default 'Fundamentos',
  sessions_per_week smallint not null default 3 check (sessions_per_week between 1 and 7),
  session_notes text not null default '',
  exercise_ids jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.training_plans add column if not exists exercise_ids jsonb not null default '[]'::jsonb;
alter table public.training_plans add column if not exists created_by uuid references auth.users(id);
alter table public.training_plans add column if not exists updated_at timestamptz not null default now();
create index if not exists training_plans_created_idx
  on public.training_plans(created_at desc);

-- ---------------------------------------------------------------------
-- 5. Lembretes (athlete_id null = para toda a equipe)
-- ---------------------------------------------------------------------
create table if not exists public.sf_reminders (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  kind text not null default 'Outro',
  remind_at timestamptz not null,
  body text not null default '',
  related text not null default '',
  athlete_id uuid references public.athletes(id) on delete cascade,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.sf_reminders add column if not exists related text not null default '';
alter table public.sf_reminders add column if not exists athlete_id uuid
  references public.athletes(id) on delete cascade;
alter table public.sf_reminders add column if not exists created_by uuid references auth.users(id);
alter table public.sf_reminders add column if not exists created_at timestamptz not null default now();
create index if not exists sf_reminders_remind_at_idx on public.sf_reminders(remind_at);
create index if not exists sf_reminders_athlete_idx on public.sf_reminders(athlete_id);

-- ---------------------------------------------------------------------
-- 6. Galeria e documentos (metadados; binário no bucket privado)
--    team_media.kind: 'image' (arquivo no bucket) ou 'video' (link
--    externo YouTube/Vimeo/MP4 em external_url, sem arquivo).
-- ---------------------------------------------------------------------
create table if not exists public.team_media (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'image' check (kind in ('image','video')),
  storage_path text,
  external_url text,
  file_name text not null default '',
  mime_type text not null default '',
  file_size bigint not null default 0 check (file_size between 0 and 10485760),
  caption text not null default '',
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check ((kind = 'image' and storage_path is not null)
      or (kind = 'video' and external_url is not null))
);
alter table public.team_media add column if not exists kind text not null default 'image';
alter table public.team_media add column if not exists external_url text;
alter table public.team_media add column if not exists caption text not null default '';
alter table public.team_media add column if not exists uploaded_by uuid references auth.users(id);
alter table public.team_media add column if not exists created_at timestamptz not null default now();
-- Vídeo por link não tem arquivo: storage_path/file_* deixam de ser
-- obrigatórios (linhas antigas de foto continuam válidas).
alter table public.team_media alter column storage_path drop not null;
alter table public.team_media alter column file_name set default '';
alter table public.team_media alter column mime_type set default '';
alter table public.team_media alter column file_size set default 0;
-- O check antigo (file_size >= 1) barraria vídeo por link (0 bytes).
-- Troca por 0..10 MB sem apagar linhas: só substitui a restrição.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.team_media'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%file_size%'
  loop
    execute format('alter table public.team_media drop constraint %I', c.conname);
  end loop;
  alter table public.team_media
    add constraint team_media_file_size_range
    check (file_size between 0 and 10485760);
end $$;
create index if not exists team_media_created_idx on public.team_media(created_at desc);

create table if not exists public.team_documents (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null,
  file_name text not null,
  mime_type text not null default '',
  file_size bigint not null check (file_size between 1 and 10485760),
  description text not null default '',
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.team_documents add column if not exists description text not null default '';
alter table public.team_documents add column if not exists uploaded_by uuid references auth.users(id);
alter table public.team_documents add column if not exists created_at timestamptz not null default now();
create index if not exists team_documents_created_idx on public.team_documents(created_at desc);

-- ---------------------------------------------------------------------
-- 7. Placar ao vivo: eventos de pontuação (auditoria + Realtime)
-- ---------------------------------------------------------------------
create table if not exists public.game_score_events (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  side text not null check (side in ('home','away')),
  points smallint not null check (points in (1,2,3,-1)),
  period text not null default '',
  athlete_id uuid references public.athletes(id) on delete set null,
  recorded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.game_score_events add column if not exists period text not null default '';
alter table public.game_score_events add column if not exists athlete_id uuid
  references public.athletes(id) on delete set null;
alter table public.game_score_events add column if not exists recorded_by uuid references auth.users(id);
alter table public.game_score_events add column if not exists created_at timestamptz not null default now();
create index if not exists game_score_events_game_created_idx
  on public.game_score_events(game_id, created_at);

-- ---------------------------------------------------------------------
-- 8. RLS: liga em todas, remove políticas antigas destas tabelas e
--    recria o conjunto correto (escrita só ADM; leitura conforme o
--    módulo). Sem acesso anônimo em nenhuma delas.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  p record;
begin
  foreach t in array array[
    'competitions','player_game_stats','physical_assessments',
    'training_plans','sf_reminders','team_media','team_documents',
    'game_score_events'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    for p in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;
    -- Escrita (insert/update/delete) exclusiva do administrador.
    execute format(
      'create policy %I on public.%I for insert to authenticated '
      'with check (public.is_sf_admin())', 'sf_mod_insert_admin_' || t, t);
    execute format(
      'create policy %I on public.%I for update to authenticated '
      'using (public.is_sf_admin()) with check (public.is_sf_admin())',
      'sf_mod_update_admin_' || t, t);
    execute format(
      'create policy %I on public.%I for delete to authenticated '
      'using (public.is_sf_admin())', 'sf_mod_delete_admin_' || t, t);
    execute format('revoke all on public.%I from public, anon', t);
    execute format(
      'grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Leitura por módulo:
-- Estatísticas e avaliações: ADM ou o próprio atleta (dado pessoal).
create policy sf_mod_stats_read_self_or_admin
  on public.player_game_stats for select to authenticated
  using (public.is_sf_admin() or public.sf_owns_athlete(athlete_id));
create policy sf_mod_assessments_read_self_or_admin
  on public.physical_assessments for select to authenticated
  using (public.is_sf_admin() or public.sf_owns_athlete(athlete_id));
-- Lembretes: ADM, lembrete geral (athlete_id null) ou o destinatário.
create policy sf_mod_reminders_read_target
  on public.sf_reminders for select to authenticated
  using (public.is_sf_admin() or athlete_id is null
         or public.sf_owns_athlete(athlete_id));
-- Conteúdo compartilhado da equipe: qualquer conta autenticada lê.
create policy sf_mod_competitions_read_authenticated
  on public.competitions for select to authenticated using (true);
create policy sf_mod_plans_read_authenticated
  on public.training_plans for select to authenticated using (true);
create policy sf_mod_score_events_read_authenticated
  on public.game_score_events for select to authenticated using (true);
create policy sf_mod_team_media_read_authenticated
  on public.team_media for select to authenticated using (true);
create policy sf_mod_team_documents_read_authenticated
  on public.team_documents for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- 9. Bucket privado sf-team-media (galeria, documentos, vídeos da
--    biblioteca e fotos de atletas compartilham o bucket).
--    Limite do bucket: 50 MB (vídeo de exercício); galeria/documentos
--    têm teto de 10 MB nas tabelas e no app.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'sf-team-media', 'sf-team-media', false, 52428800,
  array[
    'image/jpeg','image/png','image/webp','image/gif',
    'application/pdf','text/plain','text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'video/mp4','video/webm','video/quicktime'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = 52428800,
    allowed_mime_types = excluded.allowed_mime_types;

-- Leitura de objetos: ADM, ou arquivo referenciado por conteúdo que o
-- membro pode ver (exercício publicado, galeria, documentos) ou a
-- própria foto de atleta. Escrita/remoção: só ADM.
-- (exercise_library/athletes.photo_path podem não existir em instalações
-- mínimas; por isso as checagens são montadas só com o que existe.)
do $$
declare
  cond text := 'public.is_sf_admin()';
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'exercise_library'
               and column_name = 'video_path') then
    cond := cond || ' or exists (select 1 from public.exercise_library e'
                 || ' where e.is_published = true'
                 || ' and e.video_path = storage.objects.name)';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'athletes'
               and column_name = 'photo_path') then
    cond := cond || ' or exists (select 1 from public.athletes a'
                 || ' where a.photo_path = storage.objects.name'
                 || ' and public.sf_owns_athlete(a.id))';
  end if;
  cond := cond
    || ' or exists (select 1 from public.team_media m'
    || ' where m.storage_path = storage.objects.name)'
    || ' or exists (select 1 from public.team_documents d'
    || ' where d.storage_path = storage.objects.name)';

  execute 'drop policy if exists sf_private_media_read_members on storage.objects';
  execute format(
    'create policy sf_private_media_read_members on storage.objects '
    'for select to authenticated using (bucket_id = %L and (%s))',
    'sf-team-media', cond);
end $$;
drop policy if exists sf_private_media_write_admin on storage.objects;
create policy sf_private_media_write_admin on storage.objects
  for insert to authenticated
  with check (bucket_id = 'sf-team-media' and public.is_sf_admin());
drop policy if exists sf_private_media_update_admin on storage.objects;
create policy sf_private_media_update_admin on storage.objects
  for update to authenticated
  using (bucket_id = 'sf-team-media' and public.is_sf_admin())
  with check (bucket_id = 'sf-team-media' and public.is_sf_admin());
drop policy if exists sf_private_media_delete_admin on storage.objects;
create policy sf_private_media_delete_admin on storage.objects
  for delete to authenticated
  using (bucket_id = 'sf-team-media' and public.is_sf_admin());

-- ---------------------------------------------------------------------
-- 10. Realtime: placar ao vivo (obrigatório) + demais módulos, para
--     outro aparelho ver estatística/lembrete/foto nova sem recarregar.
--     O RLS continua decidindo quem recebe cada evento.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array[
    'game_score_events','games','player_game_stats','sf_reminders',
    'physical_assessments','training_plans','competitions',
    'team_media','team_documents'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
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
--    and tablename in ('game_score_events','games','player_game_stats',
--      'sf_reminders','physical_assessments','training_plans',
--      'competitions','team_media','team_documents') order by tablename;
-- select tablename, policyname, cmd from pg_policies
--  where schemaname = 'public'
--    and tablename in ('competitions','player_game_stats',
--      'physical_assessments','training_plans','sf_reminders',
--      'team_media','team_documents','game_score_events')
--  order by tablename, cmd, policyname;
-- select id, public, file_size_limit from storage.buckets
--  where id = 'sf-team-media';

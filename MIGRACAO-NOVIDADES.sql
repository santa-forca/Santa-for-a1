-- Santa Força — MIGRACAO-NOVIDADES.sql
-- =====================================================================
-- Novidades: carteirinha com QR pessoal, presença por QR (ADM),
-- aniversariantes (sem expor a data de nascimento completa),
-- patrocinadores e desafios com selo.
--
-- ORDEM DE APLICAÇÃO (obrigatória):
--   ... núcleo atual ...
--   -> MIGRACAO-CHECKUP-COMPLETO.sql
--   -> MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql
--   -> ESTE arquivo (MIGRACAO-NOVIDADES.sql)
-- Depende de public.is_sf_admin(), public.sf_owns_athlete(uuid),
-- public.sf_is_active_athlete() e public.sf_can_read_club() do
-- check-up, e das tabelas athletes/profiles/trainings/games/
-- attendance/notices já existentes. Se faltar pré-requisito, a
-- migração para com erro claro e NADA é aplicado (transação única).
--
-- Idempotente: pode rodar mais de uma vez. Não apaga contas nem
-- registros. Não concede nada a anon/public. Sem segredo neste arquivo.
--
-- O que muda, em resumo:
--  1. athletes.qr_token uuid único (default gen_random_uuid(), com
--     backfill). É o código pessoal da carteirinha: quem lê a ficha
--     (o próprio atleta ou o ADM, regra atual de athletes) vê o token;
--     outro atleta não lê a ficha alheia. Trocar o token (ex.: QR
--     vazado) = ADM atualizar qr_token = gen_random_uuid(); a
--     carteirinha antiga para de valer na hora.
--  2. attendance ganha game_id (a tabela só tinha training_id):
--     presença de JOGO também entra em attendance, com exatamente um
--     de training_id/game_id por linha e sem duplicar por evento.
--     Coluna source ('manual' | 'qr') registra a origem da marcação.
--  3. RPC sf_meu_qr_token(p_athlete_id uuid default null) -> uuid:
--     o próprio atleta (sem argumento ou com o próprio id) ou o ADM
--     (qualquer atleta). Ninguém mais.
--  4. RPC sf_registrar_presenca_qr(p_token, p_evento_tipo,
--     p_evento_id) -> jsonb { ok, atleta_id, atleta_nome,
--     ja_registrado, mensagem }: SÓ ADM; valida token de atleta ativo,
--     evento existente e DE HOJE no fuso America/Fortaleza; insere
--     presença sem duplicar (ausência marcada antes é corrigida para
--     presença). p_evento_tipo aceita 'treino'/'training' e
--     'jogo'/'game'.
--  5. RPC sf_aniversariantes() -> (athlete_id, nome, dia, mes,
--     aniversario_hoje, em_dias): só dia/mês, NUNCA birth_date nem
--     idade. Só atleta ativo e só para quem lê o clube.
--  6. RPC sf_gerar_avisos_aniversario() -> jsonb { ok, criados,
--     data, nomes }: cria o aviso do dia em notices (sininho) para
--     os aniversariantes de hoje, sem duplicar (tabela de dedupe
--     sf_birthday_notice_log). Pode ser chamada ao abrir o app por
--     qualquer conta que lê o clube: o conteúdo é montado no
--     servidor e a dedupe impede spam/repetição.
--  7. Tabelas sf_sponsors, sf_challenges, sf_challenge_progress com
--     RLS (leitura do clube onde couber; progresso só do próprio
--     atleta ou do ADM; escrita de patrocinador/desafio só ADM),
--     grants só para authenticated e Realtime nas três.
--  8. Storage: logo de patrocinador em sf-team-media no prefixo
--     sponsors/ legível por quem lê o clube (URL assinada); escrita
--     continua só do ADM (políticas existentes + reforço no prefixo).
--
-- Aniversário em 29/02: em ano não bissexto é comemorado em 28/02.
--
-- Verificação ANTES e DEPOIS: consultas somente-leitura comentadas
-- no fim do arquivo. Rode as de ANTES, anote, aplique, rode as de
-- DEPOIS e compare (totais de athletes/attendance/notices não mudam
-- só por aplicar esta migração).
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Pré-requisitos (falha clara, sem aplicar nada pela metade)
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.athletes') is null
     or to_regclass('public.profiles') is null
     or to_regclass('public.trainings') is null
     or to_regclass('public.games') is null
     or to_regclass('public.attendance') is null
     or to_regclass('public.notices') is null then
    raise exception 'MIGRACAO-NOVIDADES: tabelas do núcleo ausentes (athletes/profiles/trainings/games/attendance/notices). Aplique as migrações anteriores antes.';
  end if;
  if to_regprocedure('public.is_sf_admin()') is null
     or to_regprocedure('public.sf_owns_athlete(uuid)') is null
     or to_regprocedure('public.sf_is_active_athlete()') is null
     or to_regprocedure('public.sf_can_read_club()') is null then
    raise exception 'MIGRACAO-NOVIDADES: aplique MIGRACAO-CHECKUP-COMPLETO.sql antes (faltam is_sf_admin/sf_owns_athlete/sf_is_active_athlete/sf_can_read_club).';
  end if;
end $$;

alter table public.athletes add column if not exists archived_at timestamptz;
alter table public.athletes add column if not exists birth_date date;

-- ---------------------------------------------------------------------
-- 1. Token pessoal da carteirinha (QR)
-- ---------------------------------------------------------------------
alter table public.athletes add column if not exists qr_token uuid;
update public.athletes set qr_token = gen_random_uuid() where qr_token is null;
alter table public.athletes alter column qr_token set default gen_random_uuid();
alter table public.athletes alter column qr_token set not null;
create unique index if not exists athletes_qr_token_unique
  on public.athletes (qr_token);

-- ---------------------------------------------------------------------
-- 2. Presença também em jogo: attendance.game_id + origem
--    (attendance hoje: id, training_id NOT NULL, athlete_id, status
--     'present'/'absent', marked_by, marked_at,
--     unique(training_id, athlete_id))
-- ---------------------------------------------------------------------
alter table public.attendance
  add column if not exists game_id uuid
    references public.games(id) on delete cascade;
alter table public.attendance
  add column if not exists source text not null default 'manual';
alter table public.attendance alter column training_id drop not null;

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'attendance_um_evento'
                   and conrelid = 'public.attendance'::regclass) then
    alter table public.attendance
      add constraint attendance_um_evento
      check (num_nonnulls(training_id, game_id) = 1);
  end if;
  if not exists (select 1 from pg_constraint
                 where conname = 'attendance_source_check'
                   and conrelid = 'public.attendance'::regclass) then
    alter table public.attendance
      add constraint attendance_source_check
      check (source in ('manual', 'qr'));
  end if;
end $$;

create unique index if not exists attendance_training_athlete_unique
  on public.attendance (training_id, athlete_id)
  where training_id is not null;
create unique index if not exists attendance_game_athlete_unique
  on public.attendance (game_id, athlete_id)
  where game_id is not null;
create index if not exists attendance_game_id_idx
  on public.attendance (game_id) where game_id is not null;

-- ---------------------------------------------------------------------
-- 3. RPC: meu token (próprio atleta ou ADM)
-- ---------------------------------------------------------------------
create or replace function public.sf_meu_qr_token(p_athlete_id uuid default null)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_athlete_id uuid := p_athlete_id;
  v_token uuid;
begin
  if auth.uid() is null then
    raise exception 'Entre com sua conta para ver a carteirinha.';
  end if;
  if v_athlete_id is null then
    select p.athlete_id into v_athlete_id
      from public.profiles p where p.user_id = auth.uid();
    if v_athlete_id is null then
      raise exception 'Sua conta ainda não está vinculada a uma ficha de atleta. Fale com a administração.';
    end if;
  end if;
  if not (public.is_sf_admin() or public.sf_owns_athlete(v_athlete_id)) then
    raise exception 'Você só pode ver a sua própria carteirinha.';
  end if;
  select a.qr_token into v_token
    from public.athletes a where a.id = v_athlete_id;
  if v_token is null then
    raise exception 'Atleta não encontrado.';
  end if;
  return v_token;
end;
$$;
revoke all on function public.sf_meu_qr_token(uuid) from public, anon;
grant execute on function public.sf_meu_qr_token(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. RPC: registrar presença lendo o QR (só ADM)
--    Retorno sempre jsonb (erro de validação não é exceção, para a
--    tela do scanner mostrar a mensagem e seguir lendo):
--    { ok, atleta_id, atleta_nome, ja_registrado, mensagem }
-- ---------------------------------------------------------------------
create or replace function public.sf_registrar_presenca_qr(
  p_token uuid,
  p_evento_tipo text,
  p_evento_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tipo text := lower(btrim(coalesce(p_evento_tipo, '')));
  v_hoje date := (now() at time zone 'America/Fortaleza')::date;
  v_atleta public.athletes%rowtype;
  v_evento_data date;
  v_evento_existe boolean := false;
  v_existente public.attendance%rowtype;
  v_inseriu boolean := false;
begin
  if auth.uid() is null or not public.is_sf_admin() then
    return jsonb_build_object('ok', false, 'atleta_id', null,
      'atleta_nome', null, 'ja_registrado', false,
      'mensagem', 'Somente o administrador pode registrar presença pelo QR.');
  end if;
  if p_token is null or p_evento_id is null then
    return jsonb_build_object('ok', false, 'atleta_id', null,
      'atleta_nome', null, 'ja_registrado', false,
      'mensagem', 'QR ou evento não informado. Tente ler a carteirinha de novo.');
  end if;
  if v_tipo in ('treino', 'training', 'trainings') then
    v_tipo := 'treino';
  elsif v_tipo in ('jogo', 'game', 'games', 'partida') then
    v_tipo := 'jogo';
  else
    return jsonb_build_object('ok', false, 'atleta_id', null,
      'atleta_nome', null, 'ja_registrado', false,
      'mensagem', 'Tipo de evento inválido: use treino ou jogo.');
  end if;

  select * into v_atleta from public.athletes a where a.qr_token = p_token;
  if not found then
    return jsonb_build_object('ok', false, 'atleta_id', null,
      'atleta_nome', null, 'ja_registrado', false,
      'mensagem', 'QR não reconhecido. Confira se a carteirinha é do Santa Força e tente de novo.');
  end if;
  if v_atleta.archived_at is not null then
    return jsonb_build_object('ok', false, 'atleta_id', v_atleta.id,
      'atleta_nome', v_atleta.name, 'ja_registrado', false,
      'mensagem', 'Atleta arquivado: presença não registrada. Desarquive a ficha antes da chamada.');
  end if;

  if v_tipo = 'treino' then
    select t.training_date, true into v_evento_data, v_evento_existe
      from public.trainings t
     where t.id = p_evento_id and t.archived_at is null;
  else
    select g.game_date, true into v_evento_data, v_evento_existe
      from public.games g where g.id = p_evento_id;
  end if;
  if not coalesce(v_evento_existe, false) then
    return jsonb_build_object('ok', false, 'atleta_id', v_atleta.id,
      'atleta_nome', v_atleta.name, 'ja_registrado', false,
      'mensagem', case when v_tipo = 'treino'
        then 'Treino não encontrado (ou arquivado). Selecione o treino de hoje e tente de novo.'
        else 'Jogo não encontrado. Selecione o jogo de hoje e tente de novo.' end);
  end if;
  if v_evento_data is distinct from v_hoje then
    return jsonb_build_object('ok', false, 'atleta_id', v_atleta.id,
      'atleta_nome', v_atleta.name, 'ja_registrado', false,
      'mensagem', 'Este evento não é de hoje (' ||
        to_char(v_evento_data, 'DD/MM/YYYY') ||
        '). A presença por QR só vale no dia do evento.');
  end if;

  -- Já existe marcação neste evento?
  if v_tipo = 'treino' then
    select * into v_existente from public.attendance at
     where at.training_id = p_evento_id and at.athlete_id = v_atleta.id
     for update;
  else
    select * into v_existente from public.attendance at
     where at.game_id = p_evento_id and at.athlete_id = v_atleta.id
     for update;
  end if;

  if found and v_existente.status = 'present' then
    return jsonb_build_object('ok', true, 'atleta_id', v_atleta.id,
      'atleta_nome', v_atleta.name, 'ja_registrado', true,
      'mensagem', 'Presença de ' || v_atleta.name || ' já estava registrada.');
  end if;

  if found then
    -- Estava marcado ausente: o QR na frente do ADM corrige p/ presente.
    update public.attendance
       set status = 'present', source = 'qr',
           marked_by = auth.uid(), marked_at = now()
     where id = v_existente.id;
    return jsonb_build_object('ok', true, 'atleta_id', v_atleta.id,
      'atleta_nome', v_atleta.name, 'ja_registrado', false,
      'mensagem', 'Presença de ' || v_atleta.name ||
        ' registrada (corrigiu a ausência marcada antes).');
  end if;

  if v_tipo = 'treino' then
    insert into public.attendance
      (training_id, game_id, athlete_id, status, source, marked_by, marked_at)
    values (p_evento_id, null, v_atleta.id, 'present', 'qr', auth.uid(), now())
    on conflict (training_id, athlete_id) where training_id is not null
    do nothing
    returning true into v_inseriu;
  else
    insert into public.attendance
      (training_id, game_id, athlete_id, status, source, marked_by, marked_at)
    values (null, p_evento_id, v_atleta.id, 'present', 'qr', auth.uid(), now())
    on conflict (game_id, athlete_id) where game_id is not null
    do nothing
    returning true into v_inseriu;
  end if;

  if not coalesce(v_inseriu, false) then
    -- Corrida entre dois aparelhos do ADM: o outro registrou primeiro.
    return jsonb_build_object('ok', true, 'atleta_id', v_atleta.id,
      'atleta_nome', v_atleta.name, 'ja_registrado', true,
      'mensagem', 'Presença de ' || v_atleta.name || ' já estava registrada.');
  end if;
  return jsonb_build_object('ok', true, 'atleta_id', v_atleta.id,
    'atleta_nome', v_atleta.name, 'ja_registrado', false,
    'mensagem', 'Presença de ' || v_atleta.name || ' registrada.');
end;
$$;
revoke all on function public.sf_registrar_presenca_qr(uuid, text, uuid)
  from public, anon;
grant execute on function public.sf_registrar_presenca_qr(uuid, text, uuid)
  to authenticated;

-- ---------------------------------------------------------------------
-- 5. Aniversariantes sem birth_date completa (só dia/mês)
-- ---------------------------------------------------------------------
-- Auxiliar interna (data da comemoração num ano); sem grant p/ cliente.
create or replace function public.sf_data_aniversario(
  p_ano integer, p_mes integer, p_dia integer
)
returns date
language sql
immutable
set search_path = public
as $$
  select case
    when p_mes = 2 and p_dia = 29
         and not (p_ano % 4 = 0 and (p_ano % 100 <> 0 or p_ano % 400 = 0))
      then make_date(p_ano, 2, 28)
    else make_date(p_ano, p_mes, p_dia)
  end;
$$;
revoke all on function public.sf_data_aniversario(integer, integer, integer)
  from public, anon, authenticated;

create or replace function public.sf_aniversariantes()
returns table (
  athlete_id uuid,
  nome text,
  apelido text,
  foto text,
  dia integer,
  mes integer,
  idade integer,
  aniversario_hoje boolean,
  em_dias integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_hoje date := (now() at time zone 'America/Fortaleza')::date;
begin
  if auth.uid() is null or not public.sf_can_read_club() then
    raise exception 'Entre com sua conta do Santa Força para ver os aniversariantes.';
  end if;
  return query
  with base as (
    select a.id, a.name, a.birth_date,
           coalesce(nullif(btrim(pr.nickname), ''), '') as apelido,
           pr.photo_data as foto,
           extract(day from a.birth_date)::integer as d,
           extract(month from a.birth_date)::integer as m
      from public.athletes a
      left join public.profiles pr on pr.athlete_id = a.id
     where a.archived_at is null and a.birth_date is not null
  ), calc as (
    select b.*,
      -- Próxima comemoração (29/02 -> 28/02 em ano não bissexto).
      case
        when sf_data_aniversario(extract(year from v_hoje)::integer, b.m, b.d) >= v_hoje
          then sf_data_aniversario(extract(year from v_hoje)::integer, b.m, b.d)
        else sf_data_aniversario(extract(year from v_hoje)::integer + 1, b.m, b.d)
      end as proxima
    from base b
  )
  select c.id, c.name, c.apelido, c.foto, c.d, c.m,
         case when public.is_sf_admin()
                   or public.sf_owns_athlete(c.id)
              then extract(year from c.proxima)::integer
                   - extract(year from c.birth_date)::integer
              else null end as idade,
         (c.proxima = v_hoje) as aniversario_hoje,
         (c.proxima - v_hoje) as em_dias
    from calc c
   order by c.proxima, c.name;
end;
$$;

revoke all on function public.sf_aniversariantes() from public, anon;
grant execute on function public.sf_aniversariantes() to authenticated;

-- ---------------------------------------------------------------------
-- 6. Aviso de aniversário do dia (idempotente, com dedupe)
-- ---------------------------------------------------------------------
create table if not exists public.sf_birthday_notice_log (
  notice_date date not null,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  notice_id uuid references public.notices(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (notice_date, athlete_id)
);
alter table public.sf_birthday_notice_log enable row level security;
-- Sem políticas e sem grants: só a RPC security definer mexe aqui.
revoke all on public.sf_birthday_notice_log from public, anon, authenticated;

create or replace function public.sf_gerar_avisos_aniversario()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoje date := (now() at time zone 'America/Fortaleza')::date;
  v_nomes text[];
  v_ids uuid[];
  v_notice_id uuid;
begin
  if auth.uid() is null or not public.sf_can_read_club() then
    raise exception 'Entre com sua conta do Santa Força.';
  end if;

  -- Reserva (dedupe) só quem ainda não entrou no aviso de hoje.
  with novos as (
    insert into public.sf_birthday_notice_log (notice_date, athlete_id)
    select v_hoje, a.id
      from public.athletes a
     where a.archived_at is null
       and a.birth_date is not null
       and public.sf_data_aniversario(
             extract(year from v_hoje)::integer,
             extract(month from a.birth_date)::integer,
             extract(day from a.birth_date)::integer) = v_hoje
    on conflict (notice_date, athlete_id) do nothing
    returning athlete_id
  )
  select array_agg(a.name order by a.name), array_agg(n.athlete_id)
    into v_nomes, v_ids
    from novos n join public.athletes a on a.id = n.athlete_id;

  if v_ids is null or array_length(v_ids, 1) is null then
    return jsonb_build_object('ok', true, 'criados', 0,
      'data', v_hoje, 'nomes', '[]'::jsonb,
      'mensagem', 'Nenhum aviso de aniversário novo para hoje.');
  end if;

  insert into public.notices (title, body, published_by)
  values (
    case when array_length(v_nomes, 1) = 1
      then 'Aniversariante de hoje 🎂'
      else 'Aniversariantes de hoje 🎂' end,
    'Hoje é aniversário de ' || array_to_string(v_nomes, ', ') ||
      '. Parabéns! A equipe Santa Força deseja muita saúde e muitos ' ||
      'anos de basquete. 🎉',
    auth.uid()
  )
  returning id into v_notice_id;

  update public.sf_birthday_notice_log
     set notice_id = v_notice_id
   where notice_date = v_hoje and athlete_id = any (v_ids);

  return jsonb_build_object('ok', true, 'criados', 1,
    'data', v_hoje, 'nomes', to_jsonb(v_nomes),
    'mensagem', 'Aviso de aniversário de hoje publicado.');
end;
$$;
revoke all on function public.sf_gerar_avisos_aniversario() from public, anon;
grant execute on function public.sf_gerar_avisos_aniversario() to authenticated;

-- ---------------------------------------------------------------------
-- 7. Patrocinadores
--    image_path: caminho no bucket sf-team-media, prefixo sponsors/
--    (ex.: sponsors/empresa.png), lido via URL assinada.
-- ---------------------------------------------------------------------
create table if not exists public.sf_sponsors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  image_path text check (image_path is null or image_path ~ '^sponsors/[0-9a-fA-F-]{36}$'),
  link_url text check (link_url is null or link_url ~* '^https://[^[:space:]]+$'),
  description text not null default '' check (char_length(description) <= 500),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sf_sponsors_ativos_idx
  on public.sf_sponsors (active, sort_order, name);

-- ---------------------------------------------------------------------
-- 8. Desafios e progresso (selo = progresso concluído)
-- ---------------------------------------------------------------------
create table if not exists public.sf_challenges (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 140),
  description text not null default '' check (char_length(description) <= 1000),
  goal numeric not null default 1 check (goal > 0),
  unit text not null default '' check (char_length(unit) <= 40),
  ends_at date,
  active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
);
create index if not exists sf_challenges_ativos_idx
  on public.sf_challenges (active, ends_at, title);

create table if not exists public.sf_challenge_progress (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null
    references public.sf_challenges(id) on delete cascade,
  athlete_id uuid not null
    references public.athletes(id) on delete cascade,
  progress numeric not null default 0 check (progress >= 0),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (challenge_id, athlete_id)
);
create index if not exists sf_challenge_progress_athlete_idx
  on public.sf_challenge_progress (athlete_id, completed_at);

-- Selo honesto: atleta não se concede selo sem bater a meta; ao bater,
-- completed_at é carimbado pelo servidor. ADM pode concluir manual.
create or replace function public.sf_challenge_progress_guard_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target numeric;
  v_ends date;
  v_active boolean;
begin
  new.updated_at := now();
  if auth.uid() is not null and not public.is_sf_admin() then
    select c.goal, c.ends_at, c.active into v_target, v_ends, v_active
      from public.sf_challenges c where c.id = new.challenge_id;
    if tg_op = 'INSERT' or new.progress is distinct from old.progress then
      if not coalesce(v_active, false) then
        raise exception 'Este desafio não está ativo.';
      end if;
      if v_ends is not null
         and (now() at time zone 'America/Fortaleza')::date > v_ends then
        raise exception 'O prazo deste desafio já terminou.';
      end if;
      if tg_op = 'UPDATE' and old.completed_at is not null
         and new.progress < v_target then
        raise exception 'Desafio concluído só a administração desfaz.';
      end if;
    end if;
    if v_target is not null and new.progress >= v_target then
      if new.completed_at is null then
        new.completed_at := now();
      end if;
    else
      new.completed_at := null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sf_challenge_progress_guard_fn()
  from public, anon, authenticated;
drop trigger if exists sf_challenge_progress_guard
  on public.sf_challenge_progress;
create trigger sf_challenge_progress_guard
  before insert or update on public.sf_challenge_progress
  for each row execute function public.sf_challenge_progress_guard_fn();

-- updated_at de patrocinador/desafio sempre do servidor.
create or replace function public.sf_novidades_touch_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.sf_novidades_touch_fn()
  from public, anon, authenticated;
drop trigger if exists sf_sponsors_touch on public.sf_sponsors;
create trigger sf_sponsors_touch
  before update on public.sf_sponsors
  for each row execute function public.sf_novidades_touch_fn();
drop trigger if exists sf_challenges_touch on public.sf_challenges;
create trigger sf_challenges_touch
  before update on public.sf_challenges
  for each row execute function public.sf_novidades_touch_fn();

-- ---------------------------------------------------------------------
-- 9. RLS + grants das tabelas novas
--    (políticas recriadas do zero: permissiva antiga somaria em OR)
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['sf_sponsors', 'sf_challenges',
                           'sf_challenge_progress']
  loop
    execute format('alter table public.%I enable row level security', t);
    for p in
      select policyname from pg_policies
       where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I',
                     p.policyname, t);
    end loop;
    execute format('revoke all on public.%I from public, anon', t);
    execute format(
      'grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Patrocinadores: clube lê os ativos (ADM lê todos); só ADM escreve.
create policy sf_sponsors_read on public.sf_sponsors
  for select to authenticated
  using (public.is_sf_admin()
         or (public.sf_can_read_club() and active));
create policy sf_sponsors_insert_admin on public.sf_sponsors
  for insert to authenticated with check (public.is_sf_admin());
create policy sf_sponsors_update_admin on public.sf_sponsors
  for update to authenticated
  using (public.is_sf_admin()) with check (public.is_sf_admin());
create policy sf_sponsors_delete_admin on public.sf_sponsors
  for delete to authenticated using (public.is_sf_admin());

-- Desafios: clube lê os ativos; só ADM cria/edita/apaga.
create policy sf_challenges_read on public.sf_challenges
  for select to authenticated
  using (public.is_sf_admin()
         or (public.sf_can_read_club() and active));
create policy sf_challenges_insert_admin on public.sf_challenges
  for insert to authenticated with check (public.is_sf_admin());
create policy sf_challenges_update_admin on public.sf_challenges
  for update to authenticated
  using (public.is_sf_admin()) with check (public.is_sf_admin());
create policy sf_challenges_delete_admin on public.sf_challenges
  for delete to authenticated using (public.is_sf_admin());

-- Progresso: atleta ativo só o dele; ADM gerencia todos.
create policy sf_challenge_progress_read on public.sf_challenge_progress
  for select to authenticated
  using (public.is_sf_admin()
         or (public.sf_is_active_athlete()
             and public.sf_owns_athlete(athlete_id)));
create policy sf_challenge_progress_insert on public.sf_challenge_progress
  for insert to authenticated
  with check (public.is_sf_admin()
              or (public.sf_is_active_athlete()
                  and public.sf_owns_athlete(athlete_id)
                  and exists (select 1 from public.sf_challenges c
                               where c.id = challenge_id and c.active)));
create policy sf_challenge_progress_update on public.sf_challenge_progress
  for update to authenticated
  using (public.is_sf_admin()
         or (public.sf_is_active_athlete()
             and public.sf_owns_athlete(athlete_id)))
  with check (public.is_sf_admin()
              or (public.sf_is_active_athlete()
                  and public.sf_owns_athlete(athlete_id)));
create policy sf_challenge_progress_delete on public.sf_challenge_progress
  for delete to authenticated
  using (public.is_sf_admin()
         or (public.sf_is_active_athlete()
             and public.sf_owns_athlete(athlete_id)));

-- ---------------------------------------------------------------------
-- 10. Storage: logo de patrocinador (sponsors/ em sf-team-media)
--     Leitura do clube só nesse prefixo; escrita só ADM. As políticas
--     do check-up continuam valendo para o resto do bucket (OR só
--     soma dentro do prefixo sponsors/, que é vitrine do projeto).
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sf_sponsors_media_read on storage.objects';
    execute 'create policy sf_sponsors_media_read on storage.objects '
      || 'for select to authenticated '
      || 'using (bucket_id = ''sf-team-media'' '
      || 'and name like ''sponsors/%'' '
      || 'and public.sf_can_read_club() '
      || 'and exists (select 1 from public.sf_sponsors sp '
      || 'where sp.image_path = storage.objects.name and sp.active))';
    execute 'drop policy if exists sf_sponsors_media_insert_admin on storage.objects';
    execute 'create policy sf_sponsors_media_insert_admin on storage.objects '
      || 'for insert to authenticated '
      || 'with check (bucket_id = ''sf-team-media'' '
      || 'and name like ''sponsors/%'' and public.is_sf_admin())';
    execute 'drop policy if exists sf_sponsors_media_update_admin on storage.objects';
    execute 'create policy sf_sponsors_media_update_admin on storage.objects '
      || 'for update to authenticated '
      || 'using (bucket_id = ''sf-team-media'' '
      || 'and name like ''sponsors/%'' and public.is_sf_admin()) '
      || 'with check (bucket_id = ''sf-team-media'' '
      || 'and name like ''sponsors/%'' and public.is_sf_admin())';
    execute 'drop policy if exists sf_sponsors_media_delete_admin on storage.objects';
    execute 'create policy sf_sponsors_media_delete_admin on storage.objects '
      || 'for delete to authenticated '
      || 'using (bucket_id = ''sf-team-media'' '
      || 'and name like ''sponsors/%'' and public.is_sf_admin())';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 11. Realtime nas tabelas novas (RLS continua valendo no evento)
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication
                 where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['sf_sponsors', 'sf_challenges',
                           'sf_challenge_progress']
  loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime'
                      and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;

-- =====================================================================
-- VERIFICAÇÃO ANTES (rodar ANTES de aplicar; só leitura)
-- =====================================================================
-- select count(*) as atletas, count(*) filter (where archived_at is null)
--   as ativos from public.athletes;
-- select count(*) as chamadas from public.attendance;
-- select count(*) as avisos from public.notices;
-- -- qr_token já existe de alguma tentativa anterior? duplicado barra
-- -- o índice único (a transação volta atrás sem aplicar nada):
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'athletes'
--    and column_name = 'qr_token';
-- -- (só se a coluna já existir) select qr_token, count(*) from
-- --   public.athletes where qr_token is not null
-- --  group by qr_token having count(*) > 1;
-- select to_regprocedure('public.is_sf_admin()') as is_sf_admin,
--        to_regprocedure('public.sf_owns_athlete(uuid)') as sf_owns,
--        to_regprocedure('public.sf_can_read_club()') as sf_can_read;
--
-- =====================================================================
-- VERIFICAÇÃO DEPOIS (rodar DEPOIS; só leitura, salvo onde indicado)
-- =====================================================================
-- -- Totais iguais aos de ANTES:
-- select count(*) from public.athletes;
-- select count(*) from public.attendance;
-- select count(*) from public.notices;
-- -- Token: nenhum nulo, nenhum duplicado:
-- select count(*) filter (where qr_token is null) as sem_token,
--        count(*) - count(distinct qr_token) as duplicados
--   from public.athletes;
-- -- Attendance: exatamente um evento por linha:
-- select count(*) from public.attendance
--  where num_nonnulls(training_id, game_id) <> 1;  -- esperado: 0
-- -- RPCs e quem pode executar (anon/public NÃO podem):
-- select p.proname, r.rolname as pode_executar
--   from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace
--   cross join (values ('anon'), ('authenticated')) as r(rolname)
--  where n.nspname = 'public'
--    and p.proname in ('sf_meu_qr_token', 'sf_registrar_presenca_qr',
--                      'sf_aniversariantes', 'sf_gerar_avisos_aniversario')
--    and has_function_privilege(r.rolname, p.oid, 'execute')
--  order by 1, 2;  -- esperado: só authenticated, 4 linhas
-- -- Tabelas novas com RLS ligado e políticas:
-- select tablename, policyname, cmd from pg_policies
--  where schemaname = 'public'
--    and tablename in ('sf_sponsors', 'sf_challenges',
--                      'sf_challenge_progress', 'sf_birthday_notice_log')
--  order by 1, 3, 2;
-- select relname, relrowsecurity from pg_class
--  where relname in ('sf_sponsors', 'sf_challenges',
--                    'sf_challenge_progress', 'sf_birthday_notice_log');
-- -- Realtime:
-- select tablename from pg_publication_tables
--  where pubname = 'supabase_realtime' and schemaname = 'public'
--    and tablename in ('sf_sponsors', 'sf_challenges',
--                      'sf_challenge_progress') order by 1;
-- -- Storage sponsors/:
-- select policyname, cmd from pg_policies
--  where schemaname = 'storage' and tablename = 'objects'
--    and policyname like 'sf_sponsors_media%' order by 1;
-- -- Teste manual (conta ADM, no app): abrir a carteirinha de um
-- -- atleta, ler o QR na presença do treino de hoje duas vezes: a
-- -- primeira registra, a segunda responde ja_registrado = true e
-- -- attendance continua com UMA linha para o evento/atleta.
-- -- Teste manual (conta atleta): sf_aniversariantes() não traz ano;
-- -- sf_meu_qr_token() traz o próprio token e
-- -- sf_meu_qr_token(<id de outro atleta>) é recusado.

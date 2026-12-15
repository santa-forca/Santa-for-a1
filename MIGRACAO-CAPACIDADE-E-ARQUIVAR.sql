-- Santa Força — migração consolidada: arquivar atleta, ficha (peso/camisa)
-- e capacidade do projeto valendo no servidor.
--
-- Idempotente e não destrutiva: não apaga nem altera registros existentes.
-- Pode rodar mais de uma vez. Substitui MIGRACAO-ARQUIVAR-ATLETA-E-FICHA.sql
-- (que continua válida; esta é a versão completa, com checks garantidos
-- mesmo se alguma coluna já existir sem check, e com a trava de capacidade).
--
-- ANTES de rodar (quem aplica é o Muse, com acesso autorizado):
--   1. Conferir backup recente do projeto no Supabase.
--   2. Anotar: select count(*) from public.athletes;
-- DEPOIS de rodar, conferir com as consultas no fim deste arquivo e
-- confirmar que o total de atletas não mudou.

begin;

-- ---------------------------------------------------------------------------
-- 1) Colunas de arquivar/ficha
-- ---------------------------------------------------------------------------
alter table public.athletes add column if not exists archived_at timestamptz;
alter table public.athletes add column if not exists weight_kg numeric(5,1);
alter table public.athletes add column if not exists jersey_number smallint;

create index if not exists athletes_archived_at_idx
  on public.athletes (archived_at);

-- Checks garantidos mesmo se a coluna já existia sem eles (o
-- "add column if not exists ... check" antigo pulava o check nesse caso).
-- Se já houver valor fora da faixa, a criação do check falha e NADA é
-- aplicado (transação): corrigir o dado e rodar de novo.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.athletes'::regclass
      and conname = 'athletes_weight_kg_faixa'
  ) then
    alter table public.athletes
      add constraint athletes_weight_kg_faixa
      check (weight_kg is null or (weight_kg between 20 and 250));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.athletes'::regclass
      and conname = 'athletes_jersey_number_faixa'
  ) then
    alter table public.athletes
      add constraint athletes_jersey_number_faixa
      check (jersey_number is null or (jersey_number between 0 and 999));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2) Capacidade do projeto valendo no servidor
-- ---------------------------------------------------------------------------
-- A tabela de configurações já existe (MIGRACAO-SF-224-INCREMENTAL.sql);
-- aqui só garantimos a linha única, sem tocar em políticas/grants.
create table if not exists public.sf_project_settings (
  id boolean primary key default true check (id),
  project_name text not null default 'Santa Força',
  project_description text not null default '',
  athlete_limit integer null check (athlete_limit is null or athlete_limit >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public.sf_project_settings (id) values (true)
on conflict (id) do nothing;

-- Trava de capacidade (função nova com nome próprio: a antiga
-- sf_check_athlete_capacity() booleana, que lê project_settings, é
-- preservada para não quebrar quem ainda a chama):
--   * vale para atleta NOVO ativo (insert com archived_at nulo) e para
--     DESARQUIVAR (archived_at preenchido -> nulo);
--   * NÃO barra edição comum de atleta já ativo, nem arquivar;
--   * conta somente atletas NÃO arquivados;
--   * limite nulo ou 0 = sem limite (mesma leitura do cadastro atual);
--   * advisory lock de transação serializa cadastros simultâneos de dois
--     ADMs, para os dois não passarem juntos do limite.
create or replace function public.sf_athletes_capacity_guard_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_count integer;
begin
  -- Só interessa quando o atleta passa a ocupar vaga.
  if new.archived_at is not null then
    return new; -- nasceu arquivado / continua arquivado: não ocupa vaga
  end if;
  if tg_op = 'UPDATE' and old.archived_at is null then
    return new; -- já ocupava vaga: edição comum nunca é barrada
  end if;

  perform pg_advisory_xact_lock(hashtext('sf_athlete_capacity'));

  select athlete_limit into v_limit
    from public.sf_project_settings
   where id = true;

  if v_limit is null or v_limit <= 0 then
    return new; -- sem limite definido
  end if;

  select count(*) into v_count
    from public.athletes
   where archived_at is null;

  if v_count >= v_limit then
    raise exception 'Capacidade do projeto atingida: já são % atletas ativos (limite de %). Arquive um atleta ou aumente a capacidade nas configurações antes de cadastrar/desarquivar.',
      v_count, v_limit
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

revoke all on function public.sf_athletes_capacity_guard_fn() from public, anon, authenticated;

drop trigger if exists sf_athletes_capacity_guard on public.athletes;
create trigger sf_athletes_capacity_guard
  before insert or update of archived_at on public.athletes
  for each row execute function public.sf_athletes_capacity_guard_fn();

commit;

-- ---------------------------------------------------------------------------
-- Conferência depois de rodar (somente leitura):
--   select column_name, data_type, numeric_precision, numeric_scale, is_nullable
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'athletes'
--      and column_name in ('archived_at', 'weight_kg', 'jersey_number')
--    order by column_name;
--   -- esperado: 3 linhas (timestamptz, numeric(5,1), smallint), todas YES
--
--   select conname, pg_get_constraintdef(oid)
--     from pg_constraint
--    where conrelid = 'public.athletes'::regclass and contype = 'c';
--
--   select tgname from pg_trigger
--    where tgrelid = 'public.athletes'::regclass and not tgisinternal;
--   -- esperado incluir: sf_athletes_capacity_guard
--
--   select count(*) as total,
--          count(*) filter (where archived_at is null) as ativos,
--          count(archived_at) as arquivados
--     from public.athletes;
--   -- total igual ao de antes da migração
--
--   select project_name, athlete_limit from public.sf_project_settings where id = true;
--
-- Observação honesta: o gatilho antigo de cadastro por e-mail
-- (sf_create_profile_for_auth_user) conta TODOS os atletas, inclusive
-- arquivados, ao decidir se cria a ficha. Esta migração não reescreve
-- aquela função para não regredir o cadastro; a trava acima é a regra
-- oficial para cadastro manual do ADM e desarquivamento. Se o limite
-- estiver apertado com muitos arquivados, o cadastro por e-mail pode
-- barrar antes — revisar aquela função numa migração separada, testada.

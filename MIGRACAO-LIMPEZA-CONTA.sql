-- Santa Força — limpeza/conta: arquivar atleta, lidas de avisos e preferências
-- Idempotente; não apaga dados. Executar após as migrações do núcleo.
begin;

-- Arquivar atleta (histórico preservado; app já filtra archived_at).
alter table public.athletes add column if not exists archived_at timestamptz;
create index if not exists athletes_archived_at_idx on public.athletes (archived_at);

-- Lidas de avisos por conta (badge do sininho = não lidos da conta).
create table if not exists public.notice_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  notice_id uuid not null references public.notices(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, notice_id)
);
alter table public.notice_reads enable row level security;
drop policy if exists sf_notice_reads_own on public.notice_reads;
create policy sf_notice_reads_own on public.notice_reads
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.notice_reads from public, anon;
grant select, insert, update, delete on public.notice_reads to authenticated;

-- Preferências por conta (toggles/tema acompanham o usuário entre aparelhos).
alter table public.profiles add column if not exists preferences jsonb not null default '{}'::jsonb;
grant update (preferences) on public.profiles to authenticated;

commit;
-- Verificação: select tablename, policyname, cmd from pg_policies
--  where schemaname='public' and tablename='notice_reads';

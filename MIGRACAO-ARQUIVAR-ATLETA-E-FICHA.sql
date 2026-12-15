-- Santa Força — arquivar atleta e ficha completa (peso e número da camisa)
-- Idempotente; não apaga nem altera dados existentes.
-- Execute no SQL Editor do Supabase. Sem esta migração o app continua
-- salvando o restante da ficha, mas avisa que peso/camisa não foram
-- gravados e que arquivar atleta ainda não é possível.
begin;

-- Arquivar atleta: archived_at preenchido tira o atleta do elenco ativo,
-- da chamada nova e do dashboard, preservando ficha e histórico de
-- frequência (attendance continua referenciando a mesma linha).
-- Desarquivar é archived_at = null.
alter table public.athletes add column if not exists archived_at timestamptz;
create index if not exists athletes_archived_at_idx on public.athletes (archived_at);

-- Campos da ficha que o formulário já coleta e precisam persistir.
alter table public.athletes
  add column if not exists weight_kg numeric(5,1)
    check (weight_kg is null or (weight_kg between 20 and 250)),
  add column if not exists jersey_number smallint
    check (jersey_number is null or (jersey_number between 0 and 999));

commit;
-- Verificação:
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'athletes'
--    and column_name in ('archived_at', 'weight_kg', 'jersey_number');

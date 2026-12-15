-- Santa Força — MIGRACAO-CHAT-REAL.sql
-- Chat real no Supabase: grupo geral (todas as contas autenticadas) +
-- conversa individual atleta <-> ADM (somente os dois participantes).
--
-- Idempotente: pode ser executada mais de uma vez sem apagar dados.
-- Não apaga tabelas, linhas nem objetos. Não concede acesso a anon.
--
-- Desenho:
-- * Grupo geral = conversa fixa 00000000-0000-0000-0000-000000000001
--   (mesmo id já previsto em MIGRACAO-2.2.5-COMPLETA.sql). Qualquer conta
--   autenticada com perfil lê/envia no grupo; o cliente também registra a
--   conta em conversation_members via sf_ensure_group_conversation().
-- * Direct = exatamente 1 atleta (role=student) + 1 ADM (role=admin),
--   criada SOMENTE pela RPC sf_ensure_direct_conversation() (security
--   definer), que valida os papéis no servidor. Atleta não escolhe outro
--   atleta: sem p_other, a RPC liga o atleta ao ADM (o mais antigo, se
--   houver mais de um); ADM informa o atleta em p_other. A coluna
--   direct_key (única) impede duplicar a conversa do mesmo par.
-- * Mensagens: só membro lê/escreve na conversa direct; no grupo, conta
--   autenticada. ADM lê qualquer conversa (supervisão), mas só ENVIA onde
--   é membro (grupo ou direct da qual participa) — ninguém posta "como"
--   outra pessoa: sender_id = auth.uid() é exigido pela RLS.
-- * Nomes de remetentes/contatos vêm das RPCs sf_chat_profiles() e
--   sf_chat_contacts(), que devolvem só nome/papel. Por isso a política
--   antiga sf_profiles_chat_sender_read (leitura de TODAS as colunas de
--   profiles por qualquer autenticado) é removida: era ampla demais.
-- * Anexos: bucket PRIVADO sf-chat-media. Caminho obrigatório:
--   chat/<conversation_id>/<sender_id>/<arquivo>. Leitura só para quem
--   pode ler a conversa; envio só do próprio remetente e só em conversa
--   onde ele pode escrever; exclusão do dono ou do ADM. O cliente usa
--   URL assinada temporária para exibir/baixar.
-- * Realtime: public.messages entra na publicação supabase_realtime
--   (a RLS de SELECT continua filtrando o que cada conta recebe).
--
-- Pré-requisitos: public.profiles (user_id, role, display_name, full_name,
-- nickname) e auth.users, como nas migrações anteriores.
-- Execute no SQL Editor do Supabase (projeto eaiblezrfjlnlldfzmgy) e
-- depois recarregue o aplicativo logado.

begin;

-- ---------------------------------------------------------------------
-- 1. Tabelas e colunas (cria se faltar; nunca apaga)
-- ---------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('group','direct')),
  title text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
alter table public.conversations add column if not exists direct_key text;
create unique index if not exists conversations_direct_key_unique
  on public.conversations (direct_key) where direct_key is not null;

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (conversation_id, user_id)
);
alter table public.conversation_members add column if not exists joined_at timestamptz not null default now();
alter table public.conversation_members add column if not exists left_at timestamptz;
create index if not exists conversation_members_user_idx
  on public.conversation_members (user_id);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id),
  body text not null default '',
  attachment_path text,
  attachment_mime text,
  attachment_name text,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
alter table public.messages add column if not exists attachment_path text;
alter table public.messages add column if not exists attachment_mime text;
alter table public.messages add column if not exists attachment_name text;
alter table public.messages add column if not exists edited_at timestamptz;
alter table public.messages add column if not exists deleted_at timestamptz;
create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'messages_body_len' and conrelid = 'public.messages'::regclass
  ) then
    alter table public.messages
      add constraint messages_body_len check (length(body) <= 8000);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'messages_body_or_attachment' and conrelid = 'public.messages'::regclass
  ) then
    -- Mensagem vazia não existe: ou tem texto, ou tem anexo, ou foi excluída.
    alter table public.messages
      add constraint messages_body_or_attachment check (
        length(btrim(body)) > 0 or attachment_path is not null or deleted_at is not null
      );
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Funções de apoio (security definer, search_path fixo)
-- ---------------------------------------------------------------------
create or replace function public.is_sf_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'admin'); $$;

create or replace function public.sf_is_conversation_member(target uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = target and cm.user_id = auth.uid() and cm.left_at is null
  );
$$;

-- Pode LER a conversa: grupo geral (autenticado), membro, ou ADM.
create or replace function public.sf_chat_can_read(target uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select target is not null and auth.uid() is not null and (
    target = '00000000-0000-0000-0000-000000000001'::uuid
    or public.is_sf_admin()
    or public.sf_is_conversation_member(target)
  );
$$;

-- Pode ESCREVER na conversa: grupo geral (autenticado) ou membro.
-- ADM fora da conversa direct NÃO posta nela.
create or replace function public.sf_chat_can_write(target uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select target is not null and auth.uid() is not null
    and exists (select 1 from public.profiles where user_id = auth.uid())
    and (
    target = '00000000-0000-0000-0000-000000000001'::uuid
    or public.sf_is_conversation_member(target)
  );
$$;

-- Extrai o conversation_id do caminho chat/<conv>/<sender>/<arquivo>.
create or replace function public.sf_chat_conv_from_path(object_name text)
returns uuid language sql immutable set search_path = public
as $$
  select case
    when object_name ~ '^chat/[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}/[^/]+$'
      then split_part(object_name, '/', 2)::uuid
    else null
  end;
$$;

-- ---------------------------------------------------------------------
-- 3. RPCs usadas pelo cliente (sf-chat.js)
-- ---------------------------------------------------------------------

-- Garante a linha do grupo geral e a participação da conta atual.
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
  on conflict (conversation_id, user_id) do update set left_at = null;
  return v_group;
end;
$$;

-- Garante a conversa direct atleta <-> ADM e devolve o outro participante.
-- Atleta: p_other é ignorado/validado contra o ADM real (role=admin).
-- ADM: p_other precisa ser um atleta (role=student).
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
  on conflict (conversation_id, user_id) do update set left_at = null;

  return query
    select v_conv, v_other,
           coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.display_name), ''),
                    nullif(btrim(p.nickname), ''),
                    case when p.role = 'admin' then 'Administrador' else 'Atleta' end),
           p.role
    from public.profiles p where p.user_id = v_other;
end;
$$;

-- Contatos da aba "Conversas": ADM vê os atletas; atleta vê o(s) ADM(s).
-- Só nome e papel — nenhum dado pessoal além disso.
create or replace function public.sf_chat_contacts()
returns table (user_id uuid, display_name text, full_name text, nickname text, role text)
language plpgsql stable security definer set search_path = public
as $$
declare v_my_role text;
begin
  if auth.uid() is null then raise exception 'Entre com uma conta autenticada.'; end if;
  select p.role into v_my_role from public.profiles p where p.user_id = auth.uid();
  if v_my_role is null then raise exception 'Perfil não encontrado para esta conta.'; end if;
  return query
    select p.user_id, p.display_name, p.full_name, p.nickname, p.role
    from public.profiles p
    where p.user_id <> auth.uid()
      and p.role = case when v_my_role = 'admin' then 'student' else 'admin' end
    order by coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.display_name), ''),
                      nullif(btrim(p.nickname), '')) asc;
end;
$$;

-- Nome/papel dos remetentes (para rotular mensagens do grupo/direct).
create or replace function public.sf_chat_profiles(p_ids uuid[])
returns table (user_id uuid, display_name text, full_name text, nickname text, role text)
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Entre com uma conta autenticada.'; end if;
  if not exists (select 1 from public.profiles where user_id = auth.uid()) then
    raise exception 'Perfil não encontrado para esta conta.';
  end if;
  return query
    select p.user_id, p.display_name, p.full_name, p.nickname, p.role
    from public.profiles p
    where p.user_id = any (coalesce(p_ids[1:200], '{}'::uuid[]));
end;
$$;

revoke execute on function public.sf_ensure_group_conversation() from public, anon;
revoke execute on function public.sf_ensure_direct_conversation(uuid) from public, anon;
revoke execute on function public.sf_chat_contacts() from public, anon;
revoke execute on function public.sf_chat_profiles(uuid[]) from public, anon;
grant execute on function public.sf_ensure_group_conversation() to authenticated;
grant execute on function public.sf_ensure_direct_conversation(uuid) to authenticated;
grant execute on function public.sf_chat_contacts() to authenticated;
grant execute on function public.sf_chat_profiles(uuid[]) to authenticated;
grant execute on function public.is_sf_admin() to authenticated;
grant execute on function public.sf_is_conversation_member(uuid) to authenticated;
grant execute on function public.sf_chat_can_read(uuid) to authenticated;
grant execute on function public.sf_chat_can_write(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Grupo geral: linha fixa + membros atuais (backfill, sem apagar)
-- ---------------------------------------------------------------------
insert into public.conversations (id, kind, title, created_by)
select '00000000-0000-0000-0000-000000000001'::uuid, 'group',
       'Grupo Geral · Santa Força', u.id
from auth.users u
order by exists (select 1 from public.profiles p where p.user_id = u.id and p.role = 'admin') desc,
         u.created_at asc
limit 1
on conflict (id) do nothing;

insert into public.conversation_members (conversation_id, user_id)
select '00000000-0000-0000-0000-000000000001'::uuid, p.user_id
from public.profiles p
where exists (select 1 from public.conversations c
              where c.id = '00000000-0000-0000-0000-000000000001'::uuid)
on conflict (conversation_id, user_id) do nothing;

-- ---------------------------------------------------------------------
-- 5. RLS + privilégios
-- ---------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

revoke all on public.conversations from public, anon;
revoke all on public.conversation_members from public, anon;
revoke all on public.messages from public, anon;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, update, delete on public.conversation_members to authenticated;
grant select, insert on public.messages to authenticated; -- sem hard delete: exclusão é soft (deleted_at)
-- Editar/excluir (soft) só mexe nestas colunas: ninguém move a mensagem
-- de conversa nem troca o remetente pelo cliente.
revoke update on public.messages from authenticated;
grant update (body, edited_at, deleted_at) on public.messages to authenticated;

drop policy if exists sf_conversation_member_read on public.conversations;
create policy sf_conversation_member_read on public.conversations
  for select to authenticated
  using (public.sf_chat_can_read(id));

-- Criar/alterar conversas pelo cliente: só ADM (direct nasce pela RPC).
drop policy if exists sf_admin_conversation_manage on public.conversations;
create policy sf_admin_conversation_manage on public.conversations
  for all to authenticated
  using (public.is_sf_admin()) with check (public.is_sf_admin());

drop policy if exists sf_members_read_membership on public.conversation_members;
create policy sf_members_read_membership on public.conversation_members
  for select to authenticated
  using (user_id = auth.uid() or public.is_sf_admin()
         or public.sf_is_conversation_member(conversation_id));

drop policy if exists sf_admin_manage_membership on public.conversation_members;
create policy sf_admin_manage_membership on public.conversation_members
  for all to authenticated
  using (public.is_sf_admin()) with check (public.is_sf_admin());

drop policy if exists sf_member_read_messages on public.messages;
create policy sf_member_read_messages on public.messages
  for select to authenticated
  using (public.sf_chat_can_read(conversation_id));

drop policy if exists sf_member_send_messages on public.messages;
create policy sf_member_send_messages on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.sf_chat_can_write(conversation_id));

-- Editar/excluir a PRÓPRIA mensagem (ADM não reescreve texto alheio;
-- pode excluir mensagem de qualquer conversa por moderação).
drop policy if exists sf_sender_update_message on public.messages;
create policy sf_sender_update_message on public.messages
  for update to authenticated
  using (sender_id = auth.uid())
  with check (sender_id = auth.uid());

-- Sem hard delete pelo cliente: a UI exclui de forma soft (deleted_at)
-- e remove o anexo; apagar a linha deixaria o anexo órfão no bucket.
drop policy if exists sf_sender_delete_message on public.messages;

-- Fecha a leitura ampla de profiles criada para o chat antigo; nomes do
-- chat agora vêm das RPCs acima (só nome/papel).
drop policy if exists sf_profiles_chat_sender_read on public.profiles;

-- ---------------------------------------------------------------------
-- 6. Anexos: bucket privado sf-chat-media + políticas de objeto
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sf-chat-media', 'sf-chat-media', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/gif',
              'application/pdf','text/plain'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists sf_chat_media_read on storage.objects;
create policy sf_chat_media_read on storage.objects
  for select to authenticated
  using (bucket_id = 'sf-chat-media'
         and public.sf_chat_can_read(public.sf_chat_conv_from_path(name)));

drop policy if exists sf_chat_media_insert on storage.objects;
create policy sf_chat_media_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'sf-chat-media'
              and (storage.foldername(name))[1] = 'chat'
              and (storage.foldername(name))[3] = auth.uid()::text
              and public.sf_chat_can_write(public.sf_chat_conv_from_path(name)));

drop policy if exists sf_chat_media_delete on storage.objects;
create policy sf_chat_media_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'sf-chat-media'
         and ((storage.foldername(name))[3] = auth.uid()::text
              or public.is_sf_admin()));
-- Sem política de UPDATE: anexo enviado não é substituído.

-- ---------------------------------------------------------------------
-- 7. Realtime das mensagens
-- ---------------------------------------------------------------------
alter table public.messages replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

commit;

-- Conferência rápida (opcional, após executar):
-- select id, kind, title from public.conversations;
-- select count(*) from public.conversation_members
--   where conversation_id = '00000000-0000-0000-0000-000000000001';
-- select tablename from pg_publication_tables
--   where pubname = 'supabase_realtime' and tablename = 'messages';
-- select id, public, file_size_limit from storage.buckets where id = 'sf-chat-media';

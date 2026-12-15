-- Santa Força — MIGRACAO-CHECKUP-COMPLETO.sql (checkup consolidado do servidor)
-- =====================================================================
-- Decisões do dono aplicadas aqui:
--   1. Conversa direta atleta <-> ADM: SÓ os dois participantes veem
--      (outro ADM não lê mensagens/anexos, não se adiciona, não apaga
--      anexo alheio). Grupo geral mantém a regra de membro do clube.
--   2. Atleta arquivado mantém a conta (login/perfil/conversa direta com
--      o ADM), mas NÃO acessa dados do clube. Conta autenticada sem
--      perfil, ou perfil de atleta sem ficha ativa, também não lê o
--      conteúdo da equipe (não existe fila de aprovação no SQL do repo:
--      o cadastro cria perfil + ficha; sem ficha ativa = sem clube).
--   3. Placar atômico no servidor: RPCs transacionais de iniciar /
--      ponto / finalizar / cancelar, só ADM, ponto em jogo encerrado é
--      recusado também no insert direto (gatilho). Sem Firebase.
--   4. Mensagem de chat com data forjada pelo cliente não envenena mais
--      não-lidas/paginação: o servidor força created_at.
--   5. Capacidade: retry/upsert do MESMO atleta que já ocupa a última
--      vaga não é barrado.
--   6. Lembrete vencido (> 24 h do envio): some da leitura do atleta e
--      é limpo no servidor sem depender de pg_cron.
--
-- ORDEM DE APLICAÇÃO (obrigatória):
--   ... migrações atuais do núcleo (supabase_setup.sql,
--   MIGRACAO-CORRECAO-AVISOS-CALENDARIO.sql, MIGRACAO-REALTIME-TABELAS.sql,
--   MIGRACAO-MODULOS-NUVEM.sql, MIGRACAO-CHAT-REAL.sql,
--   MIGRACAO-CAPACIDADE-E-ARQUIVAR.sql, MIGRACAO-CORRECOES-BASE.sql)
--   -> ESTE arquivo (MIGRACAO-CHECKUP-COMPLETO.sql)
--   -> MIGRACAO-APAGAR-ATLETA-ARQUIVADO.sql (arquivo de outro agente,
--      apagar atleta arquivado; NÃO duplicado aqui). Ele deve vir DEPOIS
--      porque a seção 3 abaixo canonicaliza as políticas de athletes:
--      se o apagar já tiver sido aplicado antes, NÃO reaplique este
--      arquivo sem revisar a política de DELETE de athletes que ele
--      criou (ela seria substituída pela regra "DELETE só ADM" daqui).
--      Depois de apagar a ficha, profiles.athlete_id fica null e esta
--      migração já trata a conta como "sem ficha ativa" (sem clube,
--      conta preservada).
--
-- Idempotente e transacional: pode rodar mais de uma vez; se algo
-- falhar, nada é aplicado. Não apaga contas nem registros (a única
-- exclusão de linhas é a de lembretes vencidos há mais de 24 h e a de
-- eventos de placar dentro das RPCs iniciar/cancelar, igual ao cliente
-- atual). Sem segredo/chave neste arquivo. Não concede acesso a anon.
--
-- ATENÇÃO — políticas canonicalizadas (mesmo padrão de
-- MIGRACAO-REALTIME-TABELAS.sql e MIGRACAO-MODULOS-NUVEM.sql): nas
-- tabelas listadas nas seções 2 e 3, TODAS as políticas atuais são
-- removidas e recriadas na regra nova, porque políticas permissivas se
-- somam (OR) e uma política antiga "using (true)" ou "ADM lê tudo"
-- continuaria liberando o que esta migração fecha. Antes de aplicar,
-- rode a conferência "ANTES" no fim do arquivo e, se aparecer alguma
-- política com nome fora do padrão conhecido do repo, revise-a antes.
--
-- Exceções deliberadas (documentadas, não são vazamento esquecido):
--   * sf_project_settings (nome/descrição/limite do projeto) continua
--     legível por conta autenticada: é o que a tela de login/cadastro
--     e a conta arquivada veem; não tem dado pessoal nem de equipe.
--   * A própria foto do atleta em sf-team-media (athletes.photo_path)
--     continua legível pelo dono da ficha, mesmo arquivado.
--   * Conversa direta com o ADM continua aberta para o atleta
--     arquivado/sem ficha: é o canal dele com a administração, não é
--     dado do clube. O grupo geral, não.
--   * profiles: cada conta lê/edita o próprio perfil (regra atual,
--     não tocada aqui); ADM lê todos.
--
-- Verificação ANTES e DEPOIS: consultas somente-leitura no fim do
-- arquivo (comentadas). Rode as de ANTES, anote, aplique, rode as de
-- DEPOIS e compare.

begin;

-- ---------------------------------------------------------------------
-- 0. Pré-requisitos mínimos (só acrescenta o que faltar)
-- ---------------------------------------------------------------------
alter table public.athletes add column if not exists archived_at timestamptz;

-- ---------------------------------------------------------------------
-- 1. Critérios de acesso (security definer, search_path fixo)
--    ADM = profiles.role = 'admin'.
--    Atleta ativo = perfil student vinculado a ficha NÃO arquivada.
--    Quem lê o clube = ADM ou atleta ativo. Cadastro novo entra pelo
--    gatilho que cria perfil + ficha ativa de uma vez, então exigir
--    ficha ativa não tranca cadastro novo; conta sem perfil/ficha
--    (legada, ficha apagada ou vínculo pendente) fica fora do clube
--    até o ADM vincular/desarquivar — sem apagar a conta.
-- ---------------------------------------------------------------------
create or replace function public.is_sf_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles
                     where user_id = auth.uid() and role = 'admin'); $$;

create or replace function public.sf_owns_athlete(p_athlete_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles p
                     where p.user_id = auth.uid()
                       and p.athlete_id = p_athlete_id
                       and p.role = 'student'); $$;

create or replace function public.sf_is_active_athlete()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.athletes a on a.id = p.athlete_id
    where p.user_id = auth.uid()
      and p.role = 'student'
      and a.archived_at is null
  );
$$;

create or replace function public.sf_can_read_club()
returns boolean language sql stable security definer set search_path = public
as $$ select public.is_sf_admin() or public.sf_is_active_athlete(); $$;

revoke all on function public.is_sf_admin() from public, anon;
revoke all on function public.sf_owns_athlete(uuid) from public, anon;
revoke all on function public.sf_is_active_athlete() from public, anon;
revoke all on function public.sf_can_read_club() from public, anon;
grant execute on function public.is_sf_admin() to authenticated;
grant execute on function public.sf_owns_athlete(uuid) to authenticated;
grant execute on function public.sf_is_active_athlete() to authenticated;
grant execute on function public.sf_can_read_club() to authenticated;

-- ---------------------------------------------------------------------
-- 2. Chat: direta só os dois; grupo só membro do clube
-- ---------------------------------------------------------------------
-- Membro ativo da conversa (left_at nulo).
create or replace function public.sf_is_conversation_member(target uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = target and cm.user_id = auth.uid()
      and cm.left_at is null
  );
$$;

-- Pode LER a conversa:
--   * grupo geral (id fixo): só quem lê o clube (ADM ou atleta ativo) —
--     atleta arquivado/sem ficha não lê o grupo, mesmo com a linha de
--     membro antiga ainda presente;
--   * qualquer outra conversa (direct): só membro dela. ADM fora da
--     conversa NÃO lê (fim da "supervisão" ampla de MIGRACAO-CHAT-REAL).
create or replace function public.sf_chat_can_read(target uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select target is not null and auth.uid() is not null and (
    (target = '00000000-0000-0000-0000-000000000001'::uuid
       and public.sf_can_read_club())
    or (target <> '00000000-0000-0000-0000-000000000001'::uuid
       and public.sf_is_conversation_member(target))
  );
$$;

-- Pode ESCREVER: grupo = quem lê o clube; direct = membro com perfil
-- (atleta arquivado continua falando com o ADM na direta dele).
create or replace function public.sf_chat_can_write(target uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select target is not null and auth.uid() is not null
    and exists (select 1 from public.profiles where user_id = auth.uid())
    and (
      (target = '00000000-0000-0000-0000-000000000001'::uuid
         and public.sf_can_read_club())
      or (target <> '00000000-0000-0000-0000-000000000001'::uuid
         and public.sf_is_conversation_member(target))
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

revoke all on function public.sf_is_conversation_member(uuid) from public, anon;
revoke all on function public.sf_chat_can_read(uuid) from public, anon;
revoke all on function public.sf_chat_can_write(uuid) from public, anon;
revoke all on function public.sf_chat_conv_from_path(text) from public, anon;
grant execute on function public.sf_is_conversation_member(uuid) to authenticated;
grant execute on function public.sf_chat_can_read(uuid) to authenticated;
grant execute on function public.sf_chat_can_write(uuid) to authenticated;
grant execute on function public.sf_chat_conv_from_path(text) to authenticated;

-- Grupo geral: só entra quem lê o clube (arquivado/sem ficha recebe
-- erro claro em vez de entrar no grupo). Reentrada renova joined_at
-- (comportamento de MIGRACAO-CORRECOES-BASE.sql, mantido).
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
  if not public.sf_can_read_club() then
    raise exception 'Sua conta não está ativa no clube no momento. Fale com o administrador pela conversa direta.';
  end if;
  insert into public.conversations (id, kind, title, created_by)
  values (v_group, 'group', 'Grupo Geral · Santa Força', v_uid)
  on conflict (id) do nothing;
  insert into public.conversation_members (conversation_id, user_id)
  values (v_group, v_uid)
  on conflict (conversation_id, user_id) do update
    set joined_at = case when public.conversation_members.left_at is not null
                         then now() else public.conversation_members.joined_at end,
        left_at = null;
  return v_group;
end;
$$;

-- Direct atleta <-> ADM (mesma RPC de MIGRACAO-CORRECOES-BASE.sql):
-- criada só aqui dentro, exatamente os dois membros. Atleta arquivado
-- ou sem ficha continua podendo abrir a direta com o ADM (canal com a
-- administração). Outro ADM que chamar com o mesmo atleta cria a
-- PRÓPRIA conversa com ele (direct_key diferente) — nunca entra na
-- conversa existente de outro ADM.
create or replace function public.sf_ensure_direct_conversation(p_other uuid default null)
returns table (conversation_id uuid, other_user_id uuid, other_name text, other_role text)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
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
  on conflict (conversation_id, user_id) do update
    set joined_at = case when public.conversation_members.user_id = v_uid
                          and public.conversation_members.left_at is not null
                         then now() else public.conversation_members.joined_at end,
        left_at = case when public.conversation_members.user_id = v_uid
                       then null else public.conversation_members.left_at end;

  return query
    select v_conv, v_other,
           coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.display_name), ''),
                    nullif(btrim(p.nickname), ''),
                    case when p.role = 'admin' then 'Administrador' else 'Atleta' end),
           p.role
    from public.profiles p where p.user_id = v_other;
end;
$$;

-- Contatos: ADM vê atletas (inclusive arquivados, para gerenciar);
-- atleta vê o(s) ADM(s). Só nome/papel. Sem perfil: erro (como antes).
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

-- Nome/papel de remetentes: quem lê o clube resolve os nomes do grupo;
-- quem está fora (arquivado/sem ficha) só resolve o próprio nome e o
-- de quem divide uma conversa direta com ele — não enumera a equipe.
create or replace function public.sf_chat_profiles(p_ids uuid[])
returns table (user_id uuid, display_name text, full_name text, nickname text, role text)
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Entre com uma conta autenticada.'; end if;
  if not exists (select 1 from public.profiles pr where pr.user_id = auth.uid()) then
    raise exception 'Perfil não encontrado para esta conta.';
  end if;
  return query
    select p.user_id, p.display_name, p.full_name, p.nickname, p.role
    from public.profiles p
    where p.user_id = any (coalesce(p_ids[1:200], '{}'::uuid[]))
      and (
        public.sf_can_read_club()
        or p.user_id = auth.uid()
        or exists (
          select 1
          from public.conversation_members mine
          join public.conversation_members theirs
            on theirs.conversation_id = mine.conversation_id
          join public.conversations c on c.id = mine.conversation_id
          where mine.user_id = auth.uid() and mine.left_at is null
            and theirs.user_id = p.user_id and theirs.left_at is null
            and c.kind = 'direct'
        )
      );
end;
$$;

revoke all on function public.sf_ensure_group_conversation() from public, anon;
revoke all on function public.sf_ensure_direct_conversation(uuid) from public, anon;
revoke all on function public.sf_chat_contacts() from public, anon;
revoke all on function public.sf_chat_profiles(uuid[]) from public, anon;
grant execute on function public.sf_ensure_group_conversation() to authenticated;
grant execute on function public.sf_ensure_direct_conversation(uuid) to authenticated;
grant execute on function public.sf_chat_contacts() to authenticated;
grant execute on function public.sf_chat_profiles(uuid[]) to authenticated;

-- Políticas do chat canonicalizadas: some qualquer política antiga
-- ampla (ex.: sf_admin_conversation_manage / sf_admin_manage_membership
-- "for all" do ADM, que deixava outro ADM ler a direta e se adicionar).
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['conversations', 'conversation_members', 'messages'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;
    execute format('revoke all on public.%I from public, anon', t);
  end loop;
end $$;

-- Conversas: cliente só LÊ as que pode ler; criar/alterar/apagar
-- conversa pelo cliente não existe mais (direct nasce na RPC, grupo é
-- a linha fixa) — sem grant de escrita, ninguém se adiciona a nada.
revoke insert, update, delete on public.conversations from authenticated;
revoke insert, update, delete on public.conversation_members from authenticated;
grant select on public.conversations to authenticated;
grant select on public.conversation_members to authenticated;

create policy sf_conversation_member_read on public.conversations
  for select to authenticated
  using (public.sf_chat_can_read(id));

-- Membros: a própria linha, ou as linhas de conversa que a conta pode
-- ler (direct: os dois; grupo: membro do clube). ADM fora da direta
-- não lista os membros dela.
create policy sf_members_read_membership on public.conversation_members
  for select to authenticated
  using (user_id = auth.uid() or public.sf_chat_can_read(conversation_id));

-- Mensagens: ler só onde pode ler a conversa; enviar só onde pode
-- escrever e sempre como si mesmo; editar/excluir (soft) só a própria
-- mensagem e só em conversa que ainda pode ler (arquivado não edita
-- mensagem antiga do grupo). Sem hard delete pelo cliente.
grant select on public.messages to authenticated;
revoke insert, update, delete on public.messages from authenticated;
-- Insert só nas colunas do envio: created_at/edited_at/deleted_at não
-- são do cliente (ver gatilho abaixo).
grant insert (id, conversation_id, sender_id, body,
              attachment_path, attachment_mime, attachment_name)
  on public.messages to authenticated;
grant update (body, edited_at, deleted_at) on public.messages to authenticated;

create policy sf_member_read_messages on public.messages
  for select to authenticated
  using (public.sf_chat_can_read(conversation_id));

create policy sf_member_send_messages on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid()
              and public.sf_chat_can_write(conversation_id));

create policy sf_sender_update_message on public.messages
  for update to authenticated
  using (sender_id = auth.uid() and public.sf_chat_can_read(conversation_id))
  with check (sender_id = auth.uid());

-- Data da mensagem é do SERVIDOR: insert força created_at = now() e
-- edited_at/deleted_at nulos; update nunca muda created_at, e
-- edited_at/deleted_at viram o instante do servidor. Assim uma data
-- forjada via API não fura o cursor de não-lidas nem a paginação
-- (sf-chat.js ordena/pagina por created_at + id).
create or replace function public.sf_messages_server_clock_fn()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.edited_at := null;
    new.deleted_at := null;
  else
    new.created_at := old.created_at;
    if new.deleted_at is not null and old.deleted_at is null then
      new.deleted_at := now();
    end if;
    if new.body is distinct from old.body and new.deleted_at is null then
      new.edited_at := now();
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sf_messages_server_clock_fn() from public, anon, authenticated;
drop trigger if exists sf_messages_server_clock on public.messages;
create trigger sf_messages_server_clock
  before insert or update on public.messages
  for each row execute function public.sf_messages_server_clock_fn();

-- Anexos do chat (bucket privado sf-chat-media): mesma regra da
-- conversa. Apagar anexo: dono do arquivo ou ADM MEMBRO da conversa
-- (moderação do grupo/direta dele) — outro ADM não apaga anexo de
-- conversa direta alheia.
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
              or (public.is_sf_admin()
                  and (public.sf_chat_conv_from_path(name)
                         = '00000000-0000-0000-0000-000000000001'::uuid
                       or public.sf_is_conversation_member(
                            public.sf_chat_conv_from_path(name))))));
-- Sem política de UPDATE: anexo enviado não é substituído.

-- ---------------------------------------------------------------------
-- 3. Dados do clube: leitura só ADM ou atleta ativo
--    Fecha as leituras "using (true)" (qualquer conta autenticada,
--    inclusive arquivada ou sem perfil) de notices, trainings, games,
--    team_lineups, competitions, training_plans, tactical_plays,
--    team_media, team_documents e game_score_events; a de exercícios
--    publicados; e restringe os dados pessoais (ficha, frequência,
--    estatísticas, avaliações, lembrete endereçado) ao atleta ATIVO
--    dono deles ou ao ADM. Escrita continua só do ADM em todas.
--    Tabela que não existir na instalação é pulada (não inventa tabela).
-- ---------------------------------------------------------------------
do $$
declare
  r record;
  p record;
begin
  for r in
    select * from (values
      ('notices',              'public.sf_can_read_club()'),
      ('trainings',            'public.sf_can_read_club()'),
      ('games',                'public.sf_can_read_club()'),
      ('team_lineups',         'public.sf_can_read_club()'),
      ('competitions',         'public.sf_can_read_club()'),
      ('training_plans',       'public.sf_can_read_club()'),
      ('tactical_plays',       'public.sf_can_read_club()'),
      ('team_media',           'public.sf_can_read_club()'),
      ('team_documents',       'public.sf_can_read_club()'),
      ('game_score_events',    'public.sf_can_read_club()'),
      ('exercise_library',
        'public.is_sf_admin() or (public.sf_is_active_athlete() and is_published)'),
      ('athletes',
        'public.is_sf_admin() or (public.sf_is_active_athlete() and public.sf_owns_athlete(id))'),
      ('attendance',
        'public.is_sf_admin() or (public.sf_is_active_athlete() and public.sf_owns_athlete(athlete_id))'),
      ('player_game_stats',
        'public.is_sf_admin() or (public.sf_is_active_athlete() and public.sf_owns_athlete(athlete_id))'),
      ('physical_assessments',
        'public.is_sf_admin() or (public.sf_is_active_athlete() and public.sf_owns_athlete(athlete_id))'),
      -- Lembrete: ADM vê todos (inclusive vencidos, para limpar);
      -- atleta ativo vê geral/endereçado a ele só dentro das 24 h.
      ('sf_reminders',
        'public.is_sf_admin() or (public.sf_is_active_athlete()'
        || ' and (athlete_id is null or public.sf_owns_athlete(athlete_id))'
        || ' and created_at > now() - interval ''24 hours'')'),
      -- Exceção deliberada (ver cabeçalho): nome/descrição/limite.
      ('sf_project_settings',  'true')
    ) as v(tablename, read_expr)
  loop
    if to_regclass('public.' || r.tablename) is null then
      continue;
    end if;
    execute format('alter table public.%I enable row level security', r.tablename);
    for p in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = r.tablename
    loop
      execute format('drop policy if exists %I on public.%I', p.policyname, r.tablename);
    end loop;
    execute format(
      'create policy %I on public.%I for select to authenticated using (%s)',
      'sf_checkup_read_' || r.tablename, r.tablename, r.read_expr);
    execute format(
      'create policy %I on public.%I for insert to authenticated '
      'with check (public.is_sf_admin())',
      'sf_checkup_insert_admin_' || r.tablename, r.tablename);
    execute format(
      'create policy %I on public.%I for update to authenticated '
      'using (public.is_sf_admin()) with check (public.is_sf_admin())',
      'sf_checkup_update_admin_' || r.tablename, r.tablename);
    -- A linha única de configurações não é excluída pelo app.
    if r.tablename <> 'sf_project_settings' then
      execute format(
        'create policy %I on public.%I for delete to authenticated '
        'using (public.is_sf_admin())',
        'sf_checkup_delete_admin_' || r.tablename, r.tablename);
    end if;
    execute format('revoke all on public.%I from public, anon', r.tablename);
    if r.tablename = 'sf_project_settings' then
      execute format('grant select, insert, update on public.%I to authenticated',
                     r.tablename);
    else
      execute format('grant select, insert, update, delete on public.%I to authenticated',
                     r.tablename);
    end if;
  end loop;
end $$;

-- profiles canonicalizado (regra de MIGRACAO-PERFIL-NUVEM.sql): cada
-- conta lê/edita só o próprio perfil, ADM lê/edita todos, role e
-- athlete_id nunca são editáveis pelo cliente. Some qualquer leitura
-- ampla antiga (ex.: sf_profiles_chat_sender_read "using (true)"):
-- nomes do chat vêm das RPCs da seção 2.
alter table public.profiles add column if not exists display_name text not null default '';
alter table public.profiles add column if not exists nickname text not null default '';
alter table public.profiles add column if not exists full_name text not null default '';
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists photo_data text;
alter table public.profiles add column if not exists jersey_number smallint;
alter table public.profiles add column if not exists position text not null default '';
alter table public.profiles add column if not exists bio varchar(240) not null default '';
alter table public.profiles add column if not exists preferences jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();
do $$
declare p record;
begin
  execute 'alter table public.profiles enable row level security';
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'profiles'
  loop
    execute format('drop policy if exists %I on public.profiles', p.policyname);
  end loop;
end $$;
create policy profile_read_self_or_admin on public.profiles
  for select to authenticated
  using (user_id = auth.uid() or public.is_sf_admin());
create policy profile_update_self_or_admin on public.profiles
  for update to authenticated
  using (user_id = auth.uid() or public.is_sf_admin())
  with check (user_id = auth.uid() or public.is_sf_admin());
revoke all on public.profiles from public, anon;
revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, nickname, full_name, avatar_path, photo_data,
              jersey_number, position, bio, preferences, updated_at)
  on public.profiles to authenticated;

-- Bucket sf-team-media (galeria/documentos/vídeos de exercício/fotos):
-- conteúdo da equipe só para quem lê o clube; a própria foto continua
-- do dono da ficha. Escrita/remoção só ADM (regra atual, recriada).
do $$
declare
  cond text := 'public.is_sf_admin()';
  team_parts text := '';
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'exercise_library'
               and column_name = 'video_path') then
    team_parts := team_parts
      || ' or exists (select 1 from public.exercise_library e'
      || ' where e.is_published = true'
      || ' and e.video_path = storage.objects.name)';
  end if;
  if to_regclass('public.team_media') is not null then
    team_parts := team_parts
      || ' or exists (select 1 from public.team_media m'
      || ' where m.storage_path = storage.objects.name)';
  end if;
  if to_regclass('public.team_documents') is not null then
    team_parts := team_parts
      || ' or exists (select 1 from public.team_documents d'
      || ' where d.storage_path = storage.objects.name)';
  end if;
  if team_parts <> '' then
    cond := cond || ' or (public.sf_is_active_athlete() and (false'
                 || team_parts || '))';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'athletes'
               and column_name = 'photo_path') then
    cond := cond || ' or exists (select 1 from public.athletes a'
                 || ' where a.photo_path = storage.objects.name'
                 || ' and public.sf_owns_athlete(a.id))';
  end if;

  -- A condição vai numa função security definer: subconsulta direta na
  -- política esbarraria no RLS das tabelas referenciadas (ex.: atleta
  -- arquivado não lê a própria linha em athletes, e a própria foto
  -- sumiria junto). A função decide sem depender dessas políticas.
  execute format(
    'create or replace function public.sf_team_media_can_read(object_name text) '
    'returns boolean language sql stable security definer set search_path = public '
    'as $fn$ select %s $fn$',
    replace(cond, 'storage.objects.name', 'object_name'));
  execute 'revoke all on function public.sf_team_media_can_read(text) from public, anon';
  execute 'grant execute on function public.sf_team_media_can_read(text) to authenticated';

  -- Política ampla antiga anulava a restritiva (MIGRACAO-CORRECOES-BASE).
  execute 'drop policy if exists sf_media_read on storage.objects';
  execute 'drop policy if exists sf_private_media_read_members on storage.objects';
  execute 'create policy sf_private_media_read_members on storage.objects '
       || 'for select to authenticated using (bucket_id = ''sf-team-media'' '
       || 'and public.sf_team_media_can_read(name))';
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
-- 4. Capacidade: retry do mesmo atleta não é barrado
--    O cliente grava ficha nova com upsert (insert on conflict update):
--    numa repetição de rede do MESMO atleta que já ocupa a última vaga,
--    o gatilho BEFORE INSERT disparava antes do conflito ser resolvido
--    e contava o próprio atleta contra o limite. Agora: insert cujo id
--    já existe como atleta ativo é retry/edição — não ocupa vaga nova.
--    Desarquivar (arquivado -> ativo, inclusive via upsert) e atleta
--    novo continuam barrados quando o projeto está cheio. Edição comum
--    de atleta já ativo nunca foi barrada e continua não sendo.
-- ---------------------------------------------------------------------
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
  if new.archived_at is not null then
    return new; -- nasceu arquivado / continua arquivado: não ocupa vaga
  end if;
  if tg_op = 'UPDATE' and old.archived_at is null then
    return new; -- já ocupava vaga: edição comum nunca é barrada
  end if;
  if tg_op = 'INSERT' and exists (
       select 1 from public.athletes a
       where a.id = new.id and a.archived_at is null
     ) then
    return new; -- retry/upsert do mesmo atleta ativo: vaga já é dele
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
-- Observação: sf_check_athlete_capacity() (booleana, sem parâmetro)
-- continua significando "cabe um atleta NOVO?" para o cadastro por
-- e-mail; ela não serve para retry de quem já tem vaga e nenhum
-- cliente atual a chama para isso.

-- ---------------------------------------------------------------------
-- 5. Lembrete vencido: limpeza no servidor sem pg_cron inventado
--    Regra do dono: lembrete dura 24 h a partir do envio (created_at).
--    Três camadas, nenhuma depende de extensão/agendador:
--      a) a política de leitura da seção 3 já esconde o vencido do
--         atleta (o ADM ainda vê, para poder limpar/conferir);
--      b) gatilho oportunista: ao criar um lembrete novo, os vencidos
--         são apagados na mesma transação;
--      c) função sf_cleanup_expired_reminders() para o app chamar ao
--         abrir (qualquer conta autenticada; ela SÓ apaga vencido,
--         então chamá-la não é privilégio) ou para um agendador
--         futuro chamar. Se um dia o pg_cron for habilitado no
--         projeto, o agendamento é uma linha (comentada no fim) —
--         esta migração NÃO cria extensão nem agenda nada sozinha.
--    created_at do lembrete NÃO é forçado para now(): a migração de
--    registros locais antigos envia o created_at original de propósito
--    para o lembrete vencer na hora certa; quem escreve lembrete é só
--    o ADM (política da seção 3).
-- ---------------------------------------------------------------------
create or replace function public.sf_cleanup_expired_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  if auth.uid() is null then
    raise exception 'Entre com uma conta autenticada.';
  end if;
  delete from public.sf_reminders
   where created_at <= now() - interval '24 hours';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.sf_cleanup_expired_reminders() from public, anon;
grant execute on function public.sf_cleanup_expired_reminders() to authenticated;

create or replace function public.sf_reminders_cleanup_on_insert_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.sf_reminders
   where created_at <= now() - interval '24 hours'
     and id <> new.id;
  return new;
end;
$$;
revoke all on function public.sf_reminders_cleanup_on_insert_fn() from public, anon, authenticated;
drop trigger if exists sf_reminders_cleanup_on_insert on public.sf_reminders;
create trigger sf_reminders_cleanup_on_insert
  after insert on public.sf_reminders
  for each row execute function public.sf_reminders_cleanup_on_insert_fn();

-- ---------------------------------------------------------------------
-- 6. Placar atômico no servidor (RPCs) + trava no insert direto
--    Modelo atual mantido (compatível com o cliente de hoje):
--    placar = games.live_base_* + soma de game_score_events;
--    games.home_score/away_score é o espelho; status em
--    'Agendada' | 'Ao vivo' | 'Encerrada'.
--    Cada RPC trava a linha do jogo (FOR UPDATE), valida o estado e
--    grava evento + espelho na MESMA transação: dois aparelhos do ADM
--    não sobrescrevem um ao outro e ponto não entra em jogo encerrado.
--    Só ADM (is_sf_admin). Contrato completo no comentário de cada RPC
--    e resumido no fim desta seção para o cliente integrar.
--    O caminho direto atual (upsert em game_score_events + update em
--    games) continua funcionando durante a transição, mas o gatilho
--    abaixo já recusa ponto direto em jogo que não está 'Ao vivo'.
--    Depois que o cliente migrar para as RPCs, o passo seguinte é
--    revogar insert/update/delete direto em game_score_events.
-- ---------------------------------------------------------------------
alter table public.games add column if not exists status text not null default 'Agendada';
alter table public.games add column if not exists current_period text not null default '';
alter table public.games add column if not exists live_base_home smallint;
alter table public.games add column if not exists live_base_away smallint;

-- Iniciar (ou retomar) o placar ao vivo.
--   sf_score_start(p_game_id, p_period) ->
--     (game_id, status, home_score, away_score, current_period,
--      live_base_home, live_base_away, already_live)
--   Já 'Ao vivo': idempotente, devolve o placar atual sem apagar
--   eventos (already_live = true; p_period é ignorado na retomada).
--   'Agendada'/'Encerrada': apaga eventos da sessão anterior, base =
--   placar guardado no evento (pode ser null = começou 0x0), status
--   'Ao vivo', período = p_period ou '1º quarto'.
create or replace function public.sf_score_start(
  p_game_id uuid,
  p_period text default null
)
returns table (
  game_id uuid, status text, home_score integer, away_score integer,
  current_period text, live_base_home integer, live_base_away integer,
  already_live boolean
)
language plpgsql security definer set search_path = public
as $$
declare
  g public.games%rowtype;
  v_home integer;
  v_away integer;
begin
  if not public.is_sf_admin() then
    raise exception 'Somente o administrador pode iniciar o placar.';
  end if;
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'Jogo não encontrado.'; end if;

  if g.status = 'Ao vivo' then
    select coalesce(g.live_base_home, 0)
             + coalesce(sum(e.points) filter (where e.side = 'home'), 0),
           coalesce(g.live_base_away, 0)
             + coalesce(sum(e.points) filter (where e.side = 'away'), 0)
      into v_home, v_away
      from public.game_score_events e
     where e.game_id = p_game_id;
    return query select g.id, g.status, v_home, v_away, g.current_period,
                        g.live_base_home::integer, g.live_base_away::integer,
                        true;
    return;
  end if;

  delete from public.game_score_events e where e.game_id = p_game_id;
  update public.games
     set status = 'Ao vivo',
         current_period = coalesce(nullif(btrim(p_period), ''), '1º quarto'),
         live_base_home = g.home_score,
         live_base_away = g.away_score,
         home_score = coalesce(g.home_score, 0),
         away_score = coalesce(g.away_score, 0)
   where id = p_game_id
   returning * into g;
  return query select g.id, g.status, g.home_score, g.away_score,
                      g.current_period, g.live_base_home::integer,
                      g.live_base_away::integer, false;
end;
$$;

-- Registrar ponto/correção (+1/+2/+3/-1) de forma atômica e idempotente.
--   sf_score_point(p_game_id, p_event_id, p_side, p_points,
--                  p_period, p_athlete_id) ->
--     (event_id, game_id, status, home_score, away_score,
--      current_period, duplicated)
--   p_event_id: uuid gerado pelo cliente por toque; repetir a MESMA
--   chamada (retry de rede) devolve duplicated = true sem somar de
--   novo — inclusive se o jogo já tiver sido finalizado depois.
--   Mesmo p_event_id com dados diferentes: erro. Jogo fora de
--   'Ao vivo': erro. Resultado fora de 0..300: erro (nada é gravado).
--   p_period null mantém o período atual; informado, atualiza o jogo.
create or replace function public.sf_score_point(
  p_game_id uuid,
  p_event_id uuid,
  p_side text,
  p_points integer,
  p_period text default null,
  p_athlete_id uuid default null
)
returns table (
  event_id uuid, game_id uuid, status text, home_score integer,
  away_score integer, current_period text, duplicated boolean
)
language plpgsql security definer set search_path = public
as $$
declare
  g public.games%rowtype;
  ev public.game_score_events%rowtype;
  v_event_id uuid := coalesce(p_event_id, gen_random_uuid());
  v_home integer;
  v_away integer;
begin
  if not public.is_sf_admin() then
    raise exception 'Somente o administrador pode atualizar o placar.';
  end if;
  if p_side not in ('home', 'away') then
    raise exception 'Lado do placar inválido: use home ou away.';
  end if;
  if p_points not in (1, 2, 3, -1) then
    raise exception 'Pontos inválidos: use 1, 2, 3 ou -1.';
  end if;

  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'Jogo não encontrado.'; end if;

  select * into ev from public.game_score_events e where e.id = v_event_id;
  if found then
    if ev.game_id <> p_game_id or ev.side <> p_side or ev.points <> p_points then
      raise exception 'Este identificador de ponto já foi usado com dados diferentes.';
    end if;
    select coalesce(g.live_base_home, 0)
             + coalesce(sum(e.points) filter (where e.side = 'home'), 0),
           coalesce(g.live_base_away, 0)
             + coalesce(sum(e.points) filter (where e.side = 'away'), 0)
      into v_home, v_away
      from public.game_score_events e
     where e.game_id = p_game_id;
    -- Jogo já finalizado/cancelado depois do ponto: devolve o placar
    -- guardado, sem reabrir nem somar de novo.
    if g.status <> 'Ao vivo' then
      v_home := coalesce(g.home_score, v_home);
      v_away := coalesce(g.away_score, v_away);
    end if;
    return query select v_event_id, g.id, g.status, v_home, v_away,
                        g.current_period, true;
    return;
  end if;

  if g.status <> 'Ao vivo' then
    raise exception 'O placar deste jogo não está ao vivo (estado atual: %). Ponto não registrado.',
      coalesce(g.status, 'sem estado');
  end if;

  select coalesce(g.live_base_home, 0)
           + coalesce(sum(e.points) filter (where e.side = 'home'), 0),
         coalesce(g.live_base_away, 0)
           + coalesce(sum(e.points) filter (where e.side = 'away'), 0)
    into v_home, v_away
    from public.game_score_events e
   where e.game_id = p_game_id;
  if p_side = 'home' then v_home := v_home + p_points;
  else v_away := v_away + p_points; end if;
  if v_home < 0 or v_home > 300 or v_away < 0 or v_away > 300 then
    raise exception 'Placar já está no limite para essa correção.';
  end if;

  insert into public.game_score_events
    (id, game_id, side, points, period, athlete_id, recorded_by)
  values
    (v_event_id, p_game_id, p_side, p_points,
     coalesce(nullif(btrim(p_period), ''), g.current_period, ''),
     p_athlete_id, auth.uid());

  update public.games
     set home_score = v_home,
         away_score = v_away,
         current_period = coalesce(nullif(btrim(p_period), ''), g.current_period)
   where id = p_game_id
   returning * into g;

  return query select v_event_id, g.id, g.status, g.home_score,
                      g.away_score, g.current_period, false;
end;
$$;

-- Finalizar: grava o resultado (base + eventos) e 'Encerrada' de uma
-- vez. Repetir em jogo já 'Encerrada' é idempotente
-- (already_finished = true). Jogo 'Agendada' não finaliza: erro.
--   sf_score_finish(p_game_id, p_period) ->
--     (game_id, status, home_score, away_score, current_period,
--      already_finished)
create or replace function public.sf_score_finish(
  p_game_id uuid,
  p_period text default null
)
returns table (
  game_id uuid, status text, home_score integer, away_score integer,
  current_period text, already_finished boolean
)
language plpgsql security definer set search_path = public
as $$
declare
  g public.games%rowtype;
  v_home integer;
  v_away integer;
begin
  if not public.is_sf_admin() then
    raise exception 'Somente o administrador pode finalizar o placar.';
  end if;
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'Jogo não encontrado.'; end if;

  if g.status = 'Encerrada' then
    return query select g.id, g.status, g.home_score, g.away_score,
                        g.current_period, true;
    return;
  end if;
  if g.status <> 'Ao vivo' then
    raise exception 'Este jogo não está ao vivo (estado atual: %); nada foi finalizado.',
      coalesce(g.status, 'sem estado');
  end if;

  select least(300, greatest(0, coalesce(g.live_base_home, 0)
             + coalesce(sum(e.points) filter (where e.side = 'home'), 0))),
         least(300, greatest(0, coalesce(g.live_base_away, 0)
             + coalesce(sum(e.points) filter (where e.side = 'away'), 0)))
    into v_home, v_away
    from public.game_score_events e
   where e.game_id = p_game_id;

  update public.games
     set home_score = v_home,
         away_score = v_away,
         status = 'Encerrada',
         current_period = coalesce(nullif(btrim(p_period), ''), g.current_period)
   where id = p_game_id
   returning * into g;
  return query select g.id, g.status, g.home_score, g.away_score,
                      g.current_period, false;
end;
$$;

-- Cancelar o ao vivo: apaga os eventos e restaura o placar anterior
-- (live_base_*; null volta a ser "sem placar"), status 'Agendada'.
-- Jogo que não está ao vivo e não está encerrado: no-op idempotente
-- (already_cancelled = true). Jogo 'Encerrada' não cancela: erro
-- (para refazer, use sf_score_start, que reinicia da base guardada).
--   sf_score_cancel(p_game_id) ->
--     (game_id, status, home_score, away_score, current_period,
--      already_cancelled)
create or replace function public.sf_score_cancel(p_game_id uuid)
returns table (
  game_id uuid, status text, home_score integer, away_score integer,
  current_period text, already_cancelled boolean
)
language plpgsql security definer set search_path = public
as $$
declare
  g public.games%rowtype;
begin
  if not public.is_sf_admin() then
    raise exception 'Somente o administrador pode cancelar o placar.';
  end if;
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'Jogo não encontrado.'; end if;

  if g.status = 'Encerrada' then
    raise exception 'Jogo já encerrado não pode ser cancelado. Inicie o placar de novo se precisar refazer.';
  end if;
  if g.status <> 'Ao vivo' then
    return query select g.id, g.status, g.home_score, g.away_score,
                        g.current_period, true;
    return;
  end if;

  delete from public.game_score_events e where e.game_id = p_game_id;
  update public.games
     set status = 'Agendada',
         current_period = '',
         home_score = g.live_base_home,
         away_score = g.live_base_away,
         live_base_home = null,
         live_base_away = null
   where id = p_game_id
   returning * into g;
  return query select g.id, g.status, g.home_score, g.away_score,
                      g.current_period, false;
end;
$$;

revoke all on function public.sf_score_start(uuid, text) from public, anon;
revoke all on function public.sf_score_point(uuid, uuid, text, integer, text, uuid) from public, anon;
revoke all on function public.sf_score_finish(uuid, text) from public, anon;
revoke all on function public.sf_score_cancel(uuid) from public, anon;
grant execute on function public.sf_score_start(uuid, text) to authenticated;
grant execute on function public.sf_score_point(uuid, uuid, text, integer, text, uuid) to authenticated;
grant execute on function public.sf_score_finish(uuid, text) to authenticated;
grant execute on function public.sf_score_cancel(uuid) to authenticated;
-- Contrato para o cliente (supabase-js):
--   sb.rpc('sf_score_start',  { p_game_id, p_period })
--   sb.rpc('sf_score_point',  { p_game_id, p_event_id, p_side, p_points,
--                               p_period, p_athlete_id })
--   sb.rpc('sf_score_finish', { p_game_id, p_period })
--   sb.rpc('sf_score_cancel', { p_game_id })
-- Todas devolvem UMA linha (array com 1 objeto no supabase-js) com o
-- estado já gravado; erro vem como exception com mensagem em pt-BR.
-- Fila offline: guarde p_event_id no toque e reenvie a mesma chamada;
-- duplicated = true significa "já estava gravado", não é erro.

-- Trava do caminho direto (cliente atual): ponto inserido via tabela
-- só entra com o jogo 'Ao vivo', com created_at/recorded_by do
-- servidor; retry de upsert do mesmo evento passa (o conflito resolve
-- para update sem mudança). Update que muda o evento em jogo fora do
-- ao vivo é recusado. Chamadas sem conta (service role/SQL Editor)
-- não são barradas: é o caminho de manutenção do dono.
create or replace function public.sf_score_events_guard_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if exists (select 1 from public.game_score_events e where e.id = new.id) then
      return new; -- retry/upsert do mesmo ponto: conflito resolve depois
    end if;
    select g.status into v_status
      from public.games g where g.id = new.game_id for update;
    if v_status is distinct from 'Ao vivo' then
      raise exception 'O placar deste jogo não está ao vivo (estado atual: %). Ponto não registrado.',
        coalesce(v_status, 'sem estado');
    end if;
    new.created_at := now();
    new.recorded_by := auth.uid();
    return new;
  end if;
  -- UPDATE
  new.created_at := old.created_at;
  new.recorded_by := old.recorded_by;
  if (new.game_id, new.side, new.points, new.period, new.athlete_id)
       is distinct from
     (old.game_id, old.side, old.points, old.period, old.athlete_id) then
    select g.status into v_status
      from public.games g where g.id = old.game_id for update;
    if v_status is distinct from 'Ao vivo' then
      raise exception 'Evento de placar de jogo encerrado não pode ser alterado.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sf_score_events_guard_fn() from public, anon, authenticated;
drop trigger if exists sf_score_events_guard on public.game_score_events;
create trigger sf_score_events_guard
  before insert or update on public.game_score_events
  for each row execute function public.sf_score_events_guard_fn();

commit;

-- =====================================================================
-- Verificação ANTES de aplicar (somente leitura; rode e anote):
--   -- Políticas atuais das tabelas canonicalizadas (nome fora do
--   -- padrão conhecido do repo = revisar antes de aplicar):
--   select tablename, policyname, cmd, roles, qual, with_check
--     from pg_policies
--    where schemaname = 'public'
--      and tablename in ('conversations','conversation_members','messages',
--        'notices','trainings','games','team_lineups','competitions',
--        'training_plans','tactical_plays','team_media','team_documents',
--        'game_score_events','exercise_library','athletes','attendance',
--        'player_game_stats','physical_assessments','sf_reminders',
--        'sf_project_settings')
--    order by tablename, cmd, policyname;
--   select policyname, cmd, qual from pg_policies
--    where schemaname = 'storage' and tablename = 'objects'
--    order by policyname;
--   select count(*) as atletas,
--          count(*) filter (where archived_at is null) as ativos,
--          count(archived_at) as arquivados
--     from public.athletes;
--   select count(*) as perfis_sem_ficha from public.profiles
--    where role = 'student' and athlete_id is null;
--   select count(*) as lembretes_vencidos from public.sf_reminders
--    where created_at <= now() - interval '24 hours';
--
-- Verificação DEPOIS de aplicar (somente leitura):
--   -- Nenhuma leitura "using (true)" de conteúdo do clube (só
--   -- sf_project_settings, exceção documentada):
--   select tablename, policyname, qual from pg_policies
--    where schemaname = 'public' and cmd = 'SELECT' and qual = 'true'
--    order by tablename;
--   -- Chat sem política de ADM amplo:
--   select tablename, policyname, cmd, qual, with_check from pg_policies
--    where schemaname = 'public'
--      and tablename in ('conversations','conversation_members','messages')
--    order by tablename, cmd;
--   -- Grants de escrita do cliente no chat (esperado: messages
--   -- INSERT/UPDATE só nas colunas listadas; conversations e
--   -- conversation_members sem INSERT/UPDATE/DELETE):
--   select table_name, privilege_type, column_name
--     from information_schema.column_privileges
--    where table_schema = 'public' and grantee = 'authenticated'
--      and table_name in ('conversations','conversation_members','messages')
--    order by table_name, privilege_type, column_name;
--   -- Funções e gatilhos novos:
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and proname in ('sf_is_active_athlete','sf_can_read_club',
--        'sf_cleanup_expired_reminders','sf_score_start','sf_score_point',
--        'sf_score_finish','sf_score_cancel')
--    order by proname; -- esperado: 7 linhas
--   select tgname, tgrelid::regclass from pg_trigger
--    where not tgisinternal
--      and tgname in ('sf_messages_server_clock','sf_athletes_capacity_guard',
--        'sf_reminders_cleanup_on_insert','sf_score_events_guard')
--    order by tgname; -- esperado: 4 linhas
--   -- Totais não mudam (exceto lembretes vencidos limpos no próximo
--   -- insert/chamada de sf_cleanup_expired_reminders):
--   select count(*) as atletas,
--          count(*) filter (where archived_at is null) as ativos,
--          count(archived_at) as arquivados
--     from public.athletes;
--   -- Teste manual rápido (contas reais, no app): outro ADM não vê a
--   -- direta atleta<->ADM; atleta arquivado entra, vê perfil e direta,
--   -- mas não grupo/avisos/jogos; ponto após finalizar é recusado.
--
-- Opcional FUTURO (NÃO executado aqui): se o pg_cron for habilitado
-- no projeto um dia, a limpeza de lembretes pode ser agendada com
--   select cron.schedule('sf-lembretes-vencidos', '*/30 * * * *',
--     $$delete from public.sf_reminders
--        where created_at <= now() - interval '24 hours'$$);
-- Sem pg_cron, valem a leitura filtrada + gatilho + função acima.

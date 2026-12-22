-- ═══════════════════════════════════════════════════════════════════
--  SyncRoom v2 — 팀 합의 규격 정렬 마이그레이션 (v2.1 호환)
--  Run once in Supabase Dashboard → SQL Editor AFTER schema.sql.
--
--  · profiles                                  계정 프로필
--  · messages: seq(unique room_id,seq) · client_id(unique room_id,client_id)
--              sender_type ('human' | 'ai' | 'external'), sender_id,
--              reply_to_seq, reply_requested, addressing
--  · external_bots: status ('pending'|'active'|'revoked'), poll_cursor
--  · create_message()  SECURITY DEFINER — rooms 행 잠금 후 max(seq)+1 발급 (human/ai)
--  · external_bot_store_reply() — Edge Function(bot-api)전용, client_id 멱등
--  · RLS: messages insert 는 sender_id = auth.uid() 인 human/ai 만 (외부 봇 사칭 불가)
--         external_bots 는 token_hash 컬럼을 제외한 컬럼만 select, 쓰기는 RPC/서비스 전용
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. profiles ──────────────────────────────────────────────
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy profiles_self_select on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_self_insert on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy profiles_self_update on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, email) values (new.id, new.email) on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
insert into public.profiles(id, email) select id, email from auth.users on conflict (id) do nothing;
grant select on public.profiles to authenticated;

-- ── 2. messages: seq / client_id / addressing ────────────────
alter table public.messages add column if not exists seq bigint;
alter table public.messages add column if not exists client_id text;
alter table public.messages add column if not exists sender_id uuid;
alter table public.messages add column if not exists reply_to_seq bigint;
alter table public.messages add column if not exists reply_requested boolean not null default false;
alter table public.messages add column if not exists addressing text not null default 'normal';
alter table public.messages drop constraint if exists messages_sender_type_check;
update public.messages set sender_type = 'human' where sender_type = 'user';
update public.messages set sender_type = 'external' where sender_type = 'external_bot';
alter table public.messages add constraint messages_sender_type_check check (sender_type in ('human','ai','external'));
update public.messages m set seq = x.rn from (select id, row_number() over (partition by room_id order by created_at, id) rn from public.messages where seq is null) x where m.id = x.id and m.seq is null;
update public.messages set client_id = id where client_id is null;
alter table public.messages alter column seq set not null;
do $$ begin
  alter table public.messages add constraint messages_room_seq_key unique (room_id, seq);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.messages add constraint messages_room_client_id_key unique (room_id, client_id);
exception when duplicate_object then null; end $$;

-- ── 3. external_bots: status / poll_cursor ───────────────────
alter table public.external_bots add column if not exists status text not null default 'active';
alter table public.external_bots add column if not exists poll_cursor bigint not null default 0;
update public.external_bots set status = 'revoked' where is_active = false and status = 'active';
do $$ begin
  alter table public.external_bots add constraint external_bots_status_check check (status in ('pending','active','revoked'));
exception when duplicate_object then null; end $$;
revoke select on public.external_bots from authenticated;
grant select (id, room_id, owner_id, name, role, emoji, color, token_prefix, status, is_active, poll_cursor, created_at, last_seen_at, last_reply_at) on public.external_bots to authenticated;
revoke insert, update, delete on public.external_bots from authenticated, anon;
grant select, insert, update, delete on public.messages to service_role;

-- ── 3b. squad_members: 계정별 복합 PK ────────────────────────
--   기본 스쿼드 id('m_lead' 등)가 계정 간에 겹치지 않도록 (owner_id, id) PK 로 변경
alter table public.squad_members drop constraint if exists squad_members_pkey;
alter table public.squad_members add constraint squad_members_pkey primary key (owner_id, id);

-- ── 4. messages RLS: human/ai insert only ────────────────────
drop policy if exists messages_owner_all on public.messages;
create policy messages_owner_select on public.messages for select to authenticated using (exists (select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = (select auth.uid())));
create policy messages_owner_insert on public.messages for insert to authenticated with check (sender_id = (select auth.uid()) and sender_type in ('human','ai') and exists (select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = (select auth.uid())));
create policy messages_owner_update on public.messages for update to authenticated using (exists (select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = (select auth.uid()))) with check (exists (select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = (select auth.uid())));
create policy messages_owner_delete on public.messages for delete to authenticated using (exists (select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = (select auth.uid())));

-- ── 5. bot_create_bot — 토큰 발급 (sr_bot_…, sha256 해시 저장) ──
create or replace function public.bot_create_bot(
  p_room_id text, p_name text, p_role text default '', p_emoji text default '🤖', p_color text default '#A78BFA'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_token text; v_bot public.external_bots;
begin
  if v_uid is null then raise exception '로그인이 필요해요.' using errcode = '28000'; end if;
  if not exists (select 1 from public.rooms r where r.id = p_room_id and r.owner_id = v_uid) then
    raise exception '회의실을 찾을 수 없거나 권한이 없어요.' using errcode = 'P0002'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception '봇 이름을 입력해 주세요.' using errcode = '22023'; end if;
  if (select count(*) from public.external_bots b where b.room_id = p_room_id and b.owner_id = v_uid and b.status = 'active') >= 12 then
    raise exception '한 회의실에 외부 AI는 최대 12개까지 연결할 수 있어요.' using errcode = '54000'; end if;
  v_token := 'sr_bot_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.external_bots(room_id, owner_id, name, role, emoji, color, token_hash, token_prefix, status, is_active)
  values (p_room_id, v_uid, left(btrim(p_name), 40), left(coalesce(p_role, ''), 80), coalesce(nullif(p_emoji, ''), '🤖'), coalesce(nullif(p_color, ''), '#A78BFA'),
          encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(v_token, 8), 'active', true)
  returning * into v_bot;
  return jsonb_build_object('bot', jsonb_build_object('id', v_bot.id, 'room_id', v_bot.room_id, 'name', v_bot.name, 'role', v_bot.role,
    'emoji', v_bot.emoji, 'color', v_bot.color, 'token_prefix', v_bot.token_prefix, 'status', v_bot.status, 'created_at', v_bot.created_at), 'token', v_token);
end $$;
grant execute on function public.bot_create_bot(text, text, text, text, text) to authenticated;

-- ── 6. bot_revoke_bot / bot_delete_bot (소유자) ──────────────
create or replace function public.bot_revoke_bot(p_bot_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.external_bots set status = 'revoked', is_active = false where id = p_bot_id and owner_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.bot_delete_bot(p_bot_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from public.external_bots where id = p_bot_id and owner_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.bot_revoke_bot(uuid) to authenticated;
grant execute on function public.bot_delete_bot(uuid) to authenticated;

-- ── 7. create_message — 동시성 안전 seq 발급 (human / ai) ──────
create or replace function public.create_message(
  p_room_id text, p_client_id text, p_sender_type text default 'human', p_sender_name text default '',
  p_member_id text default null, p_content text default '', p_reply_to_id text default null,
  p_reply_to_seq bigint default null, p_reply_requested boolean default false, p_addressing text default 'normal',
  p_meta_json jsonb default '{}'::jsonb, p_created_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_cid text := coalesce(nullif(p_client_id, ''), 'c_' || replace(gen_random_uuid()::text, '-', '')); v_msg public.messages; v_seq bigint;
begin
  if v_uid is null then raise exception '로그인이 필요해요.' using errcode = '28000'; end if;
  if p_sender_type not in ('human', 'ai') then raise exception 'invalid sender_type' using errcode = '22023'; end if;
  if not exists (select 1 from public.rooms r where r.id = p_room_id and r.owner_id = v_uid) then
    raise exception '회의실을 찾을 수 없거나 권한이 없어요.' using errcode = 'P0002'; end if;
  select * into v_msg from public.messages m where m.room_id = p_room_id and m.client_id = v_cid;
  if found then return jsonb_build_object('ok', true, 'deduped', true, 'message', to_jsonb(v_msg)); end if;
  perform 1 from public.rooms where id = p_room_id for update;
  select coalesce(max(seq), 0) + 1 into v_seq from public.messages where room_id = p_room_id;
  insert into public.messages(room_id, seq, client_id, sender_type, sender_id, sender_name, member_id, content, reply_to_id, reply_to_seq, reply_requested, addressing, meta_json, created_at)
  values (p_room_id, v_seq, v_cid, p_sender_type, v_uid, coalesce(nullif(p_sender_name, ''), '나'), p_member_id, left(coalesce(p_content, ''), 20000), p_reply_to_id, p_reply_to_seq, coalesce(p_reply_requested, false), coalesce(nullif(p_addressing, ''), 'normal'), coalesce(p_meta_json, '{}'::jsonb), coalesce(p_created_at, now()))
  returning * into v_msg;
  update public.rooms set updated_at = now() where id = p_room_id;
  return jsonb_build_object('ok', true, 'message', to_jsonb(v_msg));
end $$;
revoke all on function public.create_message(text, text, text, text, text, text, text, bigint, boolean, text, jsonb, timestamptz) from public, anon;
grant execute on function public.create_message(text, text, text, text, text, text, text, bigint, boolean, text, jsonb, timestamptz) to authenticated;

-- ── 8. external_bot_store_reply — bot-api(service_role) 전용 ───
create or replace function public.external_bot_store_reply(
  p_bot_id uuid, p_content text, p_client_id text, p_reply_to_seq bigint default null, p_reply_to_id text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_bot public.external_bots; v_msg public.messages; v_seq bigint; v_cid text := coalesce(nullif(p_client_id, ''), replace(gen_random_uuid()::text, '-', ''));
begin
  select * into v_bot from public.external_bots where id = p_bot_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'BOT_NOT_FOUND'); end if;
  select * into v_msg from public.messages where room_id = v_bot.room_id and client_id = v_cid;
  if found then return jsonb_build_object('ok', true, 'deduped', true, 'message', to_jsonb(v_msg)); end if;
  perform 1 from public.rooms where id = v_bot.room_id for update;
  select coalesce(max(seq), 0) + 1 into v_seq from public.messages where room_id = v_bot.room_id;
  insert into public.messages(room_id, seq, client_id, sender_type, sender_name, member_id, content, reply_to_id, reply_to_seq, reply_requested, addressing, meta_json)
  values (v_bot.room_id, v_seq, v_cid, 'external', v_bot.name, v_bot.id::text, left(p_content, 2000), p_reply_to_id, p_reply_to_seq, false, 'normal',
          jsonb_build_object('bot_id', v_bot.id, 'bot_name', v_bot.name, 'emoji', v_bot.emoji, 'color', v_bot.color, 'role', v_bot.role, 'provider', 'external', 'source', 'bot-api'))
  returning * into v_msg;
  update public.external_bots set last_reply_at = now(), last_seen_at = now(), poll_cursor = greatest(poll_cursor, coalesce(p_reply_to_seq, poll_cursor)) where id = v_bot.id;
  update public.rooms set updated_at = now() where id = v_bot.room_id;
  return jsonb_build_object('ok', true, 'message', to_jsonb(v_msg));
end $$;
revoke all on function public.external_bot_store_reply(uuid, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.external_bot_store_reply(uuid, text, text, bigint, text) to service_role;

-- Edge Function bot-api (service_role) 권한
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- 이전 RPC(초기 초안) 제거 — 외부 AI API 는 Edge Function bot-api 로 일원화
drop function if exists public.bot_poll(text);
drop function if exists public.bot_reply(text, text, text);

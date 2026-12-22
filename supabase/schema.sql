-- ═══════════════════════════════════════════════════════════════
--  SyncRoom v2 — Supabase schema, RLS, external-bot RPCs
--  Run once in Supabase Dashboard → SQL Editor.
--  Safe to re-run (idempotent): tables if not exists, policies dropped/created,
--  functions replaced.
-- ═══════════════════════════════════════════════════════════════

-- ── 1. Tables ────────────────────────────────────────────────
create table if not exists public.rooms (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '새 회의',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.squad_members (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  room_id text references public.rooms(id) on delete cascade,   -- null = 계정 공용 스쿼드
  name text not null,
  role text not null default '팀원',
  provider text not null default 'gemini',
  model text not null default '',
  system_prompt text not null default '',
  avatar text not null default 'emoji',                          -- 'mascot' | 'emoji'
  emoji text not null default '🙂',
  accent_color text not null default '#4D93FF',
  tagline text not null default '',
  level integer not null default 1,
  xp integer not null default 0,
  is_leader boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists squad_members_owner_idx on public.squad_members(owner_id);
create index if not exists squad_members_room_idx on public.squad_members(room_id);

create table if not exists public.messages (
  id text primary key default ('m_' || replace(gen_random_uuid()::text, '-', '')),
  room_id text not null references public.rooms(id) on delete cascade,
  sender_type text not null default 'user' check (sender_type in ('user', 'ai', 'external_bot')),
  sender_name text not null default '',
  member_id text,
  content text not null default '',
  reply_to_id text,
  meta_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists messages_room_created_idx on public.messages(room_id, created_at);

create table if not exists public.external_bots (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.rooms(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  role text not null default '',
  emoji text not null default '🤖',
  color text not null default '#A78BFA',
  token_hash text not null unique,          -- sha256 hex of the bot token (평문은 발급 때 한 번만 보여 줌)
  token_prefix text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_reply_at timestamptz
);
create index if not exists external_bots_room_idx on public.external_bots(room_id);
create index if not exists external_bots_owner_idx on public.external_bots(owner_id);

-- ── 2. Row Level Security ────────────────────────────────────
alter table public.rooms enable row level security;
alter table public.squad_members enable row level security;
alter table public.messages enable row level security;
alter table public.external_bots enable row level security;

-- rooms: 소유자만 전부 가능
drop policy if exists rooms_owner_all on public.rooms;
create policy rooms_owner_all on public.rooms
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- squad_members: 소유자만 전부 가능
drop policy if exists squad_owner_all on public.squad_members;
create policy squad_owner_all on public.squad_members
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- messages: 내 회의실(rooms.owner_id = 나)의 메시지만 읽기/쓰기
drop policy if exists messages_owner_all on public.messages;
create policy messages_owner_all on public.messages
  for all to authenticated
  using (exists (select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.rooms r where r.id = messages.room_id and r.owner_id = (select auth.uid())));

-- external_bots: 생성은 RPC(bot_create_bot)로만, 소유자는 조회·수정(중지)·삭제만
drop policy if exists external_bots_owner_select on public.external_bots;
create policy external_bots_owner_select on public.external_bots
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists external_bots_owner_update on public.external_bots;
create policy external_bots_owner_update on public.external_bots
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists external_bots_owner_delete on public.external_bots;
create policy external_bots_owner_delete on public.external_bots
  for delete to authenticated using (owner_id = (select auth.uid()));

-- ── 3. RPC: bot_create_bot — 봇 토큰 발급 (로그인 필요) ────────
create or replace function public.bot_create_bot(
  p_room_id text,
  p_name text,
  p_role text default '',
  p_emoji text default '🤖',
  p_color text default '#A78BFA'
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
  v_bot public.external_bots;
begin
  if v_uid is null then
    raise exception '로그인이 필요해요.' using errcode = '28000';
  end if;
  if not exists (select 1 from public.rooms r where r.id = p_room_id and r.owner_id = v_uid) then
    raise exception '이 회의실을 찾을 수 없거나 권한이 없어요.' using errcode = 'P0002';
  end if;
  if coalesce(btrim(p_name), '') = '' then
    raise exception '봇 이름을 입력해 주세요.' using errcode = '22023';
  end if;
  if (select count(*) from public.external_bots b
       where b.room_id = p_room_id and b.owner_id = v_uid and b.is_active) >= 12 then
    raise exception '한 회의실에 외부 AI는 최대 12개까지 연결할 수 있어요.' using errcode = '54000';
  end if;

  v_token := 'srb_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  insert into public.external_bots(room_id, owner_id, name, role, emoji, color, token_hash, token_prefix)
  values (p_room_id, v_uid, left(btrim(p_name), 40), left(coalesce(p_role, ''), 80),
          coalesce(nullif(p_emoji, ''), '🤖'), coalesce(nullif(p_color, ''), '#A78BFA'),
          encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(v_token, 8))
  returning * into v_bot;

  return jsonb_build_object(
    'bot', jsonb_build_object(
      'id', v_bot.id, 'room_id', v_bot.room_id, 'name', v_bot.name, 'role', v_bot.role,
      'emoji', v_bot.emoji, 'color', v_bot.color, 'token_prefix', v_bot.token_prefix,
      'is_active', v_bot.is_active, 'created_at', v_bot.created_at),
    'token', v_token
  );
end $$;

revoke all on function public.bot_create_bot(text, text, text, text, text) from public, anon;
grant execute on function public.bot_create_bot(text, text, text, text, text) to authenticated;

-- ── 4. RPC: bot_poll — 외부 AI가 방 메시지·답할 메시지 읽기 (GET/POST) ──
-- 토큰만 있으면 누구나 호출(anon). STABLE이라 PostgREST가 GET·POST 둘 다 허용.
create or replace function public.bot_poll(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with b as (
    select eb.* from public.external_bots eb
     where eb.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
       and eb.is_active
     limit 1
  ),
  ctx as (
    select b.id as bot_id, b.room_id, b.name, b.role, b.emoji, b.color,
           r.title as room_title, b.last_reply_at
      from b join public.rooms r on r.id = b.room_id
  ),
  recent as (
    select m.id, m.sender_type, m.sender_name, m.member_id, m.content, m.reply_to_id, m.meta_json, m.created_at
      from public.messages m join ctx on ctx.room_id = m.room_id
     order by m.created_at desc
     limit 30
  ),
  pending as (
    select m.*
      from public.messages m join ctx on ctx.room_id = m.room_id
     where coalesce(m.meta_json->>'bot_id', '') <> ctx.bot_id::text
       and (
         (ctx.last_reply_at is not null and m.created_at > ctx.last_reply_at)
         or (ctx.last_reply_at is null and m.id = (
               select m2.id from public.messages m2
                where m2.room_id = ctx.room_id
                order by m2.created_at desc limit 1))
       )
     order by m.created_at desc
     limit 5
  )
  select coalesce(
    (select jsonb_build_object(
       'ok', true,
       'bot', jsonb_build_object('id', ctx.bot_id, 'room_id', ctx.room_id, 'name', ctx.name,
                                 'role', ctx.role, 'emoji', ctx.emoji, 'color', ctx.color),
       'room', jsonb_build_object('id', ctx.room_id, 'title', ctx.room_title),
       'pending', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at asc) from pending p), '[]'::jsonb),
       'messages', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at asc) from recent r), '[]'::jsonb)
     ) from ctx),
    jsonb_build_object('ok', false, 'error', 'INVALID_TOKEN')
  );
$$;

revoke all on function public.bot_poll(text) from public;
grant execute on function public.bot_poll(text) to anon, authenticated;

-- ── 5. RPC: bot_reply — 외부 AI가 방에 답장 남기기 (POST) ──────
create or replace function public.bot_reply(
  p_token text,
  p_content text,
  p_reply_to_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bot public.external_bots;
  v_msg public.messages;
begin
  select * into v_bot from public.external_bots eb
   where eb.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
     and eb.is_active
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'INVALID_TOKEN');
  end if;
  if coalesce(btrim(p_content), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'EMPTY_CONTENT');
  end if;

  insert into public.messages(room_id, sender_type, sender_name, member_id, content, reply_to_id, meta_json)
  values (v_bot.room_id, 'external_bot', v_bot.name, v_bot.id::text, left(p_content, 8000), p_reply_to_id,
          jsonb_build_object('bot_id', v_bot.id, 'bot_name', v_bot.name, 'emoji', v_bot.emoji,
                             'color', v_bot.color, 'role', v_bot.role,
                             'provider', 'external', 'source', 'external_bot', 'via', 'rpc'))
  returning * into v_msg;

  update public.external_bots set last_reply_at = now(), last_seen_at = now() where id = v_bot.id;
  update public.rooms set updated_at = now() where id = v_bot.room_id;

  return jsonb_build_object('ok', true, 'message', jsonb_build_object(
    'id', v_msg.id, 'room_id', v_msg.room_id, 'sender_type', v_msg.sender_type,
    'sender_name', v_msg.sender_name, 'content', v_msg.content,
    'reply_to_id', v_msg.reply_to_id, 'meta_json', v_msg.meta_json, 'created_at', v_msg.created_at));
end $$;

revoke all on function public.bot_reply(text, text, text) from public;
grant execute on function public.bot_reply(text, text, text) to anon, authenticated;

-- ── 6. Table privileges + Realtime ──────────────────────────
grant select, insert, update, delete on public.rooms, public.squad_members, public.messages to authenticated;
grant select, update, delete on public.external_bots to authenticated;

alter table public.messages replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

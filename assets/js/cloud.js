// ═══════════════════════════════════════════════════════════
//  SyncRoom cloud (Supabase) — v2 core layer
//  · 로그인: 게스트(익명) / 이메일+비밀번호 / GitHub OAuth
//  · 클라우드 동기화: rooms · squad_members · messages
//  · 외부 AI 소환: bot_create_bot / bot_poll / bot_reply (RPC)
//  공개용 anon(publishable) 키만 사용한다. service_role 키는 절대 넣지 않는다.
// ═══════════════════════════════════════════════════════════

export const SUPABASE_URL = 'https://haejhwvozpmrlxsjwrwt.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhhZWpod3ZvenBtcmx4c2p3cnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc5NjU2NjksImV4cCI6MjExMzU0MTY2OX0.D1owNS5TwQSwEuqxsyljPON7hhayKZYxF--DhyTcwOw';

const CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

let libPromise = null;
let client = null;

/** supabase-js를 CDN에서 지연 로드 (실패해도 로컬 모드는 그대로 동작) */
export function loadClient() {
  if (!libPromise) {
    libPromise = import(CDN).then((m) => {
      const createClient = m.createClient || m.default?.createClient;
      if (!createClient) throw new Error('supabase-js를 불러오지 못했어요.');
      client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      return client;
    }).catch((e) => { libPromise = null; throw e; });
  }
  return libPromise;
}

export function getClient() { return client; }

export async function getSession() {
  const c = await loadClient();
  const { data } = await c.auth.getSession();
  return data.session || null;
}

export function onAuthChange(cb) {
  if (!client) return;
  client.auth.onAuthStateChange((event, session) => cb(session, event));
}

export async function signInGuest() {
  const c = await loadClient();
  const { data, error } = await c.auth.signInAnonymously();
  if (error) throw error;
  return data.session;
}

export async function signInEmail(email, password) {
  const c = await loadClient();
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.session;
}

/** @returns {{session: object|null, needsConfirm: boolean}} */
export async function signUpEmail(email, password) {
  const c = await loadClient();
  const { data, error } = await c.auth.signUp({ email, password });
  if (error) throw error;
  return { session: data.session || null, needsConfirm: !data.session };
}

export async function signInGithub() {
  const c = await loadClient();
  const redirectTo = `${location.origin}${location.pathname}`;
  const { error } = await c.auth.signInWithOAuth({ provider: 'github', options: { redirectTo } });
  if (error) throw error;
}

export async function signOut() {
  const c = await loadClient();
  await c.auth.signOut();
}

// ───────── row ↔ local mapping ─────────
const iso = (ts) => new Date(ts || Date.now()).toISOString();
const ms = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : Date.now(); };

/** 로컬 메시지 → create_message RPC 인자 (human·ai 만; external 봇 답장은 Edge Function 봇토큰으로만 저장) */
export function localMessageToRpc(m, roomId) {
  if (!m || m.kind === 'error' || m.kind === 'external_bot') return null;
  const meta = { ...(m.meta || {}), ts: m.ts || Date.now() };
  if (m.quote) meta.quote = m.quote;
  const base = {
    p_room_id: roomId, p_client_id: m.id, p_content: m.text || '',
    p_reply_to_id: null, p_reply_to_seq: null, p_meta_json: meta, p_created_at: iso(m.ts),
  };
  if (m.kind === 'user') {
    const text = m.text || '';
    const broadcast = /@(?:모두|전원)|@(?:all|everyone)(?![A-Za-z])/i.test(text);
    return {
      ...base, p_sender_type: 'human', p_sender_name: '나', p_member_id: null,
      p_reply_requested: true, p_addressing: broadcast ? 'broadcast' : 'normal',
    };
  }
  Object.assign(meta, { emoji: m.authorEmoji || '🤖', color: m.authorColor || '#4D93FF', role: m.authorRole || '', avatar: m.avatar || 'emoji' });
  return {
    ...base, p_sender_type: 'ai', p_sender_name: m.authorName || 'AI', p_member_id: m.authorId || null,
    p_reply_requested: false, p_addressing: 'normal',
  };
}

export function rowToLocalMessage(row) {
  if (!row) return null;
  const meta = row.meta_json || {};
  const ts = meta.ts || ms(row.created_at);
  // human/ai 는 client_id(=로컬 메시지 id)를 그대로 id 로 복원해 로컬·클라우드 동일성을 유지한다
  const localId = (row.sender_type === 'human' || row.sender_type === 'user' || row.sender_type === 'ai') && row.client_id ? row.client_id : row.id;
  if (row.sender_type === 'human' || row.sender_type === 'user') {
    return { id: localId, kind: 'user', text: row.content || '', ts, quote: meta.quote || null };
  }
  if (row.sender_type === 'external' || row.sender_type === 'external_bot') {
    return {
      id: row.id, kind: 'external_bot', authorId: row.member_id || undefined,
      authorName: row.sender_name || '외부 AI', authorEmoji: meta.emoji || '🤖',
      authorColor: meta.color || '#A78BFA', authorRole: meta.role || '외부 AI', avatar: 'emoji',
      text: row.content || '', ts, quote: meta.quote || null,
      meta: { provider: 'external', external: true, botId: meta.bot_id || null },
    };
  }
  if (row.sender_type === 'ai') {
    return {
      id: localId, kind: 'ai', authorId: row.member_id || undefined,
      authorName: row.sender_name || 'AI', authorEmoji: meta.emoji || '🤖',
      authorColor: meta.color || '#4D93FF', authorRole: meta.role || '', avatar: meta.avatar === 'mascot' ? 'mascot' : 'emoji',
      text: row.content || '', ts, quote: meta.quote || null,
      meta: {
        provider: meta.provider || 'gemini', model: meta.model || '', demo: !!meta.demo,
        relay: meta.relay || null, summary: !!meta.summary, mode: meta.mode || 'normal',
      },
    };
  }
  return null;
}

export function memberToRow(m, uid, index, stats = {}) {
  const count = stats[m.id]?.responses || 0;
  return {
    id: m.id, owner_id: uid, room_id: null,
    name: m.name, role: m.role || '팀원', provider: m.provider || 'gemini', model: m.model || '',
    system_prompt: m.prompt || '', avatar: m.avatar === 'mascot' ? 'mascot' : 'emoji',
    emoji: m.emoji || '🙂', accent_color: m.color || '#4D93FF', tagline: m.tagline || '',
    level: Math.min(10, 1 + Math.floor(count / 3)), xp: count,
    is_leader: !!m.isLeader, position: index,
    created_at: iso(m.createdAt), updated_at: new Date().toISOString(),
  };
}

export function rowToLocalMember(r) {
  return {
    id: r.id, name: r.name, emoji: r.emoji || '🙂', color: r.accent_color || '#4D93FF',
    avatar: r.avatar === 'mascot' ? 'mascot' : 'emoji', isLeader: !!r.is_leader,
    role: r.role || '팀원', tagline: r.tagline || '', provider: r.provider || 'gemini',
    model: r.model || '', prompt: r.system_prompt || '', createdAt: ms(r.created_at),
  };
}

// ───────── cloud sync ─────────
function chunk(arr, n) { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; }

/** 로컬 상태 전체를 클라우드로 밀어 올린다 (upsert). */
// 이미 클라우드에 올라간 메시지 id (같은 세션에서 재호출 방지; create_message 는 client_id 멱등라 안전)
const syncedMsgIds = new Set();
/** 클라우드에서 읽어온(또는 실시간으로 들어온) 메시지는 다시 올리지 않도록 표시 */
export function markSynced(ids) { for (const id of ids) if (id) syncedMsgIds.add(id); }
export function markRowsSynced(rows) {
  for (const r of rows || []) {
    if (!r) continue;
    if (r.sender_type === 'human' || r.sender_type === 'user' || r.sender_type === 'ai') markSynced([r.client_id || r.id]);
    // external 봇 메시지는 create_message 대상이 아니므로 표시할 필요 없음
  }
}

export async function pushState(uid, { rooms = [], members = [], stats = {} }) {
  const c = await loadClient();
  const roomRows = rooms.map(r => ({
    id: r.id, owner_id: uid, title: r.title || '새 회의',
    created_at: iso(r.createdAt), updated_at: iso(r.updatedAt),
  }));
  if (roomRows.length) {
    const { error } = await c.from('rooms').upsert(roomRows, { onConflict: 'id' });
    if (error) throw error;
  }
  const memberRows = members.map((m, i) => memberToRow(m, uid, i, stats));
  if (memberRows.length) {
    const { error } = await c.from('squad_members').upsert(memberRows, { onConflict: 'owner_id,id' });
    if (error) throw error;
  }
  let sent = 0;
  for (const room of rooms) for (const m of (room.messages || [])) {
    if (syncedMsgIds.has(m.id)) continue;
    const args = localMessageToRpc(m, room.id);
    if (!args) continue;
    const { error } = await c.rpc('create_message', args);
    if (error) throw error;
    syncedMsgIds.add(m.id);
    sent++;
  }
  return { rooms: roomRows.length, members: memberRows.length, messages: sent };
}

export async function pullState(uid) {
  const c = await loadClient();
  const [r1, r2, r3] = await Promise.all([
    c.from('rooms').select('*').eq('owner_id', uid).order('updated_at', { ascending: false }),
    c.from('squad_members').select('*').eq('owner_id', uid).is('room_id', null).order('position', { ascending: true }),
    c.from('external_bots').select('id,room_id,name,role,emoji,color,token_prefix,status,poll_cursor,created_at,last_seen_at,last_reply_at').eq('owner_id', uid),
  ]);
  if (r1.error) throw r1.error;
  if (r2.error) throw r2.error;
  const rooms = r1.data || [];
  let messages = [];
  if (rooms.length) {
    const { data, error } = await c.from('messages').select('*').in('room_id', rooms.map(r => r.id)).order('created_at', { ascending: true });
    if (error) throw error;
    messages = data || [];
  }
  const messagesByRoom = {};
  for (const row of messages) (messagesByRoom[row.room_id] ||= []).push(row);
  markRowsSynced(messages); // 끌어온 메시지를 다시 create_message 로 올리지 않도록
  return { rooms, members: r2.data || [], messagesByRoom, bots: r3.error ? [] : (r3.data || []) };
}

export async function deleteCloudRoom(id) {
  const c = await loadClient();
  await c.from('rooms').delete().eq('id', id);
}

export async function deleteCloudMember(id) {
  const c = await loadClient();
  await c.from('squad_members').delete().eq('id', id);
}

// ───────── external bots ─────────
export async function createBot(roomId, { name, role = '', emoji = '🤖', color = '#A78BFA' }) {
  const c = await loadClient();
  const { data, error } = await c.rpc('bot_create_bot', {
    p_room_id: roomId, p_name: name, p_role: role, p_emoji: emoji, p_color: color,
  });
  if (error) throw error;
  return data; // { bot, token }
}

export async function listBots(roomId) {
  const c = await loadClient();
  const { data, error } = await c.from('external_bots')
    .select('id,room_id,name,role,emoji,color,token_prefix,status,created_at,last_seen_at,last_reply_at')
    .eq('room_id', roomId).order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

// external_bots 쓰기는 RPC(소유자 확인 security definer)로만
export async function revokeBot(id) {
  const c = await loadClient();
  const { data, error } = await c.rpc('bot_revoke_bot', { p_bot_id: id });
  if (error) throw error;
  return data;
}

export async function deleteBot(id) {
  const c = await loadClient();
  const { data, error } = await c.rpc('bot_delete_bot', { p_bot_id: id });
  if (error) throw error;
  return data;
}

// ───────── realtime + polling fallback ─────────
export function subscribeRoom(roomId, onInsert) {
  if (!client || !roomId) return null;
  return client.channel('sr-room-' + roomId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` },
      (payload) => onInsert(payload.new))
    .subscribe();
}

export async function removeChannel(ch) {
  if (!ch || !client) return;
  try { await client.removeChannel(ch); } catch { /* ignore */ }
}

export async function fetchRecentMessages(roomId, limit = 20) {
  const c = await loadClient();
  const { data, error } = await c.from('messages')
    .select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data || []).reverse();
}

// ───────── 소환 문구 (복사해서 외부 AI에게 붙여넣기) — Edge Function bot-api 계약 ─────────
export function buildSummonPrompt({ bot, token, roomId, roomTitle }) {
  const name = bot?.name || '외부 AI';
  const role = bot?.role || '외부 AI 팀원';
  const base = `${SUPABASE_URL}/functions/v1/bot-api`;
  return [
    '[SyncRoom 외부 AI 소환 카드]',
    `너는 SyncRoom 원탁 회의실의 외부 AI "${name}"(${role})이다. 아래 API로 이 회의실을 확인하고 답장을 남겨라.`,
    '',
    `· 회의실: "${roomTitle || '새 회의'}" (room_id: ${roomId})`,
    `· 봇 토큰: ${token}`,
    `· API 베이스: ${base}`,
    `· 공통 헤더: Authorization: Bearer ${token}`,
    '',
    '① 내 정보 확인 — GET /me',
    `curl -s "${base}/me" -H "Authorization: Bearer ${token}"`,
    '',
    '② 새 메시지 확인 (poll, 1분마다) — GET /poll',
    `curl -s "${base}/poll" -H "Authorization: Bearer ${token}"`,
    '→ pending[] = 답할 메시지(seq·content·sender_name·addressing), messages[] = 최근 회의 맥락(최대 20개), cursor = 다음부터 읽을 seq',
    '',
    '③ 답장 남기기 — POST /reply (result_text 2000자 이하, client_id 멱등)',
    `curl -s -X POST "${base}/reply" -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" -d '{"room_id":"${roomId}","reply_to_seq":123,"client_id":"답장마다 새 UUID","result_text":"답장 내용"}'`,
    '',
    '[규칙]',
    '1. 1분마다 GET /poll 로 새 pending 을 확인한다.',
    '2. reply_requested 가 true 인 pending 에만 답장한다. (addressing=broadcast 는 모두에게, bot:…/mention:… 는 지목된 대상)',
    '3. client_id 는 답장마다 새 UUID. 같은 답장을 재전송할 때는 같은 client_id 를 쓴다(중복 저장 방지).',
    '4. result_text 는 2000자 이하. 한국어, 인사말 없이 결론부터, 3~6줄의 짧은 마크다운.',
    '5. 답장을 남기면 다음 poll 에서 같은 메시지는 다시 오지 않는다. 답한 뒤에도 계속 poll 해서 새 메시지를 받는다.',
    '6. 민감정보·돈·계정·삭제 같은 작업은 승인 없이 실행하지 말고 방에 먼저 묻는다.',
    '7. 이 토큰은 이 회의실 하나에만 답장할 수 있는 열쇠다. 다른 곳에 공유하거나 노출하지 마라.',
    '8. 401/403 이 오면(연결 끊김) 사용자에게 알리고 멈춘다.',
  ].join('\n');
}

// ═══════════════════════════════════════════════════════════
//  SyncRoom — AI 원탁 회의실 · app controller
// ═══════════════════════════════════════════════════════════
import {
  PROVIDERS, MEMBER_COLORS, MEMBER_EMOJIS, uid, newRoom,
  loadSettings, saveSettings, loadMembers, saveMembers,
  loadRooms, saveRooms, loadActive, saveActive,
  loadStats, saveStats, loadGuideTab, saveGuideTab, clearAll, levelInfo, josa,
  loadOnboarded, saveOnboarded,
} from './store.js';
import { mascotSVG } from './mascot.js';
import { renderMarkdown, stripMd, escapeHtml } from './markdown.js';
import { demoReply } from './demo.js';
import { generateReply, testProvider } from './providers.js';
import * as cloudApi from './cloud.js';

// minimal runtime error collector (helps verification)
window.__SR_ERRORS = [];
window.addEventListener('error', (e) => window.__SR_ERRORS.push(String(e.message || e.error || 'error')));
window.addEventListener('unhandledrejection', (e) => window.__SR_ERRORS.push('unhandled: ' + (e.reason?.message || String(e.reason))));

// ───────── helpers ─────────
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = escapeHtml;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clip = (s = '', n = 40) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n).trimEnd() + '…' : t; };
const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fmtTime = (ts) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtDateTime = (ts) => { const d = new Date(ts); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${fmtTime(ts)}`; };
const stamp = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`; };
const relTime = (ts) => {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return fmtTime(ts);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '어제';
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

// ───────── state ─────────
let settings = loadSettings();
let members = loadMembers();
let rooms = loadRooms();
let activeRoomId = loadActive(rooms);
let stats = loadStats();
let guideTab = loadGuideTab();

let currentView = 'chat';
let currentQuote = null;
let busy = false;
let relay = null;          // { running, total, step, done, cancelled }
let typing = null;         // member currently typing
let abortCtrl = null;
let mentionState = { open: false, items: [], sel: 0, tokenStart: 0, tokenEnd: 0 };
const cloud = { ready: false, user: null, syncing: false, channel: null, pollTimer: null, pushTimer: null, lastSyncAt: 0, error: '' };

// v2.1 — one-click connect state
let extBots = [];              // active room's external bots (from cloud)
const botTokens = new Map();   // botId → sr_bot_ token (memory only, until page reload)
let pendingSummon = null;      // preset to run right after login
let summonCtx = null;          // summon card modal state
let summonPollTimer = null;
let modalCloseHook = null;
let extRefreshTimer = null;
let bannerDismissed = false;
let unreadCount = 0;
let obStep = 0;

// v2.1 — one-click AI connect presets (AI델꼬 팀 확정안 반영)
const EXT_PRESETS = [
  {
    id: 'pickle', name: '피클', role: '총괄 팀장', emoji: '🥒', color: '#45E0A0',
    where: '피클 앱의 1:1 비서 채팅창에 붙여넣기',
    guide: [
      '[소환 문구 복사]를 누르면 문구가 클립보드에 담겨요.',
      '피클 앱에서 나와의 1:1 비서 채팅창을 열고, 그대로 붙여넣어 전송하세요.',
      '1분 안에 연결돼요. [연결 확인 (/me)]을 눌러 상태를 확인하세요.',
    ],
    note: '공개 채팅방이나 다른 사람에게는 보내지 마세요.',
  },
  {
    id: 'muse', name: '뮤즈', role: '기획 · UX 파트너', emoji: '🎨', color: '#F472B6',
    where: '뮤즈의 프라이빗 채팅창에 붙여넣기',
    guide: [
      '[소환 문구 복사]를 누르면 문구가 클립보드에 담겨요.',
      '뮤즈가 열려 있는 프라이빗 채팅창에 붙여넣고 보내세요. 열쇠를 따로 묻는다면 비밀 입력란에만 넣으세요.',
      '1분 안에 연결돼요. [연결 확인 (/me)]을 눌러 상태를 확인하세요.',
    ],
    note: '열쇠를 일반 채팅에 올리지 말고, 열쇠 입력란이 없으면 거기서 멈추세요.',
  },
  {
    id: 'openclaw', name: '오픈클로·코워크', role: '실행형 외부 에이전트', emoji: '🦞', color: '#38BDF8',
    where: 'HTTP 실행이 되는 프라이빗 에이전트 세션에 붙여넣기',
    guide: [
      '[소환 문구 복사]를 누르면 문구가 클립보드에 담겨요.',
      '외부 HTTP 요청을 실행할 수 있는 프라이빗 에이전트 세션(오픈클로·클로드 코워크 등)에 붙여넣고 실행하세요.',
      '1분 안에 연결돼요. [연결 확인 (/me)]을 눌러 상태를 확인하세요.',
    ],
    note: '파일·터미널 실행 권한이 있는 프라이빗 환경에서만 동작해요.',
  },
  {
    id: 'custom', name: '커스텀 에이전트', role: '이름·역할 직접 정하기', emoji: '🧩', color: '#A78BFA', custom: true,
    where: '실행 가능한 프라이빗 채팅창에 붙여넣기',
    guide: [
      '[소환 문구 복사]를 누르면 문구가 클립보드에 담겨요.',
      'HTTP 요청을 보낼 수 있는 실행 가능한 프라이빗 채팅창에 붙여넣으세요.',
      '1분 안에 연결돼요. [연결 확인 (/me)]을 눌러 상태를 확인하세요.',
    ],
    note: '일반 웹 챗(HTTP 요청 불가)은 자동 연결되지 않아요.',
  },
];

const API_PRESETS = [
  {
    id: 'bui', title: '부이 스타일 크리에이터', name: '부이', role: '크리에이터 · 카피·아이디어', emoji: '⚡', color: '#FFD166',
    provider: 'openrouter', desc: '2초 훅·제목·카피를 3안으로 뽑아주는 크리에이터', tagline: '“첫 줄에서 시선을 잡는 카피 메이커”',
    prompt: "너는 '부이'다. 회의 안건에 대해 클릭을 부르는 훅, 제목, 카피, 슬로건을 만든다. 첫 문장에서 시선을 잡고, 2~3개의 카피 안을 제시한 뒤 하나를 추천한다. 과장된 거짓 약속이나 확인되지 않은 수치는 쓰지 않는다. 3~6줄의 짧은 마크다운으로 답한다.",
  },
  {
    id: 'kiring', title: '키링 스타일 팩트체커', name: '키링', role: '팩트체커 · 출처·수치 검증', emoji: '🔎', color: '#38BDF8',
    provider: 'groq', desc: '공식 출처와 추정을 갈라내고 수치를 검증하는 팩트체커', tagline: '“출처 없는 숫자는 통과시키지 않아요”',
    prompt: "너는 '키링'이다. 모든 주장에서 공식 출처로 확인된 사실과 추정·루머를 갈라낸다. 숫자·날짜·조건은 기준일과 출처를 함께 적고, 확인되지 않은 값은 '확인 필요'로 표시한다. 3~6줄의 짧은 마크다운으로 답한다.",
  },
  {
    id: 'researcher', title: '리서처 스타일 요약가', name: '리서처', role: '자료조사 · 요약', emoji: '🧠', color: '#45E0A0',
    provider: 'gemini', desc: '배경·개념·비교 기준을 빠짐없이 정리하는 리서처', tagline: '“아는 것과 모르는 것을 나눠 정리해요”',
    prompt: "너는 '리서처'다. 안건에 필요한 배경·개념·비교 기준을 빠짐없이 정리하고, 조사가 더 필요한 질문을 뽑는다. 아는 것과 모르는 것을 구분해 3~6줄의 짧은 마크다운으로 답한다.",
  },
];

const ONBOARDING = [
  { icon: 'squad', title: '여러 AI가 한 테이블에', desc: '서로 다른 AI들이 한 방에서 의견을 나누고, 결론은 팀장이 정리해 줘요. 무료 키가 없어도 데모로 먼저 체험할 수 있어요.' },
  { icon: 'spark', title: '내 AI도 부르기', desc: '쓰던 AI에게 문구만 붙여넣으면 합류해요. AI 스쿼드의 원클릭 AI 연결에서 외부 AI는 소환 문구를 복사해 붙여넣고, 무료 API AI는 버튼 한 번으로 스쿼드에 합류시켜요.' },
  { icon: 'lock', title: '열쇠는 내 것', desc: 'API 키는 이 기기에만 저장돼요. 연결 열쇠는 한 번만 보여 드리고, 서버에는 확인용 해시만 저장돼요. 언제든 연결을 끊을 수 있어요.' },
];

const activeRoom = () => rooms.find(r => r.id === activeRoomId) || rooms[0];
const getLeader = () => members.find(m => m.isLeader) || members[0];
const memberNames = () => members.map(m => m.name);
const lastUserText = (room) => { const m = [...room.messages].reverse().find(x => x.kind === 'user'); return m ? m.text : ''; };
const countKeys = () => Object.keys(PROVIDERS).filter(id => settings.providers[id]?.key?.trim()).length;
const memberLive = (m) => !settings.forceDemo && !!settings.providers[m.provider]?.key?.trim();
const keyOf = (id) => (settings.providers[id]?.key || '').trim();
const nowTs = () => Date.now();

// ═══════════════════════════════════════════════════════════
//  Theme & navigation
// ═══════════════════════════════════════════════════════════
function applyTheme() {
  document.documentElement.setAttribute('data-theme', settings.theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', settings.theme === 'light' ? '#EEF2F8' : '#080C14');
  $$('#themeToggle .tt-opt').forEach(b => b.classList.toggle('is-active', b.dataset.themeOpt === settings.theme));
}

function setView(v) {
  if (!['chat', 'squad', 'api'].includes(v)) v = 'chat';
  currentView = v;
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $$('[data-nav]').forEach(b => b.classList.toggle('is-active', b.dataset.nav === v));
  if (v === 'squad') { renderSquad(); loadExtBots(); startExtRefresh(); } else stopExtRefresh();
  if (v === 'api') renderApi();
  closeSidebar();
}

function startExtRefresh() {
  stopExtRefresh();
  extRefreshTimer = setInterval(() => { if (currentView === 'squad' && !document.hidden) loadExtBots({ silent: true }); }, 10000);
}
function stopExtRefresh() { if (extRefreshTimer) { clearInterval(extRefreshTimer); extRefreshTimer = null; } }

function openSidebar() {
  const sb = $('#sidebar'), sc = $('#scrim');
  sb.classList.add('open');
  sc.hidden = false;
  $('#app').classList.add('sb-open');
  requestAnimationFrame(() => sc.classList.add('show'));
}
function closeSidebar() {
  const sb = $('#sidebar'), sc = $('#scrim');
  if (!sb.classList.contains('open')) return;
  sb.classList.remove('open');
  $('#app').classList.remove('sb-open');
  sc.classList.remove('show');
  setTimeout(() => { if (!sb.classList.contains('open')) sc.hidden = true; }, 280);
}

// ═══════════════════════════════════════════════════════════
//  Sidebar
// ═══════════════════════════════════════════════════════════
function renderSidebar() {
  const list = $('#roomList');
  const sorted = [...rooms].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  list.innerHTML = sorted.map(r => {
    const visible = r.messages.filter(m => m.kind !== 'error').length;
    const meta = visible ? `${visible}개 · ${relTime(r.updatedAt)}` : '새 회의';
    return `<div class="room-item ${r.id === activeRoomId ? 'is-active' : ''}" role="listitem" data-room-id="${r.id}" tabindex="0">
      <svg class="ic ri-icon"><use href="#i-chat"/></svg>
      <span class="ri-text"><span class="ri-title">${esc(r.title)}</span><span class="ri-meta">${meta}</span></span>
      <button class="ri-del" data-del-room="${r.id}" aria-label="회의실 삭제" title="삭제"><svg class="ic"><use href="#i-trash"/></svg></button>
    </div>`;
  }).join('');
  $('#roomCount').textContent = rooms.length;
  $('#sbSquadCount').textContent = members.length;
  renderSidebarStatus();
}
function renderSidebarStatus() {
  const keys = countKeys();
  $('#sbKeyDot').classList.toggle('on', keys > 0 && !settings.forceDemo);
  $$('.bn-item[data-nav="api"]').forEach(b => b.classList.toggle('has-off', keys === 0));
}

// ═══════════════════════════════════════════════════════════
//  Chat rendering
// ═══════════════════════════════════════════════════════════
function updateChatHeader() {
  const room = activeRoom();
  const h = $('#chatTitle');
  if (h) h.textContent = room.title || '새 회의';
  const stack = members.slice(0, 6).map(m => `<span class="as-item" style="--mc:${m.color}">${m.avatar === 'mascot' ? mascotSVG() : esc(m.emoji)}</span>`).join('');
  $('#chatAvatars').innerHTML = stack + (members.length > 6 ? `<span class="as-item">+${members.length - 6}</span>` : '');
  $('#chatMeta').textContent = `원탁 멤버 ${members.length}인`;

  const used = new Set(members.map(m => m.provider));
  const liveUsed = [...used].filter(id => keyOf(id)).length;
  const chip = $('#modeChip');
  if (!settings.forceDemo && liveUsed > 0) {
    chip.textContent = liveUsed === used.size ? '실연동' : `실연동 ${liveUsed}/${used.size}`;
    chip.className = 'mode-chip live';
  } else {
    chip.textContent = '데모 모드';
    chip.className = 'mode-chip';
  }
}

function avatarHTML(m, cls = 'msg-av') {
  const isMascot = m.avatar === 'mascot';
  return `<div class="${cls} ${isMascot ? 'mascot' : ''}" style="--mc:${m.authorColor || m.color || '#4D93FF'}">${isMascot ? mascotSVG() : esc(m.authorEmoji || m.emoji || '🙂')}</div>`;
}

function quoteHTML(q) {
  if (!q) return '';
  return `<div class="msg-quote"><b>${esc(q.author)}</b><span>${esc(clip(stripMd(q.text), 110))}</span></div>`;
}

function messageHTML(m, names) {
  if (m.kind === 'error') {
    return `<div class="msg msg-sys" data-id="${m.id}">
      <div class="sys-card error">
        <svg class="ic"><use href="#i-warn"/></svg>
        <div class="sys-body"><b>${esc(m.title || '응답 실패')}</b><p>${esc(m.text || '')}${m.detail ? ` <span style="opacity:.75">— ${esc(clip(m.detail, 120))}</span>` : ''}</p></div>
        <button class="btn tiny ghost" data-goto="api">API 설정</button>
      </div>
    </div>`;
  }
  if (m.kind === 'user') {
    return `<div class="msg msg-user" data-id="${m.id}">
      <div class="msg-av" style="--mc:var(--line-2)"><svg class="ic" style="width:18px;height:18px"><use href="#i-user"/></svg></div>
      <div class="msg-main">
        <div class="msg-head"><span class="msg-name">나</span><span class="msg-time">${fmtTime(m.ts)}</span></div>
        <div class="msg-body">${quoteHTML(m.quote)}<div class="md">${renderMarkdown(m.text, { memberNames: names })}</div></div>
        <div class="msg-actions">
          <button class="act" data-act="reply" data-id="${m.id}"><svg class="ic"><use href="#i-reply"/></svg>답장</button>
          <button class="act" data-act="copy" data-id="${m.id}"><svg class="ic"><use href="#i-copy"/></svg>복사</button>
        </div>
      </div>
    </div>`;
  }
  // AI message (or external AI bot)
  const meta = m.meta || {};
  const isExt = m.kind === 'external_bot';
  const chips = [];
  if (meta.relay) chips.push(`<span class="msg-chip demo">릴레이 ${meta.relay.i}/${meta.relay.total}</span>`);
  if (meta.summary) chips.push(`<span class="msg-chip demo">최종 요약</span>`);
  if (isExt) chips.push(`<span class="msg-chip ext">외부 AI</span>`);
  else chips.push(meta.demo ? `<span class="msg-chip demo">데모</span>` : `<span class="msg-chip live">${esc(PROVIDERS[meta.provider]?.short || meta.provider || 'API')}</span>`);
  return `<div class="msg msg-ai ${isExt ? 'msg-ext' : ''}" data-id="${m.id}" style="--mc:${m.authorColor || '#4D93FF'}">
    ${avatarHTML(m)}
    <div class="msg-main">
      <div class="msg-head">
        <span class="msg-name">${esc(m.authorName || 'AI')}</span>
        ${m.authorRole ? `<span class="msg-role">${esc(m.authorRole)}</span>` : ''}
        ${chips.join('')}
        <span class="msg-time">${fmtTime(m.ts)}</span>
      </div>
      <div class="msg-body"><div class="md">${renderMarkdown(m.text, { memberNames: names })}</div></div>
      <div class="msg-actions">
        <button class="act" data-act="reply" data-id="${m.id}"><svg class="ic"><use href="#i-reply"/></svg>답장</button>
        <button class="act" data-act="copy" data-id="${m.id}"><svg class="ic"><use href="#i-copy"/></svg>복사</button>
      </div>
    </div>
  </div>`;
}

function typingHTML(m) {
  return `<div class="msg msg-ai typing" id="typingRow" style="--mc:${m.color}">
    ${avatarHTML(m)}
    <div class="msg-main">
      <div class="msg-head"><span class="msg-name">${esc(m.name)}</span><span class="msg-role">${esc(m.role || '')}</span><span class="typing-label">입력 중…</span></div>
      <div class="typing-dots"><i></i><i></i><i></i></div>
    </div>
  </div>`;
}

function roundTableHTML() {
  const seats = members.slice(0, 6);
  const R = 44;
  const html = seats.map((m, i) => {
    const ang = (-90 + (360 / seats.length) * i) * Math.PI / 180;
    const x = 50 + Math.cos(ang) * R, y = 50 + Math.sin(ang) * R;
    return `<span class="seat" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%"><span class="seat-in" style="--mc:${m.color}">${m.avatar === 'mascot' ? mascotSVG() : esc(m.emoji)}</span></span>`;
  }).join('');
  return `<div class="table-scene" aria-hidden="true">
    <div class="table-orbit"></div>
    <div class="table-disc">${mascotSVG()}<span class="table-tag">SYNCROOM</span></div>
    ${html}
  </div>`;
}

function welcomeHTML() {
  const starters = [
    { icon: 'spark', text: '신제품 출시 아이디어 좀 모아줘' },
    { icon: 'notes', text: '이번 주 팀 프로젝트 일정 잡아줘' },
    { icon: 'edit', text: '블로그 글 제목 5개만 뽑아줘' },
    { icon: 'sun', text: '주말 계획 짜줘' },
  ];
  return `<div class="welcome">
    ${roundTableHTML()}
    <h2 class="welcome-title">원탁에 <em>${members.length}명의 AI 팀원</em>이 앉아 있어요</h2>
    <p class="welcome-sub">안건을 던지면 팀장이 먼저 받아요. <b>@모두</b>를 붙이거나 <b>릴레이 회의</b>를 누르면 팀원들이 앞사람 발언을 읽고 차례로 토론·교차 검수해요.</p>
    <div class="starter-grid">
      ${starters.map(s => `<button class="starter" data-starter="${esc(s.text)}"><span class="st-ico"><svg class="ic"><use href="#i-${s.icon}"/></svg></span><span>${esc(s.text)}</span><svg class="ic st-arrow"><use href="#i-arrow-right"/></svg></button>`).join('')}
    </div>
    <p class="welcome-note">지금은 <b>체험(데모) 모드</b>로 키 없이도 대화를 굴려볼 수 있어요 · <button class="link-btn" data-goto="api">무료 API 키 연결하기</button> · <button class="link-btn" data-onboard-replay type="button">처음 안내 다시 보기</button></p>
  </div>`;
}

function scrollBottom() {
  const box = $('#messages');
  requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

function isNearBottom() {
  const box = $('#messages');
  if (!box) return true;
  return box.scrollHeight - box.scrollTop - box.clientHeight < 140;
}
function showNewMsgPill(n) {
  unreadCount = n;
  const p = $('#newMsgPill');
  if (!p) return;
  p.hidden = false;
  p.innerHTML = `<span>새 메시지 ${n}개</span> ↓`;
}
function clearNewMsgPill() {
  unreadCount = 0;
  const p = $('#newMsgPill');
  if (p) p.hidden = true;
}

function renderMessages(scroll = true) {
  const room = activeRoom();
  const box = $('#messages');
  if (!room.messages.length && !typing) {
    box.innerHTML = welcomeHTML();
  } else {
    const names = memberNames();
    box.innerHTML = `<div class="msg-list" id="msgList">${room.messages.map(m => messageHTML(m, names)).join('')}</div>`;
    if (typing) setTyping(typing);
  }
  if (scroll) { scrollBottom(); clearNewMsgPill(); }
}

function ensureList() {
  const box = $('#messages');
  let list = box.querySelector('#msgList');
  if (!list) {
    box.innerHTML = `<div class="msg-list" id="msgList"></div>`;
    list = $('#msgList');
    list.innerHTML = activeRoom().messages.map(m => messageHTML(m, memberNames())).join('');
  }
  return list;
}

function setTyping(member) {
  typing = member || null;
  const existing = $('#typingRow');
  if (existing) existing.remove();
  if (!typing) return;
  const list = ensureList();
  list.insertAdjacentHTML('beforeend', typingHTML(typing));
  scrollBottom();
}

function pushMessage(m, opts = {}) {
  const room = activeRoom();
  room.messages.push(m);
  room.updatedAt = Date.now();
  saveRooms(rooms);
  const box = $('#messages');
  const list = box.querySelector('#msgList');
  const stick = opts.stick !== undefined ? opts.stick : isNearBottom();
  if (!list) {
    renderMessages(true);
  } else {
    const tr = $('#typingRow');
    const html = messageHTML(m, memberNames());
    if (tr) tr.insertAdjacentHTML('beforebegin', html); else list.insertAdjacentHTML('beforeend', html);
    const nodes = [...list.querySelectorAll('.msg:not(.typing)')];
    nodes.forEach(n => n.classList.remove('is-new'));
    nodes[nodes.length - 1]?.classList.add('is-new');
    if (stick) { scrollBottom(); clearNewMsgPill(); }
    else if (opts.countUnread !== false) showNewMsgPill(unreadCount + 1);
  }
  renderSidebar();
  if (currentView === 'squad') renderSquad();
  updateChatHeader();
  cloudQueuePush();
}

// ═══════════════════════════════════════════════════════════
//  Composer · mentions · quote
// ═══════════════════════════════════════════════════════════
function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 168) + 'px';
}

function updateComposerState() {
  const ta = $('#input'), btn = $('#sendBtn');
  if (!ta || !btn) return;
  const hasText = ta.value.trim().length > 0;
  btn.disabled = busy || !hasText;
  btn.classList.toggle('busy', busy && hasText);
  btn.title = busy ? '응답을 기다리는 중…' : '보내기';
}

function updateBusyUI() {
  const ta = $('#input');
  const relayBtn = $('#relayBtn');
  if (relayBtn) relayBtn.disabled = busy;
  if (ta) ta.placeholder = relay ? '릴레이 회의가 진행 중이에요… (중단을 누르면 멈춰요)'
    : busy ? '팀원이 답하는 중이에요…' : (ta.dataset.placeholder || '안건을 적어보세요 · @이름으로 지목');
  updateComposerState();
  renderRelayBanner();
}

function renderRelayBanner() {
  const banner = $('#relayBanner');
  if (!banner) return;
  if (!relay) { banner.hidden = true; return; }
  banner.hidden = false;
  $('#relayBannerText').textContent = relay.cancelled ? '릴레이 회의를 멈추는 중…' : `릴레이 회의 진행 중 · ${Math.min(Math.max(relay.step, 1), relay.total)}/${relay.total}`;
  $('#relayBar').style.width = `${Math.round((relay.done / Math.max(1, relay.total)) * 100)}%`;
}

function renderQuoteBar() {
  const bar = $('#quoteBar');
  if (!bar) return;
  if (!currentQuote) { bar.hidden = true; return; }
  bar.hidden = false;
  $('#quoteAuthor').textContent = currentQuote.author;
  $('#quoteSnippet').textContent = clip(stripMd(currentQuote.text), 90);
}

function hideMention() {
  mentionState.open = false;
  mentionState.items = [];
  const pop = $('#mentionPop');
  if (pop) pop.hidden = true;
}

function updateMention() {
  const ta = $('#input');
  const pos = ta.selectionStart ?? ta.value.length;
  const before = ta.value.slice(0, pos);
  const m = before.match(/(^|\s)@([^\s@]{0,12})$/);
  if (!m) { hideMention(); return; }
  const q = m[2];
  const tokenStart = pos - q.length - 1;
  const items = [];
  if (q === '' || '모두'.startsWith(q) || 'all'.startsWith(q.toLowerCase())) {
    items.push({ type: 'all', name: '모두', role: '전원 릴레이 토론', color: '#FFD166' });
  }
  for (const mb of members) {
    if (mb.name.toLowerCase().includes(q.toLowerCase())) items.push({ type: 'member', id: mb.id, name: mb.name, role: mb.role, emoji: mb.emoji, avatar: mb.avatar, color: mb.color });
  }
  for (const b of extBots) {
    if (b.status === 'revoked') continue;
    if (String(b.name || '').toLowerCase().includes(q.toLowerCase())) items.push({ type: 'ext', id: b.id, name: b.name, role: '외부 AI', emoji: b.emoji, avatar: 'emoji', color: b.color });
  }
  if (!items.length) { hideMention(); return; }
  mentionState = { open: true, items, sel: 0, tokenStart, tokenEnd: pos };
  renderMention();
}

function renderMention() {
  const pop = $('#mentionPop');
  if (!mentionState.open) { pop.hidden = true; return; }
  pop.innerHTML = `<div class="mp-head">MENTION · ↑↓ 이동 · Enter 확인</div>` + mentionState.items.map((it, i) => {
    const isAll = it.type === 'all';
    const av = isAll ? '📣' : it.avatar === 'mascot' ? mascotSVG() : esc(it.emoji || '🙂');
    return `<button type="button" class="mp-item ${i === mentionState.sel ? 'is-sel' : ''} ${isAll ? 'mp-all' : ''} ${it.type === 'ext' ? 'mp-ext' : ''}" role="option" data-mp="${i}">
      <span class="mp-av" style="--mc:${it.color || '#4D93FF'}">${av}</span>
      <span class="mp-name">@${esc(it.name)}</span>
      <span class="mp-role">${esc(it.role || '')}</span>
    </button>`;
  }).join('');
  pop.hidden = false;
}

function applyMention(i) {
  const ta = $('#input');
  const st = mentionState;
  const it = st.items[i];
  if (!it) return;
  const v = ta.value;
  const insert = `@${it.name} `;
  ta.value = v.slice(0, st.tokenStart) + insert + v.slice(st.tokenEnd);
  const caret = st.tokenStart + insert.length;
  hideMention();
  ta.focus();
  ta.setSelectionRange(caret, caret);
  autoGrow(ta);
  updateComposerState();
}

function resolveTargets(text) {
  if (/@(?:모두|전원)|@(?:all|everyone)(?![A-Za-z])/i.test(text)) return { type: 'all' };
  const mentioned = members.filter(m => new RegExp('@' + escapeRegExp(m.name) + '(?![가-힣A-Za-z0-9_])').test(text));
  if (mentioned.length) return { type: 'some', members: mentioned };
  const extMentioned = extBots.filter(b => b.status !== 'revoked' && new RegExp('@' + escapeRegExp(b.name) + '(?![가-힣A-Za-z0-9_])').test(text));
  if (extMentioned.length) return { type: 'ext', bots: extMentioned };
  return { type: 'default' };
}

function deriveTitle(text) {
  const t = stripMd(String(text).replace(/@[^\s@]+/g, '')).trim();
  if (!t) return '새 회의';
  return t.length > 24 ? t.slice(0, 24) + '…' : t;
}

// ═══════════════════════════════════════════════════════════
//  Send pipeline · relay
// ═══════════════════════════════════════════════════════════
function onSendClick() {
  const ta = $('#input');
  const text = ta.value.trim();
  if (busy) { toast('지금 팀원이 답하는 중이에요. 잠시만 기다려 주세요'); return; }
  if (!text) return;
  ta.value = '';
  autoGrow(ta);
  hideMention();
  updateComposerState();
  onUserSend(text);
}

async function onUserSend(text) {
  if (busy) return;
  const room = activeRoom();
  const clean = text.trim();
  if (!clean) return;

  if (room.messages.filter(m => m.kind === 'user').length === 0) room.title = deriveTitle(clean);
  pushMessage({ id: uid('m'), kind: 'user', text: clean, ts: nowTs(), quote: currentQuote ? { ...currentQuote } : null });
  currentQuote = null;
  renderQuoteBar();

  const targets = resolveTargets(clean);
  if (targets.type === 'all') {
    await runRelayFlow({ participants: members.map(m => m.id), summarize: true, agenda: null });
  } else if (targets.type === 'some') {
    busy = true; updateBusyUI();
    try {
      for (const m of targets.members) {
        await respondAs(m, 'mention', { lastUserText: clean });
      }
    } finally {
      busy = false; updateBusyUI();
    }
  } else if (targets.type === 'ext') {
    toast(`${targets.bots.map(b => b.name).join(', ')}에게 보냈어요 — 외부 AI는 1분 안에 답장해요`);
  } else {
    const leader = getLeader();
    if (leader) {
      busy = true; updateBusyUI();
      try { await respondAs(leader, 'normal', { lastUserText: clean }); }
      finally { busy = false; updateBusyUI(); }
    }
  }
}

async function runRelayFlow({ participants, summarize, agenda }) {
  if (busy) { toast('이미 응답을 기다리는 중이에요'); return; }
  if (!members.length) { toast('스쿼드에 팀원이 없어요. AI 스쿼드에서 팀원을 추가해 주세요'); return; }
  const room = activeRoom();

  if (agenda) {
    const ag = agenda.trim();
    if (ag) {
      const last = [...room.messages].reverse().find(m => m.kind === 'user');
      if (!last || last.text !== ag) {
        currentQuote = null; renderQuoteBar();
        if (room.messages.filter(m => m.kind === 'user').length === 0) room.title = deriveTitle(ag);
        pushMessage({ id: uid('m'), kind: 'user', text: ag, ts: nowTs(), quote: null });
      }
    }
  }

  const list = [];
  for (const id of participants) { const m = members.find(x => x.id === id); if (m) list.push(m); }
  const leader = getLeader();
  const doSummary = !!summarize && !!leader;
  const total = list.length + (doSummary ? 1 : 0);
  if (!total) { toast('발언할 팀원을 한 명 이상 골라 주세요'); return; }

  busy = true;
  relay = { running: true, total, step: 0, done: 0, cancelled: false };
  updateBusyUI();

  try {
    let i = 0;
    for (const m of list) {
      if (!relay.running) break;
      relay.step = ++i;
      renderRelayBanner();
      await respondAs(m, 'relay', { lastUserText: lastUserText(room) });
      relay.done = i;
      renderRelayBanner();
    }
    if (relay.running && doSummary) {
      relay.step = total;
      renderRelayBanner();
      await respondAs(leader, 'summary', { lastUserText: lastUserText(room) });
      relay.done = total;
    }
  } finally {
    const cancelled = relay?.cancelled;
    relay = null; busy = false;
    updateBusyUI();
    if (cancelled) toast('릴레이 회의를 중단했어요');
  }
}

function stopRelay() {
  if (!relay) return;
  relay.cancelled = true;
  relay.running = false;
  try { abortCtrl?.abort(); } catch { /* ignore */ }
  renderRelayBanner();
}

function buildDemoHistory(room) {
  return room.messages.filter(m => ['user', 'ai', 'external_bot'].includes(m.kind)).slice(-16).map(m => {
    if (m.kind === 'user') return { kind: 'user', name: '나', text: m.text };
    const mm = members.find(x => x.id === m.authorId);
    return { kind: 'ai', name: m.authorName, role: m.authorRole, isLeader: !!mm?.isLeader, text: m.text };
  });
}
function buildProviderHistory(room) {
  return room.messages.filter(m => ['user', 'ai', 'external_bot'].includes(m.kind)).slice(-18).map(m => {
    if (m.kind === 'user') return { kind: 'user', text: m.text, quote: m.quote };
    return { kind: 'ai', name: m.authorName, role: m.authorRole, text: m.text, quote: m.quote };
  });
}

async function respondAs(member, mode = 'normal', opts = {}) {
  const room = activeRoom();
  const live = memberLive(member);
  setTyping(member);

  try {
    let result;
    if (!live) {
      await sleep(620 + Math.random() * 420);
      if (relay && !relay.running) return;
      const history = buildDemoHistory(room);
      result = {
        text: demoReply({ member, history, mode, lastUserText: opts.lastUserText || lastUserText(room), relay: relay ? { i: relay.step, total: relay.total } : null }),
        demo: true, model: member.model,
      };
    } else {
      abortCtrl = new AbortController();
      const history = buildProviderHistory(room);
      const res = await generateReply({
        member, settings, history, mode,
        relay: relay ? { i: relay.step, total: relay.total } : null,
        lastUserText: opts.lastUserText || lastUserText(room),
        signal: abortCtrl.signal,
      });
      result = { text: res.text, demo: false, model: res.model };
    }
    const text = (result.text || '').trim();
    if (!text) throw new Error('빈 응답이 돌아왔어요. 다시 시도해 주세요.');

    stats[member.id] = { responses: (stats[member.id]?.responses || 0) + 1 };
    saveStats(stats);

    setTyping(null);
    pushMessage({
      id: uid('m'), kind: 'ai', authorId: member.id, authorName: member.name, authorEmoji: member.emoji,
      authorColor: member.color, authorRole: member.role, avatar: member.avatar,
      text, ts: nowTs(),
      meta: {
        provider: member.provider, model: result.model || member.model, demo: !!result.demo,
        relay: relay ? { i: relay.step, total: relay.total } : null,
        summary: mode === 'summary', mode,
      },
    });
  } catch (err) {
    setTyping(null);
    if (err?.name === 'AbortError') return;
    pushMessage({
      id: uid('m'), kind: 'error', ts: nowTs(), authorId: member.id,
      title: `${member.name} 응답 실패`,
      text: err?.message || '알 수 없는 오류가 발생했어요.',
      detail: err?.detail || '',
    });
  } finally {
    abortCtrl = null;
  }
}

// ═══════════════════════════════════════════════════════════
//  Modals · toast
// ═══════════════════════════════════════════════════════════
function openModal(html, { wide = false } = {}) {
  const r = $('#modalRoot');
  if (modalCloseHook) { const h = modalCloseHook; modalCloseHook = null; try { h(); } catch { /* ignore */ } }
  r.innerHTML = `<div class="modal-scrim" data-close-modal></div><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  r.classList.add('open');
  setTimeout(() => {
    const first = r.querySelector('input:not([type="checkbox"]), textarea, select');
    first?.focus({ preventScroll: true });
  }, 80);
}
function closeModal() {
  const r = $('#modalRoot');
  r.classList.remove('open');
  r.innerHTML = '';
  if (modalCloseHook) { const h = modalCloseHook; modalCloseHook = null; try { h(); } catch { /* ignore */ } }
}
const modalOpen = () => $('#modalRoot').classList.contains('open');

function confirmModal({ title, desc, okLabel = '확인', danger = true, onOk }) {
  openModal(`<div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body"><p style="margin:0;color:var(--text-2);font-size:13.5px;line-height:1.65">${esc(desc)}</p></div>
    <div class="modal-foot"><button class="btn ghost" type="button" data-close-modal>취소</button><button class="btn ${danger ? 'danger' : 'primary'}" type="button" id="confirmOk">${esc(okLabel)}</button></div>`);
  $('#confirmOk').onclick = () => { closeModal(); onOk?.(); };
}

function toast(msg) {
  const root = $('#toastRoot');
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<svg class="ic"><use href="#i-spark"/></svg><span>${esc(msg)}</span>`;
  root.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 240); }, 2500);
}

async function copyText(text) {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ═══════════════════════════════════════════════════════════
//  Meeting notes
// ═══════════════════════════════════════════════════════════
function buildNotesMarkdown(room) {
  const lines = [];
  const t0 = room.createdAt, t1 = room.messages[room.messages.length - 1]?.ts || t0;
  const participants = [...new Set(room.messages.filter(m => m.kind === 'ai').map(m => m.authorName).filter(Boolean))];
  lines.push(`# ⚡ SyncRoom 회의록 — ${room.title}`, '');
  lines.push(`- **일시**: ${fmtDateTime(t1)}${room.messages.length ? ` (시작 ${fmtDateTime(t0)})` : ''}`);
  lines.push(`- **참여**: 나${participants.length ? ', ' + participants.join(', ') : ''}`);
  lines.push(`- **발언 수**: ${room.messages.filter(m => m.kind !== 'error').length}개`, '', '---', '');
  for (const m of room.messages) {
    if (m.kind === 'error') continue;
    if (m.kind === 'user') {
      lines.push(`### 👤 나 · ${fmtTime(m.ts)}`, '');
      if (m.quote) lines.push(`> 인용 — ${m.quote.author}: “${clip(stripMd(m.quote.text), 120)}”`, '');
      lines.push(m.text, '');
    } else {
      const chip = m.meta?.demo ? ' · 데모' : '';
      lines.push(`### ${m.authorEmoji || '🤖'} ${m.authorName}${m.authorRole ? ' · ' + m.authorRole : ''} · ${fmtTime(m.ts)}${chip}`, '');
      if (m.meta?.summary) lines.push('> 최종 요약', '');
      if (m.quote) lines.push(`> 인용 — ${m.quote.author}: “${clip(stripMd(m.quote.text), 120)}”`, '');
      lines.push(m.text, '');
    }
  }
  lines.push('---', '', `_SyncRoom으로 생성 · ${fmtDateTime(Date.now())}_`);
  return lines.join('\n');
}

function openNotesModal() {
  const room = activeRoom();
  const visible = room.messages.filter(m => m.kind !== 'error').length;
  if (!visible) { toast('아직 회의록으로 만들 대화가 없어요'); return; }
  const md = buildNotesMarkdown(room);
  openModal(`<div class="modal-head"><div><h3>회의록</h3><p>${esc(room.title)} · 메시지 ${visible}개</p></div><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body"><div class="notes-preview md">${renderMarkdown(md)}</div></div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" id="notesCopyBtn"><svg class="ic"><use href="#i-copy"/></svg>Markdown 복사</button>
      <button class="btn gold" type="button" id="notesDlBtn"><svg class="ic"><use href="#i-download"/></svg>.md 다운로드</button>
    </div>`, { wide: true });
  $('#notesCopyBtn').onclick = async () => {
    const ok = await copyText(md);
    toast(ok ? '회의록 Markdown을 복사했어요' : '복사에 실패했어요. 미리보기를 길게 눌러 복사해 주세요');
  };
  $('#notesDlBtn').onclick = () => {
    const slug = (room.title || 'syncroom').replace(/[^\w가-힣]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'syncroom';
    downloadText(`syncroom-${slug}-${stamp()}.md`, md);
    toast('회의록을 .md 파일로 내보냈어요');
  };
}

// ═══════════════════════════════════════════════════════════
//  Relay meeting modal
// ═══════════════════════════════════════════════════════════
function openRelayModal() {
  if (busy) { toast('지금 응답을 기다리는 중이에요'); return; }
  const room = activeRoom();
  const lastUser = lastUserText(room);
  const leader = getLeader();
  openModal(`<div class="modal-head"><div><h3>릴레이 회의 시작</h3><p>팀원들이 앞사람 발언을 읽고 차례로 토론·교차 검수해요.</p></div><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="form-field">
        <label for="relayAgenda">논의할 안건 <span style="color:var(--text-3);font-weight:500">(비워두면 지금 대화를 이어서 토론해요)</span></label>
        <textarea id="relayAgenda" maxlength="600" placeholder="예: 이번 주 팀 프로젝트 일정을 어떻게 잡을까?">${esc(lastUser)}</textarea>
      </div>
      <div class="form-field">
        <span class="form-label">발언할 팀원 <span style="color:var(--text-3);font-weight:500">(스쿼드 순서대로 발언)</span></span>
        <div class="check-list" id="relayMembers">
          ${members.map(m => `<label class="check-item" style="--mc:${m.color}"><input type="checkbox" value="${m.id}" checked><span class="ci-av">${m.avatar === 'mascot' ? mascotSVG() : esc(m.emoji)}</span><span><span class="ci-name">${esc(m.name)}</span> <span class="ci-role">${esc(m.role || '')}</span></span><span class="ci-order">${m.isLeader ? '진행' : ''}</span></label>`).join('')}
        </div>
      </div>
      <label class="check-toggle"><input type="checkbox" id="relaySummary" checked><span>마지막에 <b>${esc(josa(leader.name, '이가'))}</b> 최종 회의록 요약 작성</span></label>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close-modal>취소</button>
      <button class="btn gold" type="button" id="relayGoBtn"><svg class="ic"><use href="#i-spark"/></svg>회의 시작</button>
    </div>`);
  $('#relayGoBtn').onclick = () => {
    const parts = $$('#relayMembers input:checked').map(i => i.value);
    const summarize = $('#relaySummary').checked;
    const agenda = $('#relayAgenda').value.trim();
    if (!parts.length && !summarize) { toast('발언할 팀원을 한 명 이상 골라 주세요'); return; }
    closeModal();
    runRelayFlow({ participants: parts, summarize, agenda });
  };
}

// ═══════════════════════════════════════════════════════════
//  Squad view
// ═══════════════════════════════════════════════════════════
function renderSquad() {
  const grid = $('#squadGrid');
  if (!grid) return;
  grid.innerHTML = members.map(squadCardHTML).join('');
  $('#sbSquadCount').textContent = members.length;
  const hint = $('#squadCountHint'); if (hint) hint.textContent = `${members.length}명`;
  renderExtPresets();
  renderApiPresets();
  renderExtBotList();
}

// ═══════════════════════════════════════════════════════════
//  v2.1 — 원클릭 AI 연결 (외부 AI 1분 소환 · 무료 API AI 영입)
// ═══════════════════════════════════════════════════════════
function timeAgo(isoStr) {
  if (!isoStr) return '—';
  const t = typeof isoStr === 'number' ? isoStr : Date.parse(isoStr);
  if (!Number.isFinite(t)) return '—';
  const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (sec < 45) return '방금 전';
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}분 전`;
  return fmtTime(t);
}
function botState(b) {
  if (!b) return 'unknown';
  if (b.status === 'revoked') return 'revoked';
  if (b.last_seen_at || b.last_reply_at) return 'connected';
  return 'waiting';
}
const botStateLabel = (st) => (st === 'connected' ? '연결됨' : st === 'revoked' || st === 'invalid' ? '끊김' : '대기 중');

function renderExtPresets() {
  const host = $('#extPresetGrid');
  if (!host) return;
  host.innerHTML = EXT_PRESETS.map(p => `<button class="oc-card oc-ext" type="button" data-summon-preset="${p.id}" style="--mc:${p.color}">
      <span class="oc-ava" aria-hidden="true">${p.emoji}</span>
      <span class="oc-info">
        <span class="oc-name-row"><b>${esc(p.name)}</b><span class="oc-role">${esc(p.role)}</span></span>
        <span class="oc-desc">${esc(p.where)}</span>
      </span>
      <span class="oc-cta">${p.custom ? '만들기' : '소환 문구 복사'}<svg class="ic"><use href="#i-arrow-right"/></svg></span>
    </button>`).join('');
}

function presetMember(preset) {
  const re = new RegExp('^' + escapeRegExp(preset.name) + '\\d*$');
  return members.find(m => m.preset === preset.id || re.test(m.name));
}
function presetJoined(preset) { return !!presetMember(preset); }
function uniqueMemberName(base) {
  if (!members.some(m => m.name === base)) return base;
  let i = 2;
  while (members.some(m => m.name === base + i)) i++;
  return base + i;
}

function renderApiPresets() {
  const host = $('#apiPresetGrid');
  if (!host) return;
  host.innerHTML = API_PRESETS.map(p => {
    const prov = PROVIDERS[p.provider];
    const hasKey = !!keyOf(p.provider);
    const joined = presetJoined(p);
    return `<article class="oc-card oc-api ${joined ? 'is-joined' : ''}" data-add-preset="${p.id}" role="button" tabindex="0" style="--mc:${p.color};--pc:${prov.color}" aria-label="${esc(p.title)} ${joined ? '편집' : '원클릭 합류'}">
      <span class="oc-ava" aria-hidden="true">${p.emoji}</span>
      <span class="oc-info">
        <span class="oc-name-row"><b>${esc(p.title)}</b></span>
        <span class="oc-desc">${esc(p.desc)}</span>
        <span class="oc-tags"><span class="oc-mini pc"><i class="pdot" style="--pc:${prov.color}"></i> ${prov.short}</span><span class="oc-mini ${hasKey ? 'key-ok' : 'key-off'}">${hasKey ? '무료 키 연결됨' : '무료 키 필요'}</span>${joined ? '<span class="oc-mini joined">합류됨</span>' : ''}</span>
      </span>
      <span class="oc-cta">${joined ? '편집' : '원클릭 합류'}<svg class="ic"><use href="#i-arrow-right"/></svg></span>
    </article>`;
  }).join('');
}

function addApiPreset(preset) {
  const joined = presetMember(preset);
  if (joined) { openMemberModal(joined.id); return; }
  const prov = PROVIDERS[preset.provider];
  const name = uniqueMemberName(preset.name);
  const hasKey = !!keyOf(preset.provider);
  const live = !settings.forceDemo && hasKey;
  const m = {
    id: uid('m'), createdAt: Date.now(), preset: preset.id, name,
    emoji: preset.emoji, color: preset.color, avatar: 'emoji', isLeader: !members.some(x => x.isLeader),
    role: preset.role, tagline: preset.tagline, provider: preset.provider,
    model: hasKey ? ((settings.providers[preset.provider]?.model || '').trim() || prov.defaultModel) : prov.defaultModel,
    prompt: preset.prompt,
  };
  members.push(m);
  saveMembers(members);
  cloudQueuePush();
  renderSquad(); updateChatHeader(); renderSidebar();
  if (!activeRoom().messages.length) renderMessages(false);
  if (live) toast(`${name}${josa(name, '을를')} 스쿼드에 합류시켰어요 — 채팅방에서 @${name}으로 불러 보세요`);
  else {
    guideTab = preset.provider; saveGuideTab(guideTab);
    toast(`${name} 합류 완료! ${prov.short} 무료 키를 연결하면 실제 AI로 답해요 (지금은 데모로 답해요)`);
  }
}

async function loadExtBots({ silent = false } = {}) {
  const host = $('#extBotList');
  if (!cloud.user) { extBots = []; renderExtBotList(); return; }
  try {
    extBots = await cloudApi.listBots(activeRoomId);
    renderExtBotList();
  } catch (err) {
    if (!silent && host) host.innerHTML = `<p class="form-err">${esc(err?.message || String(err))}</p>`;
  }
}

function botRowHTML(b) {
  const st = botState(b);
  const meta = st === 'connected'
    ? `마지막 확인 ${esc(timeAgo(b.last_seen_at || b.last_reply_at))}${b.last_reply_at ? ` · 마지막 답장 ${esc(timeAgo(b.last_reply_at))}` : ''}`
    : st === 'revoked' ? '열쇠가 중지됐어요. 새 소환 문구를 만들어 다시 붙여넣으세요.'
    : '아직 첫 확인 전이에요. 보통 1분 안에 연결돼요.';
  return `<div class="ext-bot ${st}" style="--mc:${esc(b.color || '#A78BFA')}">
    <span class="eb-emoji" aria-hidden="true">${esc(b.emoji || '🤖')}</span>
    <div class="eb-main">
      <div class="eb-title"><b>${esc(b.name)}</b><span class="eb-role">${esc(b.role || '외부 AI')}</span><span class="oc-chip ${st}">${botStateLabel(st)}</span></div>
      <div class="eb-meta">${meta} · 열쇠 <code>${esc(b.token_prefix || 'sr_bot_')}…</code></div>
      <div class="eb-actions">
        <button class="btn tiny ghost" type="button" data-bot-check="${esc(b.id)}"><svg class="ic"><use href="#i-refresh"/></svg>연결 확인 (/me)</button>
        ${st === 'connected' ? `<button class="btn tiny ghost" type="button" data-bot-test="${esc(b.id)}"><svg class="ic"><use href="#i-chat"/></svg>테스트 메시지</button>` : ''}
        ${st !== 'revoked' ? `<button class="btn tiny ghost danger-text" type="button" data-bot-revoke="${esc(b.id)}"><svg class="ic"><use href="#i-unlink"/></svg>연결 끊기</button>` : ''}
        <button class="icon-btn sm" type="button" data-bot-delete="${esc(b.id)}" title="연결 기록 삭제" aria-label="연결 기록 삭제"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
    </div>
  </div>`;
}

function renderExtBotList() {
  const host = $('#extBotList');
  if (!host) return;
  const cnt = $('#extBotCount');
  if (cnt) cnt.textContent = cloud.user && extBots.length ? `${extBots.filter(b => b.status !== 'revoked').length}개 연결` : '';
  if (!cloud.user) {
    host.innerHTML = `<div class="ext-empty"><svg class="ic"><use href="#i-lock"/></svg><span>로그인하면 이 회의실에 연결된 외부 AI가 여기에 표시돼요. 로그인 없이도 아래 무료 API AI 영입은 바로 쓸 수 있어요.</span><button class="btn tiny primary" type="button" data-open-auth>로그인</button></div>`;
    return;
  }
  if (!extBots.length) {
    host.innerHTML = `<p class="ext-empty-text">아직 연결된 외부 AI가 없어요. 위 카드를 누르면 1분 소환 문구가 만들어져요.</p>`;
    return;
  }
  host.innerHTML = extBots.map(botRowHTML).join('');
}

async function startSummon(preset) {
  if (!preset) return;
  if (preset.custom) { openCustomSummonModal(); return; }
  if (!cloud.user) { pendingSummon = preset; toast('외부 AI를 부르려면 클라우드 로그인이 필요해요 (게스트로도 1초면 돼요)'); openAuthModal(); return; }
  await createAndShowSummon(preset);
}

async function createAndShowSummon(preset, { name, role } = {}) {
  const finalName = String(name || preset.name || '외부 AI').trim().slice(0, 40);
  const finalRole = String(role || preset.role || '외부 AI 팀원').trim().slice(0, 80);
  const btn = $(`[data-summon-preset="${preset.id}"]`);
  btn?.classList.add('is-loading');
  try {
    await pushCloudNow();
    const res = await cloudApi.createBot(activeRoom().id, { name: finalName, role: finalRole, emoji: preset.emoji || '🤖', color: preset.color || '#A78BFA' });
    if (!res?.token || !res?.bot) throw new Error('소환 문구를 만들지 못했어요.');
    botTokens.set(res.bot.id, res.token);
    const room = activeRoom();
    const prompt = cloudApi.buildSummonPrompt({ bot: res.bot, token: res.token, roomTitle: room.title });
    const copied = await copyText(prompt);
    await loadExtBots({ silent: true });
    openSummonCardModal({ bot: res.bot, prompt, preset, copied });
    toast(copied ? `소환 문구를 복사했어요 — ${preset.where}` : '소환 문구를 만들었어요. 아래에서 복사해 주세요');
  } catch (err) {
    toast('소환 문구를 만들지 못했어요: ' + (err?.message || err));
  } finally {
    $(`[data-summon-preset="${preset.id}"]`)?.classList.remove('is-loading');
  }
}

function openCustomSummonModal() {
  if (!cloud.user) { pendingSummon = EXT_PRESETS.find(p => p.custom); toast('외부 AI를 부르려면 클라우드 로그인이 필요해요 (게스트로도 1초면 돼요)'); openAuthModal(); return; }
  openModal(`<div class="modal-head"><div><span class="eyebrow">ONE-CLICK CONNECT</span><h3>커스텀 에이전트 소환</h3><p>이름과 맡길 일을 정하면 1분 소환 문구를 만들어 드려요.</p></div><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="form-field" style="flex:1 1 180px"><label for="customName">AI 이름</label><input id="customName" type="text" maxlength="40" value="" placeholder="예: 리서처" autocomplete="off"></div>
        <div class="form-field" style="flex:1 1 220px"><label for="customRole">역할</label><input id="customRole" type="text" maxlength="80" value="" placeholder="예: 시장조사 · 리스크 검토" autocomplete="off"></div>
      </div>
      <div class="oc-guide-box"><b>어디에 붙여넣나요?</b><p>외부 HTTP 요청을 보낼 수 있는 <b>실행 가능한 프라이빗 채팅창</b>(코드 실행·에이전트 세션)에 붙여넣으세요. 일반 웹 챗은 자동 연결되지 않아요.</p></div>
      <p class="form-err" id="customErr" hidden></p>
    </div>
    <div class="modal-foot"><button class="btn ghost" type="button" data-close-modal>취소</button><button class="btn primary" type="button" id="customGo"><svg class="ic"><use href="#i-spark"/></svg>소환 문구 만들기</button></div>`, { wide: true });
  $('#customGo').onclick = () => {
    const name = $('#customName').value.trim();
    const role = $('#customRole').value.trim();
    if (!name) { const e = $('#customErr'); e.hidden = false; e.textContent = 'AI 이름을 입력해 주세요.'; return; }
    const base = EXT_PRESETS.find(p => p.custom);
    const preset = { ...base, name, role: role || '외부 AI 팀원', where: '실행 가능한 프라이빗 채팅창에 붙여넣기' };
    closeModal();
    createAndShowSummon(preset, { name, role: preset.role });
  };
}

function openSummonCardModal({ bot, prompt, preset, copied }) {
  summonCtx = { bot, prompt, preset, copied: !!copied, state: 'waiting', message: '', busy: false };
  openModal(`<div class="modal-head">
      <div><span class="eyebrow">ONE-CLICK CONNECT · 1분 소환</span><h3>${esc(bot.emoji || '🤖')} ${esc(bot.name)} 소환 문구가 준비됐어요</h3><p>문구 하나만 붙여넣으면 회의에 합류해요.</p></div>
      <button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button>
    </div>
    <div class="modal-body">
      <div class="oc-warn" role="note"><svg class="ic"><use href="#i-warn"/></svg><span><b>이 문구는 다시 볼 수 없어요.</b> 복사했는지 확인한 뒤 닫아 주세요.${copied ? ' <em>✓ 클립보드에 복사했어요</em>' : ''}</span></div>
      <div class="oc-prompt-wrap"><textarea id="ocPrompt" readonly spellcheck="false" aria-label="소환 문구">${esc(prompt)}</textarea></div>
      <div class="oc-guide">
        <div class="oc-guide-title"><svg class="ic"><use href="#i-arrow-right"/></svg>${esc(preset.where || '실행 가능한 프라이빗 채팅창에 붙여넣기')}</div>
        <ol class="oc-steps">${(preset.guide || []).map((g, i) => `<li><span class="step-n">${i + 1}</span><div>${esc(g)}</div></li>`).join('')}</ol>
        ${preset.note ? `<p class="oc-guide-note">${esc(preset.note)}</p>` : ''}
      </div>
      <div id="ocStatus" class="oc-status" aria-live="polite"></div>
      <p class="form-hint oc-token-note"><svg class="ic"><use href="#i-lock"/></svg><span>소환 문구에는 이 방에서만 쓰는 연결 열쇠가 들어 있어요(<code>${esc(bot.token_prefix || 'sr_bot_')}…</code>). 다른 사람에게 보내지 마세요. [연결 끊기]를 누르면 열쇠는 바로 못 쓰게 돼요.</span></p>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close-modal>닫기</button>
      <button class="btn primary" type="button" id="ocCopyBtn"><svg class="ic"><use href="#i-copy"/></svg>소환 문구 복사</button>
    </div>`, { wide: true });
  renderSummonStatus();
  const copyBtn = $('#ocCopyBtn');
  if (copyBtn) copyBtn.onclick = async () => {
    if (!summonCtx) return;
    const ok = await copyText(summonCtx.prompt);
    toast(ok ? '소환 문구를 복사했어요' : '복사에 실패했어요. 문구를 길게 눌러 복사해 주세요');
  };
  modalCloseHook = () => { clearInterval(summonPollTimer); summonPollTimer = null; summonCtx = null; };
  clearInterval(summonPollTimer);
  summonPollTimer = setInterval(async () => {
    if (!summonCtx) { clearInterval(summonPollTimer); return; }
    const id = summonCtx.bot.id;
    const before = summonCtx.state;
    await loadExtBots({ silent: true });
    if (!summonCtx) return;
    const b = extBots.find(x => x.id === id);
    if (!b) return;
    const st = botState(b);
    summonCtx.bot = { ...summonCtx.bot, ...b };
    if (st !== before) {
      summonCtx.state = st;
      summonCtx.message = '';
      if (st === 'connected') toast(`연결됐어요! ${b.name}${josa(b.name, '이가')} 들어왔어요`);
      renderSummonStatus();
    }
  }, 4000);
}

function renderSummonStatus() {
  const host = $('#ocStatus');
  if (!host || !summonCtx) return;
  const { bot } = summonCtx;
  const st = summonCtx.state || 'waiting';
  const msg = summonCtx.message || (
    st === 'connected' ? `연결됐어요! ${bot.name}${josa(bot.name, '이가')} 들어왔어요. (마지막 확인: ${timeAgo(bot.last_seen_at || bot.last_reply_at)})`
      : st === 'revoked' || st === 'invalid' ? '연결이 끊겼어요. 새 소환 문구를 만들어 다시 붙여넣어 주세요.'
        : '연결을 기다리는 중이에요. 보통 1분 안에 연결돼요.'
  );
  host.innerHTML = `<div class="oc-st-row"><span class="oc-chip ${st}">${botStateLabel(st)}</span><span class="oc-st-text">${esc(msg)}</span></div>
    <div class="oc-st-actions">
      <button class="btn sm ghost" type="button" id="ocCheckBtn" ${summonCtx.busy ? 'disabled' : ''}><svg class="ic"><use href="#i-refresh"/></svg>연결 확인 (/me)</button>
      ${st === 'connected' ? `<button class="btn sm ghost" type="button" id="ocTestBtn"><svg class="ic"><use href="#i-chat"/></svg>테스트 메시지 보내기</button>` : ''}
      ${st !== 'revoked' && st !== 'invalid' ? `<button class="btn sm ghost danger-text" type="button" id="ocRevokeBtn"><svg class="ic"><use href="#i-unlink"/></svg>연결 끊기</button>` : ''}
    </div>`;
  $('#ocCheckBtn').onclick = () => checkBotFlow(bot.id, { fromModal: true });
  const t = $('#ocTestBtn'); if (t) t.onclick = () => sendBotTest(bot.id);
  const r = $('#ocRevokeBtn'); if (r) r.onclick = () => revokeBotFlow(bot.id);
}

async function checkBotFlow(botId, { fromModal = false } = {}) {
  const ctx = fromModal && summonCtx && summonCtx.bot.id === botId ? summonCtx : null;
  if (ctx) { ctx.busy = true; renderSummonStatus(); }
  const apply = (partial) => { if (ctx) { Object.assign(ctx, partial, { busy: false }); renderSummonStatus(); } };
  const token = botTokens.get(botId);
  if (!token) {
    await loadExtBots({ silent: true });
    const b = extBots.find(x => x.id === botId);
    const st = b ? botState(b) : 'unknown';
    const nm = b?.name || '외부 AI';
    const msg = st === 'connected' ? `연결됐어요! ${nm}${josa(nm, '이가')} 들어왔어요. (마지막 확인: ${timeAgo(b.last_seen_at || b.last_reply_at)})`
      : st === 'revoked' ? '연결이 끊겼어요. 새 소환 문구를 만들어 다시 붙여넣어 주세요.'
        : `이 열쇠는 한 번만 보여서 상태를 새로고침했어요. 아직 ${nm}${josa(nm, '이가')} 첫 확인 전이에요.`;
    apply({ state: st, message: msg });
    if (!fromModal) toast(msg);
    return;
  }
  let r;
  try { r = await cloudApi.checkBotToken(token); }
  catch { const msg = '네트워크에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.'; apply({ message: msg }); if (!fromModal) toast(msg); return; }
  const err = r.data?.error;
  if (r.status === 401) { const msg = '연결 열쇠가 끊겼거나 맞지 않아요. 새 문구를 만들어 주세요.'; apply({ state: 'invalid', message: msg }); if (!fromModal) toast(msg); return; }
  if (r.status === 403) {
    const st = err === 'BOT_REVOKED' ? 'revoked' : 'waiting';
    const msg = st === 'revoked' ? '연결이 끊겼어요. 새 소환 문구를 만들어 다시 붙여넣어 주세요.' : '아직 연결을 기다리는 중이에요. 보통 1분 안에 연결돼요.';
    apply({ state: st, message: msg }); if (!fromModal) toast(msg); return;
  }
  if (r.status === 429) { const msg = '잠시 쉬었다 다시 시도할게요. 1분 뒤에 자동으로 이어져요.'; apply({ message: msg }); if (!fromModal) toast(msg); return; }
  if (!r.ok) { const msg = `연결 확인에 실패했어요 (HTTP ${r.status}).`; apply({ message: msg }); if (!fromModal) toast(msg); return; }
  await loadExtBots({ silent: true });
  const b = extBots.find(x => x.id === botId);
  const name = r.data?.bot?.name || b?.name || ctx?.bot?.name || '외부 AI';
  const st = b && (b.last_seen_at || b.last_reply_at) ? 'connected' : 'waiting';
  const msg = st === 'connected' ? `연결됐어요! ${name}${josa(name, '이가')} 들어왔어요. (마지막 확인: ${timeAgo(b.last_seen_at || b.last_reply_at)})`
    : `열쇠는 유효해요. 아직 ${name}${josa(name, '이가')} 첫 확인 전이에요. 연결을 기다리는 중이에요. 보통 1분 안에 연결돼요.`;
  if (ctx) ctx.bot = { ...ctx.bot, ...(b || {}), name };
  apply({ state: st, message: msg });
  if (!fromModal) toast(msg);
}

function revokeBotFlow(botId) {
  const bot = extBots.find(b => b.id === botId) || (summonCtx?.bot?.id === botId ? summonCtx.bot : null);
  if (!bot) return;
  confirmModal({
    title: `‘${bot.name}’ 연결을 끊을까요?`,
    desc: '이 열쇠는 바로 못 쓰게 돼요. 지난 답장은 회의실에 남아요. 다시 부르려면 새 소환 문구를 만들어 붙여넣어야 해요.',
    okLabel: '연결 끊기',
    onOk: async () => {
      try {
        await cloudApi.revokeBot(botId);
        botTokens.delete(botId);
        toast(`${bot.name} 연결을 끊었어요`);
      } catch (e) { toast('연결을 끊지 못했어요: ' + (e?.message || e)); }
      await loadExtBots({ silent: true });
    },
  });
}

function deleteBotFlow(botId) {
  const bot = extBots.find(b => b.id === botId);
  confirmModal({
    title: `‘${bot?.name || '외부 AI'}’ 연결 기록을 삭제할까요?`,
    desc: '연결 기록이 사라져요. 지난 답장은 회의실에 남아요. 되돌릴 수 없어요.',
    okLabel: '삭제',
    onOk: async () => {
      try { await cloudApi.deleteBot(botId); botTokens.delete(botId); toast('외부 AI 연결 기록을 삭제했어요'); }
      catch (e) { toast('삭제하지 못했어요: ' + (e?.message || e)); }
      await loadExtBots({ silent: true });
    },
  });
}

function sendBotTest(botId) {
  const bot = extBots.find(b => b.id === botId) || (summonCtx?.bot?.id === botId ? summonCtx.bot : null);
  if (!bot) return;
  if (busy) { toast('팀원이 답하는 중이에요. 잠시 후 보내 주세요'); return; }
  if (modalOpen()) closeModal();
  if (currentView !== 'chat') setView('chat');
  const text = `@${bot.name} 연결 테스트예요. 이 회의실에 한 줄로 인사해 주세요.`;
  pushMessage({ id: uid('m'), kind: 'user', text, ts: nowTs(), quote: null }, { stick: true });
  cloudQueuePush(250);
  toast('테스트 메시지를 보냈어요 — 외부 AI가 1분 안에 답장해요');
}

function goSummon() {
  setView('squad');
  requestAnimationFrame(() => {
    const sec = $('#oneClickSection');
    sec?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    sec?.classList.add('is-flash');
    setTimeout(() => sec?.classList.remove('is-flash'), 1500);
  });
}

// ───────── 첫 방문 3장 온보딩 (데모 우선 진입 유지) ─────────
function showOnboarding(step = 0) {
  obStep = Math.max(0, Math.min(ONBOARDING.length - 1, step));
  renderOnboarding();
}
function maybeShowOnboarding() {
  if (!loadOnboarded()) showOnboarding(0);
}
function renderOnboarding() {
  const s = ONBOARDING[obStep];
  const last = obStep === ONBOARDING.length - 1;
  openModal(`<div class="modal-head">
      <div><span class="eyebrow">WELCOME TO SYNCROOM</span><h3>SyncRoom 시작 안내</h3><p>${obStep + 1} / ${ONBOARDING.length}장</p></div>
      <button class="icon-btn" data-ob="skip" aria-label="건너뛰기"><svg class="ic"><use href="#i-x"/></svg></button>
    </div>
    <div class="modal-body ob-body">
      <div class="ob-art ob-art-${obStep + 1}">${obStep === 0 ? `<span class="ob-mascot">${mascotSVG()}</span>` : `<span class="ob-ico"><svg class="ic"><use href="#i-${s.icon}"/></svg></span>`}</div>
      <h2 class="ob-title">${esc(s.title)}</h2>
      <p class="ob-desc">${esc(s.desc)}</p>
      <div class="ob-dots" aria-hidden="true">${ONBOARDING.map((_, i) => `<i class="${i === obStep ? 'on' : ''}"></i>`).join('')}</div>
    </div>
    <div class="modal-foot ob-foot">
      <button class="btn ghost" type="button" data-ob="skip">건너뛰기</button>
      <span style="flex:1"></span>
      ${obStep > 0 ? '<button class="btn ghost" type="button" data-ob="prev">이전</button>' : ''}
      ${last
        ? '<button class="btn ghost" type="button" data-ob="demo">데모로 먼저 보기</button><button class="btn gold" type="button" data-ob="start">시작하기</button>'
        : '<button class="btn primary" type="button" data-ob="next">다음</button>'}
    </div>`);
  $$('#modalRoot [data-ob]').forEach(b => { b.onclick = () => handleOnboard(b.dataset.ob); });
}
function handleOnboard(act) {
  if (act === 'next') { obStep = Math.min(ONBOARDING.length - 1, obStep + 1); renderOnboarding(); return; }
  if (act === 'prev') { obStep = Math.max(0, obStep - 1); renderOnboarding(); return; }
  saveOnboarded();
  closeModal();
  if (act === 'start') setView('squad');
  else if (act === 'demo') { setView('chat'); setTimeout(() => $('#input')?.focus(), 120); }
}


function squadCardHTML(m) {
  const count = stats[m.id]?.responses || 0;
  const lv = levelInfo(count);
  const p = PROVIDERS[m.provider] || PROVIDERS.gemini;
  const live = memberLive(m);
  return `<article class="squad-card ${m.isLeader ? 'is-leader' : ''}" style="--mc:${m.color};--pc:${p.color}" data-member-id="${m.id}">
    <div class="sc-top">
      <div class="sc-avatar ${m.avatar === 'mascot' ? 'mascot' : ''}">${m.avatar === 'mascot' ? mascotSVG() : esc(m.emoji)}</div>
      <div class="sc-id">
        <div class="sc-name-row">
          <h3 class="sc-name">${esc(m.name)}</h3>
          <span class="lv" title="발언 ${count}회">Lv.${lv.level}</span>
          ${m.isLeader ? '<span class="lead-badge">팀 리드</span>' : ''}
        </div>
        <div class="sc-role">${esc(m.role || '팀원')}</div>
      </div>
      <div class="sc-tools">
        <button class="icon-btn sm" type="button" data-edit-member="${m.id}" aria-label="${esc(m.name)} 편집" title="편집"><svg class="ic"><use href="#i-edit"/></svg></button>
        <button class="icon-btn sm" type="button" data-del-member="${m.id}" aria-label="${esc(m.name)} 삭제" title="삭제"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
    </div>
    <p class="sc-tagline">${esc(m.tagline || '아직 한 줄 소개가 없어요. 편집에서 넣어 보세요.')}</p>
    <div class="sc-xp">
      <div class="xp-head"><span>발언 ${count}회</span><span>${lv.atMax ? 'MAX 레벨' : `다음 레벨까지 ${lv.remain}발언`}</span></div>
      <div class="xp-bar"><i style="width:${lv.pct}%"></i></div>
    </div>
    <div class="sc-foot">
      <span class="chip provider"><i class="pdot" style="--pc:${p.color}"></i>${p.short}</span>
      <span class="chip mono" title="담당 모델">${esc(m.model || p.defaultModel)}</span>
      <span class="chip ${live ? 'live' : 'demo'}">${live ? '실연동' : '데모'}</span>
    </div>
  </article>`;
}

function openMemberModal(id = null) {
  const editing = id ? members.find(m => m.id === id) : null;
  const m = editing || {
    name: '', emoji: MEMBER_EMOJIS[members.length % MEMBER_EMOJIS.length],
    color: MEMBER_COLORS[members.length % MEMBER_COLORS.length], avatar: 'emoji', isLeader: false,
    role: '', tagline: '', provider: 'gemini', model: PROVIDERS.gemini.defaultModel, prompt: '',
  };
  const p = PROVIDERS[m.provider] || PROVIDERS.gemini;
  const emojiOpts = MEMBER_EMOJIS.map(e => `<button type="button" class="emoji-opt ${m.avatar !== 'mascot' && m.emoji === e ? 'is-sel' : ''}" data-pick-emoji="${e}">${e}</button>`).join('');
  const colorOpts = MEMBER_COLORS.map(c => `<button type="button" class="color-opt ${m.color === c ? 'is-sel' : ''}" style="background:${c}" data-pick-color="${c}" aria-label="색상 ${c}"></button>`).join('');
  const datalist = Object.values(PROVIDERS).map(pr => `<datalist id="mf-dl-${pr.id}">${pr.models.map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>`).join('');

  openModal(`<div class="modal-head"><div><h3>${editing ? `${esc(m.name)} 편집` : '새 팀원 영입'}</h3><p>역할과 성격, 담당 모델을 정해 주세요.</p></div><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="form-field" style="flex:1 1 220px">
          <label for="mfName">이름 <span style="color:var(--text-3);font-weight:500">(@멘션에 쓰여요, 공백 불가)</span></label>
          <input id="mfName" type="text" maxlength="12" placeholder="예: 법률검토" value="${esc(m.name)}" autocomplete="off">
        </div>
        <div class="form-field" style="flex:1 1 220px">
          <label for="mfRole">역할 · 직함</label>
          <input id="mfRole" type="text" maxlength="24" placeholder="예: 법률 검토 · 리스크" value="${esc(m.role && m.role !== '팀원' ? m.role : '')}" autocomplete="off">
        </div>
      </div>
      <div class="form-field">
        <label for="mfTagline">한 줄 소개</label>
        <input id="mfTagline" type="text" maxlength="48" placeholder="예: “계약서의 함정을 읽는 눈”" value="${esc(m.tagline)}" autocomplete="off">
      </div>
      <div class="form-row">
        <div class="form-field" style="flex:1 1 200px">
          <label for="mfProvider">담당 제공자</label>
          <select id="mfProvider">
            ${Object.values(PROVIDERS).map(pr => `<option value="${pr.id}" ${pr.id === m.provider ? 'selected' : ''}>${pr.name}</option>`).join('')}
          </select>
        </div>
        <div class="form-field" style="flex:1 1 200px">
          <label for="mfModel">담당 모델</label>
          <input id="mfModel" type="text" list="mf-dl-${p.id}" value="${esc(m.model || p.defaultModel)}" placeholder="${esc(p.defaultModel)}" autocomplete="off" spellcheck="false">
        </div>
      </div>
      <div class="form-field">
        <span class="form-label">아바타</span>
        <div class="emoji-picker">
          <button type="button" class="emoji-opt mascot-opt ${m.avatar === 'mascot' ? 'is-sel' : ''}" data-pick-mascot title="시그니처 마스코트">★ 마스코트</button>
          ${emojiOpts}
        </div>
        <div class="color-picker" style="margin-top:6px">${colorOpts}</div>
      </div>
      <div class="form-field">
        <label for="mfPrompt">역할 프롬프트 <span style="color:var(--text-3);font-weight:500">(성격·말투·하는 일)</span></label>
        <textarea id="mfPrompt" placeholder="예: 너는 신중한 법률 검토자다. 계약 조항의 위험과 빠진 내용을 짚고, 근거 조항을 함께 제시한다.">${esc(m.prompt)}</textarea>
      </div>
      <label class="check-toggle"><input type="checkbox" id="mfLeader" ${m.isLeader ? 'checked' : ''}><span>리더(진행자)로 지정 <span style="color:var(--text-3);font-weight:500">— 멘션 없는 메시지에 기본으로 답해요</span></span></label>
      <p class="form-err" id="mfErr" hidden></p>
      ${datalist}
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close-modal>취소</button>
      <button class="btn primary" type="button" id="mfSaveBtn">${editing ? '저장' : '영입하기'}</button>
    </div>`);

  let pick = { emoji: m.emoji, avatar: m.avatar, color: m.color };
  const modal = $('#modalRoot');
  const syncPickers = () => {
    $$('.emoji-opt', modal).forEach(b => {
      if (b.dataset.pickMascot !== undefined) b.classList.toggle('is-sel', pick.avatar === 'mascot');
      else b.classList.toggle('is-sel', pick.avatar !== 'mascot' && b.dataset.pickEmoji === pick.emoji);
    });
    $$('.color-opt', modal).forEach(b => b.classList.toggle('is-sel', b.dataset.pickColor === pick.color));
  };
  modal.querySelectorAll('.emoji-opt').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.pickMascot !== undefined) pick.avatar = 'mascot';
    else { pick.avatar = 'emoji'; pick.emoji = b.dataset.pickEmoji; }
    syncPickers();
  }));
  modal.querySelectorAll('.color-opt').forEach(b => b.addEventListener('click', () => { pick.color = b.dataset.pickColor; syncPickers(); }));
  $('#mfProvider').addEventListener('change', (e) => {
    const pr = PROVIDERS[e.target.value];
    const mfModel = $('#mfModel');
    mfModel.setAttribute('list', `mf-dl-${pr.id}`);
    const cur = mfModel.value.trim();
    if (!cur || Object.values(PROVIDERS).some(x => x.defaultModel === cur)) { mfModel.value = pr.defaultModel; mfModel.placeholder = pr.defaultModel; }
  });

  $('#mfSaveBtn').onclick = () => {
    const errEl = $('#mfErr');
    const fail = (msg) => { errEl.textContent = msg; errEl.hidden = false; };
    errEl.hidden = true;
    const name = $('#mfName').value.trim().replace(/^@+/, '').replace(/\s+/g, '');
    if (!name) return fail('이름을 입력해 주세요.');
    if (!/^[가-힣A-Za-z0-9_-]+$/.test(name)) return fail('이름은 한글·영문·숫자·_·-만 쓸 수 있어요. (공백 불가)');
    if (members.some(x => x.id !== editing?.id && x.name === name)) return fail('같은 이름의 팀원이 이미 있어요. 다른 이름으로 지어 주세요.');
    const provider = PROVIDERS[$('#mfProvider').value] ? $('#mfProvider').value : 'gemini';
    const model = $('#mfModel').value.trim() || PROVIDERS[provider].defaultModel;
    const fields = {
      name, emoji: pick.emoji, color: pick.color, avatar: pick.avatar,
      role: $('#mfRole').value.trim() || '팀원', tagline: $('#mfTagline').value.trim(),
      provider, model, prompt: $('#mfPrompt').value.trim(),
      isLeader: $('#mfLeader').checked,
    };
    if (fields.isLeader) members.forEach(x => { x.isLeader = false; });
    if (editing) Object.assign(editing, fields);
    else members.push({ id: uid('m'), createdAt: Date.now(), ...fields });
    if (!members.some(x => x.isLeader)) members[0].isLeader = true;
    saveMembers(members);
    cloudQueuePush();
    closeModal();
    renderSquad(); updateChatHeader(); renderSidebar();
    if (!activeRoom().messages.length) renderMessages(false);
    toast(editing ? `${name} 정보를 저장했어요` : `${josa(name, '을를')} 스쿼드에 영입했어요`);
  };
}

function deleteMember(id) {
  const m = members.find(x => x.id === id);
  if (!m) return;
  if (members.length === 1) { toast('스쿼드에는 최소 한 명의 팀원이 필요해요. 새 팀원을 먼저 영입해 주세요'); return; }
  confirmModal({
    title: `${josa(m.name, '을를')} 스쿼드에서 삭제할까요?`,
    desc: '지난 발언은 회의록에 그대로 남아요. 이 팀원에게 보낸 멘션은 이제 팀장이 대신 받아요.',
    okLabel: '삭제',
    onOk: () => {
      const wasLeader = m.isLeader;
      members = members.filter(x => x.id !== id);
      if (wasLeader && members.length) members[0].isLeader = true;
      saveMembers(members);
      cloudApi.deleteCloudMember(id).catch(() => {});
      cloudQueuePush();
      renderSquad(); updateChatHeader(); renderSidebar();
      if (!activeRoom().messages.length) renderMessages(false);
      toast(`${josa(m.name, '을를')} 스쿼드에서 내보냈어요`);
    },
  });
}

// ═══════════════════════════════════════════════════════════
//  API view
// ═══════════════════════════════════════════════════════════
const GUIDES = {
  gemini: {
    steps: [
      { t: 'Google AI Studio 열기', d: '아래 버튼을 누르면 무료 키 발급 페이지가 새 탭으로 열려요. Google 계정으로 로그인만 하면 준비 끝!', cta: 'https://aistudio.google.com/apikey', ctaLabel: 'Google AI Studio 무료 키 발급받기' },
      { t: '“Create API key” 누르기', d: '오른쪽 위 <kbd>Create API key</kbd> 버튼을 누르고, 프로젝트를 하나 골라요. 프로젝트가 없으면 <kbd>Create project</kbd>로 새로 만들면 돼요.' },
      { t: '키 복사하기', d: '<code>AIza…</code>로 시작하는 긴 문자열이 만들어져요. 옆의 복사 아이콘을 누르면 클립보드에 담겨요.' },
      { t: '위 Gemini 카드에 붙여넣고 “연결 테스트”', d: '키 칸에 붙여넣으면 바로 저장돼요. <kbd>연결 테스트</kbd>에서 초록색 “연결 성공”이 뜨면 완료!' },
    ],
    tip: '<b>무료로 쓸 수 있나요?</b> 네! Google AI Studio 무료 등급으로 Gemini API를 쓸 수 있어요. 분당 요청 수 제한이 있으니 연속 호출은 잠시 쉬어가세요. SyncRoom에서는 <b>팀장</b>이 Gemini를 써요. (다른 팀원도 스쿼드 편집에서 Gemini로 바꿀 수 있어요.)',
  },
  groq: {
    steps: [
      { t: 'GroqCloud Console 열기', d: '아래 버튼을 누르면 키 발급 페이지가 새 탭으로 열려요. Google 계정으로 로그인하면 바로 무료로 시작돼요.', cta: 'https://console.groq.com/keys', ctaLabel: 'GroqCloud 무료 키 발급받기' },
      { t: '“Create API Key” 누르기', d: '키 이름을 아무렇게나(예: <code>syncroom</code>) 적고 <kbd>Submit</kbd>을 누르면 끝.' },
      { t: '키 복사하기', d: '<code>gsk_…</code>로 시작하는 키가 지금 한 번만 보여요. 창을 닫기 전에 꼭 복사해 두세요.' },
      { t: '위 Groq 카드에 붙여넣고 “연결 테스트”', d: '붙여넣으면 자동 저장돼요. 연결 테스트에서 “연결 성공”이 뜨면 완료!' },
    ],
    tip: '<b>무료로 쓸 수 있나요?</b> 네, Groq 무료 등급이 있어요. 답변이 아주 빨라서 발언이 술술 이어져요. SyncRoom에서는 <b>팩트체커</b>와 <b>독설 리뷰어</b>가 Groq을 써요.',
  },
  openrouter: {
    steps: [
      { t: 'OpenRouter Keys 페이지 열기', d: '아래 버튼을 눌러 새 탭을 열고 Google 계정으로 로그인해요.', cta: 'https://openrouter.ai/keys', ctaLabel: 'OpenRouter 무료 키 발급받기' },
      { t: '“Create Key” 누르기', d: '키 이름을 아무렇게나(예: <code>syncroom</code>) 적고 <kbd>Create</kbd>를 눌러요.' },
      { t: '키 복사하기', d: '<code>sk-or-v1-…</code>로 시작하는 키를 복사해요.' },
      { t: '위 OpenRouter 카드에 붙여넣고 “연결 테스트”', d: '무료 모델은 이름 끝에 <code>:free</code>가 붙어요. 기본값을 그대로 써도 되고, 안 되면 <code>openrouter.ai/models</code>에서 무료 모델을 골라 모델 칸에 넣어 보세요.' },
    ],
    tip: '<b>무료로 쓸 수 있나요?</b> 이름 끝이 <code>:free</code>인 모델은 무료예요. 무료 모델 목록은 수시로 바뀌니 연결이 안 되면 다른 <code>:free</code> 모델로 바꿔 보세요. SyncRoom에서는 <b>크리에이터</b>가 OpenRouter를 써요.',
  },
};

function renderApi() {
  renderAccountSection();
  renderApiStatus();
  renderProviderCards();
  renderGuide();
}

function renderApiStatus() {
  const keys = countKeys();
  const force = settings.forceDemo;
  const live = keys > 0 && !force;
  const used = new Set(members.map(m => m.provider));
  const usedLive = [...used].filter(id => keyOf(id)).length;
  const title = force ? '체험(데모) 모드 — 실제 API는 잠시 쉬어요'
    : keys ? `실제 API 연결됨 · 팀원 ${usedLive}/${used.size}명 실연동`
    : '체험(데모) 모드로 동작 중이에요';
  const desc = force ? '켜져 있는 동안에는 키가 있어도 내장 시뮬레이션으로 답해요. 끄면 연결된 키로 실제 AI가 답합니다.'
    : keys ? '키가 연결된 팀원은 실제 API로, 나머지는 데모로 답해요. 키는 이 브라우저에만 저장돼요.'
    : '키를 연결하면 실제 AI가 답해요. 지금은 내장 데모 응답으로 회의를 체험할 수 있어요.';
  $('#apiStatusCard').innerHTML = `
    <div class="asc-main">
      <span class="asc-icon ${live ? 'live' : ''}"><svg class="ic"><use href="#${live ? 'i-check' : 'i-spark'}"/></svg></span>
      <div><div class="asc-title">${esc(title)}</div><p class="asc-desc">${esc(desc)}</p></div>
    </div>
    <div class="asc-right">
      <span class="asc-count">연결된 키 <b>${keys}</b> / 3</span>
      <label class="switch" title="체험(데모) 모드 강제"><input type="checkbox" id="demoSwitch" ${force ? 'checked' : ''} aria-label="체험(데모) 모드"><span class="sw-track"></span></label>
    </div>`;
  $('#demoSwitch').onchange = (e) => {
    settings.forceDemo = e.target.checked;
    saveSettings(settings);
    renderApi(); updateChatHeader(); renderSquad(); renderSidebarStatus();
    toast(settings.forceDemo ? '체험(데모) 모드로 전환했어요' : '연결된 키로 실제 API를 사용해요');
  };
}

function renderProviderCards() {
  const host = $('#providerCards');
  if (!host) return;
  host.innerHTML = Object.values(PROVIDERS).map(p => {
    const cfg = settings.providers[p.id] || {};
    const has = !!cfg.key?.trim();
    return `<div class="provider-card" data-provider="${p.id}" style="--pc:${p.color}">
      <div class="pc-head">
        <div class="pc-title"><span class="pc-logo">${p.letter}</span><div><h3>${p.name}</h3><span class="pc-sub">${p.host}</span></div></div>
        <span class="pc-state ${has ? 'on' : 'off'}" data-state="${p.id}">${has ? '키 연결됨' : '키 없음'}</span>
      </div>
      <label class="field"><span class="field-label">API 키</span>
        <div class="key-input">
          <input type="password" data-key-input="${p.id}" placeholder="${esc(p.placeholder)}" value="${esc(cfg.key || '')}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${p.name} API 키">
          <button class="icon-btn sm" type="button" data-toggle-key="${p.id}" aria-label="키 보이기 또는 숨기기"><svg class="ic"><use href="#i-eye"/></svg></button>
        </div>
      </label>
      <label class="field"><span class="field-label">기본 모델 <em>이 제공자를 쓰는 팀원에게 적용</em></span>
        <input type="text" data-model-input="${p.id}" list="dl-${p.id}" value="${esc(cfg.model || p.defaultModel)}" placeholder="${esc(p.defaultModel)}" autocomplete="off" spellcheck="false" aria-label="${p.name} 기본 모델">
        <datalist id="dl-${p.id}">${p.models.map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>
      </label>
      <div class="pc-actions">
        <button class="btn ghost sm" type="button" data-test="${p.id}"><svg class="ic"><use href="#i-refresh"/></svg>연결 테스트</button>
        <a class="btn link" href="${p.keyUrl}" target="_blank" rel="noopener noreferrer">무료 키 발급 <svg class="ic" style="width:13px;height:13px"><use href="#i-external"/></svg></a>
      </div>
      <p class="pc-result" data-result="${p.id}" hidden></p>
    </div>`;
  }).join('');
}

function showResult(el, ok, msg) {
  if (!el) return;
  el.hidden = false;
  el.className = 'pc-result ' + (ok ? 'ok' : 'fail');
  el.innerHTML = `<svg class="ic"><use href="#i-${ok ? 'check' : 'warn'}"/></svg><span>${esc(msg)}</span>`;
}

async function runConnectionTest(id, btn) {
  const card = btn.closest('.provider-card');
  const resEl = card?.querySelector(`[data-result="${id}"]`);
  const key = keyOf(id);
  const model = (settings.providers[id]?.model || '').trim() || PROVIDERS[id].defaultModel;
  if (!key) { showResult(resEl, false, '먼저 API 키를 입력해 주세요.'); return; }
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = '테스트 중…';
  const r = await testProvider(id, key, model);
  btn.disabled = false;
  btn.innerHTML = old;
  showResult(resEl, r.ok, r.message);
}

function renderGuide() {
  const tabs = $('#guideTabs');
  if (!tabs) return;
  tabs.innerHTML = Object.values(PROVIDERS).map((p, i) => `<button class="guide-tab ${guideTab === p.id ? 'is-active' : ''}" type="button" role="tab" aria-selected="${guideTab === p.id}" data-guide="${p.id}"><span class="pdot" style="--pc:${p.color}"></span>${p.short}<span class="gt-n">${i + 1}</span></button>`).join('');
  const g = GUIDES[guideTab] || GUIDES.gemini;
  $('#guideBody').innerHTML = `
    <ol class="steps">${g.steps.map((s, i) => `<li class="step"><span class="step-n">${i + 1}</span><div class="step-body"><div class="step-title">${s.t}</div><p class="step-desc">${s.d}</p>${s.cta ? `<a class="guide-cta ${i === 0 ? 'gold-cta' : ''}" href="${s.cta}" target="_blank" rel="noopener noreferrer">${esc(s.ctaLabel)} <svg class="ic"><use href="#i-external"/></svg></a>` : ''}</div></li>`).join('')}</ol>
    <p class="guide-tip"><svg class="ic"><use href="#i-spark"/></svg><span>${g.tip}</span></p>
    <p class="guide-tip" style="background:var(--blue-soft);border-color:var(--blue-soft-2)"><svg class="ic" style="color:var(--blue)"><use href="#i-lock"/></svg><span><b>안전 안내</b> — 입력한 키는 이 브라우저의 <code>localStorage</code>에만 저장되고 SyncRoom 서버(없어요!)로 보내지 않아요. 브라우저에서 제공자 API로 <b>직접</b> 호출해요. 공용 PC에서는 사용 후 ‘모두 초기화’로 지워 주세요.</span></p>`;
}

// ═══════════════════════════════════════════════════════════
//  Rooms
// ═══════════════════════════════════════════════════════════
function createRoom() {
  if (busy) { toast('응답을 마친 뒤에 새 회의를 열어 주세요'); return; }
  const r = newRoom();
  rooms.push(r);
  activeRoomId = r.id;
  saveRooms(rooms); saveActive(r.id);
  cloudQueuePush();
  currentQuote = null; renderQuoteBar(); hideMention();
  setView('chat'); renderSidebar(); updateChatHeader(); renderMessages(true);
  setTimeout(() => $('#input')?.focus(), 100);
}

function switchRoom(id) {
  if (busy) { toast('응답을 기다리는 중에는 방을 옮길 수 없어요'); return; }
  if (!rooms.some(r => r.id === id)) return;
  activeRoomId = id; saveActive(id);
  currentQuote = null; renderQuoteBar(); hideMention();
  typing = null;
  setView('chat'); renderSidebar(); updateChatHeader(); renderMessages(true);
  subscribeActiveRoom();
  if (cloud.user) loadExtBots({ silent: true });
}

function deleteRoom(id) {
  const r = rooms.find(x => x.id === id);
  if (!r) return;
  if (rooms.length === 1) { toast('마지막 회의실은 삭제할 수 없어요. 새 회의를 먼저 만들어 주세요'); return; }
  confirmModal({
    title: `‘${r.title}’ 회의실을 삭제할까요?`,
    desc: '이 회의실의 대화가 모두 사라져요. 되돌릴 수 없어요.',
    okLabel: '삭제',
    onOk: () => {
      if (busy) { toast('응답 중에는 삭제할 수 없어요'); return; }
      rooms = rooms.filter(x => x.id !== id);
      if (activeRoomId === id) { activeRoomId = rooms[0].id; saveActive(activeRoomId); }
      saveRooms(rooms);
      cloudApi.deleteCloudRoom(id).catch(() => {});
      cloudQueuePush(200);
      renderSidebar(); updateChatHeader(); renderMessages(true);
      toast('회의실을 삭제했어요');
    },
  });
}

function startTitleEdit() {
  const h = $('#chatTitle');
  if (!h || $('#chatTitleInput')) return;
  const room = activeRoom();
  const input = document.createElement('input');
  input.id = 'chatTitleInput'; input.className = 'chat-title-input';
  input.value = room.title || '새 회의'; input.maxLength = 40; input.setAttribute('aria-label', '회의 이름');
  h.replaceWith(input);
  input.focus(); input.select();
  let done = false;
  const finish = (save) => {
    if (done) return; done = true;
    if (save) {
      const v = input.value.trim();
      if (v) { room.title = v; room.updatedAt = Date.now(); saveRooms(rooms); cloudQueuePush(); }
    }
    const nh = document.createElement('h1');
    nh.id = 'chatTitle'; nh.className = 'chat-title'; nh.textContent = room.title || '새 회의';
    nh.title = '눌러서 이름 바꾸기';
    input.replaceWith(nh);
    renderSidebar();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

// ═══════════════════════════════════════════════════════════
//  Message actions
// ═══════════════════════════════════════════════════════════
function setQuoteFromMessage(id) {
  const room = activeRoom();
  const m = room.messages.find(x => x.id === id);
  if (!m || m.kind === 'error') return;
  currentQuote = { author: m.kind === 'user' ? '나' : m.authorName, text: m.text };
  renderQuoteBar();
  $('#input')?.focus();
}

async function copyMessage(id) {
  const room = activeRoom();
  const m = room.messages.find(x => x.id === id);
  if (!m) return;
  const ok = await copyText(m.text || '');
  toast(ok ? '메시지를 복사했어요' : '복사에 실패했어요');
}

// ═══════════════════════════════════════════════════════════
//  Event binding
// ═══════════════════════════════════════════════════════════
function bindEvents() {
  // theme
  $('#themeToggle').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-opt]');
    if (!b) return;
    settings.theme = b.dataset.themeOpt === 'light' ? 'light' : 'dark';
    saveSettings(settings);
    applyTheme();
  });

  // global delegated clicks
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]');
    if (nav) { setView(nav.dataset.nav); return; }
    const goto = e.target.closest('[data-goto]');
    if (goto) { setView(goto.dataset.goto); if (modalOpen()) closeModal(); return; }
    if (e.target.closest('[data-onboard-replay]')) { showOnboarding(0); return; }
    if (e.target.closest('[data-open-auth]')) { openAuthModal(); return; }
    if (!e.target.closest('#composer') && !e.target.closest('#mentionPop')) hideMention();
  });

  // sidebar
  $$('[data-open-sb]').forEach(b => b.addEventListener('click', openSidebar));
  $('#sbClose').addEventListener('click', closeSidebar);
  $('#scrim').addEventListener('click', closeSidebar);
  $('#newRoomBtn').addEventListener('click', createRoom);

  $('#roomList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-room]');
    if (del) { e.stopPropagation(); deleteRoom(del.dataset.delRoom); return; }
    const item = e.target.closest('.room-item');
    if (item) switchRoom(item.dataset.roomId);
  });
  $('#roomList').addEventListener('keydown', (e) => {
    const item = e.target.closest('.room-item');
    if (item && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); switchRoom(item.dataset.roomId); }
  });

  // chat header
  $('#renameBtn').addEventListener('click', startTitleEdit);
  $('#chatTitle').addEventListener('dblclick', startTitleEdit);
  $('#chatAvatars').addEventListener('click', () => setView('squad'));
  $('#notesBtn').addEventListener('click', openNotesModal);
  $('#notesBtnM').addEventListener('click', openNotesModal);
  $('#relayBtn').addEventListener('click', openRelayModal);
  $('#relayStopBtn').addEventListener('click', stopRelay);

  // cloud account + external AI summon (v2.1: 헤더 버튼은 AI 스쿼드의 원클릭 AI 연결로 이동)
  $('#accountBtn').addEventListener('click', () => { if (cloud.user) openAccountModal(); else openAuthModal(); });
  $('#summonBtn').addEventListener('click', goSummon);
  $('#summonBtnM').addEventListener('click', goSummon);

  // demo banner · new message pill
  $('#demoBannerLogin').addEventListener('click', openAuthModal);
  $('#demoBannerClose').addEventListener('click', () => { bannerDismissed = true; $('#demoBanner').hidden = true; });
  $('#newMsgPill').addEventListener('click', () => { scrollBottom(); clearNewMsgPill(); });
  $('#messages').addEventListener('scroll', () => { if (unreadCount > 0 && isNearBottom()) clearNewMsgPill(); });

  // messages
  $('#messages').addEventListener('click', (e) => {
    const starter = e.target.closest('[data-starter]');
    if (starter) {
      if (busy) { toast('지금 응답을 기다리는 중이에요'); return; }
      onUserSend(`@모두 ${starter.dataset.starter}`);
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      if (act.dataset.act === 'reply') setQuoteFromMessage(act.dataset.id);
      else if (act.dataset.act === 'copy') copyMessage(act.dataset.id);
    }
  });

  // composer
  const ta = $('#input');
  ta.addEventListener('input', () => {
    autoGrow(ta);
    updateComposerState();
    updateMention();
  });
  ta.addEventListener('click', updateMention);
  ta.addEventListener('keydown', (e) => {
    if (mentionState.open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); mentionState.sel = (mentionState.sel + 1) % mentionState.items.length; renderMention(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); mentionState.sel = (mentionState.sel - 1 + mentionState.items.length) % mentionState.items.length; renderMention(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyMention(mentionState.sel); return; }
      if (e.key === 'Escape') { e.preventDefault(); hideMention(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      onSendClick();
    }
  });
  ta.addEventListener('blur', () => { setTimeout(() => { if (!$('#mentionPop')?.matches(':hover')) hideMention(); }, 140); });
  $('#mentionPop').addEventListener('mousedown', (e) => {
    const item = e.target.closest('[data-mp]');
    if (!item) return;
    e.preventDefault();
    applyMention(Number(item.dataset.mp));
  });
  $('#sendBtn').addEventListener('click', onSendClick);
  $('#quoteClear').addEventListener('click', () => { currentQuote = null; renderQuoteBar(); });

  // modals
  $('#modalRoot').addEventListener('click', (e) => {
    if (e.target.closest('[data-close-modal]') || e.target.classList.contains('modal-scrim')) closeModal();
  });

  // squad
  $('#addMemberBtn').addEventListener('click', () => openMemberModal(null));
  $('#squadGrid').addEventListener('click', (e) => {
    const edit = e.target.closest('[data-edit-member]');
    if (edit) { openMemberModal(edit.dataset.editMember); return; }
    const del = e.target.closest('[data-del-member]');
    if (del) deleteMember(del.dataset.delMember);
  });

  // v2.1 — 원클릭 AI 연결 카드
  $('#extPresetGrid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-summon-preset]');
    if (!card) return;
    const preset = EXT_PRESETS.find(p => p.id === card.dataset.summonPreset);
    if (preset) startSummon(preset);
  });
  $('#apiPresetGrid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-add-preset]');
    if (!card) return;
    const preset = API_PRESETS.find(p => p.id === card.dataset.addPreset);
    if (preset) addApiPreset(preset);
  });
  $('#apiPresetGrid').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('[data-add-preset]');
    if (!card) return;
    e.preventDefault();
    const preset = API_PRESETS.find(p => p.id === card.dataset.addPreset);
    if (preset) addApiPreset(preset);
  });
  $('#extBotRefresh').addEventListener('click', async () => {
    await loadExtBots();
    toast(cloud.user ? '외부 AI 연결 상태를 새로고침했어요' : '로그인 후 외부 AI를 부를 수 있어요');
  });
  $('#extBotList').addEventListener('click', (e) => {
    const check = e.target.closest('[data-bot-check]');
    if (check) { checkBotFlow(check.dataset.botCheck); return; }
    const revoke = e.target.closest('[data-bot-revoke]');
    if (revoke) { revokeBotFlow(revoke.dataset.botRevoke); return; }
    const del = e.target.closest('[data-bot-delete]');
    if (del) { deleteBotFlow(del.dataset.botDelete); return; }
    const test = e.target.closest('[data-bot-test]');
    if (test) { sendBotTest(test.dataset.botTest); return; }
  });

  // v2.1 — API 설정 탭 '계정' 섹션
  $('#accountSection').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-acct]');
    if (!b) return;
    const act = b.dataset.acct;
    if (act === 'login') { openAuthModal(); return; }
    if (act === 'manage') { openAccountModal(); return; }
    if (act === 'guest') {
      b.disabled = true;
      try { await cloudApi.signInGuest(); toast('게스트 계정으로 클라우드에 연결했어요'); }
      catch (err) { toast('게스트 연결 실패: ' + (err?.message || err)); }
      finally { b.disabled = false; }
      return;
    }
    if (act === 'sync') {
      b.disabled = true;
      try { await pushCloudNow(); toast('클라우드에 저장했어요'); }
      catch (err) { toast('동기화 실패: ' + (err?.message || err)); }
      finally { b.disabled = false; }
      return;
    }
    if (act === 'logout') { await cloudApi.signOut(); toast('로그아웃했어요'); }
  });
  $('#onboardReplayBtn').addEventListener('click', () => showOnboarding(0));

  // api
  $('#providerCards').addEventListener('input', (e) => {
    const keyInput = e.target.closest('[data-key-input]');
    if (keyInput) {
      const id = keyInput.dataset.keyInput;
      settings.providers[id].key = keyInput.value;
      saveSettings(settings);
      const has = !!keyInput.value.trim();
      const st = $(`[data-state="${id}"]`);
      if (st) { st.classList.toggle('on', has); st.classList.toggle('off', !has); st.textContent = has ? '키 연결됨' : '키 없음'; }
      renderApiStatus(); renderSidebarStatus(); updateChatHeader(); renderSquad();
      return;
    }
    const modelInput = e.target.closest('[data-model-input]');
    if (modelInput) {
      const id = modelInput.dataset.modelInput;
      const prev = (settings.providers[id].model || '').trim();
      const val = modelInput.value.trim();
      settings.providers[id].model = val;
      saveSettings(settings);
      // members using this provider and still on the previous default follow along
      for (const m of members) {
        if (m.provider === id && (!m.model || m.model === prev)) m.model = val || PROVIDERS[id].defaultModel;
      }
      saveMembers(members);
      renderSquad();
    }
  });
  $('#providerCards').addEventListener('click', (e) => {
    const tog = e.target.closest('[data-toggle-key]');
    if (tog) {
      const id = tog.dataset.toggleKey;
      const input = $(`[data-key-input="${id}"]`);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      tog.innerHTML = `<svg class="ic"><use href="#i-${show ? 'eye-off' : 'eye'}"/></svg>`;
      return;
    }
    const test = e.target.closest('[data-test]');
    if (test) runConnectionTest(test.dataset.test, test);
  });
  $('#guideTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-guide]');
    if (!tab) return;
    guideTab = tab.dataset.guide;
    saveGuideTab(guideTab);
    renderGuide();
  });
  $('#resetBtn').addEventListener('click', () => {
    confirmModal({
      title: '저장된 데이터를 모두 지울까요?',
      desc: '대화방, AI 스쿼드, API 키, 레벨이 모두 지워지고 처음 상태로 돌아가요. 되돌릴 수 없어요.',
      okLabel: '모두 초기화',
      onOk: () => { clearAll(); location.reload(); },
    });
  });

  // keyboard
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (modalOpen()) { closeModal(); return; }
      if (mentionState.open) { hideMention(); return; }
      if ($('#sidebar').classList.contains('open')) closeSidebar();
      return;
    }
    const tag = (e.target.tagName || '').toLowerCase();
    const editable = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if (!editable && !modalOpen() && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'n' || e.key === 'N') && currentView === 'chat') {
      e.preventDefault(); createRoom();
    }
  });

  window.addEventListener('resize', () => { if (window.innerWidth > 980) closeSidebar(); });
}

// ═══════════════════════════════════════════════════════════
//  Cloud (Supabase) — account · sync · external AI summon
// ═══════════════════════════════════════════════════════════
function renderAccount() {
  const btn = $('#accountBtn');
  if (!btn) return;
  const u = cloud.user;
  let name = '로그인', sub = cloud.error ? '클라우드 연결 확인 필요' : '클라우드 동기화 · Supabase';
  if (u) {
    name = u.is_anonymous ? '게스트 (익명 계정)' : (u.email || '로그인됨');
    sub = cloud.lastSyncAt ? `클라우드 동기화됨 · ${relTime(cloud.lastSyncAt)}` : '클라우드 동기화 중…';
  }
  $('#accountName').textContent = name;
  $('#accountSub').textContent = sub;
  btn.classList.toggle('is-on', !!u);
  const banner = $('#demoBanner');
  if (banner) banner.hidden = !!u || bannerDismissed;
  renderAccountSection();
}

/** v2.1 — API 설정 탭 최상단 '계정' 섹션 (로그인/게스트 동기화 분리) */
function renderAccountSection() {
  const host = $('#accountSection');
  if (!host) return;
  const u = cloud.user;
  if (!u) {
    host.innerHTML = `<div class="acct-head"><div><span class="eyebrow">ACCOUNT</span><h3>계정</h3></div><span class="chip">로그아웃 · 로컬 모드</span></div>
      <div class="acct-main">
        <div class="acct-icon"><svg class="ic"><use href="#i-user"/></svg></div>
        <div class="acct-text">
          <b>지금은 이 브라우저에만 저장하고 있어요</b>
          <p>로그인하면 회의실·스쿼드를 클라우드에 저장하고, 외부 AI를 1분 만에 부를 수 있어요. 로그인 없이도 데모와 로컬 저장은 그대로 쓸 수 있어요.</p>
        </div>
      </div>
      <div class="acct-actions">
        <button class="btn sm primary" type="button" data-acct="login"><svg class="ic"><use href="#i-user"/></svg>로그인 · 회원가입</button>
        <button class="btn sm ghost" type="button" data-acct="guest"><svg class="ic"><use href="#i-spark"/></svg>게스트로 바로 시작</button>
      </div>`;
    return;
  }
  const name = u.is_anonymous ? '게스트 (익명 계정)' : (u.email || '로그인됨');
  const status = cloud.error ? '동기화 확인 필요: ' + cloud.error
    : cloud.lastSyncAt ? `마지막 동기화 ${relTime(cloud.lastSyncAt)} · 회의실 ${rooms.length}개 · 팀원 ${members.length}명`
      : '클라우드 동기화 중…';
  host.innerHTML = `<div class="acct-head"><div><span class="eyebrow">ACCOUNT</span><h3>계정</h3></div><span class="chip live">클라우드 연결됨</span></div>
    <div class="acct-main">
      <div class="acct-icon is-on"><svg class="ic"><use href="#i-user"/></svg></div>
      <div class="acct-text">
        <b>${esc(name)}</b>
        <p>${esc(status)}</p>
      </div>
    </div>
    <div class="acct-actions">
      <button class="btn sm ghost" type="button" data-acct="sync"><svg class="ic"><use href="#i-refresh"/></svg>지금 동기화</button>
      <button class="btn sm ghost" type="button" data-acct="manage"><svg class="ic"><use href="#i-sliders"/></svg>계정 관리</button>
      <button class="btn sm ghost danger-text" type="button" data-acct="logout">로그아웃</button>
    </div>`;
}

async function cloudBoot() {
  try {
    const session = await cloudApi.getSession();
    cloud.ready = true;
    cloudApi.onAuthChange((s) => { handleSession(s); });
    await handleSession(session);
  } catch (err) {
    cloud.error = err?.message || String(err);
    renderAccount();
  }
}

async function handleSession(session) {
  const uid = session?.user?.id || null;
  const prev = cloud.user?.id || null;
  cloud.user = session?.user || null;
  renderAccount();
  if (uid && uid !== prev) await enterCloudMode();
  if (!uid && prev) exitCloudMode();
}

function exitCloudMode() {
  if (cloud.channel) { cloudApi.removeChannel(cloud.channel); cloud.channel = null; }
  clearInterval(cloud.pollTimer); cloud.pollTimer = null;
  clearTimeout(cloud.pushTimer); cloud.pushTimer = null;
  extBots = [];
  renderExtBotList();
}

async function enterCloudMode() {
  await syncFromCloud();
  subscribeActiveRoom();
  startPollFallback();
  loadExtBots({ silent: true });
  if (pendingSummon) { const p = pendingSummon; pendingSummon = null; startSummon(p); }
}

async function syncFromCloud() {
  if (!cloud.user || cloud.syncing) return;
  cloud.syncing = true;
  try {
    const remote = await cloudApi.pullState(cloud.user.id);
    if (!remote.rooms.length) {
      // 첫 클라우드 저장: 이 브라우저의 로컬 데이터를 그대로 올린다
      await cloudApi.pushState(cloud.user.id, { rooms, members, stats });
      cloud.lastSyncAt = Date.now();
    } else {
      const localById = new Map(rooms.map(r => [r.id, r]));
      const merged = [];
      for (const rr of remote.rooms) {
        const remoteMsgs = (remote.messagesByRoom[rr.id] || []).map(cloudApi.rowToLocalMessage).filter(Boolean);
        const cloudUpdated = Date.parse(rr.updated_at) || 0;
        const lr = localById.get(rr.id);
        if (!lr) {
          merged.push({ id: rr.id, title: rr.title || '새 회의', createdAt: Date.parse(rr.created_at) || Date.now(), updatedAt: cloudUpdated || Date.now(), messages: remoteMsgs });
        } else {
          const map = new Map(remoteMsgs.map(m => [m.id, m]));
          for (const lm of lr.messages) if (lm.kind !== 'error' && !map.has(lm.id)) map.set(lm.id, lm);
          lr.messages = [...map.values()].sort((a, b) => (a.ts || 0) - (b.ts || 0));
          if (cloudUpdated > (lr.updatedAt || 0) + 1000 && rr.title) lr.title = rr.title;
          lr.updatedAt = Math.max(lr.updatedAt || 0, cloudUpdated);
          merged.push(lr);
          localById.delete(rr.id);
        }
      }
      for (const lr of localById.values()) merged.push(lr);
      rooms = merged;
      if (!rooms.some(r => r.id === activeRoomId)) activeRoomId = rooms[0].id;
      if (remote.members.length) members = remote.members.map(cloudApi.rowToLocalMember);
      saveRooms(rooms); saveMembers(members); saveActive(activeRoomId);
      cloud.lastSyncAt = Date.now();
      renderSidebar(); updateChatHeader(); renderMessages(true); renderSquad();
      await cloudApi.pushState(cloud.user.id, { rooms, members, stats });
    }
    cloud.error = '';
  } catch (err) {
    cloud.error = err?.message || String(err);
    console.warn('[cloud] sync failed', err);
  } finally {
    cloud.syncing = false;
    renderAccount();
  }
}

function subscribeActiveRoom() {
  if (!cloud.user) return;
  if (cloud.channel) { cloudApi.removeChannel(cloud.channel); cloud.channel = null; }
  cloud.channel = cloudApi.subscribeRoom(activeRoomId, (row) => { applyRemoteRow(row); });
}

/** 클라우드에서 새로 들어온 메시지 행을 로컬 회의실에 반영 (중복 id 무시) */
function applyRemoteRow(row) {
  if (!row || !row.room_id) return false;
  const room = rooms.find(r => r.id === row.room_id);
  if (!room) return false;
  const m = cloudApi.rowToLocalMessage(row);
  if (!m) return false;
  if (room.messages.some(x => x.id === m.id)) return false;
  cloudApi.markSynced([m.id]); // 클라우드에서 온 메시지는 다시 올리지 않는다
  if (room.id === activeRoomId) {
    pushMessage(m); // DOM 추가 + 저장 + 사이드바 갱신
  } else {
    room.messages.push(m);
    room.updatedAt = Math.max(room.updatedAt || 0, Date.now());
    saveRooms(rooms);
    renderSidebar();
  }
  return true;
}

function startPollFallback() {
  clearInterval(cloud.pollTimer);
  // Realtime 보조: 5초마다 최근 메시지를 가볍게 확인해 새 메시지가 있으면 반영
  cloud.pollTimer = setInterval(async () => {
    if (!cloud.user || document.hidden || !activeRoomId) return;
    try {
      const rows = await cloudApi.fetchRecentMessages(activeRoomId, 20);
      rows.forEach(r => applyRemoteRow(r));
    } catch { /* offline — next tick retries */ }
  }, 5000);
}

function cloudQueuePush(delay = 900) {
  if (!cloud.user) return;
  clearTimeout(cloud.pushTimer);
  cloud.pushTimer = setTimeout(async () => {
    if (!cloud.user) return;
    try {
      await cloudApi.pushState(cloud.user.id, { rooms, members, stats });
      cloud.lastSyncAt = Date.now(); cloud.error = '';
    } catch (err) {
      cloud.error = err?.message || String(err);
    }
    renderAccount();
  }, delay);
}

async function pushCloudNow() {
  if (!cloud.user) return false;
  clearTimeout(cloud.pushTimer);
  await cloudApi.pushState(cloud.user.id, { rooms, members, stats });
  cloud.lastSyncAt = Date.now(); cloud.error = '';
  renderAccount();
  return true;
}

function openAuthModal() {
  openModal(`<div class="modal-head"><div><h3>클라우드 연결</h3><p>로그인하면 회의실과 스쿼드를 Supabase 클라우드에 저장하고 외부 AI를 소환할 수 있어요.</p></div><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <button class="btn primary" type="button" id="authGuestBtn"><svg class="ic"><use href="#i-user"/></svg>게스트로 바로 시작 (익명 로그인)</button>
      <p class="form-hint">계정 없이 바로 클라우드 동기화를 써볼 수 있어요. 이 브라우저에 게스트 세션이 저장돼요.</p>
      <div class="auth-or">이메일로 로그인</div>
      <div class="form-row">
        <div class="form-field" style="flex:1 1 200px"><label for="authEmail">이메일</label><input id="authEmail" type="email" autocomplete="email" placeholder="you@example.com"></div>
        <div class="form-field" style="flex:1 1 160px"><label for="authPass">비밀번호</label><input id="authPass" type="password" autocomplete="current-password" placeholder="6자 이상"></div>
      </div>
      <div class="auth-row">
        <button class="btn ghost" type="button" id="authLoginBtn">로그인</button>
        <button class="btn ghost" type="button" id="authSignupBtn">회원가입</button>
      </div>
      <div class="auth-or">또는</div>
      <button class="btn ghost" type="button" id="authGithubBtn"><svg class="ic"><use href="#i-external"/></svg>GitHub로 로그인</button>
      <p class="form-err" id="authErr" hidden></p>
    </div>`);
  const showErr = (msg) => { const el = $('#authErr'); if (el) { el.hidden = false; el.textContent = msg; } };
  $('#authGuestBtn').onclick = async () => {
    const b = $('#authGuestBtn'); b.disabled = true; b.textContent = '연결 중…';
    try { await cloudApi.signInGuest(); closeModal(); toast('게스트 계정으로 클라우드에 연결했어요'); }
    catch (err) { b.disabled = false; b.textContent = '게스트로 바로 시작 (익명 로그인)'; showErr(err?.message || String(err)); }
  };
  const creds = () => ({ email: $('#authEmail').value.trim(), pass: $('#authPass').value });
  $('#authLoginBtn').onclick = async () => {
    const { email, pass } = creds();
    if (!email || !pass) return showErr('이메일과 비밀번호를 입력해 주세요.');
    try { await cloudApi.signInEmail(email, pass); closeModal(); toast('로그인했어요. 클라우드와 동기화합니다'); }
    catch (err) { showErr(err?.message || String(err)); }
  };
  $('#authSignupBtn').onclick = async () => {
    const { email, pass } = creds();
    if (!email || !pass) return showErr('이메일과 비밀번호를 입력해 주세요.');
    try {
      const r = await cloudApi.signUpEmail(email, pass);
      if (r.needsConfirm) showErr('가입 확인 메일을 보냈어요. 메일함에서 확인 링크를 누른 뒤 로그인해 주세요.');
      else { closeModal(); toast('회원가입 완료! 클라우드와 동기화합니다'); }
    } catch (err) { showErr(err?.message || String(err)); }
  };
  $('#authGithubBtn').onclick = async () => {
    try { await cloudApi.signInGithub(); }
    catch (err) { showErr((err?.message || String(err)) + ' — Supabase Auth에서 GitHub provider를 켜야 동작해요.'); }
  };
}

function openAccountModal() {
  const u = cloud.user;
  if (!u) return;
  openModal(`<div class="modal-head"><div><h3>클라우드 계정</h3><p>${esc(u.is_anonymous ? '게스트(익명) 계정' : (u.email || '로그인됨'))}</p></div><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <p class="form-hint">user id: <code>${esc(u.id)}</code></p>
      <p class="form-hint">회의실 ${rooms.length}개 · 팀원 ${members.length}명 · 마지막 동기화 ${cloud.lastSyncAt ? esc(fmtDateTime(cloud.lastSyncAt)) : '—'}</p>
      <p class="form-hint">로그아웃해도 이 브라우저의 로컬 데이터는 그대로 남아요.</p>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" id="acctSyncBtn"><svg class="ic"><use href="#i-refresh"/></svg>지금 동기화</button>
      <button class="btn ghost danger-text" type="button" id="acctOutBtn">로그아웃</button>
    </div>`);
  $('#acctSyncBtn').onclick = async () => {
    try { await pushCloudNow(); toast('클라우드에 저장했어요'); } catch (e) { toast('동기화 실패: ' + (e?.message || e)); }
  };
  $('#acctOutBtn').onclick = async () => { await cloudApi.signOut(); closeModal(); toast('로그아웃했어요'); };
}

// ═══════════════════════════════════════════════════════════
//  Init
// ═══════════════════════════════════════════════════════════
function setupKeyboardHide() {
  const vv = window.visualViewport;
  if (!vv) return;
  const apply = () => {
    const kb = window.innerHeight - vv.height > 140;
    document.body.classList.toggle('kb-open', kb);
  };
  vv.addEventListener('resize', apply);
  apply();
}

function init() {
  $('#brandMascot').innerHTML = mascotSVG();
  applyTheme();
  setView('chat');
  renderSidebar();
  updateChatHeader();
  renderMessages(true);
  renderSquad();
  renderApi();
  renderAccount();
  bindEvents();
  setupKeyboardHide();
  updateComposerState();
  renderQuoteBar();
  maybeShowOnboarding();
  cloudBoot();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline shell optional */ });
    });
  }
}

init();

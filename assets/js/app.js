// ═══════════════════════════════════════════════════════════
//  SyncRoom — AI 원탁 회의실 · app controller
// ═══════════════════════════════════════════════════════════
import {
  PROVIDERS, MEMBER_COLORS, MEMBER_EMOJIS, uid, newRoom,
  loadSettings, saveSettings, loadMembers, saveMembers,
  loadRooms, saveRooms, loadActive, saveActive,
  loadStats, saveStats, loadGuideTab, saveGuideTab, clearAll, levelInfo, josa,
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
  if (v === 'squad') renderSquad();
  if (v === 'api') renderApi();
  closeSidebar();
}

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
    <p class="welcome-note">지금은 <b>체험(데모) 모드</b>로 키 없이도 대화를 굴려볼 수 있어요 · <button class="link-btn" data-goto="api">무료 API 키 연결하기</button></p>
  </div>`;
}

function scrollBottom() {
  const box = $('#messages');
  requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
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
  if (scroll) scrollBottom();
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

function pushMessage(m) {
  const room = activeRoom();
  room.messages.push(m);
  room.updatedAt = Date.now();
  saveRooms(rooms);
  const box = $('#messages');
  const list = box.querySelector('#msgList');
  if (!list) {
    renderMessages(true);
  } else {
    const tr = $('#typingRow');
    const html = messageHTML(m, memberNames());
    if (tr) tr.insertAdjacentHTML('beforebegin', html); else list.insertAdjacentHTML('beforeend', html);
    const nodes = [...list.querySelectorAll('.msg:not(.typing)')];
    nodes.forEach(n => n.classList.remove('is-new'));
    nodes[nodes.length - 1]?.classList.add('is-new');
    scrollBottom();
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
    return `<button type="button" class="mp-item ${i === mentionState.sel ? 'is-sel' : ''} ${isAll ? 'mp-all' : ''}" role="option" data-mp="${i}">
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

  // cloud account + external AI summon
  $('#accountBtn').addEventListener('click', () => { if (cloud.user) openAccountModal(); else openAuthModal(); });
  $('#summonBtn').addEventListener('click', openSummonModal);
  $('#summonBtnM').addEventListener('click', openSummonModal);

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
}

async function enterCloudMode() {
  await syncFromCloud();
  subscribeActiveRoom();
  startPollFallback();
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

function openSummonModal() {
  if (!cloud.user) {
    toast('외부 AI 소환은 클라우드 로그인 후에 쓸 수 있어요');
    openAuthModal();
    return;
  }
  openModal(`<div class="modal-head"><div><h3>외부 AI 소환</h3><p>봇 연결 문구를 복사해 피클 같은 외부 AI에게 붙여넣으면 이 회의실에 답장해요.</p></div><button class="icon-btn" data-close-modal aria-label="닫기"><svg class="ic"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="form-field" style="flex:1 1 180px"><label for="summonName">봇 이름</label><input id="summonName" type="text" maxlength="40" value="피클" autocomplete="off"></div>
        <div class="form-field" style="flex:1 1 220px"><label for="summonRole">역할</label><input id="summonRole" type="text" maxlength="80" value="외부 AI 팀장" autocomplete="off"></div>
      </div>
      <div><button class="btn primary" type="button" id="summonGo"><svg class="ic"><use href="#i-spark"/></svg>소환 문구 만들기</button></div>
      <p class="form-err" id="summonErr" hidden></p>
      <div id="summonResult"></div>
      <div class="auth-or">이 회의실의 외부 AI</div>
      <div class="summon-list" id="summonBots"><p class="form-hint">불러오는 중…</p></div>
    </div>`, { wide: true });
  $('#summonGo').onclick = async () => {
    const errEl = $('#summonErr'); errEl.hidden = true;
    const name = $('#summonName').value.trim() || '피클';
    const role = $('#summonRole').value.trim();
    const btn = $('#summonGo'); btn.disabled = true;
    try {
      await pushCloudNow(); // 회의실이 클라우드에 있어야 봇을 만들 수 있어요
      const res = await cloudApi.createBot(activeRoom().id, { name, role, emoji: '🤖', color: '#A78BFA' });
      showSummonResult(res.bot, res.token);
      await loadSummonBots();
    } catch (err) {
      errEl.hidden = false; errEl.textContent = err?.message || String(err);
    } finally { btn.disabled = false; }
  };
  loadSummonBots();
}

function showSummonResult(bot, token) {
  const room = activeRoom();
  const text = cloudApi.buildSummonPrompt({ bot, token, roomId: room.id, roomTitle: room.title });
  const host = $('#summonResult');
  if (!host) return;
  host.innerHTML = `<div class="summon-card">
    <h4>${esc(bot.emoji || '🤖')} ${esc(bot.name)} 소환 문구가 준비됐어요</h4>
    <p>아래 문구를 통째로 복사해서 <b>피클(외부 AI)</b>에게 붙여넣으세요. 외부 AI가 <code>bot-api</code>의 <code>/poll</code>로 메시지를 읽고 <code>/reply</code>로 답장을 남기면 이 회의실에 바로 나타나요.</p>
    <textarea id="summonText" readonly spellcheck="false">${esc(text)}</textarea>
    <div class="sc-actions">
      <button class="btn primary" type="button" id="summonCopyBtn"><svg class="ic"><use href="#i-copy"/></svg>소환 문구 복사</button>
      <span class="summon-token">토큰은 지금 한 번만 보여요 · ${esc(bot.token_prefix)}…</span>
    </div>
  </div>`;
  $('#summonCopyBtn').onclick = async () => {
    const ok = await copyText(text);
    toast(ok ? '소환 문구를 복사했어요 — 외부 AI에게 붙여넣어 주세요' : '복사에 실패했어요. 문구를 길게 눌러 복사해 주세요');
  };
}

async function loadSummonBots() {
  const host = $('#summonBots');
  if (!host) return;
  try {
    const bots = await cloudApi.listBots(activeRoomId);
    if (!bots.length) {
      host.innerHTML = `<p class="form-hint">아직 연결된 외부 AI가 없어요. 위에서 첫 외부 AI를 소환해 보세요.</p>`;
      return;
    }
    host.innerHTML = bots.map(b => `<div class="summon-bot" style="--mc:${esc(b.color || '#A78BFA')}">
      <span class="sb-emoji">${esc(b.emoji || '🤖')}</span>
      <span><b>${esc(b.name)}</b> <small>${esc(b.role || '외부 AI')}</small></span>
      <span class="sb-meta">${b.status === 'active' ? '연결됨' : b.status === 'pending' ? '대기' : '중지됨'} · ${esc(b.token_prefix)}…<br>${b.last_reply_at ? '마지막 답장 ' + esc(fmtDateTime(Date.parse(b.last_reply_at))) : '답장 기록 없음'}</span>
      <button class="btn tiny ghost danger-text" type="button" data-del-bot="${esc(b.id)}" title="연결 삭제" aria-label="연결 삭제"><svg class="ic"><use href="#i-trash"/></svg></button>
    </div>`).join('');
    host.querySelectorAll('[data-del-bot]').forEach(btn => {
      btn.onclick = () => confirmModal({
        title: '외부 AI 연결을 삭제할까요?',
        desc: '이 봇 토큰은 바로 쓸 수 없게 돼요. 지난 답장은 회의실에 남아요.',
        okLabel: '삭제',
        onOk: async () => {
          try { await cloudApi.deleteBot(btn.dataset.delBot); toast('외부 AI 연결을 삭제했어요'); } catch (e) { toast('삭제 실패: ' + (e?.message || e)); }
          openSummonModal();
        },
      });
    });
  } catch (err) {
    host.innerHTML = `<p class="form-err">${esc(err?.message || String(err))}</p>`;
  }
}

// ═══════════════════════════════════════════════════════════
//  Init
// ═══════════════════════════════════════════════════════════
function init() {
  $('#brandMascot').innerHTML = mascotSVG();
  applyTheme();
  setView('chat');
  renderSidebar();
  updateChatHeader();
  renderMessages(true);
  renderSquad();
  renderApi();
  bindEvents();
  updateComposerState();
  renderQuoteBar();
  cloudBoot();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline shell optional */ });
    });
  }
}

init();

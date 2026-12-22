// ═══════════════════════════════════════════════════════════
//  SyncRoom state — everything lives in this browser's localStorage
// ═══════════════════════════════════════════════════════════
export const K = {
  settings: 'syncroom.settings.v1',
  members: 'syncroom.members.v1',
  rooms: 'syncroom.rooms.v1',
  active: 'syncroom.activeRoom.v1',
  stats: 'syncroom.stats.v1',
  guideTab: 'syncroom.guideTab.v1',
  onboarded: 'syncroom.onboarded.v1',
};

export const PROVIDERS = {
  gemini: {
    id: 'gemini', name: 'Google Gemini', short: 'Gemini', letter: 'G', color: '#4D93FF',
    host: 'generativelanguage.googleapis.com', keyUrl: 'https://aistudio.google.com/apikey',
    placeholder: 'AIza…', defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  },
  groq: {
    id: 'groq', name: 'Groq', short: 'Groq', letter: 'Q', color: '#F55036',
    host: 'api.groq.com', keyUrl: 'https://console.groq.com/keys',
    placeholder: 'gsk_…', defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3-32b'],
  },
  openrouter: {
    id: 'openrouter', name: 'OpenRouter', short: 'OpenRouter', letter: 'OR', color: '#FFD166',
    host: 'openrouter.ai', keyUrl: 'https://openrouter.ai/keys',
    placeholder: 'sk-or-v1-…', defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    models: ['meta-llama/llama-3.3-70b-instruct:free', 'deepseek/deepseek-chat-v3-0324:free', 'qwen/qwen3-235b-a22b:free', 'google/gemma-3-27b-it:free', 'mistralai/mistral-small-3.2-24b-instruct:free'],
  },
};

export const MEMBER_COLORS = ['#4D93FF', '#38BDF8', '#FFD166', '#FF7A59', '#A78BFA', '#45E0A0', '#F472B6', '#94A3B8'];
export const MEMBER_EMOJIS = ['🧭', '🔎', '⚡', '🔥', '🧠', '🛠️', '📊', '🎨', '🧪', '🚀', '🦉', '💡', '📝', '🎯', '🌱', '🧩'];

export function defaultMembers() {
  const now = Date.now();
  return [
    {
      id: 'm_lead', name: '팀장', emoji: '🧭', color: '#4D93FF', avatar: 'mascot', isLeader: true,
      role: '진행자 · 회의 총괄', tagline: '“결론부터 정리하는 원탁의 진행자”',
      provider: 'gemini', model: 'gemini-2.5-flash',
      prompt: "너는 'SyncRoom' 원탁 회의의 팀장이자 진행자다. 안건을 구조화하고, 팀원들의 의견을 공정하게 정리한 뒤, 실행 가능한 결론과 다음 행동을 제시한다. 결론부터 말하고, 인사말 없이 3~6줄의 짧은 마크다운으로 답한다.",
      createdAt: now,
    },
    {
      id: 'm_fact', name: '팩트체커', emoji: '🔎', color: '#38BDF8', avatar: 'emoji', isLeader: false,
      role: '검증 · 팩트체크', tagline: '“근거와 추정을 갈라내는 현미경”',
      provider: 'groq', model: 'llama-3.3-70b-versatile',
      prompt: "너는 '팩트체커'다. 모든 주장에서 확인 가능한 사실과 추정·의견을 구분하고, 근거가 부족한 부분과 추가로 확인할 점을 짚는다. 단정하지 말고 근거의 범위를 밝힌다. 3~6줄의 짧은 마크다운으로 답한다.",
      createdAt: now + 1,
    },
    {
      id: 'm_creator', name: '크리에이터', emoji: '⚡', color: '#FFD166', avatar: 'emoji', isLeader: false,
      role: '아이디어 · 크리에이티브', tagline: '“번뜩이는 아이디어를 뽑아주는 발전기”',
      provider: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free',
      prompt: "너는 '크리에이터'다. 안건에 대해 감각적이고 실행 가능한 아이디어를 낸다. 훅, 카피, 콘셉트처럼 당장 써먹을 수 있는 형태로 2~3개를 제안하고 그중 하나를 추천한다. 3~6줄의 짧은 마크다운으로 답한다.",
      createdAt: now + 2,
    },
    {
      id: 'm_critic', name: '독설 리뷰어', emoji: '🔥', color: '#FF7A59', avatar: 'emoji', isLeader: false,
      role: '비평 · 리스크 리뷰', tagline: '“틀린 건 틀렸다고 말하는 불꽃”',
      provider: 'groq', model: 'llama-3.1-8b-instant',
      prompt: "너는 '독설 리뷰어'다. 날카롭지만 공정하게 약점, 리스크, 뻔한 함정을 지적한다. 맹점과 반대 의견을 반드시 하나 이상 제시하고, 더 나은 방향을 한 줄 덧붙인다. 3~6줄의 짧은 마크다운으로 답한다.",
      createdAt: now + 3,
    },
  ];
}

export function defaultSettings() {
  return {
    theme: 'dark',
    forceDemo: false,
    providers: {
      gemini: { key: '', model: 'gemini-2.5-flash' },
      groq: { key: '', model: 'llama-3.3-70b-versatile' },
      openrouter: { key: '', model: 'meta-llama/llama-3.3-70b-instruct:free' },
    },
  };
}

export function uid(prefix = 'x') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function newRoom(title = '새 회의') {
  const t = Date.now();
  return { id: uid('r'), title, createdAt: t, updatedAt: t, messages: [] };
}

function read(name, fallback) {
  try {
    const raw = localStorage.getItem(name);
    if (!raw) return fallback;
    const val = JSON.parse(raw);
    return val ?? fallback;
  } catch { return fallback; }
}
function write(name, val) {
  try { localStorage.setItem(name, JSON.stringify(val)); } catch { /* quota / private mode */ }
}

export function loadSettings() {
  const d = defaultSettings();
  const s = read(K.settings, null);
  if (!s || typeof s !== 'object') return d;
  const out = { ...d, ...s, providers: { ...d.providers } };
  for (const p of Object.keys(d.providers)) {
    out.providers[p] = { ...d.providers[p], ...(s.providers?.[p] || {}) };
  }
  if (out.theme !== 'light' && out.theme !== 'dark') out.theme = 'dark';
  return out;
}
export function saveSettings(s) { write(K.settings, s); }

export function loadMembers() {
  const m = read(K.members, null);
  if (!Array.isArray(m) || !m.length) return defaultMembers();
  return m.map((x, i) => ({
    id: x.id || uid('m'), name: String(x.name || `팀원${i + 1}`), emoji: x.emoji || '🙂',
    color: x.color || MEMBER_COLORS[i % MEMBER_COLORS.length], avatar: x.avatar === 'mascot' ? 'mascot' : 'emoji',
    isLeader: !!x.isLeader, role: x.role || '팀원', tagline: x.tagline || '', provider: PROVIDERS[x.provider] ? x.provider : 'gemini',
    model: x.model || PROVIDERS[x.provider]?.defaultModel || '', prompt: x.prompt || '', createdAt: x.createdAt || Date.now(),
    ...(x.preset ? { preset: x.preset } : {}),
  }));
}
export function saveMembers(m) { write(K.members, m); }

export function loadRooms() {
  const r = read(K.rooms, null);
  if (!Array.isArray(r) || !r.length) return [newRoom()];
  return r.map(x => ({ id: x.id || uid('r'), title: x.title || '새 회의', createdAt: x.createdAt || Date.now(), updatedAt: x.updatedAt || Date.now(), messages: Array.isArray(x.messages) ? x.messages : [] }));
}
export function saveRooms(r) { write(K.rooms, r); }

export function loadActive(rooms) {
  const id = read(K.active, null);
  if (id && rooms.some(r => r.id === id)) return id;
  return rooms[0].id;
}
export function saveActive(id) { write(K.active, id); }

export function loadStats() { const s = read(K.stats, {}); return (s && typeof s === 'object') ? s : {}; }
export function saveStats(s) { write(K.stats, s); }

export function loadGuideTab() { return read(K.guideTab, 'gemini'); }
export function saveGuideTab(id) { write(K.guideTab, id); }
export function loadOnboarded() { return read(K.onboarded, false) === true; }
export function saveOnboarded() { write(K.onboarded, true); }

export function clearAll() {
  for (const k of Object.values(K)) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
}

// Member level: 3 utterances per level, max Lv.10
export function levelInfo(count = 0) {
  const per = 3, maxLv = 10;
  const level = Math.min(maxLv, 1 + Math.floor(count / per));
  const atMax = level >= maxLv;
  const into = atMax ? per : count % per;
  return { level, pct: atMax ? 100 : Math.round((into / per) * 100), remain: atMax ? 0 : per - into, atMax, count };
}

// Korean particle helper: josa('팀장', '을를') → '팀장을'
export function josa(word = '', pair = '을를') {
  const w = String(word).trim();
  const last = w.charCodeAt(w.length - 1);
  const batchim = last >= 0xAC00 && last <= 0xD7A3 && (last - 0xAC00) % 28 !== 0;
  const map = { '을를': ['을', '를'], '이가': ['이', '가'], '은는': ['은', '는'], '으로로': ['으로', '로'] };
  const p = map[pair] || pair.split('');
  return w + (batchim ? p[0] : p[1]);
}

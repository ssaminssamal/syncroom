// ═══════════════════════════════════════════════════════════
//  체험(데모) 모드 — API 키 없이도 회의가 굴러가게 하는 내장 시뮬레이터
// ═══════════════════════════════════════════════════════════
import { stripMd } from './markdown.js';

const clip = (s = '', n = 40) => {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n).trimEnd() + '…' : t;
};
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.abs(h);
}
const pick = (arr, seed) => arr[seed % arr.length];

const STOP = new Set(['그리고', '그래서', '이거', '저거', '어떻게', '뭐', '좀', '해줘', '하자', '우리', '진짜', '너무', '그냥', '이번', '오늘', '내일', '관련', '대한', '있는', '없는', '같은', '하면', '해요', '있어', '없어', '같아', '인데', '해서', '부터', '까지', '보다', '처럼', '이랑', '하고', '하며', '뭐가', '좋을까', '알려줘', '추천해줘', '모아줘', '뽑아줘', '잡아줘', '짜줘', '해봐', '있나', '주세요', '해주세요', '생각', '정리', '회의', '이야기', '질문', '대해', '위해']);

function cleanTopic(text) {
  return stripMd(String(text || '').replace(/@[^\s@]+/g, ' ')).replace(/^[\s"'“”]+|[\s"'“”]+$/g, '').trim();
}
function keywordsOf(text) {
  const words = cleanTopic(text).split(/[\s,.!?~·/\\()[\]{}<>:"'“”‘’—–-]+/).filter(w => w.length >= 2 && !STOP.has(w) && !/^(해|있|없|같|입|됩|합|했|하)[가-힣]{0,2}$/.test(w));
  const uniq = [];
  for (const w of words) { if (!uniq.includes(w)) uniq.push(w); if (uniq.length >= 3) break; }
  return uniq;
}

function excerpt(text = '', n = 26) {
  const lines = String(text).split('\n').map(x => x.trim()).filter(Boolean);
  while (lines.length > 1 && /^(\*\*|#{1,4}\s|>)/.test(lines[0])) lines.shift();
  const body = lines.join(' ').replace(/^(\d+[.)]|[-•])\s*/g, '').replace(/\s+/g, ' ').replace(/^-+\s*/, '');
  const clean = stripMd(body).replace(/[#>*`"“”']/g, '').replace(/\s+/g, ' ').trim();
  return clip(clean, n);
}

export function archetypeOf(member) {
  const s = `${member.name || ''} ${member.role || ''}`;
  if (member.isLeader) return 'lead';
  if (/팀장|진행|리드|총괄/.test(s)) return 'lead';
  if (/팩트|검증|사실|리서치|조사/.test(s)) return 'fact';
  if (/크리에이|아이디어|카피|기획|창작|마케팅/.test(s)) return 'creator';
  if (/리뷰|독설|비평|비판|검수/.test(s)) return 'critic';
  return 'generic';
}

/**
 * @param {object} p
 * @param {object} p.member  member object
 * @param {Array}  p.history [{kind:'user'|'ai', name, role, isLeader, text}]
 * @param {string} p.mode    'normal' | 'mention' | 'relay' | 'summary'
 * @param {string} p.lastUserText
 */
export function demoReply({ member, history = [], mode = 'normal', lastUserText = '', relay = null }) {
  const arch = archetypeOf(member);
  const seed = hash(`${member.id}|${lastUserText}|${history.length}|${mode}|${arch}`);

  // ── context ──
  const userText = lastUserText || [...history].reverse().find(m => m.kind === 'user')?.text || '';
  const topic = clip(cleanTopic(userText), 44) || '이번 안건';
  const topicQ = `“${topic}”`;
  const kws = keywordsOf(userText);
  const kw = kws[0] || clip(topic, 12);
  const kw2 = kws[1] || kw;

  const aiMsgs = history.filter(m => m.kind === 'ai');
  // AI messages spoken in the current round (after the last user message)
  let roundAi = [];
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].kind === 'user') break;
    roundAi.unshift(history[i]);
  }
  const lastOther = (arr) => { for (let k = arr.length - 1; k >= 0; k--) { if (arr[k].name !== member.name) return arr[k]; } return null; };
  const prev = roundAi.length ? lastOther(roundAi) : null;
  const prevClip = prev ? excerpt(prev.text, 26) : '';
  const roundAis = roundAi.filter(m => m.name !== member.name);
  const speakerLine = roundAis.length
    ? roundAis.map(m => m.name).join(', ')
    : '다른 팀원';
  const prevRef = prev ? `앞서 ${prev.name} 님이 “${prevClip}”라고 했는데,` : '';
  const otherNames = history.filter(m => m.kind === 'ai' && m.name !== member.name).slice(-3).map(m => m.name);

  const mentionLead = {
    lead: '지목해 주셔서 바로 정리해 볼게요.',
    fact: '지목해 주셔서 검증부터 들어갑니다.',
    creator: '불러주셨으니 아이디어부터 드릴게요.',
    critic: '부르셨으니 독설부터 갑니다.',
    generic: '불러주셔서 제 관점으로 답할게요.',
  }[arch];

  if (mode === 'summary') return summaryReply({ member, topic, kw, history, seed });

  // ── LEAD ──
  if (arch === 'lead') {
    const decision = pick([
      '이 안건에서 오늘 꼭 하나만 고르자면 무엇인지 맞추는 것부터예요.',
      '목표를 한 문장으로 좁히고, 이번 주 안에 끝낼 수 있는 것만 남기는 게 좋겠어요.',
      '누가 · 언제 · 무엇을 세 칸만 채우면 이 회의는 끝납니다.',
    ], seed);
    const view = pick([
      '완벽한 계획보다 하루면 끝나는 작은 버전으로 먼저 확인해 보는 쪽이 안전해요.',
      `'${kw}'를 기준으로 안을 두세 개 놓고 비교해 봅시다.`,
      '공통점을 먼저 맞추고, 갈리는 지점은 마지막에 정리하는 순서가 빠릅니다.',
    ], seed >> 3);
    const next = prev
      ? `앞선 ${prev.name} 님 말에 한 가지씩만 보태고, 나머지 팀원도 짧게 의견 부탁해요.`
      : mode === 'relay' ? '이어서 각자 관점에서 한 가지씩만 보태 주세요. 짧게라도 꼭 한마디씩.'
      : otherNames.length ? `다음은 ${otherNames.join(', ')} 순서로 들어볼게요. 짧게라도 꼭 한마디씩.` : '각자 관점에서 한 가지씩만 보태 주세요.';
    const head = mode === 'mention' ? `${mentionLead}\n\n` : mode === 'relay' ? `**릴레이 ${relay ? relay.i + '/' + relay.total : ''} 발언**\n\n` : '';
    return `${head}**${topicQ} — 안건부터 정리해 볼게요.**

- **결정할 것**: ${decision}
- **접근**: 각자 관점 한 가지씩만 말하고, 겹치는 의견은 합쳐서 실행 항목으로 만들죠.
- **제 생각**: ${view}

${next}`;
  }

  // ── FACT ──
  if (arch === 'fact') {
    const verified = `지금 기록에는 날짜·수치·조건처럼 바로 검증할 값은 아직 없어요. ${topicQ}에 숫자가 들어가면 기준일과 출처부터 붙여야 합니다.`;
    const guess = prev
      ? `${prev.name} 님의 “${prevClip}” — 방향은 타당하지만 아직 확인 전인 추정이 섞여 있어요.`
      : `“~하면 될 것 같다”는 문장은 의견이에요. 그대로 결론에 넣으면 나중에 뒤집히기 쉬워요.`;
    const check = pick([
      '공식 문서·요금/정책 페이지·최근 사례를 하나씩만 확인해도 절반은 정리돼요.',
      `'${kw}' 관련 근거는 최소 2개 이상 교차 확인한 뒤 결론에 넣는 걸 권해요.`,
      `확인할 것: 기준일, 대상 범위, 예외 조건. 이 세 가지만 적어도 충분합니다.`,
    ], seed);
    const head = mode === 'mention' ? `${mentionLead}\n\n` : '';
    return `${head}**검증 관점에서 짚어봅니다.**

- **확인 가능한 사실**: ${verified}
- **추정으로 보이는 부분**: ${guess}
- **더 확인할 것**: ${check}

저는 확인 전 내용은 결론과 분리해서 적어 두는 쪽을 추천합니다.`;
  }

  // ── CREATOR ──
  if (arch === 'creator') {
    const hook = pick([
      `“${kw}”, 딱 한 문장으로 끝내는 법`,
      `아직도 ${kw} 그대로 하세요?`,
      `돈 안 들이고 ${kw} 바꾸는 3가지`,
      `${kw} 잘하는 사람만 아는 한 가지`,
    ], seed);
    const small = pick([
      `오늘 ${10 + (seed % 40)}분이면 끝낼 수 있는 최소 버전.`,
      '한 명이 초안 하나만 들고 오면 내일 바로 시작할 수 있어요.',
      `필요한 것만 남기면 ${kw} 하나만 남습니다.`,
    ], seed >> 2);
    const expand = pick([
      `한 번 해보고 반응이 좋으면 포맷을 ${kw2}로 넓혀요.`,
      `첫 버전이 먹히면 같은 포맷으로 2·3편을 이어가죠.`,
      `잘 되면 다른 팀에도 같은 방식을 복사해요.`,
    ], seed >> 5);
    const head = mode === 'mention' ? `${mentionLead}\n\n` : '';
    return `${head}**아이디어 3안**

1. **작게 먼저** — ${topicQ}를 한 문장으로 줄이고, ${small}
2. **감각 훅** — ${hook} — 첫 문장에서 시선을 잡아요.
3. **확장판** — ${expand}

제 추천은 **2번**이에요. 작은 노력으로 반응을 제일 빨리 볼 수 있거든요.`;
  }

  // ── CRITIC ──
  if (arch === 'critic') {
    const blind = pick([
      '“다들 좋다”는 말만 모으면 회의가 아니라 응원단이죠.',
      '가장 비싼 실수는 틀린 방향으로 열심히 달리는 거예요.',
      '초안 없이 “같이 정하자”를 반복하면 늘 같은 자리에서 끝납니다.',
    ], seed);
    const oppose = pick([
      '이번 주는 계획 세우지 말고, 한 명이 두 시간 만에 초안 하나만 들고 오세요.',
      '여러 안을 나란히 놓는 것보다 하나를 골라 끝까지 밀어붙이는 게 낫습니다.',
      '아이디어보다 “누가 책임질지”가 먼저 정해져야 해요.',
    ], seed >> 3);
    const prevLine = prev ? `\n- **${prev.name} 님 말에**: 맞는 말인데요, ${pick(['누가 언제까지 할지는 빠져 있어요.', '그걸로 끝내면 또 “좋은 아이디어네요”로 끝납니다.', '그 부분이 제일 위험한 가정이에요.'], seed >> 4)}` : '';
    const head = mode === 'mention' ? `${mentionLead}\n\n` : '';
    return `${head}**독설 한마디부터.**

- **${topicQ}** — 좋게 말하면 계획, 나쁘게 말하면 희망사항이에요. 숫자와 마감이 없으면 아무 일도 안 일어납니다.
- **맹점**: ${blind}${prevLine}
- **반대 의견**: ${oppose}
- **대안 한 줄**: 기준 하나와 마감 하나만 정하고, 나머지는 다 덜어내세요.`;
  }

  // ── GENERIC (custom teammates) ──
  const angle = pick([
    `제가 보기엔 ${kw}부터 손대는 게 순서예요.`,
    `전체를 다 다루기보다 ${kw}, 딱 한 조각만 골라보죠.`,
    `${kw}에서 익숙한 방식 하나만 바꿔도 체감이 달라져요.`,
    `${topicQ}는 작게 쪼개면 오늘 안에 첫걸음이 나와요.`,
  ], seed);
  const close = pick([
    '작게라도 지금 바로 해볼 수 있는 것부터 정하면 좋겠어요.',
    '다음 발언자가 이어서 구체적으로 다듬어 줬으면 합니다.',
    '제 역할은 여기까지고, 실행 쪽은 다른 팀원 의견을 더 들어볼게요.',
  ], seed >> 2);
  const prevLine2 = prev
    ? `${prev.name} 님의 “${prevClip}”에 한 가지를 더 얹자면, 저는 ${kw2} 쪽도 같이 챙겨야 한다고 봐요.`
    : close;
  const head = mode === 'mention' ? `${mentionLead}\n\n` : '';
  return `${head}**${member.name}의 시선 — ${member.role || '팀원'}**

- ${angle}
- ${prevLine2}
- ${close}`;
}

// ── LEAD final summary ──
function summaryReply({ member, topic, kw, history, seed }) {
  const topicQ = `“${topic}”`;
  const aiMsgs = history.filter(m => m.kind === 'ai');
  // keep the latest utterance per speaker (this round preferred)
  let round = [];
  for (let i = history.length - 1; i >= 0; i--) { if (history[i].kind === 'user') break; round.unshift(history[i]); }
  const src = (round.length ? round : aiMsgs).filter(m => m.name !== member.name);
  const latest = new Map();
  for (const m of src) { if (!latest.has(m.name)) latest.set(m.name, m); }
  const arr = [...latest.values()];

  const archMap = { lead: null, fact: null, creator: null, critic: null, generic: [] };
  for (const m of arr) {
    const a = archetypeOfFromName(m.name, m.role, m.isLeader);
    if (a === 'lead') archMap.lead = m;
    else if (a === 'generic') archMap.generic.push(m);
    else archMap[a] = m;
  }

  const bullets = [];
  if (archMap.fact) bullets.push(`**사실 확인** — ${archMap.fact.name}: ${excerpt(archMap.fact.text, 44)}`);
  if (archMap.creator) bullets.push(`**아이디어** — ${archMap.creator.name}: ${excerpt(archMap.creator.text, 44)}`);
  if (archMap.critic) bullets.push(`**리스크** — ${archMap.critic.name}: ${excerpt(archMap.critic.text, 44)}`);
  for (const g of archMap.generic.slice(0, 2)) bullets.push(`**${g.name}** — ${excerpt(g.text, 44)}`);
  while (bullets.length < 3) {
    bullets.push([
      `핵심은 “${topic}”를 한 문장으로 좁히는 것.`,
      `당장 할 수 있는 작은 버전을 먼저 정해요.`,
      `기준일과 마감을 숫자로 적어 둡니다.`,
    ][bullets.length]);
  }

  const openQ = archMap.critic
    ? pick(['누가 책임지고 언제까지 할지가 아직 비어 있어요.', '숫자와 마감이 정해지지 않았어요.', '반대 의견을 반영할지 아직 결론이 안 났어요.'], seed)
    : pick(['일정과 담당자 확정이 남았어요.', '실제 수치 확인이 아직 필요해요.', '다음 회의 전까지 결과를 봐야 해요.'], seed);

  const conclusion = pick([
    `하나를 골라 이번 주 안에 작은 버전으로 먼저 확인하기.`,
    `목표를 한 문장으로 줄이고, 실행 항목 3개만 오늘 확정하기.`,
    `완벽한 계획 대신 하루면 끝나는 초안으로 빠르게 검증하기.`,
  ], seed);

  return `## 회의록 요약 — ${topic}

**결론** — ${topicQ} · ${conclusion}

${bullets.slice(0, 3).map(b => `- ${b}`).join('\n')}
- **남은 쟁점** — ${openQ}

**실행 항목**
1. ${pick([`${kw} 초안을 한 명이 이번 주 안에 작성해 공유`, `필요한 자료·근거 2개를 교차 확인`, `일정표에 마감일 한 줄로 못 박기`], seed)}.
2. ${pick([`작은 버전을 먼저 해보고 숫자로 결과 확인`, `담당자와 마감을 정해 다음 회의 전까지 진행`, `초안을 바탕으로 다음 회의에서 한 번 더 검수`], seed >> 2)}.
3. ${pick([`결과를 보고 확장할지 접을지 결정`, `남은 쟁점은 다음 안건으로 넘기기`, `팀원 각자 한 가지씩 아이디어 필터링`], seed >> 4)}.

_다음 회의 전까지 각자 한 가지씩 확인해 오면 됩니다._`;
}

function archetypeOfFromName(name = '', role = '', isLeader = false) {
  return archetypeOf({ name, role, isLeader });
}

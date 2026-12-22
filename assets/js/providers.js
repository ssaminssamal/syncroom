// ═══════════════════════════════════════════════════════════
//  Providers — 브라우저에서 무료 API를 직접 호출
//  Gemini (generativelanguage.googleapis.com)
//  Groq   (api.groq.com)
//  OpenRouter (openrouter.ai)
//  키는 호출 시점에 localStorage에서 읽어 그대로 전달만 함.
// ═══════════════════════════════════════════════════════════
import { PROVIDERS, josa } from './store.js';

export class AIError extends Error {
  constructor(message, detail = '') { super(message); this.name = 'AIError'; this.detail = detail; }
}

const BASE_RULES = `

[공통 규칙]
- 항상 한국어로 답한다.
- 마크다운을 써도 좋다(굵게, 목록, 소제목). 인사말·서론은 생략한다.
- 이전 발언자들의 이름을 정확히 부르며 반응한다.
- 400자 내외, 3~6줄의 짧은 발언으로 답한다.`;

const truncate = (s = '', n = 600) => (s.length > n ? s.slice(0, n) + '…' : s);
const particle = (w, pair) => { const j = josa(w, pair); return j.slice(String(w).length); };

export function systemPrompt(member) {
  const base = member.prompt?.trim() || `너는 ${member.name}(${member.role || '팀원'})다. 원탁 회의에서 자기 역할에 맞게 짧고 분명하게 발언한다.`;
  return base + BASE_RULES;
}

export function buildTranscript(history = [], limit = 18) {
  const items = history.slice(-limit);
  return items.map(m => {
    const quote = m.quote ? ` (인용: “${truncate(m.quote.text, 80)}” — ${m.quote.author})` : '';
    if (m.kind === 'user') return `- 사용자(나): ${truncate(m.text, 500)}${quote}`;
    return `- ${m.name}(${m.role || '팀원'}): ${truncate(m.text, 600)}${quote}`;
  }).join('\n');
}

export function buildInstruction({ member, mode = 'normal', relay = null }) {
  if (mode === 'summary') {
    return `지금까지의 회의 전체를 '최종 회의록'으로 정리하세요. 정확한 형식: 첫 줄 "## 회의록 요약 — (안건 한 줄)", 다음 줄 "**결론** — (한 줄)", 다음 핵심 포인트 불릿 3개(각각 앞선 팀원 발언을 요약), "- **남은 쟁점** — (한 줄)", 마지막에 "**실행 항목**" 제목 아래 번호 목록 2~4개. 다른 말은 덧붙이지 마세요.`;
  }
  if (mode === 'relay') {
    const i = relay?.i || 1, total = relay?.total || 1;
    return `릴레이 회의 ${i}/${total}번째 발언입니다. 지금까지의 기록(특히 앞선 팀원들의 발언)을 읽고 ${member.name}의 역할에 맞게 의견을 보태거나 교차 검수하세요. 앞선 발언 중 최소 하나를 이름을 들어 언급하세요.`;
  }
  if (mode === 'mention') {
    return `사용자가 방금 @${josa(member.name, '을를')} 지목해 말을 걸었습니다. 위 기록의 마지막 사용자 메시지에 ${member.name}로서 직접 답하세요.`;
  }
  return `위 기록을 읽고 ${member.name}(${member.role || '팀원'})로서 지금 안건에 대한 네 발언을 이어가세요. 사용자의 마지막 메시지에 직접 답하고, 앞선 AI 발언이 있으면 최소 한 번 언급하며 동의 또는 반박하세요. 같은 말을 반복하지 마세요.`;
}

export function buildUserContent({ member, history, mode, relay, lastUserText }) {
  const transcript = buildTranscript(history);
  const instruction = buildInstruction({ member, mode, relay });
  return `[지금까지의 회의 기록]
${transcript || '(아직 기록이 없습니다)'}

[이번 발언 지시]
${instruction}${lastUserText ? `\n\n[사용자의 마지막 메시지]\n${truncate(lastUserText, 800)}` : ''}`;
}

async function safeFetch(url, opts, providerShort) {
  try {
    return await fetch(url, opts);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new AIError(`${providerShort}: 네트워크에 연결할 수 없거나 브라우저에서 요청이 차단됐어요. 연결을 확인하고 다시 시도해 주세요.`);
  }
}

async function httpError(res, providerId) {
  let detail = '';
  try {
    const j = await res.json();
    detail = j?.error?.message || j?.error?.status || j?.message || JSON.stringify(j).slice(0, 200);
  } catch { /* ignore */ }
  const name = PROVIDERS[providerId].short;
  const s = res.status;
  if (s === 400) {
    if (/api key not valid|api_key_invalid|invalid api key|api key expired/i.test(detail)) {
      return new AIError(`${name}: API 키가 올바르지 않아요. 키를 다시 확인해 주세요.`, detail);
    }
    return new AIError(`${name}: 요청이 거절됐어요. 모델 이름을 확인해 주세요.`, detail);
  }
  if (s === 401 || s === 403) return new AIError(`${name}: API 키가 올바르지 않거나 권한이 없어요. 설정에서 키를 다시 확인해 주세요.`, detail);
  if (s === 404) return new AIError(`${name}: 모델을 찾을 수 없어요. 모델 이름을 확인해 주세요.`, detail);
  if (s === 429) return new AIError(`${name}: 무료 한도를 초과했어요. 잠시 후 다시 시도해 주세요.`, detail);
  if (s >= 500) return new AIError(`${name}: 제공자 서버에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.`, detail);
  return new AIError(`${name}: 요청에 실패했어요 (HTTP ${s}).`, detail);
}

async function callGemini({ key, model, system, user, signal }) {
  const m = model.replace(/^models\//, '');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
  const res = await safeFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.9, maxOutputTokens: 1024 },
    }),
    signal,
  }, 'Gemini');
  if (!res.ok) throw await httpError(res, 'gemini');
  const data = await res.json();
  if (data?.promptFeedback?.blockReason) {
    throw new AIError(`Gemini가 이 요청을 차단했어요 (${data.promptFeedback.blockReason}). 표현을 바꿔 다시 시도해 보세요.`);
  }
  const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  if (!text) throw new AIError('Gemini가 빈 응답을 보냈어요. 모델 이름을 확인하거나 다시 시도해 주세요.');
  return { text, model: m };
}

async function callOpenAICompatible({ providerId, key, model, system, user, signal }) {
  const isGroq = providerId === 'groq';
  const url = isGroq ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions';
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  if (!isGroq) {
    headers['HTTP-Referer'] = 'https://ssaminssamal.github.io/syncroom/';
    headers['X-Title'] = 'SyncRoom';
  }
  const res = await safeFetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.85,
      max_tokens: 1024,
    }),
    signal,
  }, PROVIDERS[providerId].short);
  if (!res.ok) throw await httpError(res, providerId);
  const data = await res.json();
  if (data?.error) throw new AIError(`${PROVIDERS[providerId].short}: ${data.error.message || '요청이 거절됐어요.'}`);
  let content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) content = content.map(p => p?.text || '').join('');
  const text = String(content || '').trim();
  if (!text) throw new AIError(`${PROVIDERS[providerId].short}가 빈 응답을 보냈어요. 모델 이름을 확인하거나 다른 모델로 바꿔 보세요.`);
  return { text, model };
}

/**
 * 실제 API 호출
 */
export async function generateReply({ member, settings, history, mode = 'normal', relay = null, lastUserText = '', signal }) {
  const providerId = PROVIDERS[member.provider] ? member.provider : 'gemini';
  const cfg = settings.providers[providerId] || {};
  const key = (cfg.key || '').trim();
  const model = (member.model || cfg.model || PROVIDERS[providerId].defaultModel || '').trim();
  if (!key) throw new AIError(`${PROVIDERS[providerId].short} API 키가 설정되지 않았어요. API 키 설정에서 키를 넣어 주세요.`);
  if (!model) throw new AIError('모델 이름이 비어 있어요. 스쿼드에서 이 팀원의 모델을 정해 주세요.');

  const system = systemPrompt(member);
  const user = buildUserContent({ member, history, mode, relay, lastUserText });

  if (providerId === 'gemini') return callGemini({ key, model, system, user, signal });
  return callOpenAICompatible({ providerId, key, model, system, user, signal });
}

/**
 * 연결 테스트 — 키가 유효한지(가능하면 모델명까지) 확인
 * @returns {{ok:boolean, message:string}}
 */
export async function testProvider(providerId, key, model) {
  const p = PROVIDERS[providerId];
  const k = (key || '').trim();
  const m = (model || p.defaultModel || '').trim().replace(/^models\//, '');
  if (!k) return { ok: false, message: '먼저 API 키를 입력해 주세요.' };

  try {
    if (providerId === 'gemini') {
      const res = await safeFetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(k)}&pageSize=1000`, {}, p.short);
      if (!res.ok) { const e = await httpError(res, providerId); return { ok: false, message: e.message }; }
      const data = await res.json();
      const names = (data.models || []).map(x => String(x.name || '').replace(/^models\//, ''));
      const hasModel = !m || names.includes(m);
      if (!hasModel) return { ok: true, message: `키는 유효해요! 다만 모델명 “${m}”${particle(m, '을를')} 목록에서 찾지 못했어요. 모델 칸을 바꿔 보세요. (사용 가능 ${names.length}개)` };
      return { ok: true, message: `연결 성공! Gemini 키가 유효하고 “${m}” 모델을 사용할 수 있어요.` };
    }
    if (providerId === 'groq') {
      const res = await safeFetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${k}` } }, p.short);
      if (!res.ok) { const e = await httpError(res, providerId); return { ok: false, message: e.message }; }
      const data = await res.json();
      const ids = (data.data || []).map(x => x.id);
      const hasModel = !m || ids.includes(m);
      if (!hasModel) return { ok: true, message: `키는 유효해요! 다만 모델명 “${m}”${particle(m, '을를')} 목록에서 찾지 못했어요. 모델 칸을 바꿔 보세요. (사용 가능 ${ids.length}개)` };
      return { ok: true, message: `연결 성공! Groq 키가 유효하고 “${m}” 모델을 사용할 수 있어요.` };
    }
    // openrouter
    const res = await safeFetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${k}` } }, p.short);
    if (!res.ok) { const e = await httpError(res, providerId); return { ok: false, message: e.message }; }
    const data = await res.json();
    const label = data?.data?.label ? ` (${data.data.label})` : '';
    const freeNote = /:free$/.test(m) ? ' 무료 모델을 쓰고 있어요.' : ` “${m}” 모델은 무료 목록(:free)이 아닐 수 있으니 크레딧을 확인해 주세요.`;
    return { ok: true, message: `연결 성공! OpenRouter 키가 유효해요${label}.${freeNote}` };
  } catch (err) {
    return { ok: false, message: err?.message || '연결 테스트에 실패했어요.' };
  }
}

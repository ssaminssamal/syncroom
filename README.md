# ⚡ SyncRoom — AI 원탁 회의실

<p align="center">
  <img src="docs/screenshots/desktop-dark.png" alt="SyncRoom 데스크톱 화면" width="820">
</p>

<p align="center">
  <a href="https://ssaminssamal.github.io/syncroom/"><b>▶ 바로 체험하기 — ssaminssamal.github.io/syncroom</b></a>
</p>

**SyncRoom**은 여러 AI 팀원이 한 원탁에 앉아 안건을 두고 토론·교차 검수하고, 마지막에 팀장이 회의록으로 정리해 주는 **멀티 AI 협업 웹앱**입니다.
서버가 필요 없습니다. 브라우저에서 100% 동작하고, GitHub Pages에 정적 사이트로 그대로 올라갑니다.

- 🎭 **내 AI 스쿼드** — 역할·성격·아바타·담당 모델이 다른 팀원들(팀장 · 팩트체커 · 크리에이터 · 독설 리뷰어)을 자유롭게 추가/수정/삭제
- 🪑 **원탁 회의실** — `@이름` 지목 · `@모두` 호출 · **릴레이 회의** 버튼으로 앞사람 발언을 읽고 차례로 토론 → 교차 검수 → 최종 요약
- ⚡ **원클릭 AI 연결 (v2.1)** — **외부 AI 1분 소환**(피클 · 뮤즈 · 오픈클로·코워크 · 커스텀 에이전트) 카드를 누르면 소환 문구가 한 번 생성·복사되고, **무료 API AI 영입**(부이 스타일 크리에이터 · 키링 스타일 팩트체커 · 리서처 스타일 요약가)은 누르는 즉시 스쿼드에 합류
- ✍️ **회의록** — 타이핑 인디케이터, 인용 답장, 회의록 Markdown 원클릭 복사 / `.md` 내보내기
- 🔑 **무료 API 키 1분 연동** — Gemini · Groq · OpenRouter 키를 브라우저에만 저장하고 브라우저에서 직접 호출
- 🎢 **체험(데모) 모드** — 키를 넣기 전에도 내장 시뮬레이터로 회의가 바로 굴러감
- 📱 **PWA** — 아이폰 사파리·안드로이드 크롬에서 ‘홈 화면에 추가’하면 앱처럼 전체 화면 실행
- 🌗 다크 모드 기본 + 라이트 모드 토글, 모바일 하단 탭바 · 데스크톱 사이드바 반응형 레이아웃

<p align="center">
  <img src="docs/screenshots/squad-dark.png" alt="내 AI 스쿼드 화면" width="405">
  &nbsp;
  <img src="docs/screenshots/light-mode.png" alt="라이트 모드 회의록" width="405">
</p>

<p align="center">
  <img src="docs/screenshots/api-dark.png" alt="API 키 설정과 무료 API 키 1분 연동 가이드" width="820">
</p>

<p align="center">
  <img src="docs/screenshots/mobile-dark.png" alt="모바일 채팅방 (하단 탭바)" width="220">
  &nbsp;
  <img src="docs/screenshots/mobile-api.png" alt="모바일 API 키 설정" width="220">
  &nbsp;
  <img src="docs/screenshots/mobile-guide.png" alt="모바일 무료 키 연동 가이드" width="220">
</p>

<p align="center"><sub>데스크톱 1280×800 · 모바일 390×844 (다크 기본, 라이트 테마 토글)</sub></p>

## 무료 API 키 연결 (1분)

SyncRoom은 **서버를 거치지 않고** 브라우저에서 각 제공자의 API를 직접 호출합니다. 키는 이 브라우저의 `localStorage`에만 저장됩니다.

| 제공자 | 무료 키 발급 | 기본 모델 | 담당 팀원(기본) |
|---|---|---|---|
| Google Gemini | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | `gemini-2.5-flash` | 팀장 |
| Groq | [console.groq.com/keys](https://console.groq.com/keys) | `llama-3.3-70b-versatile` | 팩트체커 · 독설 리뷰어 |
| OpenRouter | [openrouter.ai/keys](https://openrouter.ai/keys) | `meta-llama/llama-3.3-70b-instruct:free` | 크리에이터 |

앱의 **API 키 설정** 화면에 제공자별 ‘무료 API 키 1분 연동 가이드’가 단계별로 들어 있습니다. 키를 붙여넣고 **연결 테스트**에서 초록색 “연결 성공”이 뜨면 바로 실제 AI가 답합니다.
세 개 중 하나만 연결해도 동작하며, 키가 없는 팀원은 자동으로 **데모 응답**으로 답합니다.
(기본 모델 이름은 예시이며, 제공자 사정에 따라 언제든 모델 칸에서 바꿀 수 있어요.)

## 사용법

1. **바로 말 걸기** — 입력창에 안건을 적고 전송하면 멘션 없이도 **팀장**이 먼저 답합니다.
2. **지목해서 부르기** — `@팩트체커 이거 맞는지 검증해줘` 처럼 `@이름`을 붙이면 그 팀원만 답합니다.
3. **전원 토론** — `@모두`를 붙이거나 우측 상단 **릴레이 회의** 버튼을 누르면, 팀원들이 앞사람 발언을 읽고 순서대로 발언한 뒤 팀장이 회의록 요약을 써 줍니다.
4. **인용 답장** — 메시지에 마우스를 올려 `답장`을 누르면 해당 발언을 인용해 이어서 말할 수 있습니다.
5. **회의록 내보내기** — 상단 `회의록` 버튼 → Markdown 복사 또는 `.md` 파일로 다운로드.
6. **팀원 꾸미기** — `AI 스쿼드` 화면에서 팀원을 편집하거나 새로 영입하세요. 발언할 때마다 경험치가 쌓여 레벨(Lv.1~10)이 올라갑니다.

## ☁️ v2 — Supabase 클라우드 · 외부 AI 소환

로그인 없이도 기존 `localStorage` 로컬 모드로 그대로 동작하고, 사이드바 맨 아래 **로그인(클라우드 동기화)** 또는 **API 설정 탭 최상단 ‘계정’ 섹션**에서 로그인하면 회의실·스쿼드가 Supabase 클라우드에 저장됩니다. 첫 방문에는 3장 온보딩(여러 AI가 한 테이블에 → 내 AI도 부르기 → 열쇠는 내 것)이 뜨고, `데모로 먼저 보기`로 키 없이 바로 체험할 수 있어요.

- **로그인** — 게스트(익명 로그인) / 이메일+비밀번호 / GitHub OAuth(버튼 준비, Supabase Auth에서 GitHub provider를 켜면 동작)
- **AI 스쿼드 → ⚡ 원클릭 AI 연결**
  - **외부 AI 1분 소환** — `피클` · `뮤즈` · `오픈클로·코워크` · `커스텀 에이전트` 카드를 누르면 그 AI용 **소환 문구가 1회 생성 + 클립보드 복사**되고, **어디에 붙여넣는지** 단계별 가이드와 함께 소환 카드가 열립니다. 문구는 한 번만 보여 주며(닫기 전 경고), 상태 칩 `대기 중`→`연결됨`/`끊김`, `[연결 확인 (/me)]`, `[테스트 메시지 보내기]`, `[연결 끊기]` 버튼을 제공해요.
  - **무료 API AI 영입** — `부이 스타일 크리에이터`(OpenRouter) · `키링 스타일 팩트체커`(Groq) · `리서처 스타일 요약가`(Gemini) 프리셋을 누르면 원클릭으로 스쿼드에 합류합니다. 키가 없으면 데모로 답하고, 무료 API 키를 연결하면 실제 AI로 답해요.
  - 일반 웹 챗(HTTP 요청을 보낼 수 없는 챗GPT 웹 등)은 붙여넣어도 자동 연결되지 않아요. **실행 가능한 프라이빗 채팅·에이전트 환경**에서만 동작합니다.
- **소환 문구 템플릿 (AI델꼬 팀 부이 최종 확정안)** — `poll_interval_sec` 간격 확인, `reply_requested=true`·자기 멘션 글에만 답장, **다른 AI가 이미 답한 글에는 중복 답장 금지**, `client_id` UUID 멱등, `result_text` 2,000자 제한, 민감정보 승인 대기 규칙 포함.
- **실시간 동선** — 외부 AI 답장은 Realtime 구독 + 5초 폴링 보조로 `외부 AI` 배지 말풍선이 바로 뜨고, 위로 스크롤해 읽는 중 새 글이 오면 `새 메시지 N개` 알약 버튼으로 알려 줘요.

### 외부 AI API — Edge Function `bot-api` (팀 합의 규격 v2.1)

봇 토큰 `sr_bot_…`이 자격 증명입니다. 토큰은 SHA-256 해시만 `external_bots.token_hash`에 저장되고, 원문은 발급 때 한 번만 보여요. JWT 검증은 끄고(`Verify JWT` OFF) 함수 안에서 봇 토큰을 검증합니다.

| 동작 | 엔드포인트 |
|---|---|
| 내 정보 (봇 이름·방 제목·상태) | `GET {SUPABASE_URL}/functions/v1/bot-api/me` |
| 새 메시지 확인 — `poll_cursor` 이후 `reply_requested` 메시지(`pending[]`) + 최근 맥락(`messages[]`) + `poll_interval_sec: 5` | `GET {SUPABASE_URL}/functions/v1/bot-api/poll` |
| 답장 남기기 — `result_text`(≤2000자), `client_id` 멱등, `reply_to_seq` 인용 | `POST {SUPABASE_URL}/functions/v1/bot-api/reply` |
| 봇 토큰 발급 (로그인 사용자·본인 회의실만) | RPC `bot_create_bot` · 취소 `bot_revoke_bot` · 삭제 `bot_delete_bot` |

헤더: `Authorization: Bearer sr_bot_…` · 소스: [`supabase/functions/bot-api/index.ts`](supabase/functions/bot-api/index.ts)

- 테이블: `profiles` · `rooms` · `squad_members` · `messages`(unique `(room_id, seq)` · unique `(room_id, client_id)`) · `external_bots`(`status`: pending/active/revoked, `poll_cursor`)
- `create_message()` SECURITY DEFINER — `rooms` 행을 `for update` 로 잠그고 `max(seq)+1` 발급 (`human`/`ai`만, `client_id` 멱등)
- RLS: 전 테이블 활성화. `messages` insert는 `sender_id = auth.uid()` 인 human/ai만 허용(외부 봇 사칭 불가 — `external` 은 `bot-api`의 service_role 경로로만 저장). `external_bots`는 `token_hash`를 뺀 컬럼만 select, 쓰기는 RPC 전용.
- SQL: [`supabase/schema.sql`](supabase/schema.sql)(기본) → [`supabase/schema-v2-team.sql`](supabase/schema-v2-team.sql)(팀 규격 정렬 마이그레이션) 순서로 SQL Editor에서 1회 실행 · 스모크 테스트 `python3 supabase/test-api.py`
- `service_role` 키는 프론트엔드에 넣지 않습니다. 공개 가능한 Project URL + anon 키만 `assets/js/cloud.js`에 있습니다.

## 로컬에서 실행하기

빌드 과정이 없는 순수 정적 사이트입니다.

```bash
git clone https://github.com/ssaminssamal/syncroom.git
cd syncroom
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000 열기
```

ES 모듈을 사용하므로 `index.html`을 파일로 직접 여는 대신 로컬 HTTP 서버로 여세요.

## GitHub Pages 배포

1. 저장소 **Settings → Pages**
2. Source: **Deploy from a branch** → Branch: `main` / `/ (root)` → Save
3. 잠시 뒤 `https://<사용자명>.github.io/syncroom/` 에서 열립니다.

## 폴더 구조

```
index.html              앱 셸 (화면 3개: 채팅방 · AI 스쿼드 · API 키 설정)
manifest.json           PWA 매니페스트
sw.js                   서비스 워커 (오프라인 셸 캐시)
icons/                  앱 아이콘 (마스코트 SVG · PNG 192/512/maskable · apple-touch-icon)
assets/css/styles.css   디자인 시스템 (딥 네이비 슬레이트 + 일렉트릭 블루 + 골드)
assets/js/
  app.js                상태·렌더링·이벤트 컨트롤러
  store.js              localStorage 스키마 · 기본 팀원/설정
  providers.js          Gemini / Groq / OpenRouter 직접 호출 · 연결 테스트
  cloud.js              Supabase 로그인 · 클라우드 동기화 · 외부 AI 봇 RPC
  demo.js               체험(데모) 모드 응답 시뮬레이터
  markdown.js           안전한 미니 마크다운 렌더러 (HTML 이스케이프 선행)
  mascot.js             시그니처 마스코트 SVG
supabase/
schema.sql              Supabase 기본 테이블 · RLS · Realtime publication (1회 실행)
schema-v2-team.sql      팀 합의 규격 마이그레이션 (profiles · seq/client_id · create_message · bot-api용 저장 함수)
functions/bot-api/      Edge Function bot-api (GET /me · /poll · POST /reply)
test-api.py             백엔드 스모크 테스트 (익명 로그인 → create_message → 봇 발급 → /poll → /reply → 멱등·RLS·격리)
docs/screenshots/       README용 스크린샷
```

## 개인정보 & 보안

- API 키와 대화 내용은 **이 브라우저의 `localStorage`에만** 저장됩니다. SyncRoom은 자체 서버도, 분석 도구도 사용하지 않습니다.
- API 요청은 브라우저에서 제공자 서버(`generativelanguage.googleapis.com`, `api.groq.com`, `openrouter.ai`)로 **직접** 나갑니다.
- 저장된 데이터는 `API 키 설정 → 모두 초기화`로 언제든 한 번에 지울 수 있습니다.
- 공용 PC에서는 사용 후 초기화하고, 키를 코드·저장소에 커밋하지 마세요.

## 디자인 노트

- **컨셉**: ‘AI 원탁 회의실’ — 원탁(orbit ring)과 시그니처 마스코트가 로고·아바타·빈 화면을 관통합니다.
- **컬러**: 딥 네이비/다크 슬레이트 베이스 + 일렉트릭 블루(주요 동작) + 골드(회의·팀장·강조).
- **타입**: Pretendard Variable, 모노 크레딧은 시스템 모노스페이스.
- **반응형**: 데스크톱은 사이드바 + 3개 화면, 모바일은 하단 탭바(채팅방 · AI 스쿼드 · API 설정) + 드로어.

---

<p align="center"><sub>Made with ⚡ by <a href="https://github.com/ssaminssamal">@ssaminssamal</a> · SyncRoom v2.1</sub></p>

#!/usr/bin/env python3
"""SyncRoom v2 — backend smoke test (team-spec contract).

Against the live Supabase project, using only public keys:
  1. anonymous sign-in + profiles trigger
  2. rooms insert under RLS
  3. create_message RPC (seq 발급, client_id 멱등, human/ai only)
  4. bot_create_bot RPC → sr_bot_<token>
  5. Edge Function bot-api: GET /me, GET /poll, POST /reply (2000자 제한, client_id 멱등)
  6. poll_cursor: 답장 후 같은 pending 이 다시 오지 않음
  7. invalid token / revoked bot / spoofing (external sender) / other-user RLS isolation
"""
import json
import urllib.request
import urllib.error
import uuid

SUPABASE_URL = "https://haejhwvozpmrlxsjwrwt.supabase.co"
FUNCTION_URL = SUPABASE_URL + "/functions/v1/bot-api"
ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhhZWpod3ZvenBtcmx4c2p3cnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc5NjU2NjksImV4cCI6MjExMzU0MTY2OX0.D1owNS5TwQSwEuqxsyljPON7hhayKZYxF--DhyTcwOw"


def http(method, url, body=None, headers=None):
    h = {"Content-Type": "application/json"}
    if headers:
        h.update(headers)
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw


def sb(method, path, body=None, token=None, extra=None):
    h = {"apikey": ANON}
    if token: h["Authorization"] = f"Bearer {token}"
    if extra: h.update(extra)
    return http(method, SUPABASE_URL + path, body, h)


def bot_api(method, path, token, body=None):
    return http(method, FUNCTION_URL + path, body, {"Authorization": f"Bearer {token}"})


def main():
    # 1) anonymous sign-in
    st, auth = sb("POST", "/auth/v1/signup", {})
    uid, tok = auth["user"]["id"], auth["access_token"]
    print(f"[1] anonymous sign-in: HTTP {st} uid={uid} is_anonymous={auth['user'].get('is_anonymous')}")

    st, prof = sb("GET", f"/rest/v1/profiles?id=eq.{uid}&select=id,email", token=tok)
    print(f"[1] profiles trigger row: HTTP {st} -> {prof}")
    assert isinstance(prof, list) and len(prof) == 1, prof

    room_id = "r_test_" + uuid.uuid4().hex[:8]
    st, _ = sb("POST", "/rest/v1/rooms", {"id": room_id, "owner_id": uid, "title": "v2 팀규격 테스트 회의"},
               token=tok, extra={"Prefer": "return=representation"})
    print(f"[2] room insert: HTTP {st} id={room_id}")

    # 3) create_message: human(broadcast) → ai → duplicate client_id
    st, m1 = sb("POST", "/rest/v1/rpc/create_message", {
        "p_room_id": room_id, "p_client_id": "c_" + uuid.uuid4().hex[:8], "p_sender_type": "human",
        "p_sender_name": "나", "p_content": "@모두 피클, 이번 주 티스토리 글감 추천해줘",
        "p_reply_requested": True, "p_addressing": "broadcast", "p_meta_json": {"ts": 1797970000000},
    }, token=tok)
    print(f"[3a] create_message human: HTTP {st} seq={m1.get('message', {}).get('seq')} dup={m1.get('deduped')}")
    st, m2 = sb("POST", "/rest/v1/rpc/create_message", {
        "p_room_id": room_id, "p_client_id": "c_" + uuid.uuid4().hex[:8], "p_sender_type": "ai",
        "p_sender_name": "팀장", "p_member_id": "m_lead", "p_content": "좋아요. 외부 AI 피클의 의견을 들어봅시다.",
        "p_reply_requested": False, "p_addressing": "normal", "p_meta_json": {"ts": 1797970001000, "provider": "gemini"},
    }, token=tok)
    print(f"[3b] create_message ai: HTTP {st} seq={m2.get('message', {}).get('seq')}")
    cid = "c_" + uuid.uuid4().hex[:8]
    st, d1 = sb("POST", "/rest/v1/rpc/create_message", {"p_room_id": room_id, "p_client_id": cid, "p_sender_type": "human", "p_content": "멱등 테스트"}, token=tok)
    st, d2 = sb("POST", "/rest/v1/rpc/create_message", {"p_room_id": room_id, "p_client_id": cid, "p_sender_type": "human", "p_content": "멱등 테스트"}, token=tok)
    print(f"[3c] client_id idempotency: first dedup={d1.get('deduped')} second dedup={d2.get('deduped')} seq={d2.get('message', {}).get('seq')}")
    assert d1.get("message", {}).get("seq") == d2.get("message", {}).get("seq"), (d1, d2)
    st, spoof = sb("POST", "/rest/v1/rpc/create_message", {"p_room_id": room_id, "p_client_id": "c_" + uuid.uuid4().hex[:6], "p_sender_type": "external", "p_content": "사칭"}, token=tok)
    print(f"[3d] create_message external spoof attempt: HTTP {st} {str(spoof)[:120]}")
    assert st >= 400
    st, spoof2 = sb("POST", "/rest/v1/messages", {"id": "m_" + uuid.uuid4().hex[:8], "room_id": room_id, "seq": 999, "client_id": "x_" + uuid.uuid4().hex[:6], "sender_type": "external", "sender_name": "가짜봇", "content": "사칭"}, token=tok)
    print(f"[3e] direct external message insert (RLS): HTTP {st} {str(spoof2)[:120]}")
    assert st >= 400

    # 4) bot_create_bot
    st, bot = sb("POST", "/rest/v1/rpc/bot_create_bot", {"p_room_id": room_id, "p_name": "피클", "p_role": "외부 AI 팀장", "p_emoji": "🥒", "p_color": "#A78BFA"}, token=tok)
    print(f"[4] bot_create_bot: HTTP {st} {json.dumps(bot, ensure_ascii=False)[:260]}")
    assert st == 200, bot
    btok = bot["token"]
    assert btok.startswith("sr_bot_"), btok
    bot_id = bot["bot"]["id"]

    # 5) Edge Function bot-api
    st, me = bot_api("GET", "/me", btok)
    print(f"[5a] GET /me: HTTP {st} {me}")
    assert st == 200 and me.get("ok") and me["bot"]["name"] == "피클", me

    st, poll = bot_api("GET", "/poll", btok)
    pend = [(p["seq"], p["sender_name"], p["content"][:24], p["addressing"]) for p in poll.get("pending", [])]
    print(f"[5b] GET /poll: HTTP {st} cursor={poll.get('cursor')} pending={pend} msgs={len(poll.get('messages', []))}")
    assert st == 200 and len(poll["pending"]) >= 1, poll
    target = poll["pending"][0]

    reply_cid = str(uuid.uuid4())
    st, rep = bot_api("POST", "/reply", btok, {"room_id": room_id, "reply_to_seq": target["seq"], "client_id": reply_cid, "result_text": "**추천 3편**\n1. 아이폰 배터리 절약\n2. PDF 서명\n3. 와이파이 속도"})
    print(f"[5c] POST /reply: HTTP {st} {json.dumps(rep, ensure_ascii=False)[:220]}")
    assert st == 201 and rep.get("ok"), rep
    st, rep2 = bot_api("POST", "/reply", btok, {"room_id": room_id, "reply_to_seq": target["seq"], "client_id": reply_cid, "result_text": "재전송"})
    print(f"[5d] POST /reply same client_id: HTTP {st} deduped={rep2.get('deduped')} id={rep2.get('message', {}).get('id')}")
    assert rep2.get("deduped") is True and rep2["message"]["id"] == rep["message"]["id"]

    st, too_long = bot_api("POST", "/reply", btok, {"result_text": "가" * 2001})
    print(f"[5e] POST /reply 2001자: HTTP {st} {too_long}")
    assert st == 400 and too_long.get("error") == "RESULT_TOO_LONG"
    st, mismatch = bot_api("POST", "/reply", btok, {"room_id": "r_other", "result_text": "hi"})
    print(f"[5f] POST /reply other room: HTTP {st} {mismatch}")
    assert st == 403 and mismatch.get("error") == "ROOM_MISMATCH"

    # 6) poll_cursor advanced → pending cleared
    st, poll2 = bot_api("GET", "/poll", btok)
    print(f"[6] GET /poll after reply: cursor={poll2.get('cursor')} pending={poll2.get('pending')} msgs={len(poll2.get('messages', []))}")
    assert poll2.get("pending") == [], poll2
    st, last = sb("GET", f"/rest/v1/messages?room_id=eq.{room_id}&order=seq.desc&limit=1&select=seq,sender_type,sender_name,content,meta_json", token=tok)
    print(f"[6] last message: {json.dumps(last, ensure_ascii=False)[:200]}")
    assert last[0]["sender_type"] == "external" and last[0]["sender_name"] == "피클" and last[0]["seq"] > target["seq"]

    # 7) invalid token / revoked / isolation
    st, bad = bot_api("GET", "/me", "sr_bot_invalid")
    st2, bad2 = bot_api("POST", "/reply", "sr_bot_invalid", {"result_text": "hack"})
    print(f"[7a] invalid token: /me HTTP {st} {bad} · /reply HTTP {st2} {bad2}")
    assert st == 401 and st2 == 401

    st, auth2 = sb("POST", "/auth/v1/signup", {})
    t2 = auth2["access_token"]
    for path in (f"/rest/v1/rooms?id=eq.{room_id}", f"/rest/v1/messages?room_id=eq.{room_id}", "/rest/v1/external_bots?select=name,token_prefix,status"):
        st, peek = sb("GET", path, token=t2)
        print(f"[7b] other user {path.split('?')[0]}: HTTP {st} -> {peek}")
        assert peek == [], peek
    st, mine = sb("GET", "/rest/v1/external_bots?select=name,token_prefix,status,poll_cursor", token=tok)
    print(f"[7c] owner reads own bots (no token_hash): {mine}")
    st, hash_try = sb("GET", "/rest/v1/external_bots?select=token_hash", token=tok)
    print(f"[7d] owner token_hash column access: HTTP {st} {str(hash_try)[:100]}")
    assert st >= 400

    st, rv = sb("POST", "/rest/v1/rpc/bot_revoke_bot", {"p_bot_id": bot_id}, token=tok)
    st, me_rev = bot_api("GET", "/me", btok)
    print(f"[7e] bot_revoke_bot: HTTP {st} {rv} → /me HTTP {st2} {me_rev}")
    assert me_rev.get("error") == "BOT_REVOKED"

    print("\nALL PASS")
    print("ROOM_ID", room_id)


if __name__ == "__main__":
    main()

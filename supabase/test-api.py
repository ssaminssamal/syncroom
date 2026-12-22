#!/usr/bin/env python3
"""SyncRoom v2 — Supabase backend smoke test.

Checks, against the live Supabase project (public anon key only):
  1. anonymous sign-in
  2. rooms / messages insert under RLS
  3. bot_create_bot RPC (owner, authenticated)
  4. bot_poll (GET, anon key only) – sees pending messages
  5. bot_reply (POST, anon key only) – stores an external_bot message
  6. bot_poll again – pending cleared, reply visible
  7. invalid token rejected
  8. another user cannot read the room / messages / bots (RLS isolation)
"""
import json
import urllib.request
import urllib.error
import uuid

BASE = "https://haejhwvozpmrlxsjwrwt.supabase.co"
# Public anon (legacy JWT) key — safe to ship in a browser; RLS enforces access.
ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhhZWpod3ZvenBtcmx4c2p3cnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc5NjU2NjksImV4cCI6MjExMzU0MTY2OX0.D1owNS5TwQSwEuqxsyljPON7hhayKZYxF--DhyTcwOw"


def req(method, path, body=None, token=None, extra=None):
    headers = {"apikey": ANON, "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra:
        headers.update(extra)
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def main():
    # 1) anonymous sign-in
    st, auth = req("POST", "/auth/v1/signup", {})
    uid = auth["user"]["id"]
    tok = auth["access_token"]
    print(f"[1] anonymous sign-in: HTTP {st} uid={uid} is_anonymous={auth['user'].get('is_anonymous')}")

    room_id = "r_test_" + uuid.uuid4().hex[:8]
    # 2) room + messages
    st, _ = req("POST", "/rest/v1/rooms", {"id": room_id, "owner_id": uid, "title": "v2 API 테스트 회의"},
                token=tok, extra={"Prefer": "return=representation"})
    print(f"[2a] room insert: HTTP {st} id={room_id}")
    msgs = [
        {"id": "m_t1_" + uuid.uuid4().hex[:6], "room_id": room_id, "sender_type": "user", "sender_name": "나",
         "member_id": None, "content": "피클, 이번 주 티스토리 글감 추천해줘", "reply_to_id": None,
         "meta_json": {"ts": 1797970000000}, "created_at": "2026-12-22T20:00:00.000Z"},
        {"id": "m_t2_" + uuid.uuid4().hex[:6], "room_id": room_id, "sender_type": "ai", "sender_name": "팀장",
         "member_id": "m_lead", "content": "좋아요. 외부 AI 피클의 의견을 들어봅시다.", "reply_to_id": None,
         "meta_json": {"ts": 1797970001000, "provider": "gemini"}, "created_at": "2026-12-22T20:00:01.000Z"}, 
    ]
    st, r = req("POST", "/rest/v1/messages", msgs, token=tok, extra={"Prefer": "return=representation"})
    print(f"[2b] messages insert: HTTP {st} -> {[x['id'] for x in r] if isinstance(r, list) else r}")

    # 3) bot_create_bot
    st, bot = req("POST", "/rest/v1/rpc/bot_create_bot",
                  {"p_room_id": room_id, "p_name": "피클", "p_role": "외부 AI 팀장", "p_emoji": "🥒", "p_color": "#A78BFA"},
                  token=tok)
    print(f"[3] bot_create_bot: HTTP {st} {json.dumps(bot, ensure_ascii=False)[:300]}")
    assert st == 200, bot
    btok = bot["token"]

    # 4) poll via GET with anon key only
    st, poll = req("GET", "/rest/v1/rpc/bot_poll?p_token=" + btok)
    pend = [(p["sender_name"], p["content"][:30]) for p in poll.get("pending", [])]
    print(f"[4] bot_poll GET: HTTP {st} ok={poll.get('ok')} pending={pend} msgs={len(poll.get('messages', []))}")
    # first poll (never replied): pending = the latest message only
    assert poll.get("ok") and len(poll["pending"]) == 1 and poll["pending"][0]["sender_name"] == "팀장", poll

    # 5) reply via POST with anon key only
    st, rep = req("POST", "/rest/v1/rpc/bot_reply",
                  {"p_token": btok, "p_content": "**추천 3편**\n1. 아이폰 배터리 절약\n2. PDF 서명\n3. 와이파이 속도",
                   "p_reply_to_id": poll["pending"][-1]["id"]})
    print(f"[5] bot_reply POST: HTTP {st} {json.dumps(rep, ensure_ascii=False)[:300]}")
    assert st == 200 and rep.get("ok"), rep

    # 6) poll again – pending cleared
    st, poll2 = req("GET", "/rest/v1/rpc/bot_poll?p_token=" + btok)
    last = poll2["messages"][-1]
    print(f"[6] bot_poll² GET: pending={poll2.get('pending')} msgs={len(poll2.get('messages', []))} "
          f"last=({last['sender_type']}/{last['sender_name']}) {last['content'][:24]!r}")
    assert poll2["pending"] == [] and last["sender_type"] == "external_bot"

    # 7) invalid token
    st, bad = req("POST", "/rest/v1/rpc/bot_reply", {"p_token": "srb_wrong", "p_content": "hack"})
    print(f"[7] invalid token reply: HTTP {st} {bad}")
    st, bad = req("GET", "/rest/v1/rpc/bot_poll?p_token=srb_wrong")
    print(f"[7] invalid token poll: HTTP {st} {bad}")
    assert bad.get("ok") is False

    # 8) RLS isolation: another anonymous user
    st, auth2 = req("POST", "/auth/v1/signup", {})
    t2 = auth2["access_token"]
    for path in (f"/rest/v1/rooms?id=eq.{room_id}", f"/rest/v1/messages?room_id=eq.{room_id}",
                 "/rest/v1/external_bots?select=name,token_prefix"):
        st, peek = req("GET", path, token=t2)
        print(f"[8] other user {path.split('?')[0]}: HTTP {st} -> {peek}")
        assert peek == [], peek
    st, mine = req("GET", "/rest/v1/external_bots?select=name,token_prefix,is_active", token=tok)
    print(f"[8] owner reads own bots: HTTP {st} -> {mine}")

    # 9) anon (no user) cannot touch rooms or bot_create_bot
    st, peek = req("GET", "/rest/v1/rooms?select=id")
    print(f"[9] no-user anon rooms select: HTTP {st} {str(peek)[:120]}")
    st, deny = req("POST", "/rest/v1/rpc/bot_create_bot", {"p_room_id": room_id, "p_name": "x"})
    print(f"[9] no-user bot_create_bot: HTTP {st} {str(deny)[:120]}")

    print("\nALL PASS")
    print("ROOM_ID", room_id)


if __name__ == "__main__":
    main()

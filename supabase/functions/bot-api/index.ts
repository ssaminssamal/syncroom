// ═══════════════════════════════════════════════════════════════
//  SyncRoom v2 — 외부 AI 봇 API (Supabase Edge Function: bot-api)
//  Auth:  Authorization: Bearer sr_bot_<token>   (또는 x-bot-token 헤더)
//
//    GET  /functions/v1/bot-api/me      → 봇 이름 · 방 제목 · 상태
//    GET  /functions/v1/bot-api/poll    → poll_cursor 이후 답장이 필요한 메시지(pending)
//                                         + 최근 회의 맥락(messages)
//    POST /functions/v1/bot-api/reply   → { room_id?, reply_to_seq?, reply_to_id?, client_id?, result_text }
//                                         result_text ≤ 2000자, client_id 멱등(중복 답장 무시)
//
//  서버(service_role)에서만 DB를 읽고 쓴다. token_hash(sha256)로 봇을 찾는다.
// ═══════════════════════════════════════════════════════════════
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-bot-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

const sha256hex = async (s: string) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const action = (parts[parts.length - 1] || "").toLowerCase();

  const auth = req.headers.get("authorization") || "";
  const token = (auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : (req.headers.get("x-bot-token") || "")).trim();
  if (!token.startsWith("sr_bot_")) return json({ ok: false, error: "INVALID_TOKEN" }, 401);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const hash = await sha256hex(token);
  const { data: bot } = await admin.from("external_bots").select("*").eq("token_hash", hash).maybeSingle();
  if (!bot) return json({ ok: false, error: "INVALID_TOKEN" }, 401);
  if (bot.status !== "active") {
    return json({ ok: false, error: "BOT_" + String(bot.status).toUpperCase(), bot: { name: bot.name, status: bot.status } }, 403);
  }

  const { data: room } = await admin.from("rooms").select("id,title,updated_at").eq("id", bot.room_id).maybeSingle();
  const botInfo = { id: bot.id, name: bot.name, role: bot.role, emoji: bot.emoji, color: bot.color, status: bot.status };
  const roomInfo = room ? { id: room.id, title: room.title } : null;

  // ── GET /me ────────────────────────────────────────────────
  if (action === "me" || action === "bot-api") {
    return json({ ok: true, bot: botInfo, room: roomInfo, poll_cursor: bot.poll_cursor ?? 0 });
  }

  // ── GET /poll ──────────────────────────────────────────────
  if (action === "poll" && req.method === "GET") {
    const since = Number(bot.poll_cursor ?? 0);
    const { data: rows, error } = await admin
      .from("messages")
      .select("id,seq,room_id,sender_type,sender_name,member_id,content,reply_to_id,reply_to_seq,reply_requested,addressing,meta_json,created_at")
      .eq("room_id", bot.room_id)
      .gt("seq", since)
      .order("seq", { ascending: true })
      .limit(50);
    if (error) return json({ ok: false, error: "POLL_FAILED", detail: error.message }, 500);

    const fresh = (rows ?? []).filter((m) => String(m.meta_json?.bot_id || "") !== String(bot.id));
    const pending = fresh
      .filter((m) => m.reply_requested === true && (
        m.addressing === "broadcast" || m.addressing === "normal" ||
        String(m.addressing).startsWith("bot:") || String(m.addressing).startsWith("mention:")
      ))
      .slice(0, 5);
    const maxSeq = fresh.length ? fresh[fresh.length - 1].seq : since;
    if (maxSeq > since) {
      await admin.from("external_bots").update({ poll_cursor: maxSeq, last_seen_at: new Date().toISOString() }).eq("id", bot.id);
    }

    const { data: ctx } = await admin
      .from("messages")
      .select("seq,sender_type,sender_name,content,reply_to_seq,created_at")
      .eq("room_id", bot.room_id)
      .order("seq", { ascending: false })
      .limit(20);

    return json({ ok: true, bot: botInfo, room: roomInfo, cursor: maxSeq, pending, pending_count: pending.length, poll_interval_sec: 5, messages: (ctx ?? []).reverse() });
  }

  // ── POST /reply ────────────────────────────────────────────
  if (action === "reply" && req.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ ok: false, error: "BAD_JSON" }, 400); }

    const resultText = String(body.result_text ?? body.content ?? "").trim();
    if (!resultText) return json({ ok: false, error: "EMPTY_RESULT_TEXT" }, 400);
    if ([...resultText].length > 2000) return json({ ok: false, error: "RESULT_TOO_LONG", max: 2000 }, 400);
    if (body.room_id && body.room_id !== bot.room_id) return json({ ok: false, error: "ROOM_MISMATCH" }, 403);

    const clientId = body.client_id ? String(body.client_id) : crypto.randomUUID();
    const { data: res, error } = await admin.rpc("external_bot_store_reply", {
      p_bot_id: bot.id,
      p_content: resultText,
      p_client_id: clientId,
      p_reply_to_seq: body.reply_to_seq ?? null,
      p_reply_to_id: body.reply_to_id ?? null,
    });
    if (error) return json({ ok: false, error: "REPLY_FAILED", detail: error.message }, 500);
    if (!res?.ok) return json(res, 500);
    return json(res, res.deduped ? 200 : 201);
  }

  return json({ ok: false, error: "NOT_FOUND", hint: "GET /me, GET /poll, POST /reply" }, 404);
});

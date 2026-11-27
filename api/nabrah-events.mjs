// Nabrah → Madar event webhook receiver (WhatsApp chatbot events + agent post-call callbacks).
//
// Set this URL in Nabrah:
//   • WhatsApp chatbot  (assign_chatbot → webhook_url):      https://<domain>/api/nabrah-events
//   • Agent post_call_callback url:      https://<domain>/api/nabrah-events?kind=call
//   • Agent post_analysis_callback url:  https://<domain>/api/nabrah-events?kind=call&phase=analysis
//     and add a header parameter  x-madar-callback-secret = NABRAH_CALLBACK_SECRET
//
// Env vars:
//   NABRAH_WEBHOOK_SECRET   the webhook_hmac_secret you gave assign_chatbot (verifies X-Nabrah-Signature)
//   NABRAH_CALLBACK_SECRET  shared header secret for agent callbacks (Nabrah does not sign them)
//   N8N_FORWARD_URL         optional: verified events are forwarded here (your n8n webhook) as JSON
//   N8N_FORWARD_SECRET      optional: sent to n8n as header x-madar-forward-secret (check it in n8n)
//
// Nabrah sends each event once with a short timeout and no retries, so we answer fast.

import { createHmac, timingSafeEqual } from "node:crypto";

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(obj));
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  if (x.length !== y.length || x.length === 0) return false;
  return timingSafeEqual(x, y);
}

// Read the raw stream BEFORE anything touches req.body: on Vercel, accessing
// req.body parses JSON and the exact bytes needed for the HMAC are lost.
async function rawBody(req) {
  const chunks = [];
  if (!req.readableEnded) for await (const c of req) chunks.push(c);
  if (chunks.length) return Buffer.concat(chunks).toString("utf8");
  const b = req.body; // fallback only if the stream was already consumed
  if (typeof b === "string") return b;
  if (Buffer.isBuffer(b)) return b.toString("utf8");
  return b && typeof b === "object" ? JSON.stringify(b) : "";
}

export function verifyNabrahSignature(secret, raw, timestamp, signature, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !timestamp || !signature) return false;
  const ts = parseInt(timestamp, 10);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex");
  return safeEqual(expected, signature);
}

export default async function handler(req, res) {
  if ((req.method || "").toUpperCase() !== "POST") return send(res, 405, { error: "method_not_allowed" });

  const url = new URL(req.url, "http://local");
  const kind = url.searchParams.get("kind") === "call" ? "call" : "chat";
  const phase = url.searchParams.get("phase") === "analysis" ? "analysis" : "call";
  const raw = await rawBody(req);

  let payload;
  try { payload = JSON.parse(raw || "{}"); } catch { return send(res, 400, { error: "invalid_json" }); }

  if (kind === "chat") {
    const secret = process.env.NABRAH_WEBHOOK_SECRET;
    if (!secret) return send(res, 503, { error: "not_configured", missing: ["NABRAH_WEBHOOK_SECRET"] });
    const ok = verifyNabrahSignature(secret, raw, req.headers["x-nabrah-timestamp"], req.headers["x-nabrah-signature"]);
    if (!ok) return send(res, 401, { error: "bad_signature" });
  } else {
    const secret = process.env.NABRAH_CALLBACK_SECRET;
    if (!secret) return send(res, 503, { error: "not_configured", missing: ["NABRAH_CALLBACK_SECRET"] });
    if (!safeEqual(req.headers["x-madar-callback-secret"], secret)) return send(res, 401, { error: "bad_secret" });
    // call_details arrives as a JSON string: parse it a second time
    if (typeof payload.call_details === "string") {
      try { payload.call_details = JSON.parse(payload.call_details); } catch { /* keep as string */ }
    }
  }

  const event = {
    source: "nabrah",
    kind,
    event: kind === "chat" ? (req.headers["x-nabrah-event"] || payload.event || null) : (phase === "analysis" ? "call.analyzed" : "call.completed"),
    received_at: new Date().toISOString(),
    payload,
  };

  const fwd = process.env.N8N_FORWARD_URL;
  if (fwd) {
    // Nabrah waits 5 s and never retries, so keep this short.
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    try {
      const headers = { "Content-Type": "application/json" };
      if (process.env.N8N_FORWARD_SECRET) headers["x-madar-forward-secret"] = process.env.N8N_FORWARD_SECRET;
      await fetch(fwd, { method: "POST", headers, body: JSON.stringify(event), signal: ctrl.signal });
    } catch { /* never fail the Nabrah delivery because n8n is slow */ }
    finally { clearTimeout(t); }
  }

  return send(res, 200, { ok: true, event: event.event });
}

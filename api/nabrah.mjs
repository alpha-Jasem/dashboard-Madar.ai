// Madar ⇄ Nabrah secure proxy (Vercel Node function).
// The browser never sees NABRAH_API_KEY. Every request must carry the dashboard
// password in `x-madar-key`, and only whitelisted Nabrah endpoints are reachable.
//
// Env vars (Vercel → Project → Settings → Environment Variables):
//   NABRAH_API_KEY      required  nb_... key from app.nabrah.ai → Developers
//   DASHBOARD_PASSWORD  required  password the clinic team types to open the dashboard
//   NABRAH_BASE_URL     optional  defaults to https://api.nabrah.ai/api/ext

import { timingSafeEqual } from "node:crypto";

const BASE = (process.env.NABRAH_BASE_URL || "https://api.nabrah.ai/api/ext").replace(/\/+$/, "");

// method + path pattern (path is relative to /api/ext)
const ALLOW = [
  ["GET", /^\/test$/],
  // agents (read only)
  ["GET", /^\/agent$/],
  // calls
  ["POST", /^\/call\/search$/],
  ["POST", /^\/call\/analytics$/],
  ["GET", /^\/call\/[0-9a-fA-F-]{8,64}$/],
  ["GET", /^\/call\/get-download-link\/[0-9a-fA-F-]{8,64}$/],
  // omni v2 conversations
  ["GET", /^\/omni_v2\/conversation\/conversation$/],
  ["GET", /^\/omni_v2\/conversation\/conversation\/\d+$/],
  ["GET", /^\/omni_v2\/conversation\/conversation\/\d+\/messages$/],
  ["POST", /^\/omni_v2\/conversation\/conversation\/\d+\/messages$/],
  ["POST", /^\/omni_v2\/conversation\/conversation\/\d+\/toggle_status$/],
  ["POST", /^\/omni_v2\/conversation\/conversation\/\d+\/update_last_seen$/],
  // whatsapp
  ["GET", /^\/omni_v2\/whatsapp$/],
  ["GET", /^\/omni_v2\/whatsapp\/inboxes$/],
  ["GET", /^\/omni_v2\/whatsapp\/get_chatbot$/],
  // contacts
  ["GET", /^\/omni_v2\/contact\/search$/],
  // insights
  ["POST", /^\/insights\/(overview|voice|whatsapp|agents)$/],
  ["GET", /^\/insights\/usage$/],
];

const ALLOWED_QUERY = new Set(["page", "q", "status_param", "assignee_type", "inbox_id", "before", "tz", "sort"]);

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  if (x.length !== y.length || x.length === 0) return false;
  return timingSafeEqual(x, y);
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(obj));
}

const MAX_BODY = 200_000;

// Returns the body as text, or null when it is larger than MAX_BODY.
async function readBody(req) {
  const chunks = [];
  let size = 0;
  if (!req.readableEnded) for await (const c of req) { size += c.length; if (size > MAX_BODY) return null; chunks.push(c); }
  if (chunks.length) return Buffer.concat(chunks).toString("utf8");
  const b = req.body; // fallback if the platform already consumed the stream
  if (typeof b === "string") return b;
  if (Buffer.isBuffer(b)) return b.toString("utf8");
  return b && typeof b === "object" ? JSON.stringify(b) : "";
}

export default async function handler(req, res) {
  const key = process.env.NABRAH_API_KEY;
  const pass = process.env.DASHBOARD_PASSWORD;

  if (!key || !pass) {
    return send(res, 503, { error: "not_configured", missing: [!key && "NABRAH_API_KEY", !pass && "DASHBOARD_PASSWORD"].filter(Boolean) });
  }
  if (!safeEqual(req.headers["x-madar-key"], pass)) {
    return send(res, 401, { error: "unauthorized" });
  }

  const url = new URL(req.url, "http://local");
  let path = url.searchParams.get("p") || "";
  path = "/" + path.replace(/^\/+/, "").replace(/\/+$/, "");
  if (path.includes("..")) return send(res, 400, { error: "bad_path" });

  const method = (req.method || "GET").toUpperCase();
  if (!ALLOW.some(([m, re]) => m === method && re.test(path))) {
    return send(res, 403, { error: "endpoint_not_allowed", method, path });
  }

  const qs = new URLSearchParams();
  for (const [k, v] of url.searchParams) if (k !== "p" && ALLOWED_QUERY.has(k)) qs.append(k, v);
  const target = BASE + path + (qs.toString() ? "?" + qs : "");

  const init = { method, headers: { "X-API-Key": key, Accept: "application/json" } };
  if (method === "POST") {
    const raw = await readBody(req);
    if (raw === null || raw.length > MAX_BODY) return send(res, 413, { error: "body_too_large" });
    try { JSON.parse(raw || "{}"); } catch { return send(res, 400, { error: "invalid_json" }); }
    init.headers["Content-Type"] = "application/json";
    init.body = raw || "{}";
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const r = await fetch(target, { ...init, signal: ctrl.signal });
    const text = await r.text();
    res.statusCode = r.status;
    res.setHeader("Content-Type", r.headers.get("content-type") || "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(text);
  } catch (e) {
    send(res, 502, { error: "upstream_unreachable", detail: e.name === "AbortError" ? "timeout" : String(e.message || e) });
  } finally {
    clearTimeout(timer);
  }
}

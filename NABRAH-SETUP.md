# مدار × نبرة — الصندوق الموحّد

The dashboard is at `/inbox/`. The existing Sales CRM at `/` is unchanged.

## 1. Environment variables (Vercel → dashboard-madar-ai → Settings → Environment Variables)

| Name | Required | What it is |
|---|---|---|
| `NABRAH_API_KEY` | yes | The `nb_...` key from app.nabrah.ai → Developers. One key per Nabrah project (per clinic). |
| `DASHBOARD_PASSWORD` | yes | The password the clinic team types to open `/inbox/`. Use a long one. |
| `NABRAH_WEBHOOK_SECRET` | for events | The same long random string you pass as `webhook_hmac_secret` to `assign_chatbot`. |
| `NABRAH_CALLBACK_SECRET` | for call callbacks | A long random string, sent by Nabrah as a header on post-call callbacks. |
| `N8N_FORWARD_URL` | optional | Your n8n webhook. Every verified event is forwarded there as JSON. |
| `N8N_FORWARD_SECRET` | optional | Sent to n8n as header `x-madar-forward-secret`. Check it in the n8n Webhook node. |
| `NABRAH_BASE_URL` | optional | Defaults to `https://api.nabrah.ai/api/ext`. |

Redeploy after adding them. Until `NABRAH_API_KEY` and `DASHBOARD_PASSWORD` are set, `/inbox/` opens in a clearly labelled demo mode.

## 2. Endpoints this deployment exposes

| URL | Purpose |
|---|---|
| `GET/POST /api/nabrah?p=<path>` | Proxy to Nabrah. Needs header `x-madar-key: <DASHBOARD_PASSWORD>`. Only the endpoints listed in `api/nabrah.mjs` (`ALLOW`) are reachable. The Nabrah key never reaches the browser. |
| `POST /api/nabrah-events` | WhatsApp chatbot events from Nabrah (`message.received`, `message.replied`, `message.sent`, `conversation.status_changed`, `conversation.auto_resolved`). Checks `X-Nabrah-Signature` (HMAC-SHA256 of `<timestamp>.<raw body>`, max 300 s old). |
| `POST /api/nabrah-events?kind=call` | Agent `post_call_callback` → forwarded as `call.completed`. Checks the header `x-madar-callback-secret`. `call_details` is parsed a second time. |
| `POST /api/nabrah-events?kind=call&phase=analysis` | Agent `post_analysis_callback` → forwarded as `call.analyzed`. Trigger the WhatsApp follow-up in n8n on **one** of the two events, not both. |

## 3. Connect Nabrah

WhatsApp chatbot (bot answers, can hand off to the team, events come to Madar):

```bash
curl -X POST "https://api.nabrah.ai/api/ext/omni_v2/whatsapp/assign_chatbot?inbox_id=INBOX_UUID" \
  -H "X-API-Key: $NABRAH_API_KEY" -H "Content-Type: application/json" \
  -d '{ "agent_id":"AGENT_UUID",
        "can_refer_to_human": true, "human_emails": ["team@clinic.sa"],
        "auto_resolve_hours": 8,
        "webhook_url": "https://dashboard-madar-ai.vercel.app/api/nabrah-events",
        "webhook_hmac_secret": "<NABRAH_WEBHOOK_SECRET>" }'
```

Voice agent post-call callback (call → n8n → WhatsApp follow-up), in the agent settings:

```json
"post_call_callback": {
  "url": "https://dashboard-madar-ai.vercel.app/api/nabrah-events?kind=call",
  "parameters": [ { "name": "x-madar-callback-secret", "location": "header", "data_type": "string", "value": "<NABRAH_CALLBACK_SECRET>" } ]
}
```

## 4. Flow: call → WhatsApp bot → clinic team

1. The Nabrah voice agent answers the call.
2. After the call, Nabrah POSTs `call_details` to `/api/nabrah-events?kind=call` (and again after analysis to `...&phase=analysis`). Both are forwarded to n8n (`N8N_FORWARD_URL`); start the follow-up on `call.analyzed` if you need the analysis fields, otherwise on `call.completed`.
3. n8n opens a WhatsApp conversation (`POST /omni_v2/whatsapp/` with `contact_phone`) and sends an **approved template** with the call summary (first message outside the 24 h window must be a template).
4. The Nabrah chatbot continues the chat. When it refers to a human, the status becomes `open` and the conversation shows under **عند الفريق**.
5. The team replies from `/inbox/`. **استلام المحادثة** sets `open`, **إرجاع للبوت** sets `pending`, **إغلاق** sets `resolved`.

> Check with Nabrah: that `pending` is the status that lets the chatbot answer again. The buttons only call `toggle_status`.

## 5. Security notes

- The proxy allows read endpoints plus: send a message, change status, mark as seen. It cannot place calls, delete anything or change agents.
- Vercel SSO protection is on for preview URLs. The production domain is public, so the password is the only gate. Use a strong one (there is no rate limit on password attempts).

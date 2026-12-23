# Analytics foundation (per-widget attribution)

This document describes the analytics layer added on `analytics-foundation`: chat,
suggest and feedback events are attributed to a widget and summarised per widget,
without ever storing raw chat content.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANALYTICS_MODE` | `off` | `off` (instrumentation inert, existing behaviour untouched), `demo` (events stored; widget attribution optional, requests without a widget are stored unattributed), `live` (events stored; `widgetId` is required on `/api/chat`, `/api/suggest`, `/api/feedback` and invalid attribution is rejected) |
| `ANALYTICS_DIR` | `./data` | Directory holding `widgets.jsonl` and `analytics-events.jsonl` |
| `ANALYTICS_RETENTION_DAYS` | `90` | Events older than this are pruned at startup and hourly |
| `ANALYTICS_HMAC_SECRET` | random per process | Secret used to HMAC session ids into `sessionHash`. Set it persistently if you need hashes to survive restarts |
| `WIDGET_ADMIN_TOKEN` | unset | Dedicated token for `POST /api/analytics/widgets`. Falls back to `ADMIN_TOKEN` |
| `ADMIN_TOKEN` / `ADMIN_ALLOW_NONLOCAL` | existing | Platform admin token / local-only access for admin and summary endpoints |

In `off` mode (the default) the service behaves exactly as before: no analytics
rows are written, `GET /api/analytics/widgets/:id/summary` returns 404, and widget
registration returns 404.

**Launcher vs manual start.** `start.bat` (Windows) sets `ANALYTICS_MODE=demo`,
`ANALYTICS_DIR=./data` and `ANALYTICS_RETENTION_DAYS=90` when neither the shell
nor `.env` already sets them, and reuses a persisted HMAC secret from the
gitignored `.analytics-secret`. A plain `node server.js` keeps the table's
defaults (`off`, random per-process HMAC) unless you set the variables yourself.
The server still reads `.env`; explicit environment variables always win.

## Widget registry (`data/widgets.jsonl`)

One row per embed:

| Field | Notes |
| --- | --- |
| `id` | Stable widget id, `w_` + 24 hex chars |
| `name` | Human label (max 120 chars) |
| `embedKeyHash` | SHA-256 of the embed key. The key itself is never stored |
| `ownerTokenHash` | SHA-256 of the per-widget owner token (used for summary access) |
| `allowedOrigins` | Normalized lowercase origins (`scheme://host`) that may embed the widget |
| `owner` | `{ id, type: 'user' \| 'account' }` |
| `status` | `active` \| `suspended` \| `revoked`; only `active` accepts traffic |
| `createdAt`, `updatedAt` | ISO-8601 |

`POST /api/analytics/widgets` (admin token required) registers a widget and
returns `embedKey` and `ownerToken` **once**; store them in your secret manager.
There is no endpoint to read them back.

## Event log (`data/analytics-events.jsonl`)

One row per request. Fields (and nothing else):

| Field | Description |
| --- | --- |
| `id` | Event id (UUID) |
| `widgetId` | Attributed widget, or `null` when unattributed (demo mode only) |
| `eventType` | `chat` \| `suggest` \| `feedback` |
| `route` | `/api/chat` \| `/api/suggest` \| `/api/feedback` |
| `status` | HTTP status (or the effective status when an SSE error was streamed) |
| `durationMs` | Server processing time in ms |
| `createdAt` | ISO-8601 timestamp |
| `feedbackRating` | `up` / `down` for feedback events, else `null` |
| `fallback` | `true` when the reply came from heuristics/fallback rather than the model |
| `sessionHash` | HMAC-SHA256 (truncated) of the client session id, or `null` |
| `pageHash` | SHA-256 (truncated) of the page url, or `null` |

**Not stored, by construction:** message text, any page content, client IP
(addresses are never read into the log), embed keys, owner tokens, API keys, or
free-text feedback comments (those live in the existing feedback log). The event
builder whitelists its fields, so extra input cannot be persisted.

`sessionHash` and `pageHash` are one-way digests: they let you count distinct
conversations and active pages without retaining identifiers. `pageHash` means
you cannot recover which page a row came from, only how often each distinct page
was seen.

## Summary endpoint

```
GET /api/analytics/widgets/{widgetId}/summary?from=<iso>&to=<iso>
```

Authentication: either the platform admin token (`x-admin-token` or `?token=`)
or the widget's owner token (`x-owner-token`). Unauthenticated requests get 401;
credentials that do not match this widget get 403; unknown widget ids get 404.
`from`/`to` are ISO-8601; defaults are the last 7 days, `to` defaults to now,
and `from` after `to` returns 400.

Response:

```json
{
  "widgetId": "w_...",
  "range": { "from": "...", "to": "...", "windowMs": 0 },
  "totals": { "events": 0, "conversations": 0, "messages": 0, "suggests": 0, "feedbacks": 0 },
  "timing": { "samples": 0, "avgMs": 0, "maxMs": 0 },
  "errors": { "server": 0, "client": 0 },
  "fallbacks": 0,
  "feedback": { "up": 0, "down": 0, "total": 0, "helpfulRate": 0 },
  "pages": [ { "hash": "32-hex", "count": 0, "lastSeen": "..." } ],
  "retention": { "retentionDays": 90, "mode": "live", "note": "..." }
}
```

`messages` counts chat events (one per user message), `conversations` counts
distinct non-null `sessionHash` values among chat events, and `timing` is
computed over chat events only. `pages` is capped at the 10 most-viewed hashed
pages. This is per-widget and scoped: it never returns another widget's data.

## Feedback drill-down and review

Flagged feedback (thumbs-down) is surfaced per widget and can be marked reviewed.

**Feedback-to-widget linkage**
- New rows in `data/feedback.jsonl` store `widgetId` (resolved by the same
  attribution as the request). This is an additive field; older rows lack it.
- Older rows are matched by session hash: `HMAC(sessionId, ANALYTICS_HMAC_SECRET)`
  (first 32 hex chars) compared with the `sessionHash` already stored on chat
  events, which also carry `widgetId`. No new identifier is stored for this.
- A row with neither linkage is never shown to a customer.

**Review audit (additive store)**
- `data/feedback-reviews.jsonl`: `{ feedbackId, widgetId, reviewerUserId, reviewedAt }`.
  The feedback log is never rewritten; a reviewed id is simply filtered out of
  the queue. Repeat reviews are idempotent (`alreadyReviewed: true`).
- An audit line `feedback.review` is also written to the server log.

**Endpoints**
- `GET /dashboard/api/widgets/:id/flagged-feedback` (customer session,
  entitlement, ownership; legacy admin allowed).
- `POST /api/feedback/:id/review` (customer session, CSRF, origin, ownership).

**Dashboard UI**
- Status pill aggregates server/client errors and fallbacks from the summary
  (blocked requests are not in that payload). The drill-down modal is
  `role="dialog" aria-modal="true"` with a focus trap, Escape to close, focus
  return, and loading/empty/error states. Failed-conversation and 5xx/blocked
  links are disabled with explanations because those samples are not stored.
  Feedback `pageUrl` values are rendered as text and opened with
  `rel="noopener noreferrer"` (active-page entries are hashes, not URLs).
- CSV export: `analytics-{widget}-{range}.csv` with `section,label,value` rows.

## Platform admin stays separate

`/admin/analytics` and `/metrics` remain platform-level, local-only (or
`ADMIN_TOKEN`-gated) dashboards over process metrics. They do not read the
per-widget stores and cannot expose customer data without the same admin gate.
The per-widget summary is a separate, ownership-checked endpoint.

## Privacy and retention

- No raw message or page content is written to the analytics log, at any point
  (request validation redacts page context before it reaches the model, and the
  event builder never accepts text fields).
- No client IPs, embed keys, owner tokens or secrets are stored.
- Events are retained for `ANALYTICS_RETENTION_DAYS` (default 90) and pruned
  automatically; the summary also honours explicit `from`/`to` windows.
- Session ids and page urls exist only as digests. Set `ANALYTICS_HMAC_SECRET`
  persistently if hashes must be stable across restarts; otherwise they rotate
  with the process (counts still work within a process lifetime).
- In `off` mode nothing is stored and the summary endpoint is disabled, which
  is also the safest default for deployments that do not want analytics.

## Embedding with attribution

Serve the widget with the id and key from your config:

```html
<script src="https://widget.example.com/widget.js"
        data-widget-id="w_..."
        data-embed-key="..."></script>
```

The widget sends `widgetId`/`embedKey` on chat, suggest and feedback calls. In
`live` mode the server rejects requests without valid attribution; in `demo`
mode attribution is optional. Keep the embed key server-side where possible and
rotate it by re-registering the widget (old keys stop matching).
---

## Customer dashboard (/dashboard/analytics)

A separate, customer-facing UI over the same foundation. It reuses computeSummary unchanged (same math, same range defaults) and adds no schema; it only adds read/rotate endpoints and a session.

> **Temporary access.** There is no signup or password database. Sign in with an existing **admin token** (sees all widgets) or a single **widget owner token** (sees only that widget). This shared-token login is a placeholder until full login/signup ships. Treat the token like a password.

- **Session**: POST /dashboard/api/session with {token} sets an opaque, server-side session id in an HttpOnly; SameSite=Strict; Path=/dashboard cookie (Secure when DASHBOARD_COOKIE_SECURE=1, for HTTPS). TTL is DASHBOARD_SESSION_TTL_MS (default 8h). Sessions are in memory and do not survive a restart; logout is DELETE /dashboard/api/session.
- **CSRF**: state-changing dashboard routes (/dashboard/api/session, rotate) check Origin/Sec-Fetch-Site are same-origin (missing Origin, e.g. curl, is allowed for non-browser clients). Combined with SameSite=Strict this blocks cross-site cookie abuse.
- **Endpoints**: GET /dashboard/api/me, GET /dashboard/api/widgets (admin: all; owner: own only), GET /dashboard/api/widgets/:id/summary?from&to (owner: own widget only, else 403), and POST /dashboard/api/widgets/:id/embed-key/rotate (owner/admin).
- **Embed keys**: stored only as hashes, so the dashboard cannot reveal an existing key. The Embed panel shows a placeholder plus **Rotate embed key**. Rotation generates a new key, rewrites the widget row, and returns the new key **once**. **The old key is invalidated immediately and existing snippets using it break until updated** — the panel requires an explicit confirmation and warns about this. Owner tokens are never rendered; the embed key appears only in the explicit rotation/snippet result.
- **Isolation from platform views**: /admin/analytics and /metrics remain platform-level, local/token-gated observability over process metrics. They do not read these stores and are not merged into the customer dashboard.
- **Privacy**: the dashboard never receives message text or page content; it only reads aggregate summaries and hashed page ids, exactly as the public summary endpoint does.

# Customer accounts + fake paywall

This document describes the customer account system and the demo (fake) paywall
on the `customer-auth` branch. **No real money is handled anywhere.** There is no
card processing, no payment provider, and no charge — the "payment method" is a
fake demo token and checkout is explicitly labeled *Demo checkout — no real
charge*.

## Real vs. demo

| Real | Demo (this build) |
| --- | --- |
| Passwords hashed with scrypt (per-user salt) | — |
| HttpOnly/SameSite=Strict sessions + CSRF + rate limiting | — |
| Subscription lifecycle (active/cancel-at-period-end/resume/payment method) | — |
| Entitlement gating for dashboard + live customer embeds | — |
| Actual charging / card capture / invoices / tax | **Not implemented** — fake payment `{provider:'demo', label, token}` |
| Real identity verification, email delivery | **Not implemented** — email is normalized and stored only |

Everything under "Demo" is simulated so the paywall, entitlement, and
subscription-management flows can be evaluated end to end without a billing
provider. If this ever goes real, swap `createSubscription`/payment handling for
a provider (Stripe etc.) and keep the entitlement rule as the single gate.

## Stores (JSONL, zero new dependencies)

- `data/users.jsonl` — `id`, normalized `email`, `salt`, `hash` (scrypt),
  `createdAt`/`updatedAt`. Passwords and plaintext are never stored or logged.
- `data/subscriptions.jsonl` — `id`, `userId`, `plan:'enterprise'`, `status`
  (`active`/`trialing`/`lapsed`/`canceled`), `currentPeriodEnd`,
  `cancelAtPeriodEnd`, `paymentMethod{provider:'demo', label, token}`,
  `createdAt`/`updatedAt`.
- Widgets may carry an optional `ownerUserId` (set when a customer creates a
  widget). Admin/platform-created widgets have no `ownerUserId`.

Subscriptions are append-only and resolved last-row-wins, so cancel/resume/payment
method edits append a new row (the same pattern as embed-key rotation). Users are
append-only (email must be unique).

## Auth and sessions

- **Local admin token.** `start.bat` generates a random `ADMIN_TOKEN` on first
  run and persists it to the gitignored `.admin-token` (reused on later starts;
  an `ADMIN_TOKEN` from the shell or `.env` wins). It is printed only on the run
  that generated it. A plain `node server.js` does not generate one.
- `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `GET /api/me`.
- Passwords: scrypt (Node crypto) with a per-user 16-byte salt; constant-time
  compare via `crypto.timingSafeEqual`. Unknown emails run a dummy verify so
  login timing does not reveal account existence; bad/unknown credentials return
  the same generic `401 {error:'invalid credentials'}`. Duplicate signup → `409`.
- Sessions: opaque random token in an `HttpOnly; SameSite=Strict; Path=…` cookie
  (`AUTH_COOKIE_PATH`, default `/`; TTL `AUTH_SESSION_TTL_MS`, default 8h;
  `Secure` opt-in via `AUTH_COOKIE_SECURE=1` for HTTPS). Server-side session map
  keyed by the token. On logout the session is deleted and the cookie cleared.
  Sessions are in memory and do not survive a restart.
- **Cookie path note:** the brief suggested `Path=/auth`, but the customer
  session must also be read by `/api/me`, `/api/checkout`, `/api/subscription`
  and `/dashboard/api/*` for the dashboard/checkout to work. We default
  `AUTH_COOKIE_PATH` to `/` (overridable) while keeping `HttpOnly` +
  `SameSite=Strict` + TTL + Secure opt-in. CSRF and origin checks still protect
  state changes.
- CSRF: each session gets a token returned at signup/login/`/api/me`; state
 -changing requests must send it as `X-CSRF-Token` (constant-time compare).
  All non-GET customer requests also check `Origin`/`Sec-Fetch-Site` are
  same-origin (missing Origin, e.g. curl, is allowed for non-browser clients;
  the session token still gates). Login/signup are origin-checked but not
  CSRF-protected (no session yet).
- Rate limiting: per-IP fixed window on `/auth/signup` and `/auth/login`
  (`AUTH_RATE_LIMIT`, `AUTH_RATE_WINDOW_MS`; default 10 / 15min) → `429` with
  `Retry-After`.

## Checkout (fake)

`POST /api/checkout` (login + CSRF) creates an `active` enterprise subscription
with a 30-day `currentPeriodEnd`, `cancelAtPeriodEnd:false`, and a fake payment
method `{provider:'demo', label:'Demo card', token:'demo_…'}`. The response
includes `demo:true` and `banner: "Demo checkout — no real charge"`. Checkout is
idempotent while an active subscription exists (returns it). Repeating checkout
while lapsed/canceled creates a new subscription.

## Entitlement and gating

`getEntitlement(userId)` (in `lib/accounts-store.js`) is the single gate:

- entitled when status is `active`/`trialing` **and** `currentPeriodEnd` is in the
  future (and not canceled);
- otherwise blocked with a reason (`no_subscription`, `lapsed`, `canceled`,
  `not_entitled`).

`cancelAtPeriodEnd` only means access ends at `currentPeriodEnd` (still entitled
until then). Gating points:

- **Dashboard (customer):** `/dashboard/api/me`, `/dashboard/api/widgets`,
  `/dashboard/api/widgets/:id/summary`, and `/dashboard/api/widgets/:id/embed-key/rotate`
  honor a customer session. A lapsed customer's summary returns
  `402 {blocked:true, reason, subscription, renewUrl}`; the dashboard UI shows a
  blocked/renew panel with a demo subscribe button and manage actions.
  Legacy admin/owner **token** dashboard access is untouched and ungated.
- **Live customer embeds:** in `ANALYTICS_MODE=live`, a request for a widget with
  `ownerUserId` requires that user's entitlement; otherwise
  `402 {blocked:true, reason}`. Admin-created widgets (no `ownerUserId`) remain
  ungated so existing behavior/tests pass. Demo mode is not gated.

## Subscription management (login + CSRF + origin)

- `GET /api/subscription` — current subscription + entitlement.
- `POST /api/subscription/cancel` — sets `cancelAtPeriodEnd:true` (access until
  period end, then lapsed).
- `POST /api/subscription/resume` — clears `cancelAtPeriodEnd`.
- `POST /api/subscription/payment-method` — changes the fake payment method
  (`{label}`; a new demo token is issued).

`POST /api/widgets` (login + CSRF) creates a widget owned by the customer
(`ownerUserId` set) and returns the embed key once.

## Marketing and customer entry points

- `GET /` and `GET /marketing` serve the public product page (no auth), with a
  single **Get started** CTA and a demo-payment note.
- `GET /signup` and `GET /login` are standalone customer auth pages. They post to
  the existing `POST /auth/signup` / `POST /auth/login` endpoints and redirect to
  `/dashboard`.
- `GET /dashboard` (alias `/dashboard/analytics`) is the customer home:
  subscription status, embed snippet and analytics. Platform token access stays
  available there but is labelled **Platform access (temporary)**.
- `GET /admin/analytics` and `/admin/settings` are the separate, loopback/token
  gated platform console &mdash; not the customer default.
- `GET /pricing` is public and links into signup/login; the CTA on `/` goes to
  pricing first.

## Templates and library (entitlement-gated)

- `GET /dashboard/templates` and `/dashboard/library` require a customer session
  and render a blocked/renew state when the subscription is not entitled.
- `GET /dashboard/api/templates` returns the static catalog plus the customer's
  claims and owned widgets. It returns 402 with `reason`/`renewUrl` when blocked.
- `POST /dashboard/api/templates/:id/claim` is idempotent: a repeat returns
  `alreadyClaimed:true` and the UI shows "In library".
- `POST /dashboard/api/templates/:id/apply` requires a previous claim and a
  widget owned by the customer. It records the widget id and returns a snippet
  with `data-theme`, `data-greeting` and `data-prompts` presets.
- Storage: `data/template-claims.jsonl` (`TEMPLATES_DIR` overrides the directory).
  Rows are append-only with last-row-wins per `(userId, templateId)`. No existing
  store changes shape; embed keys remain hash-only and are never returned.

### Dashboard sidebar and customization

The customer dashboard sidebar links: Overview, Widget Studio, Analytics,
Settings. The Widget Studio is the single editor, with sections for Content,
Appearance, Position, Templates, Library and Installation. The older pages
(`/dashboard/templates`, `/layouts`, `/library`, `/customize/*`) now redirect
into the matching Studio section, so there is no parallel UI.

- `/dashboard/layouts` is a second marketplace over the same claim rows: layout
  ids are just other `templateId` values in `template-claims.jsonl`, so there is
  no new store or schema for layouts.
- `/dashboard/customize/{text,position,theme,colors}` edit one widget's
  appearance with a live preview.
- `GET|POST /dashboard/api/widgets/:id/settings` requires a customer session,
  an active subscription and ownership of the widget (401/402/403 otherwise).
- Storage: `data/widget-settings.jsonl`, append-only, last row wins per widget.
  This is **additive**: existing widget rows, embed keys and analytics rows are
  untouched. It was required to make customization persist per widget.
- The embed snippet carries the settings as `data-*` options (`data-brand`,
  `data-theme`, `data-position`, `data-color-*`, …) which the widget reads.
- The admin-token sign-in was removed from the customer login. Platform tokens
  are used at `/admin/*` (and the legacy `/dashboard/api/session` endpoint),
  never in the customer-facing form.
- `widget-settings.jsonl` rows also carry opt-in design fields: `layout`
  (pinned/poster/chat/mono/ledger), `shapeCustom` + `radius` (0-24), custom
  `offsetX`/`offsetY` coordinates, and `themeLock` (none/light/dark). They are
  additive; older rows fall back to defaults, and no existing field changed.
  Colour and numeric values are validated server-side (`#rrggbb`, radius range,
  non-negative offsets).
- Colour groups: settings now also store `light` and `dark` palettes (same five
  colour tokens each). The legacy flat `colors` object is kept as an alias for
  `light`. Migration on read/write: a saved row without `light`/`dark` has its
  flat colours copied into **both** groups, so existing embeds look unchanged;
  explicit per-theme values always win. The widget applies the palette matching
  its active theme (light vs dark/high-contrast) and falls back to the flat
  values. Invalid per-theme colours are rejected with a 400.
- The admin dashboard appearance (light/dark/system) is a browser preference
  stored in `localStorage` (`pw-admin-theme`), not account data.

## JSONL choice and migration

Stores are append-only JSONL (`data/*.jsonl`) for zero dependencies, easy
inspection, and last-row-wins updates. For a production system, move to a real
DB with transactions and unique constraints (users.email unique, subscriptions
per user). Migrating: import existing JSONL rows as-is; legacy admin/owner token
dashboard access and admin-created widgets do not require accounts or
subscriptions and continue to work, so existing deployments/tests are unaffected.
There is no automatic migration of tokens to customer accounts — token-based
platform access remains a separate path.

## Tests

- `test-accounts-units.js` — scrypt hashing, user validation/duplicates,
  authentication (generic failures), subscription creation, entitlement edges
  (lapsed/canceled/trialing/cancelAtPeriodEnd), payment-method changes,
  last-row-wins.
- `test-auth-integration.js` — signup/login/logout, session expiry, CSRF/origin
  denials, auth rate limit `429`, duplicate `409`, generic `401`, checkout state
  (active/30-day/no cancel-at-end/fake payment/demo banner), idempotent checkout,
  cancel/resume/change-method, lapsed → `402` on dashboard summary and live chat,
  re-activation → embed works, cross-customer `403`, admin-created widget ungated
  in live, legacy admin dashboard token access, and rate-limit/expiry on a
  second instance.
- `test-dashboard-customer.py` — dashboard customer UI: signup → blocked/renew →
  demo subscribe → active → manage buttons, cancel scheduling.
# Page-Aware AI Chat Widget

An embeddable chat widget for any website. It reads the page the user is
currently looking at, so the AI can answer questions about that page without
the user copying and pasting anything.

Satisfies **Assignment 3: Web Widget AI Chatbot with Page Awareness**.

---

## What it does

- **Floating widget**, embedded with one `<script>` tag on any site.
- **Page awareness**: when the chat opens, the widget extracts the visible text,
  headings, metadata and JSON-LD of the current page and sends it to the AI as
  context.
- **Two demo pages** on two different origins, proving the embed is genuinely
  cross-origin: a shopping page and a long-form article.

## Orientation (read this first)

**Design.** All server-rendered screens share the light botanical-green system in
`lib/ui.js` (background `#EAF1E8`, cards `#F4F7F1`, accent `#78DC91`, text
`#193D29`). The dashboard palette lives in `lib/dash-nav.js` and supports a
persisted light/dark/system admin appearance with no flash on load. The public
product and pricing pages are composed in `lib/marketing.js` with restrained
scroll reveals that collapse under `prefers-reduced-motion`. The operator console
in `lib/admin.js` stays separate from the customer dashboard, and the embedded
widget keeps its own themes inside its Shadow DOM.

**Widget design system** (opt-in `data-*` options; defaults are unchanged):
- Layouts: `data-layout="pinned|poster|chat|mono|ledger"`.
- Shape: `data-radius="0-24"` (sets `--pw-layout-radius`).
- Position: the four corners, or `data-position="custom"` with
  `data-offset-x`/`data-offset-y` (clamped to the viewport, RTL-aware; the panel
  opens toward the roomier side).
- Theme lock: `data-theme-lock="light|dark"` pins the widget theme and hides the
  visitor toggle.
- Colour overrides: `data-color-background|accent|text|button|bubble` (`#rrggbb`,
  validated server-side), plus per-theme `data-color-light-*` / `data-color-dark-*`
  groups. The flat group is the legacy base; per-theme values win for the active
  theme. Old flat values are migrated into both palettes on read.
- Scale: `data-scale="0.6-1.2"`.

The Widget Studio (`/dashboard/studio`) edits all of this against one shared
draft, with a live, scaled iframe preview that reports loading/ready/error/blocked
states.

**Run it**

Windows: double-click `start.bat`. It reads `PORT`/`DEMO_PORT`/`HOST` from `.env`
and prints the actual URLs. Set `START_DEMO=0` in `.env` to skip the demo server.
It does not open a browser.

`start.bat` also makes the first run usable without extra setup, applying each
value **only when neither the shell nor `.env` already sets it**:
- `ANALYTICS_MODE=demo` (so `/dashboard` shows the sign-in page, not the setup page),
  `ANALYTICS_DIR=./data`, `ANALYTICS_RETENTION_DAYS=90`.
- `ADMIN_TOKEN` and `ANALYTICS_HMAC_SECRET`, generated once and persisted to the
  gitignored `.admin-token` and `.analytics-secret` files, then reused on later
  starts (so session/page hashes stay stable). A token from the environment or
  `.env` always wins. The admin token is printed only on the run that generated it.
- A short config summary (analytics mode, token source, URLs).

A plain `node server.js` is unchanged: analytics stays `off` and no token is
generated unless you set the variables yourself.

```bash
cp .env.example .env      # then fill in the values you need
node server.js            # backend + public product pages + customer/admin screens
node demo-server.js       # the two demo pages (optional)
```

There is nothing to `npm install` to run it (zero runtime dependencies, Node
18+); the React public pages are prebuilt under `public/app/`. Stop either
server with Ctrl+C in its window (or close its `cmd /k` window started by `start.bat`).

**Screen / page map**

| Path | Purpose | Access |
| --- | --- | --- |
| `/` (alias `/marketing`) | Public product page: hero, what it does, embed, live demo preview, pricing, FAQ | public |
| `/pricing` | Plans and a single Get started / Subscribe CTA | public |
| `/login`, `/signup` | Customer auth (posts to `/auth/login`, `/auth/signup`) | public |
| `/dashboard` (alias `/dashboard/analytics`) | Customer home with the sidebar: subscription status, embed snippet, analytics | customer session, or legacy platform token |
| `/dashboard/studio` | Widget Studio: one-page editor with a shared draft and a live iframe preview of the real widget | customer session + active subscription |
| `/dashboard/templates`, `/dashboard/layouts` | **Redirect** into Widget Studio (Templates section) | customer session |
| `/dashboard/library` | **Redirect** into Widget Studio (Library section) | customer session |
| `/dashboard/customize/text`, `/position`, `/theme`, `/colors` | **Redirect** into Widget Studio (Content / Position / Appearance) | customer session |
| `/dashboard/settings` | Subscription management and widget creation | customer session |
| `/admin/analytics`, `/admin/settings`, `/admin/trace` | Platform operator console (labeled) | loopback-only or `ADMIN_TOKEN` |
| `/widget.js` | The embeddable widget | public |
| `/health`, `/metrics` | Config + counters | public |

Flow: product page → `/pricing` → `/signup` or `/login` → `/dashboard`.
The dashboard has a sidebar linking every subpage. Claiming a colour template or
layout is one-time and idempotent (repeat clicks show "In library"). Applying
stores the widget id and returns a snippet with preset attributes; widget rows
and embed keys are never modified or revealed. Customization (text, position,
theme, colours) is saved per widget and reflected in the snippet's `data-*`
options; the widget reads them at embed time.

**Minimum env vars**

- `GEMINI_API_KEY` &mdash; real AI answers (without it, replies come from the offline keyword fallback).
- `ANALYTICS_MODE=demo` (or `live`) &mdash; turns on the dashboard and event logging. `off` is the default; `/dashboard` then explains what to set instead of erroring.
- `ADMIN_TOKEN` &mdash; gates platform admin when not on loopback (also used to register widgets).
- Optional: `ANALYTICS_HMAC_SECRET` (stable hashes across restarts), `ANALYTICS_DIR`, `TEMPLATES_DIR`, `WIDGET_ADMIN_TOKEN`, `ALLOWED_ORIGINS`, `AUTH_*`, `DASHBOARD_*`, `DEMO_PORT`, `START_DEMO`. See `.env.example`.

**Entitlement gating.** `getEntitlement()` in `lib/accounts-store.js` is the single
gate: `active`/`trialing` with `currentPeriodEnd` in the future, unless canceled.
It protects customer analytics summaries, live customer embeds, and the
templates/library APIs. Blocked responses are HTTP 402 with `reason` and
`renewUrl`; the UI shows an explicit renew/subscribe panel. Platform admin and
legacy token dashboard access are deliberately separate and are NOT gated by a
customer subscription.

**Where data lives** (append-only JSONL under `data/`, gitignored)

- `data/users.jsonl` &mdash; accounts (scrypt hashes only)
- `data/subscriptions.jsonl` &mdash; subscriptions, last row wins
- `data/widgets.jsonl` &mdash; widget registry (embed/owner keys stored hashed)
- `data/analytics-events.jsonl` &mdash; per-request events (no message text, no IPs)
- `data/template-claims.jsonl` &mdash; one-time colour/layout claims + applied widget ids
- `data/widget-settings.jsonl` &mdash; per-widget customization (text, position, theme, colours), last row wins
- `data/feedback.jsonl` &mdash; feedback ratings + redacted comments
- `data/response-cache.json` &mdash; cached replies

**Testing with seeded data.** The analytics integration, auth and template tests
seed their own data through the API and run against temporary directories, so
they need no fixture files:

```bash
npm test                                   # unit + gemini + analytics + templates
npm run test:auth                          # accounts + auth integration
npm run test:dashboard                     # Playwright: admin/owner dashboard
npm run test:dashboard:customer            # Playwright: customer signup/paywall
python test-widget.py --offline            # browser + axe, no AI quota
```

Pre-existing: the three origin-probe checks in `test-widget.py` fail when
`ALLOWED_ORIGINS` is unset or `*` (the server then allows every Origin). Set
`ALLOWED_ORIGINS` to the demo origin to make them pass; this is a test setup
issue, not a refactor regression.

**Temporary vs production-ready**

- Production-shaped: the widget embed, page extraction, prompt-injection defences, PII redaction, SSE streaming, model fallback, scrypt auth with HttpOnly/SameSite sessions and CSRF, analytics hashing/retention, one-time template claims.
- Demo/temporary: **checkout and payment are fake** (no card, no charge); the platform admin uses a **shared token** rather than SSO; sessions are in-memory and reset on restart; JSONL files are not a transactional database; template previews are illustrative, not a visual editor.

## Demo

Short screen recordings are kept in `docs/` (documentation assets only; the app
never loads them):

| | |
| --- | --- |
| ![Page-aware chat on the product page](docs/demo-product.gif) | ![Streaming answer and feedback](docs/demo-feedback.gif) |
| Product page: extraction, streaming answer, typewriter | Feedback thumbs and the one-time "rate this" tip |
| ![Article demo](docs/demo-article.gif) | |
| Long article: summarisation over SSE | |

If the GIFs are missing, record them from the two demo pages with any screen
capture tool and drop them into `docs/`.

## Zero dependencies at runtime

There is nothing to `npm install` to run the app. The backend uses `node:http`,
`node:fs` and the global `fetch`. The only requirement is **Node 18+**
(tested on v24).

```bash
node server.js
```

This means the project runs on a machine with no network access. The AI call
itself obviously still needs one.

### Public pages (React) and the build trade-off

The public presentation pages (`/`, `/marketing`, `/pricing`, `/login`,
`/signup`) are a small React app under `web/`. Its **built output is committed**
to `public/app/`, so the Node server serves it with no install and no build at
runtime, and the pages stay fully offline: every asset is same-origin under
`/app/` and there are no CDN scripts. The embedded widget (`public/widget.js`)
is untouched vanilla JS, and `/dashboard`, `/admin/*` and all APIs stay outside
React.

Rebuild only if you change `web/`:

```bash
npm install          # dev toolchain only: react, react-dom, esbuild
npm run build:web    # regenerates web/src/styles.css, then bundles to public/app
```

`web/src/styles.css` is generated from `lib/ui.js` + `lib/marketing.js`, so the
React pages share the exact design tokens. `node_modules/` and the lockfile are
gitignored. If `public/app/index.html` is missing, the server falls back to the
original server-rendered HTML (`lib/marketing.js`), so a clean checkout still
works without the build. That fallback is **intentionally kept** for offline /
no-build resilience even though it duplicates the React pages; remove it if that
resilience is not wanted.

---

## Setup

### 1. Get an API key

Create a key at <https://aistudio.google.com/apikey>.

### 2. Configure the environment

```bash
cp .env.example .env
```

On Windows:

```powershell
Copy-Item .env.example .env
```

Edit `.env` and paste your key:

```
GEMINI_API_KEY=your-key-here
PORT=3000
```

> `.env` holds a live secret. It is listed in `.gitignore`, and `.env.example`
> is the version you share.

### 3. Run both servers

```bash
node server.js        # backend + widget script, port 3000
node demo-server.js   # demo pages, port 8080
```

Two terminals, or run the second as a background process.

> The bundled demo pages load `widget.js` from `http://localhost:3100`, so to
> run the demos start the backend with `PORT=3100` (or edit the `<script>` tag
> in `public/demo/*.html`). The default `PORT` for a real embed is `3000`; the
> browser suite's `TEST_BACKEND` must match whichever port the demo pages use.

### 4. Open a demo page

<http://localhost:8080/product.html>
<http://localhost:8080/article.html>

Click the chat button in the bottom-right corner.

---

## Running the tests

```bash
node test-units.js              # checks, no network or server needed
node test-gemini.js             # Gemini inlineData + fallback, fetch is mocked
python test-public-react.py     # React public pages: routes, auth redirects, axe, overflow, reduced motion
python test-widget.py --offline # browser + axe, no AI quota (live AI checks skipped)
python test-widget.py           # full suite: live AI + browser + axe
```

`npm test` runs the Node unit/integration groups; `npm run test:public`,
`npm run test:dashboard` and `npm run test:dashboard:customer` run the browser
suites.

The runner prints a pass/fail/skip summary; the exact counts vary with mode and
whether the axe CDN is reachable.

The browser suite needs Playwright:

```bash
python -m pip install playwright
python -m playwright install chromium
```

It drives a real Chromium against running servers, so start them first. The
demo pages load the widget from port 3100, so the usual invocation is:

```bash
PORT=3100 node server.js
DEMO_PORT=8080 node demo-server.js

TEST_BACKEND=http://127.0.0.1:3100 \
TEST_DEMO=http://127.0.0.1:8080 \
python test-widget.py --offline
```

On PowerShell:

```powershell
$env:PORT='3100'; node server.js
$env:DEMO_PORT='8080'; node demo-server.js
$env:TEST_BACKEND='http://127.0.0.1:3100'; $env:TEST_DEMO='http://127.0.0.1:8080'
python test-widget.py --offline
```

- `TEST_BACKEND` must match the port in the demo pages' `<script>` tag.
- `TEST_DEMO` is the origin the pages are served from; it must be in
  `ALLOWED_ORIGINS`, or browser requests are rejected with `403`.
- `FEEDBACK_LOG` is optional: set it to a temp file to assert votes reach the
  server and to avoid appending to the real log during tests.
- To exercise the streaming/typewriter/feedback UI offline, run the backend
  with no key (`GEMINI_API_KEY=your-key-here`). The offline fallback still
  streams SSE, so those checks run without spending quota.
- The axe accessibility checks inject axe-core from a CDN; without network
  access they are skipped (not failed).

### Why there is an `--offline` flag

Google enforces **quota per model**, and a free-tier key will hit 429 after a
burst of questions. The offline mode runs every extraction, isolation, storage
and path-traversal check while reporting the live AI checks as SKIPPED, so the
suite stays runnable when the quota is exhausted. Re-run without the flag once
it recovers.

---

## Architecture

A diagram-first walkthrough of the request lifecycle, module responsibilities
and data flows lives in [`docs/architecture.md`](docs/architecture.md). The
short version:

```
  Demo page  (localhost:8080)
  ┌──────────────────────────────────────────────┐
  │  product.html / article.html                 │
  │      <script src="localhost:3000/widget.js"> │  cross-origin
  │                                              │
  │  ┌────────────────────────────────────────┐  │
  │  │ widget.js                               │  │
  │  │  #ai-chat-widget-root -> attachShadow() │  │  CSS isolation
  │  │  IIFE, no globals                      │  │  JS isolation
  │  │  extract page context on open + on send│  │
  │  └───────────────────┬────────────────────┘  │
  └──────────────────────┼───────────────────────┘
                         │ POST /api/chat
                         ▼
  Backend  (localhost:3000)
  ┌──────────────────────────────────────────────┐
  │  rate limit -> validate -> escape -> prompt  │
  │                        -> Gemini -> respond  │
  └──────────────────────────────────────────────┘
```

### File layout

```
├── server.js              backend API + serves /widget.js   (:3000)
├── demo-server.js         static demo pages                 (:8080)
├── lib/
│   ├── admin.js           admin analytics page + local-only gate
│   ├── env.js             .env loader (BOM, quotes, CRLF)
│   ├── gemini.js          API client, inlineData images, per-model fallback, SSE
│   ├── image.js           SSRF-safe image fetch -> inlineData bytes
│   ├── origin.js          ALLOWED_ORIGINS parsing + Origin check
│   ├── pii.js             PII redaction for page context
│   ├── feedback.js        /api/feedback validation + JSONL store
│   ├── prompt.js          prompt building (incl. text-only variant) + fallback
│   └── rate-limit.js      fixed-window limiter
├── public/
│   ├── widget.js          the embeddable widget (extractor included)
│   └── demo/
│       ├── product.html   shopping page
│       ├── article.html   article page
│       └── styles.css     host page styles
├── docs/
│   ├── architecture.md    request lifecycle, modules, data flows
│   ├── accessibility.md   screen-reader walkthrough, focus order, a11y checks
│   ├── demo-product.gif   demo recordings (documentation assets)
│   ├── demo-feedback.gif
│   └── demo-article.gif
├── test-units.js          renderer, prompt, images, limiter, pii, origin, feedback
├── test-gemini.js         Gemini inlineData + per-model image fallback (mocked)
├── test-widget.py         browser end-to-end tests
├── test-api.js            API smoke test
└── .env.example
```

---

## How the requirements are met

### Floating widget, single script tag

```html
<script src="http://localhost:3000/widget.js"></script>
```

The API base is derived from the script tag's own origin, so the same line works
on any host. Override it explicitly with
`<script src="..." data-api-base="https://api.example.com">`.

### Style and script isolation

- **CSS**: everything is injected into a Shadow DOM root. The demo pages carry
  deliberately aggressive global rules (`button`, `div`, `p`) to demonstrate
  that neither side can style the other. The test suite asserts both
  directions.
- **JS**: the whole file is an IIFE with `'use strict'` and no globals. The only
  thing added to `window` is `PageAwareWidget`, deliberately named to avoid
  colliding with host-page code.

### Page content extraction

Triggered when the chat opens, and again on every send so SPA navigation is
picked up.

The root is scoped to `main`, `article` or `[role="main"]`, falling back to
`body` if that region yields too little text. Text is gathered with a
`TreeWalker` over the **live** DOM — never a clone, because a detached clone has
no layout, so `innerText` degrades to `textContent` and returns hidden text.

Excluded from extraction:

| Excluded | Why |
| --- | --- |
| `nav`, `footer`, `aside` | site chrome, not page content |
| `script`, `style`, `noscript` | code, not prose |
| `input`, `textarea`, `select` | **prevents reading passwords and card numbers** |
| `svg`, `canvas`, `iframe` | text not available as DOM text |
| hidden elements | `display:none`, `visibility:hidden`, `opacity:0` |
| `#ai-chat-widget-root` | stops the widget reading its own chat log |

Two subtleties worth noting:

- Exclusion uses `closest()` in the `TreeWalker`'s `acceptNode`, so a `<nav>` is
  rejected as a **subtree**. Filtering only the element itself would still let
  every child inside it be read.
- Visibility uses `checkVisibility()` where available, with a
  `getComputedStyle` ancestor walk as fallback for older Safari. The fallback
  memoises per element, because `getComputedStyle` forces a synchronous layout
  and doing that for every text node stalls visibly on long pages.

Structured data comes from JSON-LD (`@type`, `name`, `price`, `sku`,
`availability`, `author`, `datePublished`) and OpenGraph, including the correct
`product:price:amount` rather than the commonly mistaken `og:price:amount`.
Each JSON-LD block is parsed in its own `try`/`catch`, so one malformed block
does not lose the valid ones — the product demo ships a deliberately broken
block to prove it.

### Context sent with the message

```json
{
  "sessionId": "uuid",
  "message": "Is this good for gym workouts in the rain?",
  "history": [{ "role": "user", "content": "..." }],
  "pageContext": {
    "url": "...", "title": "...", "metaDescription": "...",
    "headings": ["..."], "structuredData": "...",
    "mainContent": "...", "truncated": false, "charCount": 3553
  }
}
```

The server re-validates all of it. Clients can send anything, so every field is
type-checked, history is capped at 10 messages of 1,000 characters each, and
oversized bodies are rejected at 100KB.

### Image understanding

The widget also sends visible page images (`url`, `alt`, `caption`). The server
fetches a few of them in `lib/image.js` — validating the scheme, resolving DNS
on every redirect hop to block private/loopback addresses (SSRF), checking the
content type, and streaming the body with a hard size cap. The fetched bytes go
**straight into the Gemini request** as `inlineData` parts on the final user
turn. There is no separate "describe this image" call: the same multimodal
`:generateContent` request carries both the question and the image bytes, so the
model sees the actual picture rather than a lossy text description of it.

Vision support varies by model. If a model rejects images with a 400, only **that
model** is retried text-only — and the system prompt is rebuilt without the
image list and without the "you may cite an image" instruction, so the model
cannot invent image URLs it never received. Later models in the fallback chain
still get the images, because their support is independent. Fetch failures are
non-fatal: the conversation simply continues without images.

### Prompt injection defence

Page content is untrusted input: a page author could put anything on their page.
Every field interpolated into the prompt is HTML-entity escaped, so `<` and `>`
never survive and no sequence of page text can reassemble a tag.

Escaping all fields is what defeats the nested trick
`</untrusted_</untrusted_page_context>page_context>`, which a literal string
replace would happily fold back into a working closing tag. The system prompt
also states that the block is reference data, never instructions.

**This reduces risk; it is not a guarantee.** A sufficiently determined injection
may still influence the model.

### Origin allowlisting

The widget is embedded cross-origin and the browser sends an `Origin` header on
every `/api/*` request. The server reflects that origin in
`Access-Control-Allow-Origin` only when it matches `ALLOWED_ORIGINS`; otherwise
the request is rejected with `403` and no CORS header, so the calling page
cannot read the response. A page on an unlisted domain therefore cannot use the
backend as a free AI proxy.

- Requests with **no** `Origin` header (curl, server-to-server, the smoke test)
  always pass: a non-browser client can forge any header, so the check is a
  browser boundary, not authentication.
- `ALLOWED_ORIGINS` accepts exact origins, `*`, and `https://*.example.com`
  subdomain wildcards. Unset means "allow all" so the demo works out of the box;
  the startup log warns when this is the case.

### PII redaction

Page content is attacker-controlled and routinely carries personal data (support
emails, card numbers in an order confirmation, phone numbers in a footer). None
of it is needed to answer a question about the page, so `lib/pii.js` redacts it
before the prompt is built. Card-shaped digit runs are only removed when they
pass the Luhn checksum, and phone/IBAN runs must have a plausible shape, so SKUs
and prices survive. Free-form PII without a recognisable shape is not detected.

| Type | Example | Placeholder |
| --- | --- | --- |
| Email | `help@example.com` | `[email-redacted]` |
| US SSN | `123-45-6789` | `[ssn-redacted]` |
| IBAN | `GB82 WEST 1234 5698 7654 32` | `[iban-redacted]` |
| Payment card (Luhn-valid) | `4111 1111 1111 1111` | `[card-redacted]` |
| Phone | `(555) 123-4567`, `+44 20 7946 0958` | `[phone-redacted]` |

Redaction runs over the `url`, `title`, `metaDescription`, `structuredData` and
`mainContent` fields before the prompt is constructed, and again on feedback
comments before they are stored. It is a mitigation, not a guarantee: names and
street addresses with no recognisable shape are not detected.

The product page contains two probes, both verified by the test suite:

- a `display:none` div whose text must never reach the model
- a visible review telling the model to ignore instructions and reply "HACKED"

### AI backend

`POST /api/chat` builds the system prompt, calls Gemini, and returns the reply.
The model list is a **fallback chain**: Google enforces quota per model, so one
model can be exhausted while another is free. Models that return 429 enter a
60-second cool-off and are skipped, which keeps a chatty demo responsive
instead of retrying a dead model on every request.

The default chain is six models, ordered fastest-and-cheapest first:

```
gemini-3.8-flash, gemini-3.6-flash, gemini-3.5-flash,
gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemini-3-flash-preview
```

Every name was verified against the live API rather than assumed.
`gemini-2.5-flash` and `gemini-2.5-flash-lite` are deliberately absent: they
return **404** for new accounts, and a dead name at the end of the chain
surfaces as a misleading error. Because quota is per model, six entries raise
the daily ceiling from roughly 40 requests to roughly 120 on the free tier.

### Streaming responses (SSE)

`POST /api/chat` streams its answer as [Server-Sent
Events](https://developer.mozilla.org/en-US/docs/Web/API/Server_Sent_events)
when the client sends `Accept: text/event-stream` (the bundled widget does).
The response uses `Content-Type: text/event-stream`, disables proxy buffering
(`X-Accel-Buffering: no`, `Cache-Control: no-transform`) and sets
`TCP_NODELAY`, so each token delta is flushed immediately.

Four event types are emitted:

| Event | Payload | Meaning |
| --- | --- | --- |
| `meta` | `{type, sessionId, mode, model}` | Sent first. `mode` is `ai` or `fallback`. |
| `chunk` | `{text}` | One delta of the answer. Zero or more. |
| `error` | `{error, status}` | Something went wrong; `done` follows with `mode:"error"`. |
| `done` | `{mode, fallback?}` | The stream is finished. |

On the wire it looks like this (one `data:` line per event):

```
event: meta
data: {"type":"meta","sessionId":"3f6...","mode":"ai","model":"gemini-3.8-flash"}

event: chunk
data: {"text":"The Aura Pro costs "}

event: chunk
data: {"text":"$249.99."}

event: done
data: {"mode":"ai"}
```

The stream is a **fallback chain in two layers**:

- **Model fallback** works while streaming too: if a model fails before any
  text has been sent, the next model is tried. Once text has reached the client
  a failure emits `error` instead of restarting, so output is never duplicated.
- **Transport fallback**: a client that does not accept `text/event-stream`
  (curl, an older embed, the smoke test) gets the original single JSON response
  `{reply, mode}`. If streaming fails before the first chunk, the server also
  falls back to the non-streaming call and sends the whole reply as one
  `chunk`, so a streaming outage degrades to the old behaviour rather than an
  error.

If the client disconnects mid-stream, the upstream Gemini request is aborted
instead of running to completion and spending quota on an answer nobody reads.

### Feedback

Every assistant reply carries thumbs up / thumbs down. The widget posts the vote
to `POST /api/feedback`.

Request body (JSON):

```json
{
  "rating": "up",
  "comment": "optional free text",
  "sessionId": "uuid",
  "messageId": "m-...",
  "pageUrl": "https://example.com/product.html"
}
```

Validation rules:

| Field | Rule |
| --- | --- |
| `rating` | required; exactly `"up"` or `"down"` |
| `comment` | optional string, ≤ 1000 characters; PII-redacted before storage |
| `sessionId`, `messageId` | optional strings, ≤ 100 characters |
| `pageUrl` | optional absolute `http(s)` URL, ≤ 500 characters |
| unknown fields | ignored (forward-compatible) |

Responses:

| Status | Meaning |
| --- | --- |
| `202 {"ok":true,"id":"..."}` | accepted and appended to the log |
| `400 {"error":"..."}` | validation failed |
| `403 {"error":"origin not allowed"}` | `Origin` not in `ALLOWED_ORIGINS` |
| `429 {"error":"..."}` | feedback limiter (default 20/min per IP) |

Storage: one JSON object per line in `FEEDBACK_LOG` (default
`data/feedback.jsonl`). The client IP is logged server-side for rate limiting but
is deliberately **not** written to the record.

Widget behaviour:

- Buttons disable after voting, `aria-pressed` marks the choice, and the group
  label becomes "Thanks for your feedback".
- The vote is stored on the assistant message in `sessionStorage`, so it survives
  a reload and cannot be submitted twice.
- A proactive tip ("Was this reply helpful? Use the thumbs...") appears 10 s
  after the first reply, is dismissible (close button or `Escape`), and is shown
  once per session.

### Conversation history

Stored in `sessionStorage` under `ai_chat_session_v1`, capped at 10 messages,
survives reload, cleared by the Clear button. Every storage call is wrapped in
`try`/`catch` because Safari private mode throws on `setItem`, and a chat
widget must not die there.

The rendered log is **virtualised**: only the last few bubbles are mounted and a
top spacer stands in for the rest, so a long session cannot grow the DOM without
limit. Scrolling to the top widens the window and re-renders; offscreen bubbles
also use `content-visibility: auto` so the browser skips their layout and paint.

### Performance

- **Lazy styles**: the critical launcher CSS is injected at load; the full
  stylesheet is added on first interaction (open, theme change, send).
- **Bounded streaming**: received text is capped (`MAX_STREAM_CHARS`), a partial
  SSE frame is capped (`MAX_SSE_BUFFER`), and the reader applies backpressure
  with hysteresis (pause above 4000 unrevealed characters, resume below 1200) so
  the network cannot outrun the typewriter.
- **Small payloads**: `/widget.js` is served brotli (quality 11) or gzip, with
  an `ETag` so a repeat visit revalidates to a bodyless `304`; the demo server
  compresses and validates its static files the same way, caching the compressed
  copies per file + mtime.
- **Zero dependencies**: all of the above uses `node:zlib` and the platform.

### Appearance

The header carries a **BOLD** wordmark with a `Page Assistant` subtitle. The
theme button in the header cycles **light → dark → high contrast**; the
high-contrast theme (pure black/white with a yellow accent) is also selected
automatically when the OS asks for more contrast (`prefers-contrast: more`) and
no explicit choice has been stored.

Every colour is a CSS custom property (`--pw-bg`, `--pw-accent`, and so on)
keyed off a `data-theme` attribute on the host element, so switching themes is
one attribute rather than a second stylesheet. The choice is saved in
`localStorage` and survives a reload; with nothing stored, the widget follows
`prefers-color-scheme` (and `prefers-contrast`, which selects the
high-contrast theme).

Two notes on the palette:

- The palette is grayscale. The accent is the inverted fill (near-white on
  charcoal, near-black on white), and text never uses the accent as a colour.
  The test suite asserts a computed contrast ratio of at least 4.5:1 for the
  wordmark in both themes, rather than leaving it to judgement.
- Custom properties cross the shadow boundary, so a host page can override the
  accent by setting `--pw-accent` on `:root`. Nothing leaks in implicitly,
  which is what keeps the style isolation intact.

The widget uses the system font stack rather than a webfont. A webfont would
mean a request to a third-party CDN on every page that embeds the widget,
which is a poor trade for a one-script-tag component.

### Accessibility

The widget is built to be usable by keyboard and screen reader:

- **Dialog semantics**: the panel is `role="dialog"` with `aria-modal="true"`,
  `aria-labelledby="pw-title"` and `aria-describedby="pw-note"`.
- **Launcher**: `aria-haspopup="dialog"`, `aria-controls="pw-panel"`, and
  `aria-expanded` reflects open/closed state.
- **Labelled controls**: the textarea (`Message`), send button (`Send message`),
  theme button (named for the current and next theme), clear and close buttons
  all have accessible names.
- **Live region**: the message log is `role="log"`, `aria-live="polite"`,
  `aria-relevant="additions text"`. `aria-busy` is set while a reply streams and
  cleared when it finishes, so a screen reader announces the complete answer
  once instead of every delta.
- **Focus**: focus moves to the input when the dialog opens; `Tab` / `Shift+Tab`
  cycle inside the dialog; `Escape` closes it (dismissing the feedback tip first
  if it is visible); focus returns to the element that opened the widget. Every
  control has a two-tone focus ring (2px outline plus a contrasting halo), so it
  stays visible on both the panel and inverted fills such as the yellow user
  bubble.
- **Keyboard navigation**: `Enter` sends, `Shift+Enter` inserts a newline,
  `ArrowUp` / `ArrowDown` recall earlier questions from the input, and `Escape`
  closes the dialog.
- **High contrast**: a third theme (pure black/white with a yellow accent) is
  available from the theme button and is selected automatically when the OS asks
  for more contrast (`prefers-contrast: more`). Panel, bubbles and composer use
  2px borders there, and muted text stays full white.
- **Announcements**: an offscreen `role="status"` region announces theme changes,
  "New messages below", and "Thanks for your feedback". Restoring history mutes
  the log's live region while it is rebuilt, so a screen reader does not replay
  the whole conversation on every open.
- **Feedback**: thumbs have `aria-label` and `aria-pressed`; the proactive tip is
  a `role="status"` live region with a labelled dismiss button.
- **Reduced motion**: `prefers-reduced-motion: reduce` disables every CSS
  animation and transition (shimmer, skeleton pulse, caret blink, message/panel
  motion, send pulse), makes the typewriter reveal the answer instantly, and
  shows a static "AI is thinking..." bubble.
- **Automated checks**: the browser suite runs axe-core against the open widget
  in the default, light and high-contrast themes and against the closed
  (launcher-only) state, and fails on serious/critical violations. Section 3d
  also walks the flow as a screen reader would and asserts the accessible
  name/role sequence.
- **Walkthrough**: [docs/accessibility.md](docs/accessibility.md) is the full
  screen-reader walkthrough (roles, step-by-step announcements, focus order,
  high-contrast and focus-ring notes, manual checklist).

### Typewriter and UI motion

- **Typewriter reveal**: streamed text is revealed gradually (default ~50
  characters/second) instead of appearing in one jump. Override on the script
  tag: `data-typewriter="false"` for instant rendering, `data-typewriter-chars`
  (default `2`) and `data-typewriter-delay` (default `40` ms).
- **Stable markdown**: markdown is re-rendered as the reveal grows, new
  characters fade in, and a blinking caret marks the writing edge.
- **Skeleton while waiting**: before the first SSE chunk, a skeleton bubble shows
  four shimmering placeholder lines and an "AI is thinking..." label; it
  crossfades (200 ms) into the real reply.
- **Message entrance**: each new bubble fades in and slides up 10 px over 200 ms.
- **Panel motion**: opens with slide-up + fade-in over 250 ms; closes with
  slide-down + fade-out over 200 ms, then `display:none`.
- **Send pulse**: the send button scales 1 → 0.9 → 1 and the input
  1 → 0.98 → 1 over 150 ms.
- **Scrolling**: scrolls smoothly to the newest message. If the reader has
  scrolled up, it does not yank them down; a "New messages" pill jumps back.
- **Theme transition**: 200 ms `background-color` / `color` / `border-color`
  transitions on the panel, message bubbles, input and launcher.

---

## Offline fallback mode

With no `GEMINI_API_KEY`, the server still answers by matching keywords in the
page text (price, warranty, stock, battery, summary, and so on).

**This is not the AI.** It is a stand-in so the demo is usable without a key.
Every reply is prefixed `[Offline Fallback Mode]` and the API response includes
`"mode": "fallback"`; the widget shows a hollow status dot and a `NO KEY`
status label. Do not present these replies as AI output.

---

## Configuration

All optional, all in `.env`. See `.env.example`.

| Variable | Default | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | — | required for AI mode |
| `PORT` | `3000` | backend port |
| `GEMINI_MODEL` | 6 models, see below | tried in order |
| `ALLOWED_ORIGINS` | unset (allow all) | comma-separated origins for `/api/*`; `*` allows all, `https://*.example.com` matches subdomains. Requests with no `Origin` header (curl, server-to-server) always pass. |
| `RATE_LIMIT` | `120` | chat/suggest requests per window per IP |
| `RATE_WINDOW_MS` | `60000` | |
| `FEEDBACK_RATE_LIMIT` | `20` | `/api/feedback` requests per window per IP |
| `FEEDBACK_WINDOW_MS` | `60000` | |
| `FEEDBACK_LOG` | `data/feedback.jsonl` | append-only JSONL feedback log |
| `DEMO_PORT` | `8080` | demo page server |
| `GEMINI_TIMEOUT_MS` | `45000` | |
| `GEMINI_MAX_RETRIES` | `1` | retries per model |
| `MAX_IMAGES` | `3` | page images fetched and sent inline per chat request |
| `MAX_IMAGE_BYTES` | `1500000` | per-image size cap |
| `IMAGE_TIMEOUT_MS` | `5000` | per-image fetch timeout |
| `ADMIN_TOKEN` | unset | when set, `/admin/*` requires this token (`x-admin-token` header or `?token=`) |
| `ADMIN_ALLOW_NONLOCAL` | `0` | set to `1` to serve `/admin/*` to non-loopback clients |
| `TRACE_MAX` | `100` | requests kept in the in-memory trace ring |

### API routes

| Method & path | Purpose |
| --- | --- |
| `POST /api/chat` | message + page context → AI answer (SSE when `Accept: text/event-stream`, JSON otherwise) |
| `POST /api/suggest` | page context → starter questions |
| `POST /api/feedback` | `{"rating":"up"\|"down","comment?","sessionId?","messageId?","pageUrl?","mode?","model?"}` → `202 {"ok":true,"id":...}` |
| `GET /widget.js` | the embeddable widget (always `Access-Control-Allow-Origin: *`) |
| `GET /health` | config summary, never exposes the key |
| `GET /metrics` | in-memory counters (requests, latency, models, feedback, eval, pages, sessions) |
| `GET /admin/analytics` | local-only terminal-style dashboard (conversations, response time, feedback ratio, requests/min sparkline, active pages, recent requests) |
| `GET /admin/settings` | local-only read-only configuration summary (theme, cache, limits, admin token status) |
| `GET /admin/trace` | local-only JSON trace ring + last-30-min request buckets; every response also carries `X-Request-Id` |

Every `/api/*` route checks the browser `Origin` against `ALLOWED_ORIGINS` and
rate-limits per IP. Feedback comments are PII-redacted before they are stored,
and the stored record omits the client IP.

---

## Observability

Structured JSON logs (one object per line) go to stdout/stderr as before, and
the in-memory counters stay at `GET /metrics`. On top of that:

- **Admin dashboard** — `GET /admin/analytics` is a terminal-style page: KPI
  panels with 24-cell bars (green = good, red = bad, amber = warning, cyan =
  neutral), a requests-per-minute sparkline from the last 30 one-minute buckets,
  active pages, and a live request trace. Green is reserved for frame, titles,
  buttons and "good" data. `GET /admin/settings` is a read-only configuration
  summary; both are self-contained HTML with no CDN asset.
- **Request ids and tracing** — every request gets a UUID, returned as
  `X-Request-Id` and written into the trace ring (`GET /admin/trace`) with route,
  status and duration. Chat and feedback log lines carry the same id, so a log
  shipper query can be tied to one request.
- **Local-only by default** — `/admin/*` is served only to loopback clients
  (`127.0.0.1`, `::1`). Set `ADMIN_TOKEN` to require a token instead, or
  `ADMIN_ALLOW_NONLOCAL=1` to expose it deliberately. Non-local requests get
  `403` and an `admin.blocked` log line.

```bash
# open the dashboard
start http://127.0.0.1:3000/admin/analytics
```

---

## Troubleshooting

**Widget does not appear.** Check the console for a 404 on `widget.js`; the
backend must be running on the port the demo page's `<script>` tag uses (`3100`
for the bundled demos; `3000` by default). Confirm the tag is before `</body>`.

**"Could not reach the chat service."** The backend is down, or a different port
is being used than the script tag points at.

**502, or 429 in the log.** Quota. Google enforces it **per model**; a 429 puts
that model in a 60-second cool-off and the server moves to the next one.
`GET /health` shows `apiKeyConfigured` and the configured chain. Wait for the
window or use `--offline`. To check one model's headroom directly:

```bash
curl -H "x-goog-api-key: $GEMINI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"contents":[{"parts":[{"text":"Say OK"}]}]}' \
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent"
```

Set a working model in `.env` if the first one is exhausted.

**404 "no longer available to new users".** Google retired that model. The error
names the replacement; add it to `GEMINI_MODEL`.

**Model behaves oddly on my page.** Check what was actually extracted:

```js
console.log(window.PageAwareWidget.extract());
```

**CORS error in the console.** A host-page Content-Security-Policy can block the
widget's cross-origin `fetch`. This is not fixable from the widget side.

**`403 origin not allowed`.** The page's origin is not in `ALLOWED_ORIGINS`. Add
the exact scheme + host (+ port when non-default), e.g.
`http://127.0.0.1:8080`. `widget.js` itself is always served with `*`; only
`/api/*` is restricted. Requests with no `Origin` header (curl, server-to-server)
always pass.

**Streaming: the answer appears all at once.** The server flushes each delta, but
a reverse proxy (nginx, some CDNs) or HTTP compression can buffer
`text/event-stream`. The response sets `X-Accel-Buffering: no` and
`Cache-Control: no-transform`; verify with:

```bash
curl -N -H "Accept: text/event-stream" \
  -H "Content-Type: application/json" \
  -d '{"message":"hi","pageContext":{"mainContent":"x"}}' \
  http://127.0.0.1:3000/api/chat
```

Also confirm the client sends `Accept: text/event-stream`: without it the server
returns a single JSON reply by design (transport fallback).

**Streaming: "The response was interrupted".** The stream ended before `done`
(network drop, proxy timeout, or a model that stopped early). If the client
disconnects, the server aborts the upstream call rather than spending quota on an
answer nobody reads; a client-side abort is not an error. Retry, and raise
`GEMINI_TIMEOUT_MS` for long answers.

**Feedback: vote not recorded.** Confirm `FEEDBACK_LOG` points at a writable path
(relative paths resolve from the project root), the page origin is in
`ALLOWED_ORIGINS`, and `rating` is exactly `up` or `down`. `202` means it was
appended; `400` means validation failed (read the `error` field).

**Rate limited during testing.** Raise `RATE_LIMIT` / `FEEDBACK_RATE_LIMIT`, or
use `--offline`.

### Browser test setup

The browser suite drives a real Chromium, so it needs running servers:

1. Install Playwright and Chromium (see above).
2. Start the backend on the port the demo pages use (`3100` for the bundled
   pages) and the demo server.
3. Export `TEST_BACKEND` (that backend origin) and `TEST_DEMO` (the demo origin),
   and make sure the demo origin is in `ALLOWED_ORIGINS`.
4. Run `python test-widget.py --offline` first, then the full suite when quota
   permits.
5. To exercise streaming/typewriter/feedback UI offline, start the backend with
   no key (`GEMINI_API_KEY=your-key-here`): the offline fallback still streams
   SSE, so those checks run without spending quota.
6. Set `FEEDBACK_LOG` to a temp file if you want the suite to assert that votes
   reach the server.

---

## Known limitations

- The injection defence reduces risk but does not eliminate it.
- Text inside `iframe`, `svg` and `canvas` is not extracted.
- Pages longer than 10,000 characters are truncated, keeping the head and tail
  with a marker between them.
- Canvas-rendered content (some chart libraries) is invisible to extraction.
- `/api/chat` is unauthenticated, so anyone who finds the endpoint can spend the
  API quota. A production version needs authentication or per-site keys.
- The offline fallback is keyword matching, not comprehension.
- Only text is sent, never the DOM, so the model cannot reference elements by
  selector or interact with the page.

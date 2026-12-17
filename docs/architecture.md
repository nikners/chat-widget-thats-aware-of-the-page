# Architecture

How the page-aware chat widget fits together: the browser widget, the Node
backend, and the Gemini API. This document is the diagram-first companion to the
README; the README covers usage and configuration.

---

## 1. Overview

```mermaid
flowchart LR
    subgraph Browser["Browser (host page)"]
        Page["product.html / article.html"]
        Widget["widget.js<br/>Shadow DOM + extractor"]
        Page -->|"loads widget.js"| Widget
    end

    subgraph Backend["Node backend (zero deps)"]
        API["server.js<br/>http + routes"]
        Prompt["lib/prompt.js"]
        PII["lib/pii.js"]
        Gemini["lib/gemini.js"]
        Origin["lib/origin.js"]
        Rate["lib/rate-limit.js"]
        Feedback["lib/feedback.js"]
        API --> Origin
        API --> Rate
        API --> PII
        API --> Prompt
        API --> Gemini
        API --> Feedback
    end

    Gemini -->|"HTTPS + SSE"| Google["Gemini API"]

    Widget -->|"POST /api/chat (SSE)"| API
    Widget -->|"POST /api/feedback"| API
```

- **Widget**: one IIFE, no globals except `PageAwareWidget`; all CSS inside a
  Shadow DOM root; extracts page context; consumes SSE; renders markdown,
  typewriter, skeletons, and feedback controls.
- **Backend**: `node:http` only. Validates and redacts input, builds the prompt,
  calls Gemini with a per-model fallback chain, and streams the answer.
- **Gemini**: the only network dependency. Everything else runs offline.

---

## 2. Components

| Path | Responsibility |
| --- | --- |
| `server.js` | HTTP server, routing, origin gate, rate limits, SSE, static `widget.js`, `/health` |
| `demo-server.js` | static demo pages on `DEMO_PORT` (default 8080) |
| `public/widget.js` | the embeddable widget: extractor, shadow DOM, SSE client, typewriter, feedback UI |
| `lib/env.js` | `.env` loader (BOM, quotes, CRLF, non-empty override) |
| `lib/gemini.js` | Gemini client, model fallback chain, streaming (`streamGemini`) and non-streaming (`askGemini`) |
| `lib/origin.js` | `ALLOWED_ORIGINS` parsing and `Origin` matching (exact, `*`, subdomain wildcards) |
| `lib/pii.js` | PII redaction (email, SSN, IBAN, Luhn-valid cards, phones) |
| `lib/feedback.js` | feedback payload validation and JSONL append |
| `lib/prompt.js` | system prompt construction, context escaping, offline fallback answers |
| `lib/rate-limit.js` | fixed-window per-IP limiter |

---

## 3. Chat request lifecycle

```mermaid
sequenceDiagram
    participant U as User
    participant W as widget.js
    participant B as server.js
    participant G as Gemini

    U->>W: open chat
    W->>W: extract page context
    W->>B: POST /api/suggest (optional)
    U->>W: send message
    W->>W: validate + rate-limit check + capture context
    W->>B: POST /api/chat (Accept: text/event-stream)
    B->>B: origin check -> rate limit -> parse/validate
    B->>B: PII redact -> build prompt
    B->>G: generateContent (model chain, retries)
    G-->>B: tokens / completion
    B-->>W: event: meta
    B-->>W: event: chunk (deltas)
    B-->>W: event: done
    W->>W: typewriter reveal -> markdown render
    W->>W: persist history + attach feedback buttons
```

Key points:

1. **Context is captured on open and again on every send**, so SPA navigation
   is reflected.
2. **Validation happens before any model call**: body size, field types, history
   caps, page-context limits.
3. **Redaction happens before the prompt is built**, so PII never reaches Gemini.
4. **The model chain is tried in order**; a 429 puts that model in a 60 s
   cool-off and the next model is used.
5. **If the client disconnects**, the upstream request is aborted.
6. **If the client does not accept SSE**, the server returns the legacy single
   JSON response `{reply, mode}`.

---

## 4. SSE protocol

`POST /api/chat` responds with `Content-Type: text/event-stream` when the request
has `Accept: text/event-stream`. Buffering is disabled with
`X-Accel-Buffering: no` and `Cache-Control: no-transform`.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant M as Model

    C->>S: POST /api/chat (Accept: text/event-stream)
    S-->>C: event: meta<br/>data: {mode, sessionId, model}
    loop each token delta
        M-->>S: partial text
        S-->>C: event: chunk<br/>data: {text}
    end
    alt success
        S-->>C: event: done<br/>data: {mode:"ai"}
    else failure after text
        S-->>C: event: error<br/>data: {error,status}
        S-->>C: event: done<br/>data: {mode:"error"}
    end
```

| Event | Payload | Notes |
| --- | --- | --- |
| `meta` | `{type, sessionId, mode, model}` | always first |
| `chunk` | `{text}` | zero or more |
| `error` | `{error, status}` | followed by `done` with `mode:"error"` |
| `done` | `{mode, fallback?}` | always last |

Two fallback layers:

- **Model fallback**: a model that fails before any text is emitted is skipped;
  once text has been emitted, a failure emits `error` instead of restarting.
- **Transport fallback**: a non-SSE client gets JSON; if streaming fails before
  the first chunk, the server retries without streaming and sends the whole
  reply as one `chunk`.

---

## 5. Feedback flow

```mermaid
sequenceDiagram
    participant U as User
    participant W as widget.js
    participant B as server.js
    participant F as feedback.jsonl

    U->>W: click thumbs up/down
    W->>W: disable buttons, guard duplicate
    W->>B: POST /api/feedback {rating, messageId, sessionId, pageUrl}
    B->>B: origin check -> feedback limiter -> validate
    B->>B: redact comment (if any), drop client IP
    B->>F: append one JSON line
    B-->>W: 202 {ok, id}
    W->>W: mark voted, aria-pressed, disable
```

- `rating` is required (`up`/`down`); `comment`, `sessionId`, `messageId` and
  `pageUrl` are optional and validated.
- The vote is stored on the assistant message in `sessionStorage`, so it survives
  reloads and cannot be submitted twice.
- A proactive tip appears 10 s after the first reply, is dismissible, and is shown
  once per session.

---

## 6. Data flows

### Page context

Captured by `public/widget.js` and sent on every chat request:

```json
{
  "url": "...",
  "title": "...",
  "metaDescription": "...",
  "headings": ["..."],
  "structuredData": "...",
  "mainContent": "...",
  "truncated": false,
  "charCount": 3553
}
```

- Root is `main`, `article` or `[role="main"]`, falling back to `body`.
- A `TreeWalker` over the live DOM collects text; hidden nodes and
  `nav`/`footer`/`aside`/form fields/scripts are excluded.
- JSON-LD and OpenGraph provide structured fields (including
  `product:price:amount`).
- Long pages are truncated (head + tail) to stay inside the prompt budget.

### Storage

| Store | Key | Contents |
| --- | --- | --- |
| `sessionStorage` | `ai_chat_session_v1` | last 10 messages, ids and feedback votes |
| `sessionStorage` | `ai_chat_feedback_tip_v1` | one-time tip flag |
| `localStorage` | theme key | `light` / `dark` |
| file | `FEEDBACK_LOG` | append-only JSONL feedback records |

All browser storage access is wrapped in `try`/`catch` (Safari private mode
throws).

---

## 7. Security layers

Defence in depth, cheapest first:

1. **Origin allowlist** (`lib/origin.js`): `/api/*` rejects unlisted browser
   origins with `403` and no CORS header. Requests with no `Origin` (curl,
   server-to-server) pass, because a non-browser client can forge any header.
2. **Rate limits** (`lib/rate-limit.js`): per-IP fixed windows for chat/suggest
   and a separate, stricter window for feedback.
3. **Body limit**: 100 KB, then JSON parse, then field-by-field validation.
4. **PII redaction** (`lib/pii.js`): applied to page context before prompt
   construction and to feedback comments before storage.
5. **Prompt escaping** (`lib/prompt.js`): every interpolated page field is
   HTML-entity escaped, which defeats nested-tag breakout attempts.
6. **Feedback validation** (`lib/feedback.js`): rating enum, length caps, URL
   scheme check.

The origin check is a **browser boundary**, not authentication. `/api/chat` is
still unauthenticated; a production deployment needs auth or per-site keys.

---

## 8. UI layer

- **Shadow DOM isolation**: one host element, one shadow root. Host CSS cannot
  reach in; widget CSS cannot leak out. The only global is `PageAwareWidget`.
- **Theming**: every colour is a `--pw-*` custom property keyed off `data-theme`.
  Three themes (light, dark, high contrast) cycle from the header button; the
  choice persists in `localStorage`. With no stored choice the widget follows
  `prefers-color-scheme` and `prefers-contrast`.
- **Accessibility**: dialog semantics, labelled controls, a polite live-region
  log, `aria-busy` during streaming, an offscreen `role="status"` announcer,
  focus trap, `Escape` to close, focus restoration, and keyboard recall of
  earlier questions (`ArrowUp` / `ArrowDown`).
- **Typewriter**: streamed text is revealed gradually (~50 chars/s by default),
  with markdown re-rendered as it grows, a fading tail, and a blinking caret.
  Configurable via `data-typewriter`, `data-typewriter-chars`,
  `data-typewriter-delay`.
- **Motion**: skeleton bubble and shimmer while waiting, 200 ms message entrance,
  250 ms panel open / 200 ms close, send pulse, smooth scrolling with a
  "New messages" pill, and 200 ms theme transitions. `prefers-reduced-motion`
  disables all CSS animation/transition and makes the typewriter reveal
  instantly.

---

## 9. Testing

| Suite | Command | Scope |
| --- | --- | --- |
| Unit | `node test-units.js` | renderer, prompt escaping, rate limiter, PII, origin allowlist, feedback validation, widget source contract |
| Browser (offline) | `python test-widget.py --offline` | extraction, shadow-DOM isolation, storage, clear, theme contrast, A11y, axe (default + high contrast), origin, feedback validation, SSE, typewriter, feedback UI, tip |
| Browser (full) | `python test-widget.py` | the above plus live Gemini Q&A and summaries |
| API smoke | `node test-api.js` | backend endpoints (requires a running server) |

The browser suite needs Playwright + Chromium and running servers. See the
README's "Browser test setup" for `TEST_BACKEND` / `TEST_DEMO` / `FEEDBACK_LOG`
and the no-key offline streaming mode.

---

## 10. Design decisions and trade-offs

- **Zero dependencies, Node 18+**: `node:http`, `node:fs`, global `fetch`,
  `node:crypto`. No framework, no bundler.
- **SSE with content negotiation**: the widget asks for `text/event-stream`;
  other clients get the legacy JSON shape, so nothing breaks.
- **Per-model fallback chain**: quota is per model, so the chain raises the
  effective ceiling and keeps the demo responsive.
- **Offline fallback**: with no key, the server answers from page text so the
  project is runnable with no network. It is explicitly labelled, never passed
  off as AI.
- **No DOM sent to the model**: only text. The model cannot reference selectors
  or interact with the page; this keeps the prompt small and avoids leaking
  markup.
- **Redaction is a mitigation**: free-form PII (names, addresses) without a
  recognisable shape is not detected.
- **Prompt-injection defence reduces risk**: escaping and instructions help, but
  a determined injection may still influence the model.
'use strict';

/**
 * Backend for the page-aware chat widget.
 *
 * Zero runtime dependencies: node:http for the server, node:fs for files, and
 * global fetch for the Gemini call. Nothing to npm install, so this runs on a
 * machine with no network access (the AI call obviously still needs one).
 *
 * Routes
 *   POST /api/chat      message + page context -> AI answer
 *                       (SSE: meta/chunk/done events when the client sends
 *                        Accept: text/event-stream; JSON otherwise)
 *   POST /api/suggest   page context -> starter questions
 *   POST /api/feedback  rating + optional comment -> 202
 *   GET  /widget.js     the embeddable widget
 *   GET  /health        liveness + config summary (never exposes the key)
 *
 * Every /api/* route validates the Origin header against ALLOWED_ORIGINS, so a
 * page on an unlisted domain cannot use the backend as a free AI proxy.
 *
 * Registration order matters: routes are registered while the file executes,
 * and the server only starts listening once every route is in place.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { randomUUID, createHash, randomBytes } = require('node:crypto');
const zlib = require('node:zlib');

const { loadEnv } = require('./lib/env');
const ui = require('./lib/ui');
const { RateLimiter } = require('./lib/rate-limit');
const { parseAllowedOrigins, isOriginAllowed, describeAllowedOrigins } = require('./lib/origin');
const { redactPageContext } = require('./lib/pii');
const { validateFeedbackPayload, storeFeedback } = require('./lib/feedback');
const { pickImages } = require('./lib/image');
const admin = require('./lib/admin');
const {
  buildSystemPrompt,
  buildSuggestPrompt,
  buildHeuristicSuggestions,
  dedupeSuggestions,
  fallbackAnswer,
  parseSuggestions,
  DEFAULT_SUGGESTIONS,
  FALLBACK_PREFIX,
} = require('./lib/prompt');
const { askGemini, streamGemini, hasKey, MODEL, MODELS } = require('./lib/gemini');
const analytics = require('./lib/analytics-store');
const dashboard = require('./lib/dashboard');
const accounts = require('./lib/accounts-store');
const templates = require('./lib/templates');
const dashNav = require('./lib/dash-nav');
const studio = require('./lib/studio');
const widgetSettings = require('./lib/widget-settings');
const pageStyles = require('./lib/page-styles');
const marketing = require('./lib/marketing');

// Load .env before anything reads process.env.
const envInfo = loadEnv(__dirname);

// Number(...) on a blank or non-numeric value yields NaN, which would silently
// break listen() and the limiter, so every numeric setting is validated.
function num(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const PORT = num(process.env.PORT, 3000);
const HOST = process.env.HOST || '127.0.0.1';
const RATE_LIMIT = num(process.env.RATE_LIMIT, 120);
const RATE_WINDOW_MS = num(process.env.RATE_WINDOW_MS, 60_000);
const FEEDBACK_RATE_LIMIT = num(process.env.FEEDBACK_RATE_LIMIT, 20);
const FEEDBACK_WINDOW_MS = num(process.env.FEEDBACK_WINDOW_MS, 60_000);
const BODY_LIMIT = 100 * 1024;
const MAX_MESSAGE_CHARS = 2_000;
const MAX_HISTORY = 10;
const MAX_HISTORY_CHARS = 1_000;
// Image awareness: how many page images to fetch, and how large each may be.
// MAX_IMAGES may be 0 to turn images off entirely; num() rejects non-positive
// values for ports/timeouts, so handle this one separately.
const MAX_IMAGES = (() => {
  const value = Number(process.env.MAX_IMAGES);
  return Number.isInteger(value) && value >= 0 ? value : 3;
})();
const MAX_IMAGE_BYTES = num(process.env.MAX_IMAGE_BYTES, 1_500_000);
const IMAGE_TIMEOUT_MS = num(process.env.IMAGE_TIMEOUT_MS, 5_000);
// Response cache. Node 18 has no built-in SQLite and better-sqlite3 would add a
// native dependency, so this is a zero-dependency JSON file cache. The key is a
// SHA-256 of page URL + question + main content, so any content change misses.
const CACHE_ENABLED = !/^(0|false|no|off)$/i.test(String(process.env.CACHE_ENABLED || ''));
const CACHE_FILE = process.env.CACHE_FILE
  ? path.resolve(__dirname, process.env.CACHE_FILE)
  : path.join(__dirname, 'data', 'response-cache.json');
const CACHE_TTL_MS = num(process.env.CACHE_TTL_MS, 86_400_000);
const CACHE_MAX_ENTRIES = num(process.env.CACHE_MAX_ENTRIES, 500);
// Admin dashboard. Local-only by default; set ADMIN_TOKEN to require a token
// (header x-admin-token or ?token=), or ADMIN_ALLOW_NONLOCAL=1 to expose it.
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || '').trim();
const ADMIN_ALLOW_NONLOCAL = /^(1|true|yes|on)$/i.test(String(process.env.ADMIN_ALLOW_NONLOCAL || ''));
const TRACE_MAX = num(process.env.TRACE_MAX, 100);
// Per-widget analytics. ANALYTICS_MODE:
//   off   (default) - instrumentation and the summary endpoint are inert; the
//                     existing unauthenticated/demo behaviour is untouched.
//   demo            - events are stored; a request may carry no widgetId and is
//                     stored unattributed (keeps demo embeds working), but any
//                     supplied widgetId/key/origin pair must be valid.
//   live            - events are stored and widgetId is required on chat/suggest/
//                     feedback; missing or invalid attribution is rejected.
const ANALYTICS_MODE = String(process.env.ANALYTICS_MODE || 'off').toLowerCase();
const ANALYTICS_ENABLED = ANALYTICS_MODE === 'demo' || ANALYTICS_MODE === 'live';
const ANALYTICS_PATHS = analytics.defaultPaths(
  process.env.ANALYTICS_DIR ? path.resolve(__dirname, process.env.ANALYTICS_DIR) : null
);
const ANALYTICS_RETENTION_DAYS = num(process.env.ANALYTICS_RETENTION_DAYS, 90);
const ANALYTICS_HMAC_SECRET =
  process.env.ANALYTICS_HMAC_SECRET || randomBytes(32).toString('hex');
const WIDGET_ADMIN_TOKEN = (process.env.WIDGET_ADMIN_TOKEN || '').trim();
// Widget templates + per-customer library. Additive JSONL, separate from the
// widget registry so existing widget rows keep their exact shape.
const TEMPLATE_PATHS = templates.defaultPaths(
  process.env.TEMPLATES_DIR ? path.resolve(__dirname, process.env.TEMPLATES_DIR) : null
);
// Per-widget appearance settings: additive JSONL beside the template claims.
const WIDGET_SETTINGS_FILE = path.join(path.dirname(TEMPLATE_PATHS.claimsFile), 'widget-settings.jsonl');
// Per-page style overrides: another additive JSONL in the same directory.
const PAGE_STYLES_FILE = path.join(path.dirname(TEMPLATE_PATHS.claimsFile), 'page-styles.jsonl');
// Used only to print the correct live-demo link on the public page.
const DEMO_PORT = num(process.env.DEMO_PORT, 8080);
const DEMO_HOST = process.env.DEMO_HOST || '127.0.0.1';

// Customer dashboard (temporary shared-token access). Sessions are opaque ids
// stored server-side, handed out in an HttpOnly SameSite=Strict cookie scoped
// to /dashboard. No signup: the operator pastes an admin token (all widgets)
// or a widget owner token (that widget only).
const DASHBOARD_COOKIE = 'dash_session';
const DASHBOARD_SESSION_TTL_MS = num(process.env.DASHBOARD_SESSION_TTL_MS, 8 * 60 * 60 * 1000);
const DASHBOARD_COOKIE_SECURE = /^(1|true|yes|on)$/i.test(String(process.env.DASHBOARD_COOKIE_SECURE || ''));
const dashboardSessions = new Map(); // token -> { admin, widgetId, expires }

// Customer accounts + fake paywall. Scrypt password hashes, HttpOnly SameSite=Strict
// sessions with per-session CSRF, rate-limited auth, demo subscriptions, and
// entitlement gating for customer dashboard access and live customer embeds.
// NOTE on cookie path: the scope suggested Path=/auth, but the customer session
// must also be readable by /api/me, /api/checkout, /api/subscription and
// /dashboard/api/* for the dashboard and checkout to work. We therefore default
// AUTH_COOKIE_PATH to '/' (overridable) while keeping HttpOnly + SameSite=Strict
// + TTL + Secure opt-in and CSRF/origin checks.
const ACCOUNTS_PATHS = accounts.defaultPaths();
const AUTH_SESSION_TTL_MS = num(process.env.AUTH_SESSION_TTL_MS, 8 * 60 * 60 * 1000);
const AUTH_COOKIE_NAME = 'app_session';
const AUTH_COOKIE_PATH = process.env.AUTH_COOKIE_PATH || '/';
const AUTH_COOKIE_SECURE = /^(1|true|yes|on)$/i.test(String(process.env.AUTH_COOKIE_SECURE || ''));
const authLimiter = new RateLimiter(num(process.env.AUTH_RATE_LIMIT, 10), num(process.env.AUTH_RATE_WINDOW_MS, 15 * 60 * 1000));
const authSessions = new Map(); // token -> { userId, csrf, expires }
// One-minute request buckets for the dashboard sparkline (last 30 minutes).
const BUCKET_MS = 60_000;
const BUCKET_COUNT = 30;

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const WIDGET_PATH = path.join(PUBLIC_DIR, 'widget.js');
const FEEDBACK_LOG = process.env.FEEDBACK_LOG
  ? path.resolve(ROOT, process.env.FEEDBACK_LOG)
  : path.join(ROOT, 'data', 'feedback.jsonl');
// Additive review log: which flagged feedback a customer marked reviewed.
const FEEDBACK_REVIEWS_FILE = path.join(path.dirname(FEEDBACK_LOG), 'feedback-reviews.jsonl');

// An unset ALLOWED_ORIGINS stays permissive so the demo works out of the box;
// that case is called out in the startup log.
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

const limiter = new RateLimiter(RATE_LIMIT, RATE_WINDOW_MS);
const feedbackLimiter = new RateLimiter(FEEDBACK_RATE_LIMIT, FEEDBACK_WINDOW_MS);

/* ------------------------------------------------------------------ */
/* Observability: structured JSON logs + in-memory metrics             */
/*                                                                     */
/* Logs are one JSON object per line so they can be piped to jq or a   */
/* log shipper without a parser. Metrics are process-local counters,    */
/* exposed at GET /metrics; nothing is persisted and no secrets are     */
/* ever logged.                                                        */
/* ------------------------------------------------------------------ */

function log(level, event, fields) {
  const entry = { ts: new Date().toISOString(), level, event };
  if (fields) {
    for (const key of Object.keys(fields)) {
      if (fields[key] !== undefined) entry[key] = fields[key];
    }
  }
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

const metricsStart = Date.now();
const recentFeedback = [];
const metrics = {
  requests: { total: 0, byRoute: {}, byMethod: {}, byStatus: {} },
  latency: {},
  origins: { allowed: 0, blocked: 0 },
  chat: { requests: 0, completed: 0, failed: 0, fallbacks: 0, disconnected: 0, chunks: 0, chars: 0 },
  feedback: { received: 0, stored: 0, rejected: 0, limited: 0, byRating: { up: 0, down: 0 } },
  // Evaluation metrics derived from thumbs feedback: helpful rate plus a
  // per-model/per-mode breakdown, so a regression is attributable.
  eval: { received: 0, up: 0, down: 0, byModel: {}, byMode: {} },
  redaction: { total: 0, byType: {} },
  models: { usage: {}, fallbacks: 0, lastModel: null },
  cache: { hits: 0, misses: 0, stores: 0 },
  // Active pages (URL -> views + last seen) and unique session ids, for the
  // admin dashboard. Both are bounded: pages to the most recent 50, sessions
  // to a Set that only grows with distinct ids seen this process.
  pages: new Map(),
  sessions: new Set(),
  trace: [],
  buckets: [],
};

/** Tally one request into the current one-minute bucket (bounded ring). */
function recordBucket(status) {
  const minute = Math.floor(Date.now() / BUCKET_MS);
  let last = metrics.buckets[metrics.buckets.length - 1];
  if (!last || last.minute !== minute) {
    last = { minute, count: 0, errors: 0 };
    metrics.buckets.push(last);
    if (metrics.buckets.length > BUCKET_COUNT) metrics.buckets.shift();
  }
  last.count += 1;
  if (status >= 500) last.errors += 1;
}

/** Record a page view for the admin dashboard (bounded to the newest 50). */
function recordPage(url) {
  const value = String(url || '').trim().slice(0, 500);
  if (!value) return;
  const entry = metrics.pages.get(value) || { count: 0, lastSeen: 0 };
  entry.count += 1;
  entry.lastSeen = Date.now();
  metrics.pages.set(value, entry);
  if (metrics.pages.size > 50) {
    const oldest = [...metrics.pages.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
    for (let i = 0; i < metrics.pages.size - 50; i += 1) metrics.pages.delete(oldest[i][0]);
  }
}

/** Append one request to the in-memory trace ring. */
function recordTrace(entry) {
  metrics.trace.unshift(entry);
  if (metrics.trace.length > TRACE_MAX) metrics.trace.length = TRACE_MAX;
}

/** Coarse route key so metrics do not grow with arbitrary 404 paths. */
function routeKey(method, pathname) {
  if (pathname === '/api/chat' && method === 'POST') return 'POST /api/chat';
  if (pathname === '/api/suggest' && method === 'POST') return 'POST /api/suggest';
  if (pathname === '/api/feedback' && method === 'POST') return 'POST /api/feedback';
  if (pathname === '/api/analytics/widgets' && method === 'POST') return 'POST /api/analytics/widgets';
  if (pathname.startsWith('/api/analytics/widgets/') && pathname.endsWith('/summary') && method === 'GET') return 'GET /api/analytics/widgets/:id/summary';
  if (pathname === '/widget.js' && method === 'GET') return 'GET /widget.js';
  if (/^\/widget\/[^/]+\/embed$/.test(pathname) && method === 'GET') return 'GET /widget/:id/embed';
  if (pathname === '/health' && method === 'GET') return 'GET /health';
  if (pathname === '/metrics' && method === 'GET') return 'GET /metrics';
  if (pathname === '/admin/analytics' && method === 'GET') return 'GET /admin/analytics';
  if (pathname === '/admin/trace' && method === 'GET') return 'GET /admin/trace';
  if (pathname === '/admin/settings' && method === 'GET') return 'GET /admin/settings';
  if (pathname === '/dashboard/overview' && method === 'GET') return 'GET /dashboard/overview';
  if (pathname === '/dashboard' && method === 'GET') return 'GET /dashboard';
  if (pathname === '/dashboard/analytics' && method === 'GET') return 'GET /dashboard';
  if (pathname === '/dashboard/api/session' && (method === 'POST' || method === 'DELETE')) return 'POST/DELETE /dashboard/api/session';
  if (pathname === '/dashboard/api/me' && method === 'GET') return 'GET /dashboard/api/me';
  if (pathname === '/dashboard/api/widgets' && method === 'GET') return 'GET /dashboard/api/widgets';
  if (pathname.startsWith('/dashboard/api/widgets/') && pathname.endsWith('/summary') && method === 'GET') return 'GET /dashboard/api/widgets/:id/summary';
  if (pathname.endsWith('/embed-key/rotate') && method === 'POST') return 'POST /dashboard/api/widgets/:id/embed-key/rotate';
  if (['/dashboard/templates', '/dashboard/library', '/dashboard/settings', '/dashboard/layouts'].indexOf(pathname) !== -1 && method === 'GET') return 'GET ' + pathname;
  if (pathname === '/dashboard/studio' && method === 'GET') return 'GET /dashboard/studio';
  if (pathname === '/dashboard/studio/preview' && method === 'GET') return 'GET /dashboard/studio/preview';
  if (pathname === '/dashboard/api/templates' && method === 'GET') return 'GET /dashboard/api/templates';
  if (pathname.startsWith('/dashboard/api/templates/') && pathname.endsWith('/claim') && method === 'POST') return 'POST /dashboard/api/templates/:id/claim';
  if (pathname.startsWith('/dashboard/api/templates/') && pathname.endsWith('/apply') && method === 'POST') return 'POST /dashboard/api/templates/:id/apply';
  if (/^\/dashboard\/api\/widgets\/[^/]+\/settings$/.test(pathname) && (method === 'GET' || method === 'POST')) return method + ' /dashboard/api/widgets/:id/settings';
  if (/^\/dashboard\/api\/widgets\/[^/]+\/flagged-feedback$/.test(pathname) && method === 'GET') return 'GET /dashboard/api/widgets/:id/flagged-feedback';
  if (/^\/api\/feedback\/[^/]+\/review$/.test(pathname) && method === 'POST') return 'POST /api/feedback/:id/review';
  if (['/dashboard/layouts', '/dashboard/customize/text', '/dashboard/customize/position', '/dashboard/customize/theme', '/dashboard/customize/colors'].indexOf(pathname) !== -1 && method === 'GET') return 'GET ' + pathname;
  if (pathname === '/marketing' && method === 'GET') return 'GET /marketing';
  if (pathname === '/pricing' && method === 'GET') return 'GET /pricing';
  if ((pathname === '/login' || pathname === '/signup') && method === 'GET') return 'GET ' + pathname;
  if (pathname === '/auth/signup' && method === 'POST') return 'POST /auth/signup';
  if (pathname === '/auth/login' && method === 'POST') return 'POST /auth/login';
  if (pathname === '/auth/logout' && method === 'POST') return 'POST /auth/logout';
  if (pathname === '/api/me' && method === 'GET') return 'GET /api/me';
  if (pathname === '/api/checkout' && method === 'POST') return 'POST /api/checkout';
  if (pathname === '/api/subscription' && method === 'GET') return 'GET /api/subscription';
  if (pathname === '/api/subscription/cancel' && method === 'POST') return 'POST /api/subscription/cancel';
  if (pathname === '/api/subscription/resume' && method === 'POST') return 'POST /api/subscription/resume';
  if (pathname === '/api/subscription/payment-method' && method === 'POST') return 'POST /api/subscription/payment-method';
  if (pathname === '/api/widgets' && method === 'POST') return 'POST /api/widgets';
  if (pathname === '/api/page-styles' && (method === 'GET' || method === 'POST')) return method + ' /api/page-styles';
  if (pathname === '/api/resolve-page-style' && method === 'GET') return 'GET /api/resolve-page-style';
  if (pathname === '/api/seen-pages' && method === 'GET') return 'GET /api/seen-pages';
  if ((pathname === '/' || pathname === '/index.html') && method === 'GET') return 'GET /';
  return 'other';
}

function recordLatency(route, ms, status) {
  const entry = metrics.latency[route] || (metrics.latency[route] = { count: 0, totalMs: 0, maxMs: 0, errors: 0 });
  entry.count += 1;
  entry.totalMs += ms;
  if (ms > entry.maxMs) entry.maxMs = ms;
  if (status >= 500) entry.errors += 1;
  const cls = status >= 500 ? '5xx' : status >= 400 ? '4xx' : status >= 300 ? '3xx' : '2xx';
  metrics.requests.byStatus[cls] = (metrics.requests.byStatus[cls] || 0) + 1;
}

/** Record which model actually served a request (primary or fallback). */
function recordModel(model, info) {
  if (!model) return;
  metrics.models.usage[model] = (metrics.models.usage[model] || 0) + 1;
  metrics.models.lastModel = model;
  if (info && info.fallback) metrics.models.fallbacks += 1;
}

/** Tally a thumbs vote into the evaluation metrics. */
function recordEval(record) {
  const e = metrics.eval;
  e.received += 1;
  if (record.rating === 'up') e.up += 1;
  else if (record.rating === 'down') e.down += 1;

  const mode = record.mode || 'unknown';
  const modeEntry = e.byMode[mode] || (e.byMode[mode] = { up: 0, down: 0 });
  modeEntry[record.rating] += 1;

  const model = record.model || mode;
  const modelEntry = e.byModel[model] || (e.byModel[model] = { up: 0, down: 0 });
  modelEntry[record.rating] += 1;
}

function recordRedaction(redacted) {
  if (!redacted || !redacted.redactions) return;
  metrics.redaction.total += redacted.redactions;
  const counts = redacted.counts || {};
  for (const type of Object.keys(counts)) {
    metrics.redaction.byType[type] = (metrics.redaction.byType[type] || 0) + counts[type];
  }
}

/** Keep a small, comment-free ring for the metrics dashboard. */
function pushRecentFeedback(record) {
  recentFeedback.unshift({
    id: record.id,
    rating: record.rating,
    sessionId: record.sessionId || null,
    messageId: record.messageId || null,
    mode: record.mode || null,
    model: record.model || null,
    receivedAt: record.receivedAt,
  });
  if (recentFeedback.length > 10) recentFeedback.pop();
}

/** Helpful rate plus per-model/per-mode tallies for the metrics dashboard. */
function evalSnapshot() {
  const e = metrics.eval;
  const rated = e.up + e.down;
  return {
    received: e.received,
    up: e.up,
    down: e.down,
    helpfulRate: rated ? Number((e.up / rated).toFixed(3)) : null,
    byModel: e.byModel,
    byMode: e.byMode,
  };
}

function metricsSnapshot() {
  const latency = {};
  for (const route of Object.keys(metrics.latency)) {
    const l = metrics.latency[route];
    latency[route] = {
      count: l.count,
      avgMs: l.count ? Number((l.totalMs / l.count).toFixed(1)) : 0,
      maxMs: Number(l.maxMs.toFixed(1)),
      errors: l.errors,
    };
  }
  return {
    ok: true,
    startedAt: new Date(metricsStart).toISOString(),
    uptimeSec: Math.round((Date.now() - metricsStart) / 1000),
    requests: metrics.requests,
    latency,
    chat: metrics.chat,
    feedback: { ...metrics.feedback, recent: recentFeedback.slice() },
    eval: evalSnapshot(),
    redaction: metrics.redaction,
    models: metrics.models,
    sessions: { count: metrics.sessions.size },
    pages: [...metrics.pages.entries()]
      .map(([url, value]) => ({ url, count: value.count, lastSeen: new Date(value.lastSeen).toISOString() }))
      .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : -1))
      .slice(0, 25),
    cache: { ...metrics.cache, size: cache.size, enabled: CACHE_ENABLED, ttlMs: CACHE_TTL_MS },
    rateLimit: { requests: RATE_LIMIT, windowMs: RATE_WINDOW_MS },
    feedbackRateLimit: { requests: FEEDBACK_RATE_LIMIT, windowMs: FEEDBACK_WINDOW_MS },
    origins: { ...metrics.origins, allowedOrigins: describeAllowedOrigins(ALLOWED_ORIGINS) },
    analytics: {
      mode: ANALYTICS_MODE,
      enabled: ANALYTICS_ENABLED,
      retentionDays: ANALYTICS_RETENTION_DAYS,
      widgets: analyticsWidgets.length,
    },
    traceMax: TRACE_MAX,
  };
}

function handleMetrics(res) {
  sendJson(res, 200, metricsSnapshot());
}

/* ------------------------------------------------------------------ */
/* Response cache (zero-dependency file cache)                         */
/*                                                                     */
/* Key = SHA-256(page URL + question + main content). A content change  */
/* therefore produces a different key and misses; stale entries expire  */
/* by TTL and are pruned to a maximum count. Only successful AI replies  */
/* are cached. The file is written atomically (tmp + rename) and writes  */
/* are serialised so concurrent requests cannot corrupt it.             */
/* ------------------------------------------------------------------ */

let cache = new Map();
let cacheWriteChain = Promise.resolve();

function hashContext(pageUrl, question, mainContent) {
  return createHash('sha256')
    .update(String(pageUrl || ''), 'utf8')
    .update('\n', 'utf8')
    .update(String(question || ''), 'utf8')
    .update('\n', 'utf8')
    .update(String(mainContent || ''), 'utf8')
    .digest('hex');
}

function pruneCache() {
  const now = Date.now();
  for (const [key, value] of cache) {
    if (!value || !value.createdAt || now - value.createdAt > CACHE_TTL_MS) cache.delete(key);
  }
  if (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = [...cache.entries()].sort(
      (a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0)
    );
    const drop = cache.size - CACHE_MAX_ENTRIES;
    for (let i = 0; i < drop; i += 1) cache.delete(oldest[i][0]);
  }
}

function loadCache() {
  if (!CACHE_ENABLED) return;
  try {
    const raw = fs.readFileSync(CACHE_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (data && data.entries && typeof data.entries === 'object') {
      for (const [key, value] of Object.entries(data.entries)) {
        if (value && typeof value.reply === 'string' && value.createdAt) cache.set(key, value);
      }
    }
  } catch {
    // First run or a corrupt file: start empty.
  }
  pruneCache();
  metrics.cache.size = cache.size;
}

function saveCache() {
  if (!CACHE_ENABLED) return cacheWriteChain;
  const entries = {};
  for (const [key, value] of cache) entries[key] = value;
  const payload = JSON.stringify({ version: 1, entries });
  cacheWriteChain = cacheWriteChain
    .then(() => fs.promises.mkdir(path.dirname(CACHE_FILE), { recursive: true }))
    .then(() => fs.promises.writeFile(CACHE_FILE + '.tmp', payload, 'utf8'))
    .then(() => fs.promises.rename(CACHE_FILE + '.tmp', CACHE_FILE))
    .catch((err) => console.error(`[cache] write failed: ${err.message}`));
  return cacheWriteChain;
}

function cacheGet(key) {
  if (!CACHE_ENABLED) return null;
  const value = cache.get(key);
  if (!value) {
    metrics.cache.misses += 1;
    return null;
  }
  if (Date.now() - value.createdAt > CACHE_TTL_MS) {
    cache.delete(key);
    metrics.cache.misses += 1;
    return null;
  }
  metrics.cache.hits += 1;
  return value;
}

function cachePut(key, reply, mode, model) {
  if (!CACHE_ENABLED || mode !== 'ai' || !reply) return;
  cache.set(key, { reply, mode, model: model || null, createdAt: Date.now() });
  metrics.cache.stores += 1;
  metrics.cache.size = cache.size;
  pruneCache();
  metrics.cache.size = cache.size;
  saveCache();
  log('info', 'cache.store', { chars: reply.length, model: model || null, size: cache.size });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/* ------------------------------------------------------------------ */
/* Public React pages (public/app)                                      */
/*                                                                     */
/* The public presentation pages are a React build served from          */
/* public/app. The build is committed, so runtime needs no npm install  */
/* or bundler and stays offline-friendly. If the build is absent, the   */
/* routes fall back to the server-rendered HTML below, so the app still */
/* works from a clean checkout with only Node.                           */
/* ------------------------------------------------------------------ */
const PUBLIC_APP_DIR = path.join(PUBLIC_DIR, 'app');
const PUBLIC_APP_INDEX = path.join(PUBLIC_APP_DIR, 'index.html');

function renderPublicApp() {
  let html;
  try {
    html = fs.readFileSync(PUBLIC_APP_INDEX, 'utf8');
  } catch {
    return null;
  }
  // Inject the configured URLs; the bundled page cannot read server env.
  return html
    .replace(/__DEMO_URL__/g, `http://${DEMO_HOST}:${DEMO_PORT}/product.html`)
    .replace(/__API_BASE__/g, `http://${HOST}:${PORT}`);
}

/** Serve the React public app for a page route. Returns false if not built. */
function servePublicApp(req, res) {
  if (req.method !== 'GET') return false;
  const html = renderPublicApp();
  if (!html) return false;
  sendText(res, 200, html, 'text/html; charset=utf-8');
  return true;
}

/** Serve a static asset under /app/ from public/app, with traversal guard. */
function servePublicAppAsset(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { sendText(res, 405, 'Method not allowed'); return; }
  const rel = decodeURIComponent(pathname.slice('/app/'.length));
  const requested = path.resolve(PUBLIC_APP_DIR, `.${path.sep}${rel}`);
  const within = requested === PUBLIC_APP_DIR || requested.startsWith(PUBLIC_APP_DIR + path.sep);
  if (!within || !fs.existsSync(requested) || !fs.statSync(requested).isFile()) {
    sendText(res, 404, `Not found: ${pathname}`);
    return;
  }
  const type = MIME[path.extname(requested).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': fs.statSync(requested).size, 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(requested).pipe(res);
}

/**
 * CORS headers.
 *
 * The allowlist is reflected rather than `*`, because a wildcard would let any
 * page read the response. `origin` of null means the request was rejected, so
 * no CORS header is emitted and the browser blocks the page from reading it.
 * With no Origin header (curl, tests) `*` is harmless, since CORS does not
 * apply to non-browser clients.
 */
function applyCors(res, origin = '*') {
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Vary', 'Origin');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  applyCors(res, res.corsOrigin === undefined ? '*' : res.corsOrigin);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  };
  if (res.requestId) headers['X-Request-Id'] = res.requestId;
  res.writeHead(status, headers);
  res.end(body);
}

/** 302 to a canonical location (used to fold duplicate dashboard pages). */
function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function sendText(res, status, body, type = 'text/plain; charset=utf-8') {
  applyCors(res);
  const headers = {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
  };
  if (res.requestId) headers['X-Request-Id'] = res.requestId;
  res.writeHead(status, headers);
  res.end(body);
}

/** Best-effort client IP, respecting the usual proxy header. */
function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length) return forwarded.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

/** Read a request body with a hard byte cap. */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        fail(Object.assign(new Error('payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', fail);
  });
}

/**
 * Validate the incoming payload. Clients can send anything, so every field is
 * type-checked here rather than trusted.
 */
function validateChatPayload(body, { requireMessage = true } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'request body must be a JSON object' };
  }

  const { message, pageContext, history, sessionId } = body;

  // /api/suggest carries only page context, so it opts out of the message
  // requirement rather than sending a dummy one.
  if (requireMessage) {
    if (typeof message !== 'string' || !message.trim()) {
      return { error: '"message" is required and must be a non-empty string' };
    }
    if (message.length > MAX_MESSAGE_CHARS) {
      return { error: `"message" exceeds ${MAX_MESSAGE_CHARS} characters` };
    }
  }

  let cleanHistory = [];
  if (history !== undefined) {
    if (!Array.isArray(history)) return { error: '"history" must be an array' };
    const kept = [];
    for (const entry of history) {
      if (!entry || typeof entry !== 'object') continue;
      const { role, content } = entry;
      if (role !== 'user' && role !== 'assistant') continue;
      if (typeof content !== 'string' || !content.trim()) continue;
      kept.push({ role, content: content.slice(0, MAX_HISTORY_CHARS) });
    }
    cleanHistory = kept.slice(-MAX_HISTORY);
  }

  let cleanContext = {};
  if (pageContext !== undefined) {
    if (!pageContext || typeof pageContext !== 'object' || Array.isArray(pageContext)) {
      return { error: '"pageContext" must be an object' };
    }
    const pickString = (value) => (typeof value === 'string' ? value : '');
    const images = Array.isArray(pageContext.images)
      ? pageContext.images
          .slice(0, 12)
          .map((img) => ({
            url: pickString(img && img.url).slice(0, 500),
            alt: pickString(img && img.alt).slice(0, 200),
            caption: pickString(img && img.caption).slice(0, 200),
          }))
          .filter((img) => /^https?:\/\//i.test(img.url))
      : [];

    cleanContext = {
      url: pickString(pageContext.url).slice(0, 500),
      title: pickString(pageContext.title).slice(0, 300),
      metaDescription: pickString(pageContext.metaDescription).slice(0, 500),
      structuredData: pickString(pageContext.structuredData).slice(0, 1_000),
      mainContent: pickString(pageContext.mainContent).slice(0, 10_000),
      selectedText: pickString(pageContext.selectedText).slice(0, 2_000),
      images,
    };
  }

  const cleanSessionId = typeof sessionId === 'string' ? sessionId.slice(0, 100) : '';

  return {
    value: {
      message: typeof message === 'string' ? message.trim() : '',
      pageContext: cleanContext,
      history: cleanHistory,
      sessionId: cleanSessionId,
    },
  };
}

/** Shared 429 response for the per-IP limiters. */
function rejectRateLimited(res, ip, retryAfter, label) {
  res.setHeader('Retry-After', String(retryAfter));
  sendJson(res, 429, { error: `rate limit exceeded, retry in ${retryAfter}s` });
  if (label === '/api/feedback') metrics.feedback.limited += 1;
  log('warn', 'ratelimit.blocked', { route: label, ip, retryAfter });
}

/**
 * True when the client asked for an event stream.
 *
 * Content negotiation rather than an unconditional switch: the bundled widget
 * sends `Accept: text/event-stream`, while a plain JSON client (curl, the
 * smoke test, an older embed) keeps the original response shape. That is the
 * "safe fallback when streaming is unavailable" at the transport level.
 */
function wantsSse(req) {
  const accept = req.headers.accept;
  return typeof accept === 'string' && accept.toLowerCase().includes('text/event-stream');
}

/** Write one SSE frame. JSON.stringify keeps the payload on a single line. */
function writeSse(res, event, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function beginSse(res) {
  applyCors(res, res.corsOrigin === undefined ? '*' : res.corsOrigin);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Stops nginx-style proxies from buffering the stream into one blob.
    'X-Accel-Buffering': 'no',
  });
  // Nagle's algorithm would hold small chunks back; the widget needs each
  // delta as it arrives.
  if (res.socket && typeof res.socket.setNoDelay === 'function') res.socket.setNoDelay(true);
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  else res.write('');
}

/**
 * Stream a chat answer as SSE: meta, zero or more chunk, then done; error
 * replaces the tail when something goes wrong.
 *
 * A client that hangs up aborts the upstream Gemini request instead of leaving
 * it running to completion and spending quota on a reply nobody will read.
 */
async function handleChatSse(req, res, { message, safeContext, history, sessionId, systemPrompt, started, images, cacheKey }) {
  const controller = new AbortController();
  let finished = false;
  let clientGone = false;

  const onClose = () => {
    if (finished) return;
    clientGone = true;
    controller.abort();
  };
  res.on('close', onClose);

  beginSse(res);

  const mode = hasKey() ? 'ai' : 'fallback';
  if (mode === 'fallback') res.__analyticsFallback = true;
  writeSse(res, 'meta', {
    type: 'meta',
    sessionId: sessionId || null,
    mode,
    model: mode === 'ai' ? MODEL : null,
  });

  // No key configured: answer from the page text so the demo still works.
  if (mode === 'fallback') {
    const reply = FALLBACK_PREFIX + fallbackAnswer(message, safeContext);
    writeSse(res, 'chunk', { text: reply });
    writeSse(res, 'done', { mode: 'fallback' });
    metrics.chat.completed += 1;
    metrics.chat.fallbacks += 1;
    metrics.chat.chunks += 1;
    metrics.chat.chars += reply.length;
    log('info', 'chat.complete', {
      sessionId: sessionId || null, mode: 'fallback',
      latencyMs: Date.now() - started, chunks: 1, chars: reply.length,
    });
    finished = true;
    if (!res.writableEnded && !res.destroyed) res.end();
    return;
  }

  let streamed = false;
  let chunkCount = 0;
  let usedModel = null;
  const noteModel = (model, info) => {
    usedModel = model;
    recordModel(model, info);
  };

  try {
    const reply = await streamGemini({
      systemPrompt,
      history,
      userMessage: message,
      signal: controller.signal,
      images,
      onModel: noteModel,
      onText: (delta) => {
        streamed = true;
        chunkCount += 1;
        writeSse(res, 'chunk', { text: delta });
      },
    });
    metrics.chat.chunks += chunkCount;
    metrics.chat.chars += reply.length;
    metrics.chat.completed += 1;
    cachePut(cacheKey, reply, 'ai', usedModel);

    if (!clientGone) {
      writeSse(res, 'done', { mode: 'ai' });
      log('info', 'chat.complete', {
        sessionId: sessionId || null,
        mode: 'ai',
        model: usedModel,
        fallback: usedModel ? usedModel !== MODEL : false,
        latencyMs: Date.now() - started,
        chunks: chunkCount,
        chars: reply.length,
      });
    }
  } catch (err) {
    if (err.code === 'CLIENT_DISCONNECT' || clientGone) {
      // Nothing to report: the reader left.
      metrics.chat.disconnected += 1;
      log('info', 'chat.disconnect', { sessionId: sessionId || null, latencyMs: Date.now() - started });
    } else if (!streamed) {
      // Streaming failed before any text reached the client. Fall back to the
      // non-streaming path, which carries its own model fallback chain.
      log('warn', 'chat.stream_unavailable', {
        sessionId: sessionId || null,
        error: err.message,
        latencyMs: Date.now() - started,
      });
      try {
        const reply = await askGemini({ systemPrompt, history, userMessage: message, onModel: noteModel, images });
        writeSse(res, 'chunk', { text: reply });
        writeSse(res, 'done', { mode: 'ai', fallback: true });
        metrics.chat.completed += 1;
        metrics.chat.fallbacks += 1;
        metrics.chat.chars += reply.length;
        metrics.chat.chunks += 1;
        cachePut(cacheKey, reply, 'ai', usedModel);
        log('info', 'chat.complete', {
          sessionId: sessionId || null,
          mode: 'ai',
          model: usedModel,
          transportFallback: true,
          fallback: usedModel ? usedModel !== MODEL : false,
          latencyMs: Date.now() - started,
          chunks: 1,
          chars: reply.length,
        });
      } catch (fallbackErr) {
        metrics.chat.failed += 1;
        const rateLimited = fallbackErr.status === 429 || /rate limited/i.test(fallbackErr.message);
        log('error', 'chat.error', {
          sessionId: sessionId || null,
          status: rateLimited ? 429 : 502,
          error: fallbackErr.message,
          latencyMs: Date.now() - started,
        });
        writeSse(res, 'error', {
          error: rateLimited
            ? 'The AI service is rate limited right now. Please wait a moment and try again.'
            : 'the AI service could not be reached. Check the server log and the API key.',
          status: rateLimited ? 429 : 502,
        });
        res.__analyticsError = rateLimited ? 429 : 502;
        writeSse(res, 'done', { mode: 'error' });
      }
    } else {
      metrics.chat.failed += 1;
      log('error', 'chat.error', {
        sessionId: sessionId || null,
        status: 502,
        error: err.message,
        latencyMs: Date.now() - started,
      });
      writeSse(res, 'error', {
        error: 'The response was interrupted before it finished. Please try again.',
        status: 502,
      });
      res.__analyticsError = 502;
      writeSse(res, 'done', { mode: 'error' });
    }
  } finally {
    finished = true;
    if (!res.writableEnded && !res.destroyed) res.end();
  }
}

/** Original single-JSON response, for clients that did not ask for SSE. */
async function handleChatJson(req, res, { message, safeContext, history, sessionId, systemPrompt, started, images, cacheKey }) {
  // No key configured: answer from the page text so the demo still works.
  if (!hasKey()) {
    const reply = FALLBACK_PREFIX + fallbackAnswer(message, safeContext);
    res.__analyticsFallback = true;
    metrics.chat.completed += 1;
    metrics.chat.fallbacks += 1;
    metrics.chat.chars += reply.length;
    log('info', 'chat.complete', {
      sessionId: sessionId || null, mode: 'fallback',
      latencyMs: Date.now() - started, chars: reply.length,
    });
    sendJson(res, 200, { reply, mode: 'fallback' });
    return;
  }

  var usedModel = null;
  try {
    const reply = await askGemini({
      systemPrompt,
      history,
      userMessage: message,
      images,
      onModel: (model, info) => { usedModel = model; recordModel(model, info); },
    });
    metrics.chat.completed += 1;
    metrics.chat.chars += reply.length;
    cachePut(cacheKey, reply, 'ai', usedModel);
    log('info', 'chat.complete', {
      sessionId: sessionId || null,
      mode: 'ai',
      model: usedModel,
      fallback: usedModel ? usedModel !== MODEL : false,
      latencyMs: Date.now() - started,
      chars: reply.length,
    });
    sendJson(res, 200, { reply, mode: 'ai', model: usedModel });
  } catch (err) {
    metrics.chat.failed += 1;
    const rateLimited = err.status === 429 || /rate limited/i.test(err.message);
    res.__analyticsError = rateLimited ? 429 : 502;
    log('error', 'chat.error', {
      sessionId: sessionId || null,
      status: rateLimited ? 429 : 502,
      error: err.message,
      latencyMs: Date.now() - started,
    });
    sendJson(res, rateLimited ? 429 : 502, {
      error: rateLimited
        ? 'The AI service is rate limited right now. Please wait a moment and try again.'
        : 'the AI service could not be reached. Check the server log and the API key.',
    });
  }
}

async function handleChat(req, res) {
  const ip = clientIp(req);
  const { allowed, remaining, retryAfter } = limiter.check(ip);

  if (!allowed) {
    rejectRateLimited(res, ip, retryAfter, '/api/chat');
    return;
  }

  res.setHeader('X-RateLimit-Remaining', String(remaining));

  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    if (!raw.trim()) {
      sendJson(res, 400, { error: 'request body is empty' });
      return;
    }
    parsed = JSON.parse(raw);
  } catch (err) {
    const status = err.status === 413 ? 413 : 400;
    sendJson(res, status, { error: err.status === 413 ? 'payload too large' : 'request body is not valid JSON' });
    return;
  }

  const { error, value } = validateChatPayload(parsed);
  if (error) {
    sendJson(res, 400, { error });
    return;
  }

  const { message, pageContext, history, sessionId } = value;
  const started = Date.now();
  const requestId = res.requestId || null;

  // Attribution: in demo/live mode a widget id + embed key identifies the
  // embed; the key itself is never stored or logged. Rejected credentials
  // never reach the model or the event log.
  const attribution = resolveAttribution(parsed, req, { requireWidget: true });
  if (attribution.ok === false) {
    sendJson(res, attribution.status, { error: attribution.error || attribution.reason, blocked: !!attribution.blocked, reason: attribution.reason });
    return;
  }
  const analyticsAttribution = {
    widgetId: attribution.widget ? attribution.widget.id : null,
    sessionHash: sessionHashFor(sessionId),
    pageHash: pageHashFor(pageContext.url),
  };
  trackEvent(res, { eventType: 'chat', attribution: analyticsAttribution, started, route: '/api/chat' });

  metrics.chat.requests += 1;
  if (sessionId) metrics.sessions.add(sessionId);
  recordPage(pageContext.url);
  log('info', 'chat.start', {
    requestId,
    sessionId: sessionId || null,
    mode: hasKey() ? 'ai' : 'fallback',
    messageChars: message.length,
    history: history.length,
  });

  // Redact before the prompt is built: the model never needs a card number or
  // an email address to answer a question about a page.
  const redacted = redactPageContext(pageContext);
  const safeContext = redacted.pageContext;
  recordRedaction(redacted);
  if (redacted.redactions > 0) {
    log('info', 'redaction', {
      route: '/api/chat',
      sessionId: sessionId || null,
      total: redacted.redactions,
      byType: redacted.counts,
    });
  }
  // Cache lookup: the key includes the page URL, question and main content, so
  // a content change is a miss. A hit returns immediately, with no model or
  // image work.
  const cacheKey = hashContext(safeContext.url, message, safeContext.mainContent);
  if (hasKey()) {
    const hit = cacheGet(cacheKey);
    if (hit) {
      log('info', 'cache.hit', {
        sessionId: sessionId || null,
        chars: hit.reply.length,
        model: hit.model || null,
      });
      if (wantsSse(req)) {
        beginSse(res);
        writeSse(res, 'meta', {
          type: 'meta',
          sessionId: sessionId || null,
          mode: 'ai',
          model: hit.model || MODEL,
          cached: true,
        });
        writeSse(res, 'chunk', { text: hit.reply });
        writeSse(res, 'done', { mode: 'ai', cached: true });
        if (!res.writableEnded && !res.destroyed) res.end();
      } else {
        sendJson(res, 200, { reply: hit.reply, mode: 'ai', model: hit.model || MODEL, cached: true });
      }
      return;
    }
  }

  // Fetch a few validated page images and attach them to the model request.
  // Failures are non-fatal: the chat continues text-only.
  let images = [];
  if (hasKey() && Array.isArray(safeContext.images) && safeContext.images.length) {
    images = await pickImages(safeContext.images, safeContext.url, {
      maxImages: MAX_IMAGES,
      maxBytes: MAX_IMAGE_BYTES,
      timeoutMs: IMAGE_TIMEOUT_MS,
    });
    if (images.length) {
      log('info', 'images.selected', {
        sessionId: sessionId || null,
        count: images.length,
        types: images.map((img) => img.mimeType),
      });
    }
  }
  // Pass a prompt *builder*, not a fixed string. If a model cannot accept
  // inline images, lib/gemini.js retries it text-only and calls this again
  // with withImages:false, so the prompt stops advertising image URLs the
  // model cannot see. The image list in the prompt and the inlineData parts
  // are therefore always in sync.
  const systemPrompt = ({ withImages }) =>
    buildSystemPrompt(safeContext, {
      includeImages: withImages && images.length > 0,
      // Ranking key: oversized pages keep the sentences that answer THIS
      // question instead of the DOM's opening paragraphs.
      query: message,
    });

  const ctx = { message, safeContext, history, sessionId, systemPrompt, started, images, cacheKey };
  if (wantsSse(req)) await handleChatSse(req, res, ctx);
  else await handleChatJson(req, res, ctx);
}

/**
 * Starter questions, generated from the current page.
 *
 * This is a separate endpoint because it is a different kind of request: no
 * conversation history, and the model replies with a JSON array rather than
 * prose. It also degrades rather than failing, since a panel with no chips is
 * perfectly usable.
 */
async function handleSuggest(req, res) {
  const ip = clientIp(req);
  const { allowed, remaining, retryAfter } = limiter.check(ip);

  if (!allowed) {
    rejectRateLimited(res, ip, retryAfter, '/api/suggest');
    return;
  }
  res.setHeader('X-RateLimit-Remaining', String(remaining));

  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' });
    return;
  }

  const { error, value } = validateChatPayload(parsed, { requireMessage: false });
  if (error) {
    sendJson(res, 400, { error });
    return;
  }

  const attribution = resolveAttribution(parsed, req, { requireWidget: true });
  if (attribution.ok === false) {
    sendJson(res, attribution.status, { error: attribution.error || attribution.reason, blocked: !!attribution.blocked, reason: attribution.reason });
    return;
  }
  const started = Date.now();
  const analyticsAttribution = {
    widgetId: attribution.widget ? attribution.widget.id : null,
    sessionHash: null,
    pageHash: null,
  };
  trackEvent(res, { eventType: 'suggest', attribution: analyticsAttribution, started, route: '/api/suggest' });

  const { pageContext: rawContext } = value;
  const redacted = redactPageContext(rawContext);
  const pageContext = redacted.pageContext;
  analyticsAttribution.pageHash = pageHashFor(rawContext.url);
  // Earlier user questions, so generated chips never repeat what was asked.
  const asked = (value.history || [])
    .filter((m) => m && m.role === 'user' && typeof m.content === 'string')
    .map((m) => m.content)
    .slice(-6);
  // Structure-derived questions: heading outline, prices, JSON-LD, FAQ text.
  // Used before the static defaults and to backfill deduped-out AI chips.
  const heuristic = dedupeSuggestions(buildHeuristicSuggestions(pageContext), asked);
  recordRedaction(redacted);
  if (redacted.redactions > 0) {
    log('info', 'redaction', {
      route: '/api/suggest',
      total: redacted.redactions,
      byType: redacted.counts,
    });
  }

  // Nothing readable on the page: generic prompts beat a hallucinated guess.
  if (!pageContext.mainContent || pageContext.mainContent.length < 200) {
    res.__analyticsFallback = true;
    sendJson(res, 200, { suggestions: heuristic.length ? heuristic : DEFAULT_SUGGESTIONS, mode: 'default' });
    return;
  }

  if (!hasKey()) {
    res.__analyticsFallback = true;
    sendJson(res, 200, { suggestions: heuristic.length ? heuristic : DEFAULT_SUGGESTIONS, mode: 'default' });
    return;
  }

  var usedModel = null;
  try {
    const systemPrompt = buildSuggestPrompt(pageContext, { asked });
    const raw = await askGemini({
      systemPrompt,
      history: [],
      userMessage: 'Write 4 starter questions for this page. JSON array only.',
      onModel: (model, info) => { usedModel = model; recordModel(model, info); },
    });

    // Dedupe the model's chips against what the visitor already asked, then
    // internally. Heuristic chips backfill any slots the dedupe emptied, so
    // a returning visitor still gets a full row instead of one lonely chip.
    const suggestions = dedupeSuggestions(parseSuggestions(raw), asked);
    if (!suggestions.length) {
      // Unparseable output is common enough to be expected, not exceptional.
      log('info', 'suggest.complete', {
        mode: 'default', reason: heuristic.length ? 'deduped-to-empty' : 'unparseable', model: usedModel,
        latencyMs: Date.now() - started,
      });
      res.__analyticsFallback = true;
      sendJson(res, 200, { suggestions: heuristic.length ? heuristic : DEFAULT_SUGGESTIONS, mode: 'default' });
      return;
    }
    const filled = suggestions.concat(heuristic.filter((h) => !suggestions.some((s) => s === h))).slice(0, 4);

    log('info', 'suggest.complete', {
      mode: 'ai',
      model: usedModel,
      fallback: usedModel ? usedModel !== MODEL : false,
      count: filled.length,
      latencyMs: Date.now() - started,
    });
    sendJson(res, 200, { suggestions: filled, mode: 'ai' });
  } catch (err) {
    res.__analyticsFallback = true;
    log('warn', 'suggest.fallback', {
      error: err.message,
      status: err.status || null,
      latencyMs: Date.now() - started,
    });
    sendJson(res, 200, { suggestions: heuristic.length ? heuristic : DEFAULT_SUGGESTIONS, mode: 'default' });
  }
}

/**
 * Feedback on an answer.
 *
 * A separate limiter because one annoyed visitor should not be able to exhaust
 * the chat quota with thumbs-down clicks, and because feedback is cheap enough
 * to allow more of it than chats. The Origin gate runs in the dispatcher for
 * every /api route, so a disallowed page never reaches this handler.
 */
async function handleFeedback(req, res) {
  const ip = clientIp(req);
  const { allowed, remaining, retryAfter } = feedbackLimiter.check(ip);

  if (!allowed) {
    rejectRateLimited(res, ip, retryAfter, '/api/feedback');
    return;
  }
  res.setHeader('X-RateLimit-Remaining', String(remaining));

  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    if (!raw.trim()) {
      sendJson(res, 400, { error: 'request body is empty' });
      return;
    }
    parsed = JSON.parse(raw);
  } catch (err) {
    sendJson(res, err.status === 413 ? 413 : 400, {
      error: err.status === 413 ? 'payload too large' : 'request body is not valid JSON',
    });
    return;
  }

  const { error, value } = validateFeedbackPayload(parsed);
  if (error) {
    metrics.feedback.rejected += 1;
    log('warn', 'feedback.rejected', { error, ip });
    sendJson(res, 400, { error });
    return;
  }

  const started = Date.now();
  const attribution = resolveAttribution(parsed, req, { requireWidget: true });
  if (attribution.ok === false) {
    sendJson(res, attribution.status, { error: attribution.error || attribution.reason, blocked: !!attribution.blocked, reason: attribution.reason });
    return;
  }
  trackEvent(res, {
    eventType: 'feedback',
    attribution: {
      widgetId: attribution.widget ? attribution.widget.id : null,
      sessionHash: null,
      pageHash: pageHashFor(value.pageUrl),
    },
    started,
    route: '/api/feedback',
    feedbackRating: value.rating,
  });

  metrics.feedback.received += 1;
  metrics.feedback.byRating[value.rating] = (metrics.feedback.byRating[value.rating] || 0) + 1;
  recordEval(value);
  if (value.pageUrl) recordPage(value.pageUrl);

  const record = {
    id: randomUUID(),
    receivedAt: new Date().toISOString(),
    // Linkage for the customer drill-down (additive; older rows lack it and are
    // matched by session hash instead).
    widgetId: attribution.widget ? attribution.widget.id : null,
    ...value,
  };

  let stored = false;
  try {
    await storeFeedback(record, { file: FEEDBACK_LOG });
    stored = true;
    metrics.feedback.stored += 1;
    pushRecentFeedback(record);
  } catch (err) {
    // The visitor took the trouble to rate an answer; a disk problem should
    // not turn that into an error dialog. Log loudly and still accept it.
    log('error', 'feedback.store_failed', { id: record.id, file: FEEDBACK_LOG, error: err.message });
  }

  log('info', 'feedback.received', {
    id: record.id,
    requestId: res.requestId || null,
    rating: record.rating,
    sessionId: record.sessionId || null,
    messageId: record.messageId || null,
    mode: record.mode || null,
    model: record.model || null,
    hasComment: Boolean(record.comment),
    stored,
  });

  sendJson(res, 202, { ok: true, id: record.id });
}

/* ------------------------------------------------------------------ */
/* Per-widget analytics: attribution, event recording, summaries       */
/*                                                                     */
/* The widget identifies itself with an id + embed key (body fields or  */
/* X-Widget-Id / X-Embed-Key headers). Only the key hash is ever        */
/* compared or stored; events carry no message text, no client IP and   */
/* no secrets. In "off" mode every function here is a no-op, which is   */
/* why the default deployment behaves exactly as before.                */
/* ------------------------------------------------------------------ */

let analyticsWidgets = [];

function loadAnalyticsWidgets() {
  if (!ANALYTICS_ENABLED) return;
  // Last-row-wins: embed-key rotation appends a new row, and the latest is
  // the effective widget. Keeps attribution and dashboards consistent.
  analyticsWidgets = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile));
  // Retention is enforced at startup and by a slow timer; a prune failure is
  // logged but never takes the API down.
  analytics.pruneEvents(ANALYTICS_PATHS.eventsFile, ANALYTICS_RETENTION_DAYS).catch(() => {});
}

function readAttribution(body, req) {
  const fromBody = body && typeof body === 'object' ? body : {};
  const widgetId = fromBody.widgetId || req.headers['x-widget-id'] || '';
  const embedKey = fromBody.embedKey || req.headers['x-embed-key'] || '';
  return {
    widgetId: typeof widgetId === 'string' ? widgetId.trim().slice(0, 100) : '',
    embedKey: typeof embedKey === 'string' ? embedKey.trim() : '',
  };
}

/**
 * Resolve the widget a request belongs to.
 * @returns {{ok: boolean, status: number, error?: string, widget?: object}}
 */
function resolveAttribution(body, req, { requireWidget } = {}) {
  if (!ANALYTICS_ENABLED) return { ok: true, unattributed: true };
  const { widgetId, embedKey } = readAttribution(body, req);
  if (!widgetId) {
    if (ANALYTICS_MODE === 'live' && requireWidget) {
      return { ok: false, status: 401, error: 'widgetId is required in live mode' };
    }
    return { ok: true, unattributed: true };
  }
  const result = analytics.verifyWidget(analyticsWidgets, {
    widgetId,
    embedKey,
    origin: req.headers.origin,
  });
  if (!result.ok) return result;
  // Live customer embeds (widgets owned by a signed-in customer) require an
  // active/trialing entitlement. Admin/platform-created widgets (no
  // ownerUserId) remain ungated so existing behavior/tests pass.
  if (ANALYTICS_MODE === 'live' && result.widget.ownerUserId) {
    const ent = accounts.getEntitlement(accounts.latestSubscription(result.widget.ownerUserId));
    if (!ent.entitled) {
      return { ok: false, status: 402, error: 'active subscription required', blocked: true, reason: ent.reason };
    }
  }
  return { ok: true, widget: result.widget, unattributed: false };
}

function sessionHashFor(sessionId) {
  if (!sessionId) return null;
  return analytics.hmacHex(sessionId, ANALYTICS_HMAC_SECRET).slice(0, 32);
}

function pageHashFor(url) {
  if (!url) return null;
  return analytics.sha256Hex(url).slice(0, 32);
}

/**
 * Record one event when the response completes. SSE replies keep HTTP 200 even
 * when an error event is streamed, so handlers can set res.__analyticsError to
 * reflect the real outcome; the fallback flag marks no-key/heuristic replies.
 */
function trackEvent(res, { eventType, attribution, started, route, feedbackRating = null }) {
  if (!ANALYTICS_ENABLED || res.__analyticsTracked) return;
  res.__analyticsTracked = true;
  res.once('finish', () => {
    const status = res.__analyticsError || res.statusCode;
    analytics
      .recordEvent(
        {
          widgetId: attribution && attribution.widgetId ? attribution.widgetId : null,
          eventType,
          route,
          status,
          durationMs: Math.max(0, Date.now() - started),
          feedbackRating: eventType === 'feedback' ? feedbackRating : null,
          fallback: Boolean(res.__analyticsFallback),
          sessionHash: attribution && attribution.sessionHash,
          pageHash: attribution && attribution.pageHash,
        },
        { file: ANALYTICS_PATHS.eventsFile }
      )
      .then((result) => {
        if (result.error) log('warn', 'analytics.store_failed', { eventType, route, error: result.error });
      })
      .catch(() => {});
  });
}

/** True when the request carries a widget credential that failed validation. */
function attributionError(attribution) {
  return attribution && attribution.ok === false ? attribution : null;
}

/** Summary access: platform token or the widget's own owner token. */
function summaryAccess(widget, req, url) {
  const providedAdmin = req.headers['x-admin-token'] || (url && url.searchParams.get('token')) || '';
  const providedOwner = req.headers['x-owner-token'] || '';
  if (WIDGET_ADMIN_TOKEN && admin.safeEqual(providedAdmin, WIDGET_ADMIN_TOKEN)) {
    return { ok: true, status: 200, reason: 'admin-token' };
  }
  if (widget && widget.ownerTokenHash && providedOwner) {
    if (admin.safeEqual(analytics.sha256Hex(providedOwner), widget.ownerTokenHash)) {
      return { ok: true, status: 200, reason: 'owner-token' };
    }
  }
  if (!providedAdmin && !providedOwner) {
    return { ok: false, status: 401, reason: 'authentication required' };
  }
  return { ok: false, status: 403, reason: 'not authorized for this widget' };
}

function parseRange(url) {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to') || new Date().toISOString();
  const fromMs = from ? Date.parse(from) : Date.now() - 7 * 86_400_000;
  const toMs = Date.parse(to);
  if (Number.isNaN(toMs)) return { error: '"to" must be an ISO-8601 date' };
  if (from && Number.isNaN(fromMs)) return { error: '"from" must be an ISO-8601 date' };
  if (fromMs > toMs) return { error: '"from" must be before "to"' };
  return { from: from || new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
}

async function handleWidgetSummary(req, res, url, widgetId) {
  if (!ANALYTICS_ENABLED) {
    sendJson(res, 404, { error: 'analytics is not enabled on this server' });
    return;
  }
  if (!analytics.isValidWidgetId(widgetId)) {
    sendJson(res, 404, { error: 'unknown widget' });
    return;
  }
  const widget = analyticsWidgets.find((w) => w.id === widgetId);
  if (!widget) {
    sendJson(res, 404, { error: 'unknown widget' });
    return;
  }
  const access = summaryAccess(widget, req, url);
  if (!access.ok) {
    log('warn', 'analytics.summary_denied', { widgetId, ip: clientIp(req), reason: access.reason });
    sendJson(res, access.status, { error: 'not authorized for this widget' });
    return;
  }
  const range = parseRange(url);
  if (range.error) {
    sendJson(res, 400, { error: range.error });
    return;
  }
  const events = analytics.readJsonl(ANALYTICS_PATHS.eventsFile);
  const summary = analytics.computeSummary(events, widgetId, { from: range.from, to: range.to });
  summary.retention = {
    retentionDays: ANALYTICS_RETENTION_DAYS,
    mode: ANALYTICS_MODE,
    note: 'events are append-only JSONL; message text, client IPs and secrets are never stored',
  };
  sendJson(res, 200, summary);
}

async function handleCreateWidget(req, res, url) {
  if (!ANALYTICS_ENABLED) {
    sendJson(res, 404, { error: 'analytics is not enabled on this server' });
    return;
  }
// Registration is an admin operation: no self-service widget creation.
  // Accepts either admin token (or, when ALLOW_NONLOCAL, a local caller).
  const provided = admin.providedToken(req, url);
  const tokenOk =
    (WIDGET_ADMIN_TOKEN && admin.safeEqual(provided, WIDGET_ADMIN_TOKEN)) ||
    (ADMIN_TOKEN && admin.safeEqual(provided, ADMIN_TOKEN));
if (!tokenOk && !(ADMIN_ALLOW_NONLOCAL && admin.isLocalIp(clientIp(req)))) {
    sendJson(res, 403, { error: 'admin access required to register a widget' });
    return;
  }
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' });
    return;
  }
  const created = analytics.createWidget(parsed, { now: new Date() });
  if (created.error) {
    sendJson(res, 400, { error: created.error });
    return;
  }
  analyticsWidgets.push(created.widget);
  analytics.appendJsonl(ANALYTICS_PATHS.widgetsFile, created.widget).catch((err) => {
    log('error', 'analytics.widget_persist_failed', { widgetId: created.widget.id, error: err.message });
  });
  log('info', 'analytics.widget_created', { widgetId: created.widget.id, owner: created.widget.owner.id });
  // Keys are shown once; the embed key can only be verified, not recovered.
  sendJson(res, 201, {
    widget: sanitizeWidget(created.widget),
    embedKey: created.embedKey,
    ownerToken: created.ownerToken,
  });
}

function sanitizeWidget(widget) {
  return {
    id: widget.id,
    name: widget.name,
    allowedOrigins: widget.allowedOrigins,
    owner: widget.owner,
    status: widget.status,
    ownerUserId: widget.ownerUserId || null,
    createdAt: widget.createdAt,
    updatedAt: widget.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Customer dashboard: session auth, widget list, scoped summary,      */
/* embed-key rotation. Temporary shared-token access (no signup).      */
/*                                                                     */
/* Sessions are opaque ids kept server-side, handed out in an HttpOnly */
/* SameSite=Strict cookie scoped to /dashboard. Login accepts either   */
/* the admin token (all widgets) or any widget owner token (that      */
/* widget only). State-changing routes additionally check Origin /     */
/* Sec-Fetch-Site to block cross-site requests (defence in depth       */
/* alongside SameSite=Strict). Owner tokens never leave the server.    */
/* ------------------------------------------------------------------ */

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      const raw = part.slice(idx + 1).trim();
      try { return decodeURIComponent(raw); } catch { return raw; }
    }
  }
  return null;
}

function requestOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http'))
    .split(',')[0].trim();
  return `${proto}://${req.headers.host}`;
}

/** Same-origin check for cookie-authenticated writes. Missing Origin (curl)
 *  is allowed for non-browser clients; the session cookie/token still gates. */
function isSameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin) {
    try { return new URL(origin).origin === requestOrigin(req); } catch { return false; }
  }
  return true;
}

function setDashboardCookie(res, token) {
  const parts = [
    `${DASHBOARD_COOKIE}=${token}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/dashboard',
    `Max-Age=${Math.floor(DASHBOARD_SESSION_TTL_MS / 1000)}`,
  ];
  if (DASHBOARD_COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearDashboardCookie(res) {
  const parts = [`${DASHBOARD_COOKIE}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/dashboard', 'Max-Age=0'];
  if (DASHBOARD_COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getDashboardSession(req) {
  const token = readCookie(req, DASHBOARD_COOKIE);
  if (!token) return null;
  const entry = dashboardSessions.get(token);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    dashboardSessions.delete(token);
    return null;
  }
  return entry;
}

function createDashboardSession(identity) {
  const token = randomBytes(32).toString('hex');
  dashboardSessions.set(token, { ...identity, expires: Date.now() + DASHBOARD_SESSION_TTL_MS });
  return token;
}

function destroyDashboardSession(req) {
  const token = readCookie(req, DASHBOARD_COOKIE);
  if (token) dashboardSessions.delete(token);
}

/** Resolve a pasted token to a session identity. */
function identityFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  if (ADMIN_TOKEN && admin.safeEqual(token, ADMIN_TOKEN)) return { admin: true };
  const hash = analytics.sha256Hex(token.trim());
  const widgets = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile));
  const widget = widgets.find((w) => w.ownerTokenHash === hash);
  return widget ? { admin: false, widgetId: widget.id } : null;
}

function sessionIdentity(req) {
  const entry = getDashboardSession(req);
  if (!entry) return null;
  return { admin: Boolean(entry.admin), widgetId: entry.widgetId || null };
}

/** Shared gate for /dashboard/api/* : returns {ok, admin, widgetId} or sends 401. */
function requireDashboardSession(req, res) {
  const identity = sessionIdentity(req);
  if (!identity) {
    sendJson(res, 401, { error: 'authentication required' });
    return null;
  }
  return identity;
}

function parseDashboardRange(url) {
  const toParam = url.searchParams.get('to');
  const fromParam = url.searchParams.get('from');
  const to = toParam ? new Date(toParam) : new Date();
  const from = fromParam ? new Date(fromParam) : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return { error: 'invalid from/to date' };
  if (from > to) return { error: '"from" must be before "to"' };
  return { from: from.toISOString(), to: to.toISOString() };
}

async function handleDashboardPage(req, res) {
  if (!ANALYTICS_ENABLED) {
    // Not a generic error: explain exactly what to configure.
    res.setHeader('Cache-Control', 'no-store');
    sendText(res, 200, renderAnalyticsSetupHtml(), 'text/html; charset=utf-8');
    return;
  }
  const actor = dashboardActor(req);
  res.setHeader('Cache-Control', 'no-store');
  if (!actor) {
    // 401 with the login page: the route is gated, the login form is the body.
    res.writeHead(401, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(dashboard.renderDashboardHtml({ authed: false }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(dashboard.renderDashboardHtml({ authed: true }));
}

/**
 * Customer overview (/dashboard/overview): product/news content, getting
 * started, widget status and shortcuts. Deliberately shows NO analytics
 * metrics, so Overview and Analytics are distinct destinations.
 */
async function handleOverviewPage(req, res) {
  const entry = getAuthSession(req);
  res.setHeader('Cache-Control', 'no-store');
  if (!entry) {
    res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(ui.shell({
      title: 'Overview · sign in required',
      body: '<section class="ui-card"><h1 style="font-size:1.6rem">Sign in required</h1>' +
        '<p class="muted"><a href="/login">Sign in</a> or <a href="/signup">create an account</a> to view your overview.</p></section>',
    }));
    return;
  }
  const ent = accounts.entitlementResponse(entry.userId);
  const user = accounts.findUserById(entry.userId);
  const widgets = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile))
    .filter((w) => w.ownerUserId === entry.userId)
    .map(sanitizeWidget);
  sendText(res, 200, renderOverviewHtml({ user, ent, widgets }), 'text/html; charset=utf-8');
}

function renderOverviewHtml({ user, ent, widgets }) {
  const sub = ent.subscription;
  const end = sub && sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString() : null;
  const entitled = ent.entitled;
  const hasWidget = widgets.length > 0;
  const widgetRows = widgets.map((w) => '<li style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:.5rem 1rem;align-items:center">' +
    '<span><strong>' + ui.escapeHtml(w.name || 'Untitled') + '</strong><br>' +
    '<button type="button" class="ov-copy-id ui-mono" data-widget-id="' + ui.escapeHtml(w.id) + '" title="Copy widget ID" aria-label="Copy widget ID ' + ui.escapeHtml(w.id) + '" style="font-size:12px;color:var(--ui-muted);background:none;border:0;padding:.2rem 0;cursor:pointer;min-height:44px">' +
    ui.escapeHtml(w.id) + ' <span aria-hidden="true">⧉</span></button></span>' +
    '<span class="ui-badge ' + (w.status === 'active' ? 'ui-badge--good' : 'ui-badge--warn') + '">' + ui.escapeHtml(w.status || 'unknown') + '</span></li>').join('');

  const steps = [
    [hasWidget, 'Widget created', 'in <a href="/dashboard/studio?section=settings">Settings</a>'],
    [entitled, 'Plan active', 'your subscription is active'],
    [false, 'Embed installed', 'copy the snippet from the <a href="/dashboard/studio">Widget Studio</a> toolbar'],
    [false, 'First conversation', 'activity appears in <a href="/dashboard/analytics">Analytics</a>'],
  ];
  const allDone = steps.every((s) => s[0]);
  const gettingStarted = allDone ? '' : `
<section class="ui-card" style="margin-bottom:1.25rem">
  <h2 style="font-size:1.1rem;margin:0 0 .75rem">Getting started</h2>
  <ul class="ov-steps">
    ${steps.map(([done, title, note]) => '<li class="' + (done ? 'done' : '') + '"><span aria-hidden="true">' + (done ? '✓' : '○') +
      '</span> <strong>' + title + '</strong> — ' + note + '</li>').join('')}
  </ul>
</section>`;

  const body = `
<div class="ui-spread" style="margin-bottom:1.25rem">
  <div>
    <p class="ui-kicker">Customer dashboard</p>
    <h1 style="font-size:1.7rem;margin:0">Overview</h1>
    <p class="muted" style="margin:.3rem 0 0">${user && user.email ? 'Welcome back, ' + ui.escapeHtml(user.email) + '.' : 'Welcome back.'} Set up your widget and manage your plan.</p>
  </div>
  <div class="ui-row"><a class="ui-btn ui-btn--primary" href="/dashboard/studio">Open Widget Studio</a></div>
</div>

${entitled ? '' : '<div class="ui-alert ui-alert--warn" role="status"><strong>Subscription required.</strong> Your access has lapsed (' +
  ui.escapeHtml(ent.reason || 'no_subscription') + '). <a href="/dashboard/studio?section=settings">Manage your plan</a>.</div>'}

<div class="ui-grid" style="margin-bottom:1.25rem">
  <section class="ui-card"><p class="ui-kicker">Subscription</p>
    <h3 style="margin:.35rem 0 .2rem">${entitled ? 'Active' : 'Blocked'}</h3>
    <p class="muted" style="margin:0;font-size:13px">${sub ? ui.escapeHtml(sub.status) + (end ? ' · until ' + ui.escapeHtml(end) : '') : 'No subscription yet.'}</p></section>
  <section class="ui-card"><p class="ui-kicker">Widgets</p>
    <h3 style="margin:.35rem 0 .2rem">${widgets.length}</h3>
    <p class="muted" style="margin:0;font-size:13px">${hasWidget ? 'Embeds owned by this account.' : 'Create your first widget.'}</p></section>
  <section class="ui-card"><p class="ui-kicker">Embed</p>
    <h3 style="margin:.35rem 0 .2rem">${hasWidget ? 'Ready' : 'Not set up'}</h3>
    <p class="muted" style="margin:0;font-size:13px">${hasWidget ? 'Copy the snippet from the <a href="/dashboard/studio">Widget Studio</a> toolbar.' : 'Create a widget to get a snippet.'}</p></section>
</div>

${gettingStarted}

<section class="ui-card">
  <div class="ui-spread" style="margin-bottom:.6rem"><h2 style="font-size:1.1rem;margin:0">Your widgets</h2><a class="ui-btn ui-btn--sm" href="/dashboard/studio?section=settings">Manage</a></div>
  ${hasWidget
    ? '<ul class="ui-list">' + widgetRows + '</ul>'
    : '<div class="ui-empty"><p style="margin:0 0 .75rem"><strong>Create your first widget.</strong> Nothing to embed yet.</p><a class="ui-btn ui-btn--primary" href="/dashboard/studio?section=settings">Create widget</a></div>'}
</section>
<p id="ov-copy-status" class="ui-help" role="status" aria-live="polite" style="min-height:1.2em"></p>`;

  const script = `(function(){
  document.querySelectorAll('.ov-copy-id').forEach(function(b){
    b.addEventListener('click',function(){
      var txt=b.getAttribute('data-widget-id')||'';
      var out=document.getElementById('ov-copy-status');
      function say(ok){ if(out) out.textContent=ok?'Widget ID copied.':'Copy failed; select the ID to copy it manually.'; }
      if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).then(function(){say(true);},function(){say(exec(txt));});}
      else say(exec(txt));
    });
  });
  function exec(t){try{var a=document.createElement('textarea');a.value=t;a.style.position='fixed';a.style.top='-1000px';document.body.appendChild(a);a.select();var ok=document.execCommand('copy');a.remove();return ok;}catch(e){return false;}}
})();`;

  return ui.shell({
    title: 'Overview · Dashboard',
    active: '/dashboard/overview',
    body: dashNav.layout('overview', body),
    css: dashNav.CSS,
    mainClass: 'dash-main',
    nav: dashNav.SHELL_NAV,
    brandHref: dashNav.SHELL_BRAND.brandHref,
    brandLabel: dashNav.SHELL_BRAND.brandLabel,
    userMenu: true,
    script,
  });
}

async function handleDashboardSession(req, res, url) {
  if (req.method === 'DELETE') {
    if (!isSameOrigin(req)) { sendJson(res, 403, { error: 'cross-origin request blocked' }); return; }
    destroyDashboardSession(req);
    clearDashboardCookie(res);
    sendJson(res, 204, {});
    return;
  }
  if (!isSameOrigin(req)) { sendJson(res, 403, { error: 'cross-origin request blocked' }); return; }
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) {
    sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' });
    return;
  }
  const identity = identityFromToken(parsed && parsed.token);
  if (!identity) {
    sendJson(res, 401, { error: 'invalid token' });
    return;
  }
  const token = createDashboardSession(identity);
  setDashboardCookie(res, token);
  sendJson(res, 200, {
    ok: true,
    role: identity.admin ? 'admin' : 'owner',
    widgetId: identity.widgetId || null,
  });
}

function handleDashboardMe(req, res) {
  const actor = dashboardActor(req);
  if (!actor) { sendJson(res, 401, { error: 'authentication required' }); return; }
  if (actor.kind === 'customer') {
    const ent = accounts.entitlementResponse(actor.userId);
    const user = accounts.findUserById(actor.userId);
    sendJson(res, 200, {
      ok: true,
      role: 'customer',
      userId: actor.userId,
      email: user ? user.email : null,
      csrf: actor.csrf,
      entitled: ent.entitled,
      reason: ent.reason,
      subscription: ent.subscription,
      renewUrl: ent.renewUrl,
    });
    return;
  }
  sendJson(res, 200, { ok: true, role: actor.admin ? 'admin' : 'owner', widgetId: actor.widgetId });
}

function handleDashboardWidgets(req, res) {
  const actor = dashboardActor(req);
  if (!actor) { sendJson(res, 401, { error: 'authentication required' }); return; }
  const widgets = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile));
  const scoped = actor.kind === 'customer'
    ? widgets.filter((w) => w.ownerUserId === actor.userId)
    : (actor.admin ? widgets : widgets.filter((w) => w.id === actor.widgetId));
  if (actor.kind !== 'customer' && !actor.admin && scoped.length === 0) {
    sendJson(res, 403, { error: 'not authorized for this widget' });
    return;
  }
  sendJson(res, 200, { widgets: scoped.map(sanitizeWidget) });
}

function handleDashboardSummary(req, res, url, widgetId) {
  const actor = dashboardActor(req);
  if (!actor) { sendJson(res, 401, { error: 'authentication required' }); return; }
  if (!analytics.isValidWidgetId(widgetId)) {
    sendJson(res, 404, { error: 'unknown widget' });
    return;
  }
  const widget = analytics.latestWidget(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile), widgetId);
  if (!widget) {
    sendJson(res, 404, { error: 'unknown widget' });
    return;
  }
  if (actor.kind === 'customer') {
    if (widget.ownerUserId !== actor.userId) {
      sendJson(res, 403, { error: 'not authorized for this widget' });
      return;
    }
    const ent = accounts.getEntitlement(accounts.latestSubscription(actor.userId));
    if (!ent.entitled) {
      sendJson(res, 402, {
        blocked: true,
        reason: ent.reason,
        subscription: accounts.publicSubscription(ent.subscription),
        renewUrl: '/dashboard/analytics',
      });
      return;
    }
  } else if (!actor.admin && actor.widgetId !== widgetId) {
    sendJson(res, 403, { error: 'not authorized for this widget' });
    return;
  }
  const range = parseDashboardRange(url);
  if (range.error) {
    sendJson(res, 400, { error: range.error });
    return;
  }
  const events = analytics.readJsonl(ANALYTICS_PATHS.eventsFile);
  // Same computeSummary and range defaults as the public endpoint.
  sendJson(res, 200, analytics.computeSummary(events, widgetId, { from: range.from, to: range.to }));
}

async function performRotate(widgetId) {
  if (!analytics.isValidWidgetId(widgetId)) return { error: 'unknown widget' };
  const allRows = analytics.readJsonl(ANALYTICS_PATHS.widgetsFile);
  const widget = analytics.latestWidget(allRows, widgetId);
  if (!widget) return { error: 'unknown widget' };
  const rotated = analytics.rotateEmbedKey(widget);
  if (rotated.error) return { error: rotated.error };
  const latest = analytics.latestWidgets(allRows);
  const replaced = latest.map((w) => (w.id === widgetId ? rotated.widget : w));
  await analytics.writeJsonl(ANALYTICS_PATHS.widgetsFile, replaced);
  analyticsWidgets = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile));
  return { embedKey: rotated.embedKey, widget: rotated.widget };
}

async function handleRotateEmbedKey(req, res, url, widgetId) {
  const actor = dashboardActor(req);
  if (!actor) { sendJson(res, 401, { error: 'authentication required' }); return; }
  if (actor.kind === 'customer') {
    if (!isSameOrigin(req)) { sendJson(res, 403, { error: 'cross-origin request blocked' }); return; }
    const csrf = req.headers['x-csrf-token'];
    const entry = getAuthSession(req);
    if (!entry || !csrf || !admin.safeEqual(String(csrf), entry.csrf)) {
      sendJson(res, 403, { error: 'csrf token invalid' });
      return;
    }
    const widget = analytics.latestWidget(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile), widgetId);
    if (!widget) { sendJson(res, 404, { error: 'unknown widget' }); return; }
    if (widget.ownerUserId !== actor.userId) {
      sendJson(res, 403, { error: 'not authorized for this widget' });
      return;
    }
  } else if (!actor.admin && actor.widgetId !== widgetId) {
    sendJson(res, 403, { error: 'not authorized for this widget' });
    return;
  }
  const result = await performRotate(widgetId);
  if (result.error) {
    sendJson(res, 404, { error: result.error });
    return;
  }
  sendJson(res, 200, { ok: true, embedKey: result.embedKey, widget: sanitizeWidget(result.widget) });
}

/* ------------------------------------------------------------------ */
/* Customer accounts: scrypt passwords, HttpOnly/Strict sessions with  */
/* per-session CSRF, rate-limited auth, demo checkout, entitlements,   */
/* and subscription management. All customer writes are login + CSRF + */
/* origin gated. Legacy admin/owner dashboard tokens keep working.     */
/* ------------------------------------------------------------------ */

function setAuthCookie(res, token) {
  const parts = [
    `${AUTH_COOKIE_NAME}=${token}`,
    'HttpOnly',
    'SameSite=Strict',
    `Path=${AUTH_COOKIE_PATH}`,
    `Max-Age=${Math.floor(AUTH_SESSION_TTL_MS / 1000)}`,
  ];
  if (AUTH_COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAuthCookie(res) {
  const parts = [`${AUTH_COOKIE_NAME}=`, 'HttpOnly', 'SameSite=Strict', `Path=${AUTH_COOKIE_PATH}`, 'Max-Age=0'];
  if (AUTH_COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getAuthSession(req) {
  const token = readCookie(req, AUTH_COOKIE_NAME);
  if (!token) return null;
  const entry = authSessions.get(token);
  if (!entry) return null;
  if (entry.expires < Date.now()) {
    authSessions.delete(token);
    return null;
  }
  return entry;
}

function createAuthSession(userId) {
  const token = randomBytes(32).toString('hex');
  const csrf = randomBytes(32).toString('hex');
  authSessions.set(token, { userId, csrf, expires: Date.now() + AUTH_SESSION_TTL_MS });
  return { token, csrf };
}

function destroyAuthSession(req) {
  const token = readCookie(req, AUTH_COOKIE_NAME);
  if (token) authSessions.delete(token);
}

/**
 * Customer gate. Returns {userId, csrf} or sends 401/403. CSRF is required on
 * state-changing requests; Origin/Sec-Fetch-Site is checked for all non-GET.
 */
function requireCustomer(req, res) {
  const entry = getAuthSession(req);
  if (!entry) {
    sendJson(res, 401, { error: 'authentication required' });
    return null;
  }
  if (req.method !== 'GET') {
    if (!isSameOrigin(req)) {
      sendJson(res, 403, { error: 'cross-origin request blocked' });
      return null;
    }
    const csrf = req.headers['x-csrf-token'];
    if (!csrf || !admin.safeEqual(String(csrf), entry.csrf)) {
      sendJson(res, 403, { error: 'csrf token invalid' });
      return null;
    }
  }
  return { userId: entry.userId, csrf: entry.csrf };
}

/** Resolve the dashboard actor: a customer session (preferred) or the legacy
 *  admin/owner token session. Returns null when unauthenticated. */
function dashboardActor(req) {
  const entry = getAuthSession(req);
  if (entry) return { kind: 'customer', userId: entry.userId, csrf: entry.csrf };
  const legacy = sessionIdentity(req);
  if (legacy) return { kind: 'legacy', admin: legacy.admin, widgetId: legacy.widgetId };
  return null;
}

function renderMarketingHtml() {
  return marketing.renderLanding({
    demoUrl: `http://${DEMO_HOST}:${DEMO_PORT}/product.html`,
    apiBase: `http://${HOST}:${PORT}`,
  });
}

/** Public pricing page. One plan; CTA leads to signup (or login if already registered). */
function renderPricingHtml() {
  return marketing.renderPricing({
    demoUrl: `http://${DEMO_HOST}:${DEMO_PORT}/product.html`,
  });
}

/**
 * Standalone customer auth pages (/login, /signup).
 *
 * These post to the same JSON endpoints the dashboard uses; they are a clearer
 * front door, not a new auth mechanism. Platform/admin token access stays on
 * the dashboard and is never advertised here.
 */
function renderAuthHtml(mode) {
  const isSignup = mode === 'signup';
  const body = `
<section class="ui-card" style="max-width:440px;margin:0 auto">
  <p class="ui-kicker">Customer account</p>
  <h1 style="font-size:1.6rem">${isSignup ? 'Create your account' : 'Sign in'}</h1>
  <p class="muted">${isSignup ? 'Create your account and start with the 30-day introductory offer. No payment is collected.' : 'Manage your subscription, embed snippet and analytics.'}</p>
  <form id="auth-form" novalidate>
    <label class="ui-field" for="email"><span>Email</span>
      <input class="ui-input" id="email" name="email" type="email" autocomplete="email" required>
    </label>
    <label class="ui-field" for="password"><span>Password${isSignup ? ' (min 8 characters)' : ''}</span>
      <input class="ui-input" id="password" name="password" type="password" autocomplete="${isSignup ? 'new-password' : 'current-password'}" required>
    </label>
    <button id="submit" class="ui-btn ui-btn--primary" type="submit" style="width:100%">
      ${isSignup ? 'Create account' : 'Sign in'}
    </button>
  </form>
  <p id="error" class="ui-alert ui-alert--bad hidden" role="alert"></p>
  <hr class="ui-divider">
  <p class="muted" style="margin:0">${isSignup
    ? 'Already have an account? <a href="/login">Sign in</a>.'
    : 'New here? <a href="/signup">Create an account</a>.'}</p>
</section>`;

  const script = `
(function(){
  var form=document.getElementById('auth-form'),err=document.getElementById('error'),btn=document.getElementById('submit');
  form.addEventListener('submit',function(e){
    e.preventDefault();
    err.classList.add('hidden');
    var email=document.getElementById('email').value.trim();
    var password=document.getElementById('password').value;
    if(!email||!password){err.textContent='Email and password are required.';err.classList.remove('hidden');return;}
    btn.disabled=true;
    fetch(${JSON.stringify(isSignup ? '/auth/signup' : '/auth/login')},{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:email,password:password})
    }).then(function(r){
      return r.json().catch(function(){return {};}).then(function(d){return {status:r.status,data:d};});
    }).then(function(res){
      btn.disabled=false;
      if(res.status===201||res.status===200){window.location.href='/dashboard/overview';return;}
      if(res.status===409){err.textContent='That email already has an account. Try signing in.';}
      else if(res.status===401){err.textContent='Invalid email or password.';}
      else if(res.status===429){err.textContent='Too many attempts. Wait a moment and try again.';}
      else if(res.status===400){err.textContent=(res.data&&res.data.error)||'Check your details and try again.';}
      else {err.textContent='Something went wrong ('+res.status+'). Try again.';}
      err.classList.remove('hidden');
    }).catch(function(){btn.disabled=false;err.textContent='Network error. Check your connection.';err.classList.remove('hidden');});
  });
})();`;

  return ui.shell({
    title: isSignup ? 'Create account' : 'Sign in',
    active: isSignup ? '/signup' : '/login',
    body,
    mainClass: 'ui-main--narrow',
    script,
    nav: [
      { href: '/marketing', label: 'Product' },
      { href: '/pricing', label: 'Pricing' },
      { href: '/login', label: 'Sign in' },
      { href: '/signup', label: 'Get started' },
    ],
  });
}

/**
 * Shown at /dashboard when per-widget analytics is disabled.
 *
 * A bare "analytics is not enabled" JSON 404 is a dead end: it does not say what
 * to set or where. This page states the current mode and the exact variables
 * needed to turn it on, plus what each mode does.
 */
function renderAnalyticsSetupHtml() {
  const body = `
<section class="ui-card">
  <p class="ui-kicker">Dashboard</p>
  <h1 style="font-size:1.7rem">Analytics is not enabled yet</h1>
  <p class="muted">This server is running with <code>ANALYTICS_MODE=${ui.escapeHtml(ANALYTICS_MODE)}</code>.
    The customer dashboard needs events to be recorded, so it is unavailable until analytics is turned on.</p>

  <div class="ui-alert ui-alert--warn">
    <strong>Current mode:</strong> ${ui.escapeHtml(ANALYTICS_MODE)} &mdash; valid values are
    <code>off</code> (default), <code>demo</code> or <code>live</code>.
  </div>

  <h2>Enable it</h2>
  <p class="muted">Add these to your <code>.env</code> (or the process environment), then restart the server:</p>
  <pre class="ui-code">ANALYTICS_MODE=demo
ANALYTICS_DIR=./data
ANALYTICS_HMAC_SECRET=replace-with-a-long-random-string
ANALYTICS_RETENTION_DAYS=90

# Needed to register widgets / reach the platform admin pages:
ADMIN_TOKEN=replace-with-a-long-random-token</pre>
  <ul>
    <li><code>ANALYTICS_MODE=demo</code> stores events; widget attribution is optional.</li>
    <li><code>ANALYTICS_MODE=live</code> also requires every chat/suggest/feedback request to carry a valid widget id and embed key.</li>
    <li><code>ANALYTICS_HMAC_SECRET</code> keeps session/page hashes stable across restarts.</li>
  </ul>

  <h2>What then</h2>
  <p class="muted">Once enabled, sign in here or at <a href="/login">/login</a>. Platform operators can use
    <a href="/admin/analytics">/admin/analytics</a> (local-only by default, or token-gated).</p>
  <p class="muted" style="margin-bottom:0">See <code>docs/ANALYTICS.md</code> and <code>docs/ACCOUNTS.md</code> for the full configuration.</p>
</section>`;

  return ui.shell({ title: 'Analytics setup', active: '/dashboard', body });
}

/**
 * Customer templates / library page. Requires a customer session at the route
 * level; entitlement decides whether claim/apply controls are enabled. A blocked
 * user still sees the catalog and an explicit renew state.
 */
/* Miniature widget previews for the template/layout marketplaces. */
/** Settings content + script, reused by the Studio's Settings section. */
function settingsParts() {
  const body = `
<p id="notice" class="ui-alert ui-alert--info hidden" role="status" aria-live="polite"></p>

<div class="ui-grid">
  <section class="ui-card">
    <h2 style="font-size:1.1rem">Account &amp; subscription</h2>
    <p class="ui-help">Signed in as <span id="email" class="ui-mono">&hellip;</span></p>
    <p id="sub-state" class="muted">Loading subscription&hellip;</p>
    <div class="ui-row" id="sub-actions"></div>
    <p class="ui-help" style="margin-top:.8rem">Demo checkout only: no card is processed and no charge is made.</p>
  </section>

  <section class="ui-card">
    <h2 style="font-size:1.1rem">Your widgets</h2>
    <ul class="ui-list" id="settings-widgets"><li class="ui-muted">Loading…</li></ul>
    <p class="ui-help">Manage appearance and embed snippets in <a href="/dashboard/studio">Widget Studio</a>.</p>
  </section>

  <section class="ui-card">
    <h2 style="font-size:1.1rem">Create a widget</h2>
    <form id="widget-form">
      <label class="ui-field" for="w-name"><span>Name</span>
        <input class="ui-input" id="w-name" name="name" placeholder="My product page" required></label>
      <label class="ui-field" for="w-origins"><span>Allowed origins</span>
        <input class="ui-input" id="w-origins" name="origins" placeholder="https://example.com, https://www.example.com">
        <span class="ui-help">Comma separated. Leave empty to allow any origin in demo mode.</span></label>
      <button class="ui-btn ui-btn--primary" type="submit">Create widget</button>
    </form>
    <pre id="widget-result" class="ui-code hidden"></pre>
  </section>
</div>`;

  const script = `
(function () {
  'use strict';
  var notice = document.getElementById('notice');
  var state = { csrf: null };
  function say(msg) { notice.textContent = msg; notice.classList.remove('hidden'); }
  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opts.body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    if (state.csrf && opts.method) init.headers['X-CSRF-Token'] = state.csrf;
    return fetch(path, init).then(function (r) {
      return r.text().then(function (t) { var d; try { d = t ? JSON.parse(t) : null; } catch (e) { d = {}; } return { status: r.status, ok: r.ok, data: d }; });
    });
  }
  function button(id, label, cls) {
    var b = document.createElement('button');
    b.type = 'button'; b.id = id; b.className = 'ui-btn ui-btn--sm ' + (cls || '');
    b.textContent = label; return b;
  }
  function act(path, label) {
    api(path, { method: 'POST', body: {} }).then(function (r) {
      if (!r.ok) { say((r.data && r.data.error) || 'Action failed.'); return; }
      say(label); load();
    });
  }
  function renderSub(me) {
    document.getElementById('email').textContent = me.email || '(unknown)';
    var sub = me.subscription;
    var end = sub && sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString() : 'none';
    var box = document.getElementById('sub-state');
    var actions = document.getElementById('sub-actions');
    actions.innerHTML = '';
    if (!me.entitled) {
      box.textContent = 'Status: blocked (' + (me.reason || 'no_subscription') + '). Period end: ' + end + '.';
      var renew = button('sub-renew', 'Renew (demo checkout)', 'ui-btn--primary');
      renew.addEventListener('click', function () { act('/api/checkout', 'Demo subscription active. No charge made.'); });
      actions.appendChild(renew);
      return;
    }
    box.textContent = 'Status: ' + (sub && sub.status) + ' · expires ' + end +
      (sub && sub.cancelAtPeriodEnd ? ' · cancellation scheduled' : '') +
      (sub && sub.paymentMethod ? ' · payment ' + sub.paymentMethod.label : '');
    var method = button('sub-method', 'Change payment method');
    method.addEventListener('click', function () {
      var label = window.prompt('New fake payment label:', 'Demo card');
      if (label === null) return;
      api('/api/subscription/payment-method', { method: 'POST', body: { label: label } }).then(function (r) {
        say(r.ok ? 'Payment method updated (demo).' : 'Update failed.'); load();
      });
    });
    actions.appendChild(method);
    if (sub && sub.cancelAtPeriodEnd) {
      var resume = button('sub-resume', 'Resume renewal');
      resume.addEventListener('click', function () { act('/api/subscription/resume', 'Renewal resumed.'); });
      actions.appendChild(resume);
    } else {
      var cancel = button('sub-cancel', 'Cancel at period end', 'ui-btn--danger');
      cancel.addEventListener('click', function () { act('/api/subscription/cancel', 'Cancellation scheduled. Access continues until period end.'); });
      actions.appendChild(cancel);
    }
  }
  function loadWidgets() {
    var box = document.getElementById('settings-widgets'); if (!box) return;
    api('/dashboard/api/widgets').then(function (r) {
      if (!r.ok) { box.innerHTML = '<li class="ui-muted">Could not load widgets.</li>'; return; }
      var list = (r.data && r.data.widgets) || [];
      if (!list.length) { box.innerHTML = '<li class="ui-muted">No widgets yet. Create one here.</li>'; return; }
      box.innerHTML = '';
      list.forEach(function (w) {
        var li = document.createElement('li');
        li.style.cssText = 'display:flex;justify-content:space-between;gap:.6rem;align-items:center;flex-wrap:wrap';
        var name = document.createElement('span'); name.textContent = w.name || 'Untitled';
        var badge = document.createElement('span'); badge.className = 'ui-badge ' +
          (w.status === 'active' ? 'ui-badge--good' : 'ui-badge--warn'); badge.textContent = w.status || 'unknown';
        li.appendChild(name); li.appendChild(badge); box.appendChild(li);
      });
    });
  }
  function load() {
    loadWidgets();
    api('/dashboard/api/me').then(function (r) {
      if (r.status === 401) { window.location.href = '/login'; return; }
      if (!r.ok) { say('Could not load account.'); return; }
      state.csrf = r.data.csrf;
      renderSub(r.data);
    });
  }
  document.getElementById('widget-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = document.getElementById('w-name').value.trim();
    var origins = document.getElementById('w-origins').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!name) { say('Enter a widget name.'); return; }
    api('/api/widgets', { method: 'POST', body: { name: name, allowedOrigins: origins } }).then(function (r) {
      if (r.status === 402) { say('An active subscription is required.'); return; }
      if (!r.ok) { say((r.data && r.data.error) || 'Widget creation failed.'); return; }
      var pre = document.getElementById('widget-result');
      pre.textContent = 'Widget id: ' + r.data.widget.id + '\\nEmbed key (shown once): ' + r.data.embedKey;
      pre.classList.remove('hidden');
      say('Widget created. Store the embed key securely.');
    });
  });
  load();
})();`;

  return { body, script };
}

function handleMarketing(req, res) {
  if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return; }
  sendText(res, 200, renderMarketingHtml(), 'text/html; charset=utf-8');
}

async function handleAuthSignup(req, res) {
  if (!isSameOrigin(req)) { sendJson(res, 403, { error: 'cross-origin request blocked' }); return; }
  if (!authLimiter.check(clientIp(req)).allowed) {
    rejectRateLimited(res, clientIp(req), 900, '/auth/signup');
    return;
  }
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  const result = accounts.createUser({ email: parsed && parsed.email, password: parsed && parsed.password });
  if (result.error === 'duplicate_email') { sendJson(res, 409, { error: 'email_unavailable' }); return; }
  if (result.error) { sendJson(res, 400, { error: result.error }); return; }
  const { token, csrf } = createAuthSession(result.user.id);
  setAuthCookie(res, token);
  sendJson(res, 201, { ok: true, user: { id: result.user.id, email: result.user.email }, csrf });
}

async function handleAuthLogin(req, res) {
  if (!isSameOrigin(req)) { sendJson(res, 403, { error: 'cross-origin request blocked' }); return; }
  if (!authLimiter.check(clientIp(req)).allowed) {
    rejectRateLimited(res, clientIp(req), 900, '/auth/login');
    return;
  }
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  const result = accounts.authenticate(parsed && parsed.email, parsed && parsed.password);
  if (!result.ok) { sendJson(res, 401, { error: 'invalid credentials' }); return; }
  // Rotate the session token on login.
  const existing = readCookie(req, AUTH_COOKIE_NAME);
  if (existing) authSessions.delete(existing);
  const { token, csrf } = createAuthSession(result.user.id);
  setAuthCookie(res, token);
  sendJson(res, 200, { ok: true, user: { id: result.user.id, email: result.user.email }, csrf });
}

function handleAuthLogout(req, res) {
  const session = requireCustomer(req, res);
  if (!session) return;
  destroyAuthSession(req);
  clearAuthCookie(res);
  sendJson(res, 200, { ok: true });
}

function handleApiMe(req, res) {
  if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return; }
  const entry = getAuthSession(req);
  if (!entry) { sendJson(res, 401, { error: 'authentication required' }); return; }
  const ent = accounts.entitlementResponse(entry.userId);
  sendJson(res, 200, {
    ok: true,
    user: (accounts.findUserById(entry.userId) || { id: entry.userId }).email
      ? { id: entry.userId, email: accounts.findUserById(entry.userId).email }
      : { id: entry.userId },
    csrf: entry.csrf,
    entitled: ent.entitled,
    reason: ent.reason,
    subscription: ent.subscription,
    renewUrl: ent.renewUrl,
  });
}

async function handleCheckout(req, res) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  if (parsed && parsed.plan && parsed.plan !== accounts.PLAN) {
    sendJson(res, 400, { error: 'unknown plan' });
    return;
  }
  const existing = accounts.latestSubscription(customer.userId);
  if (accounts.getEntitlement(existing).entitled && existing) {
    sendJson(res, 200, {
      ok: true, demo: true, subscription: accounts.publicSubscription(existing),
      entitlement: accounts.entitlementResponse(customer.userId),
      banner: 'Demo checkout — no real charge',
    });
    return;
  }
  const { subscription } = accounts.createSubscription(customer.userId);
  sendJson(res, 201, {
    ok: true, demo: true,
    subscription: accounts.publicSubscription(subscription),
    entitlement: accounts.entitlementResponse(customer.userId),
    banner: 'Demo checkout — no real charge',
  });
}

function handleSubscriptionGet(req, res) {
  if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return; }
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const sub = accounts.latestSubscription(customer.userId);
  sendJson(res, 200, {
    ok: true,
    subscription: accounts.publicSubscription(sub),
    entitlement: accounts.entitlementResponse(customer.userId),
  });
}

function handleSubscriptionCancel(req, res) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const sub = accounts.latestSubscription(customer.userId);
  if (!sub) { sendJson(res, 404, { error: 'no_subscription' }); return; }
  const updated = accounts.updateSubscription(sub.id, (s) => ({ ...s, cancelAtPeriodEnd: true }));
  if (updated.error) { sendJson(res, 404, { error: 'not_found' }); return; }
  sendJson(res, 200, { ok: true, subscription: accounts.publicSubscription(updated.subscription), entitlement: accounts.entitlementResponse(customer.userId) });
}

function handleSubscriptionResume(req, res) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const sub = accounts.latestSubscription(customer.userId);
  if (!sub) { sendJson(res, 404, { error: 'no_subscription' }); return; }
  const updated = accounts.updateSubscription(sub.id, (s) => ({ ...s, cancelAtPeriodEnd: false }));
  if (updated.error) { sendJson(res, 404, { error: 'not_found' }); return; }
  sendJson(res, 200, { ok: true, subscription: accounts.publicSubscription(updated.subscription), entitlement: accounts.entitlementResponse(customer.userId) });
}

async function handleSubscriptionPaymentMethod(req, res) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  const sub = accounts.latestSubscription(customer.userId);
  if (!sub) { sendJson(res, 404, { error: 'no_subscription' }); return; }
  const label = parsed && typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label.trim().slice(0, 60) : 'Demo card';
  const updated = accounts.updateSubscription(sub.id, (s) => ({
    ...s,
    paymentMethod: { provider: 'demo', label, token: 'demo_' + randomBytes(8).toString('hex') },
  }));
  if (updated.error) { sendJson(res, 404, { error: 'not_found' }); return; }
  sendJson(res, 200, { ok: true, subscription: accounts.publicSubscription(updated.subscription), entitlement: accounts.entitlementResponse(customer.userId) });
}

async function handleCustomerCreateWidget(req, res) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  const created = analytics.createWidget(
    {
      name: parsed && parsed.name,
      allowedOrigins: parsed && parsed.allowedOrigins,
      owner: { id: customer.userId, type: 'user' },
    },
    { ownerUserId: customer.userId }
  );
  if (created.error) { sendJson(res, 400, { error: created.error }); return; }
  await analytics.appendJsonl(ANALYTICS_PATHS.widgetsFile, created.widget);
  analyticsWidgets = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile));
  log('info', 'analytics.widget_created', { widgetId: created.widget.id, ownerUserId: customer.userId });
  sendJson(res, 201, { ok: true, widget: sanitizeWidget(created.widget), embedKey: created.embedKey });
}

/** Entitlement gate for template/library API calls. */
function templateCustomer(req, res) {
  const entry = getAuthSession(req);
  if (!entry) { sendJson(res, 401, { error: 'authentication required' }); return null; }
  const ent = accounts.entitlementResponse(entry.userId);
  if (!ent.entitled) {
    sendJson(res, 402, {
      blocked: true,
      reason: ent.reason,
      subscription: accounts.publicSubscription(ent.subscription),
      renewUrl: '/dashboard',
    });
    return null;
  }
  return { userId: entry.userId, csrf: entry.csrf };
}

function handleTemplatesList(req, res) {
  const customer = templateCustomer(req, res);
  if (!customer) return;
  const claims = templates.listClaims(TEMPLATE_PATHS.claimsFile, customer.userId);
  const out = {};
  for (const [id, claim] of claims) {
    const template = templates.find(id);
    out[id] = { ...claim, template: template ? {
      id: template.id, name: template.name, category: template.category,
      summary: template.summary, theme: template.theme,
    kind: template.kind || ((template.palettes || template.colors) ? 'colour' : 'layout'),
    colors: template.colors || (template.palettes ? template.palettes.light : null),
    palettes: template.palettes || null, design: template.design || null,
      palette: template.palette || null,
    } : null };
  }
  const widgets = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile))
    .filter((w) => w.ownerUserId === customer.userId)
    .map(sanitizeWidget);
  sendJson(res, 200, { ok: true, templates: templates.CATALOG, layouts: templates.LAYOUTS, claims: out, widgets });
}

async function handleTemplateAction(req, res, templateId, action) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const ent = accounts.entitlementResponse(customer.userId);
  if (!ent.entitled) {
    sendJson(res, 402, {
      blocked: true, reason: ent.reason,
      subscription: accounts.publicSubscription(ent.subscription), renewUrl: '/dashboard',
    });
    return;
  }
  if (!templates.find(templateId)) { sendJson(res, 404, { error: 'unknown template' }); return; }

  if (action === 'claim') {
    const result = await templates.claim(customer.userId, templateId, TEMPLATE_PATHS.claimsFile);
    if (result.error) { sendJson(res, 400, { error: result.error }); return; }
    log('info', 'templates.claimed', { userId: customer.userId, templateId, already: result.alreadyClaimed });
    sendJson(res, 200, { ok: true, alreadyClaimed: result.alreadyClaimed, record: result.record });
    return;
  }

  // apply: verify the widget belongs to this customer before storing the claim.
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  const widgetId = parsed && parsed.widgetId;
  const owned = analytics.latestWidgets(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile))
    .some((w) => w.id === widgetId && w.ownerUserId === customer.userId);
  if (!owned) { sendJson(res, 403, { error: 'widget not found for this account' }); return; }
  const result = await templates.apply(customer.userId, templateId, widgetId, TEMPLATE_PATHS.claimsFile);
  if (result.error) {
    sendJson(res, result.error === 'claim the template first' ? 409 : 400, { error: result.error });
    return;
  }
  const template = templates.find(templateId);
  const snippet = templates.buildSnippet(template, `http://${HOST}:${PORT}`, widgetId, 'ROTATE_TO_GET_KEY');
  log('info', 'templates.applied', { userId: customer.userId, templateId, widgetId });
  sendJson(res, 200, { ok: true, record: result.record, template: { id: template.id, name: template.name }, snippet });
}

/** Per-widget appearance settings: GET returns saved settings + snippet, POST saves. */
async function handleWidgetSettings(req, res, widgetId) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const ent = accounts.entitlementResponse(customer.userId);
  if (!ent.entitled) {
    sendJson(res, 402, {
      blocked: true, reason: ent.reason,
      subscription: accounts.publicSubscription(ent.subscription), renewUrl: '/dashboard',
    });
    return;
  }
  if (!analytics.isValidWidgetId(widgetId)) { sendJson(res, 404, { error: 'unknown widget' }); return; }
  const widget = analytics.latestWidget(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile), widgetId);
  if (!widget) { sendJson(res, 404, { error: 'unknown widget' }); return; }
  if (widget.ownerUserId !== customer.userId) { sendJson(res, 403, { error: 'not authorized for this widget' }); return; }

  const apiBase = `http://${HOST}:${PORT}`;
  if (req.method === 'GET') {
    const settings = widgetSettings.getSettings(WIDGET_SETTINGS_FILE, widgetId);
    sendJson(res, 200, {
      ok: true, settings,
      snippet: widgetSettings.buildSnippet(settings, apiBase, widgetId, 'ROTATE_TO_GET_KEY'),
    });
    return;
  }

  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  const saved = await widgetSettings.saveSettings(WIDGET_SETTINGS_FILE, {
    widgetId, userId: customer.userId, settings: parsed,
  });
  if (saved.error) { sendJson(res, 400, { error: saved.error }); return; }
  log('info', 'widget.settings_saved', { widgetId, userId: customer.userId });
  sendJson(res, 200, {
    ok: true, settings: saved.settings,
    snippet: widgetSettings.buildSnippet(saved.settings, apiBase, widgetId, 'ROTATE_TO_GET_KEY'),
  });
}

/** True when the customer owns the widget (same rule as the settings API). */
function customerOwnsWidget(userId, widgetId) {
  if (!analytics.isValidWidgetId(widgetId)) return false;
  const widget = analytics.latestWidget(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile), widgetId);
  return Boolean(widget && widget.ownerUserId === userId);
}

/** Per-page overrides: list (GET) and create (POST). Customer + entitlement. */
async function handlePageStyles(req, res, url) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const ent = accounts.entitlementResponse(customer.userId);
  if (!ent.entitled) {
    sendJson(res, 402, { blocked: true, reason: ent.reason, renewUrl: '/dashboard' });
    return;
  }
  if (req.method === 'GET') {
    const widgetId = url.searchParams.get('widgetId') || '';
    if (widgetId && !customerOwnsWidget(customer.userId, widgetId)) {
      sendJson(res, 403, { error: 'not authorized for this widget' });
      return;
    }
    const rules = pageStyles.listRules(PAGE_STYLES_FILE, widgetId || undefined)
      .filter((rule) => customerOwnsWidget(customer.userId, rule.widgetId));
    sendJson(res, 200, { ok: true, rules });
    return;
  }
  let parsed;
  try {
    const raw = await readBody(req, BODY_LIMIT);
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch (err) { sendJson(res, err.status === 413 ? 413 : 400, { error: 'invalid JSON body' }); return; }
  if (!customerOwnsWidget(customer.userId, parsed && parsed.widgetId)) {
    sendJson(res, 403, { error: 'not authorized for this widget' });
    return;
  }
  const result = await pageStyles.addRule(PAGE_STYLES_FILE, parsed);
  if (result.error) { sendJson(res, 400, { error: result.error }); return; }
  log('info', 'page_style.created', { widgetId: parsed.widgetId, userId: customer.userId, scope: result.rule.scope });
  sendJson(res, 200, { ok: true, rule: result.rule });
}

/** Widget runtime: which override applies to this widget + URL. Public, no secrets. */
function handleResolvePageStyle(res, url) {
  const widgetId = url.searchParams.get('widgetId') || '';
  const target = url.searchParams.get('url') || '';
  if (!analytics.isValidWidgetId(widgetId)) { sendJson(res, 400, { error: 'widgetId is required' }); return; }
  const widget = analytics.latestWidget(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile), widgetId);
  if (!widget || widget.status !== 'active') { sendJson(res, 404, { error: 'unknown widget' }); return; }
  const resolved = pageStyles.resolvePageStyle(pageStyles.listRules(PAGE_STYLES_FILE, widgetId), target);
  sendJson(res, 200, {
    ok: true, url: resolved.url, matched: resolved.matched,
    mode: resolved.matched ? resolved.matched.scope : null,
    design: resolved.design, conflicts: resolved.conflicts,
  });
}

/** Pages a widget has been seen on. URLs are not stored, so this is hashes + counts. */
function handleSeenPages(req, res, url) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const widgetId = url.searchParams.get('widgetId') || '';
  if (!customerOwnsWidget(customer.userId, widgetId)) {
    sendJson(res, 403, { error: 'not authorized for this widget' });
    return;
  }
  const counts = new Map();
  for (const event of analytics.readJsonl(ANALYTICS_PATHS.eventsFile)) {
    if (event.widgetId !== widgetId || event.eventType !== 'chat' || !event.pageHash) continue;
    const entry = counts.get(event.pageHash) || { hash: event.pageHash, count: 0, lastSeen: null };
    entry.count += 1;
    if (!entry.lastSeen || event.createdAt > entry.lastSeen) entry.lastSeen = event.createdAt;
    counts.set(event.pageHash, entry);
  }
  sendJson(res, 200, {
    ok: true,
    pages: Array.from(counts.values()).sort((a, b) => b.count - a.count),
    note: 'Page URLs are not stored for privacy; only hashes.',
  });
}

/* ------------------------------------------------------------------ */
/* Flagged feedback + review                                           */
/*                                                                     */
/* Linkage: new feedback rows store widgetId. Older rows are matched    */
/* by session hash (HMAC of the widget session id) against the chat     */
/* events that already carry sessionHash + widgetId. Reviews live in an */
/* additive feedback-reviews.jsonl so the feedback log is never         */
/* rewritten.                                                           */
/* ------------------------------------------------------------------ */

function feedbackWidgetId(row, events) {
  if (row.widgetId && analytics.isValidWidgetId(row.widgetId)) return row.widgetId;
  const hash = sessionHashFor(row.sessionId);
  if (!hash) return null;
  const match = events.find((event) => event.sessionHash === hash && event.widgetId);
  return match ? match.widgetId : null;
}

function reviewedFeedbackIds() {
  return new Set(analytics.readJsonl(FEEDBACK_REVIEWS_FILE).map((row) => row.feedbackId));
}

function flaggedFeedback(widgetId) {
  const reviewed = reviewedFeedbackIds();
  const events = analytics.readJsonl(ANALYTICS_PATHS.eventsFile);
  return analytics.readJsonl(FEEDBACK_LOG)
    .filter((row) => row.rating === 'down' && row.id && !reviewed.has(row.id) && feedbackWidgetId(row, events) === widgetId)
    .sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')));
}

function handleWidgetFeedback(req, res, widgetId) {
  const actor = dashboardActor(req);
  if (!actor) { sendJson(res, 401, { error: 'authentication required' }); return; }
  if (actor.kind === 'customer') {
    const ent = accounts.entitlementResponse(actor.userId);
    if (!ent.entitled) { sendJson(res, 402, { blocked: true, reason: ent.reason, renewUrl: '/dashboard' }); return; }
    if (!customerOwnsWidget(actor.userId, widgetId)) { sendJson(res, 403, { error: 'not authorized for this widget' }); return; }
  } else if (!actor.admin && actor.widgetId !== widgetId) {
    sendJson(res, 403, { error: 'not authorized for this widget' }); return;
  }
  const rows = flaggedFeedback(widgetId).map((row) => ({
    id: row.id,
    receivedAt: row.receivedAt || null,
    comment: row.comment || '',
    pageUrl: row.pageUrl || '',
    messageId: row.messageId || '',
    mode: row.mode || '',
    model: row.model || '',
  }));
  sendJson(res, 200, { ok: true, rows, count: rows.length });
}

async function handleFeedbackReview(req, res, feedbackId) {
  const customer = requireCustomer(req, res);
  if (!customer) return;
  const ent = accounts.entitlementResponse(customer.userId);
  if (!ent.entitled) { sendJson(res, 402, { blocked: true, reason: ent.reason, renewUrl: '/dashboard' }); return; }
  const row = analytics.readJsonl(FEEDBACK_LOG).find((r) => r.id === feedbackId);
  if (!row) { sendJson(res, 404, { error: 'unknown feedback' }); return; }
  const widgetId = feedbackWidgetId(row, analytics.readJsonl(ANALYTICS_PATHS.eventsFile));
  if (!widgetId || !customerOwnsWidget(customer.userId, widgetId)) {
    sendJson(res, 403, { error: 'not authorized for this feedback' }); return;
  }
  const already = reviewedFeedbackIds().has(feedbackId);
  if (!already) {
    await analytics.appendJsonl(FEEDBACK_REVIEWS_FILE, {
      feedbackId, widgetId, reviewerUserId: customer.userId, reviewedAt: new Date().toISOString(),
    });
  }
  log('info', 'feedback.review', { feedbackId, widgetId, reviewerUserId: customer.userId, alreadyReviewed: already });
  sendJson(res, 200, { ok: true, id: feedbackId, reviewed: true, alreadyReviewed: already });
}

/** GET gate for customer-only dashboard screens. */
function handleCustomerScreen(req, res, title, renderer) {
  if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return; }
  if (!getAuthSession(req)) {
    res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(ui.shell({
      title: title + ' — sign in required',
      body: '<section class="ui-card"><h1 style="font-size:1.6rem">Sign in required</h1>' +
        '<p class="muted">This is a customer dashboard screen. <a href="/login">Sign in</a> or <a href="/signup">create an account</a>.</p></section>',
    }));
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  sendText(res, 200, renderer(), 'text/html; charset=utf-8');
}

function adminAccess(req, url) {
  return admin.authorize({
    ip: clientIp(req),
    token: ADMIN_TOKEN,
    providedToken: admin.providedToken(req, url),
    allowNonLocal: ADMIN_ALLOW_NONLOCAL,
  });
}

function handleAdminAnalytics(req, res, url) {
  const access = adminAccess(req, url);
  if (!access.ok) {
    log('warn', 'admin.blocked', { route: '/admin/analytics', ip: clientIp(req), reason: access.reason });
    sendJson(res, 403, { error: 'admin is local-only' });
    return;
  }
  sendText(res, 200, admin.renderAnalyticsHtml(), 'text/html; charset=utf-8');
}

function handleAdminTrace(req, res, url) {
  const access = adminAccess(req, url);
  if (!access.ok) {
    log('warn', 'admin.blocked', { route: '/admin/trace', ip: clientIp(req), reason: access.reason });
    sendJson(res, 403, { error: 'admin is local-only' });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    requestId: res.requestId || null,
    trace: metrics.trace.slice(),
    buckets: metrics.buckets.map((b) => ({
      minute: new Date(b.minute * BUCKET_MS).toISOString(),
      count: b.count,
      errors: b.errors,
    })),
  });
}

function handleAdminSettings(req, res, url) {
  const access = adminAccess(req, url);
  if (!access.ok) {
    log('warn', 'admin.blocked', { route: '/admin/settings', ip: clientIp(req), reason: access.reason });
    sendJson(res, 403, { error: 'admin is local-only' });
    return;
  }
  sendText(res, 200, admin.renderSettingsHtml(), 'text/html; charset=utf-8');
}

function handleHealth(res) {
  sendJson(res, 200, {
    ok: true,
    model: MODEL,
    apiKeyConfigured: hasKey(),
    models: MODELS,
    envFileFound: envInfo.found,
    envKeys: envInfo.keys,
    rateLimit: { requests: RATE_LIMIT, windowMs: RATE_WINDOW_MS },
    feedbackRateLimit: { requests: FEEDBACK_RATE_LIMIT, windowMs: FEEDBACK_WINDOW_MS },
    allowedOrigins: describeAllowedOrigins(ALLOWED_ORIGINS),
    admin: {
      localOnly: !ADMIN_ALLOW_NONLOCAL && !ADMIN_TOKEN,
      tokenConfigured: Boolean(ADMIN_TOKEN),
      allowNonLocal: ADMIN_ALLOW_NONLOCAL,
    },
    analytics: {
      mode: ANALYTICS_MODE,
      enabled: ANALYTICS_ENABLED,
      retentionDays: ANALYTICS_RETENTION_DAYS,
      widgets: analyticsWidgets.length,
    },
  });
}

// Compress the widget once and cache the results: brotli for modern browsers,
// gzip as a fallback. This cuts the transfer size substantially without
// touching the file or its Shadow DOM isolation.
let widgetAssets = null;
function getWidgetAssets() {
  // Rebuild when the file changes (picks up edits in development) but cache in
  // the common case. statSync is cheap relative to brotli.
  const stat = fs.statSync(WIDGET_PATH);
  if (widgetAssets && widgetAssets.mtimeMs === stat.mtimeMs && widgetAssets.size === stat.size) {
    return widgetAssets;
  }
  const raw = fs.readFileSync(WIDGET_PATH);
  const br = zlib.brotliCompressSync(raw, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
  });
  const gzip = zlib.gzipSync(raw, { level: 9 });
  widgetAssets = { raw, br, gzip, mtimeMs: stat.mtimeMs, size: stat.size };
  return widgetAssets;
}

/**
 * Widget-specific embed loader: GET /widget/:id/embed
 *
 * Returns a tiny same-origin bootstrap that loads the real widget.js with the
 * widget id (attribution), its saved appearance settings, and an optional
 * embed key passed on the query string. The widget-specific URL is what the
 * Installation snippets copy, so each widget gets a stable URL of its own.
 */
function serveWidgetEmbed(req, res, url, widgetId) {
  const widget = analytics.isValidWidgetId(widgetId)
    ? analytics.latestWidget(analytics.readJsonl(ANALYTICS_PATHS.widgetsFile), widgetId)
    : null;
  const headers = {
    'Content-Type': MIME['.js'],
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  applyCors(res);
  if (!widget || widget.status === 'disabled') {
    res.writeHead(404, headers);
    res.end('/* unknown widget */');
    return;
  }
  const settings = widgetSettings.getSettings(WIDGET_SETTINGS_FILE, widgetId);
  const embedKey = url.searchParams.get('embedKey') || url.searchParams.get('key') || '';
  const attrs = widgetSettings.buildEmbedAttributes(settings, widgetId, embedKey);
  const origin = req.headers.host ? `http://${req.headers.host}` : `http://${HOST}:${PORT}`;
  const map = {};
  attrs.forEach(([name, value]) => { map[name] = String(value); });
  const body = '(function () {\n' +
    '  var attrs = ' + JSON.stringify(map) + ';\n' +
    '  var s = document.createElement(\'script\');\n' +
    '  s.src = ' + JSON.stringify(origin.replace(/\/+$/, '') + '/widget.js') + ';\n' +
    '  Object.keys(attrs).forEach(function (k) { s.setAttribute(k, attrs[k]); });\n' +
    '  (document.head || document.documentElement).appendChild(s);\n' +
    '})();\n';
  res.writeHead(200, headers);
  res.end(body);
}

function serveWidget(req, res) {
  let assets;
  try {
    assets = getWidgetAssets();
  } catch (err) {
    sendText(res, 404, 'widget.js not found');
    return;
  }

  // A cheap validator built from mtime + size: the file is rebuilt whenever
  // either changes, so the tag is stable across requests and only moves when
  // the content does. A repeat visit with the same tag costs a 304 and no body,
  // which is the single biggest payload win for an embeddable script.
  const etag = `"${assets.mtimeMs.toString(36)}-${assets.size.toString(36)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, {
      ETag: etag,
      'Cache-Control': 'no-cache',
      Vary: 'Accept-Encoding',
    });
    res.end();
    return;
  }

  const accept = String(req.headers['accept-encoding'] || '').toLowerCase();
  let body = assets.raw;
  let encoding = '';
  if (accept.includes('br')) {
    body = assets.br;
    encoding = 'br';
  } else if (accept.includes('gzip')) {
    body = assets.gzip;
    encoding = 'gzip';
  }

  applyCors(res);
  const headers = {
    'Content-Type': MIME['.js'],
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    ETag: etag,
    Vary: 'Accept-Encoding',
  };
  if (encoding) headers['Content-Encoding'] = encoding;
  res.writeHead(200, headers);
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  // Request counters + latency. `finish` and `close` both fire in some cases
  // (aborts), so record once.
  const reqRoute = routeKey(req.method, pathname);
  const reqStart = process.hrtime.bigint();
  metrics.requests.total += 1;
  metrics.requests.byRoute[reqRoute] = (metrics.requests.byRoute[reqRoute] || 0) + 1;
  metrics.requests.byMethod[req.method] = (metrics.requests.byMethod[req.method] || 0) + 1;
  let recorded = false;
  const recordReq = () => {
    if (recorded) return;
    recorded = true;
    const ms = Number(process.hrtime.bigint() - reqStart) / 1e6;
    recordLatency(reqRoute, ms, res.statusCode);
    recordBucket(res.statusCode);
    recordTrace({
      id: requestId,
      ts: new Date().toISOString(),
      route: reqRoute,
      method: req.method,
      status: res.statusCode,
      ms: Math.round(ms * 10) / 10,
    });
  };
  res.on('finish', recordReq);
  res.on('close', recordReq);

  // Decide the CORS origin once, before any handler can write a header.
  // No Origin header at all is a non-browser client, where CORS does not apply.
  const requestedOrigin = req.headers.origin;

  // Per-request id: returned as X-Request-Id and carried into the trace and the
  // chat/feedback logs, so one line in a log shipper can be tied to one request.
  const requestId = randomUUID();
  res.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  let originAllowed = true;
  if (requestedOrigin) {
    originAllowed = isOriginAllowed(requestedOrigin, ALLOWED_ORIGINS);
    if (originAllowed) metrics.origins.allowed += 1;
    res.corsOrigin = originAllowed ? requestedOrigin : null;
  } else {
    res.corsOrigin = '*';
  }

  if (pathname.startsWith('/api/') && !originAllowed) {
    metrics.origins.blocked += 1;
    log('warn', 'origin.blocked', {
      origin: requestedOrigin,
      method: req.method,
      path: pathname,
      ip: clientIp(req),
    });
    if (req.method === 'OPTIONS') {
      res.writeHead(403);
      res.end();
      return;
    }
    sendJson(res, 403, { error: 'origin not allowed' });
    return;
  }

  if (req.method === 'OPTIONS') {
    applyCors(res, res.corsOrigin);
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'POST' && pathname === '/api/chat') {
    handleChat(req, res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/suggest') {
    handleSuggest(req, res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/feedback') {
    handleFeedback(req, res);
    return;
  }

  const summaryMatch = req.method === 'GET' && /^\/api\/analytics\/widgets\/([^/]+)\/summary$/.exec(pathname);
  if (summaryMatch) {
    handleWidgetSummary(req, res, url, decodeURIComponent(summaryMatch[1]));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/analytics/widgets') {
    handleCreateWidget(req, res, url);
    return;
  }

  if (req.method === 'GET' && pathname === '/widget.js') {
    serveWidget(req, res);
    return;
  }

  const embedMatch = req.method === 'GET' && /^\/widget\/([^/]+)\/embed$/.exec(pathname);
  if (embedMatch) {
    serveWidgetEmbed(req, res, url, decodeURIComponent(embedMatch[1]));
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    handleHealth(res);
    return;
  }

  if (req.method === 'GET' && pathname === '/metrics') {
    handleMetrics(res);
    return;
  }

  if (req.method === 'GET' && pathname === '/admin/analytics') {
    handleAdminAnalytics(req, res, url);
    return;
  }

  if (req.method === 'GET' && pathname === '/admin/trace') {
    handleAdminTrace(req, res, url);
    return;
  }

  if (req.method === 'GET' && pathname === '/admin/settings') {
    handleAdminSettings(req, res, url);
    return;
  }

  // Customer dashboard (temporary shared-token access). The HTML route is
  // gated: 401 + login page when unauthenticated, shell when signed in.
  if (pathname === '/dashboard/overview' && req.method === 'GET') {
    handleOverviewPage(req, res);
    return;
  }
  // /dashboard is a legacy alias: the new overview is the landing page and
  // analytics is the canonical /dashboard/analytics route.
  if (pathname === '/dashboard' && req.method === 'GET') {
    redirect(res, '/dashboard/overview');
    return;
  }
  if (pathname === '/dashboard/analytics' && req.method === 'GET') {
    handleDashboardPage(req, res);
    return;
  }
  if (pathname === '/dashboard/api/session' && (req.method === 'POST' || req.method === 'DELETE')) {
    handleDashboardSession(req, res, url);
    return;
  }
  if (pathname === '/dashboard/api/me' && req.method === 'GET') {
    handleDashboardMe(req, res);
    return;
  }
  if (pathname === '/dashboard/api/widgets' && req.method === 'GET') {
    handleDashboardWidgets(req, res);
    return;
  }
  const dashboardSummaryMatch = req.method === 'GET' && /^\/dashboard\/api\/widgets\/([^/]+)\/summary$/.exec(pathname);
  if (dashboardSummaryMatch) {
    handleDashboardSummary(req, res, url, decodeURIComponent(dashboardSummaryMatch[1]));
    return;
  }
  const rotateMatch = req.method === 'POST' && /^\/dashboard\/api\/widgets\/([^/]+)\/embed-key\/rotate$/.exec(pathname);
  if (rotateMatch) {
    handleRotateEmbedKey(req, res, url, decodeURIComponent(rotateMatch[1]));
    return;
  }

  // Widget Studio: single-page editor + its iframe preview host page.
  if (pathname === '/dashboard/studio/preview' && req.method === 'GET') {
    sendText(res, 200, studio.renderPreview(url), 'text/html; charset=utf-8');
    return;
  }
  if (pathname === '/dashboard/studio' && req.method === 'GET') {
    handleCustomerScreen(req, res, 'Widget studio', () => {
      const parts = settingsParts();
      return studio.renderStudioHtml(url, { settingsBody: parts.body, settingsScript: parts.script });
    });
    return;
  }

  // Templates / library / settings: customer-only screens and API.
  // The Studio is the single editor now; these old pages redirect into it so
  // existing links keep working without a second parallel UI.
  if (pathname === '/dashboard/templates' && req.method === 'GET') {
    redirect(res, '/dashboard/studio?section=templates');
    return;
  }
  if (pathname === '/dashboard/library' && req.method === 'GET') {
    redirect(res, '/dashboard/studio?section=templates&filter=mine');
    return;
  }
  if (pathname === '/dashboard/settings' && req.method === 'GET') {
    redirect(res, '/dashboard/studio?section=settings');
    return;
  }
  if (pathname === '/dashboard/api/templates' && req.method === 'GET') {
    handleTemplatesList(req, res);
    return;
  }
  const templateMatch = req.method === 'POST' && /^\/dashboard\/api\/templates\/([^/]+)\/(claim|apply)$/.exec(pathname);
  if (templateMatch) {
    handleTemplateAction(req, res, decodeURIComponent(templateMatch[1]), templateMatch[2]);
    return;
  }
  const widgetSettingsMatch = (req.method === 'GET' || req.method === 'POST') && /^\/dashboard\/api\/widgets\/([^/]+)\/settings$/.exec(pathname);
  if (widgetSettingsMatch) {
    handleWidgetSettings(req, res, decodeURIComponent(widgetSettingsMatch[1]));
    return;
  }
  const flaggedMatch = req.method === 'GET' && /^\/dashboard\/api\/widgets\/([^/]+)\/flagged-feedback$/.exec(pathname);
  if (flaggedMatch) {
    handleWidgetFeedback(req, res, decodeURIComponent(flaggedMatch[1]));
    return;
  }
  const reviewMatch = req.method === 'POST' && /^\/api\/feedback\/([^/]+)\/review$/.exec(pathname);
  if (reviewMatch) {
    handleFeedbackReview(req, res, decodeURIComponent(reviewMatch[1]));
    return;
  }
  if (pathname === '/dashboard/layouts' && req.method === 'GET') {
    redirect(res, '/dashboard/studio?section=layouts');
    return;
  }
  const customizeMatch = req.method === 'GET' && /^\/dashboard\/customize\/(text|position|theme|colors)$/.exec(pathname);
  if (customizeMatch) {
    const section = customizeMatch[1];
    const target = { text: 'content', position: 'position', theme: 'appearance', colors: 'appearance' }[section] || 'content';
    redirect(res, '/dashboard/studio?section=' + target);
    return;
  }

  // Public React pages (served from the committed build in public/app), with
  // the server-rendered HTML as a no-build fallback.
  if (pathname.startsWith('/app/')) { servePublicAppAsset(req, res, pathname); return; }
  if (pathname === '/pricing' && req.method === 'GET') {
    if (!servePublicApp(req, res)) sendText(res, 200, renderPricingHtml(), 'text/html; charset=utf-8');
    return;
  }
  if (pathname === '/marketing' && req.method === 'GET') {
    if (!servePublicApp(req, res)) handleMarketing(req, res);
    return;
  }
  if (req.method === 'GET' && (pathname === '/login' || pathname === '/signup')) {
    if (!servePublicApp(req, res)) sendText(res, 200, renderAuthHtml(pathname === '/signup' ? 'signup' : 'login'), 'text/html; charset=utf-8');
    return;
  }

  // Customer accounts, fake checkout, entitlements, subscription management.
  if (pathname === '/auth/signup' && req.method === 'POST') { handleAuthSignup(req, res); return; }
  if (pathname === '/auth/login' && req.method === 'POST') { handleAuthLogin(req, res); return; }
  if (pathname === '/auth/logout' && req.method === 'POST') { handleAuthLogout(req, res); return; }
  if (pathname === '/api/me' && req.method === 'GET') { handleApiMe(req, res); return; }
  if (pathname === '/api/checkout' && req.method === 'POST') { handleCheckout(req, res); return; }
  if (pathname === '/api/subscription' && req.method === 'GET') { handleSubscriptionGet(req, res); return; }
  if (pathname === '/api/subscription/cancel' && req.method === 'POST') { handleSubscriptionCancel(req, res); return; }
  if (pathname === '/api/subscription/resume' && req.method === 'POST') { handleSubscriptionResume(req, res); return; }
  if (pathname === '/api/subscription/payment-method' && req.method === 'POST') { handleSubscriptionPaymentMethod(req, res); return; }
  if (pathname === '/api/widgets' && req.method === 'POST') { handleCustomerCreateWidget(req, res); return; }
  if (pathname === '/api/page-styles' && (req.method === 'GET' || req.method === 'POST')) { handlePageStyles(req, res, url); return; }
  if (pathname === '/api/resolve-page-style' && req.method === 'GET') { handleResolvePageStyle(res, url); return; }
  if (pathname === '/api/seen-pages' && req.method === 'GET') { handleSeenPages(req, res, url); return; }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    // The public entry point is the product page, not a plain-text route dump.
    // The machine-readable route list still lives at /health.
    if (!servePublicApp(req, res)) sendText(res, 200, renderMarketingHtml(), 'text/html; charset=utf-8');
    return;
  }

  sendText(res, 404, `Not found: ${pathname}`);
});

// Load the response cache before serving, then start listening.
loadCache();
if (ANALYTICS_ENABLED) {
  loadAnalyticsWidgets();
  // Retention: prune on startup (done above) and hourly, never blocking requests.
  setInterval(() => {
    analytics.pruneEvents(ANALYTICS_PATHS.eventsFile, ANALYTICS_RETENTION_DAYS).catch(() => {});
  }, 60 * 60 * 1000).unref();
}

// Only start listening once every route is registered above.
server.listen(PORT, HOST, () => {
  const mode = hasKey() ? `AI mode (models: ${MODELS.join(', ')})` : 'FALLBACK mode (no GEMINI_API_KEY set)';
  console.log(`[server] listening on http://${HOST}:${PORT}`);
  console.log(`[server] widget:  <script src="http://${HOST}:${PORT}/widget.js"></script>`);
  console.log(`[server] mode:    ${mode}`);
  console.log(`[server] limits:  ${RATE_LIMIT} req / ${RATE_WINDOW_MS / 1000}s per IP`);
  console.log(`[server] origins: ${describeAllowedOrigins(ALLOWED_ORIGINS)}`);
  if (ALLOWED_ORIGINS.allowAll) {
    console.warn('[server] ALLOWED_ORIGINS is unset: every origin may call /api/*. Set it in production.');
  }
  if (!envInfo.found) console.warn(`[server] no .env found at ${path.join(ROOT, '.env')}`);
  else console.log(`[server] .env loaded (${envInfo.keys.join(', ')})`);
  if (!hasKey()) console.warn('[server] set GEMINI_API_KEY in .env for real AI answers');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n[server] ${signal} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2_000).unref();
  });
}

module.exports = server;

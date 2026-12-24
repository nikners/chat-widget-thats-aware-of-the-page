'use strict';

/**
 * Widget registry + analytics event store (zero dependencies).
 *
 * Storage is append-only JSONL, matching lib/feedback.js: no native modules,
 * trivially inspectable, crash-tolerant-ish (a torn last line is skipped on
 * read). Two logical "tables" in one directory:
 *
 *   widgets.jsonl    one row per embed: id, hash of the embed key, allowed
 *                    origins, owner, status, timestamps. The embed key itself
 *                    is never stored — only its SHA-256.
 *   events.jsonl     one row per chat/suggest/feedback request: ids, route,
 *                    status, duration, optional feedback rating and hashes.
 *
 * Privacy by construction: the event builder whitelists its fields, so it is
 * impossible to accidentally persist message text, a client IP, the embed key
 * or a session id. Session ids and page urls are stored only as HMAC/SHA-256
 * digests (see sessionHash/pageHash) so conversations and active pages can be
 * counted without retaining identifiers.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, randomUUID, createHash, createHmac } = require('node:crypto');
const { safeEqual } = require('./admin');

const WIDGET_ID_RE = /^w_[0-9a-f]{24,64}$/;
const EVENT_TYPES = new Set(['chat', 'suggest', 'feedback']);
const RATINGS = new Set(['up', 'down']);
const WIDGET_STATUSES = new Set(['active', 'suspended', 'revoked']);
const MAX_ORIGINS = 50;
const MAX_ORIGIN_CHARS = 200;

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

function sha256Hex(value) {
  return createHash('sha256').update(String(value === null || value === undefined ? '' : value), 'utf8').digest('hex');
}

/** HMAC digest for pseudonymous ids; the secret never leaves the server. */
function hmacHex(value, secret) {
  return createHmac('sha256', String(secret || '')).update(String(value || ''), 'utf8').digest('hex');
}

/** Short digest for storage fields (still not reversible to the input). */
function shortDigest(value) {
  return sha256Hex(value).slice(0, 32);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function isHttpOrigin(value) {
  try {
    const url = new URL(String(value));
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.pathname === '/' && url.search === '' && url.hash === '';
  } catch {
    return false;
  }
}

function normalizeOrigins(list) {
  if (!Array.isArray(list)) return { error: '"allowedOrigins" must be an array' };
  if (list.length > MAX_ORIGINS) return { error: `"allowedOrigins" accepts at most ${MAX_ORIGINS} entries` };
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string') return { error: '"allowedOrigins" entries must be strings' };
    const value = raw.trim();
    if (!value) continue;
    if (value.length > MAX_ORIGIN_CHARS || !isHttpOrigin(value)) {
      return { error: `"allowedOrigins" entry is not an origin: ${value.slice(0, 60)}` };
    }
    const normalized = value.toLowerCase();
    if (!out.includes(normalized)) out.push(normalized);
  }
  return { value: out };
}

function isValidWidgetId(widgetId) {
  return typeof widgetId === 'string' && WIDGET_ID_RE.test(widgetId);
}

function normalizeOwner(owner) {
  if (!owner || typeof owner !== 'object' || Array.isArray(owner)) return { error: '"owner" is required' };
  const id = typeof owner.id === 'string' ? owner.id.trim() : '';
  if (!id || id.length > 100) return { error: '"owner.id" must be a string up to 100 characters' };
  const type = owner.type === 'account' ? 'account' : 'user';
  return { value: { id, type } };
}

function validateWidgetInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'request body must be a JSON object' };
  }
  const owner = normalizeOwner(body.owner);
  if (owner.error) return { error: owner.error };

  const origins = normalizeOrigins(body.allowedOrigins);
  if (origins.error) return { error: origins.error };

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  if (body.name !== undefined && !name) return { error: '"name" must be a non-empty string' };

  const status = body.status === undefined ? 'active' : body.status;
  if (!WIDGET_STATUSES.has(status)) return { error: '"status" must be "active", "suspended" or "revoked"' };

  return { value: { name, allowedOrigins: origins.value, owner: owner.value, status } };
}

function validateEventInput(event) {
  if (!event || typeof event !== 'object') return { error: 'event must be an object' };
  if (!EVENT_TYPES.has(event.eventType)) return { error: '"eventType" must be chat, suggest or feedback' };
  if (event.widgetId !== null && event.widgetId !== undefined && !isValidWidgetId(event.widgetId)) {
    return { error: '"widgetId" is malformed' };
  }
  if (typeof event.route !== 'string' || !event.route || event.route.length > 200) {
    return { error: '"route" is required (max 200 chars)' };
  }
  if (!Number.isFinite(event.durationMs) || event.durationMs < 0) {
    return { error: '"durationMs" must be a non-negative number' };
  }
  if (event.status !== null && event.status !== undefined && (!Number.isFinite(event.status) || event.status < 100 || event.status > 599)) {
    return { error: '"status" must be an HTTP status code' };
  }
  if (event.feedbackRating !== null && event.feedbackRating !== undefined && !RATINGS.has(event.feedbackRating)) {
    return { error: '"feedbackRating" must be "up" or "down"' };
  }
  for (const key of ['message', 'content', 'text', 'ip', 'clientIp', 'embedKey', 'secret', 'apiKey']) {
    if (event[key] !== undefined && event[key] !== null) return { error: `event field "${key}" is not permitted` };
  }
  return { value: event };
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function defaultPaths(dir) {
  const base = dir || path.join(__dirname, '..', 'data');
  return {
    widgetsFile: path.join(base, 'widgets.jsonl'),
    eventsFile: path.join(base, 'analytics-events.jsonl'),
  };
}

function appendJsonl(file, record) {
  return fsp.mkdir(path.dirname(file), { recursive: true })
    .then(() => fsp.appendFile(file, JSON.stringify(record) + '\n', 'utf8'));
}

function readJsonl(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && (err.code === 'ENOENT')) return [];
    throw err;
  }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') out.push(parsed);
    } catch {
      // Torn final line after a crash: skip it rather than fail the read.
    }
  }
  return out;
}

/**
   * Rewrite the whole JSONL log atomically (tmp + rename). Used by rotation so
   * the widget row's new embedKeyHash takes effect immediately; the log stays
   * append-only in spirit but a full rewrite is atomic and safe here because
   * it is an explicit, single-writer administrative operation.
   */
  function writeJsonl(file, rows) {
    const payload = rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : '');
    return fsp.mkdir(path.dirname(file), { recursive: true })
      .then(() => fsp.writeFile(file + '.tmp', payload, 'utf8'))
      .then(() => fsp.rename(file + '.tmp', file));
  }

  /**
   * Append-only logs keep one row per change (e.g. embed-key rotation). These
   * helpers resolve to the LAST row for an id, which is the effective state.
   */
  function latestWidget(widgets, id) {
    let found = null;
    for (const widget of widgets) {
      if (widget && widget.id === id) found = widget;
    }
    return found;
  }

  function latestWidgets(widgets) {
    const byId = new Map();
    for (const widget of widgets) {
      if (widget && widget.id) byId.set(widget.id, widget);
    }
    return [...byId.values()];
  }

  /**
   * Issue a new embed key for an existing widget, returning the plaintext key
   * exactly once. The row keeps its id/owner/origins/status; only the key hash
   * and updatedAt change, so the previous key stops verifying immediately.
   */
  function rotateEmbedKey(widget) {
    if (!widget || !widget.id) return { error: 'widget required' };
    const embedKey = randomBytes(32).toString('base64url');
    return {
      widget: { ...widget, embedKeyHash: sha256Hex(embedKey), updatedAt: new Date().toISOString() },
      embedKey,
    };
  }

  function createWidget({ name, allowedOrigins, owner, status } = {}, { now, ownerUserId } = {}) {
  const validation = validateWidgetInput({ name, allowedOrigins, owner, status });
  if (validation.error) return { error: validation.error };

  const embedKey = randomBytes(32).toString('base64url');
  const ownerToken = randomBytes(32).toString('base64url');
  const timestamp = (now || new Date()).toISOString();

  const widget = {
    id: 'w_' + randomBytes(12).toString('hex'),
    name: validation.value.name,
    embedKeyHash: sha256Hex(embedKey),
    ownerTokenHash: sha256Hex(ownerToken),
    allowedOrigins: validation.value.allowedOrigins,
    owner: validation.value.owner,
    status: validation.value.status,
    ...(ownerUserId ? { ownerUserId } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  // The plaintext keys are returned exactly once, at registration time.
  return { widget, embedKey, ownerToken };
}

function verifyWidget(widgets, { widgetId, embedKey, origin } = {}) {
  if (!isValidWidgetId(widgetId)) return { ok: false, status: 404, reason: 'unknown widget' };
  const widget = widgets.find((w) => w.id === widgetId);
  if (!widget) return { ok: false, status: 404, reason: 'unknown widget' };
  if (widget.status !== 'active') return { ok: false, status: 403, reason: `widget is ${widget.status}` };
  if (!embedKey) return { ok: false, status: 401, reason: 'embed key required' };
  if (!safeEqual(sha256Hex(embedKey), widget.embedKeyHash)) {
    return { ok: false, status: 403, reason: 'bad embed key' };
  }
  if (Array.isArray(widget.allowedOrigins) && widget.allowedOrigins.length && origin) {
    let normalized = null;
    try {
      const url = new URL(String(origin));
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        normalized = `${url.protocol}//${url.host}`.toLowerCase();
      }
    } catch { /* fall through to deny */ }
    // A missing Origin (curl, server-to-server) still requires the embed key;
    // the allowlist is defence in depth for browsers.
    if (!normalized || !widget.allowedOrigins.includes(normalized)) {
      return { ok: false, status: 403, reason: 'origin not allowed for this widget' };
    }
  }
  return { ok: true, status: 200, widget };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * Build and append one event. The object is constructed from a fixed whitelist,
 * so callers cannot smuggle message text, IPs or keys into the log even if they
 * pass them in.
 */
function recordEvent(input, { file, now } = {}) {
  const validation = validateEventInput({
    widgetId: input.widgetId || null,
    eventType: input.eventType,
    route: input.route,
    status: input.status === undefined ? 200 : input.status,
    durationMs: input.durationMs === undefined ? 0 : Math.max(0, Math.round(Number(input.durationMs) || 0)),
    feedbackRating: input.feedbackRating || null,
    fallback: Boolean(input.fallback),
    sessionHash: input.sessionHash || null,
    pageHash: input.pageHash || null,
  });
  if (validation.error) return { error: validation.error };

  const event = {
    id: input.id || randomUUID(),
    widgetId: validation.value.widgetId,
    eventType: validation.value.eventType,
    route: validation.value.route,
    status: validation.value.status,
    durationMs: validation.value.durationMs,
    createdAt: input.createdAt || (now || new Date()).toISOString(),
    feedbackRating: validation.value.feedbackRating,
    fallback: validation.value.fallback,
    sessionHash: validation.value.sessionHash,
    pageHash: validation.value.pageHash,
  };

  return appendJsonl(file, event).then(() => ({ event }), (err) => ({ error: err.message }));
}

// ---------------------------------------------------------------------------
// Summary (pure over an event array, so it is unit-testable without I/O)
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_LIMIT = 10;

function computeSummary(events, widgetId, { from, to } = {}) {
  const fromMs = from ? Date.parse(from) : NaN;
  const toMs = to ? Date.parse(to) : NaN;

  const scoped = events.filter((e) => {
    if (e.widgetId !== widgetId) return false;
    const ms = Date.parse(e.createdAt);
    if (Number.isNaN(ms)) return false;
    if (!Number.isNaN(fromMs) && ms < fromMs) return false;
    if (!Number.isNaN(toMs) && ms > toMs) return false;
    return true;
  });

  const chats = scoped.filter((e) => e.eventType === 'chat');
  const feedbacks = scoped.filter((e) => e.eventType === 'feedback');
  const durations = chats.map((e) => e.durationMs).filter((n) => Number.isFinite(n));

  const up = feedbacks.filter((e) => e.feedbackRating === 'up').length;
  const down = feedbacks.filter((e) => e.feedbackRating === 'down').length;
  const votes = up + down;

  const pages = new Map();
  for (const e of scoped) {
    if (!e.pageHash) continue;
    const entry = pages.get(e.pageHash) || { hash: e.pageHash, count: 0, lastSeen: e.createdAt };
    entry.count += 1;
    if (e.createdAt > entry.lastSeen) entry.lastSeen = e.createdAt;
    pages.set(e.pageHash, entry);
  }
  const pageList = [...pages.values()].sort((a, b) => b.count - a.count || a.lastSeen.localeCompare(b.lastSeen)).slice(0, DEFAULT_PAGE_LIMIT);

  // Additive per-day series (UTC days, zero-filled across the selected
  // range). Existing fields are unchanged; consumers that ignore `daily`
  // keep working.
  const daily = computeDaily(scoped, fromMs, toMs);

  return {
    widgetId,
    range: {
      from: from || null,
      to: to || null,
      windowMs: Number.isFinite(fromMs) && Number.isFinite(toMs) ? Math.max(0, toMs - fromMs) : null,
    },
    totals: {
      events: scoped.length,
      conversations: new Set(chats.map((e) => e.sessionHash).filter(Boolean)).size,
      messages: chats.length,
      suggests: scoped.filter((e) => e.eventType === 'suggest').length,
      feedbacks: feedbacks.length,
    },
    timing: {
      samples: durations.length,
      avgMs: durations.length ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10 : null,
      maxMs: durations.length ? Math.max(...durations) : null,
    },
    errors: {
      server: scoped.filter((e) => Number.isFinite(e.status) && e.status >= 500).length,
      client: scoped.filter((e) => Number.isFinite(e.status) && e.status >= 400 && e.status < 500).length,
    },
    fallbacks: scoped.filter((e) => e.fallback === true).length,
    feedback: {
      up,
      down,
      total: votes,
      helpfulRate: votes ? Number((up / votes).toFixed(3)) : null,
    },
    pages: pageList,
    daily,
  };
}

const DAY_MS = 86_400_000;
const MAX_DAILY_DAYS = 366;

function utcDayStart(ms) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function computeDaily(scoped, fromMs, toMs) {
  let startMs = Number.isFinite(fromMs) ? utcDayStart(fromMs) : NaN;
  let endMs = Number.isFinite(toMs) ? utcDayStart(toMs) : NaN;
  if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
    if (endMs < startMs) return [];
  } else if (scoped.length) {
    let min = Infinity, max = -Infinity;
    for (const e of scoped) {
      const ms = Date.parse(e.createdAt);
      if (ms < min) min = ms;
      if (ms > max) max = ms;
    }
    if (!Number.isFinite(min)) return [];
    if (!Number.isFinite(startMs)) startMs = utcDayStart(min);
    if (!Number.isFinite(endMs)) endMs = utcDayStart(max);
    if (endMs < startMs) return [];
  } else {
    return [];
  }
  const days = Math.floor((endMs - startMs) / DAY_MS) + 1;
  if (days > MAX_DAILY_DAYS) return [];
  const byDay = new Map();
  for (let i = 0; i < days; i++) {
    const date = new Date(startMs + i * DAY_MS).toISOString().slice(0, 10);
    byDay.set(date, { date, sessions: new Set(), messages: 0, feedbackUp: 0, feedbackDown: 0 });
  }
  for (const e of scoped) {
    const date = new Date(Date.parse(e.createdAt)).toISOString().slice(0, 10);
    const row = byDay.get(date);
    if (!row) continue;
    if (e.eventType === 'chat') {
      row.messages += 1;
      if (e.sessionHash) row.sessions.add(e.sessionHash);
    } else if (e.eventType === 'feedback') {
      if (e.feedbackRating === 'up') row.feedbackUp += 1;
      else if (e.feedbackRating === 'down') row.feedbackDown += 1;
    }
  }
  return [...byDay.values()].map((r) => ({
    date: r.date, conversations: r.sessions.size, messages: r.messages,
    feedbackUp: r.feedbackUp, feedbackDown: r.feedbackDown,
  }));
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

/** Drop events older than `retentionDays` (and matching widgetId when given). */
function pruneEvents(file, retentionDays, { now } = {}) {
  const reference = now ? Date.parse(now) : Date.now();
  const cutoff = reference - retentionDays * 86_400_000;
  const events = readJsonl(file);
  if (!events.length) return Promise.resolve(0);
  const kept = events.filter((e) => Date.parse(e.createdAt) >= cutoff);
  if (kept.length === events.length) return Promise.resolve(0);
  return fsp.writeFile(file, kept.map((e) => JSON.stringify(e)).join('\n') + (kept.length ? '\n' : ''), 'utf8')
    .then(() => events.length - kept.length, () => 0);
}

module.exports = {
  WIDGET_ID_RE,
  EVENT_TYPES,
  WIDGET_STATUSES,
  sha256Hex,
  hmacHex,
  shortDigest,
  validateWidgetInput,
  validateEventInput,
  createWidget,
  verifyWidget,
  isValidWidgetId,
  recordEvent,
  appendJsonl,
  writeJsonl,
  readJsonl,
  latestWidget,
  latestWidgets,
  rotateEmbedKey,
  computeSummary,
  computeDaily,
  pruneEvents,
  defaultPaths,
};
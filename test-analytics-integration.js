/* Integration tests for the analytics foundation, with an isolated data dir
 * per server instance. Spawns real server.js processes and drives them over
 * HTTP, so this exercises routing, attribution, auth and storage end to end.
 * No model calls: the test server runs without GEMINI_API_KEY, so chats use
 * the offline fallback.
 *
 * Run: node test-analytics-integration.js
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = __dirname;
const ADMIN_TOKEN = 'test-admin-token';
const WIDGET_ADMIN_TOKEN = 'test-widget-admin';

let pass = 0;
let fail = 0;
function check(label, ok, detail) {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}  ${detail || ''}`);
  }
}

function request(port, method, pathname, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(
      { host: '127.0.0.1', port, method, path: pathname, headers: { 'Content-Type': 'application/json', ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}), ...headers } },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let parsed = null;
          try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = raw; }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function waitForHealth(port, child, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`);
    try {
      const res = await request(port, 'GET', '/health');
      if (res.status === 200) return res.body;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become healthy');
}

function startServer({ dir, mode, port }) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      ANALYTICS_MODE: mode,
      ANALYTICS_DIR: dir,
      ADMIN_TOKEN,
      WIDGET_ADMIN_TOKEN,
      ALLOWED_ORIGINS: '*',
      GEMINI_API_KEY: '', // force offline fallback so tests need no quota
      RATE_LIMIT: '100000',
      FEEDBACK_RATE_LIMIT: '100000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => process.stderr.write(d));
  return child;
}

function stopServer(child) {
  if (child.exitCode === null) child.kill('SIGTERM');
}

async function main() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'analytics-it-'));
  const port = 3411;

  // -------------------------------------------------------------------------
  // Demo mode: unattributed allowed, attributed works, bad attribution rejected
  // -------------------------------------------------------------------------
  console.log('\ndemo mode');
  const demoDir = path.join(baseDir, 'demo');
  const demo = startServer({ dir: demoDir, mode: 'demo', port });
  let health;
  try {
    health = await waitForHealth(port, demo);
    check('server healthy with analytics enabled', health.analytics && health.analytics.enabled === true, JSON.stringify(health.analytics));

    // Register a widget (admin only).
    const created = await request(port, 'POST', '/api/analytics/widgets', {
      name: 'Test embed',
      allowedOrigins: ['http://127.0.0.1:3411'],
      owner: { id: 'user_42', type: 'user' },
    }, { 'x-admin-token': ADMIN_TOKEN });
    check('widget creation returns keys once', created.status === 201 && created.body.embedKey && created.body.ownerToken, JSON.stringify(created.body).slice(0, 120));
    check('widget creation hides secrets in widget object', !JSON.stringify(created.body.widget).includes(created.body.embedKey), '');
    const widgetId = created.body.widget.id;
    const embedKey = created.body.embedKey;
    const ownerToken = created.body.ownerToken;

    // Unauthenticated widget creation rejected.
    const anonCreate = await request(port, 'POST', '/api/analytics/widgets', { name: 'X', allowedOrigins: [], owner: { id: 'u' } });
    check('widget creation requires admin', anonCreate.status === 403, String(anonCreate.status));

    // Valid attribution: chat records an attributed event.
    const chat = await request(port, 'POST', '/api/chat', {
      message: 'what is the airspeed velocity?',
      pageContext: { url: 'http://127.0.0.1:3411/page', title: 'Test', mainContent: 'Some page body text that is long enough to be valid.' },
      sessionId: 'session-abc',
      widgetId,
      embedKey,
    });
    check('chat with valid attribution succeeds', chat.status === 200, JSON.stringify(chat.body).slice(0, 120));

    // Wrong embed key rejected.
    const badKey = await request(port, 'POST', '/api/chat', {
      message: 'hi', pageContext: { url: 'http://127.0.0.1:3411/page', mainContent: 'body body body' },
      widgetId, embedKey: 'wrong-key',
    });
    check('wrong embed key rejected 403', badKey.status === 403, String(badKey.status));

    // Unknown widget rejected.
    const unknown = await request(port, 'POST', '/api/chat', {
      message: 'hi', pageContext: { url: 'http://127.0.0.1:3411/page', mainContent: 'body body body' },
      widgetId: 'w_' + 'b'.repeat(24), embedKey,
    });
    check('unknown widget rejected 404', unknown.status === 404, String(unknown.status));

    // Disallowed origin rejected.
    const wrongOrigin = await request(port, 'POST', '/api/chat', {
      message: 'hi', pageContext: { url: 'http://127.0.0.1:3411/page', mainContent: 'body body body' },
      widgetId, embedKey,
    }, { Origin: 'https://evil.example' });
    check('disallowed origin rejected 403', wrongOrigin.status === 403, String(wrongOrigin.status));

    // Suggest and feedback also attributed.
    const suggest = await request(port, 'POST', '/api/suggest', {
      pageContext: { url: 'http://127.0.0.1:3411/page', title: 'Test', mainContent: 'Headings: Features | Prices\n\nA cheap widget costs $5. Another costs $10.' },
      widgetId, embedKey,
    });
    check('suggest with valid attribution succeeds', suggest.status === 200, String(suggest.status));

    const fb = await request(port, 'POST', '/api/feedback', {
      rating: 'up', pageUrl: 'http://127.0.0.1:3411/page', widgetId, embedKey,
    });
    check('feedback with valid attribution accepted', fb.status === 202, String(fb.status));

    // Summary without credentials rejected.
    const sumAnon = await request(port, 'GET', `/api/analytics/widgets/${widgetId}/summary`);
    check('summary unauthenticated rejected 401', sumAnon.status === 401, String(sumAnon.status));

    // Summary with wrong owner token rejected.
    const sumBadOwner = await request(port, 'GET', `/api/analytics/widgets/${widgetId}/summary`, null, { 'x-owner-token': 'nope' });
    check('summary wrong owner token rejected 403', sumBadOwner.status === 403, String(sumBadOwner.status));

    // Summary with owner token works and is scoped.
    const sum = await request(port, 'GET', `/api/analytics/widgets/${widgetId}/summary`, null, { 'x-owner-token': ownerToken });
    check('summary with owner token works', sum.status === 200, JSON.stringify(sum.body).slice(0, 120));
    const s = sum.body;
    check('summary counts chats/messages', s.totals.messages === 1 && s.totals.events === 3, JSON.stringify(s.totals));
    check('summary counts feedback up/down', s.feedback.up === 1 && s.feedback.down === 0, JSON.stringify(s.feedback));
    check('summary includes timings', s.timing.samples === 1 && typeof s.timing.avgMs === 'number', JSON.stringify(s.timing));
    check('summary includes pages by hash', Array.isArray(s.pages) && s.pages.length >= 1 && /^[0-9a-f]{32}$/.test(s.pages[0].hash), JSON.stringify(s.pages));

    // Privacy: no message text, no raw url, no ip anywhere in the summary or store.
    const summaryJson = JSON.stringify(s);
    check('summary contains no message text', !summaryJson.includes('airspeed velocity'), '');
    check('summary contains no raw page url', !summaryJson.includes('127.0.0.1:3411/page'), '');
    const eventsRaw = fs.readFileSync(path.join(demoDir, 'analytics-events.jsonl'), 'utf8');
    check('event log contains no message text', !eventsRaw.includes('airspeed velocity'), '');
    check('event log contains no raw page url', !eventsRaw.includes('127.0.0.1:3411/page'), '');
    check('event log contains no client ip', !/127\.0\.0\.1/.test(eventsRaw), '');
    check('event log has no embed key', !eventsRaw.includes(embedKey), '');
    check('event log has no widget secret/owner token', !eventsRaw.includes(ownerToken), '');

    // Date range filtering on the summary.
    const ranged = await request(port, 'GET', `/api/analytics/widgets/${widgetId}/summary?from=2030-01-01T00:00:00.000Z&to=2030-01-02T00:00:00.000Z`, null, { 'x-owner-token': ownerToken });
    check('summary future range is empty', ranged.status === 200 && ranged.body.totals.events === 0, JSON.stringify(ranged.body.totals));
    const badRange = await request(port, 'GET', `/api/analytics/widgets/${widgetId}/summary?from=2030-01-02T00:00:00.000Z&to=2030-01-01T00:00:00.000Z`, null, { 'x-owner-token': ownerToken });
    check('summary inverted range rejected 400', badRange.status === 400, String(badRange.status));

    // Unknown widget summary 404 even with admin token.
    const sumUnknown = await request(port, 'GET', `/api/analytics/widgets/w_${'c'.repeat(24)}/summary`, null, { 'x-admin-token': ADMIN_TOKEN });
    check('summary unknown widget 404', sumUnknown.status === 404, String(sumUnknown.status));
  } finally {
    stopServer(demo);
  }

  // -------------------------------------------------------------------------
  // Live mode: widgetId required
  // -------------------------------------------------------------------------
  console.log('\nlive mode');
  const livePort = 3412;
  const live = startServer({ dir: path.join(baseDir, 'live'), mode: 'live', port: livePort });
  try {
    await waitForHealth(livePort, live);
    const noWidget = await request(livePort, 'POST', '/api/chat', {
      message: 'hi', pageContext: { url: 'http://127.0.0.1:3412/page', mainContent: 'body body body' },
    });
    check('live chat without widgetId rejected 401', noWidget.status === 401, String(noWidget.status));

    const created = await request(livePort, 'POST', '/api/analytics/widgets', {
      name: 'Live embed', allowedOrigins: ['http://127.0.0.1:3412'], owner: { id: 'account_7', type: 'account' },
    }, { 'x-admin-token': WIDGET_ADMIN_TOKEN });
    check('live widget creation with widget-admin token', created.status === 201, String(created.status));
    const liveWidgetId = created.body.widget.id;
    const liveKey = created.body.embedKey;

    const ok = await request(livePort, 'POST', '/api/chat', {
      message: 'hello', pageContext: { url: 'http://127.0.0.1:3412/page', mainContent: 'body body body' },
      widgetId: liveWidgetId, embedKey: liveKey,
    });
    check('live chat with valid attribution succeeds', ok.status === 200, String(ok.status));

    const badKey = await request(livePort, 'POST', '/api/chat', {
      message: 'hello', pageContext: { url: 'http://127.0.0.1:3412/page', mainContent: 'body body body' },
      widgetId: liveWidgetId, embedKey: 'nope',
    });
    check('live chat with bad key rejected 403', badKey.status === 403, String(badKey.status));

    // Off mode: unchanged behaviour, no analytics endpoint.
    const offPort = 3413;
    const off = startServer({ dir: path.join(baseDir, 'off'), mode: 'off', port: offPort });
    try {
      await waitForHealth(offPort, off);
      const offChat = await request(offPort, 'POST', '/api/chat', {
        message: 'hi', pageContext: { url: 'http://127.0.0.1:3413/page', mainContent: 'body body body' },
      });
      check('off mode chat works without widget attribution', offChat.status === 200, String(offChat.status));
      const offSummary = await request(offPort, 'GET', '/api/analytics/widgets/w_xyz/summary');
      check('off mode summary disabled 404', offSummary.status === 404, String(offSummary.status));
      const offCreate = await request(offPort, 'POST', '/api/analytics/widgets', { name: 'X', allowedOrigins: [], owner: { id: 'u' } }, { 'x-admin-token': ADMIN_TOKEN });
      check('off mode widget creation disabled 404', offCreate.status === 404, String(offCreate.status));
    } finally {
      stopServer(off);
    }
  } finally {
    stopServer(live);
  }

  // Re-check off-mode health cleanly.
  {
    const offPort = 3414;
    const off = startServer({ dir: path.join(baseDir, 'off2'), mode: 'off', port: offPort });
    try {
      const h = await waitForHealth(offPort, off);
      check('off mode health reports analytics disabled', h.analytics && h.analytics.enabled === false, JSON.stringify(h.analytics));
    } finally {
      stopServer(off);
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('integration harness error:', err);
  process.exit(1);
});
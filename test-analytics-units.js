/* Unit tests for the analytics store: schema/validation, attribution,
 * summary math, and retention. No server, no network.
 * Run: node test-analytics-units.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const store = require('./lib/analytics-store');

let pass = 0;
let fail = 0;
const tests = [];
function check(label, fn) {
  tests.push([label, fn]);
}

async function run() {
  for (const [label, fn] of tests) {
    try {
      await fn();
      pass += 1;
      console.log(`  ok   ${label}`);
    } catch (err) {
      fail += 1;
      console.log(`  FAIL ${label}\n       ${err.message}`);
    }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'analytics-units-'));
const widgetsFile = path.join(tmp, 'widgets.jsonl');
const eventsFile = path.join(tmp, 'events.jsonl');

function seedWidget(overrides = {}) {
  const created = store.createWidget(
    {
      name: 'Test widget',
      allowedOrigins: ['https://shop.example.com'],
      owner: { id: 'user_1', type: 'user' },
      ...overrides,
    },
    { now: new Date('2026-01-01T00:00:00.000Z') }
  );
  if (created.error) throw new Error(created.error);
  fs.appendFileSync(widgetsFile, JSON.stringify(created.widget) + '\n');
  return created;
}

function event(overrides = {}) {
  return {
    id: 'e1',
widgetId: 'w_' + 'a'.repeat(24),
    eventType: 'chat',
    route: '/api/chat',
    status: 200,
    durationMs: 100,
    createdAt: '2026-01-02T00:00:00.000Z',
    feedbackRating: null,
    fallback: false,
    sessionHash: null,
    pageHash: null,
    ...overrides,
  };
}

console.log('\nwidget schema');
check('createWidget returns plaintext keys exactly once', () => {
  const created = store.createWidget(
    { name: 'X', allowedOrigins: ['https://a.example'], owner: { id: 'u1' } },
    { now: new Date() }
  );
  assert.equal(created.embedKey.length > 20, true);
  assert.equal(created.ownerToken.length > 20, true);
  assert.equal(created.widget.embedKeyHash !== created.embedKey, true);
  assert.equal(created.widget.embedKey, undefined);
  assert.equal(created.widget.ownerTokenHash !== created.ownerToken, true);
  assert.equal(created.widget.ownerToken, undefined);
});
check('embed key is stored only as a SHA-256 hash', () => {
  const created = store.createWidget({ name: 'X', allowedOrigins: [], owner: { id: 'u1' } });
  assert.equal(created.widget.embedKeyHash, store.sha256Hex(created.embedKey));
});
check('invalid origins rejected', () => {
  const bad = store.createWidget({ name: 'X', allowedOrigins: ['not a url', 'javascript:alert(1)'], owner: { id: 'u1' } });
  assert.equal(bad.error !== undefined, true);
});
check('too many origins rejected', () => {
  const many = Array.from({ length: 51 }, (_, i) => `https://a${i}.example`);
  const bad = store.createWidget({ name: 'X', allowedOrigins: many, owner: { id: 'u1' } });
  assert.equal(bad.error !== undefined, true);
});
check('duplicate origins normalized/deduped', () => {
  const created = store.createWidget(
    { name: 'X', allowedOrigins: ['https://A.example', 'https://a.example'], owner: { id: 'u1' } }
  );
  assert.deepEqual(created.widget.allowedOrigins, ['https://a.example']);
});
check('bad status rejected', () => {
  const bad = store.createWidget({ name: 'X', allowedOrigins: [], owner: { id: 'u1' }, status: 'nope' });
  assert.equal(bad.error !== undefined, true);
});
check('owner required', () => {
  const bad = store.createWidget({ name: 'X', allowedOrigins: [] });
  assert.equal(bad.error !== undefined, true);
});
check('widget id format', () => {
  const created = store.createWidget({ name: 'X', allowedOrigins: [], owner: { id: 'u1' } });
  assert.equal(store.WIDGET_ID_RE.test(created.widget.id), true);
});

console.log('\nattribution');
check('valid widget/key/origin verified', () => {
  const created = seedWidget();
  const result = store.verifyWidget([created.widget], {
    widgetId: created.widget.id,
    embedKey: created.embedKey,
    origin: 'https://shop.example.com/page',
  });
  assert.equal(result.ok, true);
  assert.equal(result.widget.id, created.widget.id);
});
check('wrong embed key rejected 403', () => {
  const created = seedWidget();
  const result = store.verifyWidget([created.widget], {
    widgetId: created.widget.id,
    embedKey: 'wrong-key',
    origin: 'https://shop.example.com',
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
});
check('unknown widget rejected 404', () => {
  const result = store.verifyWidget([], { widgetId: 'w_deadbeefdeadbeefdeadbeef', embedKey: 'x', origin: 'https://shop.example.com' });
  assert.equal(result.status, 404);
});
check('missing key rejected 401', () => {
  const created = seedWidget();
  const result = store.verifyWidget([created.widget], { widgetId: created.widget.id, embedKey: '', origin: 'https://shop.example.com' });
  assert.equal(result.status, 401);
});
check('suspended widget rejected 403', () => {
  const created = seedWidget({ status: 'suspended' });
  const result = store.verifyWidget([created.widget], {
    widgetId: created.widget.id,
    embedKey: created.embedKey,
    origin: 'https://shop.example.com',
  });
  assert.equal(result.status, 403);
});
check('disallowed origin rejected 403', () => {
  const created = seedWidget();
  const result = store.verifyWidget([created.widget], {
    widgetId: created.widget.id,
    embedKey: created.embedKey,
    origin: 'https://evil.example',
  });
  assert.equal(result.status, 403);
});
check('empty allowedOrigins allows any origin', () => {
  const created = seedWidget({ allowedOrigins: [] });
  const result = store.verifyWidget([created.widget], {
    widgetId: created.widget.id,
    embedKey: created.embedKey,
    origin: 'https://anything.example',
  });
  assert.equal(result.ok, true);
});

console.log('\nevent schema');
check('permitted event validates', () => {
  const result = store.validateEventInput(event());
  assert.equal(result.error, undefined);
});
check('message/content/text/IP/key fields rejected', () => {
  for (const key of ['message', 'content', 'text', 'ip', 'clientIp', 'embedKey', 'secret', 'apiKey']) {
    const result = store.validateEventInput(event({ [key]: 'leaked' }));
    assert.equal(result.error !== undefined, true, `should reject ${key}`);
  }
});
check('bad event type rejected', () => {
  assert.equal(store.validateEventInput(event({ eventType: 'purchase' })).error !== undefined, true);
});
check('negative duration rejected', () => {
  assert.equal(store.validateEventInput(event({ durationMs: -1 })).error !== undefined, true);
});
check('bad status rejected', () => {
  assert.equal(store.validateEventInput(event({ status: 999 })).error !== undefined, true);
});
check('bad feedback rating rejected', () => {
  assert.equal(store.validateEventInput(event({ feedbackRating: 'neutral' })).error !== undefined, true);
});
check('recordEvent whitelists fields (no smuggling)', async () => {
  const result = await store.recordEvent(
    {
      widgetId: null,
      eventType: 'chat',
      route: '/api/chat',
      status: 200,
      durationMs: 5,
      message: 'secret message text',
      ip: '1.2.3.4',
    },
    { file: eventsFile }
  );
  assert.equal(result.error, undefined);
  const [stored] = store.readJsonl(eventsFile);
  assert.equal(JSON.stringify(stored).includes('secret message text'), false);
  assert.equal(JSON.stringify(stored).includes('1.2.3.4'), false);
  assert.equal(stored.widgetId, null);
});

console.log('\nsummary calculations');
const BASE = '2026-01-02T00:00:00.000Z';
const summaryEvents = [
  event({ id: '1', widgetId: 'w_abc123', createdAt: BASE, durationMs: 100, sessionHash: 's1', pageHash: 'p1' }),
  event({ id: '2', widgetId: 'w_abc123', createdAt: '2026-01-02T00:01:00.000Z', durationMs: 300, sessionHash: 's2', pageHash: 'p1' }),
  event({ id: '3', widgetId: 'w_abc123', createdAt: '2026-01-02T00:02:00.000Z', durationMs: 500, sessionHash: 's1', pageHash: 'p2', status: 502 }),
  event({ id: '4', widgetId: 'w_abc123', createdAt: '2026-01-02T00:03:00.000Z', durationMs: 50, eventType: 'feedback', feedbackRating: 'up' }),
  event({ id: '5', widgetId: 'w_abc123', createdAt: '2026-01-02T00:04:00.000Z', durationMs: 20, eventType: 'feedback', feedbackRating: 'down' }),
  event({ id: '6', widgetId: 'w_abc123', createdAt: '2026-01-02T00:05:00.000Z', durationMs: 80, eventType: 'suggest', fallback: true }),
  event({ id: '7', widgetId: 'w_other', createdAt: BASE, durationMs: 9999, sessionHash: 'sX' }),
  event({ id: '8', widgetId: 'w_abc123', createdAt: '2026-01-03T00:00:00.000Z', durationMs: 700, sessionHash: 's3' }),
];
check('counts messages/conversations/suggests/feedbacks', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {});
  assert.equal(s.totals.messages, 4); // chats before window end excluding day-2? all 4 chats
  assert.equal(s.totals.conversations, 3); // s1, s2, s3 (s1 repeated)
  assert.equal(s.totals.suggests, 1);
  assert.equal(s.totals.feedbacks, 2);
});
check('avg/max response time over chat events only', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {});
  // chats: 100,300,500,700 (excluding suggest 20 and feedbacks)
  assert.equal(s.timing.samples, 4);
  assert.equal(s.timing.avgMs, 400);
  assert.equal(s.timing.maxMs, 700);
});
check('other widget excluded', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {});
  assert.equal(s.totals.events, 7);
});
check('server/client error split', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {});
  assert.equal(s.errors.server, 1); // 502
  assert.equal(s.errors.client, 0);
});
check('fallbacks counted', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {});
  assert.equal(s.fallbacks, 1);
});
check('feedback up/down and helpful rate', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {});
  assert.equal(s.feedback.up, 1);
  assert.equal(s.feedback.down, 1);
  assert.equal(s.feedback.helpfulRate, 0.5);
});
check('active pages aggregated by hash, top N', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {});
  assert.equal(s.pages.length, 2);
  assert.equal(s.pages[0].hash, 'p1');
  assert.equal(s.pages[0].count, 2);
});
check('date range filters events', () => {
  const s = store.computeSummary(summaryEvents, 'w_abc123', {
    from: '2026-01-02T00:03:00.000Z',
    to: '2026-01-02T00:04:00.000Z',
  });
  assert.equal(s.totals.events, 2); // feedback up + suggest? no: 00:03 feedback, 00:04 feedback -> 2 feedbacks
  assert.equal(s.feedback.up, 1);
  assert.equal(s.feedback.down, 1);
  assert.equal(s.timing.samples, 0);
  assert.equal(s.timing.avgMs, null);
});
check('unknown widget yields zeros', () => {
  const s = store.computeSummary(summaryEvents, 'w_nope', {});
  assert.equal(s.totals.events, 0);
  assert.equal(s.timing.maxMs, null);
});
check('unattributed events never counted', () => {
  const s = store.computeSummary(summaryEvents, null, {});
  assert.equal(s.totals.events, 0);
});

console.log('\nretention');
check('prune removes old events, keeps recent', async () => {
  const pruneFile = path.join(tmp, 'prune.jsonl');
  await store.recordEvent({ ...event({ id: 'old', createdAt: '2020-01-01T00:00:00.000Z' }) }, { file: pruneFile });
  await store.recordEvent({ ...event({ id: 'new', createdAt: '2026-05-20T00:00:00.000Z' }) }, { file: pruneFile });
  const removed = await store.pruneEvents(pruneFile, 30, { now: new Date('2026-06-01T00:00:00.000Z') });
  assert.equal(removed, 1);
  const remaining = store.readJsonl(pruneFile);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'new');
});

console.log('\nwidget.js attribution wiring');

const widgetSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, 'public', 'widget.js'), 'utf8');
check("widget reads widget-id/embed-key options", () => {
  assert.equal(/widgetId: scriptOption\('widget-id', ''\)/.test(widgetSrc), true);
  assert.equal(/embedKey: scriptOption\('embed-key', ''\)/.test(widgetSrc), true);
});
check('chat payload sends attribution when configured', () => {
  assert.equal(/if \(CONFIG\.widgetId\) payload\.widgetId = CONFIG\.widgetId;/.test(widgetSrc), true);
});
check('suggest payload sends attribution when configured', () => {
  assert.equal(/if \(CONFIG\.widgetId\) body\.widgetId = CONFIG\.widgetId;/.test(widgetSrc), true);
});
check('feedback payload sends attribution when configured', () => {
  assert.equal(/if \(CONFIG\.widgetId\) payload\.widgetId = CONFIG\.widgetId;/.test(widgetSrc), true);
});
check('no attribution by default (empty options)', () => {
  assert.equal(/scriptOption\('widget-id', ''\)/.test(widgetSrc), true);
});

console.log('\ndashboard renderer + store rotation helpers');

const dashboard = require('./lib/dashboard');

check('renderer returns a full terminal page', () => {
  const html = dashboard.renderDashboardHtml({ authed: false });
  assert.equal(html.includes('<!doctype html>'), true);
  assert.equal(html.includes('id="view-login"'), true);
  assert.equal(html.includes('id="widget-select"'), true);
  assert.equal(html.includes('Rotate embed key'), true);
  assert.equal(html.includes('aria-live'), true);
  assert.equal(html.includes('prefers-reduced-motion'), true);
});
check('authed shell hides the login view', () => {
  const html = dashboard.renderDashboardHtml({ authed: true });
  assert.equal(/id="view-login"[^>]*class="[^"]*hidden/.test(html), true);
  assert.equal(html.includes('data-authed="1"'), true);
});
check('buildSnippet uses the widget-specific embed URL', () => {
  const s = dashboard.buildSnippet('http://x:1234', 'w_abc123', 'SECRETKEY');
  assert.equal(s.includes('http://x:1234/widget/w_abc123/embed'), true);
  assert.equal(s.includes('</script>'), true);
  assert.equal(s.includes('data-embed-key'), false);
});
check('buildSnippet escapes HTML in id', () => {
  const s = dashboard.buildSnippet('http://x', 'w_</script>', 'K"><script>alert(1)</script>');
  assert.equal(s.includes('widget/w_%3C%2Fscript%3E/embed'), true);
  assert.equal(s.includes('&lt;/script'), false);
});
check('embed JS snippet uses document.head', () => {
  const snippet = require('./lib/snippet');
  const js = snippet.buildEmbedJs('http://x:1234', 'w_abc123');
  assert.equal(js.includes("var s = document.createElement('script')"), true);
  assert.equal(js.includes("s.src = 'http://x:1234/widget/w_abc123/embed'"), true);
  assert.equal(js.includes('document.head.appendChild(s)'), true);
});
check('dashboard markup includes animated KPI visuals', () => {
  const html = dashboard.renderDashboardHtml({ authed: true });
  assert.equal(html.includes('kpi-donut'), true);
  assert.equal(html.includes('kpi-bars'), true);
  assert.equal(html.includes('prefers-reduced-motion'), true);
});
check('sidebar icons are decorative, animated and motion-safe', () => {
  const dashNav = require('./lib/dash-nav');
  const sidebar = dashNav.renderSidebar('overview');
  assert.equal(sidebar.includes('aria-hidden="true"'), true);
  assert.equal(dashNav.CSS.includes('@keyframes dash-ico-pop'), true);
  assert.equal(dashNav.CSS.includes('prefers-reduced-motion'), true);
});
check('widget source applies palette groups for all themes', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, 'public', 'widget.js'), 'utf8');
  assert.equal(/THEME_COLORS = \{ light: \{\}, dark: \{\}, contrast: \{\} \}/.test(src), true);
  assert.equal(src.includes("resolveThemeColor(theme, name)"), true);
  assert.equal(src.includes("THEME_COLORS.contrast[name] || THEME_COLORS.dark[name]"), true);
});
check('defaultRange is a 7-day window ending now', () => {
  const now = new Date('2026-06-01T00:00:00.000Z');
  const r = dashboard.defaultRange(now);
  assert.equal(Math.abs(new Date(r.to).getTime() - now.getTime()) < 5, true);
  assert.equal(Math.round((new Date(r.to) - new Date(r.from)) / 3600000), 168);
});
check('dateInputValue uses local calendar date', () => {
  const v = dashboard.dateInputValue('2026-03-04T05:00:00.000Z');
  assert.equal(/^\d{4}-\d{2}-\d{2}$/.test(v), true);
});

check('writeJsonl rewrites rows and latestWidget returns last', async () => {
  const f = path.join(tmp, 'rewrite.jsonl');
  const a = store.createWidget({ name: 'A', allowedOrigins: [], owner: { id: 'u1' } });
  const b = store.createWidget({ name: 'B', allowedOrigins: [], owner: { id: 'u2' } });
  await store.writeJsonl(f, [a.widget, b.widget]);
  assert.equal(store.readJsonl(f).length, 2);
  // Rewrite with only B (simulating a single-row replacement) and read back.
  await store.writeJsonl(f, [b.widget]);
  assert.equal(store.readJsonl(f).length, 1);
  assert.equal(store.latestWidget(store.readJsonl(f), a.widget.id), null);
  assert.equal(store.latestWidget(store.readJsonl(f), b.widget.id).id, b.widget.id);
});
check('latestWidgets keeps last row per id (last-row-wins)', () => {
  const oldRow = { id: 'w_1', embedKeyHash: 'old', status: 'active', ownerTokenHash: 't', allowedOrigins: [], name: 'x', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const newRow = { ...oldRow, embedKeyHash: 'new', updatedAt: '2026-01-02T00:00:00Z' };
  const latest = store.latestWidgets([oldRow, newRow]);
  assert.equal(latest.length, 1);
  assert.equal(latest[0].embedKeyHash, 'new');
  assert.equal(store.latestWidget([oldRow, newRow], 'w_1').embedKeyHash, 'new');
});
check('rotateEmbedKey keeps identity and rotates the hash', () => {
  const created = store.createWidget({ name: 'R', allowedOrigins: ['https://a.example'], owner: { id: 'u1' } });
  const rotated = store.rotateEmbedKey(created.widget);
  assert.equal(rotated.error, undefined);
  assert.equal(rotated.widget.id, created.widget.id);
  assert.equal(rotated.widget.owner, created.widget.owner);
  assert.deepEqual(rotated.widget.allowedOrigins, created.widget.allowedOrigins);
  assert.equal(rotated.widget.embedKeyHash !== created.widget.embedKeyHash, true);
  assert.equal(rotated.embedKey.length > 20, true);
  // Old key no longer verifies; new key does.
  const widgets = [rotated.widget];
  assert.equal(store.verifyWidget(widgets, { widgetId: created.widget.id, embedKey: created.embedKey, origin: 'https://a.example' }).ok, false);
  assert.equal(store.verifyWidget(widgets, { widgetId: created.widget.id, embedKey: rotated.embedKey, origin: 'https://a.example' }).ok, true);
});

check('daily series: UTC zero-fill, unique sessions, feedback, range filter', () => {
  const ev = (type, at, extra) => ({ widgetId: 'w_1', eventType: type, createdAt: at, status: 200, durationMs: 10, ...extra });
  const events = [
    ev('chat', '2026-01-01T10:00:00Z', { sessionHash: 's1' }),
    ev('chat', '2026-01-01T11:00:00Z', { sessionHash: 's1' }),
    ev('chat', '2026-01-01T12:00:00Z', { sessionHash: 's2' }),
    ev('chat', '2026-01-03T09:00:00Z', { sessionHash: 's1' }),
    ev('feedback', '2026-01-03T10:00:00Z', { feedbackRating: 'up' }),
    ev('feedback', '2026-01-03T11:00:00Z', { feedbackRating: 'down' }),
    ev('chat', '2025-12-31T23:00:00Z', { sessionHash: 'old' }),
  ];
  const s = store.computeSummary(events, 'w_1', { from: '2026-01-01T00:00:00.000Z', to: '2026-01-03T23:59:59.999Z' });
  assert.deepEqual(s.daily.map((d) => d.date), ['2026-01-01', '2026-01-02', '2026-01-03']);
  assert.deepEqual(s.daily[0], { date: '2026-01-01', conversations: 2, messages: 3, feedbackUp: 0, feedbackDown: 0 });
  assert.deepEqual(s.daily[1], { date: '2026-01-02', conversations: 0, messages: 0, feedbackUp: 0, feedbackDown: 0 });
  assert.deepEqual(s.daily[2], { date: '2026-01-03', conversations: 1, messages: 1, feedbackUp: 1, feedbackDown: 1 });
  assert.equal(s.totals.messages, 4);
});
check('daily series: empty range and empty events', () => {
  const s = store.computeSummary([], 'w_1', { from: '2026-01-02T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(s.daily, []);
  const empty = store.computeSummary([], 'w_1', { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T23:59:59.999Z' });
  assert.equal(empty.daily.length, 2);
  assert.equal(empty.daily[0].conversations, 0);
  assert.deepEqual(store.computeDaily([], NaN, NaN), []);
});

run();
/* Unit + integration tests for widget templates and the personal library.
 * Run: node test-templates.js   (spawns one isolated server, no real API key)
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = __dirname;
const ADMIN = 'template-test-token';
const PORT = 3541;
const ORIGIN = `http://127.0.0.1:${PORT}`;

let pass = 0;
let fail = 0;
function check(label, ok, detail) {
  if (ok) { pass += 1; console.log(`  ok   ${label}`); }
  else { fail += 1; console.log(`  FAIL ${label}  ${detail || ''}`); }
}

function request(port, method, pathname, body, opts = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json', ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}), ...(opts.headers || {}) };
    if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;
    if (opts.cookie) headers.Cookie = opts.cookie;
    headers.Origin = ORIGIN;
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        let parsed = null;
        try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = raw; }
        resolve({ status: res.statusCode, body: parsed, setCookie: res.headers['set-cookie'] });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'templates-it-'));
  const dir = path.join(tmp, 'data');
  const file = path.join(dir, 'template-claims.jsonl');
  const t = require('./lib/templates');

  console.log('\nunit: catalog + store');
  check('catalog has templates', t.CATALOG.length >= 4, String(t.CATALOG.length));
  check('templates carry previews', t.CATALOG.every((x) => x.preview && x.theme && x.greeting));
  check('unknown template rejected', t.find('nope') === null);

  const r1 = await t.claim('user-1', 'support-desk', file, '2026-01-01T00:00:00Z');
  check('first claim stored', r1.record && !r1.alreadyClaimed);
  const r2 = await t.claim('user-1', 'support-desk', file, '2026-01-02T00:00:00Z');
  check('repeat claim is idempotent', r2.alreadyClaimed === true);
  const claims = t.listClaims(file, 'user-1');
  check('one claim per template', claims.size === 1, String(claims.size));
  check('other user has no claims', t.listClaims(file, 'user-2').size === 0);
  const badApply = await t.apply('user-1', 'support-desk', 'not-an-id', file);
  check('apply validates widget id', !!badApply.error);
  const unclaimed = await t.apply('user-2', 'support-desk', 'w_' + 'a'.repeat(24), file);
  check('apply requires a claim', unclaimed.error === 'claim the template first');
  const applied = await t.apply('user-1', 'support-desk', 'w_' + 'a'.repeat(24), file, '2026-01-03T00:00:00Z');
  check('apply records widget', applied.record.widgetId === 'w_' + 'a'.repeat(24));
  check('latest claim row wins', t.listClaims(file, 'user-1').get('support-desk').appliedAt !== null);
  const snippet = t.buildSnippet(t.find('support-desk'), 'http://127.0.0.1:3100/', 'w_' + 'b'.repeat(24), 'KEY');
  check('snippet has widget id', snippet.includes('w_' + 'b'.repeat(24)));
  check('snippet has theme preset', snippet.includes('data-theme="dark"'));
  check('snippet has greeting preset', snippet.includes('data-greeting='));
  check('snippet has prompts preset', snippet.includes('data-prompts='));
  check('snippet has embed key', snippet.includes('data-embed-key="KEY"'));
  check('snippet has closing script tag', snippet.includes('</scr' + 'ipt>'));

  console.log('\nintegration: gated routes + claim/apply');
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT), HOST: '127.0.0.1',
      ANALYTICS_MODE: 'demo', ANALYTICS_DIR: dir, ACCOUNTS_DIR: dir,
      TEMPLATES_DIR: dir, ADMIN_TOKEN: ADMIN, ALLOWED_ORIGINS: '*',
      GEMINI_API_KEY: '', RATE_LIMIT: '100000', FEEDBACK_RATE_LIMIT: '100000', AUTH_RATE_LIMIT: '1000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  try {
    const deadline = Date.now() + 10000;
    let healthy = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('server exited early');
      try { if ((await request(PORT, 'GET', '/health')).status === 200) { healthy = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    check('server healthy', healthy);

    const anon = await request(PORT, 'GET', '/dashboard/templates');
    check('templates page gated', anon.status === 401);
    const anonApi = await request(PORT, 'GET', '/dashboard/api/templates');
    check('templates api gated', anonApi.status === 401);

    const su = await request(PORT, 'POST', '/auth/signup', { email: 'tmpl@example.com', password: 'password123' });
    const cookie = (su.setCookie || []).find((c) => c.startsWith('app_session=')).split(';')[0];
    const csrf = su.body.csrf;

    const before = await request(PORT, 'GET', '/dashboard/api/templates', null, { cookie });
    check('no subscription blocks templates', before.status === 402 && before.body.blocked);
    const blockedPage = await request(PORT, 'GET', '/dashboard/templates', null, { cookie });
    check('blocked page still renders', blockedPage.status === 200 && String(blockedPage.body).includes('Subscription required'));

    const co = await request(PORT, 'POST', '/api/checkout', {}, { cookie, csrf });
    check('demo checkout activates', co.status === 201 || co.status === 200);

    const list = await request(PORT, 'GET', '/dashboard/api/templates', null, { cookie });
    check('entitled user sees catalog', list.status === 200 && list.body.templates.length >= 4);
    check('entitled user sees no claims', Object.keys(list.body.claims).length === 0);

    const c1 = await request(PORT, 'POST', '/dashboard/api/templates/support-desk/claim', {}, { cookie, csrf });
    check('claim succeeds', c1.status === 200 && c1.body.ok);
    const c2 = await request(PORT, 'POST', '/dashboard/api/templates/support-desk/claim', {}, { cookie, csrf });
    check('repeat claim reports already claimed', c2.body.alreadyClaimed === true);

    const noWidget = await request(PORT, 'POST', '/dashboard/api/templates/support-desk/apply', { widgetId: 'w_' + 'a'.repeat(24) }, { cookie, csrf });
    check('apply rejects a widget the user does not own', noWidget.status === 403);

    const created = await request(PORT, 'POST', '/api/widgets', { name: 'Demo widget', allowedOrigins: [] }, { cookie, csrf });
    check('widget created', created.status === 201, JSON.stringify(created.body));
    const ap = await request(PORT, 'POST', '/dashboard/api/templates/support-desk/apply', { widgetId: created.body.widget.id }, { cookie, csrf });
    check('apply succeeds for owned widget', ap.status === 200 && ap.body.ok, JSON.stringify(ap.body));
    check('apply returns customized snippet', ap.body.snippet && ap.body.snippet.includes('data-theme="dark"'));
    const after = await request(PORT, 'GET', '/dashboard/api/templates', null, { cookie });
    check('library reflects applied widget', after.body.claims['support-desk'].widgetId === created.body.widget.id);

    const libraryPage = await request(PORT, 'GET', '/dashboard/library', null, { cookie });
    check('library page renders', libraryPage.status === 200 && String(libraryPage.body).includes('Your library'));
    const settingsPage = await request(PORT, 'GET', '/dashboard/settings', null, { cookie });
    check('settings page renders', settingsPage.status === 200 && String(settingsPage.body).includes('Settings'));

    // --- layouts reuse the same claim store ---
    check('layouts are listed', Array.isArray(list.body.layouts) && list.body.layouts.length >= 2);
    const layoutClaim = await request(PORT, 'POST', '/dashboard/api/templates/layout-split/claim', {}, { cookie, csrf });
    check('layout claim succeeds', layoutClaim.status === 200 && layoutClaim.body.ok);
    const layoutRepeat = await request(PORT, 'POST', '/dashboard/api/templates/layout-split/claim', {}, { cookie, csrf });
    check('layout claim is idempotent', layoutRepeat.body.alreadyClaimed === true);
    const layoutApply = await request(PORT, 'POST', '/dashboard/api/templates/layout-split/apply', { widgetId: created.body.widget.id }, { cookie, csrf });
    check('layout apply succeeds', layoutApply.status === 200 && layoutApply.body.ok);

    // --- per-widget customization ---
    const settingsGet = await request(PORT, 'GET', '/dashboard/api/widgets/' + created.body.widget.id + '/settings', null, { cookie });
    check('widget settings load defaults', settingsGet.status === 200 && settingsGet.body.settings.position === 'bottom-right');
    const settingsSave = await request(PORT, 'POST', '/dashboard/api/widgets/' + created.body.widget.id + '/settings',
      { brand: 'Aura', theme: 'dark', position: 'bottom-left', colors: { accent: '#123456' } }, { cookie, csrf });
    check('widget settings save', settingsSave.status === 200 && settingsSave.body.settings.brand === 'Aura');
    const snip = settingsSave.body.snippet || '';
    check('snippet reflects customization',
      snip.includes('data-brand="Aura"') && snip.includes('data-position="bottom-left"') && snip.includes('data-color-accent="#123456"'), snip);
    const settingsAgain = await request(PORT, 'GET', '/dashboard/api/widgets/' + created.body.widget.id + '/settings', null, { cookie });
    check('widget settings persist', settingsAgain.body.settings.position === 'bottom-left');
    const badColor = await request(PORT, 'POST', '/dashboard/api/widgets/' + created.body.widget.id + '/settings', { colors: { accent: 'red' } }, { cookie, csrf });
    check('invalid colour rejected', badColor.status === 400);

    // --- sidebar + subpages + removed token form ---
    const dashPage = await request(PORT, 'GET', '/dashboard', null, { cookie });
    const dashHtml = String(dashPage.body);
    check('dashboard has sidebar', dashHtml.includes('dash-side') && dashHtml.includes('/dashboard/customize/colors'));
    check('admin token form removed from customer dashboard', !dashHtml.includes('id="login-form"') && !dashHtml.includes('Platform access'));
    for (const sub of ['/dashboard/layouts', '/dashboard/customize/text', '/dashboard/customize/position', '/dashboard/customize/theme', '/dashboard/customize/colors']) {
      const pageRes = await request(PORT, 'GET', sub, null, { cookie });
      check('subpage renders ' + sub, pageRes.status === 200 && String(pageRes.body).includes('dash-side'));
    }
  } finally {
    child.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });

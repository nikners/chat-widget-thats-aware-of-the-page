/* Integration tests for customer accounts + fake paywall (live mode).
 * Spawns isolated servers with temp ACCOUNTS_DIR and drives them over HTTP.
 * Run: node test-auth-integration.js
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const ROOT = __dirname;
const ADMIN = 'admin-test-token';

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
    if (opts.origin) headers.Origin = opts.origin;
    if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;
    if (opts.cookie) headers.Cookie = opts.cookie;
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

function startServer({ port, dir, mode = 'live', authTtl, authLimit }) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      ANALYTICS_MODE: mode,
      ANALYTICS_DIR: dir,
      ACCOUNTS_DIR: dir,
      ADMIN_TOKEN: ADMIN,
      ALLOWED_ORIGINS: '*',
      GEMINI_API_KEY: '',
      RATE_LIMIT: '100000',
      FEEDBACK_RATE_LIMIT: '100000',
      AUTH_SESSION_TTL_MS: String(authTtl || 8 * 60 * 60 * 1000),
      AUTH_RATE_LIMIT: String(authLimit || 1000),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

async function waitFor(port, child) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('server exited early');
    try {
      const r = await request(port, 'GET', '/health');
      if (r.status === 200) return;
    } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not healthy');
}

// Minimal cookie jar client.
function makeClient(port) {
  let cookie = '';
  return {
    async req(method, pathname, body, opts = {}) {
      const res = await request(port, method, pathname, body, { ...opts, cookie: cookie || undefined });
      if (res.setCookie) {
        const session = res.setCookie.find((c) => c.startsWith('app_session='));
        if (session) cookie = session.split(';')[0];
      }
      return res;
    },
    getCookie() { return cookie; },
  };
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-it-'));
  const portA = 3511;
  const portB = 3512;
  const originA = `http://127.0.0.1:${portA}`;

  const serverA = startServer({ port: portA, dir: path.join(tmp, 'a') });
  const serverB = startServer({ port: portB, dir: path.join(tmp, 'b'), authTtl: 2000, authLimit: 4 });
  const cA = makeClient(portA);
  const cB = makeClient(portB);

  try {
    await waitFor(portA, serverA);
    await waitFor(portB, serverB);
    process.env.ACCOUNTS_DIR = path.join(tmp, 'a');
    const accounts = require('./lib/accounts-store');

    console.log('\nsignup / login / logout');
    const signup = await cA.req('POST', '/auth/signup', { email: 'Person@Example.com', password: 'password123' });
    check('signup creates account + session (201)', signup.status === 201 && signup.body.user.email === 'person@example.com', JSON.stringify(signup.body).slice(0, 120));
    check('signup sets app_session cookie (HttpOnly/Strict)', /HttpOnly/.test(signup.setCookie.join(' ')) && /SameSite=Strict/.test(signup.setCookie.join(' ')), signup.setCookie.join(' '));
    check('signup returns csrf', typeof signup.body.csrf === 'string' && signup.body.csrf.length > 20, '');
    cA.csrf = signup.body.csrf;

    const me = await cA.req('GET', '/api/me');
    check('GET /api/me returns user + entitlement', me.status === 200 && me.body.user.email === 'person@example.com' && me.body.entitled === false, JSON.stringify(me.body).slice(0, 120));
    check('/api/me returns csrf', typeof me.body.csrf === 'string' && me.body.csrf === cA.csrf, '');

    const dup = await cA.req('POST', '/auth/signup', { email: 'person@example.com', password: 'password123' });
    check('duplicate email -> 409', dup.status === 409, String(dup.status));

    const bad = await cA.req('POST', '/auth/login', { email: 'person@example.com', password: 'wrongpassword' });
    check('bad credentials -> generic 401', bad.status === 401 && /invalid credentials/i.test(bad.body.error), JSON.stringify(bad.body));
    const noEnum = await cA.req('POST', '/auth/login', { email: 'nobody@example.com', password: 'password123' });
    check('unknown email -> same generic 401 (no enumeration)', noEnum.status === 401 && noEnum.body.error === bad.body.error, '');

    const login = await cA.req('POST', '/auth/login', { email: 'person@example.com', password: 'password123' });
    check('login -> 200 + csrf', login.status === 200 && login.body.csrf, '');
    cA.csrf = login.body.csrf;

    // CSRF denial: state-changing POST without X-CSRF-Token.
    const noCsrf = await cA.req('POST', '/api/checkout', {}, { csrf: '' });
    check('checkout without CSRF -> 403', noCsrf.status === 403, String(noCsrf.status));
    // Origin denial: cross-origin POST with CSRF.
    const cross = await cA.req('POST', '/api/checkout', {}, { csrf: cA.csrf, origin: 'https://evil.example' });
    check('cross-origin checkout -> 403', cross.status === 403, String(cross.status));

    const logout = await cA.req('POST', '/auth/logout', {}, { csrf: cA.csrf });
    check('logout -> 200 and clears session', logout.status === 200, String(logout.status));
    const meAfter = await cA.req('GET', '/api/me');
    check('session invalid after logout (401)', meAfter.status === 401, String(meAfter.status));

    console.log('\ncheckout + entitlement');
    const c2 = makeClient(portA);
    const signup2 = await c2.req('POST', '/auth/signup', { email: 'buyer@example.com', password: 'password123' });
    c2.csrf = signup2.body.csrf;
    const before = await c2.req('GET', '/api/me');
    check('new user not entitled', before.body.entitled === false, '');
    const checkout = await c2.req('POST', '/api/checkout', {}, { csrf: c2.csrf });
    check('checkout creates active subscription (201)', checkout.status === 201 && checkout.body.demo === true, JSON.stringify(checkout.body).slice(0, 120));
    check('checkout demo banner', /no real charge/i.test(checkout.body.banner || ''), '');
    const sub = checkout.body.subscription;
    check('subscription active + 30-day period + no cancel-at-end + demo payment', sub.status === 'active' && sub.cancelAtPeriodEnd === false && sub.paymentMethod.provider === 'demo' && sub.paymentMethod.token.startsWith('demo_') && Math.round((new Date(sub.currentPeriodEnd) - new Date()) / 86400000) === 30, JSON.stringify(sub).slice(0, 200));
    const afterCheckout = await c2.req('GET', '/api/me');
    check('entitled after checkout', afterCheckout.body.entitled === true, '');
    // Idempotent: second checkout returns existing, still active.
    const checkout2 = await c2.req('POST', '/api/checkout', {}, { csrf: c2.csrf });
    check('checkout idempotent (returns active sub)', checkout2.status === 200 && checkout2.body.subscription && checkout2.body.subscription.status === 'active', '');

    console.log('\nsubscription management');
    const cancel = await c2.req('POST', '/api/subscription/cancel', {}, { csrf: c2.csrf });
    check('cancel sets cancelAtPeriodEnd', cancel.status === 200 && cancel.body.subscription.cancelAtPeriodEnd === true, JSON.stringify(cancel.body).slice(0, 160));
    check('cancel keeps entitled until period end', cancel.body.entitlement.entitled === true, '');
    const resume = await c2.req('POST', '/api/subscription/resume', {}, { csrf: c2.csrf });
    check('resume clears cancelAtPeriodEnd', resume.status === 200 && resume.body.subscription.cancelAtPeriodEnd === false, '');
    const pm = await c2.req('POST', '/api/subscription/payment-method', { label: 'Other demo' }, { csrf: c2.csrf });
    check('change payment method', pm.status === 200 && pm.body.subscription.paymentMethod.label === 'Other demo' && pm.body.subscription.paymentMethod.provider === 'demo', JSON.stringify(pm.body).slice(0, 160));

    console.log('\nentitlement block (lapsed) -> 402 on customer dashboard summary');
    // Create a customer-owned widget.
    const w = await c2.req('POST', '/api/widgets', { name: 'Cust Widget', allowedOrigins: [originA] }, { csrf: c2.csrf });
    check('customer creates widget with ownerUserId', w.status === 201 && w.body.widget.ownerUserId === w.body.widget.ownerUserId && !!w.body.widget.ownerUserId, JSON.stringify(w.body).slice(0, 160));
    const widgetId = w.body.widget.id;
    const embedKey = w.body.embedKey;
    // Craft a lapsed subscription for this user (rewrite file directly).
    const me2 = await c2.req('GET', '/api/me');
    const userId = me2.body.user.id;
    const cur = accounts.latestSubscription(userId);
    accounts.updateSubscription(cur.id, (s) => ({ ...s, currentPeriodEnd: new Date(Date.now() - 86400000).toISOString() }));
    const lapsedMe = await c2.req('GET', '/api/me');
    check('me shows lapsed (not entitled)', lapsedMe.body.entitled === false && lapsedMe.body.reason === 'lapsed', JSON.stringify(lapsedMe.body).slice(0, 160));
    const lapsedSummary = await c2.req('GET', `/dashboard/api/widgets/${widgetId}/summary?from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z`);
    check('lapsed customer summary -> 402 blocked', lapsedSummary.status === 402 && lapsedSummary.body.blocked === true && lapsedSummary.body.renewUrl, JSON.stringify(lapsedSummary.body).slice(0, 160));
    // Live embed gating: chat with lapsed customer widget -> 402.
    const lapsedChat = await c2.req('POST', '/api/chat', { message: 'hi', pageContext: { url: originA + '/p', mainContent: 'body body body' }, widgetId, embedKey }, { origin: originA });
    check('live chat with lapsed customer widget -> 402', lapsedChat.status === 402 && lapsedChat.body.blocked === true, String(lapsedChat.status));
    // Re-activate and confirm embed works again.
    accounts.updateSubscription(cur.id, (s) => ({ ...s, currentPeriodEnd: new Date(Date.now() + 30 * 86400000).toISOString() }));
    const goodChat = await c2.req('POST', '/api/chat', { message: 'hi', pageContext: { url: originA + '/p', mainContent: 'body body body' }, widgetId, embedKey }, { origin: originA });
    check('live chat with entitled customer widget -> 200', goodChat.status === 200, String(goodChat.status));
    // Cross-customer: another user cannot read this customer's widget summary.
    const c3 = makeClient(portA);
    const su = await c3.req('POST', '/auth/signup', { email: 'other@example.com', password: 'password123' });
    c3.csrf = su.body.csrf;
    const crossSummary = await c3.req('GET', `/dashboard/api/widgets/${widgetId}/summary?from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z`);
    check('other customer gets 403 on widget summary', crossSummary.status === 403, String(crossSummary.status));

    console.log('\nlegacy admin/owner dashboard access preserved (live mode)');
    // Admin-created widget (no ownerUserId) ungated in live; legacy dashboard token access works.
    const adminWidget = await request(portA, 'POST', '/api/analytics/widgets', { name: 'Admin W', allowedOrigins: [originA], owner: { id: 'platform', type: 'user' } }, { headers: { 'x-admin-token': ADMIN } });
    check('admin-created widget in live is ungated', adminWidget.status === 201, String(adminWidget.status));
    const adminKey = adminWidget.body.embedKey;
    const adminChat = await request(portA, 'POST', '/api/chat', { message: 'hi', pageContext: { url: originA + '/p', mainContent: 'body body body' }, widgetId: adminWidget.body.widget.id, embedKey: adminKey }, { origin: originA });
    check('live chat with admin widget (no ownerUserId) -> 200', adminChat.status === 200, String(adminChat.status));
    // Legacy dashboard token login (admin) via /dashboard/api/session.
    const dash = await request(portA, 'POST', '/dashboard/api/session', { token: ADMIN }, { origin: originA });
    check('legacy admin dashboard token session works', dash.status === 200 && dash.body.role === 'admin', JSON.stringify(dash.body).slice(0, 120));
    const dashCookie = (dash.setCookie.find((c) => c.startsWith('dash_session=')) || '').split(';')[0];
    const dashMe = await request(portA, 'GET', '/dashboard/api/me', null, { cookie: dashCookie });
    check('legacy /dashboard/api/me returns admin', dashMe.status === 200 && dashMe.body.role === 'admin', JSON.stringify(dashMe.body).slice(0, 120));

    console.log('\nrate limit + session expiry (server B)');
    // Expiry: login, wait past TTL, /api/me -> 401.
    const loginB = await cB.req('POST', '/auth/login', { email: 'nobody@example.com', password: 'password123' }).catch(() => null);
    // Use a real user on B: signup first.
    const suB = await cB.req('POST', '/auth/signup', { email: 'expiry@example.com', password: 'password123' });
    if (suB.status === 201) {
      cB.csrf = suB.body.csrf;
      await new Promise((r) => setTimeout(r, 2600));
      const meB = await cB.req('GET', '/api/me');
      check('session expires after TTL (401)', meB.status === 401, String(meB.status));
    }
    // Rate limit: many failed logins -> 429.
    let saw429 = false;
    for (let i = 0; i < 8; i += 1) {
      const r = await cB.req('POST', '/auth/login', { email: 'nobody@example.com', password: 'wrongpassword' });
      if (r.status === 429) { saw429 = true; break; }
    }
    check('auth rate limit -> 429', saw429, '');
  } finally {
    serverA.kill('SIGTERM');
    serverB.kill('SIGTERM');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('harness error', e); process.exit(1); });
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
        resolve({ status: res.statusCode, body: parsed, setCookie: res.headers['set-cookie'], location: res.headers.location });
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
  check('templates carry previews', t.CATALOG.every((x) => x.preview && x.greeting));
  check('every colour template validates all three palettes', t.validateCatalog().length === 0, t.validateCatalog().join('; '));
  check('colour templates define full light/dark/contrast palettes', t.CATALOG.every((x) => x.palettes && ['light', 'dark', 'contrast'].every((g) => t.PALETTE_KEYS.every((k) => /^#[0-9a-fA-F]{6}$/.test(x.palettes[g][k])))));
  check('colour templates no longer carry a misleading theme label', t.CATALOG.every((x) => !x.theme && !x.colors));
  const relLum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  check('every template light background is clearly lighter than its dark background',
    t.CATALOG.every((x) => relLum(x.palettes.light.background) > 0.7 && relLum(x.palettes.dark.background) < 0.05 &&
      relLum(x.palettes.light.background) - relLum(x.palettes.dark.background) > 0.65),
    t.CATALOG.map((x) => x.id + ':' + relLum(x.palettes.light.background).toFixed(2) + '/' + relLum(x.palettes.dark.background).toFixed(2)).join(' '));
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
  check('snippet omits the removed template theme label', !snippet.includes('data-theme='));
  check('snippet has greeting preset', snippet.includes('data-greeting='));
  check('snippet has prompts preset', snippet.includes('data-prompts='));
  check('snippet has embed key', snippet.includes('data-embed-key="KEY"'));
  check('snippet has closing script tag', snippet.includes('</scr' + 'ipt>'));

  console.log('\nunit: design settings (layout, shape, position, theme lock)');
  const ds = require('./lib/widget-settings');
  check('layout accepted', ds.sanitize({ layout: 'poster' }).value.layout === 'poster');
  check('unknown layout falls back', ds.sanitize({ layout: 'nope' }).value.layout === '');
  check('radius ignored without custom shape', ds.sanitize({ radius: '12' }).value.radius === '');
  check('radius kept when custom', ds.sanitize({ shapeCustom: true, radius: '12' }).value.radius === '12');
  check('out-of-range radius rejected', !!ds.sanitize({ shapeCustom: true, radius: '40' }).error);
  check('theme lock validated', ds.sanitize({ themeLock: 'dark' }).value.themeLock === 'dark');
  check('unknown theme lock falls back', ds.sanitize({ themeLock: 'x' }).value.themeLock === 'none');
  check('custom offsets stored', ds.sanitize({ position: 'custom', offsetX: '40', offsetY: '80' }).value.offsetX === 40);
  check('negative offset rejected', !!ds.sanitize({ offsetX: '-1' }).error);
  const designAttrs = ds.buildEmbedAttributes(
    ds.sanitize({ layout: 'poster', shapeCustom: true, radius: '12', themeLock: 'dark', position: 'custom', offsetX: 40, offsetY: 80 }).value,
    'w_' + 'a'.repeat(24), 'KEY');
  const designAttrMap = Object.fromEntries(designAttrs);
  check('attributes include layout', designAttrMap['data-layout'] === 'poster', JSON.stringify(designAttrMap));
  check('attributes include radius', designAttrMap['data-radius'] === '12');
  check('attributes include theme lock', designAttrMap['data-theme-lock'] === 'dark');
  check('attributes include custom offsets', String(designAttrMap['data-offset-x']) === '40' && String(designAttrMap['data-offset-y']) === '80');
  const designSnip = ds.buildSnippet({}, 'http://127.0.0.1:3100', 'w_' + 'a'.repeat(24), 'KEY');
  check('snippet is widget-specific embed URL', designSnip.includes('http://127.0.0.1:3100/widget/w_' + 'a'.repeat(24) + '/embed'), designSnip);
  check('template catalog has design metadata', t.CATALOG.every((x) => x.palettes && x.design && x.design.layout));

  console.log('\nunit: per-theme colour groups');
  const migratedTheme = ds.sanitize({ colors: { accent: '#123456' } }).value;
  check('legacy flat colour migrates into both palettes',
    migratedTheme.light.accent === '#123456' && migratedTheme.dark.accent === '#123456' && migratedTheme.contrast.accent === '#123456');
  const themed = ds.sanitize({ light: { accent: '#111111' }, dark: { accent: '#222222', background: '#000000' }, contrast: { accent: '#333333', background: '#000000', text: '#ffffff' } }).value;
  check('per-theme colours persist', themed.light.accent === '#111111' && themed.dark.accent === '#222222' && themed.contrast.accent === '#333333');
  check('bad per-theme colour rejected', !!ds.sanitize({ dark: { accent: 'red' } }).error && !!ds.sanitize({ contrast: { accent: 'red' } }).error);
  const themeAttrs = Object.fromEntries(ds.buildEmbedAttributes(themed, 'w_' + 'a'.repeat(24), 'K'));
  check('embed attributes include the light palette', themeAttrs['data-color-light-accent'] === '#111111', JSON.stringify(themeAttrs));
  check('embed attributes include the dark palette', themeAttrs['data-color-dark-accent'] === '#222222');
  check('embed attributes include the contrast palette', themeAttrs['data-color-contrast-accent'] === '#333333');
  check('legacy flat colours stay synced with the light palette', themed.colors.accent === '#111111' && themed.colors.background === themed.light.background);
  for (const tpl of t.CATALOG) {
    const saved = ds.sanitize({ light: tpl.palettes.light, dark: tpl.palettes.dark, contrast: tpl.palettes.contrast }).value;
    const attr = Object.fromEntries(ds.buildEmbedAttributes(saved, 'w_' + 'a'.repeat(24), 'K'));
    const groupsOk = ['light', 'dark', 'contrast'].every((g) => t.PALETTE_KEYS.every((k) => attr['data-color-' + g + '-' + k] === tpl.palettes[g][k].toLowerCase()));
    check('template ' + tpl.id + ' saves and emits all three palette groups', groupsOk && saved.colors.accent === tpl.palettes.light.accent.toLowerCase());
  }

  console.log('\nunit: page styles');
  const pageStyles = require('./lib/page-styles');
  const psRules = [
    { id: 'any', widgetId: 'w', scope: 'any', pathPattern: '*', designOverride: { theme: 'light' }, createdAt: '2026-01-01' },
    { id: 'site', widgetId: 'w', scope: 'website', pathPattern: 'example.com', designOverride: { theme: 'dark' }, createdAt: '2026-01-02' },
    { id: 'prefix', widgetId: 'w', scope: 'prefix', pathPattern: 'https://example.com/docs', designOverride: { theme: 'contrast' }, createdAt: '2026-01-03' },
    { id: 'exact', widgetId: 'w', scope: 'exact', pathPattern: 'https://example.com/docs/a', designOverride: { theme: 'dark', colors: { accent: '#abcdef' } }, createdAt: '2026-01-04' },
  ];
  check('exact wins', pageStyles.resolvePageStyle(psRules, 'https://example.com/docs/a').matched.id === 'exact');
  check('prefix wins without exact', pageStyles.resolvePageStyle(psRules, 'https://example.com/docs/b').matched.id === 'prefix');
  check('website wins without prefix', pageStyles.resolvePageStyle(psRules, 'https://example.com/blog').matched.id === 'site');
  check('any is the fallback', pageStyles.resolvePageStyle(psRules, 'https://other.test/').matched.id === 'any');
  check('subdomain matches website scope', pageStyles.resolvePageStyle(psRules, 'https://www.example.com/x').matched.id === 'site');
  check('port is ignored', pageStyles.resolvePageStyle(psRules, 'https://example.com:8443/blog').matched.id === 'site');
  check('hostMatches is subdomain-safe', pageStyles.hostMatches('example.com', 'shop.example.com') && !pageStyles.hostMatches('example.com', 'notexample.com'));
  const conflict = pageStyles.resolvePageStyle([
    { id: 'a', widgetId: 'w', scope: 'website', pathPattern: 'example.com', designOverride: { theme: 'dark' }, createdAt: '2026-01-01' },
    { id: 'b', widgetId: 'w', scope: 'website', pathPattern: 'example.com', designOverride: { position: 'top-left' }, createdAt: '2026-01-02' },
  ], 'https://example.com/x');
  check('conflicting rules reported', conflict.conflicts.length === 1, JSON.stringify(conflict.conflicts));
  const migrated = pageStyles.migrateOverride({ brand: 'BOLD', theme: 'dark', colors: { accent: '#123456', text: '' } });
  check('migration drops default fields',
    JSON.stringify(migrated) === JSON.stringify({ theme: 'dark', colors: { accent: '#123456' } }), JSON.stringify(migrated));
  const evil = pageStyles.resolvePageStyle([{ id: 'x', widgetId: 'w', scope: 'any', pathPattern: '*', designOverride: { brand: '<img src=x onerror=alert(1)>' }, createdAt: '2026' }], 'https://e.test/');
  check('override values stay plain strings', evil.design.brand === '<img src=x onerror=alert(1)>');
  check('unparseable url resolves nothing', pageStyles.resolvePageStyle(psRules, 'not a url').matched === null);

  console.log('\nintegration: gated routes + claim/apply');
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT), HOST: '127.0.0.1',
      ANALYTICS_MODE: 'demo', ANALYTICS_DIR: dir, ACCOUNTS_DIR: dir,
      FEEDBACK_LOG: path.join(dir, 'feedback.jsonl'),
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
    check('templates page redirects to studio', anon.status === 302 && anon.location === '/dashboard/studio?section=templates');
    const anonStudio = await request(PORT, 'GET', '/dashboard/studio');
    check('studio gated when signed out', anonStudio.status === 401);
    const anonApi = await request(PORT, 'GET', '/dashboard/api/templates');
    check('templates api gated', anonApi.status === 401);

    const su = await request(PORT, 'POST', '/auth/signup', { email: 'tmpl@example.com', password: 'password123' });
    const cookie = (su.setCookie || []).find((c) => c.startsWith('app_session=')).split(';')[0];
    const csrf = su.body.csrf;

    const before = await request(PORT, 'GET', '/dashboard/api/templates', null, { cookie });
    check('no subscription blocks templates', before.status === 402 && before.body.blocked);
    const blockedPage = await request(PORT, 'GET', '/dashboard/studio', null, { cookie });
    check('studio renders for a signed-in user', blockedPage.status === 200 && String(blockedPage.body).includes('studio-workspace'));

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
    check('apply returns customized snippet', ap.body.snippet && ap.body.snippet.includes('data-greeting='));
    const catalogFirst = list.body.templates.find((x) => x.id === 'support-desk');
    check('catalog exposes all three template palettes', catalogFirst && catalogFirst.palettes && catalogFirst.palettes.contrast && catalogFirst.palettes.contrast.background === '#000000');
    const after = await request(PORT, 'GET', '/dashboard/api/templates', null, { cookie });
    check('library reflects applied widget', after.body.claims['support-desk'].widgetId === created.body.widget.id);

    const libraryPage = await request(PORT, 'GET', '/dashboard/studio?section=library', null, { cookie });
    check('library section renders in studio', libraryPage.status === 200 && String(libraryPage.body).includes('studio-workspace'));
    const settingsPage = await request(PORT, 'GET', '/dashboard/settings', null, { cookie });
    check('settings redirects into the studio',
      settingsPage.status === 302 && settingsPage.location === '/dashboard/studio?section=settings',
      settingsPage.status + ' ' + settingsPage.location);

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
    check('snippet points at the widget-specific embed URL',
      snip.includes('/widget/' + created.body.widget.id + '/embed'), snip);
    const embedRes = await request(PORT, 'GET', '/widget/' + created.body.widget.id + '/embed');
    check('embed route serves a loader for the widget', embedRes.status === 200 && String(embedRes.body).includes(created.body.widget.id));
    const embedJs = String(embedRes.body);
    check('embed loader carries the saved config',
      embedJs.includes('#123456') && embedJs.includes('Aura') && embedJs.includes('bottom-left'), embedJs.slice(0, 300));
    const settingsAgain = await request(PORT, 'GET', '/dashboard/api/widgets/' + created.body.widget.id + '/settings', null, { cookie });
    check('widget settings persist', settingsAgain.body.settings.position === 'bottom-left');
    const badColor = await request(PORT, 'POST', '/dashboard/api/widgets/' + created.body.widget.id + '/settings', { colors: { accent: 'red' } }, { cookie, csrf });
    check('invalid colour rejected', badColor.status === 400);

    // --- page styles API ---
    const psWidget = created.body.widget.id;
    const psAnon = await request(PORT, 'GET', '/api/page-styles?widgetId=' + psWidget);
    check('page styles API gated', psAnon.status === 401);
    const psAdd = await request(PORT, 'POST', '/api/page-styles',
      { widgetId: psWidget, scope: 'website', pathPattern: 'example.com', designOverride: { theme: 'dark', colors: { accent: '#123456' } } },
      { cookie, csrf });
    check('page style created', psAdd.status === 200 && psAdd.body.rule, JSON.stringify(psAdd.body));
    const psList = await request(PORT, 'GET', '/api/page-styles?widgetId=' + psWidget, null, { cookie });
    check('page styles listed', psList.status === 200 && psList.body.rules.length === 1);
    const psResolve = await request(PORT, 'GET',
      '/api/resolve-page-style?widgetId=' + psWidget + '&url=' + encodeURIComponent('https://shop.example.com/p'));
    check('resolve applies subdomain rule', psResolve.status === 200 && psResolve.body.design.theme === 'dark', JSON.stringify(psResolve.body));
    const psMiss = await request(PORT, 'GET',
      '/api/resolve-page-style?widgetId=' + psWidget + '&url=' + encodeURIComponent('https://other.test/x'));
    check('resolve misses other host', Object.keys(psMiss.body.design).length === 0);
    const psBad = await request(PORT, 'POST', '/api/page-styles',
      { widgetId: psWidget, scope: 'exact', pathPattern: 'https://x/y', designOverride: { colors: { accent: 'red' } } }, { cookie, csrf });
    check('page style bad colour rejected', psBad.status === 400);
    const psForeign = await request(PORT, 'POST', '/api/page-styles',
      { widgetId: 'w_' + 'a'.repeat(24), scope: 'any', designOverride: { theme: 'dark' } }, { cookie, csrf });
    check('page style rejects foreign widget', psForeign.status === 403);
    const seen = await request(PORT, 'GET', '/api/seen-pages?widgetId=' + psWidget, null, { cookie });
    check('seen pages API responds', seen.status === 200 && Array.isArray(seen.body.pages));

    // --- flagged feedback drill-down + review ---
    const fb = await request(PORT, 'POST', '/api/feedback',
      { rating: 'down', comment: 'Battery answer was wrong', widgetId: psWidget, embedKey: created.body.embedKey, sessionId: 'sess-drill-1', pageUrl: 'https://example.com/p' }, {});
    check('feedback accepted', fb.status === 202 && fb.body.id, JSON.stringify(fb.body));
    const flagged = await request(PORT, 'GET', '/dashboard/api/widgets/' + psWidget + '/flagged-feedback', null, { cookie });
    check('flagged feedback listed', flagged.status === 200 && flagged.body.rows.some((r) => r.id === fb.body.id), JSON.stringify(flagged.body).slice(0, 120));
    const flaggedAnon = await request(PORT, 'GET', '/dashboard/api/widgets/' + psWidget + '/flagged-feedback');
    check('flagged feedback gated', flaggedAnon.status === 401);
    const reviewNoCsrf = await request(PORT, 'POST', '/api/feedback/' + fb.body.id + '/review', {}, { cookie });
    check('review requires CSRF', reviewNoCsrf.status === 403);
    const review = await request(PORT, 'POST', '/api/feedback/' + fb.body.id + '/review', {}, { cookie, csrf });
    check('review succeeds', review.status === 200 && review.body.reviewed, JSON.stringify(review.body));
    const afterReview = await request(PORT, 'GET', '/dashboard/api/widgets/' + psWidget + '/flagged-feedback', null, { cookie });
    check('reviewed row removed from the queue', !afterReview.body.rows.some((r) => r.id === fb.body.id));
    const reviewAgain = await request(PORT, 'POST', '/api/feedback/' + fb.body.id + '/review', {}, { cookie, csrf });
    check('review is idempotent', reviewAgain.status === 200 && reviewAgain.body.alreadyReviewed === true);

    // --- overview / analytics split ---
    const overview = await request(PORT, 'GET', '/dashboard/overview', null, { cookie });
    const overviewHtml = String(overview.body);
    check('overview renders', overview.status === 200 && overviewHtml.includes('Getting started') && overviewHtml.includes('dash-side'));
    check('overview shows widget status', overviewHtml.includes('Your widgets'));
    check('overview has no analytics metrics', !overviewHtml.includes('id="cards"'));
    const overviewAnon = await request(PORT, 'GET', '/dashboard/overview');
    check('overview gated when signed out', overviewAnon.status === 401);

    // --- sidebar + subpages + removed token form ---
    const dashAlias = await request(PORT, 'GET', '/dashboard', null, { cookie });
    check('/dashboard redirects to the new overview', dashAlias.status === 302 && dashAlias.location === '/dashboard/overview', dashAlias.status + ' ' + dashAlias.location);
    const dashPage = await request(PORT, 'GET', '/dashboard/analytics', null, { cookie });
    const dashHtml = String(dashPage.body);
    check('dashboard has sidebar', dashHtml.includes('dash-side') && dashHtml.includes('/dashboard/studio'));
    check('sidebar has only the four main links',
      ['/dashboard/overview', '/dashboard/studio', '/dashboard/analytics', '/dashboard/settings']
        .every((href) => dashHtml.includes(href)) && !dashHtml.includes('/dashboard/customize/'));
    check('admin token form removed from customer dashboard', !dashHtml.includes('id="login-form"') && !dashHtml.includes('Platform access'));
    // Duplicate pages now redirect into the single Studio editor.
    const redirects = {
      '/dashboard/templates': '/dashboard/studio?section=templates',
      '/dashboard/layouts': '/dashboard/studio?section=layouts',
      '/dashboard/library': '/dashboard/studio?section=templates&filter=mine',
      '/dashboard/customize/text': '/dashboard/studio?section=content',
      '/dashboard/customize/position': '/dashboard/studio?section=position',
      '/dashboard/customize/theme': '/dashboard/studio?section=appearance',
      '/dashboard/customize/colors': '/dashboard/studio?section=appearance',
    };
    for (const [from, to] of Object.entries(redirects)) {
      const pageRes = await request(PORT, 'GET', from, null, { cookie });
      check('redirects ' + from, pageRes.status === 302 && pageRes.location === to, pageRes.status + ' ' + pageRes.location);
    }
  } finally {
    child.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });

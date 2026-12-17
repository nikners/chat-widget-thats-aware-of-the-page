'use strict';

/**
 * Customer-facing analytics dashboard (single page, zero dependencies).
 *
 * Terminal-styled to match /admin/analytics: monospace, framed panels, ASCII
 * headers, no external assets or fonts. The page is a shell: all data comes
 * from same-origin /dashboard/api/* endpoints, which are protected by an
 * HttpOnly session cookie. The template renders both a login view and the app
 * view; the server returns 401 with the login view when there is no session.
 *
 * Exported pure helpers exist so the markup/snippet logic can be unit-tested
 * without a browser.
 */

const CSS = `
  :root {
    --bg: #050806;
    --panel: #070c09;
    --frame: #2C5A3F;
    --title: #3DDC84;
    --text: #D8F5E1;
    --muted: #8FB59B;
    --good: #3DDC84;
    --bad: #FF6B6B;
    --warn: #FFD84D;
    --neutral: #4CC9F0;
    --track: #1F3A2B;
    --shadow: #14301F;
  }
  * { box-sizing: border-box; border-radius: 0; }
  html, body { background: var(--bg); }
  body {
    margin: 0; padding: 20px 16px 48px;
    color: var(--text);
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    font-size: 14px; line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--neutral); }
  :focus-visible { outline: 2px solid var(--title); outline-offset: 2px; }
  button, input, select { font: inherit; color: inherit; }
  button, .btn, input, select { min-height: 44px; }
  button { cursor: pointer; }
  .hidden { display: none !important; }

  .hdr {
    display: flex; flex-wrap: wrap; align-items: center; gap: 12px;
    padding: 12px 14px; border: 1px solid var(--frame); background: var(--panel);
    box-shadow: 4px 4px 0 var(--shadow); margin-bottom: 16px;
  }
  .prompt { color: var(--title); font-weight: 700; }
  .hdr-right { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .pill {
    border: 1px solid currentColor; padding: 3px 9px; font-size: 12px;
    letter-spacing: .04em; white-space: nowrap;
  }
  .pill.admin { color: var(--good); }
  .pill.owner { color: var(--neutral); }
  .pill.warn { color: var(--warn); }
  .updated { color: var(--muted); font-size: 12px; }

  .login {
    max-width: 520px; margin: 40px auto; padding: 22px;
    border: 1px solid var(--frame); background: var(--panel);
    box-shadow: 5px 5px 0 var(--shadow);
  }
  .login h1 { margin: 0 0 4px; color: var(--title); font-size: 18px; }
  .login p { color: var(--muted); margin: 0 0 14px; font-size: 13px; }
  .field { display: block; margin: 0 0 12px; }
  .field span { display: block; color: var(--muted); font-size: 12px; margin: 0 0 4px; }
  input[type=password], input[type=text], input[type=date], select {
    width: 100%; background: #0b120d; border: 1px solid var(--frame);
    padding: 10px 12px; color: var(--text);
  }
  .row { display: flex; flex-wrap: wrap; gap: 10px; }
  .row > * { flex: 1 1 180px; }
  .btn {
    background: transparent; color: var(--title); border: 1px solid var(--frame);
    padding: 0 14px; text-decoration: none; display: inline-flex;
    align-items: center; gap: 8px; justify-content: center;
  }
  .btn:hover { border-color: var(--title); color: var(--title); }
  .btn.primary { background: var(--title); color: #04120a; border-color: var(--title); font-weight: 700; }
  .btn.primary:hover { background: #6bf5a4; }
  .btn.danger { color: var(--bad); border-color: #5a2a2a; }
  .btn.danger:hover { border-color: var(--bad); color: var(--bad); }
  .btn.small { min-height: 36px; padding: 0 10px; font-size: 13px; }
  .note { color: var(--muted); font-size: 12px; }
  .warn { color: var(--warn); font-size: 13px; }
  .error { color: var(--bad); font-size: 13px; }
  .ok { color: var(--good); font-size: 13px; }

  .layout { display: grid; gap: 16px; grid-template-columns: 1fr; }
  @media (min-width: 900px) {
    .layout.summary { grid-template-columns: repeat(4, 1fr); }
    .layout.two { grid-template-columns: 1.2fr 1fr; }
  }
  .panel {
    background: var(--panel); border: 1px solid var(--frame);
    box-shadow: 4px 4px 0 var(--shadow); padding: 16px 16px 18px; min-width: 0;
  }
  .panel > h2 {
    margin: 0 0 12px; padding: 0 8px 0 0; position: relative;
    color: var(--title); font-size: 13px; letter-spacing: .08em; text-transform: uppercase;
  }
  .panel > h2::before { content: ""; }
  .cards { display: grid; gap: 12px; grid-template-columns: repeat(2, 1fr); }
  @media (min-width: 560px) { .cards { grid-template-columns: repeat(3, 1fr); } }
  @media (min-width: 1000px) { .cards { grid-template-columns: repeat(4, 1fr); } }
  .card { border: 1px solid var(--frame); background: #06100a; padding: 12px; }
  .card .label { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
  .card .value { font-size: 24px; font-weight: 700; margin: 6px 0 2px; }
  .card .sub { color: var(--muted); font-size: 12px; }
  .muted { color: var(--muted); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .toolbar {
    display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end;
    padding: 14px; border: 1px solid var(--frame); background: var(--panel);
    margin-bottom: 16px;
  }
  .toolbar .field { flex: 1 1 160px; margin: 0; }
  .status { padding: 12px 14px; border: 1px solid var(--frame); background: var(--panel); margin-bottom: 16px; }
  .status.loading { color: var(--muted); }
  .status.empty { color: var(--warn); }
  .status.error { color: var(--bad); }
  pre.snippet {
    margin: 0 0 12px; padding: 12px; background: #040806; border: 1px solid var(--frame);
    color: #bfe9cd; white-space: pre-wrap; word-break: break-word; font-size: 13px;
  }
  .pages { list-style: none; margin: 0; padding: 0; }
  .pages li {
    display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline;
    padding: 6px 0; border-top: 1px solid var(--track); font-size: 13px;
  }
  .pages .hash { color: var(--neutral); word-break: break-all; }
  .pages .count { margin-left: auto; color: var(--muted); }
  .sr-only {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  .toast {
    position: fixed; right: 16px; bottom: 16px; max-width: min(90vw, 420px);
    border: 1px solid var(--frame); background: #06100a; color: var(--text);
    padding: 12px 14px; box-shadow: 4px 4px 0 var(--shadow); z-index: 10;
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
`;

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Build the copy-ready embed snippet. Pure for unit tests. */
function buildSnippet(apiBase, widgetId, embedKey) {
  const base = String(apiBase || '').replace(/\/+$/, '');
  return '<script src="' + esc(base + '/widget.js') + '"\n' +
    '        data-widget-id="' + esc(widgetId) + '"\n' +
    '        data-embed-key="' + esc(embedKey) + '"></script>';
}

/** Default date range as ISO strings (last 7 days, to now). */
function defaultRange(now) {
  const end = new Date(now || Date.now());
  const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { from: start.toISOString(), to: end.toISOString() };
}

function dateInputValue(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

function renderDashboardHtml(options) {
  const authed = Boolean(options && options.authed);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>widget-analytics</title>
<style>${CSS}</style>
</head>
<body data-authed="${authed ? '1' : '0'}">
<div class="hdr">
  <div class="prompt">$ dashboard --analytics_</div>
  <div class="hdr-right">
    <span id="role-pill" class="pill hidden"></span>
    <span id="updated" class="updated"></span>
    <button id="logout" class="btn small hidden" type="button">[ logout ]</button>
  </div>
</div>

<section id="view-login" class="login ${authed ? 'hidden' : ''}">
  <h1>widget analytics</h1>
  <p>Temporary access. Enter your admin token to see all widgets, or a widget owner token to see only that widget. There is no signup; this shared-token login replaces full auth for now.</p>
  <form id="login-form">
    <label class="field" for="token"><span>Access token (admin or owner)</span>
      <input id="token" name="token" type="password" autocomplete="current-password" required>
    </label>
    <button class="btn primary" type="submit">[ sign in ]</button>
  </form>
  <p id="login-error" class="error hidden" role="alert"></p>
  <p class="note">Admin token: every widget. Owner token: only that widget. Sessions expire after the configured TTL and the cookie is HttpOnly + SameSite=Strict.</p>
</section>

<section id="view-app" class="${authed ? '' : 'hidden'}">
  <div class="toolbar" role="search">
    <label class="field" for="widget-select"><span>Widget</span>
      <select id="widget-select"><option value="">loading…</option></select>
    </label>
    <label class="field" for="from"><span>From</span><input id="from" type="date"></label>
    <label class="field" for="to"><span>To</span><input id="to" type="date"></label>
    <button id="refresh" class="btn primary" type="button">[ refresh ]</button>
    <button id="logout-2" class="btn small" type="button">[ sign out ]</button>
  </div>

  <div id="status" class="status hidden" role="status" aria-live="polite"></div>

  <div id="summary-wrap" class="layout summary hidden">
    <div class="cards" id="cards"></div>
    <div class="panel">
      <h2>Errors &amp; fallbacks</h2>
      <div class="cards" id="misc-cards"></div>
    </div>
    <div class="panel">
      <h2>Active pages (hashed)</h2>
      <ul id="pages" class="pages"><li class="muted">loading…</li></ul>
    </div>
    <div class="panel">
      <h2>Embed</h2>
      <div id="embed-body"><p class="note">loading…</p></div>
    </div>
  </div>
</section>

<div id="toast" class="toast hidden" role="status" aria-live="polite"></div>
<div id="sr-status" class="sr-only" aria-live="polite"></div>

<script>
(function () {
  'use strict';
  var reduceMotion = false;
  try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  var els = {
    body: document.body,
    viewLogin: document.getElementById('view-login'),
    viewApp: document.getElementById('view-app'),
    rolePill: document.getElementById('role-pill'),
    updated: document.getElementById('updated'),
    logout: document.getElementById('logout'),
    logout2: document.getElementById('logout-2'),
    loginForm: document.getElementById('login-form'),
    token: document.getElementById('token'),
    loginError: document.getElementById('login-error'),
    widgetSelect: document.getElementById('widget-select'),
    from: document.getElementById('from'),
    to: document.getElementById('to'),
    refresh: document.getElementById('refresh'),
    status: document.getElementById('status'),
    summaryWrap: document.getElementById('summary-wrap'),
    cards: document.getElementById('cards'),
    miscCards: document.getElementById('misc-cards'),
    pages: document.getElementById('pages'),
    embedBody: document.getElementById('embed-body'),
    toast: document.getElementById('toast'),
    sr: document.getElementById('sr-status')
  };

  var state = { widgets: [], summary: null, widget: null, embedKey: null, embedKeyFor: null, rotated: false };

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Client-side snippet builder (the server export isn't available in the
  // browser). Single-line, and the closing tag is split so the HTML parser
  // never sees a literal closing script tag inside this script block.
  function buildSnippet(apiBase, widgetId, embedKey) {
    var base = String(apiBase || '');
    while (base.slice(-1) === '/') base = base.slice(0, -1);
    return '<script src="' + esc(base + '/widget.js') + '" data-widget-id="' + esc(widgetId) + '" data-embed-key="' + esc(embedKey) + '">' + '</scr' + 'ipt>';
  }

  function sr(msg) { if (els.sr) els.sr.textContent = msg; }
  function toast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    setTimeout(function () { els.toast.classList.add('hidden'); }, 4000);
    sr(msg);
  }
  function showStatus(kind, html) {
    if (!els.status) return;
    els.status.className = 'status ' + kind;
    els.status.innerHTML = html;
    els.status.classList.remove('hidden');
  }
  function hideStatus() { if (els.status) els.status.classList.add('hidden'); }

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opts.body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    return fetch(path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
        return { status: res.status, ok: res.ok, data: data };
      });
    });
  }

  function showLogin(message) {
    els.viewApp.classList.add('hidden');
    els.viewLogin.classList.remove('hidden');
    if (message) { els.loginError.textContent = message; els.loginError.classList.remove('hidden'); }
    else { els.loginError.classList.add('hidden'); }
    if (els.token) { els.token.value = ''; setTimeout(function () { els.token.focus(); }, 0); }
    sr('Sign in required.');
  }

  function showApp() {
    els.viewLogin.classList.add('hidden');
    els.viewApp.classList.remove('hidden');
    els.rolePill.classList.remove('hidden');
    els.logout.classList.remove('hidden');
    els.logout2.classList.remove('hidden');
    els.summaryWrap.classList.remove('hidden');
  }

  function setRole(role) {
    if (!els.rolePill) return;
    if (role === 'admin') { els.rolePill.textContent = 'admin — all widgets'; els.rolePill.className = 'pill admin'; }
    else { els.rolePill.textContent = 'owner — this widget'; els.rolePill.className = 'pill owner'; }
  }

  function toDateInput(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var off = d.getTimezoneOffset();
    return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
  }

  function loadingDefaults() {
    // Client-side defaults (the server exports are not available in the browser).
    var end = new Date();
    var start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
    if (els.from && !els.from.value) els.from.value = toDateInput(start.toISOString());
    if (els.to && !els.to.value) els.to.value = toDateInput(end.toISOString());
  }

  function currentRange() {
    var from = els.from && els.from.value ? els.from.value : '';
    var to = els.to && els.to.value ? els.to.value : '';
    if (!from || !to) {
      // Fall back to a 7-day window so an untouched toolbar still loads data.
      var end = new Date();
      var start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
      if (!from) from = toDateInput(start.toISOString());
      if (!to) to = toDateInput(end.toISOString());
    }
    var fromIso = from ? new Date(from + 'T00:00:00.000Z').toISOString() : '';
    var toIso = to ? new Date(to + 'T23:59:59.999Z').toISOString() : '';
    return { from: fromIso, to: toIso };
  }

  function renderSummary(data) {
    var t = data.totals || {};
    var timing = data.timing || {};
    var errs = data.errors || {};
    var fb = data.feedback || {};
    function card(label, value, sub) {
      return '<div class="card"><div class="label">' + esc(label) + '</div>' +
        '<div class="value">' + esc(value) + '</div>' +
        '<div class="sub">' + (sub ? esc(sub) : '&nbsp;') + '</div></div>';
    }
    if (els.cards) {
      els.cards.innerHTML =
        card('Conversations', t.conversations || 0, t.messages + ' messages in range') +
        card('Messages', t.messages || 0, 'chat requests') +
        card('Suggestions', t.suggests || 0, 'starter-question requests') +
        card('Feedbacks', t.feedbacks || 0, fb.total + ' votes') +
        card('Avg latency', timing.avgMs === null || timing.avgMs === undefined ? '—' : Math.round(timing.avgMs) + ' ms', timing.samples + ' chat samples') +
        card('Max latency', timing.maxMs === null || timing.maxMs === undefined ? '—' : Math.round(timing.maxMs) + ' ms', 'slowest chat') +
        card('Errors', (errs.server || 0) + ' / ' + (errs.client || 0), 'server / client') +
        card('Fallbacks', data.fallbacks || 0, 'heuristic / no-key replies');
    }
    if (els.miscCards) {
      els.miscCards.innerHTML =
        card('Feedback up', fb.up || 0, 'thumbs up') +
        card('Feedback down', fb.down || 0, 'thumbs down') +
        card('Helpful rate', fb.helpfulRate === null || fb.helpfulRate === undefined ? '—' : Math.round(fb.helpfulRate * 100) + '%', fb.total + ' votes');
    }
    if (els.pages) {
      if (!data.pages || !data.pages.length) {
        els.pages.innerHTML = '<li class="muted">no page activity in this range</li>';
      } else {
        els.pages.innerHTML = data.pages.map(function (p) {
          return '<li><span class="hash">' + esc(p.hash) + '</span>' +
            '<span class="count">' + esc(p.count) + ' views · ' + esc(new Date(p.lastSeen).toLocaleString()) + '</span></li>';
        }).join('');
      }
    }
  }

  function applyWidgetToEmbed(widget, key) {
    if (!els.embedBody) return;
    var origins = (widget.allowedOrigins || []).join(', ') || '(none configured)';
    var status = widget.status || 'unknown';
    var statusNote = status === 'active'
      ? 'Status: active — the embed is allowed to serve traffic.'
      : 'Status: ' + esc(status) + ' — embeds will be rejected in live mode until re-activated.';
    var snippet;
    if (key) {
      snippet = buildSnippet(window.location.origin, widget.id, key);
    } else {
      snippet = '<script src="' + esc(window.location.origin) + '/widget.js" data-widget-id="' + esc(widget.id) + '" data-embed-key="ROTATE_TO_GET_KEY">' + '</scr' + 'ipt>';
    }
    var rotatedNotice = key
      ? '<p class="warn">Rotate succeeded. The previous embed key is invalidated: any existing snippet using it stops working until you update it. The new key is shown once above — store it in your secret manager.</p>'
      : '<p class="warn">No embed key yet. Rotate the key to generate one and fill this snippet. Rotation invalidates the previous key and breaks existing snippets until updated.</p>';
    els.embedBody.innerHTML =
      '<p class="note">API base: <span class="mono">' + esc(window.location.origin) + '</span> · Widget: <span class="mono">' + esc(widget.id) + '</span></p>' +
      '<p class="note">Allowed origins: <span class="mono">' + esc(origins) + '</span></p>' +
      '<p class="note">' + statusNote + '</p>' +
      '<pre class="snippet" id="snippet">' + esc(snippet) + '</pre>' +
      rotatedNotice +
      '<div class="row" style="margin-bottom:10px">' +
        '<button id="rotate-btn" class="btn danger" type="button">[ rotate embed key ]</button>' +
        '<button id="copy-btn" class="btn primary' + (key ? '' : ' hidden') + '" type="button">[ copy snippet ]</button>' +
      '</div>' +
      '<div id="rotate-confirm" class="hidden" role="alertdialog" aria-labelledby="rotate-confirm-title">' +
        '<p id="rotate-confirm-title" class="warn">Confirm rotation: the old key is invalidated immediately and all existing snippets using it will break until updated. Continue?</p>' +
        '<div class="row">' +
          '<button id="rotate-confirm-yes" class="btn danger" type="button">[ confirm rotate ]</button>' +
          '<button id="rotate-confirm-no" class="btn" type="button">[ cancel ]</button>' +
        '</div>' +
      '</div>' +
      '<div id="rotate-result" class="ok hidden" role="status" aria-live="polite"></div>' +
      '<p class="note">Owner tokens are never displayed. The embed key is shown only in this explicit rotation/snippet result.</p>';

    var rotateBtn = document.getElementById('rotate-btn');
    var copyBtn = document.getElementById('copy-btn');
    var confirmBox = document.getElementById('rotate-confirm');
    var resultBox = document.getElementById('rotate-result');

    if (rotateBtn) rotateBtn.addEventListener('click', function () {
      if (confirmBox) confirmBox.classList.remove('hidden');
      sr('Rotate confirmation shown.');
    });
    var cancel = document.getElementById('rotate-confirm-no');
    if (cancel) cancel.addEventListener('click', function () {
      if (confirmBox) confirmBox.classList.add('hidden');
      sr('Rotation cancelled.');
    });
    var yes = document.getElementById('rotate-confirm-yes');
    if (yes) yes.addEventListener('click', function () {
      if (confirmBox) confirmBox.classList.add('hidden');
      doRotate(widget);
    });
    if (copyBtn) copyBtn.addEventListener('click', function () {
      copyText(snippet).then(function (ok) {
        if (ok) { toast('Snippet copied to clipboard.'); sr('Embed snippet copied.'); }
        else { toast('Copy failed. Select the snippet text and copy manually.'); sr('Copy failed; manual copy suggested.'); }
      });
    });
  }

  function doRotate(widget) {
    showStatus('loading', 'Rotating embed key…');
    api('/dashboard/api/widgets/' + encodeURIComponent(widget.id) + '/embed-key/rotate', { method: 'POST' })
      .then(function (res) {
        if (res.status === 401) { showLogin('Session expired. Sign in again.'); return; }
        if (res.ok && res.data && res.data.embedKey) {
          state.embedKey = res.data.embedKey;
          state.embedKeyFor = widget.id;
          state.rotated = true;
          applyWidgetToEmbed(widget, res.data.embedKey);
          var box = document.getElementById('rotate-result');
          if (box) { box.textContent = 'Key rotated. The old key is invalidated and existing snippets break until updated.'; box.classList.remove('hidden'); }
          showStatus('empty', 'Embed key rotated. Update any existing snippets with the new key above.');
          sr('Embed key rotated.');
          toast('Embed key rotated. Old key no longer works.');
        } else if (res.status === 403) {
          showStatus('error', '403: not authorized to rotate this widget.');
        } else if (res.status === 404) {
          showStatus('error', '404: widget not found.');
        } else {
          showStatus('error', 'Rotate failed (' + (res.status || 'error') + ').');
        }
      })
      .catch(function () { showStatus('error', 'Network error while rotating key.'); });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  function loadWidgets() {
    return api('/dashboard/api/widgets').then(function (res) {
      if (res.status === 401) { showLogin('Session expired. Sign in again.'); return null; }
      if (!res.ok) { showStatus('error', 'Could not load widgets (' + res.status + ').'); return null; }
      state.widgets = (res.data && res.data.widgets) || [];
      if (els.widgetSelect) {
        els.widgetSelect.innerHTML = '';
        if (!state.widgets.length) {
          els.widgetSelect.innerHTML = '<option value="">(no widgets)</option>';
          showStatus('empty', 'No widgets found for this access.');
          return null;
        }
        state.widgets.forEach(function (w) {
          var opt = document.createElement('option');
          opt.value = w.id;
          opt.textContent = w.name + ' (' + w.id + ')';
          els.widgetSelect.appendChild(opt);
        });
      }
      return state.widgets[0];
    });
  }

  function loadSummary(widgetId) {
    if (!widgetId) return;
    var range = currentRange();
    var qs = '?from=' + encodeURIComponent(range.from) + '&to=' + encodeURIComponent(range.to);
    showStatus('loading', 'Loading summary…');
    api('/dashboard/api/widgets/' + encodeURIComponent(widgetId) + '/summary' + qs).then(function (res) {
      if (res.status === 401) { showLogin('Session expired. Sign in again.'); return; }
      if (res.status === 403) { showStatus('error', '403: not authorized for this widget.'); return; }
      if (res.status === 404) { showStatus('error', '404: widget not found.'); return; }
      if (res.status === 400) { showStatus('error', '400: invalid date range.'); return; }
      if (!res.ok) { showStatus('error', 'Request failed (' + res.status + ').'); return; }
      state.summary = res.data;
      state.widget = state.widgets.filter(function (w) { return w.id === widgetId; })[0] || { id: widgetId, allowedOrigins: [], status: 'unknown' };
      hideStatus();
      renderSummary(res.data);
      // Show a rotated key only for the widget it belongs to; otherwise the
      // embed panel shows its placeholder until the owner rotates again.
      var embedKey = state.embedKeyFor === widgetId ? state.embedKey : null;
      applyWidgetToEmbed(state.widget, embedKey);
      els.updated.textContent = 'updated ' + new Date().toLocaleTimeString();
      sr('Summary loaded for ' + widgetId + '.');
    }).catch(function () {
      showStatus('error', 'Network error while loading summary.');
    });
  }

  function currentWidgetId() {
    return els.widgetSelect && els.widgetSelect.value ? els.widgetSelect.value : null;
  }

  function refresh() {
    loadingDefaults();
    var id = currentWidgetId();
    if (!id) { showStatus('empty', 'Select a widget.'); return; }
    loadSummary(id);
  }

  function onLogin(e) {
    e.preventDefault();
    els.loginError.classList.add('hidden');
    var token = els.token ? els.token.value : '';
    if (!token) { els.loginError.textContent = 'Enter a token.'; els.loginError.classList.remove('hidden'); return; }
    api('/dashboard/api/session', { method: 'POST', body: { token: token } }).then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        els.token.value = '';
        showApp();
        setRole(res.data.role);
        loadingDefaults();
        loadWidgets().then(function (w) {
          if (w) { els.widgetSelect.value = w.id; refresh(); }
          else if (els.widgetSelect && els.widgetSelect.value === '') refresh();
        });
      } else if (res.status === 401) {
        els.loginError.textContent = 'Invalid token.';
        els.loginError.classList.remove('hidden');
        sr('Login failed: invalid token.');
      } else {
        els.loginError.textContent = 'Sign in failed (' + res.status + ').';
        els.loginError.classList.remove('hidden');
      }
    }).catch(function () {
      els.loginError.textContent = 'Network error during sign in.';
      els.loginError.classList.remove('hidden');
    });
  }

  function logout() {
    api('/dashboard/api/session', { method: 'DELETE' }).then(function () {
      showLogin('Signed out.');
    }).catch(function () {
      showLogin('Signed out (session cleanup failed).');
    });
  }

  function boot() {
    var authed = els.body.getAttribute('data-authed') === '1';
    if (!authed) { showLogin(); return; }
    showApp();
    loadingDefaults();
    loadWidgets().then(function (w) {
      if (w) { els.widgetSelect.value = w.id; refresh(); }
      else if (els.widgetSelect && els.widgetSelect.options.length > 1) refresh();
    });
  }

  if (els.loginForm) els.loginForm.addEventListener('submit', onLogin);
  if (els.refresh) els.refresh.addEventListener('click', refresh);
  if (els.logout) els.logout.addEventListener('click', logout);
  if (els.logout2) els.logout2.addEventListener('click', logout);
  if (els.widgetSelect) els.widgetSelect.addEventListener('change', function () {
    state.embedKey = null;
    state.embedKeyFor = null;
    state.rotated = false;
    refresh();
  });
  if (els.from) els.from.addEventListener('change', refresh);
  if (els.to) els.to.addEventListener('change', refresh);

  boot();
})();
</script>
</body>
</html>`;
}

module.exports = {
  renderDashboardHtml,
  buildSnippet,
  defaultRange,
  dateInputValue,
  esc,
};
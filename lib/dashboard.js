'use strict';

const ui = require('./ui');
const dashNav = require('./dash-nav');
const snippet = require('./snippet');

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

const CSS = ui.TOKENS + ui.BASE + dashNav.CSS + `
  body { padding: 0; font-size: 15px; }
  a { color: var(--ui-accent); }

  /* --- top bar --- */
  .hdr {
    position: sticky; top: 0; z-index: 20; display: flex; flex-wrap: wrap;
    align-items: center; gap: .5rem 1rem; padding: .75rem clamp(1rem, 4vw, 2rem);
    background: var(--ui-surface); border-bottom: 1px solid var(--ui-border);
  }
  .brand { font-weight: 700; color: var(--ui-text); text-decoration: none; display: inline-flex; align-items: center; gap: .5rem; }
  .brand .mark { width: 1.4rem; height: 1.4rem; border-radius: 6px; background: var(--ui-accent); color: var(--ui-accent-ink);
    display: grid; place-items: center; font-size: .8rem; font-weight: 800; }
  .nav-links { display: flex; flex-wrap: wrap; gap: .25rem; }
  .nav-links a { color: var(--ui-muted); text-decoration: none; padding: .45rem .7rem; border-radius: 6px;
    font-size: .9rem; font-weight: 550; min-height: 40px; display: inline-flex; align-items: center; }
  .nav-links a:hover { color: var(--ui-text); background: var(--ui-surface-2); }
  .nav-links a[aria-current="page"] { color: var(--ui-text); background: var(--ui-surface-2); }
  .hdr-right { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
  .updated { color: var(--ui-muted); font-size: .8rem; }
  .pill { border-radius: 999px; padding: .2rem .6rem; font-size: .75rem; font-weight: 650; background: var(--ui-surface-2);
    color: var(--ui-text); white-space: nowrap; border: 1px solid transparent; }
  .pill.admin { background: var(--ui-accent-soft); color: var(--ui-accent-text); }
  .pill.owner { background: var(--ui-neutral-soft); color: var(--ui-neutral); }
  .pill.warn { background: var(--ui-warn-soft); color: var(--ui-warn); }

  /* --- login --- */
  .login { max-width: 520px; margin: 2rem auto; padding: 1.5rem; background: var(--ui-surface);
    border: 1px solid var(--ui-border); border-radius: var(--ui-radius); box-shadow: var(--ui-shadow); }
  .login h1 { margin: 0 0 .25rem; font-size: 1.5rem; }
  .login h2 { font-size: 1.05rem; margin: 0 0 .4rem; }
  .login p { color: var(--ui-muted); }
  .field { display: block; margin: 0 0 .9rem; }
  .field span { display: block; font-size: .85rem; font-weight: 600; margin-bottom: .3rem; }
  input[type=password], input[type=text], input[type=email], input[type=date], select {
    width: 100%; min-height: 44px; padding: .5rem .65rem; background: var(--ui-surface); color: var(--ui-text);
    border: 1px solid var(--ui-border-strong); border-radius: 6px; font: inherit; }
  .row { display: flex; flex-wrap: wrap; gap: .6rem; }
  .row > * { flex: 1 1 160px; }
  .btn { min-height: 40px; padding: 0 .9rem; border-radius: 6px; border: 1px solid var(--ui-border-strong);
    background: var(--ui-surface); color: var(--ui-text); font: inherit; font-weight: 600; cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center; gap: .4rem; text-decoration: none; }
  .btn:hover { background: var(--ui-surface-2); }
  .btn.primary, a.btn.primary, :root .btn.primary { background: var(--btn-primary-bg); border-color: var(--btn-primary-bg); color: var(--btn-primary-fg); }
  .btn.primary:hover, a.btn.primary:hover, :root .btn.primary:hover { background: var(--ui-accent-hover); border-color: var(--ui-accent-hover); color: var(--btn-primary-fg); }
  .btn.danger { color: var(--ui-bad); border-color: color-mix(in srgb, var(--ui-bad) 45%, var(--ui-border)); }
  .btn.danger:hover { background: var(--ui-bad-soft); }
  .btn.small { min-height: 32px; padding: 0 .6rem; font-size: .85rem; }
  .note { color: var(--ui-muted); font-size: .85rem; }
  .warn { color: var(--ui-warn); font-size: .9rem; }
  .error { color: var(--ui-bad); font-size: .9rem; }
  .ok { color: var(--ui-good); font-size: .9rem; }
  .muted { color: var(--ui-muted); }
  .mono { font-family: var(--ui-mono); }
  .sep { border: 0; border-top: 1px solid var(--ui-border); margin: 1.1rem 0; }

  /* --- toolbar + status --- */
  .toolbar { display: flex; flex-wrap: wrap; gap: .75rem; align-items: flex-end; padding: 1rem;
    background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: var(--ui-radius);
    margin: 1.25rem clamp(1rem, 4vw, 2rem) 1rem; }
  .toolbar .field { flex: 1 1 150px; margin: 0; }
  .status { padding: .75rem 1rem; border: 1px solid var(--ui-border); border-left-width: 4px;
    background: var(--ui-surface); border-radius: 6px; margin: 0 clamp(1rem, 4vw, 2rem) 1rem; }
  .status.loading { border-left-color: var(--ui-neutral); }
  .status.empty { border-left-color: var(--ui-warn); }
  .status.error { border-left-color: var(--ui-bad); }

  /* --- panels --- */
  .layout { display: grid; gap: 1rem; padding: 0 clamp(1rem, 4vw, 2rem) 2rem; }
  @media (min-width: 900px) {
    .layout.summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .layout.two { grid-template-columns: 1.2fr 1fr; }
  }
  .panel { background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: var(--ui-radius);
    box-shadow: var(--ui-shadow); padding: 1.1rem; min-width: 0; }
  .panel > h2 { margin: 0 0 .8rem; font-size: .95rem; font-weight: 650; letter-spacing: 0; text-transform: none; color: var(--ui-text); }
  .cards { display: grid; gap: .75rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (min-width: 560px) { .cards { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  .card { border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-surface-2); padding: .8rem; }
  .card .label { color: var(--ui-muted); font-size: .72rem; text-transform: uppercase; letter-spacing: .06em; }
  .card .value { font-size: 1.5rem; font-weight: 700; margin: .3rem 0 .1rem; }
  .card .sub { color: var(--ui-muted); font-size: .78rem; }
  pre.snippet { margin: 0 0 .8rem; padding: .75rem; background: var(--ui-surface-2); border: 1px solid var(--ui-border);
    border-radius: 6px; color: var(--ui-text); white-space: pre-wrap; word-break: break-word; font-size: .82rem; font-family: var(--ui-mono); }
  .pages { list-style: none; margin: 0; padding: 0; }
  .pages li { display: flex; flex-wrap: wrap; gap: .5rem; align-items: baseline; padding: .5rem 0;
    border-top: 1px solid var(--ui-border); font-size: .85rem; }
  .pages li:first-child { border-top: 0; }
  .pages .hash { color: var(--ui-neutral); word-break: break-all; font-family: var(--ui-mono); }
  .pages .count { margin-left: auto; color: var(--ui-muted); }
  .toast { position: fixed; right: 1rem; bottom: 1rem; max-width: min(90vw, 420px); border: 1px solid var(--ui-border);
    background: var(--ui-surface); color: var(--ui-text); padding: .8rem 1rem; border-radius: 8px;
    box-shadow: var(--ui-shadow); z-index: 10; }

  /* Inside the sidebar layout the content owns its own gutters. */
  .dash-content .toolbar { margin: 0 0 1rem; }
  .dash-content .status { margin: 0 0 1rem; }
  .dash-content .layout { padding: 0; }

  /* ---------------- refinement pass ---------------- */
  body { background: var(--ui-bg); }
  .hdr { min-height: 56px; padding: .35rem clamp(1rem, 3vw, 2rem); gap: .5rem 1.1rem; background: var(--ui-surface); }
  .brand { font-size: 1.02rem; letter-spacing: -.01em; }
  .brand .mark { width: 28px; height: 28px; border-radius: 8px; font-size: .82rem; }
  .workspace { font-family: var(--ui-mono); font-size: .6rem; letter-spacing: .12em; text-transform: uppercase;
    color: var(--ui-muted); border: 1px solid var(--ui-border); border-radius: 999px; padding: .15rem .5rem; }
  .nav-links { margin-left: .5rem; }
  .nav-links a { font-size: .85rem; min-height: 36px; padding: .35rem .6rem; }
  .hdr-right { gap: .5rem; }
  .updated { font-family: var(--ui-mono); font-size: .66rem; letter-spacing: .04em; }
  .avatar { width: 32px; height: 32px; border-radius: 50%; background: var(--ui-accent-soft); color: var(--ui-accent);
    display: grid; place-items: center; border: 1px solid var(--ui-border); }
  .pill { font-family: var(--ui-mono); font-size: .62rem; letter-spacing: .06em; text-transform: uppercase; }
  @media (max-width: 760px) { .workspace { display: none; } .nav-links { display: none; } }

  .page-head { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-end; justify-content: space-between; margin: 0 0 1.35rem; }
  .page-head h1 { margin: 0; font-size: clamp(1.6rem, 3vw, 2rem); letter-spacing: -.03em; }
  .page-head p { margin: .3rem 0 0; color: var(--ui-text-2); font-size: .92rem; }
  .page-actions { display: flex; gap: .5rem; flex-wrap: wrap; }

  .login { max-width: 480px; border-radius: 14px; box-shadow: var(--ui-shadow); padding: clamp(1.4rem, 4vw, 2rem); margin: 3rem auto; }
  .login h1 { font-size: 1.7rem; letter-spacing: -.03em; }
  .field span { font-size: .8rem; }
  input[type=password], input[type=text], input[type=email], input[type=date], select { border-radius: 8px; background: var(--ui-surface); }
  .btn { border-radius: 8px; min-height: 42px; font-weight: 650; }
  .btn.primary:hover { background: var(--ui-accent-hover); border-color: var(--ui-accent-hover); }
  .btn.small { min-height: 36px; }

  .toolbar { border-radius: 12px; padding: .9rem 1rem; box-shadow: none; }
  .toolbar .field span { font-size: .72rem; }
  .status { border-radius: 8px; font-size: .88rem; }
  .layout { gap: 1.1rem; }
  .panel { border-radius: 12px; box-shadow: none; padding: 1.25rem; }
  .panel > h2 { font-size: 1.02rem; font-weight: 700; margin-bottom: 1rem; }
  .cards { gap: .85rem; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
  .card { background: var(--ui-surface); border-radius: 10px; padding: .95rem 1rem; }
  .card .label { font-family: var(--ui-mono); font-size: .6rem; letter-spacing: .1em; }
  .card .value { font-size: 1.7rem; letter-spacing: -.03em; }
  .card .sub { font-size: .76rem; }
  .pages li { font-size: .82rem; }
  pre.snippet { background: var(--ui-bg); border-radius: 8px; }
  #account-panel { background: var(--ui-surface); }
  #account-body p { font-size: .9rem; }
  .toast { border-radius: 10px; }

  /* --- drill-down modal --- */
  .modal { position: fixed; inset: 0; background: rgba(15,30,20,.45); display: flex; align-items: flex-start;
    justify-content: center; padding: clamp(1rem, 5vw, 3rem); z-index: 40; overflow: auto; }
  .modal.hidden { display: none; }
  .modal-card { background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: 12px;
    max-width: 640px; width: 100%; padding: 1.25rem; box-shadow: 0 20px 60px rgba(0,0,0,.25); }
  .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; margin-bottom: .4rem; }
  .modal-head h2 { margin: 0; font-size: 1.15rem; }
  .drill-list { display: grid; gap: .6rem; margin: .75rem 0; }
  .drill-row { border: 1px solid var(--ui-border); border-radius: 10px; padding: .75rem .85rem; background: var(--ui-bg); }
  .drill-meta { font-family: var(--ui-mono); font-size: .6rem; text-transform: uppercase; letter-spacing: .06em;
    color: var(--ui-muted); display: flex; flex-wrap: wrap; gap: .3rem 1rem; margin-bottom: .35rem; }
  .drill-comment { margin: .2rem 0; font-size: .9rem; overflow-wrap: anywhere; }
  .drill-row .btn { margin-top: .4rem; margin-right: .4rem; }
  .drill-links { display: flex; gap: .5rem; flex-wrap: wrap; border-top: 1px solid var(--ui-border); padding-top: .75rem; }
  /* --- layout pass: KPI grid, daily chart, segmented range --- */
  .workspace, .updated, .pill, .card .label, .drill-meta { font-size:12px; }
  .card .sub, .toolbar .field span { font-size:13px; }
  .btn, .btn.small { min-height:44px; }
  .kpi-grid { display:grid; gap:.85rem; grid-template-columns:repeat(4,minmax(0,1fr)); }
  @media (max-width:900px) { .kpi-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  @media (max-width:520px) { .kpi-grid { grid-template-columns:1fr; } }
  .kpi-grid .card { min-height:118px; display:flex; flex-direction:column; }
  .kpi-grid .card .sub { margin-top:auto; }
  .card.err .value { color:var(--sem-bad); }
  .lat-bar { position:relative; height:10px; border-radius:5px; background:var(--ui-surface-2); border:1px solid var(--ui-border); margin-top:.4rem; }
  .lat-bar i { position:absolute; left:0; top:0; bottom:0; background:var(--sem-info); border-radius:5px; display:block; }
  .lat-bar .lat-tick { position:absolute; top:-3px; bottom:-3px; width:3px; background:var(--sem-warn); border-radius:2px; }
  .fb-bar { display:flex; height:14px; border-radius:7px; overflow:hidden; border:1px solid var(--ui-border); margin-top:.4rem; }
  .fb-bar .fb-up { background:var(--sem-ok); } .fb-bar .fb-down { background:var(--sem-bad); }
  .chart-placeholder { border:1px dashed var(--ui-border-strong); border-radius:10px; padding:1.2rem; color:var(--ui-text-2); font-size:13px; }
  .kpi-grid .chart-placeholder { grid-column:1 / -1; }
  .daily-chart { display:flex; align-items:flex-end; gap:4px; height:150px; border-bottom:1px solid var(--ui-border); padding-top:.5rem; overflow-x:auto; }
  .daily-col { flex:1 1 22px; min-width:22px; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; height:100%; }
  .daily-bar { width:100%; max-width:34px; background:var(--sem-info); border-radius:4px 4px 0 0; min-height:2px;
    transform-origin:bottom; animation:kpi-bar-rise .55s ease both; animation-delay:calc(var(--i, 0) * 28ms); }
  .daily-val { font-size:11px; color:var(--ui-text-2); margin-bottom:2px; font-variant-numeric:tabular-nums; }
  .daily-lab { font-size:11px; color:var(--ui-muted); margin-top:.3rem; white-space:nowrap; }
  .kpi-viz { margin-top:.55rem; }
  .kpi-donut { width:58px; height:58px; display:block; }
  .kpi-donut .donut-track { fill:none; stroke:var(--ui-surface-2); stroke-width:8; }
  .kpi-donut .donut-val { fill:none; stroke:var(--sem-ok); stroke-width:8; stroke-linecap:round;
    stroke-dasharray:var(--c); stroke-dashoffset:var(--final); transform:rotate(-90deg); transform-origin:50% 50%;
    animation:kpi-donut-draw .9s ease both; }
  .kpi-donut .donut-txt { fill:var(--ui-text); font-size:13px; font-weight:700; font-family:var(--ui-mono); }
  .fb-viz { display:flex; align-items:center; gap:.6rem; margin-top:.45rem; }
  .kpi-bars { list-style:none; margin:.5rem 0 0; padding:0; display:grid; gap:.28rem; }
  .kpi-bars li { display:grid; grid-template-columns:minmax(74px,auto) minmax(0,1fr) auto; gap:.4rem; align-items:center; font-size:11px; color:var(--ui-text-2); }
  .kpi-bars .bar-track { height:8px; border-radius:4px; background:var(--ui-surface-2); overflow:hidden; }
  .kpi-bars .bar-fill { display:block; height:100%; width:var(--w, 0%); background:var(--sem-info); border-radius:4px;
    transform-origin:left; animation:kpi-bar-grow .6s ease both; animation-delay:calc(var(--i, 0) * 60ms); }
  .kpi-bars .bar-num { font-variant-numeric:tabular-nums; color:var(--ui-text); font-weight:650; }
  @keyframes kpi-bar-rise { from { transform:scaleY(0); } to { transform:scaleY(1); } }
  @keyframes kpi-bar-grow { from { transform:scaleX(0); } to { transform:scaleX(1); } }
  @keyframes kpi-donut-draw { from { stroke-dashoffset:var(--c); } to { stroke-dashoffset:var(--final); } }
  @media (prefers-reduced-motion: reduce) {
    .daily-bar, .kpi-bars .bar-fill, .kpi-donut .donut-val { animation:none; }
  }
  .range-seg { display:inline-flex; border:1px solid var(--ui-border-strong); border-radius:999px; overflow:hidden; flex:0 0 auto; }
  .range-seg button { min-height:44px; padding:0 1rem; border:0; background:transparent; color:var(--ui-text-2); cursor:pointer; font:inherit; font-size:13px; font-weight:650; }
  .range-seg button[aria-pressed="true"] { background:var(--btn-primary-bg); color:var(--btn-primary-fg); }
  .embed-status-row { display:flex; align-items:center; gap:.5rem; font-size:13px; padding:.45rem .9rem; margin:0 0 .9rem;
    border:1px solid var(--ui-border); border-radius:8px; background:var(--ui-surface); }
  .embed-status-row a { font-weight:650; }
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
  // The widget-specific embed route resolves the saved config and attribution
  // from the widget id, so the snippet no longer needs attributes or the key.
  return snippet.buildEmbed(apiBase, widgetId);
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
<meta name="color-scheme" content="light dark">
<title>Dashboard &middot; Chat Widget</title>
<script>(function(){try{var t=localStorage.getItem('pw-admin-theme')||'light';var d=t==='dark'||(t==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-admin-theme',d?'dark':'light');}catch(e){}})();</script>
<style>${CSS}</style>
</head>
<body data-authed="${authed ? '1' : '0'}">
<header class="hdr">
  <a class="brand" href="/marketing"><span class="mark" aria-hidden="true">W</span>PAGE/AWARE</a>
  <span class="workspace">Customer workspace</span>
  <nav class="nav-links" aria-label="Utility">
    <a href="/marketing">Help &amp; docs</a>
    <a href="/pricing">Plans</a>
  </nav>
  <div class="hdr-right">
    <span id="role-pill" class="pill hidden"></span>
    <span id="updated" class="updated"></span>
    ${ui.userMenu()}
  </div>
</header>

<section id="view-login" class="login ${authed ? 'hidden' : ''}">
  <h1>Sign in</h1>
  <p>Customer account (email + password) to manage your subscription, embed snippet and analytics.</p>
  <form id="customer-form">
    <label class="field" for="customer-email"><span>Email</span>
      <input id="customer-email" type="email" autocomplete="email" required>
    </label>
    <label class="field" for="customer-password"><span>Password (min 8 characters)</span>
      <input id="customer-password" type="password" autocomplete="current-password" required>
    </label>
    <div class="row">
      <button id="customer-submit" class="btn primary" type="submit">Sign in</button>
      <button id="customer-signup" class="btn" type="button">Create account</button>
    </div>
  </form>
  <p id="customer-error" class="error hidden" role="alert"></p>
  <p class="note">Checkout is a demo: no real charge, no card processed.</p>
</section>

<section id="view-app" class="${authed ? '' : 'hidden'}">
  <div class="dash-layout">
    ${dashNav.renderSidebar('overview')}
    <div class="dash-content">
  <div class="page-head">
    <div>
      <h1 id="page-title">Overview</h1>
      <p id="page-sub">Your subscription, embed and analytics at a glance.</p>
    </div>
    <div class="page-actions">
      <span id="status-pill" class="pill" data-state="good">● All clear</span>
      <button id="open-drill" class="btn hidden" type="button">Review flagged feedback</button>
      <button id="export-csv" class="btn" type="button">Export CSV</button>
      <a class="btn primary" href="/dashboard/studio?section=settings" id="create-widget-cta">Create widget</a>
    </div>
  </div>
  <div id="embed-status-row" class="embed-status-row"><div id="embed-body"><span class="muted">Embed status: loading…</span></div></div>
  <div class="toolbar" role="search">
    <label class="field" for="widget-select"><span>Widget</span>
      <select id="widget-select"><option value="">loading…</option></select>
    </label>
    <span class="range-seg" role="group" aria-label="Date range">
      <button type="button" id="range-7d" aria-pressed="true">7d</button>
      <button type="button" id="range-30d" aria-pressed="false">30d</button>
      <button type="button" id="range-custom" aria-pressed="false">Custom</button>
    </span>
    <label class="field hidden" id="from-field" for="from"><span>From</span><input id="from" type="date"></label>
    <label class="field hidden" id="to-field" for="to"><span>To</span><input id="to" type="date"></label>
    <button id="refresh" class="btn primary" type="button">Refresh</button>
  </div>

  <div id="status" class="status hidden" role="status" aria-live="polite"></div>

  <div id="account-panel" class="panel hidden">
    <h2 id="account-title">Account</h2>
    <div id="account-body"><p class="note">loading…</p></div>
  </div>

  <div id="summary-wrap" class="layout summary hidden">
    <div class="cards kpi-grid" id="cards"></div>
    <div class="panel">
      <h2>Conversations per day</h2>
      <div id="daily-chart"><div class="chart-placeholder">Daily activity will appear here once the widget records conversations.</div></div>
    </div>
    <div class="panel">
      <h2>Active pages (hashed)</h2>
      <ul id="pages" class="pages"><li class="muted">loading…</li></ul>
    </div>
  </div>
    </div>
  </div>
</section>

<div id="drill-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="drill-title" aria-describedby="drill-desc">
  <div class="modal-card">
    <div class="modal-head">
      <h2 id="drill-title">Flagged feedback</h2>
      <button id="drill-close" class="btn small" type="button">Close</button>
    </div>
    <p id="drill-desc" class="note">Thumbs-down feedback for this widget. Marking one reviewed removes it from the queue.</p>
    <div id="drill-state" class="note" role="status" aria-live="polite"></div>
    <div id="drill-list" class="drill-list"></div>
    <div class="drill-links">
      <button type="button" class="btn small" disabled title="No failure details are stored">Failed conversations</button>
      <button type="button" class="btn small" disabled title="No request-level samples are stored">5xx / blocked samples</button>
    </div>
  </div>
</div>

<div id="toast" class="toast hidden" role="status" aria-live="polite"></div>
<div id="sr-status" class="sr-only" aria-live="polite"></div>

<script>
(function () {
  'use strict';
  ${snippet.CLIENT_SOURCE}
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
    customerEmail: document.getElementById('customer-email'),
    customerPassword: document.getElementById('customer-password'),
    customerSubmit: document.getElementById('customer-submit'),
    customerSignup: document.getElementById('customer-signup'),
    customerError: document.getElementById('customer-error'),
    accountPanel: document.getElementById('account-panel'),
    accountBody: document.getElementById('account-body'),
    accountTitle: document.getElementById('account-title'),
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

  var state = { widgets: [], summary: null, widget: null, embedKey: null, embedKeyFor: null, rotated: false, csrf: null, customer: false };
  var isAnalyticsPage = window.location.pathname === '/dashboard/analytics';

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Client-side snippet builder: delegates to the shared pwBuildEmbedSnippet()
  // injected above, so the dashboard and Studio format snippets identically.
  function buildSnippet(apiBase, widgetId, embedKey) {
    return pwBuildEmbedSnippet(apiBase, widgetId);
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
    if (opts.method && opts.method !== 'GET' && state.csrf) init.headers['X-CSRF-Token'] = state.csrf;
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
    if (els.loginError) {
      if (message) { els.loginError.textContent = message; els.loginError.classList.remove('hidden'); }
      else { els.loginError.classList.add('hidden'); }
    }
    if (els.token) { els.token.value = ''; setTimeout(function () { els.token.focus(); }, 0); }
    if (els.customerEmail) setTimeout(function () { els.customerEmail.focus(); }, 0);
    sr('Sign in required.');
  }

  function showApp() {
    els.viewLogin.classList.add('hidden');
    els.viewApp.classList.remove('hidden');
    els.rolePill.classList.remove('hidden');
    els.logout.classList.remove('hidden');
    if (els.logout2) els.logout2.classList.remove('hidden');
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
    var hasData = (t.events || 0) > 0;
    var upPct = fb.total ? Math.round((fb.up / fb.total) * 100) : null;
    var latPct = timing.avgMs == null ? 0 : Math.min(100, Math.round((timing.avgMs / 2000) * 100));
    var maxPct = timing.maxMs == null ? 0 : Math.min(100, Math.round((timing.maxMs / 2000) * 100));
    function cardHtml(cls, label, value, sub) {
      return '<div class="card ' + cls + '"><div class="label">' + esc(label) + '</div>' +
        '<div class="value">' + esc(value) + '</div>' + sub + '</div>';
    }
    function donut(pct, label) {
      var p = Math.max(0, Math.min(100, pct || 0));
      var c = 2 * Math.PI * 26;
      var final = c - (p / 100) * c;
      return '<svg class="kpi-donut" viewBox="0 0 64 64" role="img" aria-label="' + esc(label) + '" style="--c:' + c.toFixed(1) + 'px;--final:' + final.toFixed(1) + 'px">' +
        '<circle class="donut-track" cx="32" cy="32" r="26"></circle>' +
        '<circle class="donut-val" cx="32" cy="32" r="26"></circle>' +
        '<text class="donut-txt" x="32" y="37" text-anchor="middle">' + p + '%</text></svg>';
    }
    function kpiBars() {
      var rows = [
        ['Conversations', t.conversations || 0],
        ['Messages', t.messages || 0],
        ['Suggestions', t.suggests || 0]
      ];
      var max = rows.reduce(function (m, r) { return Math.max(m, r[1]); }, 0);
      return '<ul class="kpi-bars" aria-label="Activity split: conversations, messages, suggestions">' +
        rows.map(function (r, i) {
          var pct = max ? Math.round((r[1] / max) * 100) : 0;
          return '<li><span>' + esc(r[0]) + '</span><span class="bar-track" aria-hidden="true"><i class="bar-fill" style="--w:' + pct + '%;--i:' + i + '"></i></span><span class="bar-num">' + esc(r[1]) + '</span></li>';
        }).join('') + '</ul>';
    }
    if (els.cards) {
      els.cards.innerHTML =
        cardHtml('', 'Conversations', t.conversations || 0, '<div class="sub">' + esc((t.messages || 0) + ' messages in range') + '</div>' + kpiBars()) +
        cardHtml('', 'Messages', t.messages || 0, '<div class="sub">chat requests</div>') +
        cardHtml('', 'Suggestions', t.suggests || 0, '<div class="sub">starter-question requests</div>') +
        cardHtml('', 'Feedback', upPct === null ? '0%' : upPct + '% up',
          '<div class="sub">' + (fb.up || 0) + ' up · ' + (fb.down || 0) + ' down · ' +
          (fb.helpfulRate == null ? '0%' : Math.round(fb.helpfulRate * 100) + '% helpful') + '</div>' +
          '<div class="fb-viz">' + donut(upPct === null ? 0 : upPct, 'Feedback: ' + (fb.up || 0) + ' up, ' + (fb.down || 0) + ' down') +
          '<span class="sub" aria-hidden="true">up / down split</span></div>' +
          '<div class="fb-bar" aria-hidden="true"><span class="fb-up" style="width:' + (upPct || 0) + '%"></span><span class="fb-down" style="width:' + (fb.total ? 100 - (upPct || 0) : 0) + '%"></span></div>') +
        cardHtml('', 'Avg latency', timing.avgMs == null ? '0 ms' : Math.round(timing.avgMs) + ' ms',
          '<div class="sub">' + (timing.samples || 0) + ' chat samples · 0–2s scale</div>' +
          '<div class="lat-bar" aria-hidden="true"><i style="width:' + latPct + '%"></i><span class="lat-tick" style="left:' + maxPct + '%"></span></div>') +
        cardHtml('', 'Max latency', timing.maxMs == null ? '0 ms' : Math.round(timing.maxMs) + ' ms',
          '<div class="sub">slowest chat · 2s max tick</div>' +
          '<div class="lat-bar" aria-hidden="true"><i style="width:' + maxPct + '%"></i><span class="lat-tick" style="left:100%"></span></div>') +
        cardHtml((errs.server || errs.client) ? 'err' : '', 'Errors', (errs.server || 0) + ' / ' + (errs.client || 0), '<div class="sub">server / client</div>') +
        cardHtml('', 'Fallbacks', data.fallbacks || 0, '<div class="sub">heuristic / no-key replies</div>');
    }
    var drillBtn = byId('open-drill');
    if (drillBtn) drillBtn.classList.toggle('hidden', !(fb.down > 0));
    var dailyBox = document.getElementById('daily-chart');
    if (dailyBox) {
      var daily = data.daily;
      if (!daily || !daily.length || !hasData) {
        dailyBox.innerHTML = '<div class="chart-placeholder">Daily activity will appear here once the widget records conversations.</div>';
      } else {
        var maxC = daily.reduce(function (m, d) { return Math.max(m, d.conversations || 0); }, 0);
        dailyBox.innerHTML = '<div class="daily-chart" role="img" aria-label="Conversations per day chart, maximum ' + maxC + '">' +
          daily.map(function (d, i) {
            var hgt = maxC ? Math.round(((d.conversations || 0) / maxC) * 100) : 0;
            return '<div class="daily-col" title="' + esc(d.date) + ': ' + esc(d.conversations) + ' conversations, ' + esc(d.messages) + ' messages">' +
              '<span class="daily-val">' + esc(d.conversations || 0) + '</span>' +
              '<div class="daily-bar" style="height:' + hgt + '%;--i:' + i + '"></div><span class="daily-lab">' + esc(String(d.date).slice(5)) + '</span></div>';
          }).join('') + '</div><p class="note">Conversations per day (unique sessions). Max: ' + maxC + '</p>';
      }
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
    paintStatus(data);
  }

  function applyWidgetToEmbed(widget, key) {
    if (!els.embedBody) return;
    if (isAnalyticsPage) {
      var st = widget.status || 'unknown';
      els.embedBody.innerHTML = '<span>Embed status: <strong>' + (st === 'active' ? '<span style="color:var(--sem-ok)">● active</span>' : esc(st)) +
        '</strong> · <a href="/dashboard/studio?section=installation">Copy the snippet from Installation</a></span>';
      return;
    }
    var origins = (widget.allowedOrigins || []).join(', ') || '(none configured)';
    var status = widget.status || 'unknown';
    var statusNote = status === 'active'
      ? 'Status: active — the embed is allowed to serve traffic.'
      : 'Status: ' + esc(status) + ' — embeds will be rejected in live mode until re-activated.';
    var snippet = buildSnippet(window.location.origin, widget.id, key);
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
        '<button id="rotate-btn" class="btn danger" type="button">Rotate embed key</button>' +
        '<button id="copy-btn" class="btn primary' + (key ? '' : ' hidden') + '" type="button">Copy snippet</button>' +
      '</div>' +
      '<div id="rotate-confirm" class="hidden" role="alertdialog" aria-labelledby="rotate-confirm-title">' +
        '<p id="rotate-confirm-title" class="warn">Confirm rotation: the old key is invalidated immediately and all existing snippets using it will break until updated. Continue?</p>' +
        '<div class="row">' +
          '<button id="rotate-confirm-yes" class="btn danger" type="button">Confirm rotate</button>' +
          '<button id="rotate-confirm-no" class="btn" type="button">Cancel</button>' +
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
          showStatus(
            'empty',
            '<strong>Create your first widget.</strong> No widgets yet for this access. ' +
              '<a href="/dashboard/settings">Create a widget</a> to start collecting analytics, or claim a template in ' +
              '<a href="/dashboard/templates">templates</a>.'
          );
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
      if (res.status === 402) { showBlocked(res.data); return; }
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
    var done = function () { showLogin('Signed out.'); };
    if (state.csrf) {
      // Customer session: clear the auth cookie via /auth/logout (CSRF-protected).
      api('/auth/logout', { method: 'POST', body: {} }).then(done, done);
    } else {
      api('/dashboard/api/session', { method: 'DELETE' }).then(done, function () { showLogin('Signed out (cleanup failed).'); });
    }
  }

  function paintAccount(entitled, reason, sub) {
    if (!els.accountPanel) return;
    // On the canonical Analytics page the account/billing card lives in
    // Settings; only the summary visibility follows entitlement here.
    if (isAnalyticsPage) {
      els.accountPanel.classList.add('hidden');
      if (els.summaryWrap) els.summaryWrap.classList.toggle('hidden', !entitled);
      return;
    }
    els.accountPanel.classList.remove('hidden');
    var endIso = sub && sub.currentPeriodEnd;
    var end = endIso ? new Date(endIso).toLocaleDateString() : '—';
    var daysLeft = endIso ? Math.ceil((new Date(endIso).getTime() - Date.now()) / 86400000) : null;
    var html, title;
    if (entitled) {
      els.summaryWrap.classList.remove('hidden');
      var expiring = typeof daysLeft === 'number' && daysLeft <= 7;
      var state = sub.cancelAtPeriodEnd ? 'cancel scheduled' : expiring ? 'expires soon' : 'active';
      title = 'Account — Enterprise (active)';
      html = '<p><span class="pill ' + (sub.cancelAtPeriodEnd || expiring ? 'warn' : 'owner') + '">' + esc(state) + '</span></p>' +
        '<p>Status: <b>' + esc(sub.status) + '</b> · expires on <b>' + esc(end) + '</b>' +
        (sub.cancelAtPeriodEnd ? ' (cancels at period end)' : ' (renews automatically)') +
        (sub.paymentMethod && sub.paymentMethod.label ? ' · payment: ' + esc(sub.paymentMethod.label) : '') + '</p>' +
        '<div class="row">' +
        (sub.cancelAtPeriodEnd
          ? '<button id="ac-resume" class="btn" type="button">Resume renewal</button>'
          : '<button id="ac-cancel" class="btn" type="button">Cancel at period end</button>') +
        '<button id="ac-method" class="btn" type="button">Change payment method</button>' +
        '</div>';
    } else {
      els.summaryWrap.classList.add('hidden');
      title = 'Account — blocked (renew required)';
      html = '<p><span class="pill warn">' + esc(reason || 'lapsed') + '</span></p>' +
        '<p class="warn">This dashboard and widget embeds require an active Enterprise subscription.</p>' +
        '<p class="note">Expired on <b>' + esc(end) + '</b>. Demo checkout &mdash; no real charge, no card processed.</p>' +
        '<div class="row"><button id="ac-subscribe" class="btn primary" type="button">Renew (demo checkout)</button></div>';
    }
    els.accountTitle.textContent = title;
    els.accountBody.innerHTML = html;
    var sub2 = els.accountBody.querySelector('#ac-subscribe');
    if (sub2) sub2.addEventListener('click', manageSubscribe);
    var canc = els.accountBody.querySelector('#ac-cancel');
    if (canc) canc.addEventListener('click', manageCancel);
    var res = els.accountBody.querySelector('#ac-resume');
    if (res) res.addEventListener('click', manageResume);
    var meth = els.accountBody.querySelector('#ac-method');
    if (meth) meth.addEventListener('click', changeMethod);
  }

  function renderAccount(me) {
    if (!els.accountPanel) return;
    if (me.role !== 'customer') {
      els.accountPanel.classList.add('hidden');
      els.summaryWrap.classList.remove('hidden');
      state.customer = false;
      return;
    }
    state.customer = true;
    paintAccount(!!me.entitled, me.reason, me.subscription);
  }

  function showBlocked(payload) {
    paintAccount(false, payload.reason, payload.subscription);
  }

  function refreshCustomer() {
    api('/dashboard/api/me').then(function (res) {
      if (res.status === 401) { showLogin('Session expired. Sign in again.'); return; }
      if (res.ok && res.data.role === 'customer') {
        renderAccount(res.data);
        if (res.data.entitled) {
          var id = currentWidgetId();
          if (id) loadSummary(id);
        }
      } else if (res.ok) {
        els.accountPanel.classList.add('hidden');
        els.summaryWrap.classList.remove('hidden');
      }
    }).catch(function () {});
  }

  function manageSubscribe() {
    api('/api/checkout', { method: 'POST', body: {} }).then(function (res) {
      if (res.ok || res.status === 201) { toast('Demo subscription active (no real charge).'); refreshCustomer(); }
      else if (res.status === 402) { showBlocked(res.data); }
      else showStatus('error', 'Checkout failed (' + res.status + ').');
    }).catch(function () { showStatus('error', 'Network error during checkout.'); });
  }
  function manageCancel() {
    api('/api/subscription/cancel', { method: 'POST', body: {} }).then(function (res) {
      if (res.ok) { toast('Cancellation scheduled (access until period end).'); refreshCustomer(); }
      else showStatus('error', 'Cancel failed (' + res.status + ').');
    }).catch(function () {});
  }
  function manageResume() {
    api('/api/subscription/resume', { method: 'POST', body: {} }).then(function (res) {
      if (res.ok) { toast('Resumed.'); refreshCustomer(); }
      else showStatus('error', 'Resume failed (' + res.status + ').');
    }).catch(function () {});
  }
  function changeMethod() {
    var label = window.prompt('New fake payment method label:', 'Demo card');
    if (label === null) return;
    api('/api/subscription/payment-method', { method: 'POST', body: { label: label } }).then(function (res) {
      if (res.ok) { toast('Payment method updated.'); refreshCustomer(); }
      else showStatus('error', 'Update failed (' + res.status + ').');
    }).catch(function () {});
  }

  function onCustomerLogin(mode) {
    return function (e) {
      e.preventDefault();
      if (els.customerError) els.customerError.classList.add('hidden');
      var email = els.customerEmail ? els.customerEmail.value : '';
      var password = els.customerPassword ? els.customerPassword.value : '';
      var path = mode === 'signup' ? '/auth/signup' : '/auth/login';
      api(path, { method: 'POST', body: { email: email, password: password } }).then(function (res) {
        if (res.ok && res.data && res.data.csrf) {
          state.csrf = res.data.csrf;
          if (els.customerPassword) els.customerPassword.value = '';
          // Land on the canonical overview after any customer sign-in/sign-up.
          window.location.href = '/dashboard/overview';
          return;
        } else if (res.status === 409) {
          if (els.customerError) { els.customerError.textContent = 'That email already has an account.'; els.customerError.classList.remove('hidden'); }
        } else if (res.status === 401) {
          if (els.customerError) { els.customerError.textContent = 'Invalid email or password.'; els.customerError.classList.remove('hidden'); }
        } else if (els.customerError) {
          els.customerError.textContent = 'Sign in failed (' + res.status + ').';
          els.customerError.classList.remove('hidden');
        }
      }).catch(function () { if (els.customerError) { els.customerError.textContent = 'Network error.'; els.customerError.classList.remove('hidden'); } });
    };
  }

  function boot() {
    var authed = els.body.getAttribute('data-authed') === '1';
    if (!authed) { showLogin(); return; }
    loadingDefaults();
    api('/dashboard/api/me').then(function (res) {
      if (res.status === 401) { showLogin('Session expired. Sign in again.'); return; }
      if (!res.ok) { showStatus('error', 'Could not load account (' + res.status + ').'); return; }
      var me = res.data;
      if (me.role === 'customer') {
        state.csrf = me.csrf || null;
        showApp();
        setRole('customer');
        renderAccount(me);
        if (me.entitled) {
          loadWidgets().then(function (w) {
            if (w) { els.widgetSelect.value = w.id; refresh(); }
            else if (els.widgetSelect && els.widgetSelect.options.length > 1) refresh();
          });
        } else {
          showBlocked(me);
        }
      } else {
        state.customer = false;
        showApp();
        setRole(me.role);
        loadWidgets().then(function (w) {
          if (w) { els.widgetSelect.value = w.id; refresh(); }
          else if (els.widgetSelect && els.widgetSelect.options.length > 1) refresh();
        });
      }
    }).catch(function () { showStatus('error', 'Network error while loading account.'); });
  }

  if (els.loginForm) els.loginForm.addEventListener('submit', onLogin);
  if (els.refresh) els.refresh.addEventListener('click', refresh);
  [['range-7d', 7], ['range-30d', 30]].forEach(function (pair) {
    var b = document.getElementById(pair[0]); if (!b) return;
    b.addEventListener('click', function () {
      ['range-7d', 'range-30d', 'range-custom'].forEach(function (id) {
        var x = document.getElementById(id); if (x) x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      });
      var end = new Date(), start = new Date(end.getTime() - pair[1] * 86400000);
      if (els.from) els.from.value = toDateInput(start.toISOString());
      if (els.to) els.to.value = toDateInput(end.toISOString());
      setCustomFields(false);
      refresh();
    });
  });
  function setCustomFields(on) {
    var show = on || !isAnalyticsPage;
    var f = document.getElementById('from-field'), t = document.getElementById('to-field');
    if (f) f.classList.toggle('hidden', !show);
    if (t) t.classList.toggle('hidden', !show);
  }
  setCustomFields(false);
  var rangeCustom = document.getElementById('range-custom');
  if (rangeCustom) rangeCustom.addEventListener('click', function () {
    ['range-7d', 'range-30d', 'range-custom'].forEach(function (id) {
      var x = document.getElementById(id); if (x) x.setAttribute('aria-pressed', x === rangeCustom ? 'true' : 'false');
    });
    setCustomFields(true);
    if (els.from) els.from.focus();
  });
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

  var customerForm = document.getElementById('customer-form');
  if (customerForm) customerForm.addEventListener('submit', onCustomerLogin('login'));
  var customerSignup = document.getElementById('customer-signup');
  if (customerSignup) customerSignup.addEventListener('click', function (e) {
    e.preventDefault();
    onCustomerLogin('signup')({ preventDefault: function () {} });
  });

  // The same page serves /dashboard and /dashboard/analytics, so mark the
  // sidebar entry that matches the current URL.
  (function markSidebar() {
    var path = window.location.pathname;
    document.querySelectorAll('.dash-side-nav a').forEach(function (a) {
      if (a.getAttribute('href') === path) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    // Same page serves both routes: give each a distinct title.
    if (path.indexOf('/analytics') !== -1) {
      var title = document.getElementById('page-title');
      var sub = document.getElementById('page-sub');
      if (title) title.textContent = 'Analytics';
      if (sub) sub.textContent = 'Per-widget activity for the selected range.';
    }
  })();

  // Admin appearance: light / dark / system, persisted and applied without a flash.
  (function themeToggle() {
    var btn = document.getElementById('admin-theme');
    if (!btn) return;
    var order = ['light', 'dark', 'system'];
    var labelFor = { light: 'Light', dark: 'Dark', system: 'Auto' };
    var stored = 'system';
    try { stored = localStorage.getItem('pw-admin-theme') || 'light'; } catch (e) { /* ignore */ }
    function setThemeLabel() {
      var label = document.getElementById('admin-theme-label');
      if (label) label.textContent = labelFor[stored] || 'Auto';
      else btn.textContent = labelFor[stored] || 'Auto';
    }
    setThemeLabel();
    btn.addEventListener('click', function () {
      stored = order[(order.indexOf(stored) + 1) % order.length];
      try { localStorage.setItem('pw-admin-theme', stored); } catch (e) { /* ignore */ }
      var dark = stored === 'dark' ||
        (stored === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.setAttribute('data-admin-theme', dark ? 'dark' : 'light');
      setThemeLabel();
    });
  })();

  // ---- analytics drill-down + CSV export ------------------------------
  function byId(id) { return document.getElementById(id); }
  var drillModal = byId('drill-modal');
  var drillList = byId('drill-list');
  var drillLastFocus = null;

  function drillRow(row) {
    var card = document.createElement('div'); card.className = 'drill-row';
    var meta = document.createElement('div'); meta.className = 'drill-meta';
    [row.receivedAt ? new Date(row.receivedAt).toLocaleString() : 'unknown date',
      row.mode || 'mode ?', row.model || 'model ?'].forEach(function (text) {
      var span = document.createElement('span'); span.textContent = text; meta.appendChild(span);
    });
    card.appendChild(meta);

    var full = row.comment || '(no comment)';
    var comment = document.createElement('p'); comment.className = 'drill-comment';
    comment.textContent = full.length > 140 ? full.slice(0, 140) + '…' : full;
    card.appendChild(comment);
    if (full.length > 140) {
      var more = document.createElement('button'); more.type = 'button'; more.className = 'btn small'; more.textContent = 'Show more';
      more.addEventListener('click', function () { comment.textContent = full; more.remove(); });
      card.appendChild(more);
    }

    var convo = document.createElement('p'); convo.className = 'note'; convo.style.margin = '.25rem 0';
    convo.textContent = row.messageId ? 'Conversation: message ' + row.messageId : 'Conversation: not linked to a stored message';
    card.appendChild(convo);

    if (row.pageUrl) {
      var link = document.createElement('a'); link.href = row.pageUrl; link.target = '_blank';
      link.rel = 'noopener noreferrer'; link.className = 'note'; link.textContent = 'Page: ' + row.pageUrl;
      card.appendChild(link);
    }

    var review = document.createElement('button'); review.type = 'button'; review.className = 'btn small primary';
    review.textContent = 'Mark reviewed';
    review.addEventListener('click', function () {
      review.disabled = true; review.textContent = 'Marking…';
      api('/api/feedback/' + encodeURIComponent(row.id) + '/review', { method: 'POST', body: {} }).then(function (r) {
        if (!r.ok) { review.disabled = false; review.textContent = 'Mark reviewed'; toast('Could not mark reviewed (' + r.status + ')'); return; }
        card.remove();
        var left = drillList.children.length;
        byId('drill-state').textContent = left ? left + ' item(s) awaiting review' : 'Nothing flagged. All clear.';
      });
    });
    card.appendChild(review);
    return card;
  }

  function loadDrill() {
    var id = currentWidgetId();
    byId('drill-state').textContent = 'Loading…';
    drillList.innerHTML = '';
    if (!id) { byId('drill-state').textContent = 'Select a widget first.'; return; }
    api('/dashboard/api/widgets/' + encodeURIComponent(id) + '/flagged-feedback').then(function (r) {
      if (r.status === 402) { byId('drill-state').textContent = 'Subscription required.'; return; }
      if (!r.ok) { byId('drill-state').textContent = 'Could not load flagged feedback (' + r.status + ').'; return; }
      var rows = (r.data && r.data.rows) || [];
      if (!rows.length) { byId('drill-state').textContent = 'Nothing flagged. All clear.'; return; }
      byId('drill-state').textContent = rows.length + ' item(s) awaiting review';
      rows.forEach(function (row) { drillList.appendChild(drillRow(row)); });
    }).catch(function () { byId('drill-state').textContent = 'Network error.'; });
  }
  function openDrill() {
    drillLastFocus = document.activeElement;
    drillModal.classList.remove('hidden');
    byId('drill-close').focus();
    loadDrill();
  }
  function closeDrill() {
    drillModal.classList.add('hidden');
    if (drillLastFocus && drillLastFocus.focus) drillLastFocus.focus();
  }
  byId('open-drill') && byId('open-drill').addEventListener('click', openDrill);
  byId('drill-close') && byId('drill-close').addEventListener('click', closeDrill);
  drillModal && drillModal.addEventListener('click', function (e) { if (e.target === drillModal) closeDrill(); });
  document.addEventListener('keydown', function (e) {
    if (!drillModal || drillModal.classList.contains('hidden')) return;
    if (e.key === 'Escape') { e.preventDefault(); closeDrill(); return; }
    if (e.key !== 'Tab') return;
    var items = drillModal.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])');
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  function paintStatus(data) {
    var pill = byId('status-pill'); if (!pill) return;
    var errors = data.errors || {};
    // The summary carries server/client errors and fallbacks; blocked requests
    // are not in this payload, so they are not counted here.
    var issues = (errors.server || 0) + (errors.client || 0) + (data.fallbacks || 0);
    pill.textContent = issues ? '● ' + issues + ' issue' + (issues === 1 ? '' : 's') : '● All clear';
    pill.setAttribute('data-state', issues ? 'warn' : 'good');
  }

  function exportCsv() {
    var data = state.summary || {};
    var t = data.totals || {}, tm = data.timing || {}, er = data.errors || {}, fb = data.feedback || {};
    var rows = [['section', 'label', 'value'],
      ['totals', 'conversations', t.conversations || 0], ['totals', 'messages', t.messages || 0],
      ['totals', 'suggests', t.suggests || 0], ['totals', 'feedbacks', t.feedbacks || 0],
      ['timing', 'avgMs', tm.avgMs == null ? '' : Math.round(tm.avgMs)], ['timing', 'maxMs', tm.maxMs == null ? '' : Math.round(tm.maxMs)],
      ['timing', 'samples', tm.samples || 0],
      ['errors', 'server', er.server || 0], ['errors', 'client', er.client || 0],
      ['fallbacks', 'count', data.fallbacks || 0],
      ['feedback', 'up', fb.up || 0], ['feedback', 'down', fb.down || 0],
      ['feedback', 'helpfulRate', fb.helpfulRate == null ? '' : Math.round(fb.helpfulRate * 100) + '%']];
    (data.pages || []).forEach(function (p) { rows.push(['pages', p.hash, p.count]); });
    var csv = rows.map(function (r) {
      return r.map(function (cell) {
        var s = String(cell == null ? '' : cell);
        return /[",\\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\\n');
    var widget = currentWidgetId() || 'all';
    var from = (els.from && els.from.value) || '7d';
    var to = (els.to && els.to.value) || 'now';
    var name = 'analytics-' + widget + '-' + from + '_' + to + '.csv';
    var blob = new Blob([csv], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast('Exported ' + name);
  }
  byId('export-csv') && byId('export-csv').addEventListener('click', exportCsv);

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
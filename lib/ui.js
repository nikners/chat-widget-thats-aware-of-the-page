'use strict';

/**
 * Shared visual system for every server-rendered page.
 *
 * One neutral, light-first design (with an automatic dark scheme) replaces the
 * scattered terminal-green look that used to live in dashboard.js, admin.js and
 * the marketing page. Everything here is plain CSS plus a tiny HTML shell
 * helper: no external fonts, no CDN, no build step, keeping the project's
 * zero-dependency promise.
 *
 * Consumers:
 *   - server.js        marketing + login/signup
 *   - lib/dashboard.js customer dashboard (keeps its own markup/JS)
 *   - lib/admin.js     platform admin (keeps its own markup/JS)
 *
 * Only presentation lives here. No data, auth or routing decisions.
 */

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ------------------------------------------------------------------ */
/* Tokens                                                              */
/* ------------------------------------------------------------------ */

const TOKENS = `
:root {
  color-scheme: light;
  /* Light botanical green. Text and filled controls use an AA-safe darker
     shade of the primary green so small labels clear WCAG AA on the sage
     background; the lighter greens are kept for decorative strokes. */
  --ui-bg: #EAF1E8;
  --ui-surface: #F4F7F1;
  --ui-surface-2: #E2EBDF;
  --ui-elevated: #DCE8DA;
  --ui-text: #193D29;
  --ui-text-2: #526657;
  --ui-muted: #566A59;
  --ui-border: #CBD9C9;
  --ui-border-strong: #B7C9B5;
  --ui-accent: #456F50;
  --ui-accent-hover: #3B6044;
  --ui-accent-pale: #86B991;
  --ui-accent-text: #456F50;
  --ui-accent-ink: #FFFFFF;
  --btn-primary-bg: #456F50;
  --btn-primary-fg: #FFFFFF;
  --ui-accent-soft: #DCE8DA;
  --ui-warm: #B9D7B9;
  --ui-good: #456F50;
  --ui-good-soft: #DCE8DA;
  --ui-bad: #A23B2E;
  --ui-bad-soft: #F3DAD5;
  --ui-warn: #8A5A13;
  --ui-warn-soft: #F6E8CC;
  --ui-neutral: #3A6B82;
  --ui-neutral-soft: #DCE8EA;
  --ui-radius: 18px;
  --ui-radius-sm: 10px;
  --ui-shadow: 0 1px 2px rgba(25,61,41,.06), 0 8px 24px rgba(25,61,41,.06);
  --font-sans: "Manrope", "Inter Tight", "Segoe UI Variable", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --ui-font: var(--font-sans);
  --ui-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
}
`;

/* ------------------------------------------------------------------ */
/* Base                                                                */
/* ------------------------------------------------------------------ */

const BASE = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-behavior: smooth; scroll-padding-top: 88px; }
body {
  margin: 0; min-height: 100vh;
  background: var(--ui-bg); color: var(--ui-text);
  font-family: var(--font-sans); font-size: 15px; line-height: 1.6;
  -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
}
button, input, select, textarea, label { font-family: inherit; }
.ui-main { animation: pw-page-fade .18s ease-out both; }
@keyframes pw-page-fade { from { opacity: 0; } to { opacity: 1; } }
h1, h2, h3, h4 { line-height: 1.18; margin: 0 0 .5em; font-weight: 700; letter-spacing: -.025em; }
h1 { font-size: 2rem; }
h2 { font-size: 1.3rem; }
h3 { font-size: 1.05rem; }
p { margin: 0 0 1em; }
a { color: var(--ui-accent); text-underline-offset: 2px; }
a:hover { text-decoration-thickness: 2px; }
code, pre, .ui-mono { font-family: var(--ui-mono); }
img { max-width: 100%; height: auto; }
:focus-visible { outline: 2px solid var(--ui-accent); outline-offset: 2px; border-radius: 3px; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
.muted { color: var(--ui-muted); }
.hidden { display: none !important; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: .001ms !important; animation-iteration-count: 1 !important;
    transition-duration: .001ms !important; scroll-behavior: auto !important;
  }
  .ui-main { animation: none; }
}
`;

/* ------------------------------------------------------------------ */
/* Components                                                          */
/* ------------------------------------------------------------------ */

const COMPONENTS = `
/* --- shell / navigation --- */
.ui-shell { min-height: 100vh; display: flex; flex-direction: column; }
.ui-nav {
  position: sticky; top: 0; z-index: 20;
  display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1.25rem;
  padding: .7rem clamp(1rem, 4vw, 2rem);
  background: color-mix(in srgb, var(--ui-bg) 86%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--ui-border) 70%, transparent);
  backdrop-filter: blur(14px);
  transition: background-color .25s ease, border-color .25s ease;
}
.ui-nav.is-scrolled { background: color-mix(in srgb, var(--ui-surface-2) 94%, transparent); box-shadow: 0 6px 24px rgba(0,0,0,.2); }
.ui-brand { display: inline-flex; align-items: center; gap: .55rem; font-weight: 750; color: var(--ui-text); text-decoration: none; font-size: 1rem; letter-spacing: -.02em; }
.ui-brand .ui-mark { width: 1.75rem; height: 1.75rem; display: inline-grid; place-items: center;
  background: var(--ui-accent); color: var(--ui-accent-ink); border-radius: 8px; font-size: .85rem; font-weight: 800; }
.ui-nav-links { display: flex; flex-wrap: wrap; align-items: center; gap: .15rem .25rem; margin-left: auto; }
.ui-nav-links a, .ui-nav-links .ui-navlink {
  color: var(--ui-text-2); text-decoration: none; padding: .5rem .8rem; border-radius: 999px;
  font-size: .9rem; font-weight: 550; min-height: 40px; display: inline-flex; align-items: center;
  transition: color .2s ease, background-color .2s ease;
}
.ui-nav-links a:hover, .ui-nav-links .ui-navlink:hover { color: var(--ui-text); background: var(--ui-elevated); }
.ui-nav-links [aria-current="page"] { color: var(--ui-accent-text); background: var(--ui-accent-soft); }
.ui-nav-actions { display: flex; align-items: center; gap: .5rem; }
.ui-nav-actions .ui-btn { min-height: 38px; padding: 0 1rem; font-size: .88rem; }
@media (max-width: 760px) {
  .ui-nav { gap: .35rem .75rem; }
  .ui-nav-links { order: 3; width: 100%; margin-left: 0; justify-content: center; }
  .ui-nav-actions { margin-left: auto; }
}
.ui-main { flex: 1 1 auto; width: 100%; max-width: 1120px; margin: 0 auto; padding: clamp(1.25rem, 4vw, 2.5rem) clamp(1rem, 4vw, 2rem) 4rem; }
.ui-main--narrow { max-width: 720px; }
.ui-footer { border-top: 1px solid var(--ui-border); padding: 1.25rem clamp(1rem, 4vw, 2rem);
  color: var(--ui-muted); font-size: .85rem; display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; align-items: center; }
.ui-footer a { color: var(--ui-muted); }

/* --- layout helpers --- */
.ui-stack > * + * { margin-top: 1rem; }
.ui-row { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; }
.ui-grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); }
.ui-spread { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: space-between; }
.ui-kicker { text-transform: uppercase; letter-spacing: .08em; font-size: .72rem; font-weight: 700; color: var(--ui-muted); margin: 0 0 .4rem; }

/* --- cards / panels --- */
.ui-card, .ui-panel {
  background: var(--ui-surface); border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius); padding: 1.35rem;
  transition: border-color .25s ease, transform .25s ease, background-color .25s ease;
}
.ui-card > :last-child, .ui-panel > :last-child { margin-bottom: 0; }
.ui-card--flush { padding: 0; overflow: hidden; }
.ui-hero { padding: clamp(1.5rem, 5vw, 3rem); }
.ui-hero h1 { font-size: clamp(1.8rem, 4.5vw, 2.75rem); }

/* --- buttons --- */
.ui-btn, button.ui-btn {
  font: inherit; font-weight: 600; cursor: pointer; text-decoration: none;
  display: inline-flex; align-items: center; justify-content: center; gap: .5rem;
  min-height: 44px; padding: 0 1.2rem; border-radius: 999px;
  border: 1px solid var(--ui-border-strong); background: transparent; color: var(--ui-text);
  transition: background-color .22s ease, border-color .22s ease, color .22s ease, transform .22s ease;
}
.ui-btn:hover { background: var(--ui-elevated); border-color: var(--ui-accent); color: var(--ui-text); }
.ui-btn--primary, a.ui-btn--primary, :root .ui-btn--primary { background: var(--btn-primary-bg); border-color: var(--btn-primary-bg); color: var(--btn-primary-fg); font-weight: 700; }
.ui-btn--primary:hover, a.ui-btn--primary:hover, :root .ui-btn--primary:hover { background: var(--ui-accent-hover); border-color: var(--ui-accent-hover); color: var(--btn-primary-fg); }
.ui-btn--pill { border-radius: 999px; padding: 0 1.5rem; }
.ui-btn--lg { min-height: 50px; font-size: 1rem; }
.ui-btn--danger { color: var(--ui-bad); border-color: color-mix(in srgb, var(--ui-bad) 45%, var(--ui-border)); }
.ui-btn--danger:hover { background: var(--ui-bad-soft); }
.ui-btn--ghost { border-color: transparent; background: transparent; }
.ui-btn--ghost:hover { background: var(--ui-surface-2); }
.ui-btn--sm { min-height: 44px; padding: 0 .7rem; font-size: .85rem; }
.ui-btn:disabled, .ui-btn[aria-disabled="true"] { opacity: .5; cursor: not-allowed; }

/* --- shared user menu (theme + sign out) --- */
.ui-user-menu { position:relative; display:inline-flex; flex:0 0 auto; }
.ui-user-menu > summary { list-style:none; cursor:pointer; display:inline-flex; align-items:center; gap:.5rem;
  min-height:44px; padding:0 .85rem; border-radius:999px; border:1px solid var(--ui-border-strong);
  background:var(--ui-surface); color:var(--ui-text); font-size:13px; font-weight:650; }
.ui-user-menu > summary::-webkit-details-marker { display:none; }
.ui-user-menu .ui-avatar { width:26px; height:26px; border-radius:50%; background:var(--ui-accent-soft);
  color:var(--ui-accent-text); display:grid; place-items:center; border:1px solid var(--ui-border); flex:0 0 auto; }
.ui-user-menu .ui-menu-pop { position:absolute; right:0; top:calc(100% + 6px); z-index:60; min-width:190px;
  display:none; flex-direction:column; gap:.25rem; background:var(--ui-elevated); border:1px solid var(--ui-border-strong);
  border-radius:10px; padding:.4rem; box-shadow:0 12px 32px rgba(25,61,41,.16); }
.ui-user-menu[open] .ui-menu-pop { display:flex; }
.ui-user-menu .ui-menu-pop button { width:100%; min-height:44px; padding:0 .8rem; text-align:left;
  border:1px solid transparent; border-radius:8px; background:transparent; color:var(--ui-text);
  font:inherit; font-size:13px; font-weight:600; cursor:pointer; }
.ui-user-menu .ui-menu-pop button:hover { background:var(--ui-surface-2); border-color:var(--ui-border); }
.ui-user-menu .ui-menu-pop button svg { width:15px; height:15px; margin-right:.5rem; vertical-align:-2px; fill:none; stroke:currentColor;
  stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; transition:transform .25s ease; }
.ui-user-menu .ui-menu-pop button:hover svg { transform:rotate(-14deg) scale(1.08); }
@media (prefers-reduced-motion: reduce) { .ui-user-menu .ui-menu-pop button svg { transition:none; } .ui-user-menu .ui-menu-pop button:hover svg { transform:none; } }
@media (max-width:760px) { .ui-user-menu > summary .ui-user-name { display:none; } }

/* --- badges --- */
.ui-badge { display: inline-flex; align-items: center; gap: .35rem; padding: .2rem .55rem;
  border-radius: 999px; font-size: .75rem; font-weight: 650; border: 1px solid transparent;
  background: var(--ui-surface-2); color: var(--ui-text); white-space: nowrap; }
.ui-badge--good { background: var(--ui-good-soft); color: var(--ui-good); }
.ui-badge--bad { background: var(--ui-bad-soft); color: var(--ui-bad); }
.ui-badge--warn { background: var(--ui-warn-soft); color: var(--ui-warn); }
.ui-badge--info { background: var(--ui-neutral-soft); color: var(--ui-neutral); }
.ui-badge--accent { background: var(--ui-accent-soft); color: var(--ui-accent); }

/* --- forms --- */
.ui-field { display: block; margin: 0 0 1rem; }
.ui-field > span, .ui-label { display: block; font-size: .85rem; font-weight: 600; margin-bottom: .35rem; }
.ui-input, input.ui-input, select.ui-input, textarea.ui-input {
  width: 100%; min-height: 44px; padding: .55rem .7rem;
  font: inherit; color: var(--ui-text); background: var(--ui-surface);
  border: 1px solid var(--ui-border-strong); border-radius: var(--ui-radius-sm);
}
.ui-input:focus { outline: 2px solid var(--ui-accent); outline-offset: -1px; }
.ui-help { font-size: .8rem; color: var(--ui-muted); margin: .3rem 0 0; }

/* --- tables --- */
.ui-table-wrap { overflow-x: auto; border-radius: var(--ui-radius); }
.ui-table { width: 100%; border-collapse: collapse; font-size: .875rem; }
.ui-table th, .ui-table td { text-align: left; padding: .6rem .7rem; border-bottom: 1px solid var(--ui-border); }
.ui-table th { font-size: .72rem; text-transform: uppercase; letter-spacing: .06em; color: var(--ui-muted); }
.ui-table tr:last-child td { border-bottom: 0; }

/* --- alerts / states --- */
.ui-alert { border: 1px solid var(--ui-border); border-left-width: 4px; border-radius: var(--ui-radius-sm);
  padding: .8rem 1rem; margin: 0 0 1rem; background: var(--ui-surface); }
.ui-alert--info { border-left-color: var(--ui-neutral); background: var(--ui-neutral-soft); }
.ui-alert--good { border-left-color: var(--ui-good); background: var(--ui-good-soft); }
.ui-alert--warn { border-left-color: var(--ui-warn); background: var(--ui-warn-soft); }
.ui-alert--bad { border-left-color: var(--ui-bad); background: var(--ui-bad-soft); }
.ui-alert > :last-child { margin-bottom: 0; }
.ui-empty { text-align: center; padding: 2rem 1rem; color: var(--ui-muted); border: 1px dashed var(--ui-border-strong); border-radius: var(--ui-radius); }
.ui-loading { display: inline-flex; align-items: center; gap: .5rem; color: var(--ui-muted); }
.ui-spinner { width: 1rem; height: 1rem; border: 2px solid var(--ui-border-strong); border-top-color: var(--ui-accent);
  border-radius: 50%; animation: ui-spin .8s linear infinite; }
@keyframes ui-spin { to { transform: rotate(360deg); } }

/* --- misc --- */
.ui-code { background: var(--ui-surface-2); border: 1px solid var(--ui-border); border-radius: var(--ui-radius-sm);
  padding: .6rem .75rem; font-family: var(--ui-mono); font-size: .82rem; white-space: pre-wrap; word-break: break-word; overflow-x: auto; }
.ui-list { list-style: none; margin: 0; padding: 0; }
.ui-list > li { padding: .6rem 0; border-top: 1px solid var(--ui-border); }
.ui-list > li:first-child { border-top: 0; }
.ui-divider { border: 0; border-top: 1px solid var(--ui-border); margin: 1.25rem 0; }
.ui-steps { counter-reset: step; list-style: none; padding: 0; margin: 0; }
.ui-steps > li { position: relative; padding-left: 2.2rem; margin-bottom: .9rem; }
.ui-steps > li::before { counter-increment: step; content: counter(step);
  position: absolute; left: 0; top: 0; width: 1.5rem; height: 1.5rem; border-radius: 50%;
  background: var(--ui-accent-soft); color: var(--ui-accent); font-weight: 700; font-size: .8rem;
  display: grid; place-items: center; }
.ui-tags { display: flex; flex-wrap: wrap; gap: .4rem; }
`;

const CSS = TOKENS + BASE + COMPONENTS;

/* ------------------------------------------------------------------ */
/* Page shell                                                          */
/* ------------------------------------------------------------------ */

/** Shared user menu (appearance + sign out) used by every dashboard shell. */
function userMenu() {
  return `<details class="ui-user-menu">
  <summary aria-label="Account menu"><span class="ui-avatar" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/></svg></span><span class="ui-user-name">Account</span><span aria-hidden="true">▾</span></summary>
  <div class="ui-menu-pop">
    <button id="admin-theme" type="button" aria-label="Switch dashboard appearance"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><span id="admin-theme-label">Light</span></button>
    <button id="logout" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>Sign out</button>
  </div>
</details>`;
}

const USER_MENU_SCRIPT = `(function(){
  var btn=document.getElementById('admin-theme');
  if(btn){
    var order=['light','dark','system'], labelFor={light:'Light',dark:'Dark',system:'Auto'}, stored='light';
    try{stored=localStorage.getItem('pw-admin-theme')||'light';}catch(e){}
    function setThemeLabel(){
      var label=document.getElementById('admin-theme-label');
      if(label) label.textContent=labelFor[stored]||'Auto';
      else btn.textContent=labelFor[stored]||'Auto';
    }
    setThemeLabel();
    btn.addEventListener('click',function(){
      stored=order[(order.indexOf(stored)+1)%order.length];
      try{localStorage.setItem('pw-admin-theme',stored);}catch(e){}
      var dark=stored==='dark'||(stored==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.setAttribute('data-admin-theme',dark?'dark':'light');
      setThemeLabel();
    });
  }
  var out=document.getElementById('logout');
  if(out) out.addEventListener('click',function(){
    fetch('/auth/logout',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'})
      .then(function(){window.location.href='/login';},function(){window.location.href='/login';});
  });
})();`;

const DEFAULT_NAV = [
  { href: '/marketing', label: 'Product' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/login', label: 'Sign in' },
];

/**
 * Render a complete HTML document with the shared nav/footer.
 *
 * @param {{
 *   title: string, body: string, active?: string, nav?: Array<{href:string,label:string}>,
 *   css?: string, script?: string, bodyAttrs?: string, mainClass?: string,
 *   brandHref?: string, brandLabel?: string, footer?: string, showNav?: boolean
 * }} opts
 */
function shell(opts = {}) {
  const nav = opts.nav || DEFAULT_NAV;
  const active = opts.active || '';
  const showNav = opts.showNav !== false;
  const links = nav
    .map((item) => {
      const current = item.href === active ? ' aria-current="page"' : '';
      return `<a href="${esc(item.href)}"${current}>${esc(item.label)}</a>`;
    })
    .join('');
  const actions = (opts.navActions || [])
    .map((item, i) => `<a class="ui-btn${i === (opts.navActions.length - 1) ? ' ui-btn--primary' : ''}" href="${esc(item.href)}">${esc(item.label)}</a>`)
    .join('');
  const footer = opts.footer === undefined
    ? `<footer class="ui-footer"><span>Page-aware chat widget</span><a href="/marketing">Product</a><a href="/dashboard">Dashboard</a><a href="/health">Health</a></footer>`
    : opts.footer;
  const navScript = showNav
    ? `<script>(function(){var n=document.querySelector('.ui-nav');if(!n)return;function s(){n.classList.toggle('is-scrolled',window.scrollY>8);}window.addEventListener('scroll',s,{passive:true});s();})();</script>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title || 'Page-aware chat widget')}</title>
<script>(function(){try{var t=localStorage.getItem('pw-admin-theme')||'light';var d=t==='dark'||(t==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.setAttribute('data-admin-theme',d?'dark':'light');}catch(e){}})();</script>
<style>${CSS}${opts.css || ''}</style>
</head>
<body${opts.bodyAttrs ? ' ' + opts.bodyAttrs : ''}>
<div class="ui-shell">
${showNav ? `<nav class="ui-nav" aria-label="Primary">
  <a class="ui-brand" href="${esc(opts.brandHref || '/marketing')}"><span class="ui-mark" aria-hidden="true">W</span>${esc(opts.brandLabel || 'Chat Widget')}</a>
  <div class="ui-nav-links">${links}</div>
  ${actions ? `<div class="ui-nav-actions">${actions}</div>` : ''}
  ${opts.userMenu ? userMenu() : ''}
</nav>` : ''}
<main class="ui-main${opts.mainClass ? ' ' + opts.mainClass : ''}">
${opts.body || ''}
</main>
${footer}
</div>
${navScript}
${opts.userMenu ? `<script>${USER_MENU_SCRIPT}</script>` : ''}
${opts.script ? `<script>${opts.script}</script>` : ''}
</body>
</html>`;
}

module.exports = {
  esc,
  escapeHtml: esc,
  TOKENS,
  BASE,
  COMPONENTS,
  CSS,
  DEFAULT_NAV,
  userMenu,
  shell,
};

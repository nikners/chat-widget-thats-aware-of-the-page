'use strict';

/**
 * Customer dashboard sidebar, shared by the dashboard shell and every subpage.
 *
 * Pure presentation: links only. Access control stays on each route/API.
 * Grouped, icon-led navigation; the mobile drawer is CSS-only (checkbox), so
 * no page needs extra JavaScript.
 */

const GROUPS = [
  {
    title: 'Overview',
    items: [{ href: '/dashboard/overview', label: 'Overview', key: 'overview', icon: 'grid' }],
  },
  {
    title: 'Widget customisation',
    items: [
      { href: '/dashboard/studio?section=templates', label: 'Colour templates', key: 'templates', icon: 'swatch' },
      { href: '/dashboard/studio?section=layouts', label: 'Layouts', key: 'layouts', icon: 'layout' },
      { href: '/dashboard/studio?section=content', label: 'Text & labels', key: 'text', icon: 'type' },
      { href: '/dashboard/studio?section=position', label: 'Position', key: 'position', icon: 'move' },
      { href: '/dashboard/studio?section=appearance', label: 'Theme & colours', key: 'appearance', icon: 'palette' },
      { href: '/dashboard/studio?section=pages', label: 'Page styles', key: 'pages', icon: 'layers' },
    ],
  },
  {
    title: 'Insights',
    items: [{ href: '/dashboard/analytics', label: 'Analytics', key: 'analytics', icon: 'chart' }],
  },
  {
    title: 'Account',
    items: [{ href: '/dashboard/studio?section=settings', label: 'Settings', key: 'settings', icon: 'gear' }],
  },
];

const ITEMS = GROUPS.reduce((all, group) => all.concat(group.items), []);

/** Shared top-bar links/brand for every dashboard subpage (consistency). */
const SHELL_NAV = [
  { href: '/marketing', label: 'Help & docs' },
  { href: '/pricing', label: 'Plans' },
];
const SHELL_BRAND = { brandHref: '/dashboard', brandLabel: 'PAGE/AWARE' };

const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  type: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/>',
  code: '<path d="m8 6-6 6 6 6"/><path d="m16 6 6 6-6 6"/>',
  move: '<path d="M12 2v20M2 12h20"/><path d="m8 6 4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  palette: '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="9" r="1"/><circle cx="15" cy="8" r="1"/><circle cx="16" cy="14" r="1"/><path d="M12 21a3 3 0 0 1 0-6h1a2 2 0 0 0 0-4"/>',
  swatch: '<rect x="3" y="3" width="10" height="10" rx="1"/><rect x="11" y="11" width="10" height="10" rx="1"/><path d="M13 3h8v8"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M10 4v16M3 10h18"/>',
  folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  chart: '<path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};

function icon(name) {
  const path = ICONS[name] || ICONS.grid;
  return `<svg class="dash-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${path}</svg>`;
}

function link(item, active) {
  const current = item.key === active ? ' aria-current="page"' : '';
  return `<a href="${item.href}"${current}>${icon(item.icon)}<span>${item.label}</span></a>`;
}

/** @param {string} active one of the ITEMS keys */
function renderSidebar(active) {
  const groups = GROUPS.map((group) => `
    <div class="dash-side-group">
      <p class="dash-side-title">${group.title}</p>
      <nav class="dash-side-nav" aria-label="${group.title}">
        ${group.items.map((item) => link(item, active)).join('\n        ')}
      </nav>
    </div>`).join('');
  return `<input type="checkbox" id="dash-side-cb" class="dash-side-cb">
  <label for="dash-side-cb" class="dash-side-toggle">Dashboard sections</label>
  <aside class="dash-side" id="dash-side">
    ${groups}
  </aside>`;
}

/** Wrap page content in the sidebar layout. */
function layout(active, content) {
  return `<div class="dash-layout">
  ${renderSidebar(active)}
  <div class="dash-content">
${content}
  </div>
</div>`;
}

const CSS = `
/* Dashboard palette: the main PAGE/AWARE product page's light botanical-green
   system, shared with lib/ui.js. Light is the default; the optional dark
   appearance stays available through the appearance toggle. */
:root, :root[data-admin-theme="light"] {
  color-scheme: light;
  --ui-bg: #EAF1E8;
  --ui-surface: #F4F7F1;
  --ui-surface-2: #E2EBDF;
  --ui-elevated: #DCE8DA;
  --ui-text: #193D29;
  --ui-text-2: #526657;
  --ui-muted: #566A59;
  --ui-border: #CBD9C9;
  --ui-border-strong: #B7C9B5;
  /* AA-safe text/button greens from the public site; raw #568C61 / #729F78
     and soft accent #86B991 are decorative or filled-surface values. */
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
  /* Semantic colours on light surfaces (meaning only, always next to a label). */
  --sem-ok: #246B41;
  --sem-bad: #A23B2E;
  --sem-warn: #8A5A13;
  --sem-info: #2A6B85;
}
:root[data-admin-theme="dark"] {
  color-scheme: dark;
  --ui-bg: #101813;
  --ui-surface: #18231C;
  --ui-surface-2: #141E17;
  --ui-elevated: #202D24;
  --ui-text: #EFF5EF;
  --ui-text-2: #B4C4B6;
  --ui-muted: #9DB3A1;
  --ui-border: #304136;
  --ui-border-strong: #3C5145;
  --ui-accent: #26865D;
  --ui-accent-hover: #2E9E6D;
  --ui-accent-pale: #8FD9B0;
  --ui-accent-text: #8FD9B0;
  --ui-accent-ink: #FFFFFF;
  --btn-primary-bg: #26865D;
  --btn-primary-fg: #FFFFFF;
  --ui-accent-soft: #1C2A21;
  --ui-warm: #B9D7B9;
  --ui-good: #7FD3A8;
  --ui-good-soft: #16281D;
  --ui-bad: #E58A84;
  --ui-bad-soft: #2E1917;
  --ui-warn: #D3A25E;
  --ui-warn-soft: #2A2213;
  --ui-neutral: #8FB6C9;
  --ui-neutral-soft: #15242B;
  --sem-ok: #3DDC84;
  --sem-bad: #FF6B6B;
  --sem-warn: #FFD84D;
  --sem-info: #4CC9F0;
}
:root a, :root[data-admin-theme="light"] a { color: var(--ui-accent); }
:root[data-admin-theme="dark"] a { color: var(--ui-accent-pale); }
/* Anchors styled as buttons must beat the generic link colour in every theme. */
:root a.ui-btn, :root[data-admin-theme] a.ui-btn { color: var(--ui-text); }
:root a.ui-btn--primary, :root[data-admin-theme] a.ui-btn--primary,
:root a.btn.primary, :root[data-admin-theme] a.btn.primary {
  background: var(--btn-primary-bg); border-color: var(--btn-primary-bg); color: var(--btn-primary-fg);
}
:root a.ui-btn--primary:hover, :root[data-admin-theme] a.ui-btn--primary:hover,
:root a.btn.primary:hover, :root[data-admin-theme] a.btn.primary:hover {
  background: var(--ui-accent-hover); border-color: var(--ui-accent-hover); color: var(--btn-primary-fg);
}
:root a.ui-btn--danger, :root[data-admin-theme] a.ui-btn--danger { color: var(--ui-bad); }
.ui-main.dash-main { max-width:none; padding:0; }
.dash-layout { display:grid; grid-template-columns:176px minmax(0,1fr); gap:clamp(1rem,2.5vw,1.75rem);
  max-width:none; margin:0; padding:1.25rem clamp(1rem,2.5vw,2rem) 3.5rem; align-items:start; }
input:not([type=color]):not([type=checkbox]):not([type=radio]), select, textarea {
  background:var(--ui-surface); color:var(--ui-text); }
.dash-side { align-self:start; position:sticky; top:5rem; display:flex; flex-direction:column; gap:1.35rem; }
.dash-side-group { display:flex; flex-direction:column; gap:.35rem; }
.dash-side-title { font-family:var(--ui-mono); font-size:.72rem; letter-spacing:.14em; text-transform:uppercase;
  color:var(--ui-muted); margin:0 0 .1rem .7rem; }
.dash-side-nav { display:flex; flex-direction:column; gap:.1rem; }
.dash-side-nav a { display:flex; align-items:center; gap:.65rem; color:var(--ui-text-2); text-decoration:none;
  padding:.55rem .7rem; border-radius:8px; font-size:.9rem; font-weight:550; border-left:2px solid transparent;
  transition:background-color .2s ease, color .2s ease, border-color .2s ease; }
.dash-side-nav a:hover { background:var(--ui-surface-2); color:var(--ui-text); }
.dash-side-nav a[aria-current="page"] { background:var(--ui-accent-soft); color:var(--ui-accent); border-left-color:var(--ui-accent); font-weight:650; }
:root[data-admin-theme="dark"] .dash-side-nav a[aria-current="page"] { background:#316F4D; color:#FFFFFF; border-left-color:#8FD9B0; }
.dash-ico { width:17px; height:17px; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; flex:0 0 auto;
  transition: transform .22s ease, stroke-width .22s ease; }
.dash-side-nav a:hover .dash-ico { transform: translateX(2px) scale(1.08); stroke-width:1.9; }
.dash-side-nav a[aria-current="page"] .dash-ico { animation: dash-ico-pop .45s ease; stroke-width:1.9; }
@keyframes dash-ico-pop { 0% { transform: scale(.86); } 60% { transform: scale(1.12); } 100% { transform: scale(1); } }
@media (prefers-reduced-motion: reduce) {
  .dash-ico { transition:none; }
  .dash-side-nav a:hover .dash-ico { transform:none; }
  .dash-side-nav a[aria-current="page"] .dash-ico { animation:none; }
}
.dash-content { min-width:0; }
.dash-main { font-size:15px; }
.dash-main .ui-help, .dash-main .note, .dash-main .muted { font-size:13px; }
.dash-main .ui-kicker, .dash-main .dash-side-title, .dash-main .studio-status,
.dash-main .studio-preview-head, .dash-main .preview-mode, .dash-main .preview-state,
.dash-main .studio-metric span, .dash-main .asset-swatches span, .dash-main .ps-def,
.dash-main .default-note, .dash-main .field-counter, .dash-main .cp-line2, .dash-main .daily-lab { font-size:12px; }
.dash-main .ui-btn--sm, .dash-main .btn.small { min-height:44px; }
.dash-main button, .dash-main select, .dash-main input { min-height:44px; }
.dash-main input[type=checkbox], .dash-main input[type=radio] { min-height:0; }
.dash-main input[type=color] { min-height:44px; }
.dash-main :is(button, a, input, select, textarea):focus-visible { outline:2px solid var(--sem-info); outline-offset:2px; }
.dash-main .ui-btn, .dash-main .btn { flex-shrink:0; }
.dash-main .ui-field, .dash-main .ui-row > *, .dash-main .studio-bar > *, .dash-content * { min-width:0; }
.ov-steps { list-style:none; margin:0; padding:0; display:grid; gap:.5rem; font-size:13px; }
.ov-steps li { padding:.45rem .6rem; border:1px solid var(--ui-border); border-radius:8px; min-width:0; }
.ov-steps li.done { border-color:var(--sem-ok); }
#pane-settings .ui-grid { grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); }
.dash-side-cb, .dash-side-toggle { display:none; }
@media (max-width: 900px) {
  .dash-layout { grid-template-columns:1fr; padding-top:1rem; }
  .dash-side { position:static; display:none; }
  .dash-side-cb:checked ~ .dash-side { display:flex; }
  .dash-side-toggle { display:inline-flex; align-items:center; gap:.5rem; cursor:pointer;
    border:1px solid var(--ui-border-strong); border-radius:8px; padding:.6rem .9rem; min-height:44px;
    font-size:.9rem; font-weight:600; color:var(--ui-text); background:var(--ui-surface); margin-bottom:1rem; }
  .dash-side-toggle::after { content:"▾"; color:var(--ui-muted); }
  .dash-side-cb:checked ~ .dash-side-toggle::after { content:"▴"; }
  .dash-side-cb { position:absolute; opacity:0; width:1px; height:1px; }
}
`;

module.exports = { GROUPS, ITEMS, SHELL_NAV, SHELL_BRAND, renderSidebar, layout, CSS };

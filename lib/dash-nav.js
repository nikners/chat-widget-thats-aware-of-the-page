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
    items: [{ href: '/dashboard', label: 'Overview', key: 'overview', icon: 'grid' }],
  },
  {
    title: 'Widget customisation',
    items: [
      { href: '/dashboard/studio', label: 'Widget studio', key: 'studio', icon: 'sliders' },
      { href: '/dashboard/customize/text', label: 'Text & labels', key: 'text', icon: 'type' },
      { href: '/dashboard/customize/position', label: 'Position', key: 'position', icon: 'move' },
      { href: '/dashboard/customize/theme', label: 'Theme', key: 'theme', icon: 'sun' },
      { href: '/dashboard/customize/colors', label: 'Colours', key: 'colors', icon: 'palette' },
    ],
  },
  {
    title: 'Assets',
    items: [
      { href: '/dashboard/templates', label: 'Colour templates', key: 'templates', icon: 'swatch' },
      { href: '/dashboard/layouts', label: 'Layouts', key: 'layouts', icon: 'layout' },
      { href: '/dashboard/library', label: 'Library', key: 'library', icon: 'folder' },
    ],
  },
  {
    title: 'Insights',
    items: [{ href: '/dashboard/analytics', label: 'Analytics', key: 'analytics', icon: 'chart' }],
  },
  {
    title: 'Account',
    items: [{ href: '/dashboard/settings', label: 'Settings', key: 'settings', icon: 'gear' }],
  },
];

const ITEMS = GROUPS.reduce((all, group) => all.concat(group.items), []);

const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  type: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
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
/* Dashboard palette. Scoped to dashboard pages (this CSS is only served with
   them), so the public marketing pages keep their own tokens. */
:root {
  --ui-bg: #F3F6F1;
  --ui-surface: #FFFFFF;
  --ui-surface-2: #EAF1E8;
  --ui-elevated: #E2EBDF;
  --ui-text: #24372A;
  --ui-text-2: #607264;
  --ui-muted: #5E6E61;
  --ui-border: #D7E2D4;
  --ui-border-strong: #C2D2BF;
  --ui-accent: #315D3C;
  --ui-accent-hover: #26492F;
  --ui-accent-pale: #568C61;
  --ui-accent-ink: #FFFFFF;
  --ui-accent-soft: #E2EBDF;
  --ui-good: #367044;
  --ui-good-soft: #E6F2E9;
  --ui-bad: #A8403B;
  --ui-bad-soft: #F7E4E3;
  --ui-warn: #946528;
  --ui-warn-soft: #F7EBDC;
  --ui-neutral: #4E6A78;
  --ui-neutral-soft: #E6EEF1;
}
.ui-main.dash-main { max-width:none; padding:0; }
.dash-layout { display:grid; grid-template-columns:236px minmax(0,1fr); gap:clamp(1.25rem,3vw,2.25rem);
  max-width:1480px; margin:0 auto; padding:1.5rem clamp(1rem,3vw,2rem) 3.5rem; align-items:start; }
.dash-side { align-self:start; position:sticky; top:5rem; display:flex; flex-direction:column; gap:1.35rem; }
.dash-side-group { display:flex; flex-direction:column; gap:.35rem; }
.dash-side-title { font-family:var(--ui-mono); font-size:.6rem; letter-spacing:.14em; text-transform:uppercase;
  color:var(--ui-muted); margin:0 0 .1rem .7rem; }
.dash-side-nav { display:flex; flex-direction:column; gap:.1rem; }
.dash-side-nav a { display:flex; align-items:center; gap:.65rem; color:var(--ui-text-2); text-decoration:none;
  padding:.55rem .7rem; border-radius:8px; font-size:.9rem; font-weight:550; border-left:2px solid transparent;
  transition:background-color .2s ease, color .2s ease, border-color .2s ease; }
.dash-side-nav a:hover { background:var(--ui-surface-2); color:var(--ui-text); }
.dash-side-nav a[aria-current="page"] { background:var(--ui-accent-soft); color:var(--ui-accent); border-left-color:var(--ui-accent); font-weight:650; }
.dash-ico { width:17px; height:17px; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; flex:0 0 auto; }
.dash-content { min-width:0; }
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

module.exports = { GROUPS, ITEMS, renderSidebar, layout, CSS };

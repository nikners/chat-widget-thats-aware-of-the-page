'use strict';

/**
 * Widget Studio (Phase 1): a single-page editor over the existing
 * server-rendered dashboard.
 *
 * - Vanilla JS only; no React, no dependencies.
 * - One shared `draft` object drives every section tab and the live preview.
 * - The preview is an iframe of the REAL widget on a small host page served by
 *   /dashboard/studio/preview, configured from the draft. It reloads only when
 *   the draft changes (debounced) or is applied/reset.
 * - Saving uses the existing per-widget settings API; template/library actions
 *   reuse the existing claims endpoints. No new backend semantics.
 *
 * public/widget.js is untouched: the preview passes the already-supported
 * data-* script options.
 */

const ui = require('./ui');
const dashNav = require('./dash-nav');
const snippet = require('./snippet');
const widgetSettings = require('./widget-settings');

const STUDIO_CSS = `
.studio-bar { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; margin-bottom:1rem;
  background:var(--ui-surface); border:1px solid var(--ui-border); border-radius:12px; padding:.75rem 1rem; }
.studio-bar .ui-field { margin:0; min-width:180px; }
.studio-bar .spacer { flex:1 1 auto; }
.studio-status { font-family:var(--ui-mono); font-size:.64rem; letter-spacing:.08em; text-transform:uppercase; color:var(--ui-muted); }
.studio-status[data-state="saved"] { color:var(--ui-good); }
.studio-status[data-state="dirty"] { color:var(--ui-warn); }
.studio-status[data-state="error"] { color:var(--ui-bad); }
.studio-workspace { display:grid; grid-template-columns:minmax(300px, 320px) minmax(0, 1fr);
  gap:clamp(1rem, 2.5vw, 2rem); align-items:start; }
.studio-editor-col { min-width:0; }
.studio-tabs { display:flex; flex-wrap:wrap; gap:.15rem; margin-bottom:.75rem; }
.studio-tab { display:flex; align-items:center; gap:.5rem; text-align:left; border:0; background:none;
  color:var(--ui-text-2); font:inherit; font-size:.8rem; padding:.45rem .52rem; border-radius:0;
  cursor:pointer; border-bottom:2px solid transparent;
  transition:background-color .2s ease, color .2s ease, border-color .2s ease; }
.studio-tab:hover { background:var(--ui-surface-2); color:var(--ui-text); }
.studio-tab[aria-selected="true"] { background:var(--ui-accent-soft); color:var(--ui-accent-pale);
  border-bottom-color:var(--ui-accent); font-weight:650; }
.studio-mobile-switch { display:none; gap:.4rem; margin-bottom:.75rem; }
.studio-tab .idx { font-family:var(--ui-mono); font-size:.6rem; color:inherit; }
.studio-editor { background:var(--ui-surface); border:1px solid var(--ui-border); border-radius:12px;
  padding:clamp(1rem,3vw,1.6rem); min-width:0; }
.studio-pane[hidden] { display:none; }
.studio-pane-head h2 { margin:0 0 .25rem; font-size:1.3rem; letter-spacing:-.02em; }
.studio-pane-head p { color:var(--ui-text-2); margin:0 0 1.25rem; font-size:.9rem; }
.studio-form-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:0 1rem; }
.studio-form-grid .ui-field.full { grid-column:1 / -1; }
.studio-preview { position:sticky; top:5rem; background:var(--ui-surface); border:1px solid var(--ui-border);
  border-radius:12px; padding:1rem; min-width:0; }
.studio-preview-head { display:flex; justify-content:space-between; align-items:center;
  font-family:var(--ui-mono); font-size:.6rem; letter-spacing:.1em; text-transform:uppercase;
  color:var(--ui-muted); margin-bottom:.6rem; }
#studio-frame { width:100%; height:var(--frame-h, clamp(460px, 56vh, 640px)); border:1px solid var(--ui-border);
  border-radius:10px; background:var(--ui-bg); display:block; transition:width .25s ease; }
.studio-preview { overflow:hidden; }
.preview-chrome { display:inline-flex; gap:.4rem; align-items:center; }
.preview-mode, .preview-state { font-family:var(--ui-mono); font-size:.56rem; letter-spacing:.08em;
  text-transform:uppercase; padding:.1rem .42rem; border-radius:999px; border:1px solid var(--ui-border);
  color:var(--ui-muted); white-space:nowrap; }
.preview-mode[data-mode="draft"] { color:var(--ui-warn); border-color:var(--ui-warn); }
.preview-mode[data-mode="saved"] { color:var(--ui-good); border-color:var(--ui-good); }
.preview-state[data-state="ready"] { color:var(--ui-good); border-color:var(--ui-good); }
.preview-state[data-state="loading"] { color:var(--ui-neutral); border-color:var(--ui-neutral); }
.preview-state[data-state="error"] { color:var(--ui-bad); border-color:var(--ui-bad); }
.preview-state[data-state="blocked"] { color:var(--ui-warn); border-color:var(--ui-warn); }
.preview-devices { display:inline-flex; border:1px solid var(--ui-border); border-radius:8px;
  overflow:hidden; margin-bottom:.6rem; }
.preview-device { border:0; background:var(--ui-surface); color:var(--ui-text-2); font:inherit;
  font-size:.75rem; padding:.35rem .8rem; cursor:pointer; min-height:34px; }
.preview-device[aria-pressed="true"] { background:var(--ui-accent-soft); color:var(--ui-accent-pale); font-weight:650; }
.preview-device + .preview-device { border-left:1px solid var(--ui-border); }
/* Scaled preview: a transform on the wrapper keeps the widget proportionate
   in large desktop frames. Hit-testing still works through CSS transforms. */
.studio-frame-wrap { --frame-h: clamp(460px, 56vh, 640px); --preview-scale: .92;
  display:flex; justify-content:center; overflow:hidden; border-radius:10px; }
.studio-frame-scaler { width:100%; transform:scale(var(--preview-scale)); transform-origin:top center;
  margin-bottom:calc(var(--frame-h) * (var(--preview-scale) - 1)); transition:transform .25s ease; }
.studio-frame-wrap[data-device="mobile"] { --preview-scale: 1; --frame-h: 600px; }
.studio-frame-wrap[data-device="mobile"] #studio-frame { width:390px; max-width:100%; margin:0 auto;
  border-radius:22px; border-width:6px; border-color:var(--ui-border-strong); }
.studio-frame-wrap[data-device="narrow"] { --preview-scale: 1; --frame-h: 600px; }
.studio-frame-wrap[data-device="narrow"] #studio-frame { width:360px; max-width:100%; margin:0 auto;
  border-radius:20px; border-width:6px; border-color:var(--ui-border-strong); }
.studio-frame-wrap[data-device="wide"] { --preview-scale: 1; --frame-h: 600px; }
.studio-frame-wrap[data-device="wide"] #studio-frame { width:520px; max-width:100%; margin:0 auto;
  border-radius:18px; border-width:6px; border-color:var(--ui-border-strong); }
@media (prefers-reduced-motion: reduce) { .studio-frame-scaler, #studio-frame { transition:none; } }
.studio-colors { display:grid; gap:.6rem; margin-top:.5rem; }
.studio-color { display:grid; grid-template-columns:44px 1fr 110px; gap:.5rem; align-items:center; }
.studio-color input[type=color] { width:44px; height:36px; padding:0; border:1px solid var(--ui-border);
  border-radius:6px; background:none; }
.studio-color label { font-size:.85rem; font-weight:600; }
.studio-color .ui-input { min-height:36px; }
.studio-assets { display:grid; gap:.6rem; }
.studio-asset { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.75rem; align-items:center;
  border:1px solid var(--ui-border); border-radius:10px; padding:.75rem .9rem; }
.studio-asset h3 { margin:0; font-size:.95rem; }
.studio-asset p { margin:.2rem 0 0; color:var(--ui-muted); font-size:.8rem; }
.studio-asset .ui-row { justify-content:flex-end; }
.studio-metric { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:.6rem; }
.studio-metric div { border:1px solid var(--ui-border); border-radius:10px; padding:.75rem; }
.studio-metric b { display:block; font-size:1.5rem; letter-spacing:-.03em; }
.studio-metric span { font-family:var(--ui-mono); font-size:.58rem; text-transform:uppercase; letter-spacing:.08em; color:var(--ui-muted); }
.studio-empty { border:1px dashed var(--ui-border-strong); border-radius:12px; padding:2rem; text-align:center; color:var(--ui-text-2); }
.studio-corner { position:relative; height:220px; border:1px solid var(--ui-border); border-radius:10px; background:var(--ui-bg); }
.studio-corner label { position:absolute; display:flex; align-items:center; gap:.4rem; padding:.45rem;
  border-radius:8px; cursor:pointer; }
.studio-corner input { position:absolute; opacity:0; width:1px; height:1px; }
.studio-corner .dot { width:38px; height:38px; border-radius:50%; background:var(--ui-accent); color:#fff;
  display:grid; place-items:center; font-size:.8rem; }
.studio-corner label:has(input:checked) { background:var(--ui-accent-soft); }
.studio-corner label:has(input:focus-visible) { outline:2px solid var(--ui-accent); outline-offset:2px; }
.studio-corner .br { right:.4rem; bottom:.4rem; } .studio-corner .bl { left:.4rem; bottom:.4rem; }
.studio-corner .tr { right:.4rem; top:.4rem; } .studio-corner .tl { left:.4rem; top:.4rem; }
.studio-theme { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:.6rem; }
.studio-theme label { border:1px solid var(--ui-border); border-radius:10px; padding:.7rem; cursor:pointer;
  display:flex; gap:.6rem; align-items:center; }
.studio-theme label:has(input:checked) { border-color:var(--ui-accent); background:var(--ui-accent-soft); }
.studio-theme input { accent-color:var(--ui-accent); }
.studio-theme .sw { width:40px; height:34px; border-radius:7px; border:1px solid var(--ui-border); flex:0 0 auto; }
.studio-theme .sw.light { background:#fff; } .studio-theme .sw.dark { background:#171a20; }
.studio-theme .sw.contrast { background:#000; border-color:#fff; }
.studio-theme .sw.system { background:linear-gradient(90deg,#fff 50%,#171a20 50%); }
.studio-note { color:var(--ui-text-2); font-size:.85rem; }
.shape-presets { display:flex; flex-wrap:wrap; gap:.35rem; }
.shape-preset { min-width:40px; min-height:34px; border:1px solid var(--ui-border-strong); background:var(--ui-surface);
  border-radius:6px; color:var(--ui-text-2); cursor:pointer; font:inherit; font-size:.8rem; transition:border-color .2s ease, color .2s ease; }
.shape-preset:hover { border-color:var(--ui-accent); color:var(--ui-accent); }
#shape-radius { width:100%; accent-color:var(--ui-accent); }
.pos-pad { position:relative; height:150px; border:1px solid var(--ui-border); border-radius:10px;
  background:var(--ui-bg); touch-action:none; cursor:crosshair; overflow:hidden; }
.pos-pad:focus-visible { outline:2px solid var(--ui-accent); outline-offset:2px; }
.pos-pad-dot { position:absolute; left:5%; top:5%; width:18px; height:18px; margin:-9px 0 0 -9px; border-radius:50%;
  background:var(--ui-accent); border:2px solid #fff; box-shadow:0 1px 3px rgba(25,61,41,.3); }

/* --- page styles --- */
.ps-layout { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,300px); gap:1.25rem; align-items:start; }
@media (max-width:900px) { .ps-layout { grid-template-columns:1fr; } }
.ps-changes { display:grid; gap:.4rem; }
.ps-row { display:grid; grid-template-columns:130px minmax(0,1fr) minmax(0,1fr) auto; gap:.5rem;
  align-items:center; border:1px solid var(--ui-border); border-radius:8px; padding:.5rem .6rem; font-size:.82rem; }
@media (max-width:560px) { .ps-row { grid-template-columns:1fr auto; } .ps-row .ps-def { grid-column:1 / -1; } }
.ps-field { font-weight:650; }
.ps-val { font-family:var(--ui-mono); overflow-wrap:anywhere; }
.ps-def { color:var(--ui-muted); font-size:.75rem; }
.ps-seen, .ps-rules { list-style:none; margin:.4rem 0 0; padding:0; display:grid; gap:.3rem; }
.ps-seen li, .ps-rules li { display:flex; justify-content:space-between; gap:.5rem; border:1px solid var(--ui-border);
  border-radius:8px; padding:.45rem .55rem; font-size:.78rem; min-width:0; }
.ps-seen li span, .ps-rules li span { min-width:0; overflow-wrap:anywhere; }
.ps-side { min-width:0; }
@media (max-width: 1000px) {
  .studio-workspace { grid-template-columns:1fr; }
  .studio-preview { position:static; }
}
@media (max-width: 900px) {
  .studio-mobile-switch { display:inline-flex; }
  .studio-workspace[data-mobile-view="edit"] .studio-preview { display:none; }
  .studio-workspace[data-mobile-view="preview"] .studio-editor-col { display:none; }
}
@media (max-width: 760px) {
  .studio-tabs { overflow-x:auto; flex-wrap:nowrap; padding-bottom:.35rem; }
  .studio-tab { white-space:nowrap; min-height:44px; }
  .studio-color { grid-template-columns:44px 1fr; }
  .studio-color .ui-input { grid-column:1 / -1; }
}
.preview-toolbar { display:flex; flex-wrap:wrap; gap:.5rem; justify-content:space-between; align-items:center; margin-bottom:.6rem; }
.preview-actions { display:inline-flex; flex-wrap:wrap; gap:.3rem; }
.studio-preview[data-fullscreen="true"] { position:fixed; inset:1rem; z-index:60; overflow:auto;
  box-shadow:0 20px 60px rgba(25,61,41,.25); }
.studio-preview[data-fullscreen="true"] #studio-frame { height:calc(100vh - 260px); }
.studio-install summary { cursor:pointer; font-weight:650; display:flex; gap:.5rem; align-items:center; }
.studio-install .ui-code { margin-top:.7rem; }
@media (max-width: 760px) { .preview-actions .preview-device { flex:1 1 auto; } }

/* Button polish: CSS-only icon motion. */
.ui-btn, .btn, .preview-device, .ask-chip {
  transition: background-color .2s ease, border-color .2s ease, color .2s ease, transform .2s ease; }
.ui-btn:active, .btn:active, .preview-device:active { transform: translateY(1px); }
.btn-ic { width:14px; height:14px; display:inline-block; vertical-align:-2px; margin-right:.4rem;
  fill:none; stroke:currentColor; stroke-width:1.9; stroke-linecap:round; stroke-linejoin:round; }
.ui-btn:hover .btn-ic { animation: ic-pop .5s ease; }
@keyframes ic-pop { 0% { transform: translateY(0); } 40% { transform: translateY(-1px) scale(1.08); } 100% { transform: translateY(0); } }
[data-claim]::after, [data-apply]::after { content: "→"; display: inline-block; margin-left: .4rem; transition: transform .2s ease; }
[data-claim]:hover::after, [data-apply]:hover::after { transform: translateX(3px); }
@media (prefers-reduced-motion: reduce) {
  .ui-btn, .btn, .preview-device, .ask-chip { transition: none; }
  .ui-btn:hover .btn-ic { animation: none; }
  [data-claim]::after, [data-apply]::after { transition: none; }
}
`;

function field(id, label, key, opts) {
  const help = opts && opts.help ? ` aria-describedby="${id}-help"` : '';
  return `<label class="ui-field${opts && opts.full ? ' full' : ''}" for="${id}"><span>${label}</span>
    <input class="ui-input" id="${id}" data-draft="${key}"${help}>
    ${opts && opts.help ? `<span class="ui-help" id="${id}-help">${opts.help}</span>` : ''}</label>`;
}

function textarea(id, label, key, full) {
  return `<label class="ui-field${full ? ' full' : ''}" for="${id}"><span>${label}</span>
    <textarea class="ui-input" id="${id}" rows="2" data-draft="${key}"></textarea></label>`;
}

function colorRow(key, group) {
  const label = key[0].toUpperCase() + key.slice(1);
  const id = group + '-' + key;
  const draftPath = group + '.' + key;
  return `<div class="studio-color">
    <input type="color" id="color-${id}" data-color="${draftPath}" value="#78dc91" aria-label="${group} ${label} colour picker">
    <label for="hex-${id}">${label}</label>
    <input class="ui-input" id="hex-${id}" data-hex="${draftPath}" maxlength="7" placeholder="default" aria-label="${group} ${label} hex value">
  </div>`;
}

const TABS = [
  ['content', 'Content'], ['appearance', 'Appearance'], ['position', 'Position'],
  ['pages', 'Page styles'], ['templates', 'Templates'], ['library', 'Library'],
  ['installation', 'Installation'],
];

/** Fields a per-page override may set (subset of widget settings). */
const PS_FIELDS = [
  ['brand', 'Brand name'], ['tagline', 'Tagline'], ['greeting', 'Greeting'], ['welcome', 'Welcome message'],
  ['placeholder', 'Input placeholder'], ['sendLabel', 'Send button label'],
  ['theme', 'Theme'], ['position', 'Position'], ['layout', 'Layout'],
  ['colors.background', 'Colour · background'], ['colors.accent', 'Colour · accent'],
  ['colors.text', 'Colour · text'], ['colors.button', 'Colour · button'], ['colors.bubble', 'Colour · bubble'],
];

function pane(name, title, intro, content) {
  return `<section class="studio-pane" role="tabpanel" id="pane-${name}" data-pane="${name}" aria-labelledby="tab-${name}"${name === 'content' ? '' : ' hidden'}>
    <div class="studio-pane-head"><h2>${title}</h2><p>${intro}</p></div>
    ${content}
  </section>`;
}

function studioBody(extras) {
  const text = `<div class="studio-form-grid">
    ${field('brand', 'Brand name', 'brand')}
    ${field('tagline', 'Tagline', 'tagline')}
    ${field('greeting', 'Greeting', 'greeting')}
    ${textarea('welcome', 'Welcome message', 'welcome')}
    ${field('placeholder', 'Input placeholder', 'placeholder')}
    ${field('sendLabel', 'Send button label', 'sendLabel')}
  </div>`;

  const position = `<div class="studio-corner">
    <label class="br"><input type="radio" name="studio-pos" data-draft="position" value="bottom-right"><span class="dot" aria-hidden="true">→</span>Bottom right</label>
    <label class="bl"><input type="radio" name="studio-pos" data-draft="position" value="bottom-left"><span class="dot" aria-hidden="true">→</span>Bottom left</label>
    <label class="tr"><input type="radio" name="studio-pos" data-draft="position" value="top-right"><span class="dot" aria-hidden="true">→</span>Top right</label>
    <label class="tl"><input type="radio" name="studio-pos" data-draft="position" value="top-left"><span class="dot" aria-hidden="true">→</span>Top left</label>
  </div>
  <div style="margin-top:1.1rem">
    <p class="ui-label">Custom coordinates</p>
    <div class="ui-row">
      <label class="ui-field" for="offset-x"><span>X offset</span><input class="ui-input" id="offset-x" type="number" min="0" step="8" data-draft="offsetX"></label>
      <label class="ui-field" for="offset-y"><span>Y offset</span><input class="ui-input" id="offset-y" type="number" min="0" step="8" data-draft="offsetY"></label>
    </div>
    <div class="ui-row" style="margin-bottom:.6rem">
      <button type="button" class="ui-btn ui-btn--sm" data-nudge="left" aria-label="Move launcher left">←</button>
      <button type="button" class="ui-btn ui-btn--sm" data-nudge="up" aria-label="Move launcher up">↑</button>
      <button type="button" class="ui-btn ui-btn--sm" data-nudge="down" aria-label="Move launcher down">↓</button>
      <button type="button" class="ui-btn ui-btn--sm" data-nudge="right" aria-label="Move launcher right">→</button>
    </div>
    <div class="pos-pad" id="pos-pad" role="application" tabindex="0" aria-label="Drag to position the launcher">
      <span class="pos-pad-dot" id="pos-pad-dot" aria-hidden="true"></span>
    </div>
    <p class="ui-help">Drag the dot or use the arrows. This switches to the custom position; the widget clamps it inside the viewport.</p>
  </div>`;

  const theme = `<div class="studio-theme">
    ${[['system', 'Follow system'], ['light', 'Light'], ['dark', 'Dark'], ['contrast', 'High contrast']].map(([value, name]) =>
      `<label><input type="radio" name="studio-theme" data-draft="theme" value="${value}"><span class="sw ${value}" aria-hidden="true"></span>${name}</label>`).join('')}
  </div>`;

  const colours = `<p class="ui-label">Light colours</p>
    <div class="studio-colors">${['background', 'accent', 'text', 'button', 'bubble'].map((k) => colorRow(k, 'light')).join('')}</div>
    <p class="ui-label" style="margin-top:1rem">Dark colours</p>
    <div class="studio-colors">${['background', 'accent', 'text', 'button', 'bubble'].map((k) => colorRow(k, 'dark')).join('')}</div>
    <div class="ui-row" style="margin-top:.9rem"><button class="ui-btn ui-btn--sm" type="button" id="studio-colors-reset">Reset to theme defaults</button></div>
    <p class="ui-help" style="margin-top:.7rem">Each theme keeps its own palette. Leave a colour blank to use the widget default. Values must be <code>#rrggbb</code>.</p>`;

  const appearance = `<p class="ui-label">Theme</p>
  ${theme}
  <p class="ui-label" style="margin-top:1.1rem">Colours</p>
  ${colours}
  <p class="ui-label" style="margin-top:1.2rem">Layout</p>
  <label class="ui-field" for="layout-select"><span>Widget layout</span>
    <select class="ui-input" id="layout-select" data-draft="layout">
      <option value="">Default</option><option value="pinned">Pinned</option><option value="poster">Poster</option>
      <option value="chat">Chat</option><option value="mono">Mono</option><option value="ledger">Ledger</option>
    </select></label>
  <p class="ui-label" style="margin-top:1.2rem">Shape</p>
  <label style="display:flex;gap:.5rem;align-items:center;margin-bottom:.5rem">
    <input type="checkbox" id="shape-custom" data-draft="shapeCustom"> Custom corner radius</label>
  <div class="shape-presets" role="group" aria-label="Radius presets">
    ${[0, 4, 8, 12, 18, 24].map((r) => `<button type="button" class="shape-preset" data-radius="${r}" aria-label="${r} pixel radius">${r}</button>`).join('')}
  </div>
  <label class="ui-field" for="shape-radius" style="margin-top:.6rem"><span>Radius: <output id="radius-out">0</output> px</span>
    <input type="range" id="shape-radius" min="0" max="24" step="1" data-draft="radius"></label>
  <p class="ui-label" style="margin-top:1.2rem">Theme lock</p>
  <label class="ui-field" for="theme-lock"><span>Pin the widget theme</span>
    <select class="ui-input" id="theme-lock" data-draft="themeLock">
      <option value="none">None (visitor can switch)</option><option value="light">Light only</option><option value="dark">Dark only</option>
    </select></label>`;

  const assetsPane = (name) => `<div class="studio-assets" id="pane-${name}-body"><p class="ui-loading">Loading…</p></div>`;

  const installation = `<details class="studio-install">
    <summary>Installation <span class="preview-mode" id="snippet-state" data-mode="saved">saved config</span></summary>
    <p class="ui-help">Paste the HTML before &lt;/body&gt;, or run the JavaScript in your browser console for a quick test.</p>
    <p class="ui-label" style="margin-top:.8rem">HTML</p>
    <pre class="ui-code" id="studio-snippet">Select or create a widget to see its embed snippet.</pre>
    <div class="ui-row" style="margin-top:.6rem">
      <button class="ui-btn ui-btn--sm" type="button" id="copy-snippet"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="1"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/></svg>Copy HTML snippet</button>
    </div>
    <p class="ui-label" style="margin-top:1rem">JavaScript (console)</p>
    <pre class="ui-code" id="studio-js-snippet">Create a widget first.</pre>
    <div class="ui-row" style="margin-top:.6rem">
      <button class="ui-btn ui-btn--sm" type="button" id="copy-js-snippet"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="1"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/></svg>Copy JS snippet</button>
    </div>
    <p id="copy-status" class="ui-help" role="status" aria-live="polite" style="margin-top:.6rem;min-height:1.2em"></p>
    <p class="ui-help" style="margin-top:.4rem">The embed key is secret and shown once. Rotate it from the dashboard if needed.</p>
  </details>`;

  const pagesPane = `
  <div id="ps-blocked" class="ui-alert ui-alert--warn hidden" role="status"></div>
  <div class="ps-layout">
    <div class="ps-main">
      <label class="ui-field" for="ps-url"><span>Page address</span>
        <input class="ui-input" id="ps-url" type="text" placeholder="https://example.com/page" autocomplete="off" spellcheck="false"></label>
      <p class="ui-help" id="ps-match">Type a page address to see matching rules.</p>
      <div id="ps-conflict" class="ui-alert ui-alert--info hidden" role="status"></div>

      <div class="ui-spread" style="margin:1rem 0 .5rem">
        <p class="ui-label" style="margin:0">Changes for this page</p>
        <button class="ui-btn ui-btn--sm" type="button" id="ps-add-change">Add a change</button>
      </div>
      <div id="ps-changes" class="ps-changes"></div>

      <div id="ps-change-editor" class="ui-card hidden" style="margin-top:.6rem;padding:1rem">
        <label class="ui-field" for="ps-field"><span>Field</span>
          <select class="ui-input" id="ps-field">${PS_FIELDS.map(([v, l]) => `<option value="${v}">${ui.escapeHtml(l)}</option>`).join('')}</select></label>
        <label class="ui-field" for="ps-value"><span>Value</span><input class="ui-input" id="ps-value"></label>
        <div class="ui-field hidden" id="ps-color-field"><span>Colour</span>
          <div class="ui-row" style="align-items:center">
            <input type="color" id="ps-color" value="#78dc91" aria-label="Colour picker">
            <input class="ui-input" id="ps-hex" placeholder="#rrggbb" style="max-width:160px" aria-label="Colour hex value">
          </div>
        </div>
        <div class="ui-row">
          <button class="ui-btn ui-btn--sm ui-btn--primary" type="button" id="ps-add">Add change</button>
          <button class="ui-btn ui-btn--sm" type="button" id="ps-cancel">Cancel</button>
        </div>
      </div>

      <div class="ui-row" style="margin-top:1rem;align-items:flex-end">
        <label class="ui-field" for="ps-scope" style="flex:1 1 190px;margin:0"><span>Scope</span>
          <select class="ui-input" id="ps-scope">
            <option value="exact">Exact page</option>
            <option value="prefix">Path prefix</option>
            <option value="website">Whole website</option>
            <option value="any">Any page</option>
          </select></label>
        <button class="ui-btn ui-btn--sm" type="button" id="ps-broaden">Also apply to more pages</button>
        <button class="ui-btn ui-btn--sm ui-btn--primary" type="button" id="ps-save">Save page style</button>
      </div>
      <p class="ui-help" id="ps-broaden-hint"></p>
    </div>
    <aside class="ps-side">
      <p class="ui-label">Pages this widget has seen</p>
      <ul class="ps-seen" id="ps-seen"><li class="ui-muted">Loading…</li></ul>
      <p class="ui-help">Page URLs are not stored for privacy; only hashes and counts.</p>
      <p class="ui-label" style="margin-top:1rem">Saved rules</p>
      <ul class="ps-rules" id="ps-rules"><li class="ui-muted">Loading…</li></ul>
    </aside>
  </div>`;

  return `
<div class="studio-bar">
  <label class="ui-field" for="studio-widget"><span>Widget</span>
    <select class="ui-input" id="studio-widget"><option value="">Loading…</option></select></label>
  <span class="studio-status" id="studio-status" data-state="idle">Ready</span>
  <span class="spacer"></span>
  <button class="ui-btn ui-btn--primary" type="button" id="studio-save"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>Save changes</button>
  <button class="ui-btn" type="button" id="studio-undo" disabled>Undo</button>
  <button class="ui-btn" type="button" id="studio-undo-layout" hidden>Undo layout</button>
  <button class="ui-btn" type="button" id="studio-reset">Reset</button>
</div>
<div id="studio-blocked" class="ui-alert ui-alert--warn hidden" role="status"></div>
<section id="studio-no-widget" class="ui-card hidden" style="margin-bottom:1rem" aria-labelledby="studio-setup-title">
  <h2 id="studio-setup-title" style="margin:0 0 .25rem;font-size:1.2rem">Create your first widget</h2>
  <p class="studio-note" style="margin:0 0 1rem">The studio edits one widget at a time. Name it and allow the origins where it will be embedded.</p>
  <form id="studio-create-form" style="max-width:560px">
    <label class="ui-field" for="new-widget-name"><span>Widget name</span>
      <input class="ui-input" id="new-widget-name" maxlength="120" required placeholder="My product page"></label>
    <label class="ui-field" for="new-widget-origins"><span>Allowed origins</span>
      <input class="ui-input" id="new-widget-origins" placeholder="https://example.com, https://www.example.com">
      <span class="ui-help">Comma separated. Leave empty to allow any origin in demo mode.</span></label>
    <div class="ui-row">
      <button class="ui-btn ui-btn--primary" type="submit" id="new-widget-submit">Create widget</button>
    </div>
    <p id="new-widget-error" class="ui-alert ui-alert--bad hidden" role="alert" style="margin-top:.8rem"></p>
  </form>
</section>
<div class="studio-mobile-switch" role="group" aria-label="Editor or preview">
  <button type="button" class="ui-btn ui-btn--sm" id="view-edit" aria-pressed="true">Edit</button>
  <button type="button" class="ui-btn ui-btn--sm" id="view-preview" aria-pressed="false">Preview</button>
</div>
<div class="studio-workspace" id="studio-workspace" data-mobile-view="edit">
  <div class="studio-editor-col">
    <div class="studio-editor" id="studio-editor">
      ${pane('content', 'Content', 'Words the widget shows to visitors.', text)}
      ${pane('appearance', 'Appearance', 'Theme and colours.', appearance)}
      ${pane('position', 'Position', 'Where the launcher sits on the page.', position)}
      ${pane('pages', 'Page styles', 'Different widget styles for different pages. The most specific rule wins.', pagesPane)}
      ${pane('templates', 'Templates', 'Colour templates and layouts. Claim once, then apply to this widget.',
        '<input class="ui-input" id="filter-templates" placeholder="Search templates and layouts" aria-label="Search templates and layouts" style="margin-bottom:.7rem">' +
        assetsPane('templates') + assetsPane('layouts'))}
      ${pane('library', 'Library', 'Everything you claimed.',
        '<input class="ui-input" id="filter-library" placeholder="Search your library" aria-label="Search your library" style="margin-bottom:.7rem">' +
        assetsPane('library'))}
      ${pane('installation', 'Installation', 'Add the widget to your site.', installation)}
      ${pane('settings', 'Settings', 'Subscription and widget management.', (extras && extras.settingsBody) || '<p class="ui-help">Sign in to manage your subscription.</p>')}
    </div>
  </div>
  <aside class="studio-preview" aria-label="Live preview" data-fullscreen="false">
    <div class="studio-preview-head">
      <span>Live preview</span>
      <span class="preview-chrome">
        <span class="preview-mode" id="preview-mode" data-mode="saved">Saved config</span>
        <span class="preview-state" id="preview-state" data-state="idle">Waiting</span>
      </span>
    </div>
    <div class="preview-toolbar">
      <div class="preview-devices" role="group" aria-label="Preview size">
        <button type="button" class="preview-device" id="preview-narrow" data-device="narrow" aria-pressed="false" aria-label="360 pixel viewport">360</button>
        <button type="button" class="preview-device" id="preview-mobile" data-device="mobile" aria-pressed="false" aria-label="390 pixel viewport">390</button>
        <button type="button" class="preview-device" id="preview-wide" data-device="wide" aria-pressed="false" aria-label="520 pixel viewport">520</button>
        <button type="button" class="preview-device" id="preview-desktop" data-device="desktop" aria-pressed="true" aria-label="1280 pixel viewport">1280</button>
      </div>
      <div class="preview-devices" role="group" aria-label="Sample page">
        <button type="button" class="preview-device" id="sample-product" aria-pressed="true">Product</button>
        <button type="button" class="preview-device" id="sample-article" aria-pressed="false">Article</button>
        <button type="button" class="preview-device" id="sample-gallery" aria-pressed="false">Gallery</button>
      </div>
      <div class="preview-actions">
        <button type="button" class="preview-device" id="preview-open">Open chat</button>
        <button type="button" class="preview-device" id="preview-close-chat">Close chat</button>
        <button type="button" class="preview-device" id="preview-reset">Reset</button>
        <button type="button" class="preview-device" id="preview-full" aria-pressed="false">Fullscreen</button>
      </div>
    </div>
    <div class="studio-frame-wrap" id="preview-viewport" data-device="desktop">
      <div class="studio-frame-scaler">
        <iframe id="studio-frame" title="Widget live preview" src="about:blank"></iframe>
      </div>
    </div>
    <p class="ui-help" style="margin-top:.6rem">Near-live: the real widget reloads after a short pause when your draft changes.</p>
  </aside>
</div>`;
}

const STUDIO_SCRIPT = `
(function () {
  'use strict';
  ${snippet.CLIENT_SOURCE}
  var state = { csrf: null, widgets: [], widgetId: null, saved: null, draft: null, claims: {},
    catalog: { templates: [], layouts: [] }, assetsLoaded: false, entitled: false,
    drafts: {}, embedKeys: {}, dirty: false, history: [], sample: 'product', prevDesign: null };
  var STUDIO_DEFAULTS = ${JSON.stringify(widgetSettings.DEFAULTS)};
  var psState = { rules: [], seen: [], changes: [] };
  var previewTimer = null;
  var previewTimeout = null;

  function el(id) { return document.getElementById(id); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function getPath(o, p) { return p.split('.').reduce(function (v, k) { return v && v[k]; }, o); }
  function setPath(o, p, v) { var ks = p.split('.'), x = o; for (var i = 0; i < ks.length - 1; i++) { x[ks[i]] = x[ks[i]] || {}; x = x[ks[i]]; } x[ks[ks.length - 1]] = v; }

  function setStatus(msg, kind) { var s = el('studio-status'); if (!s) return; s.textContent = msg; s.setAttribute('data-state', kind || 'idle'); }
  function blocked(on) {
    state.entitled = !on;
    var box = el('studio-blocked');
    if (!box) return;
    if (!on) { box.classList.add('hidden'); return; }
    box.innerHTML = '<strong>Subscription required.</strong> The studio is available with an active subscription. <a href="/dashboard">Open the dashboard</a> to renew or subscribe.';
    box.classList.remove('hidden');
    setPreviewState('blocked');
    var frame = el('studio-frame');
    if (frame && frame.getAttribute('src') !== 'about:blank') frame.setAttribute('src', 'about:blank');
  }
  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opts.body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    if (state.csrf && opts.method) init.headers['X-CSRF-Token'] = state.csrf;
    return fetch(path, init).then(function (r) {
      return r.text().then(function (t) { var d; try { d = t ? JSON.parse(t) : null; } catch (e) { d = {}; }
        return { status: r.status, ok: r.ok, data: d }; });
    });
  }

  // ---- draft <-> inputs -------------------------------------------------
  function syncInputs() {
    document.querySelectorAll('[data-draft]').forEach(function (input) {
      var v = getPath(state.draft || {}, input.getAttribute('data-draft'));
      if (input.type === 'radio') input.checked = input.value === (v || '');
      else if (input.type === 'checkbox') input.checked = !!v;
      else if (input.tagName === 'SELECT') input.value = v || input.options[0].value;
      else input.value = v == null ? '' : v;
    });
    ['light', 'dark'].forEach(function (group) {
      ['background', 'accent', 'text', 'button', 'bubble'].forEach(function (k) {
        var c = el('color-' + group + '-' + k);
        var h = el('hex-' + group + '-' + k);
        var v = ((state.draft || {})[group] || {})[k] || '';
        if (c) c.value = v || '#78dc91';
        if (h) h.value = v;
      });
    });
    var out = el('radius-out'); if (out) out.textContent = (state.draft || {}).radius || '0';
    paintPad();
  }
  function isDirty() {
    if (!state.draft) return false;
    return JSON.stringify(state.draft) !== JSON.stringify(state.saved || {});
  }
  function markDirty() {
    // Dirty is derived from the draft vs the last saved snapshot, not a flag.
    state.dirty = isDirty();
    // Keep an unsaved draft per widget so switching or creating never discards it.
    if (state.widgetId && state.draft) state.drafts[state.widgetId] = clone(state.draft);
    setStatus(state.dirty ? 'Unsaved changes' : 'Saved', state.dirty ? 'dirty' : 'saved');
    var st = el('snippet-state'); if (st) st.textContent = state.dirty ? 'preview = unsaved draft' : 'saved config';
    var pm = el('preview-mode'); if (pm) { pm.setAttribute('data-mode', state.dirty ? 'draft' : 'saved'); pm.textContent = state.dirty ? 'Unsaved draft' : 'Saved config'; }
    refreshSnippets();
    updateUndo();
  }
  function updateUndo() {
    var b = el('studio-undo'); if (b) b.disabled = !isDirty();
    var l = el('studio-undo-layout'); if (l && !state.prevDesign) l.hidden = true;
  }
  function paintPad() {
    var dot = el('pos-pad-dot');
    if (!dot || !state.draft) return;
    var x = Number(state.draft.offsetX) || 0;
    var y = Number(state.draft.offsetY) || 0;
    dot.style.left = Math.min(100, (x / 600) * 100) + '%';
    dot.style.top = Math.min(100, (y / 400) * 100) + '%';
  }
  function setCustom(x, y) {
    state.draft.position = 'custom';
    state.draft.offsetX = Math.max(0, Math.round(x));
    state.draft.offsetY = Math.max(0, Math.round(y));
    syncInputs(); markDirty(); schedulePreview();
  }
  function markClean() {
    state.dirty = false;
    setStatus('Saved', 'saved');
    var st = el('snippet-state'); if (st) st.textContent = 'saved config';
    var pm = el('preview-mode'); if (pm) { pm.setAttribute('data-mode', 'saved'); pm.textContent = 'Saved config'; }
    refreshSnippets();
  }

  function previewUrl() {
    var d = state.draft || {};
    var c = d.colors || {};
    var q = new URLSearchParams();
    q.set('brand', d.brand || ''); q.set('tagline', d.tagline || '');
    q.set('greeting', d.greeting || ''); q.set('welcome', d.welcome || '');
    q.set('placeholder', d.placeholder || ''); q.set('send', d.sendLabel || '');
    var theme = d.theme || 'system';
    if (theme === 'system') {
      theme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    q.set('position', d.position || 'bottom-right'); q.set('theme', theme);
    q.set('sample', state.sample || 'product');
    if (d.layout) q.set('layout', d.layout);
    if (d.shapeCustom && d.radius) q.set('radius', d.radius);
    if (d.themeLock && d.themeLock !== 'none') q.set('lock', d.themeLock);
    if (d.position === 'custom') {
      if (d.offsetX !== null && d.offsetX !== undefined) q.set('ox', d.offsetX);
      if (d.offsetY !== null && d.offsetY !== undefined) q.set('oy', d.offsetY);
    }
    // Preview the palette for the resolved theme (light vs dark/contrast).
    function hasColors(p) {
      return p && ['background', 'accent', 'text', 'button', 'bubble'].some(function (k) { return p[k]; });
    }
    var themeKey = theme === 'light' ? 'light' : 'dark';
    var palette = hasColors(d[themeKey]) ? d[themeKey] : c;
    if (palette.background) q.set('bg', palette.background);
    if (palette.accent) q.set('accent', palette.accent);
    if (palette.text) q.set('text', palette.text);
    if (palette.button) q.set('button', palette.button);
    if (palette.bubble) q.set('bubble', palette.bubble);
    return '/dashboard/studio/preview?' + q.toString();
  }
  function setPreviewState(kind, detail) {
    var s = el('preview-state');
    if (!s) return;
    s.setAttribute('data-state', kind);
    s.textContent = { idle: 'Waiting', loading: 'Loading…', ready: 'Live', error: 'Failed', blocked: 'Locked' }[kind] || kind;
    if (detail) s.title = detail;
  }
  function applyPreview() {
    var frame = el('studio-frame');
    if (!frame || !state.draft) return;
    if (state.entitled === false) { setPreviewState('blocked'); return; }
    var src = previewUrl();
    if (frame.getAttribute('src') === src) return;
    setPreviewState('loading');
    frame.setAttribute('src', src);
    clearTimeout(previewTimeout);
    previewTimeout = setTimeout(function () {
      var s = el('preview-state');
      if (s && s.getAttribute('data-state') === 'loading') setPreviewState('error', 'Preview timed out');
    }, 8000);
  }
  function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(applyPreview, 350); }

  // The preview host reports load success/failure from inside the iframe.
  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin) return;
    var frame = el('studio-frame');
    if (!frame || e.source !== frame.contentWindow) return;
    var d = e.data || {};
    if (d.type !== 'pw-preview') return;
    clearTimeout(previewTimeout);
    setPreviewState(d.state === 'ready' ? 'ready' : 'error', d.detail);
  });

  // Desktop / mobile preview toggle.
  ['narrow', 'mobile', 'wide', 'desktop'].forEach(function (device) {
    var btn = el('preview-' + device);
    if (!btn) return;
    btn.addEventListener('click', function () {
      el('preview-viewport').setAttribute('data-device', device);
      ['narrow', 'mobile', 'wide', 'desktop'].forEach(function (d) {
        var b = el('preview-' + d);
        if (b) b.setAttribute('aria-pressed', String(d === device));
      });
    });
  });

  // Sample page switcher: the same widget on different host content.
  ['product', 'article', 'gallery'].forEach(function (name) {
    var btn = el('sample-' + name);
    if (!btn) return;
    btn.addEventListener('click', function () {
      state.sample = name;
      ['product', 'article', 'gallery'].forEach(function (n) {
        var b = el('sample-' + n); if (b) b.setAttribute('aria-pressed', String(n === name));
      });
      applyPreview();
    });
  });

  // Preview controls: open/close the chat (same-origin iframe), reset, fullscreen.
  function chatApi() {
    var frame = el('studio-frame');
    try { return frame && frame.contentWindow ? frame.contentWindow.PageAwareWidget : null; } catch (e) { return null; }
  }
  el('preview-open').addEventListener('click', function () { var a = chatApi(); if (a && a.open) a.open(); });
  el('preview-close-chat').addEventListener('click', function () { var a = chatApi(); if (a && a.close) a.close(); });
  el('preview-reset').addEventListener('click', function () {
    var frame = el('studio-frame');
    if (!frame) return;
    frame.setAttribute('src', 'about:blank');
    setTimeout(applyPreview, 60);
  });
  el('preview-full').addEventListener('click', function () {
    var box = document.querySelector('.studio-preview');
    var on = box.getAttribute('data-fullscreen') === 'true';
    box.setAttribute('data-fullscreen', String(!on));
    el('preview-full').setAttribute('aria-pressed', String(!on));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var box = document.querySelector('.studio-preview');
    if (box && box.getAttribute('data-fullscreen') === 'true') {
      box.setAttribute('data-fullscreen', 'false');
      el('preview-full').setAttribute('aria-pressed', 'false');
    }
  });

  // Mobile Edit / Preview switcher (preview is never permanently hidden).
  ['edit', 'preview'].forEach(function (view) {
    var btn = el('view-' + view);
    if (!btn) return;
    btn.addEventListener('click', function () {
      el('studio-workspace').setAttribute('data-mobile-view', view);
      el('view-edit').setAttribute('aria-pressed', String(view === 'edit'));
      el('view-preview').setAttribute('aria-pressed', String(view === 'preview'));
    });
  });

  // Copy the HTML or JS snippet, with a live-region confirmation and a
  // document.execCommand fallback for non-secure contexts.
  function execCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-1000px';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
  function copyText(text, label) {
    var out = el('copy-status');
    function done(ok) {
      if (out) out.textContent = ok ? label + ' copied to clipboard.' : 'Copy failed. Select the text and copy it manually.';
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(execCopy(text)); });
    } else { done(execCopy(text)); }
  }
  var copyHtml = el('copy-snippet');
  if (copyHtml) copyHtml.addEventListener('click', function () {
    copyText((el('studio-snippet') || {}).textContent || '', 'HTML snippet');
  });
  var copyJs = el('copy-js-snippet');
  if (copyJs) copyJs.addEventListener('click', function () {
    copyText((el('studio-js-snippet') || {}).textContent || '', 'JS snippet');
  });

  // The iframe is the only host-page addition; drop it when the page goes away.
  window.addEventListener('pagehide', function () {
    var frame = el('studio-frame');
    if (!frame) return;
    try { frame.setAttribute('src', 'about:blank'); } catch (e) { /* ignore */ }
    if (frame.parentNode) frame.parentNode.removeChild(frame);
  });

  function currentWidget() {
    return state.widgets.filter(function (w) { return w.id === state.widgetId; })[0] || null;
  }
  function attrsFromDraft() {
    var d = state.draft || {};
    var c = d.colors || {};
    var w = currentWidget();
    var key = (w && state.embedKeys[w.id]) || 'ROTATE_TO_GET_KEY';
    var a = [['src', window.location.origin + '/widget.js'], ['data-widget-id', w ? w.id : ''], ['data-embed-key', key]];
    if (d.theme && d.theme !== 'system') a.push(['data-theme', d.theme]);
    if (d.greeting) a.push(['data-greeting', d.greeting]);
    if (d.welcome) a.push(['data-welcome', d.welcome]);
    if (d.brand) a.push(['data-brand', d.brand]);
    if (d.tagline) a.push(['data-tagline', d.tagline]);
    if (d.placeholder) a.push(['data-placeholder', d.placeholder]);
    if (d.sendLabel) a.push(['data-send-label', d.sendLabel]);
    if (d.position) a.push(['data-position', d.position]);
    if (d.position === 'custom') {
      if (d.offsetX !== null && d.offsetX !== undefined) a.push(['data-offset-x', d.offsetX]);
      if (d.offsetY !== null && d.offsetY !== undefined) a.push(['data-offset-y', d.offsetY]);
    }
    if (d.layout) a.push(['data-layout', d.layout]);
    if (d.shapeCustom && d.radius) a.push(['data-radius', d.radius]);
    if (d.themeLock && d.themeLock !== 'none') a.push(['data-theme-lock', d.themeLock]);
    ['background', 'accent', 'text', 'button', 'bubble'].forEach(function (k) {
      if (c[k]) a.push(['data-color-' + k, c[k]]);
    });
    return a;
  }
  function snippetHtml() {
    if (!state.widgetId) return 'Select or create a widget to see its embed snippet.';
    return pwBuildSnippet(window.location.origin, attrsFromDraft());
  }
  function snippetJs() {
    if (!state.widgetId) return 'Create a widget first.';
    var lines = attrsFromDraft().map(function (x) {
      return "  s.setAttribute('" + x[0] + "', '" + String(x[1]).replace(/'/g, "\\'") + "');";
    });
    return "(function () {\\n  var s = document.createElement('script');\\n" + lines.join('\\n') +
      "\\n  document.body.appendChild(s);\\n})();";
  }
  function refreshSnippets() {
    var h = el('studio-snippet'); if (h) h.textContent = snippetHtml();
    var j = el('studio-js-snippet'); if (j) j.textContent = snippetJs();
  }

  function pushHistory() {
    state.history.push(clone(state.draft));
    if (state.history.length > 50) state.history.shift();
  }
  function onEditorInput(e) {
    if (!state.draft) return;
    var t = e.target;
    if (t.matches('[data-draft]')) {
      if (t.type === 'radio' && !t.checked) return;
      var key = t.getAttribute('data-draft');
      var next = t.type === 'checkbox' ? t.checked : t.value;
      // Skip no-ops: a text input also fires change on blur, which would
      // otherwise push a duplicate history entry and break Undo.
      if (getPath(state.draft, key) === next) return;
      pushHistory();
      setPath(state.draft, key, next);
    } else if (t.matches('[data-color]')) {
      var k = t.getAttribute('data-color');
      if (getPath(state.draft, k) === t.value) return;
      pushHistory();
      setPath(state.draft, k, t.value);
      var h = el('hex-' + k.replace('.', '-')); if (h) h.value = t.value;
    } else if (t.matches('[data-hex]')) {
      var key = t.getAttribute('data-hex');
      var v = t.value.trim();
      if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) { setStatus('Use #rrggbb', 'error'); return; }
      var norm = v ? v.toLowerCase() : '';
      if (getPath(state.draft, key) === norm) return;
      pushHistory();
      setPath(state.draft, key, norm);
      var c = el('color-' + key.replace('.', '-')); if (c) c.value = v || '#78dc91';
    } else { return; }
    syncInputs();
    markDirty();
    schedulePreview();
  }
  var editor = el('studio-editor');
  editor.addEventListener('input', onEditorInput);
  editor.addEventListener('change', onEditorInput);

  el('studio-colors-reset') && el('studio-colors-reset').addEventListener('click', function () {
    state.draft.colors = {};
    state.draft.light = clone(STUDIO_DEFAULTS.light);
    state.draft.dark = clone(STUDIO_DEFAULTS.dark);
    syncInputs(); markDirty(); schedulePreview();
  });

  // Shape presets.
  document.querySelectorAll('.shape-preset').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.history.push(clone(state.draft));
      state.draft.radius = btn.getAttribute('data-radius');
      state.draft.shapeCustom = true;
      syncInputs(); markDirty(); schedulePreview();
    });
  });

  // Custom position: arrow nudges, drag pad and keyboard.
  document.querySelectorAll('[data-nudge]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var dir = btn.getAttribute('data-nudge');
      var x = Number(state.draft.offsetX) || 24;
      var y = Number(state.draft.offsetY) || 24;
      if (dir === 'left') x -= 8;
      if (dir === 'right') x += 8;
      if (dir === 'up') y -= 8;
      if (dir === 'down') y += 8;
      setCustom(x, y);
    });
  });
  var pad = el('pos-pad');
  if (pad) {
    var dragging = false;
    var move = function (e) {
      var rect = pad.getBoundingClientRect();
      var px = Math.min(rect.width, Math.max(0, e.clientX - rect.left));
      var py = Math.min(rect.height, Math.max(0, e.clientY - rect.top));
      setCustom((px / rect.width) * 600, (py / rect.height) * 400);
    };
    pad.addEventListener('pointerdown', function (e) {
      dragging = true;
      try { pad.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      move(e);
    });
    pad.addEventListener('pointermove', function (e) { if (dragging) move(e); });
    pad.addEventListener('pointerup', function () { dragging = false; });
    pad.addEventListener('keydown', function (e) {
      var x = Number(state.draft.offsetX) || 24;
      var y = Number(state.draft.offsetY) || 24;
      if (e.key === 'ArrowLeft') x -= 8;
      else if (e.key === 'ArrowRight') x += 8;
      else if (e.key === 'ArrowUp') y -= 8;
      else if (e.key === 'ArrowDown') y += 8;
      else return;
      e.preventDefault();
      setCustom(x, y);
    });
  }

  // Undo changes: revert the draft to the last saved configuration.
  el('studio-undo').addEventListener('click', function () {
    if (!state.saved) return;
    state.draft = clone(state.saved);
    delete state.drafts[state.widgetId];
    syncInputs(); markClean(); applyPreview();
  });

  // Undo layout: restore the design that was active before the last apply.
  el('studio-undo-layout').addEventListener('click', function () {
    if (!state.prevDesign) return;
    state.draft.layout = state.prevDesign.layout;
    state.draft.shapeCustom = state.prevDesign.shapeCustom;
    state.draft.radius = state.prevDesign.radius;
    state.draft.theme = state.prevDesign.theme;
    state.draft.colors = clone(state.prevDesign.colors);
    state.prevDesign = null;
    el('studio-undo-layout').hidden = true;
    syncInputs(); markDirty(); applyPreview();
  });

  // Marketplace filtering.
  ['filter-templates', 'filter-library'].forEach(function (id) {
    var input = el(id);
    if (input) input.addEventListener('input', renderAssets);
  });

  // ---- in-page section navigation (sidebar is the only nav) ------------
  var SECTION_TITLES = {
    content: 'Content', appearance: 'Appearance', position: 'Position',
    templates: 'Templates', library: 'Library', installation: 'Installation',
    pages: 'Page styles', settings: 'Settings',
  };
  var SECTION_ALIAS = { text: 'content', theme: 'appearance', colors: 'appearance', layouts: 'templates' };
  function normalizeSection(name) {
    if (SECTION_TITLES[name]) return name;
    return SECTION_ALIAS[name] || 'content';
  }
  function sidebarLink(name) {
    return document.querySelector('.dash-side-nav a[href="/dashboard/studio?section=' + name + '"]');
  }
  function activate(name) {
    name = normalizeSection(name);
    document.querySelectorAll('.studio-pane').forEach(function (p) {
      if (p.getAttribute('data-pane') === name) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
    });
    document.querySelectorAll('.dash-side-nav a').forEach(function (a) {
      if ((a.getAttribute('href') || '').indexOf('/dashboard/studio?section=') !== 0) return;
      if (a.getAttribute('href') === '/dashboard/studio?section=' + name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (name === 'templates' || name === 'library') ensureAssets();
    if (name === 'pages') loadPageStyles();
  }
  function goSection(name, push) {
    name = normalizeSection(name);
    activate(name);
    document.title = (SECTION_TITLES[name] || 'Widget Studio') + ' · PAGE/AWARE';
    if (push && window.history && history.pushState) {
      history.pushState({ section: name }, '', '/dashboard/studio?section=' + encodeURIComponent(name));
    }
  }
  // In-app links switch sections without a reload; other links behave normally.
  document.querySelectorAll('.dash-side-nav a').forEach(function (a) {
    var href = a.getAttribute('href') || '';
    if (href.indexOf('/dashboard/studio?section=') !== 0) return;
    a.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      goSection(href.split('section=')[1], true);
    });
  });
  window.addEventListener('popstate', function () {
    activate(new URLSearchParams(window.location.search).get('section') || 'content');
  });
  (function deepLink() {
    var section = new URLSearchParams(window.location.search).get('section');
    if (section) activate(section);
  })();

  // ---- widgets / settings ----------------------------------------------
  function loadWidgets(preferredId) {
    return api('/dashboard/api/widgets').then(function (r) {
      if (r.status === 401) { window.location.href = '/login'; return; }
      if (!r.ok) { setStatus('Could not load widgets', 'error'); return; }
      state.widgets = (r.data && r.data.widgets) || [];
      var sel = el('studio-widget');
      sel.innerHTML = '';
      if (!state.widgets.length) {
        sel.innerHTML = '<option value="">(no widgets)</option>';
        el('studio-no-widget').classList.remove('hidden');
        state.widgetId = null;
        refreshSnippets();
        return;
      }
      el('studio-no-widget').classList.add('hidden');
      state.widgets.forEach(function (w) {
        var o = document.createElement('option'); o.value = w.id; o.textContent = w.name; sel.appendChild(o);
      });
      var pick = preferredId && state.widgets.some(function (w) { return w.id === preferredId; })
        ? preferredId : state.widgets[0].id;
      state.widgetId = pick;
      sel.value = pick;
    });
  }
  function loadSettings() {
    if (!state.widgetId) return;
    setStatus('Loading…', 'idle');
    return api('/dashboard/api/widgets/' + encodeURIComponent(state.widgetId) + '/settings').then(function (r) {
      if (r.status === 402) { blocked(true); setStatus('Subscription required', 'error'); return; }
      if (!r.ok) { setStatus('Could not load settings', 'error'); return; }
      blocked(false);
      state.saved = clone(r.data.settings);
      // Restore an unsaved draft for this widget if one exists.
      var cached = state.drafts[state.widgetId];
      state.draft = clone(cached || r.data.settings);
      if (cached) markDirty(); else markClean();
      syncInputs();
      applyPreview();
      refreshSnippets();
    });
  }
  el('studio-widget').addEventListener('change', function (e) {
    state.widgetId = e.target.value; loadSettings();
    var pagesPane = el('pane-pages');
    if (pagesPane && !pagesPane.hidden) loadPageStyles();
  });
  el('studio-save').addEventListener('click', function () {
    if (!state.widgetId || !state.draft) return;
    setStatus('Saving…', 'idle');
    api('/dashboard/api/widgets/' + encodeURIComponent(state.widgetId) + '/settings', { method: 'POST', body: state.draft }).then(function (r) {
      if (r.status === 402) { blocked(true); setStatus('Subscription required', 'error'); return; }
      if (!r.ok) { setStatus('Save failed: ' + ((r.data && r.data.error) || r.status), 'error'); return; }
      state.saved = clone(r.data.settings); state.draft = clone(r.data.settings);
      state.drafts[state.widgetId] = clone(r.data.settings);
      markClean(); syncInputs(); applyPreview(); refreshSnippets();
    });
  });
  // Reset restores the built-in defaults (Undo restores the last saved config).
  el('studio-reset').addEventListener('click', function () {
    if (!state.draft) return;
    state.draft = clone(STUDIO_DEFAULTS);
    state.draft.colors = clone(STUDIO_DEFAULTS.colors);
    delete state.drafts[state.widgetId];
    syncInputs(); markDirty(); applyPreview();
  });

  // Create a widget without leaving the Studio, then select it.
  el('studio-create-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = el('new-widget-error');
    if (err) err.classList.add('hidden');
    var name = el('new-widget-name').value.trim();
    var origins = el('new-widget-origins').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!name) { if (err) { err.textContent = 'Enter a widget name.'; err.classList.remove('hidden'); } return; }
    var btn = el('new-widget-submit');
    if (btn) btn.disabled = true;
    api('/api/widgets', { method: 'POST', body: { name: name, allowedOrigins: origins } }).then(function (r) {
      if (btn) btn.disabled = false;
      if (r.status === 401) { window.location.href = '/login'; return; }
      if (!r.ok) {
        if (err) { err.textContent = (r.data && r.data.error) || ('Could not create widget (' + r.status + ').'); err.classList.remove('hidden'); }
        return;
      }
      var widget = r.data.widget;
      if (r.data.embedKey) state.embedKeys[widget.id] = r.data.embedKey;
      el('studio-no-widget').classList.add('hidden');
      e.target.reset();
      return loadWidgets(widget.id).then(function () { return loadSettings(); });
    }).catch(function () {
      if (btn) btn.disabled = false;
      if (err) { err.textContent = 'Network error.'; err.classList.remove('hidden'); }
    });
  });

  // ---- templates / layouts / library ----------------------------------
  function ensureAssets() {
    if (state.assetsLoaded) { renderAssets(); return Promise.resolve(); }
    state.assetsLoaded = true;
    return api('/dashboard/api/templates').then(function (r) {
      if (r.status === 402) { blocked(true); ['templates', 'layouts', 'library'].forEach(function (n) {
        var box = el('pane-' + n + '-body'); if (box) box.innerHTML = '<div class="ui-alert ui-alert--warn">Subscription required. <a href="/dashboard">Renew</a>.</div>'; }); return; }
      if (!r.ok) { setStatus('Could not load templates', 'error'); return; }
      state.catalog = { templates: r.data.templates || [], layouts: r.data.layouts || [] };
      state.claims = r.data.claims || {};
      renderAssets();
    });
  }
  function assetRow(t) {
    var c = state.claims[t.id];
    var claimed = !!c;
    var applied = claimed && c.widgetId === state.widgetId;
    return '<div class="studio-asset" data-id="' + esc(t.id) + '">' +
      '<div><h3>' + esc(t.name) + '</h3><p>' + esc(t.category) + ' · ' + esc(t.theme) + ' theme · ' + esc(t.summary) + '</p></div>' +
      '<div class="ui-row">' +
      (claimed
        ? '<span class="ui-badge ui-badge--good">' + (applied ? 'Applied' : 'In library') + '</span>' +
          '<button class="ui-btn ui-btn--sm" type="button" data-apply="' + esc(t.id) + '">Apply</button>'
        : '<button class="ui-btn ui-btn--sm ui-btn--primary" type="button" data-claim="' + esc(t.id) + '">Claim</button>') +
      '</div></div>';
  }
  // Merge a claimed template/layout into the shared draft, then refresh.
  function applyTemplateToDraft(id) {
    var all = (state.catalog.templates || []).concat(state.catalog.layouts || []);
    var t = all.filter(function (x) { return x.id === id; })[0];
    if (!t || !state.draft) return;
    // Remember the layout/design before applying, so "Undo layout" can restore it.
    state.prevDesign = clone({
      layout: state.draft.layout, shapeCustom: state.draft.shapeCustom,
      radius: state.draft.radius, theme: state.draft.theme, colors: state.draft.colors,
    });
    var undoLayout = el('studio-undo-layout');
    if (undoLayout) undoLayout.hidden = false;
    if (t.kind === 'layout') { if (t.theme) state.draft.theme = t.theme; }
    else if (t.colors) { state.draft.colors = Object.assign({}, state.draft.colors, t.colors); }
    if (t.greeting) state.draft.greeting = t.greeting;
    if (t.design) {
      if (t.design.layout) state.draft.layout = t.design.layout;
      if (t.design.radius) { state.draft.shapeCustom = true; state.draft.radius = t.design.radius; }
    }
    syncInputs();
    markDirty();
    applyPreview();
  }
  function renderAssets() {
    ['templates', 'layouts'].forEach(function (name) {
      var box = el('pane-' + name + '-body'); if (!box) return;
      var q = ((el('filter-templates') || {}).value || '').toLowerCase();
      var list = (name === 'templates' ? state.catalog.templates : state.catalog.layouts)
        .filter(function (t) { return !q || (t.name + ' ' + t.category + ' ' + (t.palette || '')).toLowerCase().indexOf(q) !== -1; });
      box.innerHTML = list.length ? list.map(assetRow).join('') : '<div class="studio-empty">No matches.</div>';
    });
    var lib = el('pane-library-body');
    if (lib) {
      var lq = ((el('filter-library') || {}).value || '').toLowerCase();
      var ids = Object.keys(state.claims).filter(function (id) {
        var t = state.claims[id].template || {};
        return !lq || ((t.name || id) + ' ' + (t.category || '')).toLowerCase().indexOf(lq) !== -1;
      });
      lib.innerHTML = ids.length ? ids.map(function (id) {
        var t = state.claims[id].template || { name: id, category: '' };
        return '<div class="studio-asset"><div><h3>' + esc(t.name) + '</h3><p>' + esc(t.category) +
          (state.claims[id].widgetId ? ' · applied to ' + esc(state.claims[id].widgetId) : ' · in library') +
          '</p></div><button class="ui-btn ui-btn--sm" type="button" data-apply="' + esc(id) + '">Apply</button></div>';
      }).join('') : '<div class="studio-empty">Nothing claimed yet. Browse templates or layouts.</div>';
    }
  }
  editor.addEventListener('click', function (e) {
    var claim = e.target.closest('[data-claim]');
    var apply = e.target.closest('[data-apply]');
    if (claim) {
      var id = claim.getAttribute('data-claim');
      api('/dashboard/api/templates/' + encodeURIComponent(id) + '/claim', { method: 'POST', body: {} }).then(function (r) {
        if (r.status === 402) { blocked(true); return; }
        if (!r.ok) { setStatus('Claim failed', 'error'); return; }
        state.claims[id] = state.claims[id] || {};
        setStatus(r.data.alreadyClaimed ? 'Already in library' : 'Claimed', 'saved'); renderAssets();
      });
    }
    if (apply) {
      var aid = apply.getAttribute('data-apply');
      api('/dashboard/api/templates/' + encodeURIComponent(aid) + '/apply', { method: 'POST', body: { widgetId: state.widgetId } }).then(function (r) {
        if (r.status === 402) { blocked(true); return; }
        if (!r.ok) { setStatus('Apply failed', 'error'); return; }
        state.claims[aid] = state.claims[aid] || {}; state.claims[aid].widgetId = state.widgetId;
        applyTemplateToDraft(aid);
        setStatus('Applied to widget and draft', 'saved'); renderAssets();
      });
    }
  });

  // ---- analytics -------------------------------------------------------
  function loadAnalytics() {
    var box = el('pane-analytics-body');
    if (!box || !state.widgetId) return;
    box.innerHTML = '<p class="ui-loading">Loading analytics…</p>';
    api('/dashboard/api/widgets/' + encodeURIComponent(state.widgetId) + '/summary').then(function (r) {
      if (r.status === 402) { box.innerHTML = '<div class="ui-alert ui-alert--warn">Subscription required. <a href="/dashboard">Renew</a>.</div>'; return; }
      if (!r.ok) { box.innerHTML = '<div class="ui-alert ui-alert--bad">Could not load analytics (' + r.status + ').</div>'; return; }
      var t = r.data.totals || {}, tm = r.data.timing || {}, fb = r.data.feedback || {}, er = r.data.errors || {};
      function m(label, value) { return '<div><b>' + esc(value) + '</b><span>' + esc(label) + '</span></div>'; }
      box.innerHTML = '<div class="studio-metric">' +
        m('Conversations', t.conversations || 0) + m('Messages', t.messages || 0) +
        m('Avg response', (tm.avgMs == null ? '—' : Math.round(tm.avgMs) + ' ms')) +
        m('Feedback', (fb.up || 0) + ' / ' + (fb.down || 0)) +
        m('Errors', (er.server || 0) + ' / ' + (er.client || 0)) + m('Fallbacks', r.data.fallbacks || 0) +
        '</div><p class="ui-help" style="margin-top:.8rem">Last 7 days. Open <a href="/dashboard/analytics">full analytics</a> for ranges and pages.</p>';
    });
  }

  // ---- settings --------------------------------------------------------
  function loadSettingsPane(me) {
    var box = el('pane-settings-body');
    if (!box) return;
    var sub = me.subscription;
    var end = sub && sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString() : 'none';
    box.innerHTML = '<p class="studio-note">Signed in as <b>' + esc(me.email || me.userId || 'customer') + '</b>.</p>' +
      '<p class="studio-note">Subscription: <b>' + esc(sub ? sub.status : 'none') + '</b> · ' +
      (me.entitled ? 'active until ' + esc(end) : 'blocked (' + esc(me.reason || 'no_subscription') + ')') + '.</p>' +
      '<div class="ui-row" style="margin-top:.8rem">' +
      '<a class="ui-btn ui-btn--sm" href="/dashboard/settings">Manage subscription</a>' +
      '<a class="ui-btn ui-btn--sm" href="/dashboard/settings">Create widget</a>' +
      '<a class="ui-btn ui-btn--sm" href="/dashboard">Dashboard</a></div>';
  }

  // ---- page styles -----------------------------------------------------
  function psDefault(field) {
    if (field.indexOf('colors.') === 0) return (STUDIO_DEFAULTS.colors || {})[field.split('.')[1]] || '(theme default)';
    return STUDIO_DEFAULTS[field];
  }
  function psMerge(target, field, value) {
    if (field.indexOf('colors.') === 0) { target.colors = target.colors || {}; target.colors[field.split('.')[1]] = value; }
    else target[field] = value;
  }
  function psBlocked(on) {
    var b = el('ps-blocked'); if (!b) return;
    if (!on) { b.classList.add('hidden'); return; }
    b.innerHTML = '<strong>Subscription required.</strong> Page styles need an active subscription. <a href="/dashboard">Open the dashboard</a> to renew.';
    b.classList.remove('hidden');
  }
  function renderPsChanges() {
    var box = el('ps-changes'); if (!box) return;
    box.innerHTML = '';
    if (!psState.changes.length) {
      var p = document.createElement('p'); p.className = 'ui-help';
      p.textContent = 'No changes yet. Use “Add a change”.'; box.appendChild(p); return;
    }
    psState.changes.forEach(function (ch, i) {
      var row = document.createElement('div'); row.className = 'ps-row';
      var name = document.createElement('span'); name.className = 'ps-field'; name.textContent = ch.field;
      var val = document.createElement('span'); val.className = 'ps-val'; val.textContent = ch.value;
      var def = document.createElement('span'); def.className = 'ps-def'; def.textContent = 'replaces ' + psDefault(ch.field);
      var reset = document.createElement('button'); reset.type = 'button'; reset.className = 'ui-btn ui-btn--sm';
      reset.textContent = 'Reset'; reset.setAttribute('data-ps-reset', String(i));
      row.appendChild(name); row.appendChild(val); row.appendChild(def); row.appendChild(reset);
      box.appendChild(row);
    });
  }
  function renderPsRules() {
    var box = el('ps-rules'); if (!box) return;
    box.innerHTML = '';
    if (!psState.rules.length) { var e = document.createElement('li'); e.className = 'ui-muted'; e.textContent = 'No saved rules yet.'; box.appendChild(e); return; }
    psState.rules.forEach(function (rule) {
      var li = document.createElement('li');
      var label = document.createElement('span');
      label.textContent = rule.scope + ' · ' + rule.pathPattern + ' · ' + Object.keys(rule.designOverride || {}).join(', ');
      var badge = document.createElement('span'); badge.className = 'ui-badge'; badge.textContent = rule.scope;
      li.appendChild(label); li.appendChild(badge); box.appendChild(li);
    });
  }
  function renderPsSeen() {
    var box = el('ps-seen'); if (!box) return;
    box.innerHTML = '';
    if (!psState.seen.length) { var e = document.createElement('li'); e.className = 'ui-muted'; e.textContent = 'No page views recorded yet.'; box.appendChild(e); return; }
    psState.seen.forEach(function (p) {
      var li = document.createElement('li');
      var code = document.createElement('span'); code.className = 'ui-mono'; code.textContent = String(p.hash || '').slice(0, 14) + '…';
      var count = document.createElement('span'); count.className = 'ui-muted'; count.textContent = p.count + ' views';
      li.appendChild(code); li.appendChild(count); box.appendChild(li);
    });
  }
  function psResolve() {
    var input = el('ps-url'); if (!input || !state.widgetId || !input.value.trim()) return;
    api('/api/resolve-page-style?widgetId=' + encodeURIComponent(state.widgetId) + '&url=' + encodeURIComponent(input.value.trim())).then(function (r) {
      var match = el('ps-match'), conflict = el('ps-conflict');
      if (!r.ok) { if (match) match.textContent = 'Could not resolve this page.'; if (conflict) conflict.classList.add('hidden'); return; }
      var matched = r.data.matched, conflicts = r.data.conflicts || [];
      if (match) match.textContent = matched ? (1 + conflicts.length) + ' matching rule(s). Most specific wins.' : 'No matching rules yet.';
      if (!conflict) return;
      if (conflicts.length && matched) {
        conflict.innerHTML = '';
        var strong = document.createElement('strong'); strong.textContent = 'Conflict: ';
        var span = document.createElement('span');
        span.textContent = 'more than one rule matches this page. The most specific (' + matched.scope + ' · ' + matched.pathPattern + ') wins over ' +
          conflicts.map(function (c) { return c.scope + ' · ' + c.pathPattern; }).join(', ') + '.';
        conflict.appendChild(strong); conflict.appendChild(span); conflict.classList.remove('hidden');
      } else conflict.classList.add('hidden');
    });
  }
  var psTimer = null;
  el('ps-url') && el('ps-url').addEventListener('input', function () { clearTimeout(psTimer); psTimer = setTimeout(psResolve, 300); });
  function loadPageStyles() {
    // Probe even without a widget so entitlement is reported up front.
    api('/api/page-styles' + (state.widgetId ? '?widgetId=' + encodeURIComponent(state.widgetId) : '')).then(function (r) {
      if (r.status === 402) { psBlocked(true); return; }
      psBlocked(false);
      if (!r.ok) return;
      psState.rules = r.data.rules || []; renderPsRules();
    });
    if (state.widgetId) {
      api('/api/seen-pages?widgetId=' + encodeURIComponent(state.widgetId)).then(function (r) {
        if (!r.ok) return;
        psState.seen = r.data.pages || []; renderPsSeen();
      });
    }
    renderPsChanges(); psResolve();
  }
  el('ps-add-change') && el('ps-add-change').addEventListener('click', function () { el('ps-change-editor').classList.remove('hidden'); });
  el('ps-cancel') && el('ps-cancel').addEventListener('click', function () { el('ps-change-editor').classList.add('hidden'); });
  el('ps-field') && el('ps-field').addEventListener('change', function () {
    var isColor = el('ps-field').value.indexOf('colors.') === 0;
    el('ps-color-field').classList.toggle('hidden', !isColor);
    el('ps-value').parentNode.classList.toggle('hidden', isColor);
  });
  el('ps-color') && el('ps-color').addEventListener('input', function () { el('ps-hex').value = el('ps-color').value; });
  el('ps-hex') && el('ps-hex').addEventListener('input', function () { if (/^#[0-9a-fA-F]{6}$/.test(el('ps-hex').value)) el('ps-color').value = el('ps-hex').value; });
  el('ps-add') && el('ps-add').addEventListener('click', function () {
    var field = el('ps-field').value;
    var value = field.indexOf('colors.') === 0 ? el('ps-hex').value.trim() : el('ps-value').value.trim();
    if (!value) return;
    psState.changes.push({ field: field, value: value });
    renderPsChanges(); el('ps-change-editor').classList.add('hidden');
    el('ps-value').value = ''; el('ps-hex').value = '';
  });
  el('ps-changes') && el('ps-changes').addEventListener('click', function (e) {
    var b = e.target.closest('[data-ps-reset]');
    if (!b) return;
    psState.changes.splice(Number(b.getAttribute('data-ps-reset')), 1); renderPsChanges();
  });
  el('ps-broaden') && el('ps-broaden').addEventListener('click', function () {
    var order = ['exact', 'prefix', 'website', 'any'];
    var current = el('ps-scope').value;
    var next = order[Math.min(order.length - 1, order.indexOf(current) + 1)];
    el('ps-scope').value = next;
    el('ps-broaden-hint').textContent = 'Scope set to “' + next + '”. Save to apply the rule to more pages.';
  });
  el('ps-save') && el('ps-save').addEventListener('click', function () {
    var addr = el('ps-url').value.trim();
    if (!addr) { el('ps-match').textContent = 'Enter a page address first.'; return; }
    if (!psState.changes.length) { el('ps-match').textContent = 'Add at least one change first.'; return; }
    var override = {};
    psState.changes.forEach(function (ch) { psMerge(override, ch.field, ch.value); });
    api('/api/page-styles', { method: 'POST', body: { widgetId: state.widgetId, scope: el('ps-scope').value, pathPattern: addr, designOverride: override } }).then(function (r) {
      if (r.status === 402) { psBlocked(true); return; }
      if (!r.ok) { el('ps-match').textContent = (r.data && r.data.error) || 'Could not save page style.'; return; }
      psState.changes = []; renderPsChanges(); el('ps-match').textContent = 'Saved.'; loadPageStyles();
    });
  });

  // ---- boot ------------------------------------------------------------
  syncInputs();
  api('/dashboard/api/me').then(function (r) {
    if (r.status === 401) { window.location.href = '/login'; return null; }
    if (!r.ok) { setStatus('Could not load account', 'error'); return null; }
    state.csrf = r.data.csrf;
    if (r.data.role === 'customer') blocked(!r.data.entitled);
    return loadWidgets();
  }).then(function () {
    if (state.widgetId) loadSettings();
  }).catch(function () { setStatus('Network error', 'error'); });
})();`;

/** Small host page that loads the real widget with the draft's options. */
function renderPreview(url) {
  const q = url.searchParams;
  const get = (k, max) => ui.escapeHtml(String(q.get(k) || '').slice(0, max || 200));
  const hex = (k) => (/^#[0-9a-fA-F]{6}$/.test(q.get(k) || '') ? q.get(k) : '');
  const position = ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom'].indexOf(q.get('position')) !== -1 ? q.get('position') : 'bottom-right';
  const theme = ['light', 'dark', 'contrast'].indexOf(q.get('theme')) !== -1 ? q.get('theme') : '';
  const sample = ['product', 'article', 'gallery'].indexOf(q.get('sample')) !== -1 ? q.get('sample') : 'product';

  const attrs = [
    'src="/widget.js"',
    `data-brand="${get('brand', 40)}"`,
    `data-tagline="${get('tagline', 60)}"`,
    `data-greeting="${get('greeting', 300)}"`,
    `data-welcome="${get('welcome', 300)}"`,
    `data-placeholder="${get('placeholder', 120)}"`,
    `data-send-label="${get('send', 40)}"`,
    `data-position="${position}"`,
  ];
  if (theme) attrs.push(`data-theme="${theme}"`);
  const layout = ['pinned', 'poster', 'chat', 'mono', 'ledger'].indexOf(q.get('layout')) !== -1 ? q.get('layout') : '';
  if (layout) attrs.push(`data-layout="${layout}"`);
  const radius = q.get('radius');
  if (radius && /^[0-9]{1,2}$/.test(radius)) attrs.push(`data-radius="${radius}"`);
  const lock = ['light', 'dark'].indexOf(q.get('lock')) !== -1 ? q.get('lock') : '';
  if (lock) attrs.push(`data-theme-lock="${lock}"`);
  if (position === 'custom') {
    const ox = q.get('ox');
    const oy = q.get('oy');
    if (ox && /^[0-9]+$/.test(ox)) attrs.push(`data-offset-x="${ox}"`);
    if (oy && /^[0-9]+$/.test(oy)) attrs.push(`data-offset-y="${oy}"`);
  }
  ['background', 'accent', 'text', 'button', 'bubble'].forEach((k) => {
    const param = k === 'background' ? 'bg' : k;
    if (hex(param)) attrs.push(`data-color-${k}="${hex(param)}"`);
  });

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Widget preview</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #193D29;
    background: #EAF1E8; line-height: 1.55; }
  .wrap { max-width: 720px; margin: 0 auto; padding: 1.5rem; }
  .bar { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .6rem; letter-spacing: .1em;
    text-transform: uppercase; color: #526657; border-bottom: 1px solid #CBD9C9; padding-bottom: .6rem; margin-bottom: 1.2rem; }
  h1 { font-size: 1.5rem; letter-spacing: -.02em; margin: 0 0 .4rem; }
  .price { font-size: 1.3rem; font-weight: 700; margin: 0 0 1rem; }
  p { color: #526657; }
  .tags { display: flex; gap: .4rem; flex-wrap: wrap; margin-top: 1rem; }
  .tags span { border: 1px solid #CBD9C9; border-radius: 99px; padding: .2rem .6rem; font-size: .75rem; }
  .meta { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .62rem; letter-spacing: .1em; color: #526657; margin: 0 0 .4rem; }
  .byline { font-size: .8rem; color: #526657; margin: 0 0 1rem; }
  h2 { font-size: 1.1rem; margin: 1.2rem 0 .4rem; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: .8rem; margin-top: 1rem; }
  .grid figure { margin: 0; }
  .ph { aspect-ratio: 4 / 3; border-radius: 8px; border: 1px solid #CBD9C9; }
  .ph1 { background: linear-gradient(135deg, #F4F7F1, #B9D7B9); }
  .ph2 { background: linear-gradient(135deg, #E2EBDF, #86B991); }
  .ph3 { background: linear-gradient(135deg, #F4F7F1, #DCE8DA); }
  .ph4 { background: linear-gradient(135deg, #EAF1E8, #729F78); }
  figcaption { font-size: .72rem; color: #526657; margin-top: .3rem; }
  @media (max-width: 420px) { .grid { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <div class="wrap">
    ${{
      product: `
    <div class="bar">Aura Audio · preview host page</div>
    <h1>Aura Pro Noise-Canceling Headphones</h1>
    <p class="price">$249.99</p>
    <p>Over-ear wireless headphones with adaptive noise cancellation, a 40-hour battery and IPX4 water resistance. Bluetooth 5.3 with multipoint pairing, USB-C charging and a 2-year limited warranty.</p>
    <p>The widget in this preview reads this page, exactly like a real embed. Ask it about battery life, water resistance, warranty or what is in the box.</p>
    <div class="tags"><span>IPX4</span><span>40h battery</span><span>Bluetooth 5.3</span><span>2-year warranty</span></div>`,
      article: `
    <div class="bar">Signal &amp; Thread · preview host page</div>
    <p class="meta">ARCHITECTURE · 11 MIN READ</p>
    <h1>Server-driven UI: when the server owns the interface</h1>
    <p class="byline">By Ren Okafor · 18 August 2026</p>
    <p>For most of the last decade the default architecture for a web interface has been client-side rendering. Server-driven UI proposes the opposite: the browser displays HTML and forwards intent.</p>
    <h2>The problem it solves</h2>
    <p>The centre of gravity in a client-rendered application sits in the browser. A server-driven approach sends the finished HTML and lets the browser do what it does well.</p>
    <p>The widget reads this article exactly like a real embed. Ask it to summarise the section or explain the trade-offs.</p>`,
      gallery: `
    <div class="bar">Aura Audio · preview host page</div>
    <h1>Product gallery</h1>
    <p>A grid of product shots. The widget can see the page text and captions.</p>
    <div class="grid">
      <figure><div class="ph ph1"></div><figcaption>Aura Pro, front view</figcaption></figure>
      <figure><div class="ph ph2"></div><figcaption>Aura Pro at a desk</figcaption></figure>
      <figure><div class="ph ph3"></div><figcaption>Aura Pro, cream finish</figcaption></figure>
      <figure><div class="ph ph4"></div><figcaption>Travel case and cables</figcaption></figure>
    </div>`,
    }[sample]}
  </div>
  <script>
  (function () {
    // Same-origin iframe: report load success/failure to the Studio window.
    function report(state, detail) {
      try { window.parent.postMessage({ type: 'pw-preview', state: state, detail: detail || '' }, window.location.origin); }
      catch (e) { /* ignore */ }
    }
    window.addEventListener('error', function (e) {
      if (e && e.target && e.target.tagName === 'SCRIPT') report('error', 'widget script failed to load');
    }, true);
    window.addEventListener('load', function () {
      setTimeout(function () {
        report(window.PageAwareWidget ? 'ready' : 'error',
          window.PageAwareWidget ? 'widget ready' : 'widget missing');
      }, 0);
    });
  })();
  </script>
  <script ${attrs.join('\n    ')}></script>
</body>
</html>`;
}

function renderStudioHtml(url, extras) {
  const section = url && url.searchParams ? (url.searchParams.get('section') || 'content') : 'content';
  const activeKey = {
    content: 'text', appearance: 'appearance', position: 'position', pages: 'pages',
    templates: 'templates', library: 'library', installation: 'installation', settings: 'settings',
  }[section] || 'text';
  return ui.shell({
    title: 'Widget studio · Dashboard',
    active: '/dashboard/studio',
    body: dashNav.layout(activeKey, studioBody(extras)),
    css: dashNav.CSS + STUDIO_CSS,
    mainClass: 'dash-main',
    script: STUDIO_SCRIPT + ((extras && extras.settingsScript) || ''),
    nav: dashNav.SHELL_NAV,
    brandHref: dashNav.SHELL_BRAND.brandHref,
    brandLabel: dashNav.SHELL_BRAND.brandLabel,
  });
}

module.exports = { renderStudioHtml, renderPreview, STUDIO_CSS, STUDIO_SCRIPT };

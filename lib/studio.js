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

const STUDIO_CSS = `
.studio-bar { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; margin-bottom:1rem;
  background:var(--ui-surface); border:1px solid var(--ui-border); border-radius:12px; padding:.75rem 1rem; }
.studio-bar .ui-field { margin:0; min-width:180px; }
.studio-bar .spacer { flex:1 1 auto; }
.studio-status { font-family:var(--ui-mono); font-size:.64rem; letter-spacing:.08em; text-transform:uppercase; color:var(--ui-muted); }
.studio-status[data-state="saved"] { color:var(--ui-good); }
.studio-status[data-state="dirty"] { color:var(--ui-warn); }
.studio-status[data-state="error"] { color:var(--ui-bad); }
.studio-grid { display:grid; grid-template-columns:190px minmax(0,1fr) minmax(0,420px);
  gap:1.25rem; align-items:start; }
.studio-tabs { display:flex; flex-direction:column; gap:.15rem; position:sticky; top:5rem; }
.studio-tab { display:flex; align-items:center; gap:.5rem; text-align:left; border:0; background:none;
  color:var(--ui-text-2); font:inherit; font-size:.86rem; padding:.55rem .7rem; border-radius:8px;
  cursor:pointer; border-left:2px solid transparent; transition:background-color .2s ease, color .2s ease; }
.studio-tab:hover { background:var(--ui-surface-2); color:var(--ui-text); }
.studio-tab[aria-selected="true"] { background:var(--ui-accent-soft); color:var(--ui-accent);
  border-left-color:var(--ui-accent); font-weight:650; }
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
#studio-frame { width:100%; height:520px; border:1px solid var(--ui-border); border-radius:10px;
  background:var(--ui-bg); display:block; transition:width .25s ease, height .25s ease; }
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
.preview-device[aria-pressed="true"] { background:var(--ui-accent-soft); color:var(--ui-accent); font-weight:650; }
.preview-device + .preview-device { border-left:1px solid var(--ui-border); }
.studio-frame-wrap { display:flex; justify-content:center; overflow:hidden; border-radius:10px; }
.studio-frame-wrap[data-device="mobile"] #studio-frame { width:390px; max-width:100%; height:600px;
  border-radius:22px; border-width:6px; border-color:var(--ui-border-strong); }
@media (prefers-reduced-motion: reduce) { #studio-frame { transition:none; } }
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
@media (max-width: 1200px) {
  .studio-grid { grid-template-columns:170px minmax(0,1fr); }
  .studio-preview { grid-column:1 / -1; position:static; }
}
@media (max-width: 760px) {
  .studio-grid { grid-template-columns:1fr; }
  .studio-tabs { flex-direction:row; overflow-x:auto; position:static; padding-bottom:.35rem; }
  .studio-tab { white-space:nowrap; border-left:0; border-bottom:2px solid transparent; min-height:44px; }
  .studio-tab[aria-selected="true"] { border-left:0; border-bottom-color:var(--ui-accent); }
  .studio-color { grid-template-columns:44px 1fr; }
  .studio-color .ui-input { grid-column:1 / -1; }
  #studio-frame { height:440px; }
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

function colorRow(key) {
  const label = key[0].toUpperCase() + key.slice(1);
  return `<div class="studio-color">
    <input type="color" id="color-${key}" data-color="${key}" value="#78dc91" aria-label="${label} colour picker">
    <label for="hex-${key}">${label}</label>
    <input class="ui-input" id="hex-${key}" data-hex="${key}" maxlength="7" placeholder="default" aria-label="${label} hex value">
  </div>`;
}

const TABS = [
  ['text', 'Text & labels'], ['appearance', 'Appearance'], ['position', 'Position'],
  ['theme', 'Theme'], ['colours', 'Colours'], ['templates', 'Templates'],
  ['layouts', 'Layouts'], ['library', 'Library'], ['analytics', 'Analytics'], ['settings', 'Settings'],
];

function pane(name, title, intro, content) {
  return `<section class="studio-pane" role="tabpanel" id="pane-${name}" data-pane="${name}" aria-labelledby="tab-${name}"${name === 'text' ? '' : ' hidden'}>
    <div class="studio-pane-head"><h2>${title}</h2><p>${intro}</p></div>
    ${content}
  </section>`;
}

function studioBody() {
  const tabs = TABS.map(([name, label], i) =>
    `<button class="studio-tab" type="button" role="tab" id="tab-${name}" data-target="${name}" aria-selected="${i === 0}" aria-controls="pane-${name}" tabindex="${i === 0 ? 0 : -1}"><span class="idx">${String(i + 1).padStart(2, '0')}</span>${label}</button>`
  ).join('\n      ');

  const text = `<div class="studio-form-grid">
    ${field('brand', 'Brand name', 'brand')}
    ${field('tagline', 'Tagline', 'tagline')}
    ${field('greeting', 'Greeting', 'greeting')}
    ${textarea('welcome', 'Welcome message', 'welcome')}
    ${field('placeholder', 'Input placeholder', 'placeholder')}
    ${field('sendLabel', 'Send button label', 'sendLabel')}
  </div>`;

  const appearance = `<div class="studio-form-grid">
    <label class="ui-field" for="appearance-theme"><span>Theme</span>
      <select class="ui-input" id="appearance-theme" data-draft="theme">
        <option value="system">Follow system</option><option value="light">Light</option>
        <option value="dark">Dark</option><option value="contrast">High contrast</option>
      </select></label>
    <label class="ui-field" for="appearance-position"><span>Position</span>
      <select class="ui-input" id="appearance-position" data-draft="position">
        <option value="bottom-right">Bottom right</option><option value="bottom-left">Bottom left</option>
        <option value="top-right">Top right</option><option value="top-left">Top left</option>
      </select></label>
  </div>
  <p class="ui-label" style="margin-top:.5rem">Colours</p>
  <div class="studio-colors">${['background', 'accent', 'text', 'button', 'bubble'].map(colorRow).join('')}</div>`;

  const position = `<div class="studio-corner">
    <label class="br"><input type="radio" name="studio-pos" data-draft="position" value="bottom-right"><span class="dot" aria-hidden="true">→</span>Bottom right</label>
    <label class="bl"><input type="radio" name="studio-pos" data-draft="position" value="bottom-left"><span class="dot" aria-hidden="true">→</span>Bottom left</label>
    <label class="tr"><input type="radio" name="studio-pos" data-draft="position" value="top-right"><span class="dot" aria-hidden="true">→</span>Top right</label>
    <label class="tl"><input type="radio" name="studio-pos" data-draft="position" value="top-left"><span class="dot" aria-hidden="true">→</span>Top left</label>
  </div>`;

  const theme = `<div class="studio-theme">
    ${[['system', 'Follow system'], ['light', 'Light'], ['dark', 'Dark'], ['contrast', 'High contrast']].map(([value, name]) =>
      `<label><input type="radio" name="studio-theme" data-draft="theme" value="${value}"><span class="sw ${value}" aria-hidden="true"></span>${name}</label>`).join('')}
  </div>`;

  const colours = `<div class="studio-colors">${['background', 'accent', 'text', 'button', 'bubble'].map(colorRow).join('')}</div>
    <div class="ui-row" style="margin-top:.9rem"><button class="ui-btn ui-btn--sm" type="button" id="studio-colors-reset">Reset to theme defaults</button></div>
    <p class="ui-help" style="margin-top:.7rem">Leave a colour blank to keep the theme default. Values must be <code>#rrggbb</code>.</p>`;

  const assetsPane = (name) => `<div class="studio-assets" id="pane-${name}-body"><p class="ui-loading">Loading…</p></div>`;

  return `
<div class="studio-bar">
  <label class="ui-field" for="studio-widget"><span>Widget</span>
    <select class="ui-input" id="studio-widget"><option value="">Loading…</option></select></label>
  <span class="studio-status" id="studio-status" data-state="idle">Ready</span>
  <span class="spacer"></span>
  <button class="ui-btn ui-btn--primary" type="button" id="studio-save">Save changes</button>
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
<div class="studio-grid">
  <div class="studio-tabs" role="tablist" aria-label="Studio sections" aria-orientation="vertical">
      ${tabs}
  </div>
  <div class="studio-editor" id="studio-editor">
    ${pane('text', 'Text & labels', 'Words the widget shows to visitors.', text)}
    ${pane('appearance', 'Appearance', 'Theme, position and colours in one place.', appearance)}
    ${pane('position', 'Position', 'Where the launcher sits on the page.', position)}
    ${pane('theme', 'Theme', 'How the widget looks by default.', theme)}
    ${pane('colours', 'Colours', 'Fine-tune the palette, or leave defaults.', colours)}
    ${pane('templates', 'Colour templates', 'Claim a preset once; apply it to this widget.', assetsPane('templates'))}
    ${pane('layouts', 'Layouts', 'Claim a layout once; apply it to this widget.', assetsPane('layouts'))}
    ${pane('library', 'Library', 'Everything you claimed.', assetsPane('library'))}
    ${pane('analytics', 'Analytics', 'Activity for the selected widget.', '<div id="pane-analytics-body"><p class="ui-loading">Open this tab to load analytics.</p></div>')}
    ${pane('settings', 'Settings', 'Subscription and widget management.', '<div id="pane-settings-body"><p class="ui-loading">Loading…</p></div>')}
  </div>
  <aside class="studio-preview" aria-label="Live preview">
    <div class="studio-preview-head">
      <span>Live preview</span>
      <span class="preview-chrome">
        <span class="preview-mode" id="preview-mode" data-mode="saved">Saved config</span>
        <span class="preview-state" id="preview-state" data-state="idle">Waiting</span>
      </span>
    </div>
    <div class="preview-devices" role="group" aria-label="Preview size">
      <button type="button" class="preview-device" id="preview-desktop" data-device="desktop" aria-pressed="true">Desktop</button>
      <button type="button" class="preview-device" id="preview-mobile" data-device="mobile" aria-pressed="false">Mobile</button>
    </div>
    <div class="studio-frame-wrap" id="preview-viewport" data-device="desktop">
      <iframe id="studio-frame" title="Widget live preview" src="about:blank"></iframe>
    </div>
    <p class="ui-help" style="margin-top:.6rem">This is the real widget. It reloads when your draft changes.</p>
    <section class="studio-snippet" style="margin-top:1rem" aria-labelledby="snippet-title">
      <div class="studio-preview-head"><span id="snippet-title">Embed snippet</span><span id="snippet-state">saved config</span></div>
      <pre class="ui-code" id="studio-snippet" style="margin:0">Select or create a widget to see its embed snippet.</pre>
      <p class="ui-help" style="margin-top:.5rem">The embed key is secret and shown once. Rotate it from the dashboard if needed.</p>
    </section>
  </aside>
</div>`;
}

const STUDIO_SCRIPT = `
(function () {
  'use strict';
  var state = { csrf: null, widgets: [], widgetId: null, saved: null, draft: null, claims: {},
    catalog: { templates: [], layouts: [] }, assetsLoaded: false, entitled: false,
    drafts: {}, embedKeys: {}, dirty: false };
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
      else if (input.tagName === 'SELECT') input.value = v || input.options[0].value;
      else input.value = v == null ? '' : v;
    });
    ['background', 'accent', 'text', 'button', 'bubble'].forEach(function (k) {
      var c = el('color-' + k), h = el('hex-' + k), v = ((state.draft || {}).colors || {})[k] || '';
      if (c) c.value = v || '#78dc91';
      if (h) h.value = v;
    });
  }
  function markDirty() {
    state.dirty = true;
    // Keep an unsaved draft per widget so switching or creating never discards it.
    if (state.widgetId && state.draft) state.drafts[state.widgetId] = clone(state.draft);
    setStatus('Unsaved changes', 'dirty');
    var st = el('snippet-state'); if (st) st.textContent = 'preview = unsaved draft';
    var pm = el('preview-mode'); if (pm) { pm.setAttribute('data-mode', 'draft'); pm.textContent = 'Unsaved draft'; }
  }
  function markClean() {
    state.dirty = false;
    setStatus('Saved', 'saved');
    var st = el('snippet-state'); if (st) st.textContent = 'saved config';
    var pm = el('preview-mode'); if (pm) { pm.setAttribute('data-mode', 'saved'); pm.textContent = 'Saved config'; }
  }

  function previewUrl() {
    var d = state.draft || {};
    var c = d.colors || {};
    var q = new URLSearchParams();
    q.set('brand', d.brand || ''); q.set('tagline', d.tagline || '');
    q.set('greeting', d.greeting || ''); q.set('welcome', d.welcome || '');
    q.set('placeholder', d.placeholder || ''); q.set('send', d.sendLabel || '');
    q.set('position', d.position || 'bottom-right'); q.set('theme', d.theme || 'system');
    if (c.background) q.set('bg', c.background);
    if (c.accent) q.set('accent', c.accent);
    if (c.text) q.set('text', c.text);
    if (c.button) q.set('button', c.button);
    if (c.bubble) q.set('bubble', c.bubble);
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
  ['desktop', 'mobile'].forEach(function (device) {
    var btn = el('preview-' + device);
    if (!btn) return;
    btn.addEventListener('click', function () {
      el('preview-viewport').setAttribute('data-device', device);
      el('preview-desktop').setAttribute('aria-pressed', String(device === 'desktop'));
      el('preview-mobile').setAttribute('aria-pressed', String(device === 'mobile'));
    });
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
  function snippetFor(widget) {
    if (!widget) return 'Select or create a widget to see its embed snippet.';
    var key = state.embedKeys[widget.id] || 'ROTATE_TO_GET_KEY';
    return '<script src="' + window.location.origin + '/widget.js" data-widget-id="' + widget.id +
      '" data-embed-key="' + key + '">' + '</scr' + 'ipt>';
  }
  function setSnippet(text) { var s = el('studio-snippet'); if (s) s.textContent = text; }

  function onEditorInput(e) {
    if (!state.draft) return;
    var t = e.target;
    if (t.matches('[data-draft]')) {
      if (t.type === 'radio' && !t.checked) return;
      setPath(state.draft, t.getAttribute('data-draft'), t.value);
    } else if (t.matches('[data-color]')) {
      var k = t.getAttribute('data-color');
      state.draft.colors[k] = t.value;
      var h = el('hex-' + k); if (h) h.value = t.value;
    } else if (t.matches('[data-hex]')) {
      var key = t.getAttribute('data-hex');
      var v = t.value.trim();
      if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) { setStatus('Use #rrggbb', 'error'); return; }
      state.draft.colors[key] = v ? v.toLowerCase() : '';
      var c = el('color-' + key); if (c) c.value = v || '#78dc91';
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
    syncInputs(); markDirty(); schedulePreview();
  });

  // ---- section tabs -----------------------------------------------------
  function activate(name) {
    document.querySelectorAll('.studio-tab').forEach(function (tab) {
      var on = tab.getAttribute('data-target') === name;
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('.studio-pane').forEach(function (p) {
      if (p.getAttribute('data-pane') === name) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
    });
    if (name === 'templates' || name === 'layouts' || name === 'library') ensureAssets();
    if (name === 'analytics') loadAnalytics();
  }
  document.querySelectorAll('.studio-tab').forEach(function (tab) {
    tab.addEventListener('click', function () { activate(tab.getAttribute('data-target')); });
    tab.addEventListener('keydown', function (e) {
      var keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
      if (keys.indexOf(e.key) === -1) return;
      e.preventDefault();
      var all = Array.prototype.slice.call(document.querySelectorAll('.studio-tab'));
      var i = all.indexOf(tab), next;
      if (e.key === 'Home') next = 0; else if (e.key === 'End') next = all.length - 1;
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % all.length;
      else next = (i - 1 + all.length) % all.length;
      all[next].focus(); activate(all[next].getAttribute('data-target'));
    });
  });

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
        setSnippet(snippetFor(null));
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
      setSnippet(snippetFor(currentWidget()));
    });
  }
  el('studio-widget').addEventListener('change', function (e) {
    state.widgetId = e.target.value; loadSettings();
  });
  el('studio-save').addEventListener('click', function () {
    if (!state.widgetId || !state.draft) return;
    setStatus('Saving…', 'idle');
    api('/dashboard/api/widgets/' + encodeURIComponent(state.widgetId) + '/settings', { method: 'POST', body: state.draft }).then(function (r) {
      if (r.status === 402) { blocked(true); setStatus('Subscription required', 'error'); return; }
      if (!r.ok) { setStatus('Save failed: ' + ((r.data && r.data.error) || r.status), 'error'); return; }
      state.saved = clone(r.data.settings); state.draft = clone(r.data.settings);
      state.drafts[state.widgetId] = clone(r.data.settings);
      markClean(); syncInputs(); applyPreview(); setSnippet(snippetFor(currentWidget()));
    });
  });
  el('studio-reset').addEventListener('click', function () {
    if (!state.saved) return;
    state.draft = clone(state.saved); delete state.drafts[state.widgetId];
    markClean(); syncInputs(); applyPreview(); setSnippet(snippetFor(currentWidget()));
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
    return '<div class="studio-asset" data-id="' + esc(t.id) + '">' +
      '<div><h3>' + esc(t.name) + '</h3><p>' + esc(t.category) + ' · ' + esc(t.theme) + ' theme · ' + esc(t.summary) + '</p></div>' +
      '<div class="ui-row">' +
      (claimed
        ? '<span class="ui-badge ui-badge--good">In library</span><button class="ui-btn ui-btn--sm" type="button" data-apply="' + esc(t.id) + '">Apply</button>'
        : '<button class="ui-btn ui-btn--sm ui-btn--primary" type="button" data-claim="' + esc(t.id) + '">Claim</button>') +
      '</div></div>';
  }
  function renderAssets() {
    ['templates', 'layouts'].forEach(function (name) {
      var box = el('pane-' + name + '-body'); if (!box) return;
      var list = name === 'templates' ? state.catalog.templates : state.catalog.layouts;
      box.innerHTML = list.length ? list.map(assetRow).join('') : '<div class="studio-empty">Nothing here yet.</div>';
    });
    var lib = el('pane-library-body');
    if (lib) {
      var ids = Object.keys(state.claims);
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
        setStatus('Applied to widget', 'saved'); renderAssets();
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

  // ---- boot ------------------------------------------------------------
  syncInputs();
  api('/dashboard/api/me').then(function (r) {
    if (r.status === 401) { window.location.href = '/login'; return null; }
    if (!r.ok) { setStatus('Could not load account', 'error'); return null; }
    state.csrf = r.data.csrf;
    if (r.data.role === 'customer') blocked(!r.data.entitled);
    loadSettingsPane(r.data);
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
  const position = ['bottom-right', 'bottom-left', 'top-right', 'top-left'].indexOf(q.get('position')) !== -1 ? q.get('position') : 'bottom-right';
  const theme = ['light', 'dark', 'contrast'].indexOf(q.get('theme')) !== -1 ? q.get('theme') : '';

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
</style>
</head>
<body>
  <div class="wrap">
    <div class="bar">Aura Audio · preview host page</div>
    <h1>Aura Pro Noise-Canceling Headphones</h1>
    <p class="price">$249.99</p>
    <p>Over-ear wireless headphones with adaptive noise cancellation, a 40-hour battery and IPX4 water resistance. Bluetooth 5.3 with multipoint pairing, USB-C charging and a 2-year limited warranty.</p>
    <p>The widget in this preview reads this page, exactly like a real embed. Ask it about battery life, water resistance, warranty or what is in the box.</p>
    <div class="tags"><span>IPX4</span><span>40h battery</span><span>Bluetooth 5.3</span><span>2-year warranty</span></div>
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

function renderStudioHtml() {
  return ui.shell({
    title: 'Widget studio · Dashboard',
    active: '/dashboard/studio',
    body: dashNav.layout('studio', studioBody()),
    css: dashNav.CSS + STUDIO_CSS,
    mainClass: 'dash-main',
    script: STUDIO_SCRIPT,
    nav: [
      { href: '/dashboard', label: 'Dashboard' },
      { href: '/marketing', label: 'Product' },
      { href: '/pricing', label: 'Pricing' },
    ],
  });
}

module.exports = { renderStudioHtml, renderPreview, STUDIO_CSS, STUDIO_SCRIPT };

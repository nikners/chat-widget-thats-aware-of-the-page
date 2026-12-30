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
.studio-embed-actions { display:flex; flex-wrap:wrap; align-items:center; gap:.35rem; }
.studio-copy-status { font-size:12px; color:var(--ui-muted); min-height:1.2em; flex:1 1 100%; order:10; }
.studio-embed-actions .preview-mode { margin:0; }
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
.studio-tab[aria-selected="true"] { background:var(--ui-accent-soft); color:var(--ui-accent-text);
  border-bottom-color:var(--ui-accent); font-weight:650; }
.studio-mobile-switch { display:none; gap:.4rem; margin-bottom:.75rem; }
.studio-tab .idx { font-family:var(--ui-mono); font-size:.6rem; color:inherit; }
.studio-editor { background:var(--ui-surface); border:1px solid var(--ui-border); border-radius:12px;
  padding:clamp(1rem,3vw,1.6rem); min-width:0; }
.studio-pane[hidden] { display:none; }
.studio-pane.scene-fade { animation: pw-scene-fade .18s ease-out both; }
@keyframes pw-scene-fade { from { opacity:0; } to { opacity:1; } }
@media (prefers-reduced-motion: reduce) { .studio-pane.scene-fade { animation:none; } }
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
.preview-device[aria-pressed="true"] { background:var(--ui-accent-soft); color:var(--ui-accent-text); font-weight:650; }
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
/* Visual-first asset cards (colour templates + layouts) */
.studio-asset { grid-template-columns:104px minmax(0,1fr) auto; }
.asset-mini { width:104px; height:92px; border:1px solid var(--ui-border-strong); border-radius:8px; overflow:hidden; flex:0 0 auto; background:var(--ui-bg); }
.asset-mini .mini-head { height:16px; }
.asset-mini .mini-body { padding:6px 7px; display:grid; gap:4px; }
.asset-mini .mini-line { height:7px; border-radius:3px; }
.asset-mini .mini-line.b1 { width:72%; } .asset-mini .mini-line.b2 { width:54%; }
.asset-mini .mini-row { display:flex; gap:4px; align-items:flex-end; }
.asset-mini .mini-dot { width:14px; height:14px; border-radius:50%; margin-left:auto; }
.asset-swatches { display:flex; flex-wrap:wrap; gap:.35rem; margin-top:.45rem; }
.asset-swatches span { display:inline-flex; align-items:center; gap:.3rem; font-family:var(--ui-mono); font-size:.62rem; color:var(--ui-muted); }
.asset-swatches i { width:16px; height:16px; border-radius:4px; border:1px solid var(--ui-border-strong); display:inline-block; }
.lib-group h3 { margin:1rem 0 .5rem; font-size:.85rem; letter-spacing:.04em; text-transform:uppercase; color:var(--ui-muted); }
.lib-group h3:first-child { margin-top:0; }
.layout-mini { display:grid; height:100%; }
.layout-mini .lm-panel { border:1px solid var(--ui-border); }
.layout-mini[data-layout="pinned"] { grid-template-columns:1fr 34px; } .layout-mini[data-layout="pinned"] .lm-panel { background:var(--ui-accent-soft); }
.layout-mini[data-layout="chat"] { grid-template-rows:1fr 16px; } .layout-mini[data-layout="chat"] .lm-panel { background:var(--ui-accent-soft); }
.layout-mini[data-layout="poster"] { grid-template-columns:1fr 26px; padding:5px; gap:4px; } .layout-mini[data-layout="poster"] .lm-panel { background:var(--ui-accent-soft); }
.layout-mini[data-layout="mono"] { grid-template-columns:1fr 30px; font-family:var(--ui-mono); } .layout-mini[data-layout="mono"] .lm-panel { background:var(--ui-surface-2); border-width:2px; }
.layout-mini[data-layout="ledger"] { grid-template-columns:1fr 30px; } .layout-mini[data-layout="ledger"] .lm-panel { background:var(--ui-accent-soft); border-left:4px solid var(--ui-accent); }
.layout-mini[data-layout="default"] { grid-template-columns:1fr 28px; } .layout-mini[data-layout="default"] .lm-panel { background:var(--ui-surface-2); }
@media (max-width:560px) { .studio-asset { grid-template-columns:minmax(0,1fr) auto; } .asset-mini { display:none; } }
.contrast-warn { border:1px solid var(--ui-warn); background:var(--ui-warn-soft); color:var(--ui-warn); border-radius:8px; padding:.55rem .7rem; font-size:.8rem; margin-top:.6rem; }
@media (prefers-reduced-motion: reduce) { .studio-asset, .asset-mini { transition:none !important; animation:none !important; } }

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
.preview-toolbar { display:flex; flex-wrap:wrap; gap:.5rem; justify-content:flex-start; align-items:center; margin-bottom:.6rem; }
.preview-actions { display:inline-flex; flex-wrap:wrap; gap:.3rem; border:1px solid var(--ui-border); border-radius:8px; overflow:hidden; }
.preview-device { font-size:12px; min-height:36px; padding:.35rem .65rem; }
.studio-preview[data-fullscreen="true"] { position:fixed; inset:1rem; z-index:60; overflow:auto;
  box-shadow:0 20px 60px rgba(25,61,41,.25); }
.studio-preview[data-fullscreen="true"] #studio-frame { height:calc(100vh - 260px); }
.studio-install summary { cursor:pointer; font-weight:650; display:flex; gap:.5rem; align-items:center; }
.studio-install .ui-code { margin-top:.7rem; }
@media (max-width: 760px) { .preview-actions .preview-device { flex:1 1 auto; } }

/* Button polish: CSS-only icon motion. */
.ui-btn, .btn, .preview-device, .ask-chip, .appearance-tab, .segmented-btn, .shape-preset, .studio-tab {
  transition: background-color .2s ease, border-color .2s ease, color .2s ease, transform .2s ease; }
.ui-btn:active, .btn:active, .preview-device:active, .appearance-tab:active, .segmented-btn:active { transform: translateY(1px); }
.btn-ic { width:14px; height:14px; display:inline-block; vertical-align:-2px; margin-right:.4rem;
  fill:none; stroke:currentColor; stroke-width:1.9; stroke-linecap:round; stroke-linejoin:round;
  transition: transform .22s ease, opacity .22s ease; }
.ui-btn:hover .btn-ic, .appearance-tab:hover .btn-ic { animation: ic-pop .5s ease; }
.appearance-tab[aria-selected="true"] .btn-ic { animation: ic-spin-in .45s ease; }
.segmented-btn:hover .btn-ic, .segmented-btn[aria-pressed="true"] .btn-ic { transform: scale(1.12); }
.studio-tab:hover .btn-ic { transform: translateX(2px); }
@keyframes ic-pop { 0% { transform: translateY(0); } 40% { transform: translateY(-1px) scale(1.08); } 100% { transform: translateY(0); } }
@keyframes ic-spin-in { 0% { transform: rotate(-12deg) scale(.9); opacity:.7; } 100% { transform: rotate(0) scale(1); opacity:1; } }
[data-apply]::after { content: "→"; display: inline-block; margin-left: .4rem; transition: transform .2s ease; }
[data-apply]:hover::after { transform: translateX(3px); }
@media (prefers-reduced-motion: reduce) {
  .ui-btn, .btn, .preview-device, .ask-chip, .appearance-tab, .segmented-btn, .shape-preset, .studio-tab { transition: none; }
  .ui-btn:hover .btn-ic, .appearance-tab:hover .btn-ic, .appearance-tab[aria-selected="true"] .btn-ic,
  .segmented-btn:hover .btn-ic, .segmented-btn[aria-pressed="true"] .btn-ic, .studio-tab:hover .btn-ic { animation: none; transform: none; }
  [data-apply]::after { transition: none; }
}
/* --- layout pass overrides --- */
.studio-workspace { grid-template-columns:minmax(360px,420px) minmax(0,1fr); }
.studio-preview { top:16px; height:calc(100vh - 32px); overflow-y:auto; }
.studio-status, .studio-preview-head, .preview-mode, .preview-state, .studio-metric span, .asset-swatches span { font-size:12px; }
.preview-device { min-height:44px; }
.shape-preset { min-height:44px; }
.studio-changed { font-size:13px; color:var(--sem-warn); min-width:0; }
.studio-menu-wrap { position:relative; display:inline-flex; flex:0 0 auto; }
.studio-menu { position:absolute; right:0; top:calc(100% + 6px); z-index:40; display:flex; flex-direction:column; gap:.25rem;
  background:var(--ui-elevated); border:1px solid var(--ui-border-strong); border-radius:10px; padding:.4rem; min-width:200px; box-shadow:0 12px 32px rgba(25,61,41,.16); }
.studio-menu[hidden] { display:none; }
.asset-preview-bar { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; justify-content:space-between;
  border:1px solid var(--sem-info); border-radius:10px; padding:.6rem .8rem; margin-bottom:.8rem; background:var(--ui-surface); font-size:13px; }
.asset-preview-bar.hidden { display:none; }
.asset-toolbar { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; margin-bottom:.8rem; }
.asset-toolbar .ui-input { flex:1 1 180px; min-width:0; }
.asset-mine { display:inline-flex; align-items:center; gap:.45rem; min-height:44px; font-size:13px; flex:0 0 auto; }
.studio-assets { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.8rem; }
.studio-asset { display:flex; flex-direction:column; gap:.5rem; padding:.7rem; cursor:pointer; min-width:0; }
.studio-asset .asset-mini { width:100%; height:100px; display:block; }
.studio-asset h3 { font-size:.95rem; }
.studio-asset p { font-size:13px; }
.studio-asset .ui-row { justify-content:flex-start; margin-top:auto; }
.studio-asset.is-applied { border:2px solid var(--sem-ok); }
.studio-asset .applied-label { color:var(--sem-ok); font-weight:700; display:inline-flex; align-items:center; min-height:44px; }
.layout-mini { background:var(--ui-surface); border:1px solid var(--ui-border); }
.layout-mini .lm-page { background:#F4F7F1; }
.layout-mini .lm-page span { background:#86B991; border-color:#456F50; }
.layout-mini .lm-panel { background:#86B991; border:1px solid #456F50; }
.layout-mini[data-layout="ledger"] { background:#DCE8DA; }
.asset-swatches { flex-wrap:nowrap; } .asset-swatches i { width:18px; height:18px; flex:0 0 auto; }
.mini-bubble { border-radius:8px; padding:5px 7px; font-size:11px; line-height:1.3; width:fit-content; max-width:85%; }
.mini-user { margin-left:auto; }
.mini-send { width:24px; height:24px; border-radius:6px; display:grid; place-items:center; font-size:12px; flex:0 0 auto; }
.lm-page { display:grid; gap:5px; padding:6px; align-content:start; }
.lm-page span { display:block; height:8px; border:1px solid var(--ui-border-strong); background:var(--ui-surface-2); border-radius:2px; }
.layout-mini[data-layout="ledger"] { background:rgba(0,0,0,.35); }
.pos-picker { aspect-ratio:16/10; height:auto; min-height:180px; }
.pos-picker .dot { width:26px; height:26px; border-radius:50%; background:var(--ui-surface); border:2px solid var(--ui-border-strong); flex:0 0 auto; }
.pos-picker label:has(input:checked) .dot { background:var(--sem-ok); border-color:var(--sem-ok); }
.pos-picker label:has(input:checked) .pos-corner-label { color:var(--sem-ok); font-weight:700; }
.pos-page-label { position:absolute; top:.5rem; left:50%; transform:translateX(-50%); font-size:12px; color:var(--ui-muted); letter-spacing:.08em; text-transform:uppercase; white-space:nowrap; }
.pos-custom-chip { position:absolute; top:.4rem; right:.5rem; font-size:12px; }
.pos-custom-dot { position:absolute; width:26px; height:26px; border-radius:50%; background:var(--sem-ok); border:2px solid var(--ui-text); transform:translate(-50%,-50%); }
.pos-offsets { display:flex; gap:.6rem; align-items:flex-end; margin-bottom:.4rem; }
.pos-offsets .ui-field { flex:1 1 auto; margin-bottom:0; }
.pos-input-wrap { position:relative; display:block; }
.pos-input-wrap .ui-input { padding-right:2.2rem; }
.pos-suffix { position:absolute; right:.7rem; top:50%; transform:translateY(-50%); color:var(--ui-muted); font-size:13px; pointer-events:none; }
.pos-nudges { flex:0 0 auto; } .pos-nudges .ui-btn { min-width:44px; padding:0 .4rem; }
.pos-drag-hint { font-size:13px; }
.appearance-tabs { display:flex; gap:.3rem; margin-bottom:1rem; flex-wrap:wrap; }
.appearance-tab { min-height:44px; padding:0 1rem; border-radius:999px; border:1px solid var(--ui-border-strong); background:transparent; color:var(--ui-text-2); cursor:pointer; font:inherit; font-size:13px; font-weight:650; flex:0 0 auto; }
.appearance-tab[aria-selected="true"] { background:var(--ui-accent-soft); color:var(--ui-accent-text); border-color:var(--ui-accent); }
.segmented { display:inline-flex; border:1px solid var(--ui-border-strong); border-radius:999px; overflow:hidden; margin-bottom:.8rem; }
.segmented-btn { min-height:44px; padding:0 1.1rem; border:0; background:transparent; color:var(--ui-text-2); cursor:pointer; font:inherit; font-size:13px; font-weight:650; }
.segmented-btn[aria-pressed="true"] { background:var(--ui-accent); color:var(--ui-accent-ink); }
.contrast-warn.cp-all-pass { border-color:var(--sem-ok); background:var(--ui-good-soft); color:var(--sem-ok); font-weight:650; }
.contrast-pairs { display:grid; gap:.45rem; margin-top:1rem; }
.contrast-pair { display:flex; flex-wrap:wrap; gap:.35rem .5rem; align-items:center; border:1px solid var(--ui-border); border-radius:8px; padding:.5rem .6rem; font-size:13px; min-width:0; }
.contrast-pair .cp-line1 { display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; flex:1 1 100%; min-width:0; }
.contrast-pair .cp-name { flex:1 1 150px; min-width:0; }
.contrast-pair .cp-line2 { font-size:12px; color:var(--ui-muted); font-family:var(--ui-mono); flex:1 1 100%; }
.cp-ok { color:var(--sem-ok); font-weight:700; } .cp-bad { color:var(--sem-bad); font-weight:700; }
.default-note, .field-counter { color:var(--ui-muted); font-size:12px; }
.field-counter { float:right; font-family:var(--ui-mono); }
.ps-layout { grid-template-columns:1fr; }
.ps-main .ui-field { display:block; width:100%; min-width:0; max-width:none; }
.ps-main .ui-input, .ps-main select.ui-input { width:100%; min-width:0; max-width:none; }
.ps-main .ui-row { display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; }
.ps-main .ui-row > .ui-btn { flex:0 0 auto; white-space:nowrap; }
.ps-main .ui-help, .ps-main .ui-label { width:100%; }
.ps-changes .ps-row { grid-template-columns:minmax(0,1fr) auto; }
.ps-changes .ps-row .ps-def { grid-column:1 / -1; }
.ps-side .ui-empty-line { font-size:13px; color:var(--ui-text-2); }
@media (max-width:1000px) {
  .studio-workspace { display:flex; flex-direction:column; }
  .studio-preview { order:-1; position:static; height:auto; max-height:none; width:100%; }
  .studio-editor-col { width:100%; }
}
#studio-workspace[data-section="settings"] { display:block; }
#studio-workspace[data-section="settings"] .studio-editor-col { width:100%; }
#studio-workspace[data-section="settings"] .studio-editor { width:100%; }
@media (max-width:560px) { .studio-assets { grid-template-columns:1fr; } }
`;

function field(id, label, key, opts) {
  opts = opts || {};
  const max = opts.max ? ` maxlength="${opts.max}"` : '';
  const ph = opts.placeholder ? ` placeholder="${ui.escapeHtml(opts.placeholder)}"` : '';
  const counter = opts.max ? `<span class="field-counter" id="${id}-count">0 / ${opts.max}</span>` : '';
  const hint = opts.hint ? `<span class="ui-help" id="${id}-hint">${opts.hint}</span>` : '';
  return `<label class="ui-field${opts.full ? ' full' : ''}" for="${id}"><span>${label}${counter}</span>
    <input class="ui-input" id="${id}" data-draft="${key}"${max}${ph}>
    ${hint}</label>`;
}

function textarea(id, label, key, opts) {
  opts = opts || {};
  const max = opts.max ? ` maxlength="${opts.max}"` : '';
  const ph = opts.placeholder ? ` placeholder="${ui.escapeHtml(opts.placeholder)}"` : '';
  const counter = opts.max ? `<span class="field-counter" id="${id}-count">0 / ${opts.max}</span>` : '';
  const hint = opts.hint ? `<span class="ui-help" id="${id}-hint">${opts.hint}</span>` : '';
  return `<label class="ui-field${opts.full ? ' full' : ''}" for="${id}"><span>${label}${counter}</span>
    <textarea class="ui-input" id="${id}" rows="2" data-draft="${key}"${max}${ph}></textarea>
    ${hint}</label>`;
}

function colorRow(key, group) {
  const label = key[0].toUpperCase() + key.slice(1);
  const id = group + '-' + key;
  const draftPath = group + '.' + key;
  return `<div class="studio-color">
    <input type="color" id="color-${id}" data-color="${draftPath}" value="#78dc91" aria-label="${group} ${label} colour picker">
    <label for="hex-${id}">${label} <span class="default-note" id="def-${id}"></span></label>
    <input class="ui-input" id="hex-${id}" data-hex="${draftPath}" maxlength="7" placeholder="default" aria-label="${group} ${label} hex value">
  </div>`;
}

const TABS = [
  ['content', 'Content'], ['appearance', 'Appearance'], ['position', 'Position'],
  ['pages', 'Page styles'], ['templates', 'Templates'], ['library', 'Library'],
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
    <div class="studio-pane-head"><h2>${title}</h2>${intro ? '<p>' + intro + '</p>' : ''}</div>
    ${content}
  </section>`;
}

function studioBody(extras) {
  const text = `<div class="studio-form-grid">
    ${field('brand', 'Brand name', 'brand', { max: 40 })}
    ${field('tagline', 'Tagline', 'tagline', { max: 60 })}
    ${field('greeting', 'Greeting', 'greeting', { max: 300, placeholder: 'Hi! I can see this page, so ask me anything about it.', hint: 'Using default' })}
    ${textarea('welcome', 'Welcome message', 'welcome', { max: 300, full: true, placeholder: 'Hi! I can see this page, so ask me anything about it.', hint: 'Using default' })}
    ${field('placeholder', 'Input placeholder', 'placeholder', { max: 120 })}
    ${field('sendLabel', 'Send button label', 'sendLabel', { max: 40 })}
  </div>`;

  const position = `<div class="pos-picker studio-corner" role="radiogroup" aria-label="Launcher corner">
    <span class="pos-page-label" aria-hidden="true">Your page</span>
    <span class="ui-badge pos-custom-chip hidden" id="pos-custom-chip">Custom position</span>
    <span class="pos-custom-dot hidden" id="pos-custom-dot" aria-hidden="true"></span>
    <label class="br"><input type="radio" name="studio-pos" data-draft="position" value="bottom-right"><span class="dot" aria-hidden="true"></span><span class="pos-corner-label">Bottom right</span></label>
    <label class="bl"><input type="radio" name="studio-pos" data-draft="position" value="bottom-left"><span class="dot" aria-hidden="true"></span><span class="pos-corner-label">Bottom left</span></label>
    <label class="tr"><input type="radio" name="studio-pos" data-draft="position" value="top-right"><span class="dot" aria-hidden="true"></span><span class="pos-corner-label">Top right</span></label>
    <label class="tl"><input type="radio" name="studio-pos" data-draft="position" value="top-left"><span class="dot" aria-hidden="true"></span><span class="pos-corner-label">Top left</span></label>
  </div>
  <div style="margin-top:1.1rem">
    <p class="ui-label">Custom coordinates</p>
    <div class="pos-offsets">
      <label class="ui-field" for="offset-x"><span>X offset from left</span><span class="pos-input-wrap"><input class="ui-input" id="offset-x" type="number" min="0" step="8" data-draft="offsetX" inputmode="numeric"><span class="pos-suffix" aria-hidden="true">px</span></span></label>
      <div class="ui-row pos-nudges" aria-label="Nudge launcher horizontally">
        <button type="button" class="ui-btn ui-btn--sm" data-nudge="left" aria-label="Move launcher left">←</button>
        <button type="button" class="ui-btn ui-btn--sm" data-nudge="right" aria-label="Move launcher right">→</button>
      </div>
    </div>
    <div class="pos-offsets">
      <label class="ui-field" for="offset-y"><span>Y offset from top</span><span class="pos-input-wrap"><input class="ui-input" id="offset-y" type="number" min="0" step="8" data-draft="offsetY" inputmode="numeric"><span class="pos-suffix" aria-hidden="true">px</span></span></label>
      <div class="ui-row pos-nudges" aria-label="Nudge launcher vertically">
        <button type="button" class="ui-btn ui-btn--sm" data-nudge="up" aria-label="Move launcher up">↑</button>
        <button type="button" class="ui-btn ui-btn--sm" data-nudge="down" aria-label="Move launcher down">↓</button>
      </div>
    </div>
    <p class="ui-help pos-drag-hint" id="pos-custom-state">Drag the launcher itself in the live preview to place it anywhere. Releasing saves a custom position; Esc cancels. The widget clamps it inside the viewport and opens the panel away from the nearest edge.</p>
  </div>`;

  const theme = `<div class="studio-theme">
    ${[['system', 'Follow system'], ['light', 'Light'], ['dark', 'Dark'], ['contrast', 'High contrast']].map(([value, name]) =>
      `<label><input type="radio" name="studio-theme" data-draft="theme" value="${value}"><span class="sw ${value}" aria-hidden="true"></span>${name}</label>`).join('')}
  </div>`;

  const colours = `<div class="segmented" role="group" aria-label="Palette">
      <button type="button" class="segmented-btn" id="pal-btn-light" aria-pressed="true">Light</button>
      <button type="button" class="segmented-btn" id="pal-btn-dark" aria-pressed="false">Dark</button>
      <button type="button" class="segmented-btn" id="pal-btn-contrast" aria-pressed="false">Contrast</button>
    </div>
    <div id="pal-light">
      <div class="studio-colors">${['background', 'accent', 'text', 'button', 'bubble'].map((k) => colorRow(k, 'light')).join('')}</div>
      <div class="contrast-pairs" id="contrast-pairs-light"></div>
    </div>
    <div id="pal-dark" hidden>
      <div class="studio-colors">${['background', 'accent', 'text', 'button', 'bubble'].map((k) => colorRow(k, 'dark')).join('')}</div>
      <div class="contrast-pairs" id="contrast-pairs-dark"></div>
    </div>
    <div id="pal-contrast" hidden>
      <div class="studio-colors">${['background', 'accent', 'text', 'button', 'bubble'].map((k) => colorRow(k, 'contrast')).join('')}</div>
      <div class="contrast-pairs" id="contrast-pairs-contrast"></div>
    </div>
    <div class="contrast-warn hidden" id="contrast-warn" role="status"></div>
    <div class="ui-row" style="margin-top:.9rem"><button class="ui-btn ui-btn--sm" type="button" id="studio-colors-reset">Reset to theme defaults</button></div>
    <p class="ui-help" style="margin-top:.7rem">Each theme keeps its own palette. Leave a colour blank to use the widget default (shown muted). Values must be <code>#rrggbb</code>.</p>`;

  const appearance = `<div class="appearance-tabs" role="tablist" aria-label="Appearance sections">
    <button type="button" role="tab" id="ap-tab-theme" class="appearance-tab" aria-selected="true" aria-controls="ap-pane-theme"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>Theme</button>
    <button type="button" role="tab" id="ap-tab-colours" class="appearance-tab" aria-selected="false" aria-controls="ap-pane-colours" tabindex="-1"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="9" r="1"/><circle cx="15" cy="8" r="1"/><circle cx="16" cy="14" r="1"/><path d="M12 21a3 3 0 0 1 0-6h1a2 2 0 0 0 0-4"/></svg>Colours</button>
    <button type="button" role="tab" id="ap-tab-shape" class="appearance-tab" aria-selected="false" aria-controls="ap-pane-shape" tabindex="-1"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M10 4v16M3 10h18"/></svg>Shape &amp; layout</button>
  </div>
  <div role="tabpanel" id="ap-pane-theme" aria-labelledby="ap-tab-theme">
    ${theme}
  </div>
  <div role="tabpanel" id="ap-pane-colours" aria-labelledby="ap-tab-colours" hidden>
    ${colours}
  </div>
  <div role="tabpanel" id="ap-pane-shape" aria-labelledby="ap-tab-shape" hidden>
    <p class="ui-label">Layout</p>
    <label class="ui-field" for="layout-select"><span>Widget layout</span>
      <select class="ui-input" id="layout-select" data-draft="layout">
        <option value="">Default</option><option value="pinned">Pinned</option><option value="poster">Poster</option>
        <option value="chat">Chat</option><option value="mono">Mono</option><option value="ledger">Ledger</option>
      </select></label>
    <p class="ui-label" style="margin-top:1.2rem">Shape</p>
    <label style="display:flex;gap:.5rem;align-items:center;margin-bottom:.5rem;min-height:44px">
      <input type="checkbox" id="shape-custom" data-draft="shapeCustom"> Custom corner radius</label>
    <p class="ui-help hidden" id="radius-theme-note">Radius from theme: 0 px</p>
    <div id="shape-custom-controls" hidden>
      <div class="shape-presets" role="group" aria-label="Radius presets">
        ${[0, 4, 8, 12, 18, 24].map((r) => `<button type="button" class="shape-preset" data-radius="${r}" aria-label="${r} pixel radius">${r}</button>`).join('')}
      </div>
      <label class="ui-field" for="shape-radius" style="margin-top:.6rem"><span>Radius: <output id="radius-out">0</output> px</span>
        <input type="range" id="shape-radius" min="0" max="24" step="1" data-draft="radius"></label>
    </div>
    <p class="ui-label" style="margin-top:1.2rem">Theme lock</p>
    <label class="ui-field" for="theme-lock"><span>Pin the widget theme</span>
      <select class="ui-input" id="theme-lock" data-draft="themeLock">
        <option value="none">None (visitor can switch)</option><option value="light">Light only</option><option value="dark">Dark only</option>
      </select></label>
  </div>`;

  const assetsPane = (name) => `<div class="studio-assets" id="pane-${name}-body"><p class="ui-loading">Loading…</p></div>`;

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

      <label class="ui-field" for="ps-scope" style="margin-top:1rem"><span>Scope</span>
        <select class="ui-input" id="ps-scope">
          <option value="exact">Exact page</option>
          <option value="prefix">Path prefix</option>
          <option value="website">Whole website</option>
          <option value="any">Any page</option>
        </select></label>
      <div class="ui-row">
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
    <select class="ui-input" id="studio-widget"><option value="">Loadingâ€¦</option></select></label>
  <span class="studio-embed-actions" role="group" aria-label="Embed snippet actions">
    <button class="ui-btn ui-btn--sm" type="button" id="copy-snippet" aria-label="Copy HTML embed snippet"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="1"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/></svg>Copy HTML snippet</button>
    <button class="ui-btn ui-btn--sm" type="button" id="copy-js-snippet" aria-label="Copy JavaScript embed snippet"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="1"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/></svg>Copy JS snippet</button>
    <span class="preview-mode" id="snippet-state" data-mode="saved">saved config</span>
  </span>
  <span id="copy-status" class="studio-copy-status" role="status" aria-live="polite"></span>
  <pre class="ui-code" id="studio-snippet" hidden>Select or create a widget to see its embed snippet.</pre>
  <pre class="ui-code" id="studio-js-snippet" hidden>Create a widget first.</pre>
  <span class="studio-status" id="studio-status" data-state="idle">Ready</span>
  <span class="studio-changed" id="studio-changed" role="status"></span>
  <span class="spacer"></span>
  <button class="ui-btn" type="button" id="studio-undo" disabled>Discard</button>
  <button class="ui-btn ui-btn--primary" type="button" id="studio-save"><svg class="btn-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>Save changes</button>
  <span class="studio-menu-wrap">
    <button class="ui-btn" type="button" id="studio-menu-btn" aria-haspopup="menu" aria-expanded="false" aria-label="More actions">⋯</button>
    <span class="studio-menu" id="studio-menu" role="menu" hidden>
      <button class="ui-btn ui-btn--ghost" type="button" id="studio-reset" role="menuitem">Reset to defaults</button>
      <button class="ui-btn ui-btn--ghost" type="button" id="studio-undo-layout" role="menuitem" hidden>Undo last apply</button>
    </span>
  </span>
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
    <div class="asset-preview-bar hidden" id="asset-preview-bar" role="status">
      <span id="asset-preview-text">Previewing…</span>
      <span class="ui-row">
        <button type="button" class="ui-btn ui-btn--sm ui-btn--primary" id="asset-preview-apply">Apply</button>
        <button type="button" class="ui-btn ui-btn--sm" id="asset-preview-cancel">Cancel</button>
      </span>
    </div>
    <div class="studio-editor" id="studio-editor">
      ${pane('content', 'Text & labels', 'Words the widget shows to visitors.', text)}
      ${pane('appearance', 'Theme & colours', 'Theme, colours and shape.', appearance)}
      ${pane('position', 'Position', 'Where the launcher sits on the page.', position)}
      ${pane('pages', 'Page styles', 'Different widget styles for different pages. The most specific rule wins.', pagesPane)}
      ${pane('templates', 'Colour templates', '',
        '<div class="asset-toolbar"><input class="ui-input" id="filter-templates" placeholder="Search colour templates" aria-label="Search colour templates">' +
        '<label class="asset-mine"><input type="checkbox" id="mine-templates"> My library</label></div>' +
        assetsPane('templates'))}
      ${pane('layouts', 'Layouts', 'Structure only — colours are untouched. Applying adds the layout to your library.',
        '<div class="asset-toolbar"><input class="ui-input" id="filter-layouts" placeholder="Search layouts" aria-label="Search layouts">' +
        '<label class="asset-mine"><input type="checkbox" id="mine-layouts"> My library</label></div>' +
        assetsPane('layouts'))}
      ${pane('library', 'Library', 'Everything you claimed.',
        '<input class="ui-input" id="filter-library" placeholder="Search your library" aria-label="Search your library" style="margin-bottom:.7rem">' +
        assetsPane('library'))}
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
      <div class="preview-devices" role="group" aria-label="Preview theme">
        <button type="button" class="preview-device" id="preview-theme-light" data-preview-theme="light" aria-pressed="false">Light</button>
        <button type="button" class="preview-device" id="preview-theme-dark" data-preview-theme="dark" aria-pressed="false">Dark</button>
        <button type="button" class="preview-device" id="preview-theme-contrast" data-preview-theme="contrast" aria-pressed="false">Contrast</button>
        <button type="button" class="preview-device" id="preview-theme-system" data-preview-theme="system" aria-pressed="false">System</button>
      </div>
      <div class="preview-actions">
        <button type="button" class="preview-device" id="preview-open">Open chat</button>
        <button type="button" class="preview-device" id="preview-close-chat">Close chat</button>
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
    drafts: {}, embedKeys: {}, dirty: false, history: [], sample: 'product', prevDesign: null,
    section: 'content', manualPreviewToggle: false,
    previewTheme: 'auto', previewThemeTouched: false };
  var STUDIO_DEFAULTS = ${JSON.stringify(widgetSettings.DEFAULTS)};
  var RESOLVED_COLORS = {
    light: { background: '#ffffff', accent: '#111111', text: '#111111', button: '#111111', bubble: '#f2f2f2' },
    dark: { background: '#101010', accent: '#ededed', text: '#ededed', button: '#ededed', bubble: '#1f1f1f' },
    contrast: { background: '#000000', accent: '#ffd400', text: '#ffffff', button: '#ffd400', bubble: '#141414' }
  };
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
    ['light', 'dark', 'contrast'].forEach(function (group) {
      ['background', 'accent', 'text', 'button', 'bubble'].forEach(function (k) {
        var c = el('color-' + group + '-' + k);
        var h = el('hex-' + group + '-' + k);
        var v = ((state.draft || {})[group] || {})[k] || '';
        var resolved = RESOLVED_COLORS[group][k];
        if (c) c.value = v || resolved;
        if (h) { h.value = v; h.placeholder = resolved; h.title = v ? '' : 'Default: ' + resolved; }
        var dn = el('def-' + group + '-' + k);
        if (dn) dn.textContent = v ? '' : 'default ' + resolved;
      });
    });
    var out = el('radius-out'); if (out) out.textContent = (state.draft || {}).radius || '0';
    var customShape = !!((state.draft || {}).shapeCustom);
    var cc = el('shape-custom-controls'); if (cc) cc.hidden = !customShape;
    var rnote = el('radius-theme-note'); if (rnote) { rnote.classList.toggle('hidden', customShape); rnote.textContent = 'Radius from theme: 0 px'; }
    var slider = el('shape-radius'); if (slider) slider.value = (state.draft || {}).radius || '0';
    var custom = !!((state.draft || {}).position === 'custom');
    var cd = el('pos-custom-dot'), cchip = el('pos-custom-chip');
    if (cd) {
      cd.classList.toggle('hidden', !custom);
      if (custom) {
        var px = Math.min(95, Math.max(5, (Number(state.draft.offsetX) || 0) / 10));
        var py = Math.min(85, Math.max(15, (Number(state.draft.offsetY) || 0) / 10));
        cd.style.left = px + '%'; cd.style.top = py + '%';
      }
    }
    if (cchip) cchip.classList.toggle('hidden', !custom);
    var cs = el('pos-custom-state');
    if (cs && state.draft && custom) {
      cs.textContent = 'Custom position — drag the launcher in the live preview (or nudge) to move it. Current: x ' +
        (state.draft.offsetX == null ? '—' : state.draft.offsetX) + ', y ' + (state.draft.offsetY == null ? '—' : state.draft.offsetY) + '.';
    }
    ['brand', 'tagline', 'greeting', 'welcome', 'placeholder', 'sendLabel'].forEach(function (id) {
      var input = el(id), count = el(id + '-count');
      if (input && count) count.textContent = (input.value || '').length + ' / ' + input.maxLength;
      if (id === 'greeting' || id === 'welcome') {
        var hint = el(id + '-hint');
        if (hint) {
          hint.textContent = (input && input.value.trim()) ? '' : 'Using default';
          hint.classList.toggle('hidden', !!(input && input.value.trim()));
        }
      }
    });
    updateContrastWarn();
    if (state.catalog && (state.catalog.templates || []).length) renderAssets();
  }
  function luminance(hex) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return null;
    var n = parseInt(m[1], 16);
    function ch(v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
  }
  function contrastRatio(fg, bg) {
    var a = luminance(fg), b = luminance(bg);
    if (a == null || b == null) return null;
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }
  function hexRgb(hex) { var n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function rgbHex(r, g, b) {
    function p(v) { var s = Math.round(Math.max(0, Math.min(255, v))).toString(16); return s.length === 1 ? '0' + s : s; }
    return '#' + p(r) + p(g) + p(b);
  }
  function nearestPassing(fg, bg) {
    var rgb = hexRgb(fg);
    for (var t = 0; t <= 1.001; t += 0.05) {
      var dark = rgbHex(rgb[0] * (1 - t), rgb[1] * (1 - t), rgb[2] * (1 - t));
      if (contrastRatio(dark, bg) >= 4.5) return { hex: dark, ratio: contrastRatio(dark, bg) };
      var light = rgbHex(rgb[0] + (255 - rgb[0]) * t, rgb[1] + (255 - rgb[1]) * t, rgb[2] + (255 - rgb[2]) * t);
      if (contrastRatio(light, bg) >= 4.5) return { hex: light, ratio: contrastRatio(light, bg) };
    }
    return null;
  }
  var CONTRAST_PAIRS = [
    ['text', 'background', 'Text on Background'],
    ['background', 'button', 'Button label on Button'],
    ['text', 'bubble', 'Text on Bubble'],
    ['accent', 'background', 'Accent on Background']
  ];
  function updateContrastWarn() {
    var w = el('contrast-warn');
    if (!state.draft) return;
    var failures = [];
    ['light', 'dark', 'contrast'].forEach(function (g) {
      var box = el('contrast-pairs-' + g); if (!box) return;
      var p = state.draft[g] || {};
      function val(k) { return p[k] || RESOLVED_COLORS[g][k]; }
      box.innerHTML = CONTRAST_PAIRS.map(function (pair) {
        var fgK = pair[0], bgK = pair[1];
        var ratio = contrastRatio(val(fgK), val(bgK));
        var ok = ratio != null && ratio >= 4.5;
        var ratioText = ratio == null ? '?' : ratio.toFixed(1);
        if (!ok) failures.push((g === 'light' ? 'Light' : g === 'contrast' ? 'Contrast' : 'Dark') + ': ' + pair[2] + ' ' + ratioText + ':1 fails AA');
        var badge = ok
          ? '<span class="cp-ok">✓ ' + ratioText + ':1 AA</span>'
          : '<span class="cp-bad">✕ ' + ratioText + ':1 fails AA</span>';
        var fix = '';
        if (!ok) {
          var sugg = nearestPassing(val(fgK), val(bgK));
          if (sugg) fix = '<button type="button" class="ui-btn ui-btn--sm" data-contrast-fix="' + g + '.' + fgK + '" data-fix-hex="' + sugg.hex + '">Use ' + sugg.hex + ' (' + sugg.ratio.toFixed(1) + ':1)</button>';
        }
        return '<div class="contrast-pair"><span class="cp-line1"><span class="cp-name">' + pair[2] + '</span>' + badge + '</span>' +
          '<span class="cp-line2">' + esc(val(fgK)) + ' on ' + esc(val(bgK)) + '</span>' + fix + '</div>';
      }).join('');
    });
    if (w) {
      if (failures.length) { w.textContent = failures.join(' · '); w.classList.remove('hidden'); w.classList.remove('cp-all-pass'); }
      else { w.textContent = '✓ All pairs pass AA'; w.classList.remove('hidden'); w.classList.add('cp-all-pass'); }
    }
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
    setStatus(state.dirty ? '' : 'Saved', state.dirty ? 'dirty' : 'saved');
    var ch = el('studio-changed');
    if (ch) {
      if (!state.dirty) ch.textContent = '';
      else {
        var labels = { brand: 'Brand', tagline: 'Tagline', greeting: 'Greeting', welcome: 'Welcome message', placeholder: 'Placeholder',
          sendLabel: 'Send label', position: 'Position', offsetX: 'Position', offsetY: 'Position', theme: 'Theme', themeLock: 'Theme lock',
          layout: 'Layout', shapeCustom: 'Shape', radius: 'Shape', colors: 'Colours', light: 'Colours', dark: 'Colours' };
        var seen = [], savedD = state.saved || {};
        Object.keys(state.draft).forEach(function (k) {
          if (JSON.stringify(state.draft[k]) !== JSON.stringify(savedD[k]) && labels[k] && seen.indexOf(labels[k]) === -1) seen.push(labels[k]);
        });
        ch.textContent = '● Unsaved changes' + (seen.length ? ': ' + seen.join(', ') : '');
      }
    }
    var st = el('snippet-state'); if (st) st.textContent = state.dirty ? 'preview = unsaved draft' : 'saved config';
    var pm = el('preview-mode'); if (pm) { pm.setAttribute('data-mode', state.dirty ? 'draft' : 'saved'); pm.textContent = state.dirty ? 'Unsaved draft' : 'Saved config'; }
    refreshSnippets();
    updateUndo();
  }
  function updateUndo() {
    var b = el('studio-undo'); if (b) b.disabled = !isDirty();
    var l = el('studio-undo-layout'); if (l && !state.prevDesign) l.hidden = true;
  }
  function setCustom(x, y) {
    state.draft.position = 'custom';
    state.draft.offsetX = Math.max(0, Math.round(x));
    state.draft.offsetY = Math.max(0, Math.round(y));
    state.draft.launcherX = state.draft.offsetX;
    state.draft.launcherY = state.draft.offsetY;
    syncInputs(); markDirty(); schedulePreview();
  }
  function markClean() {
    state.dirty = false;
    setStatus('Saved', 'saved');
    var st = el('snippet-state'); if (st) st.textContent = 'saved config';
    var pm = el('preview-mode'); if (pm) { pm.setAttribute('data-mode', 'saved'); pm.textContent = 'Saved config'; }
    var ch = el('studio-changed'); if (ch) ch.textContent = '';
    updateUndo();
    refreshSnippets();
  }

  function previewUrl() {
    var d = state.draft || {};
    var c = d.colors || {};
    var q = new URLSearchParams();
    q.set('brand', d.brand || ''); q.set('tagline', d.tagline || '');
    q.set('greeting', d.greeting || ''); q.set('welcome', d.welcome || '');
    q.set('placeholder', d.placeholder || ''); q.set('send', d.sendLabel || '');
    var theme = state.previewTheme !== 'auto' ? state.previewTheme : (d.theme || 'system');
    if (theme === 'system') {
      theme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    q.set('position', d.position || 'bottom-right'); q.set('theme', theme);
    q.set('sample', state.sample || 'product');
    q.set('open', ['content', 'appearance', 'templates', 'layouts'].indexOf(state.section) !== -1 ? '1' : '0');
    if (d.layout) q.set('layout', d.layout);
    if (d.shapeCustom && d.radius) q.set('radius', d.radius);
    // An explicit preview theme must be able to override a saved theme lock
    // for preview only; the saved setting itself is left untouched.
    if (d.themeLock && d.themeLock !== 'none' && state.previewTheme === 'auto') q.set('lock', d.themeLock);
    if (d.position === 'custom') {
      if (d.offsetX !== null && d.offsetX !== undefined) q.set('ox', d.offsetX);
      if (d.offsetY !== null && d.offsetY !== undefined) q.set('oy', d.offsetY);
    }
    // Preview the active theme's own palette group. Only light may fall back to
    // the legacy flat colours; dark and contrast must never inherit light
    // values. Each group is also passed so the widget can resolve it directly.
    var palette = {};
    var groupMap = { light: 'light', dark: 'dark', contrast: 'contrast' };
    var activeGroup = d[groupMap[theme]] || {};
    ['background', 'accent', 'text', 'button', 'bubble'].forEach(function (k) {
      palette[k] = activeGroup[k] || (theme === 'light' ? (c[k] || '') : '');
    });
    if (palette.background) q.set('bg', palette.background);
    if (palette.accent) q.set('accent', palette.accent);
    if (palette.text) q.set('text', palette.text);
    if (palette.button) q.set('button', palette.button);
    if (palette.bubble) q.set('bubble', palette.bubble);
    ['light', 'dark', 'contrast'].forEach(function (g) {
      var group = d[g] || {};
      ['background', 'accent', 'text', 'button', 'bubble'].forEach(function (k) {
        if (group[k]) q.set('c-' + g + '-' + k, group[k]);
      });
    });
    return '/dashboard/studio/preview?' + q.toString();
  }
  function setPreviewState(kind, detail) {
    var s = el('preview-state');
    if (!s) return;
    s.setAttribute('data-state', kind);
    s.textContent = { idle: 'Waiting', loading: 'Loading…', ready: 'Live', error: 'Failed', blocked: 'Locked' }[kind] || kind;
    if (detail) s.title = detail;
  }
  function effectivePreviewTheme() {
    if (state.previewTheme !== 'auto') return state.previewTheme;
    var t = (state.draft && state.draft.theme) || 'system';
    if (t !== 'system') return t;
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  function updatePreviewThemeButtons() {
    var eff = effectivePreviewTheme();
    document.querySelectorAll('[data-preview-theme]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-preview-theme') === eff ? 'true' : 'false');
    });
  }
  document.querySelectorAll('[data-preview-theme]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.previewTheme = b.getAttribute('data-preview-theme');
      state.previewThemeTouched = true;
      updatePreviewThemeButtons();
      schedulePreview();
    });
  });
  function applyPreview() {
    updatePreviewThemeButtons();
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
    if (d.type === 'pw-preview-drag') {
      if (state.draft && isFinite(d.offsetX) && isFinite(d.offsetY)) setCustom(d.offsetX, d.offsetY);
      return;
    }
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
  el('preview-open').addEventListener('click', function () { state.manualPreviewToggle = true; var a = chatApi(); if (a && a.open) a.open(); });
  el('preview-close-chat').addEventListener('click', function () { state.manualPreviewToggle = true; var a = chatApi(); if (a && a.close) a.close(); });
  el('preview-reset') && el('preview-reset').addEventListener('click', function () {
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
  var rotBtn = el('rotate-key-btn');
  if (rotBtn) rotBtn.addEventListener('click', function () {
    var c = el('rotate-key-confirm'); if (c) c.classList.remove('hidden');
  });
  var rotNo = el('rotate-key-no');
  if (rotNo) rotNo.addEventListener('click', function () {
    var c = el('rotate-key-confirm'); if (c) c.classList.add('hidden');
  });
  var rotYes = el('rotate-key-yes');
  if (rotYes) rotYes.addEventListener('click', function () {
    if (!state.widgetId) return;
    api('/dashboard/api/widgets/' + encodeURIComponent(state.widgetId) + '/embed-key/rotate', { method: 'POST', body: {} }).then(function (r) {
      var note = el('rotate-key-note');
      if (!r.ok || !(r.data && r.data.embedKey)) {
        if (note) { note.textContent = 'Rotation failed (' + (r.status || 'error') + ').'; note.classList.remove('hidden'); }
        return;
      }
      state.embedKeys[state.widgetId] = r.data.embedKey;
      if (note) {
        note.textContent = 'Embed key rotated. The previous key is invalidated; update existing snippets. The new key is in the snippet above.';
        note.classList.remove('hidden');
      }
      var c = el('rotate-key-confirm'); if (c) c.classList.add('hidden');
      refreshSnippets();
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
    ['light', 'dark', 'contrast'].forEach(function (g) {
      var p = d[g] || {};
      ['background', 'accent', 'text', 'button', 'bubble'].forEach(function (k) {
        if (p[k]) a.push(['data-color-' + g + '-' + k, p[k]]);
      });
    });
    return a;
  }
  function snippetHtml() {
    if (!state.widgetId) return 'Select or create a widget to see its embed snippet.';
    return pwBuildEmbedSnippet(window.location.origin, state.widgetId);
  }
  function snippetJs() {
    if (!state.widgetId) return 'Create a widget first.';
    return pwBuildEmbedJs(window.location.origin, state.widgetId);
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
      if (k.indexOf('light.') === 0) {
        if (!state.draft.colors) state.draft.colors = {};
        state.draft.colors[k.slice('light.'.length)] = t.value;
      }
      var h = el('hex-' + k.replace('.', '-')); if (h) h.value = t.value;
    } else if (t.matches('[data-hex]')) {
      var key = t.getAttribute('data-hex');
      var v = t.value.trim();
      if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) { setStatus('Use #rrggbb', 'error'); return; }
      var norm = v ? v.toLowerCase() : '';
      if (getPath(state.draft, key) === norm) return;
      pushHistory();
      setPath(state.draft, key, norm);
      if (key.indexOf('light.') === 0) {
        if (!state.draft.colors) state.draft.colors = {};
        state.draft.colors[key.slice('light.'.length)] = norm;
      }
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
    state.draft.light = clone(STUDIO_DEFAULTS.light);
    state.draft.colors = clone(STUDIO_DEFAULTS.light);
    state.draft.dark = clone(STUDIO_DEFAULTS.dark);
    state.draft.contrast = clone(STUDIO_DEFAULTS.contrast);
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
  // Direct launcher dragging happens inside the preview iframe (see
  // renderPreview): it posts pw-preview-drag on release; Esc/cancel posts
  // nothing and the preview restores its pre-drag position itself.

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
    if (state.prevDesign.light) state.draft.light = clone(state.prevDesign.light);
    if (state.prevDesign.dark) state.draft.dark = clone(state.prevDesign.dark);
    if (state.prevDesign.contrast) state.draft.contrast = clone(state.prevDesign.contrast);
    if (state.prevDesign.greeting !== undefined) state.draft.greeting = state.prevDesign.greeting;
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
    content: 'Text & labels', appearance: 'Theme & colours', position: 'Position',
    templates: 'Colour templates', layouts: 'Layouts', library: 'Library',
    pages: 'Page styles', settings: 'Settings',
  };
  var SECTION_ALIAS = { text: 'content', theme: 'appearance', colors: 'appearance' };
  var EDITING_SECTIONS = { content: 1, appearance: 1, position: 1, templates: 1, layouts: 1, pages: 1 };
  var PREVIEW_SECTIONS = { content: 1, appearance: 1, position: 1, templates: 1, layouts: 1, pages: 1 };
  function normalizeSection(name) {
    if (SECTION_TITLES[name]) return name;
    return SECTION_ALIAS[name] || 'content';
  }
  function sidebarLink(name) {
    return document.querySelector('.dash-side-nav a[href="/dashboard/studio?section=' + name + '"]');
  }
  function activate(name) {
    name = normalizeSection(name);
    if (!state.previewThemeTouched) state.previewTheme = name === 'templates' ? 'light' : 'auto';
    updatePreviewThemeButtons();
    document.querySelectorAll('.studio-pane').forEach(function (p) {
      if (p.getAttribute('data-pane') === name) {
        p.removeAttribute('hidden');
        p.classList.remove('scene-fade');
        void p.offsetWidth;
        p.classList.add('scene-fade');
      } else p.setAttribute('hidden', '');
    });
    document.querySelectorAll('.dash-side-nav a').forEach(function (a) {
      if ((a.getAttribute('href') || '').indexOf('/dashboard/studio?section=') !== 0) return;
      if (a.getAttribute('href') === '/dashboard/studio?section=' + name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (name === 'templates' || name === 'layouts' || name === 'library') ensureAssets();
    if (name === 'pages') loadPageStyles();
    var bar = document.querySelector('.studio-bar');
    if (bar) bar.style.display = EDITING_SECTIONS[name] ? '' : 'none';
    var ws = el('studio-workspace');
    if (ws) ws.setAttribute('data-section', name);
    var pv = document.querySelector('.studio-preview');
    if (pv) pv.style.display = PREVIEW_SECTIONS[name] ? '' : 'none';
    if (state.section !== name) { state.section = name; state.manualPreviewToggle = false; schedulePreview(); }
    if (name !== 'templates' && name !== 'layouts') cancelPreviewAsset();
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
    var params = new URLSearchParams(window.location.search);
    var section = params.get('section');
    if (section === 'library') section = 'templates';
    if (params.get('filter') === 'mine') {
      var mine = el(section === 'layouts' ? 'mine-layouts' : 'mine-templates');
      if (mine) mine.checked = true;
    }
    if (section) activate(section);
  })();
  // Appearance sub-tabs + palette segmented toggle.
  [['ap-tab-theme', 'ap-pane-theme'], ['ap-tab-colours', 'ap-pane-colours'], ['ap-tab-shape', 'ap-pane-shape']].forEach(function (pair) {
    var btn = el(pair[0]); if (!btn) return;
    btn.addEventListener('click', function () {
      document.querySelectorAll('.appearance-tab').forEach(function (b) {
        var on = b === btn;
        b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1;
        var pane = el(b.getAttribute('aria-controls')); if (pane) pane.hidden = !on;
      });
    });
  });
  [['pal-btn-light', 'pal-light'], ['pal-btn-dark', 'pal-dark'], ['pal-btn-contrast', 'pal-contrast']].forEach(function (pair) {
    var btn = el(pair[0]); if (!btn) return;
    btn.addEventListener('click', function () {
      [['pal-btn-light', 'pal-light'], ['pal-btn-dark', 'pal-dark'], ['pal-btn-contrast', 'pal-contrast']].forEach(function (p2) {
        var on = p2[0] === pair[0];
        var b = el(p2[0]), box = el(p2[1]);
        if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (box) box.hidden = !on;
      });
    });
  });
  // Toolbar overflow menu.
  var menuBtn = el('studio-menu-btn'), menu = el('studio-menu');
  if (menuBtn && menu) {
    menuBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = menu.hidden;
      menu.hidden = !open;
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', function (e) {
      if (!menu.hidden && !e.target.closest('.studio-menu-wrap')) { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); menuBtn.focus(); }
    });
  }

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
    state.widgetId = e.target.value; refreshSnippets(); loadSettings();
    var pagesPane = el('pane-pages');
    if (pagesPane && !pagesPane.hidden) loadPageStyles();
  });
  el('studio-save').addEventListener('click', function () {
    if (!state.widgetId || !state.draft) return;
    setStatus('Saving…', 'idle');
    api('/dashboard/api/widgets/' + encodeURIComponent(state.widgetId) + '/settings', { method: 'POST', body: state.draft }).then(function (r) {
      if (r.status === 402) { blocked(true); setStatus('Subscription required', 'error'); return; }
      if (!r.ok) { setStatus('Save failed: ' + ((r.data && r.data.error) || r.status), 'error'); return; }
      // The server returns the normalised settings; use that as the new
      // baseline, re-sync the controls, then derive dirty from the pair.
      state.saved = clone(r.data.settings);
      state.draft = clone(r.data.settings);
      state.drafts[state.widgetId] = clone(r.data.settings);
      syncInputs();
      markDirty();
      markClean();
      applyPreview();
      refreshSnippets();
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
  function isColourAsset(t) {
    return t.kind !== 'layout' && !!(t.palettes || t.colors);
  }
  function templatePalette(t, group) {
    if (t.palettes) return t.palettes[group || 'light'] || t.palettes.light || {};
    return t.colors || {};
  }
  function templateLum(hex) {
    var n = parseInt(String(hex || '').replace('#', ''), 16);
    var ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  function templateBestInk(fills) {
    function ratio(a, b) { var x = templateLum(a), y = templateLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
    var worstW = 21, worstB = 21;
    fills.forEach(function (f) {
      if (!/^#[0-9a-fA-F]{6}$/.test(String(f || ''))) return;
      worstW = Math.min(worstW, ratio(f, '#ffffff'));
      worstB = Math.min(worstB, ratio(f, '#000000'));
    });
    return worstW >= worstB ? '#ffffff' : '#000000';
  }
  function assetMini(t) {
    if (isColourAsset(t)) {
      var c = templatePalette(t, 'light');
      var ink = templateBestInk([c.button || c.accent, c.accent]);
      return '<div class="asset-mini" aria-hidden="true" style="background:' + esc(c.background) + '">' +
        '<div class="mini-head" style="background:' + esc(c.accent) + '"></div>' +
        '<div class="mini-body">' +
        '<div class="mini-bubble" style="background:' + esc(c.bubble) + ';color:' + esc(c.text) + '">Hi! Ask me anything.</div>' +
        '<div class="mini-row"><div class="mini-bubble mini-user" style="background:' + esc(c.button) + ';color:' + esc(ink) + '">&nbsp;</div>' +
        '<span class="mini-send" style="background:' + esc(c.accent) + ';color:' + esc(ink) + '" aria-hidden="true">➤</span></div></div></div>';
    }
    var layout = (t.design && t.design.layout) || 'default';
    return '<div class="asset-mini" aria-hidden="true"><div class="layout-mini" data-layout="' + esc(layout) + '">' +
      '<div class="lm-page"><span></span><span></span></div><div class="lm-panel"></div></div></div>';
  }
  function assetSwatches(t) {
    if (!isColourAsset(t)) return '';
    var labels = { background: 'Background', accent: 'Accent', text: 'Text', button: 'Button', bubble: 'Bubble' };
    var light = templatePalette(t, 'light');
    return '<div class="asset-swatches">' + Object.keys(labels).map(function (k) {
      return '<span title="' + labels[k] + ': ' + esc(light[k]) + '"><i style="background:' + esc(light[k]) + '"></i></span>';
    }).join('') + '</div>';
  }
  function isApplied(t) {
    if (!state.draft) return false;
    if (isColourAsset(t)) {
      var d = state.draft;
      var palettes = t.palettes || { light: t.colors || {} };
      return ['light', 'dark', 'contrast'].every(function (g) {
        var want = palettes[g];
        if (!want) return true;
        var cur = d[g] || {};
        return Object.keys(want).every(function (k) {
          return (cur[k] || '').toLowerCase() === (want[k] || '').toLowerCase();
        });
      });
    }
    return (t.design && t.design.layout) ? state.draft.layout === t.design.layout : false;
  }
  function assetKindLabel(t) { return isColourAsset(t) ? 'Colour template' : 'Layout'; }
  function assetRow(t, claim, noId, mine) {
    var c = claim || state.claims[t.id];
    var claimed = !!c;
    var applied = isApplied(t);
    var tipParts = [esc(assetKindLabel(t))];
    if (c && c.claimedAt) tipParts.push('claimed ' + esc(String(c.claimedAt).slice(0, 10)));
    if (isColourAsset(t)) {
      ['light', 'dark', 'contrast'].forEach(function (g) {
        var p = templatePalette(t, g);
        tipParts.push(g + ': ' + Object.keys(p).map(function (k) { return k + ' ' + p[k]; }).join(', '));
      });
    }
    if (t.design && t.design.layout) tipParts.push('layout: ' + t.design.layout);
    var desc = t.summary || '';
    if (desc.length > 90) desc = desc.slice(0, 90).trim() + '…';
    var descHtml = isColourAsset(t) ? '' : '<p>' + esc(desc) + '</p>';
    return '<div class="studio-asset' + (applied ? ' is-applied' : '') + '"' + (noId ? '' : ' data-id="' + esc(t.id) + '"') +
      ' data-asset-card="' + esc(t.id) + '" title="' + tipParts.join(' · ') + '">' +
      assetMini(t) +
      '<div><h3>' + esc(t.name) + '</h3>' + descHtml + assetSwatches(t) + '</div>' +
      '<div class="ui-row">' +
      (applied
        ? '<span class="applied-label">✓ Applied</span>'
        : (claimed && !mine ? '<span class="ui-badge">In library</span>' : '') +
          '<button class="ui-btn ui-btn--sm ui-btn--primary" type="button" data-apply="' + esc(t.id) + '">Apply</button>') +
      '</div></div>';
  }
  var previewAssetState = { id: null, snapshot: null };
  function showPreviewBar(t) {
    var bar = el('asset-preview-bar'), txt = el('asset-preview-text');
    if (!bar || !t) return;
    if (txt) txt.textContent = 'Previewing ' + t.name + ' — Apply to keep it, or Cancel to restore.';
    bar.classList.remove('hidden');
  }
  function hidePreviewBar() { var bar = el('asset-preview-bar'); if (bar) bar.classList.add('hidden'); }
  function previewAsset(id) {
    var all = (state.catalog.templates || []).concat(state.catalog.layouts || []);
    var t = all.filter(function (x) { return x.id === id; })[0];
    if (!t || !state.draft) return;
    var all0 = (state.catalog.templates || []).concat(state.catalog.layouts || []);
    var t0 = all0.filter(function (x) { return x.id === id; })[0];
    if (t0 && isApplied(t0)) return;
    if (!previewAssetState.snapshot) previewAssetState.snapshot = clone(state.draft);
    previewAssetState.id = id;
    applyTemplateToDraft(id);
    showPreviewBar(t);
  }
  function cancelPreviewAsset() {
    if (!previewAssetState) return;
    if (previewAssetState.snapshot) {
      state.draft = clone(previewAssetState.snapshot);
      syncInputs(); markDirty(); applyPreview();
    }
    previewAssetState.id = null; previewAssetState.snapshot = null;
    hidePreviewBar();
  }
  function confirmApplyAsset(id) {
    if (!state.widgetId) { setStatus('Select or create a widget first', 'error'); return; }
    var finish = function () {
      api('/dashboard/api/templates/' + encodeURIComponent(id) + '/apply', { method: 'POST', body: { widgetId: state.widgetId } }).then(function (r) {
        if (r.status === 402) { blocked(true); return; }
        if (!r.ok) { setStatus('Apply failed', 'error'); return; }
        if (!state.claims[id]) state.claims[id] = {};
        state.claims[id].widgetId = state.widgetId;
        if (previewAssetState.id !== id) applyTemplateToDraft(id);
        previewAssetState.id = null; previewAssetState.snapshot = null;
        hidePreviewBar();
        setStatus('Applied to widget and draft', 'saved'); renderAssets();
      });
    };
    // Applying auto-adds to the library (idempotent claim first).
    api('/dashboard/api/templates/' + encodeURIComponent(id) + '/claim', { method: 'POST', body: {} }).then(function (r) {
      if (r.status === 402) { blocked(true); return; }
      if (!r.ok) { setStatus('Apply failed', 'error'); return; }
      if (!state.claims[id]) state.claims[id] = {};
      finish();
    });
  }
  // Merge a claimed template/layout into the shared draft, then refresh.
  function applyTemplateToDraft(id) {
    var all = (state.catalog.templates || []).concat(state.catalog.layouts || []);
    var t = all.filter(function (x) { return x.id === id; })[0];
    if (!t || !state.draft) return;
    // Remember the design before applying, so Undo can restore it.
    state.prevDesign = clone({
      layout: state.draft.layout, shapeCustom: state.draft.shapeCustom,
      radius: state.draft.radius, theme: state.draft.theme, colors: state.draft.colors,
      light: state.draft.light, dark: state.draft.dark, contrast: state.draft.contrast, greeting: state.draft.greeting,
      position: state.draft.position, themeLock: state.draft.themeLock,
    });
    var undoLayout = el('studio-undo-layout');
    if (undoLayout) undoLayout.hidden = false;
    if (isColourAsset(t)) {
      // Colour templates change ONLY the three theme palettes. The selected
      // theme, layout, position, text, theme lock and shape are untouched.
      ['light', 'dark', 'contrast'].forEach(function (g) {
        var palette = templatePalette(t, g);
        state.draft[g] = Object.assign({}, state.draft[g] || {}, palette);
      });
      // Keep the legacy flat colours alias synced with the light palette.
      state.draft.colors = clone(state.draft.light);
    } else {
      // Layouts change ONLY structure.
      if (t.design && t.design.layout) state.draft.layout = t.design.layout;
    }
    syncInputs();
    markDirty();
    applyPreview();
  }
  function renderAssets() {
    ['templates', 'layouts'].forEach(function (name) {
      var box = el('pane-' + name + '-body'); if (!box) return;
      var q = ((el(name === 'templates' ? 'filter-templates' : 'filter-layouts') || {}).value || '').toLowerCase();
      var mineBox = el(name === 'templates' ? 'mine-templates' : 'mine-layouts');
      var mine = mineBox && mineBox.checked;
      var list = (name === 'templates' ? state.catalog.templates : state.catalog.layouts)
        .filter(function (t) { return !q || (t.name + ' ' + t.category + ' ' + (t.palette || '')).toLowerCase().indexOf(q) !== -1; })
        .filter(function (t) { return !mine || !!state.claims[t.id]; });
      box.innerHTML = list.length ? list.map(function (t) { return assetRow(t, null, false, mine); }).join('')
        : '<div class="studio-empty">' + (mine ? 'Nothing in your library for this type yet. Apply one to add it.' : 'No matches.') + '</div>';
    });
    var lib = el('pane-library-body');
    if (lib) {
      var lq = ((el('filter-library') || {}).value || '').toLowerCase();
      var ids = Object.keys(state.claims).filter(function (id) {
        var t = state.claims[id].template || {};
        return !lq || ((t.name || id) + ' ' + (t.category || '')).toLowerCase().indexOf(lq) !== -1;
      });
      function libGroup(label, pred) {
        var rows = ids.filter(function (id) {
          var t = state.claims[id].template || {};
          return pred(t);
        }).map(function (id) {
          // Prefer the full catalog entry (colours/design) for the preview.
          var full = ((state.catalog.templates || []).concat(state.catalog.layouts || [])).filter(function (x) { return x.id === id; })[0];
          var t = full || state.claims[id].template || { name: id, category: '' };
          return assetRow(t, state.claims[id], true, true);
        });
        return rows.length ? '<div class="lib-group"><h3>' + label + '</h3>' + rows.join('') + '</div>' : '';
      }
      var grouped = libGroup('Colour templates', function (t) { return isColourAsset(t) || (t.kind === 'colour') || !!t.colors; }) +
        libGroup('Layouts', function (t) { return !(isColourAsset(t) || t.kind === 'colour' || t.colors); });
      lib.innerHTML = ids.length ? grouped : '<div class="studio-empty">Nothing claimed yet. Browse templates or layouts.</div>';
    }
  }
  editor.addEventListener('click', function (e) {
    var fix = e.target.closest('[data-contrast-fix]');
    if (fix) {
      var path = fix.getAttribute('data-contrast-fix'), hex = fix.getAttribute('data-fix-hex');
      if (state.draft && hex) { pushHistory(); setPath(state.draft, path, hex); syncInputs(); markDirty(); schedulePreview(); }
      return;
    }
    var apply = e.target.closest('[data-apply]');
    if (apply && !apply.disabled) {
      confirmApplyAsset(apply.getAttribute('data-apply'));
      return;
    }
    var card = e.target.closest('[data-asset-card]');
    if (card) previewAsset(card.getAttribute('data-asset-card'));
  });
  editor.addEventListener('keydown', function (e) {
    var card = e.target.closest && e.target.closest('[data-asset-card]');
    if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); previewAsset(card.getAttribute('data-asset-card')); }
  });
  el('asset-preview-apply') && el('asset-preview-apply').addEventListener('click', function () {
    if (previewAssetState.id) confirmApplyAsset(previewAssetState.id);
  });
  el('asset-preview-cancel') && el('asset-preview-cancel').addEventListener('click', cancelPreviewAsset);
  ['filter-templates', 'filter-layouts', 'mine-templates', 'mine-layouts', 'filter-library'].forEach(function (id) {
    var n = el(id); if (!n) return;
    n.addEventListener('input', renderAssets); n.addEventListener('change', renderAssets);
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
      p.textContent = 'No changes yet. Add a change to override this page.'; box.appendChild(p); return;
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
    if (!psState.seen.length) { var e = document.createElement('li'); e.className = 'ui-muted'; e.textContent = 'No page views yet. Pages appear after the widget loads on your site.'; box.appendChild(e); return; }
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
  ['light', 'dark', 'contrast'].forEach((group) => {
    ['background', 'accent', 'text', 'button', 'bubble'].forEach((k) => {
      const value = hex(`c-${group}-${k}`);
      if (value) attrs.push(`data-color-${group}-${k}="${value}"`);
    });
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
      // Preview-only: open the panel on content/colour/layout sections so
      // bubble, text and button colours are visible immediately.
      if (${q.get('open') === '1' ? 'true' : 'false'}) {
        setTimeout(function () {
          try {
            if (!window.PageAwareWidget || !window.PageAwareWidget.open) return;
            window.PageAwareWidget.open();
          } catch (e) { /* preview detail only */ }
        }, 120);
        setTimeout(function () {
          try {
            var h = document.getElementById('ai-chat-widget-root');
            var log = h && h.shadowRoot && h.shadowRoot.querySelector('.pw-log');
            if (!log || log.querySelector('.pw-preview-sample')) return;
            var exch = [['user', 'What is the battery life?'], ['bot', 'Up to 40 hours with adaptive noise cancellation, plus USB-C fast charging.']];
            exch.forEach(function (pair) {
              var node = document.createElement('div');
              node.className = 'pw-msg ' + pair[0] + ' pw-preview-sample';
              node.textContent = pair[1];
              log.appendChild(node);
            });
          } catch (e) { /* preview detail only */ }
        }, 900);
      }
    });
    // Preview-only direct launcher dragging. Never shipped in the embed.
    var drag = null, overlay = null, suppressNextClick = false;
    function widgetHost() { return document.getElementById('ai-chat-widget-root'); }
    function widgetLauncher() {
      var h = widgetHost();
      return h && h.shadowRoot ? h.shadowRoot.querySelector('.pw-launcher') : null;
    }
    function removeOverlay() { if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); overlay = null; }
    function panelDirs(host, left, top) {
      host.setAttribute('data-panel-x', left + 28 > window.innerWidth / 2 ? 'right' : 'left');
      host.setAttribute('data-panel-y', top + 28 > window.innerHeight / 2 ? 'up' : 'down');
    }
    function placeAt(host, left, top) {
      var x = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - 64));
      var y = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - 64));
      host.setAttribute('data-position', 'custom');
      host.style.left = x + 'px'; host.style.top = y + 'px';
      host.style.right = 'auto'; host.style.bottom = 'auto';
      panelDirs(host, x, y);
      return { x: x, y: y };
    }
    function commitDrag(host, left, top) {
      var rtl = (document.documentElement.getAttribute('dir') || document.dir || '').toLowerCase() === 'rtl';
      var ox = rtl ? Math.max(0, Math.round(window.innerWidth - left - 56)) : Math.round(left);
      try { window.parent.postMessage({ type: 'pw-preview-drag', offsetX: ox, offsetY: Math.round(top), launcherX: ox, launcherY: Math.round(top) }, window.location.origin); }
      catch (e) { /* ignore */ }
    }
    function endDrag(commit) {
      if (!drag) return;
      var wasMoved = drag.moved;
      if (commit && wasMoved) commitDrag(drag.host, drag.cur.x, drag.cur.y);
      if (!commit) {
        var h = drag.host, s = drag.pre;
        h.setAttribute('data-position', s.position);
        h.style.left = s.left; h.style.right = s.right; h.style.top = s.top; h.style.bottom = s.bottom;
        if (s.panelX) h.setAttribute('data-panel-x', s.panelX); else h.removeAttribute('data-panel-x');
        if (s.panelY) h.setAttribute('data-panel-y', s.panelY); else h.removeAttribute('data-panel-y');
      }
      if (commit && wasMoved) suppressNextClick = true;
      drag = null;
      removeOverlay();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey);
    }
    function onMove(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var nx = e.clientX - drag.dx, ny = e.clientY - drag.dy;
      if (Math.abs(nx - drag.startX) + Math.abs(ny - drag.startY) > 4) drag.moved = true;
      drag.cur = placeAt(drag.host, nx, ny);
    }
    function onUp(e) { if (drag && e.pointerId === drag.id) endDrag(true); }
    function onCancel(e) { if (drag && (!e.pointerId || e.pointerId === drag.id)) endDrag(false); }
    function onKey(e) {
      if (!drag) return;
      if (e.key === 'Escape') { e.preventDefault(); endDrag(false); }
    }
    function startDrag(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      var host = widgetHost(); if (!host) return;
      var rect = host.getBoundingClientRect();
      drag = {
        id: e.pointerId, host: host, moved: false, suppressClick: false,
        dx: e.clientX - rect.left, dy: e.clientY - rect.top,
        startX: rect.left, startY: rect.top, cur: { x: rect.left, y: rect.top },
        pre: { position: host.getAttribute('data-position'), left: host.style.left, right: host.style.right,
          top: host.style.top, bottom: host.style.bottom,
          panelX: host.getAttribute('data-panel-x'), panelY: host.getAttribute('data-panel-y') }
      };
      overlay = document.createElement('div');
      overlay.setAttribute('data-pw-drag-overlay', 'true');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147482999;cursor:grabbing;touch-action:none;';
      document.body.appendChild(overlay);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey);
    }
    function attachDrag() {
      var b = widgetLauncher();
      if (!b || b.__pwStudioDrag) return !!b;
      b.__pwStudioDrag = true;
      b.addEventListener('pointerdown', startDrag);
      b.addEventListener('click', function (e) {
        if (suppressNextClick) { suppressNextClick = false; e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }
      }, true);
      b.addEventListener('keydown', function (e) {
        var host = widgetHost(); if (!host) return;
        var step = e.shiftKey ? 24 : 8;
        var rect = host.getBoundingClientRect();
        var nx = rect.left, ny = rect.top;
        if (e.key === 'ArrowLeft') nx -= step; else if (e.key === 'ArrowRight') nx += step;
        else if (e.key === 'ArrowUp') ny -= step; else if (e.key === 'ArrowDown') ny += step; else return;
        e.preventDefault();
        var placed = placeAt(host, nx, ny);
        commitDrag(host, placed.x, placed.y);
      });
      return true;
    }
    var cleanup = function () { endDrag(false); removeOverlay(); };
    window.addEventListener('pagehide', cleanup);
    var poll = setInterval(function () { if (attachDrag()) clearInterval(poll); }, 120);
    setTimeout(function () { clearInterval(poll); }, 15000);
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
    templates: 'templates', layouts: 'layouts', library: 'templates',
    settings: 'settings',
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
    userMenu: true,
  });
}

module.exports = { renderStudioHtml, renderPreview, STUDIO_CSS, STUDIO_SCRIPT };

'use strict';

/**
 * One embed-snippet builder for every surface.
 *
 * The server uses build()/buildEmbed()/buildEmbedJs(); page scripts (dashboard,
 * Studio) get CLIENT_SOURCE injected so they call the same pwBuildEmbed*()
 * helpers instead of re-implementing the URL formatting. Same escaping
 * everywhere.
 *
 * The canonical snippet points at the widget-specific embed route
 * (/widget/:id/embed), which serves the widget with that widget's saved
 * configuration and attribution. The legacy attribute builder is kept for
 * older template snippets and existing embeds.
 */

function escapeAttr(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeJs(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function normalizeBase(apiBase) {
  return String(apiBase || '').replace(/\/+$/, '');
}

/** Widget-specific embed URL used by every new snippet. */
function embedUrl(apiBase, widgetId) {
  const base = normalizeBase(apiBase);
  return base + '/widget/' + encodeURIComponent(String(widgetId === null || widgetId === undefined ? '' : widgetId)) + '/embed';
}

/** HTML installation snippet: <script src="<base>/widget/<id>/embed"></script> */
function buildEmbed(apiBase, widgetId) {
  return '<script src="' + escapeAttr(embedUrl(apiBase, widgetId)) + '"></scr' + 'ipt>';
}

/** JavaScript installation snippet for the same widget-specific route. */
function buildEmbedJs(apiBase, widgetId) {
  return "var s = document.createElement('script'); s.src = '" +
    escapeJs(embedUrl(apiBase, widgetId)) + "'; document.head.appendChild(s);";
}

/** Legacy attribute-laden snippet (kept for existing template snippets). */
/** @param {string} apiBase @param {Array<[string, string]>} attrs */
function build(apiBase, attrs) {
  const base = normalizeBase(apiBase);
  const pairs = [['src', base + '/widget.js']].concat(attrs || []);
  return '<script ' + pairs.map(([name, value]) => name + '="' + escapeAttr(value) + '"').join(' ') +
    '></scr' + 'ipt>';
}

/** Browser copy of the builders; keep in sync with the exports above. */
const CLIENT_SOURCE = [
  "function pwEmbedUrl(apiBase, widgetId) {",
  "  function esc(v) { return encodeURIComponent(String(v == null ? '' : v)); }",
  "  var base = String(apiBase || '').replace(/\\/+$/, '');",
  "  return base + '/widget/' + esc(widgetId) + '/embed';",
  '}',
  'function pwBuildEmbedSnippet(apiBase, widgetId) {',
  "  function escAttr(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;'); }",
  "  return '<script src=\"' + escAttr(pwEmbedUrl(apiBase, widgetId)) + '\"></scr' + 'ipt>';",
  '}',
  'function pwBuildEmbedJs(apiBase, widgetId) {',
  "  function escJs(v) { return String(v == null ? '' : v).replace(/\\\\/g, '\\\\\\\\').replace(/'/g, \"\\\\'\"); }",
  "  return \"var s = document.createElement('script'); s.src = '\" + escJs(pwEmbedUrl(apiBase, widgetId)) + \"'; document.head.appendChild(s);\";",
  '}',
  'function pwBuildSnippet(apiBase, attrs) {',
  "  var base = String(apiBase || '').replace(/\\/+$/, '');",
  "  function escAttr(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;'); }",
  "  var pairs = [['src', base + '/widget.js']].concat(attrs || []);",
  "  return '<script ' + pairs.map(function (p) { return p[0] + '=\"' + escAttr(p[1]) + '\"'; }).join(' ') + '></scr' + 'ipt>';",
  '}',
].join('\n');

module.exports = { build, buildEmbed, buildEmbedJs, embedUrl, escapeAttr, CLIENT_SOURCE };

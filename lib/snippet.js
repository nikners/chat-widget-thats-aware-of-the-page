'use strict';

/**
 * One embed-snippet builder for every surface.
 *
 * The server uses build(); page scripts (dashboard, Studio) get CLIENT_SOURCE
 * injected so they call the same pwBuildSnippet() instead of re-implementing
 * the attribute formatting. Same attribute order and escaping everywhere.
 */

function escapeAttr(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** @param {string} apiBase @param {Array<[string, string]>} attrs */
function build(apiBase, attrs) {
  const base = String(apiBase || '').replace(/\/+$/, '');
  const pairs = [['src', base + '/widget.js']].concat(attrs || []);
  return '<script ' + pairs.map(([name, value]) => name + '="' + escapeAttr(value) + '"').join(' ') +
    '></scr' + 'ipt>';
}

/** Browser copy of build(); keep the two in sync. */
const CLIENT_SOURCE = [
  'function pwBuildSnippet(apiBase, attrs) {',
  "  var base = String(apiBase || '').replace(/\\/+$/, '');",
  "  function escAttr(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;'); }",
  "  var pairs = [['src', base + '/widget.js']].concat(attrs || []);",
  "  return '<script ' + pairs.map(function (p) { return p[0] + '=\"' + escAttr(p[1]) + '\"'; }).join(' ') + '></scr' + 'ipt>';",
  '}',
].join('\n');

module.exports = { build, CLIENT_SOURCE };

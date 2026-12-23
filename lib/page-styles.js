'use strict';

/**
 * Per-page style overrides.
 *
 * Additive store: data/page-styles.jsonl, one row per rule:
 *   { widgetId, pathPattern, scope, designOverride, createdAt }
 *
 * Resolution order: exact > prefix > website > any (most specific wins).
 * A designOverride is a PARTIAL design object: only the fields it names
 * override the widget's base config; everything else is inherited.
 *
 * No existing store or schema changes. Rows are append-only; the latest rule
 * for the same (widgetId, scope, pathPattern) wins.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const widgetSettings = require('./widget-settings');

const SCOPES = ['exact', 'prefix', 'website', 'any'];
const SCOPE_RANK = { exact: 3, prefix: 2, website: 1, any: 0 };
const STRING_KEYS = ['brand', 'tagline', 'greeting', 'welcome', 'placeholder', 'sendLabel'];
const MAX_LEN = { brand: 40, tagline: 60, greeting: 300, welcome: 300, placeholder: 120, sendLabel: 40 };
const HEX = /^#[0-9a-fA-F]{6}$/;

function defaultPaths(dir) {
  const base = dir || path.join(__dirname, '..', 'data');
  return { file: path.join(base, 'page-styles.jsonl') };
}

function readJsonl(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const rows = [];
  for (const line of raw.split('\n')) {
    const text = line.trim();
    if (!text) continue;
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value)) rows.push(value);
    } catch {
      // Ignore a torn final line, as in the other JSONL stores.
    }
  }
  return rows;
}

/** Parse a URL without throwing. Returns null for unparseable input. */
function parseTarget(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return {
      host: u.hostname.toLowerCase(),
      path: u.pathname.replace(/\/+$/, '') || '/',
      origin: u.protocol + '//' + u.hostname.toLowerCase(),
    };
  } catch {
    return null;
  }
}

/** Port-insensitive, case-insensitive host match with subdomain support. */
function hostMatches(ruleHost, targetHost) {
  const a = String(ruleHost || '').toLowerCase();
  const b = String(targetHost || '').toLowerCase();
  if (!a || !b) return false;
  return b === a || b.endsWith('.' + a);
}

function normalizePattern(scope, pattern) {
  const raw = String(pattern || '').trim().slice(0, 500);
  if (scope === 'any') return '*';
  const target = parseTarget(raw);
  if (target) {
    if (scope === 'website') return target.host;
    return target.origin + (target.path === '/' ? '' : target.path);
  }
  // Allow bare hosts ("example.com") for website scope.
  if (scope === 'website') return raw.toLowerCase().replace(/:\d+$/, '');
  return raw;
}

function matches(rule, target) {
  const pattern = String(rule.pathPattern || '');
  if (rule.scope === 'any') return true;
  if (rule.scope === 'website') return hostMatches(pattern, target.host);
  const ruleTarget = parseTarget(pattern.charAt(0) === '/' ? 'http://placeholder' + pattern : pattern);
  if (!ruleTarget) return false;
  if (ruleTarget.host !== 'placeholder' && !hostMatches(ruleTarget.host, target.host)) return false;
  const rulePath = ruleTarget.path;
  if (rule.scope === 'exact') return target.path === rulePath;
  // prefix
  return target.path === rulePath || target.path.indexOf(rulePath === '/' ? '/' : rulePath + '/') === 0 || target.path.indexOf(rulePath) === 0;
}

function specificity(rule) {
  return (SCOPE_RANK[rule.scope] || 0) * 1000 + String(rule.pathPattern || '').length;
}

/** Drop fields that equal the widget defaults: only real changes remain. */
function migrateOverride(override) {
  if (!override || typeof override !== 'object') return {};
  const out = {};
  for (const key of Object.keys(override)) {
    const value = override[key];
    if (key === 'colors') {
      const colors = {};
      const input = value && typeof value === 'object' ? value : {};
      for (const ck of widgetSettings.COLOR_KEYS) {
        if (input[ck] && input[ck] !== widgetSettings.DEFAULTS.colors[ck]) colors[ck] = input[ck];
      }
      if (Object.keys(colors).length) out.colors = colors;
      continue;
    }
    if (widgetSettings.DEFAULTS[key] !== undefined && widgetSettings.DEFAULTS[key] === value) continue;
    out[key] = value;
  }
  return out;
}

/** Validate a partial override, keeping only well-formed fields. */
function sanitizeOverride(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'designOverride must be an object' };
  const out = {};
  for (const key of STRING_KEYS) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string') return { error: `${key} must be a string` };
    out[key] = input[key].trim().slice(0, MAX_LEN[key]);
  }
  if (input.position !== undefined) {
    if (widgetSettings.POSITIONS.indexOf(input.position) === -1) return { error: 'invalid position' };
    out.position = input.position;
  }
  if (input.theme !== undefined) {
    if (widgetSettings.THEMES.indexOf(input.theme) === -1) return { error: 'invalid theme' };
    out.theme = input.theme;
  }
  if (input.layout !== undefined) {
    if (widgetSettings.LAYOUTS.indexOf(input.layout) === -1) return { error: 'invalid layout' };
    out.layout = input.layout;
  }
  if (input.themeLock !== undefined) {
    if (widgetSettings.THEME_LOCKS.indexOf(input.themeLock) === -1) return { error: 'invalid themeLock' };
    out.themeLock = input.themeLock;
  }
  if (input.radius !== undefined && input.radius !== '') {
    const r = Number(input.radius);
    if (!Number.isFinite(r) || r < 0 || r > 24) return { error: 'radius must be 0-24' };
    out.radius = String(Math.round(r));
    out.shapeCustom = true;
  }
  if (input.colors !== undefined) {
    if (!input.colors || typeof input.colors !== 'object') return { error: 'colors must be an object' };
    const colors = {};
    for (const key of Object.keys(input.colors)) {
      if (widgetSettings.COLOR_KEYS.indexOf(key) === -1) continue;
      const value = input.colors[key];
      if (value === '') continue;
      if (typeof value !== 'string' || !HEX.test(value)) return { error: `colors.${key} must be #rrggbb` };
      colors[key] = value.toLowerCase();
    }
    if (Object.keys(colors).length) out.colors = colors;
  }
  return { value: out };
}

function publicRule(row) {
  return {
    id: row.id,
    widgetId: row.widgetId,
    pathPattern: row.pathPattern,
    scope: row.scope,
    designOverride: migrateOverride(row.designOverride),
    createdAt: row.createdAt,
  };
}

/** Latest rule per (widgetId, scope, pathPattern). */
function listRules(file, widgetId) {
  const latest = new Map();
  for (const row of readJsonl(file)) {
    if (widgetId && row.widgetId !== widgetId) continue;
    if (SCOPES.indexOf(row.scope) === -1) continue;
    latest.set(row.widgetId + '|' + row.scope + '|' + row.pathPattern, row);
  }
  return Array.from(latest.values()).map(publicRule);
}

function newId() {
  return 'ps_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

async function addRule(file, input, now) {
  if (!input || typeof input !== 'object') return { error: 'body must be an object' };
  if (typeof input.widgetId !== 'string' || !input.widgetId) return { error: 'widgetId is required' };
  if (SCOPES.indexOf(input.scope) === -1) return { error: 'scope must be exact, prefix, website or any' };
  const clean = sanitizeOverride(input.designOverride);
  if (clean.error) return { error: clean.error };
  if (!Object.keys(clean.value).length) return { error: 'designOverride has no valid changes' };
  const row = {
    id: newId(),
    widgetId: input.widgetId,
    pathPattern: normalizePattern(input.scope, input.pathPattern),
    scope: input.scope,
    designOverride: clean.value,
    createdAt: (now ? new Date(now) : new Date()).toISOString(),
  };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.appendFile(file, JSON.stringify(row) + '\n', 'utf8');
  return { rule: publicRule(row) };
}

/**
 * Resolve the most specific override for a URL.
 * Returns { url, matched, design, conflicts }.
 */
function resolvePageStyle(rules, url) {
  const target = parseTarget(url);
  if (!target) return { url: null, matched: null, design: {}, conflicts: [] };
  const matching = rules
    .filter((rule) => matches(rule, target))
    .sort((a, b) => specificity(b) - specificity(a) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const best = matching[0] || null;
  const conflicts = best
    ? matching.slice(1).filter((r) => JSON.stringify(migrateOverride(r.designOverride)) !== JSON.stringify(migrateOverride(best.designOverride)))
    : [];
  return {
    url: target.origin + target.path,
    matched: best,
    design: best ? migrateOverride(best.designOverride) : {},
    conflicts: conflicts.map(publicRule),
  };
}

module.exports = {
  SCOPES,
  defaultPaths,
  readJsonl,
  parseTarget,
  hostMatches,
  normalizePattern,
  migrateOverride,
  sanitizeOverride,
  publicRule,
  listRules,
  addRule,
  resolvePageStyle,
};

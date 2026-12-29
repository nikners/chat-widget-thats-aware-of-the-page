'use strict';

/**
 * Per-widget appearance settings (text, position, theme, colours).
 *
 * Additive store: data/widget-settings.jsonl, one row per save,
 * last-row-wins per widgetId. No existing widget row changes shape, and no
 * existing store is migrated. Older rows simply lack newer fields and fall
 * back to DEFAULTS.
 *
 * Settings only shape the embed snippet (data-* options the widget reads).
 * They never touch embed keys, ownership or analytics.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const snippet = require('./snippet');

const POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom'];
const THEMES = ['system', 'light', 'dark', 'contrast'];
const LAYOUTS = ['', 'pinned', 'poster', 'chat', 'mono', 'ledger'];
const THEME_LOCKS = ['none', 'light', 'dark'];
const COLOR_KEYS = ['background', 'accent', 'text', 'button', 'bubble'];
const HEX = /^#[0-9a-fA-F]{6}$/;

const DEFAULTS = {
  brand: 'BOLD',
  tagline: 'Page Assistant',
  greeting: '',
  welcome: '',
  placeholder: 'Ask about this page...',
  sendLabel: 'Send message',
  position: 'bottom-right',
  theme: 'system',
  colors: { background: '', accent: '', text: '', button: '', bubble: '' },
  // Per-theme colour groups. `colors` stays as a legacy alias for `light`.
  light: { background: '', accent: '', text: '', button: '', bubble: '' },
  dark: { background: '', accent: '', text: '', button: '', bubble: '' },
  contrast: { background: '', accent: '', text: '', button: '', bubble: '' },
  // Design hooks (opt-in; empty/false keeps the original widget).
  layout: '',
  shapeCustom: false,
  radius: '',
  offsetX: null,
  offsetY: null,
  themeLock: 'none',
};

function defaultPaths(dir) {
  const base = dir || path.join(__dirname, '..', 'data');
  return { settingsFile: path.join(base, 'widget-settings.jsonl') };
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

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Validate and normalise a settings payload. Returns { value } or { error }. */
function sanitize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'settings must be an object' };
  const value = {
    brand: text(input.brand, 40) || DEFAULTS.brand,
    tagline: text(input.tagline, 60) || DEFAULTS.tagline,
    greeting: text(input.greeting, 300),
    welcome: text(input.welcome, 300),
    placeholder: text(input.placeholder, 120) || DEFAULTS.placeholder,
    sendLabel: text(input.sendLabel, 40) || DEFAULTS.sendLabel,
    position: POSITIONS.indexOf(input.position) !== -1 ? input.position : DEFAULTS.position,
    theme: THEMES.indexOf(input.theme) !== -1 ? input.theme : DEFAULTS.theme,
    colors: { ...DEFAULTS.colors },
    layout: LAYOUTS.indexOf(input.layout) !== -1 ? input.layout : DEFAULTS.layout,
    shapeCustom: input.shapeCustom === true,
    radius: '',
    offsetX: null,
    offsetY: null,
    themeLock: THEME_LOCKS.indexOf(input.themeLock) !== -1 ? input.themeLock : DEFAULTS.themeLock,
  };
  // Radius only applies in custom-shape mode; a reset clears it.
  if (value.shapeCustom && input.radius !== undefined && input.radius !== '') {
    const r = Number(input.radius);
    if (!Number.isFinite(r) || r < 0 || r > 24) return { error: 'radius must be a number between 0 and 24' };
    value.radius = String(Math.round(r));
  }
  // Custom coordinates are clamped by the widget to the viewport; store ints.
  if (input.offsetX !== undefined && input.offsetX !== null && input.offsetX !== '') {
    const x = Number(input.offsetX);
    if (!Number.isFinite(x) || x < 0) return { error: 'offsetX must be a non-negative number' };
    value.offsetX = Math.round(x);
  }
  if (input.offsetY !== undefined && input.offsetY !== null && input.offsetY !== '') {
    const y = Number(input.offsetY);
    if (!Number.isFinite(y) || y < 0) return { error: 'offsetY must be a non-negative number' };
    value.offsetY = Math.round(y);
  }
  if (input.colors && typeof input.colors === 'object') {
    for (const key of COLOR_KEYS) {
      const raw = input.colors[key];
      if (raw === undefined || raw === '') continue;
      if (typeof raw !== 'string' || !HEX.test(raw)) return { error: `colors.${key} must be a #rrggbb colour` };
      value.colors[key] = raw.toLowerCase();
    }
  }
  // Per-theme palettes. Explicit light/dark win; otherwise migrate the legacy
  // flat colours into BOTH groups so the old single palette keeps working.
  value.light = { ...DEFAULTS.light };
  value.dark = { ...DEFAULTS.dark };
  value.contrast = { ...DEFAULTS.contrast };
  let hasThemeColors = false;
  for (const group of ['light', 'dark', 'contrast']) {
    if (!input[group] || typeof input[group] !== 'object') continue;
    hasThemeColors = true;
    for (const key of COLOR_KEYS) {
      const raw = input[group][key];
      if (raw === undefined || raw === '') continue;
      if (typeof raw !== 'string' || !HEX.test(raw)) return { error: `${group}.${key} must be a #rrggbb colour` };
      value[group][key] = raw.toLowerCase();
    }
  }
  // Legacy flat colours are the alias for light. Fill any missing light tokens
  // from them before mirroring light back, so an explicit partial light group
  // can never leave stale flat defaults behind.
  for (const key of COLOR_KEYS) {
    if (!value.light[key] && value.colors[key]) value.light[key] = value.colors[key];
  }
  if (!hasThemeColors) {
    value.light = { ...value.colors };
    value.dark = { ...value.colors };
    value.contrast = { ...value.colors };
  }
  value.colors = { ...value.light };
  return { value };
}

/** Latest settings for a widget, merged over defaults. */
function getSettings(file, widgetId) {
  let latest = null;
  for (const row of readJsonl(file)) {
    if (row.widgetId === widgetId && row.settings) latest = row;
  }
  if (!latest) return { ...DEFAULTS, colors: { ...DEFAULTS.colors }, light: { ...DEFAULTS.light }, dark: { ...DEFAULTS.dark }, contrast: { ...DEFAULTS.contrast } };
  const merged = {
    ...DEFAULTS, ...latest.settings,
    colors: { ...DEFAULTS.colors, ...(latest.settings.colors || {}) },
    light: { ...DEFAULTS.light, ...(latest.settings.colors || {}), ...(latest.settings.light || {}) },
    dark: { ...DEFAULTS.dark, ...(latest.settings.dark || latest.settings.colors || {}) },
    contrast: { ...DEFAULTS.contrast, ...(latest.settings.contrast || {}) },
  };
  merged.colors = { ...merged.light };
  return merged;
}

async function saveSettings(file, { widgetId, userId, settings, now }) {
  const clean = sanitize(settings);
  if (clean.error) return { error: clean.error };
  const row = {
    widgetId,
    userId,
    settings: clean.value,
    updatedAt: (now ? new Date(now) : new Date()).toISOString(),
  };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.appendFile(file, JSON.stringify(row) + '\n', 'utf8');
  return { row, settings: clean.value };
}

/** Settings as widget data-* attributes, used by the widget-specific embed route. */
function buildEmbedAttributes(settings, widgetId, embedKey) {
  const s = { ...DEFAULTS, ...(settings || {}) };
  const attrs = [
    ['data-widget-id', widgetId],
  ];
  if (embedKey) attrs.push(['data-embed-key', embedKey]);
  if (s.theme && s.theme !== 'system') attrs.push(['data-theme', s.theme]);
  if (s.greeting) attrs.push(['data-greeting', s.greeting]);
  if (s.welcome) attrs.push(['data-welcome', s.welcome]);
  if (s.brand) attrs.push(['data-brand', s.brand]);
  if (s.tagline) attrs.push(['data-tagline', s.tagline]);
  if (s.placeholder) attrs.push(['data-placeholder', s.placeholder]);
  if (s.sendLabel) attrs.push(['data-send-label', s.sendLabel]);
  if (s.position) attrs.push(['data-position', s.position]);
  if (s.position === 'custom') {
    if (s.offsetX !== null && s.offsetX !== undefined) attrs.push(['data-offset-x', s.offsetX]);
    if (s.offsetY !== null && s.offsetY !== undefined) attrs.push(['data-offset-y', s.offsetY]);
  }
  if (s.layout) attrs.push(['data-layout', s.layout]);
  if (s.shapeCustom && s.radius) attrs.push(['data-radius', s.radius]);
  if (s.themeLock && s.themeLock !== 'none') attrs.push(['data-theme-lock', s.themeLock]);
  const colors = s.colors || {};
  for (const key of COLOR_KEYS) {
    if (colors[key]) attrs.push(['data-color-' + key, colors[key]]);
  }
  // Always emit each per-theme palette so the widget never has to guess or
  // cross-wire a theme group with the legacy flat colours.
  for (const group of ['light', 'dark', 'contrast']) {
    const palette = s[group] || {};
    for (const key of COLOR_KEYS) {
      if (palette[key]) attrs.push(['data-color-' + group + '-' + key, palette[key]]);
    }
  }
  return attrs;
}

/** Copy-ready embed snippet reflecting the saved settings. */
function buildSnippet(settings, apiBase, widgetId, embedKey) {
  // The embed route resolves the saved settings for this widget id, so the
  // snippet itself is just the widget-specific embed script tag.
  return snippet.buildEmbed(apiBase, widgetId);
}

module.exports = {
  DEFAULTS,
  POSITIONS,
  THEMES,
  LAYOUTS,
  THEME_LOCKS,
  COLOR_KEYS,
  defaultPaths,
  sanitize,
  getSettings,
  saveSettings,
  buildSnippet,
  buildEmbedAttributes,
  readJsonl,
};

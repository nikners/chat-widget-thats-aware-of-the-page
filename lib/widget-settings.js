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
const ui = require('./ui');

const POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const THEMES = ['system', 'light', 'dark', 'contrast'];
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
  };
  if (input.colors && typeof input.colors === 'object') {
    for (const key of COLOR_KEYS) {
      const raw = input.colors[key];
      if (raw === undefined || raw === '') continue;
      if (typeof raw !== 'string' || !HEX.test(raw)) return { error: `colors.${key} must be a #rrggbb colour` };
      value.colors[key] = raw.toLowerCase();
    }
  }
  return { value };
}

/** Latest settings for a widget, merged over defaults. */
function getSettings(file, widgetId) {
  let latest = null;
  for (const row of readJsonl(file)) {
    if (row.widgetId === widgetId && row.settings) latest = row;
  }
  if (!latest) return { ...DEFAULTS, colors: { ...DEFAULTS.colors } };
  const merged = { ...DEFAULTS, ...latest.settings, colors: { ...DEFAULTS.colors, ...(latest.settings.colors || {}) } };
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

/** Copy-ready embed snippet reflecting the saved settings. */
function buildSnippet(settings, apiBase, widgetId, embedKey) {
  const s = { ...DEFAULTS, ...(settings || {}) };
  const base = String(apiBase || '').replace(/\/+$/, '');
  const attrs = [
    `src="${ui.esc(base + '/widget.js')}"`,
    `data-widget-id="${ui.esc(widgetId)}"`,
    `data-embed-key="${ui.esc(embedKey || 'ROTATE_TO_GET_KEY')}"`,
  ];
  if (s.theme && s.theme !== 'system') attrs.push(`data-theme="${ui.esc(s.theme)}"`);
  if (s.greeting) attrs.push(`data-greeting="${ui.esc(s.greeting)}"`);
  if (s.welcome) attrs.push(`data-welcome="${ui.esc(s.welcome)}"`);
  if (s.brand) attrs.push(`data-brand="${ui.esc(s.brand)}"`);
  if (s.tagline) attrs.push(`data-tagline="${ui.esc(s.tagline)}"`);
  if (s.placeholder) attrs.push(`data-placeholder="${ui.esc(s.placeholder)}"`);
  if (s.sendLabel) attrs.push(`data-send-label="${ui.esc(s.sendLabel)}"`);
  if (s.position) attrs.push(`data-position="${ui.esc(s.position)}"`);
  const colors = s.colors || {};
  for (const key of COLOR_KEYS) {
    if (colors[key]) attrs.push(`data-color-${key}="${ui.esc(colors[key])}"`);
  }
  return '<script ' + attrs.join('\n        ') + '></scr' + 'ipt>';
}

module.exports = {
  DEFAULTS,
  POSITIONS,
  THEMES,
  COLOR_KEYS,
  defaultPaths,
  sanitize,
  getSettings,
  saveSettings,
  buildSnippet,
  readJsonl,
};

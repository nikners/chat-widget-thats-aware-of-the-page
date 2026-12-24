'use strict';

/**
 * Widget templates and a personal library, stored as append-only JSONL.
 *
 * Deliberately additive: no existing store changes shape. A claim row records
 * {userId, templateId, widgetId, claimedAt, appliedAt}; reads resolve
 * last-row-wins per (userId, templateId). Claiming twice is a no-op, so the UI
 * can show "In library" instead of duplicating rows.
 *
 * Templates are presets for the *embed snippet* (greeting, starter prompts and
 * widget theme). They never modify widget rows or embed keys: keys stay hashed
 * server-side and are shown once on rotation, as before.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const snippet = require('./snippet');

const WIDGET_ID_RE = /^w_[0-9a-f]{24}$/;

/** Built-in catalog. Static on purpose: no DB, no remote fetch, no secrets. */
const CATALOG = [
  {
    id: 'support-desk',
    name: 'Ocean',
    palette: 'Ocean',
    design: { layout: 'chat', radius: '12' },
    category: 'Support',
    summary: 'Direct, helpful first reply for help centres and support pages.',
    theme: 'dark',
    greeting: 'Need a hand? Ask me anything about this page.',
    prompts: ['Where do I start?', 'How much does it cost?', 'How do I contact support?', 'Summarise this page'],
    colors: { background: '#F2F7FA', accent: '#2F6F8F', text: '#14303D', button: '#2F6F8F', bubble: '#E3EEF4' },
    preview: { tone: 'light', accent: '#2F6F8F', label: 'Ocean' },
  },
  {
    id: 'product-guide',
    name: 'Forest',
    palette: 'Forest',
    design: { layout: 'pinned', radius: '8' },
    category: 'Commerce',
    summary: 'Answer price, specification and delivery questions on product pages.',
    theme: 'light',
    greeting: 'Questions about this product? I can help.',
    prompts: ['What is the price?', 'What are the key specs?', 'Is it in stock?', 'What is the warranty?'],
    colors: { background: '#F3F7F1', accent: '#3F7048', text: '#1E3322', button: '#3F7048', bubble: '#E5EFE2' },
    preview: { tone: 'light', accent: '#3F7048', label: 'Forest' },
  },
  {
    id: 'docs-companion',
    name: 'Mono',
    palette: 'Mono',
    design: { layout: 'mono', radius: '4' },
    category: 'Documentation',
    summary: 'High-contrast companion for technical docs and reference pages.',
    theme: 'contrast',
    greeting: 'Looking for an answer in these docs?',
    prompts: ['Summarise this section', 'Show an example', 'What are the requirements?', 'Where do I configure this?'],
    colors: { background: '#F6F6F5', accent: '#3A3A38', text: '#1C1C1A', button: '#3A3A38', bubble: '#EBEBE8' },
    preview: { tone: 'light', accent: '#3A3A38', label: 'Mono' },
  },
  {
    id: 'article-explainer',
    name: 'Sunset',
    palette: 'Sunset',
    design: { layout: 'poster', radius: '18' },
    category: 'Publishing',
    summary: 'Invites readers to ask for a quick take on long-form articles.',
    theme: 'dark',
    greeting: 'Want a quick take on this article?',
    prompts: ['Summarise the key points', 'What is the author’s verdict?', 'What are the trade-offs?', 'Explain a term'],
    colors: { background: '#FBF3EE', accent: '#B4552F', text: '#3A2318', button: '#B4552F', bubble: '#F6E4D9' },
    preview: { tone: 'light', accent: '#B4552F', label: 'Sunset' },
  },
  {
    id: 'accessibility-first',
    name: 'Midnight',
    palette: 'Midnight',
    design: { layout: 'ledger', radius: '10' },
    category: 'Accessibility',
    summary: 'Maximum contrast and plain prompts for inclusive pages.',
    theme: 'contrast',
    greeting: 'Ask me to explain anything on this page.',
    prompts: ['Read this page simply', 'What is the main idea?', 'List the key facts', 'How do I use this?'],
    colors: { background: '#ECEEF6', accent: '#2E3E77', text: '#141B33', button: '#2E3E77', bubble: '#DDE2F1' },
    preview: { tone: 'dark', accent: '#2E3E77', label: 'Midnight' },
  },
  {
    id: 'quick-start',
    name: 'Meadow',
    palette: 'Meadow',
    design: { layout: 'chat', radius: '16' },
    category: 'General',
    summary: 'A friendly, low-commitment greeting for landing and onboarding pages.',
    theme: 'light',
    greeting: 'Hi! What would you like to know?',
    prompts: ['What does this page do?', 'How do I get started?', 'What does it cost?', 'Is there a demo?'],
    colors: { background: '#F1F7EE', accent: '#5E8C5A', text: '#22331F', button: '#5E8C5A', bubble: '#E3EFDC' },
    preview: { tone: 'light', accent: '#5E8C5A', label: 'Meadow' },
  },
];

/**
 * Layout presets. Same claim rows and same idempotent claim path as colour
 * templates, so no new store and no schema change: a layout is just another
 * templateId in template-claims.jsonl.
 */
const LAYOUTS = [
  {
    id: 'layout-split',
    kind: 'layout',
    name: 'Split stage',
    category: 'Layout',
    design: { layout: 'pinned' },
    summary: 'Host content on the left, assistant panel on the right. The default product view.',
    theme: 'dark',
    greeting: 'Ask about anything on this page.',
    prompts: ['Summarise this page', 'What are the key specs?', 'Is it in stock?', 'What is the warranty?'],
    preview: { tone: 'dark', accent: '#78DC91', label: 'Split' },
  },
  {
    id: 'layout-focus',
    kind: 'layout',
    name: 'Focus column',
    category: 'Layout',
    design: { layout: 'chat' },
    summary: 'A single centered reading column with the assistant docked below the content.',
    theme: 'light',
    greeting: 'What would you like to know about this page?',
    prompts: ['Summarise this page', 'Explain a term', 'What matters most?', 'Give me an example'],
    preview: { tone: 'light', accent: '#456F50', label: 'Focus' },
  },
  {
    id: 'layout-editorial',
    kind: 'layout',
    name: 'Editorial margin',
    category: 'Layout',
    design: { layout: 'poster' },
    summary: 'Wide editorial body with a narrow assistant margin, like a printed sidebar note.',
    theme: 'light',
    greeting: 'Need a note on this section?',
    prompts: ['What does this mean?', 'Summarise the section', 'Who is this for?', 'What changed?'],
    preview: { tone: 'light', accent: '#729F78', label: 'Editorial' },
  },
  {
    id: 'layout-immersive',
    kind: 'layout',
    name: 'Immersive panel',
    category: 'Layout',
    design: { layout: 'ledger' },
    summary: 'Full-height assistant panel over a dimmed page, for deep conversations.',
    theme: 'contrast',
    greeting: 'Ask freely. I can read the whole page.',
    prompts: ['Summarise everything', 'Compare the options', 'What is missing?', 'Explain step by step'],
    preview: { tone: 'contrast', accent: '#A5EAB3', label: 'Immersive' },
  },
];

function find(templateId) {
  return CATALOG.find((t) => t.id === templateId) || LAYOUTS.find((t) => t.id === templateId) || null;
}

function catalog(kind) {
  return kind === 'layout' ? LAYOUTS : CATALOG;
}

function defaultPaths(dir) {
  const base = dir || path.join(__dirname, '..', 'data');
  return { claimsFile: path.join(base, 'template-claims.jsonl') };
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
      // A torn last line from a crash is ignored, as in the other stores.
    }
  }
  return rows;
}

/** Latest claim row per template for a user. */
function listClaims(file, userId) {
  const out = new Map();
  for (const row of readJsonl(file)) {
    if (row.userId !== userId || !find(row.templateId)) continue;
    out.set(row.templateId, {
      templateId: row.templateId,
      widgetId: row.widgetId || null,
      claimedAt: row.claimedAt || null,
      appliedAt: row.appliedAt || null,
    });
  }
  return out;
}

/** Idempotent one-time claim. Returns the existing row on repeats. */
async function claim(userId, templateId, file, now) {
  if (!find(templateId)) return { error: 'unknown template' };
  if (typeof userId !== 'string' || !userId) return { error: 'userId is required' };
  const existing = listClaims(file, userId).get(templateId);
  if (existing) return { record: existing, alreadyClaimed: true };
  const record = {
    userId,
    templateId,
    widgetId: null,
    claimedAt: (now ? new Date(now) : new Date()).toISOString(),
    appliedAt: null,
  };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.appendFile(file, JSON.stringify(record) + '\n', 'utf8');
  return { record, alreadyClaimed: false };
}

/**
 * Record that a claimed template was applied to one of the user's widgets.
 * Does not change the widget row. The caller has already checked ownership.
 */
async function apply(userId, templateId, widgetId, file, now) {
  if (!find(templateId)) return { error: 'unknown template' };
  if (typeof widgetId !== 'string' || !WIDGET_ID_RE.test(widgetId)) return { error: 'invalid widget id' };
  const claimed = listClaims(file, userId).get(templateId);
  if (!claimed) return { error: 'claim the template first' };
  const record = {
    userId,
    templateId,
    widgetId,
    claimedAt: claimed.claimedAt,
    appliedAt: (now ? new Date(now) : new Date()).toISOString(),
  };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.appendFile(file, JSON.stringify(record) + '\n', 'utf8');
  return { record };
}

/**
 * Build the copy-ready snippet for a template. The embed key is a secret and
 * cannot be read back; pass the placeholder the dashboard uses until a key is
 * rotated, or a key the caller just received.
 */
function buildSnippet(template, apiBase, widgetId, embedKey) {
  if (!template) return '';
  return snippet.build(apiBase, [
    ['data-widget-id', widgetId],
    ['data-embed-key', embedKey || 'ROTATE_TO_GET_KEY'],
    ['data-theme', template.theme],
    ['data-greeting', template.greeting],
    ['data-prompts', template.prompts.join(',')],
  ]);
}

module.exports = {
  CATALOG,
  LAYOUTS,
  WIDGET_ID_RE,
  find,
  catalog,
  defaultPaths,
  readJsonl,
  listClaims,
  claim,
  apply,
  buildSnippet,
};

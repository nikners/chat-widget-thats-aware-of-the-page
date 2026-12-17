'use strict';

/**
 * Minimal .env loader. Zero dependencies, so we read and parse the file ourselves.
 *
 * Handles the things a hand-written parser actually trips over:
 *   - UTF-8 BOM at the start of the file (Windows editors add this)
 *   - CRLF vs LF line endings
 *   - quoted values, with escaped quotes inside them
 *   - blank lines and `#` comments
 *
 * Real environment variables always win over .env, so `PORT=4000 node server.js`
 * behaves the way anyone would expect.
 */

const fs = require('node:fs');
const path = require('node:path');

function parse(text) {
  const out = {};

  // Strip a UTF-8 BOM if present, otherwise the first key never matches.
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    if (!key) continue;

    let value = line.slice(eq + 1).trim();

    // Unwrap single or double quotes, honouring \" inside a double-quoted value.
    if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') {
      value = value.slice(1, -1).replace(/\\"/g, '"');
    } else if (value.length >= 2 && value[0] === "'" && value[value.length - 1] === "'") {
      value = value.slice(1, -1);
    } else {
      // An unquoted value ends at an inline comment: PORT=3000 # dev port
      const hash = value.indexOf(' #');
      if (hash !== -1) value = value.slice(0, hash).trim();
    }

    // A key with an empty value is treated as absent, so a blank GEMINI_API_KEY
    // in .env does not shadow a real value passed via the environment, and a
    // blank PORT falls through to the default rather than becoming NaN.
    if (value === '') continue;

    out[key] = value;
  }

  return out;
}

function loadEnv(dir = path.resolve(__dirname, '..')) {
  const file = path.join(dir, '.env');
  let parsed = {};
  let found = false;

  try {
    parsed = parse(fs.readFileSync(file, 'utf8'));
    found = true;
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn(`[env] could not read ${file}: ${err.message}`);
    }
  }

  // Real environment variables win over .env, so CI and shell overrides work.
  // The check must treat an EMPTY variable as "deliberately unset": someone
  // exporting GEMINI_API_KEY="" wants no key, not the .env one. Testing for
  // undefined alone would let the .env value silently win.
  for (const [k, v] of Object.entries(parsed)) {
    const existing = process.env[k];
    if (existing === undefined || existing === '') process.env[k] = v;
  }

  return { file, found, keys: Object.keys(parsed) };
}

module.exports = { loadEnv, parse };

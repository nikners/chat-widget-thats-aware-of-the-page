'use strict';

/**
 * Ensure a local secret exists on disk, generating it once.
 *
 * Used by start.bat so a double-click start has a usable admin token and a
 * stable analytics HMAC secret without any secret being committed. Files are
 * written to the project root and are gitignored:
 *   .admin-token        admin token for /admin/* and widget registration
 *   .analytics-secret   HMAC secret so session/page hashes survive restarts
 *
 * Usage: node scripts/ensure-local-secrets.js admin|hmac
 * Output (one line): "GENERATED <value>" or "REUSED <value>"
 *
 * Values from the environment or .env always take precedence: start.bat only
 * calls this when the variable is unset.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const KINDS = {
  admin: { file: '.admin-token', bytes: 24 },
  hmac: { file: '.analytics-secret', bytes: 32 },
};

const kind = process.argv[2];
const spec = KINDS[kind];
if (!spec) {
  console.error('usage: node scripts/ensure-local-secrets.js admin|hmac');
  process.exit(2);
}

const target = path.join(__dirname, '..', spec.file);

let value = '';
try {
  value = fs.readFileSync(target, 'utf8').trim();
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

if (value) {
  process.stdout.write(`REUSED ${value}`);
} else {
  value = crypto.randomBytes(spec.bytes).toString('hex');
  // mode is best-effort on Windows; the file is gitignored either way.
  fs.writeFileSync(target, value + '\n', { encoding: 'utf8', mode: 0o600 });
  process.stdout.write(`GENERATED ${value}`);
}

'use strict';

/**
 * Generate web/src/styles.css from the server design system so the React
 * public pages share the exact tokens and editorial rules as lib/ui.js and
 * lib/marketing.js. Run automatically before `npm run build:web`.
 */

const fs = require('node:fs');
const path = require('node:path');
const ui = require('../lib/ui');
const marketing = require('../lib/marketing');

const header = `/* Generated from lib/ui.js + lib/marketing.js. Do not edit by hand.
   Regenerate with: npm run build:web:css */\n`;

const out = path.join(__dirname, '..', 'web', 'src', 'styles.css');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, header + ui.TOKENS + ui.BASE + ui.COMPONENTS + marketing.LAND_CSS, 'utf8');
console.log(`[web] wrote ${path.relative(process.cwd(), out)} (${fs.statSync(out).size} bytes)`);

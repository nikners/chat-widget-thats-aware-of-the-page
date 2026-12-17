'use strict';

/**
 * Static file server for the demo pages, on a DIFFERENT PORT from the backend.
 *
 * This is the point of the whole arrangement: the widget script is served from
 * :3000 while the pages that embed it are served from :8080. That makes the
 * browser treat it as a genuine cross-origin embed and exercise the CORS
 * headers, which is what the "embeddable on any website" requirement is really
 * asking you to prove. Serving both from one port would hide any mistake.
 *
 *   http://localhost:8080/            index
 *   http://localhost:8080/product.html
 *   http://localhost:8080/article.html
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const { loadEnv } = require('./lib/env');

// Without this, DEMO_PORT in .env was ignored and the demo server always
// started on 8080, which silently collides when a second copy of the project
// is running.
loadEnv(__dirname);

// Validated for the same reason as server.js: a blank value would become NaN.
function num(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const PORT = num(process.env.DEMO_PORT, 8080);
const HOST = process.env.DEMO_HOST || '127.0.0.1';
const DEMO_DIR = path.join(__dirname, 'public', 'demo');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const PAGES = [
  { file: 'product.html', label: 'Shopping page (product with specs, price, reviews)' },
  { file: 'article.html', label: 'Article page (long-form content to summarise)' },
];

/* Compressed copies are cached per file + mtime: brotli at quality 11 costs
   real CPU, so it must not run per request. A content change moves the mtime
   and rebuilds both encodings and the validator. */
const compressCache = new Map();

function compressedFor(requested, stat) {
  const key = `${requested}:${stat.mtimeMs}`;
  const hit = compressCache.get(key);
  if (hit) return hit;
  const raw = fs.readFileSync(requested);
  const entry = {
    raw,
    br: zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }),
    gzip: zlib.gzipSync(raw, { level: 9 }),
    etag: `"${stat.mtimeMs.toString(36)}-${stat.size.toString(36)}"`,
  };
  // Keep the map from growing with every touched file.
  if (compressCache.size > 64) compressCache.clear();
  compressCache.set(key, entry);
  return entry;
}

function sendIndex(req, res) {
  const items = PAGES.map((p) =>
    `<li><a href="/${p.file}">${p.file}</a> &mdash; ${escapeHtml(p.label)}</a></li>`,
  ).join('\n        ');

  const body = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Page-Aware Chat Widget &mdash; demo pages</title>
  <style>
    body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; max-width: 640px; margin: 4rem auto; padding: 0 1.5rem; line-height: 1.6; color: #16181d; }
    h1 { font-size: 1.5rem; }
    ul { padding-left: 1.2rem; }
    li { margin-bottom: 0.5rem; }
    code { background: #f1f2f6; padding: 0.1rem 0.35rem; border-radius: 4px; font-size: 0.9em; }
    .note { background: #eef2ff; border-left: 3px solid #4338ca; padding: 0.9rem 1.1rem; border-radius: 0 8px 8px 0; }
  </style>
</head>
<body>
  <h1>Page-Aware Chat Widget</h1>
  <p>These pages are served from port 8080 while the widget script is served from port 3000,
     so every load is a real cross-origin embed.</p>
  <ul>
        ${items}
  </ul>
  <p class="note">Open either page and use the chat button in the bottom corner. Ask something about the page,
     or ask about something that is <em>not</em> on it, to see how the model handles both.</p>
  <p>Back to the <a href="http://localhost:3000/health">backend health check</a>.</p>
</body>
</html>`;

  const etag = `"index-${Buffer.byteLength(body).toString(36)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME['.html'],
    'Content-Length': Buffer.byteLength(body),
    ETag: etag,
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    sendIndex(req, res);
    return;
  }

  // Resolve inside DEMO_DIR only. Without this check, a path like
  // /../../.env would serve the API key to anyone who asked.
  const requested = path.resolve(DEMO_DIR, `.${pathname}`);
  const withinDemo = requested === DEMO_DIR || requested.startsWith(DEMO_DIR + path.sep);
  if (!withinDemo) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
    console.warn(`[demo] blocked traversal attempt: ${pathname}`);
    return;
  }

  fs.stat(requested, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end(`Not found: ${pathname}`);
      return;
    }

    const type = MIME[path.extname(requested).toLowerCase()] || 'application/octet-stream';
    const assets = compressedFor(requested, stat);

    if (req.headers['if-none-match'] === assets.etag) {
      res.writeHead(304, { ETag: assets.etag, Vary: 'Accept-Encoding' });
      res.end();
      return;
    }

    const accept = String(req.headers['accept-encoding'] || '').toLowerCase();
    let body = assets.raw;
    let encoding = '';
    if (accept.includes('br')) {
      body = assets.br;
      encoding = 'br';
    } else if (accept.includes('gzip')) {
      body = assets.gzip;
      encoding = 'gzip';
    }

    const headers = {
      'Content-Type': type,
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      ETag: assets.etag,
      Vary: 'Accept-Encoding',
    };
    if (encoding) headers['Content-Encoding'] = encoding;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(body);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[demo] serving ${DEMO_DIR}`);
  console.log(`[demo] http://${HOST}:${PORT}/`);
  PAGES.forEach((p) => console.log(`[demo]   http://${HOST}:${PORT}/${p.file}`));
  console.log('[demo] the widget script is served cross-origin from port 3000');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n[demo] ${signal} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2_000).unref();
  });
}

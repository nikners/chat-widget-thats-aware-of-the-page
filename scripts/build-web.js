'use strict';

/**
 * Build the public React pages into public/app with esbuild.
 *
 * The output is committed so the Node server serves it with no build step at
 * runtime (keeps the app offline-friendly and dependency-free in production).
 * Run: npm run build:web
 */

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'app');

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'web', 'src', 'main.jsx')],
    outdir: path.join(OUT, 'assets'),
    bundle: true,
    minify: true,
    format: 'esm',
    splitting: false,
    entryNames: 'app',
    assetNames: 'asset',
    jsx: 'automatic',
    loader: { '.jsx': 'jsx' },
    define: { 'process.env.NODE_ENV': '"production"' },
    metafile: true,
    logLevel: 'info',
  });

  const outputs = Object.keys(result.metafile.outputs);
  const toUrl = (p) => '/' + p.replace(/\\/g, '/').replace(/^public\//, '');
  const js = outputs.find((p) => p.endsWith('.js'));
  const css = outputs.find((p) => p.endsWith('.css'));

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page-aware chat widget</title>
<script>
  // Replaced by server.js at request time so the public pages know the
  // configured demo/API URLs.
  window.__APP_CONFIG__ = { demoUrl: "__DEMO_URL__", apiBase: "__API_BASE__" };
</script>
${css ? `<link rel="stylesheet" href="${toUrl(css)}">` : ''}
</head>
<body>
<div id="root"></div>
<script type="module" src="${toUrl(js)}"></script>
</body>
</html>
`;
  fs.writeFileSync(path.join(OUT, 'index.html'), html, 'utf8');
  console.log(`[web] built ${toUrl(js)}${css ? ' + ' + toUrl(css) : ''} -> public/app/index.html`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

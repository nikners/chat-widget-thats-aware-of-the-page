'use strict';

/**
 * Admin analytics page, settings page and their access gate.
 *
 * Kept dependency-free and separate from server.js so the gate can be
 * unit-tested without starting a listener. Both pages are single HTML documents
 * with inline CSS/JS that fetch /admin/trace and /metrics; no third-party asset
 * is loaded, which keeps the "zero dependencies" promise and avoids leaking the
 * dashboard to an external CDN. The font stack names JetBrains Mono first but
 * degrades to the platform monospace, so nothing render-blocks offline.
 *
 * Access is local-only by default: a request from any non-loopback address is
 * refused unless ADMIN_ALLOW_NONLOCAL is set or a matching ADMIN_TOKEN is
 * supplied. The token is compared in constant time to avoid a timing oracle.
 */

const LOCAL_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Normalise an IPv4-mapped IPv6 address so ::ffff:127.0.0.1 counts as local. */
function normalizeIp(ip) {
  const value = String(ip || '').trim().toLowerCase();
  if (value.startsWith('::ffff:')) return value.slice(7);
  return value;
}

function isLocalIp(ip) {
  return LOCAL_IPS.has(normalizeIp(ip));
}

/** Constant-time string comparison (both sides hashed to equal length). */
function safeEqual(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

/**
 * Decide whether an admin request may proceed.
 *
 * @param {{ip: string, token?: string, providedToken?: string, allowNonLocal?: boolean}} args
 * @returns {{ok: boolean, status: number, reason: string}}
 */
function authorize({ ip, token, providedToken, allowNonLocal } = {}) {
  if (token) {
    return safeEqual(providedToken, token)
      ? { ok: true, status: 200, reason: 'token' }
      : { ok: false, status: 403, reason: 'bad token' };
  }
  if (allowNonLocal) return { ok: true, status: 200, reason: 'allow-nonlocal' };
  return isLocalIp(ip)
    ? { ok: true, status: 200, reason: 'local' }
    : { ok: false, status: 403, reason: 'not local' };
}

/** Read the token from the header or the query string. */
function providedToken(req, url) {
  const header = req.headers['x-admin-token'];
  if (typeof header === 'string' && header) return header;
  return (url && url.searchParams.get('token')) || '';
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>widget-admin &mdash; analytics</title>
<style>
  :root {
    color-scheme: light;
    --bg: #EAF1E8;
    --panel: #F4F7F1;
    --frame: #CBD9C9;
    --title: #456F50;
    --text: #193D29;
    --muted: #566A59;
    --good: #456F50;
    --bad: #A23B2E;
    --warn: #8A5A13;
    --neutral: #3A6B82;
    --track: #DCE8DA;
    --shadow: rgba(25,61,41,.10);
  }
  * { box-sizing: border-box; }
  html, body { background: var(--bg); }
  body {
    margin: 0; padding: 24px;
    color: var(--text);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 14px; line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  code, .mono, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
  button, input { font: inherit; color: inherit; }
  :focus-visible { outline: 2px solid var(--title); outline-offset: 2px; }

  /* --- header --- */
  .hdr { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
  .prompt { color: var(--title); font-weight: 700; font-size: 15px; }
  .hdr-right { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
  .pill { border: 1px solid currentColor; padding: 2px 8px; font-size: 12px; letter-spacing: .04em; white-space: nowrap; }
  .pill.clear { color: var(--good); }
  .pill.warn { color: var(--warn); }
  .pill.bad { color: var(--bad); }
  .updated { color: var(--muted); font-size: 12px; white-space: nowrap; }
  .live { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--muted); }
  .live input { width: 18px; height: 18px; accent-color: var(--title); }
  .btn {
    background: transparent; color: var(--title); border: 1px solid var(--frame);
    padding: 0 12px; min-height: 44px; cursor: pointer; text-decoration: none;
    display: inline-flex; align-items: center;
  }
  .btn:hover { border-color: var(--title); }

  /* --- panels --- */
  .row { display: flex; flex-wrap: wrap; gap: 24px; margin-bottom: 24px; }
  .panel {
    position: relative; background: var(--panel);
    border: 1px solid var(--frame); border-radius: 10px; box-shadow: 0 1px 3px var(--shadow);
    padding: 22px 22px 20px; min-width: 0;
  }
  .panel > h2 {
    position: absolute; top: -9px; left: 0; margin: 0;
    padding: 0 8px; background: var(--bg);
    color: var(--title); font-size: 12px; font-weight: 700;
    letter-spacing: .1em; text-transform: uppercase; white-space: nowrap;
  }
  .kpi { flex: 1 1 280px; min-height: 210px; }
  .wide { flex: 3 1 560px; min-height: 190px; }
  .pages { flex: 2 1 380px; min-height: 190px; }
  .full { flex: 1 1 100%; min-height: 160px; }
  .big { font-size: 56px; font-weight: 700; line-height: 1.05; margin: 8px 0 10px; }
  .sub { color: var(--muted); font-size: 12px; }
  .sub b { color: var(--text); font-weight: 700; }
  .flash { animation: flash 120ms ease-out; }
  @keyframes flash { from { color: #729F78; } to { color: inherit; } }
  @media (prefers-reduced-motion: reduce) { .flash { animation: none; } }

  /* --- bars --- */
  .bar { display: flex; gap: 1px; height: 18px; margin: 8px 0 6px; }
  .cell { width: 100%; height: 18px; background: var(--track); }
  .axis { display: flex; justify-content: space-between; color: var(--muted); font-size: 11px; }
  .legend { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); font-size: 11px; margin-top: 6px; }
  .dot { display: inline-block; width: 8px; height: 8px; margin-right: 4px; vertical-align: 1px; }
  .dot.good { background: var(--good); }
  .dot.bad { background: var(--bad); }
  .dot.warn { background: var(--warn); }
  .dot.neutral { background: var(--neutral); }
  .dot.grey { background: var(--muted); }
  .note { color: var(--warn); font-size: 12px; margin-top: 4px; }

  /* --- sparkline --- */
  .spark { display: flex; align-items: flex-end; gap: 2px; height: 56px; margin: 8px 0 4px; }
  .spark span { font-size: 32px; line-height: 56px; color: var(--neutral); }
  .spark span.newest { color: var(--text); }
  .spark span.err { color: var(--bad); }
  .hidden { display: none; }

  /* --- tables --- */
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--frame); white-space: nowrap; }
  th { color: var(--muted); font-weight: 700; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
  .panel.dashed > h2 { border-bottom: 1px dashed var(--frame); }
  td.id { color: var(--neutral); }
  .empty { color: var(--muted); }
  .page-row { margin-bottom: 8px; }
  .page-line { display: flex; align-items: baseline; gap: 8px; }
  .host { color: var(--muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .seen { margin-left: auto; color: var(--muted); white-space: nowrap; }
  .page-row .bar { height: 10px; margin: 2px 0 0; }
  .page-row .cell { height: 10px; }
</style>
</head>
<body>
  <div class="hdr">
    <div class="prompt">Platform admin &middot; analytics</div>
    <div class="hdr-right">
      <span class="pill clear" id="pill">&#9679; ALL CLEAR</span>
      <span class="updated" id="updated">updated &mdash;</span>
      <label class="live"><input type="checkbox" id="live" checked> live</label>
      <a class="btn" href="/dashboard">customer dashboard</a>
      <a class="btn" href="/admin/settings">settings</a>
    </div>
  </div>

  <div class="row">
    <section class="panel kpi">
      <h2>Conversations</h2>
      <div class="big" id="conv">-</div>
      <div class="bar" id="conv-bar" aria-hidden="true"></div>
      <div class="sub">done <b id="conv-ok">-</b> &nbsp; failed <b id="conv-fail">-</b> &nbsp; sessions <b id="sessions">-</b></div>
    </section>

    <section class="panel kpi">
      <h2>Response Time</h2>
      <div class="big" id="rt">-</div>
      <div class="bar" id="rt-bar" aria-hidden="true"></div>
      <div class="axis"><span>0</span><span>2s</span></div>
      <div class="sub">max <b id="rt-max">-</b> &nbsp; samples <b id="rt-n">-</b></div>
    </section>

    <section class="panel kpi">
      <h2>Feedback</h2>
      <div class="big" id="fb">-</div>
      <div class="bar" id="fb-bar" aria-hidden="true"></div>
      <div class="sub">up <b id="fb-up">-</b> &nbsp; down <b id="fb-down">-</b> &nbsp; received <b id="fb-n">-</b></div>
      <div class="note hidden" id="fb-note">1 vote</div>
    </section>

    <section class="panel kpi">
      <h2>Requests</h2>
      <div class="big" id="req">-</div>
      <div class="bar" id="req-bar" aria-hidden="true"></div>
      <div class="sub">ok <b id="req-ok">-</b> &nbsp; 5xx <b id="req-5xx">-</b> &nbsp; blocked <b id="origins">-</b></div>
    </section>
  </div>

  <div class="row">
    <section class="panel wide hidden" id="spark-panel">
      <h2>Requests / Min &middot; Last 30 Min</h2>
      <div class="spark" id="spark" aria-hidden="true"></div>
      <div class="axis"><span>-30m</span><span>-15m</span><span>now</span></div>
    </section>

    <section class="panel pages">
      <h2>Active Pages</h2>
      <div id="pages"></div>
    </section>
  </div>

  <div class="row">
    <section class="panel full dashed">
      <h2>Recent Requests</h2>
      <div class="scroll">
        <table>
          <thead><tr><th>Request id</th><th>Route</th><th>Status</th><th>ms</th></tr></thead>
          <tbody id="trace"></tbody>
        </table>
      </div>
    </section>
  </div>

<script>
(function () {
  'use strict';

  /* Tunable thresholds (ms) for the response-time bar colour. */
  var RT_GOOD_MS = 1000;
  var RT_WARN_MS = 3000;
  var RT_SCALE_MS = 2000;
  var CELLS = 24;

  var prev = {};
  var timer = null;
  var reduce = false;
  try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { reduce = false; }

  function setText(id, value) {
    var el = document.getElementById(id);
    if (!el) return;
    var next = String(value);
    if (prev[id] !== next) {
      prev[id] = next;
      if (!reduce) {
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }
    }
    el.textContent = next;
  }

  function pct(value) { return value === null || value === undefined ? '-' : Math.round(value * 100) + '%'; }
  function num(value) { return value === null || value === undefined ? '-' : value; }
  function ms(value) { return value === null || value === undefined ? '-' : value + ' ms'; }
  function ago(iso) {
    if (!iso) return '-';
    var secs = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    if (secs < 60) return secs + 's ago';
    if (secs < 3600) return Math.round(secs / 60) + 'm ago';
    return Math.round(secs / 3600) + 'h ago';
  }
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* Build a 24-cell bar from coloured segments. Zero-width segments are skipped
     so a 0 count never paints a cell. The number is always printed elsewhere. */
  function paintBar(id, segments, total) {
    var el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = '';
    var sum = 0, i;
    for (i = 0; i < segments.length; i += 1) sum += segments[i].value;
    if (!sum || !total) {
      for (i = 0; i < CELLS; i += 1) el.appendChild(emptyCell());
      return;
    }
    var filled = 0;
    for (i = 0; i < segments.length; i += 1) {
      var seg = segments[i];
      if (!seg.value) continue;
      var cells = Math.max(1, Math.round((seg.value / total) * CELLS));
      if (filled + cells > CELLS) cells = CELLS - filled;
      for (var c = 0; c < cells; c += 1) el.appendChild(cell(seg.color));
      filled += cells;
      if (filled >= CELLS) break;
    }
    while (filled < CELLS) { el.appendChild(emptyCell()); filled += 1; }
  }

  function cell(color) {
    var s = document.createElement('span');
    s.className = 'cell';
    s.style.background = color;
    return s;
  }
  function emptyCell() {
    var s = document.createElement('span');
    s.className = 'cell';
    return s;
  }

  function setPill(failed, errors, blocked) {
    var el = document.getElementById('pill');
    if (!el) return;
    var cls = 'pill clear', label = '\u25CF ALL CLEAR';
    if (failed > 0 || errors > 0) { cls = 'pill bad'; label = '\u25CF ISSUES'; }
    else if (blocked > 0) { cls = 'pill warn'; label = '\u25CF WARNING'; }
    el.className = cls;
    el.textContent = label;
  }

  function render(m, trace) {
    var chat = m.chat || {};
    var lat = (m.latency || {})['POST /api/chat'] || {};
    var ev = m.eval || {};
    var reqs = m.requests || {};
    var byStatus = reqs.byStatus || {};
    var errors = byStatus['5xx'] || 0;
    var blocked = (m.origins && m.origins.blocked) || 0;
    var total = reqs.total || 0;
    var ok = Math.max(0, total - errors - blocked);
    var up = ev.up || 0;
    var down = ev.down || 0;
    var votes = up + down;
    var failed = chat.failed || 0;
    var completed = chat.completed || 0;

    setText('conv', num(chat.requests));
    setText('conv-ok', num(completed));
    setText('conv-fail', num(failed));
    setText('sessions', num((m.sessions && m.sessions.count) || 0));
    paintBar('conv-bar', [
      { value: completed, color: 'var(--good)' },
      { value: failed, color: 'var(--bad)' }
    ], completed + failed);

    var avg = lat.avgMs;
    setText('rt', ms(avg));
    setText('rt-max', ms(lat.maxMs));
    setText('rt-n', num(lat.count));
    var avgColor = avg === null || avg === undefined ? 'var(--track)'
      : avg < RT_GOOD_MS ? 'var(--good)' : avg < RT_WARN_MS ? 'var(--warn)' : 'var(--bad)';
    var rtEl = document.getElementById('rt-bar');
    if (rtEl) {
      rtEl.innerHTML = '';
      var fill = avg === null || avg === undefined ? 0 : Math.min(1, avg / RT_SCALE_MS);
      var filledCells = Math.round(fill * CELLS);
      for (var i = 0; i < CELLS; i += 1) rtEl.appendChild(i < filledCells ? cell(avgColor) : emptyCell());
      if (lat.maxMs !== null && lat.maxMs !== undefined) {
        var marker = Math.min(CELLS - 1, Math.round((lat.maxMs / RT_SCALE_MS) * CELLS));
        var m = document.createElement('span');
        m.className = 'cell';
        m.style.background = '#568C61';
        rtEl.appendChild(m);
        rtEl.insertBefore(m, rtEl.children[marker] || null);
      }
    }

    setText('fb', pct(ev.helpfulRate));
    setText('fb-up', num(up));
    setText('fb-down', num(down));
    setText('fb-n', num(ev.received));
    paintBar('fb-bar', votes ? [
      { value: up, color: 'var(--good)' },
      { value: down, color: 'var(--bad)' }
    ] : [], votes);
    var note = document.getElementById('fb-note');
    if (note) {
      if (!votes) { note.textContent = 'no votes'; note.className = 'note'; }
      else if (votes < 5) { note.textContent = votes + ' vote' + (votes === 1 ? '' : 's'); note.className = 'note'; }
      else { note.className = 'note hidden'; }
    }

    setText('req', num(total));
    setText('req-ok', num(ok));
    setText('req-5xx', num(errors));
    setText('origins', num(blocked));
    paintBar('req-bar', [
      { value: ok, color: 'var(--good)' },
      { value: errors, color: 'var(--bad)' },
      { value: blocked, color: 'var(--warn)' }
    ], total);

    setPill(failed, errors, blocked);

    var pages = (m.pages || []).slice(0, 25);
    var maxViews = 1;
    for (i = 0; i < pages.length; i += 1) maxViews = Math.max(maxViews, pages[i].count || 0);
    var host = document.getElementById('pages');
    if (host) {
      if (!pages.length) {
        host.innerHTML = '<div class="empty">-- nothing yet --</div>';
      } else {
        host.innerHTML = pages.map(function (p) {
          var url = String(p.url || '');
          var parsed = { host: url, path: url };
          try { var u = new URL(url); parsed = { host: u.host, path: u.pathname + u.search }; } catch (e) {}
          var fresh = Date.now() - Date.parse(p.lastSeen) < 30000;
          var cells = Math.max(1, Math.round(((p.count || 0) / maxViews) * CELLS));
          var bar = '';
          for (var c = 0; c < CELLS; c += 1) bar += '<span class="cell"' + (c < cells ? ' style="background:var(--neutral)"' : '') + '></span>';
          return '<div class="page-row">' +
            '<div class="page-line">' +
              '<span class="dot ' + (fresh ? 'good' : 'grey') + '"></span>' +
              '<span class="host">' + esc(parsed.host) + '</span>' +
              '<span class="path" title="' + esc(url) + '">' + esc(parsed.path) + '</span>' +
              '<span class="seen">' + esc(ago(p.lastSeen)) + '</span>' +
            '</div>' +
            '<div class="bar" aria-hidden="true">' + bar + '</div>' +
          '</div>';
        }).join('');
      }
    }

    var buckets = (trace && trace.buckets) || [];
    var sparkPanel = document.getElementById('spark-panel');
    var spark = document.getElementById('spark');
    if (sparkPanel && spark) {
      if (!buckets.length) {
        sparkPanel.classList.add('hidden');
      } else {
        sparkPanel.classList.remove('hidden');
        var recent = buckets.slice(0, 8).reverse();
        var maxCount = 1;
        for (i = 0; i < recent.length; i += 1) maxCount = Math.max(maxCount, recent[i].count || 0);
        var chars = '\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588';
        spark.innerHTML = recent.map(function (b, idx) {
          var level = Math.min(chars.length - 1, Math.round(((b.count || 0) / maxCount) * (chars.length - 1)));
          var cls = b.errors ? 'err' : (idx === recent.length - 1 ? 'newest' : '');
          return '<span class="' + cls + '">' + chars.charAt(level) + '</span>';
        }).join('');
      }
    }

    var body = document.getElementById('trace');
    if (body) {
      var reqsTrace = (trace && trace.requests) || [];
      body.innerHTML = reqsTrace.length
        ? reqsTrace.map(function (r) {
            return '<tr><td class="id">' + esc(r.id) + '</td><td>' + esc(r.route) +
              '</td><td>' + esc(r.status) + '</td><td>' + esc(r.ms) + '</td></tr>';
          }).join('')
        : '<tr><td colspan="4" class="empty">-- nothing yet --</td></tr>';
    }
  }

  function load() {
    Promise.all([
      fetch('/metrics').then(function (r) { return r.json(); }),
      fetch('/admin/trace').then(function (r) { return r.json(); })
    ]).then(function (out) {
      render(out[0], out[1]);
      var el = document.getElementById('updated');
      if (el) el.textContent = 'updated ' + new Date().toLocaleTimeString();
    }).catch(function (err) {
      var el = document.getElementById('updated');
      if (el) el.textContent = 'load failed: ' + err.message;
    });
  }

  function start() { stop(); load(); timer = setInterval(load, 5000); }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  var live = document.getElementById('live');
  if (live) live.addEventListener('change', function () { live.checked ? start() : stop(); });
  start();
})();
</script>
</body>
</html>`;

const SETTINGS = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>widget-admin &mdash; settings</title>
<style>
  :root {
    color-scheme: light;
    --bg:#EAF1E8; --panel:#F4F7F1; --frame:#CBD9C9; --title:#456F50; --text:#193D29; --muted:#566A59; --shadow:rgba(25,61,41,.10);
  }
  * { box-sizing: border-box; }
  html, body { background: var(--bg); }
  body { margin:0; padding:16px; color:var(--text); font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size:14px; }
  code, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  a { color: var(--title); }
  .hdr { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-bottom:16px; }
  .prompt { color:var(--title); font-weight:700; font-size:15px; }
  .btn { margin-left:auto; background:transparent; color:var(--title); border:1px solid var(--frame); border-radius:6px; padding:0 12px; min-height:44px; display:inline-flex; align-items:center; text-decoration:none; }
  .btn:hover { border-color: var(--title); }
  :focus-visible { outline:2px solid var(--title); outline-offset:2px; }
  .row { display:flex; flex-wrap:wrap; gap:16px; }
  .panel { position:relative; background:var(--panel, #F4F7F1); border:1px solid var(--frame); border-radius:10px; box-shadow:0 1px 3px var(--shadow); padding:18px 14px 14px; flex:1 1 280px; min-width:0; }
  .panel > h2 { position:absolute; top:-9px; left:12px; margin:0; padding:0 8px; background:var(--bg); color:var(--title); font-size:12px; font-weight:700; letter-spacing:.1em; text-transform:uppercase; }
  .kv { display:flex; justify-content:space-between; gap:12px; padding:3px 0; }
  .kv span:first-child { color:var(--muted); }
  .empty { color:var(--muted); }
</style>
</head>
<body>
  <div class="hdr">
    <div class="prompt">Platform admin &middot; settings</div>
    <a class="btn" href="/admin/analytics">analytics</a>
  </div>
  <div class="row">
    <section class="panel">
      <h2>Theme</h2>
      <div class="kv"><span>mode</span><span>dark grass green</span></div>
      <div class="kv"><span>font</span><span>Geometric sans; monospace for code</span></div>
      <div class="kv"><span>motion</span><span id="motion">system</span></div>
    </section>
    <section class="panel">
      <h2>Cache</h2>
      <div class="kv"><span>enabled</span><span id="cache-enabled">-</span></div>
      <div class="kv"><span>ttl</span><span id="cache-ttl">-</span></div>
      <div class="kv"><span>entries</span><span id="cache-size">-</span></div>
    </section>
    <section class="panel">
      <h2>Limits</h2>
      <div class="kv"><span>chat</span><span id="rate-chat">-</span></div>
      <div class="kv"><span>feedback</span><span id="rate-fb">-</span></div>
      <div class="kv"><span>origins</span><span id="origins">-</span></div>
    </section>
    <section class="panel">
      <h2>Admin</h2>
      <div class="kv"><span>local only</span><span id="admin-local">-</span></div>
      <div class="kv"><span>token</span><span id="admin-token">-</span></div>
      <div class="kv"><span>trace ring</span><span id="trace-max">-</span></div>
    </section>
  </div>
<script>
(function () {
  'use strict';
  function text(id, value) { var el = document.getElementById(id); if (el) el.textContent = value; }
  function yesNo(value) { return value ? 'yes' : 'no'; }
  try {
    text('motion', window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'system');
  } catch (e) { text('motion', 'system'); }
  fetch('/metrics').then(function (r) { return r.json(); }).then(function (m) {
    var c = m.cache || {};
    text('cache-enabled', yesNo(c.enabled));
    text('cache-ttl', c.ttlMs ? c.ttlMs + ' ms' : '-');
    text('cache-size', c.size === undefined ? '-' : c.size);
    text('rate-chat', m.rateLimit ? m.rateLimit.requests + ' / ' + m.rateLimit.windowMs + ' ms' : '-');
    text('rate-fb', m.feedbackRateLimit ? m.feedbackRateLimit.requests + ' / ' + m.feedbackRateLimit.windowMs + ' ms' : '-');
    text('origins', (m.origins && m.origins.allowedOrigins) || '-');
    text('admin-local', m.admin ? yesNo(m.admin.localOnly) : '-');
    text('admin-token', m.admin ? (m.admin.tokenConfigured ? 'set' : 'not set') : '-');
    text('trace-max', m.traceMax === undefined ? '-' : m.traceMax);
  }).catch(function (err) {
    text('cache-enabled', 'load failed: ' + err.message);
  });
})();
</script>
</body>
</html>`;

module.exports = {
  authorize,
  isLocalIp,
  normalizeIp,
  providedToken,
  safeEqual,
  renderAnalyticsHtml: () => PAGE,
  renderSettingsHtml: () => SETTINGS,
};
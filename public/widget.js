/* =============================================================================
 * Page-Aware AI Chat Widget
 * =============================================================================
 * Embed with a single tag on any site:
 *
 *   <script src="http://localhost:3000/widget.js"></script>
 *
 * Isolation
 *   - CSS: all styles live inside a Shadow DOM root, so neither the host page
 *     nor the widget can style the other. Confirmed by the demo pages' aggressive
 *     global button/div/p rules.
 *   - JS: the whole file is an IIFE with no globals. The only thing added to
 *     window is the documented host config hook at the bottom, which is
 *     deliberate and named to avoid collisions.
 *
 * API base resolution, in order:
 *   1. data-api-base on this script tag (explicit override)
 *   2. this script tag's own origin, captured synchronously here
 *   3. any <script> whose src contains "widget.js"
 *   4. http://localhost:3000
 *
 * Step 2 must happen on the first line: document.currentScript is only valid
 * during synchronous evaluation, and becomes null once we await anything.
 * ============================================================================= */
(function () {
  'use strict';

  var SCRIPT_TAG = document.currentScript;

  /* ---------------------------------------------------------------------
   * Configuration
   * ------------------------------------------------------------------ */

  function resolveApiBase() {
    var tag = SCRIPT_TAG;

    if (tag) {
      var explicit = tag.getAttribute('data-api-base');
      if (explicit) return explicit.replace(/\/+$/, '');
      if (tag.src) {
        try { return new URL(tag.src, window.location.href).origin; } catch (err) { /* fall through */ }
      }
    }

    // Deferred/async loading clears currentScript, so look the tag up.
    var candidates = document.querySelectorAll('script[data-api-base], script[src*="widget.js"]');
    for (var i = 0; i < candidates.length; i++) {
      var explicitAlt = candidates[i].getAttribute('data-api-base');
      if (explicitAlt) return explicitAlt.replace(/\/+$/, '');
      if (candidates[i].src) {
        try { return new URL(candidates[i].src, window.location.href).origin; } catch (err2) { /* next */ }
      }
    }

    return 'http://localhost:3000';
  }

  /**
   * Read a data-* option off the script tag, so a host site can override
   * behaviour without editing this file.
   */
  function scriptOption(name, fallback) {
    if (!SCRIPT_TAG || !SCRIPT_TAG.getAttribute) return fallback;
    var value = SCRIPT_TAG.getAttribute('data-' + name);
    return value === null || value === '' ? fallback : value;
  }

  var CONFIG = {
    apiBase: resolveApiBase(),
    endpoint: '/api/chat',
    suggestEndpoint: '/api/suggest',
    feedbackEndpoint: '/api/feedback',
    maxHistory: 10,
    storageKey: 'ai_chat_session_v1',
    brand: scriptOption('brand', 'BOLD'),
    tagline: scriptOption('tagline', 'Page Assistant'),
    position: scriptOption('position', 'bottom-right'),
    // Optional overall scale, e.g. data-scale="0.85". Clamped to 0.6-1.2.
    scale: scriptOption('scale', '1'),
    // Opt-in dashboard design hooks (all default to the existing behaviour).
    layout: scriptOption('layout', ''),
    radius: scriptOption('radius', ''),
    offsetX: scriptOption('offset-x', ''),
    offsetY: scriptOption('offset-y', ''),
    themeLock: scriptOption('theme-lock', ''),
    placeholder: scriptOption('placeholder', 'Ask about this page...'),
    sendLabel: scriptOption('send-label', 'Send message'),
    // Optional embed preset, used by dashboard templates. A visitor can still
    // switch themes; the saved preference wins on the next load unless the
    // embed explicitly pins a theme here.
    theme: scriptOption('theme', ''),
    // Single greeting, still overridable with data-greeting.
    greeting: scriptOption(
      'greeting',
      scriptOption('welcome', 'Hi! I can see this page, so ask me anything about it.')
    ),
    // Rotation pool for the empty-history open. Each open picks a random line,
    // so the panel does not read like a canned script on repeat visits.
    // data-greeting pins one line (it joins the pool as-is, or replaces it when
    // the host also sets data-greetings). The existing data-greeting override
    // keeps working unchanged.
    greetings: (function () {
      var override = scriptOption('greetings', '') || '';
      var single = scriptOption('greeting', '') || '';
      if (single && !override) return [single];
      var list = (override || '')
        .split('|')
        .map(function (s) { return s.trim(); })
        .filter(Boolean);
      if (single && list.indexOf(single) === -1) list.unshift(single);
      return list.length ? list : undefined;
    })(),
    // Optional per-embed attribution for analytics: set data-widget-id and
    // data-embed-key on the script tag (the key is a secret, so keep it out of
    // page HTML where possible and serve it from your own config). When absent,
    // requests are unattributed exactly as before.
    widgetId: scriptOption('widget-id', ''),
    embedKey: scriptOption('embed-key', ''),
    // Set data-prompts="A,B,C" to hardcode starter questions instead of
    // generating them. Generation costs one request per page, so a host that
    // wants zero AI calls on open can supply its own.
    prompts: (scriptOption('prompts', '') || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean),
    // Starter questions are generated on open, which is a second request. Turn
    // this off if that cost matters more than the onboarding.
    suggestOnOpen: scriptOption('suggest', 'true') !== 'false',
    // Assistant replies are revealed with a typewriter effect rather than
    // appearing in one jump. `charsPerTick` characters appear every `delay`
    // ms; set data-typewriter="false" for instant rendering. The defaults are
    // deliberately slow (~50 chars/s) so the reveal reads like typing rather
    // than a fast flicker; override with data-typewriter-chars / -delay.
    typewriter: scriptOption('typewriter', 'true') !== 'false',
    typewriterChars: (function () {
      var n = parseInt(scriptOption('typewriter-chars', '2'), 10);
      return isFinite(n) && n > 0 ? n : 2;
    })(),
    typewriterDelay: (function () {
      var n = parseInt(scriptOption('typewriter-delay', '40'), 10);
      return isFinite(n) && n >= 0 ? n : 40;
    })()
  };

  if (window.PageAwareWidget) {
    console.warn('[page-aware-widget] already initialised on this page');
    return;
  }

  /* ---------------------------------------------------------------------
   * HTML escaping
   *
   * Every value that reaches innerHTML passes through escapeHtml, including
   * error text and the page title in the context pill. Page content is
   * attacker-controlled in general, so "we control this one" is not a
   * sufficient reason to skip it.
   * ------------------------------------------------------------------ */

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Only plain http(s) image URLs are rendered. Rejects data:, blob:, quotes,
   * angle brackets and whitespace, so a model reply cannot inject markup or
   * point at a local/embedded resource.
   */
  function isSafeImageUrl(value) {
    if (typeof value !== 'string' || !value || value.length > 2000) return false;
    if (!/^https?:\/\//i.test(value)) return false;
    if (/[\s<>"']/.test(value)) return false;
    if (/&(quot|apos|lt|gt|#39)/i.test(value)) return false;
    return true;
  }

/**
   * Trim, unwrap `<...>`, drop trailing sentence punctuation, and resolve
   * relative URLs against the page so the rendered `src` is absolute and safe.
   */
  function normalizeImageUrl(raw) {
    var url = String(raw || '').trim();
    if (!url) return '';
    // The source is HTML-escaped, so angle brackets arrive as &lt;/&gt;.
    if (url.startsWith('&lt;') && url.endsWith('&gt;')) {
      url = url.slice(4, -4).trim();
    } else if (url.charAt(0) === '<' && url.charAt(url.length - 1) === '>') {
      url = url.slice(1, -1).trim();
    }
    // Do not strip a trailing ';' — it may terminate an HTML entity.
    url = url.replace(/[.,:!?]+$/, '');
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) {
      try {
        var base = document.baseURI || window.location.href;
        url = new URL(url, base).href;
      } catch (err) {
        return '';
      }
    }
    return url;
  }

  /* ---------------------------------------------------------------------
   * Markdown
   *
   * Order is load-bearing:
   *   1. escape everything
   *   2. code spans, replaced with placeholders
   *   3. bold, then italic
   *   4. lists
   *   5. links, last
   *   6. restore code spans
   *
   * Code spans come first and are restored last because an asterisk inside
   * `code` would otherwise be seen by the italic pass and produce a stray
   * <em>. Links come last so already-generated tags aren't matched as URLs.
   * ------------------------------------------------------------------ */

  // Fence optionally consumes a language tag on its opening line, so ```js
  // does not render "js" as the first line of code.
  var FENCE_RE = /```(?:[a-zA-Z0-9+#._-]*[ \t]*\r?\n)?([\s\S]*?)```/g;
  var SPAN_RE = /`([^`\n]+)`/g;

  /**
   * Apply inline formatting to a segment known to contain no code.
   *
   * Lines are walked individually so list runs can be wrapped in <ul>. A
   * regex-only approach cannot do this, because <ul> has to open before the
   * first item and close after the last, and the run length is not known
   * until you have seen the whole thing.
   */
  function formatPlain(text) {
    // --- images first: ![alt](url) ---
    // The tag is swapped for a placeholder so the URL/italic passes cannot
    // rewrite it, then restored at the end. Text here is already HTML-escaped.
    var imageTags = [];
    // Tolerate a missing closing ")" and whitespace/newlines around the URL.
    text = text.replace(/!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)?/g, function (match, alt, rawUrl) {
      var clean = normalizeImageUrl(rawUrl);
      if (!isSafeImageUrl(clean)) return match;
      imageTags.push(
        '<img class="pw-img" src="' + clean + '" alt="' + alt +
          '" loading="lazy" decoding="async" referrerpolicy="no-referrer">'
      );
      return '\u0000IMG' + (imageTags.length - 1) + '\u0000';
    });

    // --- bold before italic, so ** is not eaten as two italics ---
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');

    // --- italic, anchored so an intraword * or _ does not match ---
    text = text.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    text = text.replace(/(^|[^_\w])_([^_\n]+)_/g, '$1<em>$2</em>');

    // --- links, http(s) only.
    //     Excluding & is enough to stop at an escaped quote or apostrophe,
    //     since escapeHtml already ran and those are now &quot; / &#39;.
    //     (Writing &quot; inside this class would exclude the literal letters
    //     q,u,o,t instead, which silently truncates URLs containing "o".)
    text = text.replace(/(https?:\/\/[^\s<>&]+)/g, function (url) {
      // A trailing . , ) or : is punctuation, not part of the URL.
      var clean = url.replace(/[.,;:!?)\]]+$/, '');
      var tail = url.slice(clean.length);
      return '<a href="' + clean + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + tail;
    });

    // --- line pass: lists, headings, quotes and line breaks ---
    //
    // Headings and numbered lists are a SAFETY NET. The system prompt asks the
    // model not to use them, because a 380px chat bubble has no room for real
    // heading tags. But models default to full markdown whenever a reply has
    // structure, and raw "### text" in a bubble looks broken. So they render as
    // small styled text rather than leaking through as literal punctuation.
    var lines = text.split(/\r?\n/);
    var out = '';
    var inList = false;
    var listKind = null;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];

      // Citation / confidence lines are their own block, not prose: the model
      // is told to emit them verbatim, so style them rather than letting them
      // read as part of the answer.
      var sources = /^[ \t]*Sources:[ \t]*(.*)$/i.exec(line);
      if (sources) {
        if (inList) { out += '</' + listKind + '>'; inList = false; }
        out += (out ? '<br>' : '') + '<span class="pw-sources">' + sources[1] + '</span>';
        continue;
      }
      var confidence = /^[ \t]*Confidence:[ \t]*(.*)$/i.exec(line);
      if (confidence) {
        if (inList) { out += '</' + listKind + '>'; inList = false; }
        out += (out ? '<br>' : '') + '<span class="pw-conf">' + confidence[1] + '</span>';
        continue;
      }

      // # Heading, or ## Subheading. Strip the hashes either way.
      var heading = /^[ \t]*(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
      if (heading) {
        if (inList) { out += '</' + listKind + '>'; inList = false; }
        var level = Math.min(heading[1].length, 3);
        out += (out ? '<br>' : '') + '<span class="md-h md-h' + level + '">' + heading[2] + '</span>';
        continue;
      }

      // > block quote: one leading marker only.
      var quote = /^[ \t]*&gt;[ \t]?(.*)$/.exec(line);
      if (quote) {
        if (inList) { out += '</' + listKind + '>'; inList = false; }
        out += (out ? '<br>' : '') + '<span class="md-quote">' + quote[1] + '</span>';
        continue;
      }

      // - or * bullet, or 1. numbered item.
      var bullet = /^[ \t]*[-*][ \t]+(.*)$/.exec(line);
      var numbered = /^[ \t]*\d{1,9}[.)][ \t]+(.*)$/.exec(line);
      var kind = bullet ? 'ul' : numbered ? 'ol' : null;

      if (kind) {
        if (!inList || listKind !== kind) {
          if (inList) out += '</' + listKind + '>';
          out += (out && out.slice(-2) !== '>' ? '<br>' : '') + '<' + kind + '>';
          inList = true;
          listKind = kind;
        }
        out += '<li>' + (bullet ? bullet[1] : numbered[1]) + '</li>';
      } else {
        if (inList) { out += '</' + listKind + '>'; inList = false; }
        out += (out ? '<br>' : '') + line;
      }
    }
    if (inList) out += '</' + listKind + '>';

    // Restore protected image tags.
    if (imageTags.length) {
      out = out.replace(/\u0000IMG(\d+)\u0000/g, function (_, index) {
        return imageTags[Number(index)] || '';
      });
    }

    return out;
  }

  /**
   * Render a limited markdown subset to HTML.
   *
   * The text is split into alternating plain and code segments, and only the
   * plain segments are formatted. An earlier version substituted placeholders
   * and restored them afterwards, which broke when the sentinel delimiters
   * were stripped and could also collide with model output. Segmenting has
   * neither failure mode, and it is why an asterisk inside `code` cannot turn
   * into italics.
   */
  /* ---------------------------------------------------------------------
   * Generated widget cards: one optional fenced ```widget-card JSON block
   * per reply, rendered as an interactive comparison table, flashcard deck,
   * timeline, or price list. Parsing is strict and capped; anything malformed
   * or off-schema degrades to the ordinary code-fence rendering, and every
   * string passes through escapeHtml like all other model output.
   * ------------------------------------------------------------------ */

  function cardText(value, max) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function cardFirst(obj, keys, max) {
    for (var i = 0; i < keys.length; i++) {
      var text = cardText(obj[keys[i]], max);
      if (text) return text;
    }
    return '';
  }

  function cardPriceValue(text) {
    var match = String(text || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return match ? parseFloat(match[0]) : NaN;
  }

  function parseWidgetCard(body) {
    var obj;
    try { obj = JSON.parse(String(body || '')); } catch (err) { return null; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    var type = cardText(obj.type, 24);
    var title = cardText(obj.title, 120);

    if (type === 'comparison') {
      var columns = (Array.isArray(obj.columns) ? obj.columns : []).slice(0, 5)
        .map(function (c) { return cardText(c, 60); });
      columns = columns.filter(Boolean);
      if (columns.length < 2) return null;
      var rows = [];
      var rawRows = Array.isArray(obj.rows) ? obj.rows : [];
      for (var r = 0; r < Math.min(rawRows.length, 8); r++) {
        if (!Array.isArray(rawRows[r])) continue;
        var cells = columns.map(function (_, i) { return cardText(rawRows[r][i], 200); });
        if (cells[0]) rows.push(cells);
      }
      if (!rows.length) return null;
      return { type: type, title: title, columns: columns, rows: rows };
    }

    if (type === 'flashcards') {
      var rawCards = Array.isArray(obj.cards) ? obj.cards : (Array.isArray(obj.items) ? obj.items : []);
      var cards = [];
      for (var f = 0; f < Math.min(rawCards.length, 12); f++) {
        var item = rawCards[f];
        if (!item || typeof item !== 'object') continue;
        var front = cardFirst(item, ['front', 'question', 'term', 'label', 'name'], 300);
        var back = cardFirst(item, ['back', 'answer', 'definition', 'value'], 300);
        if (front && back) cards.push({ front: front, back: back });
      }
      if (!cards.length) return null;
      return { type: type, title: title, cards: cards };
    }

    if (type === 'timeline') {
      var rawEvents = Array.isArray(obj.events) ? obj.events
        : (Array.isArray(obj.items) ? obj.items : (Array.isArray(obj.steps) ? obj.steps : []));
      var events = [];
      for (var t = 0; t < Math.min(rawEvents.length, 12); t++) {
        var ev = rawEvents[t];
        if (!ev || typeof ev !== 'object') continue;
        var label = cardFirst(ev, ['label', 'title', 'name', 'event'], 160);
        if (!label) continue;
        events.push({
          date: cardFirst(ev, ['date', 'time', 'when'], 48),
          label: label,
          detail: cardFirst(ev, ['detail', 'description', 'text', 'note'], 300)
        });
      }
      if (!events.length) return null;
      return { type: type, title: title, events: events };
    }

    if (type === 'price') {
      var rawItems = Array.isArray(obj.items) ? obj.items
        : (Array.isArray(obj.rows) ? obj.rows : (Array.isArray(obj.products) ? obj.products : []));
      var items = [];
      for (var p = 0; p < Math.min(rawItems.length, 10); p++) {
        var entry = rawItems[p];
        var name = '', price = '', note = '';
        if (Array.isArray(entry)) {
          name = cardText(entry[0], 100); price = cardText(entry[1], 48); note = cardText(entry[2], 200);
        } else if (entry && typeof entry === 'object') {
          name = cardFirst(entry, ['name', 'item', 'label', 'title'], 100);
          price = cardFirst(entry, ['price', 'amount', 'cost'], 48);
          note = cardFirst(entry, ['note', 'description'], 200);
        }
        if (name) items.push({ name: name, price: price, note: note });
      }
      if (!items.length) return null;
      return { type: type, title: title, items: items };
    }

    return null;
  }

  function renderWidgetCard(card) {
    var titleHtml = card.title
      ? '<div class="pw-card-title">' + escapeHtml(card.title) + '</div>'
      : '';

    if (card.type === 'comparison') {
      var head = card.columns.map(function (c, i) {
        return '<th scope="col"><button type="button" class="pw-card-sort" data-col="' + i +
          '" aria-label="Sort by ' + escapeHtml(c) + '">' + escapeHtml(c) + '</button></th>';
      }).join('');
      var body = card.rows.map(function (row) {
        return '<tr>' + row.map(function (cell, i) {
          return i === 0
            ? '<th scope="row">' + escapeHtml(cell) + '</th>'
            : '<td>' + escapeHtml(cell) + '</td>';
        }).join('') + '</tr>';
      }).join('');
      return '<div class="pw-card pw-card-comparison" data-card-type="comparison">' + titleHtml +
        '<div class="pw-card-scroll"><table class="pw-card-table"><thead><tr>' + head +
        '</tr></thead><tbody>' + body + '</tbody></table></div></div>';
    }

    if (card.type === 'flashcards') {
      var decks = card.cards.map(function (c, i) {
        return '<button type="button" class="pw-flashcard" data-index="' + i + '"' +
          (i > 0 ? ' hidden' : '') + ' aria-pressed="false" aria-label="Flashcard ' + (i + 1) +
          ' of ' + card.cards.length + '"><span class="pw-flash-front">' + escapeHtml(c.front) +
          '</span><span class="pw-flash-back" hidden>' + escapeHtml(c.back) + '</span></button>';
      }).join('');
      return '<div class="pw-card pw-card-flashcards" data-card-type="flashcards">' + titleHtml + decks +
        '<div class="pw-card-nav"><button type="button" class="pw-flash-prev">Prev</button>' +
        '<span class="pw-flash-count" aria-live="off">1 / ' + card.cards.length + '</span>' +
        '<button type="button" class="pw-flash-next">Next</button></div></div>';
    }

    if (card.type === 'timeline') {
      var items = card.events.map(function (ev) {
        return '<li><button type="button" class="pw-tl-btn" aria-expanded="false">' +
          (ev.date ? '<span class="pw-tl-date">' + escapeHtml(ev.date) + '</span>' : '') +
          '<span class="pw-tl-label">' + escapeHtml(ev.label) + '</span>' +
          (ev.detail ? '<span class="pw-tl-detail" hidden>' + escapeHtml(ev.detail) + '</span>' : '') +
          '</button></li>';
      }).join('');
      return '<div class="pw-card pw-card-timeline" data-card-type="timeline">' + titleHtml +
        '<ol class="pw-timeline">' + items + '</ol></div>';
    }

    if (card.type === 'price') {
      var minValue = Infinity, minIndex = -1;
      card.items.forEach(function (item, i) {
        var v = cardPriceValue(item.price);
        if (!isNaN(v) && v < minValue) { minValue = v; minIndex = i; }
      });
      var rows = card.items.map(function (item, i) {
        var v = cardPriceValue(item.price);
        return '<li class="pw-price-row" data-price="' + (isNaN(v) ? '' : v) + '">' +
          '<span class="pw-price-name">' + escapeHtml(item.name) + '</span>' +
          '<span class="pw-price-value">' + escapeHtml(item.price) + '</span>' +
          (i === minIndex ? '<span class="pw-price-badge">Lowest</span>' : '') +
          (item.note ? '<span class="pw-price-note">' + escapeHtml(item.note) + '</span>' : '') +
          '</li>';
      }).join('');
      return '<div class="pw-card pw-card-price" data-card-type="price">' + titleHtml +
        '<button type="button" class="pw-price-sort" aria-label="Sort prices">Sort: lowest first</button>' +
        '<ul class="pw-price-list">' + rows + '</ul></div>';
    }

    return '';
  }

  function renderMarkdown(source) {
    // Lift widget-card fences out before escaping so their JSON can be parsed
    // from the original text; a placeholder token rides through the normal
    // pipeline and is swapped for the rendered card (or code fallback) last.
    var cardBodies = [];
    var work = String(source === null || source === undefined ? '' : source).replace(
      /```widget-card[ \t]*\r?\n([\s\S]*?)```/g,
      function (match, body) {
        cardBodies.push(body);
        return '\u0000PWCARD' + (cardBodies.length - 1) + '\u0000';
      }
    );
    var raw = escapeHtml(work);
    var combined = new RegExp(FENCE_RE.source + '|' + SPAN_RE.source, 'g');
    var out = '';
    var last = 0;
    var match;

    while ((match = combined.exec(raw)) !== null) {
      out += formatPlain(raw.slice(last, match.index));

      if (match[1] !== undefined) {
        out += '<pre class="md-pre"><code>' + match[1].replace(/^\n+|\n+$/g, '') + '</code></pre>';
      } else {
        out += '<code class="md-inline">' + match[2] + '</code>';
      }
      last = match.index + match[0].length;
    }

    var rendered = out + formatPlain(raw.slice(last));
    if (!cardBodies.length) return rendered;
    var cardUsed = false;
    return rendered.replace(/\u0000PWCARD(\d+)\u0000/g, function (token, index) {
      var body = cardBodies[Number(index)] || '';
      var card = parseWidgetCard(body);
      if (card && !cardUsed) {
        cardUsed = true;
        return renderWidgetCard(card);
      }
      return '<pre class="md-pre"><code>' + escapeHtml(body.replace(/^\n+|\n+$/g, '')) + '</code></pre>';
    });
  }

  /* ---------------------------------------------------------------------
   * Session storage. Every access is guarded: Safari private mode and some
   * embedded webviews throw on setItem, and a chat widget must not die there.
   * ------------------------------------------------------------------ */

  var storage = {
    available: function () {
      try {
        var probe = '__pw_probe__';
        window.sessionStorage.setItem(probe, '1');
        window.sessionStorage.removeItem(probe);
        return true;
      } catch (err) {
        return false;
      }
    },

    load: function () {
      try {
        var raw = window.sessionStorage.getItem(CONFIG.storageKey);
        if (!raw) return [];
        var parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
          .filter(function (m) {
            return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
          })
          .slice(-CONFIG.maxHistory);
      } catch (err) {
        return [];
      }
    },

    save: function (messages) {
      try {
        window.sessionStorage.setItem(CONFIG.storageKey, JSON.stringify(messages.slice(-CONFIG.maxHistory)));
      } catch (err) {
        /* private mode or quota: history is a convenience, not a requirement */
      }
    },

    clear: function () {
      try {
        window.sessionStorage.removeItem(CONFIG.storageKey);
      } catch (err) { /* ignore */ }
    },

    /* Theme is a preference rather than conversation data, so it lives in
       localStorage and survives the tab closing. Guarded the same way, since
       private mode blocks localStorage too. */
    getTheme: function () {
      try {
        var saved = window.localStorage.getItem(THEME_KEY);
        if (saved === 'light' || saved === 'dark' || saved === 'contrast') return saved;
      } catch (err) { /* ignore */ }

      // No explicit choice yet, so follow the operating system. A user who asks
      // for more contrast gets the high-contrast theme.
      try {
        if (window.matchMedia && window.matchMedia('(prefers-contrast: more)').matches) {
          return 'contrast';
        }
        if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
          return 'light';
        }
      } catch (err) { /* matchMedia missing: fall through to dark */ }

      return 'dark';
    },

    setTheme: function (theme) {
      try {
        window.localStorage.setItem(THEME_KEY, theme);
      } catch (err) { /* ignore */ }
    }
  };

  /* ---------------------------------------------------------------------
   * Page context extraction
   *
   * Self-contained on purpose. This file is served to arbitrary third-party
   * pages as a single script tag, so it cannot require() a sibling module, and
   * splitting the extractor out would mean a second <script> for the host to
   * forget. Everything it needs is inlined here.
   * ------------------------------------------------------------------ */

  var MAX_CONTENT = 10000;
  // Streaming safety bounds: a reply is at most a few KB, so these are generous
  // caps that only matter for a misbehaving or hostile stream.
  var MAX_STREAM_CHARS = 50000;   // hard cap on received reply text
  var MAX_SSE_BUFFER = 200000;    // cap on a partial, unterminated SSE frame
  var BACKPRESSURE_HIGH = 4000;   // pause reading above this unrevealed backlog
  var BACKPRESSURE_LOW = 1200;    // resume once the backlog drains below this

  var INLINE_EXTRACTOR = (function () {
    var EXCLUDED = 'nav,footer,script,style,noscript,svg,canvas,input,textarea,select,option,iframe,#ai-chat-widget-root';
    var HAS_CV = typeof Element !== 'undefined' && typeof Element.prototype.checkVisibility === 'function';
    var visCache = new WeakMap();

    function ancestorsVisible(el) {
      var node = el;
      while (node && node.nodeType === 1) {
        if (visCache.has(node)) return visCache.get(node);
        node = node.parentElement;
      }
      var visible = true;
      for (var cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        var style = window.getComputedStyle(cur);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          visible = false;
          break;
        }
      }
      for (var mem = el; mem && mem.nodeType === 1; mem = mem.parentElement) visCache.set(mem, visible);
      return visible;
    }

    function isVisible(el) {
      if (!el) return false;
      if (HAS_CV) {
        try {
          return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true });
        } catch (err) {
          try { return el.checkVisibility(); } catch (err2) { HAS_CV = false; }
        }
      }
      return ancestorsVisible(el);
    }

    function collectText(root) {
      if (!root) return '';
      var parts = [];
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          var value = node.nodeValue;
          if (!value || !value.trim()) return NodeFilter.FILTER_SKIP;
          var el = node.parentElement;
          if (!el) return NodeFilter.FILTER_SKIP;
          // closest() catches the whole subtree, not just the element itself.
          if (el.closest && el.closest(EXCLUDED)) return NodeFilter.FILTER_REJECT;
          if (!isVisible(el)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var node;
      while ((node = walker.nextNode())) {
        var text = node.nodeValue.replace(/\s+/g, ' ').trim();
        if (text) parts.push(text);
      }
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    }

    function pickRoot() {
      var selectors = ['main', 'article', '[role="main"]'];
      for (var i = 0; i < selectors.length; i++) {
        var found = document.querySelectorAll(selectors[i]);
        for (var j = 0; j < found.length; j++) {
          if (found[j].id === 'ai-chat-widget-root') continue;
          if (found[j].closest && found[j].closest('#ai-chat-widget-root')) continue;
          if (collectText(found[j]).length >= 300) return found[j];
        }
      }
      return document.body;
    }

    function meta(selectors) {
      for (var i = 0; i < selectors.length; i++) {
        var el = document.querySelector(selectors[i]);
        if (el) {
          var c = el.getAttribute('content');
          if (c && c.trim()) return c.trim();
        }
      }
      return '';
    }

    function headings(root) {
      var out = [];
      if (!root || !root.querySelectorAll) return out;
      var list = root.querySelectorAll('h1, h2, h3');
      for (var i = 0; i < list.length && out.length < 30; i++) {
        if (!isVisible(list[i])) continue;
        if (list[i].closest && list[i].closest(EXCLUDED)) continue;
        var t = (list[i].textContent || '').replace(/\s+/g, ' ').trim();
        if (t) out.push(t);
      }
      return out;
    }

    /** Visible images: absolute http(s) URL, alt text and an optional caption. */
    function images(root) {
      var out = [];
      if (!root || !root.querySelectorAll) return out;
      var list = root.querySelectorAll('img');
      for (var i = 0; i < list.length && out.length < 12; i++) {
        var img = list[i];
        if (!isVisible(img)) continue;
        if (img.closest && img.closest(EXCLUDED)) continue;
        var src = img.currentSrc || img.src || img.getAttribute('src') || '';
        if (!src) continue;
        var abs;
        try { abs = new URL(src, window.location.href).href; } catch (err) { continue; }
        if (!/^https?:/i.test(abs)) continue;
        var natW = img.naturalWidth || 0;
        var natH = img.naturalHeight || 0;
        var attrW = parseInt(img.getAttribute('width'), 10) || 0;
        var attrH = parseInt(img.getAttribute('height'), 10) || 0;
        var w = natW || attrW || img.width || 0;
        var h = natH || attrH || img.height || 0;
        if (w > 0 && w <= 2 && h > 0 && h <= 2) continue; // tracking pixel
        var alt = (img.getAttribute('alt') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        var caption = '';
        var figure = img.closest && img.closest('figure');
        var cap = figure && figure.querySelector('figcaption');
        if (cap) caption = (cap.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        else if (img.getAttribute('title')) {
          caption = img.getAttribute('title').replace(/\s+/g, ' ').trim().slice(0, 200);
        }
        out.push({ url: abs.slice(0, 500), alt: alt, caption: caption });
      }
      return out;
    }

    function jsonLd() {
      var results = [];
      var tags = document.querySelectorAll('script[type="application/ld+json"]');
      for (var i = 0; i < tags.length; i++) {
        try {
          var parsed = JSON.parse(tags[i].textContent);
          if (Array.isArray(parsed)) results = results.concat(parsed);
          else if (parsed) results.push(parsed);
        } catch (err) { /* malformed block: skip, keep the others */ }
        if (JSON.stringify(results).length > 2000) break;
      }
      return results;
    }

    function pickFields(node) {
      var out = {};
      if (!node || typeof node !== 'object') return out;
      var type = node['@type'];
      if (Array.isArray(type)) type = type.join(',');
      if (type) out.type = String(type).slice(0, 60);
      var name = node.name || node.headline;
      if (typeof name === 'string') out.name = name.slice(0, 200);
      if (typeof node.description === 'string') out.description = node.description.slice(0, 400);
      if (typeof node.sku === 'string') out.sku = node.sku.slice(0, 60);
      if (typeof node.brand === 'string') out.brand = node.brand;
      else if (node.brand && typeof node.brand.name === 'string') out.brand = node.brand.name;
      var offers = node.offers;
      if (offers && typeof offers === 'object' && !Array.isArray(offers)) {
        if (typeof offers.price === 'string') out.price = offers.price.slice(0, 40);
        if (typeof offers.priceCurrency === 'string') out.currency = offers.priceCurrency;
        if (typeof offers.availability === 'string') {
          out.availability = offers.availability.replace(/^https?:\/\/schema\.org\//, '').slice(0, 40);
        }
      }
      if (typeof node.datePublished === 'string') out.published = node.datePublished.slice(0, 40);
      if (node.author) {
        if (typeof node.author === 'string') out.author = node.author.slice(0, 100);
        else if (typeof node.author.name === 'string') out.author = node.author.name;
      }
      return out;
    }

    var CHUNK_SIZE = 1200;

    function splitSentences(text) {
      return String(text || '')
        .replace(/\s+/g, ' ')
        .split(/(?<=[.!?])\s+/)
        .map(function (s) { return s.trim(); })
        .filter(Boolean);
    }

    /** Split text into ~CHUNK_SIZE pieces at sentence boundaries. */
    function chunkText(text, size) {
      var clean = String(text || '').trim();
      if (!clean) return [];
      if (clean.length <= size) return [clean];

      var sentences = splitSentences(clean);
      if (sentences.length <= 1) {
        // No sentence boundaries (e.g. a wall of text): hard-split.
        var hard = [];
        for (var i = 0; i < clean.length; i += size) hard.push(clean.slice(i, i + size));
        return hard;
      }

      var chunks = [];
      var cur = '';
      for (var j = 0; j < sentences.length; j++) {
        var s = sentences[j];
        if (s.length > size) {
          if (cur) { chunks.push(cur); cur = ''; }
          for (var k = 0; k < s.length; k += size) chunks.push(s.slice(k, k + size));
          continue;
        }
        if (cur && cur.length + 1 + s.length > size) {
          chunks.push(cur);
          cur = s;
        } else {
          cur += (cur ? ' ' : '') + s;
        }
      }
      if (cur) chunks.push(cur);
      return chunks;
    }

    /** Count query terms that appear in a chunk (simple, dependency-free). */
    function scoreChunk(chunk, query) {
      var hay = ' ' + chunk.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
      var words = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter(function (w) {
        return w.length > 3;
      });
      if (!words.length) return 0;
      var score = 0;
      for (var i = 0; i < words.length; i++) {
        // Whole-word match, so "art" never matches "article".
        var first = hay.indexOf(' ' + words[i] + ' ');
        if (first !== -1) {
          var repeats = hay.split(' ' + words[i] + ' ').length - 1;
          score += 1 + (repeats - 1) * 0.15;
        }
      }
      // A verbatim query hit is a strong signal the chunk answers the question.
      var phrase = ' ' + String(query || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
      if (phrase.trim().length > 3 && hay.indexOf(phrase) !== -1) score += 2;
      return score;
    }

    /**
     * Pick chunks to send.
     *
     * - If everything fits, send it all.
     * - With a query, keep the highest-scoring chunks (plus the opening chunk
     *   when it fits) up to the budget.
     * - Without a query (open / extract), keep the head and tail at chunk
     *   boundaries, like the old truncation but without cutting mid-sentence.
     */
    function selectChunks(chunks, query, budget) {
      if (!chunks.length) return { text: '', used: 0, total: 0 };

      var totalLen = chunks.reduce(function (n, c) { return n + c.length; }, 0);
      if (totalLen <= budget) {
        return { text: chunks.join('\n\n'), used: chunks.length, total: chunks.length };
      }

      if (query && query.trim()) {
        var scored = chunks.map(function (c, i) {
          return { i: i, c: c, s: scoreChunk(c, query) };
        });
        var order = scored.slice().sort(function (a, b) {
          return b.s - a.s || a.i - b.i;
        });

        var keep = {};
        var used = 0;
        var addedScored = 0;
        // The opening chunk usually frames the page; keep it when it fits.
        if (chunks[0].length + 2 <= budget) {
          keep[0] = true;
          used += chunks[0].length + 2;
        }
        for (var x = 0; x < order.length; x++) {
          var item = order[x];
          if (keep[item.i] || item.s <= 0) continue;
          if (used + item.c.length + 2 > budget) continue;
          keep[item.i] = true;
          used += item.c.length + 2;
          addedScored += 1;
        }

        var selected = [];
        for (var y = 0; y < chunks.length; y++) if (keep[y]) selected.push(chunks[y]);
        // No chunk actually matched: fall back to head+tail coverage.
        if (!addedScored) return selectChunks(chunks, '', budget);
        return { text: selected.join('\n\n'), used: selected.length, total: chunks.length };
      }

      // Head + tail at chunk boundaries.
      var headBudget = Math.floor(budget * 0.72);
      var selectedHead = [];
      var used = 0;
      var i;
      for (i = 0; i < chunks.length; i++) {
        if (used + chunks[i].length + 2 > headBudget) break;
        selectedHead.push(chunks[i]);
        used += chunks[i].length + 2;
      }

      var tail = [];
      var tailLen = 0;
      for (var t = chunks.length - 1; t >= i; t--) {
        if (used + tailLen + chunks[t].length + 2 > budget) break;
        tail.unshift(chunks[t]);
        tailLen += chunks[t].length + 2;
      }

      if (tail.length) {
        var omitted = chunks.length - selectedHead.length - tail.length;
        if (selectedHead.length && omitted > 0) {
          selectedHead.push('[' + omitted + ' middle section(s) omitted]');
        }
        selectedHead = selectedHead.concat(tail);
      }
      return { text: selectedHead.join('\n\n'), used: selectedHead.length, total: chunks.length };
    }

    return function extract(query) {
      var root = pickRoot();
      var text = collectText(root);
      var heads = headings(root);
      if (text.length < 300 && root !== document.body) {
        root = document.body;
        text = collectText(root);
        heads = headings(root);
      }

      // Headings are prioritised: they go at the top of the content so the
      // model sees the document outline before the body.
      var headingsLine = heads.length
        ? 'Headings: ' + heads.slice(0, 12).join(' | ') + '\n\n'
        : '';
      var contentBudget = Math.max(0, MAX_CONTENT - headingsLine.length);
      var selection = selectChunks(chunkText(text, CHUNK_SIZE), query, contentBudget);
      var content = headingsLine + selection.text;
      var truncated = selection.used < selection.total || text.length > contentBudget;

      return {
        url: window.location.href.slice(0, 500),
        title: (document.title || '').slice(0, 300),
        metaDescription: meta(['meta[name="description"]', 'meta[property="og:description"]']).slice(0, 500),
        headings: heads,
        structuredData: JSON.stringify({
          jsonLd: jsonLd().map(pickFields).filter(function (o) { return Object.keys(o).length; }),
          openGraph: {
            title: meta(['meta[property="og:title"]']),
            description: meta(['meta[property="og:description"]']),
            type: meta(['meta[property="og:type"]']),
            siteName: meta(['meta[property="og:site_name"]']),
            priceAmount: meta(['meta[property="product:price:amount"]']),
            priceCurrency: meta(['meta[property="product:price:currency"]'])
          }
        }).slice(0, 1000),
        mainContent: content,
        images: images(root),
        truncated: truncated,
        charCount: content.length
      };
    };
  })();

  function extractContext(query) {
    try {
      return INLINE_EXTRACTOR(query);
    } catch (err) {
      // A page with an exotic DOM should degrade, not break the widget.
      console.warn('[page-aware-widget] extraction failed', err);
      return {
        url: window.location.href,
        title: (document.title || '').slice(0, 300),
        metaDescription: '',
        structuredData: '',
        mainContent: '',
        images: [],
        charCount: 0,
        truncated: false
      };
    }
  }

  function fingerprint(ctx) {
    var sample = ctx.mainContent.slice(0, 200) + '|' + ctx.mainContent.slice(-200) + '|' + ctx.mainContent.length;
    var hash = 0;
    for (var i = 0; i < sample.length; i++) {
      hash = ((hash << 5) - hash + sample.charCodeAt(i)) | 0;
    }
    return (ctx.url.length + ':' + ctx.title.length + ':' + Math.abs(hash));
  }

  /* ---------------------------------------------------------------------
   * Widget
   * ------------------------------------------------------------------ */

  var host = document.createElement('div');
  host.id = 'ai-chat-widget-root';
  host.style.position = 'fixed';
  host.style.zIndex = '2147483000';
  // Launcher corner. The panel opens away from the nearest edge.
  var POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom'];
  var position = POSITIONS.indexOf(CONFIG.position) !== -1 ? CONFIG.position : 'bottom-right';
  host.setAttribute('data-position', position);
  if (position === 'custom') {
    // Explicit coordinates, clamped into the viewport. In RTL the offset is
    // measured from the right edge so it mirrors naturally.
    var ox = Number(CONFIG.offsetX);
    var oy = Number(CONFIG.offsetY);
    if (!isFinite(ox)) ox = 24;
    if (!isFinite(oy)) oy = 24;
    var rtl = (document.documentElement.getAttribute('dir') || document.dir || '').toLowerCase() === 'rtl';
    var maxX = Math.max(8, window.innerWidth - 72);
    var maxY = Math.max(8, window.innerHeight - 72);
    var x = rtl ? window.innerWidth - ox - 56 : ox;
    x = Math.min(Math.max(8, x), maxX);
    var y = Math.min(Math.max(8, oy), maxY);
    host.style.left = x + 'px';
    host.style.top = y + 'px';
    host.style.right = 'auto';
    host.style.bottom = 'auto';
    // Keep the panel inside the viewport: open toward the roomier side.
    host.setAttribute('data-panel-x', x > window.innerWidth / 2 ? 'right' : 'left');
    host.setAttribute('data-panel-y', y > window.innerHeight / 2 ? 'up' : 'down');
  } else {
    if (position.indexOf('left') !== -1) host.style.left = '20px';
    else host.style.right = '20px';
    if (position.indexOf('top') === 0) host.style.top = '20px';
    else host.style.bottom = '20px';
  }
  // Named layout + shape radius are opt-in; no attribute means the base design.
  var LAYOUTS = ['pinned', 'poster', 'chat', 'mono', 'ledger'];
  if (LAYOUTS.indexOf(CONFIG.layout) !== -1) host.setAttribute('data-layout', CONFIG.layout);
  var radius = Number(CONFIG.radius);
  if (isFinite(radius) && radius > 0) {
    radius = Math.min(24, Math.max(0, radius));
    host.style.setProperty('--pw-layout-radius', radius + 'px');
  }
  // Optional opt-in scale (data-scale="0.85"): shrinks the launcher AND panel
  // together for dense sites. Default 1 keeps the existing fixed sizes; the
  // value is clamped to a safe range so the widget can never vanish or balloon.
  var scale = Number(CONFIG.scale);
  if (!isFinite(scale) || scale <= 0) scale = 1;
  scale = Math.min(1.2, Math.max(0.6, scale));
  if (scale !== 1) {
    host.style.transform = 'scale(' + scale + ')';
    host.style.transformOrigin =
      (position.indexOf('top') === 0 ? 'top' : 'bottom') + ' ' +
      (position.indexOf('left') !== -1 ? 'left' : 'right');
  }
  // Optional colour overrides. Flat data-color-* is the legacy base; the
  // per-theme data-color-light-*/dark-* groups are applied in applyTheme().
  var COLOR_VARS = {
    background: '--pw-bg', accent: '--pw-accent', text: '--pw-text',
    button: '--pw-user-bubble', bubble: '--pw-bot-bubble',
  };
  var HEX_COLOUR = /^#[0-9a-fA-F]{6}$/;
  var BASE_COLORS = {};
  var THEME_COLORS = { light: {}, dark: {}, contrast: {} };
  Object.keys(COLOR_VARS).forEach(function (name) {
    var value = scriptOption('color-' + name, '');
    if (HEX_COLOUR.test(value)) BASE_COLORS[name] = value;
    ['light', 'dark', 'contrast'].forEach(function (group) {
      var themed = scriptOption('color-' + group + '-' + name, '');
      if (HEX_COLOUR.test(themed)) THEME_COLORS[group][name] = themed;
    });
  });
  function resolveThemeColor(theme, name) {
    // Each theme has its own palette group and never borrows another theme's
    // colours. Every theme falls back to the legacy flat data-color-* value
    // so existing single-palette embeds keep working.
    if (theme === 'light' || theme === 'system') {
      return THEME_COLORS.light[name] || BASE_COLORS[name];
    }
    if (theme === 'contrast') {
      return THEME_COLORS.contrast[name] || BASE_COLORS[name];
    }
    return THEME_COLORS.dark[name] || BASE_COLORS[name];
  }
  function hexToRgb(hex) {
    var n = parseInt(String(hex || '').replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(function (v) {
      var h = Math.max(0, Math.min(255, Math.round(v))).toString(16);
      return h.length === 1 ? '0' + h : h;
    }).join('');
  }
  function mixHex(a, b, t) {
    var ra = hexToRgb(a), rb = hexToRgb(b);
    return rgbToHex([ra[0] + (rb[0] - ra[0]) * t, ra[1] + (rb[1] - ra[1]) * t, ra[2] + (rb[2] - ra[2]) * t]);
  }
  function relLum(hex) {
    var rgb = hexToRgb(hex).map(function (v) {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }
  function contrastRatio(a, b) {
    var la = relLum(a), lb = relLum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function bestInk(fills) {
    var white = '#ffffff', black = '#000000';
    var worstW = 21, worstB = 21;
    fills.forEach(function (fill) {
      if (!HEX_COLOUR.test(fill || '')) return;
      worstW = Math.min(worstW, contrastRatio(fill, white));
      worstB = Math.min(worstB, contrastRatio(fill, black));
    });
    return worstW >= worstB ? white : black;
  }
  var LIGHT_DERIVED_VARS = ['--pw-surface', '--pw-border', '--pw-muted', '--pw-accent-ink', '--pw-focus', '--pw-focus-halo'];
  function applyThemeColors(theme) {
    if (theme === 'system') {
      theme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    Object.keys(COLOR_VARS).forEach(function (name) {
      var value = resolveThemeColor(theme, name);
      if (value) host.style.setProperty(COLOR_VARS[name], value);
      else host.style.removeProperty(COLOR_VARS[name]);
    });
    // Light colour templates supply the five identity colours; derive the
    // supporting surface/muted/border/ink/focus tokens from them so shared
    // shell controls stay readable instead of keeping unrelated defaults.
    // Dark and contrast keep their existing built-in token values unchanged.
    if (theme === 'light') {
      var bg = resolveThemeColor('light', 'background');
      var text = resolveThemeColor('light', 'text');
      if (HEX_COLOUR.test(bg) && HEX_COLOUR.test(text)) {
        var accent = resolveThemeColor('light', 'accent') || text;
        var button = resolveThemeColor('light', 'button') || accent;
        host.style.setProperty('--pw-surface', mixHex(bg, text, 0.06));
        host.style.setProperty('--pw-border', mixHex(bg, text, 0.55));
        host.style.setProperty('--pw-muted', mixHex(text, bg, 0.28));
        host.style.setProperty('--pw-accent-ink', bestInk([button, accent]));
        host.style.setProperty('--pw-focus', text);
        host.style.setProperty('--pw-focus-halo', bg);
      }
    } else {
      LIGHT_DERIVED_VARS.forEach(function (prop) { host.style.removeProperty(prop); });
    }
  }
  (document.body || document.documentElement).appendChild(host);

  var shadow = host.attachShadow({ mode: 'open' });

  /* ---------------------------------------------------------------------
   * Theme
   *
   * Every colour in the widget is a custom property, so switching themes is
   * one attribute on the host rather than a second set of rules. Two things
   * worth knowing:
   *
   * - Custom properties cross the shadow boundary, so a host page CAN override
   *   these by setting --pw-accent on :root. Nothing leaks in implicitly,
   *   which is what keeps the isolation intact.
   *
   * - The palette is grayscale by design: every value has r == g == b, and the
   *   two themes are inverses of each other rather than separate designs. The
   *   accent is a surface, not a hue: near-white on charcoal, near-black on
   *   white. That is what lets user bubbles, the send button and the launcher
   *   read as solid blocks. A host overriding --pw-accent opts out of this.
   *
   * - Text never uses --pw-accent. On this palette the accent IS the background
   *   of inverted blocks, so keying text to it would put it on its own colour.
   *   --pw-text on --pw-bg clears 17:1 dark and 18.9:1 light, and --pw-muted
   *   clears 7.3:1 and 6.5:1.
   * ------------------------------------------------------------------ */

  var THEME_KEY = 'ai_chat_theme_v1';

  /* Critical CSS injected at load: just enough to style the launcher and keep
     the panel hidden. The full stylesheet is injected on the first interaction
     (open / theme toggle / send), so the bulk of the CSS is not parsed until
     the visitor actually uses the widget. */
  var CORE_STYLES = [
    ':host { all: initial; font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }',
    '*, *::before, *::after { box-sizing: border-box; }',
    ':host, :host([data-theme="dark"]) {',
    '  --pw-bg: #101010; --pw-surface: #1a1a1a; --pw-border: #3c3c3c;',
    '  --pw-text: #ededed; --pw-muted: #a0a0a0; --pw-accent: #ededed;',
    '  --pw-accent-ink: #101010; --pw-user-bubble: #ededed; --pw-bot-bubble: #1f1f1f;',
    '  --pw-focus: #ffffff; --pw-focus-halo: #000000;',
    '}',
    ':host([data-theme="light"]) {',
    '  --pw-bg: #ffffff; --pw-surface: #f2f2f2; --pw-border: #c4c4c4;',
    '  --pw-text: #111111; --pw-muted: #5e5e5e; --pw-accent: #111111;',
    '  --pw-accent-ink: #ffffff; --pw-user-bubble: #111111; --pw-bot-bubble: #f2f2f2;',
    '  --pw-focus: #000000; --pw-focus-halo: #ffffff;',
    '}',
    ':host([data-theme="contrast"]) {',
    '  --pw-bg: #000000; --pw-surface: #000000; --pw-border: #ffffff;',
    '  --pw-text: #ffffff; --pw-muted: #ffffff; --pw-accent: #ffff00;',
    '  --pw-accent-ink: #000000; --pw-user-bubble: #ffff00; --pw-bot-bubble: #000000;',
    '  --pw-focus: #ffff00; --pw-focus-halo: #000000;',
    '}',
    '.pw-launcher {',
    '  width: 56px; height: 56px; border-radius: 0; border: 1px solid var(--pw-border);',
    '  background: var(--pw-user-bubble); color: var(--pw-accent-ink); cursor: pointer;',
    '  display: flex; align-items: center; justify-content: center;',
    '  transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease;',
    '}',
    '.pw-launcher:hover { background: var(--pw-accent-ink); color: var(--pw-user-bubble); }',
    '.pw-launcher:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 2px; box-shadow: 0 0 0 4px var(--pw-focus-halo); }',
    '.pw-launcher svg { width: 24px; height: 24px; }',
    '.pw-launcher .pw-close { display: none; }',
    '.pw-launcher[aria-expanded="true"] .pw-bubble { display: none; }',
    '.pw-launcher[aria-expanded="true"] .pw-close { display: block; }',
    /* Icon micro-interactions for the launcher. Kept in the critical CSS so they
       work before the panel (and the full stylesheet) is ever opened. These are
       plain-CSS ports of Lucide Animated's hover states: a pop on the message
       bubble and a quarter-turn on the close cross. */
    '.pw-launcher .pw-ic { display: block; transform-origin: center; }',
    '.pw-launcher .pw-bubble .pw-ic { transition: transform 220ms ease; }',
    '.pw-launcher:hover .pw-bubble .pw-ic, .pw-launcher:focus-visible .pw-bubble .pw-ic { animation: pw-ic-pop 520ms cubic-bezier(.34,1.56,.64,1); }',
    '@keyframes pw-ic-pop { 0% { transform: scale(1); } 35% { transform: scale(1.12); } 70% { transform: scale(.96); } 100% { transform: scale(1); } }',
    '.pw-launcher .pw-close .pw-ic { transition: transform 260ms ease; }',
    '.pw-launcher:hover .pw-close .pw-ic, .pw-launcher:focus-visible .pw-close .pw-ic { transform: rotate(90deg); }',
    '@media (prefers-reduced-motion: reduce) {',
    '  .pw-launcher .pw-ic { animation: none !important; transition: none !important; transform: none !important; }',
    '}',
    '.pw-panel { display: none; }',
  ].join('\n');

  var STYLES = [
    /* The system stack lives on :host, not on .pw-panel, because the launcher sits
     outside the panel. Setting it only on the panel left the launcher on the UA
     serif default, since `all: initial` on the host resets the inherited font.
     A webfont would mean a request to a third-party CDN on every host page,
     which is a poor trade for a one-script-tag component. */
    ':host { all: initial; font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }',
    '*, *::before, *::after { box-sizing: border-box; }',

    /* Visually hidden but exposed to assistive tech (offscreen live region). */
    '.pw-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }',

    /* --- palette ----------------------------------------------------
     * Grayscale only: every value below has r == g == b, and the two
     * themes are inverses rather than separate designs. --pw-accent is the
     * inverted fill shared by user bubbles, the send button and the launcher. */
    ':host, :host([data-theme="dark"]) {',
    '  --pw-bg: #101010;',
    '  --pw-surface: #1a1a1a;',
    '  --pw-border: #3c3c3c;',
    '  --pw-text: #ededed;',
    '  --pw-muted: #a0a0a0;',
    '  --pw-accent: #ededed;',
    '  --pw-accent-ink: #101010;',
    '  --pw-user-bubble: #ededed;',
    '  --pw-bot-bubble: #1f1f1f;',
    '  --pw-focus: #ffffff;',
    '  --pw-focus-halo: #000000;',
    '}',
    ':host([data-theme="light"]) {',
    '  --pw-bg: #ffffff;',
    '  --pw-surface: #f2f2f2;',
    '  --pw-border: #c4c4c4;',
    '  --pw-text: #111111;',
    '  --pw-muted: #5e5e5e;',
    '  --pw-accent: #111111;',
    '  --pw-accent-ink: #ffffff;',
    '  --pw-user-bubble: #111111;',
    '  --pw-bot-bubble: #f2f2f2;',
    '  --pw-focus: #000000;',
    '  --pw-focus-halo: #ffffff;',
    '}',
    /* High-contrast: pure black/white with a yellow accent. Borders are white
       so every boundary is visible; muted text stays full-white (no grey).
       The focus ring is yellow with a black halo, so it stays visible on both
       the black surfaces and the yellow user bubble. */
    ':host([data-theme="contrast"]) {',
    '  --pw-bg: #000000;',
    '  --pw-surface: #000000;',
    '  --pw-border: #ffffff;',
    '  --pw-text: #ffffff;',
    '  --pw-muted: #ffffff;',
    '  --pw-accent: #ffff00;',
    '  --pw-accent-ink: #000000;',
    '  --pw-user-bubble: #ffff00;',
    '  --pw-bot-bubble: #000000;',
    '  --pw-focus: #ffff00;',
    '  --pw-focus-halo: #000000;',
    '}',
    /* Stronger boundaries in high contrast: 2px on the panel, bot bubbles and
       the composer, so edges do not rely on a 1px white line alone. */
    ':host([data-theme="contrast"]) .pw-panel { border-width: 2px; }',
    ':host([data-theme="contrast"]) .pw-msg.bot { border-width: 2px; }',
    ':host([data-theme="contrast"]) .pw-inputrow textarea { border-width: 2px; }',
    ':host([data-theme="contrast"]) .pw-launcher { border-width: 2px; }',

    /* --- launcher --------------------------------------------------- */
    '.pw-launcher {',
    '  width: 56px; height: 56px; border-radius: 0; border: 1px solid var(--pw-border);',
    '  background: var(--pw-user-bubble); color: var(--pw-accent-ink); cursor: pointer;',
    '  display: flex; align-items: center; justify-content: center;',
    /* No depth, so hover inverts the fill instead of scaling. A transform
       reads as polish this palette deliberately does not have. */
    '  transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease;',
    '}',
    '.pw-launcher:hover { background: var(--pw-accent-ink); color: var(--pw-user-bubble); }',
    /* Focus rings are kept on purpose: they are accessibility, not decoration. */
    '.pw-launcher:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 2px; box-shadow: 0 0 0 4px var(--pw-focus-halo); }',
    '.pw-launcher svg { width: 24px; height: 24px; }',
    '.pw-launcher .pw-close { display: none; }',
    '.pw-launcher[aria-expanded="true"] .pw-bubble { display: none; }',
    '.pw-launcher[aria-expanded="true"] .pw-close { display: block; }',

    /* --- panel ------------------------------------------------------ */
    '.pw-panel {',
    '  position: absolute; right: 0; bottom: 68px; width: 380px;',
    '  max-width: calc(100vw - 32px); height: 560px;',
    '  max-height: calc(100vh - 120px);',
    '  background: var(--pw-bg); border-radius: 0; box-shadow: none;',
    '  display: none; flex-direction: column; overflow: hidden;',
    '  color: var(--pw-text); line-height: 1.5; border: 1px solid var(--pw-border);',
    /* Closed state is also the close-animation target: slide down + fade out,
       then display:none once the transition finishes (allow-discrete). */
    '  opacity: 0; transform: translateY(20px);',
    '  transition: opacity 200ms ease-out, transform 200ms ease-out,',
    '    background-color 200ms ease, color 200ms ease, border-color 200ms ease,',
    '    display 200ms allow-discrete;',
    '}',
    '.pw-panel.open {',
    '  display: flex; opacity: 1; transform: translateY(0);',
    '  transition: opacity 250ms ease-out, transform 250ms ease-out,',
    '    background-color 200ms ease, color 200ms ease, border-color 200ms ease,',
    '    display 250ms allow-discrete;',
    '}',
    '@starting-style { .pw-panel.open { opacity: 0; transform: translateY(20px); } }',
    /* Panel opens away from the launcher corner (56px launcher + 12px gap),
       never overlapping it and clamped to the viewport width:
       bottom-right -> left of launcher, bottom-aligned;
       bottom-left  -> right of launcher, bottom-aligned;
       top-right    -> left of launcher, below it;
       top-left     -> right of launcher, below it. */
    ':host([data-position="bottom-right"]) .pw-panel { left: auto; right: 0; top: auto; bottom: 68px; }',
    ':host([data-position="bottom-left"]) .pw-panel { left: 0; right: auto; top: auto; bottom: 68px; }',
    ':host([data-position="top-right"]) .pw-panel { left: auto; right: 0; top: 68px; bottom: auto; }',
    ':host([data-position="top-left"]) .pw-panel { left: 0; right: auto; top: 68px; bottom: auto; }',
    ':host([data-position^="top"]) .pw-tip { top: 4.5rem; bottom: auto; }',
    ':host([data-position^="top"]) .pw-jump { top: 4.4rem; bottom: auto; }',

    /* --- header ----------------------------------------------------- */
    '.pw-header {',
    '  background: var(--pw-bg); color: var(--pw-text); padding: 0.6rem 0.75rem;',
    '  display: flex; align-items: center; gap: 0.5rem; flex: 0 0 auto;',
    '  border-bottom: 1px solid var(--pw-border);',
    '}',
    '.pw-brand { display: flex; flex-direction: column; line-height: 1.15; min-width: 0; }',
    /* --pw-text, not --pw-accent: on this palette the accent is the fill of an
       inverted block, so keying the wordmark to it would put text on its own
       colour. */
    '.pw-brand b { font-size: 0.95rem; font-weight: 800; letter-spacing: .06em; color: var(--pw-text); }',
    '.pw-brand span { font-size: 0.65rem; font-weight: 500; color: var(--pw-muted); letter-spacing: .04em; }',

    /* Status is a word. A grayscale palette has no colour left to say ready
       from busy from error, so the label carries it and the square is only a
       secondary cue: filled when ready, blinking when busy, hollow on error. */
    '.pw-state {',
    '  font-size: 0.6rem; letter-spacing: .08em; text-transform: uppercase;',
    '  color: var(--pw-muted); border: 1px solid var(--pw-border);',
    '  padding: 0.15rem 0.3rem; white-space: nowrap;',
    '}',
    '.pw-status {',
    '  width: 8px; height: 8px; border-radius: 0; background: var(--pw-text);',
    '  flex: 0 0 auto;',
    '}',
    '.pw-status.busy { background: var(--pw-muted); animation: pw-blink 1.2s infinite; }',
    '.pw-status.error, .pw-status.fallback { background: transparent; border: 1px solid var(--pw-text); }',

    '.pw-iconbtn {',
    '  margin-left: auto; background: transparent; color: var(--pw-muted);',
    '  border: 1px solid var(--pw-border); border-radius: 0; padding: 0.35rem;',
    '  cursor: pointer; display: flex; align-items: center; justify-content: center;',
    '}',
    '.pw-iconbtn svg { width: 15px; height: 15px; display: block; }',
    '.pw-iconbtn:hover { color: var(--pw-text); border-color: var(--pw-text); }',
    '.pw-iconbtn:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-iconbtn + .pw-iconbtn { margin-left: 0.3rem; }',
    '.pw-hbtn {',
    '  margin-left: auto; background: transparent; color: var(--pw-muted);',
    '  border: 1px solid var(--pw-border); border-radius: 0; padding: 0.3rem 0.55rem;',
    '  font-size: 0.75rem; cursor: pointer; font-family: inherit;',
    '}',
    '.pw-hbtn + .pw-hbtn, .pw-hbtn + .pw-iconbtn { margin-left: 0.3rem; }',
    '.pw-hbtn:hover { color: var(--pw-text); border-color: var(--pw-text); }',
    '.pw-hbtn:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',

    /* --- context bar ------------------------------------------------ */
    '.pw-context {',
    '  padding: 0.5rem 0.85rem; background: var(--pw-surface);',
    '  border-bottom: 1px solid var(--pw-border); font-size: 0.75rem;',
    '  color: var(--pw-muted); display: flex; gap: 0.4rem; align-items: flex-start;',
    '  flex: 0 0 auto;',
    '}',
    /* A drawn square rather than a bullet character, so it does not depend on the
       platform having a glyph for one. */
    '.pw-context .pw-dot { width: 6px; height: 6px; margin-top: 5px; background: var(--pw-text); flex: 0 0 auto; }',
    '.pw-context .pw-ctext { min-width: 0; }',
    '.pw-context strong { color: var(--pw-text); font-weight: 600; }',

    /* --- messages --------------------------------------------------- */
    '.pw-log {',
    '  flex: 1 1 auto; overflow-y: auto; padding: 0.75rem;',
    '  display: flex; flex-direction: column; gap: 0.6rem;',
    '  background: var(--pw-bg);',
    '}',
    /* Top spacer that stands in for the virtualised (not rendered) history, so
       the scrollbar keeps a stable height as the window slides. */
    '.pw-spacer { flex: 0 0 auto; }',

    '.pw-msg { max-width: 88%; padding: 0.55rem 0.7rem; border-radius: 0; font-size: 0.875rem; word-wrap: break-word; overflow-wrap: anywhere; transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease; content-visibility: auto; contain-intrinsic-size: auto 48px; }',
    /* New bubbles fade and slide in once; the class is removed on completion. */
    '.pw-msg--enter { animation: pw-msg-enter 200ms ease-out; }',
    '@keyframes pw-msg-enter { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }',
    /* The user bubble is the inverted fill, so it needs no border: the edge is
       the contrast against the log. The bot bubble is an outlined box. */
    '.pw-msg.user { align-self: flex-end; background: var(--pw-user-bubble); color: var(--pw-accent-ink); }',
    '.pw-msg.bot { align-self: flex-start; background: var(--pw-bot-bubble); color: var(--pw-text); border: 1px solid var(--pw-border); }',
    /* Dashed, not red: with the palette grayscale the border is the only thing
       left that can say "this one is not a reply". */
    '.pw-msg.error { background: var(--pw-surface); color: var(--pw-text); border: 1px dashed var(--pw-muted); align-self: flex-start; }',
    /* Retry control shown under recoverable errors. */
    '.pw-retry { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.4rem; }',
    '.pw-retry-btn { font: inherit; font-size: 0.75rem; padding: 0.2rem 0.6rem; border: 1px solid var(--pw-border); background: var(--pw-surface); color: var(--pw-text); border-radius: 4px; cursor: pointer; }',
    '.pw-retry-btn:hover { border-color: var(--pw-muted); }',
    '.pw-retry-btn:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-retry-count { font-size: 0.7rem; color: var(--pw-muted); }',
    '.pw-rate-count { font-size: 0.75rem; font-weight: 600; }',
    '.pw-msg code.md-inline { background: transparent; border: 1px solid currentColor; padding: 0 0.25em; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.85em; }',
    '.pw-msg pre.md-pre { background: var(--pw-surface); color: var(--pw-text); padding: 0.6rem; overflow-x: auto; margin: 0.5rem 0; font-size: 0.8rem; border: 1px solid var(--pw-border); }',
    /* Underline, not colour: it is the one link affordance grayscale keeps. */
    '.pw-msg a { color: var(--pw-text); text-decoration: underline; }',
    '.pw-msg.user a { color: var(--pw-accent-ink); }',
    '.pw-msg ul, .pw-msg ol { margin: 0.4rem 0; padding-left: 1.15rem; }',
    '.pw-msg ol { list-style: decimal; }',
    '.pw-msg strong { font-weight: 700; }',
    '.pw-img { display: block; max-width: 100%; height: auto; margin: 0.35rem 0; border-radius: 4px; }',
    '.pw-img-fallback { display: inline-block; font-size: 0.75rem; color: var(--pw-text); border: 1px dashed var(--pw-border); padding: 0.2rem 0.4rem; border-radius: 4px; text-decoration: underline; }',

    /* --- feedback buttons ------------------------------------------- */
    '.pw-feedback { display: flex; gap: 0.3rem; margin-top: 0.45rem; }',
    '.pw-fb-btn {',
    '  width: 24px; height: 24px; padding: 0; display: inline-flex; align-items: center; justify-content: center;',
    '  border: 1px solid var(--pw-border); background: var(--pw-surface); color: var(--pw-muted);',
    '  border-radius: 4px; cursor: pointer;',
    '}',
    '.pw-fb-btn svg { width: 13px; height: 13px; }',
    '.pw-fb-btn:hover { color: var(--pw-text); border-color: var(--pw-muted); }',
    '.pw-fb-btn:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-fb-btn[aria-pressed="true"] { background: var(--pw-accent); border-color: var(--pw-accent); color: var(--pw-accent-ink); }',
    '.pw-fb-btn:disabled { cursor: default; opacity: .5; }',
    '.pw-fb-btn[aria-pressed="true"]:disabled { opacity: 1; }',

    /* --- icon micro-interactions (plain-CSS Lucide Animated ports) --- */
    /* Transforms are applied to the SVG box, so the geometry inside keeps its
       own coordinates and nothing needs transform-box gymnastics. */
    '.pw-ic { display: block; transform-origin: center; }',
    '.pw-theme .pw-ic { transition: transform 420ms cubic-bezier(.34,1.56,.64,1); }',
    /* Sun: the rays spin a full 90deg (a 45deg step would rest identical). */
    '.pw-theme:hover .pw-ic-sun, .pw-theme:focus-visible .pw-ic-sun { transform: rotate(90deg); }',
    /* Moon: a short swing, which a plain rotate reads poorly for. */
    '.pw-theme:hover .pw-ic-moon, .pw-theme:focus-visible .pw-ic-moon { animation: pw-ic-swing 700ms ease-in-out; }',
    '@keyframes pw-ic-swing { 0%, 100% { transform: rotate(0deg); } 30% { transform: rotate(-18deg); } 65% { transform: rotate(10deg); } }',
    /* Contrast: the half turns to the other side. */
    '.pw-theme:hover .pw-ic-contrast, .pw-theme:focus-visible .pw-ic-contrast { transform: rotate(180deg); }',
    '.pw-send .pw-ic { transition: transform 180ms ease; }',
    '.pw-send:hover:not(:disabled) .pw-ic, .pw-send:focus-visible .pw-ic { transform: translateX(2px); }',
    /* The horizontal line redraws itself as the plane nudges forward. */
    '.pw-send-line { stroke-dasharray: 18; stroke-dashoffset: 0; }',
    '.pw-send:hover:not(:disabled) .pw-send-line, .pw-send:focus-visible .pw-send-line { animation: pw-ic-line 520ms ease; }',
    '@keyframes pw-ic-line { 0% { stroke-dashoffset: 18; } 100% { stroke-dashoffset: 0; } }',
    '.pw-fb-btn .pw-ic { transition: transform 200ms cubic-bezier(.34,1.56,.64,1); }',
    '.pw-fb-up:hover:not(:disabled) .pw-ic, .pw-fb-up:focus-visible .pw-ic { transform: translateY(-2px) rotate(-8deg); }',
    '.pw-fb-down:hover:not(:disabled) .pw-ic, .pw-fb-down:focus-visible .pw-ic { transform: translateY(2px) rotate(8deg); }',

    /* --- proactive feedback tip ------------------------------------- */
    '.pw-tip {',
    '  position: absolute; left: 0.6rem; right: 0.6rem; bottom: 4.5rem;',
    '  display: flex; gap: 0.5rem; align-items: flex-start;',
    '  padding: 0.5rem 0.6rem; font-size: 0.75rem; line-height: 1.35;',
    '  background: var(--pw-surface); color: var(--pw-text);',
    '  border: 1px solid var(--pw-border); box-shadow: 0 2px 10px rgba(0,0,0,.18);',
    '}',
    '.pw-tip[hidden] { display: none; }',
    '.pw-tip-text { flex: 1 1 auto; }',
    '.pw-tip-close {',
    '  flex: 0 0 auto; width: 20px; height: 20px; padding: 0; line-height: 1;',
    '  border: 1px solid var(--pw-border); background: transparent; color: var(--pw-muted);',
    '  font-size: 0.95rem; cursor: pointer; border-radius: 4px;',
    '}',
    '.pw-tip-close:hover { color: var(--pw-text); border-color: var(--pw-muted); }',
    '.pw-tip-close:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',

    /* Headings are a safety net for markdown the model should not have used.
       Deliberately small: these live in a 380px bubble, where a real <h2> at
       1.5em would wrap onto three lines. */
    '.pw-msg .md-h { display: block; font-weight: 700; letter-spacing: -.01em; margin-top: 0.35rem; }',
    '.pw-msg .md-h1 { font-size: 1rem; border-bottom: 1px solid var(--pw-border); padding-bottom: 0.2rem; }',
    '.pw-msg .md-h2 { font-size: 0.94rem; }',
    '.pw-msg .md-h3 { font-size: 0.875rem; }',
    '.pw-msg .md-quote { display: block; border-left: 1px solid var(--pw-text); padding-left: 0.6rem; opacity: .85; }',
    /* Citation and confidence lines: quieter than the answer, still readable.
       The source line is underlined because it carries the page URL. */
    '.pw-sources { display: block; margin-top: 0.35rem; font-size: 0.72rem; color: var(--pw-muted); text-decoration: underline; }',
    '.pw-conf { display: block; margin-top: 0.3rem; font-size: 0.72rem; font-style: italic; color: var(--pw-muted); }',

    /* The committed markdown wrapper is layout-transparent, so the live tail
       and caret sit in the same flow as the rendered markdown. */
    '.pw-md { display: contents; }',
    /* Typewriter caret: a thin blinking bar at the writing edge. `is-idle`
       keeps it in the layout but invisible, so finishing does not shift text. */
    '.pw-caret {',
    '  display: inline-block; width: 2px; height: 1em; margin-left: 2px;',
    '  vertical-align: -0.15em; background: currentColor; border-radius: 1px;',
    '  animation: pw-caret-blink 1.05s step-end infinite;',
    '}',
    '.pw-caret.is-idle { animation: none; opacity: 0; }',
    '@keyframes pw-caret-blink { 0%, 55% { opacity: .8; } 56%, 100% { opacity: 0; } }',
    /* Newly revealed characters fade in; older ones stay fully opaque. */
    '.pw-fade { animation: pw-fade-in 180ms ease-out both; }',
    '@keyframes pw-fade-in { from { opacity: 0; } to { opacity: 1; } }',

    /* Typing / skeleton bubble shown while the first token is in flight.
       No dots: a text label plus shimmering placeholder lines. */
    '.pw-typing {',
    /* No overflow clipping on the bubble: the label must never be cut off.
       The shimmer is clipped by its own .pw-shimmer wrapper instead. */
    '  position: relative; align-self: flex-start; max-width: 88%;',
    '  display: flex; flex-direction: column; gap: 0.45rem;',
    '  padding: 0.85rem; background: var(--pw-bot-bubble); color: var(--pw-text);',
    '  border: 1px solid var(--pw-border);',
    '  transition: opacity 200ms ease-out, transform 200ms ease-out;',
    '}',
    /* Crossfade out when the first chunk arrives; the real bubble fades in. */
    '.pw-typing--leave { opacity: 0; transform: translateY(-4px); }',
    /* Shimmer lives in an absolutely-positioned, overflow-hidden wrapper so the
       sweeping band is clipped to the bubble without clipping the label. */
    '.pw-shimmer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }',
    '.pw-shimmer::after {',
    '  content: ""; position: absolute; inset: 0;',
    '  background: linear-gradient(100deg, transparent 30%, rgba(128,128,128,.18) 50%, transparent 70%);',
    '  transform: translateX(-100%);',
    '  animation: pw-shimmer 1.5s ease-in-out infinite;',
    '}',
    '@keyframes pw-shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(100%); } }',
    ':host([data-theme="contrast"]) .pw-shimmer::after { background: linear-gradient(100deg, transparent 30%, rgba(255,255,0,.3) 50%, transparent 70%); }',
    '.pw-typing-label { font-size: 0.8rem; line-height: 1.5; color: var(--pw-muted); }',
    '.pw-skeleton { display: flex; flex-direction: column; gap: 0.4rem; }',
    '.pw-skel-line {',
    '  display: block; height: 8px; border-radius: 4px; background: var(--pw-muted);',
    '  opacity: .3; animation: pw-skel-pulse 1.2s ease-in-out infinite;',
    '}',
    '@keyframes pw-skel-pulse { 0%, 100% { opacity: .3; } 50% { opacity: .7; } }',
    '@keyframes pw-blink { 0%,60%,100% { opacity: .3; } 30% { opacity: 1; } }',

    /* --- input ------------------------------------------------------ */
    '.pw-inputrow {',
    '  display: flex; gap: 0.5rem; padding: 0.6rem;',
    '  border-top: 1px solid var(--pw-border); background: var(--pw-bg); flex: 0 0 auto; align-items: flex-end;',
    '  transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease;',
    '}',
    '.pw-inputrow textarea {',
    '  flex: 1; border: 1px solid var(--pw-border); border-radius: 0; padding: 0.55rem 0.7rem;',
    '  font: inherit; font-size: 0.875rem; resize: none; max-height: 96px;',
    '  min-height: 38px; line-height: 1.4; background: var(--pw-surface); color: var(--pw-text);',
    '}',
    '.pw-input { transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease; }',
    /* Brief scale pulse on send: the button compresses a little more than the input. */
    '.pw-send--pulse { animation: pw-send-pulse 150ms ease-out; }',
    '@keyframes pw-send-pulse { 0% { transform: scale(1); } 50% { transform: scale(0.9); } 100% { transform: scale(1); } }',
    '.pw-input--pulse { animation: pw-input-pulse 150ms ease-out; }',
    '@keyframes pw-input-pulse { 0% { transform: scale(1); } 50% { transform: scale(0.98); } 100% { transform: scale(1); } }',
    '.pw-inputrow textarea::placeholder { color: var(--pw-muted); }',
    '.pw-inputrow textarea:focus { outline: 2px solid var(--pw-focus); outline-offset: -1px; box-shadow: inset 0 0 0 2px var(--pw-focus-halo); }',
    '.pw-send {',
    '  background: var(--pw-user-bubble); color: var(--pw-accent-ink);',
    '  border: 1px solid var(--pw-user-bubble); border-radius: 0;',
    '  width: 38px; height: 38px; flex: 0 0 auto; cursor: pointer;',
    '  display: flex; align-items: center; justify-content: center;',
    '  transition: background-color .12s linear, color .12s linear;',
    '}',
    '.pw-send:hover:not(:disabled) { background: var(--pw-accent-ink); color: var(--pw-user-bubble); }',
    '.pw-send:disabled { opacity: .45; cursor: not-allowed; }',
    '.pw-send:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 2px; box-shadow: 0 0 0 4px var(--pw-focus-halo); }',

    '.pw-note { padding: 0 0.7rem 0.55rem; font-size: 0.65rem; color: var(--pw-muted); text-align: center; flex: 0 0 auto; }',

    /* Floating "jump to latest" pill, shown only when new text arrives while
       the reader has scrolled up. */
    '.pw-jump {',
    '  position: absolute; left: 50%; transform: translateX(-50%); bottom: 4.4rem;',
    '  z-index: 2; padding: 0.35rem 0.7rem; font: inherit; font-size: 0.72rem;',
    '  background: var(--pw-text); color: var(--pw-bg); border: 1px solid var(--pw-border);',
    '  border-radius: 999px; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.18);',
    '  transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease;',
    '}',
    '.pw-jump[hidden] { display: none; }',
    '.pw-jump:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 2px; box-shadow: 0 0 0 4px var(--pw-focus-halo); }',

    /* Starter question chips. Buttons, not divs, so they are keyboard
       reachable and announced correctly. */
    '.pw-chips { display: flex; flex-direction: column; gap: 0.35rem; padding: 0 0.75rem 0.6rem; }',
    /* [hidden] must win over display:flex, otherwise hiding has no effect
       because the class rule is more specific than the UA stylesheet. */
    '.pw-chips[hidden] { display: none; }',
    '.pw-chip {',
    '  display: flex; align-items: flex-start; gap: 0.45rem; width: 100%;',
    '  text-align: left; font: inherit; font-size: 0.8rem; line-height: 1.4;',
    '  background: transparent; color: var(--pw-text);',
    '  border: 1px solid var(--pw-border); border-radius: 0;',
    '  padding: 0.45rem 0.55rem; cursor: pointer;',
    '  transition: background-color .12s linear, color .12s linear;',
    '}',
    '.pw-chip:hover:not(:disabled) { background: var(--pw-text); color: var(--pw-bg); }',
    '.pw-chip:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-chip:disabled { opacity: .45; cursor: not-allowed; }',
    '.pw-chip .pw-chip-icon { color: var(--pw-muted); flex: 0 0 auto; margin-top: 1px; }',
    /* Long questions wrap within the chip; a word longer than the row (URLs,
       SKUs) breaks anywhere rather than pushing the chip past the panel. */
    '.pw-chip .pw-chip-text { min-width: 0; overflow-wrap: anywhere; }',
    /* Inherits the inverted fill, so the marker cannot go stranded mid-grey. */
    '.pw-chip:hover:not(:disabled) .pw-chip-icon { color: inherit; }',
    '.pw-chips-note { font-size: 0.6rem; letter-spacing: .08em; text-transform: uppercase; color: var(--pw-muted); margin: 0 0 0.2rem; }',

    /* --- visual grounding: ask-about-part toggle, selected chip, Show me --- */
    '.pw-composer-tools { display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; padding: 0.45rem 0.6rem 0; background: var(--pw-bg); flex: 0 0 auto; }',
    '.pw-askbtn { font: inherit; font-size: 0.72rem; padding: 0.3rem 0.55rem; border: 1px solid var(--pw-border); background: transparent; color: var(--pw-muted); border-radius: 0; cursor: pointer; }',
    '.pw-askbtn:hover { color: var(--pw-text); border-color: var(--pw-text); }',
    '.pw-askbtn:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-askbtn[aria-pressed="true"] { background: var(--pw-accent); border-color: var(--pw-accent); color: var(--pw-accent-ink); }',
    '.pw-selected { display: inline-flex; align-items: center; gap: 0.35rem; max-width: 100%; font-size: 0.72rem; padding: 0.25rem 0.3rem 0.25rem 0.55rem; border: 1px solid var(--pw-border); background: var(--pw-surface); color: var(--pw-text); border-radius: 0; }',
    '.pw-selected[hidden] { display: none; }',
    '.pw-selected-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '.pw-selected-remove { flex: 0 0 auto; width: 20px; height: 20px; line-height: 1; padding: 0; border: 1px solid var(--pw-border); background: transparent; color: var(--pw-muted); cursor: pointer; border-radius: 4px; font-size: 0.8rem; }',
    '.pw-selected-remove:hover { color: var(--pw-text); border-color: var(--pw-text); }',
    '.pw-selected-remove:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-showme { display: inline-block; margin-top: 0.45rem; font: inherit; font-size: 0.72rem; padding: 0.25rem 0.55rem; border: 1px solid var(--pw-border); background: transparent; color: var(--pw-text); border-radius: 999px; cursor: pointer; }',
    '.pw-showme:hover { background: var(--pw-text); color: var(--pw-bg); }',
    '.pw-showme:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',

    /* --- generated widget cards ---------------------------------------- */
    '.pw-card { margin-top: 0.55rem; border: 1px solid var(--pw-border); background: var(--pw-surface); padding: 0.55rem 0.6rem; }',
    '.pw-card-title { font-weight: 700; font-size: 0.82rem; margin-bottom: 0.4rem; }',
    '.pw-card-scroll { overflow-x: auto; }',
    '.pw-card-table { border-collapse: collapse; width: 100%; font-size: 0.78rem; }',
    '.pw-card-table th, .pw-card-table td { border: 1px solid var(--pw-border); padding: 0.3rem 0.4rem; text-align: left; vertical-align: top; }',
    '.pw-card-table thead th { background: var(--pw-bot-bubble); padding: 0; }',
    '.pw-card-sort { font: inherit; font-weight: 700; width: 100%; text-align: left; padding: 0.3rem 0.4rem; background: transparent; border: 0; color: inherit; cursor: pointer; }',
    '.pw-card-sort:hover { text-decoration: underline; }',
    '.pw-card-sort:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: -2px; }',
    '.pw-flashcard { display: block; width: 100%; font: inherit; font-size: 0.85rem; text-align: left; padding: 0.7rem; border: 1px solid var(--pw-border); background: var(--pw-bot-bubble); color: var(--pw-text); border-radius: 0; cursor: pointer; min-height: 64px; }',
    '.pw-flashcard[hidden] { display: none; }',
    '.pw-flashcard:hover { border-color: var(--pw-text); }',
    '.pw-flashcard:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-flash-back { display: block; margin-top: 0.3rem; }',
    '.pw-flash-back[hidden] { display: none; }',
    '.pw-card-nav { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.45rem; }',
    '.pw-flash-prev, .pw-flash-next, .pw-price-sort { font: inherit; font-size: 0.72rem; padding: 0.25rem 0.55rem; border: 1px solid var(--pw-border); background: transparent; color: var(--pw-text); border-radius: 999px; cursor: pointer; }',
    '.pw-flash-prev:hover, .pw-flash-next:hover, .pw-price-sort:hover { border-color: var(--pw-text); }',
    '.pw-flash-prev:focus-visible, .pw-flash-next:focus-visible, .pw-price-sort:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; box-shadow: 0 0 0 3px var(--pw-focus-halo); }',
    '.pw-flash-count { font-size: 0.72rem; color: var(--pw-muted); }',
    '.pw-timeline { list-style: none; margin: 0; padding: 0; }',
    '.pw-timeline li { margin: 0 0 0.35rem; }',
    '.pw-tl-btn { display: block; width: 100%; font: inherit; font-size: 0.8rem; text-align: left; padding: 0.4rem 0.5rem; border: 0; border-left: 2px solid var(--pw-border); background: transparent; color: var(--pw-text); cursor: pointer; }',
    '.pw-tl-btn:hover { border-left-color: var(--pw-text); }',
    '.pw-tl-btn:focus-visible { outline: 2px solid var(--pw-focus); outline-offset: 1px; }',
    '.pw-tl-date { display: inline-block; font-weight: 700; margin-right: 0.4rem; }',
    '.pw-tl-detail { display: block; margin-top: 0.25rem; color: var(--pw-muted); }',
    '.pw-tl-detail[hidden] { display: none; }',
    '.pw-price-list { list-style: none; margin: 0.45rem 0 0; padding: 0; }',
    '.pw-price-row { display: flex; flex-wrap: wrap; gap: 0.3rem 0.5rem; align-items: baseline; padding: 0.35rem 0; border-top: 1px solid var(--pw-border); font-size: 0.8rem; }',
    '.pw-price-name { font-weight: 600; }',
    '.pw-price-value { margin-left: auto; font-weight: 700; }',
    '.pw-price-note { flex-basis: 100%; color: var(--pw-muted); font-size: 0.72rem; }',
    '.pw-price-badge { font-size: 0.65rem; text-transform: uppercase; letter-spacing: .05em; border: 1px solid var(--pw-text); padding: 0.1rem 0.3rem; }',

    '@media (prefers-reduced-motion: reduce) {',
    '  /* Belt and braces: kill every animation and transition, including pseudo-elements. */',
    '  *, *::before, *::after {',
    '    animation-duration: 0.001ms !important;',
    '    animation-iteration-count: 1 !important;',
    '    transition-duration: 0.001ms !important;',
    '    scroll-behavior: auto !important;',
    '  }',
    '  .pw-status.busy, .pw-caret { animation: none; }',
    '  .pw-caret { opacity: 1; }',
    '  .pw-fade { animation: none; }',
    '  /* Static "AI is thinking..." bubble: no shimmer, no skeleton pulse, no lines. */',
    '  .pw-shimmer::after, .pw-skel-line { animation: none; }',
    '  .pw-typing { transition: none; }',
    '  .pw-skeleton, .pw-shimmer::after { display: none; }',
    '  .pw-msg--enter, .pw-send--pulse, .pw-input--pulse { animation: none; }',
    '  /* Icon micro-interactions: no spin, swing, draw or nudge. */',
    '  .pw-ic, .pw-send-line { animation: none !important; transition: none !important; transform: none !important; }',
    '}',

    '@media (max-width: 480px) {',
    '  .pw-panel { width: calc(100vw - 24px); height: calc(100vh - 100px); }',
    '  :host([data-position="bottom-left"]) .pw-panel, :host([data-position="top-left"]) .pw-panel, :host([data-position="custom"][data-panel-x="left"]) .pw-panel { left: 0; right: auto; }',
    '  :host([data-position="bottom-right"]) .pw-panel, :host([data-position="top-right"]) .pw-panel, :host([data-position="custom"][data-panel-x="right"]) .pw-panel { right: 0; left: auto; }',
    '}',

    /* --- opt-in shape, layout and custom position (default untouched) --- */
    '.pw-panel, .pw-launcher, .pw-msg, .pw-inputrow textarea, .pw-send { border-radius: var(--pw-layout-radius, 0); }',
    ':host([data-position="custom"][data-panel-y="up"]) .pw-panel { top: auto; bottom: 68px; }',
    ':host([data-position="custom"][data-panel-y="down"]) .pw-panel { top: 68px; bottom: auto; }',
    ':host([data-position="custom"][data-panel-x="right"]) .pw-panel { right: 0; left: auto; }',
    ':host([data-position="custom"][data-panel-x="left"]) .pw-panel { left: 0; right: auto; }',
    ':host([data-layout="pinned"]) .pw-panel { width: min(440px, calc(100vw - 24px)); }',
    ':host([data-layout="pinned"]) .pw-log { padding-bottom: 1.5rem; }',
    ':host([data-layout="poster"]) .pw-panel { width: min(520px, calc(100vw - 24px)); }',
    ':host([data-layout="poster"]) .pw-msg { font-size: 0.95rem; line-height: 1.65; }',
    ':host([data-layout="poster"]) .pw-header { padding-top: 0.9rem; padding-bottom: 0.9rem; }',
    ':host([data-layout="chat"]) .pw-panel { width: min(340px, calc(100vw - 24px)); }',
    ':host([data-layout="chat"]) .pw-msg { max-width: 94%; }',
    ':host([data-layout="mono"]) .pw-panel { width: min(380px, calc(100vw - 24px)); border-width: 2px; font-family: ui-monospace, Menlo, Consolas, monospace; }',
    ':host([data-layout="mono"]) .pw-msg { letter-spacing: 0; }',
    ':host([data-layout="ledger"]) .pw-panel { width: min(400px, calc(100vw - 24px)); border-left-width: 4px; }',
    ':host([data-layout="ledger"]) .pw-bot { border-left-width: 3px; }',
    '@media (max-width: 480px) {',
    '  :host([data-layout="poster"]) .pw-panel, :host([data-layout="pinned"]) .pw-panel, :host([data-layout="mono"]) .pw-panel, :host([data-layout="ledger"]) .pw-panel { width: calc(100vw - 24px); }',
    '}'
  ].join('\n');

  /* Icons: Lucide geometry (lucide-static, ISC licence), animated with plain CSS
     instead of Lucide Animated's React + Motion stack. Each root carries .pw-ic
     plus a per-icon class, and the stylesheet keys its hover/focus animations off
     those classes. stroke="currentColor", the existing sizes and aria-hidden on
     the decorative thumbs are all deliberately unchanged. */
  var SVG_BUBBLE = '<svg class="pw-ic pw-ic-bubble" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/></svg>';
  var SVG_CLOSE = '<svg class="pw-ic pw-ic-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  var SVG_SEND = '<svg class="pw-ic pw-ic-send" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path class="pw-send-line" d="M22 12H6"/><path d="M3.1 5.43a1 1 0 0 1 1.28-1.35l17 7a1 1 0 0 1 0 1.84l-17 7a1 1 0 0 1-1.28-1.35l2.5-5.28a3 3 0 0 0 0-2.58z"/></svg>';
  var SVG_SUN = '<svg class="pw-ic pw-ic-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
  var SVG_MOON = '<svg class="pw-ic pw-ic-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg>';
  var SVG_CONTRAST = '<svg class="pw-ic pw-ic-contrast" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 18a6 6 0 0 0 0-12z"/></svg>';
  var SVG_THUMBS_UP = '<svg class="pw-ic pw-ic-up" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88"/><path d="M7 10v12"/></svg>';
  var SVG_THUMBS_DOWN = '<svg class="pw-ic pw-ic-down" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88"/><path d="M17 14V2"/></svg>';

  shadow.innerHTML =
    '<style id="pw-style">' + CORE_STYLES + '</style>' +
    '<button class="pw-launcher" type="button" aria-expanded="false" aria-controls="pw-panel" aria-haspopup="dialog" aria-label="Open BOLD Page Assistant">' +
      '<span class="pw-bubble" aria-hidden="true">' + SVG_BUBBLE + '</span>' +
      '<span class="pw-close" aria-hidden="true">' + SVG_CLOSE + '</span>' +
    '</button>' +
    '<section class="pw-panel" id="pw-panel" role="dialog" aria-modal="true" aria-labelledby="pw-title" aria-describedby="pw-note" tabindex="-1">' +
      '<header class="pw-header">' +
        '<span class="pw-status" aria-hidden="true"></span>' +
        '<span class="pw-brand" id="pw-title"><b>' + escapeHtml(CONFIG.brand) + '</b><span>' + escapeHtml(CONFIG.tagline) + '</span></span>' +
        '<span class="pw-state">READY</span>' +
        '<button class="pw-iconbtn pw-theme" type="button" aria-label="Switch to light theme"></button>' +
        '<button class="pw-hbtn pw-clear" type="button" aria-label="Clear conversation">Clear</button>' +
        '<button class="pw-hbtn pw-close2" type="button" aria-label="Close chat">Close</button>' +
      '</header>' +
      '<div class="pw-context"><span class="pw-dot" aria-hidden="true"></span><span class="pw-ctext"></span></div>' +
      '<div class="pw-log" role="log" aria-live="polite" aria-relevant="additions text" aria-atomic="false" aria-label="Chat messages"></div>' +
      '<div class="pw-sr-only" id="pw-announcer" role="status" aria-live="polite" aria-atomic="true"></div>' +
      '<button class="pw-jump" type="button" hidden>New messages</button>' +
      '<div class="pw-chips" role="group" aria-label="Suggested questions" hidden></div>' +
      '<div class="pw-tip" id="pw-tip" role="status" aria-live="polite" hidden>' +
        '<span class="pw-tip-text">Was this reply helpful? Use the thumbs under a reply to rate it.</span>' +
        '<button class="pw-tip-close" type="button" aria-label="Dismiss tip">&times;</button>' +
      '</div>' +
      '<div class="pw-composer-tools">' +
        '<button class="pw-askbtn" type="button" aria-pressed="false" aria-label="Ask about part of page" title="Ask about part of page">Ask about part of page</button>' +
        '<span class="pw-selected" hidden><span class="pw-selected-text"></span><button class="pw-selected-remove" type="button" aria-label="Remove selected page context">&times;</button></span>' +
      '</div>' +
      '<div class="pw-inputrow">' +
        '<textarea id="pw-input" class="pw-input" rows="1" placeholder="' + escapeHtml(CONFIG.placeholder) + '" aria-label="Message" aria-describedby="pw-note" aria-keyshortcuts="Enter"></textarea>' +
        '<button class="pw-send" type="button" aria-label="' + escapeHtml(CONFIG.sendLabel) + '">' + SVG_SEND + '</button>' +
      '</div>' +
      '<p class="pw-note" id="pw-note">Page content is sent to the AI service for context. Not stored server-side.</p>' +
    '</section>';

  var launcher = shadow.querySelector('.pw-launcher');
  var panel = shadow.querySelector('.pw-panel');
  var logEl = shadow.querySelector('.pw-log');
  var contextEl = shadow.querySelector('.pw-ctext');
  var statusEl = shadow.querySelector('.pw-status');
  var stateEl = shadow.querySelector('.pw-state');
  var inputEl = shadow.querySelector('textarea');
  var sendBtn = shadow.querySelector('.pw-send');
  var clearBtn = shadow.querySelector('.pw-clear');
  var closeBtn = shadow.querySelector('.pw-close2');
  var themeBtn = shadow.querySelector('.pw-theme');
  var chipsEl = shadow.querySelector('.pw-chips');
  var jumpBtn = shadow.querySelector('.pw-jump');
  var announcer = shadow.querySelector('#pw-announcer');
  var tipEl = shadow.querySelector('.pw-tip');
  var tipTextEl = shadow.querySelector('.pw-tip-text');
  var tipCloseBtn = shadow.querySelector('.pw-tip-close');
  var askBtn = shadow.querySelector('.pw-askbtn');
  var selectedChipEl = shadow.querySelector('.pw-selected');
  var selectedTextEl = shadow.querySelector('.pw-selected-text');
  var selectedRemoveBtn = shadow.querySelector('.pw-selected-remove');

  var messages = storage.load();
  var currentContext = null;
  var lastFingerprint = null;
  var busy = false;
  var sessionId = null;
  // Unique ids for assistant messages, used to dedupe feedback and persist a
  // vote alongside the message it belongs to.
  var idCounter = 0;
  // ArrowUp / ArrowDown recall state for keyboard-only navigation.
  var historyCursor = -1;
  var historyDraft = '';
  // Element that had focus when the dialog opened, so closing can return it.
  var lastFocused = null;
  // In-flight chat request and its typewriter, so closing can stop both.
  var activeController = null;
  var activeTypewriter = null;
  // Guards a stale finally block from clearing the busy state of a newer send.
  var requestSeq = 0;
  // Full stylesheet is injected on first interaction (see ensureStyles).
  var stylesReady = false;

  // Background tab indicators. The original title/favicon are captured at
  // startup and restored when the user returns (focus, visibility, or open).
  var originalTitle = document.title;
  var originalFaviconHref = (function () {
    var link = document.querySelector('link[rel~="icon"]');
    return link ? link.getAttribute('href') : null;
  })();
  var faviconLink = null;
  var faviconCreated = false;
  var notifShown = false;
  var titleOverridden = false;
  // Set when a send produced an assistant reply, so setBusy(false) knows
  // whether a background completion should raise the favicon dot.
  var gotReply = false;
  // Retry state for failed/partial responses.
  var lastQuestion = null;
  var retryState = null;
  // Rate-limit countdown: send is disabled until rateLimitUntil.
  var rateLimitUntil = 0;
  var rateLimitTimer = null;
  var rateLimitEl = null;
  // Mode/model of the most recent assistant reply, sent with a thumbs vote so
  // the server can break evaluation metrics down per model.
  var lastReplyMode = '';
  var lastReplyModel = '';

  /* ---------------------------------------------------------------------
   * Visual grounding ("Ask about part of page") + live co-browsing pointer
   *
   * One widget-owned overlay root is the only node ever added to the host
   * page, and it is removed on Esc, selection, panel close, navigation and
   * unload. Host elements are never mutated: candidates are only read
   * (getBoundingClientRect / visible text) and the outline is drawn in the
   * overlay. Pointer motion animates transform/opacity only.
   * ------------------------------------------------------------------ */

  var VG_EXCLUDED = 'script,style,noscript,svg,canvas,input,textarea,select,option,iframe,#ai-chat-widget-root,#ai-chat-widget-overlay';
  var VG_CANDIDATE_SEL = 'p,h1,h2,h3,h4,h5,h6,li,figure,img,table,blockquote';
  var highlightActive = false;
  var highlightEl = null;
  var kbList = [];
  var kbIndex = -1;
  var selectedTextValue = '';
  var selectedEl = null;
  var matchSelectedEl = null;
  var matchSelectedText = '';
  var overlayRoot = null;
  var outlineBox = null;
  var outlineInner = null;
  var outlineLabel = null;
  var pointerEl = null;
  var pointerTimer = null;
  var pointerFadeTimer = null;
  var vgRaf = 0;
  var vgMouse = null;

  function vgNormalize(s) {
    return String(s || '')
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function vgIsVisible(el) {
    if (!el || el.nodeType !== 1 || !document.contains(el)) return false;
    if (el.namespaceURI && String(el.namespaceURI).indexOf('svg') !== -1) return false;
    try { if (!el.getClientRects().length) return false; } catch (err) { return false; }
    if (typeof el.checkVisibility === 'function') {
      try { return !!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true }); }
      catch (err) { /* fall through to the manual walk */ }
    }
    for (var cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      var st = window.getComputedStyle(cur);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    }
    return true;
  }

  function vgExcluded(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el === host || el === overlayRoot) return true;
    if (el.namespaceURI && String(el.namespaceURI).indexOf('svg') !== -1) return true;
    if (el.ownerSVGElement) return true;
    if (el.closest && el.closest(VG_EXCLUDED)) return true;
    return false;
  }

  /** Visible text under el (same exclusions as page extraction), or an
   *  image's alt/caption when the element carries no visible text. */
  function vgText(el) {
    if (!el) return '';
    var parts = [];
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var value = node.nodeValue;
        if (!value || !value.trim()) return NodeFilter.FILTER_SKIP;
        var parent = node.parentElement;
        if (!parent || vgExcluded(parent) || !vgIsVisible(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var node;
    while ((node = walker.nextNode())) {
      var t = node.nodeValue.replace(/\s+/g, ' ').trim();
      if (t) parts.push(t);
    }
    var text = parts.join(' ').replace(/\s+/g, ' ').trim();
    if (text) return text;
    var img = el.tagName === 'IMG' ? el : (el.querySelector ? el.querySelector('img') : null);
    if (img) {
      var cap = el.querySelector ? el.querySelector('figcaption') : null;
      return ((cap && vgIsVisible(cap) ? cap.textContent : '') ||
        img.getAttribute('alt') || img.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
    }
    return text;
  }

  function vgAttrText(el) {
    var out = '';
    try {
      out += ' ' + (el.getAttribute && el.getAttribute('class') || '');
      out += ' ' + (el.getAttribute && el.getAttribute('id') || '');
      out += ' ' + (el.getAttribute && el.getAttribute('data-component') || '');
    } catch (err) { /* svg className etc: ignore */ }
    return out;
  }

  function vgIsCardish(el) {
    return /(price|card|product|tile|pricing)/i.test(vgAttrText(el));
  }

  /** Closest meaningful element for a node: a price/card container wins over
   *  the paragraph inside it when it is compact and price-bearing; otherwise
   *  the nearest paragraph/heading/list item/figure/image/table/blockquote. */
  function vgNearestCandidate(node) {
    var el = node && node.nodeType === 1 ? node : (node && node.parentElement);
    if (!el || vgExcluded(el)) return null;
    var chain = [];
    for (var cur = el; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      chain.push(cur);
      if (chain.length >= 8) break;
    }
    var priceRe = /[$£€¥]\s*\d|\bprice\b/i;
    for (var i = 0; i < Math.min(chain.length, 5); i++) {
      var c = chain[i];
      if (!vgIsCardish(c) || vgExcluded(c) || !vgIsVisible(c)) continue;
      // Landmarks wrapping the whole product/article are not "cards".
      if (/^(ARTICLE|MAIN|SECTION|HEADER|FOOTER|NAV|ASIDE)$/.test(c.tagName || '')) continue;
      var ct = vgText(c);
      if (ct && ct.length <= 400 && (priceRe.test(ct) || priceRe.test(vgAttrText(c)))) return c;
    }
    for (var j = 0; j < chain.length; j++) {
      if (new RegExp('^(P|H[1-6]|LI|FIGURE|IMG|TABLE|BLOCKQUOTE)$').test(chain[j].tagName || '')) {
        if (!vgIsVisible(chain[j])) continue;
        if (vgText(chain[j]) || chain[j].tagName === 'IMG') return chain[j];
      }
    }
    var fallbackText = vgText(el);
    if (vgIsVisible(el) && ((fallbackText && fallbackText.length <= 600) || el.tagName === 'IMG')) return el;
    return null;
  }

  function vgBuildCandidateList() {
    if (!document.body) return [];
    var sel = VG_CANDIDATE_SEL + ',[class*="card" i],[class*="price" i],[class*="product" i],[class*="tile" i],[id*="card" i],[id*="price" i],[id*="product" i]';
    var nodes = document.body.querySelectorAll(sel);
    var out = [];
    for (var i = 0; i < nodes.length && i < 600; i++) {
      var cand = vgNearestCandidate(nodes[i]);
      if (cand && out.indexOf(cand) === -1) out.push(cand);
      if (out.length >= 250) break;
    }
    out.sort(function (a, b) {
      var pos = a.compareDocumentPosition(b);
      return pos & 4 ? 1 : pos & 2 ? -1 : 0;
    });
    return out;
  }

  function vgEnsureOverlay() {
    if (overlayRoot && document.contains(overlayRoot)) return overlayRoot;
    overlayRoot = document.createElement('div');
    overlayRoot.id = 'ai-chat-widget-overlay';
    overlayRoot.setAttribute('aria-hidden', 'true');
    overlayRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147482999;overflow:hidden;';
    var styleEl = document.createElement('style');
    styleEl.textContent =
      '@keyframes pw-vg-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.025)}}' +
      '.pw-vg-inner.pw-vg-pulsing{animation:pw-vg-pulse 700ms ease-in-out 3}';
    overlayRoot.appendChild(styleEl);
    outlineBox = document.createElement('div');
    outlineBox.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;opacity:0;pointer-events:none;will-change:transform,opacity;';
    outlineInner = document.createElement('div');
    outlineInner.className = 'pw-vg-inner';
    outlineInner.style.cssText = 'position:relative;width:100%;height:100%;box-sizing:border-box;border:2px solid #111111;outline:2px solid #ffffff;box-shadow:0 0 0 3px #111111;';
    outlineLabel = document.createElement('span');
    outlineLabel.textContent = 'This part';
    outlineLabel.style.cssText = 'position:absolute;top:-24px;left:-2px;background:#111111;color:#ffffff;font:600 11px system-ui,sans-serif;padding:2px 6px;white-space:nowrap;display:none;';
    outlineInner.appendChild(outlineLabel);
    outlineBox.appendChild(outlineInner);
    overlayRoot.appendChild(outlineBox);
    (document.body || document.documentElement).appendChild(overlayRoot);
    return overlayRoot;
  }

  var vgResizeObs = null;
  function vgObserveTarget(el) {
    if (vgResizeObs) { vgResizeObs.disconnect(); vgResizeObs = null; }
    if (!el || typeof ResizeObserver !== 'function') return;
    vgResizeObs = new ResizeObserver(vgReposition);
    vgResizeObs.observe(el);
  }

  function vgRemoveOverlay() {
    if (vgResizeObs) { vgResizeObs.disconnect(); vgResizeObs = null; }
    if (pointerTimer) { clearTimeout(pointerTimer); pointerTimer = null; }
    if (pointerFadeTimer) { clearTimeout(pointerFadeTimer); pointerFadeTimer = null; }
    if (overlayRoot && overlayRoot.parentNode) overlayRoot.parentNode.removeChild(overlayRoot);
    overlayRoot = null; outlineBox = null; outlineInner = null; outlineLabel = null; pointerEl = null;
  }

  function vgPosition(el, animate) {
    if (!el || !outlineBox) return;
    var rect = el.getBoundingClientRect();
    if (!rect.width && !rect.height) { outlineBox.style.opacity = '0'; return; }
    outlineBox.style.width = rect.width + 'px';
    outlineBox.style.height = rect.height + 'px';
    outlineBox.style.transform = 'translate(' + rect.left + 'px,' + rect.top + 'px)';
    outlineBox.style.opacity = '1';
    void animate;
  }

  function vgShowHighlight(el) {
    if (!el) return;
    highlightEl = el;
    vgEnsureOverlay();
    outlineLabel.style.display = 'none';
    outlineInner.classList.remove('pw-vg-pulsing');
    outlineBox.style.transition = prefersReducedMotion() ? 'none' : 'transform 160ms ease-out, opacity 120ms ease-out';
    vgPosition(el, true);
    vgObserveTarget(el);
  }

  function vgShowPointer(el) {
    if (!el || !document.contains(el)) return;
    vgEnsureOverlay();
    pointerEl = el;
    var reduced = prefersReducedMotion();
    outlineLabel.style.display = '';
    outlineBox.style.transition = reduced ? 'none' : 'transform 450ms cubic-bezier(.22,1,.36,1), opacity 250ms ease-out';
    vgPosition(el, true);
    if (!reduced && outlineInner) {
      outlineInner.classList.remove('pw-vg-pulsing');
      void outlineInner.offsetWidth;
      outlineInner.classList.add('pw-vg-pulsing');
    }
    vgObserveTarget(el);
    if (pointerTimer) clearTimeout(pointerTimer);
    pointerTimer = setTimeout(vgHidePointer, 2500);
  }

  function vgHidePointer() {
    pointerEl = null;
    if (!overlayRoot || highlightActive) return;
    if (pointerTimer) { clearTimeout(pointerTimer); pointerTimer = null; }
    if (outlineBox) outlineBox.style.opacity = '0';
    if (pointerFadeTimer) clearTimeout(pointerFadeTimer);
    pointerFadeTimer = setTimeout(vgRemoveOverlay, prefersReducedMotion() ? 0 : 280);
  }

  function vgCancelHighlight(shouldAnnounce) {
    var was = highlightActive;
    highlightActive = false;
    highlightEl = null; kbList = []; kbIndex = -1; vgMouse = null;
    if (askBtn) askBtn.setAttribute('aria-pressed', 'false');
    if (!pointerEl) vgRemoveOverlay();
    if (was && shouldAnnounce) announce('Highlight mode cancelled.');
  }

  function vgEnableHighlight() {
    ensureStyles();
    highlightActive = true;
    if (pointerEl) { pointerEl = null; }
    if (askBtn) askBtn.setAttribute('aria-pressed', 'true');
    kbList = vgBuildCandidateList();
    kbIndex = kbList.length ? 0 : -1;
    if (kbList.length) vgShowHighlight(kbList[0]);
    announce('Ask about part of page. Hover or press Tab to highlight an element, Enter to select it, Escape to cancel.');
    if (inputEl) inputEl.focus();
  }

  function vgToggleHighlight() {
    if (highlightActive) vgCancelHighlight(true);
    else vgEnableHighlight();
  }

  function vgRenderSelectedChip() {
    if (!selectedChipEl || !selectedTextEl) return;
    if (!selectedTextValue) { selectedChipEl.hidden = true; selectedTextEl.textContent = ''; return; }
    var preview = selectedTextValue.slice(0, 80);
    selectedTextEl.textContent = 'About: ' + preview + (selectedTextValue.length > 80 ? '…' : '');
    selectedChipEl.hidden = false;
  }

  function vgClearSelected(shouldAnnounce) {
    selectedTextValue = '';
    selectedEl = null;
    vgRenderSelectedChip();
    if (shouldAnnounce) announce('Selected page context removed.');
  }

  function vgSelectCandidate(el) {
    if (!el) return;
    var text = vgText(el);
    if (!text && el.tagName === 'IMG') text = (el.getAttribute('alt') || el.getAttribute('title') || '').trim();
    if (!text) return;
    selectedTextValue = text.slice(0, 2000);
    selectedEl = el;
    matchSelectedEl = el;
    matchSelectedText = selectedTextValue;
    vgRenderSelectedChip();
    vgCancelHighlight(false);
    vgRemoveOverlay();
    announce('Selected: ' + selectedTextValue.slice(0, 80));
    if (inputEl && panel.classList.contains('open')) inputEl.focus();
  }

  function vgEventInWidget(event) {
    if (event.composedPath) {
      var path = event.composedPath();
      return path.indexOf(host) !== -1 || (overlayRoot && path.indexOf(overlayRoot) !== -1);
    }
    return event.target === host;
  }

  function vgFindReplyMatch(reply) {
    if (!reply) return null;
    var passages = [];
    var seen = [];
    function addPassage(el) {
      if (!el || seen.indexOf(el) !== -1 || !document.contains(el) || !vgIsVisible(el)) return;
      var t = vgNormalize(vgText(el));
      if (!t) return;
      seen.push(el);
      passages.push({ el: el, t: t });
    }
    if (matchSelectedEl) addPassage(matchSelectedEl);
    var list = vgBuildCandidateList();
    for (var i = 0; i < list.length; i++) addPassage(list[i]);
    if (!passages.length) return null;

    function firstIncluding(needle) {
      if (!needle || needle.length < 8) return null;
      // Smallest containing passage wins, so a specific <li> beats a
      // container that merely contains it.
      var ordered = passages.slice().sort(function (a, b) { return a.t.length - b.t.length; });
      for (var i = 0; i < ordered.length; i++) {
        if (ordered[i].t.indexOf(needle) !== -1) return ordered[i].el;
      }
      return null;
    }

    // 1. Quoted passages in the reply.
    var quotes = [];
    var qre = /[“"]([^”"\n]{8,})[”"]/g;
    var qm;
    while ((qm = qre.exec(reply))) quotes.push(vgNormalize(qm[1]));
    quotes.sort(function (a, b) { return b.length - a.length; });
    for (var q = 0; q < quotes.length; q++) {
      var hit = firstIncluding(quotes[q]);
      if (hit) return hit;
    }

    // 2. The captured passage, when the reply reflects it verbatim.
    if (matchSelectedEl && document.contains(matchSelectedEl) && matchSelectedText) {
      var replyNorm = vgNormalize(reply);
      var selNorm = vgNormalize(matchSelectedText);
      if (selNorm && replyNorm.indexOf(selNorm) !== -1) return matchSelectedEl;
      var selSentences = selNorm.split(/(?<=[.!?])\s+/).filter(function (s) { return s.length >= 20; });
      for (var s = 0; s < selSentences.length; s++) {
        if (replyNorm.indexOf(selSentences[s].replace(/[.!?]+$/, '')) !== -1) return matchSelectedEl;
      }
    }

    // 3. Whole sentences from the reply that appear verbatim on the page.
    var needles = [];
    var lines = String(reply).split(/\r?\n/);
    for (var l = 0; l < lines.length; l++) {
      var line = lines[l].trim();
      if (/^(sources|confidence)\s*:/i.test(line)) continue;
      line = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^\s*>+\s*/, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
      var sentences = line.split(/(?<=[.!?])\s+/);
      for (var n = 0; n < sentences.length; n++) {
        var needle = vgNormalize(sentences[n]).replace(/[.!?]+$/, '').trim();
        if (needle.length >= 20) needles.push(needle);
      }
    }
    needles.sort(function (a, b) { return b.length - a.length; });
    for (var k = 0; k < needles.length; k++) {
      var hit2 = firstIncluding(needles[k]);
      if (hit2) return hit2;
    }
    return null;
  }

  function vgAttachShowMe(bubble, replyText) {
    if (!bubble || bubble.querySelector('.pw-showme')) return;
    var el = vgFindReplyMatch(replyText);
    if (!el || !document.contains(el)) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-showme';
    btn.textContent = 'Show me';
    btn.setAttribute('aria-label', 'Show me this part of the page');
    btn.addEventListener('click', function () {
      if (!document.contains(el)) return;
      var reduced = prefersReducedMotion();
      try { el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' }); }
      catch (err) { el.scrollIntoView(); }
      setTimeout(function () { vgShowPointer(el); }, reduced ? 30 : 380);
      announce('Showing the related part of the page.');
    });
    bubble.appendChild(btn);
  }

  if (askBtn) askBtn.addEventListener('click', vgToggleHighlight);
  if (selectedRemoveBtn) selectedRemoveBtn.addEventListener('click', function () {
    vgClearSelected(true);
    if (inputEl) inputEl.focus();
  });

  document.addEventListener('mousemove', function (event) {
    if (!highlightActive || vgEventInWidget(event)) return;
    vgMouse = event;
    if (vgRaf) return;
    vgRaf = requestAnimationFrame(function () {
      vgRaf = 0;
      var ev = vgMouse;
      if (!ev || !highlightActive) return;
      var node = null;
      try { node = document.elementFromPoint(ev.clientX, ev.clientY); } catch (err) { node = ev.target; }
      var cand = vgNearestCandidate(node || ev.target);
      if (cand && cand !== highlightEl) {
        var idx = kbList.indexOf(cand);
        if (idx !== -1) kbIndex = idx;
        vgShowHighlight(cand);
      }
    });
  }, true);

  document.addEventListener('click', function (event) {
    if (!highlightActive || vgEventInWidget(event)) return;
    var cand = vgNearestCandidate(event.target);
    event.preventDefault();
    event.stopPropagation();
    if (cand) vgSelectCandidate(cand);
  }, true);

  document.addEventListener('keydown', function (event) {
    if (!highlightActive) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      vgCancelHighlight(true);
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault(); event.stopPropagation();
      kbList = vgBuildCandidateList();
      if (!kbList.length) return;
      kbIndex = event.shiftKey
        ? (kbIndex <= 0 ? kbList.length - 1 : kbIndex - 1)
        : (kbIndex >= kbList.length - 1 ? 0 : kbIndex + 1);
      vgShowHighlight(kbList[kbIndex]);
      try {
        kbList[kbIndex].scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
      } catch (err) { /* older engines: outline still shows */ }
      return;
    }
    if (event.key === 'Enter') {
      var cand = highlightEl || (kbIndex >= 0 ? kbList[kbIndex] : null);
      if (cand) {
        event.preventDefault(); event.stopPropagation();
        vgSelectCandidate(cand);
      }
    }
  }, true);

  function vgReposition() {
    if (!overlayRoot || !outlineBox) return;
    var el = highlightActive ? highlightEl : pointerEl;
    if (!el || !document.contains(el)) return;
    outlineBox.style.transition = 'none';
    vgPosition(el, false);
  }
  window.addEventListener('scroll', vgReposition, true);
  window.addEventListener('resize', vgReposition);
  function vgCleanupAll() {
    vgCancelHighlight(false);
    vgRemoveOverlay();
  }
  window.addEventListener('pagehide', vgCleanupAll);
  window.addEventListener('beforeunload', vgCleanupAll);
  window.addEventListener('popstate', vgCleanupAll);
  window.addEventListener('hashchange', vgCleanupAll);

  function makeSessionId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
      return 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    } catch (err) {
      return 's-' + Date.now().toString(36);
    }
  }
  sessionId = makeSessionId();

  /* ---------------------------------------------------------------------
   * Theme application
   *
   * The palette lives in custom properties keyed off [data-theme] on the host
   * element, so switching is one attribute rather than a stylesheet swap.
   * ------------------------------------------------------------------ */

  /** True when the user has asked the OS to minimise animation. */
  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (err) {
      return false;
    }
  }

  /**
   * Pick the greeting for a fresh (empty-history) conversation.
   *
   * Rotates randomly through CONFIG.greetings so repeated opens do not read
   * identical, and never repeats the last line shown in this session while
   * another choice exists. When no pool is configured the single
   * CONFIG.greeting is used, so the data-greeting override keeps working
   * exactly as before. Plain string output, so the existing ARIA announcement
   * and typewriter paths need no changes, and no motion is involved at all.
   */
  function pickGreeting() {
    var pool = CONFIG.greetings;
    if (!pool || !pool.length || pool.length === 1) return CONFIG.greeting;
    var last = lastGreetingIndex;
    var index;
    do {
      index = Math.floor(Math.random() * pool.length);
    } while (pool.length > 1 && index === last);
    lastGreetingIndex = index;
    return pool[index];
  }
  var lastGreetingIndex = -1;

  /** Announce a short message through the offscreen live region. */
  function announce(message) {
    if (!announcer) return;
    // Clear first so repeating the same message is re-announced.
    announcer.textContent = '';
    setTimeout(function () { announcer.textContent = message; }, 30);
  }

  /** Earlier user questions, oldest first, for keyboard recall. */
  function userMessages() {
    return messages
      .filter(function (m) { return m.role === 'user'; })
      .map(function (m) { return m.content; });
  }

  /* ---------------------------------------------------------------------
   * Background tab indicators
   *
   * While a reply streams with the panel closed, the tab title becomes
   * "AI is typing...". When a reply completes in the background, the favicon
   * gains a dot. Both are restored on focus, visibility, or opening the panel.
   * These are purely visual; the widget's ARIA live region is unchanged.
   * ------------------------------------------------------------------ */

  function getFaviconLink() {
    var link = document.querySelector('link[rel~="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.setAttribute('rel', 'icon');
      (document.head || document.documentElement).appendChild(link);
      faviconCreated = true;
    }
    faviconLink = link;
    return link;
  }

  function setFaviconHref(href) {
    var link = getFaviconLink();
    link.setAttribute('href', href);
  }

  function restoreFavicon() {
    var link = faviconLink || getFaviconLink();
    if (originalFaviconHref !== null && originalFaviconHref !== undefined) {
      link.setAttribute('href', originalFaviconHref);
    } else if (faviconCreated && link.parentNode) {
      // There was no icon to begin with: remove the one we added.
      link.parentNode.removeChild(link);
      faviconLink = null;
      faviconCreated = false;
    } else {
      // A link existed but had no href: clear the dot we set.
      link.removeAttribute('href');
    }
  }

  function setTypingTitle() {
    if (titleOverridden || panel.classList.contains('open')) return;
    document.title = 'AI is typing...';
    titleOverridden = true;
  }

  function resetTitle() {
    if (!titleOverridden) return;
    document.title = originalTitle;
    titleOverridden = false;
  }

  function showNotification() {
    if (notifShown) return;
    notifShown = true;
    buildNotificationIcon();
  }

  function clearNotification() {
    if (!notifShown) return;
    notifShown = false;
    restoreFavicon();
  }

  function restoreIndicators() {
    resetTitle();
    clearNotification();
  }

  /** Draw the original favicon (if loadable) with a notification dot. */
  function buildNotificationIcon() {
    var size = 32;
    var canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var link = getFaviconLink();
    var href = link.getAttribute('href');
    var base = href && !/^data:/i.test(href) ? href : null;
    var loadedOk = false;

    function paint(loaded) {
      // A late image load after the user returned must not re-add the dot.
      if (!notifShown) return;
      ctx.clearRect(0, 0, size, size);
      if (loaded) {
        try { ctx.drawImage(img, 0, 0, size, size); } catch (err) { loaded = false; }
      }
      if (!loaded) {
        ctx.fillStyle = '#8a8a8a';
        ctx.fillRect(0, 0, size, size);
      }
      ctx.beginPath();
      ctx.arc(size - 8, 8, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#e5484d';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      try {
        setFaviconHref(canvas.toDataURL('image/png'));
      } catch (err) {
        // Canvas can be tainted by a cross-origin icon; fall back to SVG.
        setFaviconHref(
          'data:image/svg+xml,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">' +
                '<rect width="32" height="32" fill="#8a8a8a"/>' +
                '<circle cx="24" cy="8" r="7" fill="#e5484d" stroke="#fff" stroke-width="2"/>' +
              '</svg>'
            )
        );
      }
    }

    if (base) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () { loadedOk = true; paint(true); };
      img.onerror = function () { paint(false); };
      img.src = base;
      setTimeout(function () { if (notifShown && !loadedOk) paint(false); }, 1500);
    } else {
      paint(false);
    }
  }

  var THEMES = ['light', 'dark', 'contrast'];
  var THEME_LABEL = { light: 'light', dark: 'dark', contrast: 'high contrast' };

  function nextTheme(theme) {
    var i = THEMES.indexOf(theme);
    return THEMES[(i + 1) % THEMES.length];
  }

  function themeIcon(theme) {
    if (theme === 'light') return SVG_SUN;
    if (theme === 'contrast') return SVG_CONTRAST;
    return SVG_MOON;
  }

  /** Inject the full stylesheet on first interaction (lazy CSS). */
  function ensureStyles() {
    if (stylesReady) return;
    var styleEl = shadow.querySelector('#pw-style');
    if (!styleEl) return;
    styleEl.textContent = STYLES;
    stylesReady = true;
  }

  function applyTheme(theme, opts) {
    if (THEMES.indexOf(theme) === -1) theme = 'dark';
    host.setAttribute('data-theme', theme);
    applyThemeColors(theme);

    // Show the icon for the theme you would switch TO, which is the usual
    // convention: a sun in dark mode means "switch to light".
    var next = nextTheme(theme);
    var label = 'Theme: ' + THEME_LABEL[theme] + '. Switch to ' + THEME_LABEL[next] + ' theme';
    themeBtn.innerHTML = themeIcon(next);
    themeBtn.setAttribute('aria-label', label);
    themeBtn.setAttribute('title', label);
    // Not aria-pressed: this is a three-state selector, not a binary toggle.
    if (opts && opts.announce) announce(label);
  }

  function toggleTheme() {
    ensureStyles();
    var next = nextTheme(host.getAttribute('data-theme'));
    applyTheme(next, { announce: true });
    storage.setTheme(next);
  }

  applyTheme(THEMES.indexOf(CONFIG.theme) !== -1 ? CONFIG.theme : storage.getTheme());
  // Admin theme lock: pin the widget theme and hide the visitor toggle.
  var themeLock = CONFIG.themeLock === 'light' || CONFIG.themeLock === 'dark' ? CONFIG.themeLock : '';
  if (themeLock) {
    applyTheme(themeLock);
    var lockedToggle = shadow.querySelector('.pw-theme');
    if (lockedToggle) lockedToggle.style.display = 'none';
  }

  // A theme change (including a host or test setting data-theme directly) also
  // pulls in the full stylesheet, so colours are correct without an open.
  if (typeof MutationObserver === 'function') {
    // A theme change also pulls in the full stylesheet AND re-applies the
    // configured per-theme colour group: a host or test may set data-theme
    // directly, and the panel must be coloured without an open.
    var themeObserver = new MutationObserver(function () {
      ensureStyles();
      applyThemeColors(host.getAttribute('data-theme'));
    });
    themeObserver.observe(host, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  /** Pin scroll to the bottom only if the user is already there. */
  function isNearBottom() {
    return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 80;
  }

  function showJump() {
    if (!jumpBtn) return;
    if (jumpBtn.hidden) {
      jumpBtn.hidden = false;
      announce('New messages below.');
    }
  }

  function hideJump() {
    if (jumpBtn) jumpBtn.hidden = true;
  }

  /**
   * Scroll the log to the latest message.
   *
   * Smooth by default (instant under reduced motion). When the reader has
   * scrolled up manually, do not yank them away from what they are reading:
   * offer a "New messages" pill instead.
   */
  function scrollToBottom(force) {
    if (!force && !isNearBottom()) {
      showJump();
      return;
    }
    hideJump();
    var reduce = prefersReducedMotion();
    requestAnimationFrame(function () {
      var distance = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight;
      if (distance <= 2) return;
      if (typeof logEl.scrollTo === 'function') {
        logEl.scrollTo({ top: logEl.scrollHeight, behavior: reduce ? 'auto' : 'smooth' });
      } else {
        logEl.scrollTop = logEl.scrollHeight;
      }
    });
  }

  /* The palette is grayscale, so the word is the signal and the square is only a
     secondary cue. Anything not listed here counts as ready. */
  var STATUS_LABEL = { '': 'READY', busy: 'BUSY', error: 'ERROR', fallback: 'NO KEY' };

  function setStatus(state, title) {
    statusEl.className = 'pw-status' + (state ? ' ' + state : '');
    statusEl.title = title || '';
    // Not a live region: the log below is already aria-live, and two of them
    // would announce every state change alongside every message.
    stateEl.textContent = STATUS_LABEL[state] || STATUS_LABEL[''];
  }

  /* Virtualised message history.
   *
   * Only the last LOG_WINDOW bubbles are in the DOM. A top spacer stands in for
   * everything older, so the scrollbar height stays roughly right, and scrolling
   * back to the top widens the window by LOG_STEP and re-renders. The stored
   * history is already capped at CONFIG.maxHistory, so nothing is lost that
   * would have survived a reload. */
  var LOG_WINDOW = 6;
  var LOG_STEP = 4;
  var ESTIMATED_BUBBLE_PX = 64;
  var spacerEl = null;
  // Ignore auto-expansion briefly after a render: the initial scroll to the
  // newest message fires a scroll event at scrollTop 0, which would otherwise
  // immediately widen the window and defeat the virtualisation.
  var expandReadyAt = 0;

  function renderedBubbles() {
    return logEl.querySelectorAll('.pw-msg').length;
  }

  function ensureSpacer() {
    if (spacerEl && spacerEl.parentNode === logEl) return spacerEl;
    spacerEl = document.createElement('div');
    spacerEl.className = 'pw-spacer';
    spacerEl.setAttribute('aria-hidden', 'true');
    logEl.insertBefore(spacerEl, logEl.firstChild);
    return spacerEl;
  }

  /** Size the spacer for the bubbles that are not currently rendered. */
  function syncSpacer() {
    var hidden = Math.max(0, messages.length - renderedBubbles());
    ensureSpacer().style.height = hidden ? hidden * ESTIMATED_BUBBLE_PX + 'px' : '';
  }

  /** Drop the oldest rendered bubbles beyond the window, then resize the spacer. */
  function trimLog() {
    if (!logEl) return;
    var nodes = logEl.querySelectorAll('.pw-msg');
    var excess = nodes.length - LOG_WINDOW;
    for (var i = 0; i < excess; i++) {
      var node = nodes[i];
      if (node && node.parentNode) node.parentNode.removeChild(node);
    }
    syncSpacer();
  }

  /** Rebuild the log from the stored history, rendering only the tail window. */
  function renderLog() {
    if (!logEl) return;
    logEl.setAttribute('aria-live', 'off');
    logEl.innerHTML = '';
    spacerEl = null;
    var start = Math.max(0, messages.length - LOG_WINDOW);
    for (var i = start; i < messages.length; i += 1) {
      var m = messages[i];
      addMessage(m.role, m.content, {
        feedbackId: m.role === 'assistant' ? m.id : null,
        feedback: m.feedback
      });
    }
    syncSpacer();
    expandReadyAt = Date.now() + 300;
    setTimeout(function () { logEl.setAttribute('aria-live', 'polite'); }, 0);
  }

  /** Scrolling into the spacer pulls older history back into the DOM. */
  function expandLog() {
    if (renderedBubbles() >= messages.length) return;
    LOG_WINDOW = Math.min(messages.length, LOG_WINDOW + LOG_STEP);
    renderLog();
  }

  /**
   * Wire interactivity onto rendered cards: flashcard flip + prev/next,
   * timeline expand (one open at a time), price sort toggle, and comparison
   * column sorting. All controls are native buttons, so the keyboard path is
   * the ordinary Tab/Enter/Space one inside the panel focus trap. Roots are
   * flagged once bound; the typewriter re-renders its bubble while streaming,
   * so binding happens on the finished bubble (addMessage / stream drain).
   */
  function attachWidgetCards(bubble) {
    if (!bubble || !bubble.querySelectorAll) return;
    var roots = bubble.querySelectorAll('.pw-card');
    for (var r = 0; r < roots.length; r++) {
      (function (root) {
        if (root.getAttribute('data-pw-bound') === '1') return;
        root.setAttribute('data-pw-bound', '1');
        var type = root.getAttribute('data-card-type');

        if (type === 'flashcards') {
          var cards = root.querySelectorAll('.pw-flashcard');
          var countEl = root.querySelector('.pw-flash-count');
          var index = 0;
          function setFlip(btn, flip) {
            var front = btn.querySelector('.pw-flash-front');
            var back = btn.querySelector('.pw-flash-back');
            if (front) front.hidden = flip;
            if (back) back.hidden = !flip;
            btn.setAttribute('aria-pressed', flip ? 'true' : 'false');
          }
          function show(i) {
            index = ((i % cards.length) + cards.length) % cards.length;
            for (var j = 0; j < cards.length; j++) {
              cards[j].hidden = j !== index;
              setFlip(cards[j], false);
            }
            if (countEl) countEl.textContent = (index + 1) + ' / ' + cards.length;
          }
          for (var c = 0; c < cards.length; c++) {
            (function (btn) {
              btn.addEventListener('click', function () {
                setFlip(btn, btn.getAttribute('aria-pressed') !== 'true');
              });
            })(cards[c]);
          }
          var prev = root.querySelector('.pw-flash-prev');
          var next = root.querySelector('.pw-flash-next');
          if (prev) prev.addEventListener('click', function () { show(index - 1); });
          if (next) next.addEventListener('click', function () { show(index + 1); });
          return;
        }

        if (type === 'timeline') {
          var btns = root.querySelectorAll('.pw-tl-btn');
          for (var t = 0; t < btns.length; t++) {
            (function (btn) {
              btn.addEventListener('click', function () {
                var wasOpen = btn.getAttribute('aria-expanded') === 'true';
                for (var k = 0; k < btns.length; k++) {
                  btns[k].setAttribute('aria-expanded', 'false');
                  var d = btns[k].querySelector('.pw-tl-detail');
                  if (d) d.hidden = true;
                }
                if (!wasOpen) {
                  btn.setAttribute('aria-expanded', 'true');
                  var mine = btn.querySelector('.pw-tl-detail');
                  if (mine) mine.hidden = false;
                }
              });
            })(btns[t]);
          }
          return;
        }

        if (type === 'price') {
          var sortBtn = root.querySelector('.pw-price-sort');
          var list = root.querySelector('.pw-price-list');
          if (sortBtn && list) {
            var dir = null;
            sortBtn.addEventListener('click', function () {
              dir = dir === 'asc' ? 'desc' : 'asc';
              var rows = [];
              for (var i = 0; i < list.children.length; i++) rows.push(list.children[i]);
              rows.sort(function (a, b) {
                var av = parseFloat(a.getAttribute('data-price'));
                var bv = parseFloat(b.getAttribute('data-price'));
                var aNaN = isNaN(av), bNaN = isNaN(bv);
                if (aNaN && bNaN) return 0;
                if (aNaN) return 1;
                if (bNaN) return -1;
                return dir === 'asc' ? av - bv : bv - av;
              });
              for (var j = 0; j < rows.length; j++) list.appendChild(rows[j]);
              sortBtn.textContent = dir === 'asc' ? 'Highest first' : 'Lowest first';
              sortBtn.setAttribute('aria-pressed', dir === 'asc' ? 'true' : 'false');
            });
          }
          return;
        }

        if (type === 'comparison') {
          var tbody = root.querySelector('tbody');
          var sortBtns = root.querySelectorAll('.pw-card-sort');
          if (tbody) {
            for (var s = 0; s < sortBtns.length; s++) {
              (function (btn) {
                btn.addEventListener('click', function () {
                  var col = parseInt(btn.getAttribute('data-col'), 10);
                  var sameCol = root.getAttribute('data-sort-col') === String(col);
                  var dir = sameCol && root.getAttribute('data-sort-dir') === 'asc' ? 'desc' : 'asc';
                  root.setAttribute('data-sort-col', String(col));
                  root.setAttribute('data-sort-dir', dir);
                  var rows = [];
                  for (var i = 0; i < tbody.rows.length; i++) rows.push(tbody.rows[i]);
                  var numeric = rows.length > 0 && rows.every(function (row) {
                    return row.cells[col] && !isNaN(cardPriceValue(row.cells[col].textContent));
                  });
                  rows.sort(function (a, b) {
                    var at = a.cells[col] ? a.cells[col].textContent : '';
                    var bt = b.cells[col] ? b.cells[col].textContent : '';
                    var cmp = numeric
                      ? cardPriceValue(at) - cardPriceValue(bt)
                      : (at < bt ? -1 : at > bt ? 1 : 0);
                    return dir === 'asc' ? cmp : -cmp;
                  });
                  for (var j = 0; j < rows.length; j++) tbody.appendChild(rows[j]);
                });
              })(sortBtns[s]);
            }
          }
        }
      })(roots[r]);
    }
  }

    function addMessage(role, text, opts) {
    var pin = isNearBottom();
    var bubble = document.createElement('div');
    // Error is its own class, not a bot bubble wearing a bot class: it is the
    // only visual signal that a message is not a reply.
    bubble.className = 'pw-msg ' + (role === 'user' ? 'user' : role === 'error' ? 'error' : 'bot');
    // text is escaped inside renderMarkdown, so this is safe.
    bubble.innerHTML = renderMarkdown(text);
    logEl.appendChild(bubble);
    trimLog();
    // Entrance animation: fade in + slide up, then drop the class when done.
    bubble.classList.add('pw-msg--enter');
    var onEnterEnd = function (ev) {
      // Ignore animationend bubbling up from descendants (e.g. typewriter fades).
      if (ev.target !== bubble) return;
      bubble.removeEventListener('animationend', onEnterEnd);
      bubble.classList.remove('pw-msg--enter');
    };
    bubble.addEventListener('animationend', onEnterEnd);
    setTimeout(function () { bubble.classList.remove('pw-msg--enter'); }, 260);
    if (opts && opts.feedbackId) attachFeedback(bubble, opts.feedbackId, opts.feedback);
    if (role === 'assistant') vgAttachShowMe(bubble, text);
    if (role === 'assistant') attachWidgetCards(bubble);
    scrollToBottom(pin);
    return bubble;
  }

  function showTyping() {
    var pin = isNearBottom();
    var el = document.createElement('div');
    el.className = 'pw-typing';
    // Text label + placeholder lines; the whole bubble fades out when the first
    // chunk arrives (see removeTyping), crossfading into the real reply.
    el.innerHTML =
      '<span class="pw-shimmer" aria-hidden="true"></span>' +
      '<div class="pw-typing-label">AI is thinking...</div>' +
      '<div class="pw-skeleton" aria-hidden="true">' +
        '<span class="pw-skel-line" style="width: 82%"></span>' +
        '<span class="pw-skel-line" style="width: 96%"></span>' +
        '<span class="pw-skel-line" style="width: 68%"></span>' +
        '<span class="pw-skel-line" style="width: 44%"></span>' +
      '</div>';
    logEl.appendChild(el);
    scrollToBottom(pin);
    return el;
  }

  /** Refresh the "Viewing" pill from a freshly captured context. */
  function updateContextPill(ctx) {
    if (!ctx) return;
    var bits = ['<strong>' + escapeHtml(ctx.title || 'Untitled page') + '</strong>'];
    bits.push(escapeHtml(ctx.charCount ? ctx.charCount + ' chars extracted' : 'no content extracted'));
    if (ctx.truncated) bits.push('(truncated)');
    contextEl.innerHTML = bits.join(' &middot; ');
  }

  function captureContext(query) {
    try {
      currentContext = extractContext(query);
      lastFingerprint = fingerprint(currentContext);
      updateContextPill(currentContext);
      return currentContext;
    } catch (err) {
      console.warn('[page-aware-widget] context capture failed', err);
      currentContext = {
        url: window.location.href,
        title: document.title || '',
        metaDescription: '',
        structuredData: '',
        mainContent: '',
        charCount: 0
      };
      updateContextPill(currentContext);
      lastFingerprint = fingerprint(currentContext);
      return currentContext;
    }
  }

  /**
   * Render the starter question chips.
   *
   * Generation is fired on open and is a second request, so it must never block
   * the panel appearing. If it fails or comes back unusable, the chips stay
   * hidden and the panel is still perfectly usable.
   */
  function renderChips(questions) {
    chipsEl.innerHTML = '';

    if (!questions || !questions.length) {
      chipsEl.hidden = true;
      return;
    }

    var note = document.createElement('p');
    note.className = 'pw-chips-note';
    note.textContent = 'Try asking:';
    chipsEl.appendChild(note);

    for (var i = 0; i < questions.length; i++) {
      (function (question) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'pw-chip';
        chip.innerHTML =
          '<span class="pw-chip-icon" aria-hidden="true">&gt;</span>' +
          '<span class="pw-chip-text">' + escapeHtml(question) + '</span>';
        chip.addEventListener('click', function () {
          if (busy) return;
          hideChips();
          // Send straight away: the question was suggested from this page, so
          // there is nothing for the user to edit.
          pulseSend();
          send(question);
        });
        chipsEl.appendChild(chip);
      })(questions[i]);
    }

    chipsEl.hidden = false;
    scrollToBottom(true);
  }

  function hideChips() {
    chipsEl.hidden = true;
    chipsEl.innerHTML = '';
  }

  /** Ask the backend for questions relevant to the current page. */
  async function loadSuggestions(ctx) {
    if (CONFIG.prompts.length) {
      renderChips(CONFIG.prompts);
      return;
    }
    if (!CONFIG.suggestOnOpen) return;

    try {
        // history lets the server drop chips the visitor already asked, and
        // keeps the payload inside validateChatPayload's expectations.
        var body = { sessionId: sessionId, pageContext: ctx, history: messages.slice(-CONFIG.maxHistory) };
        if (CONFIG.widgetId) body.widgetId = CONFIG.widgetId;
        if (CONFIG.embedKey) body.embedKey = CONFIG.embedKey;
        var res = await fetch(CONFIG.apiBase + CONFIG.suggestEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
      if (!res.ok) return;
      var data = await res.json().catch(function () { return {}; });
      // If the user has already started talking, don't drop chips on them.
      if (messages.length || busy) return;
      renderChips(data.suggestions);
    } catch (err) {
      // Silently skip. Starter questions are a nicety, not a requirement.
      console.warn('[page-aware-widget] suggestions unavailable', err);
    }
  }

  function openPanel() {
    ensureStyles();
    // The user is back: restore the normal tab title and favicon.
    restoreIndicators();
    // The rebuild below drops any error bubble; stop its countdown too.
    stopRetryCountdown();

    // Already open: never rebuild. Re-calling open() (launcher, tests, API)
    // must not append the history a second time or wipe a live reply.
    if (panel.classList.contains('open')) {
      inputEl.focus();
      return;
    }

    // Remember where focus was, so closing can put it back. When the widget is
    // opened by its own launcher, document.activeElement is the host element
    // (shadow DOM retargets focus), which closePanel treats as "no prior
    // element" and falls back to the launcher.
    lastFocused = document.activeElement;

    panel.classList.add('open');
    launcher.setAttribute('aria-expanded', 'true');
    launcher.setAttribute('aria-label', 'Close BOLD Page Assistant');
    ensureMessageIds();
    // Spec: capture page content when the chat opens.
    var ctx = captureContext();

    // A reply is streaming: keep the live DOM (typing bubble + typewriter)
    // intact. Rebuilding would delete the in-flight bubble; the stream and
    // typewriter keep running while the panel was closed.
    if (busy) {
      setStatus('busy', 'Contacting the AI service...');
      inputEl.focus();
      scrollToBottom(false);
      return;
    }

    // Rebuild the log from the stored history exactly once per open. Clearing
    // first is what prevents the duplicate messages that used to accumulate on
    // every close/open cycle. Mute the live region while rebuilding so a screen
    // reader does not replay the whole conversation.
    logEl.setAttribute('aria-live', 'off');
    logEl.innerHTML = '';
    spacerEl = null;
    if (!messages.length) {
      // Random per open, but fixed once a conversation exists: history always
      // restores as-is above, so an ongoing chat never changes its opener.
      addMessage('assistant', pickGreeting());
      setTimeout(function () { logEl.setAttribute('aria-live', 'polite'); }, 0);
    } else {
      // renderLog manages aria-live itself and only mounts the tail window.
      renderLog();
    }
    if (!messages.length) loadSuggestions(ctx);

    // Re-show an active rate-limit countdown after the history rebuild.
    if (rateLimitUntil > Date.now()) {
      showRateLimit(Math.ceil((rateLimitUntil - Date.now()) / 1000));
    }

    setStatus('', 'Ready');
    inputEl.focus();
    scrollToBottom(true);
    if (tipPending) {
      tipPending = false;
      showFeedbackTip();
    } else if (hasAssistantMessage()) {
      scheduleFeedbackTip();
    }
  }

  // Abort the in-flight chat request and freeze its typewriter. Used by clear
  // (a hard reset) so a reply cannot land after the log has been wiped.
  function stopActiveRequest() {
    if (activeController) {
      try { activeController.abort(); } catch (err) { /* already finished */ }
      activeController = null;
    }
    if (activeTypewriter) {
      activeTypewriter.stop();
      activeTypewriter = null;
    }
  }

  function closePanel() {
    // Closing only hides the panel: the request and typewriter keep running so
    // the reply is not lost. The tab title reflects the background stream.
    vgCancelHighlight(false);
    vgHidePointer();
    hideFeedbackTip();
    stopRetryCountdown();

    panel.classList.remove('open');
    // If a reply is still streaming, reflect that in the tab while it runs.
    if (busy) setTypingTitle();
    launcher.setAttribute('aria-expanded', 'false');
    launcher.setAttribute('aria-label', 'Open BOLD Page Assistant');

    // Focus restoration: return to whatever opened the widget, unless that was
    // the host/body (launcher click) or the element has since been removed.
    var target = lastFocused;
    if (!target || target === document.body || target === host || !document.contains(target)) {
      target = launcher;
    }
    if (target && typeof target.focus === 'function') target.focus();
    else launcher.focus();
    lastFocused = null;
  }

  function pushHistory(role, content, opts) {
    var entry = { role: role, content: content };
    if (opts && opts.id) entry.id = opts.id;
    if (opts && opts.feedback) entry.feedback = opts.feedback;
    messages.push(entry);
    if (messages.length > CONFIG.maxHistory) messages = messages.slice(-CONFIG.maxHistory);
    storage.save(messages);
  }

  /* ---------------------------------------------------------------------
   * Message ids and feedback
   *
   * Every assistant reply gets an id so a vote can be tied to that exact
   * message, stored with it, and restored (disabled) after a reload.
   * ------------------------------------------------------------------ */

  function newMessageId() {
    idCounter += 1;
    return 'm-' + Date.now().toString(36) + '-' + idCounter + '-' + Math.random().toString(36).slice(2, 8);
  }

  // Histories saved before ids existed are upgraded in place.
  function ensureMessageIds() {
    var changed = false;
    for (var i = 0; i < messages.length; i += 1) {
      if (messages[i].role === 'assistant' && !messages[i].id) {
        messages[i].id = newMessageId();
        changed = true;
      }
    }
    if (changed) storage.save(messages);
  }

  function findMessage(id) {
    for (var i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].id && messages[i].id === id) return messages[i];
    }
    return null;
  }

  function feedbackPageUrl() {
    var url = (currentContext && currentContext.url) || window.location.href || '';
    return url.slice(0, 500);
  }

  function submitFeedback(messageId, rating, done) {
    var payload = { rating: rating, sessionId: sessionId, messageId: messageId };
    var pageUrl = feedbackPageUrl();
    if (pageUrl) payload.pageUrl = pageUrl;
    // Attribution for the evaluation metrics: which mode/model produced the
    // reply being rated. Optional, so an older backend ignores it.
    if (lastReplyMode) payload.mode = lastReplyMode;
    if (lastReplyModel) payload.model = lastReplyModel;
    // Attribution: pair with the chat/suggest calls so feedback counts against
    // the same embed. Omitted entirely when the host did not configure them.
    if (CONFIG.widgetId) payload.widgetId = CONFIG.widgetId;
    if (CONFIG.embedKey) payload.embedKey = CONFIG.embedKey;
    try {
      fetch(CONFIG.apiBase + CONFIG.feedbackEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true
      }).then(
        function (res) { done(res.ok); },
        function () { done(false); }
      );
    } catch (err) {
      done(false);
    }
  }

  /**
   * Add thumbs up/down to an assistant bubble.
   *
   * A vote is stored on the message (and therefore survives a reload), the
   * buttons are disabled once voted, and an in-flight guard prevents a double
   * click from sending twice.
   */
  function attachFeedback(bubble, messageId, vote) {
    if (!bubble || !messageId || bubble.querySelector('.pw-feedback')) return;

    var msg = findMessage(messageId);
    var stored = vote || (msg && msg.feedback) || '';
    var voted = stored === 'up' || stored === 'down';

    var wrap = document.createElement('div');
    wrap.className = 'pw-feedback';
    wrap.setAttribute('role', 'group');
    wrap.innerHTML =
      '<button type="button" class="pw-fb-btn pw-fb-up" aria-label="Good response" aria-pressed="false">' + SVG_THUMBS_UP + '</button>' +
      '<button type="button" class="pw-fb-btn pw-fb-down" aria-label="Bad response" aria-pressed="false">' + SVG_THUMBS_DOWN + '</button>';

    var up = wrap.querySelector('.pw-fb-up');
    var down = wrap.querySelector('.pw-fb-down');

    function paint() {
      up.setAttribute('aria-pressed', String(stored === 'up'));
      down.setAttribute('aria-pressed', String(stored === 'down'));
      up.disabled = voted;
      down.disabled = voted;
      wrap.setAttribute('aria-label', voted ? 'Thanks for your feedback' : 'Rate this response');
    }
    paint();

    function choose(rating) {
      // Ignore clicks after a vote or while a submission is in flight.
      if (voted || wrap.getAttribute('data-submitting') === '1') return;
      if (msg && (msg.feedback === 'up' || msg.feedback === 'down')) {
        stored = msg.feedback;
        voted = true;
        paint();
        return;
      }

      wrap.setAttribute('data-submitting', '1');
      up.disabled = true;
      down.disabled = true;

      submitFeedback(messageId, rating, function (ok) {
        if (ok) {
          stored = rating;
          voted = true;
          if (msg) {
            msg.feedback = rating;
            storage.save(messages);
          }
          dismissFeedbackTip();
          announce('Thanks for your feedback.');
        } else {
          wrap.removeAttribute('data-submitting');
          wrap.title = 'Could not send feedback. Please try again.';
          console.warn('[page-aware-widget] feedback submission failed');
        }
        // Failure re-enables the buttons so the vote can be retried.
        paint();
      });
    }

    up.addEventListener('click', function () { choose('up'); });
    down.addEventListener('click', function () { choose('down'); });

    bubble.appendChild(wrap);
  }

  /* ---------------------------------------------------------------------
   * Proactive feedback tip
   *
   * Shown once per session, ten seconds after the first assistant reply, and
   * auto-dismissed after ten seconds. Dismissible by its close button, Escape,
   * sending a message, or closing the panel.
   * ------------------------------------------------------------------ */

  var TIP_KEY = 'ai_chat_feedback_tip_v1';
  var TIP_DELAY_MS = 10000;
  var TIP_LIFETIME_MS = 10000;
  var TIP_TEXT = 'Was this reply helpful? Use the thumbs under a reply to rate it.';
  var tipTimer = null;
  var tipHideTimer = null;
  var tipPending = false;
  var tipShownMem = false;

  function tipWasShown() {
    if (tipShownMem) return true;
    try {
      return window.sessionStorage.getItem(TIP_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function markTipShown() {
    tipShownMem = true;
    try {
      window.sessionStorage.setItem(TIP_KEY, '1');
    } catch (err) { /* private mode: the tip just won't persist */ }
  }

  function showFeedbackTip() {
    if (!tipEl || !tipEl.hidden || tipWasShown()) return;
    markTipShown();
    tipEl.hidden = false;
    // Reassign the text so the aria-live region announces it.
    if (tipTextEl) tipTextEl.textContent = TIP_TEXT;
    if (tipHideTimer) clearTimeout(tipHideTimer);
    tipHideTimer = setTimeout(hideFeedbackTip, TIP_LIFETIME_MS);
  }

  function hideFeedbackTip() {
    if (tipEl) tipEl.hidden = true;
    if (tipHideTimer) {
      clearTimeout(tipHideTimer);
      tipHideTimer = null;
    }
  }

  function dismissFeedbackTip() {
    hideFeedbackTip();
  }

  function scheduleFeedbackTip() {
    if (tipWasShown() || tipTimer) return;
    tipTimer = setTimeout(function () {
      tipTimer = null;
      if (tipWasShown()) return;
      if (panel.classList.contains('open')) showFeedbackTip();
      else tipPending = true;
    }, TIP_DELAY_MS);
  }

  function hasAssistantMessage() {
    for (var i = 0; i < messages.length; i += 1) {
      if (messages[i].role === 'assistant') return true;
    }
    return false;
  }

  function setBusy(state) {
    busy = state;
    // Keep send disabled while a rate-limit countdown is running.
    sendBtn.disabled = state || Date.now() < rateLimitUntil;
    inputEl.disabled = state;
    // Batch announcements while chunks stream in, so a screen reader reads the
    // finished answer once instead of every delta.
    if (state) logEl.setAttribute('aria-busy', 'true');
    else logEl.removeAttribute('aria-busy');
    setStatus(state ? 'busy' : '', state ? 'Contacting the AI service...' : 'Ready');

    // Background indicators: while streaming with the panel closed, show the
    // typing title; when a reply completes in the background, raise the dot.
    if (state) {
      if (!panel.classList.contains('open')) setTypingTitle();
    } else {
      var wasClosed = !panel.classList.contains('open');
      resetTitle();
      if (wasClosed && gotReply) showNotification();
    }
  }

  function autoGrow() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 96) + 'px';
  }

  /** Brief scale pulse on the send button and input when a message is sent. */
  function pulseSend() {
    if (!sendBtn || !inputEl) return;
    sendBtn.classList.remove('pw-send--pulse');
    inputEl.classList.remove('pw-input--pulse');
    // Force a reflow so re-adding the class restarts the animation.
    void sendBtn.offsetWidth;
    sendBtn.classList.add('pw-send--pulse');
    inputEl.classList.add('pw-input--pulse');
    setTimeout(function () {
      sendBtn.classList.remove('pw-send--pulse');
      inputEl.classList.remove('pw-input--pulse');
    }, 180);
  }

  /**
   * Reveal text into a bubble with a smooth typewriter effect.
   *
   * Incoming SSE chunks are appended to a buffer; a timer reveals a few
   * characters per tick. Revealed text is split in two:
   *   - a committed prefix rendered as markdown (so formatting stays correct)
   *   - a short plain-text tail whose newest chunks fade in via CSS
   * Oldest tail chunks are folded into the markdown prefix once the tail grows
   * past KEEP_CHARS, so fade spans live long enough to finish animating and the
   * markdown container is rebuilt only occasionally. The caret element is
   * persistent, so its blink animation is never restarted by a commit.
   *
   * `drain()` resolves once the stream has ended AND every character is shown.
   */
  function createTypewriter(bubble) {
    var full = '';        // everything received
    var shown = 0;        // characters revealed so far
    var stable = '';      // revealed characters already rendered as markdown
    var tailText = '';    // revealed characters still in the plain-text tail
    var lastPainted = null;
    var timer = null;
    var rafId = null;
    var stopped = false;
    var ended = false;
    var resolveDone = null;
    var donePromise = new Promise(function (resolve) { resolveDone = resolve; });
    var mdEl = null;
    var tailEl = null;
    var caretEl = null;
    // Keep this many trailing characters as fading plain text before folding
    // them into markdown. Large enough for the fade to finish (~150ms).
    var KEEP_CHARS = 30;
    // Reduced-motion users get the text at once, with no reveal animation.
    var reduceMotion = prefersReducedMotion();

    function ensureSkeleton() {
      if (mdEl && bubble) return;
      bubble.innerHTML =
        '<div class="pw-md"></div>' +
        '<span class="pw-tail"></span>' +
        '<span class="pw-caret" aria-hidden="true"></span>';
      mdEl = bubble.querySelector('.pw-md');
      tailEl = bubble.querySelector('.pw-tail');
      caretEl = bubble.querySelector('.pw-caret');
    }

    function paintMarkdown() {
      ensureSkeleton();
      if (mdEl && stable !== lastPainted) {
        mdEl.innerHTML = renderMarkdown(stable);
        lastPainted = stable;
      }
      if (caretEl && ended && shown >= full.length) caretEl.classList.add('is-idle');
      scrollToBottom(false);
    }

    function appendTail(text) {
      if (!text) return;
      ensureSkeleton();
      var span = document.createElement('span');
      span.className = 'pw-fade';
      span.textContent = text;
      tailEl.appendChild(span);
      tailText += text;
      foldTail();
      scrollToBottom(false);
    }

    // Move the oldest tail chunks into the markdown prefix until only KEEP_CHARS
    // remain, so the newest chunks keep animating.
    function foldTail() {
      if (!tailEl) return;
      while (tailEl.firstChild && tailText.length > KEEP_CHARS) {
        var span = tailEl.firstChild;
        var text = span.textContent || '';
        tailEl.removeChild(span);
        tailText -= text.length;
        stable += text;
      }
      if (stable !== lastPainted) paintMarkdown();
    }

    function commitAll() {
      if (tailEl) {
        while (tailEl.firstChild) {
          var span = tailEl.firstChild;
          stable += span.textContent || '';
          tailEl.removeChild(span);
        }
      }
      tailText = '';
      paintMarkdown();
      if (caretEl) caretEl.classList.add('is-idle');
    }

    function clearTimers() {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function maybeResolve() {
      if (resolveDone && ended && shown >= full.length && timer === null && rafId === null) {
        var resolve = resolveDone;
        resolveDone = null;
        resolve();
      }
    }

    function reveal(count) {
      var target = Math.min(full.length, shown + count);
      if (target <= shown) return;
      var text = full.slice(shown, target);
      shown = target;
      appendTail(text);
    }

    function step() {
      timer = null;
      rafId = null;
      if (stopped) return;
      if (shown < full.length) reveal(CONFIG.typewriterChars);
      if (shown < full.length) schedule();
      else if (ended) { commitAll(); maybeResolve(); }
      else maybeResolve();
    }

    function schedule() {
      if (stopped) return;
      if (shown >= full.length) { maybeResolve(); return; }
      if (timer !== null || rafId !== null) return;
      if (CONFIG.typewriterDelay <= 0 && typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(step);
      } else {
        timer = setTimeout(step, CONFIG.typewriterDelay <= 0 ? 16 : CONFIG.typewriterDelay);
      }
    }

    return {
      /** Append received text to the buffer and keep revealing. */
      push: function (text) {
        if (!text || stopped) return;
        // Bounded buffer: never let a stream grow memory without limit.
        var room = MAX_STREAM_CHARS - full.length;
        if (room <= 0) return;
        if (text.length > room) text = text.slice(0, room);
        full += text;

        // Instant mode: commit everything and show no caret.
        if (!CONFIG.typewriter || reduceMotion) {
          shown = full.length;
          stable = full;
          tailText = '';
          ensureSkeleton();
          if (tailEl) tailEl.innerHTML = '';
          paintMarkdown();
          if (caretEl) caretEl.classList.add('is-idle');
          maybeResolve();
          return;
        }

        if (shown === 0) reveal(CONFIG.typewriterChars);
        schedule();
      },

      /** The stream is finished: no more text will arrive. */
      end: function () {
        if (ended) return;
        ended = true;
        if (!CONFIG.typewriter || reduceMotion) {
          shown = full.length;
          stable = full;
          tailText = '';
          ensureSkeleton();
          if (tailEl) tailEl.innerHTML = '';
          paintMarkdown();
          if (caretEl) caretEl.classList.add('is-idle');
          maybeResolve();
          return;
        }
        if (shown >= full.length) { commitAll(); maybeResolve(); }
        else schedule();
      },

      /** Resolve once everything buffered has been revealed. */
      drain: function () {
        schedule();
        maybeResolve();
        return donePromise;
      },

      /** Reveal the remainder immediately (used when the stream errors). */
      finishNow: function () {
        shown = full.length;
        stable = full;
        tailText = '';
        clearTimers();
        ensureSkeleton();
        if (tailEl) tailEl.innerHTML = '';
        paintMarkdown();
        if (caretEl) caretEl.classList.add('is-idle');
        maybeResolve();
      },

      /** Stop revealing and cancel timers (used when the panel closes). */
      stop: function () {
        if (stopped) return;
        stopped = true;
        clearTimers();
        if (caretEl) caretEl.classList.add('is-idle');
        // Unblock any pending drain(), otherwise the caller would wait forever.
        if (resolveDone) {
          var resolve = resolveDone;
          resolveDone = null;
          resolve();
        }
      },
      wasStopped: function () { return stopped; },
      /** Characters received but not yet revealed (for backpressure). */
      bufferedLength: function () { return Math.max(0, full.length - shown); }
    };
  }

  /**
   * Read an SSE chat response, rendering text as it arrives.
   *
   * The server emits `meta`, then zero or more `chunk` events, then `done`
   * (or `error` then `done`). Frames are split on the blank line that
   * terminates an SSE event, so a chunk boundary mid-frame is handled by
   * buffering. Resolves with the accumulated text so the caller can persist it.
   */
  async function consumeChatStream(res, typing, state) {
    state = state || { acc: '', bubble: null, typewriter: null };
    var reader = res.body.getReader();
    var decoder = new TextDecoder();
    var buffer = '';
    var acc = state.acc;
    var bubble = state.bubble;
    var typewriter = state.typewriter;
    var mode = 'ai';
    var errorText = '';
    var errorStatus = 0;

    function removeTyping() {
      if (!typing || !typing.parentNode || typing.getAttribute('data-leaving') === '1') return;
      // Crossfade the skeleton out while the real bubble fades in. Under
      // reduced motion, drop it immediately (no crossfade).
      var reduce = prefersReducedMotion();
      if (reduce) {
        typing.parentNode.removeChild(typing);
        return;
      }
      typing.setAttribute('data-leaving', '1');
      typing.classList.add('pw-typing--leave');
      setTimeout(function () {
        if (typing.parentNode) typing.parentNode.removeChild(typing);
      }, 200);
    }

    // Create the assistant bubble and its typewriter on the first text, so the
    // typing indicator stays visible until there is something to reveal.
    function ensureTypewriter() {
      if (bubble) return typewriter;
      removeTyping();
      bubble = addMessage('assistant', '');
      state.bubble = bubble;
      typewriter = createTypewriter(bubble);
      state.typewriter = typewriter;
      activeTypewriter = typewriter;
      return typewriter;
    }

    function handleFrame(frame) {
      var event = 'message';
      var dataLines = [];
      var lines = frame.split('\n');
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        if (line.indexOf('event:') === 0) event = line.slice(6).trim();
        else if (line.indexOf('data:') === 0) dataLines.push(line.slice(5).replace(/^ /, ''));
      }
      if (!dataLines.length) return;

      var data;
      try {
        data = JSON.parse(dataLines.join('\n'));
      } catch (err) {
        return;
      }

      if (event === 'meta') {
        mode = data.mode || mode;
        // Remembered so a later thumbs vote can be attributed to the model that
        // actually served the reply (primary or fallback).
        state.mode = mode;
        state.model = data.model || null;
        if (mode === 'fallback') setStatus('fallback', 'Running without an API key');
        return;
      }

      if (event === 'chunk') {
        var chunk = data.text || '';
        if (!chunk) return;
        acc += chunk;
        state.acc = acc;
        // Buffering only: the typewriter decides how fast the text appears.
        ensureTypewriter().push(chunk);
        return;
      }

      if (event === 'error') {
        errorText = data.error || 'The request failed.';
        errorStatus = data.status || 0;
        return;
      }

      if (event === 'done') {
        mode = data.mode || mode;
        if (typewriter) typewriter.end();
      }
    }

    try {
      for (;;) {
        var step = await reader.read();
        if (step.done) break;
        buffer += decoder.decode(step.value, { stream: true });
        // Bound a malformed stream that never emits a frame terminator.
        if (buffer.length > MAX_SSE_BUFFER) buffer = '';
        var sep;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          var frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          handleFrame(frame);
        }
        // Backpressure with hysteresis: pause hard above the high watermark so
        // the network cannot outrun the reveal, then resume only once the
        // backlog has drained below the low watermark. Without the low bound a
        // stream hovering at the threshold would yield on every chunk.
        if (state.typewriter) {
          var buffered = state.typewriter.bufferedLength();
          if (buffered > BACKPRESSURE_HIGH) {
            await new Promise(function (resolve) { setTimeout(resolve, 8); });
          } else if (buffered > BACKPRESSURE_LOW) {
            await new Promise(function (resolve) { setTimeout(resolve, 0); });
          }
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) handleFrame(buffer);
    } catch (err) {
      // A close aborts the fetch; let the caller clean up the partial bubble.
      if (err && err.name === 'AbortError') throw err;
      // A mid-stream failure still leaves whatever text already arrived.
      state.streamError = err;
      console.warn('[page-aware-widget] stream interrupted', err);
      if (!acc) throw err;
    }

    removeTyping();
    if (typewriter) typewriter.end();
    var partial = !!state.streamError;
    if (errorText) {
      return { text: acc, mode: 'error', error: errorText, typewriter: typewriter, bubble: bubble, partial: partial, errorStatus: errorStatus };
    }
    if (!acc) {
      return { text: '', mode: mode, error: 'The AI service returned an empty response.', typewriter: typewriter, bubble: bubble, partial: false, errorStatus: errorStatus };
    }
    return { text: acc, mode: mode, error: '', typewriter: typewriter, bubble: bubble, partial: partial, errorStatus: errorStatus };
  }

  /**
   * Send a question.
   *
   * Called with no argument from the input field, and with a question from a
   * starter chip. Chips hide on the first send either way, since they are only
   * useful before the conversation starts.
   */
  function stopRetryCountdown() {
    if (retryState && retryState.timer) {
      clearTimeout(retryState.timer);
      retryState.timer = null;
    }
  }

  function clearRetry() {
    stopRetryCountdown();
    if (!retryState) return;
    if (retryState.errorEl && retryState.errorEl.parentNode) {
      retryState.errorEl.parentNode.removeChild(retryState.errorEl);
    }
    if (retryState.partialEl && retryState.partialEl.parentNode) {
      retryState.partialEl.parentNode.removeChild(retryState.partialEl);
    }
    retryState = null;
  }

  function retryLast() {
    if (!lastQuestion || busy) return;
    var question = lastQuestion;
    clearRetry();
    send(question, { retry: true });
  }

  /**
   * Show a friendly error with an optional countdown and a Retry button.
   * The countdown is visual only (aria-live off) so a screen reader is not
   * spammed every second; the error text itself is announced via the log.
   */
  function showRetryError(message, opts) {
    opts = opts || {};
    var bubble = addMessage('error', message);

    var wrap = document.createElement('div');
    wrap.className = 'pw-retry';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-retry-btn';
    btn.textContent = 'Retry';
    btn.setAttribute('aria-label', 'Retry the last question');

    var count = document.createElement('span');
    count.className = 'pw-retry-count';
    count.setAttribute('aria-live', 'off');

    wrap.appendChild(btn);
    wrap.appendChild(count);
    bubble.appendChild(wrap);

    var remaining = opts.retryAfter > 0 ? opts.retryAfter : 0;
    var state = { errorEl: bubble, partialEl: opts.partialEl || null, count: count, timer: null };
    retryState = state;

    function paint() {
      if (retryState !== state) return;
      count.textContent = remaining > 0 ? 'Retrying in ' + remaining + 's' : 'You can retry now';
    }
    function tick() {
      if (retryState !== state) return;
      if (remaining > 0) remaining -= 1;
      paint();
      if (remaining > 0) state.timer = setTimeout(tick, 1000);
      else state.timer = null;
    }

    paint();
    if (remaining > 0) state.timer = setTimeout(tick, 1000);

    btn.addEventListener('click', function () {
      retryLast();
    });
    scrollToBottom(false);
  }

  /** Seconds until the server says we can retry (header, body, or default). */
  function parseRetryAfter(res, data) {
    var header = res && res.headers ? res.headers.get('retry-after') : null;
    if (header) {
      var secs = parseInt(header, 10);
      if (isFinite(secs) && secs >= 0) return secs;
      var when = Date.parse(header);
      if (!isNaN(when)) return Math.max(0, Math.ceil((when - Date.now()) / 1000));
    }
    var msg = data && data.error ? String(data.error) : '';
    var match = msg.match(/retry in (\d+)s/i);
    if (match) return parseInt(match[1], 10);
    return 30;
  }

  function stopRateLimitTimer() {
    if (rateLimitTimer) {
      clearTimeout(rateLimitTimer);
      rateLimitTimer = null;
    }
  }

  function clearRateLimit() {
    stopRateLimitTimer();
    rateLimitUntil = 0;
    if (rateLimitEl && rateLimitEl.parentNode) {
      rateLimitEl.parentNode.removeChild(rateLimitEl);
    }
    rateLimitEl = null;
    if (!busy) sendBtn.disabled = false;
  }

  function tickRateLimit() {
    if (!rateLimitEl) {
      rateLimitTimer = null;
      return;
    }
    var remaining = Math.max(0, Math.ceil((rateLimitUntil - Date.now()) / 1000));
    var count = rateLimitEl.querySelector('.pw-rate-count');
    if (remaining > 0) {
      if (count) count.textContent = 'Try again in ' + remaining + 's';
      rateLimitTimer = setTimeout(tickRateLimit, 1000);
      return;
    }
    if (count) count.textContent = 'You can try again now';
    rateLimitTimer = null;
    rateLimitUntil = 0;
    if (!busy) sendBtn.disabled = false;
    announce('You can try again now.');
  }

  /**
   * Rate-limit notice: a friendly message plus a live countdown. Send stays
   * disabled until the countdown ends. The countdown span is aria-live off so
    * screen readers are not spammed every second; the initial error and the
    // final "you can try again" are announced.
   */
  function showRateLimit(seconds) {
    var total = isFinite(seconds) && seconds > 0 ? seconds : 30;
    if (rateLimitEl && rateLimitEl.parentNode) {
      rateLimitEl.parentNode.removeChild(rateLimitEl);
    }
    rateLimitEl = addMessage('error', 'Rate limit reached.');
    var count = document.createElement('div');
    count.className = 'pw-rate-count';
    count.setAttribute('aria-live', 'off');
    count.textContent = 'Try again in ' + total + 's';
    rateLimitEl.appendChild(count);
    rateLimitUntil = Date.now() + total * 1000;
    sendBtn.disabled = true;
    scrollToBottom(false);
    tickRateLimit();
  }

  async function send(question, opts) {
    if (busy) return;
    // A rate-limit countdown blocks sends until it ends.
    if (Date.now() < rateLimitUntil) {
      if (!sendBtn.disabled) sendBtn.disabled = true;
      return;
    }
    ensureStyles();
    clearRetry();
    clearRateLimit();
    var text = (question !== undefined ? String(question) : inputEl.value).trim();
    if (!text) return;

    // A retry re-sends the last question without adding a duplicate user
    // message; a normal send records it and clears the composer.
    var isRetry = !!(opts && opts.retry);
    lastQuestion = text;
    if (!isRetry) {
      inputEl.value = '';
      historyCursor = -1;
      historyDraft = '';
      autoGrow();
      addMessage('user', text);
      pushHistory('user', text);
    }
    // Reset per-send: set true when an assistant reply is persisted.
    gotReply = false;
    hideChips();
    setBusy(true);
    // A new question makes the "rate this" tip stale.
    hideFeedbackTip();
    // Id for the assistant reply this send will produce, used for feedback.
    var replyId = newMessageId();

    var myRequest = ++requestSeq;
    var typing = showTyping();
    // Closing the panel aborts this request and stops the typewriter.
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    activeController = controller;
    var streamState = { acc: '', bubble: null, typewriter: null };

    // Re-capture on every send: the page may have changed, and SPA navigation
    // is common. The fingerprint tells us whether anything actually moved, so
    // we can log it and skip the resend if we ever want to. The message is
    // passed so oversized pages can send the sections relevant to this question.
    var ctx = captureContext(text);
    if (selectedTextValue) {
      ctx.selectedText = selectedTextValue.slice(0, 2000);
      vgClearSelected(false);
    }
    var payload = {
      sessionId: sessionId,
      message: text,
      history: messages.slice(0, -1).slice(-CONFIG.maxHistory),
      pageContext: ctx
    };
    if (CONFIG.widgetId) payload.widgetId = CONFIG.widgetId;
    if (CONFIG.embedKey) payload.embedKey = CONFIG.embedKey;
    void lastFingerprint;

    try {
      var res = await fetch(CONFIG.apiBase + CONFIG.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });

      var contentType = res.headers.get('content-type') || '';

      if (!res.ok) {
        var errData = await res.json().catch(function () { return {}; });
        if (typing.parentNode) typing.parentNode.removeChild(typing);
        setStatus('error', 'Request failed');
        if (res.status === 429) {
          showRateLimit(parseRetryAfter(res, errData));
        } else if (res.status >= 500) {
          showRetryError(errData.error || 'The AI service is unavailable right now.', { retryAfter: 5 });
        } else {
          addMessage('error', errData.error || 'The request failed (HTTP ' + res.status + '). Please try again.');
        }
        return;
      }

      if (contentType.indexOf('text/event-stream') !== -1) {
        var streamed = await consumeChatStream(res, typing, streamState);

        if (streamed.error) {
          // Show whatever arrived, then the error, rather than leaving it blank.
          if (streamed.typewriter) streamed.typewriter.finishNow();
          activeTypewriter = null;
          setStatus('error', 'Request failed');
          if (streamed.errorStatus === 429) {
            showRateLimit(parseRetryAfter(null, { error: streamed.error }));
            return;
          }
          var retryable = !streamed.errorStatus || streamed.errorStatus >= 500;
          if (retryable) {
            showRetryError(streamed.error, {
              retryAfter: 5,
              partialEl: streamed.text ? streamed.bubble : null,
            });
          } else {
            addMessage('error', streamed.error);
          }
          return;
        }

        // A stream that ended with partial text (no error event) is incomplete:
        // offer a retry that replaces the partial bubble.
        if (streamed.partial) {
          setStatus('error', 'Interrupted');
          showRetryError('The response was interrupted before it finished.', {
            retryAfter: 0,
            partialEl: streamed.bubble,
          });
          return;
        }

        // Keep the busy state (and aria-busy) until the last character is out,
        // so a screen reader announces the finished answer once.
        if (streamed.typewriter) await streamed.typewriter.drain();
        activeTypewriter = null;

        // A close or clear superseded this send while it was revealing.
        if (myRequest !== requestSeq) return;

        // If the panel closed mid-reveal, the stream had already delivered the
        // whole answer: keep it in history, but leave the hidden DOM alone.
        if (streamed.typewriter && streamed.typewriter.wasStopped()) {
          pushHistory('assistant', streamed.text, { id: replyId });
          gotReply = true;
          return;
        }

        setStatus(
          streamed.mode === 'fallback' ? 'fallback' : '',
          streamed.mode === 'fallback' ? 'Running without an API key' : 'Ready'
        );
        lastReplyMode = streamed.mode || 'ai';
        lastReplyModel = streamState.model || '';
        pushHistory('assistant', streamed.text, { id: replyId });
        gotReply = true;
        // Buttons appear once the reply is fully revealed, so they never sit
        // under a half-typed answer.
        attachFeedback(streamed.bubble, replyId, null);
        vgAttachShowMe(streamed.bubble, streamed.text);
        attachWidgetCards(streamed.bubble);
        scheduleFeedbackTip();
        scrollToBottom(true);
        return;
      }

      // Server answered with plain JSON: either an older backend or a client
      // the server treated as non-streaming. Same shape as before.
      var data = await res.json().catch(function () { return {}; });
      if (typing.parentNode) typing.parentNode.removeChild(typing);

      // A close or clear superseded this send while the JSON was in flight.
      if (myRequest !== requestSeq) return;

      setStatus('', 'Ready');
      if (data.mode === 'fallback') {
        // Not an error: the backend answered, just without a key. Reporting it
        // as ERROR would claim something broke that did not.
        setStatus('fallback', 'Running without an API key');
      }
      lastReplyMode = data.mode || 'ai';
      lastReplyModel = data.model || '';
      pushHistory('assistant', data.reply, { id: replyId });
      gotReply = true;
      addMessage('assistant', data.reply, { feedbackId: replyId });
      scheduleFeedbackTip();
      scrollToBottom(true);
    } catch (err) {
      if (typing && typing.parentNode) typing.parentNode.removeChild(typing);

      // The panel closed mid-request: drop the partial reply and stay quiet.
      if (err && err.name === 'AbortError') {
        if (streamState.typewriter) streamState.typewriter.stop();
        if (streamState.bubble && streamState.bubble.parentNode) {
          streamState.bubble.parentNode.removeChild(streamState.bubble);
        }
        activeTypewriter = null;
        return;
      }

      setStatus('error', 'Network error');
      showRetryError('Something went wrong', {
        retryAfter: 10,
      });
      console.warn('[page-aware-widget] request failed', err);
    } finally {
      if (activeController === controller) activeController = null;
      if (myRequest === requestSeq) {
        setBusy(false);
        // Only steal focus back if the dialog is still open; closing during a
        // request must not pull focus into a hidden panel.
        if (panel.classList.contains('open')) inputEl.focus();
      }
    }
  }

  /* --- events --- */

  launcher.addEventListener('click', function () {
    if (panel.classList.contains('open')) closePanel();
    else openPanel();
  });

  closeBtn.addEventListener('click', closePanel);

  themeBtn.addEventListener('click', toggleTheme);

  if (tipCloseBtn) tipCloseBtn.addEventListener('click', dismissFeedbackTip);

  if (jumpBtn) {
    jumpBtn.addEventListener('click', function () {
      scrollToBottom(true);
      if (inputEl) inputEl.focus();
    });
  }

  // The "New messages" pill is only needed while the reader is away from the
  // bottom; hide it as soon as they scroll back down.
  var expanding = false;
  logEl.addEventListener('scroll', function () {
    if (isNearBottom()) hideJump();
    // Pull older history in when the reader reaches the top spacer. Guarded so
    // one re-render cannot retrigger itself while the DOM is rebuilt.
    if (!expanding && Date.now() > expandReadyAt && logEl.scrollTop < 120 && renderedBubbles() < messages.length) {
      expanding = true;
      expandLog();
      setTimeout(function () { expanding = false; }, 60);
    }
  });

  // Broken or blocked images degrade to a text placeholder (capture phase, since
  // error events on <img> do not bubble).
  logEl.addEventListener('error', function (event) {
    var img = event.target;
    if (!img || img.tagName !== 'IMG' || !img.classList.contains('pw-img')) return;
    var url = img.getAttribute('src') || '';
    var el;
    if (isSafeImageUrl(url)) {
      el = document.createElement('a');
      el.href = url;
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
      el.textContent = 'View image' + (img.alt ? ': ' + img.alt : '');
    } else {
      el = document.createElement('span');
      el.textContent = 'Image unavailable' + (img.alt ? ': ' + img.alt : '');
    }
    el.className = 'pw-img-fallback';
    if (img.parentNode) img.parentNode.replaceChild(el, img);
  }, true);

  clearBtn.addEventListener('click', function () {
    // Stop any in-flight reply first, and invalidate its send() so it cannot
    // push an assistant message into the freshly cleared history.
    stopActiveRequest();
    requestSeq += 1;
    setBusy(false);

    vgCancelHighlight(false);
    vgClearSelected(false);
    storage.clear();
    messages = [];
    logEl.innerHTML = '';
    hideChips();
    hideFeedbackTip();
    restoreIndicators();
    clearRetry();
    clearRateLimit();
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    tipPending = false;
    var clearedCtx = captureContext();
    addMessage('assistant', 'Chat cleared. I still have this page in view, so ask me anything.');
    // Clearing returns the panel to its starter state, so chips come back.
    loadSuggestions(clearedCtx);
    inputEl.focus();
  });

  // Wrapped because send() now takes an optional question argument, and a
// click handler would otherwise pass the event object straight in.
sendBtn.addEventListener('click', function () { pulseSend(); send(); });

  inputEl.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      pulseSend();
      send();
      return;
    }

    // Keyboard-only recall of earlier questions.
    if (event.key === 'ArrowUp') {
      var upItems = userMessages();
      if (!upItems.length) return;
      if (historyCursor === -1) {
        historyDraft = inputEl.value;
        historyCursor = upItems.length - 1;
      } else if (historyCursor > 0) {
        historyCursor -= 1;
      } else {
        return;
      }
      event.preventDefault();
      inputEl.value = upItems[historyCursor];
      autoGrow();
      return;
    }

    if (event.key === 'ArrowDown') {
      if (historyCursor === -1) return;
      var downItems = userMessages();
      historyCursor += 1;
      if (historyCursor >= downItems.length) {
        historyCursor = -1;
        inputEl.value = historyDraft;
      } else {
        inputEl.value = downItems[historyCursor];
      }
      event.preventDefault();
      autoGrow();
    }
  });

  inputEl.addEventListener('input', function () {
    // Typing a fresh message ends the recall session.
    historyCursor = -1;
    historyDraft = '';
    autoGrow();
  });

  var FOCUSABLE =
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function visibleFocusable() {
    var nodes = panel.querySelectorAll(FOCUSABLE);
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      // getClientRects is empty for display:none, so hidden controls are skipped.
      if (nodes[i].getClientRects().length) out.push(nodes[i]);
    }
    return out;
  }

  // Keyboard support: Escape closes, Tab cycles within the dialog.
  shadow.addEventListener('keydown', function (event) {
    if (!panel.classList.contains('open')) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // Escape dismisses the tip first; a second Escape closes the panel.
      if (tipEl && !tipEl.hidden) {
        dismissFeedbackTip();
        return;
      }
      closePanel();
      return;
    }

    if (event.key !== 'Tab') return;

    var items = visibleFocusable();
    if (!items.length) {
      event.preventDefault();
      panel.focus();
      return;
    }

    var first = items[0];
    var last = items[items.length - 1];
    var active = shadow.activeElement;

    if (event.shiftKey) {
      if (active === first || !panel.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !panel.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  });

  // Coming back to the tab restores the normal title and favicon.
  window.addEventListener('focus', restoreIndicators);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) restoreIndicators();
  });

  autoGrow();

  /* Documented config hook. Named to avoid colliding with anything a host
     page might define; the widget reads it on next open. */
  window.PageAwareWidget = window.PageAwareWidget || {};
  window.PageAwareWidget.config = CONFIG;
  window.PageAwareWidget.open = openPanel;
  window.PageAwareWidget.close = closePanel;
  // Optional query: oversized pages return the sections most relevant to it.
  window.PageAwareWidget.extract = function (query) { return extractContext(query); };
})();

'use strict';

/**
 * Origin allowlisting for the JSON API.
 *
 * The widget is embedded with a <script> tag and calls /api/* cross-origin, so
 * the browser always sends an Origin header. Reflecting that header only when
 * it appears in ALLOWED_ORIGINS keeps a page on an unlisted domain from using
 * the widget as a free AI proxy, and stops that page reading the response.
 *
 * Requests with no Origin at all (curl, server-to-server, the smoke test) are
 * allowed: a non-browser client can forge any header it likes, so an Origin
 * check adds no security there. The allowlist is a browser boundary, not an
 * authentication mechanism.
 *
 * ALLOWED_ORIGINS forms:
 *   *                          every origin (the default when unset)
 *   https://example.com        exact origin, port included when non-default
 *   https://*.example.com      any subdomain, not the apex
 *   http://localhost:8080,https://app.example.com
 *
 * An entry is an origin only. Paths, query strings and fragments are stripped,
 * because a browser's Origin header never contains them.
 */

function normalizeOrigin(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    // URL.origin lowercases the host and drops default ports, which makes
    // https://Example.COM:443 and https://example.com compare equal.
    return url.origin.toLowerCase();
  } catch {
    return '';
  }
}

const WILDCARD = /^(https?):\/\/(\*\.)?([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d+))?$/i;

/**
 * Parse an ALLOWED_ORIGINS value.
 *
 * @param {string|undefined} raw comma-separated list
 * @returns {{allowAll: boolean, exact: Set<string>, wildcard: Array<{scheme: string|null, suffix: string, port: string|null}>, entries: string[]}}
 */
function parseAllowedOrigins(raw) {
  const entries = String(raw || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  const config = { allowAll: false, exact: new Set(), wildcard: [], entries };

  // No configuration is permissive, because the project works out of the box
  // with the demo pages. server.js warns at startup when this is the case.
  if (!entries.length) {
    config.allowAll = true;
    return config;
  }

  for (const entry of entries) {
    if (entry === '*') {
      config.allowAll = true;
      continue;
    }

    const wildcard = entry.match(WILDCARD);
    if (wildcard && wildcard[2] === '*.') {
      config.wildcard.push({
        scheme: wildcard[1].toLowerCase(),
        suffix: wildcard[3].toLowerCase().replace(/^\.+|\.+$/g, ''),
        port: wildcard[4] ? String(Number(wildcard[4])) : null,
      });
      continue;
    }

    const normalized = normalizeOrigin(entry);
    if (normalized) config.exact.add(normalized);
  }

  // Every entry was unusable. Treating that as "allow all" would silently
  // defeat the allowlist, so it becomes "allow none" instead; the startup log
  // makes the empty policy visible.
  return config;
}

function wildcardMatches(origin, rule) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }

  const scheme = url.protocol.replace(/:$/, '');
  if (rule.scheme && rule.scheme !== scheme) return false;

  const host = url.hostname.toLowerCase();
  // `*.example.com` covers a.example.com and a.b.example.com, but never
  // example.com itself and never evil-example.com (the dot is required).
  if (!host.endsWith('.' + rule.suffix)) return false;

  if (rule.port) return url.port === rule.port;
  return true;
}

/**
 * @param {string|undefined} origin raw Origin header value
 * @param {ReturnType<typeof parseAllowedOrigins>} config
 */
function isOriginAllowed(origin, config) {
  if (!config) return false;
  if (config.allowAll) return true;

  const normalized = normalizeOrigin(origin);
  // 'null' (sandboxed iframe, file://) and malformed values normalize to ''.
  if (!normalized) return false;
  if (config.exact.has(normalized)) return true;

  return config.wildcard.some((rule) => wildcardMatches(normalized, rule));
}

/** Human-readable summary for logs and /health. */
function describeAllowedOrigins(config) {
  if (!config) return 'none';
  if (config.allowAll) return '*';
  const list = [...config.exact];
  for (const rule of config.wildcard) {
    list.push(`${rule.scheme || '*'}://*.${rule.suffix}${rule.port ? ':' + rule.port : ''}`);
  }
  return list.length ? list.join(',') : 'none';
}

module.exports = {
  parseAllowedOrigins,
  isOriginAllowed,
  normalizeOrigin,
  describeAllowedOrigins,
};

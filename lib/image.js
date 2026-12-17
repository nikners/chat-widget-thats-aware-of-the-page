'use strict';

/**
 * Server-side image fetching for the page-aware widget.
 *
 * The widget sends image references (URL + alt + caption); the server fetches a
 * few and attaches them to the Gemini request as inline data. Fetching is the
 * risky part, so this module validates hard:
 *
 *   - only http(s) URLs, no data:/blob:/file:
 *   - DNS resolution must not point at private/loopback/link-local addresses
 *     (SSRF), checked on every redirect hop
 *   - redirects are followed manually, up to a small limit
 *   - content-type must be a raster image
 *   - the body is streamed and capped, so a huge file cannot exhaust memory
 *
 * Zero dependencies: node:dns, node:net and the global fetch.
 */

const dns = require('node:dns').promises;
const net = require('node:net');

const MAX_REDIRECTS = 3;
const DEFAULT_MAX_BYTES = 1_500_000;
const DEFAULT_TIMEOUT_MS = 5_000;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/** True for loopback/private/link-local/reserved addresses (IPv4 and IPv6). */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) return isPrivateIp(lower.slice(7));
    return false;
  }
  // Unknown format: block.
  return true;
}

function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

async function assertPublicHost(hostname) {
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error('dns lookup failed');
  }
  if (!addresses || !addresses.length) throw new Error('no addresses');
  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) throw new Error('private address');
  }
}

/**
 * Fetch one image, validating scheme, host, redirects, type and size.
 * Returns { mimeType, base64 } or null on any problem.
 */
async function fetchImage(url, opts = {}) {
  const maxBytes = opts.maxBytes || DEFAULT_MAX_BYTES;
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
  let current = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isHttpUrl(current)) return null;
    let parsed;
    try {
      parsed = new URL(current);
    } catch {
      return null;
    }
    try {
      await assertPublicHost(parsed.hostname);
    } catch {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: 'image/*' },
      });
    } catch {
      clearTimeout(timer);
      return null;
    }

    if (res.status >= 300 && res.status < 400) {
      clearTimeout(timer);
      const location = res.headers.get('location');
      if (!location) return null;
      try {
        current = new URL(location, current).href;
      } catch {
        return null;
      }
      continue;
    }

    if (!res.ok) {
      clearTimeout(timer);
      return null;
    }

    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.has(type)) {
      clearTimeout(timer);
      return null;
    }

    const declared = Number(res.headers.get('content-length') || 0);
    if (declared && declared > maxBytes) {
      clearTimeout(timer);
      return null;
    }

    const chunks = [];
    let size = 0;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) {
          clearTimeout(timer);
          return null;
        }
        chunks.push(value);
      }
    } catch {
      clearTimeout(timer);
      return null;
    }
    clearTimeout(timer);
    return { mimeType: type, base64: Buffer.concat(chunks).toString('base64') };
  }
  return null;
}

/**
 * Choose and fetch up to maxImages from the page's image references.
 * Same-origin images are tried first (privacy: fewer third-party requests).
 */
async function pickImages(images, pageUrl, opts = {}) {
  const max = opts.maxImages || 3;
  let pageHost = '';
  try {
    pageHost = new URL(pageUrl).host;
  } catch {
    pageHost = '';
  }

  const hostOf = (value) => {
    try {
      return new URL(value).host;
    } catch {
      return '';
    }
  };

  const candidates = (Array.isArray(images) ? images : [])
    .filter((img) => img && isHttpUrl(img.url))
    .sort((a, b) => {
      const aSame = hostOf(a.url) === pageHost ? 0 : 1;
      const bSame = hostOf(b.url) === pageHost ? 0 : 1;
      return aSame - bSame;
    })
    .slice(0, max * 2);

  const out = [];
  for (const candidate of candidates) {
    if (out.length >= max) break;
    const image = await fetchImage(candidate.url, opts);
    if (image) {
      out.push({
        url: candidate.url,
        alt: candidate.alt || '',
        caption: candidate.caption || '',
        mimeType: image.mimeType,
        base64: image.base64,
      });
    }
  }
  return out;
}

module.exports = {
  fetchImage,
  pickImages,
  isHttpUrl,
  isPrivateIp,
  ALLOWED_TYPES,
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
};
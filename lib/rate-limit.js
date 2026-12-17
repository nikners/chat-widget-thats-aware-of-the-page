'use strict';

/**
 * Fixed-window rate limiter, per IP, no dependencies.
 *
 * Deliberately simple: a Map of ip -> { count, resetAt }. On each request we
 * either increment an existing window or start a new one. Expired windows are
 * swept lazily so a long-running server doesn't accumulate dead entries.
 *
 * A fixed window lets a caller burst 2x the limit across a window boundary.
 * That is acceptable for a demo guard against runaway clients. A sliding
 * window or token bucket would be tighter if this ever faced real abuse.
 */

class RateLimiter {
  /**
   * @param {number} limit   requests allowed per window
   * @param {number} windowMs window length in milliseconds
   */
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  /**
   * @returns {{allowed: boolean, remaining: number, retryAfter: number}}
   */
  check(key) {
    const now = Date.now();
    this.sweep(now);

    let entry = this.hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }

    entry.count += 1;

    const allowed = entry.count <= this.limit;
    return {
      allowed,
      remaining: Math.max(0, this.limit - entry.count),
      retryAfter: Math.max(0, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  /** Drop windows that have already expired. */
  sweep(now = Date.now()) {
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
  }
}

module.exports = { RateLimiter };

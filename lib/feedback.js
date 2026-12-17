'use strict';

/**
 * Feedback validation and storage.
 *
 * Kept in its own module so the validation rules can be unit-tested without
 * starting a server. Storage is an append-only JSONL file: zero dependencies,
 * trivially inspectable, and it survives a crash mid-write better than
 * rewriting a JSON array on every submission.
 *
 * The free-text comment is PII-redacted before it is written. The client IP is
 * logged by the caller but is deliberately NOT part of the stored record.
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const { redactText } = require('./pii');

const MAX_COMMENT_CHARS = 1_000;
const MAX_ID_CHARS = 100;
const MAX_URL_CHARS = 500;
const RATINGS = new Set(['up', 'down']);

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validate a feedback payload. Unknown fields are ignored rather than rejected,
 * so the widget can add metadata later without a server change.
 *
 * @returns {{error?: string, value?: {rating: string, comment: string, sessionId: string, messageId: string, pageUrl: string}}}
 */
function validateFeedbackPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'request body must be a JSON object' };
  }

  const { rating, comment, sessionId, messageId, pageUrl, mode, model } = body;

  if (rating === undefined) return { error: '"rating" is required' };
  if (typeof rating !== 'string' || !RATINGS.has(rating)) {
    return { error: '"rating" must be "up" or "down"' };
  }

  let cleanComment = '';
  if (comment !== undefined) {
    if (typeof comment !== 'string') return { error: '"comment" must be a string' };
    if (comment.length > MAX_COMMENT_CHARS) {
      return { error: `"comment" exceeds ${MAX_COMMENT_CHARS} characters` };
    }
    cleanComment = redactText(comment.trim()).text;
  }

  let cleanPageUrl = '';
  if (pageUrl !== undefined) {
    if (typeof pageUrl !== 'string') return { error: '"pageUrl" must be a string' };
    if (pageUrl.length > MAX_URL_CHARS) {
      return { error: `"pageUrl" exceeds ${MAX_URL_CHARS} characters` };
    }
    if (pageUrl && !isHttpUrl(pageUrl)) {
      return { error: '"pageUrl" must be an absolute http(s) URL' };
    }
    cleanPageUrl = pageUrl;
  }

  const optionalId = (value, field) => {
    if (value === undefined) return { value: '' };
    if (typeof value !== 'string') return { error: `"${field}" must be a string` };
    if (value.length > MAX_ID_CHARS) return { error: `"${field}" exceeds ${MAX_ID_CHARS} characters` };
    return { value: value.trim() };
  };

  const session = optionalId(sessionId, 'sessionId');
  if (session.error) return { error: session.error };
  const message = optionalId(messageId, 'messageId');
  if (message.error) return { error: message.error };

  // Attribution for evaluation metrics. Both optional and clipped: an unknown
  // mode/model must not fail a vote the visitor already cast.
  const cleanMode = typeof mode === 'string' ? mode.trim().slice(0, 20) : '';
  const cleanModel = typeof model === 'string' ? model.trim().slice(0, 60) : '';

  return {
    value: {
      rating,
      comment: cleanComment,
      pageUrl: cleanPageUrl,
      sessionId: session.value,
      messageId: message.value,
      mode: cleanMode,
      model: cleanModel,
    },
  };
}

/**
 * Append one record to the JSONL log.
 *
 * @param {object} record
 * @param {{file?: string}} [options]
 */
async function storeFeedback(record, { file } = {}) {
  const target = file || path.join(__dirname, '..', 'data', 'feedback.jsonl');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.appendFile(target, JSON.stringify(record) + '\n', 'utf8');
  return target;
}

module.exports = {
  validateFeedbackPayload,
  storeFeedback,
  MAX_COMMENT_CHARS,
  MAX_ID_CHARS,
  MAX_URL_CHARS,
  RATINGS,
};

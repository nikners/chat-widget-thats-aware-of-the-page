'use strict';

/**
 * PII redaction for page context.
 *
 * The widget sends whatever the host page contains. Pages routinely carry
 * personal data in prose: support emails, order confirmations with a card
 * number, phone numbers in a footer, and so on. None of that is needed to
 * answer a question about the page, so it is stripped before the prompt is
 * built and before anything is logged.
 *
 * Redaction is deliberately conservative on anything that could be an order
 * number or SKU:
 *   - a card-shaped digit run is only redacted when it passes the Luhn check
 *   - a phone-shaped run must contain a plausible 8-15 digits
 *   - an IBAN must have a valid country prefix and a plausible length
 *
 * Redaction is a mitigation, not a guarantee. Free-form PII with no
 * recognisable shape (a name, a street address) is not detected here.
 */

const PLACEHOLDERS = {
  email: '[email-redacted]',
  ssn: '[ssn-redacted]',
  iban: '[iban-redacted]',
  card: '[card-redacted]',
  phone: '[phone-redacted]',
};

/** Digits of a value, for validation. */
function digitsOnly(value) {
  return String(value).replace(/\D/g, '');
}

/**
 * Luhn checksum, used to tell a real payment card apart from an arbitrary
 * digit run. Roughly one in ten random numbers passes, which is why this only
 * gates redaction of runs that already look card-shaped.
 */
function luhnValid(digits) {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = digits.charCodeAt(i) - 48;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

function plausibleIban(value) {
  const compact = String(value).replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact) && compact.length >= 15 && compact.length <= 34;
}

function plausiblePhone(value) {
  const digits = digitsOnly(value);
  return digits.length >= 8 && digits.length <= 15;
}

/**
 * Rules run in order. Each later rule sees the output of the earlier ones, so
 * placeholders (which contain no digits) cannot be re-matched.
 *
 * `validate` receives the raw match and returns false to leave it untouched.
 */
const RULES = [
  {
    type: 'email',
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  },
  {
    type: 'ssn',
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
  },
  {
    type: 'iban',
    pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{3,4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g,
    validate: plausibleIban,
  },
  {
    type: 'card',
    pattern: /\b\d(?:[ -]?\d){12,18}\b/g,
    validate: (match) => luhnValid(digitsOnly(match)),
  },
  {
    type: 'phone',
    pattern: /(?<!\d)(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g,
    validate: plausiblePhone,
  },
  {
    type: 'phone',
    pattern: /(?:\+|00)\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,6}\b/g,
    validate: plausiblePhone,
  },
];

/**
 * Redact recognisable PII from a string.
 *
 * @param {string} input
 * @returns {{ text: string, count: number, counts: Record<string, number> }}
 */
function redactText(input) {
  const counts = {};
  if (typeof input !== 'string' || !input) return { text: typeof input === 'string' ? input : '', count: 0, counts };

  let text = input;

  for (const rule of RULES) {
    text = text.replace(rule.pattern, (match) => {
      if (rule.validate && !rule.validate(match)) return match;
      counts[rule.type] = (counts[rule.type] || 0) + 1;
      return PLACEHOLDERS[rule.type];
    });
  }

  const count = Object.values(counts).reduce((total, n) => total + n, 0);
  return { text, count, counts };
}

/** Context fields that are interpolated into the prompt. */
const CONTEXT_FIELDS = ['url', 'title', 'metaDescription', 'structuredData', 'mainContent', 'selectedText'];

/**
 * Return a copy of the page context with PII removed from every text field.
 *
 * The input object is not mutated: the caller keeps the original payload for
 * its own logging, while the prompt only ever sees the redacted copy.
 *
 * @param {object} pageContext
 * @returns {{ pageContext: object, redactions: number, counts: Record<string, number> }}
 */
function redactPageContext(pageContext = {}) {
  const safe = pageContext && typeof pageContext === 'object' ? pageContext : {};
  const out = { ...safe };
  const counts = {};

  for (const field of CONTEXT_FIELDS) {
    let value = out[field];
    if (value === undefined || value === null) continue;

    // structuredData can arrive as an object; normalise it the same way the
    // prompt builder does so the redaction applies to what the model sees.
    if (typeof value !== 'string') {
      try {
        value = JSON.stringify(value);
      } catch {
        out[field] = '';
        continue;
      }
    }

    const result = redactText(value);
    out[field] = result.text;
    for (const [type, n] of Object.entries(result.counts)) {
      counts[type] = (counts[type] || 0) + n;
    }
  }

  // Image alt text and captions are free-form and can carry PII. URLs are left
  // intact because the server needs them to fetch the image.
  if (Array.isArray(out.images)) {
    out.images = out.images.map((img) => {
      if (!img || typeof img !== 'object') return img;
      const copy = { ...img };
      for (const key of ['alt', 'caption']) {
        if (typeof copy[key] === 'string' && copy[key]) {
          const result = redactText(copy[key]);
          copy[key] = result.text;
          for (const [type, n] of Object.entries(result.counts)) {
            counts[type] = (counts[type] || 0) + n;
          }
        }
      }
      return copy;
    });
  }

  const redactions = Object.values(counts).reduce((total, n) => total + n, 0);
  return { pageContext: out, redactions, counts };
}

module.exports = {
  redactText,
  redactPageContext,
  luhnValid,
  CONTEXT_FIELDS,
  PLACEHOLDERS,
};

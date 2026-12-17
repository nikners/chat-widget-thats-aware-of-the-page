'use strict';

/**
 * Customer accounts + fake enterprise subscriptions (JSONL, zero dependencies).
 *
 * users.jsonl      : id, normalized email, scrypt salt+hash, timestamps.
 * subscriptions.jsonl : id, userId, plan, status, currentPeriodEnd,
 *                     cancelAtPeriodEnd, paymentMethod{demo}, timestamps.
 *
 * Passwords use scrypt with a per-user random salt; hashes/salts are never
 * logged. Subscriptions are append-only and resolved last-row-wins, so
 * cancel/resume/payment-method edits append a new row (same pattern as embed
 * key rotation) and the latest row is authoritative.
 *
 * This is a DEMO billing system: no real charge, no card processing, fake
 * payment tokens. See docs/ACCOUNTS.md.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { appendJsonl, writeJsonl, readJsonl } = require('./analytics-store');
const { safeEqual } = require('./admin');

const PLAN = 'enterprise';
const SUBSCRIPTION_ID_RE = /^s_[0-9a-f]{24,64}$/;
const USER_ID_RE = /^u_[0-9a-f]{24,64}$/;
const PAYMENT_PROVIDER = 'demo';

// ---------------------------------------------------------------------------
// Password hashing (scrypt, per-user salt)
// ---------------------------------------------------------------------------

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function verifyPassword(password, salt, expectedHex) {
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(String(expectedHex || ''), 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

// A precomputed hash used to equalize timing when an email is unknown, so
// login does not leak account existence via response time.
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const DUMMY_HASH = hashPassword('dummy-password-for-timing', DUMMY_SALT);

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  const v = normalizeEmail(email);
  if (v.length < 3 || v.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 256;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

function createUser({ email, password } = {}, { now } = {}) {
  const norm = normalizeEmail(email);
  if (!isValidEmail(norm)) return { error: 'a valid email is required' };
  if (!isValidPassword(password)) return { error: 'password must be at least 8 characters' };
  const users = readJsonl(defaultPaths().usersFile);
  if (users.some((u) => u.email === norm)) return { error: 'duplicate_email' };
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassword(password, salt);
  const ts = (now || new Date()).toISOString();
  const user = {
    id: 'u_' + crypto.randomBytes(16).toString('hex'),
    email: norm,
    salt,
    hash,
    createdAt: ts,
    updatedAt: ts,
  };
  appendLine(defaultPaths().usersFile, user);
  return { user };
}

function findUserByEmail(email) {
  const norm = normalizeEmail(email);
  const users = readJsonl(defaultPaths().usersFile);
  for (let i = users.length - 1; i >= 0; i -= 1) {
    if (users[i].email === norm) return users[i];
  }
  return null;
}

function findUserById(id) {
  const users = readJsonl(defaultPaths().usersFile);
  for (let i = users.length - 1; i >= 0; i -= 1) {
    if (users[i].id === id) return users[i];
  }
  return null;
}

function authenticate(email, password) {
  const user = findUserByEmail(email);
  if (!user) {
    // Equalize timing with a dummy verify; return a generic failure.
    verifyPassword(password, DUMMY_SALT, DUMMY_HASH);
    return { ok: false, reason: 'invalid_credentials' };
  }
  if (!verifyPassword(password, user.salt, user.hash)) {
    return { ok: false, reason: 'invalid_credentials' };
  }
  return { ok: true, user };
}

// ---------------------------------------------------------------------------
// Subscriptions (append-only, last-row-wins)
// ---------------------------------------------------------------------------

function defaultPaths(overrides) {
  const base = overrides && overrides.dir
    ? overrides.dir
    : process.env.ACCOUNTS_DIR
      ? path.resolve(__dirname, '..', process.env.ACCOUNTS_DIR)
      : path.join(__dirname, '..', 'data');
  return {
    usersFile: path.join(base, 'users.jsonl'),
    subscriptionsFile: path.join(base, 'subscriptions.jsonl'),
  };
}

// Synchronous JSONL helpers so create/update are atomic with respect to
// immediate reads (no fire-and-forget writes that a test or a request could
// race). Append-only for new rows; full rewrite via tmp+rename for updates.
function appendLine(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(obj) + '\n');
}
function rewriteFile(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  fs.renameSync(tmp, file);
}

function newSubscriptionId() {
  return 's_' + crypto.randomBytes(16).toString('hex');
}

function fakePaymentMethod() {
  return {
    provider: PAYMENT_PROVIDER,
    label: 'Demo card',
    token: 'demo_' + crypto.randomBytes(8).toString('hex'),
  };
}

/**
 * Create an active enterprise subscription with a 30-day period.
 * Returns the subscription (without leaking anything secret; the payment
 * method token is a demo placeholder).
 */
function createSubscription(userId, { now, periodDays = 30 } = {}) {
  if (!USER_ID_RE.test(String(userId || ''))) return { error: 'userId required' };
  const start = now ? new Date(now) : new Date();
  const ts = start.toISOString();
  const end = new Date(start.getTime() + periodDays * 86_400_000);
  const sub = {
    id: newSubscriptionId(),
    userId,
    plan: PLAN,
    status: 'active',
    currentPeriodEnd: end.toISOString(),
    cancelAtPeriodEnd: false,
    paymentMethod: fakePaymentMethod(),
    createdAt: ts,
    updatedAt: ts,
  };
  appendLine(defaultPaths().subscriptionsFile, sub);
  return { subscription: sub };
}

function latestSubscription(userId) {
  const subs = readJsonl(defaultPaths().subscriptionsFile);
  let found = null;
  for (const s of subs) if (s.userId === userId) found = s;
  return found;
}

function latestSubscriptionById(id) {
  const subs = readJsonl(defaultPaths().subscriptionsFile);
  let found = null;
  for (const s of subs) if (s.id === id) found = s;
  return found;
}

function writeSubscriptions(subs) {
  rewriteFile(defaultPaths().subscriptionsFile, subs);
}

/** Replace the latest row for a subscription id with an updated copy. */
function updateSubscription(id, mutator) {
  const subs = readJsonl(defaultPaths().subscriptionsFile);
  let idx = -1;
  for (let i = subs.length - 1; i >= 0; i -= 1) if (subs[i].id === id) { idx = i; break; }
  if (idx === -1) return { error: 'not_found' };
  const current = subs[idx];
  const updated = mutator(current);
  if (!updated) return { error: 'noop' };
  updated.id = current.id;
  updated.userId = current.userId;
  updated.plan = current.plan;
  updated.createdAt = current.createdAt;
  updated.updatedAt = new Date().toISOString();
  subs[idx] = updated;
  writeSubscriptions(subs);
  return { subscription: updated };
}

// ---------------------------------------------------------------------------
// Entitlement
// ---------------------------------------------------------------------------

/**
 * Entitlement rule: active/trialing with currentPeriodEnd in the future and
 * not canceled is entitled; otherwise lapsed/blocked. cancelAtPeriodEnd only
 * means it will end at currentPeriodEnd (still entitled until then).
 */
function getEntitlement(subscription, now) {
  const at = now ? new Date(now) : new Date();
  if (!subscription) return { entitled: false, reason: 'no_subscription', subscription: null };
  if (subscription.status === 'canceled') {
    return { entitled: false, reason: 'canceled', subscription };
  }
  const end = new Date(subscription.currentPeriodEnd);
  if (Number.isNaN(end.getTime()) || end <= at) {
    return { entitled: false, reason: 'lapsed', subscription };
  }
  if (subscription.status === 'active' || subscription.status === 'trialing') {
    return { entitled: true, reason: 'ok', subscription };
  }
  return { entitled: false, reason: 'not_entitled', subscription };
}

function publicSubscription(sub) {
  if (!sub) return null;
  return {
    id: sub.id,
    plan: sub.plan,
    status: sub.status,
    currentPeriodEnd: sub.currentPeriodEnd,
    cancelAtPeriodEnd: Boolean(sub.cancelAtPeriodEnd),
    paymentMethod: sub.paymentMethod
      ? { provider: sub.paymentMethod.provider, label: sub.paymentMethod.label, token: sub.paymentMethod.token }
      : null,
    createdAt: sub.createdAt,
    updatedAt: sub.updatedAt,
    demo: true,
  };
}

function entitlementResponse(userId, now) {
  const sub = latestSubscription(userId);
  const ent = getEntitlement(sub, now);
  return {
    userId,
    entitled: ent.entitled,
    reason: ent.reason,
    subscription: publicSubscription(ent.subscription),
    renewUrl: '/dashboard/analytics',
  };
}

module.exports = {
  PLAN,
  PAYMENT_PROVIDER,
  USER_ID_RE,
  SUBSCRIPTION_ID_RE,
  normalizeEmail,
  isValidEmail,
  isValidPassword,
  hashPassword,
  verifyPassword,
  createUser,
  findUserByEmail,
  findUserById,
  authenticate,
  createSubscription,
  latestSubscription,
  latestSubscriptionById,
  updateSubscription,
  getEntitlement,
  publicSubscription,
  entitlementResponse,
  defaultPaths,
  safeEqual,
};
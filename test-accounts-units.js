/* Unit tests for customer accounts: scrypt hashing, users, entitlement,
 * subscription transitions. Uses an isolated ACCOUNTS_DIR. No server/network.
 * Run: node test-accounts-units.js
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-units-'));
process.env.ACCOUNTS_DIR = tmp;

const accounts = require('./lib/accounts-store');

let pass = 0;
let fail = 0;
const tests = [];
function check(label, fn) { tests.push([label, fn]); }

async function run() {
  for (const [label, fn] of tests) {
    try { await fn(); pass += 1; console.log(`  ok   ${label}`); }
    catch (err) { fail += 1; console.log(`  FAIL ${label}\n       ${err.message}`); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

console.log('\npassword hashing (scrypt)');
check('verify accepts correct password', () => {
  const salt = 'salt123';
  const hash = accounts.hashPassword('correct horse', salt);
  assert.equal(accounts.verifyPassword('correct horse', salt, hash), true);
});
check('verify rejects wrong password', () => {
  const salt = 'salt123';
  const hash = accounts.hashPassword('correct horse', salt);
  assert.equal(accounts.verifyPassword('wrong', salt, hash), false);
});
check('salt differs per hash (no shared salt)', () => {
  const a = accounts.hashPassword('same', 'saltA');
  const b = accounts.hashPassword('same', 'saltB');
  assert.notEqual(a, b);
});
check('hash is hex and 64 bytes (128 hex chars)', () => {
  const h = accounts.hashPassword('pw', 'salt');
  assert.equal(/^[0-9a-f]{128}$/.test(h), true);
});

console.log('\nemail/password validation');
check('normalizeEmail lowercases/trims', () => {
  assert.equal(accounts.normalizeEmail('  Foo@Bar.COM '), 'foo@bar.com');
});
check('isValidEmail accepts/normalizes', () => {
  assert.equal(accounts.isValidEmail('a@b.co'), true);
  assert.equal(accounts.isValidEmail('bad'), false);
  assert.equal(accounts.isValidEmail('a@b'), false);
});
check('isValidPassword length bounds', () => {
  assert.equal(accounts.isValidPassword('12345678'), true);
  assert.equal(accounts.isValidPassword('short'), false);
  assert.equal(accounts.isValidPassword('x'.repeat(257)), false);
});

console.log('\nusers');
check('createUser stores salt+hash, not plaintext', () => {
  const { user, error } = accounts.createUser({ email: 'User@Example.com ', password: 'password123' });
  assert.equal(error, undefined);
  assert.equal(user.email, 'user@example.com');
  assert.equal(user.hash !== 'password123', true);
  assert.equal(user.salt.length > 0, true);
  assert.equal(accounts.verifyPassword('password123', user.salt, user.hash), true);
});
check('duplicate email rejected (normalized)', () => {
  accounts.createUser({ email: 'dup@example.com', password: 'password123' });
  const dup = accounts.createUser({ email: 'DUP@example.com', password: 'password123' });
  assert.equal(dup.error, 'duplicate_email');
});
check('invalid email/password rejected', () => {
  assert.equal(accounts.createUser({ email: 'nope', password: 'password123' }).error !== undefined, true);
  assert.equal(accounts.createUser({ email: 'ok@example.com', password: 'short' }).error !== undefined, true);
});
check('authenticate correct credentials', () => {
  accounts.createUser({ email: 'auth@example.com', password: 'password123' });
  const r = accounts.authenticate('auth@example.com', 'password123');
  assert.equal(r.ok, true);
  assert.equal(r.user.email, 'auth@example.com');
});
check('authenticate wrong password generic failure', () => {
  const r = accounts.authenticate('auth@example.com', 'wrongpassword');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'invalid_credentials');
});
check('authenticate unknown email generic failure (no enumeration)', () => {
  const r = accounts.authenticate('nobody@example.com', 'password123');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'invalid_credentials');
});

console.log('\nsubscriptions + entitlement');
check('createSubscription is active with 30-day period + fake payment', () => {
  const { user } = accounts.createUser({ email: 'sub@example.com', password: 'password123' });
  const { subscription } = accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  assert.equal(subscription.status, 'active');
  assert.equal(subscription.plan, 'enterprise');
  assert.equal(subscription.cancelAtPeriodEnd, false);
  assert.equal(subscription.paymentMethod.provider, 'demo');
  assert.equal(subscription.paymentMethod.token.startsWith('demo_'), true);
  const end = new Date(subscription.currentPeriodEnd);
  assert.equal(Math.round((end - new Date('2026-01-01T00:00:00Z')) / 86400000), 30);
  assert.equal(accounts.getEntitlement(subscription, new Date('2026-01-15T00:00:00Z')).entitled, true);
  assert.equal(accounts.getEntitlement(subscription, new Date('2026-03-01T00:00:00Z')).entitled, false);
});
check('entitlement: null subscription -> no_subscription', () => {
  const r = accounts.getEntitlement(null);
  assert.equal(r.entitled, false);
  assert.equal(r.reason, 'no_subscription');
});
check('entitlement: past period end -> lapsed', () => {
  const { user } = accounts.createUser({ email: 'lapsed@example.com', password: 'password123' });
  const { subscription } = accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  const lapsed = accounts.getEntitlement(subscription, new Date('2027-01-01T00:00:00Z'));
  assert.equal(lapsed.entitled, false);
  assert.equal(lapsed.reason, 'lapsed');
});
check('entitlement: canceled -> blocked', () => {
  const { user } = accounts.createUser({ email: 'canc@example.com', password: 'password123' });
  const { subscription } = accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  const canceled = accounts.updateSubscription(subscription.id, (s) => ({ ...s, status: 'canceled' }));
  assert.equal(canceled.error, undefined);
  assert.equal(accounts.getEntitlement(accounts.latestSubscription(user.id)).entitled, false);
  assert.equal(accounts.getEntitlement(accounts.latestSubscription(user.id)).reason, 'canceled');
});
check('entitlement: cancelAtPeriodEnd still entitled until period end', () => {
  const { user } = accounts.createUser({ email: 'cae@example.com', password: 'password123' });
  const { subscription } = accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  const updated = accounts.updateSubscription(subscription.id, (s) => ({ ...s, cancelAtPeriodEnd: true }));
  assert.equal(updated.subscription.cancelAtPeriodEnd, true);
  // before period end -> entitled
  assert.equal(accounts.getEntitlement(updated.subscription, new Date('2026-01-15T00:00:00Z')).entitled, true);
  // after period end -> lapsed
  const after = accounts.getEntitlement(updated.subscription, new Date('2026-03-01T00:00:00Z'));
  assert.equal(after.entitled, false);
  assert.equal(after.reason, 'lapsed');
});
check('entitlement: trialing is entitled', () => {
  const { user } = accounts.createUser({ email: 'trial@example.com', password: 'password123' });
  const { subscription } = accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  const trialing = accounts.updateSubscription(subscription.id, (s) => ({ ...s, status: 'trialing' }));
  assert.equal(trialing.error, undefined);
  assert.equal(accounts.getEntitlement(trialing.subscription, new Date('2026-01-15T00:00:00Z')).entitled, true);
});
check('change payment method updates latest row', () => {
  const { user } = accounts.createUser({ email: 'pm@example.com', password: 'password123' });
  const { subscription } = accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  const r = accounts.updateSubscription(subscription.id, (s) => ({
    ...s, paymentMethod: { provider: 'demo', label: 'Other demo', token: 'demo_other' },
  }));
  assert.equal(r.error, undefined);
  assert.equal(r.subscription.paymentMethod.label, 'Other demo');
  assert.equal(accounts.latestSubscription(user.id).paymentMethod.label, 'Other demo');
});
check('latestSubscription is last-row-wins after updates', () => {
  const { user } = accounts.createUser({ email: 'latest@example.com', password: 'password123' });
  const { subscription } = accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  const r = accounts.updateSubscription(subscription.id, (s) => ({ ...s, status: 'canceled' }));
  assert.equal(r.error, undefined);
  assert.equal(accounts.latestSubscription(user.id).id, subscription.id);
  assert.equal(accounts.latestSubscription(user.id).status, 'canceled');
  assert.equal(accounts.getEntitlement(accounts.latestSubscription(user.id)).entitled, false);
});
check('entitlementResponse shape includes demo + renewUrl', () => {
  const { user } = accounts.createUser({ email: 'resp@example.com', password: 'password123' });
  accounts.createSubscription(user.id, { now: new Date('2026-01-01T00:00:00Z') });
  const r = accounts.entitlementResponse(user.id, new Date('2026-01-15T00:00:00Z'));
  assert.equal(r.entitled, true);
  assert.equal(r.subscription.demo, true);
  assert.equal(typeof r.renewUrl, 'string');
});

run();
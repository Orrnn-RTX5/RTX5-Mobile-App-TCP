// =============================================================================
// TEST FILE for: accountEnvironmentRefreshCore.ts
//
// HOW IT WORKS
// Runs the two real helpers and checks their answers.
//   Tests 1-5 = the "latest request wins" tracker
//   Tests 6-9 = the safe login reader
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/accountEnvironmentRefreshCore.test.ts
// =============================================================================

// Test tools: "test" defines one test case, "assert" checks a result and fails
// the test when the result is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';

// The two helpers being tested.
import {
  createAccountEnvironmentRefreshOrder,
  readRawAccountLogin,
} from './accountEnvironmentRefreshCore';

// TEST 1: two refreshes for the same account - only the second stays current.
test('a later refresh for the same owner and account makes the first stale', () => {
  // Make a fresh tracker.
  const order = createAccountEnvironmentRefreshOrder();
  // Start refresh one and then refresh two, for the same session and account.
  const first = order.begin('session:1', 'broker-a:200082');
  const second = order.begin('session:1', 'broker-a:200082');

  // The first ticket is now old (false). The second one is current (true).
  assert.equal(order.isCurrent(first, 'session:1', 'broker-a:200082'), false);
  assert.equal(order.isCurrent(second, 'session:1', 'broker-a:200082'), true);
  // The second ticket has a higher counter number.
  assert.ok(second.generation > first.generation);
});

// TEST 2: when another login session starts a refresh, the earlier session's
// ticket stops being current.
test('an owner switch invalidates prior work', () => {
  const order = createAccountEnvironmentRefreshOrder();
  const ownerA = order.begin('session:a', 'broker-a:200082');
  const ownerB = order.begin('session:b', 'broker-b:200082');

  assert.equal(order.isCurrent(ownerA, 'session:a', 'broker-a:200082'), false);
  assert.equal(order.isCurrent(ownerB, 'session:b', 'broker-b:200082'), true);
});

// TEST 3: session A, then B, then A again. A's FIRST ticket must stay dead;
// only A's new ticket is current.
test('switching back to an owner cannot revive its old token', () => {
  const order = createAccountEnvironmentRefreshOrder();
  const firstA = order.begin('session:a', 'broker-a:200082');
  // Another session starts in between.
  order.begin('session:b', 'broker-b:200082');
  const secondA = order.begin('session:a', 'broker-a:200082');

  assert.equal(order.isCurrent(firstA, 'session:a', 'broker-a:200082'), false);
  assert.equal(order.isCurrent(secondA, 'session:a', 'broker-a:200082'), true);
  assert.ok(secondA.generation > firstA.generation);
});

// TEST 4: the same login number can exist at two brokers. They are treated as
// two different accounts.
test('repeated login numbers at different brokers remain independently scoped', () => {
  const order = createAccountEnvironmentRefreshOrder();
  const firstBroker = order.begin('broker:a:credential:1', 'broker-a:200082');
  const secondBroker = order.begin('broker:b:credential:1', 'broker-b:200082');

  assert.equal(
    order.isCurrent(firstBroker, 'broker:a:credential:1', 'broker-a:200082'),
    false,
  );
  assert.equal(
    order.isCurrent(secondBroker, 'broker:b:credential:1', 'broker-b:200082'),
    true,
  );
  // A ticket for broker B is not accepted when asked about broker A's account.
  assert.equal(
    order.isCurrent(secondBroker, 'broker:b:credential:1', 'broker-a:200082'),
    false,
  );
});

// TEST 5: two separate trackers never accept each other's tickets, even when
// the session and account names are the same.
test('a token from another refresh-order instance is never accepted', () => {
  const firstOrder = createAccountEnvironmentRefreshOrder();
  const secondOrder = createAccountEnvironmentRefreshOrder();
  const foreignToken = firstOrder.begin('session:a', 'broker-a:200082');

  secondOrder.begin('session:a', 'broker-a:200082');

  assert.equal(
    secondOrder.isCurrent(foreignToken, 'session:a', 'broker-a:200082'),
    false,
  );
});

// TEST 6: the login is looked for in this order: top level, "account", "data".
test('readRawAccountLogin follows root, account, then data alias priority', () => {
  // All three places have a login: the top-level one wins.
  assert.equal(
    readRawAccountLogin({
      accountLogin: 'root-camel',
      account: { login: 'nested-account' },
      data: { login: 'nested-data' },
    }),
    'root-camel',
  );
  // No top-level login: the one inside "account" wins over "data".
  assert.equal(
    readRawAccountLogin({
      account: { account_login: 'account-snake' },
      data: { login: 'nested-data' },
    }),
    'account-snake',
  );
  // Only "data" has it: that one is used.
  assert.equal(
    readRawAccountLogin({ data: { accountLogin: 'data-camel' } }),
    'data-camel',
  );
});

// TEST 7: text logins come back exactly as written. Leading zeros, decimals
// and "2e5" are NOT turned into numbers.
test('readRawAccountLogin preserves exact string identity without numeric coercion', () => {
  assert.equal(readRawAccountLogin({ login: '000200082' }), '000200082');
  assert.equal(readRawAccountLogin({ login: '200082.9' }), '200082.9');
  assert.equal(readRawAccountLogin({ login: '2e5' }), '2e5');
  assert.notEqual(readRawAccountLogin({ login: '200082.9' }), '200082');
});

// TEST 8: number logins become text without cutting off the decimals.
test('readRawAccountLogin stringifies finite numeric values without truncation', () => {
  assert.equal(readRawAccountLogin({ account_login: 200082 }), '200082');
  assert.equal(readRawAccountLogin({ account_login: 200082.9 }), '200082.9');
});

// TEST 9: bad values are skipped, and the reader never crashes.
test('readRawAccountLogin skips invalid and blank aliases', () => {
  // Wrong types and blank text are skipped. The next valid value is used, with
  // the spaces around it removed.
  assert.equal(
    readRawAccountLogin({
      login: { value: 'wrong' },
      account_login: ' ',
      account: { login: ['wrong'], accountLogin: '  exact-account  ' },
    }),
    'exact-account',
  );
  // "Not a number" is skipped; the login inside "data" is used.
  assert.equal(
    readRawAccountLogin({ login: Number.NaN, data: { login: 'data-login' } }),
    'data-login',
  );
  // Nothing at all, a list, or true/false: each gives empty text.
  assert.equal(readRawAccountLogin(null), '');
  assert.equal(readRawAccountLogin([{ login: 'array-login' }]), '');
  assert.equal(readRawAccountLogin({ login: true }), '');

  // An object that throws an error as soon as its login is read.
  const throwing = Object.defineProperty({}, 'login', {
    get() {
      throw new Error('malformed identity');
    },
  });
  // A "switched off" proxy object: any use of it throws an error.
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  // Neither of them may crash the reader. Both give empty text.
  assert.doesNotThrow(() => readRawAccountLogin(throwing));
  assert.doesNotThrow(() => readRawAccountLogin(revoked.proxy));
  assert.equal(readRawAccountLogin(throwing), '');
  assert.equal(readRawAccountLogin(revoked.proxy), '');
});

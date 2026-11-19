// =============================================================================
// FILE: src/services/accountEnvironmentRefreshCore.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for the pure helper functions in `accountEnvironmentRefreshCore.ts`:
//     1. `createAccountEnvironmentRefreshOrder` (Tests 1-5): verifies last-started-wins
//        ordering, owner/account scoping, monotonic generation counters across A -> B -> A
//        switches, multi-broker isolation, and cross-instance token rejection.
//     2. `readRawAccountLogin` (Tests 6-9): verifies `root -> account -> data` alias
//        priority, exact string identity preservation without numeric coercion,
//        finite number stringification, and safe handling of malformed/throwing objects.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/accountEnvironmentRefreshCore.test.ts
// =============================================================================

// Import Node's built-in test runner and strict assertion library.
import test from 'node:test';
import assert from 'node:assert/strict';

// Import the refresh-order tracker factory and raw login reader under test.
import {
  createAccountEnvironmentRefreshOrder,
  readRawAccountLogin,
} from './accountEnvironmentRefreshCore';

// TEST 1: Starting a second refresh for the same owner and account invalidates the first token.
test('a later refresh for the same owner and account makes the first stale', () => {
  // Create a fresh refresh-order tracker instance.
  const order = createAccountEnvironmentRefreshOrder();

  // Issue two consecutive tokens for the same session owner and broker account key.
  const first = order.begin('session:1', 'broker-a:200082');
  const second = order.begin('session:1', 'broker-a:200082');

  // The first token is now superseded (`false`), while the second token is current (`true`).
  assert.equal(order.isCurrent(first, 'session:1', 'broker-a:200082'), false);
  assert.equal(order.isCurrent(second, 'session:1', 'broker-a:200082'), true);

  // The second token's generation counter is strictly greater than the first's.
  assert.ok(second.generation > first.generation);
});

// TEST 2: Starting a refresh under a new session owner invalidates the previous owner's token.
test('an owner switch invalidates prior work', () => {
  // Create a fresh tracker instance.
  const order = createAccountEnvironmentRefreshOrder();

  // Issue a token for `session:a` followed by a token for `session:b`.
  const ownerA = order.begin('session:a', 'broker-a:200082');
  const ownerB = order.begin('session:b', 'broker-b:200082');

  // `ownerA` is no longer current; `ownerB` is now current.
  assert.equal(order.isCurrent(ownerA, 'session:a', 'broker-a:200082'), false);
  assert.equal(order.isCurrent(ownerB, 'session:b', 'broker-b:200082'), true);
});

// TEST 3: Switching A -> B -> A issues a new generation for A and never revives A's earlier token.
test('switching back to an owner cannot revive its old token', () => {
  // Create a fresh tracker instance.
  const order = createAccountEnvironmentRefreshOrder();

  // Issue first token for owner A.
  const firstA = order.begin('session:a', 'broker-a:200082');

  // Interleave a refresh for owner B.
  order.begin('session:b', 'broker-b:200082');

  // Issue a new token for owner A.
  const secondA = order.begin('session:a', 'broker-a:200082');

  // `firstA` remains stale (`false`); only `secondA` is current (`true`) with a higher generation.
  assert.equal(order.isCurrent(firstA, 'session:a', 'broker-a:200082'), false);
  assert.equal(order.isCurrent(secondA, 'session:a', 'broker-a:200082'), true);
  assert.ok(secondA.generation > firstA.generation);
});

// TEST 4: Identical login numbers at different brokers remain isolated by their `accountKey`.
test('repeated login numbers at different brokers remain independently scoped', () => {
  // Create a fresh tracker instance.
  const order = createAccountEnvironmentRefreshOrder();

  // Start refreshes for login `200082` on `broker-a` and then on `broker-b`.
  const firstBroker = order.begin('broker:a:credential:1', 'broker-a:200082');
  const secondBroker = order.begin('broker:b:credential:1', 'broker-b:200082');

  // Broker A's token is superseded once Broker B's refresh begins.
  assert.equal(
    order.isCurrent(firstBroker, 'broker:a:credential:1', 'broker-a:200082'),
    false,
  );

  // Broker B's token is current for Broker B's owner and account key.
  assert.equal(
    order.isCurrent(secondBroker, 'broker:b:credential:1', 'broker-b:200082'),
    true,
  );

  // Broker B's token is rejected if checked against Broker A's account key.
  assert.equal(
    order.isCurrent(secondBroker, 'broker:b:credential:1', 'broker-a:200082'),
    false,
  );
});

// TEST 5: A token created by one tracker instance is never accepted by another tracker instance.
test('a token from another refresh-order instance is never accepted', () => {
  // Create two independent tracker instances.
  const firstOrder = createAccountEnvironmentRefreshOrder();
  const secondOrder = createAccountEnvironmentRefreshOrder();

  // Issue a token from `firstOrder` and another with identical keys from `secondOrder`.
  const foreignToken = firstOrder.begin('session:a', 'broker-a:200082');

  secondOrder.begin('session:a', 'broker-a:200082');

  // `secondOrder` rejects `foreignToken` because reference identity (`token === currentToken`) fails.
  assert.equal(
    secondOrder.isCurrent(foreignToken, 'session:a', 'broker-a:200082'),
    false,
  );
});

// TEST 6: `readRawAccountLogin` inspects `root`, then `account`, then `data` in priority order.
test('readRawAccountLogin follows root, account, then data alias priority', () => {
  // When all three containers define a login, the root-level field wins.
  assert.equal(
    readRawAccountLogin({
      accountLogin: 'root-camel',
      account: { login: 'nested-account' },
      data: { login: 'nested-data' },
    }),
    'root-camel',
  );

  // When root has no login, `account` wins over `data`.
  assert.equal(
    readRawAccountLogin({
      account: { account_login: 'account-snake' },
      data: { login: 'nested-data' },
    }),
    'account-snake',
  );

  // When only `data` has a login, `data` is used.
  assert.equal(
    readRawAccountLogin({ data: { accountLogin: 'data-camel' } }),
    'data-camel',
  );
});

// TEST 7: String logins are trimmed and returned verbatim without `Number`/`parseInt` coercion.
test('readRawAccountLogin preserves exact string identity without numeric coercion', () => {
  // Leading zeros, decimal points, and scientific notation strings stay untouched.
  assert.equal(readRawAccountLogin({ login: '000200082' }), '000200082');
  assert.equal(readRawAccountLogin({ login: '200082.9' }), '200082.9');
  assert.equal(readRawAccountLogin({ login: '2e5' }), '2e5');
  assert.notEqual(readRawAccountLogin({ login: '200082.9' }), '200082');
});

// TEST 8: Finite numeric login fields are converted to strings via `String(value)` without integer truncation.
test('readRawAccountLogin stringifies finite numeric values without truncation', () => {
  assert.equal(readRawAccountLogin({ account_login: 200082 }), '200082');
  assert.equal(readRawAccountLogin({ account_login: 200082.9 }), '200082.9');
});

// TEST 9: Non-scalar, blank, `NaN`, or throwing getters/revoked proxies are skipped safely without throwing.
test('readRawAccountLogin skips invalid and blank aliases', () => {
  // Invalid object/array/whitespace aliases are skipped until `'  exact-account  '` is found and trimmed.
  assert.equal(
    readRawAccountLogin({
      login: { value: 'wrong' },
      account_login: ' ',
      account: { login: ['wrong'], accountLogin: '  exact-account  ' },
    }),
    'exact-account',
  );

  // `NaN` at root is skipped in favor of `data.login`.
  assert.equal(
    readRawAccountLogin({ login: Number.NaN, data: { login: 'data-login' } }),
    'data-login',
  );

  // Null, top-level arrays, and booleans return `''`.
  assert.equal(readRawAccountLogin(null), '');
  assert.equal(readRawAccountLogin([{ login: 'array-login' }]), '');
  assert.equal(readRawAccountLogin({ login: true }), '');

  // Define an object whose `login` getter throws synchronously when accessed.
  const throwing = Object.defineProperty({}, 'login', {
    get() {
      throw new Error('malformed identity');
    },
  });

  // Create a revoked Proxy that throws on any trap inspection.
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();

  // Verify neither throwing getters nor revoked proxies cause `readRawAccountLogin` to throw.
  assert.doesNotThrow(() => readRawAccountLogin(throwing));
  assert.doesNotThrow(() => readRawAccountLogin(revoked.proxy));
  assert.equal(readRawAccountLogin(throwing), '');
  assert.equal(readRawAccountLogin(revoked.proxy), '');
});

/**
 * ============================================================================
 * TEST FILE: accountSocket.helpers.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the two helpers in the file with the same name (without ".test"):
 *     1. The helper that builds the account socket session from a snapshot
 *        of the active broker session. It must use that session's exact
 *        account and refuse when there is no checked trading socket address.
 *     2. The helper that reads the live account numbers (balance, equity,
 *        margin, free margin, margin level, floating profit) from a server
 *        message. Servers use many different field names and may wrap the
 *        numbers inside other objects; the helper must always return the
 *        same clean shape with real numbers.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The two helpers under test.
import {
  extractLiveAccountMetrics,
  resolveAccountWsSession,
} from './accountSocket.helpers.ts';

// Builds a fake snapshot of an active broker session, like the app holds
// after a login. A test can pass "overrides" to change some session fields,
// for example to remove the trading socket address.
const activeCapture = (overrides: Record<string, unknown> = {}) => ({
  // The session: which broker, which account, and its server addresses.
  session: {
    brokerId: 'broker-a',
    accountLogin: '200101',
    apiBase: 'https://services.broker-a.example/api/v2',
    feedWsBase: 'wss://services.broker-a.example/ws/feed',
    tradeWsBase: 'wss://services.broker-a.example/ws/v2',
    feedStatusUrl: 'https://services.broker-a.example/ws/feed/status',
    servicesDomain: 'services.broker-a.example',
    investor: false,
    cacheNamespace: 'broker-a:200101:7',
    sessionEpoch: 7,
    configVersion: 'v1',

    // The test's own changes are written last, so they win.
    ...overrides,
  },

  // The login tokens of the session.
  credentials: {
    accessToken: 'jwt-token',
    refreshToken: 'refresh-token',
    expiresAt: '2099-01-01T00:00:00.000Z',
  },
});

// RULE: the socket session takes the account login, broker and session
// epoch straight from the active session, without changing them.
test('resolveAccountWsSession uses the immutable active account identity', () => {
  // Build the socket session from a normal active session.
  const session = resolveAccountWsSession(
    activeCapture(),
  );

  // The login and the identity must match the fake session above.
  assert.deepEqual(session, {
    login: '200101',
    identity: {
      brokerId: 'broker-a',
      accountLogin: '200101',
      sessionEpoch: 7,
    },
  });
});

// RULE: without a checked trading socket address, or without any session,
// there is no socket session at all (the socket must never guess an address).
test('resolveAccountWsSession fails closed without an explicit trading websocket', () => {
  // The session has no trading socket address -> no socket session.
  assert.equal(resolveAccountWsSession(activeCapture({ tradeWsBase: undefined })), null);

  // There is no active session -> no socket session.
  assert.equal(resolveAccountWsSession(null), null);
});

// RULE: the server's own field names are turned into the app's field names.
test('extractLiveAccountMetrics normalizes backend account aliases', () => {
  // A flat message that uses server names (account_login, used_margin, ...).
  const metrics = extractLiveAccountMetrics({
    account_login: '100003',
    balance: 1250.5,
    equity: 1279.1,
    used_margin: 145.25,
    free_margin: 1133.85,
    margin_level: 880.5,
    floating_pnl: 28.6,
  });

  // The result uses the app names, and the login text became a number.
  assert.deepEqual(metrics, {
    login: 100003,
    balance: 1250.5,
    equity: 1279.1,
    margin: 145.25,
    margin_free: 1133.85,
    margin_level: 880.5,
    floating: 28.6,
  });
});

// RULE: numbers wrapped deep inside other objects are still found, and
// numbers sent as text become real numbers.
test('extractLiveAccountMetrics unwraps nested account metric payloads', () => {
  // The numbers sit three levels deep: data, then snapshot, then account.
  const metrics = extractLiveAccountMetrics({
    data: {
      snapshot: {
        account: {
          login: '100003',
          balance: '1250.5',
          equity: '1279.1',
          used_margin: '145.25',
          free_margin: '1133.85',
          margin_level: '880.5',
          floating_pnl: '28.6',
        },
      },
    },
  });

  // Same clean result as in the flat case above.
  assert.deepEqual(metrics, {
    login: 100003,
    balance: 1250.5,
    equity: 1279.1,
    margin: 145.25,
    margin_free: 1133.85,
    margin_level: 880.5,
    floating: 28.6,
  });
});

// RULE: a login written on the outside is joined with the numbers that
// are found inside.
test('extractLiveAccountMetrics merges top-level login with nested account metrics', () => {
  // The login is on the outer object; the numbers are inside payload, account.
  const metrics = extractLiveAccountMetrics({
    login: '100003',
    payload: {
      account: {
        balance: 1250.5,
        equity: 1279.1,
        margin: 145.25,
        margin_free: 1133.85,
        margin_level: 880.5,
        floating: 28.6,
      },
    },
  });

  // The result holds both: the outer login and the inner numbers.
  assert.deepEqual(metrics, {
    login: 100003,
    balance: 1250.5,
    equity: 1279.1,
    margin: 145.25,
    margin_free: 1133.85,
    margin_level: 880.5,
    floating: 28.6,
  });
});

// RULE: the other names that the socket uses (usedMargin, freeMargin,
// marginLevel, pnl) are understood too.
test('extractLiveAccountMetrics accepts websocket metric alias names', () => {
  // The numbers are inside a metrics object and use the socket's names.
  const metrics = extractLiveAccountMetrics({
    metrics: {
      balance: '1250.5',
      equity: '1279.1',
      usedMargin: '145.25',
      freeMargin: '1133.85',
      marginLevel: '880.5',
      pnl: '28.6',
    },
  });

  // No login was sent, so the result has no login field.
  assert.deepEqual(metrics, {
    balance: 1250.5,
    equity: 1279.1,
    margin: 145.25,
    margin_free: 1133.85,
    margin_level: 880.5,
    floating: 28.6,
  });
});

// RULE: empty or blank values are skipped, and the next name in the list
// that holds a real number is used instead.
test('extractLiveAccountMetrics accepts margin_used and skips blank aliases', () => {
  // The first name of each pair is blank, empty or null; the second is real.
  const metrics = extractLiveAccountMetrics({
    data: {
      metrics: {
        margin_used: '   ',
        used_margin: '245.75',
        margin_free: '',
        free_margin: '9754.25',
        margin_level: null,
        marginLevel: '4077.31',
      },
    },
  });

  // Only the real numbers are in the result.
  assert.deepEqual(metrics, {
    margin: 245.75,
    margin_free: 9754.25,
    margin_level: 4077.31,
  });
});

// RULE: a name that clearly means "used margin" wins over the old plain
// margin name, so a placeholder zero cannot hide the real used margin.
test('extractLiveAccountMetrics prefers explicit used-margin aliases over legacy margin placeholders', () => {
  // The old name says 0, the clear name says 125.5.
  const metrics = extractLiveAccountMetrics({
    margin: 0,
    margin_used: '125.5',
    freeMargin: '9874.5',
    marginLevel: '7968.13',
  });

  // The margin is 125.5, not 0.
  assert.deepEqual(metrics, {
    margin: 125.5,
    margin_free: 9874.5,
    margin_level: 7968.13,
  });
});

// RULE: a real zero is a valid number and must be kept (it is not "missing").
test('extractLiveAccountMetrics preserves explicit zero account metrics', () => {
  // All three numbers are zero (an account with no open trades and no money).
  const metrics = extractLiveAccountMetrics({
    margin_used: 0,
    free_margin: 0,
    margin_level: 0,
  });

  // The zeros are in the result.
  assert.deepEqual(metrics, {
    margin: 0,
    margin_free: 0,
    margin_level: 0,
  });
});

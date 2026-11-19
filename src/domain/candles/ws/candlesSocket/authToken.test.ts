/**
 * ============================================================================
 * TEST FILE: candlesSocket/authToken.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the token reader in authToken.ts. The login token must come
 *   ONLY from the broker session that is active right now:
 *     - before any login there is no token,
 *     - after a login the token of that login is given,
 *     - as soon as a new login or switch starts, the old token is gone.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "transition" means: a login or a switch has started, so the old
 *     session is no longer active
 *   - "activate" means: the new session is ready and becomes the active one
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// Tools to set up a fake active broker session for the test:
// - reset everything back to "nobody logged in",
// - make a session the active one,
// - start a login or switch (this ends the old session).
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from '../../../../state/activeBrokerSession';

// The token reader under test.
import { getStoredAccessToken } from './authToken';

// Before every test, start from a clean state with no active session.
test.beforeEach(() => __resetActiveBrokerSessionForTests());

// RULE: the token comes only from the active session, and disappears as soon
// as that session ends.
test('candle helpers read credentials only from the active session epoch', () => {
  // Nobody is logged in yet -> no token.
  assert.equal(getStoredAccessToken(), null);

  // Start a login, then make broker-a, account 1001 the active session with
  // its addresses and its tokens.
  const transition = beginActiveBrokerSessionTransition();
  activateBrokerSession(transition, {
    brokerId: 'broker-a',
    accountLogin: '1001',
    apiBase: 'https://services.broker-a.example/api/v2',
    feedWsBase: 'wss://services.broker-a.example/ws/feed',
    tradeWsBase: 'wss://services.broker-a.example/ws/v2',
    feedStatusUrl: 'https://services.broker-a.example/ws/feed/status',
    servicesDomain: 'services.broker-a.example',
    investor: false,
    configVersion: 'v1',
  }, {
    accessToken: 'active-token',
    refreshToken: 'refresh-token',
    expiresAt: '2099-01-01T00:00:00.000Z',
  });

  // Logged in -> the token of this session is given.
  assert.equal(getStoredAccessToken(), 'active-token');

  // A new login or switch starts: the old session is no longer active.
  beginActiveBrokerSessionTransition();

  // So the old token must not be given any more.
  assert.equal(getStoredAccessToken(), null);
});

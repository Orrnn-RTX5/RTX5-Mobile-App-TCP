// ============================================================================
// FILE: src/query/authenticatedQueryScope.test.ts
// PURPOSE: Unit test verifying that when access/refresh tokens rotate inside
//          the same active broker session, `getActiveBrokerCredentialScopeKey()`
//          rotates (forcing live market-data hooks to re-bind) while the
//          session's `cacheNamespace` remains stable (preserving cached account
//          and trade history across token refreshes).
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

// Import active broker session lifecycle functions for test setup and token rotation.
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  updateActiveBrokerSessionCredentials,
} from '../state/activeBrokerSession.ts';

// Import the credential scope key helper under test.
import { getActiveBrokerCredentialScopeKey } from './authenticatedQueryScope.ts';

test('market-data credential scope rotates while the account cache namespace stays stable', () => {
  // Start from a clean active-session state.
  __resetActiveBrokerSessionForTests();

  // Activate a broker session with initial credentials (`access-1` / `refresh-1`).
  const capture = activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'achiever-financials',
      accountLogin: '10001',
      apiBase: 'https://service.achieverfinancials.com/api/v2',
      feedWsBase: 'wss://service.achieverfinancials.com/ws/feed',
      tradeWsBase: 'wss://service.achieverfinancials.com/ws/v2',
      feedStatusUrl: 'https://service.achieverfinancials.com/ws/feed/status',
      servicesDomain: 'service.achieverfinancials.com',
      configVersion: 'cfg-achiever',
    },
    {
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

  // Record the initial cacheNamespace and credential scope key before token rotation.
  const cacheNamespace = capture.session.cacheNamespace;
  const before = getActiveBrokerCredentialScopeKey();

  // Rotate credentials in place for the same broker/account session.
  assert.equal(updateActiveBrokerSessionCredentials(
    getActiveBrokerSessionIdentity(capture.session),
    {
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: '2099-01-02T00:00:00.000Z',
    },
  ), true);

  // Verify the session is still active, its `cacheNamespace` did not change,
  // and `getActiveBrokerCredentialScopeKey()` rotated to reflect the new token generation.
  const afterCapture = captureActiveBrokerSession();
  assert.ok(afterCapture);
  assert.equal(afterCapture.session.cacheNamespace, cacheNamespace);
  assert.notEqual(getActiveBrokerCredentialScopeKey(), before);
});

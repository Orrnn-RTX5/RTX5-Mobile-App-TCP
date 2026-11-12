// =================================================================================================
// TEST FILE: marketOrderFeedback.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests marketOrderFeedback.ts. It checks two things:
//   1. An order result stays visible after a normal token refresh (same login session).
//   2. An order result is hidden after logout, after a new login, and after switching account.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/marketOrderFeedback.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';
// "test" registers one test case: a name and a function to run.
import test from 'node:test';
// Session helpers: reset the session, log in, start a session change, read who is logged in, and
// refresh the tokens.
import {
  __resetActiveBrokerSessionForTests, activateBrokerSession, beginActiveBrokerSessionTransition,
  captureActiveBrokerSessionProvenance, getActiveBrokerSessionIdentity,
  isActiveBrokerSessionProvenanceCurrent, updateActiveBrokerSessionCredentials,
} from '../../state/activeBrokerSession';
// The function that is being tested.
import { isMarketOrderFeedbackCurrent } from './marketOrderFeedback';

// Helper: log in a fake broker session for the given account number and return it. All server
// addresses and tokens are fake test values.
function activate(accountLogin = '10001') {
  // Start a session change, then switch on the new session. The first object holds the fake server
  // addresses, the second object holds the fake login tokens.
  return activateBrokerSession(beginActiveBrokerSessionTransition(), {
    brokerId: 'broker-a', accountLogin, apiBase: 'https://services.broker-a.com/api/v2',
    feedWsBase: 'wss://services.broker-a.com/ws/feed', tradeWsBase: 'wss://services.broker-a.com/ws/v2',
    feedStatusUrl: 'https://services.broker-a.com/ws/feed/status', servicesDomain: 'services.broker-a.com', configVersion: 'test',
  }, { accessToken: 'test-access', refreshToken: 'test-refresh', expiresAt: '2099-01-01T00:00:00.000Z' });
}

// TEST 1: after a normal token refresh (same login session) the order result must still be shown.
test('a validated market result stays visible after a same-session credential refresh', t => {
  // Start from a clean session, and clean up again when the test ends.
  __resetActiveBrokerSessionForTests(); t.after(__resetActiveBrokerSessionForTests);
  // Log in.
  const capture = activate();
  // Remember exactly who was logged in when the order was sent.
  const original = captureActiveBrokerSessionProvenance()!;
  // Right after login the result is "current".
  assert.equal(isMarketOrderFeedbackCurrent(original.cacheNamespace), true);
  // Simulate a token refresh: same account and same session, but new tokens.
  updateActiveBrokerSessionCredentials(getActiveBrokerSessionIdentity(capture.session), {
    ...capture.credentials, accessToken: 'test-rotated', refreshToken: 'test-rotated-refresh',
  });
  // The strict network check now says "changed", because the tokens are different...
  assert.equal(isActiveBrokerSessionProvenanceCurrent(original), false, 'the transport fence remains credential-strict');
  // ...but the screen check still says "current", because the session label did not change.
  assert.equal(isMarketOrderFeedbackCurrent(original.cacheNamespace), true, 'UI feedback must not disappear after a valid refresh');
});

// TEST 2: old results must never be shown after logout, after a new login, or after switching
// account.
test('logout, account switches and a new login to the same account cannot reuse old feedback', t => {
  // Start from a clean session, and clean up again when the test ends.
  __resetActiveBrokerSessionForTests(); t.after(__resetActiveBrokerSessionForTests);
  // Log in to account 10001 and remember that session.
  const first = activate();
  // Start leaving the session. This is what a logout or an account switch does.
  beginActiveBrokerSessionTransition();
  // The old label is not current any more.
  assert.equal(isMarketOrderFeedbackCurrent(first.session.cacheNamespace), false);
  // Log in again to the SAME account. This is a new login session.
  activate();
  // The old label is still not current, because a new login gets a new label.
  assert.equal(isMarketOrderFeedbackCurrent(first.session.cacheNamespace), false);
  // Switch to another account, 20002.
  const next = activate('20002');
  // The old label: not current.
  assert.equal(isMarketOrderFeedbackCurrent(first.session.cacheNamespace), false);
  // The new label: current.
  assert.equal(isMarketOrderFeedbackCurrent(next.session.cacheNamespace), true);
  // An empty label is never current.
  assert.equal(isMarketOrderFeedbackCurrent(''), false);
});

// ============================================================================
// FILE: src/state/activeBrokerSession.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `src/state/activeBrokerSession.ts`.
//   Verifies the active broker session state machine, epoch transitions,
//   endpoint revalidation, cache namespace uniqueness, credential rotation,
//   and strong owner-stamp / provenance invalidation:
//     1. Starting a transition (`beginActiveBrokerSessionTransition`) increments
//        `sessionEpoch`, clears the active session capture, and invalidates
//        prior session identities before the next session is committed.
//     2. Activating a session (`activateBrokerSession`) freezes the capture,
//        session, and credentials, normalizes `servicesDomain`, and builds a
//        unique `cacheNamespace`.
//     3. Cold-start activations with the same `sessionEpoch` still produce
//        distinct `cacheNamespace` strings via the random/time nonce.
//     4. Stale or already-committed transitions throw on activation.
//     5. `updateActiveBrokerSessionCredentials` updates tokens only for the
//        matching active identity, increments `credentialGeneration`, rotates
//        `credentialIdentity`, and drops any unknown legacy properties.
//     6. Subscribers receive `'transition'` before `'activated'`.
//     7. Insecure (`ws://`) or host-mismatched endpoints and missing
//        `configVersion` values fail closed on activation.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import active broker session lifecycle, identity, provenance, and owner-stamp APIs under test.
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  captureActiveBrokerSessionProvenance,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionOwnerStampCurrent,
  isActiveBrokerSessionProvenanceCurrent,
  subscribeActiveBrokerSession,
  updateActiveBrokerSessionCredentials,
} from './activeBrokerSession';

// Helper factory that builds a valid `ActivateBrokerSessionInput` fixture for `brokerId`.
const sessionInput = (brokerId = 'broker-a') => ({
  // Broker identifier under test.
  brokerId,

  // Positive numeric string account login ID.
  accountLogin: '10001',

  // Broker REST API v2 base URL on the approved services domain.
  apiBase: `https://services.${brokerId}.com/api/v2`,
  // Secure WebSocket quote feed endpoint on the approved services domain.
  feedWsBase: `wss://services.${brokerId}.com/ws/feed`,
  // Secure WebSocket trade/account stream endpoint on the approved services domain.
  tradeWsBase: `wss://services.${brokerId}.com/ws/v2`,
  // HTTPS feed status probe URL on the approved services domain.
  feedStatusUrl: `https://services.${brokerId}.com/ws/feed/status`,
  // Approved services domain host for endpoint pinning.
  servicesDomain: `services.${brokerId}.com`,

  // Directory configuration version tag.
  configVersion: 'cfg-1',
});

// Helper factory that builds a valid `ActiveBrokerCredentials` fixture.
const credentials = (accessToken = 'access-a') => ({
  // Bearer JWT access token.
  accessToken,

  // Long-lived refresh token.
  refreshToken: 'refresh-a',

  // ISO-8601 expiration timestamp far in the future.
  expiresAt: '2099-01-01T00:00:00.000Z',
});

// Reset the module-level session state before each test case so epochs start cleanly at 0.
test.beforeEach(() => __resetActiveBrokerSessionForTests());

// Test 1: Starting a new transition immediately invalidates the previous session before the new one commits.
test('transition invalidates the old session before a new commit', () => {
  // Begin transition #1 and activate a session.
  const first = beginActiveBrokerSessionTransition();
  const capture = activateBrokerSession(first, sessionInput(), credentials());

  // Extract the `{ brokerId, accountLogin, sessionEpoch }` identity of session #1.
  const identity = getActiveBrokerSessionIdentity(capture.session);

  // Begin transition #2 (simulating logout or account switch).
  const second = beginActiveBrokerSessionTransition();

  // Epoch counter must advance by 1.
  assert.equal(second.sessionEpoch, first.sessionEpoch + 1);

  // Active session capture must be cleared immediately during the transition.
  assert.equal(captureActiveBrokerSession(), null);

  // The previous session's identity must no longer be considered current.
  assert.equal(isActiveBrokerSessionCurrent(identity), false);
});

// Test 2: Activation produces deeply frozen objects, a normalized domain, and a valid provenance stamp.
test('activation commits one immutable identity, endpoint set, and cache namespace', () => {
  // Start a transition and activate `'BROKER-A'`.
  const transition = beginActiveBrokerSessionTransition();
  const capture = activateBrokerSession(transition, sessionInput('BROKER-A'), credentials());

  // Capture, session, and credentials must all be frozen with `Object.freeze`.
  assert.equal(Object.isFrozen(capture), true);
  assert.equal(Object.isFrozen(capture.session), true);
  assert.equal(Object.isFrozen(capture.credentials), true);

  // Broker ID preserves its trimmed input string.
  assert.equal(capture.session.brokerId, 'BROKER-A');

  // Cache namespace embeds `<brokerId>:<accountLogin>:<nonce>:<epoch>`.
  assert.match(capture.session.cacheNamespace, /^broker-a:10001:[a-z0-9-]+:1$/i);

  // First transition in a fresh process has `sessionEpoch === 1`.
  assert.equal(capture.session.sessionEpoch, 1);

  // Services domain is normalized to lowercase.
  assert.equal(capture.session.servicesDomain, 'services.broker-a.com');

  // Provenance snapshot matches the active session's cache namespace and is marked current.
  const provenance = captureActiveBrokerSessionProvenance();
  assert.equal(provenance?.cacheNamespace, capture.session.cacheNamespace);
  assert.equal(provenance ? isActiveBrokerSessionProvenanceCurrent(provenance) : false, true);

  // Starting a new transition invalidates the captured provenance.
  beginActiveBrokerSessionTransition();
  assert.equal(provenance ? isActiveBrokerSessionProvenanceCurrent(provenance) : true, false);
});

// Test 3: Even when `sessionEpoch` resets to 1 after a cold restart, the nonce keeps `cacheNamespace` unique.
test('cache namespaces remain unique when a cold-start epoch counter repeats', () => {
  // Activate session #1 and record its `cacheNamespace`.
  const first = activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    sessionInput(),
    credentials(),
  );

  const firstNamespace = first.session.cacheNamespace;

  // A cold process starts its epoch counter from zero. The cache nonce must
  // still prevent a new authenticated activation from reopening old disk keys.
  __resetActiveBrokerSessionForTests();
  const afterRestart = activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    sessionInput(),
    credentials(),
  );

  // Both sessions have `sessionEpoch === 1`, but their `cacheNamespace` strings are distinct.
  assert.equal(first.session.sessionEpoch, afterRestart.session.sessionEpoch);
  assert.notEqual(firstNamespace, afterRestart.session.cacheNamespace);
});

// Test 4: An superseded transition or an already-used transition token cannot be activated.
test('stale or already-committed transitions cannot activate', () => {
  // Create transition #1, then immediately supersede it with transition #2.
  const stale = beginActiveBrokerSessionTransition();
  const current = beginActiveBrokerSessionTransition();

  // Attempting to activate with the superseded `stale` token throws.
  assert.throws(
    () => activateBrokerSession(stale, sessionInput(), credentials()),
    /stale or already committed/,
  );

  // First activation with `current` succeeds.
  activateBrokerSession(current, sessionInput(), credentials());

  // Attempting to activate a second time with the same `current` token throws.
  assert.throws(
    () => activateBrokerSession(current, sessionInput(), credentials()),
    /stale or already committed/,
  );
});

// Test 5: `updateActiveBrokerSessionCredentials` succeeds only while `identity` matches the active session.
test('credential refresh can update only the matching active identity', () => {
  // Activate a session and capture its identity.
  const capture = activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    sessionInput(),
    credentials(),
  );

  const identity = getActiveBrokerSessionIdentity(capture.session);

  // Updating credentials with the matching identity returns `true` and replaces `accessToken`.
  assert.equal(updateActiveBrokerSessionCredentials(identity, credentials('access-new')), true);
  assert.equal(captureActiveBrokerSession()?.credentials.accessToken, 'access-new');

  // After a transition begins, late credential updates for the old identity return `false`.
  beginActiveBrokerSessionTransition();
  assert.equal(updateActiveBrokerSessionCredentials(identity, credentials('stale-write')), false);
  assert.equal(captureActiveBrokerSession(), null);
});

// Test 6: Credential rotation increments `credentialGeneration`, invalidates the old owner stamp, and strips legacy fields.
test('credential refresh rotates tokens in one generation and never adds feed auth', () => {
  // Activate a session and capture its initial owner stamp.
  const capture = activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    sessionInput(),
    credentials(),
  );

  const identity = getActiveBrokerSessionIdentity(capture.session);
  const previousOwner = captureActiveBrokerSessionOwnerStamp();
  assert.ok(previousOwner);

  // Rotate credentials while passing an obsolete extra `feedToken` property.
  assert.equal(updateActiveBrokerSessionCredentials(
    identity,
    {
      ...credentials('access-new'),

      // A legacy (pre-v3) caller passing a feed token is ignored.
      feedToken: 'legacy-feed-token',
    } as ReturnType<typeof credentials>,
  ), true);

  // Inspect the updated session capture and owner stamp.
  const current = captureActiveBrokerSession();
  const currentOwner = captureActiveBrokerSessionOwnerStamp();
  assert.ok(current);
  assert.ok(currentOwner);

  // Access token is updated to `'access-new'`.
  assert.equal(current.credentials.accessToken, 'access-new');

  // Legacy feed properties are stripped from both credentials and session.
  assert.equal('feedToken' in current.credentials, false);
  assert.equal('feedAuthContext' in current.session, false);

  // Previous owner stamp is no longer current, and `credentialGeneration` incremented by 1.
  assert.equal(isActiveBrokerSessionOwnerStampCurrent(previousOwner), false);
  assert.equal(
    currentOwner.credentialGeneration,
    previousOwner.credentialGeneration + 1,
  );
});

// Test 7: Owner stamps and provenance include `apiBase` / `cacheNamespace` and invalidate when credentials rotate.
test('strong owner stamps include endpoint and invalidate on credential rotation', () => {
  // Activate a session and capture initial owner stamp + provenance.
  const capture = activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    sessionInput(),
    credentials(),
  );

  const identity = getActiveBrokerSessionIdentity(capture.session);
  const firstOwner = captureActiveBrokerSessionOwnerStamp();
  const firstProvenance = captureActiveBrokerSessionProvenance();
  assert.ok(firstOwner);
  assert.ok(firstProvenance);

  // Verify endpoint, namespace, and generation fields match between session, owner stamp, and provenance.
  assert.equal(firstOwner.apiBase, capture.session.apiBase);
  assert.equal(firstOwner.cacheNamespace, capture.session.cacheNamespace);
  assert.equal(firstProvenance.apiBase, capture.session.apiBase);
  assert.equal(firstProvenance.credentialGeneration, firstOwner.credentialGeneration);
  assert.equal(isActiveBrokerSessionOwnerStampCurrent(firstOwner), true);
  assert.equal(isActiveBrokerSessionProvenanceCurrent(firstProvenance), true);

  // Rotate credentials in place.
  assert.equal(updateActiveBrokerSessionCredentials(identity, credentials('access-new')), true);
  const rotatedOwner = captureActiveBrokerSessionOwnerStamp();
  const rotatedProvenance = captureActiveBrokerSessionProvenance();
  assert.ok(rotatedOwner);
  assert.ok(rotatedProvenance);

  // Old owner stamp and provenance are invalidated; new ones are current with an incremented generation and new nonce.
  assert.equal(isActiveBrokerSessionOwnerStampCurrent(firstOwner), false);
  assert.equal(isActiveBrokerSessionOwnerStampCurrent(rotatedOwner), true);
  assert.equal(isActiveBrokerSessionProvenanceCurrent(firstProvenance), false);
  assert.equal(isActiveBrokerSessionProvenanceCurrent(rotatedProvenance), true);
  assert.equal(rotatedOwner.credentialGeneration, firstOwner.credentialGeneration + 1);
  assert.notEqual(rotatedOwner.credentialIdentity, firstOwner.credentialIdentity);
});

// Test 8: Listeners registered via `subscribeActiveBrokerSession` receive `'transition'` followed by `'activated'`.
test('subscribers observe invalidation before activation', () => {
  const events: string[] = [];

  // Subscribe to session lifecycle events.
  const unsubscribe = subscribeActiveBrokerSession((event) => events.push(event.type));

  // Run a transition followed by activation, then unsubscribe.
  const transition = beginActiveBrokerSessionTransition();
  activateBrokerSession(transition, sessionInput(), credentials());
  unsubscribe();

  // Verify the exact event ordering.
  assert.deepEqual(events, ['transition', 'activated']);
});

// Test 9: Non-TLS (`ws://`) non-loopback WebSocket feed URLs are rejected during activation.
test('invalid transport endpoints fail closed', () => {
  const insecure = beginActiveBrokerSessionTransition();
  assert.throws(
    () => activateBrokerSession(
      insecure,
      { ...sessionInput(), feedWsBase: 'ws://services.broker-a.com/ws/feed' },
      credentials(),
    ),
    /invalid WSS feed endpoint/,
  );

});

// Test 10: Missing `configVersion` or an endpoint host outside `servicesDomain` is rejected.
test('activation rejects missing versions and endpoint hosts outside approved services domain', () => {
  // Empty `configVersion` must fail closed.
  const missingVersion = beginActiveBrokerSessionTransition();
  assert.throws(
    () => activateBrokerSession(
      missingVersion,
      { ...sessionInput(), configVersion: '' },
      credentials(),
    ),
    /versioned endpoint provenance/,
  );

  // Off-domain `feedWsBase` host (`feed.attacker.example`) must fail closed.
  const mismatchedHost = beginActiveBrokerSessionTransition();
  assert.throws(
    () => activateBrokerSession(
      mismatchedHost,
      { ...sessionInput(), feedWsBase: 'wss://feed.attacker.example/ws/feed' },
      credentials(),
    ),
    /endpoint host does not match services_domain/,
  );
});

// Test 11: Legacy feed auth contexts or tokens passed by callers are stripped from the committed session.
test('every session uses the no-token feed, even when a legacy feed auth context is passed', () => {
  for (const legacyFeedAuthContext of [
    undefined,
    { mode: 'disabled_unconfigured' as const, reason: 'missing_contract' as const },
    {
      mode: 'query' as const,
      credential: 'feed_token' as const,
      tokenQueryParam: 'token&broker_id',
    },
  ]) {
    // Activate with legacy extra properties attached to input and credentials.
    const capture = activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      { ...sessionInput(), feedAuthContext: legacyFeedAuthContext } as ReturnType<typeof sessionInput>,
      { ...credentials(), feedToken: 'legacy-feed-token' } as ReturnType<typeof credentials>,
    );

    // Neither `feedAuthContext` nor `feedToken` exists on the committed session/credentials.
    assert.equal('feedAuthContext' in capture.session, false);
    assert.equal('feedToken' in capture.credentials, false);
  }
});

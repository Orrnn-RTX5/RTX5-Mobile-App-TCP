// =================================================================================================
// TEST FILE: symbolResolver.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests symbolResolver.ts (finding the broker's exact spelling of a symbol). The network is
// replaced by a fake "fetch" function that returns a prepared instrument list.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/symbolResolver.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// Session helpers: reset the session, log in, and start a session change.
import { __resetActiveBrokerSessionForTests, activateBrokerSession, beginActiveBrokerSessionTransition } from '../../state/activeBrokerSession';

// The error used when the login session changed.
import { StaleBrokerSessionError } from '../brokerApi';

// Clears the shared instrument download between tests.
import { __resetInstrumentCatalogRequestsForTests } from '../instruments';

// The functions that are being tested.
import { resetBrokerSymbolResolverCache, resolveBrokerSymbol, resolveBrokerSymbolFromCache } from './symbolResolver';

// Helper: log in to a fake broker (default "broker-a") and return the session. All addresses and
// tokens are fake test values.
const activate = (brokerId = 'broker-a') => activateBrokerSession(
  // Begin a fresh broker session transition.
  beginActiveBrokerSessionTransition(),
  {
    // Fake broker ID, account login, and REST API base URL.
    brokerId, accountLogin: '10001', apiBase: `https://services.${brokerId}.com/api/v2`,
    // Fake market-data and trading WebSocket URLs.
    feedWsBase: `wss://services.${brokerId}.com/ws/feed`, tradeWsBase: `wss://services.${brokerId}.com/ws/v2`,
    // Fake feed status URL, domain, and config version.
    feedStatusUrl: `https://services.${brokerId}.com/ws/feed/status`, servicesDomain: `services.${brokerId}.com`, configVersion: 'cfg-1',
  },

  // Fake access token, empty refresh token, and expiry timestamp.
  { accessToken: `access-${brokerId}`, refreshToken: '', expiresAt: '2099-01-01T00:00:00.000Z' },
);

// Helper: build a fake server answer with a JSON body and a status (default 200).
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// Keeps the real "fetch" function, so it can be put back after each test.
let originalFetch: typeof fetch;

// Before each test: keep the real fetch, and clear the session, the shared download and the saved
// lists.
test.beforeEach(() => {
  // Save the original global `fetch` implementation.
  originalFetch = globalThis.fetch;

  // Reset the active broker session state.
  __resetActiveBrokerSessionForTests();

  // Reset any in-flight instrument catalog requests.
  __resetInstrumentCatalogRequestsForTests();

  // Clear the per-session symbol resolver cache.
  resetBrokerSymbolResolverCache();
});

// After each test: put the real fetch back.
test.afterEach(() => { globalThis.fetch = originalFetch; });

// TEST 1: three lookups at the same time share ONE download, and suffixes are kept.
test('concurrent cold order symbol lookups share one catalog and preserve suffix identity', async () => {
  // Log in and keep the session label.
  const namespace = activate().session.cacheNamespace;

  // Counts downloads.
  let calls = 0;

  // The fake server: count the call and return a list with "EURUSD.pro" and "EURUSDm".
  globalThis.fetch = (async () => { calls += 1; return json([{ symbol: 'EURUSD.pro' }, { symbol: 'EURUSDm' }]); }) as typeof fetch;

  // "eurusd.pro" -> "EURUSD.pro" and "eurusdm" -> "EURUSDm" (the same instruments). "EURUSD" stays
  // "EURUSD": it is NOT changed into one of the names with a suffix.
  assert.deepEqual(await Promise.all([
    resolveBrokerSymbol('eurusd.pro', namespace), resolveBrokerSymbol('eurusdm', namespace), resolveBrokerSymbol('EURUSD', namespace),
  ]), ['EURUSD.pro', 'EURUSDm', 'EURUSD']);

  // Only one download happened.
  assert.equal(calls, 1);

  // The quick lookup now finds "EURUSD.pro" in the saved list...
  assert.equal(resolveBrokerSymbolFromCache('eurusd.pro', namespace), 'EURUSD.pro');

  // ...and finds nothing for "EURUSD", because that instrument is not in the list.
  assert.equal(resolveBrokerSymbolFromCache('EURUSD', namespace), null);
});

// TEST 2: a failed download is not saved, so the next order can try again.
test('catalog failure releases the shared request so a later order can retry discovery', async () => {
  // Log in.
  const namespace = activate().session.cacheNamespace;

  // Counts downloads.
  let calls = 0;

  // The first download fails with 503, the second one works.
  globalThis.fetch = (async () => ++calls === 1 ? json({}, 503) : json([{ symbol: 'EURUSD.pro' }])) as typeof fetch;

  // First lookup: the download failed, so the caller's own spelling comes back.
  assert.equal(await resolveBrokerSymbol('eurusd.pro', namespace), 'eurusd.pro');

  // Second lookup: a new download is made, and the broker spelling is found.
  assert.equal(await resolveBrokerSymbol('eurusd.pro', namespace), 'EURUSD.pro');

  // Two downloads in total.
  assert.equal(calls, 2);
});

// TEST 3: when the user switches broker while a download is running, the old download fails, and
// its list is never saved for the new broker.
test('broker handoff rejects a pending old discovery and cannot warm the new broker cache', async () => {
  // Log in to broker A.
  const namespace = activate().session.cacheNamespace;

  // "release" lets the fake download finish. "markStarted" signals that the download has started.
  let release!: () => void;
  let markStarted!: () => void;

  // The gate that holds the fake download.
  const gate = new Promise<void>(resolve => { release = resolve; });

  // A promise that finishes when the download has started.
  const started = new Promise<void>(resolve => { markStarted = resolve; });

  // The fake server: say "started", wait at the gate, then return a list.
  globalThis.fetch = (async () => { markStarted(); await gate; return json([{ symbol: 'EURUSD.pro' }]); }) as typeof fetch;

  // Start a lookup. It must end with the "session changed" error.
  const rejected = assert.rejects(resolveBrokerSymbol('eurusd.pro', namespace), StaleBrokerSessionError);

  // Wait until the download is running.
  await started;

  // Switch to broker B.
  const currentNamespace = activate('broker-b').session.cacheNamespace;

  // Let the old download finish.
  release();

  // The old lookup failed as expected.
  await rejected;

  // Broker B has no saved list (the old answer was not saved for it).
  assert.equal(resolveBrokerSymbolFromCache('eurusd.pro', currentNamespace), null);

  // Asking for broker A's list now throws an error, because A is not active any more.
  assert.throws(() => resolveBrokerSymbolFromCache('eurusd.pro', namespace), StaleBrokerSessionError);
});

// TEST 4: when the phone's clock goes back in time, the saved list counts as too old, instead of
// being kept longer.
test('a backward device clock expires order symbol discovery instead of extending its TTL', async t => {
  // Log in.
  const namespace = activate().session.cacheNamespace;

  // Replace the clock with a fake one that the test controls, and put the real clock back at the
  // end.
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  t.after(() => { Date.now = originalNow; });

  // Counts downloads; the fake server always returns one list.
  let calls = 0;
  globalThis.fetch = (async () => { calls += 1; return json([{ symbol: 'EURUSD.pro' }]); }) as typeof fetch;

  // First lookup: one download, and the list is saved.
  await resolveBrokerSymbol('eurusd.pro', namespace);

  // Move the clock back by 1 ms.
  now -= 1;

  // The saved list is not used any more...
  assert.equal(resolveBrokerSymbolFromCache('eurusd.pro', namespace), null);

  // ...so the next lookup downloads again...
  await resolveBrokerSymbol('eurusd.pro', namespace);

  // ...which makes two downloads.
  assert.equal(calls, 2);
});

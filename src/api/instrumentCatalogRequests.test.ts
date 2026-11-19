// ============================================================================
// FILE: src/api/instrumentCatalogRequests.test.ts
// PURPOSE: Unit tests for `src/api/instruments.ts` and `src/api/orders/symbolResolver.ts`
//          verifying that concurrent instrument catalog and metadata callers share a
//          single in-flight `/instruments` request per session and credential
//          generation, release failed requests for retry, and reject stale
//          cross-account or rotated-token responses.
// NOTE: This is a test file and does not directly interact with the UI.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner.
import test from 'node:test';

// Import active broker session lifecycle helpers for simulating session switches and token rotations.
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  getActiveBrokerSessionIdentity,
  updateActiveBrokerSessionCredentials,
} from '../state/activeBrokerSession';

// Import commitApiJson to verify late cache-commit ownership checks.
import { commitApiJson } from './apiClient';

// Import StaleBrokerSessionError to assert rejection when a session changes mid-flight.
import { StaleBrokerSessionError } from './brokerApi';

// Import symbol resolver helpers to verify symbol resolution shares the in-flight catalog request.
import { resolveBrokerSymbol, resetBrokerSymbolResolverCache } from './orders/symbolResolver';

// Import instrument catalog and metadata functions under test.
import {
  __resetInstrumentCatalogRequestsForTests,
  fetchInstrumentCatalogResponse,
  fetchInstrumentMeta,
  getCachedInstrumentMeta,
} from './instruments';

// Helper to activate a mock broker session for a given brokerId in tests.
const activate = (brokerId = 'broker-a') => activateBrokerSession(
  // Start a new broker session transition token.
  beginActiveBrokerSessionTransition(),

  // Provide synthetic broker endpoints and configuration metadata.
  {
    brokerId,
    accountLogin: '10001',
    apiBase: `https://services.${brokerId}.com/api/v2`,
    feedWsBase: `wss://services.${brokerId}.com/ws/feed`,
    tradeWsBase: `wss://services.${brokerId}.com/ws/v2`,
    feedStatusUrl: `https://services.${brokerId}.com/ws/feed/status`,
    servicesDomain: `services.${brokerId}.com`,
    configVersion: 'cfg-1',
  },

  // Provide synthetic bearer access token credentials for the session.
  { accessToken: `access-${brokerId}`, refreshToken: '', expiresAt: '2099-01-01T00:00:00.000Z' },
);

// Helper to construct a JSON HTTP Response with the given status code.
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});

// Helper to create an externally resolvable deferred promise for controlling async request timing.
function deferred<T>() {
  // Store the resolver callback captured from the Promise constructor.
  let resolve!: (value: T) => void;

  // Create the promise and capture its resolve function.
  const promise = new Promise<T>(done => { resolve = done; });

  // Return both the pending promise and its manual resolver.
  return { promise, resolve };
}

// Hold a reference to the original global fetch implementation so tests can restore it.
let originalFetch: typeof globalThis.fetch;

// Reset active session, catalog request coalescing state, and symbol resolver cache before each test.
test.beforeEach(() => {
  originalFetch = globalThis.fetch;
  __resetActiveBrokerSessionForTests();
  __resetInstrumentCatalogRequestsForTests();
  resetBrokerSymbolResolverCache();
});

// Restore global fetch after each test completes.
test.afterEach(() => { globalThis.fetch = originalFetch; });

// Verify that concurrent catalog, metadata, and symbol-resolution callers share one HTTP GET /instruments request.
test('bootstrap, dashboard catalog and metadata callers share one HTTP request', async () => {
  // Activate broker-a and get its session cache namespace.
  const capture = activate();
  const namespace = capture.session.cacheNamespace;

  // Create a deferred HTTP response so all callers overlap while the request is in flight.
  const response = deferred<Response>();

  // Track every URL requested via fetch.
  const requests: string[] = [];
  globalThis.fetch = (async url => {
    requests.push(String(url));
    return response.promise;
  }) as typeof fetch;

  // Fire five concurrent operations that all depend on the `/instruments` catalog.
  const bootstrap = fetchInstrumentCatalogResponse(namespace);
  const dashboard = fetchInstrumentCatalogResponse(namespace);
  const firstMeta = fetchInstrumentMeta('EURUSD.pro', namespace);
  const secondMeta = fetchInstrumentMeta('XAUUSD', namespace);
  const orderSymbol = resolveBrokerSymbol('eurusd.pro', namespace);

  // Resolve the single shared HTTP response with two instruments.
  response.resolve(json([{ symbol: 'EURUSD.pro', digits: 5 }, { symbol: 'XAUUSD', digits: 2 }]));

  // Wait for all five concurrent callers to settle.
  const [bootstrapResult, dashboardResult, euro, gold, resolvedOrderSymbol] = await Promise.all([
    bootstrap, dashboard, firstMeta, secondMeta, orderSymbol,
  ]);

  // Verify only one HTTP request was issued to `/instruments`.
  assert.equal(requests.length, 1);
  assert.ok(requests[0].endsWith('/instruments'));

  // Verify both raw catalog callers received the exact same response wrapper.
  assert.equal(bootstrapResult, dashboardResult);

  // Verify metadata lookups resolved accurate symbol and digits fields.
  assert.equal(euro.symbol, 'EURUSD.pro');
  assert.equal(euro.digits, 5);
  assert.equal(gold.digits, 2);

  // Verify the order symbol resolver matched the exact broker casing.
  assert.equal(resolvedOrderSymbol, 'EURUSD.pro');

  // The second metadata waiter must reuse the first waiter's normalized
  // catalog instead of replacing all the cached objects with another pass.
  assert.equal(euro, getCachedInstrumentMeta('EURUSD.pro', namespace));
  assert.equal(gold, getCachedInstrumentMeta('XAUUSD', namespace));
});

// Verify that once an in-flight catalog request finishes, a subsequent call issues a fresh HTTP request.
test('completed catalog reads do not suppress a later authoritative refresh', async () => {
  // Activate a session and capture its cache namespace.
  const namespace = activate().session.cacheNamespace;

  // Count how many times fetch is invoked.
  let requests = 0;
  globalThis.fetch = (async () => json([{ symbol: `SYMBOL-${++requests}` }])) as typeof fetch;

  // Perform two sequential catalog fetches.
  const first = await fetchInstrumentCatalogResponse(namespace);
  const second = await fetchInstrumentCatalogResponse(namespace);

  // Confirm two separate HTTP requests were made and returned distinct payloads.
  assert.equal(requests, 2);
  assert.notDeepEqual(first.data, second.data);
});

// Verify that a failing catalog request rejects all concurrent waiters and clears the in-flight entry so retry succeeds.
test('catalog failure is shared but released so a manual retry can recover', async () => {
  // Activate a session and capture its cache namespace.
  const namespace = activate().session.cacheNamespace;

  // Fail the first HTTP call with 503 and succeed on the second HTTP call.
  let requests = 0;
  globalThis.fetch = (async () => ++requests === 1 ? json({}, 503) : json([{ symbol: 'EURUSD' }])) as typeof fetch;

  // Fire two concurrent catalog reads and verify both reject from the shared 503 response.
  await Promise.all([
    assert.rejects(fetchInstrumentCatalogResponse(namespace), /instrument catalog/),
    assert.rejects(fetchInstrumentCatalogResponse(namespace), /instrument catalog/),
  ]);

  // Retry after failure and confirm a new request succeeds.
  const recovered = await fetchInstrumentCatalogResponse(namespace);
  assert.deepEqual(recovered.data, [{ symbol: 'EURUSD' }]);
  assert.equal(requests, 2);
});

// Verify that switching brokers mid-flight rejects the old session's catalog waiter and keeps caches isolated.
test('switching broker rejects old catalog consumers and does not contaminate the new catalog', async () => {
  // Activate broker-a first.
  const old = activate();
  const started = deferred<void>();
  const response = deferred<Response>();
  const urls: string[] = [];

  // Hold the broker-a request open while allowing broker-b requests to complete immediately.
  globalThis.fetch = (async url => {
    urls.push(String(url));
    if (String(url).includes('broker-a')) { started.resolve(); return response.promise; }
    return json([{ symbol: 'NEW', digits: 2 }]);
  }) as typeof fetch;

  // Start a metadata fetch for broker-a that will become stale when broker-b activates.
  const stale = assert.rejects(fetchInstrumentMeta('OLD', old.session.cacheNamespace), StaleBrokerSessionError);
  await started.promise;

  // Switch the active session to broker-b while broker-a's request is still in flight.
  const current = activate('broker-b');

  // Fetch metadata for broker-b and release broker-a's delayed response.
  const fresh = await fetchInstrumentMeta('NEW', current.session.cacheNamespace);
  response.resolve(json([{ symbol: 'OLD', digits: 5 }]));
  await stale;

  // Confirm broker-b resolved its symbol and neither namespace cached the stale 'OLD' symbol.
  assert.equal(fresh.symbol, 'NEW');
  assert.equal(urls.length, 2);
  assert.equal(getCachedInstrumentMeta('OLD', old.session.cacheNamespace), undefined);
  assert.equal(getCachedInstrumentMeta('OLD', current.session.cacheNamespace), undefined);

  // Confirm calling fetchInstrumentCatalogResponse with the old namespace immediately throws StaleBrokerSessionError.
  await assert.rejects(fetchInstrumentCatalogResponse(old.session.cacheNamespace), StaleBrokerSessionError);
  assert.equal(urls.length, 2, 'an old namespace cannot start a request with current credentials');
});

// Verify that rotating access token credentials invalidates in-flight requests issued under the previous token.
test('rotated credentials never join the catalog request issued with the old token', async () => {
  // Activate broker-a and capture its namespace.
  const capture = activate();
  const namespace = capture.session.cacheNamespace;
  const started = deferred<void>();
  const response = deferred<Response>();
  const authorizations: Array<string | null> = [];

  // Hold the request made with the initial token and immediately resolve the request made with the rotated token.
  globalThis.fetch = (async (_url, options) => {
    const authorization = new Headers(options?.headers).get('Authorization');
    authorizations.push(authorization);
    if (authorization === 'Bearer access-broker-a') { started.resolve(); return response.promise; }

    return json([{ symbol: 'CURRENT' }]);
  }) as typeof fetch;

  // Start a catalog request under the initial access token.
  const stale = assert.rejects(fetchInstrumentCatalogResponse(namespace), StaleBrokerSessionError);
  await started.promise;

  // Rotate the active session's access token while the first request is still in flight.
  updateActiveBrokerSessionCredentials(getActiveBrokerSessionIdentity(capture.session), {
    ...capture.credentials, accessToken: 'rotated-access',
  });

  // Issue a new catalog request for the same session namespace and verify it uses the rotated token.
  const fresh = await fetchInstrumentCatalogResponse(namespace);
  response.resolve(json([{ symbol: 'OLD' }]));
  await stale;
  assert.deepEqual(fresh.data, [{ symbol: 'CURRENT' }]);
  assert.deepEqual(authorizations, ['Bearer access-broker-a', 'Bearer rotated-access']);
});

// Verify that commitApiJson blocks committing a previously resolved catalog response after the session switches.
test('a parsed shared catalog still requires current ownership at its eventual cache commit', async () => {
  // Activate broker-a and fetch a valid catalog response.
  const namespace = activate().session.cacheNamespace;
  globalThis.fetch = (async () => json([{ symbol: 'EURUSD' }])) as typeof fetch;
  const response = await fetchInstrumentCatalogResponse(namespace);

  // Switch to broker-b before committing the parsed catalog response.
  activate('broker-b');
  let wrote = false;

  // Verify commitApiJson throws StaleBrokerSessionError and never runs the commit callback.
  assert.throws(() => commitApiJson(response, namespace, () => { wrote = true; }), StaleBrokerSessionError);
  assert.equal(wrote, false);
});

// Verify that fetchInstrumentMeta refuses to return a cached entry for a session namespace that is no longer active.
test('a cached metadata entry cannot be returned for an account that has been replaced', async () => {
  // Activate broker-a and populate the metadata cache for EURUSD.
  const namespace = activate().session.cacheNamespace;
  let requests = 0;
  globalThis.fetch = (async () => {
    requests += 1;
    return json([{ symbol: 'EURUSD', digits: 5 }]);
  }) as typeof fetch;

  await fetchInstrumentMeta('EURUSD', namespace);

  // Switch to broker-b and verify querying with broker-a's namespace rejects with StaleBrokerSessionError.
  activate('broker-b');
  await assert.rejects(fetchInstrumentMeta('EURUSD', namespace), StaleBrokerSessionError);
  assert.equal(requests, 1);
});

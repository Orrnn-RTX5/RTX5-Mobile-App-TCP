// ============================================================================
// FILE: src/api/journal.test.ts
// PURPOSE: Unit tests for `src/api/journal.ts` verifying query-string building
//          (`mode`, `type`, and space-wildcard `filter`), authenticated v2
//          routing (`/api/v2/journal`), 401 token refresh retry, error
//          propagation, and stale-session abort handling.
// NOTE: This is a test file and does not directly interact with the UI.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner.
import test from 'node:test';

// Import the journal query builder and log fetcher under test.
import { buildJournalQuery, getJournalLogs } from './journal';

// Import brokerApi singleton so tests can mock token refresh behavior on 401 responses.
import { brokerApi } from './brokerApi';

// Import active broker session lifecycle helpers for simulating multi-broker session switches.
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  getActiveBrokerSessionIdentity,
  updateActiveBrokerSessionCredentials,
} from '../state/activeBrokerSession';

// Helper to activate a mock broker session for a given brokerId in tests.
const activate = (brokerId = 'broker-a') => activateBrokerSession(
  // Begin an atomic broker session transition.
  beginActiveBrokerSessionTransition(),

  // Supply synthetic broker endpoint URLs and metadata.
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

  // Supply synthetic access and refresh tokens.
  {
    accessToken: `access-${brokerId}`,
    refreshToken: `refresh-${brokerId}`,
    expiresAt: '2099-01-01T00:00:00.000Z',
  },
);

// Store the original global fetch function so each test can restore it.
let originalFetch: typeof globalThis.fetch;

// Reset the active broker session and save `globalThis.fetch` before each test.
test.beforeEach(() => {
  __resetActiveBrokerSessionForTests();
  originalFetch = globalThis.fetch;
});

// Restore `globalThis.fetch` and clear active session state after each test.
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  __resetActiveBrokerSessionForTests();
});

// Verify `buildJournalQuery` encodes `mode`, `type`, and defaults blank filters to `%20` (single space wildcard).
test('journal query sends WebTerminal mode, type, and wildcard filter contract', () => {
  // Omitted filter defaults to URL-encoded single space `%20`.
  assert.equal(
    buildJournalQuery({ mode: 2, type: 0 }),
    'mode=2&type=0&filter=%20',
  );

  // Surrounding whitespace on a non-empty filter is trimmed before URL-encoding.
  assert.equal(
    buildJournalQuery({ mode: 1, type: 6, filter: '  order rejected  ' }),
    'mode=1&type=6&filter=order%20rejected',
  );

  // Whitespace-only filter falls back to the `%20` match-all wildcard.
  assert.equal(
    buildJournalQuery({ mode: 0, type: 3, filter: '   ' }),
    'mode=0&type=3&filter=%20',
  );
});

// Verify `getJournalLogs` calls `/api/v2/journal` on the active broker with its Bearer token.
test('journal uses the active broker v2 route and bearer token, never the missing v1 route', async () => {
  // Record every request URL and Authorization header sent through `fetch`.
  const calls: { url: string; authorization: string | null }[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, authorization: headers.get('Authorization') });
    assert.equal(init?.method, 'GET');
    assert.equal(headers.get('accept'), 'application/json');

    // Return 404 if any path other than `/api/v2/journal` is requested.
    if (new URL(url).pathname !== '/api/v2/journal') {
      return new Response('404 page not found', { status: 404 });
    }

    // Return a valid server journal log response.
    return Response.json({ count: 1, logs: [{
      id: 42, code: 0, code_text: 'OK', type: 6, type_text: 'Trade',
      datetime: 1790241500, source: 'Gateway', message: 'Order executed',
    }] });
  }) as typeof globalThis.fetch;

  // Activate broker-a and fetch journal logs.
  activate();
  const response = await getJournalLogs({ mode: 2, type: 0 });
  assert.equal(response.count, 1);
  assert.equal(response.logs[0].message, 'Order executed');

  // Switch to broker-b and verify the next journal call routes to broker-b with broker-b's token.
  activate('broker-b');
  await getJournalLogs({ mode: 1, type: 6, filter: '  order rejected  ' });
  assert.deepEqual(calls, [
    {
      url: 'https://services.broker-a.com/api/v2/journal?mode=2&type=0&filter=%20',
      authorization: 'Bearer access-broker-a',
    },
    {
      url: 'https://services.broker-b.com/api/v2/journal?mode=1&type=6&filter=order%20rejected',
      authorization: 'Bearer access-broker-b',
    },
  ]);
});

// Verify `getJournalLogs` transparently refreshes the access token and retries `/api/v2/journal` on HTTP 401.
test('journal retries the same v2 route after a 401 refresh', async (t) => {
  activate();
  const refreshChecks: boolean[] = [];

  // Replace the native secure-storage refresh step; exercise the real
  // broker client's 401 retry and credential ownership with a rotated lease.
  const refreshClient = brokerApi as unknown as {
    getValidAccessTokenForCapture: (...args: unknown[]) => Promise<{
      accessToken: string;
      owner: NonNullable<ReturnType<typeof captureActiveBrokerSessionOwnerStamp>>;
    }>;
  };

  t.mock.method(refreshClient, 'getValidAccessTokenForCapture', async (_capture: unknown, _identity: unknown, forceRefresh: boolean) => {
    refreshChecks.push(Boolean(forceRefresh));
    const current = captureActiveBrokerSession();
    assert.ok(current);
    if (forceRefresh) {
      assert.equal(updateActiveBrokerSessionCredentials(getActiveBrokerSessionIdentity(current.session), {
        ...current.credentials,
        accessToken: 'access-refreshed',
        refreshToken: 'refresh-rotated',
      }), true);
    }

    const refreshed = captureActiveBrokerSession();
    const owner = captureActiveBrokerSessionOwnerStamp();
    assert.ok(refreshed);
    assert.ok(owner);

    return { accessToken: refreshed.credentials.accessToken, owner };
  });

  const calls: { path: string; authorization: string | null }[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    const authorization = new Headers(init?.headers).get('Authorization');
    calls.push({ path: url.pathname + url.search, authorization });

    // Reject the initial token with 401 Expired token, then succeed on the refreshed token.
    if (authorization === 'Bearer access-broker-a') {
      return Response.json({ message: 'Expired token' }, { status: 401 });
    }

    return Response.json({ count: 0, logs: [] });
  }) as typeof globalThis.fetch;

  assert.deepEqual(await getJournalLogs({ mode: 2, type: 0 }), { count: 0, logs: [] });
  assert.deepEqual(refreshChecks, [false, true]);
  assert.deepEqual(calls, [
    { path: '/api/v2/journal?mode=2&type=0&filter=%20', authorization: 'Bearer access-broker-a' },
    { path: '/api/v2/journal?mode=2&type=0&filter=%20', authorization: 'Bearer access-refreshed' },
  ]);
});

// Verify that HTTP 404 and 503 errors reject with descriptive messages rather than returning empty logs.
test('journal reports backend failures instead of returning a false empty success', async () => {
  activate();
  globalThis.fetch = (async () => new Response('404 page not found', { status: 404 })) as typeof globalThis.fetch;
  await assert.rejects(getJournalLogs({ mode: 2, type: 0 }), /HTTP Error: 404/);

  globalThis.fetch = (async () => Response.json({ message: 'Journal unavailable' }, { status: 503 })) as typeof globalThis.fetch;
  await assert.rejects(getJournalLogs({ mode: 2, type: 0 }), /Journal unavailable/);
});

// Verify that switching the active broker session while a journal request is in flight aborts/rejects the stale response.
test('journal ignores a late response after the broker session changes', async () => {
  activate();
  let release!: (response: Response) => void;
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => { started = resolve; });
  globalThis.fetch = (() => {
    started();
    return new Promise<Response>((resolve) => { release = resolve; });
  }) as typeof globalThis.fetch;

  const request = getJournalLogs({ mode: 2, type: 0 });
  const rejected = assert.rejects(request, /session|abort/i);
  await requestStarted;

  // Switch to broker-b before releasing broker-a's response.
  activate('broker-b');
  release(Response.json({ count: 1, logs: [{ message: 'Previous account row' }] }));
  await rejected;
});

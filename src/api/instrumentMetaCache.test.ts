// ============================================================================
// FILE: src/api/instrumentMetaCache.test.ts
// PURPOSE: Unit tests for `src/api/instrumentMeta.ts` verifying single-pass
//          catalog normalization memoization, session-scoped cache isolation,
//          and complete memory release during broker session teardown.
// NOTE: This is a test file and does not directly interact with the UI.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to verify session teardown calls `resetInstrumentMetaCache()`.
import { readFileSync } from 'node:fs';

// Import resolve to build absolute paths to source files under inspection.
import { resolve } from 'node:path';

// Import the built-in Node test runner.
import test from 'node:test';

// Import instrument metadata cache functions under test.
import {
  getCachedInstrumentMeta,
  primeInstrumentMetaCacheFromCatalogPayload,
  resetInstrumentMetaCache,
} from './instrumentMeta';

// Clear the metadata cache before each test.
test.beforeEach(resetInstrumentMetaCache);

// Verify that priming the cache multiple times with the same catalog object normalizes rows only once.
test('shared catalog consumers normalize each row once and keep metadata object identity', () => {
  // Count how many times the raw `digits` getter is evaluated across a 3,000-row catalog.
  let digitReads = 0;
  const payload = Array.from({ length: 3_000 }, (_, index) => ({
    symbol: `SYMBOL-${index}.pro`,
    get digits() { digitReads += 1; return 5; },
  }));

  // Prime the cache for session-a for the first time.
  primeInstrumentMetaCacheFromCatalogPayload(payload, 'session-a');
  const first = getCachedInstrumentMeta('SYMBOL-2999.pro', 'session-a');
  const firstPassReads = digitReads;
  assert.ok(firstPassReads >= payload.length);

  // Prime the cache 20 more times with the same payload object (simulating multiple UI/query consumers).
  for (let consumer = 0; consumer < 20; consumer += 1) {
    primeInstrumentMetaCacheFromCatalogPayload(payload, 'session-a');
  }

  // Confirm subsequent consumers reused the WeakMap entry without reading raw row getters again.
  assert.equal(digitReads, firstPassReads, 'subsequent consumers must not inspect every raw row again');

  // Confirm object identity is preserved in session-a and isolated from session-b.
  assert.strictEqual(getCachedInstrumentMeta('SYMBOL-2999.pro', 'session-a'), first);
  assert.equal(getCachedInstrumentMeta('SYMBOL-2999.pro', 'session-b'), undefined);
});

// Verify that a newly allocated catalog array is normalized afresh and scoped per session.
test('new catalog response objects are normalized immediately and remain scoped', () => {
  // Prime session-a with digits: 5.
  primeInstrumentMetaCacheFromCatalogPayload([{ symbol: 'EURUSD', digits: 5 }], 'session-a');
  const original = getCachedInstrumentMeta('EURUSD', 'session-a');

  // Prime session-a with a new response array where digits changed to 3.
  primeInstrumentMetaCacheFromCatalogPayload([{ symbol: 'EURUSD', digits: 3 }], 'session-a');
  assert.equal(getCachedInstrumentMeta('EURUSD', 'session-a')?.digits, 3);
  assert.notStrictEqual(getCachedInstrumentMeta('EURUSD', 'session-a'), original);

  // Prime session-b with digits: 2 and verify both sessions keep their own metadata.
  primeInstrumentMetaCacheFromCatalogPayload([{ symbol: 'EURUSD', digits: 2 }], 'session-b');
  assert.equal(getCachedInstrumentMeta('EURUSD', 'session-a')?.digits, 3);
  assert.equal(getCachedInstrumentMeta('EURUSD', 'session-b')?.digits, 2);
});

// Verify that `resetInstrumentMetaCache()` clears both the scoped map and the WeakMap normalization cache,
// and that `teardownBrokerSessionRuntime` invokes `resetInstrumentMetaCache()`.
test('session teardown releases all historical catalog scopes and their normalization cache', () => {
  const payload = [{ symbol: 'EURUSD', digits: 5 }];

  // Simulate 100 sequential session lifecycles.
  for (let session = 0; session < 100; session += 1) {
    const namespace = `session-${session}`;
    primeInstrumentMetaCacheFromCatalogPayload(payload, namespace);
    assert.equal(getCachedInstrumentMeta('EURUSD', namespace)?.digits, 5);
    resetInstrumentMetaCache();
    assert.equal(getCachedInstrumentMeta('EURUSD', namespace), undefined);
  }

  // A retained response cannot resurrect a previously normalized value after
  // reset. It must be read again when a new owner explicitly primes it.
  payload[0].digits = 3;
  primeInstrumentMetaCacheFromCatalogPayload(payload, 'new-session');
  assert.equal(getCachedInstrumentMeta('EURUSD', 'new-session')?.digits, 3);

  // Inspect brokerSessionCoordinator.ts to ensure runtime teardown calls resetInstrumentMetaCache().
  const coordinator = readFileSync(resolve(process.cwd(), 'src/services/brokerSessionCoordinator.ts'), 'utf8');
  const teardown = coordinator.slice(coordinator.indexOf('export const teardownBrokerSessionRuntime'), coordinator.indexOf('const failClosed'));
  assert.match(teardown, /resetInstrumentMetaCache\(\)/);
});

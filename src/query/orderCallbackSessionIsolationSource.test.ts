// ============================================================================
// FILE: src/query/orderCallbackSessionIsolationSource.test.ts
// PURPOSE: Source-contract test verifying that `usePlaceOrderExecutor` in
//          `src/query/orders.ts` isolates completion callbacks (`onSuccess` and
//          `onError`) to the broker session epoch that initiated the order,
//          while always firing `onSettled` in `.finally(...)` so UI loading
//          states never stay stuck after an account switch.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read `src/query/orders.ts` source text for static inspection.
const source = readFileSync(resolve(process.cwd(), 'src/query/orders.ts'), 'utf8');

test('order executor never delivers a completion callback to a later broker epoch', () => {
  // Slice from `export const usePlaceOrderExecutor` to the end of `src/query/orders.ts`.
  const start = source.indexOf('export const usePlaceOrderExecutor');
  const executor = source.slice(start);

  // Verify `.then` checks that `currentOwner.cacheNamespace === settledOwner.cacheNamespace` before calling `options.onSuccess`.
  assert.match(
    executor,
    /\.then\(\(\{ data, owner: settledOwner \}\) => \{\s*const currentOwner = captureActiveBrokerSessionOwnerStamp\(\);\s*if \([\s\S]*currentOwner\.cacheNamespace !== settledOwner\.cacheNamespace[\s\S]*return;[\s\S]*options\.onSuccess\?\.\(data\);/,
  );

  // Verify the rejection handler checks that `currentOwner.cacheNamespace === cacheNamespace` before calling `callOnError`.
  assert.match(
    executor,
    /\}, \(error\) => \{\s*const currentOwner = captureActiveBrokerSessionOwnerStamp\(\);\s*if \(!currentOwner \|\| currentOwner\.cacheNamespace !== cacheNamespace\) return;\s*callOnError\(error\);/,
  );

  // Verify pre-dispatch session mismatch immediately calls `callOnError(new StaleBrokerSessionError())` and `callOnSettled()`.
  assert.match(executor, /callOnError\(new StaleBrokerSessionError\(\)\);\s*callOnSettled\(\);/);

  // Verify `.finally` unconditionally calls `callOnSettled()`.
  assert.match(executor, /\.finally\(\(\) => \{\s*callOnSettled\(\);/);

  // Verify a two-argument `.then(onFulfilled, onRejected)` is used instead of a chained `.catch(...)`.
  assert.doesNotMatch(executor, /\.catch\(/);
});

// =============================================================================
// FILE: src/dev/devRefreshKey.test.ts
//
// WHAT THIS FILE DOES
//   Automatic tests for devRefreshKey.ts.
//
// GOOD TO KNOW
//   These tests run in Node, where the React Native flag __DEV__ does not
//   exist. So devRefreshKey.ts behaves like a RELEASE build here: the key
//   never changes.
//
// HOW TO RUN IT
//   node ./scripts/run-tsx-cli.js --test src/dev/devRefreshKey.test.ts
// =============================================================================

// Check functions. "strict" means values are compared with ===.
import assert from 'node:assert/strict';

// Node's built-in test runner. Each test(...) call is one test case.
import test from 'node:test';

// The two functions under test. Writing the ".ts" ending works here because
// the test runner (tsx) loads TypeScript files directly.
import { getDevRefreshKey, hashDevRefreshSource } from './devRefreshKey.ts';

// TEST 1: two different texts must give two different hashes.
test('hashDevRefreshSource changes when the source content changes', () => {
  assert.notEqual(hashDevRefreshSource('alpha'), hashDevRefreshSource('beta'));
});

// TEST 2: outside development ("dev runtime"), the key never changes.
test('getDevRefreshKey falls back to a stable scope key outside dev runtime', () => {
  // A scope name that no other test uses: Date.now() adds the current time in
  // milliseconds, for example 'test-scope-1731400000000'.
  const scope = `test-scope-${Date.now()}`;

  // Ask for a key three times: twice with the same signature, then with a new one.
  const first = getDevRefreshKey(scope, 'sig-a');
  const second = getDevRefreshKey(scope, 'sig-a');
  const third = getDevRefreshKey(scope, 'sig-b');

  // Same signature -> same key.
  assert.equal(first, second);

  // Even a NEW signature keeps the same key, because this is not a dev build.
  assert.equal(second, third);
});

/**
 * ============================================================================
 * FILE: src/utils/quoteVolume.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests `normalizeQuoteVolume` and `resolveBackendQuoteVolume` from
 * `quoteVolume.ts` to verify that quote tick volume is accepted only when it is
 * a non-negative finite number and carried forward across ticks only when the
 * previous quote's `volumeSource` was explicitly `'backend'`.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the quote volume normalization and backend resolution helpers under test.
import { normalizeQuoteVolume, resolveBackendQuoteVolume } from './quoteVolume';

// Test 1: Verify `normalizeQuoteVolume` accepts `0` and positive numeric strings.
test('normalizeQuoteVolume accepts non-negative numeric backend volume', () => {
  assert.equal(normalizeQuoteVolume(0), 0);
  assert.equal(normalizeQuoteVolume('1234'), 1234);
});

// Test 2: Verify `normalizeQuoteVolume` rejects negative numbers, NaN, and empty strings.
test('normalizeQuoteVolume rejects negative or non-finite volume', () => {
  assert.equal(normalizeQuoteVolume(-1), undefined);
  assert.equal(normalizeQuoteVolume(Number.NaN), undefined);
  assert.equal(normalizeQuoteVolume(''), undefined);
});

// Test 3: Verify `resolveBackendQuoteVolume` carries forward `previous.volume` only if `previous.volumeSource === 'backend'`.
test('resolveBackendQuoteVolume carries only previously backend-sourced volume', () => {
  assert.equal(resolveBackendQuoteVolume({ incoming: undefined, previous: { volume: 4407 } }), undefined);
  assert.equal(
    resolveBackendQuoteVolume({
      incoming: undefined,
      previous: { volume: 4407, volumeSource: 'backend' },
    }),
    4407,
  );
});

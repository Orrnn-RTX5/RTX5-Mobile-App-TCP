/*
 * ============================================================================
 * FILE: marketSymbols.test.ts
 * FOLDER: src/domain
 * ============================================================================
 *
 * WHAT THIS FILE DOES
 * Automatic checks (tests) for marketSymbols.ts. Each test hands
 * extractMarketSymbols a made-up server reply and checks that the list of
 * symbol names that comes back is exactly the one we expect.
 *
 * WHAT IS CHECKED
 * 1. Instruments the broker has switched off are left out.
 * 2. Symbol names are kept exactly as sent, and duplicates are removed.
 *
 * HOW TO RUN ONLY THIS FILE
 * node ./scripts/run-tsx-cli.js --test src/domain/marketSymbols.test.ts
 */

// "assert" compares a real result with the expected one and fails the test
// when they differ. The "strict" version compares exactly (no loose matching).
import assert from 'node:assert/strict';

// "test" registers one named check with Node's built-in test runner.
import test from 'node:test';

// The function being tested.
import { extractMarketSymbols } from './marketSymbols';

// ----------------------------------------------------------------------------
// TEST 1: switched-off instruments must not be offered to the user.
// The reply has five instruments. Three are switched off, each written in a
// different way (false, 0, the text 'false'). Only the two that are switched
// on should come back.
// ----------------------------------------------------------------------------
test('broker catalog excludes disabled instruments from market selections', () => {
  // deepEqual(real, expected): both lists must hold the same names in the
  // same order, otherwise the test fails.
  assert.deepEqual(extractMarketSymbols({ instruments: [
    // Off (enabled is false) -> must be left out.
    { symbol: 'XAUAUD', enabled: false },

    // On -> must be kept.
    { symbol: 'XAUUSD', enabled: true },

    // Off (enabled is the number 0) -> must be left out.
    { symbol: 'EURUSD', enabled: 0 },

    // Off (enabled is the text 'false') -> must be left out.
    { symbol: 'GBPUSD', enabled: 'false' },

    // On -> must be kept. The ".pro" ending is part of the name and stays.
    { symbol: 'XAUUSD.pro', enabled: true },

    // Expected result: only the two switched-on names, in their original order.
  ] }), ['XAUUSD', 'XAUUSD.pro']);
});

// ----------------------------------------------------------------------------
// TEST 2: replies with no on/off information keep the exact names.
// Here the list is plain text names, nested under data -> symbols.
// 'EURUSD' appears twice and must come back only once. 'EURUSD.pro' is a
// different name and must be kept as it is.
// ----------------------------------------------------------------------------
test('catalog formats without enablement metadata preserve their exact symbols', () => {
  // The nested list is found, the duplicate 'EURUSD' is dropped.
  assert.deepEqual(extractMarketSymbols({ data: { symbols: ['EURUSD', 'EURUSD.pro', 'EURUSD'] } }),
    ['EURUSD', 'EURUSD.pro']);

  // An empty reply gives an empty list (and must not crash).
  assert.deepEqual(extractMarketSymbols([]), []);
});

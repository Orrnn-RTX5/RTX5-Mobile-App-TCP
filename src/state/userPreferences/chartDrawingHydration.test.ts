// ============================================================================
// FILE: src/state/userPreferences/chartDrawingHydration.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `completeChartDrawingHydration` in
//   `src/state/userPreferences/chartDrawingHydration.ts`.
//   Verifies that:
//     1. A large persisted drawing map (1,000 symbols) restores all symbol
//        buckets, derives active `chartDrawings` labels for the selected
//        symbol, reuses already-sanitized arrays by reference, and sets
//        `hasHydrated: true` without mutating the initial object.
//     2. Any symbol bucket edited or cleared in memory while the async disk
//        read was in flight is preserved, while untouched buckets still restore
//        from disk.
//     3. If `chartSymbol` changed during hydration, `chartDrawings` labels are
//        derived for the newly selected symbol.
//     4. If the separate drawing storage file is missing or empty, legacy
//        migrated drawings are preserved and `hasHydrated` still flips to `true`.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import the chart-drawing hydration merger under test.
import { completeChartDrawingHydration } from './chartDrawingHydration';

// Import the drawing sanitizer and map type used to construct test fixtures.
import { sanitizePersistedChartDrawings, type PersistedChartDrawingsBySymbol } from '../../features/chart/drawingPersistence';

// Helper that builds a sanitized 1-element horizontal-line drawing array with the given `id` and `label`.
const drawings = (id: string) => sanitizePersistedChartDrawings([{
  id, kind: 'horizontalLine', label: id,
  points: [{ time: 1700000000, price: 1.25 }, { time: 1700000060, price: 1.25 }],
}]);

// Test 1: Restoring 1,000 symbol buckets publishes all records, active symbol labels, and `hasHydrated: true` in one snapshot.
test('a large drawing file restores all symbols and active labels in one complete ready snapshot', () => {
  // Build 1,000 symbol buckets (`SYMBOL0` .. `SYMBOL999`), each with one sanitized drawing.
  const stored: PersistedChartDrawingsBySymbol = Object.fromEntries(
    Array.from({ length: 1000 }, (_, index) => [`SYMBOL${index}`, drawings(`drawing${index}`)]),
  );

  // Empty initial in-memory drawing map before disk hydration completes.
  const initial = {};

  // Run hydration with `SYMBOL999` as the currently active chart symbol.
  const result = completeChartDrawingHydration({ chartSymbol: 'SYMBOL999', chartDrawings: [], chartDrawingRecordsBySymbol: initial }, initial, stored);

  // Preferences are marked hydrated (`hasHydrated === true`).
  assert.equal(result.hasHydrated, true);

  // All 1,000 symbol buckets are present in the hydrated map.
  assert.equal(Object.keys(result.chartDrawingRecordsBySymbol).length, 1000);

  // The restored array reference for `SYMBOL999` is reused directly without redundant cloning.
  assert.equal(result.chartDrawingRecordsBySymbol.SYMBOL999, stored.SYMBOL999, 'already sanitized records are reused');

  // Active symbol's drawing labels (`chartDrawings`) match `SYMBOL999`'s restored drawing.
  assert.deepEqual(result.chartDrawings, ['drawing999']);

  // The original `initial` map was not mutated in place.
  assert.deepEqual(initial, {});
});

// Test 2: In-flight runtime edits or deletions win over stale disk buckets, while untouched buckets still restore from disk.
test('late disk reads preserve edits and deletions while restoring unchanged buckets', () => {
  // Snapshot of `chartDrawingRecordsBySymbol` before the async disk read began.
  const before = { EURUSD: drawings('old-eur'), GBPUSD: drawings('old-gbp'), USDJPY: drawings('old-jpy') };

  // While the disk read was in flight, the user edited `EURUSD` and cleared `GBPUSD`, leaving `USDJPY` untouched.
  const current = { ...before, EURUSD: drawings('new-eur'), GBPUSD: [] };

  // Disk payload returned by AsyncStorage for all three symbols.
  const stored = { EURUSD: drawings('disk-eur'), GBPUSD: drawings('disk-gbp'), USDJPY: drawings('disk-jpy') };

  // Merge the disk read into `current`.
  const result = completeChartDrawingHydration({ chartSymbol: 'EURUSD', chartDrawings: ['new-eur'], chartDrawingRecordsBySymbol: current }, before, stored);

  // Edited `EURUSD` bucket keeps its newer runtime drawings (`new-eur`).
  assert.equal(result.chartDrawingRecordsBySymbol.EURUSD, current.EURUSD);

  // Cleared `GBPUSD` bucket stays empty (`[]`) rather than resurrecting `disk-gbp`.
  assert.equal(result.chartDrawingRecordsBySymbol.GBPUSD, current.GBPUSD);

  // Unchanged `USDJPY` bucket is restored from `stored.USDJPY` (`disk-jpy`).
  assert.equal(result.chartDrawingRecordsBySymbol.USDJPY, stored.USDJPY);

  // Active `EURUSD` labels remain `['new-eur']`.
  assert.deepEqual(result.chartDrawings, ['new-eur']);

  // The input `current` object was not mutated in place.
  assert.equal(current.USDJPY, before.USDJPY);
});

// Test 3: Switching `chartSymbol` while disk hydration is in flight derives `chartDrawings` for the newly selected symbol.
test('a symbol change during hydration derives labels from the currently selected chart', () => {
  // Hydrate when `current.chartSymbol` is `'GBPUSD'` and disk contains both `'EURUSD'` and `'GBPUSD'`.
  const result = completeChartDrawingHydration({ chartSymbol: 'GBPUSD', chartDrawings: [], chartDrawingRecordsBySymbol: {} }, {}, { EURUSD: drawings('eur'), GBPUSD: drawings('gbp') });

  // Returned `chartDrawings` labels correspond to `'GBPUSD'`.
  assert.deepEqual(result.chartDrawings, ['gbp']);
});

// Test 4: When the separate drawing key is absent (`{}`) or contains only empty arrays, migrated drawings in `current` survive.
test('missing or empty separate storage preserves migrated drawings and marks preferences ready', () => {
  // Legacy drawing already present in `current` from main preference migration.
  const existing = { EURUSD: drawings('legacy') };
  const current = { chartSymbol: 'EURUSD', chartDrawings: ['legacy'], chartDrawingRecordsBySymbol: existing };

  // Test both a completely empty map `{}` and a map with an empty symbol array `{ EURUSD: [] }`.
  const storedCases: PersistedChartDrawingsBySymbol[] = [{}, { EURUSD: [] }];
  for (const stored of storedCases) {
    const result = completeChartDrawingHydration(current, existing, stored);

    // Hydration still completes (`hasHydrated: true`).
    assert.equal(result.hasHydrated, true);

    // Existing legacy drawing map reference is preserved untouched.
    assert.equal(result.chartDrawingRecordsBySymbol, existing);

    // Existing `chartDrawings` label array is preserved untouched.
    assert.equal(result.chartDrawings, current.chartDrawings);
  }
});

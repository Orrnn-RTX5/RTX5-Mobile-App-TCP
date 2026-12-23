/**
 * Source-contract test for the History focus-refetch gate: returning to the
 * History tab must respect each query's staleTime instead of forcing a
 * bypass-staleTime `refetch()` of all three endpoints on every focus.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = () =>
  readFileSync(resolve(process.cwd(), 'src/features/history/HistoryScreen.tsx'), 'utf8');

test('history focus refetch respects staleness instead of forcing every focus', () => {
  const historySource = source();
  const hookStart = historySource.indexOf('const historyFocusRefetchGateRef');
  const hookEnd = historySource.indexOf('const wasFocusedRef', hookStart);
  const gate = historySource.slice(hookStart, hookEnd);

  // The gate keys off TanStack's per-query staleness (invalidated, or past
  // its own staleTime), errors, never-loaded state, and local mutations.
  assert.match(gate, /positionsStale \|\|[\s\S]*dealsStale \|\|[\s\S]*\(ordersTabActive && ordersStale\)/);
  assert.match(gate, /!allQueriesTimestamped \|\|[\s\S]*mutationOccurred \|\|/);
  assert.match(gate, /positionsError \|\|/);

  // No unconditional triggers remain: foreground resume / never-blurred /
  // a fixed 10-second window must not force the refetch.
  assert.doesNotMatch(gate, /isForegroundResume/);
  assert.doesNotMatch(gate, /hadTabBlur/);
  assert.doesNotMatch(gate, /HISTORY_FOCUS_REFETCH_MIN_STALE_MS/);
  assert.doesNotMatch(historySource, /const HISTORY_FOCUS_REFETCH_MIN_STALE_MS/);

  // The focus effect consults the gate before forcing any refetch.
  assert.match(
    historySource,
    /if \(historyDataActive && !wasFocusedRef\.current\) \{\s*if \(historyFocusRefetchGateRef\.current\.shouldRefetch\(\)\) \{[\s\S]*refetchPositionHistory\(\);/,
  );
});

// ============================================================================
// FILE: src/state/positionsTerminalHistorySource.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Static source-contract tests for `src/state/positionsState.ts`.
//   Verifies that:
//     1. When `upsertPosition` receives a terminal position update (`isTerminalPositionUpdate(dto)`),
//        it invalidates `'positionHistory'` (and related query roots) BEFORE
//        checking `findExistingPosition(state.positions, dto)`, so an SL/TP hit
//        whose open event was never observed still refreshes History and clears
//        any awaiting Chart SL/TP draft.
//     2. Terminal tombstones (`markPositionOptimisticallyClosing` /
//        `isPositionOptimisticallyClosing` / `withoutOptimisticallyClosingPositions`)
//        protect `removePosition`, `finishOptimisticClose`,
//        `applyPositionReconciliation`, and `refreshPositions` so a slow REST
//        positions response cannot resurrect a just-closed ticket.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Synchronous file reader for inspecting `positionsState.ts`.
import { readFileSync } from 'node:fs';

// Path resolver from Node's `path` module.
import { resolve } from 'node:path';

// Built-in Node.js test runner.
import test from 'node:test';

// Read the full source text of `src/state/positionsState.ts`.
const source = readFileSync(resolve(process.cwd(), 'src/state/positionsState.ts'), 'utf8');

// Test 1: `upsertPosition` invalidates `'positionHistory'` before returning early on `!existing`.
test('an unseen terminal position invalidates history before open-row lookup', () => {
  const upsertSource = source.slice(
    source.indexOf('  upsertPosition: (dto: any) => {'),
    source.indexOf(
      '  hydrateCachedPositions:',
      source.indexOf('  upsertPosition: (dto: any) => {'),
    ),
  );

  assert.match(
    upsertSource,
    /if \(isTerminalPositionUpdate\(dto\)\) \{[\s\S]*invalidateCurrentSessionQueryRoots\(appQueryClient, \[[\s\S]*'positionHistory'[\s\S]*const existing = findExistingPosition\(state\.positions, dto\);[\s\S]*if \(!existing\) \{\s*return \{\};/,
  );
});

// Test 2: Optimistic-close tombstones guard `removePosition`, `finishOptimisticClose`, `applyPositionReconciliation`, and `refreshPositions`.
test('a terminal tombstone prevents an older REST positions response from resurrecting its ticket', () => {
  const removeStart = source.indexOf('  removePosition: (positionId) =>');
  const removeEnd = source.indexOf('  beginOptimisticClose:', removeStart);
  const finishStart = source.indexOf('  finishOptimisticClose: (positionId) => {');
  const finishEnd = source.indexOf('  rollbackOptimisticClose:', finishStart);
  const reconcileStart = source.indexOf(
    '  applyPositionReconciliation: (positionId, dto, accountLogin) =>',
  );

  const reconcileEnd = source.indexOf('  upsertPosition:', reconcileStart);
  const refreshStart = source.indexOf('  refreshPositions: async (accountLogin: string) => {');
  const refreshEnd = source.indexOf('\n}));', refreshStart);

  assert.notEqual(removeStart, -1);
  assert.notEqual(removeEnd, -1);
  assert.notEqual(finishStart, -1);
  assert.notEqual(finishEnd, -1);
  assert.notEqual(reconcileStart, -1);
  assert.notEqual(reconcileEnd, -1);
  assert.notEqual(refreshStart, -1);
  assert.notEqual(refreshEnd, -1);

  const removeSource = source.slice(removeStart, removeEnd);
  const finishSource = source.slice(finishStart, finishEnd);
  const reconcileSource = source.slice(reconcileStart, reconcileEnd);
  const refreshSource = source.slice(refreshStart, refreshEnd);
  assert.match(
    removeSource,
    /state\.positions\.filter\(\(position\) => String\(position\.id\) !== String\(positionId\)\)/,
  );

  assert.match(
    finishSource,
    /markPositionOptimisticallyClosing\(positionId\)[\s\S]*get\(\)\.removePosition\(positionId\)/,
  );

  assert.match(
    reconcileSource,
    /if \(isPositionOptimisticallyClosing\(targetId\)\) \{\s*return \{\};\s*\}/,
  );

  assert.match(
    refreshSource,
    /const nextPositions = applyPartialCloseVolumeGuard\(\s*withoutOptimisticallyClosingPositions\(\s*buildMergedPositions\(latestState\.positions, positionsArray\),\s*\),\s*\)/,
  );
});

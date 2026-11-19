// ============================================================================
// FILE: src/features/settings/JournalScreen/BlownAccountJournalNavigator.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit test for the "blown account" trigger that automatically opens the
//   Journal screen when a trading account's equity (account value including
//   floating profit/loss) crosses from positive down to zero or negative.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { shouldOpenJournalForEquityTransition } from './BlownAccountJournalNavigator';

// Check that auto-opening triggers only when equity falls from strictly positive to zero or below
test('the Journal opens only for a positive-to-nonpositive equity transition', () => {
  assert.equal(shouldOpenJournalForEquityTransition(100, 0), true);
  assert.equal(shouldOpenJournalForEquityTransition(100, -0.01), true);
  assert.equal(shouldOpenJournalForEquityTransition(undefined, 0), false);
  assert.equal(shouldOpenJournalForEquityTransition(0, -1), false);
  assert.equal(shouldOpenJournalForEquityTransition(-1, 100), false);
  assert.equal(shouldOpenJournalForEquityTransition(100, 99), false);
});

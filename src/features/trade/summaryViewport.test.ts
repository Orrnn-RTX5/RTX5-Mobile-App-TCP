// ============================================================================
// FILE: src/features/trade/summaryViewport.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for deciding whether the Trade account summary header (Balance,
//   Equity, Margin) stays pinned at the top or scrolls along with the list.
//   Verifies that tall screens pin it, while short landscape/split screens or
//   enlarged accessibility text let the summary scroll to keep rows readable.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldScrollTradingSummary } from './summaryViewport';

// Checks that normal portrait phones and tall tablets keep the summary header pinned
test('ordinary portrait and tall tablet windows keep their summaries pinned', () => {
  assert.equal(shouldScrollTradingSummary({ availableHeight: 780, fontScale: 1 }), false);
  assert.equal(shouldScrollTradingSummary({ availableHeight: 980, fontScale: 1.5 }), false);
});

// Checks that short landscape and split-screen viewports switch the summary to scrolling mode
test('landscape and split-screen heights scroll the complete summary with records', () => {
  assert.equal(shouldScrollTradingSummary({ availableHeight: 310, fontScale: 1 }), true);
  assert.equal(shouldScrollTradingSummary({ availableHeight: 480, fontScale: 1 }), true);
});

// Checks that enlarged system accessibility fonts enable scrolling so text is never clipped
test('large accessibility text gets scrolling space without shrinking its font', () => {
  assert.equal(shouldScrollTradingSummary({ availableHeight: 780, fontScale: 2 }), true);
  assert.equal(shouldScrollTradingSummary({ availableHeight: 600, fontScale: 1.3 }), true);
});

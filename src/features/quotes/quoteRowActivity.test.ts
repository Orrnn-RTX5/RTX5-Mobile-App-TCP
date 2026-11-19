// =============================================================================
// FILE: quoteRowActivity.test.ts
//
// What this test file protects:
// Which rows of the Quotes list receive live price updates (quoteRowActivity). Only rows the user
// can see get updates, so a long list stays fast; the first screenful is live straight away.
//
// How it checks: it runs the real helper functions with sample symbols, row positions and sets of
// visible symbols.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { isQuoteRowLive, reconcileVisibleQuoteSymbols, QUOTE_INITIAL_LIVE_ROW_COUNT } from './quoteRowActivity';

// Before the list has reported which rows are visible, the first rows are live and the next row is
// not.
test('the first screenful receives ticks before the first viewability callback', () => {
  const visible = new Set<string>();
  for (let index = 0; index < QUOTE_INITIAL_LIVE_ROW_COUNT; index += 1) {
    assert.equal(isQuoteRowLive(true, `symbol.${index}`, index, visible), true);
  }

  assert.equal(isQuoteRowLive(true, 'offscreen', QUOTE_INITIAL_LIVE_ROW_COUNT, visible), false);
});

// After scrolling, only the reported visible symbols are live (exact names only, so "EURUSD" is
// not live because "EURUSD.pro" is). When the feed is off, no row is live.
test('scrolling moves subscriptions to visible exact symbols without keeping the full render window live', () => {
  const first = reconcileVisibleQuoteSymbols(new Set(), ['EURUSD.pro', 'USDJPY']);
  assert.equal(isQuoteRowLive(true, 'EURUSD.pro', 30, first), true);
  assert.equal(isQuoteRowLive(true, 'EURUSD', 31, first), false);
  const next = reconcileVisibleQuoteSymbols(first, ['GBPUSD']);
  assert.equal(isQuoteRowLive(true, 'EURUSD.pro', 30, next), false);
  assert.equal(isQuoteRowLive(true, 'GBPUSD', 32, next), true);
  assert.equal(isQuoteRowLive(false, 'GBPUSD', 32, next), false);
  assert.equal(isQuoteRowLive(false, 'GBPUSD', 0, next), false);
});

// After a quick filter or reorder, the new first rows are live at once even though the visible
// list is not updated yet.
test('rapid filtering and reorder activate a new first screenful with an old viewport snapshot', () => {
  const oldViewport = new Set(['old.symbol']);
  assert.equal(isQuoteRowLive(true, 'new.symbol', 0, oldViewport), true);
  assert.equal(isQuoteRowLive(true, 'old.symbol', 45, oldViewport), true);
});

// A visible-rows report with the same symbols (in any order, with repeats) returns the old set
// unchanged, so nothing redraws; a different report gives a new set.
test('equivalent viewability reports preserve state identity', () => {
  const previous = new Set(['EURUSD', 'USDJPY']);
  assert.equal(reconcileVisibleQuoteSymbols(previous, ['USDJPY', 'EURUSD', 'EURUSD']), previous);
  assert.notEqual(reconcileVisibleQuoteSymbols(previous, []), previous);
});

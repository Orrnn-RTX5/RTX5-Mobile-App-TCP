// ============================================================================
// FILE: src/utils/backendDailyChange.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/backendDailyChange.ts` and the quote tick pipeline.
//   It verifies that daily percentage changes (`daily_change_pct`) preserve their
//   explicit sign (`+1.19%`, `-1.25%`, `+0.00%`), render `--` when missing or
//   non-finite, and are passed through verbatim from REST and WebSocket ticks
//   without the client ever recalculating them from open/close prices.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeQuoteTickPayload } from '../api/ws/quoteTickNormalizer';
import { buildRestQuoteTickEvent } from '../query/restQuoteTick';
import { applyLiveQuoteTickToSnapshot } from '../features/quotes/liveQuoteSnapshot';
import { formatBackendDailyChange } from './backendDailyChange';

// Verify that finite numbers format with a leading '+' or '-' and 2 decimals, while non-numbers return '--'.
test('backend daily percentages keep their sign and explicit zero', () => {
  assert.equal(formatBackendDailyChange(1.19), '+1.19%');
  assert.equal(formatBackendDailyChange(-1.25), '-1.25%');
  assert.equal(formatBackendDailyChange(0), '+0.00%');
  assert.equal(formatBackendDailyChange(-0), '+0.00%');
  assert.equal(formatBackendDailyChange(-0.001), '+0.00%');
  assert.equal(formatBackendDailyChange(-0.0049), '+0.00%');
  assert.equal(formatBackendDailyChange(-0.005), '-0.01%');
  for (const value of [undefined, null, NaN, Infinity, '', {}]) {
    assert.equal(formatBackendDailyChange(value), '--');
  }
});

// Verify that both REST and WebSocket quote pipelines preserve `daily_change_pct` from the backend verbatim.
test('REST and WebSocket daily changes use backend calculations even when prices suggest a different result', () => {
  for (const daily_change_pct of [1.19, -1.25, 0]) {
    const raw = { symbol: 'XAUUSD', bid: 105, ask: 105.1, previous_close: 100, daily_open: 95, daily_change_pct };
    const normalized = normalizeQuoteTickPayload(raw);
    assert.equal(normalized.ok, true);
    const rest = buildRestQuoteTickEvent('XAUUSD', raw);
    assert.ok(rest);
    for (const tick of [rest, { ...normalized.update, receivedAt: 1_777_410_001_000, timestamp: 1_777_410_001_000 }]) {
      const snapshot = applyLiveQuoteTickToSnapshot('XAUUSD', undefined, tick, 1);
      assert.equal(snapshot?.changePct, daily_change_pct);
      assert.equal(formatBackendDailyChange(snapshot?.changePct), formatBackendDailyChange(daily_change_pct));
    }
  }
});

// Verify that when `daily_change_pct` is omitted by the backend, `changePct` stays `undefined` and formats as `--`.
test('price-only backend payloads show an unavailable daily change through both transports', () => {
  const raw = { symbol: 'XAUUSD', bid: 105, ask: 105.1, previous_close: 100, daily_open: 95 };
  const normalized = normalizeQuoteTickPayload(raw);
  assert.equal(normalized.ok, true);
  const rest = buildRestQuoteTickEvent('XAUUSD', raw);
  assert.ok(rest);
  for (const tick of [rest, { ...normalized.update, receivedAt: 1_777_410_001_000, timestamp: 1_777_410_001_000 }]) {
    const snapshot = applyLiveQuoteTickToSnapshot('XAUUSD', undefined, tick, 1);
    assert.equal(snapshot?.changePct, undefined);
    assert.equal(formatBackendDailyChange(snapshot?.changePct), '--');
  }
});

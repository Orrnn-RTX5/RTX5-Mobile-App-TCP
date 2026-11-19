// ============================================================================
// FILE: src/query/websocket.restFallback.test.ts
// PURPOSE: Unit and source-contract tests for `buildRestQuoteTickEvent`
//          (`src/query/restQuoteTick.ts`) and bounded REST quote fallback
//          repair in `src/query/websocket.ts`. Verifies that REST quote
//          snapshots are marked `transport: 'rest_snapshot'` and
//          `tradable: false`, snapshots missing a valid bid/ask pair are
//          rejected, and the bounded retry schedule (`[0, 750, 2_000, 4_000]`)
//          stops immediately once a direct WebSocket tick or fresh exact quote
//          pair is observed.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { buildRestQuoteTickEvent } from './restQuoteTick';

// Helper to read a repository file as UTF-8 text.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Verify `buildRestQuoteTickEvent` normalizes a valid REST quote snapshot and marks it display-only (`tradable: false`).
test('buildRestQuoteTickEvent marks a REST quote as display-only', () => {
  const receivedAt = 1_764_059_100_000;
  const tick = buildRestQuoteTickEvent(
    'BTCUSD',
    {
      symbol: 'BTCUSD',
      bid: 77522.17,
      ask: 77528.5,
      digits: 2,
      volume: 4407,
      updatedAt: '2026-05-25T10:40:00.000Z',
    },
    receivedAt,
  );

  assert.ok(tick);
  assert.equal(tick.symbol, 'BTCUSD');
  assert.equal(tick.bid, 77522.17);
  assert.equal(tick.ask, 77528.5);
  assert.equal(tick.digits, 2);
  assert.equal(tick.volume, 4407);
  assert.equal(tick.receivedAt, receivedAt);
  assert.equal(tick.feedTickAt, Date.parse('2026-05-25T10:40:00.000Z'));
  assert.equal(tick.transport, 'rest_snapshot');
  assert.equal(tick.tradable, false);
});

// Verify `buildRestQuoteTickEvent` returns `null` when `bid`/`ask` are missing.
test('buildRestQuoteTickEvent rejects snapshots without a usable bid/ask pair', () => {
  assert.equal(
    buildRestQuoteTickEvent('BTCUSD', { symbol: 'BTCUSD', lastPrice: 77522.17 }, 1_764_059_100_000),
    null,
  );
});

// Verify `src/query/websocket.ts` implements bounded REST retry delays `[0, 750, 2_000, 4_000]`
// and stops as soon as a direct WebSocket tick or fresh exact quote pair is present.
test('live symbol REST repair retries transient failures but stops for an exact websocket quote', () => {
  const source = readSource('src/query/websocket.ts');

  assert.match(
    source,
    /const liveQuote = useTradingState\.getState\(\)\.quotes\[entry\.symbol\];[\s\S]*if \(isFreshLiveQuote\(liveQuote\) && hasExactQuotePair\(liveQuote\)\) \{\s*return 'resolved';\s*\}/,
  );

  assert.match(source, /LIVE_SYMBOL_REST_RETRY_DELAYS_MS = \[0, 750, 2_000, 4_000\] as const/);
  assert.match(source, /const scheduleRestQuoteSnapshotFallback = \(entry: RestQuoteFallbackEntry\): void =>/);
  assert.match(source, /if \(outcome !== 'retry'\) \{\s*entry\.completed = true;/);
  assert.match(source, /hasObservedDirectSymbolTick\(entry\)/);
  assert.match(
    source,
    /entry\.completed && !hasObservedDirectSymbolTick\(entry\)[\s\S]*entry\.attemptCount = 0;[\s\S]*entry\.completed = false;/,
  );

  assert.match(source, /clearTimeout\(activeEntry\.retryTimer\)/);
  assert.match(source, /clearTimeout\(entry\.retryTimer\)/);
  assert.doesNotMatch(source, /setInterval\s*\(/);
  assert.doesNotMatch(source, /quotes as mockQuotes/);
});

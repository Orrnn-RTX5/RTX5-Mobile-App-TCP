// =============================================================================
// FILE: quoteLiveProof.test.ts
//
// What this test file protects:
// The rule behind the "LIVE" indicator on the Quotes screen (quoteLiveProof). The app may only
// claim a live price feed when it really receives fresh prices from the server for the symbols it
// asked for.
//
// How it checks: it runs the real functions with hand-made price ticks (one tick is one price
// update with bid = sell price and ask = buy price) and checks which ticks count and when the feed
// counts as live.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import type { QuoteTickEvent } from '../../api/ws/quoteTickNormalizer';
import {
  advanceQuoteLiveProof,
  createQuoteLiveProofState,
  hasFreshAcceptedQuoteLiveProof,
  hasFreshSustainedQuoteLiveProof,
} from './quoteLiveProof';

// The symbols the screen asked for, and the age after which a price counts as old (15 seconds).
const REQUESTED = new Set(['EURUSD', 'XAUUSD']);
const STALE_AFTER_MS = 15_000;

// Builds a good sample tick: received at the given time, stamped by the server 25 ms earlier, sent
// over the live connection (websocket).
const tick = (
  receivedAt: number,
  overrides: Partial<QuoteTickEvent> = {},
): QuoteTickEvent => ({
  symbol: 'EURUSD',
  rawSymbol: 'EURUSD',
  bid: 1.1,
  ask: 1.1002,
  transport: 'websocket',
  feedTickAt: receivedAt - 25,
  receivedAt,
  timestamp: receivedAt - 25,
  ...overrides,
});

// Ticks are ignored when they come from a one-off request, are for another symbol, have a broken
// price, an ask below the bid, no or a broken server time, a server time too old or too far in the
// future, or are marked stale or degraded. A good tick counts.
test('only requested websocket bid/ask frames with a real server timestamp qualify', () => {
  const initial = createQuoteLiveProofState();
  for (const rejected of [
    tick(10_000, { transport: 'rest_snapshot' }),
    tick(10_000, { symbol: 'GBPUSD', rawSymbol: 'GBPUSD' }),
    tick(10_000, { bid: Number.NaN }),
    tick(10_000, { ask: 1.09 }),
    tick(10_000, { feedTickAt: undefined }),
    tick(10_000, { feedTickAt: Number.NaN }),
    tick(20_000, { feedTickAt: 4_999 }),
    tick(10_000, { feedTickAt: 15_001 }),
    tick(10_000, { stale: true }),
    tick(10_000, { degraded: true }),
  ]) {
    // A rejected tick changes nothing: the very same state comes back.
    const result = advanceQuoteLiveProof(initial, rejected, REQUESTED, STALE_AFTER_MS);
    assert.equal(result.accepted, false);
    assert.equal(result.state, initial);
  }

  assert.equal(
    advanceQuoteLiveProof(initial, tick(10_000), REQUESTED, STALE_AFTER_MS).accepted,
    true,
  );
});

// Three good ticks within less than 3 seconds are not enough; a fourth tick 3 seconds after the
// first makes the feed "sustained" (live).
test('LIVE proof requires at least three qualifying ticks spanning three seconds', () => {
  let state = createQuoteLiveProofState();
  state = advanceQuoteLiveProof(state, tick(10_000), REQUESTED, STALE_AFTER_MS).state;
  state = advanceQuoteLiveProof(state, tick(11_500), REQUESTED, STALE_AFTER_MS).state;
  state = advanceQuoteLiveProof(state, tick(12_999), REQUESTED, STALE_AFTER_MS).state;
  assert.equal(state.sustained, false);

  state = advanceQuoteLiveProof(state, tick(13_000), REQUESTED, STALE_AFTER_MS).state;
  assert.equal(state.sustained, true);
  assert.equal(hasFreshSustainedQuoteLiveProof(state, 13_250, STALE_AFTER_MS), true);
});

// A single good tick is enough to call a display-only public feed fresh, but not enough for the
// full live state. After 15 seconds without ticks it is no longer fresh.
test('one accepted tick proves a fresh display-only public feed without weakening sustained proof', () => {
  const state = advanceQuoteLiveProof(
    createQuoteLiveProofState(),
    tick(10_000),
    REQUESTED,
    STALE_AFTER_MS,
  ).state;

  assert.equal(hasFreshAcceptedQuoteLiveProof(state, 10_250, STALE_AFTER_MS), true);
  assert.equal(hasFreshSustainedQuoteLiveProof(state, 10_250, STALE_AFTER_MS), false);
  assert.equal(hasFreshAcceptedQuoteLiveProof(state, 25_001, STALE_AFTER_MS), false);
});

// After a long gap the old live state is not revived; the next tick starts counting again from
// one.
test('a stale gap starts a new proof window instead of reviving old LIVE state', () => {
  let state = createQuoteLiveProofState();
  state = advanceQuoteLiveProof(state, tick(10_000), REQUESTED, STALE_AFTER_MS).state;
  state = advanceQuoteLiveProof(state, tick(11_000), REQUESTED, STALE_AFTER_MS).state;
  state = advanceQuoteLiveProof(state, tick(13_000), REQUESTED, STALE_AFTER_MS).state;
  assert.equal(state.sustained, true);
  assert.equal(hasFreshSustainedQuoteLiveProof(state, 28_001, STALE_AFTER_MS), false);

  state = advanceQuoteLiveProof(state, tick(28_001), REQUESTED, STALE_AFTER_MS).state;
  assert.deepEqual(state, {
    qualifyingTickCount: 1,
    firstQualifyingTickAt: 28_001,
    lastQualifyingTickAt: 28_001,
    sustained: false,
  });
});

// =============================================================================
// FILE: quoteSnapshotContinuity.test.ts
//
// What this test file protects:
// The "last price" memory used when the login token is renewed (quoteSnapshotContinuity). After a
// renewal in the same session, the last real price may stay on screen, but marked stale and not
// tradable until a new tick arrives. After an account switch, logout or reset, nothing is kept.
//
// How it checks: it runs the real memory class and helpers with a sample EURUSD price (bid = sell
// price, ask = buy price) and a sample session scope, and also asks the real trade-permission
// check whether the kept price may be traded.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveQuoteActionAvailability } from '../../market/quoteIntegrity';
import { applyLiveQuoteTickToSnapshot, type LiveQuoteSnapshot } from './liveQuoteSnapshot';
import { markQuoteSnapshotUnavailable, QuoteSnapshotContinuity } from './quoteSnapshotContinuity';

// A fixed time, a sample live price and a sample session scope (session key plus token key).
const now = 1_800_000_000_000;

const quote: LiveQuoteSnapshot = {
  symbol: 'EURUSD.PRO', bid: 1.12, ask: 1.1202, digits: 5,
  transport: 'websocket', stale: false, tradable: true, degraded: false,
  lastReceivedAt: now, lastTickAt: now, feedTickAt: now, updateSeq: 17,
};

const scope = { sessionKey: 'broker:account:activation-1', credentialKey: 'token-1' };

// With a new token in the same session, the same prices and times come back, but marked stale, not
// tradable and degraded, and trading is blocked. A fresh tick makes the price normal again.
test('same-session token rotation retains actual prices but rejects execution until a new tick', () => {
  const cache = new QuoteSnapshotContinuity();
  cache.retain(scope, quote.symbol, quote);
  assert.equal(cache.read(scope, quote.symbol), quote);
  const rotated = { ...scope, credentialKey: 'token-2' };
  const retained = cache.read(rotated, quote.symbol)!;
  assert.equal(retained.bid, quote.bid);
  assert.equal(retained.ask, quote.ask);
  assert.equal(retained.lastReceivedAt, now);
  assert.equal(retained.feedTickAt, now);
  assert.equal(retained.updateSeq, 17);
  assert.equal(retained.stale, true);
  assert.equal(retained.tradable, false);
  assert.equal(retained.degraded, true);
  assert.equal(resolveQuoteActionAvailability(retained, now).allowed, false);

  // A new live tick arrives after the renewal and is stored for the new token.
  const fresh = applyLiveQuoteTickToSnapshot(quote.symbol, retained, {
    symbol: quote.symbol, bid: 1.13, ask: 1.1302, transport: 'websocket',
    tradable: true, stale: false, degraded: false, timestamp: now + 1,
    feedTickAt: now + 1, receivedAt: now + 1,
  }, 18)!;

  cache.retain(rotated, quote.symbol, fresh);
  assert.equal(cache.read(rotated, quote.symbol), fresh);
  assert.equal(fresh.bid, 1.13);
  assert.equal(fresh.stale, false);
});

// Reading with a different session, with an empty (logged-out) scope, or after a reset gives
// nothing, and also deletes the old price.
test('broker/account activation changes, logout, and explicit reset discard retained prices', () => {
  const cache = new QuoteSnapshotContinuity();
  cache.retain(scope, quote.symbol, quote);
  assert.equal(cache.read({ ...scope, sessionKey: 'another-activation' }, quote.symbol), undefined);
  assert.equal(cache.read(scope, quote.symbol), undefined);
  cache.retain(scope, quote.symbol, quote);
  assert.equal(cache.read({ sessionKey: '', credentialKey: '' }, quote.symbol), undefined);
  assert.equal(cache.read(scope, quote.symbol), undefined);
  cache.retain(scope, quote.symbol, quote);
  cache.clear();
  assert.equal(cache.read(scope, quote.symbol), undefined);
});

// A missing price, a broken bid, a zero bid or an ask below the bid never replaces a good stored
// price, and similar symbol names never share a price.
test('invalid quote values cannot replace the retained valid price and exact symbols remain separate', () => {
  const cache = new QuoteSnapshotContinuity();
  cache.retain(scope, quote.symbol, quote);
  for (const invalid of [undefined, { ...quote, bid: Number.NaN }, { ...quote, bid: 0 }, { ...quote, ask: 1 }]) {
    cache.retain(scope, quote.symbol, invalid);
    assert.equal(cache.read(scope, quote.symbol), quote);
  }

  assert.equal(cache.read(scope, 'EURUSD'), undefined);
  assert.equal(cache.read(scope, 'EURUSD.PRO.A'), undefined);
});

// Marking a price unavailable only changes its three flags (stale, not tradable, degraded); prices
// and times stay, the original object is not changed, and trading is blocked.
test('an unavailable update changes flags without manufacturing or erasing any price or timestamp', () => {
  assert.equal(markQuoteSnapshotUnavailable(undefined), undefined);
  const retained = markQuoteSnapshotUnavailable(quote)!;
  assert.deepEqual(retained, { ...quote, stale: true, tradable: false, degraded: true });
  assert.equal(resolveQuoteActionAvailability(retained, now).allowed, false);
  assert.equal(quote.stale, false);
});

// =============================================================================
// FILE: liveQuoteSnapshot.test.ts
//
// What this test file protects:
// How one live price record ("snapshot") of a symbol is built and updated from price ticks
// (liveQuoteSnapshot). A tick is one price update from the server with bid (sell price) and ask
// (buy price). The snapshot also keeps the spread (ask minus bid, in points), daily change, volume
// and timing.
//
// The main rules: never show a made-up price, change percent or volume; only use what the server
// sent; mark when the price really moved; ignore ticks for a different instrument.
//
// How it checks: it runs the real functions with hand-made ticks and compares the resulting
// snapshots.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyLiveQuoteTickToSnapshot,
  buildInitialLiveQuoteSnapshot,
  hasDisplayableLiveQuotePrice,
  hasFreshLiveQuote,
} from './liveQuoteSnapshot';

// Without a server price there is no snapshot at all. With one, the snapshot holds exactly that
// price, 5 decimals for EURUSD and a spread of 20 points.
test('initial snapshot never injects a mock/spec price', () => {
  assert.equal(buildInitialLiveQuoteSnapshot('EURUSD'), undefined);
  assert.deepEqual(
    buildInitialLiveQuoteSnapshot('EURUSD', { bid: 1.1, ask: 1.1002 }),
    { symbol: 'EURUSD', bid: 1.1, ask: 1.1002, digits: 5, spread: 20, volume: undefined, volumeSource: undefined },
  );
});

// A price first loaded by a one-off server request may be marked "not tradable". A live tick from
// the price connection (websocket) replaces that, so the price becomes tradable again.
test('a websocket tick replaces REST non-tradable provenance instead of carrying it forward', () => {
  const previous = buildInitialLiveQuoteSnapshot('EURUSD', {
    bid: 1.1,
    ask: 1.1002,
    transport: 'rest_snapshot',
    tradable: false,
    degraded: true,
  });

  const next = applyLiveQuoteTickToSnapshot('EURUSD', previous, {
    symbol: 'EURUSD',
    bid: 1.1001,
    ask: 1.1003,
    transport: 'websocket',
    tradable: true,
    timestamp: 1_777_410_001,
    receivedAt: 1_777_410_003_000,
  }, 1);

  assert.equal(next?.transport, 'websocket');
  assert.equal(next?.tradable, true);
  assert.equal(next?.degraded, undefined);
});

// The daily change percent comes only from the server. A value of 0 is kept as 0; a missing value
// stays missing (it is not worked out from the previous close).
test('live quote snapshots use only backend change percent, including explicit zero', () => {
  const explicit = applyLiveQuoteTickToSnapshot('EURUSD', undefined, {
    symbol: 'EURUSD',
    bid: 1.09,
    ask: 1.0902,
    changePct: -1.25,
    previousClose: 1.1,
    timestamp: 1_777_410_001,
    receivedAt: 1_777_410_001_000,
  }, 1);

  const zero = applyLiveQuoteTickToSnapshot('GBPUSD', undefined, {
    symbol: 'GBPUSD',
    bid: 1.25,
    ask: 1.2502,
    changePct: 0,
    previousClose: 1.2,
    timestamp: 1_777_410_002,
    receivedAt: 1_777_410_002_000,
  }, 2);

  const missing = applyLiveQuoteTickToSnapshot('XAUUSD', undefined, {
    symbol: 'XAUUSD',
    bid: 105,
    ask: 105.1,
    previousClose: 100,
    timestamp: 1_777_410_003,
    receivedAt: 1_777_410_003_000,
  }, 3);

  assert.equal(explicit?.changePct, -1.25);
  assert.equal(zero?.changePct, 0);
  assert.equal(missing?.changePct, undefined);
});

// When the server's change percent is missing or not a real number, the snapshot has no change
// percent. It does not keep the old one or calculate one; the prices themselves are still updated.
test('missing or invalid backend daily change never falls back to previous close, open or old snapshots', () => {
  const previous = buildInitialLiveQuoteSnapshot('XAUUSD', {
    bid: 100, ask: 100.1, open: 90, changePct: 42,
  });

  for (const changePct of [undefined, NaN, Infinity, -Infinity]) {
    const next = applyLiveQuoteTickToSnapshot('XAUUSD', previous, {
      symbol: 'XAUUSD', bid: 105, ask: 105.1,
      previousClose: 100, dailyOpen: 95, open: 90, changePct,
      receivedAt: 1_777_410_001_000, timestamp: 1_777_410_001_000,
    }, 1);

    assert.ok(next);
    assert.equal(next.changePct, undefined);
    assert.equal(next.bid, 105);
    assert.equal(next.ask, 105.1);
  }
});

// A repeated tick with the same prices still counts as "received now" (so the price stays fresh),
// but the "price last changed" time stays the same.
test('applyLiveQuoteTickToSnapshot refreshes duplicate backend snapshots', () => {
  const first = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    undefined,
    {
      symbol: 'EURUSD',
      bid: 1.17121,
      ask: 1.17141,
      dailyOpen: 1.17223,
      previousClose: 1.17204,
      high: 1.17269,
      low: 1.16773,
      timestamp: 1777409940,
      feedTickAt: 1777409940000,
      receivedAt: 1777410000000,
    },
    1,
    1777410000000,
  );

  assert.ok(first);
  assert.equal(first.bid, 1.17121);
  assert.equal(first.ask, 1.17141);
  assert.equal(first.high, 1.17269);
  assert.equal(first.low, 1.16773);
  assert.equal(first.lastReceivedAt, 1777410000000);
  assert.equal(first.lastPriceChangedAt, 1777410000000);
  assert.equal(first.updateSeq, 1);
  assert.equal(hasFreshLiveQuote(first, 1777410001000), true);

  // The same prices again, received two seconds later.
  const duplicate = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    first,
    {
      symbol: 'EURUSD',
      bid: 1.17121,
      ask: 1.17141,
      timestamp: 1777409940,
      feedTickAt: 1777409940000,
      receivedAt: 1777410002000,
    },
    2,
    1777410002000,
  );

  assert.ok(duplicate);
  assert.equal(duplicate.bid, 1.17121);
  assert.equal(duplicate.ask, 1.17141);
  assert.equal(duplicate.lastReceivedAt, 1777410002000);
  assert.equal(duplicate.lastPriceChangedAt, 1777410000000);
  assert.equal(duplicate.updateSeq, 2);
});

// When the price moves, the old bid and ask are kept (used to color the row up or down) and the
// "price changed" time is updated. The symbol name is stored in upper case.
test('applyLiveQuoteTickToSnapshot tracks previous bid ask on real price movement', () => {
  const first = applyLiveQuoteTickToSnapshot(
    'GBPUSD.c',
    undefined,
    {
      symbol: 'GBPUSD.c',
      bid: 1.35155,
      ask: 1.35193,
      timestamp: 1777409999,
      receivedAt: 1777410000000,
    },
    1,
  );

  // A second tick with different prices.
  const moved = applyLiveQuoteTickToSnapshot(
    'GBPUSD.c',
    first,
    {
      symbol: 'GBPUSD.c',
      bid: 1.3517,
      ask: 1.352,
      timestamp: 1777410001,
      receivedAt: 1777410003000,
    },
    2,
  );

  assert.ok(moved);
  assert.equal(moved.symbol, 'GBPUSD.C');
  assert.equal(moved.prevBid, 1.35155);
  assert.equal(moved.prevAsk, 1.35193);
  assert.equal(moved.lastPriceChangedAt, 1777410003000);

  // A tick for a similar but different broker symbol (no ".c" ending) is ignored; the snapshot is
  // returned unchanged.
  const differentBrokerInstrument = applyLiveQuoteTickToSnapshot(
    'GBPUSD.c',
    moved,
    {
      symbol: 'GBPUSD',
      bid: 1.36,
      ask: 1.3602,
      timestamp: 1777410002,
      receivedAt: 1777410004000,
    },
    3,
  );

  assert.equal(differentBrokerInstrument, moved);
});

// The spread is worked out from the shown bid and ask (20 points for EURUSD, 23 for gold), not
// taken from the server's spread field.
test('applyLiveQuoteTickToSnapshot derives spread from displayed bid ask instead of feed spread', () => {
  const eurusd = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    undefined,
    {
      symbol: 'EURUSD',
      bid: 1.16345,
      ask: 1.16365,
      spread: 0,
      digits: 5,
      timestamp: 1777410001,
      receivedAt: 1777410003000,
    },
    1,
  );

  const xauusd = applyLiveQuoteTickToSnapshot(
    'XAUUSD',
    undefined,
    {
      symbol: 'XAUUSD',
      bid: 4475.11,
      ask: 4475.34,
      spread: 0.2,
      digits: 2,
      timestamp: 1777410001,
      receivedAt: 1777410003000,
    },
    2,
  );

  assert.equal(eurusd?.spread, 20);
  assert.equal(xauusd?.spread, 23);
});

// No volume from the server means no volume shown. A server volume, even 0, is used and marked as
// coming from the server, and it is kept when later ticks do not include volume.
test('applyLiveQuoteTickToSnapshot uses backend volume only and does not invent mock volume', () => {
  const withoutBackendVolume = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    undefined,
    {
      symbol: 'EURUSD',
      bid: 1.16345,
      ask: 1.16365,
      digits: 5,
      timestamp: 1777410001,
      receivedAt: 1777410003000,
    },
    1,
  );

  assert.equal(withoutBackendVolume?.volume, undefined);
  assert.equal(withoutBackendVolume?.volumeSource, undefined);

  // Next tick carries a server volume of 0.
  const withBackendVolume = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    withoutBackendVolume,
    {
      symbol: 'EURUSD',
      bid: 1.16346,
      ask: 1.16366,
      volume: 0,
      digits: 5,
      timestamp: 1777410002,
      receivedAt: 1777410004000,
    },
    2,
  );

  assert.equal(withBackendVolume?.volume, 0);
  assert.equal(withBackendVolume?.volumeSource, 'backend');

  // Third tick has no volume: the last server volume is kept.
  const carriedBackendVolume = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    withBackendVolume,
    {
      symbol: 'EURUSD',
      bid: 1.16347,
      ask: 1.16367,
      digits: 5,
      timestamp: 1777410003,
      receivedAt: 1777410005000,
    },
    3,
  );

  assert.equal(carriedBackendVolume?.volume, 0);
  assert.equal(carriedBackendVolume?.volumeSource, 'backend');

  // Tick carrying tickVolume and realVolume preserves both across subsequent ticks omitting them.
  const withSplitVolumes = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    carriedBackendVolume,
    {
      symbol: 'EURUSD',
      bid: 1.16348,
      ask: 1.16368,
      volume: 420,
      tickVolume: 420,
      realVolume: 18500,
      digits: 5,
      timestamp: 1777410004,
      receivedAt: 1777410006000,
    },
    4,
  );

  assert.equal(withSplitVolumes?.volume, 420);
  assert.equal(withSplitVolumes?.tickVolume, 420);
  assert.equal(withSplitVolumes?.realVolume, 18500);

  const carriedSplitVolumes = applyLiveQuoteTickToSnapshot(
    'EURUSD',
    withSplitVolumes,
    {
      symbol: 'EURUSD',
      bid: 1.16349,
      ask: 1.16369,
      digits: 5,
      timestamp: 1777410005,
      receivedAt: 1777410007000,
    },
    5,
  );

  assert.equal(carriedSplitVolumes?.volume, 420);
  assert.equal(carriedSplitVolumes?.tickVolume, 420);
  assert.equal(carriedSplitVolumes?.realVolume, 18500);
});

// A price received 46 seconds ago is no longer "fresh", but it can still be shown on screen.
test('hasDisplayableLiveQuotePrice keeps stale snapshots renderable when prices exist', () => {
  const staleNow = 1777410100000;
  const staleSnapshot = {
    symbol: 'XAUUSD',
    bid: 3358.14,
    ask: 3358.55,
    lastReceivedAt: staleNow - 46_000,
  };

  assert.equal(hasFreshLiveQuote(staleSnapshot, staleNow), false);
  assert.equal(hasDisplayableLiveQuotePrice(staleSnapshot), true);
});

// Nothing to show when there is no snapshot, no ask price, or an ask that is not a real number.
test('hasDisplayableLiveQuotePrice rejects snapshots without valid bid ask prices', () => {
  assert.equal(hasDisplayableLiveQuotePrice(undefined), false);
  assert.equal(hasDisplayableLiveQuotePrice({ symbol: 'EURUSD', bid: 1.17121 }), false);
  assert.equal(hasDisplayableLiveQuotePrice({ symbol: 'EURUSD', bid: 1.17121, ask: Number.NaN }), false);
});

/**
 * ============================================================================
 * TEST FILE: flushPipeline.test.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the flush pipeline: the code that writes waiting prices into
 *   the app's price store in one go. The tests prove that:
 *     - a big burst of prices gives ONE store update with the newest price
 *       of each symbol;
 *     - broken prices do not change the store and wake up no screen;
 *     - a lost screen frame is covered by the backup timer, and a late frame
 *       from a cancelled flush cannot write early;
 *     - digits, spread and volume are worked out the right way;
 *     - no made-up (test or default) fields are added;
 *     - prices from an old login session are thrown away.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects
 *   - a text after the two values is the message shown when the check fails
 *   - "flush state" is a small object with the same fields the live price
 *     socket has (planned flag, frame id, timer, waiting list)
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The app's price store, which the flush writes into.
import { useTradingState } from '../../../state/tradingState.ts';

// The three flush helpers under test, and the shape of their state.
import {
  cancelFlush,
  flushUpdates,
  resolveNativeQuoteFlushIntervalMs,
  scheduleFlush,
  type FlushPipelineState,
} from './flushPipeline.ts';
import { __resetDevicePerformanceTierForTests } from '../../../utils/devicePerformanceTier.ts';
import { __resetMemoryPressureForTests, dispatchMemoryPressureTrim } from '../../../utils/memoryPressure.ts';

// Helper: empties the price store, so every test starts from the same place.
const resetTradingState = () => {
  useTradingState.setState({
    quotes: {},
    tickCount: 0,
    account: null,
    candles: {},
  });
};

// RULE: 10,000 prices for 100 symbols give one store update with the newest
// price of each symbol. A repeat of the same price still updates the
// "received" time (the feed is alive), but not the "price changed" time.
test('10,000 burst ticks publish one latest snapshot per symbol and preserve heartbeat freshness', () => {
  resetTradingState();

  // A fresh flush state with an empty waiting list.
  const state: FlushPipelineState = {
    flushScheduled: false, flushAnimationFrame: null, flushTimer: null, pendingUpdates: new Map(),
  };

  // Count how many times the store tells its readers "something changed".
  let notifications = 0;
  const unsubscribe = useTradingState.subscribe(() => notifications++);
  try {
    // Put 10,000 prices into the waiting list for 100 symbols (S0 to S99).
    // A later price of the same symbol replaces the earlier one.
    for (let index = 0; index < 10_000; index++) {
      state.pendingUpdates.set(`S${index % 100}`, { bid: index + 1, ask: index + 2, lastReceivedAt: 1_800_000_000_000 + index });
    }

    // Only 100 entries wait: one per symbol.
    assert.equal(state.pendingUpdates.size, 100);

    // Write them all.
    flushUpdates(state);

    // One single store update.
    assert.equal(notifications, 1);

    // S99 shows its newest price (the very last one put in).
    assert.equal(useTradingState.getState().quotes.S99.bid, 10_000);

    // The tick counter grew by the number of symbols written.
    assert.equal(useTradingState.getState().tickCount, 100);

    // Keep the S99 entry as it is now, to compare with later.
    const previous = useTradingState.getState().quotes.S99;

    // The same price again, received 20 seconds later.
    state.pendingUpdates.set('S99', { bid: 10_000, ask: 10_001, lastReceivedAt: 1_800_000_020_000 });
    flushUpdates(state);

    // The store still updates, so screens see that the feed is alive.
    assert.equal(notifications, 2, 'unchanged prices still refresh feed freshness');

    // The received time moved forward ...
    assert.equal(useTradingState.getState().quotes.S99.lastReceivedAt, 1_800_000_020_000);

    // ... but the "price changed" time did not, because the price is the same.
    assert.equal(useTradingState.getState().quotes.S99.lastPriceChangedAt, previous.lastPriceChangedAt);

    // The old entry object was not edited; a new object was made instead.
    assert.equal(previous.lastReceivedAt, 1_800_000_009_999, 'old snapshots remain immutable');
  } finally { unsubscribe(); }
});

// RULE: a batch with only broken prices (bid not a number, or ask below bid)
// keeps the very same store state and wakes up no screen.
test('invalid quote batches preserve store identity without notifying every screen', () => {
  resetTradingState();

  // The store state before the flush.
  const previous = useTradingState.getState();

  // Count store updates.
  let notifications = 0;
  const unsubscribe = useTradingState.subscribe(() => notifications++);
  try {
    // Flush two broken prices.
    flushUpdates({
      flushScheduled: false, flushAnimationFrame: null, flushTimer: null,
      pendingUpdates: new Map([['EURUSD', { bid: NaN, ask: 2 }], ['BTCUSD', { bid: 3, ask: 2 }]]),
    });

    // The store state is the exact same object as before.
    assert.equal(useTradingState.getState(), previous);

    // No screen was told about a change.
    assert.equal(notifications, 0);
  } finally { unsubscribe(); }
});

// RULE: if the screen frame never comes, the backup timer writes the prices.
// After a cancel, a late frame from the old plan cannot write; only the
// frame of the new plan can.
test('quote flush recovers lost frames and ignores late frames from cancelled work', async () => {
  resetTradingState();

  // Keep the real frame helpers, to put them back at the end.
  const originalFrame = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;

  // A fake frame helper: it only stores the callbacks. The test runs them
  // by hand, when it wants to.
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };

  // Retain cancelled callbacks deliberately, as a native callback may already be queued.
  globalThis.cancelAnimationFrame = () => {};

  // A fresh flush state.
  const state: FlushPipelineState = {
    flushScheduled: false, flushAnimationFrame: null, flushTimer: null, pendingUpdates: new Map(),
  };

  try {
    // One price waits and a flush is planned.
    state.pendingUpdates.set('EURUSD', { bid: 1, ask: 2 });
    scheduleFlush(state);

    // Do not run the frame. Wait longer than the 100 ms backup timer.
    await new Promise(resolve => setTimeout(resolve, 130));

    // The backup timer wrote the price, and the plan is finished.
    assert.equal(useTradingState.getState().quotes.EURUSD.bid, 1);
    assert.equal(state.flushScheduled, false);

    // Now the late frame runs. It must do nothing: no second write.
    frames[0](0);
    assert.equal(useTradingState.getState().tickCount, 1);

    // Plan a flush for bid 2, cancel it, then plan a new flush for bid 3.
    state.pendingUpdates.set('EURUSD', { bid: 2, ask: 3 });
    scheduleFlush(state);
    cancelFlush(state);
    state.pendingUpdates.set('EURUSD', { bid: 3, ask: 4 });
    scheduleFlush(state);

    // The frame of the cancelled plan runs late. It must not write.
    frames[1](0);
    assert.equal(useTradingState.getState().quotes.EURUSD.bid, 1, 'an old frame cannot commit a new generation early');

    // The new plan is still waiting.
    assert.equal(state.flushScheduled, true);

    // The frame of the new plan runs: bid 3 is written and the list is empty.
    frames[2](0);
    assert.equal(useTradingState.getState().quotes.EURUSD.bid, 3);
    assert.equal(state.pendingUpdates.size, 0);

    // Wait past the backup timer: it must not write a second time.
    await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(useTradingState.getState().tickCount, 2);
  } finally {
    // Clean up: stop any plan and put the real frame helpers back.
    cancelFlush(state);
    globalThis.requestAnimationFrame = originalFrame;
    globalThis.cancelAnimationFrame = originalCancel;
  }
});

// RULE: when the server sends a new number of digits, it replaces the number
// the store had before (here 2 digits become 8 for a crypto price).
test('batched quote flush lets backend digits correct stale cached precision', () => {
  resetTradingState();

  // The store already has BTCUSD with 2 digits.
  useTradingState.getState().setQuote('BTCUSD', {
    bid: 65000.12,
    ask: 65001.12,
    digits: 2,
    digitsSource: 'backend',
  });

  // A new price with 8 digits waits.
  const flushState: FlushPipelineState = {
    flushScheduled: false,
    flushAnimationFrame: null,
    flushTimer: null,
    pendingUpdates: new Map([
      [
        'BTCUSD',
        {
          bid: 65000.12345678,
          ask: 65001.12345678,
          digits: 8,
        },
      ],
    ]),
  };

  // Write it.
  flushUpdates(flushState);

  // The store now has 8 digits, marked as coming from the server.
  const quote = useTradingState.getState().quotes.BTCUSD;
  assert.equal(quote.digits, 8);
  assert.equal(quote.digitsSource, 'backend');
});

// RULE: the spread is always worked out again from bid and ask. Volume is
// shown only when the server sent it, and an older server volume is kept
// when a later price comes without one.
test('batched quote flush recalculates spread and keeps volume backend-owned', () => {
  resetTradingState();

  // First price: the server says spread 0, and sends no volume.
  const flushState: FlushPipelineState = {
    flushScheduled: false,
    flushAnimationFrame: null,
    flushTimer: null,
    pendingUpdates: new Map([
      [
        'EURUSD',
        {
          bid: 1.16345,
          ask: 1.16365,
          spread: 0,
          digits: 5,
        },
      ],
    ]),
  };

  flushUpdates(flushState);

  // The spread is worked out: 20 points. No volume was invented.
  let quote = useTradingState.getState().quotes.EURUSD;
  assert.equal(quote.spread, 20);
  assert.equal(quote.volume, undefined);
  assert.equal(quote.volumeSource, undefined);

  // Second price: now with a volume from the server.
  flushState.pendingUpdates = new Map([
    [
      'EURUSD',
      {
        bid: 1.16346,
        ask: 1.16366,
        digits: 5,
        volume: 4407,
      },
    ],
  ]);

  flushUpdates(flushState);

  // The volume is stored and marked as coming from the server.
  quote = useTradingState.getState().quotes.EURUSD;
  assert.equal(quote.spread, 20);
  assert.equal(quote.volume, 4407);
  assert.equal(quote.volumeSource, 'backend');

  // Third price: no volume this time.
  flushState.pendingUpdates = new Map([
    [
      'EURUSD',
      {
        bid: 1.16347,
        ask: 1.16367,
        digits: 5,
      },
    ],
  ]);

  flushUpdates(flushState);

  // The older server volume is kept.
  quote = useTradingState.getState().quotes.EURUSD;
  assert.equal(quote.volume, 4407);
  assert.equal(quote.volumeSource, 'backend');
});

// RULE: without digits from the server, EURUSD gets 5 digits, and a raw spread
// in price units (0.00015) is shown as 15 points.
test('batched EURUSD feed without digits converts raw spread to display points', () => {
  resetTradingState();

  // A price with a raw spread and no digits.
  flushUpdates({
    flushScheduled: false,
    flushAnimationFrame: null,
    flushTimer: null,
    pendingUpdates: new Map([['EURUSD', {
      bid: 1.13736,
      ask: 1.13751,
      spread: 0.00015,
    }]]),
  });

  // 5 digits were worked out, and the spread is 15 points.
  const quote = useTradingState.getState().quotes.EURUSD;
  assert.equal(quote.digits, 5);
  assert.equal(quote.spread, 15);
});

// RULE: the flush keeps the fields the server sent, and never adds made-up
// symbol facts (contract size, swap) or a made-up day high or low.
test('batched quote flush never injects static mock/spec fields', () => {
  resetTradingState();

  // A price with only bid, ask, transport and tradable.
  const flushState: FlushPipelineState = {
    flushScheduled: false,
    flushAnimationFrame: null,
    flushTimer: null,
    pendingUpdates: new Map([['EURUSD', {
      bid: 1.1,
      ask: 1.1002,
      transport: 'websocket',
      tradable: true,
    }]]),
  };

  flushUpdates(flushState);

  // The server fields are kept ...
  const quote = useTradingState.getState().quotes.EURUSD;
  assert.equal(quote.transport, 'websocket');
  assert.equal(quote.tradable, true);

  // ... and nothing else was invented.
  assert.equal(quote.contractSize, undefined);
  assert.equal(quote.swapLong, undefined);
  assert.equal(quote.high, undefined);
  assert.equal(quote.low, undefined);
});

// RULE: when the login session changed (the "may we write?" check says no),
// waiting prices are thrown away and the store stays empty.
test('batched quote flush discards a queued old-epoch update', () => {
  resetTradingState();

  // The check always says "no": these prices belong to an old session.
  const flushState: FlushPipelineState = {
    flushScheduled: false,
    flushAnimationFrame: null,
    flushTimer: null,
    canCommitPendingUpdates: () => false,
    pendingUpdates: new Map([['EURUSD', {
      bid: 1.1,
      ask: 1.1002,
      transport: 'websocket',
      tradable: true,
    }]]),
  };

  flushUpdates(flushState);

  // Nothing reached the store, and the waiting list is empty.
  assert.deepEqual(useTradingState.getState().quotes, {});
  assert.equal(flushState.pendingUpdates.size, 0);
});

// RULE: when a symbol was previously seeded by a non-tradable REST snapshot or
// marked unavailable on disconnect, a subsequent live WebSocket tick omitting
// optional status flags must clear stale/degraded/tradable/marketState/ageMs so
// Buy & Sell buttons never stay disabled while live prices stream.
test('batched live websocket tick clears poisoned stale/REST flags when optional fields are omitted', () => {
  resetTradingState();
  const now = 1_800_000_000_000;

  useTradingState.getState().setQuote('EURUSD', {
    bid: 1.085,
    ask: 1.0852,
    transport: 'rest_snapshot',
    stale: true,
    tradable: false,
    degraded: true,
    degradationReason: 'missing_ask',
    marketState: 'delayed',
    ageMs: 30_000,
    ageSec: 30,
    lastReceivedAt: now - 4_000,
  });

  const flushState: FlushPipelineState = {
    flushScheduled: false,
    flushAnimationFrame: null,
    flushTimer: null,
    pendingUpdates: new Map([
      [
        'EURUSD',
        {
          bid: 1.0855,
          ask: 1.0857,
          transport: 'websocket',
          lastReceivedAt: now,
          feedTickAt: now,
        },
      ],
    ]),
  };

  flushUpdates(flushState);

  const live = useTradingState.getState().quotes.EURUSD;
  assert.equal(live.bid, 1.0855);
  assert.equal(live.ask, 1.0857);
  assert.equal(live.transport, 'websocket');
  assert.equal(live.stale, undefined);
  assert.equal(live.tradable, undefined);
  assert.equal(live.degraded, undefined);
  assert.equal(live.degradationReason, undefined);
  assert.equal(live.marketState, undefined);
  assert.equal(live.ageMs, undefined);
  assert.equal(live.ageSec, undefined);
});

// RULE: native mobile flush cadence steps down from 33ms (~30Hz) to 50ms (~20Hz)
// whenever device memory conservation is active (matching guest mode).
test('native quote flush interval honors shouldConserveDeviceMemory (50ms vs 33ms)', () => {
  __resetMemoryPressureForTests();
  __resetDevicePerformanceTierForTests(false);
  try {
    assert.equal(resolveNativeQuoteFlushIntervalMs(true, false), 33);
    assert.equal(resolveNativeQuoteFlushIntervalMs(false, false), 33);
    assert.equal(resolveNativeQuoteFlushIntervalMs(true, true), 50);
    assert.equal(resolveNativeQuoteFlushIntervalMs(false, true), 50);

    // Default uses live shouldConserveDeviceMemory(): 33ms normally, 50ms after memoryWarning.
    assert.equal(resolveNativeQuoteFlushIntervalMs(true), 33);
    assert.equal(resolveNativeQuoteFlushIntervalMs(false), 33);
    dispatchMemoryPressureTrim('memoryWarning');
    assert.equal(resolveNativeQuoteFlushIntervalMs(true), 50);
    assert.equal(resolveNativeQuoteFlushIntervalMs(false), 50);
  } finally {
    __resetDevicePerformanceTierForTests(null);
    __resetMemoryPressureForTests();
  }
});

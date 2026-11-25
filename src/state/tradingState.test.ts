// ============================================================================
// FILE: src/state/tradingState.test.ts
// WHAT THIS FILE DOES:
//   Unit tests for `src/state/tradingState.ts` verifying account summary
//   referential stability on unchanged fields, connection interruption quote
//   degradation (`markQuoteMarketDataUnavailable`), backend digits precision
//   updates, spread-in-points calculation, rejection of price-less quote patches,
//   and atomic vs. quote-only market data resets.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

// Import the trading state store and public coordinator helpers under test.
import {
  markQuoteMarketDataUnavailable,
  resetQuoteMarketData,
  resetSessionMarketData,
  useTradingState,
} from './tradingState.ts';

// Helper to reset `useTradingState` to a clean baseline before each test case.
const resetTradingState = () => {
  useTradingState.setState({
    quotes: {},
    tickCount: 0,
    account: null,
    candles: {},
  });
};

// Verify that calling `setAccount` with identical metric values returns the exact same state reference and fires zero subscriber notifications.
test('unchanged account metrics do not rerender account subscribers', () => {
  resetTradingState();

  // Seed initial account summary snapshot.
  const data = { balance: 1000, currency: 'USD', floating: 10, equity: 1010, margin: 0, freeMargin: 1010, marginLevel: 0 };
  useTradingState.getState().setAccount(data);
  const before = useTradingState.getState().account;
  let notifications = 0;

  // Count Zustand store notifications.
  const unsubscribe = useTradingState.subscribe(() => notifications++);
  try {
    // Dispatch 1,000 redundant partial updates with identical `balance` and `floating` values.
    for (let index = 0; index < 1000; index++) useTradingState.getState().setAccount({ balance: 1000, floating: 10 });
    assert.equal(notifications, 0);
    assert.equal(useTradingState.getState().account, before);

    // Dispatch a real change to `floating` and verify subscribers are notified exactly once while preserving `currency`.
    useTradingState.getState().setAccount({ floating: 11 });
    assert.equal(notifications, 1);
    assert.equal(useTradingState.getState().account?.currency, 'USD');
  } finally { unsubscribe(); }
});

// Verify that `markQuoteMarketDataUnavailable` retains last-known prices and timestamps while flipping `stale: true, tradable: false, degraded: true`.
test('connection interruption retains prices and original freshness while disabling execution', () => {
  resetTradingState();

  // Seed two live tradable quotes (`EURUSD.PRO` and `EURUSD`).
  const quote = { symbol: 'EURUSD.PRO', bid: 1.2, ask: 1.3, stale: false, tradable: true,
    degraded: false, feedTickAt: 1800000000000, lastReceivedAt: 1800000000001, lastPriceChangedAt: 1800000000001 } as any;
  const other = { ...quote, symbol: 'EURUSD' };
  useTradingState.setState({ quotes: { 'EURUSD.PRO': quote, EURUSD: other }, tickCount: 7 });

  // Mark only `EURUSD.pro` (case-insensitive) as unavailable.
  markQuoteMarketDataUnavailable('EURUSD.pro');
  const retained = useTradingState.getState().quotes['EURUSD.PRO'];

  // Verify `EURUSD.PRO` keeps its bid/ask/timestamps but becomes stale, non-tradable, and degraded.
  assert.deepEqual(retained, { ...quote, stale: true, tradable: false, degraded: true });

  // Verify `EURUSD` and `tickCount` were untouched.
  assert.strictEqual(useTradingState.getState().quotes.EURUSD, other);
  assert.equal(useTradingState.getState().tickCount, 7);

  // Calling `markQuoteMarketDataUnavailable` again on an already-degraded symbol must be a no-op preserving object identity.
  markQuoteMarketDataUnavailable('EURUSD.pro');
  assert.strictEqual(useTradingState.getState().quotes['EURUSD.PRO'], retained);

  // Calling `markQuoteMarketDataUnavailable()` without arguments marks all remaining symbols non-tradable.
  markQuoteMarketDataUnavailable();
  assert.equal(useTradingState.getState().quotes.EURUSD.tradable, false);

  // Sending a fresh tick restores `tradable: true` and updates `bid`.
  useTradingState.getState().setQuote('EURUSD.pro', { bid: 1.4, ask: 1.5,
    stale: false, tradable: true, degraded: false, feedTickAt: 1800000001000 });
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO'].bid, 1.4);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO'].tradable, true);
});

// Verify that when the backend sends updated `digits` precision for an existing symbol, the stored quote updates `digits` accordingly.
test('backend quote digits replace stale cached quote precision', () => {
  resetTradingState();

  // Seed `BTCUSD` with 2 decimal digits.
  useTradingState.getState().setQuote('BTCUSD', {
    bid: 65000.12,
    ask: 65001.12,
    digits: 2,
    digitsSource: 'backend',
  });

  // Update `BTCUSD` with 8 decimal digits from the backend.
  useTradingState.getState().setQuote('BTCUSD', {
    bid: 65000.12345678,
    ask: 65001.12345678,
    digits: 8,
    digitsSource: 'backend',
  });

  // Confirm the quote now reflects `digits: 8`.
  const quote = useTradingState.getState().quotes.BTCUSD;
  assert.equal(quote.digits, 8);
  assert.equal(quote.digitsSource, 'backend');
});

// Verify that a 5-digit forex quote without explicit `digits` infers `digits: 5` and computes `spread` in integer points (15).
test('EURUSD quote without digits displays spread in points', () => {
  resetTradingState();
  useTradingState.getState().setQuote('EURUSD', {
    bid: 1.13736,
    ask: 1.13751,
    spread: 0.00015,
  });

  const quote = useTradingState.getState().quotes.EURUSD;
  assert.equal(quote.digits, 5);
  assert.equal(quote.spread, 15);
});

// Verify that a metadata/volume-only patch cannot create a new quote without finite bid/ask prices, and real quotes do not fabricate static fields.
test('new quotes require a real bid/ask and never receive static mock fields', () => {
  resetTradingState();

  // Attempting to set only `{ volume: 10 }` for an unknown symbol must be ignored.
  useTradingState.getState().setQuote('EURUSD', { volume: 10 });
  assert.equal(useTradingState.getState().quotes.EURUSD, undefined);

  // Providing valid `bid` and `ask` creates the quote entry without inventing `contractSize` or `high`.
  useTradingState.getState().setQuote('EURUSD', {
    bid: 1.1,
    ask: 1.1002,
    transport: 'websocket',
    tradable: true,
  });

  const quote = useTradingState.getState().quotes.EURUSD;
  assert.equal(quote.contractSize, undefined);
  assert.equal(quote.high, undefined);
  assert.equal(quote.transport, 'websocket');
});

// Verify that `resetSessionMarketData` clears quotes, candles, account summary, and tickCount all at once.
test('resetSessionMarketData atomically clears quote, candle, account, and tick state', () => {
  useTradingState.setState({
    quotes: { EURUSD: { symbol: 'EURUSD', bid: 1.1, ask: 1.1002 } as any },
    candles: { 'EURUSD.M1': [{ time: 1, open: 1, high: 1, low: 1, close: 1 }] as any },
    account: { balance: 10 } as any,
    tickCount: 7,
  });

  resetSessionMarketData();
  const state = useTradingState.getState();
  assert.deepEqual(state.quotes, {});
  assert.deepEqual(state.candles, {});
  assert.equal(state.account, null);
  assert.equal(state.tickCount, 0);
});

// Verify that `resetQuoteMarketData` clears `quotes` and `tickCount` while preserving `candles` and `account`.
test('full quote reset clears prices without discarding account or candle history', () => {
  const candles = [{ time: 1, open: 1, high: 1, low: 1, close: 1 }] as any;
  const account = { balance: 10 } as any;
  useTradingState.setState({
    quotes: { EURUSD: { symbol: 'EURUSD', bid: 1.1, ask: 1.1002 } as any },
    candles: { 'EURUSD.M1': candles },
    account,
    tickCount: 7,
  });

  resetQuoteMarketData();
  const state = useTradingState.getState();
  assert.deepEqual(state.quotes, {});
  assert.equal(state.tickCount, 0);
  assert.strictEqual(state.candles['EURUSD.M1'], candles);
  assert.strictEqual(state.account, account);
});

// Verify that a live websocket tick omitting optional status flags clears prior poisoned
// `stale: true, tradable: false, degraded: true, marketState: 'delayed', transport: 'rest_snapshot'`
// flags so Sell & Buy buttons re-enable immediately when live prices arrive, while volume-only
// patches preserve existing status flags.
test('live websocket tick clears prior REST/unavailable status flags even when optional flags are omitted', () => {
  resetTradingState();
  const now = 1_800_000_000_000;

  // Seed a non-tradable REST snapshot, then mark market data unavailable as happens on disconnect.
  useTradingState.getState().setQuote('XAUUSD', {
    bid: 2700.1,
    ask: 2700.4,
    transport: 'rest_snapshot',
    stale: true,
    tradable: false,
    degraded: true,
    degradationReason: 'missing_ask',
    marketState: 'delayed',
    ageMs: 45_000,
    ageSec: 45,
    lastReceivedAt: now - 5_000,
  });
  markQuoteMarketDataUnavailable('XAUUSD');

  // A volume-only patch must preserve existing unavailable flags without upgrading to live.
  useTradingState.getState().setQuote('XAUUSD', { volume: 1200 });
  const afterVolumeOnly = useTradingState.getState().quotes.XAUUSD;
  assert.equal(afterVolumeOnly.transport, 'rest_snapshot');
  assert.equal(afterVolumeOnly.tradable, false);
  assert.equal(afterVolumeOnly.stale, true);
  assert.equal(afterVolumeOnly.degraded, true);
  assert.equal(afterVolumeOnly.volume, 1200);

  // A fresh live WS tick arrives carrying only bid/ask/transport/timestamps (omitting optional flags).
  useTradingState.getState().setQuote('XAUUSD', {
    bid: 2700.5,
    ask: 2700.8,
    transport: 'websocket',
    lastReceivedAt: now,
    feedTickAt: now,
  });

  const live = useTradingState.getState().quotes.XAUUSD;
  assert.equal(live.transport, 'websocket');
  assert.equal(live.stale, undefined);
  assert.equal(live.tradable, undefined);
  assert.equal(live.degraded, undefined);
  assert.equal(live.degradationReason, undefined);
  assert.equal(live.marketState, undefined);
  assert.equal(live.ageMs, undefined);
  assert.equal(live.ageSec, undefined);
  assert.equal(live.volume, 1200);
});

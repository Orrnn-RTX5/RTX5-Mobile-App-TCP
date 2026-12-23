import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatLivePositionPnl,
  resolveLivePositionMargin,
  resolveLivePositionPnl,
  resolveLivePositionPrice,
  sumLivePositionMargin,
  sumLivePositionPnl,
} from './livePositionMetrics.ts';

test('formatLivePositionPnl shows strictly two decimal places at every value size', () => {
  assert.equal(formatLivePositionPnl(0.123456), '+0.12');
  assert.equal(formatLivePositionPnl(-1.23456), '-1.23');
  assert.equal(formatLivePositionPnl(12.3456), '+12.35');
  assert.equal(formatLivePositionPnl(123.456), '+123.46');
  assert.equal(formatLivePositionPnl(-0), '+0.00');
});

test('resolveLivePositionPrice uses bid for buys and ask for sells', () => {
  const buyPrice = resolveLivePositionPrice(
    {
      id: '1001',
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 12.5,
      swap: 0,
      openTime: '2026-04-21T10:00:00.000Z',
    },
    { bid: 1.1025, ask: 1.1027, lastReceivedAt: Date.now() },
  );

  const sellPrice = resolveLivePositionPrice(
    {
      id: '1002',
      symbol: 'EURUSD',
      side: 'sell',
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.099,
      pnl: 10,
      swap: 0,
      openTime: '2026-04-21T10:01:00.000Z',
    },
    { bid: 1.0988, ask: 1.0991, lastReceivedAt: Date.now() },
  );

  assert.equal(buyPrice, 1.1025);
  assert.equal(sellPrice, 1.0991);
});

test('resolveLivePositionPrice ignores stale quote timestamps', () => {
  const price = resolveLivePositionPrice(
    {
      id: '1003',
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 12.5,
      swap: 0,
      openTime: '2026-04-21T10:02:00.000Z',
    },
    { bid: 1.2, ask: 1.2002, lastTickAt: 1 },
  );

  assert.equal(price, 1.101);
});

test('resolveLivePositionPrice uses quotes that are received recently even when feed time is old', () => {
  const price = resolveLivePositionPrice(
    {
      id: '1004',
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 12.5,
      swap: 0,
      openTime: '2026-04-21T10:03:00.000Z',
    },
    { bid: 1.2, ask: 1.2002, lastTickAt: 1, lastReceivedAt: Date.now() },
  );

  assert.equal(price, 1.2);
});

test('resolveLivePositionPnl recalculates a buy position from live bid ticks', () => {
  const livePnl = resolveLivePositionPnl(
    {
      id: '2001',
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 12.5,
      swap: -0.25,
      commission: -0.1,
      openTime: '2026-04-21T10:00:00.000Z',
    },
    { bid: 1.102, ask: 1.10215, lastReceivedAt: Date.now() },
  );

  assert.equal(Number(livePnl.toFixed(2)), 25.35);
});

test('resolveLivePositionPnl recalculates a sell position from live ask ticks', () => {
  const livePnl = resolveLivePositionPnl(
    {
      id: '2002',
      symbol: 'GBPUSD',
      side: 'sell',
      volume: 0.2,
      openPrice: 1.29,
      currentPrice: 1.288,
      pnl: 19.4,
      swap: -0.4,
      commission: -0.2,
      openTime: '2026-04-21T10:01:00.000Z',
    },
    { bid: 1.2876, ask: 1.2875, lastReceivedAt: Date.now() },
  );

  assert.equal(Number(livePnl.toFixed(2)), 24.4);
});

test('sumLivePositionPnl aggregates recalculated row pnl values across symbols', () => {
  const total = sumLivePositionPnl(
    [
      {
        id: '3001',
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.1,
        openPrice: 1.1,
        currentPrice: 1.101,
        pnl: 12.5,
        swap: 0,
        openTime: '2026-04-21T10:00:00.000Z',
      },
      {
        id: '3002',
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.2,
        openPrice: 3245.5,
        currentPrice: 3248.1,
        pnl: 47.75,
        swap: -1.25,
        commission: -0.5,
        openTime: '2026-04-21T10:01:00.000Z',
      },
    ],
    {
      EURUSD: { bid: 1.102, ask: 1.10215, lastReceivedAt: Date.now() },
      XAUUSD: { bid: 3249.8, ask: 3250.1, lastReceivedAt: Date.now() },
    },
  );

  assert.equal(Number(total.toFixed(2)), 105.12);
});

test('crypto positions ignore an implausible backend contractSize on the quote', () => {
  // BTC contract is 1 coin; some backend quote payloads carry a generic
  // default (100), which inflated the chart's live P/L label 100x. The
  // position snapshot deliberately provides no calibration data so the
  // volume x contract fallback is exercised.
  const position = {
    id: '2167772',
    symbol: 'BTCUSD',
    side: 'buy' as const,
    volume: 0.01,
    openPrice: 64010.02,
    currentPrice: 64010.02,
    pnl: 0,
    swap: 0,
    openTime: '2026-08-05T17:34:27.000Z',
  };

  const inflated = resolveLivePositionPnl(position, {
    bid: 64338.37,
    ask: 64353.37,
    contractSize: 100,
    lastReceivedAt: Date.now(),
  });

  // (64338.37 - 64010.02) * 0.01 lots * 1 coin = +3.2835
  assert.equal(Number(inflated.toFixed(4)), 3.2835);

  // A plausible sub-unit contract size still wins (mBTC-style feeds).
  const subUnit = resolveLivePositionPnl(
    { ...position, id: '2167773' },
    { bid: 64338.37, ask: 64353.37, contractSize: 0.1, lastReceivedAt: Date.now() },
  );

  assert.equal(Number(subUnit.toFixed(5)), 0.32835);
});

test('resolveLivePositionPnl rejects stale or one-sided quotes and ignores inverted snapshot calibration', () => {
  const position = {
    id: '2167774',
    symbol: 'XAUUSD',
    side: 'buy' as const,
    volume: 0.01,
    openPrice: 2650,
    currentPrice: 2650.5,
    pnl: -0.5, // Out-of-phase snapshot sign vs currentPrice > openPrice must never invert live P/L.
    swap: 0,
    commission: 0,
    openTime: '2026-08-05T17:34:27.000Z',
  };

  // Stale quote returns snapshot P/L unchanged.
  assert.equal(resolveLivePositionPnl(position, { bid: 2660, ask: 2660.5, stale: true }), -0.5);

  // Missing buy liquidation side (bid) returns snapshot P/L unchanged.
  assert.equal(resolveLivePositionPnl(position, { ask: 2660.5 }), -0.5);

  // Fresh bid rising above openPrice moves P/L positively (falls back to volume * contractSize = 1.0).
  assert.equal(Number(resolveLivePositionPnl(position, { bid: 2652, ask: 2652.5, lastReceivedAt: Date.now() }).toFixed(2)), 2);
});

test('resolveLivePositionMargin and sumLivePositionMargin prefer backend margin and never fabricate 100:1 margin without backend leverage', () => {
  const withoutMargin = {
    id: '2167775',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 1.0,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 100,
    swap: 0,
    openTime: '2026-08-05T17:34:27.000Z',
  };
  // Without backend margin AND without backend leverage, must return 0 (never fabricate leverage=100).
  assert.equal(resolveLivePositionMargin(withoutMargin, { bid: 1.101, ask: 1.1012, lastReceivedAt: Date.now() }), 0);
  assert.equal(sumLivePositionMargin([withoutMargin], { EURUSD: { bid: 1.101, ask: 1.1012, lastReceivedAt: Date.now() } }), 0);

  // When backend leverage is explicitly supplied, estimates notional / leverage.
  assert.equal(Number(resolveLivePositionMargin(withoutMargin, { bid: 1.101, ask: 1.1012, lastReceivedAt: Date.now() }, 500).toFixed(2)), 220);

  // When backend position margin is explicitly supplied, it always wins even without leverage.
  const withBackendMargin = { ...withoutMargin, margin: 315.4 };
  assert.equal(resolveLivePositionMargin(withBackendMargin), 315.4);
  assert.equal(sumLivePositionMargin([withBackendMargin]), 315.4);
});

test('undated quotes stream live from the caller gate, explicit zero or stale timestamps never do', () => {
  const position = {
    id: 'u1',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 12.5,
    swap: 0,
    commission: 0,
    openTime: '2026-04-21T10:00:00.000Z',
  };

  // No timestamp field at all: undated quotes come from callers that already
  // gated freshness (chart overlay builder), so they stream live.
  // Calibrated factor 12.5 / 0.001 = 12,500; bid 1.105 -> 0.005 * 12,500 = 62.5.
  assert.ok(Math.abs(resolveLivePositionPnl(position, { bid: 1.105, ask: 1.1052 }) - 62.5) < 1e-6);
  assert.equal(resolveLivePositionPrice(position, { bid: 1.105, ask: 1.1052 }), 1.105);
  // Explicit zero timestamps: never live, snapshot P/L and snapshot price.
  assert.equal(resolveLivePositionPnl(position, { bid: 1.105, ask: 1.1052, lastTickAt: 0, lastReceivedAt: 0 }), 12.5);
  assert.equal(resolveLivePositionPrice(position, { bid: 1.105, ask: 1.1052, lastTickAt: 0, lastReceivedAt: 0 }), 1.101);
  // Explicit stale timestamps: never live either.
  assert.equal(resolveLivePositionPnl(position, { bid: 1.105, ask: 1.1052, lastTickAt: 1 }), 12.5);
  // A fresh alternate timestamp field wins over an explicit zero in another field.
  assert.ok(Math.abs(resolveLivePositionPnl(position, { bid: 1.105, ask: 1.1052, lastReceivedAt: 0, feedTickAt: Date.now() }) - 62.5) < 1e-6);
});

test('out-of-bounds calibration falls back to the theoretical factor', () => {
  // Stale snapshot price (delta 0.0001) paired with refreshed profit (100):
  // raw calibration would be 100 / 0.0001 = 1,000,000 vs theoretical 10,000.
  const position = {
    id: 'u2',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    contractSize: 100000,
    openPrice: 1.1,
    currentPrice: 1.1001,
    pnl: 100,
    swap: 0,
    commission: 0,
    openTime: '2026-04-21T10:00:00.000Z',
  };

  const live = resolveLivePositionPnl(
    position,
    { bid: 1.101, ask: 1.1012, lastReceivedAt: Date.now() },
    Date.now(),
    'USD',
  );

  // Theoretical: (1.101 - 1.1) * 0.1 * 100000 = 10 (never the inflated ~1000).
  assert.equal(Number(live.toFixed(2)), 10);
});

test('unpaired pnl fast-path snapshot skips calibration; paired snapshot keeps it', () => {
  const base = {
    id: 'u3',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    contractSize: 100000,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 11,
    swap: 0,
    commission: 0,
    openTime: '2026-04-21T10:00:00.000Z',
  };
  const quote = { bid: 1.101, ask: 1.1012, lastReceivedAt: Date.now() };

  // Paired (priceTimeMsc present): calibrated factor 11 / 0.001 = 11,000 is
  // within +/-25% of theoretical 10,000, so live delta (0) keeps snapshot 11;
  // use a moved bid to prove the calibrated factor is in play.
  const paired = resolveLivePositionPnl(
    { ...base, id: 'u3-paired', updateKind: 'pnl', priceTimeMsc: 486 },
    { ...quote, bid: 1.102, ask: 1.1022 },
    Date.now(),
    'USD',
  );
  assert.equal(Number(paired.toFixed(2)), 22);

  // Unpaired (profit refreshed without price): calibration skipped, the
  // theoretical factor 10,000 drives the live projection instead.
  const unpaired = resolveLivePositionPnl(
    { ...base, id: 'u3-unpaired', updateKind: 'pnl' },
    { ...quote, bid: 1.102, ask: 1.1022 },
    Date.now(),
    'USD',
  );
  assert.equal(Number(unpaired.toFixed(2)), 20);
});

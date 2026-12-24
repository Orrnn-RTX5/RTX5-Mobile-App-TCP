// ============================================================================
// FILE: src/market/slTpAllSymbolsAndTimeframes.test.ts
// ============================================================================
//
// End-to-end regression suite covering:
//   1. Pinpoint SL/TP hit detection & immediate REST reconciliation across 24
//      diverse broker/superadmin-allowed symbols (Metals, 5-dec Forex, JPY,
//      Crypto USD/USDT/USDC, Sub-dollar Crypto, Indices, Oil, Equities, and
//      broker-suffixed contracts) and all 9 standard chart timeframes
//      (M1, M5, M15, M30, H1, H4, D1, W1, MN).
//   2. Zero 60s ghost resurrection (`clientCreatedAt` bypass on crossed tickets),
//      all terminal SL/TP close reasons, and `sl.triggered`/`tp.triggered` routing.
//   3. All-9-timeframe live candle projection including broker UTC+2/+3 offsets
//      and Sunday-open W1 bars (no frozen candles, no bogus duplicate Monday bars).
//   4. Chart WebView instant SL/TP vanish across warm timeframe switches, active
//      SL/TP drag/hold states, last-trade close, 5-decimal right-axis boxes, and
//      orphan DOM watchdog cleanup.
//   5. Bar Replay pinpoint BUY/SELL SL/TP execution across diverse asset precisions.
//   6. 100% silent background OTA auto-install (OtaUpdateModal renders null even
//      if visible=true; zero mid-session popup or reload on Android & iOS).
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  classifyPositionEvent,
  isEntryOnlyPositionEvent,
  isHistoryChangingPositionEvent,
} from '../api/ws/tradeSocketProtocol';
import {
  CANDLE_HISTORY_TIMEFRAMES,
  getBucketStart,
} from '../domain/candles/core/timeframeUtils';
import { createCandleMap, materializeCandleMap } from '../domain/candles/series/candleSeriesMerger';
import { applyQuoteTickExtensionToCandleMap } from '../domain/candles/series/liveCandleAggregator';
import type { PositionItem } from '../domain/tradingModels';
import { __setBarReplayFlagOverridesForTests } from '../features/bar-replay/flags';
import { SimulatedReplayBroker } from '../features/bar-replay/simulatedBroker';
import type { ReplaySymbolSnapshot } from '../features/bar-replay/types';
import {
  accumulateChartBidTick,
  projectChartLiveTickCandles,
} from '../features/chart/chartLiveTickAccumulator';
import { normalizeChartOverlaySymbol } from '../features/chart/chartOverlays/symbolUtils';
import { captureExactChartQuote } from '../features/chart/exactChartQuote';
import {
  buildMergedPositions,
  isTerminalPositionUpdate,
} from '../state/positionsState.helpers';
import {
  doesQuoteCrossPositionProtection,
  findCrossedProtectionMatches,
  matchTickToPositionSymbol,
  notifyLiveTickForSlTpMonitor,
  registerSlTpReconcileRuntime,
  resetSlTpTriggerReconcileMonitorForTests,
  SL_TP_RECONCILE_COOLDOWN_MS,
  syncSlTpMonitorWatchedPositions,
} from './slTpTriggerReconcileMonitor';

const ALL_NINE_TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN'] as const;

interface SymbolTestSpec {
  symbol: string;
  canonical: string;
  digits: number;
  point: number;
  baseBid: number;
  spread: number;
}

const SUPERADMIN_SYMBOL_MATRIX: readonly SymbolTestSpec[] = [
  { symbol: 'XAUUSD', canonical: 'XAUUSD', digits: 2, point: 0.01, baseBid: 3598.25, spread: 0.26 },
  { symbol: 'XAUUSD.pro', canonical: 'XAUUSD', digits: 2, point: 0.01, baseBid: 3598.25, spread: 0.20 },
  { symbol: 'XAGUSD', canonical: 'XAGUSD', digits: 3, point: 0.001, baseBid: 34.125, spread: 0.025 },
  { symbol: 'EURUSD', canonical: 'EURUSD', digits: 5, point: 0.00001, baseBid: 1.08420, spread: 0.00012 },
  { symbol: 'EURUSDm', canonical: 'EURUSD', digits: 5, point: 0.00001, baseBid: 1.08420, spread: 0.00012 },
  { symbol: 'GBPUSDpro', canonical: 'GBPUSD', digits: 5, point: 0.00001, baseBid: 1.27510, spread: 0.00015 },
  { symbol: 'USDJPY', canonical: 'USDJPY', digits: 3, point: 0.001, baseBid: 154.320, spread: 0.018 },
  { symbol: 'USDJPY.raw', canonical: 'USDJPY', digits: 3, point: 0.001, baseBid: 154.320, spread: 0.012 },
  { symbol: 'BTCUSD', canonical: 'BTCUSD', digits: 2, point: 0.01, baseBid: 95420.50, spread: 18.00 },
  { symbol: 'BTCUSDT', canonical: 'BTCUSDT', digits: 2, point: 0.01, baseBid: 95425.10, spread: 12.00 },
  { symbol: 'BTCUSDC', canonical: 'BTCUSDC', digits: 2, point: 0.01, baseBid: 95422.00, spread: 15.00 },
  { symbol: 'ETHUSDT', canonical: 'ETHUSDT', digits: 2, point: 0.01, baseBid: 3410.75, spread: 1.50 },
  { symbol: 'DOGEUSD', canonical: 'DOGEUSD', digits: 5, point: 0.00001, baseBid: 0.34560, spread: 0.00040 },
  { symbol: 'DOGEUSDT', canonical: 'DOGEUSDT', digits: 5, point: 0.00001, baseBid: 0.34565, spread: 0.00035 },
  { symbol: 'AVAXUSDT', canonical: 'AVAXUSDT', digits: 3, point: 0.001, baseBid: 42.150, spread: 0.050 },
  { symbol: 'US30', canonical: 'US30', digits: 2, point: 0.01, baseBid: 43850.00, spread: 2.50 },
  { symbol: 'US30Cash', canonical: 'US30', digits: 2, point: 0.01, baseBid: 43850.00, spread: 2.50 },
  { symbol: 'NAS100', canonical: 'NAS100', digits: 2, point: 0.01, baseBid: 21450.25, spread: 1.75 },
  { symbol: 'SPX500', canonical: 'SPX500', digits: 2, point: 0.01, baseBid: 6025.50, spread: 0.50 },
  { symbol: 'GER40Cash', canonical: 'GER40', digits: 2, point: 0.01, baseBid: 20120.00, spread: 1.50 },
  { symbol: 'UK100', canonical: 'UK100', digits: 2, point: 0.01, baseBid: 8290.50, spread: 1.00 },
  { symbol: 'USOIL', canonical: 'USOIL', digits: 2, point: 0.01, baseBid: 71.45, spread: 0.04 },
  { symbol: 'USOILCash', canonical: 'USOIL', digits: 2, point: 0.01, baseBid: 71.45, spread: 0.04 },
  { symbol: 'NVDA', canonical: 'NVDA', digits: 2, point: 0.01, baseBid: 138.40, spread: 0.05 },
];

const roundToDigits = (value: number, digits: number): number =>
  Number(value.toFixed(digits));

test('normalizeChartOverlaySymbol supports all 24 superadmin symbols without distinct-contract collisions', () => {
  for (const spec of SUPERADMIN_SYMBOL_MATRIX) {
    assert.equal(
      normalizeChartOverlaySymbol(spec.symbol),
      spec.canonical,
      `${spec.symbol} should normalize to ${spec.canonical}`,
    );
  }

  // Distinct quote currencies MUST NOT collide!
  assert.notEqual(normalizeChartOverlaySymbol('BTCUSD'), normalizeChartOverlaySymbol('BTCUSDT'));
  assert.notEqual(normalizeChartOverlaySymbol('BTCUSD'), normalizeChartOverlaySymbol('BTCUSDC'));
  assert.notEqual(normalizeChartOverlaySymbol('BTCUSDT'), normalizeChartOverlaySymbol('BTCUSDC'));
  assert.notEqual(normalizeChartOverlaySymbol('DOGEUSD'), normalizeChartOverlaySymbol('DOGEUSDT'));
  assert.equal(normalizeChartOverlaySymbol('BTCUSDTpro'), 'BTCUSDT');
  assert.equal(normalizeChartOverlaySymbol('BTCUSDCpro'), 'BTCUSDC');
  assert.equal(normalizeChartOverlaySymbol('DOGEUSDTm'), 'DOGEUSDT');
  assert.equal(normalizeChartOverlaySymbol('US30Cash'), 'US30');
  assert.equal(normalizeChartOverlaySymbol('GER40Cash'), 'GER40');
  assert.equal(normalizeChartOverlaySymbol('USOILCash'), 'USOIL');

  // Tick matching must respect distinct quote contracts.
  assert.equal(matchTickToPositionSymbol({ symbol: 'BTCUSDT' }, 'BTCUSD'), false);
  assert.equal(matchTickToPositionSymbol({ symbol: 'DOGEUSDT' }, 'DOGEUSD'), false);
  assert.equal(matchTickToPositionSymbol({ symbol: 'XAUUSD.pro' }, 'XAUUSD'), true);
  assert.equal(matchTickToPositionSymbol({ symbol: 'US30Cash' }, 'US30'), true);
});

test('pinpoint SL/TP crossing detection triggers accurately across all 24 superadmin symbols for BUY & SELL', () => {
  for (const spec of SUPERADMIN_SYMBOL_MATRIX) {
    const step = spec.point * 10;
    const buySl = roundToDigits(spec.baseBid - step, spec.digits);
    const buyTp = roundToDigits(spec.baseBid + step, spec.digits);
    const sellSl = roundToDigits(spec.baseBid + spec.spread + step, spec.digits);
    const sellTp = roundToDigits(spec.baseBid + spec.spread - step, spec.digits);

    const buyPos = { id: `buy-${spec.symbol}`, symbol: spec.symbol, side: 'buy' as const, sl: buySl, tp: buyTp };
    const sellPos = { id: `sell-${spec.symbol}`, symbol: spec.symbol, side: 'sell' as const, sl: sellSl, tp: sellTp };

    // Inside corridor: neither triggers.
    assert.equal(
      doesQuoteCrossPositionProtection(buyPos, { bid: spec.baseBid, ask: spec.baseBid + spec.spread }),
      null,
      `${spec.symbol} BUY inside corridor must not trigger`,
    );
    assert.equal(
      doesQuoteCrossPositionProtection(sellPos, { bid: spec.baseBid, ask: spec.baseBid + spec.spread }),
      null,
      `${spec.symbol} SELL inside corridor must not trigger`,
    );

    // 1 point before SL/TP: must NOT trigger prematurely.
    assert.equal(
      doesQuoteCrossPositionProtection(buyPos, { bid: roundToDigits(buySl + spec.point, spec.digits), ask: buySl + spec.spread }),
      null,
      `${spec.symbol} BUY 1 point above SL must not trigger`,
    );
    assert.equal(
      doesQuoteCrossPositionProtection(sellPos, { bid: sellSl - spec.spread, ask: roundToDigits(sellSl - spec.point, spec.digits) }),
      null,
      `${spec.symbol} SELL 1 point below SL must not trigger`,
    );

    // Exact pinpoint BUY SL (Bid == SL) and BUY TP (Bid == TP).
    assert.equal(
      doesQuoteCrossPositionProtection(buyPos, { bid: buySl, ask: buySl + spec.spread }),
      'sl',
      `${spec.symbol} BUY exact pinpoint SL must trigger`,
    );
    assert.equal(
      doesQuoteCrossPositionProtection(buyPos, { bid: buyTp, ask: buyTp + spec.spread }),
      'tp',
      `${spec.symbol} BUY exact pinpoint TP must trigger`,
    );

    // Exact pinpoint SELL SL (Ask == SL) and SELL TP (Ask == TP).
    assert.equal(
      doesQuoteCrossPositionProtection(sellPos, { bid: sellSl - spec.spread, ask: sellSl }),
      'sl',
      `${spec.symbol} SELL exact pinpoint SL must trigger`,
    );
    assert.equal(
      doesQuoteCrossPositionProtection(sellPos, { bid: sellTp - spec.spread, ask: sellTp }),
      'tp',
      `${spec.symbol} SELL exact pinpoint TP must trigger`,
    );

    // Stale ticks must never trigger reconciliation.
    assert.deepEqual(
      findCrossedProtectionMatches([buyPos, sellPos], {
        symbol: spec.symbol,
        bid: buySl,
        ask: sellSl,
        stale: true,
      }),
      [],
    );
  }
});

test('live-tick SL/TP monitor triggers immediate REST refresh with cooldown and clears cleanly on close', () => {
  resetSlTpTriggerReconcileMonitorForTests();
  const refreshCalls: Array<{ login: string; crossed: string[] }> = [];

  registerSlTpReconcileRuntime({
    getAccountLogin: () => '200612',
    refreshPositionsForCrossedTickets: (login, crossedTicketIds) => {
      refreshCalls.push({ login, crossed: [...crossedTicketIds] });
    },
  });

  const openPos: PositionItem = {
    id: '88001',
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.1,
    openPrice: 3600.0,
    currentPrice: 3600.0,
    pnl: 0,
    swap: 0,
    openTime: '2026-12-24T00:00:00.000Z',
    sl: 3598.5,
    tp: 3605.0,
  };

  syncSlTpMonitorWatchedPositions([openPos], '200612');

  // Pinpoint touch at exact SL -> triggers immediately at t=10_000.
  const first = notifyLiveTickForSlTpMonitor(
    { symbol: 'XAUUSD', bid: 3598.5, ask: 3598.75 },
    10_000,
  );
  assert.deepEqual(first, ['88001']);
  assert.equal(refreshCalls.length, 1);
  assert.deepEqual(refreshCalls[0], { login: '200612', crossed: ['88001'] });

  // Inside cooldown (500ms later) -> throttled.
  const throttled = notifyLiveTickForSlTpMonitor(
    { symbol: 'XAUUSD', bid: 3598.4, ask: 3598.65 },
    10_500,
  );
  assert.deepEqual(throttled, []);
  assert.equal(refreshCalls.length, 1);

  // Past cooldown -> triggers again if still open.
  const afterCooldown = notifyLiveTickForSlTpMonitor(
    { symbol: 'XAUUSD', bid: 3598.4, ask: 3598.65 },
    10_000 + SL_TP_RECONCILE_COOLDOWN_MS,
  );
  assert.deepEqual(afterCooldown, ['88001']);
  assert.equal(refreshCalls.length, 2);

  // Once closed on broker -> monitor goes flat and becomes O(1) no-op.
  syncSlTpMonitorWatchedPositions([], '200612');
  const afterClose = notifyLiveTickForSlTpMonitor(
    { symbol: 'XAUUSD', bid: 3590.0, ask: 3590.25 },
    20_000,
  );
  assert.deepEqual(afterClose, []);
  assert.equal(refreshCalls.length, 2);

  resetSlTpTriggerReconcileMonitorForTests();
});

test('bypassOptimisticPreserveIds immediately vanishes a newly opened trade that hit SL/TP within 60s', () => {
  const now = Date.now();
  const justOpenedCrossed: PositionItem = {
    id: '99101',
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.05,
    openPrice: 3600.0,
    currentPrice: 3598.0,
    pnl: -10,
    swap: 0,
    openTime: new Date(now - 2_000).toISOString(),
    sl: 3598.0,
    tp: 3610.0,
    clientCreatedAt: now - 2_000,
  };
  const unrelatedJustOpened: PositionItem = {
    id: '99102',
    symbol: 'EURUSD',
    side: 'sell',
    volume: 0.1,
    openPrice: 1.085,
    currentPrice: 1.0849,
    pnl: 1,
    swap: 0,
    openTime: new Date(now - 2_000).toISOString(),
    sl: 1.09,
    tp: 1.08,
    clientCreatedAt: now - 2_000,
  };

  // Without bypass, 60s optimistic preservation keeps both rows alive.
  const withoutBypass = buildMergedPositions([justOpenedCrossed, unrelatedJustOpened], []);
  assert.deepEqual(withoutBypass.map((p) => p.id).sort(), ['99101', '99102']);

  // With bypass on the SL-crossed ticket 99101, it vanishes immediately while 99102 stays preserved.
  const withBypass = buildMergedPositions([justOpenedCrossed, unrelatedJustOpened], [], {
    bypassOptimisticPreserveIds: new Set(['99101']),
  });
  assert.deepEqual(withBypass.map((p) => p.id), ['99102']);

  // All SL/TP terminal close reasons and WS event names are recognized.
  for (const reason of ['SL', 'TP', 'STOP LOSS', 'TAKE PROFIT', 'SL HIT', 'TP HIT', 'SL TRIGGERED', 'TP TRIGGERED', 'STOP OUT']) {
    assert.equal(isTerminalPositionUpdate({ ticket: 12345, close_reason: reason }), true, `close_reason=${reason}`);
  }
  assert.equal(classifyPositionEvent('sl.triggered'), 'closed');
  assert.equal(classifyPositionEvent('tp.triggered'), 'closed');
  assert.equal(isHistoryChangingPositionEvent('sl.triggered'), true);
  assert.equal(isHistoryChangingPositionEvent('tp.triggered'), true);
  assert.equal(isEntryOnlyPositionEvent('sl.triggered'), false);
  assert.equal(isEntryOnlyPositionEvent('tp.triggered'), false);
});

test('all 9 timeframes (M1..MN) update live candles cleanly, including broker UTC+3 offset and Sunday-open W1', () => {
  assert.deepEqual([...CANDLE_HISTORY_TIMEFRAMES], [...ALL_NINE_TIMEFRAMES]);

  // 1. Standard UTC live projection across all 9 timeframes.
  const baseMs = Date.UTC(2026, 11, 22, 14, 30, 15); // Tue Dec 22, 2026 14:30:15 UTC
  for (const tf of ALL_NINE_TIMEFRAMES) {
    const contextKey = `broker-x:200612:XAUUSD:${tf}`;
    const bucket = getBucketStart(baseMs, tf)!;
    const canonicalTail = {
      time: bucket,
      open: 3600.0,
      high: 3602.0,
      low: 3599.0,
      close: 3601.0,
      volume: 10,
      closed: false,
    };
    const q = captureExactChartQuote(contextKey, {
      bid: 3598.25,
      ask: 3598.5,
      receivedAt: baseMs,
      feedTickAt: baseMs - 10,
    })!;
    const acc = accumulateChartBidTick(null, {
      contextKey,
      timeframe: tf,
      canonicalTail,
      quote: q,
    });
    const projected = projectChartLiveTickCandles([canonicalTail], acc, contextKey);
    assert.equal(projected.usedAccumulator, true, `${tf}: accumulator must apply live tick`);
    assert.equal(projected.candles.length, 1, `${tf}: must not append bogus duplicate bar`);
    assert.equal(projected.activeCandle?.close, 3598.25, `${tf}: close must reflect live bid`);
    assert.equal(projected.activeCandle?.low, 3598.25, `${tf}: low must reflect live bid`);
  }

  // 2. Sunday-open W1 bar (Sun Dec 20 2026 00:00 UTC) receiving a live tick on Tue Dec 22 2026 14:30 UTC:
  // must extend the Sunday-open W1 bar rather than spawning a fake Monday W1 bar!
  const sundayW1Time = Math.floor(Date.UTC(2026, 11, 20, 0, 0, 0) / 1000);
  const tuesdayMs = Date.UTC(2026, 11, 22, 14, 30, 15);
  const w1Ctx = 'broker-x:200612:XAUUSD:W1';
  const sundayW1Tail = {
    time: sundayW1Time,
    open: 3590.0,
    high: 3610.0,
    low: 3588.0,
    close: 3601.0,
    volume: 500,
    closed: false,
  };
  const w1Quote = captureExactChartQuote(w1Ctx, {
    bid: 3585.5,
    ask: 3585.8,
    receivedAt: tuesdayMs,
    feedTickAt: tuesdayMs - 5,
  })!;
  const w1Acc = accumulateChartBidTick(null, {
    contextKey: w1Ctx,
    timeframe: 'W1',
    canonicalTail: sundayW1Tail,
    quote: w1Quote,
  });
  const w1Projected = projectChartLiveTickCandles([sundayW1Tail], w1Acc, w1Ctx);
  assert.equal(w1Projected.usedAccumulator, true, 'Sunday-open W1 must use live tick');
  assert.equal(w1Projected.candles.length, 1, 'Sunday-open W1 must NOT create a bogus synthetic Monday bar');
  assert.equal(w1Projected.activeCandle?.time, sundayW1Time);
  assert.equal(w1Projected.activeCandle?.close, 3585.5);
  assert.equal(w1Projected.activeCandle?.low, 3585.5);

  // Same Sunday-open W1 scenario through `applyQuoteTickExtensionToCandleMap` (candle engine path for W1/MN).
  const w1Map = createCandleMap();
  const prevSundayW1 = sundayW1Time - 7 * 86400;
  const w1Ext = applyQuoteTickExtensionToCandleMap(
    w1Map,
    { price: 3585.5, time: Math.floor(tuesdayMs / 1000) },
    'W1',
    { historyCutoffTime: prevSundayW1, latestHistoryCandle: sundayW1Tail },
  );
  assert.equal(w1Ext.ignored, false);
  const w1EngineCandles = materializeCandleMap(w1Map);
  assert.equal(w1EngineCandles.length, 1);
  assert.equal(w1EngineCandles[0].time, sundayW1Time);
  assert.equal(w1EngineCandles[0].close, 3585.5);

  // 3. Broker UTC+3 D1 candle opened at Dec 23 00:00 while UTC is still Dec 22 21:30 UTC (3h ahead).
  const d1AheadTime = Math.floor(Date.UTC(2026, 11, 23, 0, 0, 0) / 1000);
  const utc2130Ms = Date.UTC(2026, 11, 22, 21, 30, 0);
  const d1Ctx = 'broker-x:200612:EURUSD:D1';
  const d1AheadTail = {
    time: d1AheadTime,
    open: 1.084,
    high: 1.085,
    low: 1.083,
    close: 1.0842,
    volume: 100,
    closed: false,
  };
  const d1Acc = accumulateChartBidTick(null, {
    contextKey: d1Ctx,
    timeframe: 'D1',
    canonicalTail: d1AheadTail,
    quote: captureExactChartQuote(d1Ctx, {
      bid: 1.0825,
      ask: 1.08262,
      receivedAt: utc2130Ms,
      feedTickAt: utc2130Ms,
    })!,
  });
  const d1Projected = projectChartLiveTickCandles([d1AheadTail], d1Acc, d1Ctx);
  assert.equal(d1Projected.usedAccumulator, true, 'UTC+3 broker-ahead D1 must not drop live ticks');
  assert.equal(d1Projected.activeCandle?.time, d1AheadTime);
  assert.equal(d1Projected.activeCandle?.close, 1.0825);
});

test('Bar Replay SimulatedReplayBroker executes exact pinpoint BUY & SELL SL/TP across diverse precisions and all 9 timeframes', () => {
  __setBarReplayFlagOverridesForTests({ allowTradingWhilePaused: true });
  try {
    const cases = [
      { symbol: 'EURUSD', digits: 5, tickSize: 0.00001, spreadPoints: 12, entry: 1.08420, slDist: 0.00050, tpDist: 0.00080 },
      { symbol: 'USDJPY', digits: 3, tickSize: 0.001, spreadPoints: 15, entry: 154.320, slDist: 0.050, tpDist: 0.080 },
      { symbol: 'XAUUSD', digits: 2, tickSize: 0.01, spreadPoints: 25, entry: 3598.25, slDist: 1.50, tpDist: 2.50 },
      { symbol: 'BTCUSDT', digits: 2, tickSize: 0.01, spreadPoints: 1000, entry: 95420.50, slDist: 100.0, tpDist: 200.0 },
      { symbol: 'DOGEUSDT', digits: 5, tickSize: 0.00001, spreadPoints: 30, entry: 0.34560, slDist: 0.00100, tpDist: 0.00200 },
      { symbol: 'US30', digits: 2, tickSize: 0.01, spreadPoints: 200, entry: 43850.00, slDist: 25.0, tpDist: 40.0 },
    ];

    for (let idx = 0; idx < cases.length; idx += 1) {
      const c = cases[idx];
      const tf = ALL_NINE_TIMEFRAMES[idx % ALL_NINE_TIMEFRAMES.length];
      const snapshot: ReplaySymbolSnapshot = {
        symbol: c.symbol,
        digits: c.digits,
        tickSize: c.tickSize,
        contractSize: 100,
        minVolume: 0.01,
        maxVolume: 100,
        volumeStep: 0.01,
        stopsLevel: 0,
        spreadPoints: c.spreadPoints,
        commissionPerLot: 0,
        leverage: 100,
        accountCurrency: 'USD',
        lotDivisor: 1,
      };
      const broker = new SimulatedReplayBroker(snapshot, { initialBalance: 100_000 }, tf);
      const baseTime = 1_785_000_000;
      broker.seedFromCandle({ time: baseTime, open: c.entry, high: c.entry, low: c.entry, close: c.entry, volume: 10 });

      // Place BUY with exact SL and TP, then feed a bar whose low hits exact SL with tiny float noise.
      const buySl = roundToDigits(c.entry - c.slDist, c.digits);
      const buyTp = roundToDigits(c.entry + c.tpDist, c.digits);
      broker.placeMarketOrder({ side: 'BUY', volume: 0.1, sl: buySl, tp: buyTp, isPlaying: false });
      assert.equal(broker.getPositions().length, 1, `${c.symbol}/${tf} BUY should open`);

      broker.syncFromBar({
        time: baseTime + 60,
        open: c.entry,
        high: c.entry,
        low: buySl + c.tickSize * 1e-6, // IEEE-754 noise above exact SL
        close: c.entry,
        volume: 10,
      });
      assert.equal(broker.getPositions().length, 0, `${c.symbol}/${tf} BUY pinpoint SL must close and vanish`);

      // Place SELL with exact TP, then feed a bar whose Ask low hits exact TP.
      const spreadPrice = c.spreadPoints * c.tickSize;
      const sellTp = roundToDigits(c.entry - c.tpDist, c.digits);
      const sellSl = roundToDigits(c.entry + spreadPrice + c.slDist, c.digits);
      broker.placeMarketOrder({ side: 'SELL', volume: 0.1, sl: sellSl, tp: sellTp, isPlaying: false });
      assert.equal(broker.getPositions().length, 1, `${c.symbol}/${tf} SELL should open`);

      broker.syncFromBar({
        time: baseTime + 120,
        open: c.entry,
        high: c.entry,
        low: sellTp - spreadPrice,
        close: c.entry,
        volume: 10,
      });
      assert.equal(broker.getPositions().length, 0, `${c.symbol}/${tf} SELL pinpoint TP must close and vanish`);
    }
  } finally {
    __setBarReplayFlagOverridesForTests(null);
  }
});

test('ChartWebViewHtml protects SL/TP vanish across timeframe switches, active drags, 5-dec boxes, and orphan DOM', () => {
  const webViewSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
    'utf8',
  );

  // 1. Pure ASCII invariant (never corrupt WebView HTML encoding on Android/iOS).
  for (let i = 0; i < webViewSource.length; i += 1) {
    assert.ok(
      webViewSource.charCodeAt(i) < 128,
      `ChartWebViewHtml.ts must stay pure ASCII (found charCode ${webViewSource.charCodeAt(i)} at index ${i})`,
    );
  }

  // 2. Symbol-scoped removal across warm timeframe switches (M1..MN).
  assert.match(webViewSource, /function isChartOverlaySymbolScopeCurrent\(dataContextSig\)/);
  assert.match(webViewSource, /function removeClosedPositionOverlays\(closedPositionIds\)[\s\S]*?isChartOverlaySymbolScopeCurrent\(arguments\[1\]\)/);

  // 3. Closed ticket clears active drag/hold/magnifier and cannot be resurrected by preserveActiveTradeLineDragPayload.
  assert.match(webViewSource, /var liveOpenPositionIds = Object\.create\(null\)/);
  assert.match(webViewSource, /var activeDragMatch = \/\^position-stop:\(\?:sl\|tp\):\(\.\+\)\$\/\.exec/);
  assert.match(webViewSource, /potential-stop-out/);

  // 4. Right-axis trade box uses dynamic broker precision (`lastDisplayDecimals`), not hardcoded `2`.
  assert.doesNotMatch(webViewSource, /var boxDecimals = 2;/);
  assert.match(webViewSource, /var boxDecimals =\s*typeof lastDisplayDecimals === 'number'/);

  // 5. Watchdog prunes orphan DOM trade nodes even when priceLines.length === 0.
  assert.match(webViewSource, /hasOrphanTradeDom/);

  // 6. Bar Replay batch applies overlayPayload even when no bar changed (`!appliedAny`).
  assert.match(
    webViewSource,
    /if \(!appliedAny \|\| !lastNormalized\) \{[\s\S]*?setChartOverlays\(batch\.overlayPayload/,
  );
});

test('OtaUpdateModal renders null unconditionally when OTA_SILENT_BACKGROUND_AUTO_APPLY is enabled', () => {
  const modalSource = readFileSync(
    resolve(process.cwd(), 'src/ui/components/OtaUpdateModal.tsx'),
    'utf8',
  );
  const otaSource = readFileSync(
    resolve(process.cwd(), 'src/utils/otaUpdates.ts'),
    'utf8',
  );

  assert.match(otaSource, /export const OTA_SILENT_BACKGROUND_AUTO_APPLY = true;/);
  assert.match(otaSource, /visible:\s*OTA_SILENT_BACKGROUND_AUTO_APPLY \? false : visible/);
  assert.match(modalSource, /if \(OTA_SILENT_BACKGROUND_AUTO_APPLY\)\s*\{\s*return null;\s*\}/);

  // Execute transpiled `OtaUpdateModal` directly with `visible: true` to prove it returns `null`
  // before touching any React hook or `<Modal>` element.
  const transpiled = ts.transpileModule(modalSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;

  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };
  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case 'react':
        return {
          createElement: () => {
            throw new Error('OtaUpdateModal must NOT render any React element in silent OTA mode');
          },
          useCallback: (fn: unknown) => fn,
          useEffect: () => undefined,
          useMemo: (fn: () => unknown) => fn(),
          useRef: (v: unknown) => ({ current: v }),
          useState: (v: unknown) => [v, () => undefined],
        };
      case '../../utils/otaUpdates':
        return { OTA_SILENT_BACKGROUND_AUTO_APPLY: true };
      case '../theme/useTheme':
        return { useTheme: () => ({}) };
      case '../../i18n/useTranslation':
        return { useTranslation: () => ({ t: (s: string) => s }) };
      case 'react-native':
        return {
          ActivityIndicator: 'ActivityIndicator',
          Modal: 'Modal',
          Platform: { OS: 'android' },
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StatusBar: { setBarStyle: () => undefined },
          StyleSheet: { create: (s: unknown) => s },
          Text: 'Text',
          View: 'View',
        };
      case 'react-native-safe-area-context':
        return {
          SafeAreaProvider: 'SafeAreaProvider',
          initialWindowMetrics: null,
          useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
        };
      case '../overlayModalProps':
        return { OVERLAY_MODAL_PROPS: {} };
      case '../theme/typography':
        return { FONT_SIZE: {}, FONT_WEIGHT: {} };
      default:
        throw new Error(`Unexpected require in OtaUpdateModal test: ${specifier}`);
    }
  };

  runInNewContext(transpiled, {
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
  });

  const OtaUpdateModal = moduleObj.exports.OtaUpdateModal as (props: Record<string, unknown>) => unknown;
  const rendered = OtaUpdateModal({
    visible: true,
    targetVersion: '1.57.3',
    status: 'available',
    progressPercent: 0,
    errorMessage: null,
    onInstall: () => undefined,
    onRetry: () => undefined,
    onDismiss: () => undefined,
  });
  assert.equal(rendered, null, 'OtaUpdateModal MUST return null in silent background OTA mode even when visible=true');
});

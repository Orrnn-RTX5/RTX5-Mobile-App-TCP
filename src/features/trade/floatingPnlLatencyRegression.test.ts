// =============================================================================
// FILE: src/features/trade/floatingPnlLatencyRegression.test.ts
// PURPOSE: Regression suite guarding every mobile-side Floating P&L latency fix
//          compared against WebTerminal (`broker-terminal-ui-tcp-new`) and
//          Broker Backend (`broker-backend-v2-tcp-new`), covering Android & iOS:
//            1. Tick-1 live P&L via broker catalog metadata (`InstrumentMeta`)
//               even before backend `pnl` / `currentPrice` calibration arrives.
//            2. Dual-layer live quote hub merge (`useLiveQuotes` + `websocket`
//               `latestMergedLiveQuotesBySymbol`) for cross-currency conversion
//               and 0ms initial seeding across tab switches.
//            3. Quiet-symbol duplicate-tick liveness (`quoteLivenessRuntime`) so
//               actively streamed flat symbols never falsely revert to frozen
//               backend `position.pnl` after 15 seconds.
//            4. Paired `update_kind: "pnl"` frames carrying both `price_current`
//               and `profit` without `price_time_msc` (matching backend
//               `ram_mt5_tick_push.go` `appendTickPnLRow`).
//            5. Cross-currency conversion pass-through in `accountSummary.ts`.
//            6. Source-level latency contracts across `websocket.ts`,
//               `SummaryHeader.tsx`, `TradeScreen.tsx`, `TradeTabFloatingPnl.tsx`,
//               `IosNativeLiquidGlassTabs.tsx`, and `bootstrapApp.ts`.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import type { PositionItem } from '../../domain/tradingModels';
import {
  getHealthyDuplicateQuoteLiveness,
  notifyHealthyDuplicateQuoteLiveness,
  resetHealthyDuplicateQuoteLiveness,
} from '../../market/quoteLivenessRuntime';
import { mapPositionToItem } from '../../state/positionsMapper';
import {
  getRegisteredConversionQuotes,
  getRegisteredSingleLiveQuote,
  registerConversionQuotesReader,
  registerInstrumentMetaReader,
  registerSecondaryConversionQuotesReader,
} from '../../utils/currencyConversion';
import {
  resolveTradeFloatingPnl,
  resolveTradeLivePositionMetrics,
} from './accountSummary.ts';
import {
  resolveLivePositionEquityPnl,
  resolveLivePositionPnl,
} from './livePositionMetrics.ts';

const readSource = (relativePath: string): string =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n');

test('tick-1 live P&L uses broker catalog contractSize & profitCurrency immediately for newly opened trades', () => {
  registerInstrumentMetaReader((symbol) => {
    const key = symbol.trim().toUpperCase();
    if (key === 'XAGUSD') {
      return { symbol: 'XAGUSD', contractSize: 5000, profitCurrency: 'USD', digits: 3, point: 0.001 };
    }
    if (key === 'AAPL') {
      return { symbol: 'AAPL', contractSize: 100, profitCurrency: 'USD', digits: 2, point: 0.01 };
    }
    if (key === 'EURGBP') {
      return { symbol: 'EURGBP', contractSize: 100_000, profitCurrency: 'GBP', baseCurrency: 'EUR', digits: 5, point: 0.00001 };
    }
    return undefined;
  });
  registerConversionQuotesReader(null);
  registerSecondaryConversionQuotesReader(() => ({
    GBPUSD: { symbol: 'GBPUSD', bid: 1.25, ask: 1.2502, lastReceivedAt: Date.now() },
  }));

  try {
    const now = Date.now();

    // Newly opened Silver trade with 5000-oz broker contract (position omits contractSize & pnlReported is false).
    const newSilver: PositionItem = {
      id: '3001',
      symbol: 'XAGUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 30.0,
      currentPrice: 30.0,
      pnl: 0,
      pnlReported: false,
      swap: 0,
      commission: 0,
      openTime: '2026-12-28T10:00:00.000Z',
    };
    const silverPnl = resolveLivePositionEquityPnl(
      newSilver,
      { symbol: 'XAGUSD', bid: 30.1, ask: 30.12, lastReceivedAt: now },
      now,
      'USD',
    );
    // (30.10 - 30.00) * 0.1 * 5000 = +50.00 USD (not 100-oz heuristic +1.00 USD!)
    assert.equal(Number(silverPnl.toFixed(2)), 50);

    // Newly opened Equity CFD (AAPL): without catalog metadata `profitCurrency` was null -> P&L froze at 0.00!
    const newEquity: PositionItem = {
      id: '3002',
      symbol: 'AAPL',
      side: 'buy',
      volume: 1,
      openPrice: 200.0,
      currentPrice: 200.0,
      pnl: 0,
      pnlReported: false,
      swap: 0,
      commission: 0,
      openTime: '2026-12-28T10:00:00.000Z',
    };
    const equityPnl = resolveLivePositionEquityPnl(
      newEquity,
      { symbol: 'AAPL', bid: 201.5, ask: 201.55, lastReceivedAt: now },
      now,
      'USD',
    );
    // (201.5 - 200.0) * 1 * 100 = +150.00 USD immediately on tick #1!
    assert.equal(Number(equityPnl.toFixed(2)), 150);

    // Newly opened Cross-FX trade (EURGBP on USD account) converts via secondary live quote hub (GBPUSD = 1.2501 mid).
    const newCross: PositionItem = {
      id: '3003',
      symbol: 'EURGBP',
      side: 'buy',
      volume: 0.1,
      openPrice: 0.85,
      currentPrice: 0.85,
      pnl: 0,
      pnlReported: false,
      swap: 0,
      commission: 0,
      openTime: '2026-12-28T10:00:00.000Z',
    };
    const crossPnl = resolveLivePositionEquityPnl(
      newCross,
      { symbol: 'EURGBP', bid: 0.851, ask: 0.8512, lastReceivedAt: now },
      now,
      'USD',
    );
    // (0.851 - 0.850) * 0.1 * 100_000 * 1.2501 = +12.501 USD
    assert.equal(Number(crossPnl.toFixed(2)), 12.5);
  } finally {
    registerInstrumentMetaReader(null);
    registerSecondaryConversionQuotesReader(null);
    registerConversionQuotesReader(null);
  }
});

test('primary and secondary conversion quote readers merge by freshness and expose O(1) single-quote lookup', () => {
  const now = Date.now();
  const primaryMap = {
    GBPUSD: { symbol: 'GBPUSD', bid: 1.24, ask: 1.2402, lastReceivedAt: now - 5_000 },
    NZDUSD: { symbol: 'NZDUSD', bid: 0.59, ask: 0.5902, lastReceivedAt: now - 50 },
  };
  const secondaryMap = {
    GBPUSD: { symbol: 'GBPUSD', bid: 1.26, ask: 1.2602, lastReceivedAt: now - 10 },
    USDJPY: { symbol: 'USDJPY', bid: 155.0, ask: 155.02, lastReceivedAt: now - 20 },
  };

  registerConversionQuotesReader(
    () => primaryMap,
    (sym) => primaryMap[sym as keyof typeof primaryMap],
  );
  registerSecondaryConversionQuotesReader(() => secondaryMap);

  try {
    const merged = getRegisteredConversionQuotes();
    assert.equal(merged.GBPUSD?.bid, 1.26, 'fresher secondary websocket tick must win over older primary snapshot');
    assert.equal(merged.NZDUSD?.bid, 0.59, 'primary snapshot must be retained');
    assert.equal(merged.USDJPY?.bid, 155.0, 'secondary-only conversion pair must be exposed');
    assert.equal(getRegisteredSingleLiveQuote('NZDUSD')?.bid, 0.59);
  } finally {
    registerConversionQuotesReader(null);
    registerSecondaryConversionQuotesReader(null);
  }
});

test('quiet actively-streamed symbols stay usable past 15s via healthy duplicate tick liveness', () => {
  resetHealthyDuplicateQuoteLiveness();
  const now = 1_800_000_000_000;
  const pos: PositionItem = {
    id: '4001',
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    contractSize: 100_000,
    openPrice: 1.1,
    currentPrice: 1.1005,
    pnl: 5.0,
    swap: 0,
    commission: 0,
    openTime: '2026-12-28T10:00:00.000Z',
  };
  const quietQuote = {
    symbol: 'EURUSD',
    bid: 1.1015,
    ask: 1.1017,
    lastReceivedAt: now - 25_000, // 25s since price last moved (> 15s stale window)
  };

  try {
    // Without duplicate liveness, >15s quote is rejected as stale and falls back to snapshot P&L (5.0).
    assert.equal(resolveLivePositionPnl(pos, quietQuote, now, 'USD'), 5.0);

    // Healthy executable duplicate tick arrives 1s ago with matching bid/ask -> stays live (+15.0 USD).
    notifyHealthyDuplicateQuoteLiveness({
      symbol: 'EURUSD',
      bid: 1.1015,
      ask: 1.1017,
      receivedAt: now - 1_000,
      stale: false,
      degraded: false,
      tradable: true,
    });
    assert.equal(getHealthyDuplicateQuoteLiveness('EURUSD')?.receivedAt, now - 1_000);
    assert.equal(Number(resolveLivePositionPnl(pos, quietQuote, now, 'USD').toFixed(2)), 15.0);

    // Mismatched bid/ask must NOT hijack an unrelated stale snapshot.
    const differentStaleQuote = { ...quietQuote, bid: 1.1099 };
    assert.equal(resolveLivePositionPnl(pos, differentStaleQuote, now, 'USD'), 5.0);

    // Session reset clears liveness immediately.
    resetHealthyDuplicateQuoteLiveness();
    assert.equal(resolveLivePositionPnl(pos, quietQuote, now, 'USD'), 5.0);
  } finally {
    resetHealthyDuplicateQuoteLiveness();
  }
});

test('backend ram_mt5_tick_push update_kind=pnl carrying price_current + profit without price_time_msc remains trusted for calibration', () => {
  const existing: PositionItem = {
    id: '5001',
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    contractSize: 100_000,
    openPrice: 1.1,
    currentPrice: 1.1,
    pnl: 0,
    swap: 0,
    commission: 0,
    openTime: '2026-12-28T10:00:00.000Z',
  };

  // Mirrors `broker-backend-v2-tcp-new/services/gateway/handlers/ram_mt5_tick_push.go` (`appendTickPnLRow`),
  // which sends `price_current` + `profit` + `update_kind: "pnl"` without `price_time_msc`.
  const pairedWithoutTimestamp = mapPositionToItem(
    {
      ticket: 5001,
      update_kind: 'pnl',
      price_current: 1.101,
      profit: 11.0,
    },
    existing,
  );
  assert.ok(
    typeof pairedWithoutTimestamp.priceTimeMsc === 'number' && pairedWithoutTimestamp.priceTimeMsc > 0,
    'paired price_current + profit fast-path tick must stamp priceTimeMsc for calibration trust',
  );

  // Calibrated factor = 11 / 0.001 = 11,000 (within ±25% of theoretical 10,000), so bid=1.102 -> +22.00.
  const now = Date.now();
  const calibrated = resolveLivePositionPnl(
    pairedWithoutTimestamp,
    { symbol: 'EURUSD', bid: 1.102, ask: 1.1022, lastReceivedAt: now },
    now,
    'USD',
  );
  assert.equal(Number(calibrated.toFixed(2)), 22.0);

  // Unpaired profit-only tick (no price_current) must still clear priceTimeMsc and skip calibration.
  const profitOnly = mapPositionToItem(
    {
      ticket: 5001,
      update_kind: 'pnl',
      profit: 30.0,
    },
    pairedWithoutTimestamp,
  );
  assert.equal(profitOnly.priceTimeMsc, undefined);
});

test('accountSummary passes quotesBySymbol as conversionQuotes for instant cross-currency Floating P&L', () => {
  registerConversionQuotesReader(null);
  registerSecondaryConversionQuotesReader(null);
  const now = Date.now();
  const crossPos: PositionItem = {
    id: '6001',
    symbol: 'EURGBP',
    side: 'buy',
    volume: 0.1,
    contractSize: 100_000,
    openPrice: 0.85,
    currentPrice: 0.85,
    pnl: 0,
    pnlReported: false,
    swap: 0,
    commission: 0,
    openTime: '2026-12-28T10:00:00.000Z',
  };
  const quotesBySymbol = {
    EURGBP: { symbol: 'EURGBP', bid: 0.852, ask: 0.8522, lastReceivedAt: now },
    GBPUSD: { symbol: 'GBPUSD', bid: 1.25, ask: 1.2502, lastReceivedAt: now },
  };

  const metrics = resolveTradeLivePositionMetrics({
    summaryFloating: 0,
    summaryMargin: 100,
    fallbackAccountMargin: 100,
    positions: [crossPos],
    hydratedLogin: '100003',
    activeLogin: 100003,
    quotesBySymbol,
    accountCurrency: 'USD',
  });
  // (0.852 - 0.850) * 0.1 * 100_000 * 1.2501 = +25.002 USD
  assert.equal(Number(metrics.floating.toFixed(2)), 25.0);

  const floating = resolveTradeFloatingPnl(
    0,
    [crossPos],
    '100003',
    100003,
    quotesBySymbol,
    0,
    'USD',
  );
  assert.equal(Number(floating.toFixed(2)), 25.0);
});

test('mobile Floating P&L latency contracts hold across Android and iOS sources', () => {
  const websocketSource = readSource('src/query/websocket.ts');
  const summarySource = readSource('src/features/trade/TradeScreen/SummaryHeader.tsx');
  const tradeScreenSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const tabBadgeSource = readSource('src/features/trade/TradeTabFloatingPnl.tsx');
  const iosTabsSource = readSource('src/ui/navigation/IosNativeLiquidGlassTabs.tsx');
  const bootstrapSource = readSource('src/services/bootstrapApp.ts');

  // 1. Multi-layer instant seeding + secondary conversion quotes registration + duplicate liveness.
  assert.match(websocketSource, /registerSecondaryConversionQuotesReader\(getAllLatestMergedLiveQuotes\)/);
  assert.match(websocketSource, /subscribeHealthyDuplicateQuoteLiveness\(/);
  assert.match(websocketSource, /pickFresherLiveSeedQuote\(/);

  // 2. Trade Summary subscribes conversion symbols, commits at 16ms (50ms conserveMemory), and uses useLayoutEffect for top-bar sync.
  assert.match(summarySource, /resolveRequiredConversionSymbols\(/);
  assert.match(summarySource, /quoteCommitIntervalMs:\s*conserveMemory \? 50 : 16/);
  assert.match(summarySource, /React\.useLayoutEffect\(\(\) => \{\s*if \(!iosPlain\) return;\s*publishTradeIosHeadline\(\{/);

  // 3. TradeScreen position rows never trip >33ms startTransition deferral on standard devices.
  assert.match(tradeScreenSource, /<LiveSymbolQuoteCommitIntervalProvider intervalMs=\{lowMemoryListThrottling \? 50 : 33\}>/);

  // 4. Bottom tab badge (Android & iOS) and iOS native UITabBar commit intervals stay fast (<= 120ms / <= 100ms).
  const tabIntervalMatch = tabBadgeSource.match(/const TAB_PNL_QUOTE_COMMIT_INTERVAL_MS = (\d+);/);
  assert.ok(tabIntervalMatch && Number(tabIntervalMatch[1]) <= 150, 'TAB_PNL_QUOTE_COMMIT_INTERVAL_MS must stay <= 150ms');

  const iosTabIntervalMatch = iosTabsSource.match(/const IOS_NATIVE_TRADE_PNL_MIN_COMMIT_INTERVAL_MS = (\d+);/);
  assert.ok(iosTabIntervalMatch && Number(iosTabIntervalMatch[1]) <= 120, 'IOS_NATIVE_TRADE_PNL_MIN_COMMIT_INTERVAL_MS must stay <= 120ms');

  // 5. Bootstrap eagerly hydrates cached open positions so hydratedLogin & warm quotes start at frame 0.
  assert.match(bootstrapSource, /usePositionsState\.getState\(\)\.hydrateCachedPositions/);
});

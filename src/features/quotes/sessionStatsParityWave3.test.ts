import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

import * as normalizer from '../../api/ws/quoteTickNormalizer';
import * as snapshots from './liveQuoteSnapshot';
import * as continuity from './quoteSnapshotContinuity';
import * as sessions from '../../state/activeBrokerSession';
import * as symbols from '../../domain/symbols';
import * as quoteVolume from '../../utils/quoteVolume';
import { resolveQuoteDayRange } from '../../domain/marketSentiment';
import { registerExecutionQuoteReader } from '../../market/executionQuoteSource';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function loadUseLiveQuotesHarness(t: test.TestContext, startNow: number) {
  sessions.__resetActiveBrokerSessionForTests();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: startNow });
  sessions.activateBrokerSession(
    sessions.beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin: '10001',
      apiBase: 'https://services.broker-a.com/api/v2',
      feedWsBase: 'wss://services.broker-a.com/ws/feed',
      tradeWsBase: 'wss://services.broker-a.com/ws/v2',
      feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
      servicesDomain: 'services.broker-a.com',
      configVersion: 'cfg-1',
    },
    { accessToken: 'initial-access', refreshToken: '', expiresAt: '2099-01-01T00:00:00.000Z' },
  );

  const exports: Record<string, any> = {};
  const tradingState = {
    quotes: {} as Record<string, any>,
    setQuote: (sym: string, patch: any) => {
      tradingState.quotes[sym] = { ...(tradingState.quotes[sym] ?? {}), ...patch };
    },
  };
  const prefs = { brokerId: 'broker-a', isLoggedIn: true };
  let releaseExecutionReader = () => {};

  const dependencies: Record<string, unknown> = {
    react: {},
    'react-native': { Platform: { OS: 'ios' } },
    '../../api/apiClient': { apiClient: () => { throw new Error('Unexpected network request'); } },
    '../../api/ws/quoteTickNormalizer': normalizer,
    '../../api/ws/quotesSocket': { quotesWsService: {} },
    '../../api/ws/orrnnDemoPublicMarketSocket': { orrnnDemoPublicMarketSocket: {} },
    '../../api/orrnnDemoPublicMarket': {
      isOrrnnDemoPublicMarketSelection: () => false,
      ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE: 'public-market:unselected',
    },
    '../../domain/symbols': symbols,
    '../../utils/quoteVolume': quoteVolume,
    '../../state/tradingState': { useTradingState: { getState: () => tradingState } },
    '../../state/userPreferences': { useUserPreferences: { getState: () => prefs, subscribe: () => () => {} } },
    '../../state/activeBrokerSession': sessions,
    '../../utils/securityRedaction': { redactDiagnosticValue: (value: unknown) => value },
    '../../market/quoteLatencyMetrics': {
      quoteLatencyMonotonicNow: () => 0,
      recordQuoteCacheCommit: () => {},
      resetQuoteLatencyMetrics: () => {},
    },
    '../../market/quoteSnapshotReconcileRuntime': { subscribeQuoteSnapshotReconcile: () => () => {} },
    '../../market/executionQuoteSource': {
      registerExecutionQuoteReader: (reader: Parameters<typeof registerExecutionQuoteReader>[0]) => {
        releaseExecutionReader = registerExecutionQuoteReader(reader);
        return releaseExecutionReader;
      },
    },
    '../../state/publicBrokerContext': { subscribePublicBrokerContext: () => () => {} },
    '../../state/publicQuoteAvailability': { subscribePublicQuoteInvalidation: () => () => {} },
    '../../api/orders/marketOrderInFlight': {
      getMarketOrderBurstRemainingMs: () => 0,
      isMarketOrderBurstActive: () => false,
    },
    '../../ui/components/androidKeyboardGlideState': {
      deferUntilAndroidKeyboardGlideSettled: () => false,
      isAndroidKeyboardGlidePaused: () => false,
    },
    '../../utils/iosScrollPauseState': {
      isIosScrollPaused: () => false,
      subscribeIosScrollPause: () => () => {},
    },
    '../../utils/currencyConversion': {
      registerConversionQuotesReader: () => () => {},
    },
    './quoteSnapshotContinuity': continuity,
    './liveQuoteSnapshot': snapshots,
  };

  const source = readSource('src/features/quotes/useLiveQuotes.ts');
  const inspection = `
    exports.ingestRestQuoteSnapshot = ingestRestQuoteSnapshot;
  `;

  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText + inspection,
    {
      exports,
      Date,
      setTimeout,
      clearTimeout,
      cancelAnimationFrame: () => {},
      require: (name: string) => {
        if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
        return dependencies[name];
      },
    },
  );

  t.after(() => {
    releaseExecutionReader();
    exports.resetLiveQuoteSnapshotRuntimeState();
    sessions.__resetActiveBrokerSessionForTests();
    t.mock.timers.reset();
  });

  return { runtime: exports, tradingState };
}

test('quoteTickNormalizer extracts bidHigh/Low, askHigh/Low, high24h/low24h, dailyChange, and bidVolume/askVolume', () => {
  const result = normalizer.normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.1050,
    ask: 1.1052,
    high_bid: 1.1080,
    low_bid: 1.1010,
    high_ask: 1.1083,
    low_ask: 1.1012,
    high_24h: 1.1090,
    low_24h: 1.1005,
    daily_change: 0.0025,
    change_pct: 0.23,
    bid_size: 1500,
    ask_size: 2200,
    time: 1777409940,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.update.bidHigh, 1.108);
  assert.equal(result.update.bidLow, 1.101);
  assert.equal(result.update.askHigh, 1.1083);
  assert.equal(result.update.askLow, 1.1012);
  assert.equal(result.update.high24h, 1.109);
  assert.equal(result.update.low24h, 1.1005);
  assert.equal(result.update.dailyChange, 0.0025);
  assert.equal(result.update.changePct, 0.23);
  assert.equal(result.update.bidVolume, 1500);
  assert.equal(result.update.askVolume, 2200);
});

test('applyLiveQuoteTickToSnapshot preserves sparse session fields within same UTC day, widens monotonically, and resets on UTC rollover', () => {
  const day1 = Date.UTC(2026, 11, 2, 10, 0, 0);
  const first = snapshots.applyLiveQuoteTickToSnapshot('EURUSD', undefined, {
    symbol: 'EURUSD',
    bid: 1.1050,
    ask: 1.1052,
    dailyOpen: 1.1020,
    previousClose: 1.1015,
    changePct: 0.32,
    high: 1.1060,
    low: 1.1010,
    bidHigh: 1.1060,
    bidLow: 1.1010,
    askHigh: 1.1062,
    askLow: 1.1012,
    timestamp: day1,
    feedTickAt: day1,
    receivedAt: day1,
  }, 1, day1);

  assert.ok(first);

  // Sparse tick 5 minutes later (same UTC day) omits dailyOpen, previousClose, changePct, highs/lows,
  // while widening bid/ask beyond prior highs.
  const laterSameDay = day1 + 5 * 60_000;
  const second = snapshots.applyLiveQuoteTickToSnapshot('EURUSD', first, {
    symbol: 'EURUSD',
    bid: 1.1075,
    ask: 1.1078,
    timestamp: laterSameDay,
    feedTickAt: laterSameDay,
    receivedAt: laterSameDay,
  }, 2, laterSameDay);

  assert.ok(second);
  assert.equal(second.changePct, 0.32);
  assert.equal(second.previousClose, 1.1015);
  assert.equal(second.dailyOpen, 1.1020);
  assert.equal(second.high, 1.1075);
  assert.equal(second.low, 1.1010);
  assert.equal(second.bidHigh, 1.1075);
  assert.equal(second.bidLow, 1.1010);
  assert.equal(second.askHigh, 1.1078);
  assert.equal(second.askLow, 1.1012);

  // UTC day rollover resets prior day session stats and extremes.
  const nextUtcDay = Date.UTC(2026, 11, 3, 0, 1, 0);
  const rolled = snapshots.applyLiveQuoteTickToSnapshot('EURUSD', second, {
    symbol: 'EURUSD',
    bid: 1.1030,
    ask: 1.1032,
    timestamp: nextUtcDay,
    feedTickAt: nextUtcDay,
    receivedAt: nextUtcDay,
  }, 3, nextUtcDay);

  assert.ok(rolled);
  assert.equal(rolled.changePct, undefined);
  assert.equal(rolled.previousClose, undefined);
  assert.equal(rolled.dailyOpen, undefined);
  assert.equal(rolled.open, undefined);
  assert.equal(rolled.high, 1.1030);
  assert.equal(rolled.low, 1.1030);
  assert.equal(rolled.bidHigh, 1.1030);
  assert.equal(rolled.bidLow, 1.1030);
  assert.equal(rolled.askHigh, 1.1032);
  assert.equal(rolled.askLow, 1.1032);
});

test('ingestRestQuoteSnapshot merges delayed REST session anchors behind fresh live WS tick without downgrading WS provenance', (t) => {
  const startNow = Date.UTC(2026, 11, 2, 12, 0, 0);
  const { runtime } = loadUseLiveQuotesHarness(t, startNow);

  runtime.ingestLiveQuoteTick({
    symbol: 'EURUSD',
    rawSymbol: 'EURUSD',
    bid: 1.1050,
    ask: 1.1052,
    timestamp: startNow,
    receivedAt: startNow,
    feedTickAt: startNow,
    transport: 'websocket',
    stale: false,
    tradable: true,
    degraded: false,
  });

  const replaced = runtime.ingestRestQuoteSnapshot('EURUSD', {
    symbol: 'EURUSD',
    bid: 1.1040,
    ask: 1.1042,
    open: 1.1010,
    previous_close: 1.1005,
    high_bid: 1.1080,
    low_bid: 1.1000,
    high_ask: 1.1083,
    low_ask: 1.1002,
    change_pct: 0.41,
    tick_volume: 9800,
  });

  assert.equal(replaced, false);
  const snap = runtime.getCurrentLiveQuoteSnapshot('EURUSD');
  assert.equal(snap.transport, 'websocket');
  assert.equal(snap.tradable, true);
  assert.equal(snap.bid, 1.1050);
  assert.equal(snap.ask, 1.1052);
  assert.equal(snap.open, 1.1010);
  assert.equal(snap.previousClose, 1.1005);
  assert.equal(snap.bidHigh, 1.1080);
  assert.equal(snap.bidLow, 1.1000);
  assert.equal(snap.askHigh, 1.1083);
  assert.equal(snap.askLow, 1.1002);
  assert.equal(snap.changePct, 0.41);
  assert.equal(snap.volume, 9800);
});

test('resolveQuoteDayRange never mixes ask into bid-based dayHigh or dayLow', () => {
  const range = resolveQuoteDayRange({
    bid: 1.1050,
    ask: 1.1500, // wide ask must NOT inflate dayHigh
    high: 1.1080,
    low: 1.1010,
  });

  assert.equal(range.dayHigh, 1.1080);
  assert.equal(range.dayLow, 1.1010);
});

test('MarketStatisticsScreen does not fabricate askHigh/Low or fall back openPrice/Prev Close to close/bid', () => {
  const source = readSource('src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx');
  assert.doesNotMatch(source, /bidHigh \+ spread/);
  assert.doesNotMatch(source, /bidLow \+ spread/);
  assert.doesNotMatch(source, /q\.open \?\? q\.close \?\? q\.bid/);
  assert.doesNotMatch(source, /const closePrice = useMemo\(\(\) => q\.close \?\? q\.bid/);
  assert.match(source, /previousClosePrice/);
  assert.match(source, /\{ label: 'Prev Close', value: formatMarketPrice\(previousClosePrice, priceDigits\) \}/);
});

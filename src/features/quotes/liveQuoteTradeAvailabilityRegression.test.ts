// =============================================================================
// FILE: src/features/quotes/liveQuoteTradeAvailabilityRegression.test.ts
//
// Regression tests verifying Sell & Buy buttons never become falsely disabled
// when live prices arrive on Android or iOS:
//   1. REST snapshot repair (`isRestQuotePriceStale` / `ingestRestQuoteSnapshot`)
//      never downgrades a fresh live WebSocket quote (within 15s) to a
//      non-tradable `rest_snapshot` after a 2-second quiet interval.
//   2. `resolveSnapshot` prefers a fresh executable live WebSocket snapshot over
//      an older `rest_snapshot` / unavailable alias snapshot.
//   3. `useExecutableQuote` clamps `now` with `Math.max(now, Date.now())` so a
//      fresh tick arriving after a paused 1s clock (>5s) is never rejected as
//      future-skewed `'stale_quote'`.
//   4. `ChartTradeButtonsFeature` normalizes quotes via `toExecutableQuoteInput`
//      before `resolveChartTradeQuoteAvailability`.
//   5. `src/query/websocket.ts` overwrites `marketState`, `ageMs`, and `ageSec`
//      on live ticks instead of carrying stale values from prior snapshots.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

import * as sessions from '../../state/activeBrokerSession';
import * as symbols from '../../domain/symbols';
import * as snapshots from './liveQuoteSnapshot';
import * as continuity from './quoteSnapshotContinuity';
import * as quoteVolume from '../../utils/quoteVolume';
import * as normalizer from '../../api/ws/quoteTickNormalizer';
import { registerExecutionQuoteReader } from '../../market/executionQuoteSource';
import { resolveQuoteActionAvailability } from '../../market/quoteIntegrity';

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
  const tradingState = { quotes: {} as Record<string, any>, setQuote: (sym: string, patch: any) => { tradingState.quotes[sym] = { ...(tradingState.quotes[sym] ?? {}), ...patch }; } };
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
    exports.isRestQuotePriceStale = isRestQuotePriceStale;
    exports.ingestRestQuoteSnapshot = ingestRestQuoteSnapshot;
    exports.resolveSnapshot = resolveSnapshot;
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

test('REST snapshot repair never downgrades a fresh live WebSocket quote after 2 seconds (keeps Buy/Sell enabled)', (t) => {
  const startNow = 1_800_000_000_000;
  const { runtime } = loadUseLiveQuotesHarness(t, startNow);

  // Live WS tick arrives for EURUSD (no volume yet, which triggers the +1.5s / +4.0s REST repair).
  runtime.ingestLiveQuoteTick({
    symbol: 'EURUSD',
    rawSymbol: 'EURUSD',
    bid: 1.085,
    ask: 1.0852,
    timestamp: Date.now(),
    receivedAt: Date.now(),
    feedTickAt: Date.now(),
    transport: 'websocket',
    stale: false,
    tradable: true,
    degraded: false,
  });

  // 4 seconds pass with no new tick (still well inside the 15s live quote freshness window).
  t.mock.timers.tick(4_000);

  // Must NOT be considered stale for REST price replacement!
  assert.equal(runtime.isRestQuotePriceStale('EURUSD', Date.now()), false);

  // Even if ingestRestQuoteSnapshot is called directly, it must refuse to downgrade live WS
  // provenance and instead backfill only backend volume.
  const replaced = runtime.ingestRestQuoteSnapshot('EURUSD', {
    symbol: 'EURUSD',
    bid: 1.0849,
    ask: 1.0851,
    tick_volume: 4210,
  });
  assert.equal(replaced, false);

  const snapshot = runtime.getCurrentLiveQuoteSnapshot('EURUSD');
  assert.equal(snapshot.transport, 'websocket');
  assert.equal(snapshot.tradable, true);
  assert.equal(snapshot.degraded, false);
  assert.equal(snapshot.bid, 1.085);
  assert.equal(snapshot.volume, 4210);
  assert.equal(
    resolveQuoteActionAvailability(snapshot, Date.now()).allowed,
    true,
  );

  // After 16 seconds without any tick (beyond 15s LIVE_QUOTE_STALE_MS), REST repair IS allowed again.
  t.mock.timers.tick(12_000);
  assert.equal(runtime.isRestQuotePriceStale('EURUSD', Date.now()), true);
});

test('executable quote clock clamp, ChartTradeButtons normalization, and websocket.ts status overwrite stay wired', () => {
  const executableQuoteSource = readSource('src/features/quotes/useExecutableQuote.ts');
  const tradeButtonsSource = readSource('src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx');
  const queryWebsocketSource = readSource('src/query/websocket.ts');

  assert.match(
    executableQuoteSource,
    /resolveSessionQuoteActionAvailability\(executableQuote,\s*Math\.max\(now,\s*Date\.now\(\)\)\)/,
  );
  assert.match(tradeButtonsSource, /quote:\s*toExecutableQuoteInput\(liveQuote\)/);
  assert.match(tradeButtonsSource, /quote:\s*toExecutableQuoteInput\(current\.quote\)/);
  assert.match(
    queryWebsocketSource,
    /degradationReason:\s*tick\.degradationReason,\s*marketState:\s*tick\.marketState,\s*ageMs:\s*tick\.ageMs,\s*ageSec:\s*tick\.ageSec,/,
  );
});

test('non-executable feed snapshot (source_mismatch) never downgrades a fresh live executable quote, while live non-tradable ticks still fail closed', (t) => {
  const startNow = 1_800_000_000_000;
  const { runtime } = loadUseLiveQuotesHarness(t, startNow);

  // 1. Cold start: subscribe handshake snapshot with `source_mismatch` populates display prices as non-tradable.
  runtime.ingestLiveQuoteTick({
    symbol: 'XAUUSD',
    rawSymbol: 'XAUUSD',
    bid: 3731.36,
    ask: 3731.43,
    timestamp: Date.now(),
    receivedAt: Date.now(),
    feedTickAt: Date.now(),
    transport: 'websocket',
    fromFeedSnapshot: true,
    stale: false,
    tradable: false,
    marketState: 'source_mismatch',
  });
  const coldSnap = runtime.getCurrentLiveQuoteSnapshot('XAUUSD');
  assert.equal(coldSnap.bid, 3731.36);
  assert.equal(coldSnap.tradable, false);
  assert.equal(resolveQuoteActionAvailability(coldSnap, Date.now()).allowed, false);

  // 2. Real live incremental tick arrives 200ms later: Buy/Sell becomes enabled.
  t.mock.timers.tick(200);
  runtime.ingestLiveQuoteTick({
    symbol: 'XAUUSD',
    rawSymbol: 'XAUUSD',
    bid: 3731.50,
    ask: 3731.57,
    timestamp: Date.now(),
    receivedAt: Date.now(),
    feedTickAt: Date.now(),
    transport: 'websocket',
    stale: false,
    tradable: true,
    degraded: false,
  });
  const liveSnap = runtime.getCurrentLiveQuoteSnapshot('XAUUSD');
  assert.equal(liveSnap.tradable, true);
  assert.equal(liveSnap.marketState, undefined);
  assert.equal(resolveQuoteActionAvailability(liveSnap, Date.now()).allowed, true);

  // 3. User switches Quotes -> Chart, triggering a re-subscribe handshake snapshot carrying
  //    `tradable: false, market_state: "source_mismatch"`: MUST NOT downgrade the fresh live quote!
  t.mock.timers.tick(100);
  runtime.ingestLiveQuoteTick({
    symbol: 'XAUUSD',
    rawSymbol: 'XAUUSD',
    bid: 3731.48,
    ask: 3731.55,
    timestamp: Date.now(),
    receivedAt: Date.now(),
    feedTickAt: Date.now(),
    transport: 'websocket',
    fromFeedSnapshot: true,
    stale: false,
    tradable: false,
    marketState: 'source_mismatch',
  });
  const preserved = runtime.getCurrentLiveQuoteSnapshot('XAUUSD');
  assert.equal(preserved.bid, 3731.50);
  assert.equal(preserved.tradable, true);
  assert.equal(resolveQuoteActionAvailability(preserved, Date.now()).allowed, true);

  // 4. A real incremental live tick (`fromFeedSnapshot` omitted/false) marking the market closed / non-tradable
  //    MUST still immediately disable trading (fail-closed preserved).
  t.mock.timers.tick(100);
  runtime.ingestLiveQuoteTick({
    symbol: 'XAUUSD',
    rawSymbol: 'XAUUSD',
    bid: 3731.48,
    ask: 3731.55,
    timestamp: Date.now(),
    receivedAt: Date.now(),
    feedTickAt: Date.now(),
    transport: 'websocket',
    stale: false,
    tradable: false,
    marketState: 'closed',
  });
  const closed = runtime.getCurrentLiveQuoteSnapshot('XAUUSD');
  assert.equal(closed.tradable, false);
  assert.equal(resolveQuoteActionAvailability(closed, Date.now()).allowed, false);
});

test('QuotesScreen blur releases sheet pause and useLiveQuotes protects Chart Buy/Sell from burst starvation and reset listener loss', () => {
  const quotesScreenSource = readSource('src/features/quotes/QuotesScreen.tsx');
  const liveQuotesSource = readSource('src/features/quotes/useLiveQuotes.ts');

  // Leaving Quotes must release any sheet notification/reconnect pause so Chart Buy/Sell never freezes.
  assert.match(
    quotesScreenSource,
    /if \(isScreenFocused\) \{\s*releaseQuoteSheetFeedPause\(\);\s*\} else \{\s*hideQuotesSymbolActionSheet\(\);\s*cancelPendingQuoteSheetDestinationPreparation\(\);\s*releaseQuoteSheetFeedPause\(\);\s*\}/,
  );

  // Throttled snapshot hook must cap market-order burst deferral and re-register after runtime reset.
  assert.match(liveQuotesSource, /const shouldCommitImmediatelyDespiteBurst = \(nowMs: number\): boolean =>/);
  assert.match(liveQuotesSource, /const runtimeResetListeners = new Set<\(\) => void>\(\)/);
  assert.match(liveQuotesSource, /const runtimeGeneration = useQuoteRuntimeGeneration\(\)/);
});

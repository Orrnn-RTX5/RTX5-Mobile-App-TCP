// =============================================================================
// FILE: src/features/quotes/quotesVolumeBackfill.test.ts
//
// Verifies that backend volume (from WS ticks, REST /quotes, or D1 candle
// backfill) flows cleanly into the Quotes screen ("Vol: <value>") across all
// Step 2 volume aliases without fabricating prices or leaking across sessions.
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

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const activateSession = (accountLogin = '10001') =>
  sessions.activateBrokerSession(
    sessions.beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin,
      apiBase: 'https://services.broker-a.com/api/v2',
      feedWsBase: 'wss://services.broker-a.com/ws/feed',
      tradeWsBase: 'wss://services.broker-a.com/ws/v2',
      feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
      servicesDomain: 'services.broker-a.com',
      configVersion: 'cfg-1',
    },
    { accessToken: 'token-1', refreshToken: '', expiresAt: '2099-01-01T00:00:00.000Z' },
  );

function loadLiveQuotesSandbox() {
  sessions.__resetActiveBrokerSessionForTests();
  activateSession();
  const exports: Record<string, any> = {};
  const tradingState = {
    quotes: {} as Record<string, any>,
    setQuote: (sym: string, patch: Record<string, unknown>) => {
      const key = symbols.normalizeSymbol(sym);
      tradingState.quotes[key] = { ...(tradingState.quotes[key] || {}), ...patch };
    },
  };
  const prefs = { brokerId: 'broker-a', isLoggedIn: true };

  const dependencies: Record<string, unknown> = {
    react: {},
    'react-native': { Platform: { OS: 'android' } },
    '../../api/apiClient': { apiClient: () => { throw new Error('Unexpected network'); } },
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
    '../../utils/securityRedaction': { redactDiagnosticValue: (v: unknown) => v },
    '../../market/quoteLatencyMetrics': {
      quoteLatencyMonotonicNow: () => 0,
      recordQuoteCacheCommit: () => {},
      resetQuoteLatencyMetrics: () => {},
    },
    '../../market/quoteSnapshotReconcileRuntime': { subscribeQuoteSnapshotReconcile: () => () => {} },
    '../../market/executionQuoteSource': { registerExecutionQuoteReader: () => () => {} },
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
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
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

  return { exports, tradingState };
}

test('ingestLiveQuoteVolumeUpdate populates quote Vol from candle backfill without fabricating prices or shrinking D1 volume', () => {
  const { exports } = loadLiveQuotesSandbox();

  try {
    // Before any priced tick arrives, volume backfill must NOT fabricate a price snapshot.
    exports.ingestLiveQuoteVolumeUpdate('EURUSD', { volume: 1245, tickVolume: 1245, realVolume: 85000 });
    assert.equal(exports.getCurrentLiveQuoteSnapshot('EURUSD'), undefined);

    // First live tick (omitting volume) immediately picks up the pending session-scoped volume.
    exports.ingestLiveQuoteTick({
      symbol: 'EURUSD',
      rawSymbol: 'EURUSD',
      bid: 1.0845,
      ask: 1.0847,
      transport: 'websocket',
      receivedAt: 1_800_000_000_000,
      timestamp: 1_800_000_000_000,
    });

    const afterFirstTick = exports.getCurrentLiveQuoteSnapshot('EURUSD');
    assert.equal(afterFirstTick?.volume, 1245);
    assert.equal(afterFirstTick?.volumeSource, 'backend');

    // Non-D1 backfill must NOT overwrite an already-positive quote volume.
    exports.ingestLiveQuoteVolumeUpdate('EURUSD', { volume: 22, tickVolume: 22 });
    assert.equal(exports.getCurrentLiveQuoteSnapshot('EURUSD')?.volume, 1245);

    // D1 candle backfill with preferHigher keeps Math.max and updates tickVolume/realVolume.
    exports.ingestLiveQuoteVolumeUpdate(
      'EURUSD',
      { volume: 1000, tickVolume: 1000, realVolume: 90000 },
      { preferHigher: true },
    );
    assert.equal(exports.getCurrentLiveQuoteSnapshot('EURUSD')?.volume, 1245);

    exports.ingestLiveQuoteVolumeUpdate(
      'EURUSD',
      { volume: 1580, tickVolume: 1580, realVolume: 120000 },
      { preferHigher: true },
    );
    const updated = exports.getCurrentLiveQuoteSnapshot('EURUSD');
    assert.equal(updated?.volume, 1580);
    assert.equal(updated?.tickVolume, 1580);
    assert.equal(updated?.realVolume, 120000);
    assert.equal(updated?.bid, 1.0845);
  } finally {
    exports.resetLiveQuoteSnapshotRuntimeState();
    sessions.__resetActiveBrokerSessionForTests();
  }
});

test('QuotesScreen renders rounded Vol: <value> and wires D1 candle volume backfill alongside live quotes', () => {
  const quotesSource = readSource('src/features/quotes/QuotesScreen.tsx');
  const backfillSource = readSource('src/features/quotes/useWatchlistCandleVolumeBackfill.ts');

  assert.match(quotesSource, /volumeLabel\(item\.volume \?\? item\.cachedVolume\)/);
  assert.match(quotesSource, /const rounded = Math\.round\(volume\)/);
  assert.match(quotesSource, /useWatchlistCandleVolumeBackfill\(quoteFeedSymbols, quoteStickyFeedActive, isPublicDemoMarket\)/);

  assert.match(backfillSource, /getCandleHistory/);
  assert.match(backfillSource, /getOrrnnDemoPublicCandles/);
  assert.match(backfillSource, /ingestLiveQuoteVolumeUpdate/);
  assert.doesNotMatch(backfillSource, /setInterval\s*\(/);
});

test('selectLatestPositiveCandleVolume skips synthetic volume: 0 bars and falls back to 0 only if all bars are 0', () => {
  const backfillSource = readSource('src/features/quotes/useWatchlistCandleVolumeBackfill.ts');
  const sourceFile = ts.createSourceFile(
    'useWatchlistCandleVolumeBackfill.ts',
    backfillSource,
    ts.ScriptTarget.ES2020,
    true,
  );
  const helperCode = sourceFile.statements
    .filter((stmt) => !ts.isImportDeclaration(stmt))
    .map((stmt) => stmt.getText(sourceFile))
    .join('\n');
  const exportsObj: Record<string, any> = {};
  vm.runInNewContext(
    ts.transpileModule(helperCode, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    { exports: exportsObj },
  );

  const selectLatestPositiveCandleVolume = exportsObj.selectLatestPositiveCandleVolume as (
    candles: readonly ({ volume?: number; tickVolume?: number; realVolume?: number } | null | undefined)[],
  ) => { volume?: number; tickVolume?: number; realVolume?: number } | null;

  const plain = <T>(value: T): T => (value ? { ...value } : value);

  // Synthetic volume=0 on newest UTC daily bar must fall back to previous bar with volume > 0.
  assert.deepEqual(
    plain(
      selectLatestPositiveCandleVolume([
        { volume: 4200, tickVolume: 4200 },
        { volume: 0, tickVolume: 0 },
      ]),
    ),
    { volume: 4200, tickVolume: 4200 },
  );

  // Positive volume on newest bar wins immediately.
  assert.deepEqual(
    plain(
      selectLatestPositiveCandleVolume([
        { volume: 4200, tickVolume: 4200 },
        { volume: 185, tickVolume: 185 },
      ]),
    ),
    { volume: 185, tickVolume: 185 },
  );

  // Only when every bar has 0 volume do we fall back to 0.
  assert.deepEqual(
    plain(
      selectLatestPositiveCandleVolume([
        { volume: 0, tickVolume: 0 },
        { volume: 0, tickVolume: 0 },
      ]),
    ),
    { volume: 0, tickVolume: 0 },
  );

  // Empty or non-volume bars return null.
  assert.equal(selectLatestPositiveCandleVolume([]), null);

  // Verify useWatchlistLiveQuotes subscribes to useQuoteRuntimeGeneration() so runtime resets re-bind feeds.
  const liveQuotesSource = readSource('src/features/quotes/useLiveQuotes.ts');
  const watchlistStart = liveQuotesSource.indexOf('export function useWatchlistLiveQuotes');
  const watchlistEnd = liveQuotesSource.indexOf('export function useLiveQuoteSnapshot', watchlistStart);
  const watchlistBody = liveQuotesSource.slice(watchlistStart, watchlistEnd);
  assert.match(watchlistBody, /const runtimeGeneration = useQuoteRuntimeGeneration\(\);/);
  assert.match(watchlistBody, /\[\s*active,\s*cacheNamespace,\s*normalizedSymbolsKey,\s*runtimeGeneration,\s*subscriptionSymbolsKey\s*\]/);
});

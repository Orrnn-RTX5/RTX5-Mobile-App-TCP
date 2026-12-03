// =============================================================================
// FILE: tests/memory/low-end-and-network-resilience.test.ts
//
// WHAT THIS FILE TESTS:
//   End-to-end regression suite for v1.4.0 low-end device (2 GB RAM / older
//   Android 7-10 & older iPhones), bundle-size, and low-bandwidth resilience:
//     1. Zero `@expo/vector-icons` barrel imports across `src/` & `app/`
//        (eliminates ~4.7 MB of unused icon TTF fonts + glyphmap JSONs).
//     2. ES2017 WebView compatibility for Android 7-10 System WebViews
//        (zero optional chaining / nullish coalescing in `LIGHTWEIGHT_CHARTS_JS`,
//        zero CSS `inset:`, guarded `ResizeObserver`).
//     3. Android < 12 software blur & dead `<BlurView>` elimination.
//     4. 2 GB-RAM memory tier (`devicePerformanceTier`), memoryWarning latch,
//        on-demand prewarm guards, and `registerMemoryPressureListener` trimming
//        across `liveCandleStream`, `useTradingState`, `usePositionsState`,
//        `ChartScreen.native`, and `QuotesAddSymbolHost`.
//     5. Exact RTX5 `GET /api/v2/binary-candles/{symbol}` 64-byte decoder
//        (`decodeRtx5RawBinaryCandles`) and loopback wiring in `candles.ts`.
//     6. Low-internet & API contract fixes (local-first `/api/tcp-client/status`,
//        WS-healthy 30s REST polling backoff, `rtx5-demo` acceptance, `depth.ts`
//        channel-case fix & dead stream removal, zero `logo.clearbit.com`).
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { LIGHTWEIGHT_CHARTS_JS } from '../../src/features/chart/rendering/lightweightChartsBundle';
import { decodeRtx5RawBinaryCandles } from '../../src/domain/candles/core/candleUtils';
import { LiveCandleStreamManager } from '../../src/domain/candles/stream/liveCandleStream/manager';
import {
  __resetDevicePerformanceTierForTests,
  hasObservedMemoryPressure,
  shouldConserveDeviceMemory,
} from '../../src/utils/devicePerformanceTier';
import {
  __resetMemoryPressureForTests,
  dispatchMemoryPressureTrim,
} from '../../src/utils/memoryPressure';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function collectRuntimeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRuntimeFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test('zero @expo/vector-icons barrel imports and zero dead logo.clearbit.com fetches remain in runtime code', () => {
  const files = [
    ...collectRuntimeFiles(resolve(process.cwd(), 'src')),
    ...collectRuntimeFiles(resolve(process.cwd(), 'app')),
  ];
  assert.ok(files.length > 100, 'expected to scan runtime source files');

  const barrelOffenders: string[] = [];
  const clearbitOffenders: string[] = [];
  for (const filePath of files) {
    const src = readFileSync(filePath, 'utf8');
    if (/(?:from|require\()\s*['"]@expo\/vector-icons['"]/.test(src)) {
      barrelOffenders.push(filePath);
    }
    if (src.includes('logo.clearbit.com')) {
      clearbitOffenders.push(filePath);
    }
  }

  assert.deepEqual(barrelOffenders, [], 'all icons must use direct subpath imports (@expo/vector-icons/Ionicons)');
  assert.deepEqual(clearbitOffenders, [], 'sunset logo.clearbit.com must not be referenced in runtime code');
});

test('WebView chart bundle and inline HTML stay ES2017-safe for Android 7-10 System WebViews', () => {
  assert.equal(/\?\.(?!\d)/.test(LIGHTWEIGHT_CHARTS_JS), false, 'LIGHTWEIGHT_CHARTS_JS must not contain optional chaining');
  assert.equal(LIGHTWEIGHT_CHARTS_JS.includes('??'), false, 'LIGHTWEIGHT_CHARTS_JS must not contain nullish coalescing');

  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.doesNotMatch(chartHtml, /\binset\s*:\s*0\b/, 'CSS inset shorthand breaks Chrome < 87 / iOS < 14.5 WebViews');
  assert.match(chartHtml, /typeof ResizeObserver === 'function'/);
});

test('2 GB-RAM conservation tier latches on memoryWarning and guards heavy prewarms and blurs', () => {
  __resetMemoryPressureForTests();
  __resetDevicePerformanceTierForTests(false);
  try {
    assert.equal(hasObservedMemoryPressure(), false);
    assert.equal(shouldConserveDeviceMemory(), false);

    dispatchMemoryPressureTrim('memoryWarning');
    assert.equal(hasObservedMemoryPressure(), true);
    assert.equal(shouldConserveDeviceMemory(), true);
  } finally {
    __resetDevicePerformanceTierForTests(null);
  }

  const actionSheet = readSource('src/features/quotes/QuotesSymbolActionSheet.tsx');
  const symbolDetails = readSource('src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx');
  const startupBoot = readSource('src/features/chart/useChartSurfaceStartupBoot.ts');
  const sidebarHost = readSource('src/ui/components/SidebarDestinationHost.tsx');
  const slideLayer = readSource('src/ui/components/IosRetainedSlideLayer.tsx');
  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  const chartNative = readSource('src/features/chart/ChartScreen.native.tsx');
  const tradingState = readSource('src/state/tradingState.ts');
  const positionsState = readSource('src/state/positionsState.ts');

  assert.match(actionSheet, /blurMethod=[\s\S]{0,160}dimezisBlurViewSdk31Plus/);
  assert.doesNotMatch(actionSheet, /blurMethod=[\s\S]{0,160}['"]dimezisBlurView['"]/);
  assert.doesNotMatch(symbolDetails, /<BlurView\b/);
  assert.match(startupBoot, /if \(shouldConserveDeviceMemory\(\)\) \{\s*return undefined;\s*\}/);
  assert.match(sidebarHost, /shouldConserveDeviceMemory\(\)/);
  assert.match(slideLayer, /React\.Children\.toArray\(props\.children\)\.length === 0/);
  assert.match(quotesScreen, /if \(prewarmed \|\| shouldConserveDeviceMemory\(\)\) return undefined;/);
  assert.match(chartNative, /cachedChartWebViewPayload = null;/);
  assert.match(tradingState, /maxKeepQuotes/);
  assert.match(positionsState, /registerMemoryPressureListener\(/);
});

test('LiveCandleStreamManager.trimMemoryForPressure trims deep history and drops zero-consumer entries', () => {
  const manager = new LiveCandleStreamManager({
    fetchHistory: async () => ({
      symbol: 'EURUSD',
      timeframe: 'M1',
      count: 0,
      candles: [],
      closedCandles: [],
      currentCandle: null,
      priceBasis: 'bid',
      provenance: {
        identity: { brokerId: 'orrnn', accountLogin: '1', sessionEpoch: 1 },
        apiBase: '',
        cacheNamespace: 'orrnn:1:1',
        credentialGeneration: 1,
        credentialIdentity: 'orrnn:1',
      },
    }),
  });

  const makeBars = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      time: 1_700_000_000 + i * 60,
      open: 1.1,
      high: 1.11,
      low: 1.09,
      close: 1.105,
      volume: 10,
      tickVolume: 10,
      closed: true,
    }));

  const unsubActive = manager.subscribe('EURUSD', 'M1', () => {});
  const activeEntry = manager.entries.get('EURUSD:M1')!;
  activeEntry.historyCandles = makeBars(2000);
  activeEntry.candles = makeBars(2000);

  // Add a synthetic zero-consumer stale entry.
  manager.entries.set('GBPUSD:M5', { ...activeEntry, key: 'GBPUSD:M5', symbol: 'GBPUSD', consumers: 0, listeners: new Set() });

  manager.trimMemoryForPressure('memoryWarning');
  assert.equal(manager.entries.has('GBPUSD:M5'), false, 'zero-consumer entry must be disposed under memoryWarning');
  assert.equal(activeEntry.historyCandles.length, 400, 'active historyCandles must cap at 400 under memoryWarning');
  assert.equal(activeEntry.candles.length, 400, 'active candles must cap at 400 under memoryWarning');
  assert.equal(activeEntry.candles[activeEntry.candles.length - 1].time, 1_700_000_000 + 1999 * 60);

  unsubActive();
});

test('decodeRtx5RawBinaryCandles decodes exact backend [Count:u32_le][64B record] binary candle payloads', () => {
  const count = 2;
  const buf = new Uint8Array(4 + count * 64);
  const view = new DataView(buf.buffer);
  view.setUint32(0, count, true);

  const writeBar = (idx: number, sym: string, timeSec: number, o: number, h: number, l: number, c: number, tickVol: number, closed: boolean) => {
    const off = 4 + idx * 64;
    for (let i = 0; i < sym.length; i += 1) {
      buf[off + i] = sym.charCodeAt(i);
    }
    view.setBigInt64(off + 16, BigInt(timeSec), true);
    view.setFloat64(off + 24, o, true);
    view.setFloat64(off + 32, h, true);
    view.setFloat64(off + 40, l, true);
    view.setFloat64(off + 48, c, true);
    view.setUint32(off + 56, tickVol, true);
    buf[off + 60] = closed ? 0x01 : 0x00;
    buf[off + 61] = 1; // M1
  };

  writeBar(0, 'XAUUSD', 1_775_738_220, 3020.5, 3025.0, 3019.0, 3023.25, 142, true);
  writeBar(1, 'XAUUSD', 1_775_738_280, 3023.25, 3026.5, 3022.0, 3025.75, 88, false);

  const decoded = decodeRtx5RawBinaryCandles(buf);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].time, 1_775_738_220);
  assert.equal(decoded[0].open, 3020.5);
  assert.equal(decoded[0].high, 3025.0);
  assert.equal(decoded[0].low, 3019.0);
  assert.equal(decoded[0].close, 3023.25);
  assert.equal(decoded[0].tickVolume, 142);
  assert.equal(decoded[0].closed, true);
  assert.equal(decoded[1].time, 1_775_738_280);
  assert.equal(decoded[1].tickVolume, 88);
  assert.equal(decoded[1].closed, false);
});

test('low-internet and API contract fixes are wired across candles, polling, latency, demo, depth, and socket', () => {
  const candlesApi = readSource('src/domain/candles/api/candles.ts');
  const tradeScreen = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const chartNative = readSource('src/features/chart/ChartScreen.native.tsx');
  const journalHook = readSource('src/features/settings/JournalScreen/serverJournal/useServerJournal.ts');
  const latency = readSource('src/state/connectionLatency.ts');
  const publicDemo = readSource('src/api/publicDemo.ts');
  const depth = readSource('src/api/depth.ts');
  const socket = readSource('src/api/ws/socket.ts');

  assert.match(candlesApi, /\/binary-candles\/\$\{pathSymbol\}/);
  assert.match(candlesApi, /decodeRtx5RawBinaryCandles/);
  assert.match(tradeScreen, /connectionState === 'connected'[\s\S]*30_000/);
  assert.match(chartNative, /connectionState === 'connected'[\s\S]*30_000/);
  assert.match(journalHook, /shouldConserveDeviceMemory\(\)/);
  assert.match(latency, /statusUrl:\s*rewriteBridgeHttpUrl\(`\$\{bridgeOrigin\}\/api\/tcp-client\/status`\)/);
  assert.match(publicDemo, /status\?\.service === 'rtx5-demo'/);
  assert.match(depth, /const expectedChannelUpper = channel\.toUpperCase\(\);/);
  assert.doesNotMatch(depth, /__rtx5_binary_stream/);
  assert.match(socket, /createFeedWebSocket\(wsUrl,\s*Platform\.OS\)/);
});

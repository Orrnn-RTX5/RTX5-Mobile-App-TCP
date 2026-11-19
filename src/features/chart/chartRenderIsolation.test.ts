// =============================================================================
// FILE: chartRenderIsolation.test.ts
//
// Tests that keep the Chart screen fast while prices stream in. The screen should only rebuild
// heavy parts (trade lines, markers) when something structural changes, not on every price tick.
// Live price movement is painted straight into the chart WebView instead of waiting for React. How
// it checks: the first two tests run the real "signature" functions (short text summaries used to
// see if something really changed). The last test reads the Chart screen and the live trade
// overlay bridge as text and searches for the required code.
// =============================================================================

// Test tools, file reading helpers and the two signature functions under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildChartMarkerCandleTimeSignature,
  buildChartPositionStructuralSignature,
} from './chartRenderIsolation';

// The position signature stays the same when only the current price or P/L changes, but changes
// when TP, volume, swap or commission change. Swap is the overnight fee; commission is the
// broker's fee.
test('position structural signature ignores price and P/L-only ticks', () => {
  // One sample EURUSD buy, and the same position after a price tick.
  const before = [{
    id: '42',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.01,
    openPrice: 1.08,
    currentPrice: 1.081,
    pnl: 1,
    swap: 0,
    openTime: '2026-07-22 10:00:00',
    sl: 1.07,
    tp: 1.09,
  }];

  const afterTick = [{ ...before[0], currentPrice: 1.082, pnl: 2 }];

  assert.equal(
    buildChartPositionStructuralSignature(afterTick),
    buildChartPositionStructuralSignature(before),
  );

  // Each structural change gives a different signature.
  assert.notEqual(
    buildChartPositionStructuralSignature([{ ...afterTick[0], tp: 1.095 }]),
    buildChartPositionStructuralSignature(before),
  );

  assert.notEqual(
    buildChartPositionStructuralSignature([{ ...afterTick[0], volume: 0.02 }]),
    buildChartPositionStructuralSignature(before),
  );

  assert.notEqual(
    buildChartPositionStructuralSignature([{ ...afterTick[0], swap: -0.25 }]),
    buildChartPositionStructuralSignature(before),
  );

  assert.notEqual(
    buildChartPositionStructuralSignature([{ ...afterTick[0], commission: -0.1 }]),
    buildChartPositionStructuralSignature(before),
  );
});

// The marker signature ignores price changes in the candle that is still forming, but changes when
// a new candle (a new time) is added. Markers depend only on candle times.
test('marker candle signature ignores forming OHLC changes but tracks candle-time structure', () => {
  const before = [
    { time: 100, open: 1, high: 2, low: 0.5, close: 1.5 },
    { time: 160, open: 1.5, high: 2, low: 1, close: 1.8 },
  ];

  const formingTick = [before[0], { ...before[1], high: 2.2, close: 2.1 }];

  assert.equal(
    buildChartMarkerCandleTimeSignature(formingTick),
    buildChartMarkerCandleTimeSignature(before),
  );

  assert.notEqual(
    buildChartMarkerCandleTimeSignature([...formingTick, { ...formingTick[1], time: 220 }]),
    buildChartMarkerCandleTimeSignature(before),
  );
});

// The Chart screen updates its React state at most every 400 ms, while the live price is painted
// directly. Static markers and price lines are remembered and not rebuilt on ticks.
test('native Chart isolates static markers and slow React commits without delaying direct live paints', () => {
  // Read the Chart screen and the live trade overlay bridge as text.
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );

  const tradeOverlayBridgeSource = readFileSync(
    resolve(
      process.cwd(),
      'src/features/chart/components/ChartTradeOverlayLiveBridge.tsx',
    ),
    'utf8',
  );

  // React state for quotes and candles is updated at most every 400 ms.
  assert.match(source, /const CHART_SCREEN_QUOTE_COMMIT_INTERVAL_MS = 400/);
  assert.match(source, /const CHART_SCREEN_CANDLE_COMMIT_INTERVAL_MS = 400/);

  // The trade overlay bridge listens to the quote with no delay, waits for real feed data, and
  // draws nothing itself. It is keyed by the quote scope, so it restarts on a new symbol or
  // account.
  assert.match(tradeOverlayBridgeSource, /useLiveSymbolQuote\(symbol, active, 0\)/);
  assert.match(tradeOverlayBridgeSource, /hasLiveQuoteFeedData\(liveQuote\)/);
  assert.match(tradeOverlayBridgeSource, /return null/);
  assert.match(source, /key=\{chartTradeDisplayQuoteScopeKey\}/);

  // Live candles use the 400 ms update interval.
  assert.match(source, /useLiveCandles\(\s*chartSymbol,\s*chartTimeframe,\s*chartDataActive,\s*CHART_SCREEN_CANDLE_COMMIT_INTERVAL_MS/);

  // The direct paint reads candles straight from the candle engine, puts the exact live quote into
  // the last candle and price line, and sends it to the WebView in one step.
  assert.match(
    source,
    /const readRenderableCanonicalCandles = useCallback\(\(\) => \{[\s\S]*liveCandlesEngine\.getCandles\(chartSymbol, chartTimeframe\)/,
    'the direct paint path must read the canonical engine rather than a delayed React snapshot',
  );

  assert.match(
    source,
    /const paintCanonicalLiveTick = \(allowUnchangedSnapshot = false\) => \{[\s\S]*const exactQuote = readExactChartQuoteForScope\([\s\S]*updateLiveTick\(/,
    'each direct paint must atomically project the exact quote into the WebView candle and price line',
  );

  // When the screen resumes, one paint runs at once; after that, engine updates are merged into at
  // most one paint per frame.
  assert.match(
    source,
    /livePaintPending = true;\s*pendingAllowUnchangedSnapshot = true;\s*flushCanonicalLivePaint\(\);[\s\S]*liveCandlesEngine\.subscribe\(\s*chartSymbol,\s*chartTimeframe,\s*scheduleCanonicalLivePaint/,
    'resume must flush immediately while engine updates use the frame-coalesced canonical paint scheduler',
  );

  // The old separate price line flush is gone.
  assert.doesNotMatch(source, /requestMarketPriceLineFlush|pendingMarketPriceLinesRef/);

  // Markers and price lines are remembered values (recalculated only when their inputs change);
  // price lines are built without candles.
  assert.match(source, /const overlayMarkers = useMemo\([\s\S]*buildChartOverlayMarkers/);
  assert.match(source, /const overlayPriceLines = useMemo\([\s\S]*candles: EMPTY_DISPLAY_CANDLES/);

  // No query "data" field that falls back to a new empty list when unpacked. That would make a new
  // list on every render and break the remembered values above.
  assert.doesNotMatch(source, /data:\s*\w+\s*=\s*\[\]/);

  // The price line calculation must not depend on closed positions or candles, so ticks and
  // history changes do not rebuild it.
  const priceLinesMemo = source.slice(
    source.indexOf('const overlayPriceLines = useMemo'),
    source.indexOf('const overlayPayload = useMemo'),
  );

  assert.doesNotMatch(priceLinesMemo, /closedPositions|overlayCandles/);
});

// =============================================================================
// FILE: liveChartPreviewContextIsolationSource.test.ts
//
// Tests that the live chart preview never mixes data from different charts. The live chart preview
// is a smaller chart in its own WebView (a small built-in browser). The WebView stays mounted
// (kept alive) while the user changes symbol or timeframe, so old messages could arrive late and
// paint the wrong candles. To stop this, every data message carries a "data context key" (broker
// account + symbol + timeframe) and a "generation" number that grows with each change. The page
// inside the WebView drops messages with an old key or an older generation.
//
// How it checks: it reads LiveChartPreview.native.tsx as text and searches for exact code
// patterns.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The source text of the phone version of the live chart preview.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/preview/LiveChartPreview.native.tsx'),
  'utf8',
);

// Rule: the context key is built from the broker account, the cleaned symbol and the cleaned
// timeframe. The page has a check function that drops older generations, and every way of sending
// data (first build, data update, price lines) passes both the key and the generation.
test('retained preview WebView keys every data transaction by broker, symbol, and timeframe generation', () => {
  assert.match(source, /const previewDataContextKey = useMemo/);
  assert.match(source, /brokerCredentialScopeKey/);
  assert.match(source, /normalizeSymbol\(symbol\)/);
  assert.match(source, /normalizeTimeframeStrict\(timeframe\)/);
  assert.match(source, /function acceptPreviewDataContext\(dataContextKey, dataGeneration\)/);
  assert.match(source, /generation < window\._previewDataGeneration/);
  assert.match(source, /initChart\([^;]+previewDataContextKey[^;]+previewDataGeneration/);
  assert.match(source, /updateChartData\([^;]+previewDataContextKey[^;]+previewDataGeneration/);
  assert.match(source, /setPriceLines\([^;]+previewDataContextKey[^;]+previewDataGeneration/);
});

// Rule: the preview decides if it must redraw by comparing a signature of the whole candle list
// (plus the Renko brick size), not just the last candle. The WebView key never uses the data
// context key, because a new key would rebuild the whole WebView and cause a blank flash.
test('preview replacement compares the complete candle series and keeps the WebView mounted', () => {
  assert.match(
    source,
    /const previewDataSignature = useMemo\([\s\S]*JSON\.stringify\(\{[\s\S]*candles: previewCandles,[\s\S]*renkoBrickSize:/,
  );

  assert.match(source, /lastRenderedDataSignatureRef\.current !== previewDataSignature/);
  assert.match(source, /key=\{PREVIEW_DEV_SOURCE_KEY\}/);
  assert.doesNotMatch(source, /key=\{previewDataContextKey\}/);
});

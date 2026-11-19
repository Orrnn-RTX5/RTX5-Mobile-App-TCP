// =============================================================================
// FILE: liveChartPreviewPriceColor.test.ts
//
// Tests the color of the live price label in the live chart preview
// (liveChartPreviewPriceColor.ts). The live chart preview is a smaller chart in its own WebView (a
// small built-in browser). In "full chart parity" mode (an extra pane of a split chart) it must
// look like the main chart, so the live price color follows the current (forming) candle: green
// when it is up or flat, red when it is down. A stand-alone preview keeps the older rule: the
// color of the last price tick direction.
//
// How it checks: the first two tests run the real color function. The last test reads
// LiveChartPreview.native.tsx as text and searches for exact code patterns.
// =============================================================================

// Test tools, file reading helpers and the color function under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolvePreviewLivePriceColor } from './liveChartPreviewPriceColor';

// Sample up (green) and down (red) candle colors.
const colors = {
  candlesUptrend: '#00A060',
  candlesDowntrend: '#E02020',
};

// In a split pane: a rising candle gives green even if the last tick went down, a falling candle
// gives red even if the last tick went up, and a flat candle counts as up (green).
test('divided live-price color follows the forming candle instead of tick fallback direction', () => {
  assert.equal(resolvePreviewLivePriceColor({
    fullChartParity: true,
    latestCandle: { open: 100, close: 101 },
    fallbackDirection: 'down',
    colors,
  }), colors.candlesUptrend);

  assert.equal(resolvePreviewLivePriceColor({
    fullChartParity: true,
    latestCandle: { open: 101, close: 100 },
    fallbackDirection: 'up',
    colors,
  }), colors.candlesDowntrend);

  assert.equal(resolvePreviewLivePriceColor({
    fullChartParity: true,
    latestCandle: { open: 100, close: 100 },
    fallbackDirection: 'down',
    colors,
  }), colors.candlesUptrend);
});

// A stand-alone preview uses the last tick direction: here it went down, so the color is red even
// though the candle is rising.
test('standalone preview retains last-tick direction behavior', () => {
  assert.equal(resolvePreviewLivePriceColor({
    fullChartParity: false,
    latestCandle: { open: 100, close: 101 },
    fallbackDirection: 'down',
    colors,
  }), colors.candlesDowntrend);
});

// The preview works out one live color and uses it for both the live price line and the countdown
// badge. It must not take the color from the first line in the list, because a trade line could be
// first and then the badge would get the trade color.
test('trade overlays cannot override the divided live-price badge color', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/preview/LiveChartPreview.native.tsx'),
    'utf8',
  );

  assert.match(source, /const liveColor = resolvePreviewLivePriceColor\(\{/);
  assert.match(source, /lines\.push\(\{[\s\S]*color: liveColor,[\s\S]*role: 'live'/);
  assert.match(
    source,
    /setPreviewCandleCountdown\([\s\S]*\$\{JSON\.stringify\(liveColor\)\}/,
  );

  assert.doesNotMatch(source, /lines\[0\]\?\.color/);
});

// =============================================================================
// FILE: chartPreviewRightGapSource.test.ts
//
// Tests the empty space on the right side of the live chart preview. The live chart preview is a
// smaller chart in its own WebView (a small built-in browser). It is used as a stand-alone preview
// (for example on the Chart Properties screen) and as the extra pane when the main chart is split
// into several chart windows ("divided" mode). The "right gap" is the empty room between the
// newest candle and the price axis.
//
// It protects three rules: the stand-alone preview keeps its own small gap and bar width, a
// divided pane uses the same gap and starting view as the main chart, and the preview setting
// never leaks into the main chart.
//
// How it checks: it reads the source files as text and searches for exact code patterns.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text, starting from the project root folder.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// The stand-alone preview uses a right gap of 4 bars and a bar width of 13 on both phone and web.
// A gap of 0 is not allowed, because the newest candle would then touch the price axis.
test('standalone chart previews keep their compact right-gap tuning', () => {
  const sharedSource = readSource('src/features/chart/preview/chartPreviewShared.ts');
  const nativeSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const webSource = readSource('src/features/chart/preview/LiveChartPreview.web.tsx');

  assert.match(
    sharedSource,
    /export const LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET = 4/,
  );

  // The phone version picks this gap and a bar width of 13 when it is not in divided mode. The web
  // version sets the same two values directly.
  assert.match(nativeSource, /: LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET/);
  assert.match(nativeSource, /: 13/);
  assert.match(
    webSource,
    /rightOffset: LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET,[\s\S]*barSpacing: 13/,
  );

  assert.doesNotMatch(nativeSource, /rightOffset: 0/);
  assert.doesNotMatch(webSource, /rightOffset: 0/);
});

// In divided mode the preview uses the main chart's default gap and bar width, and a script that
// opens on the most recent candles, so the panes look like the main chart.
test('divided native preview uses the normal chart gap and recent viewport', () => {
  const nativeSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const viewportSource = readSource(
    'src/features/chart/preview/liveChartPreviewViewportScript.ts',
  );

  // The phone preview uses the main chart defaults and loads the viewport script, and that script
  // opens with the same number of visible candles as the main chart.
  assert.match(nativeSource, /fullChartParity[\s\S]*CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET/);
  assert.match(nativeSource, /CHART_DEFAULT_TIME_SCALE_BAR_SPACING/);
  assert.match(nativeSource, /LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT/);
  assert.match(viewportSource, /function applyPreviewRecentViewport/);
  assert.match(viewportSource, /CHART_DEFAULT_VISIBLE_BAR_MIN/);
  assert.match(viewportSource, /CHART_DEFAULT_VISIBLE_BAR_MAX/);
});

// The preview's small gap value must not be used by the main chart screens or the main chart page,
// so tuning the preview can never change how the main chart looks.
test('preview right-gap tuning does not alter the main Chart viewport', () => {
  for (const relativePath of [
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/chart/ChartScreen.web.tsx',
    'src/features/chart/rendering/ChartWebViewHtml.ts',
  ]) {
    assert.doesNotMatch(
      readSource(relativePath),
      /LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET/,
      relativePath,
    );
  }
});

// Guards Chart Schema & Colors live preview layout:
// 1. Price formatter uses exact instrument decimals (never raw `formatValueBasedPrice` without digits,
//    which expanded floating-point probes to 12 digits and bloated the right price scale inward).
// 2. Native host `onLayout` syncs exact width/height into the WebView so the price scale stays flush right.
// 3. The 3 footer pills (Scheme, Source, Candles) stay on a single horizontal row (`flexWrap: 'nowrap'`).
test('Chart Schema & Colors preview pins right price scale flush and keeps all 3 footer pills on one line', () => {
  const nativeSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const propertiesSource = readSource('src/features/settings/ChartPropertiesScreen.tsx');

  assert.doesNotMatch(nativeSource, /formatter:\s*formatValueBasedPrice/);
  assert.match(nativeSource, /numeric\.toFixed\(safeDecimals\)/);
  assert.match(nativeSource, /window\.resizePreviewViewport = resizeChartToHost;/);
  assert.match(nativeSource, /syncHostViewportToWebView\(nativeEvent\.layout\.width, nativeEvent\.layout\.height\)/);

  assert.match(propertiesSource, /previewFooter:\s*\{[\s\S]*?flexDirection:\s*'row',[\s\S]*?flexWrap:\s*'nowrap'/);
  assert.match(propertiesSource, /previewFooterBadgeFlexible:\s*\{[\s\S]*?flexShrink:\s*1,[\s\S]*?minWidth:\s*0/);
  assert.match(propertiesSource, /previewFooterBadgeFixed:\s*\{[\s\S]*?flexShrink:\s*0/);
  assert.match(propertiesSource, /numberOfLines=\{1\}[\s\S]*?ellipsizeMode="tail"[\s\S]*?style=\{styles\.previewFooterText\}/);
});

// Guards Chart Schema & Colors live preview crosshair contract:
// The preview chart must hide Lightweight Charts' default crosshair lines, axis labels, and
// Area/Line crosshair markers across native (Android/iOS) and web.
test('Chart Schema & Colors live chart preview hides the crosshair by default', () => {
  const nativeSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const webSource = readSource('src/features/chart/preview/LiveChartPreview.web.tsx');

  assert.match(
    nativeSource,
    /crosshair:\s*\{\s*mode:\s*2,\s*vertLine:\s*\{\s*visible:\s*false,\s*labelVisible:\s*false,[\s\S]*?horzLine:\s*\{\s*visible:\s*false,\s*labelVisible:\s*false,/,
  );
  assert.doesNotMatch(nativeSource, /mode:\s*fullChartParity\s*\?\s*2\s*:\s*0/);
  assert.doesNotMatch(nativeSource, /crosshairMarkerVisible:\s*true/);
  assert.match(nativeSource, /crosshairMarkerVisible:\s*false/);

  assert.match(
    webSource,
    /crosshair:\s*\{\s*mode:\s*CrosshairMode\.Hidden,\s*vertLine:\s*\{\s*visible:\s*false,\s*labelVisible:\s*false,[\s\S]*?horzLine:\s*\{\s*visible:\s*false,\s*labelVisible:\s*false,/,
  );
  assert.doesNotMatch(webSource, /CrosshairMode\.Normal/);
  assert.doesNotMatch(webSource, /crosshairMarkerVisible:\s*true/);
  assert.match(webSource, /crosshairMarkerVisible:\s*false/);
});

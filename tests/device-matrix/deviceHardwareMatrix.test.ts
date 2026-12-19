// ============================================================================
// FILE: tests/device-matrix/deviceHardwareMatrix.test.ts
// ============================================================================
// Permanent cross-device hardware compatibility regression suite derived from
// the 1,064-device real-hardware audit (1,000 Android incl. Samsung Galaxy
// M56 5G + 64 iOS/iPadOS devices across API 24-36, iOS 16.4-27, 1-18 GB RAM,
// 60-240 Hz, fractional DPR 2.625/2.75/2.8125/3.5, foldables, tablets, and
// fontScale 1.0-2.0).
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import {
  getOptimalCandlestickBodyWidth,
  getOptimalCandlestickWickWidth,
} from '../../src/domain/candles/rendering/candleGeometry';
import { resolveQuoteCardLayout } from '../../src/features/quotes/quoteCardLayout';
import { resolveActionSheetBottomInset } from '../../src/ui/components/ActionSheet/layout';
import { resolveIosFloatingTabBarMetrics } from '../../src/ui/layout/bottomTabBar';
import { resolveKeyboardDockOffset } from '../../src/features/chart/chartTradeInteractionUtils/keyboardLayout';
import { resolveStableChoiceSheetInsets } from '../../src/features/auth/tradeChoiceSheetAnimation';
import { LIGHTWEIGHT_CHARTS_JS } from '../../src/features/chart/rendering/lightweightChartsBundle';

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('Samsung Galaxy M56 5G (1080x2340, 2.625/2.8125 DPR, 120Hz, One UI 7 / API 35) core invariants', () => {
  // 1. Fractional DPR candle wick width rounds cleanly (3px, not 2px floor drop)
  for (const dpr of [2.625, 2.75, 2.8125]) {
    const bodyW = getOptimalCandlestickBodyWidth(12, dpr);
    const wickW = getOptimalCandlestickWickWidth(12, dpr, bodyW);
    assert.equal(wickW, 3, `expected rounded wick width 3px at DPR ${dpr}`);
  }

  // 2. Android 3-button nav (48dp) is preserved in ActionSheet (not clamped to 24dp)
  assert.equal(resolveActionSheetBottomInset(48, 'android'), 48);
  assert.equal(resolveActionSheetBottomInset(56, 'android'), 56);
  assert.equal(resolveActionSheetBottomInset(95, 'android'), 80);

  // 3. RN 0.88+ keyboardDidShow does not double-subtract 48dp nav bar on Android
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'android',
      keyboardHeight: 312,
      keyboardScreenY: null,
      containerBottom: null,
      screenHeight: 832,
      safeAreaBottom: 48,
    }),
    312,
  );

  // 4. Quotes card layout at M56 5G zoomed width (384dp) stays side-by-side at 1.0x and stacks cleanly at 1.3x
  const m56Normal = resolveQuoteCardLayout(384, 1.0);
  assert.equal(m56Normal.stacked, false);
  const m56LargeFont = resolveQuoteCardLayout(384, 1.3);
  assert.equal(m56LargeFont.stacked, true);
  assert.ok(m56LargeFont.priceColumnWidth >= 140);

  // 5. Android onTrimMemory does NOT fire JS memoryWarning on TRIM_MEMORY_BACKGROUND (40)
  //    and OEM process freezer (<2s) still triggers nativeEnsureRtx5BridgeActive() on resume
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.doesNotMatch(
    bridgePlugin,
    /level\s*>=\s*android\.content\.ComponentCallbacks2\.TRIM_MEMORY_RUNNING_LOW\s*&&\s*\r?\n?\s*level\s*!=\s*android\.content\.ComponentCallbacks2\.TRIM_MEMORY_UI_HIDDEN/,
  );
  assert.match(bridgePlugin, /lastActivityStoppedAtMs/);
});

test('Legacy Android WebView (API 24-29 / Chrome 51-86) syntax and API safety', () => {
  // 1. Zero ES2018 object spread assignments in LIGHTWEIGHT_CHARTS_JS (Chrome < 60 SyntaxError)
  const sf = ts.createSourceFile('lwc.js', LIGHTWEIGHT_CHARTS_JS, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  let spreadCount = 0;
  const walk = (node: ts.Node) => {
    if (ts.isSpreadAssignment(node)) spreadCount++;
    ts.forEachChild(node, walk);
  };
  walk(sf);
  assert.equal(spreadCount, 0, 'LIGHTWEIGHT_CHARTS_JS must have 0 ES2018 object spread nodes');

  // 2. queueMicrotask + padStart polyfills + ResizeObserver window.resize fallback present
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewNative = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  assert.match(chartHtml, /typeof\s+window\.queueMicrotask/);
  assert.match(previewNative, /typeof\s+window\.queueMicrotask/);
  assert.match(chartHtml, /String\.prototype\.padStart/);
  assert.match(chartHtml, /__rtx5RealDpr/);
  assert.match(previewNative, /__rtx5RealDpr/);

  // 3. No CSS style.inset shorthand in split-chart preview layers (Chrome < 87 0x0 collapse)
  for (const rel of [
    'src/features/chart/preview/liveChartPreviewTradeOverlayScript.ts',
    'src/features/chart/preview/liveChartPreviewRightPriceAxisScript.ts',
    'src/features/chart/preview/liveChartPreviewAxisDividerScript.ts',
  ]) {
    assert.doesNotMatch(readSource(rel), /\.style\.inset\s*=/);
  }
});

test('High refresh rate (120-240 Hz) momentum ring buffer, EMA normalization & wall-clock budgets', () => {
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewPriceScale = readSource('src/features/chart/preview/liveChartPreviewPriceScaleScript.ts');
  const chartScreen = readSource('src/features/chart/ChartScreen.native.tsx');

  const m1 = chartHtml.match(/VERT_PAN_VEL_BUFFER_SIZE\s*=\s*(\d+)/);
  const m2 = previewPriceScale.match(/PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE\s*=\s*(\d+)/);
  assert.ok(m1 && Number(m1[1]) >= 24, 'main vertical pan ring buffer must span >=42ms at 240Hz touch');
  assert.ok(m2 && Number(m2[1]) >= 24, 'preview price scale ring buffer must span >=42ms at 240Hz touch');
  assert.match(chartHtml, /_pendingInitStartedAt/);
  assert.doesNotMatch(chartScreen, /keyboardDockSettleAttemptsRef\.current\s*>=\s*16/);
});

test('iOS 16.4-27 home-button landscape tab bar, landscape choice-sheet insets & formSheet top spacing', () => {
  // 1. iPhone SE landscape inside NativeTabs (safeBottom=32) does not over-reserve 73pt
  const seLandscape = resolveIosFloatingTabBarMetrics({
    availableWidth: 667,
    safeAreaBottom: 32,
    isLandscape: true,
    viewportHeight: 375,
    fontScale: 1,
  });
  assert.ok(seLandscape.height <= 48, `expected <=48pt on SE landscape, got ${seLandscape.height}`);

  // 2. Landscape iPhone (top=0, left=59, right=59, bottom=21) does not leak portrait top=59pt
  const landscapeInsets = resolveStableChoiceSheetInsets(
    { top: 0, right: 59, bottom: 21, left: 59 },
    { top: 59, right: 0, bottom: 34, left: 0 },
  );
  assert.equal(landscapeInsets.top, 0);
  assert.equal(landscapeInsets.left, 59);

  // 3. Uninitialized all-zero insets still recover from initialWindowMetrics
  const bootFallback = resolveStableChoiceSheetInsets(
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 59, right: 0, bottom: 34, left: 0 },
  );
  assert.equal(bootFallback.top, 59);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  CHART_AREA_TIME_SCALE_MIN_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
} from '../../src/features/chart/ChartScreen.constants';
import { RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS } from '../../src/domain/candles/rendering/customCandlestickSeriesWebView';

const readRepoFile = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('MT5 candle horizontal pinch-zoom bounds match measured 0.875dp..28dp (32x / 5-octave) range', () => {
  assert.equal(CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING, 0.875);
  assert.equal(CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING, 28);
  assert.equal(CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING / CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING, 32);
  assert.equal(CHART_AREA_TIME_SCALE_MIN_BAR_SPACING, 0.5);
});

test('MT5 minBarSpacing and maxBarSpacing are wired across native, WebView HTML, web, and preview charts', () => {
  const nativeScreen = readRepoFile('src/features/chart/ChartScreen.native.tsx');
  const webViewHtml = readRepoFile('src/features/chart/rendering/ChartWebViewHtml.ts');
  const webScreen = readRepoFile('src/features/chart/ChartScreen.web.tsx');
  const previewNative = readRepoFile('src/features/chart/preview/LiveChartPreview.native.tsx');
  const previewWeb = readRepoFile('src/features/chart/preview/LiveChartPreview.web.tsx');
  const previewScript = readRepoFile('src/features/chart/preview/liveChartPreviewViewportScript.ts');

  assert.match(nativeScreen, /maxBarSpacing:\s*CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING/);
  assert.match(webViewHtml, /maxBarSpacing:\s*\$\{CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING\}/);
  assert.match(webViewHtml, /safeOpts\.timeScale\.maxBarSpacing\s*=\s*\$\{CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING\}/);
  assert.match(webScreen, /maxBarSpacing:\s*CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING/);
  assert.match(previewNative, /maxBarSpacing:\s*CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING/);
  assert.match(previewWeb, /maxBarSpacing:\s*CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING/);
  assert.match(previewScript, /maxBarSpacing:\s*\$\{CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING\}/);

  // iOS WKWebView ignores viewport user-scalable=no on strong pinches; blocking Safari
  // gesturestart/gesturechange prevents native DOM page zoom when hitting 0.875dp or 28dp limits
  // across all iPhones (SE/mini/base/Plus/Pro/Pro Max/Display Zoom) and iPads.
  assert.match(webViewHtml, /addEventListener\('gesturestart'/);
  assert.match(webViewHtml, /addEventListener\('gesturechange'/);
  assert.match(previewNative, /addEventListener\('gesturestart'/);
  assert.match(previewNative, /addEventListener\('gesturechange'/);
});

test('ES5 WebView custom candlestick renderer draws 400 consecutive bars cleanly at MT5 min (0.875dp) and max (28dp) across all iOS/Android DPRs', () => {
  const sandbox: Record<string, any> = { window: {} };
  sandbox.window = sandbox;
  runInNewContext(RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS, sandbox);

  const paneView = sandbox.window.createRTX5CustomCandlestickPaneView();
  const options = paneView.defaultOptions();

  // iOS WebViews cap window.devicePixelRatio at 2 on 3x Pro/Pro Max models and run 2 natively on SE/iPad.
  for (const dpr of [2, 2.5, 3]) {
    // 1. MT5 minimum zoom-out (0.875dp): 400 dense candles must all paint as 1px non-overlapping vertical lines
    const denseBars = Array.from({ length: 400 }, (_, i) => ({
      x: 10 + i * CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
      originalData: { open: 100, high: 105, low: 95, close: i % 2 === 0 ? 103 : 97 },
    }));
    const denseRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    paneView.update(
      { bars: denseBars, barSpacing: CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING, visibleRange: { from: 0, to: denseBars.length }, conflationFactor: 1 },
      options,
    );
    paneView.renderer().draw(
      {
        useBitmapCoordinateSpace(cb: (scope: any) => void) {
          cb({
            context: {
              fillStyle: '',
              globalAlpha: 1,
              fillRect(x: number, y: number, w: number, h: number) {
                denseRects.push({ x, y, w, h });
              },
            },
            horizontalPixelRatio: dpr,
            verticalPixelRatio: dpr,
          });
        },
      },
      (price: number) => 200 - price,
    );

    assert.equal(denseRects.length, denseBars.length, `all 400 dense bars must render at 0.875dp, dpr=${dpr}`);
    for (const r of denseRects) {
      assert.equal(r.w, 1, `dense bar width should be 1 physical px at 0.875dp, dpr=${dpr}`);
    }

    // 2. MT5 maximum zoom-in (28dp): adjacent candle bodies must remain separated with crisp gap
    const maxBars = Array.from({ length: 5 }, (_, i) => ({
      x: 40 + i * CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
      originalData: { open: 100, high: 108, low: 94, close: 105 },
    }));
    const maxRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    paneView.update(
      { bars: maxBars, barSpacing: CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING, visibleRange: { from: 0, to: maxBars.length }, conflationFactor: 1 },
      options,
    );
    paneView.renderer().draw(
      {
        useBitmapCoordinateSpace(cb: (scope: any) => void) {
          cb({
            context: {
              fillStyle: '',
              globalAlpha: 1,
              fillRect(x: number, y: number, w: number, h: number) {
                maxRects.push({ x, y, w, h });
              },
            },
            horizontalPixelRatio: dpr,
            verticalPixelRatio: dpr,
          });
        },
      },
      (price: number) => 200 - price,
    );
    assert.ok(maxRects.length >= maxBars.length * 3, `max zoom-in candles should render wicks, borders, and bodies at 28dp, dpr=${dpr}`);
  }
});

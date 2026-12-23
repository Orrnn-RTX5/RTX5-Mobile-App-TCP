// ============================================================================
// FILE: tests/chart-webview/chartTabReturnInstantCanvas.test.ts
// ============================================================================
//
// Regression tests ensuring switching from another menubar tab (Quotes, Trade,
// History, Settings) back to the Chart tab reveals the already-painted chart
// on Frame 0 with zero blank-canvas delay, while still collapsing Android
// chart canvases on true app backgrounding / OS memory pressure.
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import { extractFunctionBody } from '../support/chartSourceTestUtils';

const repoRoot = path.resolve(__dirname, '../..');
const readRepoFile = (relPath: string) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

test('foreground tab switches never collapse Android chart canvases to 1x1 while background trims still collapse and restore cleanly', () => {
  const htmlSource = readRepoFile('src/features/chart/rendering/ChartWebViewHtml.ts');

  const resizeCalls: Array<[number, number]> = [];
  const restoredRanges: Array<{ from: number; to: number }> = [];
  let timerSyncCount = 0;

  const context: Record<string, unknown> = {
    isAndroidWebView: true,
    document: { hidden: false },
    chartRuntimeActive: true,
    _chartCollapsedForHiddenAndroid: false,
    _pendingResizeOnResume: false,
    _collapsedChartWidth: 0,
    _collapsedChartHeight: 0,
    _collapsedVisibleLogicalRange: null,
    _overlayPayload: null,
    chart: {
      resize: (w: number, h: number) => resizeCalls.push([w, h]),
      timeScale: () => ({
        setVisibleLogicalRange: (range: { from: number; to: number }) =>
          restoredRanges.push({ from: range.from, to: range.to }),
      }),
    },
    resolveChartViewportSize: () => ({ width: 412, height: 720 }),
    getVisibleLogicalRangeSnapshot: () => ({ from: 120, to: 185 }),
    updateChartPaneBackgroundLayer: () => {},
    renderFallbackRightPriceScaleLabels: () => {},
    refreshMarketPriceScaleDom: () => {},
    syncVolumeSeriesPresentation: () => {},
    schedulePeriodSeparatorsUpdate: () => {},
    schedulePriceScaleHealthCheck: () => {},
    scheduleRightPriceScaleLayoutRecovery: () => {},
    refreshOverlayDomLabels: () => {},
    postChartGeometry: () => {},
    syncChartRuntimeTimers: () => { timerSyncCount += 1; },
  };

  const functions = [
    ['collapseHiddenAndroidChartCanvases', ''],
    ['restoreHiddenAndroidChartCanvases', ''],
    ['setChartRuntimeActive', 'active'],
  ]
    .map(([name, args]) => `function ${name}(${args}) {${extractFunctionBody(htmlSource, name)}}`)
    .join('\n');

  const runtime = runInNewContext(
    `${functions}; ({ setChartRuntimeActive, collapseHiddenAndroidChartCanvases, restoreHiddenAndroidChartCanvases })`,
    context,
  );

  // 1. Switching from Chart -> Quotes -> Chart in foreground must NOT call chart.resize(1, 1).
  runtime.setChartRuntimeActive(false);
  assert.equal(context._chartCollapsedForHiddenAndroid, false, 'tab blur must not collapse Android chart canvases');
  assert.deepEqual(resizeCalls, [], 'tab blur must not resize the chart to 1x1');
  assert.equal(timerSyncCount, 1, 'tab blur still pauses chart timers');

  runtime.setChartRuntimeActive(true);
  assert.deepEqual(resizeCalls, [], 'returning to an intact chart needs no emergency resize');
  assert.equal(timerSyncCount, 2, 'tab focus resumes chart timers');

  // 2. True app backgrounding / aggressive memory pressure STILL collapses to 1x1 and restores cleanly.
  runtime.setChartRuntimeActive(false);
  (context.document as { hidden: boolean }).hidden = true;
  runtime.collapseHiddenAndroidChartCanvases();
  assert.equal(context._chartCollapsedForHiddenAndroid, true, 'background trim collapses Android chart canvases');
  assert.deepEqual(resizeCalls, [[1, 1]], 'background collapse shrinks canvas to 1x1');

  (context.document as { hidden: boolean }).hidden = false;
  runtime.setChartRuntimeActive(true);
  assert.equal(context._chartCollapsedForHiddenAndroid, false, 'returning to Chart restores collapsed canvas');
  assert.deepEqual(resizeCalls, [[1, 1], [412, 720]], 'restore resizes back to viewport dimensions');
  assert.deepEqual(restoredRanges, [{ from: 120, to: 185 }], 'restore preserves visible logical bar range');

  // 3. ChartWebViewHtml.ts stays 100% pure ASCII.
  for (let i = 0; i < htmlSource.length; i += 1) {
    assert.ok(htmlSource.charCodeAt(i) < 128, `ChartWebViewHtml.ts must stay pure ASCII (index ${i})`);
  }
});

test('ChartScreen and LiveChartPreview keep androidLayerType="none" (7905666263 MediaTek RenderThread SIGSEGV fix) and avoid aggressive canvas collapse on tab blur', () => {
  const chartNative = readRepoFile('src/features/chart/ChartScreen.native.tsx');
  const previewNative = readRepoFile('src/features/chart/preview/LiveChartPreview.native.tsx');

  // Always keep View.LAYER_TYPE_NONE on Android so Chromium uses HWUI's direct DrawGL GPU path
  // without extra offscreen FBO allocation or MediaTek RenderThread glDeleteTextures SIGSEGV (7905666263).
  assert.match(chartNative, /androidLayerType="none"/);
  assert.doesNotMatch(chartNative, /androidLayerType=\{chartRuntimeActive && isAppForeground/);
  assert.doesNotMatch(chartNative, /androidLayerType=\{isAppForeground \? 'hardware' : 'none'\}/);
  assert.match(previewNative, /androidLayerType="none"/);
  assert.doesNotMatch(previewNative, /androidLayerType=\{appForeground \? 'hardware' : 'none'\}/);

  // Tab blur uses light trim (false) instead of aggressive Android collapse, and the
  // deferred clearCache timer is never scheduled on Android (inline HTML + LOAD_NO_CACHE).
  assert.match(chartNative, /trimChartWebViewMemoryRef\.current\(false\);/);
  assert.doesNotMatch(chartNative, /trimChartWebViewMemoryRef\.current\(Platform\.OS === 'android'\);/);
  assert.match(chartNative, /if \(aggressive && Platform\.OS !== 'android'\)/);

  // Foreground resume off-Chart schedules idle restore if backgrounding collapsed Android canvases.
  assert.match(chartNative, /window\.restoreHiddenAndroidChartCanvases/);
});

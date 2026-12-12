// ============================================================================
// FILE: tests/chart-webview/right-price-scale-instant-render.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Regression tests for the blank right-side price scale on a cold Android
//   start, when the chart has a live quote but no candle history yet. Checks
//   that clearing the fallback layer cannot strand it hidden, that live-price
//   bootstrap ticks are generated around the live price, that the live badge
//   is centered instead of clipped off the top, and that the main chart paths
//   repaint the scale synchronously instead of waiting for an animation frame.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  assertSourceContains,
  extractFunctionBody,
} from '../support/chartSourceTestUtils';

const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
  'utf8',
);

// Builds a small sandbox holding the extracted WebView helpers under test.
// Only the chart globals and helper functions those helpers call are stubbed;
// the tick generation, badge centering, and clear logic run from the real
// extracted source bodies.
function buildRuntime() {
  const layer: any = {
    _rtx5Display: 'block',
    firstChild: null,
    style: { display: 'block' },
  };
  const context: any = {
    series: {
      priceToCoordinate: (_price: number) => 0,
    },
    lastRawSeriesData: [] as any[],
    lastLivePrice: 3726.2,
    lastBidPrice: 3726.2,
    rightPriceScaleFallbackLayer: layer,
    rightPriceScaleFallbackBackgroundNode: null,
    rightPriceScaleFallbackLabelNodes: [] as any[],
    _lastSyncedRightScaleCoordRangeKey: 'stale-key',
    manualPriceScaleRangeActive: false,
    verticalPricePanGestureActive: false,
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT: 17,
    RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS: 30,
    DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP: 5,
    MARKET_PRICE_SCALE_BADGE_HEIGHT: 22,
    MARKET_LIVE_PRICE_BADGE_HEIGHT: 40,
    MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT: 22,
    resolveFallbackPlotMetrics: () => ({
      chartWidth: 400,
      paneWidth: 300,
      plotHeight: 400,
      plotTop: 20,
    }),
    // The bootstrap path must never read coordinates from an empty series.
    resolveRightPriceScaleFallbackRange: () => {
      throw new Error('empty-series fallback range must not be consulted');
    },
    resolveRightPriceScaleFallbackDecimals: () => 2,
    isValidPriceRange: (range: any) =>
      Boolean(range && isFinite(range.from) && isFinite(range.to) && range.to > range.from),
    normalizePriceRange: (range: any) => range,
    getPriceRangeSpan: (range: any) => range.to - range.from,
    resolveRightPriceScaleFallbackLabelCount: () => 7,
    getRightPriceScaleApi: () => null,
    resolveRightPriceScaleFallbackLabelDecimals: () => 2,
    formatRightPriceScaleFallbackLabel: (price: number, decimals: number) =>
      price.toFixed(decimals),
    roundRightPriceScaleFallbackPrice: (price: number, decimals: number) =>
      Number(price.toFixed(decimals)),
    isManualVerticalPanRangeLocked: () => false,
    resolveRightPriceScaleFallbackTargetLabelGap: () => 40,
    resolveRightPriceScaleFallbackNearestNiceStep: (step: number) => step,
    resolveRightPriceScaleFallbackNiceStep: (span: number, intervals: number) =>
      span / Math.max(1, intervals),
    resolveRightPriceScaleFallbackStepDecimals: () => 2,
    resolveCandleCountdownLabel: () => null,
  };
  const declarations: Array<[string, string]> = [
    ['clearRightPriceScaleFallbackLabels', ''],
    ['resolveRightPriceScaleFallbackTicks', ''],
    ['collectMarketPriceScaleBadge', 'layer, axisMetrics, price, color, role'],
  ];
  const functions = declarations
    .map(([name, params]) => `function ${name}(${params}) {${extractFunctionBody(source, name)}}`)
    .join('\n');
  const runtime: any = runInNewContext(
    `${functions}; ({clearRightPriceScaleFallbackLabels, resolveRightPriceScaleFallbackTicks, collectMarketPriceScaleBadge})`,
    context,
  );
  return { context, layer, runtime };
}

// Checks that clearing the fallback layer resets its cached display flag, so
// the next render can show the layer again instead of leaving it stuck hidden.
test('clearing fallback labels resets the cached display flag so the next render shows the layer', () => {
  const clearBody = extractFunctionBody(source, 'clearRightPriceScaleFallbackLabels');
  assertSourceContains(
    clearBody,
    /rightPriceScaleFallbackLayer\._rtx5Display = 'none';[\s\S]*rightPriceScaleFallbackLayer\.style\.display = 'none';/,
    'clear must reset the cached display flag together with the DOM display',
  );

  const { layer, runtime } = buildRuntime();
  runtime.clearRightPriceScaleFallbackLabels();
  assert.equal(layer._rtx5Display, 'none', 'cached display flag must be reset on clear');
  assert.equal(layer.style.display, 'none', 'DOM display must be hidden on clear');

  // The exact un-hide gate used by the renderer: a reset flag lets it fire.
  if (layer._rtx5Display !== 'block') {
    layer._rtx5Display = 'block';
    layer.style.display = 'block';
  }
  assert.equal(layer.style.display, 'block', 'layer must become visible again after a clear -> render cycle');
});

// Checks that with no candle history but a live quote, bootstrap ticks are
// generated around the live price with broker decimals, and the live badge
// is centered in the plot instead of clipped off the top edge.
test('empty series with a live quote bootstraps ticks around the live price and centers the badge', () => {
  const { context, runtime } = buildRuntime();

  const ticks = runtime.resolveRightPriceScaleFallbackTicks();
  assert.ok(Array.isArray(ticks) && ticks.length >= 5, 'bootstrap must generate top-to-bottom ticks');
  for (const tick of ticks) {
    assert.ok(isFinite(tick.price) && isFinite(tick.y), 'every bootstrap tick needs a finite price and y');
    assert.ok(Math.abs(tick.price - 3726.2) < 5, `tick ${tick.price} must sit around the live price 3726.20`);
    assert.match(tick.text, /^\d+\.\d{2}$/, `tick text ${tick.text} must use broker decimals`);
  }
  assert.ok(ticks[0].price > 3726.2, 'top tick must be above the live price');
  assert.ok(ticks[ticks.length - 1].price < 3726.2, 'bottom tick must be below the live price');
  const sortedY = [...ticks].map((tick: any) => tick.y).sort((a: number, b: number) => a - b);
  assert.equal(
    ticks.map((tick: any) => tick.y).join(','),
    sortedY.join(','),
    'ticks must run top to bottom',
  );

  // Without any live quote the bootstrap must stay empty.
  context.lastLivePrice = null;
  context.lastBidPrice = null;
  assert.equal(runtime.resolveRightPriceScaleFallbackTicks().length, 0, 'no live quote and no data must produce no ticks');
  context.lastLivePrice = 3726.2;
  context.lastBidPrice = 3726.2;

  // priceToCoordinate on an empty series returns 0; the badge must be centered
  // whether axisMetrics exposes plotHeight or only plotTop/plotBottom.
  const axisMetrics = { axisLeft: 300, axisWidth: 80, plotTop: 20, plotBottom: 420, plotHeight: 400 };
  const badge = runtime.collectMarketPriceScaleBadge({}, axisMetrics, 3726.2, '#2962FF', 'live');
  assert.ok(badge, 'badge must be collected for the live price on an empty series');
  assert.equal(badge.y, axisMetrics.plotTop + axisMetrics.plotHeight / 2, 'badge center must be the middle of the plot');
  assert.ok(badge.y > 0, 'badge center must not be clipped at the top edge');
  assert.equal(
    badge.desiredTop,
    Math.round(badge.y - badge.priceRowHeight / 2),
    'badge top must keep tracking its centered price row',
  );
  const bottomOnlyBadge = runtime.collectMarketPriceScaleBadge(
    {},
    { axisLeft: 300, axisWidth: 80, plotTop: 20, plotBottom: 420 },
    3726.2,
    '#2962FF',
    'live',
  );
  assert.equal(bottomOnlyBadge.y, 220, 'badge center must also work when only plotTop/plotBottom are supplied');
});

// Checks that the main chart paths repaint the right-side scale synchronously
// (same turn as the data or restore), keeping the scheduled refresh as a
// follow-up settle only, and that the WebView source stays pure ASCII.
test('chart data, init, resume, and live-line paths repaint the fallback scale synchronously', () => {
  const ticksBody = extractFunctionBody(source, 'resolveRightPriceScaleFallbackTicks');
  assertSourceContains(
    ticksBody,
    /hasSeriesData = Boolean\(lastRawSeriesData && lastRawSeriesData\.length > 0\)[\s\S]*bootstrapLivePrice = !hasSeriesData \? \(typeof lastLivePrice === 'number' && isFinite\(lastLivePrice\) && lastLivePrice > 0 \? lastLivePrice : \(typeof lastBidPrice === 'number' && isFinite\(lastBidPrice\) && lastBidPrice > 0 \? lastBidPrice : null\)\) : null[\s\S]*if \(!series \|\| \(!hasSeriesData && bootstrapLivePrice === null\)\)/,
    'tick resolution must bootstrap from the live quote when the series is empty',
  );
  assert.ok(
    ticksBody.indexOf('bootstrapPad') < ticksBody.indexOf('resolveRightPriceScaleFallbackRange()'),
    'bootstrap range must be built without consulting the empty-series fallback range',
  );
  assertSourceContains(
    ticksBody,
    /range = \{ from: bootstrapLivePrice - bootstrapPad, to: bootstrapLivePrice \+ bootstrapPad \}/,
    'bootstrap range must be a symmetric pad around the live price',
  );

  const renderBody = extractFunctionBody(source, 'renderFallbackRightPriceScaleLabels');
  assertSourceContains(
    renderBody,
    /hasSeriesData = Boolean\(lastRawSeriesData && lastRawSeriesData\.length > 0\)[\s\S]*bootstrapLivePrice =[\s\S]*if \(!series \|\| \(!hasSeriesData && bootstrapLivePrice === null\)\) \{[\s\S]*clearRightPriceScaleFallbackLabels\(\);[\s\S]*return false;[\s\S]*\}[\s\S]*ensureRightPriceScaleFallbackLayer\(\)[\s\S]*resolveRightPriceScaleFallbackAxisMetrics\(metrics\)[\s\S]*layer\.style\.zIndex = '30'/,
    'renderer must use the same bootstrap guard and keep clearing before ensuring the layer',
  );

  const axisMetricsBody = extractFunctionBody(source, 'resolveMarketPriceScaleAxisMetrics');
  assertSourceContains(
    axisMetricsBody,
    /plotBottom:\s*plotTop \+ plotHeight,\s*plotHeight:\s*plotHeight/,
    'resolveMarketPriceScaleAxisMetrics must include plotHeight alongside plotBottom',
  );

  const badgeBody = extractFunctionBody(source, 'collectMarketPriceScaleBadge');
  assertSourceContains(
    badgeBody,
    /var y = series\.priceToCoordinate\(price\);[\s\S]*if \(\(!lastRawSeriesData \|\| lastRawSeriesData\.length === 0\) && axisMetrics\) \{[\s\S]*emptyPlotHeight > 0[\s\S]*y = Math\.round\(emptyPlotTop \+ emptyPlotHeight \/ 2\);[\s\S]*\}[\s\S]*var desiredTop = Math\.round\(y - priceRowHeight \/ 2\)/,
    'badge must center on an empty series while keeping the price-row top math',
  );

  const initBody = extractFunctionBody(source, '_doInitChart');
  assertSourceContains(
    initBody,
    /applyRecentViewport\(currentSeriesLength\);[\s\S]*renderFallbackRightPriceScaleLabels\(\);/,
    'init must paint the fallback scale right after the viewport is applied',
  );
  assertSourceContains(
    initBody,
    /setLivePriceLine\(lastLivePrice\);[\s\S]*if \(lastLivePrice > 0\) \{[\s\S]*renderFallbackRightPriceScaleLabels\(\);[\s\S]*refreshMarketPriceScaleDom\(\);/,
    'init must synchronously repaint the scale and live badge when a live price exists',
  );

  const updateBody = extractFunctionBody(source, 'updateChartData');
  assertSourceContains(
    updateBody,
    /if \(mapped\.length > 0\) \{[\s\S]*renderFallbackRightPriceScaleLabels\(\);[\s\S]*refreshMarketPriceScaleDom\(\);[\s\S]*\} else \{[\s\S]*renderFallbackRightPriceScaleLabels\(\);[\s\S]*\}[\s\S]*scheduleRightPriceScaleFallbackRefresh\(\)/,
    'data arrival must paint synchronously, with the scheduled refresh kept as the follow-up settle',
  );

  const restoreBody = extractFunctionBody(source, 'restoreHiddenAndroidChartCanvases');
  assertSourceContains(
    restoreBody,
    /updateChartPaneBackgroundLayer\(\);[\s\S]*renderFallbackRightPriceScaleLabels\(\);[\s\S]*refreshMarketPriceScaleDom\(\);[\s\S]*schedulePriceScaleHealthCheck[\s\S]*scheduleRightPriceScaleLayoutRecovery[\s\S]*refreshOverlayDomLabels[\s\S]*postChartGeometry/,
    'Android resume must repaint synchronously while keeping the scheduled recovery checks',
  );

  const liveLineBody = extractFunctionBody(source, 'setLivePriceLine');
  assertSourceContains(
    liveLineBody,
    /\(\!lastRawSeriesData \|\| lastRawSeriesData\.length === 0\) && normalizedPrice !== null[\s\S]*renderFallbackRightPriceScaleLabels\(\);[\s\S]*scheduleMarketPriceScaleDomOnly\(\)/,
    'live bootstrap on an empty series must repaint the scale alongside the badge schedule',
  );

  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    assert.ok(code < 128, `ChartWebViewHtml.ts must stay 100% pure ASCII (found code ${code} at index ${i})`);
  }
});

// =============================================================================
// FILE: liveChartPreviewViewportScript.test.ts
//
// Tests the starting view of the live chart preview (liveChartPreviewViewportScript.ts). The live
// chart preview is a smaller chart in its own WebView (a small built-in browser), used as an extra
// pane of a split chart. When it opens, it should show the most recent candles with the same
// density (candles per screen width) as the main chart screen, and leave the same empty gap after
// the newest candle. "Logical range" means positions by candle number (from/to), not by time.
//
// How it checks: most tests run the real viewport calculator with sample data lengths and pane
// widths and compare the numbers. The last test reads the script text sent to the WebView and
// searches for exact code patterns.
// =============================================================================

// Test tools, the script text and the viewport calculator under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
  resolveLiveChartPreviewRecentViewport,
} from './liveChartPreviewViewportScript';

// A full-width pane (390 pixels) with 320 candles shows the last 45 candles, ends 7 candles after
// the newest one (the live gap), and uses a normal candle width.
test('full-width auxiliary panes open on the same recent-candle density as ChartScreen', () => {
  const viewport = resolveLiveChartPreviewRecentViewport({
    dataLength: 320,
    viewportWidth: 390,
  });

  // 45 visible candles: from position 281.5 to 326.5 (the last candle is number 319, plus the
  // gap).
  assert.ok(viewport);
  assert.equal(viewport.visibleBars, 45);
  assert.equal(viewport.rightEdge, 326.5);
  assert.equal(viewport.from, 281.5);
  assert.equal(viewport.to, 326.5);
  assert.ok(viewport.barSpacing >= 5 && viewport.barSpacing <= 11);
});

// An Area chart may show many more points: here all 500, packed at less than one pixel each. This
// gives a smooth line instead of a few big steps.
test('Area panes compress the full bounded real-close target at subpixel logical spacing', () => {
  const viewport = resolveLiveChartPreviewRecentViewport({
    areaVisibleBarTarget: 500,
    chartType: 'area',
    dataLength: 500,
    viewportWidth: 390,
  });

  // All 500 points fit, each less than one pixel apart.
  assert.ok(viewport);
  assert.equal(viewport.visibleBars, 500);
  assert.equal(viewport.rightEdge, 506.5);
  assert.equal(viewport.from, 6.5);
  assert.equal(viewport.to, 506.5);
  assert.ok(viewport.barSpacing >= 0.5 && viewport.barSpacing < 1);
});

// Area uses the target count chosen for the timeframe, but never more than 500 points.
test('Area viewport obeys its timeframe target and never exceeds the 500-bar cap', () => {
  const timeframeTarget = resolveLiveChartPreviewRecentViewport({
    areaVisibleBarTarget: 280,
    chartType: 'area',
    dataLength: 500,
    viewportWidth: 390,
  });

  const bounded = resolveLiveChartPreviewRecentViewport({
    areaVisibleBarTarget: 900,
    chartType: 'area',
    dataLength: 1_000,
    viewportWidth: 390,
  });

  // A target of 280 is kept; a target of 900 is cut down to 500.
  assert.equal(timeframeTarget?.visibleBars, 280);
  assert.equal(bounded?.visibleBars, 500);
});

// A half-width pane does not shrink candles below the minimum width: it shows fewer candles (42),
// keeps the minimum width of 5, and still leaves the 7-candle gap on the right.
test('narrow divided panes keep readable candles and the shared seven-bar live gap', () => {
  const viewport = resolveLiveChartPreviewRecentViewport({
    dataLength: 180,
    viewportWidth: 195,
  });

  assert.ok(viewport);
  assert.equal(viewport.visibleBars, 42);
  assert.equal(viewport.barSpacing, 5);
  assert.equal(viewport.rightEdge, 186.5);
  assert.equal(viewport.from, 144.5);
});

// With only 10 candles, all of them are shown, and candles do not grow wider than the normal
// maximum, so a short history does not look stretched.
test('short histories remain fully visible without exceeding the normal spacing cap', () => {
  const viewport = resolveLiveChartPreviewRecentViewport({
    dataLength: 10,
    viewportWidth: 390,
  });

  assert.ok(viewport);
  assert.equal(viewport.visibleBars, 10);
  assert.equal(viewport.barSpacing, 11);
  assert.equal(viewport.from, 6.5);
  assert.equal(viewport.to, 16.5);
});

// The script inside the WebView: it has the function that sets the recent view; Area uses its own
// point target, smaller target width and smaller minimum spacing; the view ends at the live gap;
// scrolling past the live edge is pulled back; and when older history is added on the left, the
// view either grows (Area at the default view) or stays on the same candles.
test('preview viewport bridge owns recent range and live-edge clamping', () => {
  // The function that applies the recent view.
  assert.match(
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    /function applyPreviewRecentViewport\(lengthOverride\)/,
  );

  // For Area, the visible point limit comes from the Area target and the wanted width per point is
  // smaller.
  assert.match(
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    /window\._chartType === 'area'[\s\S]*var visibleBarMax = isAreaSeries[\s\S]*Math\.round\(window\._areaVisibleBarTarget[\s\S]*var visibleBarTargetPx = isAreaSeries[\s\S]*\? 0\.65/,
  );

  // MT5-matched spacing limits: 0.5px for Area, 0.875px min / 28px max for candles & other chart types.
  assert.match(
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    /minBarSpacing: window\._chartType === 'area'[\s\S]*\? 0\.5[\s\S]*: 0\.875[\s\S]*maxBarSpacing: 28/,
  );

  // The view ends at the right edge (newest candle plus the gap) and never starts before the first
  // candle.
  assert.match(
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    /setVisibleLogicalRange\(\{[\s\S]*from: Math\.max\(-0\.5, rightEdge - visibleBars\),[\s\S]*to: rightEdge/,
  );

  // The script listens to scrolling and pulls the view back if it moves past the live edge.
  assert.match(
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    /subscribeVisibleLogicalRangeChange[\s\S]*clampPreviewVisibleLogicalRangeToLiveEdge/,
  );

  // When older candles are added, an Area chart at its default view grows to show them.
  assert.match(
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    /shouldExpandPreviewAreaAfterPrepend[\s\S]*previousRange\.to < previousRightEdge - 1\.25[\s\S]*Math\.abs\(previousSpan - previousDefaultVisibleBars\)/,
  );

  // Otherwise the view is shifted by the number of added candles, so the user keeps looking at the
  // same candles.
  assert.match(
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    /restorePreviewPrependedHistoryViewport[\s\S]*previousRange\.from \+ shiftedBy[\s\S]*previousRange\.to \+ shiftedBy/,
  );
});

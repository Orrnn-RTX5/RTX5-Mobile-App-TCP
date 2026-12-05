// ============================================================================
// FILE: tests/chart-webview/gesture-live-edge.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Sandbox tests for free horizontal chart panning and idle gesture settlement
//   on Android & iOS Chart WebViews. Verifies that pulling the chart leftward
//   (including past the live candle or completely off the left edge of the
//   screen) stays exactly where the user pulled it without snapping back,
//   pulling back rightward restores candles cleanly, incoming ticks do not snap
//   a pulled-left viewport back, and mid-gesture scale resets remain blocked.
// ============================================================================

import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { CH_HTML } from '../../src/features/chart/rendering/ChartWebViewHtml';
import { LIGHTWEIGHT_CHARTS_JS } from '../../src/features/chart/rendering/lightweightChartsBundle';
import { LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewCountdownScript';
import { LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewViewportScript';
import { extractFunctionBody } from '../support/chartSourceTestUtils';

// Extracts WebView panning, live-edge follow, and idle-recovery helpers into a sandbox with controllable timers and gesture flags
function harness() {
  const writes: Array<{ from: number; to: number }> = [];
  const recoveryWrites: string[] = [];
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const context: any = {
    range: { from: 60, to: 106.5 }, currentSeriesLength: 100, liveRightEdgeClampActive: false,
    lastPostedChartTouchActive: false, activeHorizontalScrollGesture: false, horizontalScrollMotionActive: false,
    verticalPricePanGestureActive: false, chartScaleGestureActive: false, activeTradeLineDrag: null,
    visibleRangeIdleTimer: null, visibleRangeIdlePendingAfterGesture: false, pendingHorizontalOverlayApply: false,
    lastOverlayGestureDeferralActivityAt: 0, activeHorizontalScrollGestureUntil: 0,
    ACTIVE_SCROLL_PRICE_SCALE_GESTURE_GRACE_MS: 180,
    priceScaleHealthRaf: 0,
    lastRawSeriesData: Array.from({ length: 100 }, (_, i) => ({ time: 1700000000 + i * 60, open: 100, high: 105, low: 95, close: 102 })),
    getRecentVisibleBars: () => 40,
    requestAnimationFrame: (callback: () => void) => { timers.set(++timerId, callback); return timerId; },
    cancelAnimationFrame: (id: number) => timers.delete(id),
    isRightPriceScaleLayoutHealthy: () => false,
    recoverRightPriceScaleLayout: () => recoveryWrites.push('layout'),
    isManualVerticalPanRangePreserved: () => false, isManualVerticalPanRangeLocked: () => false,
    manualPriceScaleRangeActive: false, getRightPriceScaleApi: () => ({ getVisibleRange: () => null }),
    isValidPriceRange: () => false, enableRightPriceAutoScale: () => recoveryWrites.push('autoscale'),
    setTimeout: (callback: () => void) => { timers.set(++timerId, callback); return timerId; },
    clearTimeout: (id: number) => timers.delete(id),
    getVisibleLogicalRangeSnapshot: () => context.range,
    applyDeferredHorizontalOverlayPayload() { }, scheduleMovingVerticalGridUpdate() { }, schedulePeriodSeparatorsUpdate() { },
    scheduleActiveScrollPriceScaleRecovery() { }, scheduleOverlayPriceScaleLock() { },
    scheduleOverlayDomRefresh() { }, requestHistoryPaginationForVisibleRange() { }, deferVerticalGestureDomWork() { },
  };

  context.chart = {
    timeScale: () => ({
      getVisibleLogicalRange: () => context.range,
      setVisibleLogicalRange: (range: { from: number; to: number }) => {
        writes.push({ ...range });
        context.range = { ...range };
      },
    }),
  };

  const functions = [
    ['getBoundedLiveRightEdge', 'lengthOverride'], ['clampVisibleLogicalRangeToLiveEdge', 'range'],
    ['shouldFollowLiveRightEdge', 'range, lengthOverride'], ['getVisibleBackendCandleBars', ''],
    ['isHorizontalScrollMotionActive', ''], ['scheduleVisibleRangeIdleWork', ''], ['finishHorizontalScrollGesture', ''],
    ['schedulePriceScaleHealthCheck', 'reason, allowManualReset, attempts'], ['healCollapsedPriceScaleRange', 'reason, allowManualReset'],
  ].map(([name, args]) => `function ${name}(${args}) {${extractFunctionBody(CH_HTML, name)}}`).join('\n');

  const runtime = runInNewContext(
    `${functions}; ({clampVisibleLogicalRangeToLiveEdge, shouldFollowLiveRightEdge, getVisibleBackendCandleBars, scheduleVisibleRangeIdleWork, finishHorizontalScrollGesture, schedulePriceScaleHealthCheck})`,
    context,
  );
  const flush = () => { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach((callback) => callback()); };

  return { context, runtime, writes, recoveryWrites, flush };
}

// Checks that pulling the chart leftward past the live edge (even completely off-screen) NEVER snaps back during drag, momentum, or idle
test('pulling the chart leftward stays where the user left it during drag, momentum, and idle with zero snap-back', () => {
  const h = harness();
  h.context.lastPostedChartTouchActive = true;
  h.context.activeHorizontalScrollGesture = true;
  h.context.horizontalScrollMotionActive = true;
  for (let frame = 1; frame <= 60; frame++) {
    h.context.range = { from: 60 + frame, to: 106.5 + frame };
    assert.equal(h.runtime.clampVisibleLogicalRangeToLiveEdge(h.context.range), false);
    h.runtime.scheduleVisibleRangeIdleWork();
    h.flush();
    assert.equal(h.writes.length, 0, `drag frame ${frame} must never rewrite the viewport`);
  }

  // Release finger while all candles are completely off the left edge (from: 130 > 99)
  h.context.lastPostedChartTouchActive = false;
  h.runtime.finishHorizontalScrollGesture();
  for (let frame = 1; frame <= 10; frame++) {
    h.context.range = { from: 120 + frame, to: 166.5 + frame };
    assert.equal(h.runtime.clampVisibleLogicalRangeToLiveEdge(h.context.range), false);
    h.runtime.scheduleVisibleRangeIdleWork();
  }

  h.flush();
  assert.equal(h.writes.length, 0, 'idle settle must keep the chart at the user-pulled leftward position');
  assert.deepEqual(h.context.range, { from: 130, to: 176.5 });

  // Pulling back rightward smoothly returns toward the candles with zero forced writes
  h.context.range = { from: 60, to: 106.5 };
  assert.equal(h.runtime.clampVisibleLogicalRangeToLiveEdge(h.context.range), false);
  assert.equal(h.writes.length, 0);
});

// Checks that incoming new bars do not snap a pulled-left chart back to the live edge, while still auto-following when parked at the live edge
test('shouldFollowLiveRightEdge preserves pulled-left viewports and still follows when parked near the live edge', () => {
  const h = harness();
  // Parked near live edge (maxRight = 106.5): auto-follows new bars
  assert.equal(h.runtime.shouldFollowLiveRightEdge({ from: 60, to: 106.5 }, 100), true);
  assert.equal(h.runtime.shouldFollowLiveRightEdge({ from: 54, to: 100.5 }, 100), true);

  // Scrolled back into history: does not snap forward
  assert.equal(h.runtime.shouldFollowLiveRightEdge({ from: 10, to: 56.5 }, 100), false);

  // Pulled left into future empty space (or completely off-screen): MUST NOT snap back to live edge!
  assert.equal(h.runtime.shouldFollowLiveRightEdge({ from: 90, to: 136.5 }, 100), false);
  assert.equal(h.runtime.shouldFollowLiveRightEdge({ from: 120, to: 166.5 }, 100), false);
});

// Checks that when all candles are pulled completely off the left edge of the screen, the recent candle window anchors the price scale
test('pulling all candles off the left side preserves the recent candle window for a stable price scale and allows free off-screen scroll in bundle', () => {
  const h = harness();
  h.context.range = { from: 120, to: 166.5 }; // all 100 bars [0..99] are off the left side
  const fallbackBars = h.runtime.getVisibleBackendCandleBars();
  assert.equal(fallbackBars.length, 40, 'must keep recent candle window instead of zooming out to full history');
  assert.equal(fallbackBars[fallbackBars.length - 1].time, h.context.lastRawSeriesData[99].time);

  // Split preview viewport script must also never snap back leftward pulls
  assert.match(LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT, /function clampPreviewVisibleLogicalRangeToLiveEdge\(range\)[\s\S]*return false;/);
  assert.ok(LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT.length > 0);

  // Lightweight Charts bundle permits scrolling candles completely off the left edge and keeps firstBar non-null (ES2017-safe for Android 7-10 WebView)
  assert.match(LIGHTWEIGHT_CHARTS_JS, /dd\(\)\{return this\.yn\.fixRightEdge\?0:Math\.max\(this\.P_\/this\.oc\*3,this\.P_\/this\.oc\+60\)\}/);
  assert.match(LIGHTWEIGHT_CHARTS_JS, /Oa\(\)\{const t=this\.Qt\(\)\.Bt\(\)\.Ae\(\);if\(null===t\)return null;const i=t\.Fa\(\);const n=this\.qt\.Hn\(i,1\);return null!==n&&void 0!==n\?n:this\.qt\.kh\(\)\}/);
  assert.equal(/\?\.(?!\d)/.test(LIGHTWEIGHT_CHARTS_JS), false, 'WebView bundle must not contain ES2020 optional chaining');
  assert.equal(LIGHTWEIGHT_CHARTS_JS.includes('??'), false, 'WebView bundle must not contain ES2020 nullish coalescing');
});

// Checks that a previously scheduled price-scale health pass skips execution if a touch, pan, or zoom gesture starts
test('price-scale recovery queued before a gesture cannot resize or reset the chart after that gesture begins', () => {
  for (const flag of ['lastPostedChartTouchActive', 'horizontalScrollMotionActive', 'chartScaleGestureActive', 'verticalPricePanGestureActive']) {
    const h = harness();
    h.runtime.schedulePriceScaleHealthCheck('overlay_update', false, 1);
    h.context[flag] = true;
    h.flush();
    assert.deepEqual(h.recoveryWrites, [], flag);
    h.context[flag] = false;
    h.runtime.schedulePriceScaleHealthCheck('visible_range_idle', false, 1);
    h.flush();
    assert.deepEqual(h.recoveryWrites, ['layout', 'autoscale'], 'idle recovery must remain available');
  }
});

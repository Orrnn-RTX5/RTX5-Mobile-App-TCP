// ============================================================================
// FILE: src/features/chart/components/chartRadialMenuTapReliability.test.ts
//
// WHAT THIS FILE TESTS:
//   Regression guards for Chart radial menu tap latency and reliability across
//   Android and iOS phones:
//   1. ChartWebViewHtml stays 100% pure ASCII and every generated <script>
//      block parses cleanly with `new Function(...)`.
//   2. Post-pinch tap suppression uses a bounded 380ms window and NEVER
//      re-arms `suppressChartTapAfterScale()` on ordinary single taps inside
//      the cooldown window (preventing infinite lockout until the user pauses).
//   3. 5-10px thumb micro-jitter during a quick tap (<= 280ms) survives the
//      4px `VERT_PAN_THRESHOLD` via `tapCandidate` and emits `CHART_TAP`
//      immediately on `pointerup` without waiting for synthetic `click` or
//      accidentally locking manual vertical scaling.
//   4. `emitChartTapAtPoint` runs BEFORE `scheduleOverlayDomRefresh()` and
//      stamps `suppressNextChartClickUntil = now + 650` so delayed synthetic
//      browser `click` / `chart.subscribeClick` events on slower phones can
//      never double-toggle the radial menu back closed.
//   5. `ChartScreen.native.tsx` clears a pending `deferredChartTapMenuCloseRef`
//      on `CHART_TAP` so tapping after a cached timeframe switch opens on Tap 1.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { buildChartWebViewHtml } from '../rendering/ChartWebViewHtml';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const webViewHtmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');

test('ChartWebViewHtml stays 100% pure ASCII and every generated <script> parses cleanly', () => {
  for (let i = 0; i < webViewHtmlSource.length; i += 1) {
    const code = webViewHtmlSource.charCodeAt(i);
    assert.ok(
      code < 128,
      `Non-ASCII character (code ${code}) detected in ChartWebViewHtml.ts at offset ${i}`,
    );
  }

  const html = buildChartWebViewHtml();

  const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/g;
  let match: RegExpExecArray | null;
  let scriptCount = 0;
  while ((match = scriptRegex.exec(html)) !== null) {
    assert.doesNotThrow(
      () => new Function(match![1]),
      `Generated ChartWebViewHtml <script> block #${scriptCount + 1} must be valid JS`,
    );
    scriptCount += 1;
  }
  assert.ok(scriptCount >= 1, 'Expected at least one generated <script> block');
});

test('ChartWebViewHtml eliminates self-extending scale tap lockout and bounds cooldown to 380ms', () => {
  assert.match(webViewHtmlSource, /var CHART_SCALE_TAP_SUPPRESSION_MS = 380;/);
  assert.doesNotMatch(webViewHtmlSource, /var CHART_SCALE_TAP_SUPPRESSION_MS = 1200;/);

  const onPointerUpStart = webViewHtmlSource.indexOf('var onPointerUp = function(event)');
  const onPointerCancelStart = webViewHtmlSource.indexOf('var onPointerCancel = function(event)');
  assert.ok(onPointerUpStart >= 0 && onPointerCancelStart > onPointerUpStart);
  const onPointerUpBody = webViewHtmlSource.slice(onPointerUpStart, onPointerCancelStart);

  // Inside `if (wasScaleGesture)`, `suppressChartTapAfterScale()` and `settlePinchPriceScale()`
  // MUST only run when `isActualScaleGesture` is true — never on a single tap inside cooldown.
  assert.match(
    onPointerUpBody,
    /if \(wasScaleGesture\) \{[\s\S]*?if \(isActualScaleGesture\) \{\s*suppressChartTapAfterScale\(\);[\s\S]*?settlePinchPriceScale\(\);[\s\S]*?\} else if \(activePointerCount <= 0\) \{\s*suppressNextChartClickUntil = Date\.now\(\) \+ 450;/,
  );
});

test('ChartWebViewHtml preserves 4px VERT_PAN_THRESHOLD while recovering 5-10px quick micro-jitter taps immediately on pointerup', () => {
  assert.match(webViewHtmlSource, /var VERT_PAN_THRESHOLD = 4;/);
  assert.match(webViewHtmlSource, /var CHART_TAP_MICRO_JITTER_PX = 10;/);
  assert.match(webViewHtmlSource, /var CHART_TAP_MICRO_JITTER_MAX_MS = 280;/);
  assert.match(webViewHtmlSource, /var tapCandidate = null;/);

  const onPointerUpStart = webViewHtmlSource.indexOf('var onPointerUp = function(event)');
  const onPointerCancelStart = webViewHtmlSource.indexOf('var onPointerCancel = function(event)');
  const onPointerUpBody = webViewHtmlSource.slice(onPointerUpStart, onPointerCancelStart);

  // Quick <=10px micro-jitter taps recover cleanly even if a 5px wobble started vertPanState
  // or horizontal scroll, restoring auto-scale if it was not previously locked.
  assert.match(onPointerUpBody, /var isQuickMicroJitterTap = Boolean\(/);
  assert.match(onPointerUpBody, /if \(vertPanState\) \{\s*if \(isQuickMicroJitterTap\) \{[\s\S]*?endVerticalPan\(true\);[\s\S]*?pendingPointerTap = activeTapCandidate;/);
  assert.match(onPointerUpBody, /if \(!pendingPointerTap && isQuickMicroJitterTap\) \{\s*pendingPointerTap = activeTapCandidate;\s*\}/);

  // Real taps emit CHART_TAP BEFORE scheduling DOM refresh, and suppress trailing synthetic click events.
  assert.match(
    onPointerUpBody,
    /emitChartTapAtPoint\(point\.x, point\.y\);\s*scheduleOverlayDomRefresh\(\);/,
  );
  assert.match(
    webViewHtmlSource,
    /lastPostedChartTap = \{ x: x, y: y, at: now \};\s*suppressNextChartClickUntil = now \+ 650;\s*postChartTap\(x, y, price, timeSec\);/,
  );
});

test('ChartScreen opens the radial menu on Tap 1 even if a cached timeframe switch deferred anchor cleanup', () => {
  const chartTapStart = chartScreenSource.indexOf("} else if (msg.type === 'CHART_TAP')");
  const chartDoubleTapStart = chartScreenSource.indexOf("} else if (msg.type === 'CHART_DOUBLE_TAP')");
  assert.ok(chartTapStart >= 0 && chartDoubleTapStart > chartTapStart);
  const chartTapBranch = chartScreenSource.slice(chartTapStart, chartDoubleTapStart);

  assert.match(
    chartTapBranch,
    /if \(\s*deferredChartTapMenuCloseRef\.current !== null &&\s*deferredChartTapMenuCloseRef\.current === chartTapMenuAnchor\s*\) \{\s*deferredChartTapMenuCloseRef\.current = null;\s*settleChartViewportTouchForRadialOpen\(\);\s*setChartTapMenuAnchor\(nextAnchor\);\s*return;\s*\}/,
  );
});

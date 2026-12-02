// ============================================================================
// FILE: tests/chart-webview/live-price-line-liveness.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Source-contract tests keeping the live Bid price line and axis badge
//   smooth and responsive even if animation frames pause (common on Android).
//   Checks paired frame + fallback-timer scheduling, atomic candle/Bid
//   revision commits, reusing one native line in place, and raw coordinate math.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

import {
  assertSourceContains,
  assertSourceOmits,
  extractFunctionBody,
} from '../support/chartSourceTestUtils';

const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
  'utf8',
);

const candleStreamManagerSource = readFileSync(
  resolve(process.cwd(), 'src/domain/candles/stream/liveCandleStream/manager.ts'),
  'utf8',
);

// Checks that WebView tick flushes race an animation frame against a bounded fallback timer and cancel both when either fires
test('live tick scheduling keeps rAF plus a bounded timeout liveness fallback', () => {
  const scheduleBody = extractFunctionBody(source, 'schedulePendingTickFlush');
  const cancelBody = extractFunctionBody(source, 'cancelPendingTickFlush');
  const flushBody = extractFunctionBody(source, 'flushPendingTick');
  const legacyUpdateBody = extractFunctionBody(source, 'updateTick');
  const liveUpdateBody = extractFunctionBody(source, 'updateLiveTick');
  const fallbackMatch = source.match(/var LIVE_TICK_FLUSH_FALLBACK_MS = (\d+)/);

  assert.ok(fallbackMatch, 'live tick bridge must declare a numeric fallback deadline');
  const fallbackMs = Number(fallbackMatch[1]);
  assert.ok(
    fallbackMs >= 16 && fallbackMs <= 250,
    `live tick fallback must stay bounded to 16-250ms, received ${fallbackMs}ms`,
  );

  assertSourceContains(
    source,
    /var tickFlushFallbackHandle = 0/,
    'live tick bridge must retain the timeout handle independently from rAF',
  );

  assertSourceContains(
    scheduleBody,
    /if \(tickFlushHandle \|\| tickFlushFallbackHandle\) return/,
    'queued live ticks must share one in-flight flush pair',
  );

  assertSourceContains(
    scheduleBody,
    /tickFlushFallbackHandle = setTimeout\(\s*flushPendingTick,\s*LIVE_TICK_FLUSH_FALLBACK_MS\s*\)/,
    'the timeout watchdog must be armed even when requestAnimationFrame exists',
  );

  assertSourceContains(
    scheduleBody,
    /tickFlushHandle = requestAnimationFrame\(flushPendingTick\)/,
    'requestAnimationFrame must remain the preferred fast paint path',
  );

  assertSourceContains(
    cancelBody,
    /cancelAnimationFrame\(tickFlushHandle\)[\s\S]*tickFlushHandle = 0[\s\S]*clearTimeout\(tickFlushFallbackHandle\)[\s\S]*tickFlushFallbackHandle = 0/,
    'whichever scheduler wins must cancel and clear both scheduler handles',
  );

  assertSourceContains(
    flushBody,
    /cancelPendingTickFlush\(\)[\s\S]*var pending = pendingTick[\s\S]*pendingTick = null/,
    'flush must become idempotent before consuming the latest coalesced update',
  );

  assertSourceContains(
    legacyUpdateBody,
    /pendingTick = \{ tick: tick \}[\s\S]*schedulePendingTickFlush\(\)/,
    'legacy candle-only updates must use the shared liveness scheduler',
  );

  assertSourceContains(
    liveUpdateBody,
    /pendingTick = \{[\s\S]*syncLivePriceLine: true,[\s\S]*revision: revision,[\s\S]*\}[\s\S]*schedulePendingTickFlush\(\)/,
    'atomic candle and Bid updates must use the shared liveness scheduler',
  );
});

// Checks that live tick revisions only advance when both the candle update and Bid line paint succeed together
test('exact Bid line and revision advance only with the accepted candle generation', () => {
  const flushBody = extractFunctionBody(source, 'flushPendingTick');
  const applyIndex = flushBody.indexOf('applyTickUpdate(tick)');
  const liveLineIndex = flushBody.indexOf('setLivePriceLine(');
  const revisionCommitIndex = flushBody.indexOf('lastAppliedLiveTickRevision = revision');

  assert.ok(applyIndex >= 0, 'flush must attempt the canonical candle update');
  assert.ok(liveLineIndex > applyIndex, 'flush must attempt the exact Bid line after the candle update');
  assert.ok(
    revisionCommitIndex > liveLineIndex,
    'flush must commit the revision only after attempting the exact Bid line',
  );

  assertSourceContains(
    flushBody,
    /var applied = false[\s\S]*try \{[\s\S]*applied = applyTickUpdate\(tick\)[\s\S]*\} catch \(applyError\) \{[\s\S]*tickApplyError = applyError[\s\S]*var synchronizedLivePriceLine = false/,
    'the candle application result must be captured before any marker decision',
  );

  assertSourceContains(
    flushBody,
    /if \(applied && pending\.syncLivePriceLine === true\) \{[\s\S]*synchronizedLivePriceLine = setLivePriceLine\([\s\S]*pending\.showLivePriceLine === true \? pending\.livePrice : null[\s\S]*\) === true/,
    'the queued Bid marker must remain on the previous generation when the candle patch is rejected',
  );

  assertSourceContains(
    flushBody,
    /if \(revision !== null && applied && synchronizedLivePriceLine\) \{[\s\S]*lastAppliedLiveTickRevision = revision/,
    'a revision must commit only after both the candle and its existing single Bid marker succeed',
  );

  assertSourceContains(
    flushBody,
    /else if \(revision !== null && applied && pending\.syncLivePriceLine === true\)[\s\S]*lineRetryCount < LIVE_TICK_LINE_RETRY_LIMIT[\s\S]*pending\.lineRetryCount = lineRetryCount \+ 1[\s\S]*pendingTick = pending;[\s\S]*schedulePendingTickFlush\(\)/,
    'a failed native Bid-line write must retain and retry the same uncommitted candle generation',
  );

  assert.doesNotMatch(flushBody, /applied \|\| synchronizedLivePriceLine/);
  assertSourceContains(
    flushBody,
    /if \(revision !== null && applied && synchronizedLivePriceLine\)[\s\S]*lastAppliedLiveTickRevision = revision[\s\S]*if \(tickApplyError\) \{[\s\S]*throw tickApplyError/,
    'candle errors must be reported without committing a marker-only revision',
  );
});

// Checks that the native live candle stream manager also pairs animation frames with a fallback timer
test('native candle aggregation also pairs rAF with a timeout watchdog', () => {
  assertSourceContains(
    candleStreamManagerSource,
    /private scheduleFlush\(entry: StreamEntry\): void \{[\s\S]*if \(entry\.flushFrame !== null \|\| entry\.flushTimer\)[\s\S]*const flushPendingEvents = \(\) => \{[\s\S]*cancelAnimationFrame\(entry\.flushFrame\)[\s\S]*clearTimeout\(entry\.flushTimer\)[\s\S]*entry\.flushFrame = null[\s\S]*entry\.flushTimer = null/,
    'the winning native candle scheduler must cancel and clear both handles before consuming ticks',
  );

  assertSourceContains(
    candleStreamManagerSource,
    /entry\.flushTimer = setTimeout\(flushPendingEvents, FLUSH_INTERVAL_MS\)[\s\S]*entry\.flushFrame = globalThis\.requestAnimationFrame\(flushPendingEvents\)/,
    'Android cannot leave the native forming-candle queue blocked behind a lost animation frame',
  );
});

// Checks that live Bid price updates modify the existing price line via applyOptions instead of recreating it on every tick
test('live Bid updates reuse one native line instead of recreating it per tick', () => {
  const body = extractFunctionBody(source, 'setLivePriceLine');
  const existingLineIndex = body.indexOf('if (bidPriceLine)');
  const updateIndex = body.indexOf('bidPriceLine.applyOptions', existingLineIndex);
  const createIndex = body.indexOf('bidPriceLine = createMarketPriceLine');

  assert.ok(existingLineIndex >= 0, 'live Bid setter must detect an existing line');
  assert.ok(updateIndex > existingLineIndex, 'existing live Bid line must update through applyOptions');
  assert.ok(createIndex > updateIndex, 'new line creation must remain behind the in-place update path');
  assertSourceContains(
    body,
    /if \(bidPriceLine\) \{[\s\S]*bidPriceLine\.applyOptions\(makeMarketPriceLineOptions\(normalizedPrice, liveColor\)\)[\s\S]*return true;[\s\S]*\} catch \(_e\) \{[\s\S]*bidPriceLine = removeMarketPriceLine\(bidPriceLine\)/,
    'successful in-place updates must return before the recreation fallback',
  );

  assertSourceContains(
    body,
    /bidPriceLine = createMarketPriceLine\(normalizedPrice, liveColor\)[\s\S]*if \(!bidPriceLine\)[\s\S]*return false[\s\S]*return true[\s\S]*catch \(e\)[\s\S]*postError\('setLivePriceLine', e\)[\s\S]*return false/,
    'line creation must report success so a failed atomic marker write cannot commit its revision',
  );

  assertSourceContains(
    body,
    /askPriceLine = removeMarketPriceLine\(askPriceLine\)[\s\S]*if \(bidPriceLine\)/,
    'each Bid update must remove any legacy Ask line before painting',
  );

  assert.equal(
    (body.match(/createMarketPriceLine\(normalizedPrice, liveColor\)/g) ?? []).length,
    1,
    'the live Bid setter must have only one native creation fallback',
  );
});

// Checks that the live horizontal Bid line uses full unrounded precision while only the axis badge text formats decimals
test('live line keeps the raw Bid coordinate while only badge text is decimal-limited', () => {
  const normalizerBody = extractFunctionBody(source, 'normalizeMarketPriceLinePrice');
  const liveLineBody = extractFunctionBody(source, 'setLivePriceLine');
  const lineOptionsBody = extractFunctionBody(source, 'makeMarketPriceLineOptions');
  const decimalResolverBody = extractFunctionBody(source, 'resolveOverlayDisplayDecimals');
  const badgeCollectorBody = extractFunctionBody(source, 'collectMarketPriceScaleBadge');
  const badgeFormatterBody = extractFunctionBody(source, 'formatMarketPriceScaleBadgeLabel');

  assertSourceContains(
    normalizerBody,
    /typeof price !== 'number' \|\| !isFinite\(price\) \|\| price <= 0[\s\S]*return null[\s\S]*return price/,
    'valid live Bid coordinates must pass through without rounding',
  );

  assert.doesNotMatch(
    normalizerBody,
    /toFixed|Math\.round|resolveOverlayDisplayDecimals/,
    'coordinate normalization must never snap a live Bid to display precision',
  );

  assertSourceContains(
    liveLineBody,
    /lastLivePrice = normalizedPrice[\s\S]*lastBidPrice = normalizedPrice[\s\S]*makeMarketPriceLineOptions\(normalizedPrice, liveColor\)/,
    'raw normalized Bid must remain the cached and native-line coordinate',
  );

  assertSourceContains(
    lineOptionsBody,
    /price: price/,
    'native price-line options must retain the supplied raw coordinate',
  );

  assertSourceContains(
    badgeCollectorBody,
    /series\.priceToCoordinate\(price\)/,
    'custom badge placement must use the same raw live coordinate',
  );

  assertSourceContains(
    decimalResolverBody,
    /Math\.max\(0, Math\.min\(10, Math\.round\(lastRequestedDisplayDecimals\)\)\)/,
    'badge precision must stay clamped to a finite display range',
  );

  assertSourceContains(
    badgeFormatterBody,
    /return formatChartBrokerPrice\(price\)/,
    'only badge text formatting may round the raw live Bid',
  );
});

// Checks that the right-axis live price pill has its own fallback timer and replays cleanly after gestures finish
test('right-axis live marker has its own watchdog and survives gesture deferral', () => {
  const scheduleBody = extractFunctionBody(source, 'scheduleMarketPriceScaleDomOnly');
  const flushBody = extractFunctionBody(source, 'flushMarketPriceScaleDomRefresh');
  const cancelBody = extractFunctionBody(source, 'cancelMarketPriceScaleDomRefreshSchedule');
  const overlayScheduleBody = extractFunctionBody(source, 'scheduleOverlayDomRefresh');
  const fallbackMatch = source.match(/var MARKET_PRICE_SCALE_DOM_FALLBACK_MS = (\d+)/);

  assert.ok(fallbackMatch, 'market-price DOM bridge must declare a numeric fallback deadline');
  const fallbackMs = Number(fallbackMatch[1]);
  assert.ok(
    fallbackMs >= 16 && fallbackMs <= 250,
    `market-price DOM fallback must stay bounded to 16-250ms, received ${fallbackMs}ms`,
  );

  assertSourceContains(
    scheduleBody,
    /marketPriceScaleDomPending = true[\s\S]*marketPriceScaleDomRefreshFallbackHandle = setTimeout\([\s\S]*flushMarketPriceScaleDomRefresh[\s\S]*MARKET_PRICE_SCALE_DOM_FALLBACK_MS[\s\S]*marketPriceScaleDomRefreshRaf = requestAnimationFrame\([\s\S]*flushMarketPriceScaleDomRefresh/,
    'the visible marker must keep a latest-value pending flag plus rAF and timeout paths',
  );

  assertSourceContains(
    cancelBody,
    /cancelAnimationFrame\(marketPriceScaleDomRefreshRaf\)[\s\S]*clearTimeout\(marketPriceScaleDomRefreshFallbackHandle\)/,
    'the winning market marker callback must cancel its paired scheduler',
  );

  assertSourceContains(
    flushBody,
    /if \(!marketPriceScaleDomPending\) return[\s\S]*isHorizontalScrollMotionActive\(\) \|\| verticalPricePanGestureActive[\s\S]*return[\s\S]*marketPriceScaleDomPending = false[\s\S]*refreshMarketPriceScaleDom\(\)/,
    'gesture-time marker paints must remain pending until a safe settle pass',
  );

  assertSourceContains(
    overlayScheduleBody,
    /scheduleMarketPriceScaleDomOnly\(\)/,
    'gesture settlement through the full overlay scheduler must replay the latest market marker',
  );
});

// Checks that continuous horizontal scrolling keeps the right-side live price highlight badge,
// axis extension line, and fallback price-scale labels frame-locked to moving candles even with
// zero open trades and while horizontalScrollMotionActive stays true across repeated swipes.
test('horizontal scroll keeps right-side live price highlight and axis labels frame-locked to moving candles', () => {
  const repositionBody = extractFunctionBody(source, 'repositionTradeOverlayDomNodes');
  const marketRepositionBody = extractFunctionBody(source, 'repositionMarketPriceScaleDomNodes');
  const markHorizontalBody = extractFunctionBody(source, 'markHorizontalScrollGestureActive');

  assertSourceContains(
    repositionBody,
    /if \(typeof repositionMarketPriceScaleDomNodes === 'function'\) \{\s*repositionMarketPriceScaleDomNodes\(historyLayer\);\s*\}[\s\S]*if \(lines\.length === 0\) return;/,
    'frame-sync reposition pass must update the right-side live highlight before returning when there are zero open trades',
  );

  assertSourceOmits(
    marketRepositionBody,
    /removeChild|createElement|pruneOverlayDomNodes/,
    'live highlight frame-sync pass must remain position-only and never recreate or delete DOM nodes',
  );

  assertSourceContains(
    markHorizontalBody,
    /!isManualVerticalPanRangeLocked\(\)\) \{\s*syntheticRightPriceScaleFallbackRange = null;/,
    'starting a horizontal scroll must clear stale synthetic fallback ranges when vertical pan is not locked',
  );

  let currentY = 200;
  let currentCoordRange = { from: 3640, to: 3670 };
  let fallbackRenderCount = 0;

  const countdownRow: any = {
    style: { display: 'block' },
    _rtx5Display: 'block',
  };
  const priceRow: any = {
    textContent: '3653.84',
    _rtx5Text: '3653.84',
  };
  const liveBadge: any = {
    style: { top: '191px', left: '320px', width: '70px', background: '#2962FF', visibility: 'visible' },
    _rtx5Top: '191px',
    _rtx5Left: '320px',
    _rtx5Width: '70px',
    _rtx5Bg: '#2962FF',
    _rtx5LastVis: 'visible',
    _rtx5CountdownRow: countdownRow,
    _rtx5PriceRow: priceRow,
  };
  const extensionNode: any = {
    style: { top: '200px', left: '320px', width: '70px', background: '#2962FF', visibility: 'visible' },
    _rtx5Top: '200px',
    _rtx5Left: '320px',
    _rtx5Width: '70px',
    _rtx5Bg: '#2962FF',
    _rtx5LastVis: 'visible',
  };
  const layer: any = {
    _rtx5MarketExtensionNode: extensionNode,
    _rtx5MarketBadgesByRole: {
      'rtx5-market-price-scale-badge-live': liveBadge,
    },
  };
  extensionNode.parentNode = layer;
  liveBadge.parentNode = layer;

  const sandbox: any = {
    series: {
      priceToCoordinate: () => currentY,
    },
    lastLivePrice: 3653.84,
    marketLiveColor: '#ef5350',
    MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT: 18,
    MARKET_PRICE_SCALE_BADGE_HEIGHT: 22,
    _lastSyncedRightScaleCoordRangeKey: '3640.000000:3670.000000',
    syntheticRightPriceScaleFallbackRange: { from: 3640, to: 3670 },
    verticalPricePanGestureActive: false,
    isManualVerticalPanRangeLocked: () => false,
    resolveRightPriceScaleCoordinateRange: () => currentCoordRange,
    renderFallbackRightPriceScaleLabels: () => {
      fallbackRenderCount += 1;
      return true;
    },
    resolveTradeOverlayPaneBounds: () => ({ top: 0, bottom: 400 }),
    isTradeOverlayYInsidePane: (y: number, bounds: { top: number; bottom: number } | null) =>
      !bounds || (y >= bounds.top && y <= bounds.bottom),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 316, axisWidth: 74 }),
    formatMarketPriceScaleBadgeLabel: (price: number) => price.toFixed(2),
  };

  const fn = runInNewContext(
    `(function repositionMarketPriceScaleDomNodes(layer) {${marketRepositionBody}})`,
    sandbox,
  ) as (targetLayer: unknown) => void;

  // Frame 1: pure horizontal scroll where Y range did not change, live price ticks slightly
  currentY = 212;
  sandbox.lastLivePrice = 3654.12;
  fn(layer);
  assert.equal(fallbackRenderCount, 0, 'unchanged Y range must skip fallback axis label redraws');
  assert.equal(extensionNode.style.top, '212px');
  assert.equal(liveBadge.style.top, '203px', 'badge top must stay centered on the 18px price row (212 - 9)');
  assert.equal(liveBadge.style.background, '#ef5350');
  assert.equal(liveBadge.style.visibility, 'visible');
  assert.equal(priceRow.textContent, '3654.12');

  // Frame 2: continued horizontal scrolling auto-scales candles into a higher historical band
  currentCoordRange = { from: 3660, to: 3710 };
  currentY = 340;
  fn(layer);
  assert.equal(fallbackRenderCount, 1, 'shifted Y coordinate range must refresh right-axis tick labels');
  assert.equal(sandbox.syntheticRightPriceScaleFallbackRange, null, 'stale synthetic range must clear on Y shift');
  assert.equal(extensionNode.style.top, '340px');
  assert.equal(liveBadge.style.top, '331px');
  assert.equal(liveBadge.style.left, '316px');
  assert.equal(liveBadge.style.width, '74px');
  assert.equal(extensionNode.style.left, '316px');
  assert.equal(extensionNode.style.width, '74px');
  assert.equal(liveBadge.style.visibility, 'visible');

  // Frame 3: scrolling further left pushes live price below the visible pane — hide cleanly
  currentCoordRange = { from: 3700, to: 3760 };
  currentY = 448;
  fn(layer);
  assert.equal(fallbackRenderCount, 2);
  assert.equal(extensionNode.style.visibility, 'hidden');
  assert.equal(liveBadge.style.visibility, 'hidden');

  // Frame 4: scrolling back rightward brings live price back on screen — reappear at exact Y
  currentCoordRange = { from: 3645, to: 3675 };
  currentY = 180;
  fn(layer);
  assert.equal(fallbackRenderCount, 3);
  assert.equal(extensionNode.style.top, '180px');
  assert.equal(liveBadge.style.top, '171px');
  assert.equal(extensionNode.style.visibility, 'visible');
  assert.equal(liveBadge.style.visibility, 'visible');
});

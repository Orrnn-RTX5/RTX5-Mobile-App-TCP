import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CHART_WINDOW_TOOLBAR_ACTIONS } from '../../src/features/chart/useChartWindowToolbarRouter';

const readSource = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

test('ChartWebViewHtml preserves manual scale on fresh-series touch cancel, stops cancelled flings, restores manual range after Android 1x1 collapse, and allows real container shrinks', () => {
  const html = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // 1. cancelFreshSeriesVerticalCenter must honor chartAutoScaleEnabled via syncRightPriceAutoScalePreference.
  const cancelStart = html.indexOf('function cancelFreshSeriesVerticalCenter()');
  const cancelEnd = html.indexOf('function shouldAllowFreshSeriesVerticalCenter()', cancelStart);
  assert.notEqual(cancelStart, -1);
  assert.notEqual(cancelEnd, -1);
  const cancelBody = html.slice(cancelStart, cancelEnd);
  assert.match(cancelBody, /syncRightPriceAutoScalePreference\(previousRange\)/);
  assert.doesNotMatch(cancelBody, /enableRightPriceAutoScale\(\)/);

  // 2. endVerticalPan accepts cancelled flag and skips kinetic glide when cancelled.
  assert.match(html, /var endVerticalPan = function\(\) \{\s*var cancelled = arguments\.length > 0 && arguments\[0\] === true;/);
  assert.match(html, /if \(cancelled !== true && finalRange && Math\.abs\(flingVelocityPxMs\) >= VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS\)/);
  assert.match(html, /endVerticalPan\(true\)/);

  // 3. onWindowPointerUp stops propagation after ending vertPanState so el's onPointerUp does not emit premature touch end mid-glide.
  const winUpStart = html.indexOf('var onWindowPointerUp = function(event)');
  const winUpEnd = html.indexOf('var onWindowPointerCancel = function(event)', winUpStart);
  const winUpBody = html.slice(winUpStart, winUpEnd);
  assert.match(winUpBody, /if \(vertPanState\) \{\s*releasePointer\(event\);\s*stopChartEvent\(event\);\s*endVerticalPan\(false\);/);

  // 4. Live ResizeObserver / window.resize updates lastHostViewportSize for legitimate >32px shrinks
  // while resolveChartViewportSize preserves cold-start internal shrink protection (0.92 guard).
  assert.match(html, /entry\.contentRect\.width > 32 &&\s*entry\.contentRect\.height > 32[\s\S]{0,120}rememberHostViewportSize\(entry\.contentRect\.width, entry\.contentRect\.height\)/);
  const sizeStart = html.indexOf('function resolveChartViewportSize(');
  const sizeEnd = html.indexOf('var customCrosshairConfig', sizeStart);
  const sizeBody = html.slice(sizeStart, sizeEnd);
  assert.match(sizeBody, /hostWidth > 0 && \(resolvedWidth <= 0 \|\| resolvedWidth < hostWidth \* 0\.92\)/);
  assert.match(sizeBody, /hostHeight > 0 && \(resolvedHeight <= 0 \|\| resolvedHeight < hostHeight \* 0\.92\)/);

  // 5. restoreHiddenAndroidChartCanvases re-applies user-locked manual vertical pan range after 1x1 restore.
  const restoreStart = html.indexOf('function restoreHiddenAndroidChartCanvases()');
  const restoreEnd = html.indexOf('function setChartRuntimeActive(', restoreStart);
  const restoreBody = html.slice(restoreStart, restoreEnd);
  assert.match(restoreBody, /if \(isManualVerticalPanRangeLocked\(\)\) \{\s*applyManualVerticalPanLockedRange\(\);\s*\}/);

  // 6. Double-tap on chart body uses resetChartVerticalScale() when Auto-scale is OFF.
  assert.match(html, /if \(chartAutoScaleEnabled === true\) \{\s*resetAutoScale\(\);\s*\} else \{\s*resetChartVerticalScale\(\);\s*\}/);
});

test('ChartScreen top toolbar eliminates Ping-induced layout jumps, resets to x=0 on tab return, exposes direct Pending Order shortcut, and keeps Auto-scale <-> Vertical movement symmetric', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const settingsSrc = readSource('src/features/chart/ChartSettingsScreen.tsx');

  // 1. Fixed-width Ping badge prevents 3-second ScrollView width jitter and 24k-line re-renders.
  assert.match(chartSrc, /<HeaderGatewayPingBadge[\s\S]{0,160}width:\s*82/);

  // 2. Synchronous scrollTo({ x: 0, animated: false }) only on unfocused -> focused transition.
  assert.match(chartSrc, /if \(!wasFocused && isScreenFocused\) \{\s*compactHeaderScrollRef\.current\?\.scrollTo\(\{ x: 0, animated: false \}\);/);

  // 3. Toolbar router includes 'pending' & 'indicators'; Page 1 shows 4 icons (Crosshair, Timeframe,
  //    Pending Order & SL/TP, One-Click), Page 2 shows 4 icons (Bar Replay, Drawings, Chart Preferences,
  //    Indicators), and the 3-dot (⋮) button stays permanently pinned on the right side outside the
  //    horizontal ScrollView with dynamic off-screen mirroring and zero duplicate SL/TP or plus buttons.
  assert.ok((CHART_WINDOW_TOOLBAR_ACTIONS as readonly string[]).includes('pending'));
  assert.ok((CHART_WINDOW_TOOLBAR_ACTIONS as readonly string[]).includes('indicators'));
  const headerRenderStart = chartSrc.indexOf('<HeaderGatewayPingBadge');
  const headerRenderEnd = chartSrc.indexOf('{renderCompactHeaderPinnedMoreButton()}', headerRenderStart);
  assert.notEqual(headerRenderStart, -1);
  assert.notEqual(headerRenderEnd, -1);
  const headerRenderSnippet = chartSrc.slice(headerRenderStart, headerRenderEnd + 64);
  assert.match(
    headerRenderSnippet,
    /<ScrollView[\s\S]*?pagingEnabled=\{compactHeaderUsesTwoPages\}[\s\S]*?\{renderCompactHeaderToolbar\(\)\}[\s\S]*?<\/ScrollView>[\s\S]*?\{renderCompactHeaderPinnedMoreButton\(\)\}/,
  );
  assert.match(
    chartSrc,
    /const renderCompactHeaderPinnedMoreButton = \(\) => \([\s\S]*?testID="chart-more-actions-toggle"[\s\S]*?routeChartWindowToolbarAction\('more'\)[\s\S]*?const renderCompactHeaderToolbar = \(\) => \{[\s\S]*?testID="chart-crosshair-toggle"[\s\S]*?routeChartWindowToolbarAction\('timeframe'\)[\s\S]*?testID="chart-pending-order-toggle"[\s\S]*?<TvTradeClock[\s\S]*?testID="chart-one-click-toggle"[\s\S]*?<TvOneClick[\s\S]*?testID="chart-bar-replay-toggle"[\s\S]*?<TvReplay[\s\S]*?routeChartWindowToolbarAction\('drawings'\)[\s\S]*?routeChartWindowToolbarAction\('settings'\)[\s\S]*?testID="chart-indicators-toggle"[\s\S]*?<TvIndicators/,
  );
  assert.match(chartSrc, /COMPACT_HEADER_TOOLBAR_SLOT_COUNT = isBarReplayAllowed \? 8 : 7/);
  assert.match(chartSrc, /const compactHeaderOverflowMenuActions = useMemo\([\s\S]*?resolveCompactHeaderOverflowActions\(/);
  const toolbarStart = chartSrc.indexOf('const renderCompactHeaderPinnedMoreButton = () => (');
  const toolbarEnd = chartSrc.indexOf('const renderChartTradeSheetTopHeader = () => (', toolbarStart);
  const toolbarSnippet = chartSrc.slice(toolbarStart, toolbarEnd);
  assert.doesNotMatch(toolbarSnippet, /routeChartWindowToolbarAction\('sltp'\)|name="add-circle-outline"/);

  // 4. focusedLotChartViewportHeight does not double-subtract safeInsets.bottom.
  const focusHeightStart = chartSrc.indexOf('const keyboardReserve =');
  const focusHeightSnippet = chartSrc.slice(focusHeightStart, focusHeightStart + 180);
  assert.doesNotMatch(focusHeightSnippet, /safeInsets\.bottom/);

  // 5. Auto-scale ON symmetrically locks Vertical movement in both ChartScreen and ChartSettingsScreen.
  assert.match(chartSrc, /setChartAutoScaleEnabled\(next\);[\s\S]{0,220}if \(next && !isVerticalScrollingLocked\) \{\s*setChartVerticalScrollingLocked\(true\);/);
  assert.match(settingsSrc, /const handleToggleChartAutoScale = useCallback\([\s\S]{0,360}if \(enabled && !chartVerticalScrollingLocked\) \{\s*setChartVerticalScrollingLocked\(true\);/);
});

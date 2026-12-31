// ============================================================================
// FILE: tests/chart/fiveChartTradeFixes.test.ts
//
// Regression test suite covering all 5 chart & trading UX/behavior fixes across
// Android and iOS:
//   1. Open-trade clustering by same lot size + non-overlapping different lot
//      sizes + never hiding lot size on chart labels (compiled CH_HTML + pure ASCII).
//   2. Smooth 60/120fps SL/TP & Pending Order trade sheet open/expand/close
//      animation (no animation-killing layout effect, animated toolbar open,
//      post-open body pre-warm).
//   3. Pending Order SL/TP projected USD P&L (lineBuilders, Stop-Limit entry
//      price anchor, drag metadata, live entry-drag P&L update, ModifyPosition
//      fallback into USD).
//   4. First-open One-Click Trading short confirmation popup on first tap after
//      opening the app (Chart toolbar, 3-dot More menu, and Settings).
//   5. Removal of the bottom Active SL/TP & Pending Orders strip inside the
//      SL/TP & Pending Order sheet while preserving on-chart left-side X cancel.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

import { CH_HTML } from '../../src/features/chart/rendering/ChartWebViewHtml';
import { buildPendingOrderLines } from '../../src/features/chart/chartOverlays/lineBuilders';
import {
  markOneClickPromptAcceptedForLaunch,
  resetOneClickLaunchPromptStateForTests,
  shouldPromptOneClickOnEnableTap,
} from '../../src/features/chart/oneClickLaunchPrompt';
import { computeProtectionImpact } from '../../src/features/modify-position/utils/protectionMetrics';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function extractSlice(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

test('1. ChartWebViewHtml stays 100% pure ASCII and every generated <script> parses cleanly', () => {
  const webViewSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  for (let i = 0; i < webViewSource.length; i += 1) {
    assert.ok(
      webViewSource.charCodeAt(i) < 128,
      `Non-ASCII character U+${webViewSource.charCodeAt(i).toString(16)} at offset ${i} in ChartWebViewHtml.ts`,
    );
  }

  const scriptRegex = /<script>([\s\S]*?)<\/script>/g;
  let scriptCount = 0;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(CH_HTML)) !== null) {
    scriptCount += 1;
    assert.doesNotThrow(
      () => new Function(match![1]),
      `Generated <script> block #${scriptCount} must be valid JS`,
    );
  }
  assert.ok(scriptCount >= 3, 'Expected compiled chart HTML scripts to be parsed');
});

test('1b. Same-lot trades cluster while different-lot trades separate without overlapping or hiding lot size', () => {
  const helperBlock = extractSlice(
    CH_HTML,
    'var OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX =',
    'function renderAnchoredTradeLine(',
  );

  const sandbox: Record<string, unknown> = {
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_POSITION_BOX_HEIGHT: 16,
    _overlayPayload: { priceLines: [] },
    _appliedOverlayPayload: null,
    isOpenPositionOverlayLine: (line: { id?: string } | null) =>
      Boolean(line && typeof line.id === 'string' && line.id.startsWith('open-')),
  };
  runInNewContext(helperBlock, sandbox);

  const resolveClusters = sandbox.resolveOpenPositionOverlapClusters as (
    items: Array<Record<string, unknown>>,
    tops: number[],
    paneBounds?: { top: number; bottom: number },
  ) => Array<Record<string, unknown> | undefined>;

  // 50 x BUY 0.01 + 3 x BUY 0.05 + 1 x BUY 0.25 (missing lot text in labelSideText) all at y=200
  const items = [
    ...Array.from({ length: 50 }, (_, i) => ({
      id: `open-a-${i}`,
      paneVisible: true,
      y: 200,
      labelSideText: 'BUY 0.01',
      positionSide: 'buy',
      positionVolume: 0.01,
      labelValueText: '+0.50 USD',
    })),
    ...Array.from({ length: 3 }, (_, i) => ({
      id: `open-b-${i}`,
      paneVisible: true,
      y: 200,
      labelSideText: 'BUY 0.05',
      positionSide: 'buy',
      positionVolume: 0.05,
      labelValueText: '+2.50 USD',
    })),
    {
      id: 'open-c-0',
      paneVisible: true,
      y: 200,
      labelSideText: 'BUY', // missing lot text must be recovered from positionVolume
      positionSide: 'buy',
      positionVolume: 0.25,
      labelValueText: '+12.50 USD',
    },
  ];
  const tops = items.map((item) => Math.round((item.y as number) - 16));
  const res = resolveClusters(items, tops, { top: 0, bottom: 500 });

  // Bucket 1: 50 x 0.01 -> BUY 0.50 (×50), +25.00 USD
  assert.equal(res[0]?.isCluster, true);
  assert.equal(res[0]?.clusterSideText, 'BUY 0.50 (\u00D750)');
  assert.equal(res[0]?.clusterValueText, '+25.00 USD');
  assert.equal(res[0]?.occludedLabel, false);

  // Bucket 2: 3 x 0.05 -> BUY 0.15 (×3), +7.50 USD
  assert.equal(res[50]?.isCluster, true);
  assert.equal(res[50]?.clusterSideText, 'BUY 0.15 (\u00D73)');
  assert.equal(res[50]?.clusterValueText, '+7.50 USD');
  assert.equal(res[50]?.occludedLabel, false);

  // Bucket 3: solo 0.25 -> recovered BUY 0.25, never hidden
  assert.equal(res[53]?.isCluster, false);
  assert.equal(res[53]?.occludedLabel, false);
  assert.equal(res[53]?.resolvedSideText, 'BUY 0.25');

  // All 3 visible leaders have strictly non-overlapping vertical label tops (>= 18px apart)
  const top0 = Number(res[0]?.resolvedTop);
  const top1 = Number(res[50]?.resolvedTop);
  const top2 = Number(res[53]?.resolvedTop);
  assert.ok(top1 - top0 >= 18, `expected >= 18px gap between bucket 0 and 1, got ${top1 - top0}`);
  assert.ok(top2 - top1 >= 18, `expected >= 18px gap between bucket 1 and 2, got ${top2 - top1}`);

  // Bottom-of-pane clamp keeps all 3 distinct-lot labels inside [top, bottom] without overlapping
  const bottomItems = [items[0], items[50], items[53]].map((it) => ({ ...it, y: 492 }));
  const bottomRes = resolveClusters(
    bottomItems,
    bottomItems.map(() => 476),
    { top: 0, bottom: 500 },
  );
  const bt0 = Number(bottomRes[0]?.resolvedTop);
  const bt1 = Number(bottomRes[1]?.resolvedTop);
  const bt2 = Number(bottomRes[2]?.resolvedTop);
  assert.ok(bt2 <= 484, `bottom label must stay inside pane, got ${bt2}`);
  assert.ok(bt1 - bt0 >= 18 && bt2 - bt1 >= 18, 'bottom-clamped labels must remain separated');
});

test('2. SL/TP & Pending Order sheet animates smoothly without layout-effect spring cancellation', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const featureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const legacyAnimSource = readSource('src/features/chart/chartLegacyAndroidAnimation.ts');

  // Layout bounds effect guards against aborting active animations when bounds didn't change
  assert.match(chartSource, /const boundsChanged =[\s\S]*if \(!boundsChanged\) \{\s*return;\s*\}/);

  // Pending toolbar toggle uses smooth animated slide rather than instant teleport
  const pendingStart = chartSource.indexOf('const handleActivateDirectPendingOrder = useCallback');
  const pendingEnd = chartSource.indexOf('const handleActivateDirectChartProtection = useCallback', pendingStart);
  assert.ok(pendingStart > 0 && pendingEnd > pendingStart);
  const pendingHandler = chartSource.slice(pendingStart, pendingEnd);
  assert.match(pendingHandler, /snapTradeSheet\('collapsed'\)/);
  assert.match(pendingHandler, /snapTradeSheet\('hidden'\)/);
  assert.doesNotMatch(pendingHandler, /snapTradeSheet\('collapsed', true\)/);

  // Body pre-warming in ChartTradeOverlayLayer prevents frame-0 mount jank on expand
  assert.match(featureSource, /const \[bodyPrewarmed, setBodyPrewarmed\] = React\.useState\(false\)/);
  assert.match(featureSource, /const shouldMountSheetBody = showSheetBody \|\| \(!!sheet\.showChartTradeSheet && bodyPrewarmed\)/);

  // Header wrapper must drop flex:1 (`chartTradeSheetCollapsedDragSurface`) as soon as
  // `shouldMountSheetBody` mounts the ScrollView; otherwise Yoga splits the sheet 50/50
  // and creates a giant empty black void between order-type tabs and Volume while dragging up.
  assert.match(
    featureSource,
    /style=\{!shouldMountSheetBody \? styles\.chartTradeSheetCollapsedDragSurface : undefined\}/,
  );
  assert.doesNotMatch(
    featureSource,
    /style=\{!showSheetBody \? styles\.chartTradeSheetCollapsedDragSurface : undefined\}/,
  );

  // Early upward drag immediately promotes the sheet body on both Reanimated and legacy Android,
  // while iOS fades body opacity across the Home Indicator clearance strip without wrapping Android EditTexts.
  assert.match(chartSource, /const promoteChartTradeSheetBodyForDrag = useCallback/);
  assert.match(chartSource, /cur\.promoteChartTradeSheetBodyForDrag\(\)/);
  assert.match(chartSource, /runOnJS\(promoteChartTradeSheetBodyForDrag\)\(\)/);
  assert.match(chartSource, /const chartTradeSheetBodyAnimatedStyle = IS_CHART_IOS_PLATFORM/);
  assert.match(featureSource, /Platform\.OS === 'ios' && sheet\.chartTradeSheetBodyAnimatedStyle/);

  // Legacy Android RN Animated timing uses cubic ease-out deceleration
  assert.match(legacyAnimSource, /RNEasing\.out\(RNEasing\.cubic\)/);
});

test('3. Pending Order SL/TP displays projected USD P&L on chart overlays, drag, and ModifyPosition', () => {
  const lines = buildPendingOrderLines(
    [
      {
        ticket: 701,
        account_login: 12345,
        symbol: 'XAUUSD',
        type: 'buy_limit',
        side: 'buy',
        volume: 0.1,
        price_open: 2600,
        price_sl: 2590,
        price_tp: 2620,
        status: 'pending',
        comment: '',
        time_setup: 1700000000,
        time_done: 0,
      },
      {
        ticket: 702,
        account_login: 12345,
        symbol: 'XAUUSD',
        type: 'buy_stop_limit',
        side: 'buy',
        volume: 0.1,
        price_open: 2610,
        stopLimitPrice: 2605,
        price_sl: 2595,
        price_tp: 2625,
        status: 'pending',
        comment: '',
        time_setup: 1700000000,
        time_done: 0,
      },
    ],
    {
      background: '#121212',
      tradeOpen: '#2962FF',
      tradeTpSl: '#2962FF',
      tradeStopOut: '#F23645',
    } as any,
    '#F23645',
    undefined,
    { accountCurrency: 'USD', priceDigits: 2 },
  );

  const buyLimitSl = lines.find((line) => line.id === 'order-sl-701');
  const buyLimitTp = lines.find((line) => line.id === 'order-tp-701');
  assert.ok(buyLimitSl && buyLimitTp);
  assert.match(String(buyLimitSl.labelValueText), /^-100\.00 USD, 1000 points$/);
  assert.match(String(buyLimitTp.labelValueText), /^\+200\.00 USD, 2000 points$/);
  assert.equal(buyLimitSl.dragCurrency, 'USD');
  assert.equal(buyLimitTp.dragCurrency, 'USD');
  assert.equal(buyLimitSl.dragEntryPrice, 2600);

  // Stop-Limit SL/TP measures from the limit execution price (2605), not the trigger (2610)
  const stopLimitSl = lines.find((line) => line.id === 'order-sl-702');
  const stopLimitTp = lines.find((line) => line.id === 'order-tp-702');
  assert.ok(stopLimitSl && stopLimitTp);
  assert.equal(stopLimitSl.dragEntryPrice, 2605);
  assert.match(String(stopLimitSl.labelValueText), /^-100\.00 USD, 1000 points$/);
  assert.match(String(stopLimitTp.labelValueText), /^\+200\.00 USD, 2000 points$/);

  // ModifyPosition fallback computes USD estAmount even when broker quote omits contractSize/tickValue
  const pendingImpact = computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 2620,
    openPrice: 2600,
    refPrice: 2600,
    volume: 0.1,
    digits: 2,
    tickSize: null,
    tickValue: null,
    contractSize: null,
    symbol: 'XAUUSD',
    accountCurrency: 'USD',
  });
  assert.ok(pendingImpact);
  assert.equal(pendingImpact.estAmount, 200);
  assert.equal(pendingImpact.estSign, '+');

  // ChartScreen subscribes cross-currency conversion quotes when pending orders exist
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(
    chartSource,
    /\(showChartTradeSheet \|\| chartDirectProtectionActive \|\| positions\.length > 0 \|\| orders\.length > 0\)/,
  );
  // Pending order preview lines never borrow an unrelated selected open position
  assert.match(
    chartSource,
    /const effectivePreviewPositionTarget = isPendingChartOrder \? null : previewPositionTarget;/,
  );
});

test('4. First-open One-Click confirmation popup triggers on first enable tap per app launch', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  resetOneClickLaunchPromptStateForTests();
  // First tap after cold app open (even if account previously accepted in an older session) -> MUST show popup
  assert.equal(
    shouldPromptOneClickOnEnableTap({ oneClickDisclaimerAccepted: true, oneClickAccepted: false, accountKey: 'b1:100' }),
    true,
  );
  // After accepting in this launch, toggling OFF and back ON in the same launch does not re-show
  markOneClickPromptAcceptedForLaunch('b1:100');
  assert.equal(
    shouldPromptOneClickOnEnableTap({ oneClickDisclaimerAccepted: true, oneClickAccepted: false, accountKey: 'b1:100' }),
    false,
  );
  // Different account or fresh launch -> shows popup again
  assert.equal(
    shouldPromptOneClickOnEnableTap({ oneClickDisclaimerAccepted: true, oneClickAccepted: false, accountKey: 'b1:200' }),
    true,
  );
  resetOneClickLaunchPromptStateForTests();
  assert.equal(
    shouldPromptOneClickOnEnableTap({ oneClickDisclaimerAccepted: true, oneClickAccepted: false, accountKey: 'b1:100' }),
    true,
  );
  // Fresh account that never accepted always prompts
  assert.equal(
    shouldPromptOneClickOnEnableTap({ oneClickDisclaimerAccepted: false, oneClickAccepted: false, accountKey: 'b1:300' }),
    true,
  );

  // Wired in Chart toolbar, 3-dot More menu (next-frame after ActionSheet close), and Settings
  assert.match(chartSource, /shouldPromptOneClickOnEnableTap\(/);
  assert.match(chartSource, /markOneClickPromptAcceptedForLaunch\(/);
  assert.match(chartSource, /requestAnimationFrame\(\(\) => routeChartWindowToolbarActionRef\.current\('oneClick'\)\)/);
  assert.match(settingsSource, /shouldPromptOneClickOnEnableTap\(/);
  assert.match(settingsSource, /<OneClickRiskDisclaimerOverlay/);
});

test('5. Bottom active SL/TP & pending cancel strip is removed from trade sheet while on-chart X cancel stays intact', () => {
  const featureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const stylesSource = readSource('src/features/chart/ChartScreen.styles.ts');

  assert.doesNotMatch(featureSource, /ChartTradeActiveOrdersCancelSection/);
  assert.doesNotMatch(chartSource, /activeSymbolPositionsWithStops/);
  assert.doesNotMatch(stylesSource, /chartTradeActiveCancelCard/);

  // On-chart left-side X cancel buttons remain intact
  assert.match(CH_HTML, /CHART_PENDING_ORDER_CANCEL/);
  assert.match(CH_HTML, /CHART_PENDING_ORDER_CANCEL_STOP/);
  assert.match(CH_HTML, /CHART_POSITION_CANCEL_STOP/);
});

test('6. SL/TP & Pending Order sheet uses borderless steppers, omits volume slider, and removes extra box clutter', () => {
  const featureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const stylesSource = readSource('src/features/chart/ChartScreen.styles.ts');
  const pendingFieldsSource = readSource('src/features/trade/PendingOrderFields.tsx');

  // No outer glass2 card backgrounds or inner softColor/softBg fills remain on sheet parameter rows/steppers
  assert.doesNotMatch(featureSource, /\bpanelColor\b|\bpanelBg\b|\bsoftColor\b|\bsoftBg\b/);
  assert.match(featureSource, /bidAskCardBase:\s*Object\.freeze\(\{[^{}]*borderBottomWidth:\s*1/);
  assert.doesNotMatch(featureSource, /bidAskCardBase:\s*Object\.freeze\(\{[^{}]*borderRadius:\s*10/);
  assert.match(featureSource, /paramRowCardBase:\s*Object\.freeze\(\{[^{}]*borderBottomWidth:\s*1/);
  assert.doesNotMatch(featureSource, /paramRowCardBase:\s*Object\.freeze\(\{[^{}]*borderRadius:\s*10/);

  // Stepper controls (- value +) have zero box outline border and zero internal vertical divider lines
  assert.match(featureSource, /stepperBoxBase:\s*Object\.freeze\(\{[^{}]*backgroundColor:\s*'transparent'/);
  assert.doesNotMatch(featureSource, /stepperBoxBase:\s*Object\.freeze\(\{[^{}]*borderWidth:\s*1/);
  assert.doesNotMatch(featureSource, /stepperBtnLeftBase:\s*Object\.freeze\(\{[^{}]*borderRightWidth:\s*1/);
  assert.doesNotMatch(featureSource, /stepperBtnRightBase:\s*Object\.freeze\(\{[^{}]*borderLeftWidth:\s*1/);

  // Volume horizontal slider is removed from the SL/TP & Pending Order sheet body
  assert.doesNotMatch(featureSource, /<ChartTradeVolumeSlider/);

  // Header X close is borderless/transparent and footer Cancel/Place use refined rounded 12px buttons
  assert.match(stylesSource, /chartTradeQuickCancelButton:\s*\{[\s\S]*?backgroundColor:\s*'transparent'/);
  assert.match(stylesSource, /chartTradeCancelPendingButton:\s*\{[\s\S]*?borderRadius:\s*12[\s\S]*?borderWidth:\s*0/);
  assert.match(stylesSource, /chartTradePlaceButton:\s*\{[\s\S]*?borderRadius:\s*12/);

  // PendingExpirationPicker supports borderless `plain` segmented bar on the chart trade sheet
  assert.match(pendingFieldsSource, /plain\s*=\s*false/);
  assert.match(pendingFieldsSource, /expirationCardPlain:\s*\{[\s\S]*?backgroundColor:\s*'transparent'[\s\S]*?borderBottomWidth:\s*1/);
  assert.match(pendingFieldsSource, /expirationSegmentBarPlain:\s*\{[\s\S]*?borderWidth:\s*0[\s\S]*?backgroundColor:\s*'transparent'/);
  assert.match(featureSource, /<PendingExpirationPicker[\s\S]{0,40}\bplain\b/);
});

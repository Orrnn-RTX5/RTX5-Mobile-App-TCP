// =============================================================================
// FILE: chartTradeInteractionUtils.test.ts
//
// Tests for chartTradeInteractionUtils.ts and a few related pieces of the Chart screen's trading
// UI. These are the small rules behind:
// - the draft SL/TP guide lines (stop loss / take profit) placed on a new trade;
// - the lot field in the chart footer (lot = trade size): typing, plus/minus arrows ("chevrons"),
//   the lot picker with ranges such as +0.01, +0.1, +0.5;
// - where the footer trade row and lot editor sit when the phone keyboard opens, on Android and
//   iOS (they behave differently);
// - the SL/TP trade sheet on the chart: its height, top position, handle, header and body;
// - when the chart tap menu (radial menu) may open, and when the bottom tab bar hides.
// How it checks: most tests run the real helper functions with sample numbers and compare the
// result. Some tests read component source files as text and search them with regular expressions.
// =============================================================================

// Test tools, file reading helpers, the SL/TP guide price helper and the helpers under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveVisibleTradeStopPreviewPrice } from './ChartScreen.constants';

import {
  buildFooterLotPickerQuickAdjustments,
  buildFooterLotPickerValues,
  resolveChartSltpToolbarTapMode,
  resolveChartTradeSheetCollapsedHeight,
  resolveChartTradeSheetFrameHeight,
  resolveChartTradeSheetHeaderLift,
  resolveChartTradeSheetMaxHeight,
  resolveChartTradeSheetTopInset,
  resolveChartTradeSheetHostHeight,
  resolveChartTradeSheetPortalHostHeight,
  resolveFooterLotChevronPressBehavior,
  resolveFooterLotChevronState,
  resolveFooterLotCommitDraft,
  resolveFooterTradeDockBottom,
  resolveFooterTradeRowState,
  resolveKeyboardDockOffset,
  resolveKeyboardResizesHost,
  shouldHideChartTabBarForTradeInput,
  shouldRenderChartTradeSheetBody,
  shouldSuppressChartTapMenu,
  shouldShowChartTradePreviewOnChart,
  shouldShowChartTradeSheetHandle,
  shouldShowChartTradeSheetMarketExecutionButtons,
  shouldShowChartTradeSheetHeader,
} from './chartTradeInteractionUtils';

// Sample broker lot limits: minimum 0.01, maximum 1 (or 10 for the wide set), step 0.01.
const lotBounds = { minVolume: 0.01, maxVolume: 1, stepVolume: 0.01 };
const wideLotBounds = { minVolume: 0.01, maxVolume: 10, stepVolume: 0.01 };

// Helper: the labels of the lot picker values for a selected range (in steps of 0.01), starting
// from the smallest lot for increase or the largest for decrease, so no limit cuts the list.
const activeLotRangeLabels = (selectedMultiplier: number, mode: 'increase' | 'decrease' = 'increase') =>
  buildFooterLotPickerValues(mode === 'increase' ? 0.01 : 10, mode, wideLotBounds, selectedMultiplier)
    .map((option: any) => option.label);

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// When the user turns on SL or TP for a new trade, the draft line starts at a price the user can
// see on the chart, on the correct side of the entry.
test('new SL/TP preview prices stay inside the visible BTC range for buy and sell', () => {
  // A visible BTC price range, an entry price, and a helper that asks for the draft price with a
  // default distance of 350 points.
  const visibleRange = { from: 62391.71, to: 62617.34 };
  const entryPrice = 62563.76;
  const roundPrice = (value: number) => Number(value.toFixed(2));
  const resolvePrice = (kind: 'sl' | 'tp', side: 'buy' | 'sell') =>
    resolveVisibleTradeStopPreviewPrice(
      kind,
      entryPrice,
      side,
      350,
      0.01,
      visibleRange,
      roundPrice,
    );

  const buySl = resolvePrice('sl', 'buy');
  const buyTp = resolvePrice('tp', 'buy');
  const sellSl = resolvePrice('sl', 'sell');
  const sellTp = resolvePrice('tp', 'sell');

  // All four drafts are inside the visible range. Buy: SL below entry, TP above. Sell: the
  // opposite.
  for (const price of [buySl, buyTp, sellSl, sellTp]) {
    assert.ok(price > visibleRange.from && price < visibleRange.to);
  }

  assert.ok(buySl < entryPrice && buyTp > entryPrice);
  assert.ok(sellSl > entryPrice && sellTp < entryPrice);
});

// The draft line is not placed in the top 15% of the visible range, where its label would be
// hidden under the chart header.
test('new SL/TP preview labels reserve the chart header and sheet edge bands', () => {
  const visibleRange = { from: 62461.45, to: 62641.38 };
  const entryPrice = 62605.46;
  const price = resolveVisibleTradeStopPreviewPrice(
    'tp',
    entryPrice,
    'buy',
    350,
    0.01,
    visibleRange,
    (value) => Number(value.toFixed(2)),
  );

  const upperSafeBound = visibleRange.to - (visibleRange.to - visibleRange.from) * 0.15;

  assert.ok(price > entryPrice);
  assert.ok(price <= upperSafeBound);
});

// Without a visible range yet, the draft uses the normal distance (350 points of 0.01 below the
// entry for a buy SL).
test('new SL/TP preview price preserves the configured offset until a visible range is available', () => {
  assert.equal(
    resolveVisibleTradeStopPreviewPrice('sl', 62563.76, 'buy', 350, 0.01, null, (value) => Number(value.toFixed(2))),
    62213.76,
  );
});

// When the lot field is confirmed, the text from the confirm event wins over older copies.
test('resolveFooterLotCommitDraft prefers the latest non-empty override', () => {
  assert.equal(
    resolveFooterLotCommitDraft({
      draftOverride: '0.23',
      draftRef: '0.15',
      currentDraft: '0.10',
    }),
    '0.23',
  );
});

// If the event text is empty, the last typed value (kept in a ref) is used.
test('resolveFooterLotCommitDraft falls back when the event payload is blank', () => {
  assert.equal(
    resolveFooterLotCommitDraft({
      draftOverride: '',
      draftRef: '0.37',
      currentDraft: '0.10',
    }),
    '0.37',
  );
});

// Spaces, letters and a double dot are cleaned up before saving.
test('resolveFooterLotCommitDraft sanitizes invalid characters before commit', () => {
  assert.equal(
    resolveFooterLotCommitDraft({
      draftOverride: ' 0..2a5 ',
      draftRef: '0.10',
      currentDraft: '0.10',
    }),
    '0.25',
  );
});

// Only when every source is empty is the result empty.
test('resolveFooterLotCommitDraft returns blank only when every source is blank', () => {
  assert.equal(
    resolveFooterLotCommitDraft({
      draftOverride: '',
      draftRef: '',
      currentDraft: '',
    }),
    '',
  );
});

// On iOS the number keyboard has no Done key, so the lot field gets an "Apply" bar above the
// keyboard. The Chart screen retries focusing the field up to 8 times.
test('chart footer lot editor has an iOS Apply accessory and stable focus retry', () => {
  const tradeButtonsSource = readSource('src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx');
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');

  assert.match(tradeButtonsSource, /InputAccessoryView/);
  assert.match(tradeButtonsSource, /const IOS_LOT_INPUT_ACCESSORY_ID = 'chart-trade-lot-input-accessory'/);
  assert.match(
    tradeButtonsSource,
    /inputAccessoryViewID=\{Platform\.OS === 'ios' \? IOS_LOT_INPUT_ACCESSORY_ID : undefined\}/,
  );

  assert.match(tradeButtonsSource, /<InputAccessoryView nativeID=\{IOS_LOT_INPUT_ACCESSORY_ID\}>/);
  assert.match(tradeButtonsSource, /testID="chart-trade-lot-ios-apply-button"/);
  assert.match(tradeButtonsSource, /onPress=\{handleLotAccessoryApply\}/);
  assert.match(chartScreenSource, /const maxAttempts = 8/);
});

// The quick Buy/Sell buttons always use the fixed buy and sell colors and white price text. They
// do not flash or animate on price changes, and update the price up to every 16 ms.
test('chart quick trade buttons keep semantic side colors and terminal prices stable while quotes update', () => {
  const tradeButtonsSource = readSource('src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx');
  const quoteSource = readSource('src/features/chart/components/ChartTradeButtonsFeature/quoteFallback.ts');
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');

  // Cut out the price text component.
  const priceTextSource = tradeButtonsSource.slice(
    tradeButtonsSource.indexOf('const ChartTradeButtonPriceText = React.memo'),
    tradeButtonsSource.indexOf('export const ChartTradeButtons = React.memo'),
  );

  // The Chart screen passes the theme's buy (blue) and sell colors; the tiles use them directly.
  assert.match(chartScreenSource, /const BLUE = T\.trading\.buy\.primary/);
  assert.match(chartScreenSource, /buyColor=\{BLUE\}/);
  assert.match(chartScreenSource, /sellColor=\{T\.trading\.sell\.primary\}/);
  assert.match(tradeButtonsSource, /const sellTileColor = sellColor;/);
  assert.match(tradeButtonsSource, /const buyTileColor = buyColor;/);

  // No old code that compared with the previous price or changed colors by direction.
  assert.doesNotMatch(tradeButtonsSource, /previousBidRef|previousAskRef|sellTileVisual|buyTileVisual/);
  assert.doesNotMatch(quoteSource, /resolveChartTradeButtonPriceColor|direction = 'up'|direction = 'down'/);
  assert.doesNotMatch(tradeButtonsSource, /ChartTradeButtonPriceFlash|Animated\.View/);

  // Price update interval, white text, a memoized price text that splits the price for styling.
  assert.match(tradeButtonsSource, /const TRADE_BUTTON_QUOTE_COMMIT_INTERVAL_MS = 16/);
  assert.match(tradeButtonsSource, /const TRADE_BUTTON_PRICE_TEXT_COLOR = '#FFFFFF'/);
  assert.match(tradeButtonsSource, /const ChartTradeButtonPriceText = React\.memo/);
  assert.match(tradeButtonsSource, /splitFormattedChartTradePrice\(text\)/);
  assert.match(tradeButtonsSource, /baseStyles\.actionBtnPriceTrailingText/);

  // The price text has no animation or flash code, and is always fully visible.
  assert.doesNotMatch(
    priceTextSource,
    /Animated|Easing|previousTextRef|flashProgress|flashColor|setFlashColor|TRADE_BUTTON_PRICE_(?:UP|DOWN)_FLASH|TRADE_BUTTON_PRICE_FLASH_MS/,
  );

  assert.match(priceTextSource, /<Text[\s\S]*color: TRADE_BUTTON_PRICE_TEXT_COLOR,[\s\S]*opacity: 1/);

  // Sell shows the bid and Buy shows the ask, and each button has its side color as background.
  assert.match(tradeButtonsSource, /<ChartTradeButtonPriceText text=\{formattedBid\} testID="chart-trade-sell-price-text" compact=\{compactPane\} \/>/);
  assert.match(tradeButtonsSource, /<ChartTradeButtonPriceText text=\{formattedAsk\} testID="chart-trade-buy-price-text" compact=\{compactPane\} \/>/);
  assert.match(tradeButtonsSource, /baseStyles\.chartTradeMarketActionButton,\s*\{ backgroundColor: sellColor \}/);
  assert.match(tradeButtonsSource, /baseStyles\.chartTradeMarketActionButton,\s*\{ backgroundColor: buyColor \}/);
});

// The floating lot editor sits right on the keyboard, with no extra gap added.
test('chart footer floating lot dock does not add an extra iOS keyboard gap', () => {
  const chartTradeFeatureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');

  assert.doesNotMatch(chartTradeFeatureSource, /FOOTER_TRADE_DOCK_EDIT_GAP/);
  assert.doesNotMatch(chartTradeFeatureSource, /footerTradeRowKeyboardOffset \+ tradeFooterDockEditGap/);
});

// While the lot editor floats above the keyboard, an empty block keeps the normal footer row
// height, so the layout behind it does not jump.
test('chart footer keeps inline row height reserved while iOS floating lot dock is active', () => {
  const chartTradeFeatureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');

  assert.match(chartTradeFeatureSource, /COMPACT_TRADE_FOOTER_ROW_HEIGHT/);
  assert.match(chartTradeFeatureSource, /INLINE_FOOTER_TRADE_ROW_RESERVE_STYLE = \{ height: COMPACT_TRADE_FOOTER_ROW_HEIGHT \}/);
  assert.match(chartTradeFeatureSource, /const shouldPreserveInlineFooterSpace = showFloatingFooterTradeRow && !hideInlineTradeRow/);
  assert.match(chartTradeFeatureSource, /<View pointerEvents="none" style=\{INLINE_FOOTER_TRADE_ROW_RESERVE_STYLE\} \/>/);
});

// At the minimum lot, only the minus arrow is disabled.
test('resolveFooterLotChevronState disables only lot decrease at the minimum volume', () => {
  assert.deepEqual(
    resolveFooterLotChevronState({
      lotSize: 0.01,
      bounds: { minVolume: 0.01, maxVolume: 1, stepVolume: 0.01 },
      hasDecreaseAction: true,
      hasIncreaseAction: true,
    }),
    {
      canDecreaseLot: false,
      canIncreaseLot: true,
    },
  );
});

// Same inputs as the test above: at the minimum lot the minus arrow stays disabled.
test('resolveFooterLotChevronState keeps lot decrease disabled at the minimum when picker exists', () => {
  assert.deepEqual(
    resolveFooterLotChevronState({
      lotSize: 0.01,
      bounds: { minVolume: 0.01, maxVolume: 1, stepVolume: 0.01 },
      hasDecreaseAction: true,
      hasIncreaseAction: true,
    }),
    {
      canDecreaseLot: false,
      canIncreaseLot: true,
    },
  );
});

// At the maximum lot, only the plus arrow is disabled.
test('resolveFooterLotChevronState disables only lot increase at the maximum volume', () => {
  assert.deepEqual(
    resolveFooterLotChevronState({
      lotSize: 1,
      bounds: { minVolume: 0.01, maxVolume: 1, stepVolume: 0.01 },
      hasDecreaseAction: true,
      hasIncreaseAction: true,
    }),
    {
      canDecreaseLot: true,
      canIncreaseLot: false,
    },
  );
});

// Same inputs as the test above: at the maximum lot the plus arrow stays disabled.
test('resolveFooterLotChevronState keeps lot increase disabled at the maximum when picker exists', () => {
  assert.deepEqual(
    resolveFooterLotChevronState({
      lotSize: 1,
      bounds: { minVolume: 0.01, maxVolume: 1, stepVolume: 0.01 },
      hasDecreaseAction: true,
      hasIncreaseAction: true,
    }),
    {
      canDecreaseLot: true,
      canIncreaseLot: false,
    },
  );
});

// Between the limits both arrows work.
test('resolveFooterLotChevronState keeps both lot chevrons enabled between min and max', () => {
  assert.deepEqual(
    resolveFooterLotChevronState({
      lotSize: 0.5,
      bounds: { minVolume: 0.01, maxVolume: 1, stepVolume: 0.01 },
      hasDecreaseAction: true,
      hasIncreaseAction: true,
    }),
    {
      canDecreaseLot: true,
      canIncreaseLot: true,
    },
  );
});

// When a lot picker exists, an arrow press opens the picker (even if a direct step also exists).
test('resolveFooterLotChevronPressBehavior restores picker ranges when a lot picker exists', () => {
  assert.equal(
    resolveFooterLotChevronPressBehavior({
      hasStepAction: true,
      hasLotPickerAction: true,
    }),
    'picker',
  );
});

// With only a picker, the arrow opens the picker.
test('resolveFooterLotChevronPressBehavior falls back to the lot picker when no direct step exists', () => {
  assert.equal(
    resolveFooterLotChevronPressBehavior({
      hasStepAction: false,
      hasLotPickerAction: true,
    }),
    'picker',
  );
});

// With no picker, the arrow changes the lot by one step.
test('resolveFooterLotChevronPressBehavior falls back to direct step when no lot picker exists', () => {
  assert.equal(
    resolveFooterLotChevronPressBehavior({
      hasStepAction: true,
      hasLotPickerAction: false,
    }),
    'step',
  );
});

// The picker's range buttons for increase are +0.01, +0.1 and +0.5.
test('buildFooterLotPickerQuickAdjustments shows the expected increase range selectors', () => {
  assert.deepEqual(
    buildFooterLotPickerQuickAdjustments(0.01, 'increase', lotBounds).map((option: any) => option.label),
    ['+0.01', '+0.1', '+0.5'],
  );
});

// For decrease they are -0.01, -0.1 and -0.5.
test('buildFooterLotPickerQuickAdjustments mirrors decrease range selectors with negative labels', () => {
  assert.deepEqual(
    buildFooterLotPickerQuickAdjustments(0.01, 'decrease', lotBounds).map((option: any) => option.label),
    ['-0.01', '-0.1', '-0.5'],
  );
});

// With the +0.01 range chosen, the values go from +0.01 to +0.1 in steps of 0.01.
test('buildFooterLotPickerValues shows small positive steps after selecting +0.01', () => {
  assert.deepEqual(
    activeLotRangeLabels(1),
    ['+0.01', '+0.02', '+0.03', '+0.04', '+0.05', '+0.06', '+0.07', '+0.08', '+0.09', '+0.1'],
  );
});

// With the +0.1 range chosen, the values go from +0.1 to +1 in steps of 0.1.
test('buildFooterLotPickerValues shows the next positive tenth range after selecting +0.1', () => {
  assert.deepEqual(
    activeLotRangeLabels(10),
    ['+0.1', '+0.2', '+0.3', '+0.4', '+0.5', '+0.6', '+0.7', '+0.8', '+0.9', '+1'],
  );
});

// With the +0.5 range chosen, the values go from +0.5 to +1 in steps of 0.1.
test('buildFooterLotPickerValues shows the next positive hundredth range after selecting +0.5', () => {
  assert.deepEqual(
    activeLotRangeLabels(50),
    ['+0.5', '+0.6', '+0.7', '+0.8', '+0.9', '+1'],
  );
});

// For decrease, the small range goes from -0.01 to -0.1.
test('buildFooterLotPickerValues mirrors the small range for lot decrease', () => {
  assert.deepEqual(
    activeLotRangeLabels(1, 'decrease'),
    ['-0.01', '-0.02', '-0.03', '-0.04', '-0.05', '-0.06', '-0.07', '-0.08', '-0.09', '-0.1'],
  );
});

// A decrease value means "current lot minus that amount": 0.1 minus 0.03 gives 0.07, and 1 minus
// 0.4 gives 0.6.
test('buildFooterLotPickerValues commits decrease selections as current lot minus selected amount', () => {
  const smallRange = buildFooterLotPickerValues(0.1, 'decrease', wideLotBounds, 1);
  const minusThreeSteps = smallRange.find((option: any) => option.label === '-0.03');

  assert.ok(minusThreeSteps, 'expected -0.03 decrease option');
  assert.equal(minusThreeSteps.value, 0.07);

  const tenthRange = buildFooterLotPickerValues(1, 'decrease', wideLotBounds, 10);
  const minusFourTenths = tenthRange.find((option: any) => option.label === '-0.4');

  assert.ok(minusFourTenths, 'expected -0.4 decrease option');
  assert.equal(minusFourTenths.value, 0.6);
});

// At the minimum lot, the decrease list still shows all labels, but each one keeps the minimum lot
// (0.01) as its value.
test('buildFooterLotPickerValues shows the negative ladder even when the current lot is already at minimum', () => {
  const options = buildFooterLotPickerValues(0.01, 'decrease', lotBounds, 1);

  assert.deepEqual(
    options.map((option: any) => option.label),
    ['-0.01', '-0.02', '-0.03', '-0.04', '-0.05', '-0.06', '-0.07', '-0.08', '-0.09', '-0.1'],
  );

  assert.deepEqual(
    options.map((option: any) => option.value),
    Array(10).fill(0.01),
  );
});

// For decrease, the tenth range goes from -0.1 to -1.
test('buildFooterLotPickerValues mirrors the tenth range for lot decrease', () => {
  assert.deepEqual(
    activeLotRangeLabels(10, 'decrease'),
    ['-0.1', '-0.2', '-0.3', '-0.4', '-0.5', '-0.6', '-0.7', '-0.8', '-0.9', '-1'],
  );
});

// For decrease with -0.5 chosen, the values go from -0.5 to -1.
test('buildFooterLotPickerValues mirrors the hundredth range for lot decrease after selecting -0.5', () => {
  assert.deepEqual(
    activeLotRangeLabels(50, 'decrease'),
    ['-0.5', '-0.6', '-0.7', '-0.8', '-0.9', '-1'],
  );
});

// Choosing +0.2 makes the list start at +0.2 and go up to +1.
test('buildFooterLotPickerValues lets selected positive values become the next active range', () => {
  assert.deepEqual(
    buildFooterLotPickerValues(0.01, 'increase', wideLotBounds, 20)
      .map((option: any) => option.label),
    ['+0.2', '+0.3', '+0.4', '+0.5', '+0.6', '+0.7', '+0.8', '+0.9', '+1'],
  );
});

// The next five tests: on Android, editing the lot always stays in the normal footer row (no
// floating copy), whatever the keyboard numbers say. Here: no keyboard numbers yet.
test('resolveFooterTradeRowState keeps Android lot editing in the inline footer before keyboard metrics arrive', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'android',
      footerLotEditorFocused: true,
      footerLotEditorOpening: false,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 0,
      keyboardDockOffset: 0,
    }),
    {
      shouldMountFloatingFooterTradeRow: false,
      isFloatingFooterTradeRowVisible: false,
      footerTradeRowKeyboardOffset: 0,
    },
  );
});

// Android, editor still opening, no keyboard numbers yet: stays inline.
test('resolveFooterTradeRowState keeps Android inline editor in place while keyboard metrics are still opening', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'android',
      footerLotEditorFocused: true,
      footerLotEditorOpening: true,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 0,
      keyboardDockOffset: 0,
    }),
    {
      shouldMountFloatingFooterTradeRow: false,
      isFloatingFooterTradeRowVisible: false,
      footerTradeRowKeyboardOffset: 0,
    },
  );
});

// Android, editor opening, keyboard numbers known: still inline.
test('resolveFooterTradeRowState keeps Android lot editing inline while the keyboard is opening', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'android',
      footerLotEditorFocused: true,
      footerLotEditorOpening: true,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardDockOffset: 288,
    }),
    {
      shouldMountFloatingFooterTradeRow: false,
      isFloatingFooterTradeRowVisible: false,
      footerTradeRowKeyboardOffset: 0,
    },
  );
});

// Android, the keyboard made the app window smaller ("resized host"): still inline.
test('resolveFooterTradeRowState keeps Android resized-host lot editing in the inline footer', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'android',
      footerLotEditorFocused: true,
      footerLotEditorOpening: false,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardDockOffset: 184,
      keyboardResizesHost: true,
    }),
    {
      shouldMountFloatingFooterTradeRow: false,
      isFloatingFooterTradeRowVisible: false,
      footerTradeRowKeyboardOffset: 0,
    },
  );
});

// Android, the smaller window already ends at the keyboard top (offset zero): still inline.
test('resolveFooterTradeRowState keeps Android lot editing inline when the resized window is already docked to the keyboard', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'android',
      footerLotEditorFocused: true,
      footerLotEditorOpening: false,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardDockOffset: 0,
    }),
    {
      shouldMountFloatingFooterTradeRow: false,
      isFloatingFooterTradeRowVisible: false,
      footerTradeRowKeyboardOffset: 0,
    },
  );
});

// On iOS, a focused lot editor shows a floating row at once, before any keyboard numbers arrive.
test('resolveFooterTradeRowState keeps the iOS floating editor visible without waiting for an Android keyboard event', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'ios',
      footerLotEditorFocused: true,
      footerLotEditorOpening: false,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 0,
      keyboardDockOffset: 0,
    }),
    {
      shouldMountFloatingFooterTradeRow: true,
      isFloatingFooterTradeRowVisible: true,
      footerTradeRowKeyboardOffset: 0,
    },
  );
});

// On iOS, the floating row is lifted by the measured part of the keyboard that covers the screen.
test('resolveFooterTradeRowState uses the measured iOS keyboard overlap for the floating editor', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'ios',
      footerLotEditorFocused: true,
      footerLotEditorOpening: false,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardDockOffset: 76,
    }),
    {
      shouldMountFloatingFooterTradeRow: true,
      isFloatingFooterTradeRowVisible: true,
      footerTradeRowKeyboardOffset: 76,
    },
  );
});

// On iOS, if that measurement is not ready (zero), the full keyboard height is used.
test('resolveFooterTradeRowState falls back to iOS keyboard height when dock anchors are not ready', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'ios',
      footerLotEditorFocused: true,
      footerLotEditorOpening: false,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardDockOffset: 0,
    }),
    {
      shouldMountFloatingFooterTradeRow: true,
      isFloatingFooterTradeRowVisible: true,
      footerTradeRowKeyboardOffset: 312,
    },
  );
});

// With the editor closed, there is no floating row, even with the keyboard open.
test('resolveFooterTradeRowState disables the floating row when the editor is closed', () => {
  assert.deepEqual(
    resolveFooterTradeRowState({
      platform: 'android',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardDockOffset: 288,
    }),
    {
      shouldMountFloatingFooterTradeRow: false,
      isFloatingFooterTradeRowVisible: false,
      footerTradeRowKeyboardOffset: 0,
    },
  );
});

// How far from the bottom the floating footer row sits. Android, the keyboard resized the window:
// only a small lift (12) is needed.
test('resolveFooterTradeDockBottom keeps Android focused lot editor lifted when the keyboard resizes the host', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'android',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 0,
      keyboardVisibleHeight: 312,
      keyboardResizesHost: true,
    }),
    12,
  );
});

// Android, the keyboard draws over the window (no resize): lift by the full keyboard height.
test('resolveFooterTradeDockBottom lifts Android focused lot editor above overlay keyboards', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'android',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 0,
      keyboardVisibleHeight: 588,
      keyboardResizesHost: false,
    }),
    588,
  );
});

// Android with an extra avoidance offset given (for the lifted tab bar): that larger value is
// used.
test('resolveFooterTradeDockBottom can reserve the lifted tab bar above overlay keyboards', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'android',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 0,
      keyboardVisibleHeight: 546,
      keyboardResizesHost: false,
      footerKeyboardAvoidanceOffset: 646,
    }),
    646,
  );
});

// A floating row that is not the lot editor uses the reported keyboard offset.
test('resolveFooterTradeDockBottom keeps normal floating rows on the reported keyboard offset', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'android',
      footerLotEditorFocused: false,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 288,
    }),
    288,
  );
});

// iOS lot editor: uses the measured keyboard offset.
test('resolveFooterTradeDockBottom keeps iOS lot editor on the measured keyboard overlap', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'ios',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 288,
    }),
    288,
  );
});

// iOS: the measured overlap (76) wins over the full keyboard height.
test('resolveFooterTradeDockBottom docks iOS lot editing from measured keyboard overlap', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'ios',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 76,
      keyboardVisibleHeight: 312,
    }),
    76,
  );
});

// iOS with no measured overlap yet: the full keyboard height is used.
test('resolveFooterTradeDockBottom falls back to iOS keyboard height when offset is still zero', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'ios',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 0,
      keyboardVisibleHeight: 312,
    }),
    312,
  );
});

// When the footer is shown inline, or the floating row is hidden, there is no lift.
test('resolveFooterTradeDockBottom returns zero for inline or hidden floating footer states', () => {
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'android',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: true,
      showInlineFooterDock: true,
      footerTradeRowKeyboardOffset: 288,
    }),
    0,
  );

  // Floating row hidden: no lift either.
  assert.equal(
    resolveFooterTradeDockBottom({
      platform: 'android',
      footerLotEditorFocused: true,
      showFloatingFooterTradeRow: false,
      showInlineFooterDock: false,
      footerTradeRowKeyboardOffset: 288,
    }),
    0,
  );
});

// The bottom tab bar hides only when the trade sheet is open and its comment box is focused, so
// the keyboard has room.
test('shouldHideChartTabBarForTradeInput hides the bottom menu while the SL/TP comment box is focused', () => {
  assert.equal(
    shouldHideChartTabBarForTradeInput({
      showChartTradeSheet: true,
      chartTradeCommentFocused: true,
    }),
    true,
  );

  // Comment focused but sheet closed, or sheet open but comment not focused: the tab bar stays.
  assert.equal(
    shouldHideChartTabBarForTradeInput({
      showChartTradeSheet: false,
      chartTradeCommentFocused: true,
    }),
    false,
  );

  assert.equal(
    shouldHideChartTabBarForTradeInput({
      showChartTradeSheet: true,
      chartTradeCommentFocused: false,
    }),
    false,
  );
});

// Draft SL/TP lines show on the chart when the sheet is folded, not when it is fully expanded (it
// covers the chart), and also when the sheet is hidden but direct SL/TP protection is on.
test('chart trade preview stays visible for direct SL/TP while the trade sheet is hidden', () => {
  assert.equal(
    shouldShowChartTradePreviewOnChart({
      showChartTradeSheet: true,
      chartTradeSheetMode: 'collapsed',
    }),
    true,
  );

  assert.equal(
    shouldShowChartTradePreviewOnChart({
      showChartTradeSheet: true,
      chartTradeSheetMode: 'expanded',
    }),
    false,
  );

  // Sheet hidden: drafts show only while direct protection is on.
  assert.equal(
    shouldShowChartTradePreviewOnChart({
      showChartTradeSheet: false,
      chartTradeSheetMode: 'hidden',
      directProtectionActive: true,
    }),
    true,
  );

  assert.equal(
    shouldShowChartTradePreviewOnChart({
      showChartTradeSheet: false,
      chartTradeSheetMode: 'hidden',
      directProtectionActive: false,
    }),
    false,
  );
});

// Four taps on the SL/TP toolbar button: open folded, close, open folded, close.
test('SL/TP toolbar alternates compact open and close on every tap', () => {
  // Simulate the taps, feeding each result back as the new "visible" state.
  let visible = false;
  const states = ['hidden'];
  const modes = Array.from({ length: 4 }, () => {
    const mode = resolveChartSltpToolbarTapMode(visible);
    visible = mode !== 'hidden';
    states.push(mode);

    return mode;
  });

  assert.deepEqual(modes, ['collapsed', 'hidden', 'collapsed', 'hidden']);
  assert.deepEqual(states, ['hidden', 'collapsed', 'hidden', 'collapsed', 'hidden']);
});

// When the sheet is shown above the tab bar ("portal" mode), its host grows by the tab bar height
// minus the bottom safe area, and the folded sheet is exactly that tall, so it covers the tab bar
// and starts at the footer divider.
test('compact Chart sheet replaces only app tabs and starts at the footer divider', () => {
  // Sample sizes: host 600, tab bar 110, bottom safe area 24.
  const hostHeight = 600;
  const bottomTabBarHeight = 110;
  const safeAreaBottom = 24;
  const presentationHostHeight = resolveChartTradeSheetPortalHostHeight({
    hostHeight,
    bottomTabBarHeight,
    safeAreaBottom,
    portalEnabled: true,
  });

  const collapsedHeight = resolveChartTradeSheetCollapsedHeight({
    bottomTabBarHeight,
    safeAreaBottom,
    portalEnabled: true,
    nonPortalHeight: 186,
  });

  // Host 686, folded sheet 86, and the difference is the original host height.
  assert.equal(presentationHostHeight, 686);
  assert.equal(collapsedHeight, 86);
  assert.equal(presentationHostHeight - collapsedHeight, hostHeight);

  // Without portal mode the host and folded sizes stay as given.
  assert.equal(
    resolveChartTradeSheetPortalHostHeight({
      hostHeight,
      bottomTabBarHeight,
      safeAreaBottom,
      portalEnabled: false,
    }),
    hostHeight,
  );

  assert.equal(
    resolveChartTradeSheetCollapsedHeight({
      bottomTabBarHeight,
      safeAreaBottom,
      portalEnabled: false,
      nonPortalHeight: 186,
    }),
    186,
  );
});

// The chart tap menu does not open while the lot editor is focused.
test('chart tap radial menu is suppressed while the footer lot editor is active', () => {
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'crosshair',
      footerLotEditorFocused: true,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      suppressUntil: 0,
      now: 100,
    }),
    true,
  );
});

// A short block time is set when the lot picker closes. A tap before that time ends (100 is before
// 150) does not open the chart tap menu, so the closing tap is not taken as a chart tap.
test('chart tap radial menu is suppressed during the lot picker close tap', () => {
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'crosshair',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      suppressUntil: 150,
      now: 100,
    }),
    true,
  );
});

// Once the block time has passed (151 is after 150), the menu may open again.
test('chart tap radial menu opens only after lot interaction suppression expires', () => {
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'crosshair',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      suppressUntil: 150,
      now: 151,
    }),
    false,
  );
});

// With no drawing tool active, a chart tap may open the menu.
test('chart tap radial menu treats inactive drawing mode as normal chart mode', () => {
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'none',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      suppressUntil: 0,
      now: 100,
    }),
    false,
  );
});

// With a drawing tool active (here a trend line), taps belong to the tool, so no menu.
test('chart tap radial menu remains disabled for drawing tools', () => {
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'trend-line',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      suppressUntil: 0,
      now: 100,
    }),
    true,
  );
});

// The tallest the SL/TP sheet may get: host height minus the space kept at the top for the chart
// toolbar (620 minus 82 gives 538).
test('resolveChartTradeSheetMaxHeight keeps inline SL/TP sheet below the compact chart toolbar gap', () => {
  assert.equal(
    resolveChartTradeSheetMaxHeight({
      collapsedHeight: 186,
      hostHeight: 620,
      topInset: 82,
      headerLift: 0,
      bottomInset: 0,
    }),
    538,
  );
});

// A header lift adds room and a visible footer at the bottom takes room (620 plus 72 minus 58).
test('resolveChartTradeSheetMaxHeight subtracts the inline footer inset so the sheet opens above the footer', () => {
  assert.equal(
    resolveChartTradeSheetMaxHeight({
      collapsedHeight: 186,
      hostHeight: 620,
      topInset: 0,
      headerLift: 72,
      bottomInset: 58,
    }),
    634,
  );
});

// In a very small host the result never goes below the folded sheet height.
test('resolveChartTradeSheetMaxHeight never shrinks below the collapsed height', () => {
  assert.equal(
    resolveChartTradeSheetMaxHeight({
      collapsedHeight: 186,
      hostHeight: 120,
      topInset: 12,
      headerLift: 0,
      bottomInset: 58,
    }),
    186,
  );
});

// A top gap of 58 keeps the fully open sheet below the toolbar (620 minus 58).
test('resolveChartTradeSheetMaxHeight keeps expanded SL/TP sheet below the chart toolbar with a visible gap', () => {
  assert.equal(
    resolveChartTradeSheetMaxHeight({
      collapsedHeight: 186,
      hostHeight: 620,
      topInset: 58,
      headerLift: 0,
      bottomInset: 0,
    }),
    562,
  );
});

// The sheet host starts at 70 but the header ends at 194, so the sheet keeps 124 free at its top
// and starts right under the toolbar.
test('resolveChartTradeSheetTopInset keeps compact SL/TP sheet below the toolbar when its host overlaps the header', () => {
  assert.equal(
    resolveChartTradeSheetTopInset({
      isFullscreen: false,
      toolbarBottomInset: 0,
      topGap: 0,
      compactHeaderHeight: 194,
      hostTopOffset: 70,
    }),
    124,
  );
});

// If the host already starts at the header end, no extra space is kept.
test('resolveChartTradeSheetTopInset aligns to the divider when the compact host already starts below the toolbar', () => {
  assert.equal(
    resolveChartTradeSheetTopInset({
      isFullscreen: false,
      toolbarBottomInset: 0,
      topGap: 0,
      compactHeaderHeight: 194,
      hostTopOffset: 194,
    }),
    0,
  );
});

// For both host positions, the top of the fully open sheet lands exactly on the toolbar divider
// line.
test('compact SL/TP max height places the expanded sheet exactly on the toolbar divider', () => {
  const dividerY = 194;
  const hostHeight = 620;

  // Work out the top space and the maximum height, then check where the sheet's top edge ends up.
  for (const hostTopOffset of [70, dividerY]) {
    const topInset = resolveChartTradeSheetTopInset({
      isFullscreen: false,
      toolbarBottomInset: 0,
      topGap: 0,
      compactHeaderHeight: dividerY,
      hostTopOffset,
    });

    const maxHeight = resolveChartTradeSheetMaxHeight({
      collapsedHeight: 186,
      hostHeight,
      topInset,
      headerLift: 0,
      bottomInset: 0,
    });

    assert.equal(hostTopOffset + hostHeight - maxHeight, dividerY);
  }
});

// In full-screen chart mode, the top space is the toolbar height plus the gap (92 plus 10).
test('resolveChartTradeSheetTopInset preserves fullscreen toolbar offsets without compact overlap math', () => {
  assert.equal(
    resolveChartTradeSheetTopInset({
      isFullscreen: true,
      toolbarBottomInset: 92,
      topGap: 10,
      compactHeaderHeight: 194,
      hostTopOffset: 0,
    }),
    102,
  );
});

// Both the top gap and a visible footer are taken off (620 minus 58 minus 58).
test('resolveChartTradeSheetMaxHeight reserves both the chart heading gap and visible trade footer', () => {
  assert.equal(
    resolveChartTradeSheetMaxHeight({
      collapsedHeight: 186,
      hostHeight: 620,
      topInset: 58,
      headerLift: 0,
      bottomInset: 58,
    }),
    504,
  );
});

// In the compact layout the open sheet is not lifted over the toolbar, so its maximum height stays
// host minus top gap.
test('resolveChartTradeSheetHeaderLift does not lift expanded SL/TP sheet into the compact toolbar', () => {
  assert.equal(
    resolveChartTradeSheetHeaderLift({
      topInset: 58,
      compactHeaderHeight: 64,
      isFullscreen: false,
    }),
    0,
  );

  assert.equal(
    resolveChartTradeSheetMaxHeight({
      collapsedHeight: 120,
      hostHeight: 620,
      topInset: 58,
      headerLift: 0,
      bottomInset: 0,
    }),
    562,
  );
});

// In full-screen mode the sheet is not lifted over the top toolbar either.
test('resolveChartTradeSheetHeaderLift does not move fullscreen sheet into the status toolbar', () => {
  assert.equal(
    resolveChartTradeSheetHeaderLift({
      topInset: 84,
      compactHeaderHeight: 64,
      isFullscreen: true,
    }),
    0,
  );
});

// While a field in the sheet is focused (keyboard open), the host keeps its height whether the
// layout says smaller or bigger, so the sheet does not jump. When not frozen, the new height is
// used.
test('resolveChartTradeSheetHostHeight freezes both shrink and growth while sheet input is focused', () => {
  assert.equal(
    resolveChartTradeSheetHostHeight({
      currentHostHeight: 620,
      nextHostHeight: 430,
      freezeHostHeight: true,
    }),
    620,
  );

  assert.equal(
    resolveChartTradeSheetHostHeight({
      currentHostHeight: 620,
      nextHostHeight: 700,
      freezeHostHeight: true,
    }),
    620,
  );

  // Not frozen: the new, bigger height is taken.
  assert.equal(
    resolveChartTradeSheetHostHeight({
      currentHostHeight: 620,
      nextHostHeight: 700,
      freezeHostHeight: false,
    }),
    700,
  );
});

// The touch area of the folded sheet is only as tall as the folded sheet, so it does not block
// taps on the chart above it. When fully open it uses the maximum height.
test('resolveChartTradeSheetFrameHeight keeps collapsed SL/TP sheet touch frame compact', () => {
  assert.equal(
    resolveChartTradeSheetFrameHeight({
      chartTradeSheetMode: 'collapsed',
      collapsedHeight: 120,
      maxHeight: 684,
    }),
    120,
  );

  assert.equal(
    resolveChartTradeSheetFrameHeight({
      chartTradeSheetMode: 'expanded',
      collapsedHeight: 120,
      maxHeight: 684,
    }),
    684,
  );
});

// How much of the keyboard covers our view. Android: the keyboard top (544) is above the view
// bottom (620), so 76 is covered.
test('resolveKeyboardDockOffset prefers real keyboard overlap from screenY on Android', () => {
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'android',
      keyboardHeight: 312,
      keyboardScreenY: 544,
      containerBottom: 620,
      screenHeight: 800,
      safeAreaBottom: 24,
    }),
    76,
  );
});

// Android without position data: keyboard height minus the bottom safe area.
test('resolveKeyboardDockOffset falls back to keyboard height minus safe bottom on Android', () => {
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'android',
      keyboardHeight: 312,
      keyboardScreenY: null,
      containerBottom: null,
      screenHeight: 800,
      safeAreaBottom: 24,
    }),
    288,
  );
});

// iOS with position data: the same overlap rule (76).
test('resolveKeyboardDockOffset uses real keyboard overlap from screenY on iOS', () => {
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'ios',
      keyboardHeight: 312,
      keyboardScreenY: 544,
      containerBottom: 620,
      screenHeight: 800,
      safeAreaBottom: 34,
    }),
    76,
  );
});

// iOS without position data: the full keyboard height.
test('resolveKeyboardDockOffset falls back to full keyboard height on iOS without frame geometry', () => {
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'ios',
      keyboardHeight: 312,
      keyboardScreenY: null,
      containerBottom: null,
      screenHeight: 800,
      safeAreaBottom: 34,
    }),
    312,
  );
});

// Android after the window was resized: the view already ends at the keyboard top, so nothing is
// covered.
test('resolveKeyboardDockOffset returns zero when the resized Android container already ends at the keyboard top', () => {
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'android',
      keyboardHeight: 312,
      keyboardScreenY: 544,
      containerBottom: 544,
      screenHeight: 800,
      safeAreaBottom: 24,
    }),
    0,
  );
});

// An old view bottom (800) from before the resize is limited to the new window height (544), so
// the result is zero, not a wrong large lift.
test('resolveKeyboardDockOffset clamps stale Android container geometry to the current resized window height', () => {
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'android',
      keyboardHeight: 312,
      keyboardScreenY: 544,
      containerBottom: 800,
      screenHeight: 544,
      safeAreaBottom: 24,
    }),
    0,
  );
});

// Android "adjust resize" mode makes the app window smaller when the keyboard opens. A big shrink
// of the chart host (620 to 430) means the window was resized.
test('resolveKeyboardResizesHost detects Android adjustResize from the measured chart host shrink', () => {
  assert.equal(
    resolveKeyboardResizesHost({
      platform: 'android',
      footerLotEditorFocused: true,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardFreeHostHeight: 620,
      currentHostHeight: 430,
    }),
    true,
  );
});

// A small change (620 to 590) is not taken as a resize.
test('resolveKeyboardResizesHost ignores small layout changes while the Android keyboard is open', () => {
  assert.equal(
    resolveKeyboardResizesHost({
      platform: 'android',
      footerLotEditorFocused: true,
      showChartTradeSheet: false,
      keyboardVisibleHeight: 312,
      keyboardFreeHostHeight: 620,
      currentHostHeight: 590,
    }),
    false,
  );
});

// The sheet header shows when folded and hides when fully open.
test('chart trade sheet header hides only in expanded mode', () => {
  assert.equal(shouldShowChartTradeSheetHeader({ chartTradeSheetMode: 'collapsed' }), true);
  assert.equal(shouldShowChartTradeSheetHeader({ chartTradeSheetMode: 'expanded' }), false);
});

// The grab handle (the small bar used to drag the sheet) shows when folded or open, not hidden.
test('chart trade sheet grab handle stays visible while the sheet is open', () => {
  assert.equal(shouldShowChartTradeSheetHandle({ chartTradeSheetMode: 'collapsed' }), true);
  assert.equal(shouldShowChartTradeSheetHandle({ chartTradeSheetMode: 'expanded' }), true);
  assert.equal(shouldShowChartTradeSheetHandle({ chartTradeSheetMode: 'hidden' }), false);
});

// The sheet's full body is drawn only when fully open, which keeps the folded sheet light.
test('chart trade sheet body renders only after expanding from compact SL/TP mode', () => {
  assert.equal(shouldRenderChartTradeSheetBody({ chartTradeSheetMode: 'collapsed' }), false);
  assert.equal(shouldRenderChartTradeSheetBody({ chartTradeSheetMode: 'expanded' }), true);
  assert.equal(shouldRenderChartTradeSheetBody({ chartTradeSheetMode: 'hidden' }), false);
});

// For Market Execution, the sheet hides its own Buy/Sell buttons while the footer (which already
// has them) stays visible. Without the footer, or for a pending order type, they are shown.
test('chart trade sheet hides duplicated market execution buttons when the compact footer stays mounted', () => {
  assert.equal(
    shouldShowChartTradeSheetMarketExecutionButtons({
      chartTradeOrderType: 'Market Execution',
      showInlineFooterWhileSheetOpen: true,
    }),
    false,
  );

  // Footer not visible: the sheet shows its own buttons.
  assert.equal(
    shouldShowChartTradeSheetMarketExecutionButtons({
      chartTradeOrderType: 'Market Execution',
      showInlineFooterWhileSheetOpen: false,
    }),
    true,
  );

  // A pending order type (Buy Limit) always shows the sheet's buttons.
  assert.equal(
    shouldShowChartTradeSheetMarketExecutionButtons({
      chartTradeOrderType: 'Buy Limit',
      showInlineFooterWhileSheetOpen: true,
    }),
    true,
  );
});

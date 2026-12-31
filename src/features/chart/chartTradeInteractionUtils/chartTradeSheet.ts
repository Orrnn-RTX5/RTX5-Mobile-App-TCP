// =============================================================================
// FILE: chartTradeSheet.ts
//
// Small rule functions for the trade controls at the bottom of the chart screen. The chart has a
// Sell / Lot / Buy row under the chart ("footer trade row"). The lot field in that row can be
// edited with the keyboard ("footer lot editor"). The chart also has a trade sheet that slides up
// from the bottom (with SL/TP = stop loss / take profit and other order settings). The sheet has
// three modes: hidden, collapsed (a compact strip) and expanded (tall). These functions decide,
// from plain numbers and flags:
// - where the Sell/Lot/Buy row sits when the keyboard is open (it differs on Android and iPhone);
// - whether the bottom tab bar, the SL/TP preview lines, the sheet's header, handle, body and
//   market buy/sell buttons are shown;
// - what the SL/TP toolbar button does, and when a tap on the chart must not open the chart menu;
// - how tall the sheet may be in each mode, and how far below the top it must stop.
// Many values are measured on the screen and can be 0, negative or not a number for one frame, so
// almost every function first turns bad numbers into 0. No React and no styles here: the chart
// screen and the chart trade components call these functions, and unit tests check them with
// sample numbers.
// =============================================================================

/**
 * Pure resolvers for the chart trade sheet's visibility, height, and tap-menu
 * suppression rules. All input/output is plain data — no React, no styles.
 */

// Inputs for placing the Sell/Lot/Buy row: the platform, whether the lot field has focus or is
// opening, whether the trade sheet is open, the keyboard height, how much the keyboard covers the
// row ("dock offset"), and whether the keyboard shrinks the whole screen (Android "resize" mode).
type FooterTradeRowStateInput = {
  platform: string;
  footerLotEditorFocused: boolean;
  footerLotEditorOpening: boolean;
  showChartTradeSheet: boolean;
  keyboardVisibleHeight: number;
  keyboardDockOffset: number;
  keyboardResizesHost?: boolean;
};

// Inputs for the row's distance from the bottom while the lot field is edited, plus optional gaps
// per platform (normally the defaults below).
type FooterTradeDockBottomInput = {
  platform: string;
  footerLotEditorFocused: boolean;
  showFloatingFooterTradeRow: boolean;
  showInlineFooterDock: boolean;
  footerTradeRowKeyboardOffset: number;
  keyboardVisibleHeight?: number;
  keyboardResizesHost?: boolean;
  footerKeyboardAvoidanceOffset?: number;
  androidFocusedLotEditorBottomGap?: number;
  androidKeyboardOverlayDockGap?: number;
  iosFocusedLotEditorEditGap?: number;
};

// Inputs for hiding the bottom tab bar while the trade comment field is typed in.
type ChartTradeInlineInputVisibilityInput = {
  showChartTradeSheet: boolean;
  chartTradeCommentFocused: boolean;
};

// Inputs for showing the planned trade's SL/TP lines on the chart.
type ChartTradePreviewVisibilityInput = {
  showChartTradeSheet: boolean;
  chartTradeSheetMode: 'hidden' | 'collapsed' | 'expanded';
  directProtectionActive?: boolean;
};

// The sheet's mode: hidden, collapsed or expanded. Used by the header, handle and body rules.
type ChartTradeSheetHeaderVisibilityInput = {
  chartTradeSheetMode: 'hidden' | 'collapsed' | 'expanded';
};

type ChartTradeSheetHandleVisibilityInput = {
  chartTradeSheetMode: 'hidden' | 'collapsed' | 'expanded';
};

type ChartTradeSheetBodyVisibilityInput = {
  chartTradeSheetMode: 'hidden' | 'collapsed' | 'expanded';
};

// Inputs for showing the sheet's own Sell/Buy buttons.
type ChartTradeSheetMarketExecutionButtonsVisibilityInput = {
  chartTradeOrderType: string;
  showInlineFooterWhileSheetOpen: boolean;
};

// Inputs for blocking the chart's tap menu: the active drawing tool, optional drawing input
// activity state, lot field and lot picker state, symbol picker state, and an optional "block until" time.
type ChartTapMenuSuppressionInput = {
  activeTool: string;
  drawingInputActive?: boolean;
  footerLotEditorFocused: boolean;
  footerLotEditorOpening: boolean;
  footerLotPickerOpen: boolean;
  symbolPickerOpen?: boolean;
  suppressUntil?: number | null;
  now?: number;
};

// Geometry describing the chart's overlaid symbol header box (ticker, subtitle, OHLC row)
// in chart-viewport coordinates so single/double taps inside the symbol area never open the
// chart radial menu.
export type ChartSymbolHeaderTapExclusionInput = {
  x: number;
  y: number;
  baseLeft: number;
  baseTop: number;
  offsetX?: number;
  offsetY?: number;
  width: number;
  height: number;
  padding?: number;
};

// Sizes used to work out the tallest the sheet may be.
type ChartTradeSheetMaxHeightInput = {
  collapsedHeight: number;
  hostHeight: number;
  topInset: number;
  headerLift: number;
  bottomInset: number;
};

// Sizes used when the sheet is drawn in a layer above the app's bottom tab bar (the "portal").
type ChartTradeSheetPortalHostHeightInput = {
  hostHeight: number;
  bottomTabBarHeight: number;
  safeAreaBottom: number;
  portalEnabled: boolean;
  platform?: string;
};

// Sizes used to work out the compact sheet height.
type ChartTradeSheetCollapsedHeightInput = {
  bottomTabBarHeight: number;
  safeAreaBottom: number;
  portalEnabled: boolean;
  nonPortalHeight: number;
  platform?: string;
};

// Sizes for an old "header lift" setting (now always 0, see below).
type ChartTradeSheetHeaderLiftInput = {
  topInset: number;
  compactHeaderHeight: number;
  isFullscreen: boolean;
};

// Sizes used to work out how far below the top the tall sheet must stop.
type ChartTradeSheetTopInsetInput = {
  isFullscreen: boolean;
  toolbarBottomInset: number;
  topGap: number;
  compactHeaderHeight: number;
  hostTopOffset: number;
};

// The last measured and the newly measured height of the area that holds the sheet, and whether
// the height must stay fixed for now.
type ChartTradeSheetHostHeightInput = {
  currentHostHeight: number;
  nextHostHeight: number;
  freezeHostHeight: boolean;
};

// The sheet's mode and its compact and tallest heights.
type ChartTradeSheetFrameHeightInput = {
  chartTradeSheetMode: 'hidden' | 'collapsed' | 'expanded';
  collapsedHeight: number;
  maxHeight: number;
};

/**
 * Default gaps in screen points: on Android the row sits 12 above the bottom while the lot field
 * is edited; no extra gap above an Android keyboard; an iPhone edit gap that is kept but no longer
 * used.
 */
export const ANDROID_FOCUSED_LOT_EDITOR_BOTTOM_GAP = 12;
export const ANDROID_KEYBOARD_OVERLAY_DOCK_GAP = 0;
export const IOS_FOCUSED_LOT_EDITOR_EDIT_GAP = 45;

/**
 * Decides how the Sell/Lot/Buy row behaves while the lot field is edited. Returns: whether to
 * mount a separate floating row, whether it is visible now, and how many points to lift it so the
 * keyboard does not cover it.
 */
export function resolveFooterTradeRowState({
  platform,
  footerLotEditorFocused,
  footerLotEditorOpening,
  showChartTradeSheet,
  keyboardVisibleHeight,
  keyboardDockOffset,
  keyboardResizesHost = false,
}: FooterTradeRowStateInput) {
  // On Android the normal row stays in place and moves with the keyboard itself, so no floating
  // copy.
  const shouldUseInlineFooterForAndroidLotEditor = platform === 'android';

  // A floating row is used only while the lot field has focus, the trade sheet is closed, and the
  // phone is not Android.
  const shouldMountFloatingFooterTradeRow =
    footerLotEditorFocused &&
    !showChartTradeSheet &&
    !shouldUseInlineFooterForAndroidLotEditor;

  // Clean the measured numbers: anything not positive counts as 0.
  const resolvedKeyboardDockOffset =
    keyboardDockOffset > 0 ? Math.max(0, keyboardDockOffset) : 0;
  const resolvedKeyboardVisibleHeight =
    Number.isFinite(keyboardVisibleHeight) && keyboardVisibleHeight > 0
      ? keyboardVisibleHeight
      : 0;

  // The floating row shows at once on iPhone; on Android it would wait until the keyboard is
  // measured.
  const isFloatingFooterTradeRowVisible =
    shouldMountFloatingFooterTradeRow &&
    (
      platform !== 'android' ||
      resolvedKeyboardDockOffset > 0 ||
      resolvedKeyboardVisibleHeight > 0
    );

  // How far up to move the row: the measured overlap, or on iPhone the keyboard height if the
  // overlap is not measured yet.
  // iOS often reports keyboard height a frame before dock-anchor geometry.
  // Prefer measured dock overlap; fall back to keyboard height so Sell/Lot/Buy
  // still lifts instead of sitting under the keyboard at bottom: 0.
  const measuredKeyboardLift =
    resolvedKeyboardDockOffset > 0
      ? resolvedKeyboardDockOffset
      : (platform === 'ios' ? resolvedKeyboardVisibleHeight : 0);

  // Lift only a visible floating row, and not on Android when the keyboard already shrinks the
  // screen.
  const footerTradeRowKeyboardOffset =
    isFloatingFooterTradeRowVisible &&
    measuredKeyboardLift > 0 &&
    !(platform === 'android' && keyboardResizesHost)
      ? measuredKeyboardLift
      : 0;

  // Reference unused inputs for parameter destructuring without lint warnings.
  void footerLotEditorOpening;
  void keyboardResizesHost;

  // The three results for the chart screen.
  return {
    shouldMountFloatingFooterTradeRow,
    isFloatingFooterTradeRowVisible,
    footerTradeRowKeyboardOffset,
  };
}

/**
 * How many points above the bottom the floating Sell/Lot/Buy row should sit.
 */
export function resolveFooterTradeDockBottom({
  platform,
  footerLotEditorFocused,
  showFloatingFooterTradeRow,
  showInlineFooterDock,
  footerTradeRowKeyboardOffset,
  keyboardVisibleHeight = 0,
  keyboardResizesHost = false,
  footerKeyboardAvoidanceOffset = 0,
  androidFocusedLotEditorBottomGap = ANDROID_FOCUSED_LOT_EDITOR_BOTTOM_GAP,
  androidKeyboardOverlayDockGap = ANDROID_KEYBOARD_OVERLAY_DOCK_GAP,
  iosFocusedLotEditorEditGap = IOS_FOCUSED_LOT_EDITOR_EDIT_GAP,
}: FooterTradeDockBottomInput) {
  // No floating row, or the row is part of the normal layout: no offset needed.
  if (!showFloatingFooterTradeRow || showInlineFooterDock) {
    return 0;
  }

  // Clean the measured numbers: anything not positive counts as 0.
  const normalizedKeyboardOffset =
    Number.isFinite(footerTradeRowKeyboardOffset) && footerTradeRowKeyboardOffset > 0
      ? footerTradeRowKeyboardOffset
      : 0;

  const normalizedKeyboardHeight =
    Number.isFinite(keyboardVisibleHeight) && keyboardVisibleHeight > 0
      ? keyboardVisibleHeight
      : 0;

  const normalizedFooterKeyboardAvoidanceOffset =
    Number.isFinite(footerKeyboardAvoidanceOffset) && footerKeyboardAvoidanceOffset > 0
      ? footerKeyboardAvoidanceOffset
      : 0;

  // Android while the lot field is edited.
  if (platform === 'android' && footerLotEditorFocused) {
    // The keyboard floats over the screen (it does not shrink it): lift the row by the largest
    // known keyboard measure, minus the optional gap.
    if (!keyboardResizesHost) {
      const overlayKeyboardLift = Math.max(
        normalizedKeyboardOffset,
        normalizedKeyboardHeight,
        normalizedFooterKeyboardAvoidanceOffset,
      );

      if (overlayKeyboardLift > 0) {
        return Math.max(0, overlayKeyboardLift - Math.max(0, androidKeyboardOverlayDockGap));
      }
    }

    // Otherwise (the screen already shrinks, or nothing is measured yet) keep a small fixed gap.
    return Math.max(0, androidFocusedLotEditorBottomGap);
  }

  // iPhone: lift by the measured overlap, or by the keyboard height while the overlap is still
  // unknown.
  if (platform === 'ios') {
    void iosFocusedLotEditorEditGap;

    // Prefer measured dock offset; fall back to keyboard height so the trade
    // row is never stranded under the keyboard while anchors are still measuring.
    const iosLift = normalizedKeyboardOffset > 0
      ? normalizedKeyboardOffset
      : Math.max(normalizedKeyboardHeight, normalizedFooterKeyboardAvoidanceOffset);

    return Math.max(0, iosLift);
  }

  // Other platforms: lift by the measured overlap.
  return normalizedKeyboardOffset;
}

/**
 * Hide the bottom tab bar while the trade sheet is open and the user types in its comment field,
 * so the keyboard has room.
 */
export function shouldHideChartTabBarForTradeInput({
  showChartTradeSheet,
  chartTradeCommentFocused,
}: ChartTradeInlineInputVisibilityInput) {
  return showChartTradeSheet && chartTradeCommentFocused;
}

/**
 * Show the planned trade's SL/TP lines on the chart when SL/TP editing on the chart is active, or
 * when the trade sheet is open in its compact mode (the chart is still visible above it).
 */
export function shouldShowChartTradePreviewOnChart({
  showChartTradeSheet,
  chartTradeSheetMode,
  directProtectionActive = false,
}: ChartTradePreviewVisibilityInput) {
  return directProtectionActive || (
    showChartTradeSheet &&
    chartTradeSheetMode === 'collapsed'
  );
}

// What the SL/TP toolbar button does: close the sheet when it is open, otherwise open it in
// compact mode.
/** The official toolbar control alternates one compact open with one close. */
export function resolveChartSltpToolbarTapMode(
  showChartTradeSheet: boolean,
): 'hidden' | 'collapsed' {
  return showChartTradeSheet ? 'hidden' : 'collapsed';
}

/**
 * True when a tap on the chart must not open the chart's tap menu.
 */
export function shouldSuppressChartTapMenu({
  activeTool,
  drawingInputActive,
  footerLotEditorFocused,
  footerLotEditorOpening,
  footerLotPickerOpen,
  symbolPickerOpen = false,
  suppressUntil,
  now,
}: ChartTapMenuSuppressionInput) {
  // Use the given time (tests pass one) or the real clock.
  const resolvedNow =
    typeof now === 'number' && Number.isFinite(now)
      ? now
      : Date.now();

  // The "block until" time; missing means no block.
  const resolvedSuppressUntil =
    typeof suppressUntil === 'number' && Number.isFinite(suppressUntil)
      ? suppressUntil
      : 0;

  // A real drawing tool is picked and still accepting drawing input: the tap is meant for drawing.
  // When `drawingInputActive` is explicitly `false` (for example after a non-sticky drawing
  // finished and returned the canvas to browse mode), allow the radial menu to open normally.
  // Defaults to `true` when omitted for backward compatibility with existing callers and tests.
  const drawingToolSelected =
    activeTool !== 'none' &&
    activeTool !== 'crosshair' &&
    drawingInputActive !== false;

  // Block the menu while drawing, while the lot field is focused or opening, while the lot picker
  // or symbol picker is open, or until the "block until" time has passed.
  return (
    drawingToolSelected ||
    footerLotEditorFocused ||
    footerLotEditorOpening ||
    footerLotPickerOpen ||
    symbolPickerOpen === true ||
    resolvedSuppressUntil > resolvedNow
  );
}

/**
 * True when a chart-viewport tap `(x, y)` falls inside the chart's symbol header area
 * (symbol dropdown row, full instrument subtitle, and OHLC readout), including its
 * small touch cushion. Taps inside this region must never trigger the radial menu.
 */
export function isPointInsideChartSymbolHeaderArea({
  x,
  y,
  baseLeft,
  baseTop,
  offsetX = 0,
  offsetY = 0,
  width,
  height,
  padding = 10,
}: ChartSymbolHeaderTapExclusionInput): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return false;
  }

  const resolvedBaseLeft = Number.isFinite(baseLeft) ? baseLeft : 0;
  const resolvedBaseTop = Number.isFinite(baseTop) ? baseTop : 0;
  const resolvedOffsetX = Number.isFinite(offsetX) ? offsetX : 0;
  const resolvedOffsetY = Number.isFinite(offsetY) ? offsetY : 0;
  const resolvedPadding = Number.isFinite(padding) && padding > 0 ? padding : 0;

  const left = Math.max(0, resolvedBaseLeft + resolvedOffsetX - resolvedPadding);
  const top = Math.max(0, resolvedBaseTop + resolvedOffsetY - resolvedPadding);
  const right = resolvedBaseLeft + resolvedOffsetX + width + resolvedPadding;
  const bottom = resolvedBaseTop + resolvedOffsetY + height + resolvedPadding;

  return x >= left && x <= right && y >= top && y <= bottom;
}

/**
 * The tallest the trade sheet may be: the space between the top limit and the bottom, but never
 * less than the compact height.
 */
export function resolveChartTradeSheetMaxHeight({
  collapsedHeight,
  hostHeight,
  topInset,
  headerLift,
  bottomInset,
}: ChartTradeSheetMaxHeightInput) {
  // Clean every size: anything not positive counts as 0.
  const normalizedCollapsedHeight =
    Number.isFinite(collapsedHeight) && collapsedHeight > 0
      ? collapsedHeight
      : 0;

  const normalizedHostHeight =
    Number.isFinite(hostHeight) && hostHeight > 0
      ? hostHeight
      : 0;

  const normalizedTopInset =
    Number.isFinite(topInset) && topInset > 0
      ? topInset
      : 0;

  const normalizedHeaderLift =
    Number.isFinite(headerLift) && headerLift > 0
      ? headerLift
      : 0;

  const normalizedBottomInset =
    Number.isFinite(bottomInset) && bottomInset > 0
      ? bottomInset
      : 0;

  // Free height plus the header lift, and at least the compact height.
  return Math.max(
    normalizedCollapsedHeight,
    normalizedHostHeight - normalizedTopInset - normalizedBottomInset + normalizedHeaderLift,
  );
}

// The height of the area the sheet may use. When the sheet is drawn in the layer above the app's
// bottom tab bar, that area also includes the tab bar (without the phone's system bar area).
/**
 * Extends a compact Chart-owned sheet through app-tab pixels only. The portal
 * itself stops at the system safe-area boundary, so expanded top geometry does
 * not move when the sheet changes render owner.
 */
export function resolveChartTradeSheetPortalHostHeight({
  hostHeight,
  bottomTabBarHeight,
  safeAreaBottom,
  portalEnabled,
  platform,
}: ChartTradeSheetPortalHostHeightInput) {
  const normalizedHostHeight = Number.isFinite(hostHeight) && hostHeight > 0
    ? hostHeight
    : 0;

  // Normal drawing (full-screen chart): just the measured area.
  if (!portalEnabled) {
    return normalizedHostHeight;
  }

  // On iOS the portaled sheet spans cleanly to bottom: 0 over the concealed
  // floating Liquid Glass menubar, so its presentation host adds the full tab
  // bar footprint beneath the chart scene. Android keeps its exact tab-minus-
  // safe-area extension.
  if (platform === 'ios') {
    const normalizedTabBarHeight = Number.isFinite(bottomTabBarHeight) && bottomTabBarHeight > 0
      ? bottomTabBarHeight
      : 0;
    return normalizedHostHeight + normalizedTabBarHeight;
  }

  // Add the tab bar part that the sheet covers.
  return normalizedHostHeight + resolveChartTradeSheetCollapsedHeight({
    bottomTabBarHeight,
    safeAreaBottom,
    portalEnabled,
    nonPortalHeight: 0,
    platform,
  });
}

// Minimum Home Indicator clearance applied inside the collapsed full-bleed iOS trade sheet.
export function resolveIosChartTradeSheetCollapsedBottomInset(safeAreaBottom: number): number {
  const normalizedSafeAreaBottom = Number.isFinite(safeAreaBottom) && safeAreaBottom > 0
    ? safeAreaBottom
    : 0;
  return normalizedSafeAreaBottom > 0 ? Math.min(normalizedSafeAreaBottom, 16) : 0;
}

// The height of the compact sheet.
/**
 * The normal compact sheet replaces only the app-owned bottom-menu pixels.
 * Its portal stops above the system navigation safe area, so using the same
 * extension for the collapsed height puts its top exactly on the divider
 * below the chart's Sell/Lot/Buy row.
 */
export function resolveChartTradeSheetCollapsedHeight({
  bottomTabBarHeight,
  safeAreaBottom,
  portalEnabled,
  nonPortalHeight,
  platform,
}: ChartTradeSheetCollapsedHeightInput) {
  // Without the layer (full-screen chart), use the fixed height given by the caller.
  const normalizedNonPortalHeight = Number.isFinite(nonPortalHeight) && nonPortalHeight > 0
    ? nonPortalHeight
    : 0;

  if (!portalEnabled) {
    return normalizedNonPortalHeight;
  }

  // With the layer, the compact sheet takes exactly the place of the app's bottom tab bar, minus
  // the phone's system bar area at the very bottom.
  const normalizedTabBarHeight = Number.isFinite(bottomTabBarHeight) && bottomTabBarHeight > 0
    ? bottomTabBarHeight
    : 0;

  const normalizedSafeAreaBottom = Number.isFinite(safeAreaBottom) && safeAreaBottom > 0
    ? safeAreaBottom
    : 0;

  // On iOS, the portaled sheet sits full-bleed at bottom: 0 while the floating
  // Liquid Glass menubar is concealed. Reserve 88pt for the drag handle +
  // symbol/SL/TP/expand row + order-type tabs, plus Home Indicator clearance so
  // order-type tabs never clip or collide with the bottom gesture bar on any
  // iPhone (SE through 17 Pro Max) or iPad.
  if (platform === 'ios') {
    const iosBottomInset = resolveIosChartTradeSheetCollapsedBottomInset(normalizedSafeAreaBottom);
    return Math.max(88, normalizedTabBarHeight - normalizedSafeAreaBottom) + iosBottomInset;
  }

  return Math.max(0, normalizedTabBarHeight - normalizedSafeAreaBottom);
}

/**
 * Always 0 now. The top limit already keeps the tall sheet below the toolbar; an extra lift would
 * let it slide into the chart header.
 */
export function resolveChartTradeSheetHeaderLift(input: ChartTradeSheetHeaderLiftInput) {
  void input;

  // The expanded sheet now reserves its toolbar boundary through topInset.
  // Adding a separate header lift would let it climb into the compact header.
  return 0;
}

/**
 * How far below the top of its area the tall sheet must stop: below the full-screen toolbar, below
 * the part of the chart header that overlaps the area, plus a small gap.
 */
export function resolveChartTradeSheetTopInset({
  isFullscreen,
  toolbarBottomInset,
  topGap,
  compactHeaderHeight,
  hostTopOffset,
}: ChartTradeSheetTopInsetInput) {
  // Clean every size: anything not positive counts as 0.
  const normalizedToolbarBottomInset =
    Number.isFinite(toolbarBottomInset) && toolbarBottomInset > 0
      ? toolbarBottomInset
      : 0;

  const normalizedTopGap =
    Number.isFinite(topGap) && topGap > 0
      ? topGap
      : 0;

  const normalizedCompactHeaderHeight =
    Number.isFinite(compactHeaderHeight) && compactHeaderHeight > 0
      ? compactHeaderHeight
      : 0;

  const normalizedHostTopOffset =
    Number.isFinite(hostTopOffset) && hostTopOffset > 0
      ? hostTopOffset
      : 0;

  // In the normal (not full-screen) chart, the header may reach into the sheet's area; keep clear
  // of that part.
  const compactHostOverlapInset =
    !isFullscreen
      ? Math.max(0, normalizedCompactHeaderHeight - normalizedHostTopOffset)
      : 0;

  return normalizedToolbarBottomInset + compactHostOverlapInset + normalizedTopGap;
}

/**
 * Chooses the height to remember for the area that holds the sheet after a new measurement.
 */
export function resolveChartTradeSheetHostHeight({
  currentHostHeight,
  nextHostHeight,
  freezeHostHeight,
}: ChartTradeSheetHostHeightInput) {
  const normalizedCurrentHeight =
    Number.isFinite(currentHostHeight) && currentHostHeight > 0
      ? currentHostHeight
      : 0;

  const normalizedNextHeight =
    Number.isFinite(nextHostHeight) && nextHostHeight > 0
      ? nextHostHeight
      : 0;

  // The new measurement is not usable: keep the old height.
  if (normalizedNextHeight <= 0) {
    return normalizedCurrentHeight;
  }

  // While the user types (keyboard open), the area shrinks; keep the old height so the sheet does
  // not jump.
  if (freezeHostHeight && normalizedCurrentHeight > 0) {
    return normalizedCurrentHeight;
  }

  // Otherwise take the new height.
  return normalizedNextHeight;
}

/**
 * The height of the sheet's frame for its current mode.
 */
export function resolveChartTradeSheetFrameHeight({
  chartTradeSheetMode,
  collapsedHeight,
  maxHeight,
}: ChartTradeSheetFrameHeightInput) {
  // Clean both sizes: anything not positive counts as 0.
  const normalizedCollapsedHeight =
    Number.isFinite(collapsedHeight) && collapsedHeight > 0
      ? collapsedHeight
      : 0;

  const normalizedMaxHeight =
    Number.isFinite(maxHeight) && maxHeight > 0
      ? maxHeight
      : 0;

  // Compact mode: the compact height, but never taller than the tallest allowed.
  if (chartTradeSheetMode === 'collapsed') {
    return normalizedMaxHeight > 0
      ? Math.min(normalizedMaxHeight, normalizedCollapsedHeight)
      : normalizedCollapsedHeight;
  }

  // Expanded (and hidden) mode: the tallest allowed, at least the compact height.
  return Math.max(normalizedCollapsedHeight, normalizedMaxHeight);
}

/**
 * The small header is shown in hidden and compact mode, not in expanded mode.
 */
export function shouldShowChartTradeSheetHeader({
  chartTradeSheetMode,
}: ChartTradeSheetHeaderVisibilityInput) {
  return chartTradeSheetMode !== 'expanded';
}

/**
 * The drag handle is shown whenever the sheet is open (compact or expanded).
 */
export function shouldShowChartTradeSheetHandle({
  chartTradeSheetMode,
}: ChartTradeSheetHandleVisibilityInput) {
  return chartTradeSheetMode !== 'hidden';
}

/**
 * The full order form is built only in expanded mode.
 */
export function shouldRenderChartTradeSheetBody({
  chartTradeSheetMode,
}: ChartTradeSheetBodyVisibilityInput) {
  return chartTradeSheetMode === 'expanded';
}

/**
 * Show the sheet's own Sell/Buy buttons unless the order is a market order and the normal
 * Sell/Lot/Buy row is already shown next to the open sheet (no need for two sets of buttons).
 */
export function shouldShowChartTradeSheetMarketExecutionButtons({
  chartTradeOrderType,
  showInlineFooterWhileSheetOpen,
}: ChartTradeSheetMarketExecutionButtonsVisibilityInput) {
  return chartTradeOrderType !== 'Market Execution' || !showInlineFooterWhileSheetOpen;
}

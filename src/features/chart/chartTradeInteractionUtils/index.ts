// =============================================================================
// FILE: index.ts
//
// Entry point of the chart trade interaction helpers. Other code imports from here. The helpers
// are small rule functions (no React) for the trade controls at the bottom of the chart screen:
// the Sell / Lot / Buy row, the lot picker, the trade sheet, and keyboard placement. They live in
// three files:
// - footerLotPicker: lot picker buttons and values, lot arrows, which typed lot to save;
// - chartTradeSheet: trade sheet sizes and what is shown, Sell/Lot/Buy row placement, chart tap
//   menu blocking;
// - keyboardLayout: how much the keyboard covers, and whether Android shrank the screen for it.
// Used by the chart screen and several chart trade components.
// =============================================================================

// Lot picker and lot arrow helpers.
/**
 * Public entry for chart trade interaction utilities. Split for the 500-line
 * ceiling into:
 *   - `footerLotPicker.ts`  — lot picker quick-adjustments and grid values
 *   - `chartTradeSheet.ts`  — trade sheet visibility/height resolvers
 *   - `keyboardLayout.ts`   — keyboard offset / Android host-resize helpers
 */
export {
  resolveFooterLotCommitDraft,
  resolveFooterLotChevronState,
  resolveFooterLotChevronPressBehavior,
  buildFooterLotPickerQuickAdjustments,
  buildFooterLotPickerValues,
  type FooterLotPickerMode,
  type FooterLotPickerQuickAdjustment,
  type FooterLotPickerValueOption,
} from './footerLotPicker';

// Trade sheet and Sell/Lot/Buy row helpers.
export {
  resolveFooterTradeRowState,
  resolveFooterTradeDockBottom,
  ANDROID_FOCUSED_LOT_EDITOR_BOTTOM_GAP,
  ANDROID_KEYBOARD_OVERLAY_DOCK_GAP,
  IOS_FOCUSED_LOT_EDITOR_EDIT_GAP,
  resolveChartSltpToolbarTapMode,
  resolveChartTradeSheetCollapsedHeight,
  resolveChartTradeSheetPortalHostHeight,
  resolveIosChartTradeSheetCollapsedBottomInset,
  shouldHideChartTabBarForTradeInput,
  shouldShowChartTradePreviewOnChart,
  shouldSuppressChartTapMenu,
  isPointInsideChartSymbolHeaderArea,
  type ChartSymbolHeaderTapExclusionInput,
  resolveChartTradeSheetMaxHeight,
  resolveChartTradeSheetHeaderLift,
  resolveChartTradeSheetTopInset,
  resolveChartTradeSheetHostHeight,
  resolveChartTradeSheetFrameHeight,
  shouldShowChartTradeSheetHeader,
  shouldShowChartTradeSheetHandle,
  shouldRenderChartTradeSheetBody,
  shouldShowChartTradeSheetMarketExecutionButtons,
} from './chartTradeSheet';

// Keyboard helpers.
export {
  resolveKeyboardDockOffset,
  resolveKeyboardResizesHost,
} from './keyboardLayout';

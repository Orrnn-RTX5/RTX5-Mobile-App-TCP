// =============================================================================
// FILE: index.ts
//
// What this file does:
// The front door of the chart overlays folder. Other parts of the app import from here instead of
// from the single files. It only passes on (re-exports) names from the files next to it.
//
// What you can get from here:
// - Shared types and the line style codes (types).
// - The symbol name cleaner, for example "EURUSDm" becomes "EURUSD" (symbolUtils).
// - Colours for live profit/loss text (livePnlColors).
// - SL/TP (stop loss / take profit) label text and target profit maths (orderHelpers).
// - The main builder that makes all lines and markers for the chart (buildPayload).
// - Keys that tell which SL/TP line the user is dragging (positionStopDragKeys).
// - Entry/exit arrows and joining lines for finished trades (tradeHistory).
// =============================================================================

// Shared types and constants.
/**
 * Public entry for chart overlay payload assembly. Split for the 500-line
 * ceiling into:
 *   - `types.ts`              — shared types & constants
 *   - `symbolUtils.ts`        — broker-symbol normalization + precision helpers
 *   - `orderHelpers.ts`       — order/status normalize + label formatters
 *   - `markerCollections.ts`  — pattern / signal / HMR / closed-position markers
 *   - `tradeHistory.ts`       — exact entry/exit arrows + connecting segments
 *   - `lineBuilders.ts`       — pending-order / alert / stop-out lines
 *   - `buildPayload.ts`       — top-level `buildChartOverlayPayload`
 */
export {
  CHART_LINE_STYLE,
  type ChartOverlayPriceLine,
  type ChartOverlayMarkerPosition,
  type ChartOverlayMarkerShape,
  type ChartOverlayMarker,
  type ChartOverlayTradeHistorySegment,
  type ChartOverlayPayload,
  type ChartOverlayCandle,
  EMPTY_OVERLAY_TRADE_HISTORY_SEGMENTS,
} from './types';

// Symbol cleaner and live profit/loss colours.
export { normalizeChartOverlaySymbol } from './symbolUtils';
export { LIVE_CHART_PNL_COLORS, resolveLiveChartPnlColor } from './livePnlColors';

// SL/TP label helpers.
export {
  calculatePositionTargetPnl,
  calculatePositionTargetPnlDetails,
  formatTpSlOverlayLabel,
  formatTpSlOverlayValueLabel,
  type PositionTargetPnlResult,
  type TpSlProjectionOptions,
} from './orderHelpers';

// The main payload builder and the quick label updates for open trades.
export {
  applyChartOpenPositionLabelPatches,
  buildChartOpenPositionLabelPatches,
  buildChartOverlayMarkers,
  buildChartOverlayPayload,
  type ChartOpenPositionLabelPatch,
} from './buildPayload';

// Drag keys for SL/TP lines of open trades.
export {
  buildChartPositionStopDragKey,
  parseChartPositionStopDragKey,
  type ChartPositionStopDragTarget,
  type ChartPositionStopKind,
} from './positionStopDragKeys';

// Trade history arrows and lines.
export {
  buildChartTradeHistoryOverlay,
  type BuildChartTradeHistoryOverlayInput,
  type ChartTradeHistoryOpenPosition,
  type ChartTradeHistoryOverlay,
} from './tradeHistory';

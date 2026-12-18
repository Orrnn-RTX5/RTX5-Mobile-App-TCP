// =============================================================================
// FILE: types.ts
//
// What this file does:
// Shared types and constants for "chart overlays". An overlay is anything the app draws on top of
// the candles: horizontal price lines (open trades, pending orders, SL/TP, alerts, stop-out
// level), small markers on candles (arrows, circles) and slanted lines that join the entry and
// exit of a finished trade.
//
// The chart itself runs inside a WebView (a small built-in browser) with the Lightweight Charts
// library. The app builds one "payload" object with all lines, markers and segments and sends it
// to the WebView, which draws them. The types below describe that payload.
//
// Main pieces, in order:
// 1. Line style numbers and a few limits used by the builders.
// 2. ChartOverlayPriceLine: one horizontal line with its label.
// 3. Marker types: where a marker sits and what shape it has.
// 4. ChartOverlayTradeHistorySegment: the line from a trade's entry to its exit.
// 5. ChartOverlayPayload: everything sent to the chart in one object.
// 6. Candle and live account types the builders read.
// 7. Shared empty lists, so "nothing to draw" is always the same object.
//
// Used by every other file in this folder and by the chart screen.
// =============================================================================

// Line style codes understood by the chart library (solid, dotted, dashed...).
export const CHART_LINE_STYLE = {
  Solid: 0,
  Dotted: 1,
  Dashed: 2,
  LargeDashed: 3,
  SparseDotted: 4,
} as const;

// Stop-out happens when equity falls to half of the used margin (margin level 50%). The stop-out
// line on the chart is placed at that price.
export const STOP_OUT_MARGIN_LEVEL_FRACTION = 0.5;

// At most this many markers for closed trades, so the chart does not get crowded.
export const MAX_CLOSED_POSITION_MARKERS = 8;

// At most this many "HMR" markers are shown (they flag candles with an unusually big high-to-low
// range).
export const MAX_HMR_MARKERS = 3;

// Order states that mean the order is finished (filled, cancelled, rejected...). Orders in these
// states are not drawn as pending lines any more.
export const TERMINAL_ORDER_STATUSES = new Set([
  'FILLED',
  'CLOSED',
  'CANCELED',
  'CANCELLED',
  'REJECTED',
  'EXPIRED',
  'DONE',
]);

/**
 * One horizontal line across the chart at a price, for example the open price of a trade, a
 * pending order, SL/TP (stop loss / take profit) or a price alert.
 *
 * The label can be split in two coloured parts: a "side" part (for example "BUY 0.10") and a
 * "value" part (for example the live profit/loss). labelPlacement "line" means the chart draws its
 * own line with the label sitting on it; "floating" uses the normal library line with a separate
 * label. labelMinTop keeps the label below the chart header (in pixels from the top). dragKey is
 * set when the user can drag the line to change a price. positionControl and pendingOrderControl
 * carry what the chart needs to show close/cancel buttons for an open trade or a pending order.
 */
export type ChartOverlayPriceLine = {
  id: string;
  price: number;
  color: string;
  lineWidth: number;
  lineStyle: number;
  axisLabelVisible: boolean;
  title: string;

  // Optional two-part label: text and colour of the side part and of the value part.
  labelSideText?: string;
  labelValueText?: string;
  labelSideColor?: string;
  labelValueColor?: string;
  labelPlacement?: 'floating' | 'line';
  labelMinTop?: number;

  // Optional structured open-position metadata so clustered labels, live
  // profit/loss coloring (blue profit / red loss), and press-and-hold SL/TP
  // dragging always know the exact side, lot size, colors, and capability.
  positionSide?: 'buy' | 'sell';
  positionVolume?: number;
  positionProfitColor?: string;
  positionLossColor?: string;
  positionTpColor?: string;
  positionSlColor?: string;
  positionLiveBid?: number;
  positionLiveAsk?: number;
  allowHoldStopDrag?: boolean;

  // Optional 60/120fps WebView drag-projection metadata so SL/TP line labels
  // and the floating drag price pill update instantaneously in converted
  // account currency before the React Native bridge round-trip arrives.
  dragPnlFactor?: number;
  dragEntryPrice?: number;
  dragPositionSide?: 'buy' | 'sell';
  dragPointSize?: number;
  dragCurrency?: string;
  dragReferencePrice?: number;
  dragSelfConverted?: boolean;

  // Only on lines the user may drag or act on (see the type comment above).
  dragKey?: string;
  positionControl?: import('../chartPositionControls').ChartPositionControl;
  pendingOrderControl?: { ticket: number; sessionScope: string; dataContextSig: string; chartGeneration: number; symbol: string };
};

/**
 * Where a marker sits: above or below the candle, or at an exact price (top, bottom or middle of
 * the marker on that price).
 */
export type ChartOverlayMarkerPosition =
  | 'aboveBar'
  | 'belowBar'
  | 'atPriceTop'
  | 'atPriceBottom'
  | 'atPriceMiddle';

/**
 * The shape drawn for a marker.
 */
export type ChartOverlayMarkerShape = 'arrowUp' | 'arrowDown' | 'circle' | 'square';

/**
 * One small mark on a candle: time of the candle (Unix seconds), where it sits, colour, shape,
 * optional text and size, and an optional exact price.
 */
export type ChartOverlayMarker = {
  id: string;
  time: number;
  position: ChartOverlayMarkerPosition;
  color: string;
  shape: ChartOverlayMarkerShape;
  text?: string;
  size?: number;
  price?: number;
};

// Start point, end point, colour and width of the joining line.
/**
 * A completed trade's entry-to-exit path. Times are candle-open Unix seconds,
 * while prices remain the exact execution prices returned by trade history.
 */
export type ChartOverlayTradeHistorySegment = {
  id: string;
  fromTime: number;
  fromPrice: number;
  toTime: number;
  toPrice: number;
  color: string;
  lineWidth: number;
};

/**
 * Everything the chart draws on top of the candles, sent to the WebView in one object.
 */
export type ChartOverlayPayload = {
  priceLines: ChartOverlayPriceLine[];
  markers: ChartOverlayMarker[];
  tradeHistorySegments: ChartOverlayTradeHistorySegment[];
};

/**
 * One candle: open time (Unix seconds) and its open, high, low and close prices.
 */
export type ChartOverlayCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
};

/**
 * Live account numbers used for the stop-out line. Equity is balance plus open profit/loss; margin
 * is the money locked by open trades.
 */
export type ChartOverlayLiveAccount = {
  equity: number;
  margin: number;
  marginLevel?: number;
};

// Shared empty lists. Using the same empty object every time lets the screen see "nothing changed"
// and skip sending the same empty data to the chart again.
export const EMPTY_OVERLAY_PRICE_LINES: ChartOverlayPriceLine[] = [];
export const EMPTY_OVERLAY_MARKERS: ChartOverlayMarker[] = [];
export const EMPTY_OVERLAY_TRADE_HISTORY_SEGMENTS: ChartOverlayTradeHistorySegment[] = [];
export const EMPTY_OVERLAY_CANDLES: ChartOverlayCandle[] = [];

export const EMPTY_CHART_OVERLAY_PAYLOAD: ChartOverlayPayload = {
  priceLines: EMPTY_OVERLAY_PRICE_LINES,
  markers: EMPTY_OVERLAY_MARKERS,
  tradeHistorySegments: EMPTY_OVERLAY_TRADE_HISTORY_SEGMENTS,
};

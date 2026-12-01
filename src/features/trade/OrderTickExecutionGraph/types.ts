// =============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/types.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines the TypeScript data shapes (props and data points) and default pixel
// layout constants for the Order Tick Execution Graph — the live mini line chart
// that plots real-time Bid and Ask price movements on order/position screens.
//
// WORDS USED:
// - Tick: A single price update received from the broker at a moment in time.
// - Bid: The current market price at which a trader can SELL an instrument.
// - Ask: The current market price at which a trader can BUY an instrument.
// - Price decimals: How many digits after the decimal point a symbol uses
//   (for example, 5 digits for EURUSD like 1.08452, or 2 digits for XAUUSD).
// =============================================================================

// One observed price update from the broker at a given timestamp.
export type TickPoint = {
  time: number;
  bid: number;
  ask: number;
};

// Props for the pure SVG presentation graph component.
export type OrderTickExecutionGraphProps = {
  ticks: TickPoint[];
  height?: number;
  bidColor?: string;
  askColor?: string;
  priceDecimals?: number;
  isDark?: boolean;
  backgroundColor?: string;
  borderRadius?: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  entryPrice?: number | null;
};

// Props for the live wrapper that feeds real-time Bid/Ask quotes into the tick history hook.
export type LiveOrderTickExecutionGraphProps = {
  symbol: string;
  bid?: number | null;
  ask?: number | null;
  timestamp?: number | null;
  enabled?: boolean;
  height?: number;
  bidColor?: string;
  askColor?: string;
  maxTicks?: number;
  priceDecimals?: number;
  isDark?: boolean;
  backgroundColor?: string;
  borderRadius?: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  entryPrice?: number | null;
};

// Default dimensions, padding, right-axis badge geometry, and stroke weights for the SVG graph.
// The price scale on the right is one column: the scale labels and the live Ask/Bid badges
// share the same right text edge, so their digits line up under each other.
export const DEFAULT_GRAPH_HEIGHT = 296;
export const DEFAULT_MAX_TICKS = 100;
export const GRAPH_LEFT_PADDING = 10;
export const GRAPH_TOP_PADDING = 14;
export const GRAPH_BOTTOM_PADDING = 24;
export const GRAPH_LABEL_COUNT = 7;
export const GRAPH_AXIS_LABEL_RIGHT_PADDING = 6;
export const GRAPH_BADGE_WIDTH = 54;
export const GRAPH_BADGE_HEIGHT = 17;
export const GRAPH_BADGE_GAP = 1;
export const GRAPH_RIGHT_AXIS_WIDTH = GRAPH_BADGE_WIDTH + GRAPH_BADGE_GAP;
export const GRAPH_AXIS_LABEL_OFFSET = 48;
export const GRAPH_MIN_LINE_GAP = GRAPH_BADGE_HEIGHT + 2;
export const GRAPH_TRACE_SOFT_STROKE_WIDTH = 2.2;
export const GRAPH_TRACE_MAIN_STROKE_WIDTH = 1.05;
export const GRAPH_TRACE_SOFT_OPACITY = 0.18;

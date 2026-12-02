// =============================================================================
// FILE: ChartScreen.constants.ts
//
// What this file does:
// Shared numbers, small types and helper functions for the chart screen. The chart is drawn in a
// WebView (a small built-in browser) with the Lightweight Charts library; many of these numbers
// are sent into that page.
//
// Main pieces, in order:
// 1. Sizes and limits for chart parts: the trade slider, the symbol/price header, the small trade
//    preview, how many bars are visible, bar spacing, the empty space on the right, the grid
//    lines, candle see-through levels, the tap menu, the trade panel and the lot picker.
// 2. The list of timeframes and small types used by the chart screen.
// 3. Helpers: keep a value inside limits, write a lot size, find the largest lot size the free
//    margin allows, a rough contract size per symbol, and where new SL/TP and pending order lines
//    should first appear on the chart.
//
// Trading words: lot/volume = trade size; margin = money the broker holds while a trade is open;
// free margin = money still available; SL/TP = stop loss / take profit; a pending order is an
// order that waits for a price.
// =============================================================================

// Lot size limits helper, symbol name cleaner, and the list of chart timeframes.
import { TradeVolumeBounds, resolveTradeVolumeBounds } from '../../utils/tradeVolume';
import { normalizeSymbol } from '../../domain/symbols';
import { CANDLE_HISTORY_TIMEFRAMES } from '../../domain/candles/core/timeframeUtils';

// Size of the round handle on the trade slider, in pixels.
// Basic constants
export const CHART_TRADE_SLIDER_THUMB_SIZE = 20;

// Size and position of the symbol/price header in the chart's top-left corner, used before its
// real size is measured.
export const CHART_META_FALLBACK_WIDTH = 196;
export const CHART_META_FALLBACK_HEIGHT = 34;
export const CHART_META_DEFAULT_LEFT = 12;
export const CHART_META_DEFAULT_TOP = 10;

// Sizes of the small chart preview shown inside the trade panel: price axis width, height,
// padding, and the size of the price tags on it.
export const CHART_TRADE_MINI_PREVIEW_AXIS_WIDTH = 72;
export const CHART_TRADE_MINI_PREVIEW_LEFT_PAD = 0;
export const CHART_TRADE_MINI_PREVIEW_HEIGHT = 316;
export const CHART_TRADE_MINI_PREVIEW_TOP_PAD = 14;
export const CHART_TRADE_MINI_PREVIEW_BOTTOM_PAD = 16;
export const CHART_TRADE_MINI_PREVIEW_TAG_WIDTH = 68;
export const CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT = 22;

// Smallest width of the price scale on the right side of the chart.
export const CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH = 62;

// While drawing a line, a point within 18 pixels of a candle price snaps onto it ("magnet").
export const CHART_DRAWING_MAGNET_THRESHOLD_PX = 18;

// Normal charts: show at most 88 bars, aim for 8 pixels per bar, and show at least 42 bars.
export const CHART_DEFAULT_VISIBLE_BAR_MAX = 88;
export const CHART_DEFAULT_VISIBLE_BAR_TARGET_PX = 8;
export const CHART_DEFAULT_VISIBLE_BAR_MIN = 42;

// Area chart (one filled line): many more points on screen, less than one pixel each, and a thin
// line.
// Area charts stay faithful to every candle close, but compress a bounded
// history page much more tightly than candle-based charts. Subpixel logical
// spacing is intentional: Lightweight Charts still draws the genuine ordered
// closes as one crisp line without smoothing or inventing intermediate prices.
export const CHART_AREA_VISIBLE_BAR_MAX = 500;
export const CHART_AREA_VISIBLE_BAR_TARGET_PX = 0.65;
export const CHART_AREA_VISIBLE_BAR_MIN = 120;
export const CHART_AREA_TIME_SCALE_MIN_BAR_SPACING = 0.5;
export const CHART_AREA_LINE_WIDTH = 1;

// Normal space between bars in pixels, and the limits used when the view is reset.
export const CHART_DEFAULT_TIME_SCALE_BAR_SPACING = 9;
export const CHART_DEFAULT_RESET_BAR_SPACING_MAX = 11;
export const CHART_DEFAULT_RESET_BAR_SPACING_MIN = 5;

// Number of empty bars kept on the right (reason above), and the smallest bar spacing when the
// user zooms out.
// Reserved empty bars on the right of the time-scale.
//
// Why this is non-zero: with rightOffset=0 the *last* candle in the data is
// flush against the right edge. When the next bucket starts forming, its
// candle is rendered one bar-spacing further right — i.e. *off-screen* —
// because there's no breathing room. The bid/ask price-line still paints
// over the visible area so users see prices moving but no candle. Every
// pro terminal (MT5, TradingView, cTrader) reserves a few bars of right
// padding so the live forming candle has a place to live in the visible
// range. 7 bars gives the MT5-style professional gap between the live candle
// and the right price scale without wasting too much chart width.
// Reserved empty bars on the right of the time-scale, plus MT5-matched horizontal zoom bounds.
// Measured directly on live MT5 mobile (1080x2400 @ 400dpi / DPR 2.5, 892px = 356.8dp plot):
// - Max zoom-in saturates at 70.0px = 28.0 CSS px/dp (~12.8 candles across plot).
// - Min zoom-out saturates at 2.1875px = 0.875 CSS px/dp (~408 candles across plot).
// - Exact 32x (5-octave, 2^5) MT5 pinch-zoom span from 0.875 to 28 CSS px.
export const CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET = 7;
export const CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING = 0.875;
export const CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING = 28;

// Do not lock the left edge of the time scale; the user may scroll back freely.
export const CHART_TIME_SCALE_FIX_LEFT_EDGE = false;

// Keep the right-edge clamp disabled so the user can freely pull the chart to
// the left (including past the live candle or completely off the left side of
// the screen) and leave it there without snapping back, then pull right again
// to bring candles back into view.
export const CHART_TIME_SCALE_FIX_RIGHT_EDGE = false;

// Grid lines: sparse dotted style (see the list above), the number of horizontal lines, the first
// line's offset and the spacing between lines in pixels.
// LightweightCharts v5 LineStyle enum:
//   0 = Solid     []
//   1 = Dotted    [1, 1]
//   2 = Dashed    [2, 2]
//   3 = LargeDashed [6, 6]
//   4 = SparseDotted [1, 4]
// Older docs (and v4 typings in some bundles) listed the enum in a
// different order, which is why this used to read "= 3 // Dotted". v5's
// canonical enum has Dotted = 1; see lightweight-charts.standalone.production.js.
// The custom native WebView grid matches the measured 720x1640 reference recording
// (and live 1080x2400 MT5 mobile capture): uniform crisp 32x28 CSS px cells, 4px dash / 3px gap,
// 0.85px stroke, starting right from the top of the plot and spanning full height.
export const CHART_GRID_LINE_STYLE = 4;
export const CHART_GRID_HORIZONTAL_LINE_COUNT = 32;
export const CHART_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET = 28;
export const CHART_GRID_HORIZONTAL_SPACING = 28;

// Space between vertical grid lines and the dash pattern (4px dash, 3px gap, matching MT5 mobile).
// WebView vertical guides keep this measured visual spacing while anchoring
// their phase to LightweightCharts logical coordinates, so they pan with candles.
export const CHART_GRID_VERTICAL_SPACING = 32;
export const CHART_GRID_DASH_PATTERN = '4 3';

// Grid line thickness, and the line between the chart and its axes (thickness and colour for dark
// and light mode).
export const CHART_GRID_STROKE_WIDTH = 0.85;
export const CHART_AXIS_DIVIDER_STROKE_WIDTH = 1;
export const CHART_AXIS_DIVIDER_DARK_COLOR = 'rgba(148,163,184,0.38)';
export const CHART_AXIS_DIVIDER_LIGHT_COLOR = '#CBD5E1';

// How solid the candles are drawn (1 = fully solid MT5-matched `#26A69A` / `#EF5350`).
export const CHART_CANDLE_RENDER_OPACITY = 1;
export const CHART_BEARISH_CANDLE_RENDER_OPACITY = 1;

// The menu that opens when the user taps the chart keeps 10 pixels from the edges. When the user
// touches the chart while the lot size editor is open, the tap menu stays closed for 450 ms, so
// the touch that closes the editor does not also open the menu.
export const CHART_TAP_MENU_PADDING = 10;
export const CHART_TAP_MENU_LOT_INPUT_SUPPRESSION_MS = 450;

// Height of the trade bar under the chart before it is measured.
export const CHART_TRADE_INLINE_FOOTER_FALLBACK_HEIGHT = 72;

// The compact sheet expands exactly to the divider below the chart toolbar so
// the toolbar stays fully visible without leaving an artificial chart strip.
export const CHART_TRADE_COMPACT_SHEET_TOP_GAP = 0;

// Gap above the full trade panel, and the size of one item in the lot size picker.
export const CHART_TRADE_SHEET_TOP_GAP = 10;
export const FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT = 44;
export const FOOTER_LOT_PICKER_VALUE_ITEM_WIDTH = 56;

// Safety time: if a chart touch never reports its end (common on iOS WKWebView gesture capture),
// release it promptly after 2.5 seconds so live candle painting is never starved.
export const CHART_VIEWPORT_TOUCH_FAILSAFE_MS = 2500;

// The symbol picker loads data for at most 8 symbols ahead of time, 32 ms apart.
export const CHART_SYMBOL_PICKER_PREFETCH_LIMIT = 8;
export const CHART_SYMBOL_PICKER_PREFETCH_DELAY_MS = 32;

// The timeframes the user can pick on the chart (M1, M5, M15, M30, H1, H4, D1, W1, MN).
export const timeframes = [...CANDLE_HISTORY_TIMEFRAMES];

// Position and size of the chart area, used to place the tap menu.
export type ChartTapMenuViewport = {
  x: number;
  y: number;
  width: number;
  height: number;
};

// Position of one order type tab; which line is being dragged in the trade preview (entry,
// stop-limit price, SL or TP); and the event of a text field when its value is confirmed.
export type ChartTradeTypeTabLayout = { x: number; width: number };

export type ChartTradePreviewDragKey = 'entry' | 'stopLimit' | 'sl' | 'tp';

export type TextInputCommitEvent = { nativeEvent: { text: string } };

// Keeps a value between a minimum and a maximum. The "worklet" mark lets it also run on the
// animation thread (react-native-reanimated).
// Functions
export function clampValue(value: number, min: number, max: number) {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

/**
 * Keeps a pop-up (such as the tap menu) fully inside its container, with the menu padding on each
 * side.
 */
export function clampOverlayOffset(value: number, containerSize: number, overlaySize: number) {
  'worklet';

  return clampValue(
    value,
    CHART_TAP_MENU_PADDING,
    Math.max(CHART_TAP_MENU_PADDING, containerSize - overlaySize - CHART_TAP_MENU_PADDING),
  );
}

/**
 * Writes a lot size with the symbol's decimals but without extra zeros (0.10 becomes "0.1").
 */
export const formatLooseTradeVolumeLabel = (value: number, bounds?: TradeVolumeBounds) => {
  const { decimals } = resolveTradeVolumeBounds(bounds);
  return Number(value.toFixed(decimals)).toString();
};

/**
 * The largest lot size the free margin can pay for, rounded down to a valid step. Returns 0 when
 * nothing can be opened.
 */
export function resolveMaxTradeVolumeForMargin(freeMargin: number, marginPerLot: number, bounds: TradeVolumeBounds) {
  const resolved = resolveTradeVolumeBounds(bounds);

  // No free margin, or the margin per lot is unknown: no trade is possible.
  if (!Number.isFinite(freeMargin) || freeMargin <= 0 || !Number.isFinite(marginPerLot) || marginPerLot <= 0) {
    return 0;
  }

  // How many lots the money covers, but not more than the symbol maximum.
  const rawMaxVolume = Math.min(resolved.maxVolume, freeMargin / marginPerLot);

  // Not even the smallest lot size is affordable.
  if (rawMaxVolume < resolved.minVolume) {
    return 0;
  }

  // Round down to the minimum plus a whole number of steps. The tiny extra amount protects against
  // rounding errors in decimal maths.
  const steppedMaxVolume =
    resolved.minVolume +
    Math.floor((rawMaxVolume - resolved.minVolume) / resolved.stepVolume + 1e-9) * resolved.stepVolume;

  // Keep the result between 0 and the maximum, with the symbol's decimals.
  return Math.max(
    0,
    Math.min(
      resolved.maxVolume,
      Number(steppedMaxVolume.toFixed(resolved.decimals)),
    ),
  );
}

/**
 * A rough contract size (units per lot) guessed from the symbol name: 100 for gold and silver, 1
 * for Bitcoin and Ethereum, 10 for stock indexes, and 100,000 for currency pairs.
 */
export const getChartTradeContractSize = (symbol: string) => {
  const normalized = normalizeSymbol(symbol);
  if (normalized.includes('XAU') || normalized.includes('XAG')) return 100;
  if (normalized.includes('BTC') || normalized.includes('ETH')) return 1;
  if (normalized.includes('US30') || normalized.includes('SPX') || normalized.includes('NAS') || normalized.includes('GER') || normalized.includes('UK')) return 10;

  return 100000;
};

/**
 * Where a new SL or TP line starts: the given distance from the entry price. For a buy, TP is
 * above and SL below; for a sell it is the other way round.
 */
export const resolveTradeStopPreviewPrice = (
  kind: 'sl' | 'tp',
  entryPrice: number,
  side: 'buy' | 'sell',
  offset: number,
  roundPrice: (value: number) => number,
) => {
  const direction = side === 'buy' ? 1 : -1;
  const signedOffset = kind === 'tp' ? offset * direction : -offset * direction;
  return roundPrice(entryPrice + signedOffset);
};

/**
 * The lowest and highest price currently visible on the chart.
 */
export type ChartVisiblePriceRange = Readonly<{
  from: number;
  to: number;
}>;

/**
 * Where a new pending order line starts: the middle of the visible price range, rounded to the
 * symbol's price step. Returns null when the range is not known.
 */
export const resolveVisiblePendingEntryPrice = (
  visibleRange: ChartVisiblePriceRange | null | undefined,
  roundPrice: (value: number) => number,
): number | null => {
  // No usable visible range yet.
  if (
    !visibleRange
    || !Number.isFinite(visibleRange.from)
    || !Number.isFinite(visibleRange.to)
    || visibleRange.from === visibleRange.to
  ) {
    return null;
  }

  // MT5 starts each newly selected pending type in the middle of the price
  // plot, including when a previous draft was dragged to another level.
  const midpoint = visibleRange.from / 2 + visibleRange.to / 2;

  // A middle price that is 0 or below is not a real price.
  if (!(midpoint > 0)) return null;
  const price = roundPrice(midpoint);

  return Number.isFinite(price) && price > 0 ? price : null;
};

/**
 * Like the normal SL/TP start price, but makes sure the new line is visible on screen and not
 * hidden under the header at the top or the trade panel at the bottom.
 */
export const resolveVisibleTradeStopPreviewPrice = (
  kind: 'sl' | 'tp',
  entryPrice: number,
  side: 'buy' | 'sell',
  offset: number,
  minimumPriceStep: number,
  visibleRange: ChartVisiblePriceRange | null | undefined,
  roundPrice: (value: number) => number,
) => {
  // The plain start price, used when the visible range cannot help.
  const fallbackPrice = resolveTradeStopPreviewPrice(kind, entryPrice, side, offset, roundPrice);
  const rangeFrom = Number(visibleRange?.from);
  const rangeTo = Number(visibleRange?.to);

  // No real entry price or no usable visible range: use the plain start price.
  if (
    !Number.isFinite(entryPrice)
    || entryPrice <= 0
    || !Number.isFinite(rangeFrom)
    || !Number.isFinite(rangeTo)
    || rangeFrom === rangeTo
  ) {
    return fallbackPrice;
  }

  // Bottom, top and height of the visible range, and the direction of the line from the entry (up
  // or down).
  const lowerBound = Math.min(rangeFrom, rangeTo);
  const upperBound = Math.max(rangeFrom, rangeTo);
  const rangeSpan = upperBound - lowerBound;
  const direction = (side === 'buy' ? 1 : -1) * (kind === 'tp' ? 1 : -1);

  // The smallest allowed distance: one price step (or a tiny number if the step is unknown).
  const minimumOffset = Number.isFinite(minimumPriceStep) && minimumPriceStep > 0
    ? minimumPriceStep
    : Number.EPSILON;

  // The chart symbol/OHLC header is painted over the upper portion of the
  // price area. Keep newly-created guides out of both edge bands so their
  // labels remain readable instead of landing under that header or the sheet.
  const edgePadding = rangeSpan * 0.15;

  // Free room between the entry and the screen edge in the line's direction: with the 15% edge
  // bands left out, and without them.
  const paddedDirectionalRoom = direction > 0
    ? upperBound - edgePadding - entryPrice
    : entryPrice - (lowerBound + edgePadding);

  const fullDirectionalRoom = direction > 0
    ? upperBound - entryPrice
    : entryPrice - lowerBound;

  // The entry is already at or past the screen edge: use the plain start price.
  if (!(fullDirectionalRoom >= minimumOffset)) {
    return fallbackPrice;
  }

  // Use the room outside the edge bands; if there is none, use a quarter of the full room.
  const availableOffset = paddedDirectionalRoom >= minimumOffset
    ? paddedDirectionalRoom
    : fullDirectionalRoom * 0.25;

  // Take the smallest of: the requested distance, 18% of the visible height, and the free room.
  const requestedOffset = Number.isFinite(offset) && offset > 0 ? offset : minimumOffset;
  const preferredVisibleOffset = Math.max(minimumOffset, rangeSpan * 0.18);
  const visibleOffset = Math.min(requestedOffset, preferredVisibleOffset, availableOffset);

  // No positive distance is possible: use the plain start price.
  if (!(visibleOffset > 0)) {
    return fallbackPrice;
  }

  // Place the line that distance from the entry, rounded to the price step.
  return roundPrice(entryPrice + direction * visibleOffset);
};

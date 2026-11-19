// =============================================================================
// FILE: chartWindowRadialMenu.ts
//
// Checks and converts taps made on the second chart window when the chart screen is split. In
// split mode the screen shows two chart windows ("panes"). The window that is not active is drawn
// by a lighter preview WebView (a small built-in browser that draws the chart). When the user taps
// or double-taps that preview, the WebView sends the tap position back to the app. The app may
// then make that window active and open the round "radial" action menu at the same spot on the
// full chart. Main pieces, in order:
// - the tap data type and the menu request type
// - resolveChartWindowPaneGesture: checks a raw tap message and throws away old or broken taps
// - createChartWindowRadialMenuRequest: remembers which window, symbol and timeframe were tapped
// - isChartWindowRadialMenuRequestConfirmed: checks the request still matches what is on screen
// - mapChartWindowGestureToMenuAnchor: moves the tap point from the small window to the full chart
// Used by LiveChartPreview.native.tsx (reads the tap), ChartWindowsLayout.tsx (builds the request)
// and ChartScreen.native.tsx (confirms it and opens the menu).
// =============================================================================

// Types only: the menu position and size types, and the chart window type.
import type { ChartTapMenuAnchor, ChartTapMenuBounds } from './components/ChartTapRadialMenu';
import type { ChartWindowPane } from './chartWindowState';

/**
 * One checked tap inside a chart window. x / y: tap position in the window. width / height: the
 * window size at tap time. price: the chart price under the finger, or null when unknown.
 * dataContextKey / dataGeneration: which chart data the window was showing (to reject old taps).
 * ownerCredentialScopeKey: which logged-in trading account the tap belongs to.
 */
export type ChartWindowPaneGesture = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
  price: number | null;
  dataContextKey: string;
  dataGeneration: number;
  ownerCredentialScopeKey: string;
}>;

/**
 * A request to open the radial menu for a tapped window: the window id, the symbol and timeframe
 * it showed, and the tap itself.
 */
export type ChartWindowRadialMenuRequest = Readonly<{
  paneId: string;
  symbol: string;
  timeframe: string;
  gesture: ChartWindowPaneGesture;
}>;

// The symbol and timeframe the full chart is showing now.
type ChartWindowContext = Readonly<{
  symbol: string;
  timeframe: string;
}>;

// Turns a value into a real number, or null when it is not a usable number (text, NaN, infinity).
const toFiniteNumber = (value: unknown): number | null => {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

// Checks a raw tap message from the preview WebView. Returns a frozen (read-only) tap object, or
// null when the message is broken or old (for example the user changed symbol, timeframe or
// account after tapping, so the tap no longer matches what is drawn).
/**
 * Accepts a preview gesture only when it belongs to the WebView context that is
 * currently painted. Delayed taps from a previous broker/symbol/timeframe are
 * rejected before they can select a pane or open chart actions.
 */
export const resolveChartWindowPaneGesture = (
  payload: unknown,
  expectedDataContextKey: string,
  expectedDataGeneration: number,
  ownerCredentialScopeKey: string,
): ChartWindowPaneGesture | null => {
  // The message is empty or not an object.
  if (!payload || typeof payload !== 'object') return null;

  // Read each field as a number; anything that is not a number becomes null.
  const candidate = payload as Record<string, unknown>;
  const x = toFiniteNumber(candidate.x);
  const y = toFiniteNumber(candidate.y);
  const width = toFiniteNumber(candidate.width);
  const height = toFiniteNumber(candidate.height);
  const generation = toFiniteNumber(candidate.dataGeneration);

  // A missing price is allowed (tap outside the price area); a present price must be a number.
  const price = candidate.price === null || candidate.price === undefined
    ? null
    : toFiniteNumber(candidate.price);

  // Reject the tap when: any position or size is missing, the size is zero, the data generation is
  // not a whole number from 1 up, there is no account, the tap came from different chart data than
  // the one shown now, or the price was sent but is not a number.
  if (
    x === null
    || y === null
    || width === null
    || height === null
    || width <= 0
    || height <= 0
    || generation === null
    || !Number.isInteger(generation)
    || generation < 1
    || !ownerCredentialScopeKey
    || candidate.dataContextKey !== expectedDataContextKey
    || generation !== expectedDataGeneration
    || (candidate.price !== null && candidate.price !== undefined && price === null)
  ) {
    return null;
  }

  // The tap is valid: return a read-only copy that uses the expected context key.
  return Object.freeze({
    x,
    y,
    width,
    height,
    price,
    dataContextKey: expectedDataContextKey,
    dataGeneration: generation,
    ownerCredentialScopeKey,
  });
};

/**
 * Builds a menu request from the tapped window and the tap. It copies the window's symbol and
 * timeframe so the screen can later check that nothing changed in between.
 */
export const createChartWindowRadialMenuRequest = (
  pane: ChartWindowPane,
  gesture: ChartWindowPaneGesture,
): ChartWindowRadialMenuRequest => Object.freeze({
  paneId: pane.id,
  symbol: pane.symbol,
  timeframe: pane.timeframe,
  gesture,
});

/**
 * Checks a menu request just before the menu opens. True only when the tapped window is the given
 * window, it still shows the same symbol and timeframe, the full chart shows that same symbol and
 * timeframe, and the same trading account is still logged in. By default the account check
 * compares with the account saved in the tap itself.
 */
export const isChartWindowRadialMenuRequestConfirmed = (
  request: ChartWindowRadialMenuRequest,
  pane: ChartWindowPane,
  context: ChartWindowContext,
  currentCredentialScopeKey: string = request.gesture.ownerCredentialScopeKey,
): boolean => (
  // Same window, and it still shows the symbol and timeframe saved in the request.
  request.paneId === pane.id
  && request.symbol === pane.symbol
  && request.timeframe === pane.timeframe

  // The full chart has switched to that window's symbol and timeframe.
  && pane.symbol === context.symbol
  && pane.timeframe === context.timeframe

  // The user has not switched to another trading account since the tap.
  && request.gesture.ownerCredentialScopeKey === currentCredentialScopeKey
);

// Converts the tap point in the small window into a point on the full chart, keeping the same
// relative place (for example 30% from the left stays 30% from the left). Returns null when either
// size is not usable.
/** Maps an auxiliary WebView-local point into the selected full-chart viewport. */
export const mapChartWindowGestureToMenuAnchor = (
  gesture: ChartWindowPaneGesture,
  bounds: ChartTapMenuBounds,
): ChartTapMenuAnchor | null => {
  // The full chart size or the tapped window size is missing or zero, so the point cannot be
  // moved.
  if (
    !Number.isFinite(bounds.width)
    || !Number.isFinite(bounds.height)
    || bounds.width <= 0
    || bounds.height <= 0
    || gesture.width <= 0
    || gesture.height <= 0
  ) {
    return null;
  }

  // Where the tap was, as a share of the window width and height, kept between 0 and 1.
  const xRatio = Math.min(1, Math.max(0, gesture.x / gesture.width));
  const yRatio = Math.min(1, Math.max(0, gesture.y / gesture.height));

  // Same share of the full chart size, plus the price under the finger.
  return Object.freeze({
    x: xRatio * bounds.width,
    y: yRatio * bounds.height,
    price: gesture.price,
  });
};

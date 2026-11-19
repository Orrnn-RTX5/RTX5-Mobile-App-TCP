// =============================================================================
// FILE: mt5PriceScaleGesture.ts
//
// The maths for stretching the price axis with a finger, like in MT5 (MetaTrader 5). On the chart,
// the user can press on the price axis (the price numbers on the right) and drag up or down.
// Dragging up zooms in (fewer prices on screen, candles look taller); dragging down zooms out. The
// price that was under the finger at the start stays in the same place. The zoom works in
// "octaves": one octave means the visible price range doubles or halves. Main pieces, in order:
// - tuning numbers (how strong the drag is and how far the zoom may go)
// - the input and output types
// - MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS: the same maths as plain JavaScript text, sent into the
//   chart WebView (the small built-in browser that draws the chart)
// - resolveMt5PriceScaleDragRange: the TypeScript version of the maths
// Why two copies: the app runs on Hermes (the phone's JavaScript engine), which cannot turn a
// compiled function back into source text. So the WebView copy is kept as written text. Both
// copies must do exactly the same thing. The text copy is placed into the chart page by
// rendering/ChartWebViewHtml.ts and into the small chart previews by
// preview/liveChartPreviewPriceScaleScript.ts; the WebView then calls
// resolveMt5PriceScaleDragRange on every finger move. The script copy, step by step:
// check every input is a real number, check sizes are above zero, find the anchor price under the
// finger, turn the drag distance into octaves (limited to a maximum), work out the new range size
// between a smallest and a largest allowed size, and place the range so the anchor price stays
// under the finger. It returns the new top, bottom, size and anchor price.
// =============================================================================

// Tuning numbers:
// - a drag over the full chart height changes the range by 4 octaves (16 times)
// - zoom out may reach at most 4 octaves (16 times) wider than the normal range
// - one drag can change at most 8 octaves
// - zoom in stops when about 6 price steps (ticks) are still visible
export const MT5_PRICE_SCALE_OCTAVES_PER_PLOT = 4;
export const MT5_PRICE_SCALE_BOUND_OCTAVES = 4;
export const MT5_PRICE_SCALE_MAX_DRAG_OCTAVES = 8;
export const MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS = 6;

/**
 * What the maths needs: where the finger started (as a share of the chart height from the top),
 * how far it moved (deltaY, in pixels), the chart height, the price range at the start (startFrom
 * = bottom price, startTo = top price), the normal range size for this chart (referenceSpan), the
 * smallest price step of the symbol (minMove), an optional exact smallest range (minimumSpan), and
 * the tuning numbers above.
 */
export type Mt5PriceScaleDragInput = {
  anchorRatio: number;
  boundOctaves: number;
  deltaY: number;
  maxDragOctaves: number;
  minMove: number;
  minimumSpan?: number;
  minVisibleTickIntervals: number;
  octavesPerPlot: number;
  plotHeight: number;
  referenceSpan: number;
  startFrom: number;
  startTo: number;
};

/**
 * The result: the price kept under the finger, the new bottom and top prices, and the range size.
 */
export type Mt5PriceScaleDragRange = {
  anchorPrice: number;
  from: number;
  span: number;
  to: number;
};

// The same maths as text that runs inside the chart WebView. See the file header for its steps. It
// must stay the same as the function below.
/**
 * Hermes exposes compiled functions through Function#toString as a
 * `[bytecode]` placeholder. Keep an explicit source form for the chart's
 * isolated WebView instead of serializing the TypeScript function at runtime.
 */
export const MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS = `
function resolveMt5PriceScaleDragRange(input) {
  if (!input || typeof input !== 'object') {
    return null;
  }
  var anchorRatio = input.anchorRatio;
  var boundOctaves = input.boundOctaves;
  var deltaY = input.deltaY;
  var maxDragOctaves = input.maxDragOctaves;
  var minMove = input.minMove;
  var minimumSpan = input.minimumSpan;
  var minVisibleTickIntervals = input.minVisibleTickIntervals;
  var octavesPerPlot = input.octavesPerPlot;
  var plotHeight = input.plotHeight;
  var referenceSpan = input.referenceSpan;
  var startFrom = input.startFrom;
  var startTo = input.startTo;
  if (
    typeof startFrom !== 'number' ||
    !isFinite(startFrom) ||
    typeof startTo !== 'number' ||
    !isFinite(startTo) ||
    typeof anchorRatio !== 'number' ||
    !isFinite(anchorRatio) ||
    typeof deltaY !== 'number' ||
    !isFinite(deltaY) ||
    typeof referenceSpan !== 'number' ||
    !isFinite(referenceSpan) ||
    typeof plotHeight !== 'number' ||
    !isFinite(plotHeight) ||
    typeof minMove !== 'number' ||
    !isFinite(minMove) ||
    typeof octavesPerPlot !== 'number' ||
    !isFinite(octavesPerPlot) ||
    typeof boundOctaves !== 'number' ||
    !isFinite(boundOctaves) ||
    typeof maxDragOctaves !== 'number' ||
    !isFinite(maxDragOctaves) ||
    typeof minVisibleTickIntervals !== 'number' ||
    !isFinite(minVisibleTickIntervals)
  ) {
    return null;
  }
  var startSpan = startTo - startFrom;
  if (
    !(startSpan > 0) ||
    !(referenceSpan > 0) ||
    !(plotHeight > 0) ||
    !(minMove > 0) ||
    !(octavesPerPlot > 0) ||
    !(boundOctaves >= 0) ||
    !(maxDragOctaves >= 0) ||
    !(minVisibleTickIntervals > 0)
  ) {
    return null;
  }
  var resolvedAnchorRatio = anchorRatio;
  var anchorPrice = startTo - resolvedAnchorRatio * startSpan;
  if (deltaY === 0) {
    return {
      anchorPrice: anchorPrice,
      from: startFrom,
      span: startSpan,
      to: startTo,
    };
  }
  var dragOctaves = Math.max(
    -maxDragOctaves,
    Math.min(maxDragOctaves, (octavesPerPlot * deltaY) / plotHeight)
  );
  var boundFactor = Math.pow(2, boundOctaves);
  var minSpan =
    typeof minimumSpan === 'number' && isFinite(minimumSpan) && minimumSpan > 0
      ? minimumSpan
      : minMove * minVisibleTickIntervals;
  var maxSpan = Math.max(referenceSpan, minSpan) * boundFactor;
  var span = Math.max(
    minSpan,
    Math.min(maxSpan, startSpan * Math.pow(2, dragOctaves))
  );
  var to = anchorPrice + resolvedAnchorRatio * span;
  return {
    anchorPrice: anchorPrice,
    from: to - span,
    span: span,
    to: to,
  };
}
`;

// Works out the new visible price range for a drag on the price axis. Negative deltaY (finger
// moves up) zooms in; positive deltaY zooms out. Returns null when any input is missing or not
// usable.
/**
 * Resolves an MT5-style right-axis drag. Negative deltaY zooms in, positive
 * deltaY zooms out, and the price under the initial finger stays stationary.
 * Keep this function self-contained because its source is injected into the
 * chart WebView at runtime.
 */
export function resolveMt5PriceScaleDragRange(
  input: Mt5PriceScaleDragInput,
): Mt5PriceScaleDragRange | null {
  // No input object at all.
  if (!input || typeof input !== 'object') {
    return null;
  }

  // Read all input values.
  const {
    anchorRatio,
    boundOctaves,
    deltaY,
    maxDragOctaves,
    minMove,
    minimumSpan,
    minVisibleTickIntervals,
    octavesPerPlot,
    plotHeight,
    referenceSpan,
    startFrom,
    startTo,
  } = input;

  // Every value must be a real number (not text, not NaN, not infinity).
  if (
    typeof startFrom !== 'number' ||
    !isFinite(startFrom) ||
    typeof startTo !== 'number' ||
    !isFinite(startTo) ||
    typeof anchorRatio !== 'number' ||
    !isFinite(anchorRatio) ||
    typeof deltaY !== 'number' ||
    !isFinite(deltaY) ||
    typeof referenceSpan !== 'number' ||
    !isFinite(referenceSpan) ||
    typeof plotHeight !== 'number' ||
    !isFinite(plotHeight) ||
    typeof minMove !== 'number' ||
    !isFinite(minMove) ||
    typeof octavesPerPlot !== 'number' ||
    !isFinite(octavesPerPlot) ||
    typeof boundOctaves !== 'number' ||
    !isFinite(boundOctaves) ||
    typeof maxDragOctaves !== 'number' ||
    !isFinite(maxDragOctaves) ||
    typeof minVisibleTickIntervals !== 'number' ||
    !isFinite(minVisibleTickIntervals)
  ) {
    return null;
  }

  // The price range size at the start of the drag.
  const startSpan = startTo - startFrom;

  // Sizes, steps and tuning numbers must be above zero (the two octave limits may be zero).
  if (
    !(startSpan > 0) ||
    !(referenceSpan > 0) ||
    !(plotHeight > 0) ||
    !(minMove > 0) ||
    !(octavesPerPlot > 0) ||
    !(boundOctaves >= 0) ||
    !(maxDragOctaves >= 0) ||
    !(minVisibleTickIntervals > 0)
  ) {
    return null;
  }

  // The price under the finger at the start, worked out from the start range and the finger's
  // place. The ratio may be below 0 or above 1 when the finger is in the chart's top or bottom
  // margin; that is allowed (see the note above).
  // Lightweight Charts maps the logical visible range through its configured
  // top/bottom scale margins. A finger inside either margin therefore resolves
  // to a price outside the logical range and legitimately produces an anchor
  // ratio below 0 or above 1. Keeping that ratio unbounded is what preserves
  // the exact price under the finger across the drag.
  const resolvedAnchorRatio = anchorRatio;
  const anchorPrice = startTo - resolvedAnchorRatio * startSpan;

  // The finger has not moved: keep the start range.
  if (deltaY === 0) {
    return {
      anchorPrice,
      from: startFrom,
      span: startSpan,
      to: startTo,
    };
  }

  // Turn the drag distance into octaves (a full chart height = 4 octaves), limited to the maximum
  // in both directions.
  const dragOctaves = Math.max(
    -maxDragOctaves,
    Math.min(maxDragOctaves, (octavesPerPlot * deltaY) / plotHeight),
  );

  // How many times wider than normal the range may get.
  // Zoom-in must reach the symbol's actual smallest displayed increment. A
  // reference-relative floor (referenceSpan / 16) stopped large-price symbols
  // such as XAUUSD far too early, leaving adjacent labels about 0.08 apart.
  // The WebView supplies an exact logical floor projected from its full-height
  // owned axis; the interval-based value remains a safe non-DOM fallback.
  const boundFactor = Math.pow(2, boundOctaves);

  // The smallest range: the exact value from the WebView when given, otherwise a few price steps.
  const minSpan =
    typeof minimumSpan === 'number' &&
    isFinite(minimumSpan) &&
    minimumSpan > 0
      ? minimumSpan
      : minMove * minVisibleTickIntervals;

  // The largest range.
  // Keep the existing reference-relative limit in the zoom-out direction.
  const maxSpan = Math.max(referenceSpan, minSpan) * boundFactor;

  // New range size: start size doubled or halved once per octave, kept between smallest and
  // largest.
  const span = Math.max(
    minSpan,
    Math.min(maxSpan, startSpan * Math.pow(2, dragOctaves)),
  );

  // Place the new range so the anchor price stays at the same height on screen.
  const to = anchorPrice + resolvedAnchorRatio * span;

  // Return the anchor price, the new bottom and top, and the size.
  return {
    anchorPrice,
    from: to - span,
    span,
    to,
  };
}

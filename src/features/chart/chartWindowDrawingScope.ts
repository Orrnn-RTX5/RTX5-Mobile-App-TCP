// =============================================================================
// FILE: chartWindowDrawingScope.ts
//
// Decides which saved chart drawings belong to which chart window when the chart screen is split.
// The chart screen can show one chart, or be split into two chart windows ("panes") side by side
// or one above the other. Each window has its own symbol (for example EURUSD or XAUUSD) and
// timeframe (for example M1, H1). A drawing is a user shape on the chart, such as a trend line or
// a rectangle. It is saved with a symbol and timeframe, and in split mode also with the id of the
// window that owns it. Main pieces, in order:
// - small checks: does a drawing match a symbol/timeframe, does it belong to a window
// - expand: when the chart is split, copy each shared drawing into every matching window
// - collapse: when going back to one window, keep only the kept window's copies
// - replace / clear / remove: update, wipe or drop the drawings of one or more windows
// ChartScreen.native.tsx calls these functions; the drawing records themselves come from
// drawingPersistence.ts and the window list from chartWindowState.ts.
// =============================================================================

// Helpers: timeframe clean-up, the drawing record type, the "bucket" key per symbol, and the
// window type.
import { normalizeTimeframe } from '../../domain/candles/core/candles';
import {
  getChartDrawingBucketKey,
  type PersistedChartDrawing,
} from './drawingPersistence';
import type { ChartWindowPane } from './chartWindowState';

// Text placed between a drawing id and a window id, so each window's copy gets its own unique id.
const WINDOW_DRAWING_ID_SEPARATOR = '::chart-window::';

/**
 * Builds the id of a drawing copy that belongs to one window: the original id, the separator, then
 * the window id.
 */
export const getChartWindowScopedDrawingId = (
  drawingId: string,
  paneId: string,
): string => `${drawingId}${WINDOW_DRAWING_ID_SEPARATOR}${paneId}`;

/**
 * Tells if a drawing should show on a chart with the given symbol and timeframe. A drawing with no
 * saved symbol or no saved timeframe matches any value.
 */
export const isChartDrawingForWindowContext = (
  drawing: PersistedChartDrawing,
  symbol: string,
  timeframe: string,
): boolean => {
  // The drawing was saved for a different symbol (compared by the cleaned-up symbol key).
  if (
    drawing.symbol
    && getChartDrawingBucketKey(drawing.symbol) !== getChartDrawingBucketKey(symbol)
  ) {
    return false;
  }

  // No timeframe saved means "all timeframes"; otherwise both timeframes are turned into the app's
  // standard name first (so different spellings of the same timeframe match).
  return !drawing.timeframe
    || normalizeTimeframe(drawing.timeframe) === normalizeTimeframe(timeframe);
};

/**
 * Tells if a drawing belongs to the given window. A drawing with no owner window is shared and
 * belongs to every window.
 */
export const isChartDrawingForWindowPane = (
  drawing: PersistedChartDrawing,
  paneId: string,
): boolean => !drawing.chartWindowPaneId || drawing.chartWindowPaneId === paneId;

// Makes a copy of a drawing for one window: new scoped id, the window as owner, and its own copy
// of each point so moving a point in one window never moves it in the other.
const cloneDrawingForPane = (
  drawing: PersistedChartDrawing,
  paneId: string,
): PersistedChartDrawing => ({
  ...drawing,
  id: getChartWindowScopedDrawingId(drawing.id, paneId),
  chartWindowPaneId: paneId,
  points: drawing.points.map((point) => ({ ...point })),
});

// Runs when the chart is split. Shared drawings (no owner window) are copied into each window that
// shows the same symbol bucket and a matching timeframe. Drawings owned by a window that no longer
// exists are dropped. Returns the same list object when nothing changed, so React does not redraw
// for nothing.
/**
 * Splitting an existing chart starts both panes from the same persisted
 * drawings, then gives each clone an independent window owner and record ID.
 */
export function expandChartDrawingsForSplitWindows(
  drawings: readonly PersistedChartDrawing[],
  panes: readonly ChartWindowPane[],
  bucketSymbol: string,
): PersistedChartDrawing[] {
  // Only one window: nothing to split, keep the list as it is.
  if (panes.length <= 1) return drawings as PersistedChartDrawing[];

  // Ids of the windows that exist right now, for quick lookup.
  const livePaneIds = new Set(panes.map((pane) => pane.id));

  // Remembers if any drawing was copied or dropped.
  let changed = false;
  const next: PersistedChartDrawing[] = [];

  // Look at each saved drawing one by one.
  drawings.forEach((drawing) => {
    // The drawing already has an owner window: keep it if that window still exists, drop it if
    // not.
    if (drawing.chartWindowPaneId) {
      if (livePaneIds.has(drawing.chartWindowPaneId)) {
        next.push(drawing);
      } else {
        changed = true;
      }

      return;
    }

    // Shared drawing: find the windows that show this symbol bucket with a matching timeframe.
    const matchingPanes = panes.filter((pane) => (
      getChartDrawingBucketKey(pane.symbol) === getChartDrawingBucketKey(bucketSymbol)
      && isChartDrawingForWindowContext(drawing, pane.symbol, pane.timeframe)
    ));

    // No window shows this drawing right now, so keep it shared for later.
    if (matchingPanes.length === 0) {
      next.push(drawing);
      return;
    }

    // Replace the shared drawing with one owned copy per matching window.
    changed = true;
    matchingPanes.forEach((pane) => {
      next.push(cloneDrawingForPane(drawing, pane.id));
    });
  });

  // Return the new list only when something changed.
  return changed ? next : drawings as PersistedChartDrawing[];
}

// Runs when the chart goes back to one window. Copies owned by the kept window become normal
// shared drawings again; copies owned by other (closed) windows are removed.
/** Collapsing back to one window keeps its records and removes retired panes. */
export function collapseChartDrawingsToSingleWindow(
  drawings: readonly PersistedChartDrawing[],
  paneId: string,
): PersistedChartDrawing[] {
  let changed = false;

  // Turn each drawing into zero or one drawing in the new list.
  const next = drawings.flatMap((drawing) => {
    // Shared drawing: keep it unchanged.
    if (!drawing.chartWindowPaneId) return [drawing];
    changed = true;

    // Owned by a window that is going away: remove it.
    if (drawing.chartWindowPaneId !== paneId) return [];

    // Owned by the kept window: remove the owner field so it becomes a normal drawing.
    const { chartWindowPaneId: _windowPaneId, ...unscoped } = drawing;

    return [{ ...unscoped }];
  });

  return changed ? next : drawings as PersistedChartDrawing[];
}

// Swaps in a new set of drawings for one window (for example after the user edits drawings in that
// window). Drawings of the other window are kept untouched.
/** Replaces one promoted pane's records without deleting sibling-pane data. */
export function replaceChartWindowPaneDrawings(
  current: readonly PersistedChartDrawing[],
  nextPaneDrawings: readonly PersistedChartDrawing[],
  pane: ChartWindowPane,
): PersistedChartDrawing[] {
  // Keep everything except the old drawings of this window for its current symbol and timeframe.
  const retained = current.filter((drawing) => !(
    drawing.chartWindowPaneId === pane.id
    && isChartDrawingForWindowContext(drawing, pane.symbol, pane.timeframe)
  ));

  // Mark each new drawing as owned by this window and give it its own copy of the points.
  const scopedNext = nextPaneDrawings.map((drawing) => ({
    ...drawing,
    chartWindowPaneId: pane.id,
    points: drawing.points.map((point) => ({ ...point })),
  }));

  return [...retained, ...scopedNext];
}

/**
 * Removes the drawings shown in the target windows (for example when the user taps "remove all
 * drawings" from the toolbar). Both shared drawings and drawings owned by a target window are
 * removed, but only for that window's symbol and timeframe.
 */
export function clearChartWindowTargetDrawings(
  current: readonly PersistedChartDrawing[],
  panes: readonly ChartWindowPane[],
  targetPaneIds: readonly string[],
): PersistedChartDrawing[] {
  // The windows the user's action applies to.
  const targetIds = new Set(targetPaneIds);

  // Drop a drawing when at least one target window shows it.
  return current.filter((drawing) => !panes.some((pane) => (
    targetIds.has(pane.id)
    && (!drawing.chartWindowPaneId || drawing.chartWindowPaneId === pane.id)
    && isChartDrawingForWindowContext(drawing, pane.symbol, pane.timeframe)
  )));
}

/**
 * Drops drawings whose owner window no longer exists. Shared drawings are always kept.
 */
export function removeChartWindowPaneDrawings(
  current: readonly PersistedChartDrawing[],
  panes: readonly ChartWindowPane[],
): PersistedChartDrawing[] {
  // Ids of the windows that still exist.
  const paneIds = new Set(panes.map((pane) => pane.id));

  return current.filter(
    (drawing) => !drawing.chartWindowPaneId || paneIds.has(drawing.chartWindowPaneId),
  );
}

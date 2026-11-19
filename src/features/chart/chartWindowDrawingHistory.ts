// =============================================================================
// FILE: chartWindowDrawingHistory.ts
//
// Undo / redo history for drawings on the chart. Drawings are the lines, shapes and text the user
// adds on top of the chart (trend lines, rectangles...). Each chart pane keeps its own history for
// each symbol and timeframe. The history has three parts:
// - past: older versions of the drawings (for Undo),
// - present: the drawings as they are now,
// - future: versions that were undone (for Redo).
// Each version is a frozen copy of the full drawings list. At most 50 versions are kept each way.
// Main functions, in order: build a history key, create a history, reconcile with saved data,
// record a change, undo, redo, and report if undo / redo are possible. Used by
// ChartScreen.native.tsx when the user taps Undo or Redo in the chart toolbar.
// =============================================================================

// Imports: timeframe clean-up, and the saved drawing type plus its storage bucket key.
import { normalizeTimeframe } from '../../domain/candles/core/candles';
import { getChartDrawingBucketKey, type PersistedChartDrawing } from './drawingPersistence';

// How many undo steps (and redo steps) are kept at most.
const MAX_CHART_WINDOW_DRAWING_HISTORY = 50;

/**
 * One version of the full drawings list.
 */
export type ChartWindowDrawingSnapshot = readonly PersistedChartDrawing[];

/**
 * The undo / redo history of one pane, symbol and timeframe.
 */
export type ChartWindowDrawingHistory = Readonly<{
  past: readonly ChartWindowDrawingSnapshot[];
  present: ChartWindowDrawingSnapshot;
  future: readonly ChartWindowDrawingSnapshot[];
}>;

/**
 * Result of an undo or redo: did anything change, the new history, and the drawings to show now.
 */
export type ChartWindowDrawingHistoryTransition = Readonly<{
  changed: boolean;
  history: ChartWindowDrawingHistory;
  drawings: ChartWindowDrawingSnapshot;
}>;

// Copies the drawings without the "selected" flag.
const normalizeSnapshotDrawings = (
  drawings: readonly PersistedChartDrawing[],
): PersistedChartDrawing[] => drawings.map((drawing) => {
  // Selection is transient WebView presentation state. Keeping it in the host
  // history would make a simple object tap consume the next Undo operation.
  const { selected: _selected, ...persistentDrawing } = drawing;
  return persistentDrawing;
});

// Turns a drawings list into text so two lists can be compared quickly.
const drawingSnapshotSignature = (drawings: ChartWindowDrawingSnapshot): string =>
  JSON.stringify(normalizeSnapshotDrawings(drawings));

// Makes a clean copy that cannot be changed later.
const freezeSnapshot = (
  drawings: readonly PersistedChartDrawing[],
): ChartWindowDrawingSnapshot => Object.freeze(normalizeSnapshotDrawings(drawings));

/**
 * Builds the key that names one history: pane, symbol and timeframe. The symbol is cleaned the
 * same way as when drawings are saved, so both always agree.
 */
export const getChartWindowDrawingHistoryKey = (
  paneId: string,
  symbol: string,
  timeframe: string,
): string => JSON.stringify([
  paneId,
  getChartDrawingBucketKey(symbol),
  normalizeTimeframe(timeframe),
]);

/**
 * Starts a new history: no past, no future, and these drawings as the present.
 */
export const createChartWindowDrawingHistory = (
  drawings: readonly PersistedChartDrawing[],
): ChartWindowDrawingHistory => Object.freeze({
  past: Object.freeze([]),
  present: freezeSnapshot(drawings),
  future: Object.freeze([]),
});

/**
 * Keeps a pane's history when persistence still represents the same present
 * snapshot. External edits become a new baseline instead of manufacturing an
 * undo entry for a change that did not originate from the chart engine.
 */
export const reconcileChartWindowDrawingHistory = (
  history: ChartWindowDrawingHistory | undefined,
  drawings: readonly PersistedChartDrawing[],
): ChartWindowDrawingHistory => {
  // No history yet for this pane: start one.
  if (!history) return createChartWindowDrawingHistory(drawings);

  // The saved drawings still match our present: keep the history (and its undo steps).
  if (drawingSnapshotSignature(history.present) === drawingSnapshotSignature(drawings)) {
    return history;
  }

  // The drawings were changed somewhere else (for example on another screen):
  // start fresh from them.
  return createChartWindowDrawingHistory(drawings);
};

/**
 * Saves a new version after the user changed a drawing on the chart. The old present moves into
 * the past, and the redo list is cleared (a new change makes old redo steps meaningless).
 */
export const recordChartWindowDrawingChange = (
  history: ChartWindowDrawingHistory,
  drawings: readonly PersistedChartDrawing[],
): ChartWindowDrawingHistory => {
  // Nothing really changed (for example only the selection): keep the history as it is.
  if (drawingSnapshotSignature(history.present) === drawingSnapshotSignature(drawings)) {
    return history;
  }

  return Object.freeze({
    // Keep only the newest 49 past versions, then add the old present (50 in total).
    past: Object.freeze([
      ...history.past.slice(-(MAX_CHART_WINDOW_DRAWING_HISTORY - 1)),
      history.present,
    ]),
    present: freezeSnapshot(drawings),
    future: Object.freeze([]),
  });
};

/**
 * Undo: go back one version.
 */
export const undoChartWindowDrawingHistory = (
  history: ChartWindowDrawingHistory,
): ChartWindowDrawingHistoryTransition => {
  // The newest past version is the one to go back to.
  const previous = history.past[history.past.length - 1];

  // Nothing to undo: return the history unchanged.
  if (!previous) {
    return Object.freeze({ changed: false, history, drawings: history.present });
  }

  // Move the present to the front of the redo list, and make the previous version the present.
  const nextHistory = Object.freeze({
    past: Object.freeze(history.past.slice(0, -1)),
    present: previous,
    future: Object.freeze([
      history.present,
      ...history.future.slice(0, MAX_CHART_WINDOW_DRAWING_HISTORY - 1),
    ]),
  });

  return Object.freeze({ changed: true, history: nextHistory, drawings: previous });
};

/**
 * Redo: go forward one version that was undone.
 */
export const redoChartWindowDrawingHistory = (
  history: ChartWindowDrawingHistory,
): ChartWindowDrawingHistoryTransition => {
  // The first version in the redo list is the one to bring back.
  const next = history.future[0];

  // Nothing to redo: return the history unchanged.
  if (!next) {
    return Object.freeze({ changed: false, history, drawings: history.present });
  }

  // Move the present back into the past, and make the redo version the present.
  const nextHistory = Object.freeze({
    past: Object.freeze([
      ...history.past.slice(-(MAX_CHART_WINDOW_DRAWING_HISTORY - 1)),
      history.present,
    ]),
    present: next,
    future: Object.freeze(history.future.slice(1)),
  });

  return Object.freeze({ changed: true, history: nextHistory, drawings: next });
};

/**
 * Tells the toolbar whether the Undo and Redo buttons should be active.
 */
export const getChartWindowDrawingHistoryAvailability = (
  history: ChartWindowDrawingHistory,
): Readonly<{ canUndo: boolean; canRedo: boolean }> => Object.freeze({
  canUndo: history.past.length > 0,
  canRedo: history.future.length > 0,
});

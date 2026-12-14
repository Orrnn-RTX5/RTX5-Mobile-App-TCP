// =============================================================================
// FILE: src/features/history/historyViewportLazy.ts
//
// Pure viewport-first progressive rendering and lazy-loading helpers for the
// History screen on both Android and iOS.
//
// How it works:
// - Measures how many rows fit in the device's current viewport height so the
//   first paint only mounts what the user can actually see (plus a small scroll
//   buffer), rather than dumping hundreds or thousands of rows at once.
// - Advances the visible slice in bounded batches as the user scrolls
//   (`onEndReached`), matching industry-standard mobile feed lazy loading.
// - Kept free of React Native imports so plain Node tests can exercise it.
// =============================================================================

/** Default viewport height fallback when window dimensions are not yet valid. */
export const DEFAULT_HISTORY_VIEWPORT_HEIGHT = 800;

/** Estimated combined height of header, balance, controls, and section band. */
const HISTORY_CHROME_OVERHEAD_DP = 230;

/** Approximate height of a single History row in mobile plain layout. */
const HISTORY_ROW_ESTIMATED_HEIGHT_DP = 56;

export type HistoryViewportLazyConfig = Readonly<{
  /** Approximate count of rows that fit inside the visible list area. */
  viewportRowEstimate: number;
  /** Exact `FlatList.initialNumToRender` count matching the visible viewport. */
  initialRenderCount: number;
  /** Initial lazy slice size exposed to `FlatList.data` on first paint / reset. */
  initialVisibleCount: number;
  /** Number of additional rows revealed per `onEndReached` scroll step. */
  lazyBatchSize: number;
  /** Number of placeholder skeleton rows shown during an initial cold load. */
  skeletonRowCount: number;
}>;

// Clamps an integer into `[min, max]`.
function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * Computes viewport-calibrated initial render counts, lazy slice sizes, and
 * skeleton row counts for any Android or iOS screen height.
 */
export function computeHistoryViewportConfig(windowHeight: number): HistoryViewportLazyConfig {
  const safeHeight = Number.isFinite(windowHeight) && windowHeight > 0
    ? windowHeight
    : DEFAULT_HISTORY_VIEWPORT_HEIGHT;
  const listViewportHeight = Math.max(280, safeHeight - HISTORY_CHROME_OVERHEAD_DP);
  const viewportRowEstimate = Math.max(5, Math.ceil(listViewportHeight / HISTORY_ROW_ESTIMATED_HEIGHT_DP));

  return {
    viewportRowEstimate,
    initialRenderCount: clampInt(viewportRowEstimate + 2, 8, 16),
    initialVisibleCount: clampInt(viewportRowEstimate + 6, 12, 24),
    lazyBatchSize: clampInt(viewportRowEstimate * 2, 20, 40),
    skeletonRowCount: clampInt(Math.floor(viewportRowEstimate * 0.85), 5, 10),
  };
}

/**
 * Returns the viewport-bounded prefix of `rows` without allocating a new array
 * when all rows already fit inside `visibleCount`.
 */
export function sliceVisibleHistoryRows<T>(rows: readonly T[], visibleCount: number): T[] {
  const safeLimit = Number.isFinite(visibleCount) ? Math.max(0, Math.floor(visibleCount)) : 0;
  if (rows.length <= safeLimit) {
    return rows as T[];
  }
  return rows.slice(0, safeLimit);
}

/**
 * Returns true when more rows remain beyond the currently revealed lazy slice.
 */
export function shouldAdvanceLazyBatch(currentVisible: number, totalCount: number): boolean {
  if (!Number.isFinite(totalCount) || totalCount <= 0) return false;
  const safeCurrent = Number.isFinite(currentVisible) ? Math.max(0, Math.floor(currentVisible)) : 0;
  return totalCount > safeCurrent;
}

/**
 * Advances the revealed row limit by one lazy batch, capped at `totalCount`.
 */
export function computeNextLazyVisibleCount(
  currentVisible: number,
  totalCount: number,
  batchSize: number,
): number {
  if (!Number.isFinite(totalCount) || totalCount <= 0) return 0;
  const safeCurrent = Number.isFinite(currentVisible) ? Math.max(0, Math.floor(currentVisible)) : 0;
  const safeBatch = Number.isFinite(batchSize) && batchSize > 0 ? Math.floor(batchSize) : 24;
  return Math.min(totalCount, safeCurrent + safeBatch);
}

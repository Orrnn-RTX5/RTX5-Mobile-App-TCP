// =============================================================================
// FILE: chartWindowManagerUiState.ts
//
// Small rules used by the "Charts" window manager pop-up (ChartWindowManagerOverlay.tsx). They
// decide: can a new chart window be opened, which charts to remove, and where a chart moves when
// the user taps its move handle. They are plain functions with no screen code, so they are easy to
// test. On a phone the chart screen shows at most two chart windows ("panes") at once.
// =============================================================================

// The chart screen's limit of open chart windows (two).
import { CHART_WINDOW_MAX_PANES } from '../chartWindowState';

// The same limit, offered under the window manager's own name.
export const CHART_WINDOW_MANAGER_MAX_PANES = CHART_WINDOW_MAX_PANES;

/**
 * The only thing these rules need to know about a chart window: its id.
 */
export type ChartWindowManagerPaneIdentity = Readonly<{
  id: string;
}>;

// True when "New Window" may be used: the parent allows it, the parent has not said the limit is
// reached, and fewer than two windows are open.
/**
 * Keeps the visual New Window gate aligned with the phone chart limit while
 * still allowing a parent capability gate to disable the action earlier.
 */
export function canOpenChartWindowFromManager({
  paneCount,
  canOpen = true,
  maxReached = false,
}: Readonly<{
  paneCount: number;
  canOpen?: boolean;
  maxReached?: boolean;
}>): boolean {
  // All three conditions must be true.
  return canOpen
    && !maxReached
    && paneCount < CHART_WINDOW_MANAGER_MAX_PANES;
}

// Returns the ids of the ticked charts that really exist, without repeats, in the order they are
// shown. Old ids of charts that are already gone are dropped. This keeps "Remove" predictable.
/**
 * Filters stale or duplicated controlled selections and returns pane IDs in
 * their visible order. That makes a bulk Remove action deterministic.
 */
export function resolveChartWindowRemovalIds(
  panes: readonly ChartWindowManagerPaneIdentity[],
  selectedRemovalIds: Iterable<string>,
): readonly string[] {
  // Turn the ticked ids into a set for quick checks.
  const selected = new Set(selectedRemovalIds);

  // Walk the charts in screen order and keep each ticked one once.
  return panes.reduce<string[]>((ids, pane) => {
    if (selected.has(pane.id) && !ids.includes(pane.id)) {
      ids.push(pane.id);
    }

    return ids;
  }, []);
}

// Where a chart should move when its move handle is tapped. With two charts the answer is always
// "the other place", so the two charts swap. Returns null when there is nothing to move.
/**
 * MT5 exposes a reorder handle. Phone layouts support at most two panes, so a
 * handle tap deterministically swaps the selected pane with the other pane.
 */
export function resolveChartWindowMoveTargetIndex(
  panes: readonly ChartWindowManagerPaneIdentity[],
  paneId: string,
): number | null {
  // Only one chart open: nothing to swap with.
  if (panes.length < 2) {
    return null;
  }

  // Find the tapped chart. If it is not in the list (for example it was just removed), do nothing.
  const currentIndex = panes.findIndex((pane) => pane.id === paneId);
  if (currentIndex < 0) {
    return null;
  }

  // The first chart moves to second place; any other chart moves one place up.
  return currentIndex === 0 ? 1 : currentIndex - 1;
}

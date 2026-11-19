// =============================================================================
// FILE: chartObjectsLaunchScope.ts
//
// What this file does:
// A tiny shared store that says which chart the next Objects page will be opened for. Objects is
// the page that lists the drawings on the chart (lines, shapes...). When the chart is split into
// two windows ("Chart Windows"), each window (pane) has its own drawings, so the store keeps the
// id of the pane whose drawings Objects should list.
//
// The chart screen updates this store while it is on screen. The instant-open copy of the Objects
// page (in ChartActionLaunchShell) waits for this store: it builds itself in the background only
// after the chart has reported its scope at least once, so it shows the right drawings at the tap.
//
// Main pieces: the scope type, prepareChartObjectsLaunch (set the pane), get and subscribe (read
// and listen), and a reset used by tests.
// =============================================================================

/**
 * Which chart the next Objects launch opens for. Chart keeps this current
 * while it is on screen, so the display-only Objects page can be built for
 * the right drawings before any tap.
 */
export type ChartObjectsLaunchScope = Readonly<{
  /** The pane whose drawings Objects lists while Chart Windows is split; null otherwise. */
  chartWindowPaneId: string | null;
}>;

// The current scope (null until the chart has been on screen once) and the functions to call when
// it changes.
let scope: ChartObjectsLaunchScope | null = null;
const listeners = new Set<() => void>();

/**
 * Sets which pane the next Objects page is for, and tells every listener.
 */
export function prepareChartObjectsLaunch(chartWindowPaneId: string | null): void {
  // Same pane as before: nothing changed, so do not wake the listeners.
  if (scope && scope.chartWindowPaneId === chartWindowPaneId) {
    return;
  }

  // Store the new scope (read-only) and tell every listener.
  scope = Object.freeze({ chartWindowPaneId });
  listeners.forEach((listener) => listener());
}

/** Null until Chart has been on screen once. */
export const getChartObjectsLaunchScope = (): ChartObjectsLaunchScope | null => scope;

/**
 * Adds a listener for scope changes and returns a function that removes it.
 */
export function subscribeChartObjectsLaunchScope(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Clears the scope and all listeners. Only for tests.
 */
export function __resetChartObjectsLaunchScopeForTests(): void {
  scope = null;
  listeners.clear();
}

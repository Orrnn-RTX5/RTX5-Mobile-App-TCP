// =============================================================================
// FILE: chartSettingsHostController.ts
//
// Tiny "open / closed" switch for the Chart Preferences panel. The user opens Chart Preferences
// from the chart toolbar (the options icon or the More menu). Instead of navigating to a new page,
// the app keeps the panel already mounted (ChartSettingsHost.tsx) and this controller only says
// "show it" or "hide it". That makes opening and closing feel instant. Main pieces, in order:
// - Types for the state ("snapshot") and the controller.
// - createChartSettingsHostController: builds one controller with show, hide and subscribe.
// - One shared controller, kept on the global object so it survives hot reload.
// - Small helper functions: showChartSettingsHost, hideChartSettingsHost,
//   isChartSettingsHostVisible.
// Used by ChartSettingsHost.tsx (draws the panel) and the chart screens (open it from a tap).
// =============================================================================

/**
 * Sidebar-style retained host controller for Chart Preferences (toolbar options icon).
 *
 * Tap reveals a pre-mounted layer in the same JS turn; no router.push is required
 * for first paint. Back only flips visibility so return to chart stays lag-free.
 */

/**
 * The current state of the panel. "revision" goes up by one on every show or hide, so an old close
 * request can be ignored. "visible" is true while the panel is open.
 */
export type ChartSettingsHostSnapshot = Readonly<{
  revision: number;
  visible: boolean;
}>;

/**
 * A function given by the host view that shows or hides the panel directly on the native view,
 * without waiting for React to redraw.
 */
export type ChartSettingsHostVisualApplier = (visible: boolean) => void;

/**
 * Everything the controller can do. Readonly means callers cannot replace these functions.
 */
export type ChartSettingsHostController = Readonly<{
  getSnapshot: () => ChartSettingsHostSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  registerVisualApplier: (applier: ChartSettingsHostVisualApplier) => () => void;
  show: () => number;
  subscribe: (listener: () => void) => () => void;
}>;

// Starting state: panel closed. Object.freeze stops anyone from changing it by mistake.
const CLOSED: ChartSettingsHostSnapshot = Object.freeze({
  revision: 0,
  visible: false,
});

// Version number of this controller's shape. When the code changes, raise it so a stale controller
// saved on the global object (from before a hot reload) is replaced.
const CHART_SETTINGS_HOST_CONTROLLER_VERSION = 1;

/**
 * Builds a new controller. It keeps the current snapshot, a list of listeners (parts of the screen
 * that want to know about changes) and the one "visual applier" from the host view.
 */
export function createChartSettingsHostController(): ChartSettingsHostController {
  const listeners = new Set<() => void>();
  let visualApplier: ChartSettingsHostVisualApplier | null = null;
  let snapshot: ChartSettingsHostSnapshot = CLOSED;

  // Saves the new state and tells every listener that it changed.
  const publish = (next: ChartSettingsHostSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    // Returns the current state (React reads it through useSyncExternalStore).
    getSnapshot: () => snapshot,

    // Closes the panel. Returns true only if it really was open and is now closed.
    hide: (revision?: number) => {
      // The caller asked to close a specific opening, but the panel was opened or closed again
      // since then. Ignore this old request so it does not close the newer panel.
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      // Already closed. Still tell the native view to hide, in case it is out of step, and stop.
      if (!snapshot.visible) {
        visualApplier?.(false);
        return false;
      }

      // UI-thread / native visibility first — same ordering as sidebar hosts.
      visualApplier?.(false);
      publish(Object.freeze({
        revision: snapshot.revision + 1,
        visible: false,
      }));

      return true;
    },

    // True while the panel is open.
    isVisible: () => snapshot.visible,

    // The host view hands over its "show / hide now" function. It is called once right away so the
    // view matches the current state. The returned function removes it again when the view goes
    // away, but only if no newer view has replaced it in the meantime.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Opens the panel. Shows the native view first (fast, same frame), then updates the state so
    // React draws the panel content. Returns the new revision number so the caller can later close
    // exactly this opening.
    show: () => {
      const revision = snapshot.revision + 1;
      visualApplier?.(true);
      publish(Object.freeze({
        revision,
        visible: true,
      }));

      return revision;
    },

    // Adds a listener that runs on every change. Returns a function that removes it.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// Shape of the global object with our two saved fields.
type ChartSettingsHostControllerGlobal = typeof globalThis & {
  __rtx5ChartSettingsHostController?: ChartSettingsHostController;
  __rtx5ChartSettingsHostControllerVersion?: number;
};

// Look for a controller saved by an earlier load of this file. During development, hot reload runs
// this file again; reusing the old controller keeps the panel and the screens connected to the
// same switch.
const controllerGlobal = globalThis as ChartSettingsHostControllerGlobal;
const existing = controllerGlobal.__rtx5ChartSettingsHostController;

/**
 * The one shared controller for the whole app. Reuse the saved one only if it has the same version
 * and the expected functions; otherwise build a fresh one.
 */
export const chartSettingsHostController =
  existing
    && controllerGlobal.__rtx5ChartSettingsHostControllerVersion === CHART_SETTINGS_HOST_CONTROLLER_VERSION
    && typeof existing.show === 'function'
    && typeof existing.registerVisualApplier === 'function'
    ? existing
    : createChartSettingsHostController();

// Save the controller and its version on the global object for the next hot reload.
controllerGlobal.__rtx5ChartSettingsHostController = chartSettingsHostController;
controllerGlobal.__rtx5ChartSettingsHostControllerVersion = CHART_SETTINGS_HOST_CONTROLLER_VERSION;

/**
 * Opens the Chart Preferences panel. Returns the revision number of this opening.
 */
export function showChartSettingsHost() {
  return chartSettingsHostController.show();
}

/**
 * Closes the Chart Preferences panel. Pass a revision to close only that specific opening.
 */
export function hideChartSettingsHost(revision?: number) {
  return chartSettingsHostController.hide(revision);
}

/**
 * True while the Chart Preferences panel is open.
 */
export function isChartSettingsHostVisible() {
  return chartSettingsHostController.isVisible();
}

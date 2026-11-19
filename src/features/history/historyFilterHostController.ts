// =============================================================================
// FILE: historyFilterHostController.ts
//
// What this file does:
// Keeps track of whether the History Filter layer is open or closed, and tells everyone who
// listens when that changes.
//
// Why: tapping the clock icon on History should open the filter at once. Instead of moving to a
// new page, the History screen asks this controller to show a layer that is always present (see
// HistoryFilterHost). The layer can register a fast function that changes the native view directly
// in the same moment, before React has redrawn.
//
// Main pieces, in order:
// 1. Types: the state snapshot (open or closed, plus a change counter) and the controller's
//    functions.
// 2. createHistoryFilterHostController: builds a controller.
// 3. One shared controller for the whole app, kept on the global object so it survives a
//    development hot reload.
// 4. Short helper functions to show, hide and check the layer.
//
// Used by: the History screen (show), the filter host layer (hide, listen) and the tab layout
// (hide).
// =============================================================================

/**
 * Sidebar-style retained host controller for History date filter (clock icon).
 *
 * Tap reveals a pre-mounted layer in the same JS turn; no router.push is required
 * for first paint. Back only flips visibility so return to History stays lag-free.
 */

/**
 * The current state: open or closed, and a "revision" number that goes up on every change. A
 * caller can use the revision to hide only the opening it started.
 */
export type HistoryFilterHostSnapshot = Readonly<{
  revision: number;
  visible: boolean;
}>;

/**
 * A function that shows or hides the layer on screen right away.
 */
export type HistoryFilterHostVisualApplier = (visible: boolean) => void;

/**
 * What the controller can do: read the state, hide, check if open, register the fast show/hide
 * function, show, and listen for changes.
 */
export type HistoryFilterHostController = Readonly<{
  getSnapshot: () => HistoryFilterHostSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  registerVisualApplier: (applier: HistoryFilterHostVisualApplier) => () => void;
  show: () => number;
  subscribe: (listener: () => void) => () => void;
}>;

// The starting state: closed, revision 0. Frozen so nobody can change it by mistake.
const CLOSED: HistoryFilterHostSnapshot = Object.freeze({
  revision: 0,
  visible: false,
});

// Version of the controller's shape. Raising it makes a hot reload build a fresh controller
// instead of reusing an old one with a different shape.
const HISTORY_FILTER_HOST_CONTROLLER_VERSION = 1;

/**
 * Builds a new controller with its own listeners and state.
 */
export function createHistoryFilterHostController(): HistoryFilterHostController {
  // Functions to call when the state changes, the registered fast show/hide function, and the
  // current state.
  const listeners = new Set<() => void>();
  let visualApplier: HistoryFilterHostVisualApplier | null = null;
  let snapshot: HistoryFilterHostSnapshot = CLOSED;

  // Saves the new state and tells every listener.
  const publish = (next: HistoryFilterHostSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    getSnapshot: () => snapshot,

    // Closes the layer. Returns true only if it really was open.
    hide: (revision?: number) => {
      // The caller asked to close a specific opening, but the layer was opened or closed again
      // since then: do nothing, so an old request cannot close a newer opening.
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      // Already closed: make sure the screen agrees, but do not announce a change.
      if (!snapshot.visible) {
        visualApplier?.(false);
        return false;
      }

      // Hide it on screen first (fast), then save and announce the closed state.
      visualApplier?.(false);
      publish(Object.freeze({
        revision: snapshot.revision + 1,
        visible: false,
      }));

      return true;
    },

    isVisible: () => snapshot.visible,

    // The layer registers its fast show/hide function here and it is applied to the current state
    // at once. The returned function unregisters it, but only if no newer one replaced it.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Opens the layer: show it on screen first (fast), then save and announce the open state.
    // Returns the new revision so the caller can later close exactly this opening.
    show: () => {
      const revision = snapshot.revision + 1;
      visualApplier?.(true);
      publish(Object.freeze({
        revision,
        visible: true,
      }));

      return revision;
    },

    // Adds a listener; the returned function removes it again.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// The global object with the two extra fields used to keep the controller.
type HistoryFilterHostControllerGlobal = typeof globalThis & {
  __rtx5HistoryFilterHostController?: HistoryFilterHostController;
  __rtx5HistoryFilterHostControllerVersion?: number;
};

const controllerGlobal = globalThis as HistoryFilterHostControllerGlobal;
const existing = controllerGlobal.__rtx5HistoryFilterHostController;

/**
 * The one controller the whole app uses. During development, a hot reload runs this file again; an
 * existing controller of the same version is reused so open layers and listeners are not lost.
 */
export const historyFilterHostController =
  existing
    && controllerGlobal.__rtx5HistoryFilterHostControllerVersion === HISTORY_FILTER_HOST_CONTROLLER_VERSION
    && typeof existing.show === 'function'
    && typeof existing.registerVisualApplier === 'function'
    ? existing
    : createHistoryFilterHostController();

// Store the controller and its version on the global object for the next reload.
controllerGlobal.__rtx5HistoryFilterHostController = historyFilterHostController;
controllerGlobal.__rtx5HistoryFilterHostControllerVersion = HISTORY_FILTER_HOST_CONTROLLER_VERSION;

/**
 * Opens the History Filter layer. Returns the new revision number.
 */
export function showHistoryFilterHost() {
  return historyFilterHostController.show();
}

/**
 * Closes the History Filter layer (optionally only if it is still the given opening).
 */
export function hideHistoryFilterHost(revision?: number) {
  return historyFilterHostController.hide(revision);
}

/**
 * True while the History Filter layer is open.
 */
export function isHistoryFilterHostVisible() {
  return historyFilterHostController.isVisible();
}

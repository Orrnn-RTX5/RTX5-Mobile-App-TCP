// =============================================================================
// FILE: quotesAddSymbolHostController.ts
//
// What this file does:
// Controls whether the "Add Symbol" screen (opened with the "+" button on the Quotes screen) is
// shown or hidden.
//
// Why it exists: the Add Symbol screen is drawn ahead of time and kept hidden on top of the Quotes
// screen ("pre-mounted"). Opening it only makes that hidden layer visible. This is much faster
// than creating a new window, and the live Quotes list underneath does not have to redraw.
//
// How it works:
// - A small store holds { revision, visible }. "revision" goes up on every show/hide, so an old
//   "hide" request can be told apart from a new one.
// - A "visual applier" is a function the screen registers. The controller calls it to show or hide
//   the layer directly on the native view, in the same moment as the tap, before React redraws.
// - Other code can subscribe to changes, or listen for "closed".
// - One controller is shared by the whole app. It is stored on the global object so that a hot
//   reload during development reuses the same one.
//
// Used by: the Quotes screen.
// =============================================================================

/**
 * Retained host controller for the Quotes '+' Add Symbol screen.
 *
 * Reveals a pre-mounted full-screen layer synchronously in the touch-down turn
 * without allocating a native Android Modal window or re-rendering the live
 * Quotes FlatList.
 */

/**
 * The current state: a counter that changes on every show/hide, and whether the screen is visible.
 */
export type QuotesAddSymbolHostSnapshot = Readonly<{
  revision: number;
  visible: boolean;
}>;

/**
 * A function that instantly shows (true) or hides (false) the pre-drawn layer.
 */
export type QuotesAddSymbolHostVisualApplier = (visible: boolean) => void;

/**
 * A function called after the Add Symbol screen was closed.
 */
export type QuotesAddSymbolHostCloseListener = () => void;

/**
 * Everything the controller can do: read the state, show, hide (optionally only if the revision
 * still matches), check visibility, listen for closing, register the visual applier, and subscribe
 * to changes.
 */
export type QuotesAddSymbolHostController = Readonly<{
  getSnapshot: () => QuotesAddSymbolHostSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  onClosed: (listener: QuotesAddSymbolHostCloseListener) => () => void;
  registerVisualApplier: (applier: QuotesAddSymbolHostVisualApplier) => () => void;
  show: () => number;
  subscribe: (listener: () => void) => () => void;
}>;

// The starting state: hidden, revision 0. Object.freeze makes it read-only.
const CLOSED: QuotesAddSymbolHostSnapshot = Object.freeze({
  revision: 0,
  visible: false,
});

// Version number of this controller's design. If the code changes in a way that is not compatible,
// raising it makes a hot reload create a new controller instead of reusing the old one.
const QUOTES_ADD_SYMBOL_HOST_CONTROLLER_VERSION = 1;

/**
 * Creates a new controller with its own state and listeners.
 */
export function createQuotesAddSymbolHostController(): QuotesAddSymbolHostController {
  // Who to tell when the state changes, and who to tell when the screen closes.
  const listeners = new Set<() => void>();
  const closeListeners = new Set<QuotesAddSymbolHostCloseListener>();

  // The registered show/hide function (none until the screen registers one).
  let visualApplier: QuotesAddSymbolHostVisualApplier | null = null;

  // The current state.
  let snapshot: QuotesAddSymbolHostSnapshot = CLOSED;

  // Saves a new state and tells every subscriber.
  const publish = (next: QuotesAddSymbolHostSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    // Returns the current state.
    getSnapshot: () => snapshot,

    // Hides the screen. Returns true only when it really closed it now.
    hide: (revision?: number) => {
      // The caller asked to hide a specific opening, but the screen was opened or closed again
      // since then: ignore this old request.
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      // Already hidden: make sure the layer is hidden on screen too, but report "nothing closed".
      if (!snapshot.visible) {
        visualApplier?.(false);
        return false;
      }

      // Hide the layer at once, save the new hidden state, then tell the "closed" listeners.
      visualApplier?.(false);
      publish(Object.freeze({
        revision: snapshot.revision + 1,
        visible: false,
      }));

      closeListeners.forEach((listener) => listener());

      return true;
    },

    // True while the Add Symbol screen is shown.
    isVisible: () => snapshot.visible,

    // Adds a "closed" listener and returns a function that removes it.
    onClosed: (listener) => {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },

    // The screen gives its show/hide function. It is applied right away so the layer matches the
    // current state. Returns a function that removes it (only if it is still the registered one).
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Shows the screen: shows the layer at once, saves the new visible state, and returns the new
    // revision (the caller can pass it to hide later).
    show: () => {
      const revision = snapshot.revision + 1;
      visualApplier?.(true);
      publish(Object.freeze({
        revision,
        visible: true,
      }));

      return revision;
    },

    // Adds a change listener and returns a function that removes it.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// The global object with two extra fields: the shared controller and its version.
type QuotesAddSymbolHostControllerGlobal = typeof globalThis & {
  __rtx5QuotesAddSymbolHostController?: QuotesAddSymbolHostController;
  __rtx5QuotesAddSymbolHostControllerVersion?: number;
};

// Look for a controller left by an earlier load of this file (after a hot reload).
const controllerGlobal = globalThis as QuotesAddSymbolHostControllerGlobal;
const existing = controllerGlobal.__rtx5QuotesAddSymbolHostController;

/**
 * The one shared controller. Reuse the existing one when it has the same version and looks valid;
 * otherwise create a new one.
 */
export const quotesAddSymbolHostController =
  existing
    && controllerGlobal.__rtx5QuotesAddSymbolHostControllerVersion === QUOTES_ADD_SYMBOL_HOST_CONTROLLER_VERSION
    && typeof existing.show === 'function'
    ? existing
    : createQuotesAddSymbolHostController();

// Store it on the global object for the next reload.
controllerGlobal.__rtx5QuotesAddSymbolHostController = quotesAddSymbolHostController;
controllerGlobal.__rtx5QuotesAddSymbolHostControllerVersion = QUOTES_ADD_SYMBOL_HOST_CONTROLLER_VERSION;

/**
 * Opens the Add Symbol screen and returns the new revision.
 */
export function showQuotesAddSymbolHost(): number {
  return quotesAddSymbolHostController.show();
}

/**
 * Closes the Add Symbol screen. With a revision, only closes it if nothing changed since that
 * opening.
 */
export function hideQuotesAddSymbolHost(revision?: number): boolean {
  return quotesAddSymbolHostController.hide(revision);
}

// =============================================================================
// FILE: chartConfigDestinationController.ts
//
// What this file does:
// Tracks which settings page is open on top of the chart's Preferences screen. Four rows of Chart
// Preferences open a page this way: Schema & Colors, Price source, Open order mode and Alerts.
// These pages are not normal routes: they live in fixed layers drawn by ChartConfigDestinationHost
// at the root of the app.
//
// Opening happens in two steps, so the user never sees a half-built page:
// 1. show: the page is built (mounted) behind the Preferences screen, still invisible.
// 2. revealMounted: once the page reports its first layout, its layer is made visible.
// Each open gets a new "revision" number, so a late message from an older open is ignored.
//
// Main pieces, in order:
// 1. The list of destinations and the types (snapshot = current state, controller = actions).
// 2. createChartConfigDestinationController: builds a controller with show, revealMounted, hide,
//    isVisible, subscribe and registerVisualApplier.
// 3. One shared controller, kept on the global object so a hot reload during development reuses
//    it.
// 4. Small exported helpers (show, hide, is visible).
//
// Used by the Chart Preferences screen (to open a page), the host (to draw the layers) and the
// chart screen (to close the page when needed).
// =============================================================================

/**
 * Sidebar-style retained destination controller for Chart Preferences
 * configuration rows (Schema & Colors, Price source, Open order mode, Alerts).
 *
 * Opens use a two-phase handoff: publish the destination so React can mount it
 * behind the current screen, then reveal its native layer only after the host
 * confirms that the destination has completed its first layout.
 */

// The four settings pages that open in a layer.
export const CHART_CONFIG_DESTINATIONS = [
  'schema-colors',
  'price-source',
  'open-order-mode',
  'alerts',
] as const;

// One of the four page names.
export type ChartConfigDestination = (typeof CHART_CONFIG_DESTINATIONS)[number];

/**
 * The current state: which page, whether it is built and laid out ("ready"), the open's revision
 * number, and whether a page is open at all ("visible").
 */
export type ChartConfigDestinationSnapshot = Readonly<{
  destination: ChartConfigDestination | null;
  ready: boolean;
  revision: number;
  visible: boolean;
}>;

/**
 * A function that shows one page layer on screen right away (or hides all with null). The host
 * registers it.
 */
export type ChartConfigDestinationVisualApplier = (
  destination: ChartConfigDestination | null,
) => void;

/**
 * Everything the controller can do.
 */
export type ChartConfigDestinationController = Readonly<{
  getSnapshot: () => ChartConfigDestinationSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  registerVisualApplier: (applier: ChartConfigDestinationVisualApplier) => () => void;
  revealMounted: (revision: number) => boolean;
  show: (destination: ChartConfigDestination) => number;
  subscribe: (listener: () => void) => () => void;
}>;

// The starting state: nothing open.
const CLOSED: ChartConfigDestinationSnapshot = Object.freeze({
  destination: null,
  ready: false,
  revision: 0,
  visible: false,
});

// Raise this number when the controller changes shape, so an old saved controller is not reused.
const CHART_CONFIG_CONTROLLER_VERSION = 2;

/**
 * Builds a new controller. The app uses the single shared one further below.
 */
export function createChartConfigDestinationController(): ChartConfigDestinationController {
  // Functions to call on every change, the host's "show this layer" function, and the current
  // state.
  const listeners = new Set<() => void>();
  let visualApplier: ChartConfigDestinationVisualApplier | null = null;
  let snapshot: ChartConfigDestinationSnapshot = CLOSED;

  // Stores a new state and tells every listener.
  const publish = (next: ChartConfigDestinationSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  // The controller object. Frozen so its functions cannot be replaced.
  return Object.freeze({
    // Returns the current state.
    getSnapshot: () => snapshot,

    // Closes the open page. With a revision, it only works for that exact open. Returns true when
    // a page was really closed.
    hide: (revision?: number) => {
      // A newer open replaced the one the caller means: do nothing.
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      // Nothing is open: still make sure all layers are hidden, but report no change.
      if (!snapshot.visible) {
        visualApplier?.(null);
        return false;
      }

      // Hide the layer at once, then publish the closed state with a new revision. The page name
      // is kept.
      visualApplier?.(null);
      publish(Object.freeze({
        destination: snapshot.destination,
        ready: false,
        revision: snapshot.revision + 1,
        visible: false,
      }));

      return true;
    },

    // True while a page is open.
    isVisible: () => snapshot.visible,

    // The host registers its "show this layer now" function here. It is called at once with the
    // current state (a layer is shown only if the page is open and ready). Returns a function that
    // removes it again.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible && snapshot.ready ? snapshot.destination : null);

      return () => {
        // Only remove it if no newer host has replaced it meanwhile.
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Called by the host when the built page has its first layout: make it visible.
    revealMounted: (revision) => {
      const current = snapshot;

      // Ignore the call when nothing is open, the page is already shown, the revision is old, or
      // there is no page.
      if (
        !current.visible
        || current.ready
        || current.revision !== revision
        || current.destination === null
      ) {
        return false;
      }

      // Show the layer at once, then mark the state as ready so the page can start its live
      // updates.
      // The destination tree is now committed and laid out. It is safe to
      // reveal this exact revision before activating its live subscriptions.
      visualApplier?.(current.destination);
      publish(Object.freeze({
        ...current,
        ready: true,
      }));

      return true;
    },

    // Opens a page: build it hidden and wait for its layout. Returns the new revision.
    show: (destination) => {
      const revision = snapshot.revision + 1;

      // Another page is on screen: hide it first.
      // Conceal a previously revealed destination before preparing another.
      // The new layer stays hidden until revealMounted() acknowledges layout.
      if (snapshot.ready) {
        visualApplier?.(null);
      }

      // Publish the new open (not ready yet), which makes the host build the page.
      publish(Object.freeze({
        destination,
        ready: false,
        revision,
        visible: true,
      }));

      return revision;
    },

    // Adds a listener and returns a function that removes it.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// The global object with two extra fields: the shared controller and its version number.
type ChartConfigControllerGlobal = typeof globalThis & {
  __rtx5ChartConfigDestinationController?: ChartConfigDestinationController;
  __rtx5ChartConfigDestinationControllerVersion?: number;
};

// A controller saved by an earlier load of this file, if any.
const controllerGlobal = globalThis as ChartConfigControllerGlobal;
const existing = controllerGlobal.__rtx5ChartConfigDestinationController;

// The one controller the whole app uses. During development the app reloads files without a
// restart; the saved controller is reused when its version matches and it has the needed
// functions, so an open page survives the reload.
export const chartConfigDestinationController =
  existing
    && controllerGlobal.__rtx5ChartConfigDestinationControllerVersion === CHART_CONFIG_CONTROLLER_VERSION
    && typeof existing.show === 'function'
    && typeof existing.revealMounted === 'function'
    && typeof existing.registerVisualApplier === 'function'
    ? existing
    : createChartConfigDestinationController();

// Save the controller and its version on the global object for the next reload.
controllerGlobal.__rtx5ChartConfigDestinationController = chartConfigDestinationController;
controllerGlobal.__rtx5ChartConfigDestinationControllerVersion = CHART_CONFIG_CONTROLLER_VERSION;

/**
 * Opens a settings page in its layer. Returns the revision of this open.
 */
export function showChartConfigDestination(destination: ChartConfigDestination) {
  return chartConfigDestinationController.show(destination);
}

/**
 * Closes the open settings page.
 */
export function hideChartConfigDestination(revision?: number) {
  return chartConfigDestinationController.hide(revision);
}

/**
 * True while a settings page is open.
 */
export function isChartConfigDestinationVisible() {
  return chartConfigDestinationController.isVisible();
}

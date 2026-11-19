// =============================================================================
// FILE: chartActionLaunchController.ts
//
// What this file does:
// Makes four heavy chart pages open instantly: Objects, Calculator, Analytics and Specification.
// The user opens them from the chart's "More" menu. Building the real page takes time, so on the
// tap the app first shows a light copy of the page (a "launch shell" that is always mounted and
// only hidden). Then it opens the real page behind it. When the real page has drawn itself, the
// cover is removed. The user sees no wait and no visible change.
//
// This file is the small "state machine" that tracks one such launch. Phases:
// - prepared: the shell knows the chart's symbol and is ready, but hidden.
// - launching: the shell is on screen (it covers the app).
// - covered: the real page has drawn itself, so the shell is hidden again.
// - hidden: nothing is shown.
// Each launch gets a new "revision" number, so old timers or old pages cannot hide a newer launch.
//
// Main pieces, in order:
// 1. Types: the four destinations, the phases, the snapshot (current state) and the controller.
// 2. createChartActionLaunchController: builds a controller with show, hide, complete,
//    markCovered, prepare, startNavigation and subscribe.
// 3. One shared controller for the whole app, kept on the global object so a hot reload during
//    development reuses it.
// 4. Small exported helpers that call the shared controller, plus two schedulers that wait for a
//    drawn frame before navigating or before removing the cover.
//
// Who uses it: the chart screen calls show and the navigation scheduler when a More item is
// tapped. ChartActionLaunchHost draws the shells and listens to this controller. Each real page
// calls scheduleChartActionLaunchCovered once it is on screen.
// =============================================================================

// Helpers that run code after the next drawn frame(s), and the helper that cleans a symbol name.
import { scheduleAfterVisualFrame, scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';
import { normalizeSymbol } from '../../domain/symbols';

/**
 * The pages that use the instant-open cover.
 */
export type ChartActionLaunchDestination =
  | 'objects'
  | 'calculator'
  | 'analytics'
  | 'specification'
  | 'indicators';

/**
 * Where a launch is right now (see the file header for the meaning of each phase).
 */
export type ChartActionLaunchPhase =
  | 'prepared'
  | 'launching'
  | 'covered'
  | 'hidden';

/**
 * The current state of the launch. "navigationStarted" is true once the real page was asked to
 * open. "visible" is true only while the cover is on screen. "revision" grows with every change of
 * launch, so callers can tell if they still own the current launch.
 */
export type ChartActionLaunchSnapshot = Readonly<{
  destination: ChartActionLaunchDestination;
  navigationStarted: boolean;
  phase: ChartActionLaunchPhase;
  revision: number;
  symbol: string;
  visible: boolean;
}>;

/**
 * A function that shows the cover of one destination on screen right away (or hides all covers
 * when given null). The host component registers it.
 */
export type ChartActionLaunchVisualApplier = (
  destination: ChartActionLaunchDestination | null,
) => void;

/**
 * Everything the controller can do. Functions that take a revision do nothing (and return false)
 * when that revision is no longer the current one.
 */
export type ChartActionLaunchController = Readonly<{
  complete: (destination: ChartActionLaunchDestination, revision?: number) => boolean;
  getSnapshot: () => ChartActionLaunchSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  markCovered: (destination: ChartActionLaunchDestination, revision?: number) => boolean;
  prepare: (symbol: string) => void;
  registerVisualApplier: (applier: ChartActionLaunchVisualApplier) => () => void;
  show: (destination: ChartActionLaunchDestination, symbol: string) => number;
  startNavigation: (revision: number) => boolean;
  subscribe: (listener: () => void) => () => void;
}>;

// Safety limit: if the real page never reports that it is drawn, hide the cover after 5 seconds so
// the user is never stuck behind it.
const CHART_ACTION_LAUNCH_FALLBACK_MS = 5_000;

// Builds a frozen (read-only) snapshot. The cover counts as visible only in the "launching" phase.
// An empty symbol becomes EURUSD.
const createSnapshot = (
  phase: ChartActionLaunchPhase,
  destination: ChartActionLaunchDestination,
  symbol: string,
  navigationStarted: boolean,
  revision: number,
): ChartActionLaunchSnapshot => Object.freeze({
  destination,
  navigationStarted,
  phase,
  revision,
  symbol: normalizeSymbol(symbol || 'EURUSD'),
  visible: phase === 'launching',
});

// Builds a new controller. The app normally uses the single shared one further below; tests build
// their own.
/**
 * Retained visual handoff for the four heavy Chart More destinations.
 * show() reveals an already-mounted lightweight screen before React constructs
 * the real route; the route removes that cover only after its own body paints.
 */
export function createChartActionLaunchController(
  initialSymbol = 'EURUSD',
): ChartActionLaunchController {
  // Functions to call whenever the snapshot changes (React components subscribe here).
  const listeners = new Set<() => void>();

  // The 5-second safety timer, the current snapshot (start: hidden) and the registered visual
  // applier.
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let snapshot = createSnapshot('hidden', 'objects', initialSymbol, false, 0);
  let visualApplier: ChartActionLaunchVisualApplier | null = null;

  // Stops the safety timer if it is running.
  const clearFallbackTimer = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  // Stores a new snapshot and tells every listener about it.
  const publish = (nextSnapshot: ChartActionLaunchSnapshot) => {
    snapshot = nextSnapshot;
    listeners.forEach((listener) => listener());
  };

  // Hides the cover and moves to the "hidden" phase with a new revision. Returns false when it was
  // already hidden (nothing changed).
  const reset = (revision = snapshot.revision + 1) => {
    const alreadyHidden = snapshot.phase === 'hidden';
    clearFallbackTimer();

    // The cover is on screen: take it off screen right away, before React updates.
    if (snapshot.visible) {
      visualApplier?.(null);
    }

    // Nothing to publish when the launch was already hidden.
    if (alreadyHidden) {
      return false;
    }

    // Publish the hidden state, keeping the last destination and symbol.
    publish(createSnapshot(
      'hidden',
      snapshot.destination,
      snapshot.symbol,
      false,
      revision,
    ));

    return true;
  };

  // The controller object. Frozen so its functions cannot be replaced.
  return Object.freeze({
    // Ends the launch for one destination. Ignored when another destination is shown, when nothing
    // is shown, or when the revision is old.
    complete: (destination, revision) => {
      if (
        snapshot.destination !== destination
        || snapshot.phase === 'hidden'
        || (revision !== undefined && snapshot.revision !== revision)
      ) {
        return false;
      }

      return reset();
    },

    // Returns the current state.
    getSnapshot: () => snapshot,

    // Hides the cover (for example when the user goes back, or navigation failed). With a
    // revision, it only works if that launch is still the current one.
    hide: (revision) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      return reset();
    },

    // True while a cover is on screen.
    isVisible: () => snapshot.visible,

    // Called when the real page has drawn itself on top: the cover is no longer needed.
    markCovered: (destination, revision) => {
      // Ignore the call when it is for another destination, for an old launch, or when no launch
      // is running.
      if (
        snapshot.destination !== destination
        || (revision !== undefined && snapshot.revision !== revision)
        || (snapshot.phase !== 'launching' && snapshot.phase !== 'covered')
      ) {
        return false;
      }

      // Stop the safety timer and take the cover off screen right away.
      clearFallbackTimer();
      visualApplier?.(null);

      // Move to "covered" only once. Navigation is marked as started because the real page is
      // open.
      if (snapshot.phase !== 'covered') {
        publish(createSnapshot(
          'covered',
          snapshot.destination,
          snapshot.symbol,
          true,
          snapshot.revision,
        ));
      }

      return true;
    },

    // Gets the shell ready for the chart's current symbol before any tap, so the first frame after
    // a tap already shows the right symbol.
    prepare: (symbol) => {
      const normalizedSymbol = normalizeSymbol(symbol || 'EURUSD');

      // A launch is on screen, or the symbol did not change: leave everything as it is.
      // A chart refresh must never tear down an in-flight visual handoff. show()
      // owns the launch symbol and a later chart effect can prepare the next
      // symbol after the current route has covered or hidden this shell.
      if (snapshot.visible || snapshot.symbol === normalizedSymbol) {
        return;
      }

      // Store the new symbol in the "prepared" phase with a new revision.
      clearFallbackTimer();
      publish(createSnapshot(
        'prepared',
        snapshot.destination,
        normalizedSymbol,
        false,
        snapshot.revision + 1,
      ));
    },

    // The host registers its "show this cover now" function here. It is called at once with the
    // current state, so a host that mounts late still shows the right cover. Returns a function
    // that removes it again.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible ? snapshot.destination : null);

      return () => {
        // Only remove it if no newer host has replaced it meanwhile.
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Called on the tap: shows the cover for a destination and starts a new launch. Returns the
    // new revision, which the caller passes to the real page.
    show: (destination, symbol) => {
      clearFallbackTimer();

      // Every tap starts a new launch with its own revision.
      const revision = snapshot.revision + 1;

      // Use the given symbol, or the prepared one, or EURUSD as a last choice.
      const normalizedSymbol = normalizeSymbol(symbol || snapshot.symbol || 'EURUSD');

      // This synchronous visual write is deliberately before the React publish.
      visualApplier?.(destination);
      publish(createSnapshot(
        'launching',
        destination,
        normalizedSymbol,
        false,
        revision,
      ));

      // Start the 5-second safety timer for this launch.
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;

        // The same launch is still waiting for its real page: give up and hide the cover.
        if (snapshot.phase === 'launching' && snapshot.revision === revision) {
          visualApplier?.(null);

          // Publish the hidden state with a new revision, so a late real page cannot act on this
          // launch.
          publish(createSnapshot(
            'hidden',
            snapshot.destination,
            snapshot.symbol,
            false,
            revision + 1,
          ));
        }
      }, CHART_ACTION_LAUNCH_FALLBACK_MS);

      return revision;
    },

    // Marks that the real page is being opened. Returns false (so the caller does not navigate)
    // when the launch was hidden or replaced, or navigation already started.
    startNavigation: (revision) => {
      if (
        snapshot.phase !== 'launching'
        || snapshot.revision !== revision
        || snapshot.navigationStarted
      ) {
        return false;
      }

      // Same launch, now with navigation started.
      publish(createSnapshot(
        'launching',
        snapshot.destination,
        snapshot.symbol,
        true,
        revision,
      ));

      return true;
    },

    // Adds a listener and returns a function that removes it.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// The global object with two extra fields: the shared controller and its version number.
type ChartActionLaunchControllerGlobal = typeof globalThis & {
  __rtx5ChartActionLaunchController?: ChartActionLaunchController;
  __rtx5ChartActionLaunchControllerVersion?: number;
};

// Raise this number when the controller changes shape, so an old saved controller is not reused.
const CHART_ACTION_LAUNCH_CONTROLLER_VERSION = 6;
const controllerGlobal = globalThis as ChartActionLaunchControllerGlobal;
const existingController = controllerGlobal.__rtx5ChartActionLaunchController;

// The one controller the whole app uses. During development the app reloads files without a
// restart; reusing the controller saved on the global object keeps a running launch alive. A saved
// controller is reused only if its version matches and it has the newer functions.
export const chartActionLaunchController =
  existingController
    && controllerGlobal.__rtx5ChartActionLaunchControllerVersion === CHART_ACTION_LAUNCH_CONTROLLER_VERSION
    && typeof existingController.prepare === 'function'
    && typeof existingController.markCovered === 'function'
    && typeof existingController.registerVisualApplier === 'function'
    ? existingController
    : createChartActionLaunchController();

// Save the controller and its version on the global object for the next reload.
controllerGlobal.__rtx5ChartActionLaunchController = chartActionLaunchController;
controllerGlobal.__rtx5ChartActionLaunchControllerVersion = CHART_ACTION_LAUNCH_CONTROLLER_VERSION;

/**
 * Ends the launch of a destination on the shared controller.
 */
export function completeChartActionLaunch(
  destination: ChartActionLaunchDestination,
  revision?: number,
) {
  return chartActionLaunchController.complete(destination, revision);
}

/**
 * Hides the cover on the shared controller (for example when opening the real page failed).
 */
export function hideChartActionLaunch(revision?: number) {
  return chartActionLaunchController.hide(revision);
}

/**
 * Tells the shared controller that the real page is now drawn on top of the cover.
 */
export function markChartActionLaunchCovered(
  destination: ChartActionLaunchDestination,
  revision?: number,
) {
  return chartActionLaunchController.markCovered(destination, revision);
}

/**
 * Gets the hidden shells ready for the chart's symbol. The chart screen calls it when its symbol
 * changes.
 */
export function prepareChartActionLaunch(symbol: string) {
  chartActionLaunchController.prepare(symbol);
}

/**
 * Shows the cover for a destination on the tap and returns the launch revision.
 */
export function showChartActionLaunch(
  destination: ChartActionLaunchDestination,
  symbol: string,
) {
  return chartActionLaunchController.show(destination, symbol);
}

/**
 * Opens the real page one drawn frame after the tap, so the cover is surely on screen first. The
 * action runs only if this launch is still current. Returns a cancel function.
 */
export function scheduleChartActionLaunchNavigation(
  revision: number,
  action: () => void,
) {
  // Navigate only when the controller agrees that this launch is current and not yet started.
  const runIfCurrent = () => {
    if (chartActionLaunchController.startNavigation(revision)) {
      action();
    }
  };

  // The retained cover must receive one frame before router construction can
  // evaluate a heavy calculator/analytics tree or wait on drawing sync.
  return scheduleAfterVisualFrame(runIfCurrent);
}

/**
 * The revision of the cover shown right now for this destination, or undefined when none is
 * shown. A page opened without route parameters (Indicators) reads it when it mounts, because its
 * route is pushed while its own cover is still on screen.
 */
export function getVisibleChartActionLaunchRevision(
  destination: ChartActionLaunchDestination,
): number | undefined {
  const snapshot = chartActionLaunchController.getSnapshot();
  return snapshot.visible && snapshot.destination === destination ? snapshot.revision : undefined;
}

/**
 * Called by each real page once it is mounted. After two drawn frames it removes the cover,
 * because by then the real page is surely visible underneath.
 */
export function scheduleChartActionLaunchCovered(
  destination: ChartActionLaunchDestination,
  revision?: number,
) {
  // Direct/older route instances do not own an active retained cover. Requiring
  // the explicit route revision prevents one from hiding a newer launch.
  if (typeof revision !== 'number' || !Number.isFinite(revision)) {
    return;
  }

  // Read the current launch state.
  const snapshot = chartActionLaunchController.getSnapshot();
  const expectedRevision = revision;

  // No cover is shown, or it belongs to another page or to a newer launch: do nothing.
  if (
    !snapshot.visible
    || snapshot.destination !== destination
    || snapshot.revision !== expectedRevision
  ) {
    return;
  }

  // After two frames, mark the launch as covered (the controller checks the revision again).
  const markIfCurrent = () => {
    markChartActionLaunchCovered(destination, expectedRevision);
  };

  return scheduleAfterVisualFrames(markIfCurrent);
}

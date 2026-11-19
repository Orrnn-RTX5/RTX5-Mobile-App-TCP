// =============================================================================
// FILE: chartTimeframePickerController.ts
//
// Open / closed switch for the timeframe picker on the Chart screen. A timeframe is the time each
// candle covers (1 minute, 1 hour, 1 day...). The user taps the timeframe in the chart toolbar and
// a small panel of timeframes appears. The panel is always mounted but hidden. To open it fast,
// this controller first shows the native view directly (no React redraw), and only then tells
// React that it is open. That way the big Chart screen does not have to redraw before the panel
// appears. Main pieces, in order:
// - Types for the "show / hide now" function, the state and the controller.
// - createChartTimeframePickerController: builds a controller.
// - One shared controller, saved on the global object so it survives hot reload.
// - Helper functions and the useChartTimeframePickerVisible hook.
// Used by ChartScreen.native.tsx, components/ChartTimeframePickerSheet.tsx, and the Schema &
// Colors settings screen (which makes its own controller).
// =============================================================================

// useSyncExternalStore = reads a value that lives outside React and redraws when it changes.
/**
 * Coordinates the chart timeframe picker so a toolbar tap can paint the
 * retained overlay immediately without reconciling the giant ChartScreen tree.
 *
 * Pattern matches fast-tab / retained ActionSheet hosts:
 * 1. register a native applier that setNativeProps opacity/pointerEvents
 * 2. show/hide flips native layers first, then notifies React subscribers
 */
import { useSyncExternalStore } from 'react';

/**
 * A function from the panel view that shows or hides the native view at once.
 */
export type ChartTimeframePickerApplier = (visible: boolean) => void;

// Current state: open or not, and a number that goes up on each change.
type ChartTimeframePickerSnapshot = Readonly<{
  visible: boolean;
  revision: number;
}>;

/**
 * Everything the controller can do, plus its version number.
 */
export type ChartTimeframePickerController = {
  version: number;
  getSnapshot: () => ChartTimeframePickerSnapshot;
  subscribe: (listener: () => void) => () => void;
  show: () => number;
  hide: (revision?: number) => void;
  registerApplier: (applier: ChartTimeframePickerApplier) => () => void;
};

// Raise this when the controller changes, so an old copy kept from a hot reload is replaced.
const CONTROLLER_VERSION = 1;

// Shape of the global object with the saved controller.
type ChartTimeframePickerGlobal = typeof globalThis & {
  __rtx5ChartTimeframePickerController?: ChartTimeframePickerController;
};

/**
 * Builds a new timeframe picker controller. It keeps the listeners (React parts that read the
 * state), the appliers (native show / hide functions) and the current state.
 */
export function createChartTimeframePickerController(): ChartTimeframePickerController {
  const listeners = new Set<() => void>();
  const appliers = new Set<ChartTimeframePickerApplier>();
  let snapshot: ChartTimeframePickerSnapshot = Object.freeze({
    visible: false,
    revision: 0,
  });

  // Saves the new state and, unless told not to, tells every listener.
  const publish = (visible: boolean, revision: number, notifySubscribers = true) => {
    snapshot = Object.freeze({ visible, revision });
    if (notifySubscribers) {
      listeners.forEach((listener) => listener());
    }
  };

  // Shows or hides every registered native view right away.
  const applyNative = (visible: boolean) => {
    appliers.forEach((applier) => applier(visible));
  };

  return {
    version: CONTROLLER_VERSION,

    // Returns the current state.
    getSnapshot: () => snapshot,

    // Adds a listener; the returned function removes it.
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },

    // Opens the panel and returns the new revision number, so the caller can later close exactly
    // this opening.
    show: () => {
      const revision = snapshot.revision + 1;

      // Native reveal first so the first paint never waits on ChartScreen.
      applyNative(true);
      publish(true, revision);

      return revision;
    },

    // Closes the panel.
    hide: (revision?: number) => {
      // The caller wants to close an older opening, but the panel changed since then: ignore it.
      if (revision !== undefined && snapshot.revision !== revision) {
        return;
      }

      // Already closed and no specific opening was named: nothing to do.
      if (!snapshot.visible && revision === undefined) {
        return;
      }

      // Hide the native view first, then update the state.
      const nextRevision = snapshot.revision + 1;
      applyNative(false);
      publish(false, nextRevision);
    },

    // The panel view registers its "show / hide now" function. It runs once at once so the view
    // matches the current state; the returned function removes it.
    registerApplier: (applier: ChartTimeframePickerApplier) => {
      appliers.add(applier);
      applier(snapshot.visible);

      return () => {
        appliers.delete(applier);
      };
    },
  };
}

// Reuse a controller saved by an earlier load of this file (hot reload during development), but
// only if it has the same version and the expected functions.
const controllerGlobal = globalThis as ChartTimeframePickerGlobal;
const existingController = controllerGlobal.__rtx5ChartTimeframePickerController;

/**
 * The one shared timeframe picker controller for the Chart screen.
 */
export const chartTimeframePickerController =
  existingController
    && existingController.version === CONTROLLER_VERSION
    && typeof existingController.show === 'function'
    && typeof existingController.hide === 'function'
    && typeof existingController.registerApplier === 'function'
    ? existingController
    : createChartTimeframePickerController();

// Save it on the global object for the next hot reload.
controllerGlobal.__rtx5ChartTimeframePickerController = chartTimeframePickerController;

/**
 * Opens the Chart screen's timeframe picker. Returns the revision number of this opening.
 */
export function showChartTimeframePicker() {
  return chartTimeframePickerController.show();
}

/**
 * Closes the Chart screen's timeframe picker (only a specific opening, if a revision is given).
 */
export function hideChartTimeframePicker(revision?: number) {
  chartTimeframePickerController.hide(revision);
}

/**
 * Registers a native "show / hide now" function with the shared controller.
 */
export function registerChartTimeframePickerApplier(applier: ChartTimeframePickerApplier) {
  return chartTimeframePickerController.registerApplier(applier);
}

/**
 * React hook: true while the timeframe picker is open; the component redraws when it changes. Uses
 * the shared controller unless another one is passed in.
 */
export function useChartTimeframePickerVisible(
  controller: ChartTimeframePickerController = chartTimeframePickerController,
) {
  return useSyncExternalStore(
    controller.subscribe,
    () => controller.getSnapshot().visible,
    () => controller.getSnapshot().visible,
  );
}

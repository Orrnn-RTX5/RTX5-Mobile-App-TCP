// =============================================================================
// FILE: src/features/trade/tradePositionActionHostController.ts
//
// WHAT THIS FILE DOES (in simple words):
// External pub/sub state controller for `TradePositionActionHost`, allowing any
// screen (Trade tab, Chart, or action sheets) to open or hide the Close, Close
// By, or Modify Position overlay immediately in the same JS turn.
//
// HOW IT WORKS:
// - Holds an immutable snapshot (`visible`, `destination`, `positionId`,
//   `protectionLevel`, and monotonic `revision`) and notifies React subscribers.
// - Invokes a registered native visual applier first before publishing React
//   state so the overlay appears/hides with minimal frame latency.
// - Stores the singleton controller on `globalThis` with a version tag so
//   Metro Fast Refresh preserves continuity unless the contract version changes.
// =============================================================================

/**
 * Chart-options-class retained host for trade position actions:
 * Close position / Close By / Modify position.
 *
 * Open flips a pre-mounted layer in the same JS turn (no router.push first paint).
 * Back only hides the host so return to Trade stays lag-free.
 */

// Supported position action panels hosted inside the instant overlay.
export type TradePositionActionDestination = 'close' | 'close-by' | 'modify';

// Immutable snapshot exposed to React via external-store subscription.
export type TradePositionActionHostSnapshot = Readonly<{
  revision: number;
  visible: boolean;
  destination: TradePositionActionDestination | null;
  positionId: string | null;
  protectionLevel: 'tp' | 'sl' | null;
}>;

// Direct native-layer visibility callback registered by `TradePositionActionHost`.
export type TradePositionActionHostVisualApplier = (visible: boolean) => void;

// Public controller API used to show, hide, and observe the retained overlay host.
export type TradePositionActionHostController = Readonly<{
  getSnapshot: () => TradePositionActionHostSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  registerVisualApplier: (applier: TradePositionActionHostVisualApplier) => () => void;
  show: (destination: TradePositionActionDestination, positionId: string, protectionLevel?: 'tp' | 'sl') => number;
  subscribe: (listener: () => void) => () => void;
}>;

// Initial hidden snapshot before any position action has been triggered.
const CLOSED: TradePositionActionHostSnapshot = Object.freeze({
  revision: 0,
  visible: false,
  destination: null,
  positionId: null,
  protectionLevel: null,
});

// Bump when the controller interface changes so hot-reloaded globals are replaced cleanly.
const TRADE_POSITION_ACTION_HOST_CONTROLLER_VERSION = 2;

// Factory creating an isolated host controller instance (also useful in unit tests).
export function createTradePositionActionHostController(): TradePositionActionHostController {
  const listeners = new Set<() => void>();
  let visualApplier: TradePositionActionHostVisualApplier | null = null;
  let snapshot: TradePositionActionHostSnapshot = CLOSED;

  // Replaces the current snapshot and notifies all subscribed UI listeners.
  const publish = (next: TradePositionActionHostSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    getSnapshot: () => snapshot,

    // Hides the overlay if visible (optionally guarding with a matching revision token).
    hide: (revision?: number) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      if (!snapshot.visible) {
        visualApplier?.(false);
        return false;
      }

      visualApplier?.(false);
      publish(Object.freeze({
        revision: snapshot.revision + 1,
        visible: false,
        destination: snapshot.destination,
        positionId: snapshot.positionId,
        protectionLevel: snapshot.protectionLevel,
      }));

      return true;
    },

    isVisible: () => snapshot.visible,

    // Attaches the native visibility writer and syncs it immediately with current visibility.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Opens the requested destination panel for `positionId` and returns the new revision ID.
    show: (destination, positionId, protectionLevel) => {
      const nextId = String(positionId ?? '').trim();
      if (!nextId) {
        return snapshot.revision;
      }

      const revision = snapshot.revision + 1;

      // Native visibility first — same ordering as ChartSettingsHost.
      visualApplier?.(true);
      publish(Object.freeze({
        revision,
        visible: true,
        destination,
        positionId: nextId,
        protectionLevel: destination === 'modify' && (protectionLevel === 'tp' || protectionLevel === 'sl') ? protectionLevel : null,
      }));

      return revision;
    },

    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// Global singleton container preserving one controller across Metro Fast Refresh reloads.
type TradePositionActionHostControllerGlobal = typeof globalThis & {
  __rtx5TradePositionActionHostController?: TradePositionActionHostController;
  __rtx5TradePositionActionHostControllerVersion?: number;
};

const controllerGlobal = globalThis as TradePositionActionHostControllerGlobal;
const existing = controllerGlobal.__rtx5TradePositionActionHostController;

export const tradePositionActionHostController =
  existing
    && controllerGlobal.__rtx5TradePositionActionHostControllerVersion === TRADE_POSITION_ACTION_HOST_CONTROLLER_VERSION
    && typeof existing.show === 'function'
    && typeof existing.registerVisualApplier === 'function'
    ? existing
    : createTradePositionActionHostController();

controllerGlobal.__rtx5TradePositionActionHostController = tradePositionActionHostController;
controllerGlobal.__rtx5TradePositionActionHostControllerVersion = TRADE_POSITION_ACTION_HOST_CONTROLLER_VERSION;

// Convenience helper to open Close, Close By, or Modify for a position in the shared overlay host.
export function showTradePositionAction(
  destination: TradePositionActionDestination,
  positionId: string,
  protectionLevel?: 'tp' | 'sl',
) {
  return tradePositionActionHostController.show(destination, positionId, protectionLevel);
}

// Convenience helper to dismiss the shared position action overlay host.
export function hideTradePositionActionHost(revision?: number) {
  return tradePositionActionHostController.hide(revision);
}

// Convenience helper to check whether the position action overlay is currently open.
export function isTradePositionActionHostVisible() {
  return tradePositionActionHostController.isVisible();
}

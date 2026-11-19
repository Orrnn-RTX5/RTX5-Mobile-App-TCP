// =============================================================================
// FILE: src/features/settings/brokerDetailLaunchController.ts
//
// WHAT THIS FILE DOES (in simple words):
// Coordinates the instant "launch cover" for the Broker Detail screen. When a
// user taps a broker row, this tiny state store tells BrokerDetailLaunchHost
// which broker to preview and when to show/hide the cover while the full
// BrokerDetailScreen route mounts underneath.
//
// HOW IT WORKS:
// - Stores a frozen snapshot (`visible`, `navigationStarted`, `selection`, and
//   `revision`) on `globalThis` so hot-reloads or split chunks share one single
//   controller instance.
// - Uses a monotonically increasing `revision` number and a 5-second fallback
//   auto-hide timer so delayed callbacks from older taps can never hide a new
//   launch or strand the cover permanently on screen.
// - Provides helper functions to normalize broker selection data, start
//   navigation after visual frames, and hide the cover once the real screen paints.
//
// WORDS USED:
// - Snapshot: An immutable read-only object representing the current state,
//   compatible with React's useSyncExternalStore.
// - Visual applier: A callback registered by the host View to flip native
//   opacity immediately via setNativeProps without waiting on React.
// =============================================================================

import { scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';

/**
 * Controls the short handoff from a broker row to the full broker login route.
 * The preview contains only the live directory fields already shown to the user;
 * credentials and network responses never enter this global snapshot.
 */

// Types for the selected broker metadata, directory records, immutable snapshot, and controller API.
export type BrokerDetailLaunchSelection = Readonly<{
  brokerId: string;
  brokerName: string;
  brokerServer: string;
  brokerServerUrl: string;
  brokerLogoUrl: string;
  brokerDomain: string;
}>;

export type BrokerDetailLaunchDirectoryRecord = Readonly<{
  brokerId: string;
  name: string;
  server: string;
  serverUrl: string;
  logoUrl: string;
  domain?: string;
}>;

export type BrokerDetailLaunchSnapshot = Readonly<{
  visible: boolean;
  navigationStarted: boolean;
  selection: BrokerDetailLaunchSelection;

  /** Changes on every launch so delayed work from an older tap is ignored. */
  revision: number;
}>;

export type BrokerDetailLaunchVisualApplier = (visible: boolean) => void;

export type BrokerDetailLaunchController = Readonly<{
  complete: () => boolean;
  getSnapshot: () => BrokerDetailLaunchSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  markCovered: () => boolean;
  prepare: (selection: BrokerDetailLaunchSelection) => void;
  registerVisualApplier: (applier: BrokerDetailLaunchVisualApplier) => () => void;
  show: (selection: BrokerDetailLaunchSelection) => number;
  startNavigation: (revision: number) => boolean;
  subscribe: (listener: () => void) => () => void;
}>;

// Maximum time the launch cover may stay visible if route navigation stalls, plus global singleton version.
const BROKER_DETAIL_LAUNCH_FALLBACK_MS = 5_000;
const BROKER_DETAIL_LAUNCH_CONTROLLER_VERSION = 3;

// Placeholder selection used before any broker has been prepared or tapped.
const EMPTY_BROKER_DETAIL_SELECTION: BrokerDetailLaunchSelection = Object.freeze({
  brokerId: '',
  brokerName: 'Broker',
  brokerServer: 'Server',
  brokerServerUrl: '',
  brokerLogoUrl: '',
  brokerDomain: '',
});

// Safely trims an optional string to avoid null/undefined errors.
const clean = (value: string | undefined) => String(value ?? '').trim();

// Strips raw IP/port suffixes like "(1.2.3.4:443)" so users see a friendly server label instead of a raw address.
const cleanServerLabel = (value: string | undefined, fallback: string) => {
  const cleaned = clean(value)
    .replace(/\s*\((?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\)\s*/g, '')
    .replace(/\s*\([^)]*:\d+\)\s*/g, '')
    .trim();

  if (
    !cleaned
    || /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(cleaned)
    || /^[a-z0-9.-]+\.[a-z]{2,}:\d+$/i.test(cleaned)
  ) {
    return fallback;
  }

  return cleaned;
};

/** Normalizes route/directory values while preserving the live broker identity. */
export function normalizeBrokerDetailLaunchSelection(
  selection: Partial<BrokerDetailLaunchSelection>,
): BrokerDetailLaunchSelection {
  const brokerId = clean(selection.brokerId);
  const brokerName = clean(selection.brokerName) || brokerId || 'Broker';

  return Object.freeze({
    brokerId,
    brokerName,
    brokerServer: cleanServerLabel(selection.brokerServer, brokerName || brokerId || 'Server'),
    brokerServerUrl: clean(selection.brokerServerUrl),
    brokerLogoUrl: clean(selection.brokerLogoUrl),
    brokerDomain: clean(selection.brokerDomain),
  });
}

/** Converts a lightweight/live directory row into the stable route contract. */
export function toBrokerDetailLaunchSelection(
  broker: BrokerDetailLaunchDirectoryRecord,
): BrokerDetailLaunchSelection {
  return normalizeBrokerDetailLaunchSelection({
    brokerId: broker.brokerId,
    brokerName: broker.name,
    brokerServer: broker.server,
    brokerServerUrl: broker.serverUrl,
    brokerLogoUrl: broker.logoUrl,
    brokerDomain: broker.domain,
  });
}

// Field-by-field comparison so repeated prepare/show calls with identical broker data skip redundant updates.
const sameSelection = (
  left: BrokerDetailLaunchSelection,
  right: BrokerDetailLaunchSelection,
) => (
  left.brokerId === right.brokerId
  && left.brokerName === right.brokerName
  && left.brokerServer === right.brokerServer
  && left.brokerServerUrl === right.brokerServerUrl
  && left.brokerLogoUrl === right.brokerLogoUrl
  && left.brokerDomain === right.brokerDomain
);

// Creates a frozen state snapshot consumed by React subscribers.
const createSnapshot = (
  visible: boolean,
  navigationStarted: boolean,
  selection: BrokerDetailLaunchSelection,
  revision: number,
): BrokerDetailLaunchSnapshot => Object.freeze({
  visible,
  navigationStarted,
  selection,
  revision,
});

// Factory creating an isolated BrokerDetailLaunchController instance (also used in unit tests).
export function createBrokerDetailLaunchController(
  initialSelection: BrokerDetailLaunchSelection = EMPTY_BROKER_DETAIL_SELECTION,
): BrokerDetailLaunchController {
  const listeners = new Set<() => void>();
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let visualApplier: BrokerDetailLaunchVisualApplier | null = null;
  let snapshot = createSnapshot(
    false,
    false,
    normalizeBrokerDetailLaunchSelection(initialSelection),
    0,
  );

  // Cancels any pending safety auto-hide delay timer.
  const clearFallbackTimer = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  // Saves the new frozen snapshot and wakes up all subscribed components.
  const publish = (nextSnapshot: BrokerDetailLaunchSnapshot) => {
    snapshot = nextSnapshot;
    listeners.forEach((listener) => listener());
  };

  // Immediately hides the launch cover natively and publishes the closed snapshot if it was visible.
  const hideCurrent = () => {
    clearFallbackTimer();
    visualApplier?.(false);

    if (!snapshot.visible) {
      return false;
    }

    publish(createSnapshot(false, false, snapshot.selection, snapshot.revision + 1));

    return true;
  };

  return Object.freeze({
    // Marks the launch handoff complete and removes the preview cover.
    complete: hideCurrent,

    // Returns the latest immutable launch snapshot.
    getSnapshot: () => snapshot,

    // Hides the cover; ignores stale calls whose revision does not match the current launch.
    hide: (revision) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      return hideCurrent();
    },

    // Returns true while the launch preview cover is currently displayed.
    isVisible: () => snapshot.visible,

    // The full route has painted, so the lightweight layer can be removed.
    markCovered: hideCurrent,

    // Pre-populates the hidden cover with a broker's identity before a tap happens.
    prepare: (selection) => {
      const normalized = normalizeBrokerDetailLaunchSelection(selection);
      if (!snapshot.visible && sameSelection(snapshot.selection, normalized)) {
        return;
      }

      clearFallbackTimer();
      if (snapshot.visible) {
        visualApplier?.(false);
      }

      publish(createSnapshot(false, false, normalized, snapshot.revision + 1));
    },

    // Hooks up the host view's immediate native-opacity toggle and syncs current visibility.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Reveals the launch cover for the chosen broker and arms a 5-second safety auto-hide timer.
    show: (selection) => {
      clearFallbackTimer();
      const normalized = normalizeBrokerDetailLaunchSelection(selection);
      const preparedSelection = sameSelection(snapshot.selection, normalized)
        ? snapshot.selection
        : normalized;

      const revision = snapshot.revision + 1;

      // Publish the live broker first, then reveal the already-mounted layer.
      publish(createSnapshot(true, false, preparedSelection, revision));
      visualApplier?.(true);

      // Safety: never leave the preview above the app if navigation fails.
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (snapshot.visible && snapshot.revision === revision) {
          visualApplier?.(false);
          publish(createSnapshot(false, false, snapshot.selection, revision + 1));
        }
      }, BROKER_DETAIL_LAUNCH_FALLBACK_MS);

      return revision;
    },

    // Single-flight flag marking that route navigation has started for this revision.
    startNavigation: (revision) => {
      if (
        !snapshot.visible
        || snapshot.revision !== revision
        || snapshot.navigationStarted
      ) {
        return false;
      }

      publish(createSnapshot(true, true, snapshot.selection, revision));
      return true;
    },

    // Subscribes a listener for snapshot updates and returns an unsubscribe cleanup function.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// Type augmentation for caching the shared controller singleton on globalThis across Fast Refresh reloads.
type BrokerDetailLaunchControllerGlobal = typeof globalThis & {
  __rtx5BrokerDetailLaunchController?: BrokerDetailLaunchController;
  __rtx5BrokerDetailLaunchControllerVersion?: number;
};

// Reuse the existing global controller when its version and required methods match.
const controllerGlobal = globalThis as BrokerDetailLaunchControllerGlobal;
const existingController = controllerGlobal.__rtx5BrokerDetailLaunchController;

export const brokerDetailLaunchController =
  existingController
    && controllerGlobal.__rtx5BrokerDetailLaunchControllerVersion === BROKER_DETAIL_LAUNCH_CONTROLLER_VERSION
    && typeof existingController.prepare === 'function'
    && typeof existingController.markCovered === 'function'
    && typeof existingController.registerVisualApplier === 'function'
    ? existingController
    : createBrokerDetailLaunchController();

controllerGlobal.__rtx5BrokerDetailLaunchController = brokerDetailLaunchController;
controllerGlobal.__rtx5BrokerDetailLaunchControllerVersion = BROKER_DETAIL_LAUNCH_CONTROLLER_VERSION;

// Convenience helper wrappers around the singleton controller used by broker screens and hosts.
export function completeBrokerDetailLaunch() {
  return brokerDetailLaunchController.complete();
}

export function hideBrokerDetailLaunch(revision?: number) {
  return brokerDetailLaunchController.hide(revision);
}

export function markBrokerDetailLaunchCovered() {
  return brokerDetailLaunchController.markCovered();
}

export function prepareBrokerDetailLaunch(selection: BrokerDetailLaunchSelection) {
  brokerDetailLaunchController.prepare(selection);
}

export function showBrokerDetailLaunch(selection: BrokerDetailLaunchSelection) {
  return brokerDetailLaunchController.show(selection);
}

/**
 * Reveals Broker Detail while Demo Account is already being popped back to it.
 * A fast second Back must wait for that pop and then remove Detail as well;
 * it must not take the forward-launch cancellation branch.
 */
export function showBrokerDetailReturnLaunch(selection: BrokerDetailLaunchSelection) {
  const revision = brokerDetailLaunchController.show(selection);
  brokerDetailLaunchController.startNavigation(revision);
  return revision;
}

// Waits for the cover to paint, then runs the Expo Router push only if this launch revision is still active.
export function scheduleBrokerDetailLaunchNavigation(
  revision: number,
  action: () => void,
) {
  const runIfCurrent = () => {
    if (brokerDetailLaunchController.startNavigation(revision)) {
      action();
    }
  };

  return scheduleAfterVisualFrames(runIfCurrent);
}

/** Keeps the actionable detail shell above Brokers until the native detail route painted. */
export function scheduleBrokerDetailLaunchCoverRemoval(revision: number) {
  const hideIfCurrent = () => {
    brokerDetailLaunchController.hide(revision);
  };

  return scheduleAfterVisualFrames(hideIfCurrent);
}

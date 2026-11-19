// =============================================================================
// FILE: src/features/settings/registerLaunchController.ts
//
// WHAT THIS FILE DOES (in simple words):
// Coordinates the instant "launch cover" (RegisterLaunchHost) when a user taps
// "Open a demo account" from Broker Detail. It tracks whether the preview is
// visible, whether navigation has started, whether the destination route has
// mounted, and whether the user tapped Back mid-transition.
//
// HOW IT WORKS:
// - Keeps one shared controller on `globalThis` with an immutable snapshot
//   compatible with React's useSyncExternalStore.
// - Calls the host's visual applier synchronously on show/hide, warms up the
//   Demo Account form module (`warmDemoAccountForm`), and automatically clears
//   the cover after 5 seconds if navigation never completes.
// - `requestBack` returns one of five clear actions (`cancel`, `pop`, `wait`,
//   `handled`, `stale`) so RegisterLaunchHost knows whether to simply hide the
//   cover or pop a committed route safely.
//
// WORDS USED:
// - Revision: A counter bumped on every open/close so delayed callbacks from an
//   earlier tap are safely ignored.
// - Visual applier: A callback from RegisterLaunchHost that updates native view
//   visibility immediately via setNativeProps.
// =============================================================================

import { scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';

/**
 * Controls the root-level handoff from Broker Detail to the Demo Account
 * route. The preview can be revealed synchronously, while native navigation
 * starts only after the accepted touch and two preview paint opportunities.
 */

import type { BrokerDetailLaunchSelection } from './brokerDetailLaunchController';
import { warmDemoAccountForm } from './registerScreenPreload';

// Immutable state snapshot consumed by the root launch host and unit tests.
export type RegisterLaunchSnapshot = Readonly<{
  visible: boolean;
  navigationStarted: boolean;
  routeMounted: boolean;
  backRequested: boolean;
  selection: BrokerDetailLaunchSelection | null;

  /** Changes on every launch so delayed work from an older tap is ignored. */
  revision: number;
}>;

// Outcome codes for back requests, route-mount notifications, and direct native visibility updates.
export type RegisterLaunchBackResult = 'cancel' | 'wait' | 'pop' | 'handled' | 'stale';

export type RegisterLaunchMountResult = 'mounted' | 'back-requested' | 'stale';

export type RegisterLaunchVisualApplier = (visible: boolean) => void;

export type RegisterLaunchController = Readonly<{
  getSnapshot: () => RegisterLaunchSnapshot;
  subscribe: (listener: () => void) => () => void;
  show: (selection: BrokerDetailLaunchSelection) => number;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  markRouteMounted: (revision: number) => RegisterLaunchMountResult;
  requestBack: (revision: number) => RegisterLaunchBackResult;
  startNavigation: (revision: number) => boolean;
  registerVisualApplier: (applier: RegisterLaunchVisualApplier) => () => void;
}>;

// Safety auto-hide timeout (5s) and schema version guard for hot-reload singleton reuse.
const REGISTER_LAUNCH_FALLBACK_MS = 5_000;
const REGISTER_LAUNCH_CONTROLLER_VERSION = 2;

// Helper creating a frozen snapshot object so React external-store comparisons stay predictable.
const createSnapshot = (
  visible: boolean,
  navigationStarted: boolean,
  routeMounted: boolean,
  backRequested: boolean,
  selection: BrokerDetailLaunchSelection | null,
  revision: number,
): RegisterLaunchSnapshot => Object.freeze({
  visible,
  navigationStarted,
  routeMounted,
  backRequested,
  selection,
  revision,
});

// Factory creating an isolated RegisterLaunchController instance (also used in unit tests).
export function createRegisterLaunchController(): RegisterLaunchController {
  const listeners = new Set<() => void>();
  let visualApplier: RegisterLaunchVisualApplier | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let snapshot = createSnapshot(false, false, false, false, null, 0);

  // Cancels any pending safety timeout before starting a new transition or hiding the cover.
  const clearFallbackTimer = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  // Commits a new frozen snapshot and alerts every subscribed React listener.
  const publish = (nextSnapshot: RegisterLaunchSnapshot) => {
    snapshot = nextSnapshot;
    listeners.forEach((listener) => listener());
  };

  // Hides the native cover immediately and increments the revision to invalidate stale callbacks.
  const hideCurrent = () => {
    clearFallbackTimer();
    visualApplier?.(false);

    if (!snapshot.visible) {
      return false;
    }

    publish(createSnapshot(
      false,
      false,
      false,
      false,
      snapshot.selection,
      snapshot.revision + 1,
    ));

    return true;
  };

  return Object.freeze({
    getSnapshot: () => snapshot,

    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Reveals the preview cover immediately, bumps the revision, and arms the 5s safety auto-hide timer.
    show: (selection) => {
      clearFallbackTimer();
      const revision = snapshot.revision + 1;

      // The host is already mounted, so reveal it before route construction.
      visualApplier?.(true);
      publish(createSnapshot(true, false, false, false, selection, revision));

      // Safety: never strand an input-blocking preview above the application.
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (snapshot.visible && snapshot.revision === revision) {
          visualApplier?.(false);
          publish(createSnapshot(false, false, false, false, selection, revision + 1));
        }
      }, REGISTER_LAUNCH_FALLBACK_MS);

      return revision;
    },

    // Hides the cover only if no revision filter was given or the given revision is still current.
    hide: (revision) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      return hideCurrent();
    },

    isVisible: () => snapshot.visible,

    // Marks the real registration route as mounted and tells callers if the user already pressed Back.
    markRouteMounted: (revision) => {
      if (!snapshot.visible || snapshot.revision !== revision) {
        return 'stale';
      }

      clearFallbackTimer();
      if (!snapshot.routeMounted) {
        publish(createSnapshot(
          true,
          snapshot.navigationStarted,
          true,
          snapshot.backRequested,
          snapshot.selection,
          revision,
        ));
      }

      return snapshot.backRequested ? 'back-requested' : 'mounted';
    },

    // Decides how a Back press during transition should behave: cancel before push, pop now, or wait for commit.
    requestBack: (revision) => {
      if (!snapshot.visible || snapshot.revision !== revision) {
        return 'stale';
      }

      if (snapshot.backRequested) {
        return 'handled';
      }

      if (!snapshot.navigationStarted) {
        return 'cancel';
      }

      publish(createSnapshot(
        true,
        true,
        snapshot.routeMounted,
        true,
        snapshot.selection,
        revision,
      ));

      return snapshot.routeMounted ? 'pop' : 'wait';
    },

    // Transitions the active launch into the navigating state once (rejecting duplicate or stale pushes).
    startNavigation: (revision) => {
      if (
        !snapshot.visible
        || snapshot.revision !== revision
        || snapshot.navigationStarted
      ) {
        return false;
      }

      publish(createSnapshot(
        true,
        true,
        false,
        snapshot.backRequested,
        snapshot.selection,
        revision,
      ));

      return true;
    },

    // Connects the host layer's direct native visibility callback and immediately syncs current visibility.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },
  });
}

// Reuse a single process-wide controller across Fast Refresh reloads when the controller schema matches.
type RegisterLaunchControllerGlobal = typeof globalThis & {
  __rtx5RegisterLaunchController?: RegisterLaunchController;
  __rtx5RegisterLaunchControllerVersion?: number;
};

const controllerGlobal = globalThis as RegisterLaunchControllerGlobal;
const existingController = controllerGlobal.__rtx5RegisterLaunchController;

export const registerLaunchController =
  existingController
    && controllerGlobal.__rtx5RegisterLaunchControllerVersion === REGISTER_LAUNCH_CONTROLLER_VERSION
    && typeof existingController.show === 'function'
    && typeof existingController.startNavigation === 'function'
    && typeof existingController.registerVisualApplier === 'function'
    ? existingController
    : createRegisterLaunchController();

controllerGlobal.__rtx5RegisterLaunchController = registerLaunchController;
controllerGlobal.__rtx5RegisterLaunchControllerVersion = REGISTER_LAUNCH_CONTROLLER_VERSION;

// Preloads the Demo Account form bundle and immediately reveals the launch cover for the chosen broker.
export function showRegisterLaunch(selection: BrokerDetailLaunchSelection) {
  // Kick the Demo form module while the retained shell paints so register-entry
  // can mount immediately when the module is already warm.
  void warmDemoAccountForm();
  return registerLaunchController.show(selection);
}

// Convenience wrappers delegating directly to the shared singleton controller.
export function hideRegisterLaunch(revision?: number) {
  return registerLaunchController.hide(revision);
}

export function markRegisterLaunchRouteMounted(revision: number) {
  return registerLaunchController.markRouteMounted(revision);
}

export function requestRegisterLaunchBack(revision: number) {
  return registerLaunchController.requestBack(revision);
}

// Waits for the cover to paint, then runs the Expo Router push only if this revision is still current.
export function scheduleRegisterLaunchNavigation(
  revision: number,
  action: () => void,
) {
  const runIfCurrent = () => {
    if (registerLaunchController.startNavigation(revision)) {
      try {
        action();
      } catch (error) {
        registerLaunchController.hide(revision);
        throw error;
      }
    }
  };

  return scheduleAfterVisualFrames(runIfCurrent);
}

/** Removes the root preview only after the destination has had two paints. */
export function scheduleRegisterLaunchCoverRemoval(revision: number) {
  const hideIfCurrent = () => {
    registerLaunchController.hide(revision);
  };

  return scheduleAfterVisualFrames(hideIfCurrent);
}

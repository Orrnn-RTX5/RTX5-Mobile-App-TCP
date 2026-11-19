// =============================================================================
// FILE: src/features/auth/demoAccountLaunchCoverController.ts
//
// WHAT THIS FILE DOES (in simple words):
// Manages the visibility of the pre-built `DemoAccountLaunchCover` outside of
// React state so tapping "New Account" can reveal the cover instantaneously on
// the very same touch event without waiting for a React re-render.
//
// HOW IT WORKS:
// - `DemoAccountLaunchCover` registers a callback (`registerVisualApplier`) that
//   flips native opacity/pointerEvents directly.
// - Calling `show()` reveals the cover and starts a 2-second failsafe timer so
//   a failed modal can never leave a stuck cover blocking touches.
// - Once the real modal reports it is shown, `releaseAfterPresented()` waits 2
//   visual frames (so the modal is fully painted) and then hides the cover.
// - Stores the singleton controller on `globalThis` so Expo Fast Refresh during
//   development keeps the same instance instead of losing the registered layer.
// =============================================================================

import { scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';

/**
 * Controls the pre-built Demo Account page that is revealed in the same touch
 * turn as "New Account".
 *
 * The real form lives in the authentication dialog. Building that form and the
 * native dialog was measured at 230-340ms per open on a device, so the tap
 * felt slow next to the retained Settings destinations. This cover shows the
 * identical first frame immediately; the dialog then appears on top of it and
 * the cover is released. It is display-only: every input stays in the dialog.
 */
export type DemoAccountLaunchCoverApplier = (visible: boolean) => void;

export type DemoAccountLaunchCoverController = Readonly<{
  isVisible: () => boolean;

  /** Reveals the cover now. Returns false when no pre-built page exists yet. */
  show: () => boolean;
  hide: () => boolean;

  /** The dialog is on screen: drop the cover after it has painted. */
  releaseAfterPresented: () => void;
  registerVisualApplier: (applier: DemoAccountLaunchCoverApplier) => () => void;
}>;

// Never strand a touch-blocking cover above the app if the dialog fails to appear.
export const DEMO_ACCOUNT_LAUNCH_COVER_FAILSAFE_MS = 2000;
const DEMO_ACCOUNT_LAUNCH_COVER_RELEASE_FRAMES = 2;
const DEMO_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION = 1;

// Factory that creates an isolated launch-cover controller instance (also used
// directly by unit tests and reused internally by the Login launch cover).
export function createDemoAccountLaunchCoverController(
  failsafeMs = DEMO_ACCOUNT_LAUNCH_COVER_FAILSAFE_MS,
): DemoAccountLaunchCoverController {
  let applier: DemoAccountLaunchCoverApplier | null = null;
  let visible = false;
  let failsafeTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelRelease: (() => void) | null = null;

  const clearPendingWork = () => {
    if (failsafeTimer !== null) {
      clearTimeout(failsafeTimer);
      failsafeTimer = null;
    }

    cancelRelease?.();
    cancelRelease = null;
  };

  const hide = () => {
    clearPendingWork();
    if (!visible) {
      return false;
    }

    visible = false;
    applier?.(false);

    return true;
  };

  return Object.freeze({
    isVisible: () => visible,

    show: () => {
      if (!applier) {
        return false;
      }

      clearPendingWork();
      visible = true;
      applier(true);
      failsafeTimer = setTimeout(() => {
        failsafeTimer = null;
        hide();
      }, failsafeMs);

      return true;
    },

    hide,

    releaseAfterPresented: () => {
      if (!visible || cancelRelease) {
        return;
      }

      // The dialog is opaque and already laid out when it reports "shown".
      // Two frames later it has certainly painted, so removing the cover
      // underneath it cannot be seen.
      cancelRelease = scheduleAfterVisualFrames(() => {
        cancelRelease = null;
        hide();
      }, DEMO_ACCOUNT_LAUNCH_COVER_RELEASE_FRAMES);
    },

    registerVisualApplier: (nextApplier) => {
      applier = nextApplier;
      nextApplier(visible);

      return () => {
        if (applier !== nextApplier) {
          return;
        }

        // The pre-built page is going away; it must not stay visible.
        hide();
        applier = null;
      };
    },
  });
}

type DemoAccountLaunchCoverGlobal = typeof globalThis & {
  __rtx5DemoAccountLaunchCoverController?: DemoAccountLaunchCoverController;
  __rtx5DemoAccountLaunchCoverControllerVersion?: number;
};

const controllerGlobal = globalThis as DemoAccountLaunchCoverGlobal;
const existingController = controllerGlobal.__rtx5DemoAccountLaunchCoverController;

// Preserve the controller across Expo Fast Refresh module re-evaluations.
export const demoAccountLaunchCoverController =
  existingController
    && controllerGlobal.__rtx5DemoAccountLaunchCoverControllerVersion === DEMO_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION
    && typeof existingController.releaseAfterPresented === 'function'
    ? existingController
    : createDemoAccountLaunchCoverController();

controllerGlobal.__rtx5DemoAccountLaunchCoverController = demoAccountLaunchCoverController;
controllerGlobal.__rtx5DemoAccountLaunchCoverControllerVersion = DEMO_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION;

// Convenience wrappers around the shared app-wide Demo launch cover controller.
export function showDemoAccountLaunchCover() {
  return demoAccountLaunchCoverController.show();
}

export function hideDemoAccountLaunchCover() {
  return demoAccountLaunchCoverController.hide();
}

export function releaseDemoAccountLaunchCoverAfterPresented() {
  demoAccountLaunchCoverController.releaseAfterPresented();
}

// =============================================================================
// FILE: src/features/auth/loginAccountLaunchCoverController.ts
//
// WHAT THIS FILE DOES (in simple words):
// Coordinates the pre-built `LoginAccountLaunchCover` outside of React so
// tapping a broker in the Brokers list can flash that broker's Login screen
// immediately while the real interactive Login modal mounts underneath.
//
// HOW IT WORKS:
// 1. `arm()`: Called while a broker list is on screen so the hidden Login cover
//    only exists in memory when needed (reference-counted via `armCount`).
// 2. `prepare(broker)`: Called on finger-down (`onPressIn`) to tell the hidden
//    cover which broker's name, server, and logo to render.
// 3. `markReady(broker)`: Reported by the cover once React finishes painting
//    that exact broker.
// 4. `show(broker)`: Called on tap release — reveals the cover ONLY if the
//    hidden page is already finished for that exact broker (preventing flashes
//    of the wrong broker).
// 5. Reuses `createDemoAccountLaunchCoverController` internally for the native
//    opacity toggle, 2-frame release after dialog paint, and 2-second failsafe.
// =============================================================================

import type { ValidatedBrokerServer } from '../../api/broker';
import {
  DEMO_ACCOUNT_LAUNCH_COVER_FAILSAFE_MS,
  createDemoAccountLaunchCoverController,
} from './demoAccountLaunchCoverController';

/**
 * Controls the pre-built copy of a broker's Login page that is revealed in the
 * touch turn that selects that broker on the Brokers screen.
 *
 * Selecting a broker republishes the public broker (the Quotes and Chart
 * screens underneath re-render) and then builds the authentication dialog, all
 * in one uninterrupted turn, so nothing reached the screen until that work was
 * finished. The copy shows the dialog's first frame immediately; the dialog
 * then appears on top of it and the copy is released. It is display-only:
 * every input stays in the dialog.
 *
 * The broker is not known before the touch, so the copy is filled in two
 * steps that must happen in separate turns: `prepare` on finger-down (the
 * hidden page is re-rendered for that broker) and `show` on finger-up (a pure
 * native reveal). A page that is not finished for exactly that broker is never
 * revealed; the dialog then simply opens as before.
 */
export type LoginAccountLaunchCoverApplier = (visible: boolean) => void;

export type LoginAccountLaunchCoverController<Broker extends object> = Readonly<{
  /** A broker list that opens the Login dialog is on screen. Returns its release. */
  arm: () => () => void;
  isArmed: () => boolean;
  subscribe: (listener: () => void) => () => void;

  /** Finger-down on a broker: the hidden page should show this broker. */
  prepare: (broker: Broker) => void;
  getPrepared: () => Broker | null;

  /** Reported by the page after each commit: the broker its finished copy shows. */
  markReady: (broker: Broker | null) => void;

  /** Reveals the copy now. Returns false unless it is finished for this broker. */
  show: (broker: Broker) => boolean;
  hide: () => boolean;
  isVisible: () => boolean;

  /** The dialog is on screen: drop the copy after it has painted. */
  releaseAfterPresented: () => void;

  /** Follows the authentication dialog so a dismissed dialog never leaves the copy behind. */
  noteDialogState: (open: boolean) => void;
  registerVisualApplier: (applier: LoginAccountLaunchCoverApplier) => () => void;
}>;

const LOGIN_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION = 1;

// Factory that builds an isolated Login launch-cover controller instance
// (generic over the Broker object type so unit tests can use lightweight mocks).
export function createLoginAccountLaunchCoverController<Broker extends object>(
  failsafeMs = DEMO_ACCOUNT_LAUNCH_COVER_FAILSAFE_MS,
): LoginAccountLaunchCoverController<Broker> {
  // Reveal, release-after-presented and the failsafe are the Demo cover's rules.
  const visibility = createDemoAccountLaunchCoverController(failsafeMs);
  const listeners = new Set<() => void>();
  let armCount = 0;
  let prepared: Broker | null = null;
  let ready: Broker | null = null;
  let dialogOpened = false;

  const notify = () => {
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    arm: () => {
      let released = false;
      armCount += 1;
      if (armCount === 1) {
        notify();
      }

      return () => {
        if (released) {
          return;
        }

        released = true;
        armCount -= 1;
        if (armCount > 0) {
          return;
        }

        prepared = null;
        notify();
      };
    },

    isArmed: () => armCount > 0,

    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },

    prepare: (broker) => {
      // A visible copy keeps showing the broker it was revealed for.
      if (armCount === 0 || visibility.isVisible() || prepared === broker) {
        return;
      }

      prepared = broker;
      notify();
    },

    getPrepared: () => prepared,

    markReady: (broker) => {
      ready = broker;
    },

    show: (broker) => {
      if (ready !== broker) {
        return false;
      }

      dialogOpened = false;
      return visibility.show();
    },

    hide: () => {
      dialogOpened = false;
      return visibility.hide();
    },

    isVisible: visibility.isVisible,

    releaseAfterPresented: visibility.releaseAfterPresented,

    noteDialogState: (open) => {
      if (!visibility.isVisible()) {
        return;
      }

      if (open) {
        dialogOpened = true;
        return;
      }

      // Selecting a broker first cancels any previous authentication, so a
      // "closed" report before this copy's dialog opened is not a dismissal.
      if (dialogOpened) {
        dialogOpened = false;
        visibility.hide();
      }
    },

    registerVisualApplier: (applier) => {
      const unregister = visibility.registerVisualApplier(applier);

      return () => {
        // The page is going away: nothing is finished any more.
        ready = null;
        unregister();
      };
    },
  });
}

type LoginAccountLaunchCoverGlobal = typeof globalThis & {
  __rtx5LoginAccountLaunchCoverController?: LoginAccountLaunchCoverController<ValidatedBrokerServer>;
  __rtx5LoginAccountLaunchCoverControllerVersion?: number;
};

const controllerGlobal = globalThis as LoginAccountLaunchCoverGlobal;
const existingController = controllerGlobal.__rtx5LoginAccountLaunchCoverController;

// Preserve the controller across Expo Fast Refresh module re-evaluations.
export const loginAccountLaunchCoverController =
  existingController
    && controllerGlobal.__rtx5LoginAccountLaunchCoverControllerVersion === LOGIN_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION
    && typeof existingController.noteDialogState === 'function'
    ? existingController
    : createLoginAccountLaunchCoverController<ValidatedBrokerServer>();

controllerGlobal.__rtx5LoginAccountLaunchCoverController = loginAccountLaunchCoverController;
controllerGlobal.__rtx5LoginAccountLaunchCoverControllerVersion = LOGIN_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION;

// Convenience wrappers used by broker lists and GuestFlowHost to drive the
// shared app-wide Login launch cover.
export function armLoginAccountLaunchCover() {
  return loginAccountLaunchCoverController.arm();
}

export function prepareLoginAccountLaunchCover(broker: ValidatedBrokerServer) {
  loginAccountLaunchCoverController.prepare(broker);
}

export function showLoginAccountLaunchCover(broker: ValidatedBrokerServer) {
  return loginAccountLaunchCoverController.show(broker);
}

export function hideLoginAccountLaunchCover() {
  return loginAccountLaunchCoverController.hide();
}

export function releaseLoginAccountLaunchCoverAfterPresented() {
  loginAccountLaunchCoverController.releaseAfterPresented();
}

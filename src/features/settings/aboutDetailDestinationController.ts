// =============================================================================
// FILE: src/features/settings/aboutDetailDestinationController.ts
//
// WHAT THIS FILE DOES (in simple words):
// Manages which full-screen detail overlay opened from the About screen is
// currently visible: Privacy Policy, Account Deletion, or Contact Developer.
// (User Guide uses the sidebar host instead, and Rate opens the app store.)
//
// HOW IT WORKS:
// Instead of pushing a slow navigation route on every tap, these three pages
// stay mounted under the About screen as retained overlay layers. This small
// external store holds the current open/closed snapshot, lets the host apply
// native visibility changes immediately (before React even finishes rendering),
// and notifies subscribed React components when the snapshot changes.
//
// WORDS USED:
// - Snapshot: an immutable (frozen) object capturing whether an overlay is open,
//   which destination is active, and a revision counter.
// - Revision: a number incremented on every show/hide so stale close calls from
//   an earlier open attempt cannot accidentally close a newly opened screen.
// - Visual applier: a callback registered by the host view that flips native
//   opacity and touch flags right away for instant visual feedback.
// =============================================================================

// List of About detail screens managed by this retained overlay controller.
export const ABOUT_DETAIL_DESTINATIONS = [
  'privacy-policy',
  'account-deletion',
  'contact-developer',
] as const;

// Shared types for the active destination, immutable state snapshot, and controller API.
export type AboutDetailDestination = (typeof ABOUT_DETAIL_DESTINATIONS)[number];

export type AboutDetailDestinationSnapshot = Readonly<{
  destination: AboutDetailDestination | null;
  revision: number;
  visible: boolean;
}>;

export type AboutDetailDestinationVisualApplier = (
  destination: AboutDetailDestination | null,
) => void;

export type AboutDetailDestinationController = Readonly<{
  getSnapshot: () => AboutDetailDestinationSnapshot;
  hide: (revision?: number) => boolean;
  isVisible: () => boolean;
  registerVisualApplier: (applier: AboutDetailDestinationVisualApplier) => () => void;
  show: (destination: AboutDetailDestination) => number;
  subscribe: (listener: () => void) => () => void;
}>;

// Default closed state used when the controller starts up.
const CLOSED: AboutDetailDestinationSnapshot = Object.freeze({
  destination: null,
  revision: 0,
  visible: false,
});

// Version tag so hot reloads replace the global singleton if its shape changes.
const ABOUT_DETAIL_CONTROLLER_VERSION = 1;

// Creates an isolated external store for showing and hiding About detail overlays.
export function createAboutDetailDestinationController(): AboutDetailDestinationController {
  const listeners = new Set<() => void>();
  let visualApplier: AboutDetailDestinationVisualApplier | null = null;
  let snapshot: AboutDetailDestinationSnapshot = CLOSED;

  // Stores the new immutable snapshot and tells all subscribed React hooks to re-read it.
  const publish = (next: AboutDetailDestinationSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    // Returns the latest frozen snapshot (used by React's external store hook).
    getSnapshot: () => snapshot,

    // Hides the active overlay; if a revision is passed, ignores stale hide calls.
    hide: (revision?: number) => {
      if (revision !== undefined && snapshot.revision !== revision) {
        return false;
      }

      if (!snapshot.visible) {
        visualApplier?.(null);
        return false;
      }

      // Hide natively first, then publish the updated closed snapshot.
      visualApplier?.(null);
      publish(Object.freeze({
        destination: snapshot.destination,
        revision: snapshot.revision + 1,
        visible: false,
      }));

      return true;
    },

    // Quick check used by hardware Back button handlers to see if an overlay is open.
    isVisible: () => snapshot.visible,

    // Connects the host component's immediate native-visibility callback and syncs current state.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.visible ? snapshot.destination : null);

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },

    // Reveals the chosen About detail overlay immediately and returns its new revision number.
    show: (destination) => {
      const revision = snapshot.revision + 1;

      // UI-thread / native visibility first — same ordering as sidebar hosts.
      visualApplier?.(destination);
      publish(Object.freeze({
        destination,
        revision,
        visible: true,
      }));

      return revision;
    },

    // Registers a listener to be called whenever the overlay state changes; returns an unsubscribe fn.
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

// Type augmentation for caching the shared controller instance on globalThis across Fast Refresh reloads.
type AboutDetailControllerGlobal = typeof globalThis & {
  __rtx5AboutDetailDestinationController?: AboutDetailDestinationController;
  __rtx5AboutDetailDestinationControllerVersion?: number;
};

// Reuse the existing global controller during development Fast Refresh if its version matches.
const controllerGlobal = globalThis as AboutDetailControllerGlobal;
const existing = controllerGlobal.__rtx5AboutDetailDestinationController;

export const aboutDetailDestinationController =
  existing
    && controllerGlobal.__rtx5AboutDetailDestinationControllerVersion === ABOUT_DETAIL_CONTROLLER_VERSION
    && typeof existing.show === 'function'
    && typeof existing.registerVisualApplier === 'function'
    ? existing
    : createAboutDetailDestinationController();

controllerGlobal.__rtx5AboutDetailDestinationController = aboutDetailDestinationController;
controllerGlobal.__rtx5AboutDetailDestinationControllerVersion = ABOUT_DETAIL_CONTROLLER_VERSION;

// Convenience wrapper to open a specific About detail overlay from any screen.
export function showAboutDetailDestination(destination: AboutDetailDestination) {
  return aboutDetailDestinationController.show(destination);
}

// Convenience wrapper to close the currently visible About detail overlay.
export function hideAboutDetailDestination(revision?: number) {
  return aboutDetailDestinationController.hide(revision);
}

// Convenience wrapper to check whether any About detail overlay is currently open.
export function isAboutDetailDestinationVisible() {
  return aboutDetailDestinationController.isVisible();
}

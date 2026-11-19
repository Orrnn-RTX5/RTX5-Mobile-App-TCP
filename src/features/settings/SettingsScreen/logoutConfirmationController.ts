// =============================================================================
// FILE: src/features/settings/SettingsScreen/logoutConfirmationController.ts
//
// WHAT THIS FILE DOES (in simple words):
// Tracks whether the Logout confirmation dialog is open and binds it to the
// exact signed-in account session namespace that opened it. If the user
// switches accounts or signs out elsewhere, the stale confirmation closes
// automatically so a stray tap can never log out the wrong account.
// =============================================================================

/** A logout confirmation belongs to exactly one active account session. */
export function createLogoutConfirmationController() {
  let sessionNamespace: string | null = null;
  const listeners = new Set<() => void>();

  // Updates the active confirmation target and notifies subscribed React components when it changes.
  const publish = (next: string | null) => {
    if (sessionNamespace === next) return;
    sessionNamespace = next;
    listeners.forEach(listener => listener());
  };

  return {
    getSnapshot: () => sessionNamespace,

    // Registers a listener for React external-store updates and returns an unsubscribe cleanup function.
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    // Opens the confirmation tied to the active session namespace (no-op if no account is signed in).
    open: (activeNamespace: string | null | undefined) => {
      if (!activeNamespace) return false;
      publish(activeNamespace);
      return true;
    },

    // Closes any open confirmation without logging out.
    dismiss: () => publish(null),

    // Auto-dismisses the popup if the signed-in account changed since the popup was opened.
    reconcileSession: (activeNamespace: string | null | undefined) => {
      if (sessionNamespace !== activeNamespace) publish(null);
    },

    // Closes the popup immediately and returns true only if the confirmed session still matches the active account.
    consume: (activeNamespace: string | null | undefined) => {
      const confirmedNamespace = sessionNamespace;

      // Close synchronously before invalidation or navigation can render.
      publish(null);
      return Boolean(confirmedNamespace && confirmedNamespace === activeNamespace);
    },
  };
}

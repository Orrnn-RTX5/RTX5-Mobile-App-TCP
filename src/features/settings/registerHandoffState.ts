// =============================================================================
// FILE: src/features/settings/registerHandoffState.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides a tiny pub/sub event bus (`subscribeRegisterScreenReady` and
// `notifyRegisterScreenReady`) so the Demo Account registration screen can tell
// listeners the exact moment it finishes mounting and is ready to take over
// from the launch preview cover.
// =============================================================================

// Listener signature invoked when the real registration screen finishes mounting.
type RegisterScreenReadyListener = (launchRevision?: number) => void;

const registerScreenReadyListeners = new Set<RegisterScreenReadyListener>();

// Registers a listener and returns an unsubscribe cleanup callback.
export function subscribeRegisterScreenReady(listener: RegisterScreenReadyListener) {
  registerScreenReadyListeners.add(listener);

  return () => {
    registerScreenReadyListeners.delete(listener);
  };
}

// Broadcasts to all listeners that the registration screen is ready for the given launch revision.
export function notifyRegisterScreenReady(launchRevision?: number) {
  registerScreenReadyListeners.forEach((listener) => {
    listener(launchRevision);
  });
}

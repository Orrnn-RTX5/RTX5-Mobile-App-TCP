/**
 * ============================================================================
 * FILE: src/utils/otaReload.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file provides a tiny promise-coalescing wrapper (`createOtaReloadCoordinator`)
 * around `Updates.reloadAsync()`. If the user or an effect triggers an OTA app
 * restart more than once while a reload is already in flight, they share the
 * same pending promise instead of calling the native reload bridge twice; if
 * the reload fails, the lock is cleared in `.finally()` so the user can retry.
 *
 * UI NOTE:
 * Purely logical coordination helper; does not directly render UI.
 * ============================================================================
 */

/** Coalesce concurrent native reloads and release the guard after failure. */
export function createOtaReloadCoordinator(reload: () => Promise<void>) {
  // Holds the currently in-flight reload Promise, or null when idle.
  let pending: Promise<void> | null = null;

  // Returns a function that starts `reload()` if idle or returns the existing in-flight Promise.
  return (): Promise<void> => {
    if (!pending) pending = Promise.resolve().then(reload).finally(() => { pending = null; });
    return pending;
  };
}

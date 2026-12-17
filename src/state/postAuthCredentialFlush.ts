// ============================================================================
// FILE: src/state/postAuthCredentialFlush.ts
// PURPOSE: Lightweight registry for deferred post-login / post-switch credential
//          persistence callbacks (`upsertSavedAccount`, `setSavedAccountPassword`,
//          `saveSavedLoginCredentials`).
//
// WHY THIS EXISTS:
//   Login and account-switch flows defer credential persistence until after the
//   navigation transition frame paints so touch latency stays ~0ms. If an OTA
//   update reload (`prepareForOtaReload`) starts before that deferred frame
//   fires, `flushPendingPostAuthCredentialWork()` executes every registered
//   callback immediately so `waitForSavedAccountCredentialWrites()`,
//   `waitForSavedLoginCredentialWrites()`, and `flushSavedAccountsPersistence()`
//   commit the newly saved password to SecureStore & AsyncStorage before
//   `Updates.reloadAsync()` tears down the JS runtime.
// ============================================================================

const pendingCallbacks = new Set<() => void>();

/**
 * Registers a one-shot post-auth credential persistence callback and returns an
 * idempotent runner. Calling the returned runner from the normal post-frame
 * scheduler or via `flushPendingPostAuthCredentialWork()` runs `work` at most once.
 */
export function registerPendingPostAuthCredentialWork(work: () => void): () => void {
  let executed = false;
  const runOnce = () => {
    if (executed) return;
    executed = true;
    pendingCallbacks.delete(runOnce);
    work();
  };
  pendingCallbacks.add(runOnce);
  return runOnce;
}

/**
 * Synchronously executes all pending deferred post-login / post-switch
 * credential persistence callbacks before an OTA runtime reload.
 */
export function flushPendingPostAuthCredentialWork(): void {
  if (pendingCallbacks.size === 0) return;
  const callbacks = Array.from(pendingCallbacks);
  pendingCallbacks.clear();
  for (const run of callbacks) {
    try {
      run();
    } catch {
      // Never let one deferred callback block OTA quiesce or other credential saves.
    }
  }
}

/** @internal Test helper returning count of registered un-flushed callbacks. */
export function getPendingPostAuthCredentialWorkCountForTests(): number {
  return pendingCallbacks.size;
}

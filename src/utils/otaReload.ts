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
 * It also provides ONE shared single-flight coordinator used by every OTA
 * subsystem (the launch update hook, the error-boundary recovery, and the
 * crash-recovery engine) so concurrent native reloads and concurrent native
 * update checks across ALL THREE subsystems collapse into one in-flight call
 * instead of racing each other. A shared foreground guard also makes sure a
 * native reload never starts while the app is backgrounded.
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

// ----------------------------------------------------------------------------
// Shared single-flight coordinators (one lock for every OTA subsystem)
// ----------------------------------------------------------------------------

// The one in-flight shared native reload promise, or null when idle.
let sharedReloadPending: Promise<void> | null = null;

// The one in-flight shared native update-check promise, or null when idle.
let sharedCheckPending: Promise<unknown> | null = null;

// The one in-flight shared native update-fetch promise, or null when idle.
let sharedFetchPending: Promise<unknown> | null = null;

/**
 * Runs a native OTA reload through the shared single-flight lock. Concurrent
 * callers from any OTA subsystem (launch hook, error boundary, crash
 * recovery) join the same in-flight native reload instead of starting a
 * second one. The lock is always released in `.finally()` on success or
 * failure so a later retry can run.
 */
export function runSharedOtaReload(reload: () => Promise<void>): Promise<void> {
  if (!sharedReloadPending) {
    sharedReloadPending = Promise.resolve().then(reload).finally(() => {
      sharedReloadPending = null;
    });
  }
  return sharedReloadPending;
}

/**
 * Runs a native update check through the shared single-flight lock. When the
 * error boundary catches an error while the launch update host is already
 * mid-check, both callers share the one in-flight native check result
 * instead of queueing a duplicate native check.
 */
export function runSharedOtaCheck<T>(check: () => Promise<T>): Promise<T> {
  if (!sharedCheckPending) {
    sharedCheckPending = Promise.resolve().then(check).finally(() => {
      sharedCheckPending = null;
    });
  }
  return sharedCheckPending as Promise<T>;
}

/**
 * Runs a native OTA bundle fetch through the shared single-flight lock so the
 * launch update controller, error boundary, and crash recovery never fire
 * duplicate concurrent `Updates.fetchUpdateAsync()` downloads.
 */
export function runSharedOtaFetch<T>(fetchFn: () => Promise<T>): Promise<T> {
  if (!sharedFetchPending) {
    sharedFetchPending = Promise.resolve().then(fetchFn).finally(() => {
      sharedFetchPending = null;
    });
  }
  return sharedFetchPending as Promise<T>;
}

/** Returns true while a shared native OTA fetch is in flight. */
export function isSharedOtaFetchInFlight(): boolean {
  return sharedFetchPending !== null;
}

/** Returns true while a shared native OTA reload is in flight. */
export function isSharedOtaReloadInFlight(): boolean {
  return sharedReloadPending !== null;
}

/** Clears all shared coordinators. Test-only helper for deterministic unit tests. */
export function __resetSharedOtaCoordinatorsForTests(): void {
  sharedReloadPending = null;
  sharedCheckPending = null;
  sharedFetchPending = null;
}

// ----------------------------------------------------------------------------
// Shared foreground guard (safe in pure Node unit tests)
// ----------------------------------------------------------------------------

type ReactNativeAppStateLike = {
  currentState?: string | null;
};

type ReactNativeLike = {
  AppState?: ReactNativeAppStateLike;
};

// Reads React Native safely and lazily. In pure Node unit tests React Native
// is unavailable, so this returns null and callers treat that as "unknown".
const loadReactNativeAppStateSafe = (): ReactNativeAppStateLike | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as ReactNativeLike;
    return rn?.AppState ?? null;
  } catch {
    return null;
  }
};

const delayMs = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits (bounded) until the app is in the foreground before a native OTA
 * reload is allowed to start. A reload that runs while the app is paused,
 * stopped, or backgrounded races native teardown against the dying JS
 * runtime, so it must never proceed:
 * - When no AppState is available (pure Node unit tests), returns cleanly.
 * - When the current state is not `'active'`, polls every `pollMs` (default
 *   250ms) for up to `maxWaitMs` (default 2000ms).
 * - If the app is still not active after the wait budget, throws so callers
 *   release the reload quiesce and show a retryable error instead.
 */
export async function waitForForegroundBeforeOtaReload(options?: {
  pollMs?: number;
  maxWaitMs?: number;
  getAppState?: () => string | null | undefined;
}): Promise<void> {
  const pollMs =
    typeof options?.pollMs === 'number' && Number.isFinite(options.pollMs) && options.pollMs > 0
      ? options.pollMs
      : 250;
  const maxWaitMs =
    typeof options?.maxWaitMs === 'number' &&
    Number.isFinite(options.maxWaitMs) &&
    options.maxWaitMs >= 0
      ? options.maxWaitMs
      : 2000;

  const readAppState = (): string | null => {
    if (typeof options?.getAppState === 'function') {
      try {
        const value = options.getAppState();
        return typeof value === 'string' && value.length > 0 ? value : null;
      } catch {
        return null;
      }
    }
    const appState = loadReactNativeAppStateSafe();
    const value = appState?.currentState;
    return typeof value === 'string' && value.length > 0 ? value : null;
  };

  let currentState = readAppState();
  // AppState unavailable (pure Node tests): foreground cannot be proven
  // either way, so return cleanly instead of blocking the reload.
  if (currentState === null) {
    return;
  }

  let waitedMs = 0;
  while (currentState !== 'active' && waitedMs < maxWaitMs) {
    await delayMs(Math.min(pollMs, maxWaitMs - waitedMs));
    waitedMs += pollMs;
    currentState = readAppState();
    if (currentState === null) {
      return;
    }
  }

  if (currentState !== 'active') {
    throw new Error(
      'OTA reload skipped while the app is not in the foreground. Please reopen the app and try again.',
    );
  }
}

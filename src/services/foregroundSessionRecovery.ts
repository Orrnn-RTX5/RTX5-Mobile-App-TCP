// =============================================================================
// FILE: src/services/foregroundSessionRecovery.ts
//
// WHAT THIS FILE DOES:
//   Coordinates session validation, WebSocket resumption, and data refresh when
//   the app returns to the foreground or regains network connectivity:
//     1. Validates the active session token with the server (`validate()`).
//     2. Resumes live WebSocket connections (`resume()`).
//     3. Refreshes session-scoped data (`refresh(identity)`).
//
//   BACKOFF & FENCING:
//     - Retries transient failures with exponential backoff (`1s, 2s, 4s, 8s,
//       16s`, capped at `30s`) while the app remains in the foreground.
//     - Increments `generation` on `suspend()` and verifies `isForeground()`
//       and `isCurrent(identity)` before each step so late async completions
//       from a backgrounded app or prior account are ignored.
// =============================================================================

// Configuration callbacks and optional timer overrides accepted by `createForegroundSessionRecovery`.
type RecoveryOptions<Identity> = {
  // Captures the currently signed-in session identity (`undefined` when logged out).
  captureIdentity: () => Identity | undefined;

  // Returns `true` if `identity` still matches the active broker session.
  isCurrent: (identity: Identity) => boolean;

  // Returns `true` while the app is in the active foreground state.
  isForeground: () => boolean;

  // Optional hook that waits briefly for the embedded native loopback bridge to
  // finish rebinding before token validation and socket reconnection begin.
  waitForBridgeReady?: () => Promise<void>;

  // Validates or refreshes the session's access token; returns the valid token string or `null`/`undefined`.
  validate: () => Promise<string | null | undefined>;

  // Resumes suspended WebSocket connections once token validation succeeds.
  resume: () => void;

  // Reloads session-scoped bootstrap/query data for `identity`.
  refresh: (identity: Identity) => Promise<unknown>;

  // Error reporter invoked when validation or refresh fails while still current.
  onError: (error: unknown) => void;

  // Optional timer scheduler (defaults to `setTimeout`).
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;

  // Optional timer canceller (defaults to `clearTimeout`).
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;

  // Optional delay (or dynamic resolver) before running `refresh(identity)` after sockets resume
  // so the first interactive foreground frame paints before HTTP fan-out.
  refreshDelayMs?: number | (() => number);
};

// Default stagger delay on native runtimes so frame-0 paint completes before 6-endpoint HTTP bootstrap.
const DEFAULT_FOREGROUND_REFRESH_STAGGER_MS = 120;

const stampForegroundRecoveryBootstrap = () => {
  try {
    (globalThis as { __rtx5LastForegroundBootstrapAt?: number }).__rtx5LastForegroundBootstrapAt = Date.now();
  } catch {
    // Ignore in restricted environments.
  }
};

/** Retain recovery demand across offline failures; fence late work after logout/background. */
export function createForegroundSessionRecovery<Identity>(options: RecoveryOptions<Identity>) {
  // Resolve timer scheduling and cancellation functions (using `setTimeout`/`clearTimeout` by default).
  const schedule = options.schedule ?? ((callback: () => void, delay: number) =>
    setTimeout(callback, delay) as ReturnType<typeof setTimeout>);
  const cancel = options.cancel ?? clearTimeout;
  const resolveRefreshDelayMs = (): number => {
    if (typeof options.refreshDelayMs === 'function') {
      const resolved = options.refreshDelayMs();
      return typeof resolved === 'number' && Number.isFinite(resolved) && resolved >= 0
        ? resolved
        : DEFAULT_FOREGROUND_REFRESH_STAGGER_MS;
    }
    return options.refreshDelayMs ?? (options.schedule ? 0 : DEFAULT_FOREGROUND_REFRESH_STAGGER_MS);
  };

  // Handle to any currently scheduled backoff retry timer.
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Handles to any staggered post-resume refresh frame/timer.
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshFrame: number | undefined;

  // Monotonic generation counter incremented on every `suspend()` call to fence in-flight work.
  let generation = 0;

  // Generation number of the currently running validation attempt (`undefined` when idle).
  let inFlight: number | undefined;

  // Whether foreground recovery is still needed (`true` initially and after every `suspend()`).
  let pending = true;

  // Whether `dispose()` has been called to permanently shut down this recovery instance.
  let disposed = false;

  // Consecutive failure count used to compute exponential backoff delays.
  let failures = 0;

  // Cancels any scheduled retry timer and clears `timer`.
  const clearRetry = () => {
    if (timer !== undefined) cancel(timer);
    timer = undefined;
  };

  // Cancels any staggered foreground data refresh frame/timer.
  const clearScheduledRefresh = () => {
    if (refreshFrame !== undefined) {
      globalThis.cancelAnimationFrame?.(refreshFrame);
      refreshFrame = undefined;
    }
    if (refreshTimer !== undefined) {
      cancel(refreshTimer);
      refreshTimer = undefined;
    }
  };

  // Marks the app as suspended: advances `generation`, resets `pending = true`, and cancels retries.
  // `failures` is preserved across suspend (reset only on successful recovery) so background/foreground
  // flapping cannot restart exponential backoff at 1 s indefinitely.
  const suspend = () => {
    generation += 1;
    pending = true;
    inFlight = undefined;
    clearRetry();
    clearScheduledRefresh();
  };

  // Starts a foreground recovery attempt if needed, not already in flight, and currently in the foreground.
  const request = () => {
    // Do nothing if disposed, already recovered (`!pending`), already running (`inFlight !== undefined`), or backgrounded.
    if (disposed || !pending || inFlight !== undefined || !options.isForeground()) return;

    // Capture the active session identity; do nothing when logged out.
    const identity = options.captureIdentity();
    if (!identity) return;

    // Clear any pending backoff timer since we are starting an immediate attempt now.
    clearRetry();

    // Lock `inFlight` to the current `generation`.
    const attempt = generation;
    inFlight = attempt;

    // Helper: returns `true` only if this attempt is still active, foregrounded, and owned by `identity`.
    const current = () => !disposed && generation === attempt
      && options.isForeground() && options.isCurrent(identity);

    // Step 0 (optional): Wait smoothly for the native loopback bridge to finish
    // rebinding before calling `/auth/refresh` and reconnecting WebSockets.
    const validationPromise = options.waitForBridgeReady
      ? Promise.resolve()
        .then(() => (current() ? options.waitForBridgeReady?.() : undefined))
        .catch(() => undefined)
        .then(() => (current() ? options.validate() : undefined))
      : Promise.resolve().then(() => (current() ? options.validate() : undefined));

    // Step 1: Validate the session access token.
    void validationPromise.then((token) => {
      // Ignore the result if the app suspended, switched accounts, or disposed while `validate()` ran.
      if (!current()) return;

      // Treat a missing token as a validation failure so `catch` schedules a backoff retry.
      if (!token) throw new Error('Session validation did not return an access token');

      // Step 2: Token is valid — stamp foreground recovery so realtime socket onopen
      // deduplicates redundant query invalidations, resume live WebSockets immediately,
      // and mark recovery complete (`pending = false`) so simultaneous NetInfo/AppState
      // triggers coalesce into this single flight.
      stampForegroundRecoveryBootstrap();
      options.resume();
      pending = false;
      failures = 0;

      // Step 3: Yield briefly on native runtimes so the first interactive foreground frame
      // paints before firing the 6-endpoint HTTP bootstrap refresh, cancelling cleanly if
      // suspended again before firing.
      const runRefresh = () => {
        if (!current()) return Promise.resolve();
        stampForegroundRecoveryBootstrap();
        return Promise.resolve().then(() => options.refresh(identity)).catch((error) => {
          if (current()) options.onError(error);
        });
      };

      const effectiveRefreshDelayMs = resolveRefreshDelayMs();
      const shouldDeferRefresh = effectiveRefreshDelayMs > 0 || typeof globalThis.requestAnimationFrame === 'function';
      if (!shouldDeferRefresh) {
        return runRefresh();
      }

      clearScheduledRefresh();
      const armRefreshTimer = () => {
        if (!current()) return;
        if (effectiveRefreshDelayMs <= 0) {
          void runRefresh();
          return;
        }
        refreshTimer = schedule(() => {
          refreshTimer = undefined;
          void runRefresh();
        }, effectiveRefreshDelayMs);
      };

      if (typeof globalThis.requestAnimationFrame === 'function') {
        refreshFrame = globalThis.requestAnimationFrame(() => {
          refreshFrame = undefined;
          armRefreshTimer();
        });
      } else {
        armRefreshTimer();
      }
      return undefined;
    }).catch((error) => {
      // Ignore errors from superseded or backgrounded attempts.
      if (!current()) return;

      // Report the error to the caller's handler.
      options.onError(error);

      // If recovery is still pending (`validate()` failed before `resume()`), schedule an exponential backoff retry (max 30 s).
      if (pending) {
        const delay = Math.min(1_000 * 2 ** Math.min(failures++, 5), 30_000);
        timer = schedule(() => { timer = undefined; request(); }, delay);
      }
    }).finally(() => {
      // Release `inFlight` if it still points to this `attempt`.
      if (inFlight === attempt) inFlight = undefined;
    });
  };

  // Return the public control methods (`request`, `suspend`, `dispose`).
  return {
    request,
    suspend,
    dispose: () => { disposed = true; suspend(); },
  };
}

// ============================================================================
// FILE: src/query/coalescedSessionRefresh.ts
// PURPOSE: Debounced, in-flight-aware refresh scheduler scoped by an owner
//          object (such as a `QueryClient` or screen instance) and a session
//          `cacheNamespace`. Collapses bursts of post-trade cache invalidations
//          (e.g., rapid one-click market orders) into one refresh wave plus at
//          most one trailing refresh if new mutations finish while a refresh
//          is already running.
// ============================================================================

// Callback signature for a scheduled refresh task (may be synchronous or return a Promise).
type RefreshTask = () => Promise<unknown> | unknown;

// Per-(owner, namespace) state machine entry tracking timers and in-flight status.
type RefreshState = {
  // Active debounce timeout handle while waiting to start the next refresh.
  timer: ReturnType<typeof setTimeout> | null;

  // Unsubscribe callback when waiting on an external busy signal before refreshing.
  unsubscribeWakeup: (() => void) | null;

  // True while the `refresh` callback is currently executing.
  inFlight: boolean;

  // True if another `schedule` call arrived while `inFlight` was true.
  dirty: boolean;

  // True if `cancel` was called for this owner/namespace.
  cancelled: boolean;

  // Latest refresh callback to invoke when the timer fires.
  refresh: RefreshTask;

  // Optional error handler invoked if `refresh()` rejects.
  onError?: (error: unknown) => void;
};

export type CoalescedSessionRefreshOptions = Readonly<{
  /** When true, holds background refresh GETs until in-flight mutations drain. */
  shouldDefer?: () => boolean;

  /** Optional listener registration that wakes a deferred refresh immediately on drain. */
  subscribeWakeup?: (listener: () => void) => () => void;

  /** Fallback poll interval (ms) while `shouldDefer()` stays true. */
  deferRetryMs?: number;
}>;

// Public interface returned by `createCoalescedSessionRefreshScheduler`.
export type CoalescedSessionRefreshScheduler = Readonly<{
  // Schedules or coalesces a refresh task for `(owner, namespace)`.
  schedule: (
    owner: object,
    namespace: string,
    refresh: RefreshTask,
    onError?: (error: unknown) => void,
  ) => void;

  // Cancels pending or trailing refreshes for `owner` (for one `namespace` or all namespaces).
  cancel: (owner: object, namespace?: string) => void;
}>;

/**
 * Coalesces refresh side effects only. The mutation calls that request a
 * refresh are never queued, delayed, or concurrency-limited by this scheduler.
 */
export function createCoalescedSessionRefreshScheduler(
  delayMs = 75,
  options: CoalescedSessionRefreshOptions = {},
): CoalescedSessionRefreshScheduler {
  // Store per-namespace RefreshState maps inside a WeakMap keyed by `owner` so garbage-collected owners never leak.
  const statesByOwner = new WeakMap<object, Map<string, RefreshState>>();

  // Clamp the debounce delay to a non-negative number of milliseconds.
  const normalizedDelayMs = Math.max(0, delayMs);
  const deferRetryMs = Math.max(16, options.deferRetryMs ?? 120);

  // Retrieves or creates the namespace->RefreshState map for a given `owner` object.
  const getOwnerStates = (owner: object) => {
    const existing = statesByOwner.get(owner);
    if (existing) return existing;
    const created = new Map<string, RefreshState>();
    statesByOwner.set(owner, created);

    return created;
  };

  const clearWakeup = (state: RefreshState) => {
    if (state.unsubscribeWakeup) {
      state.unsubscribeWakeup();
      state.unsubscribeWakeup = null;
    }
  };

  // Removes a finished `RefreshState` entry and cleans up the owner's Map when empty.
  const removeState = (owner: object, namespace: string, state: RefreshState) => {
    clearWakeup(state);
    const ownerStates = statesByOwner.get(owner);
    if (!ownerStates || ownerStates.get(namespace) !== state) return;
    ownerStates.delete(namespace);
    if (ownerStates.size === 0) statesByOwner.delete(owner);
  };

  // Arms (or resets) the debounce timer for `state` and runs `state.refresh` when it fires.
  const arm = (
    owner: object,
    namespace: string,
    state: RefreshState,
    customDelayMs = normalizedDelayMs,
    preserveWakeup = false,
  ) => {
    // Do not arm if cancelled or already executing.
    if (state.cancelled || state.inFlight) return;

    // Reset any existing debounce timer so rapid bursts wait for `normalizedDelayMs` of quiet.
    if (state.timer) clearTimeout(state.timer);
    if (!preserveWakeup) {
      clearWakeup(state);
    }

    state.timer = setTimeout(() => {
      state.timer = null;
      if (state.cancelled || state.inFlight) return;
      if (options.shouldDefer?.()) {
        if (options.subscribeWakeup && !state.unsubscribeWakeup) {
          state.unsubscribeWakeup = options.subscribeWakeup(() => {
            if (!state.cancelled && !state.inFlight && !options.shouldDefer?.()) {
              clearWakeup(state);
              arm(owner, namespace, state, 0);
            }
          });
        }

        arm(owner, namespace, state, deferRetryMs, true);
        return;
      }

      clearWakeup(state);

      // Mark the batch as in-flight and clear the dirty flag before invoking `refresh`.
      state.inFlight = true;
      state.dirty = false;
      const refresh = state.refresh;

      // Execute `refresh` asynchronously inside a Promise chain to catch both sync throws and rejections.
      void Promise.resolve()
        .then(refresh)
        .catch((error) => {
          // Forward any error to the caller's optional error callback without crashing the process.
          state.onError?.(error);
        })
        .finally(() => {
          state.inFlight = false;
          if (state.cancelled) return;

          // If new schedule requests arrived while `inFlight`, re-arm one trailing refresh.
          if (state.dirty) {
            state.dirty = false;
            arm(owner, namespace, state);
          } else {
            // Otherwise, clean up the state entry.
            removeState(owner, namespace, state);
          }
        });
    }, customDelayMs);
  };

  return {
    // Schedules a coalesced refresh for `(owner, namespace)`.
    schedule: (owner, namespace, refresh, onError) => {
      const ownerStates = getOwnerStates(owner);
      let state = ownerStates.get(namespace);

      // Create a new state entry if none is active for this namespace, or update the callback in place.
      if (!state) {
        state = {
          timer: null,
          unsubscribeWakeup: null,
          inFlight: false,
          dirty: false,
          cancelled: false,
          refresh,
          onError,
        };

        ownerStates.set(namespace, state);
      } else {
        state.refresh = refresh;
        state.onError = onError;
      }

      // If a refresh is currently running, mark `dirty = true` so a single trailing refresh runs when it finishes.
      if (state.inFlight) {
        state.dirty = true;
        return;
      }

      // Otherwise, arm the debounce timer.
      arm(owner, namespace, state);
    },

    // Cancels pending timer(s) and suppresses trailing refreshes for `owner`.
    cancel: (owner, namespace) => {
      const ownerStates = statesByOwner.get(owner);
      if (!ownerStates) return;

      // Cancel either a specific namespace or every namespace owned by `owner`.
      const keys = namespace === undefined ? [...ownerStates.keys()] : [namespace];
      keys.forEach((key) => {
        const state = ownerStates.get(key);
        if (!state) return;
        state.cancelled = true;
        state.dirty = false;
        if (state.unsubscribeWakeup) {
          state.unsubscribeWakeup();
          state.unsubscribeWakeup = null;
        }

        if (state.timer) {
          clearTimeout(state.timer);
          state.timer = null;
        }

        ownerStates.delete(key);
      });

      if (ownerStates.size === 0) statesByOwner.delete(owner);
    },
  };
}

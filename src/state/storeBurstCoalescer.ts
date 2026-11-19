/**
 * Shared Zustand subscriber coalescer for high-churn stores during market-order bursts.
 *
 * Keeps synchronous `store.getState()` reads live and exact for execution paths while
 * deferring React UI subscriber notifications until `isMarketOrderBurstActive()` clears
 * (or the fallback bound elapses), avoiding mid-burst Chart/Trade re-render stalls.
 */
import {
  getMarketOrderBurstRemainingMs,
  isMarketOrderBurstActive,
  subscribeMarketOrderBurst,
} from '../api/orders/marketOrderInFlight';

type StoreApi<S> = {
  getState: () => S;
  subscribe: (listener: (state: S, prevState: S) => void) => () => void;
};

export type BurstCoalescedSubscribeOptions<S> = {
  fallbackMs?: number;
  maxDeferMs?: number;
  isDeferred?: (state: S, prevState: S) => boolean;
};

export type BurstCoalescedSubscribeController = {
  reset: () => void;
};

export function installBurstCoalescedSubscribe<S>(
  api: StoreApi<S>,
  options: BurstCoalescedSubscribeOptions<S> = {},
): BurstCoalescedSubscribeController {
  const fallbackMs = options.fallbackMs ?? 750;
  const maxDeferMs = Math.max(fallbackMs, options.maxDeferMs ?? 2500);
  const listeners = new Set<(state: S, prevState: S) => void>();
  let deferredPrevState: S | null = null;
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let burstUnsubscribe: (() => void) | null = null;
  let deferStartedAtMs = 0;

  const clearWakeup = () => {
    if (burstUnsubscribe) {
      burstUnsubscribe();
      burstUnsubscribe = null;
    }
  };

  const clearTimer = () => {
    if (notifyTimer) {
      clearTimeout(notifyTimer);
      notifyTimer = null;
    }
  };

  const flush = () => {
    clearTimer();
    const prevState = deferredPrevState;
    if (!prevState) {
      clearWakeup();
      deferStartedAtMs = 0;
      return;
    }

    if (
      deferStartedAtMs > 0 &&
      isMarketOrderBurstActive() &&
      Date.now() - deferStartedAtMs < maxDeferMs
    ) {
      const nextDelayMs = Math.max(80, Math.min(250, getMarketOrderBurstRemainingMs() + 50));
      notifyTimer = setTimeout(flush, nextDelayMs);
      (notifyTimer as { unref?: () => void }).unref?.();

      return;
    }

    clearWakeup();
    deferStartedAtMs = 0;
    deferredPrevState = null;
    const latestState = api.getState();
    listeners.forEach((listener) => {
      try {
        listener(latestState, prevState);
      } catch {
        // Isolate listener failures so one screen never breaks another.
      }
    });
  };

  const schedule = () => {
    if (deferStartedAtMs === 0) {
      deferStartedAtMs = Date.now();
    }

    const busy = isMarketOrderBurstActive();
    if (busy && !burstUnsubscribe) {
      burstUnsubscribe = subscribeMarketOrderBurst(() => {
        if (!isMarketOrderBurstActive()) {
          clearWakeup();
          clearTimer();
          flush();
        }
      });
    } else if (!busy) {
      clearWakeup();
    }

    if (notifyTimer && busy) {
      return;
    }

    clearTimer();
    const delayMs = busy ? Math.max(fallbackMs, getMarketOrderBurstRemainingMs() + 50) : 0;
    notifyTimer = setTimeout(flush, delayMs);
    (notifyTimer as { unref?: () => void }).unref?.();
  };

  const rawSubscribe = api.subscribe;
  rawSubscribe((state, prevState) => {
    if (isMarketOrderBurstActive() || options.isDeferred?.(state, prevState)) {
      if (!deferredPrevState) {
        deferredPrevState = prevState;
      }

      schedule();
      return;
    }

    clearTimer();
    clearWakeup();
    deferStartedAtMs = 0;
    const effectivePrevState = deferredPrevState ?? prevState;
    deferredPrevState = null;
    listeners.forEach((listener) => {
      listener(state, effectivePrevState);
    });
  });

  api.subscribe = (listener) => {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  };

  return {
    reset() {
      clearTimer();
      clearWakeup();
      deferStartedAtMs = 0;
      deferredPrevState = null;
    },
  };
}

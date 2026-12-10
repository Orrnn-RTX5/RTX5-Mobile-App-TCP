// =============================================================================
// FILE: src/state/storeBurstCoalescer.ts
//
// WHAT THIS FILE DOES (in simple words):
// Smooths out rapid bursts of store updates (such as many live quotes or trade
// events arriving while a user is firing back-to-back market orders) so React
// screens do not freeze from re-rendering dozens of times mid-order.
//
// HOW IT WORKS:
// - Synchronous reads (`store.getState()`) ALWAYS see the newest state right
//   away, so order-execution code never works on stale data.
// - React UI subscribers are temporarily paused and merged ("coalesced") into
//   one single notification as soon as the market-order burst finishes (or when
//   a safety maximum delay expires).
//
// WORDS USED:
// - Coalescing: Merging many rapid updates into one combined update so the UI
//   re-renders once with the latest state instead of stuttering on every tick.
// - Zustand store: Our lightweight React state container where screens subscribe
//   to changes in prices, positions, and balances.
// =============================================================================

import {
  getMarketOrderBurstRemainingMs,
  isMarketOrderBurstActive,
  subscribeMarketOrderBurst,
} from '../api/orders/marketOrderInFlight';
import {
  deferUntilAndroidKeyboardGlideSettled,
  isAndroidKeyboardGlidePaused,
} from '../ui/components/androidKeyboardGlideState';

type IosScrollPauseModule = {
  isIosScrollPaused: () => boolean;
  subscribeIosScrollPause: (listener: (paused: boolean) => void) => () => void;
};

let cachedIosScrollPause: IosScrollPauseModule | null | undefined;
function getIosScrollPause(): IosScrollPauseModule | null {
  if (cachedIosScrollPause !== undefined) {
    return cachedIosScrollPause;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../utils/iosScrollPauseState') as Partial<IosScrollPauseModule>;
    cachedIosScrollPause =
      typeof mod?.isIosScrollPaused === 'function' && typeof mod?.subscribeIosScrollPause === 'function'
        ? (mod as IosScrollPauseModule)
        : null;
  } catch {
    cachedIosScrollPause = null;
  }
  return cachedIosScrollPause;
}

function isIosScrollBusy(): boolean {
  return getIosScrollPause()?.isIosScrollPaused() === true;
}

// Minimal Zustand store interface required to wrap subscriber notifications.
type StoreApi<S> = {
  getState: () => S;
  subscribe: (listener: (state: S, prevState: S) => void) => () => void;
};

// Tuning knobs controlling fallback wait time, hard deferral cap, and optional
// per-transition deferral checks.
export type BurstCoalescedSubscribeOptions<S> = {
  fallbackMs?: number;
  maxDeferMs?: number;
  isDeferred?: (state: S, prevState: S) => boolean;
};

// Handle returned to the store so resets (like logout) can discard pending flushes.
export type BurstCoalescedSubscribeController = {
  reset: () => void;
};

// Wraps a store's `subscribe` method so UI listeners are coalesced during active
// market-order bursts while keeping direct `getState()` reads immediately up to date.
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
  let iosScrollUnsubscribe: (() => void) | null = null;
  let deferStartedAtMs = 0;

  // Unsubscribes from burst and iOS scroll-pause watchers when no flush is pending.
  const clearWakeup = () => {
    if (burstUnsubscribe) {
      burstUnsubscribe();
      burstUnsubscribe = null;
    }
    if (iosScrollUnsubscribe) {
      iosScrollUnsubscribe();
      iosScrollUnsubscribe = null;
    }
  };

  // Cancels any scheduled fallback flush delay timer.
  const clearTimer = () => {
    if (notifyTimer) {
      clearTimeout(notifyTimer);
      notifyTimer = null;
    }
  };

  // Delivers the latest merged state to all UI listeners once the burst clears
  // (or once the hard `maxDeferMs` ceiling is reached so screens never starve).
  const flush = () => {
    clearTimer();
    const prevState = deferredPrevState;
    if (!prevState) {
      clearWakeup();
      deferStartedAtMs = 0;
      return;
    }

    // If a burst, Android keyboard glide, or iOS scroll is still active and we have not hit the safety cap, snooze briefly.
    if (
      deferStartedAtMs > 0 &&
      (isMarketOrderBurstActive() || isAndroidKeyboardGlidePaused() || isIosScrollBusy()) &&
      Date.now() - deferStartedAtMs < maxDeferMs
    ) {
      if (isAndroidKeyboardGlidePaused()) {
        deferUntilAndroidKeyboardGlideSettled(flush);
      }
      if (isIosScrollBusy() && !iosScrollUnsubscribe) {
        const iosScrollPause = getIosScrollPause();
        if (iosScrollPause) {
          iosScrollUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
            if (!paused) {
              iosScrollUnsubscribe?.();
              iosScrollUnsubscribe = null;
              clearTimer();
              // Stagger store flush 1 frame behind QuoteRow live commits to avoid a single-frame scroll-end hitch.
              notifyTimer = setTimeout(flush, 16);
              (notifyTimer as { unref?: () => void }).unref?.();
            }
          });
        }
      }
      const nextDelayMs = isMarketOrderBurstActive()
        ? Math.max(80, Math.min(250, getMarketOrderBurstRemainingMs() + 50))
        : 120;
      notifyTimer = setTimeout(flush, nextDelayMs);
      (notifyTimer as { unref?: () => void }).unref?.();

      return;
    }

    // Notify every listener once with the newest state and the very first pre-burst state.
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

  // Arms both an immediate burst-end wakeup listener and a backup delay timer
  // so deferred notifications always flush cleanly even if burst state lingers.
  const schedule = () => {
    if (deferStartedAtMs === 0) {
      deferStartedAtMs = Date.now();
    }

    const marketBusy = isMarketOrderBurstActive();
    const keyboardBusy = isAndroidKeyboardGlidePaused();
    const iosScrollBusy = isIosScrollBusy();
    const busy = marketBusy || keyboardBusy || iosScrollBusy;
    if (marketBusy && !burstUnsubscribe) {
      burstUnsubscribe = subscribeMarketOrderBurst(() => {
        if (!isMarketOrderBurstActive()) {
          burstUnsubscribe?.();
          burstUnsubscribe = null;
          clearTimer();
          flush();
        }
      });
    } else if (!marketBusy && burstUnsubscribe) {
      burstUnsubscribe();
      burstUnsubscribe = null;
    }

    if (iosScrollBusy && !iosScrollUnsubscribe) {
      const iosScrollPause = getIosScrollPause();
      if (iosScrollPause) {
        iosScrollUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
          if (!paused) {
            iosScrollUnsubscribe?.();
            iosScrollUnsubscribe = null;
            clearTimer();
            notifyTimer = setTimeout(flush, 16);
            (notifyTimer as { unref?: () => void }).unref?.();
          }
        });
      }
    } else if (!iosScrollBusy && iosScrollUnsubscribe) {
      iosScrollUnsubscribe();
      iosScrollUnsubscribe = null;
    }

    if (keyboardBusy) {
      deferUntilAndroidKeyboardGlideSettled(flush);
    }

    if (notifyTimer && busy) {
      return;
    }

    clearTimer();
    const delayMs = marketBusy
      ? Math.max(fallbackMs, getMarketOrderBurstRemainingMs() + 50)
      : keyboardBusy || iosScrollBusy
        ? Math.min(fallbackMs, 480)
        : 0;
    notifyTimer = setTimeout(flush, delayMs);
    (notifyTimer as { unref?: () => void }).unref?.();
  };

  // Intercept every raw Zustand update: defer while a market-order burst, an
  // active Android keyboard glide, an active iOS scroll deceleration, or a
  // custom deferral predicate is active, otherwise forward synchronously right away.
  const rawSubscribe = api.subscribe;
  rawSubscribe((state, prevState) => {
    if (
      isMarketOrderBurstActive() ||
      isAndroidKeyboardGlidePaused() ||
      isIosScrollBusy() ||
      options.isDeferred?.(state, prevState)
    ) {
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

  // Replace the store's public `subscribe` with our coalesced listener registry.
  api.subscribe = (listener) => {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  };

  // Expose a reset handle so store teardowns/logouts drop any queued notification.
  return {
    reset() {
      clearTimer();
      clearWakeup();
      deferStartedAtMs = 0;
      deferredPrevState = null;
    },
  };
}

/**
 * Lightweight Zustand `subscribe` wrapper that ONLY coalesces subscriber
 * notifications across an active native Android/iOS keyboard glide
 * (`isAndroidKeyboardGlidePaused()`). Direct `getState()` reads always stay
 * synchronous and up to date, and queued notifications flush the instant the
 * keyboard settles (or on a short failsafe timeout).
 */
export function installAndroidKeyboardGlideCoalescedSubscribe<S>(
  api: StoreApi<S>,
  options: { maxDeferMs?: number } = {},
): BurstCoalescedSubscribeController {
  const maxDeferMs = Math.max(500, options.maxDeferMs ?? 1200);
  // Match iosScrollPauseState's 1200ms safety watchdog during active iOS deceleration
  // so long continuous momentum flings never stall mid-scroll beyond 1200ms.
  const iosScrollMaxDeferMs = Math.max(maxDeferMs, 1200);
  const listeners = new Set<(state: S, prevState: S) => void>();
  let deferredPrevState: S | null = null;
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let iosScrollUnsubscribe: (() => void) | null = null;
  let deferStartedAtMs = 0;

  const clearTimer = () => {
    if (notifyTimer) {
      clearTimeout(notifyTimer);
      notifyTimer = null;
    }
  };

  const clearIosScrollWakeup = () => {
    if (iosScrollUnsubscribe) {
      iosScrollUnsubscribe();
      iosScrollUnsubscribe = null;
    }
  };

  const flush = () => {
    clearTimer();
    const prevState = deferredPrevState;
    if (!prevState) {
      clearIosScrollWakeup();
      deferStartedAtMs = 0;
      return;
    }
    const scrollBusy = isIosScrollBusy();
    const effectiveMaxDeferMs = scrollBusy ? iosScrollMaxDeferMs : maxDeferMs;
    if (
      deferStartedAtMs > 0 &&
      (isAndroidKeyboardGlidePaused() || scrollBusy) &&
      Date.now() - deferStartedAtMs < effectiveMaxDeferMs
    ) {
      if (isAndroidKeyboardGlidePaused()) {
        deferUntilAndroidKeyboardGlideSettled(flush);
      }
      if (scrollBusy && !iosScrollUnsubscribe) {
        const iosScrollPause = getIosScrollPause();
        if (iosScrollPause) {
          iosScrollUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
            if (!paused) {
              clearIosScrollWakeup();
              clearTimer();
              notifyTimer = setTimeout(flush, 16);
              (notifyTimer as { unref?: () => void }).unref?.();
            }
          });
        }
      }
      const remainingMs = Math.max(16, effectiveMaxDeferMs - (Date.now() - deferStartedAtMs));
      notifyTimer = setTimeout(flush, Math.min(150, remainingMs));
      (notifyTimer as { unref?: () => void }).unref?.();
      return;
    }
    clearIosScrollWakeup();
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

  const rawSubscribe = api.subscribe;
  rawSubscribe((state, prevState) => {
    const scrollBusy = isIosScrollBusy();
    if (isAndroidKeyboardGlidePaused() || scrollBusy) {
      const now = Date.now();
      if (deferStartedAtMs === 0) {
        deferStartedAtMs = now;
      }
      const effectiveMaxDeferMs = scrollBusy ? iosScrollMaxDeferMs : maxDeferMs;
      if (now - deferStartedAtMs < effectiveMaxDeferMs) {
        if (!deferredPrevState) {
          deferredPrevState = prevState;
        }
        if (isAndroidKeyboardGlidePaused()) {
          deferUntilAndroidKeyboardGlideSettled(flush);
        }
        if (scrollBusy && !iosScrollUnsubscribe) {
          const iosScrollPause = getIosScrollPause();
          if (iosScrollPause) {
            iosScrollUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
              if (!paused) {
                clearIosScrollWakeup();
                clearTimer();
                notifyTimer = setTimeout(flush, 16);
                (notifyTimer as { unref?: () => void }).unref?.();
              }
            });
          }
        }
        if (!notifyTimer) {
          const remainingMs = Math.max(16, effectiveMaxDeferMs - (now - deferStartedAtMs));
          notifyTimer = setTimeout(flush, Math.min(500, remainingMs));
          (notifyTimer as { unref?: () => void }).unref?.();
        }
        return;
      }
    }

    clearTimer();
    clearIosScrollWakeup();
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
      clearIosScrollWakeup();
      deferStartedAtMs = 0;
      deferredPrevState = null;
    },
  };
}

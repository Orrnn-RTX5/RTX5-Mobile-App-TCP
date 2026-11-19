// =============================================================================
// FILE: sharedLock.ts
//
// A shared lock for the chart Buy / Sell buttons when one-click trading is OFF. In that mode a Buy
// / Sell tap opens the Order Ticket screen. The chart can show more than one set of trade buttons
// at the same time, so this lock (one value for the whole app) makes sure only one tap opens the
// ticket; a quick second tap is ignored until the lock is released. If something goes wrong and
// the lock is never released, it unlocks by itself after 2.5 seconds. One-click market orders
// (one-click ON) do not use this lock. Note: the current trade handler (useTradeHandler) does not
// import this file; only tests mention it.
// =============================================================================

// Trade side = buy or sell.
/**
 * Module-scoped shared lock for the one-click-OFF Order Ticket handoff when
 * multiple ChartTradeButtons variants are mounted on the same screen.
 * One-click market-order dispatch deliberately does not use this lock.
 */
import type { TradeSide } from '../../../../domain/tradeSide';

// Short enough that a second Buy/Sell after opening the ticket feels instant.
export const CHART_TRADE_TAP_RELEASE_DELAY_MS = 180;

/** If a launch/nav path dies without releasing, recover so Buy/Sell work again. */
export const CHART_TRADE_SHARED_LOCK_STALE_MS = 2_500;

// The lock state for the whole app: which side holds it (or nobody), since when, and a timer for a
// delayed release.
let chartTradeButtonSharedLockSide: TradeSide | null = null;
let chartTradeButtonSharedLockAcquiredAtMs = 0;
let chartTradeButtonSharedLockReleaseTimer: ReturnType<typeof setTimeout> | null = null;

// Cancels a waiting delayed release.
const clearSharedLockReleaseTimer = () => {
  if (chartTradeButtonSharedLockReleaseTimer) {
    clearTimeout(chartTradeButtonSharedLockReleaseTimer);
    chartTradeButtonSharedLockReleaseTimer = null;
  }
};

// Frees the lock at once.
const clearSharedLockNow = () => {
  clearSharedLockReleaseTimer();
  chartTradeButtonSharedLockSide = null;
  chartTradeButtonSharedLockAcquiredAtMs = 0;
};

// Tries to take the lock for a Buy or Sell tap. Returns true when the tap may continue.
export const acquireChartTradeButtonSharedLock = (side: TradeSide) => {
  // Someone already holds the lock.
  if (chartTradeButtonSharedLockSide !== null) {
    const heldForMs = Date.now() - chartTradeButtonSharedLockAcquiredAtMs;

    // Held only a short time: this tap is a duplicate, refuse it.
    // Recover from cancelled order-ticket launches that never released the lock.
    if (heldForMs < CHART_TRADE_SHARED_LOCK_STALE_MS) {
      return false;
    }

    // Held too long: the earlier launch must have failed, so free the lock and continue.
    clearSharedLockNow();
  }

  // Take the lock for this side and note the time.
  clearSharedLockReleaseTimer();
  chartTradeButtonSharedLockSide = side;
  chartTradeButtonSharedLockAcquiredAtMs = Date.now();

  return true;
};

// Frees the lock, now or after a short delay. Only the side that holds it can free it.
export const releaseChartTradeButtonSharedLock = (side: TradeSide, delayMs = 0) => {
  // The lock is free already or held by the other side: do nothing.
  if (chartTradeButtonSharedLockSide !== side) {
    return;
  }

  clearSharedLockReleaseTimer();

  // Delayed release: free the lock later, but only if the same side still holds it then.
  if (delayMs > 0) {
    chartTradeButtonSharedLockReleaseTimer = setTimeout(() => {
      if (chartTradeButtonSharedLockSide === side) {
        chartTradeButtonSharedLockSide = null;
        chartTradeButtonSharedLockAcquiredAtMs = 0;
      }

      chartTradeButtonSharedLockReleaseTimer = null;
    }, delayMs);

    return;
  }

  // No delay: free the lock now.
  chartTradeButtonSharedLockSide = null;
  chartTradeButtonSharedLockAcquiredAtMs = 0;
};

// Which side holds the lock right now (or nobody).
export const getChartTradeButtonSharedLockSide = (): TradeSide | null =>
  chartTradeButtonSharedLockSide;

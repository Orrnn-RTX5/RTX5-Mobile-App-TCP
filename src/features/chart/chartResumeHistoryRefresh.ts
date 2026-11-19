// =============================================================================
// FILE: chartResumeHistoryRefresh.ts
//
// WHAT THIS FILE DOES (in simple words)
// While the app is in the background (the user is in another app), its live
// price feed is paused. The candles of that time are therefore missing when
// the user comes back, and the chart shows a hole between the old candles and
// the new live candle.
//
// This small helper decides WHEN the chart should reload its latest candles to
// fill that hole:
//   1. The app was away for a real amount of time (not a short interruption
//      such as a permission dialog or the notification shade).
//   2. The app is on screen again.
//   3. The first live price has arrived again. That price proves the
//      connection is back, so the reload is not sent into a dead connection.
// Then it asks for ONE reload. Nothing is polled and nothing repeats.
//
// It holds no React code and touches no device API, so it can be tested alone.
// The chart screen connects it to the real app state, price feed and candles.
// =============================================================================

/** An absence shorter than this is ignored (15 seconds). */
export const CHART_RESUME_HISTORY_REFRESH_MIN_AWAY_MS = 15_000;

export type ChartResumeHistoryRefreshOptions = {
  /**
   * Starts listening for the next live price. It must call `onTick` when a
   * price arrives, and return a function that stops listening.
   */
  waitForFirstLiveTick: (onTick: () => void) => () => void;

  /** Reloads the latest candles of the chart that is on screen. */
  refreshHistory: () => void;

  /** Minimum absence that counts. Defaults to 15 seconds. */
  minAwayMs?: number;

  /** Clock, in milliseconds. Tests pass their own clock. */
  now?: () => number;
};

export type ChartResumeHistoryRefresh = {
  /** Call with every app state change ("active", "background", "inactive"). */
  handleAppState: (state: string | null | undefined) => void;

  /** Stops any pending wait. Call when the chart changes or is removed. */
  dispose: () => void;
};

export function createChartResumeHistoryRefresh(
  options: ChartResumeHistoryRefreshOptions,
): ChartResumeHistoryRefresh {
  const now = options.now ?? Date.now;
  const minAwayMs = Math.max(0, options.minAwayMs ?? CHART_RESUME_HISTORY_REFRESH_MIN_AWAY_MS);

  // When the app left the screen (null while it is on screen).
  let leftAtMs: number | null = null;

  // true once a real absence happened and the reload has not been asked yet.
  // It stays true over later short absences, so the hole is never forgotten.
  let refreshOwed = false;

  // Stops the current "wait for the first live price" (null when not waiting).
  let stopWaiting: (() => void) | null = null;
  let disposed = false;

  const cancelWait = () => {
    const stop = stopWaiting;
    stopWaiting = null;
    stop?.();
  };

  const startWaitingForLiveTick = () => {
    cancelWait();
    let ticked = false;
    const stop = options.waitForFirstLiveTick(() => {
      // Only the first price counts; later prices do nothing.
      if (ticked || disposed) return;
      ticked = true;
      cancelWait();
      if (!refreshOwed) return;
      refreshOwed = false;
      options.refreshHistory();
    });

    // The price may arrive while the listener is still being set up.
    if (ticked) {
      stop();
      return;
    }

    stopWaiting = stop;
  };

  return {
    handleAppState(state) {
      if (disposed) return;

      if (state === 'background' || state === 'inactive') {
        // The app left the screen: remember when (only the first time), and
        // stop listening for prices, because the feed is paused now.
        if (leftAtMs === null) leftAtMs = now();
        cancelWait();
        return;
      }

      // Any other value (for example "unknown" while the app is starting) says
      // nothing about leaving or coming back, so it is ignored.
      if (state !== 'active') return;

      // The app is on screen. Work out how long it was away.
      if (leftAtMs !== null) {
        const awayMs = now() - leftAtMs;
        leftAtMs = null;
        if (awayMs >= minAwayMs) refreshOwed = true;
      }

      if (refreshOwed && stopWaiting === null) {
        startWaitingForLiveTick();
      }
    },

    dispose() {
      disposed = true;
      cancelWait();
    },
  };
}

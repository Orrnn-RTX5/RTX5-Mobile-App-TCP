// =============================================================================
// FILE: chartTimeframeTransition.ts
//
// Switches the chart to a new timeframe (or symbol) without a blank flash. A timeframe is the time
// each candle covers (1 minute, 1 hour...). When the user picks a new one, the old chart stays on
// screen until the new candles are ready to draw, and only then the switch happens. The steps of
// one switch:
// 1. Start the first step when "schedule" says so. ChartScreen.native.tsx starts it at once, in the
//    tap itself, so the WebView swaps candles while the app is still busy with the tap.
// 2. Try a ready, cached chart for the new timeframe inside the WebView (fast path).
// 3. If there is none, prepare the candle data (from memory or the server) and send it.
// 4. Commit: tell the screen the switch is done (successful or not).
// A safety timer ends the switch as "failed" after 10 seconds, so a lost network reply still
// reaches the normal error / retry path. A newer request always cancels an older one. Used by
// ChartScreen.native.tsx, which supplies the actual steps.
// =============================================================================

// A function that runs work (at once, or later such as after the next drawn frame) and returns a
// cancel function.
type Schedule = (work: () => void) => () => void;

// The steps the caller supplies for one switch:
// - isCurrent: is this switch still wanted (the user did not pick something else)?
// - activateCached: try to show a ready chart from the WebView cache; returns false if it cannot
//   try.
// - prepare: get the candle data for the new timeframe.
// - activatePrepared: send that data to the chart; returns false if it cannot.
// - commit: finish the switch; "activated" says whether the new chart really showed.
type TimeframeTransition<T> = {
  isCurrent: () => boolean;
  activateCached: (settle: (activated: boolean) => void) => boolean;
  prepare: () => Promise<T>;
  activatePrepared: (data: T, settle: (activated: boolean) => void) => boolean;
  commit: (activated: boolean) => void;
};

// Builds a switcher. "schedule" decides when the first step runs; "timeoutMs" is the safety
// limit. Returns request (start a switch) and cancel (stop any running switch).
/** Keep the confirmed chart visible until its replacement is ready to paint. */
export function createChartTimeframeTransition<T>(schedule: Schedule, timeoutMs = 10_000) {
  // Counts requests; a switch only acts while its number is still the newest.
  let revision = 0;

  // Cancel functions for the waiting frame and the safety timer.
  let cancelFrame: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  // Stops the running switch: bump the counter so its late steps do nothing, and cancel the
  // waiting frame and the safety timer.
  const cancel = () => {
    revision += 1;
    cancelFrame?.();
    cancelFrame = undefined;
    clearTimeout(timeout);
    timeout = undefined;
  };

  // Starts a new switch. Any older switch is cancelled first.
  const request = (transition: TimeframeTransition<T>) => {
    cancel();
    const requestedRevision = revision;
    let finished = false;
    let preparing = false;

    // True while this switch is still running, still the newest, and still wanted by the screen.
    const current = () => !finished && revision === requestedRevision && transition.isCurrent();

    // Ends the switch once. Late or repeated calls are ignored.
    const finish = (activated: boolean) => {
      if (!current()) return;
      finished = true;
      clearTimeout(timeout);
      timeout = undefined;
      transition.commit(activated);
    };

    // Safety timer: if nothing finished in time, end the switch as failed.
    // A failed transport must still reach the normal chart error/retry path.
    timeout = setTimeout(() => finish(false), timeoutMs);

    // Slow path: get the candle data, then send it to the chart. Runs at most once, and only while
    // the switch is still current.
    const prepare = () => {
      if (!current() || preparing) return;
      preparing = true;

      // Start the work on the next tick. Load data only if the switch is still wanted.
      Promise.resolve().then(() => current() ? transition.prepare() : undefined).then(
        data => {
          // The user moved on while the data loaded, or nothing was loaded: stop quietly.
          if (!current() || data === undefined) return;

          // The chart could not take the data (for example no candles): end the switch as failed.
          if (!transition.activatePrepared(data, finish)) finish(false);
        },

      // Any error while loading also ends the switch as failed.
      ).catch(() => finish(false));
    };

    // The first step runs when the caller's schedule says so (ChartScreen: at once, in the tap).
    // Mapping and sending candles only happens on the slow path, after a cache miss.
    cancelFrame = schedule(() => {
      cancelFrame = undefined;

      // The switch was cancelled before this step ran.
      if (!current()) return;
      try {
        // Fast path: ask the WebView to show its cached chart. If it worked, finish with success.
        // If the cache had nothing, or the request could not even be sent, use the slow path.
        if (!transition.activateCached(activated => activated ? finish(true) : prepare())) prepare();
      } catch (_error) {
        // Any error in the fast path falls back to the slow path.
        prepare();
      }
    });
  };

  return { request, cancel };
}

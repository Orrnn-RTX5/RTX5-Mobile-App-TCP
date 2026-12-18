// ============================================================================
// FILE: src/utils/actionLatency.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   This file defines the touch-to-first-frame latency budgets (20ms for general
//   app taps, 10ms for critical Buy/Sell trade taps) and provides wrappers
//   (`runImmediateAction`, `runCriticalTradeAction`, `scheduleActionLatencyCheck`)
//   that optionally measure how long the JS thread takes to reach the next visual
//   frame after a user taps a button.
//
//   HOW IT CONNECTS TO THE UI:
//   - `FastPressable`, sidebar menu items, Order Ticket buttons, and Chart
//     one-click Buy/Sell buttons call these helpers so UI interactions stay
//     snappy and any >100ms frame block surfaces a dev warning during profiling.
// ============================================================================

// This is a local first-frame acknowledgement budget for app-side touch work.
// Network completion, native screen mounting, and backend responses are measured
// separately because they cannot be guaranteed inside one 20ms frame budget.
export const APP_ACTION_MAX_LATENCY_MS = 20;

// Stricter 10ms first-frame budget reserved for Buy/Sell trade execution buttons.
export const CRITICAL_TRADE_ACTION_MAX_LATENCY_MS = 10;

// Cooldown window (ms) used by fast-press guards to prevent accidental double-taps.
export const FAST_PRESS_GUARD_RESET_MS = 120;

// Samples older than 5 seconds are discarded as background/suspended-app noise.
const STALE_ACTION_LATENCY_SAMPLE_MS = 5000;

// Dev builds run unoptimised JS, so small overruns of the 20ms budget are
// normal there and not actionable. Only a delay a user can perceive (100ms)
// raises a LogBox warning; smaller overruns are still logged to Metro.
export const PERCEPTIBLE_ACTION_LATENCY_MS = 100;

// Returns a high-resolution monotonic timestamp in milliseconds when `performance.now` is available.
export function getInteractionNow() {
  return typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();
}

// Schedules a post-frame latency check in dev builds when `EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS=true`.
export function scheduleActionLatencyCheck(
  label: string,
  startedAtMs: number,
  budgetMs = APP_ACTION_MAX_LATENCY_MS,
) {
  // Skip completely in production builds so zero timers or closures are allocated.
  if (typeof __DEV__ === 'undefined' || !__DEV__) {
    return;
  }

  // Timing each tap adds frame callbacks, timers and LogBox work to the very
  // interaction being measured. Enable it only for an explicit profiling run.
  if (process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS !== 'true') {
    return;
  }

  // Track whether either `requestAnimationFrame` or the fallback `setTimeout` has already settled this sample.
  let settled = false;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

  // Callback invoked on the first animation frame (or timer tick) after the tap handler returns.
  const settle = () => {
    if (settled) {
      return;
    }

    settled = true;
    if (timeoutHandle !== null) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }

    const elapsedMs = getInteractionNow() - startedAtMs;

    // Ignore stale samples caused by debugger pauses or app backgrounding.
    if (elapsedMs > STALE_ACTION_LATENCY_SAMPLE_MS) {
      return;
    }

    // Always log sidebar menu first-frame timings when action latency profiling is enabled.
    if (label.startsWith('sidebar.menu.')) {
      console.info(`[ActionTiming] ${label} first frame ${Math.round(elapsedMs)}ms`);
    }

    // If the tap turn exceeded its target budget, log to Metro (or warn in LogBox if >100ms).
    if (elapsedMs > budgetMs) {
      const message =
        `[Action] ${label} first frame took ${Math.round(elapsedMs)}ms; budget is ${budgetMs}ms.`;
      if (elapsedMs > PERCEPTIBLE_ACTION_LATENCY_MS) {
        console.warn(message);
      } else {
        console.log(message);
      }
    }
  };

  // Race `requestAnimationFrame` against a short timer so we measure when the JS thread next yields for paint.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(settle);
  }

  timeoutHandle = setTimeout(settle, Math.min(16, Math.max(0, budgetMs)));
}

// Dynamic gate so production builds skip `performance.now()` on every tap while tests
// toggling `__DEV__` / `EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS` continue working seamlessly.
const isActionLatencyProfilingEnabled = (): boolean =>
  typeof __DEV__ !== 'undefined' &&
  __DEV__ &&
  typeof process !== 'undefined' &&
  process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS === 'true';

// Runs a UI action synchronously and schedules a first-frame latency check afterwards.
export function runImmediateAction<T>(
  label: string,
  action: () => T,
  budgetMs = APP_ACTION_MAX_LATENCY_MS,
): T {
  if (!isActionLatencyProfilingEnabled()) {
    return action();
  }
  const startedAtMs = getInteractionNow();
  try {
    return action();
  } finally {
    scheduleActionLatencyCheck(label, startedAtMs, budgetMs);
  }
}

// Runs a critical Buy/Sell trade UI action under the stricter 10ms first-frame budget.
export function runCriticalTradeAction<T>(
  label: string,
  action: () => T,
): T {
  return runImmediateAction(label, action, CRITICAL_TRADE_ACTION_MAX_LATENCY_MS);
}

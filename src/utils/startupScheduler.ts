/**
 * ============================================================================
 * FILE: src/utils/startupScheduler.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file schedules non-blocking post-paint and idle background work so that
 * startup warmups, chart WebView prewarming, and deferred module imports never
 * freeze the UI thread or compete with touch animations:
 *   - `scheduleAfterFirstFrame(work)`: Runs `work` right after the next painted
 *     visual frame (wrapping `scheduleAfterVisualFrame` with error catching).
 *   - `scheduleIdleWork(work, { delayMs, timeoutMs })`: Queues `work` into a
 *     shared FIFO idle queue that executes at most ONE job per idle slice (or
 *     per visual frame if `requestIdleCallback` is unavailable), yielding back
 *     to the UI between every job.
 * ============================================================================
 */

// Import the visual frame scheduler with bounded fallback timer recovery.
import { scheduleAfterVisualFrame } from './afterVisualFrame';

// Standard `IdleDeadline` shape passed to `requestIdleCallback` listeners.
type IdleDeadline = {
  didTimeout: boolean;
  timeRemaining: () => number;
};

// Numeric handle returned by `requestIdleCallback`.
type IdleCallbackHandle = number;

// Extended `globalThis` type with optional `requestIdleCallback` and `cancelIdleCallback`.
type IdleCapableGlobal = typeof globalThis & {
  requestIdleCallback?: (
    callback: (deadline: IdleDeadline) => void,
    options?: { timeout?: number },
  ) => IdleCallbackHandle;
  cancelIdleCallback?: (handle: IdleCallbackHandle) => void;
};

// Synchronous or asynchronous callback accepted by the startup scheduler.
type ScheduledWork = () => void | Promise<void>;

// Safely executes `work` and logs any synchronous throw or async Promise rejection.
const runWork = (work: ScheduledWork): void => {
  try {
    const result = work();
    const maybePromise = result as Promise<void> | undefined;
    if (maybePromise && typeof maybePromise.catch === 'function') {
      void maybePromise.catch((error) => {
        console.error('[StartupScheduler] Scheduled work failed', error);
      });
    }
  } catch (error) {
    console.error('[StartupScheduler] Scheduled work failed', error);
  }
};

// Schedules `work` to run right after the next visual frame paints and returns a cancel function.
export function scheduleAfterFirstFrame(work: ScheduledWork): () => void {
  return scheduleAfterVisualFrame(() => runWork(work));
}

// Optional warmups share one queue so several mounted screens cannot start
// their module loads/cache work in the same frame. Yield between each job.
const readyIdleWork = new Map<symbol, { work: ScheduledWork; deadline: number }>();

// Cancel function for the currently armed idle callback or visual frame turn.
let cancelIdleTurn: (() => void) | null = null;

// Earliest deadline (epoch ms) among all jobs currently armed in `readyIdleWork`.
let scheduledIdleDeadline = Infinity;

// Minimal native AppState shape loaded lazily so pure Node unit tests never require `react-native`.
type MinimalNativeAppState = {
  currentState?: string | null;
  addEventListener?: (
    event: 'change',
    listener: (nextState: string) => void,
  ) => { remove?: () => void };
};

// Short settle cooldown after genuine background -> active resume so queued idle
// warmups never burst onto the main thread during foreground session recovery.
const FOREGROUND_RESUME_IDLE_SETTLE_MS = 900;

let cachedNativeAppState: MinimalNativeAppState | null | undefined;
let backgroundResumeSubscription: { remove?: () => void } | null = null;
let wasNativeBackgrounded = false;
let resumeIdleSettleTimer: ReturnType<typeof setTimeout> | null = null;

function clearResumeIdleSettleTimer(): void {
  if (resumeIdleSettleTimer !== null) {
    clearTimeout(resumeIdleSettleTimer);
    resumeIdleSettleTimer = null;
  }
}

function getNativeAppState(): MinimalNativeAppState | null {
  if (cachedNativeAppState !== undefined) {
    return cachedNativeAppState;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      AppState?: MinimalNativeAppState;
      Platform?: { OS?: string };
    };
    if (rn?.Platform?.OS && rn.Platform.OS !== 'web' && rn.AppState) {
      cachedNativeAppState = rn.AppState;
      return cachedNativeAppState;
    }
  } catch {
    // Pure Node unit tests run without React Native.
  }
  cachedNativeAppState = null;
  return null;
}

function isNativeAppBackgrounded(): boolean {
  const appState = getNativeAppState();
  return appState?.currentState === 'background';
}

function ensureBackgroundResumeSubscription(): void {
  if (backgroundResumeSubscription) return;
  const appState = getNativeAppState();
  if (!appState || typeof appState.addEventListener !== 'function') return;
  try {
    wasNativeBackgrounded = appState.currentState === 'background';
    backgroundResumeSubscription = appState.addEventListener('change', (nextState: string) => {
      if (nextState === 'background') {
        wasNativeBackgrounded = true;
        clearResumeIdleSettleTimer();
        if (cancelIdleTurn) {
          cancelIdleTurn();
          cancelIdleTurn = null;
          scheduledIdleDeadline = Infinity;
        }
        return;
      }
      if (nextState === 'active') {
        if (wasNativeBackgrounded) {
          wasNativeBackgrounded = false;
          clearResumeIdleSettleTimer();
          resumeIdleSettleTimer = setTimeout(() => {
            resumeIdleSettleTimer = null;
            if (readyIdleWork.size > 0 && !isNativeAppBackgrounded()) {
              scheduleIdleTurn();
            }
          }, FOREGROUND_RESUME_IDLE_SETTLE_MS);
          (resumeIdleSettleTimer as { unref?: () => void }).unref?.();
          return;
        }
        if (readyIdleWork.size > 0 && resumeIdleSettleTimer === null) {
          scheduleIdleTurn();
        }
      }
    });
  } catch {
    backgroundResumeSubscription = null;
  }
}

// Arms the next idle turn (via `requestIdleCallback` + fallback timer, or `scheduleAfterFirstFrame`).
function scheduleIdleTurn(): void {
  if (readyIdleWork.size === 0) return;

  // Pause idle queue draining while backgrounded or settling from a foreground resume on native
  // so queued warmups never wake JS timers or pile onto Thread #0 during resume layout/recovery.
  if (isNativeAppBackgrounded() || resumeIdleSettleTimer !== null) {
    ensureBackgroundResumeSubscription();
    if (cancelIdleTurn) {
      cancelIdleTurn();
      cancelIdleTurn = null;
      scheduledIdleDeadline = Infinity;
    }
    return;
  }

  const idleGlobal = globalThis as IdleCapableGlobal;

  // If `requestIdleCallback` is not supported in this runtime, fall back to one visual frame per job.
  if (typeof idleGlobal.requestIdleCallback !== 'function') {
    if (cancelIdleTurn) return;
    cancelIdleTurn = scheduleAfterFirstFrame(runIdleTurn);
    return;
  }

  // Find the earliest deadline across all queued idle jobs.
  let deadline = Infinity;
  readyIdleWork.forEach(job => { deadline = Math.min(deadline, job.deadline); });

  // Keep the existing idle turn if it is already scheduled to fire at or before `deadline`.
  if (cancelIdleTurn && deadline >= scheduledIdleDeadline) return;
  cancelIdleTurn?.();
  scheduledIdleDeadline = deadline;
  const timeoutMs = Math.max(1, deadline - Date.now());
  let finished = false;
  let idleHandle: IdleCallbackHandle | undefined;

  // Pair `requestIdleCallback` with a hard `setTimeout` fallback in case native idle callbacks stall.
  const timer = setTimeout(run, timeoutMs);
  function cancel() {
    finished = true;
    clearTimeout(timer);
    if (idleHandle !== undefined) idleGlobal.cancelIdleCallback?.(idleHandle);
  }

  function run() {
    if (finished) return;
    cancel();
    runIdleTurn();
  }

  cancelIdleTurn = cancel;
  idleHandle = idleGlobal.requestIdleCallback(run, { timeout: timeoutMs });
}

// Pops and runs a single job from `readyIdleWork`, then schedules the next idle turn if more remain.
function runIdleTurn(): void {
  cancelIdleTurn = null;
  scheduledIdleDeadline = Infinity;
  if (isNativeAppBackgrounded() || resumeIdleSettleTimer !== null) {
    ensureBackgroundResumeSubscription();
    return;
  }
  const entry = readyIdleWork.entries().next().value;
  if (!entry) return;
  const [key, job] = entry;
  readyIdleWork.delete(key);
  runWork(job.work);
  scheduleIdleTurn();
}

// Queues `work` to run during an idle slice after optional `delayMs` (bounded by `timeoutMs`).
export function scheduleIdleWork(
  work: ScheduledWork,
  options: { delayMs?: number; timeoutMs?: number } = {},
): () => void {
  const { delayMs = 0, timeoutMs = 1500 } = options;
  const key = Symbol();
  let cancelled = false;
  let delayHandle: ReturnType<typeof setTimeout> | null = null;

  ensureBackgroundResumeSubscription();

  // Enqueues the job into `readyIdleWork` once its initial `delayMs` has elapsed.
  const request = () => {
    delayHandle = null;
    if (cancelled) {
      return;
    }

    readyIdleWork.set(key, { work, deadline: Date.now() + Math.max(1, timeoutMs) });
    scheduleIdleTurn();
  };

  if (delayMs > 0) {
    delayHandle = setTimeout(request, delayMs);
  } else {
    request();
  }

  // Return a cancellation function that removes the job and disarms the idle turn if the queue is now empty.
  return () => {
    cancelled = true;
    if (delayHandle) {
      clearTimeout(delayHandle);
      delayHandle = null;
    }

    readyIdleWork.delete(key);
    if (readyIdleWork.size === 0) {
      cancelIdleTurn?.();
      cancelIdleTurn = null;
      scheduledIdleDeadline = Infinity;
    }
  };
}

// ============================================================================
// FILE: src/ui/components/androidKeyboardGlideState.ts
// ============================================================================
//
// Pure TypeScript coordination state (zero React Native / Reanimated imports
// so Node-based unit tests can import callers directly) tracking whether an
// Android keyboard open/close GPU-translate glide is currently in flight.
//
// While a glide is in flight (~210 ms), background polling timers (1s quote
// freshness clock, 2s position poll, 3s gateway ping badge) skip/defer React
// commits so Fabric never triggers Reanimated's `shouldReanimatedSkipCommit()`
// mid-animation.
// ============================================================================

import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';

let glidePausedUntilMs = 0;
let failsafeTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleRegistered = false;
const deferredResumeCallbacks = new Set<() => void>();

function ensureLifecycleRegistration(): void {
  if (lifecycleRegistered) {
    return;
  }
  lifecycleRegistered = true;
  try {
    registerInteractionLifecycleHandler((phase) => {
      if (phase === 'suspend') {
        clearAndroidKeyboardGlidePaused();
      }
    });
  } catch {
    // Ignore in isolated test environments.
  }
}

ensureLifecycleRegistration();

function flushDeferredResumeCallbacks(): void {
  if (deferredResumeCallbacks.size === 0) {
    return;
  }
  const callbacks = Array.from(deferredResumeCallbacks);
  deferredResumeCallbacks.clear();
  for (const callback of callbacks) {
    try {
      callback();
    } catch {
      // One deferred observer error must never break resuming other work.
    }
  }
}

export function markAndroidKeyboardGlidePaused(durationMs: number): void {
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 450;
  const targetUntil = Date.now() + safeDuration;
  if (targetUntil > glidePausedUntilMs) {
    glidePausedUntilMs = targetUntil;
  }

  if (failsafeTimer !== null) {
    clearTimeout(failsafeTimer);
  }
  failsafeTimer = setTimeout(() => {
    failsafeTimer = null;
    if (Date.now() >= glidePausedUntilMs) {
      glidePausedUntilMs = 0;
      flushDeferredResumeCallbacks();
    }
  }, safeDuration + 16);
}

export function clearAndroidKeyboardGlidePaused(): void {
  glidePausedUntilMs = 0;
  if (failsafeTimer !== null) {
    clearTimeout(failsafeTimer);
    failsafeTimer = null;
  }
  flushDeferredResumeCallbacks();
}

export function isAndroidKeyboardGlidePaused(): boolean {
  if (glidePausedUntilMs <= 0) {
    return false;
  }
  if (Date.now() >= glidePausedUntilMs) {
    clearAndroidKeyboardGlidePaused();
    return false;
  }
  return true;
}

/**
 * If an Android keyboard glide is active, schedules `callback` to run once the
 * glide settles and returns `true`. Otherwise returns `false` so callers can
 * proceed immediately.
 */
export function deferUntilAndroidKeyboardGlideSettled(callback: () => void): boolean {
  if (!isAndroidKeyboardGlidePaused()) {
    return false;
  }
  deferredResumeCallbacks.add(callback);
  return true;
}

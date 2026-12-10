// =============================================================================
// FILE: src/utils/memoryPressure.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides a lightweight, zero-dependency, cross-platform (iOS + Android)
// memory-pressure event bus. Caches, hidden retained screens, and WebView HTML
// buffers register trim handlers here; `AppProviders` dispatches trims on iOS
// `memoryWarning` and whenever the app enters `'background'` on iOS or Android.
//
// WHY IT EXISTS:
// Prevents circular imports between `AppProviders`, UI screens, and low-level
// caches while letting every subsystem release non-essential RAM immediately
// under OS memory pressure or backgrounding.
// =============================================================================

export type MemoryPressureReason = 'background' | 'memoryWarning' | 'manual' | 'tradeClose';

export type MemoryPressureListener = (reason: MemoryPressureReason) => void;

const listeners = new Set<MemoryPressureListener>();
let lastBackgroundTrimAtMs = 0;
let lastTradeCloseTrimAtMs = 0;
let trimCount = 0;
let lastTrimReason: MemoryPressureReason | null = null;
let lastTrimAtMs = 0;
const BACKGROUND_TRIM_COOLDOWN_MS = 500;
const TRADE_CLOSE_TRIM_COOLDOWN_MS = 1500;

/**
 * Registers a callback invoked when the app trims memory (iOS memoryWarning or
 * iOS/Android backgrounding). Returns an unsubscribe handle.
 */
export function registerMemoryPressureListener(listener: MemoryPressureListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Dispatches a memory-trim pass to all registered listeners.
 * - `'memoryWarning'` and `'manual'` always execute immediately.
 * - `'background'` coalesces bursts within 500ms so duplicate lifecycle hooks do not thrash.
 * - `'tradeClose'` coalesces bursts within 1500ms so rapid post-close trims do not thrash.
 */
export function dispatchMemoryPressureTrim(reason: MemoryPressureReason): void {
  if (reason === 'background') {
    const now = Date.now();
    if (now - lastBackgroundTrimAtMs < BACKGROUND_TRIM_COOLDOWN_MS) {
      return;
    }
    lastBackgroundTrimAtMs = now;
  } else if (reason === 'tradeClose') {
    const now = Date.now();
    if (now - lastTradeCloseTrimAtMs < TRADE_CLOSE_TRIM_COOLDOWN_MS) {
      return;
    }
    lastTradeCloseTrimAtMs = now;
  }

  trimCount++;
  lastTrimReason = reason;
  lastTrimAtMs = Date.now();

  for (const listener of Array.from(listeners)) {
    try {
      listener(reason);
    } catch {
      // One failing trim callback must never block reclaiming RAM from other subsystems.
    }
  }
}

/**
 * Diagnostics object for monitoring memory pressure trim activity.
 */
export type MemoryPressureDiagnostics = {
  listenerCount: number;
  trimCount: number;
  lastTrimReason: MemoryPressureReason | null;
  lastTrimAtMs: number;
};

/**
 * Returns read-only diagnostics about memory pressure trim activity.
 */
export function getMemoryPressureDiagnostics(): MemoryPressureDiagnostics {
  return {
    listenerCount: listeners.size,
    trimCount,
    lastTrimReason,
    lastTrimAtMs,
  };
}

/** Test helper to inspect active listener count and reset background cooldown. */
export function __resetMemoryPressureForTests(): void {
  lastBackgroundTrimAtMs = 0;
  lastTradeCloseTrimAtMs = 0;
  trimCount = 0;
  lastTrimReason = null;
  lastTrimAtMs = 0;
}

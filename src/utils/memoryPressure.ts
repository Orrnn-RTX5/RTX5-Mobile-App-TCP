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

export type MemoryPressureReason = 'background' | 'memoryWarning' | 'manual' | 'tradeClose' | 'tradeBurst';

export type MemoryPressureListener = (reason: MemoryPressureReason) => void;

const listeners = new Set<MemoryPressureListener>();
let lastBackgroundTrimAtMs = 0;
let lastTradeCloseTrimAtMs = 0;
let lastTradeBurstTrimAtMs = 0;
let lastMemoryWarningTrimAtMs = 0;
let trimCount = 0;
let lastTrimReason: MemoryPressureReason | null = null;
let lastTrimAtMs = 0;
const BACKGROUND_TRIM_COOLDOWN_MS = 500;
const TRADE_CLOSE_TRIM_COOLDOWN_MS = 1500;
const TRADE_BURST_TRIM_COOLDOWN_MS = 3000;
// The OS can fire repeated low-memory warnings during one pressure episode.
// Running every registered trim listener synchronously on each repeat stacks
// dozens of cache/WebView teardowns into one JS turn, which can hang the app
// under low RAM. Coalesce repeats inside this window instead; the first
// warning always runs immediately, and callers that truly need a fresh pass
// can pass `{ force: true }`.
export const MEMORY_WARNING_TRIM_COOLDOWN_MS = 4_000;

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
 * Dispatches a memory-trim pass to all registered listeners, synchronously.
 * - `'manual'` always executes immediately.
 * - `'memoryWarning'` executes immediately on the first warning, then
 *   coalesces repeats within `MEMORY_WARNING_TRIM_COOLDOWN_MS` (4000ms) so a
 *   burst of OS low-memory warnings cannot stack every listener into one
 *   blocking JS turn. Pass `{ force: true }` to run a pass right away anyway.
 * - `'background'` coalesces bursts within 500ms so duplicate lifecycle hooks do not thrash.
 * - `'tradeClose'` coalesces bursts within 1500ms so rapid post-close trims do not thrash.
 * Listeners still run synchronously in one pass (each isolated by try/catch),
 * so callers and tests keep deterministic immediate execution for passes that run.
 */
export function dispatchMemoryPressureTrim(
  reason: MemoryPressureReason,
  options?: { force?: boolean },
): void {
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
  } else if (reason === 'tradeBurst') {
    const now = Date.now();
    if (now - lastTradeBurstTrimAtMs < TRADE_BURST_TRIM_COOLDOWN_MS) {
      return;
    }
    lastTradeBurstTrimAtMs = now;
  } else if (reason === 'memoryWarning' && !options?.force) {
    const now = Date.now();
    if (now - lastMemoryWarningTrimAtMs < MEMORY_WARNING_TRIM_COOLDOWN_MS) {
      return;
    }
    lastMemoryWarningTrimAtMs = now;
  } else if (reason === 'memoryWarning') {
    lastMemoryWarningTrimAtMs = Date.now();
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
  lastTradeBurstTrimAtMs = 0;
  lastMemoryWarningTrimAtMs = 0;
  trimCount = 0;
  lastTrimReason = null;
  lastTrimAtMs = 0;
}

/**
 * Clears only the trim cooldown clocks (including the memoryWarning window)
 * without touching diagnostics or listeners, so a test can dispatch the next
 * pass immediately without waiting out a cooldown.
 */
export function resetMemoryPressureCooldownForTest(): void {
  lastBackgroundTrimAtMs = 0;
  lastTradeCloseTrimAtMs = 0;
  lastTradeBurstTrimAtMs = 0;
  lastMemoryWarningTrimAtMs = 0;
}

/** Alias kept for test callers that use the double-underscore reset naming. */
export const __resetMemoryPressureCooldownForTests = resetMemoryPressureCooldownForTest;

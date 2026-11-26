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

export type MemoryPressureReason = 'background' | 'memoryWarning' | 'manual';

export type MemoryPressureListener = (reason: MemoryPressureReason) => void;

const listeners = new Set<MemoryPressureListener>();
let lastBackgroundTrimAtMs = 0;
const BACKGROUND_TRIM_COOLDOWN_MS = 500;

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
 */
export function dispatchMemoryPressureTrim(reason: MemoryPressureReason): void {
  if (reason === 'background') {
    const now = Date.now();
    if (now - lastBackgroundTrimAtMs < BACKGROUND_TRIM_COOLDOWN_MS) {
      return;
    }
    lastBackgroundTrimAtMs = now;
  }

  for (const listener of Array.from(listeners)) {
    try {
      listener(reason);
    } catch {
      // One failing trim callback must never block reclaiming RAM from other subsystems.
    }
  }
}

/** Test helper to inspect active listener count and reset background cooldown. */
export function __resetMemoryPressureForTests(): void {
  lastBackgroundTrimAtMs = 0;
}

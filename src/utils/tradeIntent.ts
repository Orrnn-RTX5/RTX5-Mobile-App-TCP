// ============================================================================
// FILE: src/utils/tradeIntent.ts
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
//   Records the exact monotonic timestamp when a trader taps a Buy or Sell
//   button in the UI so that order placement (`placeMarketOrder`) can measure
//   the true end-to-end tap-to-execution latency.
//
// HOW IT CONNECTS TO THE UI:
//   - UI Buy/Sell press handlers (in the Order Ticket screen and Chart quick
//     trade buttons) call `markTradeIntent()` as their very first synchronous
//     instruction upon user touch.
//   - The internal clock storage and staleness check (`takeTradeIntentStartedAt`)
//     are purely logical telemetry helpers and do not mutate UI state directly.
// ============================================================================

// Import the high-resolution monotonic clock helper used across API latency telemetry.
import { getApiLatencyNow } from './apiLatency';

/**
 * Tap-time mark for the order latency telemetry. Buy/Sell handlers call
 * `markTradeIntent()` as their very first instruction; `placeMarketOrder`
 * takes it as the start of the tap-to-result duration. Monotonic clock only.
 */

// Maximum age (10 seconds) for a recorded tap timestamp; older marks belong to aborted or validation-blocked taps.
const TRADE_INTENT_MAX_AGE_MS = 10_000;

// Module-scoped slot holding the most recent unclaimed Buy/Sell button tap timestamp (or `null` if none).
let pendingIntentAtMs: number | null = null;

// Called at the start of a UI Buy/Sell tap handler to stamp the exact moment the user initiated a trade.
export function markTradeIntent(): void {
  // Capture the current monotonic clock reading in milliseconds.
  pendingIntentAtMs = getApiLatencyNow();
}

/** Returns and clears the pending tap mark, or `fallbackAtMs` when none is fresh. */
export function takeTradeIntentStartedAt(fallbackAtMs: number = getApiLatencyNow()): number {
  // Read the stored tap timestamp into a local constant.
  const intentAtMs = pendingIntentAtMs;

  // Clear the slot immediately so subsequent orders cannot reuse the same tap mark.
  pendingIntentAtMs = null;

  // Fall back to `fallbackAtMs` if no tap was recorded, if clock skew occurred, or if the tap is older than 10s.
  if (intentAtMs === null || intentAtMs > fallbackAtMs || fallbackAtMs - intentAtMs > TRADE_INTENT_MAX_AGE_MS) {
    return fallbackAtMs;
  }

  // Return the fresh user tap timestamp so order latency includes pre-request UI/validation overhead.
  return intentAtMs;
}

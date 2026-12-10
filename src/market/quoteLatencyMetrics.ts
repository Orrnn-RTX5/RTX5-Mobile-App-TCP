// ============================================================================
// FILE: src/market/quoteLatencyMetrics.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Collects session-scoped, aggregate-only latency percentiles (`p50Ms`,
//   `p95Ms`, `p99Ms`) across the 5 stages of live quote delivery:
//     1. `sourceToReceipt`: Broker feed timestamp -> phone WebSocket receipt.
//     2. `receiptToCache`: Phone WebSocket receipt -> live quote row cache commit.
//     3. `cacheToVisibleRow`: Live quote row cache commit -> first rendered UI
//        animation frame on a visible Quotes row.
//     4. `receiptToVisibleRow`: `receiptToCache + cacheToVisibleRow`.
//     5. `sourceToVisibleRow`: `sourceToReceipt + receiptToCache + cacheToVisibleRow`.
//
//   Privacy & Memory Bounds:
//     - Each stage uses a circular ring buffer (`BoundedSamples`) capped at
//       `QUOTE_LATENCY_SAMPLE_CAPACITY` (512 numbers).
//     - The caller-provided `sessionKey` is used only to reset counters when
//       the user switches accounts/epochs and is NEVER exported in snapshots.
// ============================================================================

/**
 * Session-scoped, aggregate-only latency diagnostics for live quote delivery.
 *
 * This module deliberately never accepts or exports broker, account, symbol,
 * URL, or credential values. A caller-provided opaque session key is used only
 * to detect an epoch switch and is never included in diagnostics.
 */

// Identifiers for the 5 measured stages of the live quote delivery pipeline.
export type QuoteLatencyStage =
  | 'sourceToReceipt'
  | 'receiptToCache'
  | 'cacheToVisibleRow'
  | 'receiptToVisibleRow'
  | 'sourceToVisibleRow';

// Summary statistics (`count`, `p50Ms`, `p95Ms`, `p99Ms`) for a single latency stage.
export type QuoteLatencyPercentiles = Readonly<{
  count: number;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
}>;

// Full aggregate latency snapshot returned by `getQuoteLatencyMetricsSnapshot()`.
export type QuoteLatencyMetricsSnapshot = Readonly<{
  schemaVersion: 1;
  sessionActive: boolean;
  sampleCapacityPerStage: number;
  pendingVisibilitySamples: number;
  rejectedSampleCount: number;
  liveCacheCommitCount: number;
  quoteListCommitCount: number;
  stages: Readonly<Record<QuoteLatencyStage, QuoteLatencyPercentiles>>;
}>;

// Input timing payload passed to `recordQuoteCacheCommit` when a quote is written to the row cache.
export type QuoteCacheCommitTiming = Readonly<{
  sessionKey: string;
  updateSeq: number;
  sourceTimestampMs?: number;
  receivedTimestampMs: number;
  receiptMonotonicTimestampMs?: number;
  cacheTimestampMs?: number;
  cacheMonotonicTimestampMs?: number;
}>;

// Input timing payload passed to `recordQuoteRowVisible` on the first frame after a row renders `updateSeq`.
export type QuoteRowVisibleTiming = Readonly<{
  sessionKey: string;
  updateSeq: number;
  visibleMonotonicTimestampMs?: number;
}>;

/** A storage bound, not a performance target or release SLO. */
// Maximum number of latency samples retained per stage in the circular buffer (512).
export const QUOTE_LATENCY_SAMPLE_CAPACITY = 512;

// Reject deltas large enough to indicate incompatible clocks/corrupt input.
// This is a data-quality guard only; it is not an application latency target.
const MAX_VALID_CLOCK_DELTA_MS = 24 * 60 * 60 * 1_000;

// Fixed-capacity circular ring buffer storing numeric latency samples in insertion order.
class BoundedSamples {
  // Pre-allocated backing array of length `QUOTE_LATENCY_SAMPLE_CAPACITY`.
  private readonly values = new Array<number>(QUOTE_LATENCY_SAMPLE_CAPACITY);

  // Number of valid samples currently stored (`0..512`).
  private count = 0;

  // Next write index (`0..511`), wrapping around modulo `QUOTE_LATENCY_SAMPLE_CAPACITY`.
  private nextIndex = 0;

  // Appends a sample to the ring buffer, overwriting the oldest sample once full.
  public push(value: number): void {
    this.values[this.nextIndex] = value;
    this.nextIndex = (this.nextIndex + 1) % QUOTE_LATENCY_SAMPLE_CAPACITY;
    this.count = Math.min(this.count + 1, QUOTE_LATENCY_SAMPLE_CAPACITY);
  }

  // Resets the ring buffer to empty in O(1) time.
  public clear(): void {
    this.count = 0;
    this.nextIndex = 0;
  }

  // Returns all stored samples in chronological order as a plain number array.
  public toArray(): number[] {
    if (this.count < QUOTE_LATENCY_SAMPLE_CAPACITY) {
      return this.values.slice(0, this.count);
    }

    return [
      ...this.values.slice(this.nextIndex),
      ...this.values.slice(0, this.nextIndex),
    ];
  }
}

// Intermediate timing stored at cache-commit time while waiting for the row's first visible frame.
type PendingVisibilityTiming = Readonly<{
  cacheMonotonicTimestampMs: number;
  receiptToCacheMs?: number;
  sourceToCacheMs?: number;
}>;

// Per-stage circular sample buffers.
const samples: Record<QuoteLatencyStage, BoundedSamples> = {
  sourceToReceipt: new BoundedSamples(),
  receiptToCache: new BoundedSamples(),
  cacheToVisibleRow: new BoundedSamples(),
  receiptToVisibleRow: new BoundedSamples(),
  sourceToVisibleRow: new BoundedSamples(),
};

// Map from `updateSeq` -> `PendingVisibilityTiming`, bounded to `QUOTE_LATENCY_SAMPLE_CAPACITY` entries.
const pendingVisibilityByUpdateSeq = new Map<number, PendingVisibilityTiming>();

// Opaque key identifying the current session epoch (never exported in snapshots).
let activeSessionKey = '';

// Count of timing samples rejected due to invalid/negative clock deltas or invalid sequence numbers.
let rejectedSampleCount = 0;

// Count of live quote cache commits recorded in the current session.
let liveCacheCommitCount = 0;

// Count of parent `QuotesScreen` list render commits recorded in the current session.
let quoteListCommitCount = 0;

// Returns a high-resolution monotonic timestamp (`performance.now()`) if available, falling back to `Date.now()`.
export const quoteLatencyMonotonicNow = (): number => {
  const performanceNow = globalThis.performance?.now;
  if (typeof performanceNow === 'function') {
    return performanceNow.call(globalThis.performance);
  }

  return Date.now();
};

// Returns `true` if `value` is a finite non-negative number (`>= 0`).
const isValidTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

// Computes `end - start` if both timestamps are valid and the delta is in `[0, MAX_VALID_CLOCK_DELTA_MS]`, else `null`.
const validDelta = (end: number, start: number): number | null => {
  if (!isValidTimestamp(end) || !isValidTimestamp(start)) {
    return null;
  }

  const delta = end - start;
  return delta >= 0 && delta <= MAX_VALID_CLOCK_DELTA_MS ? delta : null;
};

// Pushes a valid non-negative `value` into `samples[stage]`, or increments `rejectedSampleCount` if invalid.
const addSample = (stage: QuoteLatencyStage, value: number | null): boolean => {
  if (value === null || !Number.isFinite(value) || value < 0) {
    rejectedSampleCount += 1;
    return false;
  }

  samples[stage].push(value);
  return true;
};

// Clears all 5 stage buffers, pending row visibility map, and counters.
const clearSamples = (): void => {
  (Object.keys(samples) as QuoteLatencyStage[]).forEach((stage) => samples[stage].clear());
  pendingVisibilityByUpdateSeq.clear();
  rejectedSampleCount = 0;
  liveCacheCommitCount = 0;
  quoteListCommitCount = 0;
};

// Ensures `activeSessionKey` matches `sessionKey`, clearing all prior session samples if the key changed.
const bindSession = (sessionKey: string): boolean => {
  if (!sessionKey) {
    return false;
  }

  if (activeSessionKey !== sessionKey) {
    clearSamples();
    activeSessionKey = sessionKey;
  }

  return true;
};

// Returns `true` when `value` is a positive safe integer (`>= 1`).
const isValidUpdateSeq = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

// Stores `timing` under `updateSeq` and evicts the oldest entry if the map exceeds `QUOTE_LATENCY_SAMPLE_CAPACITY`.
const storePendingVisibility = (
  updateSeq: number,
  timing: PendingVisibilityTiming,
): void => {
  if (pendingVisibilityByUpdateSeq.has(updateSeq)) {
    pendingVisibilityByUpdateSeq.delete(updateSeq);
  }

  pendingVisibilityByUpdateSeq.set(updateSeq, timing);
  while (pendingVisibilityByUpdateSeq.size > QUOTE_LATENCY_SAMPLE_CAPACITY) {
    const oldest = pendingVisibilityByUpdateSeq.keys().next().value as number | undefined;
    if (oldest === undefined) break;
    pendingVisibilityByUpdateSeq.delete(oldest);
  }
};

/** Records one accepted websocket tick after it has been committed to the row cache. */
// Records `receiptToCache` and `sourceToReceipt` samples and stages a pending entry for `recordQuoteRowVisible`.
export const recordQuoteCacheCommit = (timing: QuoteCacheCommitTiming): void => {
  // Release builds skip quote visibility reporting (`QuotesScreen` guards `recordQuoteRowVisible`
  // with `__DEV__`), so return early here to avoid allocating 512 unconsumed timing objects per burst.
  if (typeof __DEV__ !== 'undefined' && !__DEV__) {
    return;
  }

  if (!bindSession(timing.sessionKey) || !isValidUpdateSeq(timing.updateSeq)) {
    rejectedSampleCount += 1;
    return;
  }

  liveCacheCommitCount += 1;

  // Resolve wall-clock and monotonic cache-commit timestamps.
  const cacheTimestampMs = timing.cacheTimestampMs ?? Date.now();
  const cacheMonotonicTimestampMs =
    timing.cacheMonotonicTimestampMs ?? quoteLatencyMonotonicNow();

  // Prefer the monotonic clock delta for `receiptToCache`; fall back to wall-clock delta if monotonic receipt was omitted.
  const monotonicReceiptToCache =
    timing.receiptMonotonicTimestampMs === undefined
      ? null
      : validDelta(cacheMonotonicTimestampMs, timing.receiptMonotonicTimestampMs);

  const wallReceiptToCache = validDelta(cacheTimestampMs, timing.receivedTimestampMs);
  const receiptToCacheMs = monotonicReceiptToCache ?? wallReceiptToCache;
  const receiptRecorded = addSample('receiptToCache', receiptToCacheMs);

  // Compute and record `sourceToReceipt` if `sourceTimestampMs` was provided by the feed.
  const sourceToReceiptMs =
    timing.sourceTimestampMs === undefined
      ? null
      : validDelta(timing.receivedTimestampMs, timing.sourceTimestampMs);

  const sourceRecorded =
    timing.sourceTimestampMs === undefined
      ? false
      : addSample('sourceToReceipt', sourceToReceiptMs);

  // Store pending timing keyed by `updateSeq` so `recordQuoteRowVisible` can complete the end-to-end stages.
  storePendingVisibility(timing.updateSeq, {
    cacheMonotonicTimestampMs,
    ...(receiptRecorded ? { receiptToCacheMs: receiptToCacheMs as number } : {}),
    ...(sourceRecorded && receiptRecorded
      ? { sourceToCacheMs: (sourceToReceiptMs as number) + (receiptToCacheMs as number) }
      : {}),
  });
};

/** Counts committed QuotesScreen list renders without creating a React subscription. */
// Increments `quoteListCommitCount` when `sessionKey` matches the active session.
export const recordQuoteListCommit = (sessionKey: string): void => {
  if (sessionKey && sessionKey === activeSessionKey) {
    quoteListCommitCount += 1;
  }
};

/** Records the first animation frame after a row observes a new cache update sequence. */
// Completes `cacheToVisibleRow`, `receiptToVisibleRow`, and `sourceToVisibleRow` for `timing.updateSeq`.
export const recordQuoteRowVisible = (timing: QuoteRowVisibleTiming): void => {
  // Ignore visibility callbacks from an inactive or older session.
  if (!timing.sessionKey || timing.sessionKey !== activeSessionKey) {
    return;
  }

  // Reject invalid `updateSeq` values.
  if (!isValidUpdateSeq(timing.updateSeq)) {
    rejectedSampleCount += 1;
    return;
  }

  // Look up and consume the pending cache-commit entry (so duplicate frame reports are ignored).
  const pending = pendingVisibilityByUpdateSeq.get(timing.updateSeq);
  if (!pending) {
    return;
  }

  pendingVisibilityByUpdateSeq.delete(timing.updateSeq);

  // Compute `cacheToVisibleRow` using the monotonic clock.
  const visibleAt = timing.visibleMonotonicTimestampMs ?? quoteLatencyMonotonicNow();
  const cacheToVisibleMs = validDelta(visibleAt, pending.cacheMonotonicTimestampMs);
  if (!addSample('cacheToVisibleRow', cacheToVisibleMs)) {
    return;
  }

  // If `receiptToCacheMs` was valid, record total `receiptToVisibleRow`.
  if (pending.receiptToCacheMs !== undefined) {
    addSample('receiptToVisibleRow', pending.receiptToCacheMs + (cacheToVisibleMs as number));
  }

  // If `sourceToCacheMs` was valid, record total `sourceToVisibleRow`.
  if (pending.sourceToCacheMs !== undefined) {
    addSample('sourceToVisibleRow', pending.sourceToCacheMs + (cacheToVisibleMs as number));
  }
};

// Returns the nearest-rank (`Math.ceil(rank * length) - 1`) percentile rounded to 3 decimal places, or `null` if empty.
const percentile = (sorted: readonly number[], rank: number): number | null => {
  if (sorted.length === 0) return null;
  const index = Math.max(0, Math.ceil(rank * sorted.length) - 1);
  return Math.round(sorted[index] * 1_000) / 1_000;
};

// Sorts the current samples for `stage` and computes `{ count, p50Ms, p95Ms, p99Ms }`.
const summarize = (stage: QuoteLatencyStage): QuoteLatencyPercentiles => {
  const sorted = samples[stage].toArray().sort((a, b) => a - b);

  return Object.freeze({
    count: sorted.length,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    p99Ms: percentile(sorted, 0.99),
  });
};

/** Returns aggregate-only diagnostics; session identity and per-symbol data are never exposed. */
// Builds and freezes the complete `QuoteLatencyMetricsSnapshot`.
export const getQuoteLatencyMetricsSnapshot = (): QuoteLatencyMetricsSnapshot =>
  Object.freeze({
    schemaVersion: 1,
    sessionActive: Boolean(activeSessionKey),
    sampleCapacityPerStage: QUOTE_LATENCY_SAMPLE_CAPACITY,
    pendingVisibilitySamples: pendingVisibilityByUpdateSeq.size,
    rejectedSampleCount,
    liveCacheCommitCount,
    quoteListCommitCount,
    stages: Object.freeze({
      sourceToReceipt: summarize('sourceToReceipt'),
      receiptToCache: summarize('receiptToCache'),
      cacheToVisibleRow: summarize('cacheToVisibleRow'),
      receiptToVisibleRow: summarize('receiptToVisibleRow'),
      sourceToVisibleRow: summarize('sourceToVisibleRow'),
    }),
  });

/** Clears all aggregates and the opaque session binding on logout/epoch transition. */
// Resets all stage samples, counters, and `activeSessionKey`.
export const resetQuoteLatencyMetrics = (): void => {
  clearSamples();
  activeSessionKey = '';
};

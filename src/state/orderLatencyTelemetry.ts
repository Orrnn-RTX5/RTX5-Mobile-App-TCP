// ============================================================================
// FILE: src/state/orderLatencyTelemetry.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Process-wide, in-memory ring buffer (`ORDER_LATENCY_BUFFER_LIMIT` = 200)
//   for order execution latency telemetry samples (`OrderLatencySample`):
//     1. `recordOrderLatencySample(input)`: Assigns a monotonic `sequence`,
//        wall-clock `recordedAtEpochMs`, and 8-character `traceId` derived from
//        `clientOrderId`, appends the sample to `samples` (evicting the oldest
//        when > 200), and notifies subscribers on the next macrotask
//        (`setTimeout(..., 0)`) so telemetry never slows down order execution.
//     2. `getOrderLatencySamples()` and `subscribeOrderLatencySamples(listener)`:
//        Provide snapshot reads and live subscriptions for the Journal model.
// ============================================================================

/**
 * Process-wide, in-memory order latency telemetry (port of the web
 * terminal's `orderLatencyTelemetry.ts`). The Journal builds its local
 * "Terminal" trade rows and the "Last trade latency" readout from it.
 *
 * Deliberately NOT persisted: it is lost on restart, and server journal rows
 * are the durable record.
 */

// Terminal outcome classification of an order placement attempt.
export type OrderTerminalStatus = 'filled' | 'rejected' | 'expired' | 'failed';

// Lifecycle phase of a recorded order latency sample.
export type OrderLatencyPhase =
  | 'placement_terminal'
  | 'order_filled'
  | 'order_rejected'
  | 'rest_completed'
  | 'rest_failed'
  | (string & {});

// Complete recorded order latency sample stored in the ring buffer.
export type OrderLatencySample = {
  /** Monotonically increasing; assigned by the buffer. */
  sequence: number;

  /** Wall clock (Date.now()); becomes the journal row datetime. */
  recordedAtEpochMs: number;

  // Lifecycle phase name (e.g. `'placement_terminal'`).
  phase: OrderLatencyPhase;

  // Transport over which the order command completed (`'websocket'` or `'rest'`).
  transport: 'websocket' | 'rest';

  /** Last 8 characters of clientOrderId, or "unknown". */
  traceId: string;

  /** The same id sent to the server as client_order_id. */
  clientOrderId?: string;

  /** Journal session scope captured when the order was placed. */
  sessionScope?: string;

  // Instrument symbol (e.g. `'EURUSD'`, `'XAUUSD'`).
  symbol?: string;

  // Order direction (`'buy'` or `'sell'`).
  side?: 'buy' | 'sell';

  // Order volume in lots.
  volume?: number;

  // Final terminal status of the order attempt.
  terminalStatus?: OrderTerminalStatus;

  // Normalized backend error code when rejected or failed.
  errorCode?: string;

  // Human-readable error message when rejected or failed.
  errorMessage?: string;

  /** Backend-measured execution duration in milliseconds (`0x39.execMicros / 1000` or server header/body), when available. */
  backendLatencyMs?: number;

  /** Tap-to-result duration from a MONOTONIC clock. */
  totalMs?: number;

  // Optional realtime terminal WebSocket round-trip duration in milliseconds.
  terminalRttMs?: number;

  // Optional HTTP REST round-trip duration in milliseconds.
  restRttMs?: number;
};

/** Returns backend execution latency when present on a sample, falling back to `totalMs` when omitted. */
export function resolveOrderSampleLatencyMs(
  sample: Pick<OrderLatencySample, 'backendLatencyMs' | 'totalMs'>,
): number | undefined {
  if (
    typeof sample.backendLatencyMs === 'number' &&
    Number.isFinite(sample.backendLatencyMs) &&
    sample.backendLatencyMs >= 0
  ) {
    return sample.backendLatencyMs;
  }

  return typeof sample.totalMs === 'number' && Number.isFinite(sample.totalMs)
    ? sample.totalMs
    : undefined;
}

// Caller input passed to `recordOrderLatencySample` (`sequence` and `traceId` are computed automatically).
export type OrderLatencySampleInput = Omit<OrderLatencySample, 'sequence' | 'recordedAtEpochMs' | 'traceId'> & {
  recordedAtEpochMs?: number;
};

// Maximum number of samples retained in memory at any time.
export const ORDER_LATENCY_BUFFER_LIMIT = 200;

// In-memory ring buffer array (oldest first, newest last).
let samples: OrderLatencySample[] = [];

// Monotonically increasing sample sequence counter.
let sequence = 0;

// Registered listener callbacks notified on new samples.
const listeners = new Set<(sample: OrderLatencySample) => void>();

// Extracts the last 8 characters of `clientOrderId` as a compact trace ID, or `'unknown'` if blank.
export function traceIdFor(clientOrderId: string | undefined): string {
  const id = clientOrderId?.trim();
  return id ? id.slice(-8) : 'unknown';
}

/**
 * Stores the sample synchronously and notifies subscribers on the next task,
 * so diagnostics never delay the order result reaching the UI.
 */
export function recordOrderLatencySample(input: OrderLatencySampleInput): OrderLatencySample {
  // Assign the next monotonic sequence number.
  sequence += 1;

  // Build the normalized sample record.
  const sample: OrderLatencySample = {
    ...input,
    sequence,
    recordedAtEpochMs: input.recordedAtEpochMs ?? Date.now(),
    traceId: traceIdFor(input.clientOrderId),
  };

  // Append to the buffer and trim oldest entries if over `ORDER_LATENCY_BUFFER_LIMIT`.
  samples.push(sample);
  if (samples.length > ORDER_LATENCY_BUFFER_LIMIT) {
    samples = samples.slice(samples.length - ORDER_LATENCY_BUFFER_LIMIT);
  }

  // Notify subscribers asynchronously on the next macrotask turn.
  if (listeners.size > 0) {
    setTimeout(() => {
      for (const listener of [...listeners]) {
        try {
          listener(sample);
        } catch {
          // A diagnostics subscriber must never break other subscribers.
        }
      }
    }, 0);
  }

  return sample;
}

/** Snapshot copy, oldest first. */
export function getOrderLatencySamples(): OrderLatencySample[] {
  return samples.slice();
}

// Subscribes `listener` to newly recorded latency samples and returns an unsubscribe function.
export function subscribeOrderLatencySamples(listener: (sample: OrderLatencySample) => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** Clears recorded order latency samples on account switch/logout while preserving active subscribers. */
export function clearOrderLatencyTelemetry(): void {
  samples = [];
}

/** Test-only reset. */
export function resetOrderLatencyTelemetryForTests(): void {
  samples = [];
  sequence = 0;
  listeners.clear();
}

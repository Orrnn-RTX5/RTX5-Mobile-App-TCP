// ============================================================================
// FILE: src/market/marketDataTelemetry.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Maintains an in-memory, bounded (max 200 events) ring buffer of market-data
//   lifecycle events (`recordMarketDataEvent`) and live socket operational
//   counters (`getMarketDataOperationalMetricsSnapshot`):
//     1. Every event's `details` payload is automatically sanitized through
//        `redactDiagnosticValue` so tokens, passwords, and query secrets can
//        never leak into support snapshots.
//     2. `fingerprintMarketDataHost` hashes URLs or hostnames using 32-bit
//        FNV-1a into an 8-character hex fingerprint so support logs can correlate
//        endpoints without exposing raw broker domain names.
//     3. Tracks `liveQuoteSocketCount`, `reconnectInProgress`,
//        `lastReconnectDurationMs`, and `completedReconnectCount` as socket
//        lifecycle events (`reconnect_scheduled`, `socket_open`, `socket_close`)
//        are recorded.
// ============================================================================

// Central security redaction utility that strips tokens, credentials, and query secrets from diagnostic objects.
import { redactDiagnosticValue } from '../utils/securityRedaction';

// Allowed event category names recorded in market-data telemetry.
export type MarketDataEventName =
  | 'directory_schema_result'
  | 'bootstrap_gate'
  | 'session_epoch_changed'
  | 'auth_outcome'
  | 'refresh_outcome'
  | 'socket_open'
  | 'socket_close'
  | 'reconnect_scheduled'
  | 'subscribe_ack'
  | 'health_transition'
  | 'payload_dropped'
  | 'trade_blocked'
  | 'modify_position';

// Immutable structure of a single recorded telemetry event.
export type MarketDataTelemetryEvent = Readonly<{
  // Category name of the event.
  name: MarketDataEventName;

  // Wall-clock timestamp (`Date.now()`) when the event was recorded.
  recordedAt: number;

  // Redacted metadata payload describing the event.
  details: unknown;
}>;

// Maximum number of recent telemetry events retained in memory.
const MAX_EVENTS = 200;

// Rate-limiting bounds for high-volume `payload_dropped` feed-outage storms:
// emit the first 10 drops per reason immediately, then sample at most 1 per 500 ms.
const PAYLOAD_DROPPED_BURST_LIMIT = 10;
const PAYLOAD_DROPPED_SAMPLE_INTERVAL_MS = 500;
const PAYLOAD_DROPPED_BURST_RESET_QUIET_MS = 5_000;
const MAX_PAYLOAD_DROPPED_RATE_KEYS = 64;

type PayloadDroppedRateEntry = {
  burstCount: number;
  lastEmittedAt: number;
  suppressedCount: number;
};

const payloadDroppedRateState = new Map<string, PayloadDroppedRateEntry>();

// Fixed-capacity O(1) circular ring buffer (materialized newest-first lazily on read).
const eventRing: Array<MarketDataTelemetryEvent | undefined> = new Array(MAX_EVENTS);
let eventRingWriteIndex = 0;
let eventRingCount = 0;

const pushEventToRing = (event: MarketDataTelemetryEvent): void => {
  eventRing[eventRingWriteIndex] = event;
  eventRingWriteIndex = (eventRingWriteIndex + 1) % MAX_EVENTS;
  if (eventRingCount < MAX_EVENTS) {
    eventRingCount += 1;
  }
};

// Extracts a stable drop-storm bucket key when a `payload_dropped` event carries a
// diagnostic `reason` (all socket/tick-processor drop paths supply `{ transport, payloadType, reason }`).
const resolvePayloadDroppedRateKey = (details: unknown): string | null => {
  if (!details || typeof details !== 'object') {
    return null;
  }
  const record = details as Record<string, unknown>;
  const reason = typeof record.reason === 'string' && record.reason.length > 0
    ? record.reason
    : null;
  if (!reason) {
    return null;
  }
  const transport = typeof record.transport === 'string' ? record.transport : '';
  const payloadType = typeof record.payloadType === 'string' ? record.payloadType : '';
  return `${transport}|${payloadType}|${reason}`;
};

// Returns `null` when a feed-storm drop should be suppressed, or the number of previously
// suppressed events to annotate on the next emitted sample.
const checkPayloadDroppedRateLimit = (
  rateKey: string,
  now: number,
): { allow: boolean; suppressedSinceLastEmit: number } => {
  let entry = payloadDroppedRateState.get(rateKey);
  if (!entry) {
    if (payloadDroppedRateState.size >= MAX_PAYLOAD_DROPPED_RATE_KEYS) {
      const oldestKey = payloadDroppedRateState.keys().next().value;
      if (oldestKey !== undefined) {
        payloadDroppedRateState.delete(oldestKey);
      }
    }
    entry = { burstCount: 0, lastEmittedAt: 0, suppressedCount: 0 };
    payloadDroppedRateState.set(rateKey, entry);
  } else if (
    entry.lastEmittedAt > 0 &&
    now - entry.lastEmittedAt >= PAYLOAD_DROPPED_BURST_RESET_QUIET_MS
  ) {
    entry.burstCount = 0;
    entry.suppressedCount = 0;
  }

  if (entry.burstCount < PAYLOAD_DROPPED_BURST_LIMIT) {
    entry.burstCount += 1;
    entry.lastEmittedAt = now;
    const suppressed = entry.suppressedCount;
    entry.suppressedCount = 0;
    return { allow: true, suppressedSinceLastEmit: suppressed };
  }

  if (now - entry.lastEmittedAt < PAYLOAD_DROPPED_SAMPLE_INTERVAL_MS) {
    entry.suppressedCount += 1;
    return { allow: false, suppressedSinceLastEmit: 0 };
  }

  entry.lastEmittedAt = now;
  const suppressed = entry.suppressedCount;
  entry.suppressedCount = 0;
  return { allow: true, suppressedSinceLastEmit: suppressed };
};

// Current number of open live quote WebSockets (`0` or `1`).
let liveQuoteSocketCount = 0;

// Timestamp (ms) when the current reconnect cycle started, or `null` when not reconnecting.
let reconnectStartedAt: number | null = null;

// Duration (ms) of the most recently completed reconnect cycle, or `null` if none has completed yet.
let lastReconnectDurationMs: number | null = null;

// Total number of reconnect cycles that successfully reached `socket_open`.
let completedReconnectCount = 0;

// Immutable operational metrics snapshot returned by `getMarketDataOperationalMetricsSnapshot`.
export type MarketDataOperationalMetricsSnapshot = Readonly<{
  liveQuoteSocketCount: number;
  reconnectInProgress: boolean;
  lastReconnectDurationMs: number | null;
  completedReconnectCount: number;
}>;

/** Stable non-secret identifier for endpoint-host correlation in support data. */
// Computes a 32-bit FNV-1a 8-char hex hash of the lowercase hostname (or `'missing'` if blank).
export const fingerprintMarketDataHost = (urlOrHost: string): string => {
  let host = '';
  try {
    // Parse as a full URL first and extract only its lowercase `hostname`.
    host = new URL(urlOrHost).hostname.toLowerCase();
  } catch {
    // If `urlOrHost` is already a bare hostname rather than a full URL, trim and lowercase it.
    host = String(urlOrHost ?? '').trim().toLowerCase();
  }

  // Return `'missing'` when no hostname is present.
  if (!host) return 'missing';

  // Standard 32-bit FNV-1a offset basis (`0x811c9dc5`).
  let hash = 0x811c9dc5;

  // XOR each character code into `hash` and multiply by the 32-bit FNV prime (`0x01000193`).
  for (let index = 0; index < host.length; index += 1) {
    hash ^= host.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  // Convert to unsigned 32-bit integer (`>>> 0`) and format as an 8-digit lowercase hex string.
  return (hash >>> 0).toString(16).padStart(8, '0');
};

/** Keeps the support gauge truthful for both remote closes and local teardown. */
// Updates `liveQuoteSocketCount` to `1` when `connected` is `true`, or `0` when `false`.
export const setLiveQuoteSocketConnected = (connected: boolean): void => {
  liveQuoteSocketCount = connected ? 1 : 0;
};

// Records a redacted market-data event and updates operational socket/reconnect counters.
export const recordMarketDataEvent = (
  // Event name identifier.
  name: MarketDataEventName,

  // Optional diagnostic details (automatically redacted before storage).
  details: unknown = {},
): void => {
  const recordedAt = Date.now();

  // Start tracking reconnect duration when `reconnect_scheduled` fires.
  if (name === 'reconnect_scheduled' && reconnectStartedAt === null) {
    reconnectStartedAt = recordedAt;

  // When `socket_open` fires, mark socket connected and complete any in-progress reconnect measurement.
  } else if (name === 'socket_open') {
    setLiveQuoteSocketConnected(true);
    if (reconnectStartedAt !== null) {
      lastReconnectDurationMs = Math.max(0, recordedAt - reconnectStartedAt);
      completedReconnectCount += 1;
      reconnectStartedAt = null;
    }

  // When `socket_close` fires, mark the quote socket disconnected.
  } else if (name === 'socket_close') {
    setLiveQuoteSocketConnected(false);
  }

  let effectiveDetails = details;
  if (name === 'payload_dropped') {
    const rateKey = resolvePayloadDroppedRateKey(details);
    if (rateKey !== null) {
      const decision = checkPayloadDroppedRateLimit(rateKey, recordedAt);
      if (!decision.allow) {
        return;
      }
      if (decision.suppressedSinceLastEmit > 0 && details && typeof details === 'object') {
        effectiveDetails = {
          ...(details as Record<string, unknown>),
          suppressedCount: decision.suppressedSinceLastEmit,
        };
      }
    }
  }

  // Freeze the event with redacted `details`.
  const event = Object.freeze({
    name,
    recordedAt,
    details: redactDiagnosticValue(effectiveDetails),
  });

  // Write into the O(1) circular ring buffer (zero per-event array copies).
  pushEventToRing(event);
};

// Materializes a defensive newest-first snapshot lazily from the ring buffer.
export const getMarketDataTelemetrySnapshot = (): readonly MarketDataTelemetryEvent[] => {
  const snapshot = new Array<MarketDataTelemetryEvent>(eventRingCount);
  for (let offset = 0; offset < eventRingCount; offset += 1) {
    const idx = (eventRingWriteIndex - 1 - offset + MAX_EVENTS) % MAX_EVENTS;
    snapshot[offset] = Object.freeze({ ...eventRing[idx]! });
  }
  return snapshot;
};

// Returns a frozen snapshot of the current operational socket and reconnect counters.
export const getMarketDataOperationalMetricsSnapshot =
  (): MarketDataOperationalMetricsSnapshot => Object.freeze({
    liveQuoteSocketCount,
    reconnectInProgress: reconnectStartedAt !== null,
    lastReconnectDurationMs,
    completedReconnectCount,
  });

// Resets all stored telemetry events and operational gauges back to zero for unit tests.
export const resetMarketDataTelemetryForTests = (): void => {
  eventRing.fill(undefined);
  eventRingWriteIndex = 0;
  eventRingCount = 0;
  payloadDroppedRateState.clear();
  liveQuoteSocketCount = 0;
  reconnectStartedAt = null;
  lastReconnectDurationMs = null;
  completedReconnectCount = 0;
};

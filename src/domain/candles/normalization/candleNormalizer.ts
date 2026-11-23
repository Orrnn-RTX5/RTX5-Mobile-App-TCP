// ============================================================================
// FILE: src/domain/candles/normalization/candleNormalizer.ts
// WHAT THIS FILE DOES:
//   Normalizes untrusted raw REST and WebSocket JSON payloads into strictly
//   validated `Candle` (`normalizeHistoryCandle`, `normalizeHistoryCandles`)
//   and `LiveCandle` (`normalizeLiveCandle`) domain objects, unwrapping common
//   envelope wrappers (`candle`, `bar`, `data`), enforcing OHLC envelope
//   invariants, and preserving live stream metadata (`symbol`, `timeframe`,
//   `updateTime`, `closed`).
// ============================================================================

// Import canonical candle, live candle, and raw record types.
import type { Candle, LiveCandle, RawCandle } from '../core/candleTypes';

// Import development rejection logger and geometric candle validator.
import { logInvalidCandleInDevelopment, validateCandle } from '../core/candleValidator';

// Import low-level record narrowing, field extraction, and sanitization helpers.
import {
  asRecord,
  createSanitizedCandle,
  extractCandlePrimitiveFields,
  getNestedRecord,
  pickFirst,
  pickClosedFlag,
  pickNormalizedSymbol,
  pickNormalizedTimeframe,
} from '../core/candleUtils';

// Import timestamp-to-Unix-seconds normalizer.
import { normalizeTimestampToSeconds } from '../core/timeframeUtils';

// Candidate property names inspected when extracting the backend's server update timestamp on live frames.
const CANDLE_BACKEND_UPDATE_TIME_KEYS = [
  'server_time',
  'serverTime',
  'server_timestamp',
  'serverTimestamp',
  'updated_at',
  'updatedAt',
  'received_at',
  'receivedAt',
] as const;

/**
 * Traverses common nested payload structures (e.g., { candle: { ... } } or { data: { ... } })
 * to find the actual record containing candle data.
 */
const getNestedCandleRecord = (raw: unknown): Record<string, unknown> | null => {
  // Unwrap the first nested object found under `'candle'`, `'bar'`, or `'data'`, or return the outer record.
  return getNestedRecord(raw, ['candle', 'bar', 'data']);
};

// Extracts and normalizes the backend server update timestamp (in Unix seconds) from `record`, or returns `null`.
const pickBackendUpdateTime = (record: Record<string, unknown>): number | null =>
  normalizeTimestampToSeconds(pickFirst(record, CANDLE_BACKEND_UPDATE_TIME_KEYS));

// Returns `true` when all five required numeric fields are present (`!== null`) but violate OHLC geometry (`high < open/close/low` or `low > open/close/high`).
const hasOhlcRangeViolation = (fields: {
  time: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
}): boolean => {
  const { time, open, high, low, close } = fields;

  // Missing fields are handled separately as `:missing_ohlc`, not a range violation.
  if (
    time === null ||
    open === null ||
    high === null ||
    low === null ||
    close === null
  ) {
    return false;
  }

  // Check whether `high` is below any price component or `low` is above any price component.
  return (
    high < open ||
    high < close ||
    high < low ||
    low > open ||
    low > close ||
    low > high
  );
};

/**
 * Core normalization logic. Extracts OHLCV values from an unknown JSON object,
 * ensures strict numeric constraints, and sanitizes minor float math errors in geometry.
 *
 * @param raw The raw JSON object from the backend.
 * @param label A label used for debugging if the candle is invalid.
 * @returns A strictly validated Candle, or null if the payload is corrupted.
 */
const normalizeBackendCandle = (raw: unknown, label: string): Candle | null => {
  // Support array tuple payloads: `[time, open, high, low, close, volume/tickVolume, ?, realVolume]`.
  const isTuple = Array.isArray(raw) && raw.length >= 5;
  const record = isTuple ? null : getNestedCandleRecord(raw);
  if (!isTuple && !record) {
    logInvalidCandleInDevelopment(`${label}:missing_record`, raw);
    return null;
  }

  // Extract primitive `time`, `open`, `high`, `low`, `close`, and volume fields plus optional `closed` flag.
  const fields = extractCandlePrimitiveFields(isTuple ? (raw as readonly unknown[]) : record!);
  const closed = record ? pickClosedFlag(record) : null;

  // Reject and log if all numeric fields exist but violate `low <= open, close <= high`.
  if (hasOhlcRangeViolation(fields)) {
    logInvalidCandleInDevelopment(`${label}:invalid_ohlc_range`, {
      symbol: record ? pickNormalizedSymbol(record) : null,
      timeframe: record ? pickNormalizedTimeframe(record) : null,
      timestamp: fields.time,
      raw,
    });

    return null;
  }

  // Construct a sanitized `Candle`; reject and log if any required OHLC or time field was null/missing.
  const candle = createSanitizedCandle({
    ...fields,
    ...(closed !== null ? { closed } : {}),
  });
  if (!candle) {
    logInvalidCandleInDevelopment(`${label}:missing_ohlc`, raw);
    return null;
  }

  // Perform final geometric/numeric validation (`time > 0`, finite numbers).
  if (!validateCandle(candle)) {
    logInvalidCandleInDevelopment(`${label}:invalid_ohlc`, raw);
    return null;
  }

  return candle;
};

/**
 * Parses an unknown payload specifically expecting a historical candle (REST response).
 * Strips out symbol/timeframe metadata since history is usually fetched per-symbol/timeframe.
 */
export const normalizeHistoryCandle = (raw: unknown): Candle | null =>
  normalizeBackendCandle(raw, 'history');

/**
 * Parses an unknown payload specifically expecting a live candle (WebSocket response).
 * Optionally preserves inline symbol and timeframe tags which are common in multiplexed streams.
 */
export const normalizeLiveCandle = (raw: unknown): LiveCandle | null => {
  // Support direct array tuple live payloads as well as nested object envelopes.
  if (Array.isArray(raw)) {
    return normalizeBackendCandle(raw, 'live_candle');
  }

  // Unwrap nested candle record and normalize its core OHLCV + `closed` fields.
  const record = getNestedCandleRecord(raw);
  const candle = normalizeBackendCandle(record ?? raw, 'live_candle');
  if (!record || !candle) {
    return null;
  }

  // Extract optional multiplexed stream metadata (`symbol`, `timeframe`, and server `updateTime`).
  const normalizedSymbol = pickNormalizedSymbol(record);
  const normalizedTimeframe = pickNormalizedTimeframe(record);
  const updateTime = pickBackendUpdateTime(record);

  // Return the `LiveCandle` with defined metadata properties attached.
  return {
    ...candle,
    ...(normalizedSymbol ? { symbol: normalizedSymbol } : {}),
    ...(normalizedTimeframe ? { timeframe: normalizedTimeframe } : {}),
    ...(updateTime !== null ? { updateTime } : {}),
  };
};

/** Bulk parses an array of raw historical candles, filtering out any invalid entries. */
export const normalizeHistoryCandles = (rawCandles: unknown[]): Candle[] =>
  rawCandles
    .map(normalizeHistoryCandle)
    .filter((candle): candle is Candle => candle !== null);

/** Extracts the raw underlying object record from a JSON payload if possible. */
export const normalizeRawCandleRecord = (raw: unknown): RawCandle | null => asRecord(raw);

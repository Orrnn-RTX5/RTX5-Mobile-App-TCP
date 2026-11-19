// ============================================================================
// FILE: src/domain/candles/core/candleUtils.ts
// WHAT THIS FILE DOES:
//   Low-level field extraction, type coercion, OHLC geometric sanitization,
//   bucket snapping, and structural comparison helpers used when normalizing
//   heterogeneous REST and WebSocket candle payloads into canonical `Candle`
//   objects.
// ============================================================================

// Import canonical candle and timeframe types.
import type { Candle, MutableCandle, Timeframe } from './candleTypes';

// Import the geometric candle validator.
import { validateCandle } from './candleValidator';

// Import bucket alignment, symbol/timeframe normalization, and Unix-seconds timestamp conversion helpers.
import {
  getBucketStart,
  normalizeSymbol,
  normalizeTimeframeStrict,
  normalizeTimestampToSeconds,
} from './timeframeUtils';

// Convenience alias for a plain string-keyed dictionary with unknown property values.
export type ObjectRecord = Record<string, unknown>;

// Candidate property names inspected when extracting a candle's bucket start timestamp.
export const CANDLE_TIME_KEYS = [
  'time',
  't',
  'date',
  'datetime',
] as const;

// Candidate property names inspected when extracting a live tick's timestamp.
export const TICK_TIME_KEYS = [
  'time',
  'timestamp',
  'timestamp_ms',
  'timestampMs',
  'time_ms',
  'timeMs',
  'ts',
  't',
] as const;

// Candidate property names inspected when extracting a candle's `open` price.
export const CANDLE_OPEN_KEYS = ['open', 'Open', 'OPEN', 'o', 'O'] as const;

// Candidate property names inspected when extracting a candle's `high` price.
export const CANDLE_HIGH_KEYS = ['high', 'High', 'HIGH', 'h', 'H'] as const;

// Candidate property names inspected when extracting a candle's `low` price.
export const CANDLE_LOW_KEYS = ['low', 'Low', 'LOW', 'l', 'L'] as const;

// Candidate property names inspected when extracting a candle's `close` price.
export const CANDLE_CLOSE_KEYS = ['close', 'Close', 'CLOSE', 'c', 'C'] as const;

// Candidate property names inspected when extracting a candle's tick/trade `volume`.
export const CANDLE_VOLUME_KEYS = [
  'volume',
  'Volume',
  'VOLUME',
  'vol',
  'tickVolume',
  'tick_volume',
  'v',
  'V',
] as const;

// Candidate property names inspected when extracting a candle payload's instrument symbol.
export const CANDLE_SYMBOL_KEYS = [
  'symbol',
  'Symbol',
  'SYMBOL',
  's',
  'S',
  'instrument',
  'instrumentSymbol',
] as const;

// Candidate property names inspected when extracting a candle payload's timeframe code.
export const CANDLE_TIMEFRAME_KEYS = [
  'timeframe',
  'Timeframe',
  'TIMEFRAME',
  'tf',
  'TF',
  'period',
  'interval',
] as const;

// Candidate property names inspected when extracting whether a candle is finalized/closed.
export const CANDLE_CLOSED_KEYS = [
  'closed',
  'isClosed',
  'complete',
  'completed',
  'final',
  'isFinal',
  'Closed',
  'CLOSED',
  'is_closed',
  'is_complete',
] as const;

// Narrows an unknown value to a non-null, non-array `ObjectRecord`, or returns `null`.
export const asRecord = (value: unknown): ObjectRecord | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ObjectRecord)
    : null;

// Unwraps the first nested child object matching one of `keys` (e.g., `payload.candle` or `payload.data`), or returns the top-level object.
export const getNestedRecord = (
  value: unknown,
  keys: readonly string[],
): ObjectRecord | null => {
  // Ensure the outer value is a plain object record first.
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  // Return the first nested property in `keys` that is itself a plain object record.
  for (const key of keys) {
    const nested = asRecord(record[key]);
    if (nested) {
      return nested;
    }
  }

  // Fall back to the outer record if none of `keys` hold a nested object.
  return record;
};

// Returns the first property value from `record` matching `keys` that is not `undefined`, `null`, or `''`.
export const pickFirst = (
  record: ObjectRecord | null | undefined,
  keys: readonly string[],
): unknown => {
  if (!record) {
    return undefined;
  }

  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') {
      return value;
    }
  }

  return undefined;
};

// Returns the first non-empty string property from `record` matching `keys`, or `null`.
export const pickString = (
  record: ObjectRecord | null | undefined,
  keys: readonly string[],
): string | null => {
  const value = pickFirst(record, keys);
  return typeof value === 'string' && value.trim() ? value : null;
};

// Coerces an unknown value to a finite number, returning `null` for `NaN`, `Infinity`, or unparseable inputs.
export const toFiniteNumber = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

// Coerces an unknown value to a strictly positive finite number (`> 0`), or returns `null`.
export const toPositiveFiniteNumber = (value: unknown): number | null => {
  const parsed = toFiniteNumber(value);
  return parsed !== null && parsed > 0 ? parsed : null;
};

// Coerces an unknown value to a non-negative finite number (`>= 0`), or returns `null`.
export const toNonNegativeFiniteNumber = (value: unknown): number | null => {
  const parsed = toFiniteNumber(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
};

// Coerces booleans, `1`/`0` numbers, and status strings (`'closed'`, `'forming'`, etc.) into a boolean closed flag, or `null` if indeterminate.
export const coerceClosedFlag = (value: unknown): boolean | null => {
  // Direct boolean values pass through unchanged.
  if (typeof value === 'boolean') {
    return value;
  }

  // Numeric `1` means closed (`true`); `0` means open/forming (`false`).
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }

  // Normalize string representations to lowercase and match known closed vs. open keywords.
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'closed', 'complete', 'completed', 'final'].includes(normalized)) {
      return true;
    }

    if (['false', '0', 'open', 'forming', 'current', 'partial', 'incomplete'].includes(normalized)) {
      return false;
    }
  }

  return null;
};

// Scans `record` across `CANDLE_CLOSED_KEYS` and returns the first coerced boolean closed flag, or `null`.
export const pickClosedFlag = (
  record: ObjectRecord | null | undefined,
  keys: readonly string[] = CANDLE_CLOSED_KEYS,
): boolean | null => {
  if (!record) {
    return null;
  }

  for (const key of keys) {
    const closed = coerceClosedFlag(record[key]);
    if (closed !== null) {
      return closed;
    }
  }

  return null;
};

// Extracts and normalizes an uppercase symbol string from `record` using `CANDLE_SYMBOL_KEYS`, or returns `null`.
export const pickNormalizedSymbol = (
  record: ObjectRecord | null | undefined,
): string | null => {
  const symbol = pickString(record, CANDLE_SYMBOL_KEYS);
  return symbol ? normalizeSymbol(symbol) : null;
};

// Extracts and strictly normalizes a `Timeframe` from `record` using `CANDLE_TIMEFRAME_KEYS`, or returns `null`.
export const pickNormalizedTimeframe = (
  record: ObjectRecord | null | undefined,
): Timeframe | null => normalizeTimeframeStrict(pickFirst(record, CANDLE_TIMEFRAME_KEYS));

// Extracts and coerces the primitive OHLCV and timestamp fields from a raw candle record.
export const extractCandlePrimitiveFields = (record: ObjectRecord) => {
  // Normalize timestamp to Unix seconds.
  const time = normalizeTimestampToSeconds(pickFirst(record, CANDLE_TIME_KEYS));

  // Parse OHLC prices as finite numbers.
  const open = toFiniteNumber(pickFirst(record, CANDLE_OPEN_KEYS));
  const high = toFiniteNumber(pickFirst(record, CANDLE_HIGH_KEYS));
  const low = toFiniteNumber(pickFirst(record, CANDLE_LOW_KEYS));
  const close = toFiniteNumber(pickFirst(record, CANDLE_CLOSE_KEYS));

  // Parse volume as a non-negative finite number, defaulting to `0` when omitted.
  const volume = toNonNegativeFiniteNumber(pickFirst(record, CANDLE_VOLUME_KEYS)) ?? 0;

  return { time, open, high, low, close, volume };
};

// Constructs a validated `Candle` from candidate numeric fields, returning `null` if any required field is null or violates OHLC geometry.
export const createSanitizedCandle = (
  fields: {
    time: number | null;
    open: number | null;
    high: number | null;
    low: number | null;
    close: number | null;
    volume?: number | null;
  },
): Candle | null => {
  const { time, open, high, low, close } = fields;

  // Require all five core fields (`time`, `open`, `high`, `low`, `close`) to be non-null.
  if (time === null || open === null || high === null || low === null || close === null) {
    return null;
  }

  // Reject geometrically impossible candles where `high` is below `open`/`close`/`low` or `low` is above `open`/`close`/`high`.
  if (
    high < open ||
    high < close ||
    high < low ||
    low > open ||
    low > close ||
    low > high
  ) {
    return null;
  }

  // Assemble the canonical `Candle` object with a finite numeric `volume` (defaulting to `0`).
  const candle: Candle = {
    time,
    open,
    high,
    low,
    close,
    volume: fields.volume !== null && fields.volume !== undefined && Number.isFinite(fields.volume)
      ? fields.volume
      : 0,
  };

  // Run final `validateCandle` check (ensuring `time > 0` and all fields are finite).
  return validateCandle(candle) ? candle : null;
};

// Validates `candle` and snaps its `time` to the start of the `timeframe` bucket, returning a new sanitized `Candle` or `null`.
export const bucketCandle = (
  candle: Candle,
  timeframe?: string,
): Candle | null => {
  // Reject invalid input candles immediately.
  if (!validateCandle(candle)) {
    return null;
  }

  // Compute the bucket start timestamp in Unix seconds when `timeframe` is supplied.
  const bucketStart = timeframe ? getBucketStart(candle.time, timeframe) : candle.time;
  if (bucketStart === null) {
    return null;
  }

  // Return a fresh sanitized `Candle` anchored at `bucketStart`.
  return createSanitizedCandle({
    time: bucketStart,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: Number.isFinite(candle.volume) ? candle.volume : 0,
  });
};

// Projects a `MutableCandle` or `Candle` down to the 6 public OHLCV properties (`time`, `open`, `high`, `low`, `close`, `volume`).
export const toPublicCandle = (candle: Pick<MutableCandle, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume'>): Candle => ({
  time: candle.time,
  open: candle.open,
  high: candle.high,
  low: candle.low,
  close: candle.close,
  volume: Number.isFinite(candle.volume) ? candle.volume : 0,
});

// Compares two candles for exact value equality across `time`, `open`, `high`, `low`, `close`, and `volume`.
export const areCandleValuesEqual = (
  left: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume'>,
  right: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume'>,
): boolean =>
  left.time === right.time &&
  left.open === right.open &&
  left.high === right.high &&
  left.low === right.low &&
  left.close === right.close &&
  (left.volume ?? 0) === (right.volume ?? 0);

// Creates a shallow clone of a `Candle` (or subtype `TCandle`).
export const cloneCandle = <TCandle extends Candle>(candle: TCandle): TCandle => ({ ...candle });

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

// Candidate property names inspected when extracting a candle's `tickVolume`.
export const CANDLE_TICK_VOLUME_KEYS = [
  'tick_volume',
  'tickVolume',
  'tick_count',
  'tickCount',
  'ticks',
  'TICK_VOLUME',
  'TICK_COUNT',
] as const;

// Candidate property names inspected when extracting a candle's `realVolume`.
export const CANDLE_REAL_VOLUME_KEYS = [
  'real_volume',
  'realVolume',
  'REAL_VOLUME',
] as const;

// Candidate property names inspected when extracting a candle's legacy `volume`.
export const CANDLE_LEGACY_VOLUME_KEYS = [
  'volume',
  'Volume',
  'VOLUME',
  'vol',
  'v',
  'V',
] as const;

// Candidate property names inspected when extracting any candle volume field.
export const CANDLE_VOLUME_KEYS = [
  ...CANDLE_TICK_VOLUME_KEYS,
  ...CANDLE_LEGACY_VOLUME_KEYS,
  ...CANDLE_REAL_VOLUME_KEYS,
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

// Resolves canonical `volume`, `tickVolume`, and `realVolume` from candidate numeric inputs.
// Sets `volume` to the first finite number > 0 in `[tickVolume, legacyVolume, realVolume]`,
// otherwise `tickVolume ?? legacyVolume ?? realVolume ?? 0`.
export const resolveCandleVolumeFields = (
  tickVolumeCandidate: unknown,
  legacyVolumeCandidate: unknown,
  realVolumeCandidate: unknown,
): { volume: number; tickVolume?: number; realVolume?: number } => {
  const tickVolume = toNonNegativeFiniteNumber(tickVolumeCandidate) ?? undefined;
  const legacyVolume = toNonNegativeFiniteNumber(legacyVolumeCandidate) ?? undefined;
  const realVolume = toNonNegativeFiniteNumber(realVolumeCandidate) ?? undefined;

  let volume: number | undefined;
  for (const candidate of [tickVolume, legacyVolume, realVolume]) {
    if (candidate !== undefined && Number.isFinite(candidate) && candidate > 0) {
      volume = candidate;
      break;
    }
  }

  if (volume === undefined) {
    volume = tickVolume ?? legacyVolume ?? realVolume ?? 0;
  }

  return {
    volume,
    ...(tickVolume !== undefined ? { tickVolume } : {}),
    ...(realVolume !== undefined ? { realVolume } : {}),
  };
};

// Extracts `volume`, `tickVolume`, and `realVolume` from either a record or an array tuple.
// For array tuples: index 5 is `volume` / `tick_volume`, and index 7 is `real_volume`.
export const extractCandleVolumeFields = (
  source: ObjectRecord | readonly unknown[],
): { volume: number; tickVolume?: number; realVolume?: number } => {
  if (Array.isArray(source)) {
    const tupleTickOrLegacy = source.length > 5 ? source[5] : undefined;
    const tupleReal = source.length > 7 ? source[7] : undefined;
    return resolveCandleVolumeFields(tupleTickOrLegacy, tupleTickOrLegacy, tupleReal);
  }

  const record = source as ObjectRecord;
  return resolveCandleVolumeFields(
    pickFirst(record, CANDLE_TICK_VOLUME_KEYS),
    pickFirst(record, CANDLE_LEGACY_VOLUME_KEYS),
    pickFirst(record, CANDLE_REAL_VOLUME_KEYS),
  );
};

// Decodes 64-byte little-endian binary candle records.
// Layout per 64-byte record:
//   [0..7]   timestamp (Int64LE or Float64LE — seconds or ms)
//   [8..15]  open (Float64LE)
//   [16..23] high (Float64LE)
//   [24..31] low (Float64LE)
//   [32..39] close (Float64LE)
//   [40..47] realVolume / volume (Float64LE)
//   [48..55] reserved / spread / extra (Float64LE)
//   [56..59] tickVolume (Uint32LE)
//   [60]     flags (bit 0 = closed: `(bytes[offset + 60] & 0x01) !== 0`)
export const BINARY_CANDLE_RECORD_BYTES = 64;

const readBinaryInt64LE = (view: DataView, offset: number): number => {
  if (typeof view.getBigInt64 === 'function') {
    return Number(view.getBigInt64(offset, true));
  }

  const lo = view.getUint32(offset, true);
  const hi = view.getInt32(offset + 4, true);
  return lo + hi * 4294967296;
};

export const decodeBinaryCandle64At = (
  bytes: Uint8Array,
  offset: number,
): Candle | null => {
  if (offset < 0 || offset + BINARY_CANDLE_RECORD_BYTES > bytes.byteLength) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, BINARY_CANDLE_RECORD_BYTES);
  const rawInt64Time = readBinaryInt64LE(view, 0);
  const rawFloat64Time = view.getFloat64(0, true);
  const time =
    normalizeTimestampToSeconds(rawInt64Time) ??
    normalizeTimestampToSeconds(rawFloat64Time);

  const open = view.getFloat64(8, true);
  const high = view.getFloat64(16, true);
  const low = view.getFloat64(24, true);
  const close = view.getFloat64(32, true);
  const rawRealOrLegacyVolume = view.getFloat64(40, true);
  const tickVolume = view.getUint32(56, true);
  const closed = (bytes[offset + 60] & 0x01) !== 0;

  const realVolume =
    Number.isFinite(rawRealOrLegacyVolume) && rawRealOrLegacyVolume >= 0
      ? rawRealOrLegacyVolume
      : undefined;
  const resolvedVolumes = resolveCandleVolumeFields(tickVolume, realVolume, realVolume);

  return createSanitizedCandle({
    time,
    open: Number.isFinite(open) ? open : null,
    high: Number.isFinite(high) ? high : null,
    low: Number.isFinite(low) ? low : null,
    close: Number.isFinite(close) ? close : null,
    volume: resolvedVolumes.volume,
    tickVolume: resolvedVolumes.tickVolume,
    realVolume: resolvedVolumes.realVolume,
    closed,
  });
};

export const decodeBinaryCandles64 = (
  buffer: ArrayBuffer | Uint8Array,
): Candle[] => {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const count = Math.floor(bytes.byteLength / BINARY_CANDLE_RECORD_BYTES);
  const candles: Candle[] = [];
  for (let index = 0; index < count; index += 1) {
    const candle = decodeBinaryCandle64At(bytes, index * BINARY_CANDLE_RECORD_BYTES);
    if (candle) {
      candles.push(candle);
    }
  }

  return candles;
};

// Decodes RTX5 Gateway `GET /api/v2/binary-candles/{symbol}` raw octet-stream payloads
// encoded by `rtx5tcp.EncodeRawBinaryCandles`:
//   [0..3]         count (Uint32LE)
//   Per 64-byte record starting at offset `4 + i * 64`:
//     [+0..+15]    symbol (16-byte ASCII null-padded)
//     [+16..+23]   openTimeSec (Int64LE)
//     [+24..+31]   open (Float64LE)
//     [+32..+39]   high (Float64LE)
//     [+40..+47]   low (Float64LE)
//     [+48..+55]   close (Float64LE)
//     [+56..+59]   tickVolume (Uint32LE)
//     [+60]        flags (bit 0 = closed)
//     [+61]        timeframeCode
export const decodeRtx5RawBinaryCandles = (
  buffer: ArrayBuffer | Uint8Array,
): Candle[] => {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 4) {
    return [];
  }

  const headerView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredCount = headerView.getUint32(0, true);
  const available = Math.min(
    declaredCount,
    Math.floor((bytes.byteLength - 4) / BINARY_CANDLE_RECORD_BYTES),
  );
  if (available <= 0) {
    return [];
  }

  const candles: Candle[] = [];
  for (let index = 0; index < available; index += 1) {
    const off = 4 + index * BINARY_CANDLE_RECORD_BYTES;
    const rawTime = readBinaryInt64LE(headerView, off + 16);
    const time = normalizeTimestampToSeconds(rawTime);
    const open = headerView.getFloat64(off + 24, true);
    const high = headerView.getFloat64(off + 32, true);
    const low = headerView.getFloat64(off + 40, true);
    const close = headerView.getFloat64(off + 48, true);
    const tickVolume = headerView.getUint32(off + 56, true);
    const closed = (bytes[off + 60] & 0x01) !== 0;

    const candle = createSanitizedCandle({
      time,
      open: Number.isFinite(open) ? open : null,
      high: Number.isFinite(high) ? high : null,
      low: Number.isFinite(low) ? low : null,
      close: Number.isFinite(close) ? close : null,
      volume: tickVolume,
      tickVolume,
      closed,
    });
    if (candle) {
      candles.push(candle);
    }
  }

  return candles;
};

// Aggregates lower-timeframe candles (e.g. M1) into a target higher timeframe (e.g. M5, M15, H1),
// summing `volume`, `tickVolume`, and `realVolume` across all source candles in each bucket.
export const aggregateCandlesToTimeframe = (
  candles: readonly Candle[],
  targetTimeframe: string,
): Candle[] => {
  const normalizedTarget = normalizeTimeframeStrict(targetTimeframe);
  if (!normalizedTarget || candles.length === 0) {
    return [];
  }

  const sorted = candles
    .filter(validateCandle)
    .slice()
    .sort((left, right) => left.time - right.time);

  const buckets = new Map<number, Candle>();
  for (const source of sorted) {
    const bucketTime = getBucketStart(source.time, normalizedTarget);
    if (bucketTime === null) {
      continue;
    }

    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: source.open,
        high: source.high,
        low: source.low,
        close: source.close,
        volume: Number.isFinite(source.volume) ? Math.max(0, source.volume) : 0,
        ...(typeof source.tickVolume === 'number' && Number.isFinite(source.tickVolume)
          ? { tickVolume: Math.max(0, source.tickVolume) }
          : {}),
        ...(typeof source.realVolume === 'number' && Number.isFinite(source.realVolume)
          ? { realVolume: Math.max(0, source.realVolume) }
          : {}),
        ...(typeof source.closed === 'boolean' ? { closed: source.closed } : {}),
      });
      continue;
    }

    const nextVolume =
      (Number.isFinite(existing.volume) ? existing.volume : 0) +
      (Number.isFinite(source.volume) ? Math.max(0, source.volume) : 0);
    const hasTickVolume =
      typeof existing.tickVolume === 'number' || typeof source.tickVolume === 'number';
    const nextTickVolume = hasTickVolume
      ? (existing.tickVolume ?? 0) + (source.tickVolume ?? 0)
      : undefined;
    const hasRealVolume =
      typeof existing.realVolume === 'number' || typeof source.realVolume === 'number';
    const nextRealVolume = hasRealVolume
      ? (existing.realVolume ?? 0) + (source.realVolume ?? 0)
      : undefined;
    const nextClosed =
      typeof existing.closed === 'boolean' || typeof source.closed === 'boolean'
        ? Boolean(existing.closed !== false && source.closed === true)
        : undefined;

    buckets.set(bucketTime, {
      time: bucketTime,
      open: existing.open,
      high: Math.max(existing.high, source.high),
      low: Math.min(existing.low, source.low),
      close: source.close,
      volume: nextVolume,
      ...(nextTickVolume !== undefined ? { tickVolume: nextTickVolume } : {}),
      ...(nextRealVolume !== undefined ? { realVolume: nextRealVolume } : {}),
      ...(nextClosed !== undefined ? { closed: nextClosed } : {}),
    });
  }

  return Array.from(buckets.values()).sort((left, right) => left.time - right.time);
};

// Extracts and coerces the primitive OHLCV and timestamp fields from a raw candle record or array tuple.
export const extractCandlePrimitiveFields = (source: ObjectRecord | readonly unknown[]) => {
  if (Array.isArray(source)) {
    const time = normalizeTimestampToSeconds(source[0]);
    const open = toFiniteNumber(source[1]);
    const high = toFiniteNumber(source[2]);
    const low = toFiniteNumber(source[3]);
    const close = toFiniteNumber(source[4]);
    const volumes = extractCandleVolumeFields(source);

    return {
      time,
      open,
      high,
      low,
      close,
      volume: volumes.volume,
      ...(volumes.tickVolume !== undefined ? { tickVolume: volumes.tickVolume } : {}),
      ...(volumes.realVolume !== undefined ? { realVolume: volumes.realVolume } : {}),
    };
  }

  const record = source as ObjectRecord;

  // Normalize timestamp to Unix seconds.
  const time = normalizeTimestampToSeconds(pickFirst(record, CANDLE_TIME_KEYS));

  // Parse OHLC prices as finite numbers.
  const open = toFiniteNumber(pickFirst(record, CANDLE_OPEN_KEYS));
  const high = toFiniteNumber(pickFirst(record, CANDLE_HIGH_KEYS));
  const low = toFiniteNumber(pickFirst(record, CANDLE_LOW_KEYS));
  const close = toFiniteNumber(pickFirst(record, CANDLE_CLOSE_KEYS));

  // Resolve tickVolume, realVolume, and legacy volume according to canonical priority.
  const volumes = extractCandleVolumeFields(record);

  return {
    time,
    open,
    high,
    low,
    close,
    volume: volumes.volume,
    ...(volumes.tickVolume !== undefined ? { tickVolume: volumes.tickVolume } : {}),
    ...(volumes.realVolume !== undefined ? { realVolume: volumes.realVolume } : {}),
  };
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
    tickVolume?: number | null;
    realVolume?: number | null;
    closed?: boolean;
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

  // Assemble the canonical `Candle` object with finite volume fields.
  const tickVolume =
    typeof fields.tickVolume === 'number' && Number.isFinite(fields.tickVolume) && fields.tickVolume >= 0
      ? fields.tickVolume
      : undefined;
  const realVolume =
    typeof fields.realVolume === 'number' && Number.isFinite(fields.realVolume) && fields.realVolume >= 0
      ? fields.realVolume
      : undefined;
  const candle: Candle = {
    time,
    open,
    high,
    low,
    close,
    volume: fields.volume !== null && fields.volume !== undefined && Number.isFinite(fields.volume) && fields.volume >= 0
      ? fields.volume
      : 0,
    ...(tickVolume !== undefined ? { tickVolume } : {}),
    ...(realVolume !== undefined ? { realVolume } : {}),
    ...(typeof fields.closed === 'boolean' ? { closed: fields.closed } : {}),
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
    tickVolume: candle.tickVolume,
    realVolume: candle.realVolume,
    closed: candle.closed,
  });
};

// Projects a `MutableCandle` or `Candle` down to its public OHLCV properties (`time`, `open`, `high`, `low`, `close`, `volume`, plus optional `tickVolume` / `realVolume`).
export const toPublicCandle = (
  candle: Pick<MutableCandle, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume' | 'tickVolume' | 'realVolume'>,
): Candle => ({
  time: candle.time,
  open: candle.open,
  high: candle.high,
  low: candle.low,
  close: candle.close,
  volume: Number.isFinite(candle.volume) ? candle.volume : 0,
  ...(typeof candle.tickVolume === 'number' && Number.isFinite(candle.tickVolume)
    ? { tickVolume: candle.tickVolume }
    : {}),
  ...(typeof candle.realVolume === 'number' && Number.isFinite(candle.realVolume)
    ? { realVolume: candle.realVolume }
    : {}),
});

// Compares two candles for exact value equality across `time`, `open`, `high`, `low`, `close`, `volume`, `tickVolume`, and `realVolume`.
export const areCandleValuesEqual = (
  left: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume' | 'tickVolume' | 'realVolume'>,
  right: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume' | 'tickVolume' | 'realVolume'>,
): boolean =>
  left.time === right.time &&
  left.open === right.open &&
  left.high === right.high &&
  left.low === right.low &&
  left.close === right.close &&
  (left.volume ?? 0) === (right.volume ?? 0) &&
  left.tickVolume === right.tickVolume &&
  left.realVolume === right.realVolume;

// Creates a shallow clone of a `Candle` (or subtype `TCandle`).
export const cloneCandle = <TCandle extends Candle>(candle: TCandle): TCandle => ({ ...candle });

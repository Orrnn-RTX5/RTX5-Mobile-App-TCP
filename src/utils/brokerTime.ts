// ============================================================================
// FILE: src/utils/brokerTime.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Converts timestamps (in seconds, milliseconds, microseconds, nanoseconds,
//   ISO strings, or `Date` objects) into the active broker's server timezone
//   (using per-broker `server_timezone_offset_sec` when provided, or falling
//   back cleanly to `BROKER_TIMEZONE_OFFSET_HOURS` = UTC+5:30) formatted as
//   `YYYY-MM-DD HH:mm:ss`, and provides a helper to get the current broker
//   time as a `Date`.
//
//   HOW IT CONNECTS TO THE UI:
//   - Used across History deal/order rows, Open Position detail cards, Journal
//     entries, LiveClock, Quotes Server Time, and Market Statistics to display
//     consistent broker server time on screen.
// ============================================================================

// Default broker server timezone offset in hours relative to UTC (UTC+5:30 / IST)
// used whenever a broker does not advertise a dynamic `server_timezone_offset_sec`.
export const BROKER_TIMEZONE_OFFSET_HOURS = 5.5; // UTC+5:30

const DEFAULT_BROKER_TIMEZONE_OFFSET_SECONDS = BROKER_TIMEZONE_OFFSET_HOURS * 3600;
const MIN_TIMEZONE_OFFSET_SECONDS = -12 * 3600;
const MAX_TIMEZONE_OFFSET_SECONDS = 14 * 3600;

let explicitBrokerTimezoneOffsetSeconds: number | null = null;
const brokerTimezoneOffsetSecondsByBrokerId = new Map<string, number>();
let fallbackActiveBrokerKey: string | null = null;

type LazyActiveBrokerSessionModule = {
  captureActiveBrokerSession?: () => {
    session?: Record<string, unknown> & { brokerId?: string };
  } | null;
};

let cachedActiveBrokerSessionModule: LazyActiveBrokerSessionModule | null | undefined;
const readActiveBrokerSessionModule = (): LazyActiveBrokerSessionModule | null => {
  if (cachedActiveBrokerSessionModule !== undefined) {
    return cachedActiveBrokerSessionModule;
  }
  try {
    // Lazy require keeps pure-Node / isolated VM tests free of circular or RN imports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedActiveBrokerSessionModule = require('../state/activeBrokerSession') as LazyActiveBrokerSessionModule;
    return cachedActiveBrokerSessionModule;
  } catch {
    cachedActiveBrokerSessionModule = null;
    return null;
  }
};

const normalizeBrokerTimezoneKey = (brokerId?: string | null): string | null => {
  if (typeof brokerId !== 'string') return null;
  const trimmed = brokerId.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

const toFiniteNumberOrNull = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const isValidTimezoneOffsetSeconds = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= MIN_TIMEZONE_OFFSET_SECONDS &&
  value <= MAX_TIMEZONE_OFFSET_SECONDS;

/**
 * Extracts a validated UTC timezone offset in seconds from a broker config or
 * session payload (preferring `server_timezone_offset_sec`).
 */
export function extractBrokerTimezoneOffsetSeconds(source: unknown): number | null {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return null;
  }
  const record = source as Record<string, unknown>;

  const rawSeconds =
    record.server_timezone_offset_sec ??
    record.serverTimezoneOffsetSec ??
    record.timezone_offset_sec ??
    record.timezoneOffsetSec;
  const parsedSeconds = toFiniteNumberOrNull(rawSeconds);
  if (parsedSeconds !== null && isValidTimezoneOffsetSeconds(parsedSeconds)) {
    return Math.round(parsedSeconds);
  }

  const rawMinutes =
    record.server_timezone_offset_min ??
    record.serverTimezoneOffsetMin ??
    record.timezone_offset_min ??
    record.timezoneOffsetMin;
  const parsedMinutes = toFiniteNumberOrNull(rawMinutes);
  if (parsedMinutes !== null) {
    const asSeconds = Math.round(parsedMinutes * 60);
    if (isValidTimezoneOffsetSeconds(asSeconds)) {
      return asSeconds;
    }
  }

  const rawHours =
    record.server_timezone_offset_hours ??
    record.serverTimezoneOffsetHours ??
    record.timezone_offset_hours ??
    record.timezoneOffsetHours;
  const parsedHours = toFiniteNumberOrNull(rawHours);
  if (parsedHours !== null) {
    const asSeconds = Math.round(parsedHours * 3600);
    if (isValidTimezoneOffsetSeconds(asSeconds)) {
      return asSeconds;
    }
  }

  const rawGeneric = record.timezone_offset ?? record.timezoneOffset;
  const parsedGeneric = toFiniteNumberOrNull(rawGeneric);
  if (parsedGeneric !== null) {
    const asSeconds =
      Math.abs(parsedGeneric) <= 14 ? Math.round(parsedGeneric * 3600) : Math.round(parsedGeneric);
    if (isValidTimezoneOffsetSeconds(asSeconds)) {
      return asSeconds;
    }
  }

  return null;
}

/**
 * Sets (or clears with `null`/`undefined`) a dynamic broker server timezone offset in seconds.
 * When `brokerId` is provided, the offset is scoped to that broker so switching brokers
 * never leaks another broker's server timezone.
 */
export function setBrokerTimezoneOffsetSeconds(
  offsetSeconds: number | null | undefined,
  brokerId?: string | null,
): void {
  const brokerKey = normalizeBrokerTimezoneKey(brokerId);
  if (offsetSeconds === null || offsetSeconds === undefined) {
    if (brokerKey) {
      brokerTimezoneOffsetSecondsByBrokerId.delete(brokerKey);
      if (fallbackActiveBrokerKey === brokerKey) {
        fallbackActiveBrokerKey = null;
      }
    } else {
      explicitBrokerTimezoneOffsetSeconds = null;
    }
    return;
  }

  if (!isValidTimezoneOffsetSeconds(offsetSeconds)) {
    return;
  }

  const rounded = Math.round(offsetSeconds);
  if (brokerKey) {
    brokerTimezoneOffsetSecondsByBrokerId.set(brokerKey, rounded);
    fallbackActiveBrokerKey = brokerKey;
  } else {
    explicitBrokerTimezoneOffsetSeconds = rounded;
  }
}

/**
 * Convenience wrapper for setting a dynamic broker timezone offset in hours (e.g. `2`, `3`, `5.5`, `-5`).
 */
export function setBrokerTimezoneOffsetHours(
  offsetHours: number | null | undefined,
  brokerId?: string | null,
): void {
  if (offsetHours === null || offsetHours === undefined) {
    setBrokerTimezoneOffsetSeconds(null, brokerId);
    return;
  }
  if (typeof offsetHours !== 'number' || !Number.isFinite(offsetHours)) {
    return;
  }
  setBrokerTimezoneOffsetSeconds(offsetHours * 3600, brokerId);
}

/**
 * Reads `server_timezone_offset_sec` (or supported aliases) from a broker config
 * response and activates it for that broker. Returns the applied offset in seconds,
 * or `null` when the broker config does not specify a timezone offset yet.
 */
export function syncBrokerTimezoneFromConfig(
  config: unknown,
  brokerId?: string | null,
): number | null {
  const offsetSeconds = extractBrokerTimezoneOffsetSeconds(config);
  if (offsetSeconds === null) {
    return null;
  }

  const record =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)
      : null;
  const resolvedBrokerId =
    brokerId ??
    (typeof record?.broker_id === 'string'
      ? record.broker_id
      : typeof record?.brokerId === 'string'
        ? record.brokerId
        : undefined);

  setBrokerTimezoneOffsetSeconds(offsetSeconds, resolvedBrokerId);
  return offsetSeconds;
}

/** Resets all dynamic broker timezone overrides back to `BROKER_TIMEZONE_OFFSET_HOURS`. */
export function resetBrokerTimezoneOffset(): void {
  explicitBrokerTimezoneOffsetSeconds = null;
  brokerTimezoneOffsetSecondsByBrokerId.clear();
  fallbackActiveBrokerKey = null;
}

/**
 * Returns the active broker server timezone offset in seconds relative to UTC:
 *   1. Explicit runtime override via `setBrokerTimezoneOffsetSeconds(offset)`
 *   2. Active broker session's embedded or per-broker registered `server_timezone_offset_sec`
 *   3. Default fallback (`BROKER_TIMEZONE_OFFSET_HOURS * 3600` = UTC+5:30)
 */
export function getActiveBrokerTimezoneOffsetSeconds(): number {
  if (explicitBrokerTimezoneOffsetSeconds !== null) {
    return explicitBrokerTimezoneOffsetSeconds;
  }

  const activeSession = readActiveBrokerSessionModule()?.captureActiveBrokerSession?.()?.session;
  if (activeSession) {
    const embeddedOffset = extractBrokerTimezoneOffsetSeconds(activeSession);
    if (embeddedOffset !== null) {
      return embeddedOffset;
    }
    const sessionBrokerKey = normalizeBrokerTimezoneKey(activeSession.brokerId);
    if (sessionBrokerKey) {
      const perBrokerOffset = brokerTimezoneOffsetSecondsByBrokerId.get(sessionBrokerKey);
      if (perBrokerOffset !== undefined) {
        return perBrokerOffset;
      }
      return DEFAULT_BROKER_TIMEZONE_OFFSET_SECONDS;
    }
  }

  if (fallbackActiveBrokerKey) {
    const perBrokerOffset = brokerTimezoneOffsetSecondsByBrokerId.get(fallbackActiveBrokerKey);
    if (perBrokerOffset !== undefined) {
      return perBrokerOffset;
    }
  }

  return DEFAULT_BROKER_TIMEZONE_OFFSET_SECONDS;
}

/** Returns the active broker server timezone offset in hours relative to UTC. */
export function getActiveBrokerTimezoneOffsetHours(): number {
  return getActiveBrokerTimezoneOffsetSeconds() / 3600;
}

/**
 * Converts any date representation into a formatted Broker Time string (YYYY-MM-DD HH:mm:ss)
 */
export function formatBrokerTime(
  dateParam: string | number | Date,
  offsetSecondsOverride?: number,
): string {
  let d: Date;
  if (typeof dateParam === 'number') {
    // Auto-detect unit so a backend that returns ms doesn't get blown up
    // into year 55000 (which is what the previous unconditional `* 1000`
    // produced for ms timestamps).
    if (!Number.isFinite(dateParam) || dateParam <= 0) return '--';
    let ms: number;

    // Nanoseconds (> 4.2e16) -> divide by 1,000,000 to get milliseconds.
    if (dateParam > 4.2e16) ms = Math.floor(dateParam / 1_000_000);

    // Microseconds (> 4.2e13) -> divide by 1,000 to get milliseconds.
    else if (dateParam > 4.2e13) ms = Math.floor(dateParam / 1_000);

    // Milliseconds (> 4.2e10) -> use directly.
    else if (dateParam > 4.2e10) ms = Math.floor(dateParam);

    // Seconds (<= 4.2e10) -> multiply by 1,000 to get milliseconds.
    else ms = Math.floor(dateParam * 1000);

    d = new Date(ms);
  } else {
    // Parse ISO strings or clone existing `Date` instances.
    d = new Date(dateParam);
  }

  // Return UI placeholder '--' if the input could not be parsed as a valid date.
  if (isNaN(d.getTime())) return '--';

  // Shift the underlying UTC time by the active broker's offset so toISOString captures it locally
  const offsetSeconds = isValidTimezoneOffsetSeconds(offsetSecondsOverride)
    ? Math.round(offsetSecondsOverride)
    : getActiveBrokerTimezoneOffsetSeconds();
  const offsetMs = offsetSeconds * 1000;
  const shifted = new Date(d.getTime() + offsetMs);

  // return formatted without 'Z' since it's now manually shifted to broker time
  return shifted.toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * Returns a new Date object representing the current Broker Time
 */
export function getBrokerTimeDate(offsetSecondsOverride?: number): Date {
  // Get the current local time and convert it to UTC milliseconds, then add the active broker's offset.
  const now = new Date();
  const utcMs = now.getTime() + (now.getTimezoneOffset() * 60000);
  const offsetSeconds = isValidTimezoneOffsetSeconds(offsetSecondsOverride)
    ? Math.round(offsetSecondsOverride)
    : getActiveBrokerTimezoneOffsetSeconds();
  const offsetMs = offsetSeconds * 1000;

  return new Date(utcMs + offsetMs);
}

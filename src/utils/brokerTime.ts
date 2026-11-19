// ============================================================================
// FILE: src/utils/brokerTime.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Converts timestamps (in seconds, milliseconds, microseconds, nanoseconds,
//   ISO strings, or `Date` objects) into the broker's fixed timezone (UTC+5:30)
//   formatted as `YYYY-MM-DD HH:mm:ss`, and provides a helper to get the current
//   broker time as a `Date`.
//
//   HOW IT CONNECTS TO THE UI:
//   - Used across History deal/order rows, Open Position detail cards, Journal
//     entries, and Market Statistics to display consistent broker server time
//     on screen.
// ============================================================================

// Broker server timezone offset in hours relative to UTC (UTC+5:30 / IST).
export const BROKER_TIMEZONE_OFFSET_HOURS = 5.5; // UTC+5:30

/**
 * Converts any date representation into a formatted Broker Time string (YYYY-MM-DD HH:mm:ss)
 */
export function formatBrokerTime(dateParam: string | number | Date): string {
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

  // Shift the underlying UTC time by the broker's offset so toISOString captures it locally
  const offsetMs = BROKER_TIMEZONE_OFFSET_HOURS * 60 * 60 * 1000;
  const shifted = new Date(d.getTime() + offsetMs);

  // return formatted without 'Z' since it's now manually shifted to broker time
  return shifted.toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * Returns a new Date object representing the current Broker Time
 */
export function getBrokerTimeDate(): Date {
  // Get the current local time and convert it to UTC milliseconds, then add the broker's UTC+5:30 offset.
  const now = new Date();
  const utcMs = now.getTime() + (now.getTimezoneOffset() * 60000);
  const offsetMs = BROKER_TIMEZONE_OFFSET_HOURS * 60 * 60 * 1000;

  return new Date(utcMs + offsetMs);
}

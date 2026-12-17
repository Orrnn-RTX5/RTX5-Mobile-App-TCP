/**
 * ============================================================================
 * FILE: quoteTimestamp.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   Every price update from the server carries a time: "this price was true
 *   at this moment". The problem is that servers do not agree on how to send
 *   that time:
 *     - the field has many different names,
 *     - the value may be a number or a text,
 *     - the unit may be seconds, milliseconds, microseconds or nanoseconds,
 *     - or it may be a written date such as 2024-04-21T10:30:03Z.
 *   This file finds the time inside a message and can turn it into one
 *   standard form: milliseconds counted from 1 January 1970.
 *
 * WHY WE NEED IT
 *   The app uses the time of a price to decide: is this price fresh or old?
 *   which candle on the chart does it belong to? is it older than the price
 *   we already show? If the time is read wrongly, prices look stale, candles
 *   are drawn in the wrong place, or old prices overwrite new ones.
 *
 * WHO USES THIS FILE
 *   - quoteTickNormalizer (cleans every incoming price message)
 *   - publicMarketSocketCore (prices for a guest who is not logged in)
 *   - the quotes socket parts: tickProcessor and flushPipeline
 *   - chart code (live tick accumulator, exact chart quote)
 *   - quotes screen helpers (live quote snapshot, "updated at" time)
 *   - the order ticket screen
 *   - market integrity checks and the REST price fallback
 *
 * HOW IT WORKS (step by step)
 *   1. A small helper takes ONE raw value and answers: is this a usable
 *      time? It returns a positive number, or "nothing".
 *   2. The resolve function is given all the possible time fields of one
 *      message. It tries them in a fixed order, most trusted first, and
 *      returns the first usable one. If none is usable it returns the
 *      fallback the caller gave (or nothing).
 *   3. The normalize function looks at how BIG the number is to guess the
 *      unit, then converts it to milliseconds.
 *
 * IMPORTANT
 *   These are pure functions. They do not read the clock, do not touch the
 *   network and do not store anything. Same input, same answer.
 *
 * WORDS YOU WILL SEE
 *   - tick      : one price update for one symbol.
 *   - timestamp : a moment in time written as a number.
 *   - ms        : milliseconds (1000 ms = 1 second).
 *   - candidate : one possible value that we still have to check.
 *   - fallback  : the value to use when nothing better was found.
 *   - coerce    : to turn a value of unknown type into the type we need.
 */

// ----------------------------------------------------------------------------
// SECTION 1: TURN ONE RAW VALUE INTO A USABLE TIME (private helper)
// The value can be anything: a number, a text, a boolean, nothing at all.
// The answer is a positive number, or null which means "not a usable time".
// The unit is NOT changed here. Seconds stay seconds, ms stay ms.
// ----------------------------------------------------------------------------

export const coerceQuoteTimestampCandidate = (value: unknown): number | null => {
  // Case 1: the value is already a number.
  if (typeof value === 'number') {
    // Accept it only if it is a real number (not NaN, not Infinity) and above
    // zero. Zero or a negative number is never a real price time.
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  // Case 2: the value is not a number and also not a text (for example a
  // boolean, an object or nothing). We cannot read a time from that.
  if (typeof value !== 'string') {
    return null;
  }

  // From here the value is a text. Remove spaces at the start and the end.
  const trimmed = value.trim();

  // An empty text has no time in it.
  if (!trimmed) {
    return null;
  }

  // Case 3: the text holds a plain number, like "1713705000". Convert it.
  const numeric = Number(trimmed);

  // If the conversion gave a real positive number, use it.
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric;
  }

  // Case 4: the text is a written date, like 2024-04-21T10:30:03Z.
  // The built-in date reader turns it into milliseconds.
  const parsed = Date.parse(trimmed);

  // Use the result if the date was understood. Otherwise give up with null.
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

// ----------------------------------------------------------------------------
// SECTION 2: PICK THE BEST TIME FIELD OF ONE MESSAGE
// The caller collects every possible time field of a message and passes them
// in. This function chooses one. The result keeps the unit the server used.
// ----------------------------------------------------------------------------

export const resolveQuoteTickTimestamp = (
  // All the possible time fields. Each one is optional and of unknown type,
  // because we do not trust what the server sends.
  payload: {
    // A general time field. The unit is not known for sure.
    timestamp?: unknown;

    // A time field that is clearly in milliseconds.
    timestampMs?: unknown;

    // Another general time field (on the price feed it is in seconds).
    time?: unknown;

    // The same field, but clearly in milliseconds.
    timeMs?: unknown;

    // A very short name some servers use for the time.
    t?: unknown;

    // The time of the last price the server saw for this symbol.
    lastTickAt?: unknown;

    // Immutable bridge/hub ingest receipt timestamps (e.g. SuperAdmin
    // `receive_timestamp` ms and `source_timestamp` seconds, or broker
    // `hub_ingest_timestamp`). Tried after direct quote timestamps and before
    // mutable publish/server-clock timestamps.
    ingestTimeMs?: unknown;
    ingestTime?: unknown;

    // The server clock when it sent/published the message.
    serverTime?: unknown;

    // The server/publish clock, clearly in milliseconds.
    serverTimeMs?: unknown;
  },

  // What to return when no field is usable. If the caller gives nothing,
  // the fallback is null, which means "no time known".
  fallbackMs: number | null = null,
): number | null => {
  // The fields in the order we trust them. The first usable one wins.
  // Matches SuperAdmin (`bridge/feed.go`) and Broker (`ws/tick_bridge.go`):
  //   1. Explicit millisecond quote/LP timestamps (`provider_timestamp`,
  //      `lp_timestamp`, `quote_time_ms`, `timestamp_ms`, `time_ms`)
  //   2. General quote timestamps (`timestamp`, `time`, `t`)
  //   3. Immutable hub/bridge receipt timestamps (`receive_timestamp`,
  //      `hub_ingest_timestamp`, `source_timestamp`)
  //   4. Last-tick metadata and mutable publish/server-clock timestamps
  //      (`bridge_publish_timestamp`, `publish_timestamp`, `hub_publish_timestamp`,
  //      `server_time_ms`, `server_time`). Publish/server clocks are observability
  //      only and MUST NOT override a real quote timestamp on snapshots or replays.
  const candidates = [
    payload.timestampMs,
    payload.timeMs,
    payload.timestamp,
    payload.time,
    payload.t,
    payload.ingestTimeMs,
    payload.ingestTime,
    payload.lastTickAt,
    payload.serverTimeMs,
    payload.serverTime,
  ];

  // Go through the fields one by one, in that order.
  for (const candidate of candidates) {
    // Try to read a usable time from this field.
    const normalized = coerceQuoteTimestampCandidate(candidate);

    // If it worked, stop here and return it. Later fields are ignored.
    if (normalized !== null) {
      return normalized;
    }
  }

  // No field was usable: return the fallback from the caller.
  return fallbackMs;
};

// ----------------------------------------------------------------------------
// SECTION 3: CONVERT ANY TIME TO MILLISECONDS
// We guess the unit from the size of the number. For a date near today:
//   seconds      are about 1 700 000 000                 (10 digits)
//   milliseconds are about 1 700 000 000 000             (13 digits)
//   microseconds are about 1 700 000 000 000 000         (16 digits)
//   nanoseconds  are about 1 700 000 000 000 000 000     (19 digits)
// The limits used below sit safely between these groups.
// ----------------------------------------------------------------------------

export const normalizeQuoteTickTimestampToMs = (value: unknown): number | null => {
  // First turn the raw value into a positive number (or null).
  const normalized = coerceQuoteTimestampCandidate(value);

  // Not a usable time: say so with null.
  if (normalized === null) {
    return null;
  }

  // Very big number: it is in nanoseconds. Divide by one million to get ms.
  if (normalized > 4.2e16) return Math.floor(normalized / 1_000_000);

  // Big number: it is in microseconds. Divide by one thousand to get ms.
  if (normalized > 4.2e13) return Math.floor(normalized / 1_000);

  // Medium number: it is already in milliseconds. Only drop any fraction.
  if (normalized > 4.2e10) return Math.floor(normalized);

  // Small number: it is in seconds. Multiply by one thousand to get ms.
  return Math.floor(normalized * 1000);
};

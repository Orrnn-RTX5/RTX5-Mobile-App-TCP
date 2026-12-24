/**
 * ============================================================================
 * FILE: modifyPositionWire.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 * -------------------------------------
 * The user can change the Stop Loss (SL) and the Take Profit (TP) of an open
 * trade. This file holds the strict RULES for that change:
 *
 *   1. Before sending : check the ticket and the new SL/TP values, and build a
 *                       clean request that holds ONLY price_sl / price_tp.
 *   2. After success  : check that the server's answer (the
 *                       "acknowledgement") confirms EXACTLY what we sent.
 *   3. After an error : read the server's error answer in a safe way.
 *   4. Reconciliation : read the SL/TP values from the fresh list of open
 *                       trades that is loaded after every change.
 *
 * This file sends nothing by itself. Sending happens in index.ts
 * (positionsApi.modifyPosition). The whole save flow (send, check, reload the
 * list of trades) is run by the modify coordinator in
 * src/features/trade/modifyPositionCoordinatorCore.ts.
 *
 * ("Wire" = the exact data format that travels over the network.)
 *
 * WHY SO STRICT?
 * --------------
 * SL and TP protect the user's money. When an answer is unclear, the app must
 * NOT guess that the change worked. Instead the code throws an
 * `AmbiguousModifyPositionOutcomeError` ("ambiguous" = unclear, it could mean
 * two things). The caller then reloads the list of open trades from the
 * server (this is called "reconciliation") to learn the real SL/TP values.
 *
 * VALUE RULES FOR SL / TP
 * -----------------------
 *   a positive number -> set SL (or TP) to that price
 *   0 or null         -> remove ("clear") the SL (or TP)
 *   field left out    -> do not touch that SL (or TP)
 *
 * NOTE FOR FUTURE EDITS
 * ---------------------
 * src/api/positions/modifyPositionContract.test.ts reads the TEXT of the
 * `ModifyPositionRequest` type below and checks that it holds_only the two
 * fields price_sl and price_tp (no trailing stop fields).
 */

// `normalizeSymbol` turns a symbol into one standard form, so that
// "EUR/USD", "eurusd" and " EURUSD " are all compared as "EURUSD".
import { normalizeSymbol } from '../../domain/symbols';

// ---------------------------------------------------------------------------
// TYPES - the shapes of the data
// ---------------------------------------------------------------------------

/**
 * The data the app sends to change SL/TP.
 *   price_sl : the new Stop Loss price.   0 or null = remove the Stop Loss.
 *   price_tp : the new Take Profit price. 0 or null = remove the Take Profit.
 * Both fields are optional, but at least one of them must be present
 * (see normalizeModifyPositionRequest). A field that is left out is not
 * changed on the server.
 */
// Strict wire request shape for `PUT /positions/{ticket}`.
export type ModifyPositionRequest = Readonly<{
  // Optional new Stop Loss price (`0` or `null` clears Stop Loss).
  price_sl?: number | null;

  // Optional new Take Profit price (`0` or `null` clears Take Profit).
  price_tp?: number | null;
}>;

/**
 * Compatibility acknowledgement returned by the current gateway handler.
 *
 * This is deliberately not a full Position. A successful handler response is
 * followed by an authoritative positions-list reconciliation before the app
 * commits any SL/TP value to its shared position ledger.
 *
 * Simple words: this is the short "OK, changed" answer that the server sends
 * after a successful SL/TP change ("acknowledgement" = confirmation). It is
 * NOT the full trade. Even after this answer, the app reloads the list of
 * open trades and trusts only the SL/TP values from that list, before it
 * saves them in the app's shared store of positions (the "ledger").
 *
 * The SL can arrive under two names: `sl` (short name) and `price_sl` (the
 * standard, "canonical" name). The same is true for the TP.
 */
// Validated HTTP 200 acknowledgement shape returned by `parseModifyPositionAck`.
export type ModifyPositionAckWire = Readonly<{
  // Ticket of the trade that was changed.
  ticket: number;

  // Symbol of that trade, for example "EURUSD".
  symbol: string;

  // A valid answer always says exactly "modified".
  status: 'modified';

  // When the change happened, in Unix time (SECONDS).
  time: number;

  // New Stop Loss (short name). null = removed.
  sl?: number | null;

  // New Stop Loss (standard name). null = removed.
  price_sl?: number | null;

  // New Take Profit (short name). null = removed.
  tp?: number | null;

  // New Take Profit (standard name). null = removed.
  price_tp?: number | null;

  /**
   * v3 optimistic-concurrency counter, passed through when present.
   * (A counter the server raises on every change of the trade; it is only
   * passed along, the app makes no decision with it.)
   */
  // Optional state version string returned by the v3 gateway.
  state_version?: string;

// End of `ModifyPositionAckWire`.
}>;

/**
 * The error codes the server is known to send for an SL/TP change.
 * (The user-facing texts for these codes live in ../tradingErrors.ts.)
 */
// Known machine-readable error codes returned by `PUT /positions/{ticket}`.
export type KnownModifyPositionErrorCode =
  // The request was not valid.
  | 'INVALID_INPUT'

  // The login session is not valid any more.
  | 'UNAUTHORIZED'

  // The trade (or the account) was not found.
  | 'NOT_FOUND'

  // The market price is too old.
  | 'STALE_QUOTE'

  // Too many requests in a short time.
  | 'RATE_LIMITED'

  // The server could not save the change.
  | 'DATABASE_ERROR'

  // No fresh market price is available yet.
  | 'NO_FRESH_QUOTE'

  // The broker price feed is temporarily unavailable.
  | 'SOURCE_MISMATCH'

  // The trade changed while the request was processed.
  | 'POSITION_STATE_CHANGED'

  // SL/TP protection is temporarily unavailable.
  | 'TRIGGER_CAPTURE_UNAVAILABLE';

/**
 * The error answer of the server when an SL/TP change fails, for example:
 *   { "error": "STALE_QUOTE", "message": "Quote is stale." }
 */
// Structured error envelope returned by `parseModifyPositionError`.
export type ModifyPositionErrorWire = Readonly<{
  // The error code: one of the known codes above, or any other text.
  // `(string & {})` is a TypeScript trick: it allows ANY text, while the
  // editor still suggests the known codes when you type.
  error: KnownModifyPositionErrorCode | (string & {});

  // A human-readable text that explains the error.
  message: string;

  // Any extra field the server adds in the future is allowed and kept.
  [futureField: string]: unknown;

// End of `ModifyPositionErrorWire`.
}>;

/**
 * "Any position type, PLUS a guarantee that it has a ticket number and the
 * SL/TP fields."
 *
 * `<TExistingPosition>` is a placeholder (a "generic") for the position type
 * that the caller already uses, and `&` joins the two types together.
 * ("Reconciliable" = can be compared with the fresh list of trades.)
 */
// Intersects a caller's position type with required `ticket` and optional `price_sl`/`price_tp`.
export type ReconciliablePosition<TExistingPosition> =
  // Keep all fields of `TExistingPosition` and require `ticket` plus optional `price_sl`/`price_tp`.
  TExistingPosition & Readonly<{
    // Numeric broker ticket of the open position.
    ticket: number;

    // Current Stop Loss price (`null` or `0` or omitted = none).
    price_sl?: number | null;

    // Current Take Profit price (`null` or `0` or omitted = none).
    price_tp?: number | null;
  }>;

// ---------------------------------------------------------------------------
// SMALL HELPERS AND CONSTANTS
// ---------------------------------------------------------------------------

/**
 * Answers: "Does this object have this field as its OWN field?"
 * Fields that are only inherited from a parent object (a "prototype") do not
 * count, so a strange object cannot fake the fields we check.
 */
// Safe own-property check using `Object.prototype.hasOwnProperty.call`.
const hasOwn = (value: Record<string, unknown>, key: string): boolean =>
  // Returns `true` only if `key` is an own property directly on `value`.
  Object.prototype.hasOwnProperty.call(value, key);

// The app's four-digit UTC calendar ceiling (9999-12-31T23:59:59Z) is
// generous for gateway timestamps while still rejecting millisecond epochs.
//
// Simple words: this is the biggest time value we accept: 31 Dec 9999,
// 23:59:59 UTC, counted in SECONDS. A time counted in MILLISECONDS (1000 times
// bigger, like Date.now()) is far above this number, so a server that sends
// the wrong unit is caught. The "_" signs only make the number easier to read.
const MAX_SUPPORTED_UNIX_SECONDS = 253_402_300_799;

// ---------------------------------------------------------------------------
// THE "RESULT IS UNCLEAR" ERROR
// ---------------------------------------------------------------------------

/**
 * The error that is thrown when we CANNOT be sure whether the SL/TP change
 * worked: for example the server said "OK" but the answer does not match
 * what we sent, or the answer could not be read.
 *
 * When the caller catches it, it must reload the list of open trades to find
 * out the real SL/TP values.
 */
// Custom error class signaling that the SL/TP mutation outcome is uncertain and requires reconciliation.
export class AmbiguousModifyPositionOutcomeError extends Error {
  // A fixed code text, so other code can recognise this kind of error.
  public readonly code = 'AMBIGUOUS_MODIFY_POSITION_OUTCOME';

  // The HTTP status of the answer that caused the error, when it is known.
  public readonly status?: number;

  // Constructs an `AmbiguousModifyPositionOutcomeError` with a message and optional HTTP status.
  constructor(message: string, status?: number) {
    // Let the normal `Error` class keep the message text.
    super(message);

    // The name shown in stack traces and logs.
    this.name = 'AmbiguousModifyPositionOutcomeError';

    // Remember the HTTP status (may be `undefined`).
    this.status = status;

  // End of constructor.
  }

// End of `AmbiguousModifyPositionOutcomeError` class.
}

// ---------------------------------------------------------------------------
// CHECK A TICKET OR AN ACCOUNT NUMBER
// ---------------------------------------------------------------------------

/**
 * Checks a ticket or an account number before it is put into a web address,
 * for example "/positions/123456". One part of an address is called a
 * "path segment".
 *
 * Accepted: whole numbers above 0, given as a number (123456) or as text
 * ("123456"; spaces around the text are ignored).
 * Refused with a TypeError: "", "0", "-1", "1.5", "1e3", "007", "ticket-123",
 * and numbers too big for JavaScript to hold exactly.
 *
 *   value : the number to check.
 *   label : a name used in the error message, for example "Position ticket".
 *
 * Gives back both forms, for example { numeric: 123456, path: "123456" }.
 */
// Validates a positive JS-safe decimal integer for URL path segments and returns `{ numeric, path }`.
export const normalizePositiveSafeIntegerPathSegment = (
  // Candidate ticket or account login (number or string).
  value: string | number,

  // Human-readable label included in `TypeError` messages.
  label: string,

// Returns a frozen `{ numeric, path }` pair.
): Readonly<{ numeric: number; path: string }> => {
  // Work with text: a number is turned into text, a text loses its outer spaces.
  const raw = typeof value === 'number' ? String(value) : value.trim();

  // The text must be digits only, and the first digit must be 1-9
  // (so there is no sign, no dot, no letter and no leading zero).
  if (!/^[1-9]\d*$/.test(raw)) {
    // Reject non-decimal, zero, negative, fractional, or leading-zero values.
    throw new TypeError(`${label} must be a positive decimal integer.`);

  // End of regex check.
  }

  // Turn the text into a number.
  const numeric = Number(raw);

  // The number must fit exactly in JavaScript (a "safe integer").
  // Above 9,007,199,254,740,991 JavaScript numbers lose their last digits.
  if (!Number.isSafeInteger(numeric) || numeric <= 0) {
    // Reject integers larger than `Number.MAX_SAFE_INTEGER`.
    throw new TypeError(`${label} must be a positive JavaScript-safe integer.`);

  // End of safe-integer check.
  }

  // Valid: give back the number and its clean text form, locked against changes.
  return Object.freeze({ numeric, path: String(numeric) });

// End of `normalizePositiveSafeIntegerPathSegment`.
};

// ---------------------------------------------------------------------------
// STEP 1 - CHECK AND CLEAN THE REQUEST BEFORE SENDING
// ---------------------------------------------------------------------------

/**
 * Checks the SL/TP request and builds a clean copy of it.
 *
 *  - Only price_sl and price_tp are copied. Any other field is dropped.
 *  - Each value must be null, or a normal number that is 0 or more.
 *  - At least one of the two fields must be present.
 *
 * Throws a TypeError when a rule is broken.
 */
// Validates and sanitizes an incoming SL/TP modification request into a frozen `{ price_sl?, price_tp? }` object.
export const normalizeModifyPositionRequest = (
  // Caller-supplied modification request.
  value: ModifyPositionRequest,

// Returns a frozen, stripped `ModifyPositionRequest`.
): ModifyPositionRequest => {
  // Look at the input as a plain object, so that we can read any field of it.
  const source = value as unknown as Record<string, unknown>;

  // The clean copy that we build step by step.
  const normalized: { price_sl?: number | null; price_tp?: number | null } = {};

  // How many of the two fields were present in the input.
  let touched = 0;

  // Handle the two allowed fields, one after the other.
  for (const key of ['price_sl', 'price_tp'] as const) {
    // The field is not in the input -> it stays unchanged. Skip it.
    if (!hasOwn(source, key)) continue;

    // Count it as present (even when its value turns out to be invalid).
    touched += 1;

    // The value that was given for this field.
    const candidate = source[key];

    // null means "remove this SL/TP". It is allowed; copy it as it is.
    if (candidate === null) {
      // Preserve `null` on `normalized[key]`.
      normalized[key] = null;

      // Move on to the next key.
      continue;

    // End of `null` check.
    }

    // Anything else must be a normal number (not NaN, not Infinity) of 0 or
    // more. Text such as "1.08", undefined and negative numbers are refused.
    if (
      // Must be of type `'number'` ...
      typeof candidate !== 'number' ||
      // ... must be finite (not `NaN` or `Infinity`) ...
      !Number.isFinite(candidate) ||
      // ... and must be non-negative (`>= 0`).
      candidate < 0
    ) {
      // Throw a `TypeError` for invalid SL/TP values.
      throw new TypeError(
        `Modify Position ${key} must be null or a finite non-negative number.`,
      );

    // End of numeric check.
    }

    // A valid number (0 is kept as 0, it means "remove"). Copy it.
    normalized[key] = candidate;

  // End of loop over `['price_sl', 'price_tp']`.
  }

  // Neither field was present: there is nothing to change. Refuse.
  if (touched === 0) {
    // Reject empty `{}` requests.
    throw new TypeError('Modify Position requires at least one changed SL/TP field.');

  // End of `touched === 0` check.
  }

  // Build the wire object explicitly so extra identity/concurrency fields can
  // never leak from an untyped caller.
  // (Simple words: because we copied only the two allowed fields, extra
  // fields such as a login or a symbol can never be sent by accident.)
  // `Object.freeze` locks the result so nobody can change it later.
  return Object.freeze(normalized);

// End of `normalizeModifyPositionRequest`.
};

// ---------------------------------------------------------------------------
// STEP 2 - CHECK THE SUCCESS ANSWER ("ACKNOWLEDGEMENT")
// ---------------------------------------------------------------------------

/**
 * Checks the "echo" of ONE value in the server's answer.
 * ("Echo" = the server repeats back the value we sent.)
 *
 *   record       : the answer object from the server.
 *   currentKey   : the short field name, 'sl' or 'tp'.
 *   canonicalKey : the standard field name, 'price_sl' or 'price_tp'.
 *   submitted    : the value we sent (a number, or null for "remove").
 *
 * Rules:
 *  - At least one of the two names must be in the answer.
 *  - We REMOVED the value (sent 0 or null): every echo must be null.
 *    A numeric 0 in the answer is refused, because it is not a clear "removed".
 *  - We SET a value: every echo must be a number EXACTLY equal to what we
 *    sent, and the two names must agree with each other.
 *
 * Gives back the confirmed value (null = removed), or throws an
 * AmbiguousModifyPositionOutcomeError with status 200.
 */
// Verifies that the server's echoed `sl`/`price_sl` (or `tp`/`price_tp`) matches `submitted`.
const parseEcho = (
  // Raw response object from the server.
  record: Record<string, unknown>,

  // Short field name (`'sl'` or `'tp'`).
  currentKey: 'sl' | 'tp',

  // Canonical field name (`'price_sl'` or `'price_tp'`).
  canonicalKey: 'price_sl' | 'price_tp',

  // Value that we submitted (`number` or `null`).
  submitted: number | null,

// Returns the verified echoed number or `null` (when cleared).
): number | null => {
  // Is the short name (`sl` or `tp`) an own property of the answer?
  const currentPresent = hasOwn(record, currentKey);

  // Is the canonical name (`price_sl` or `price_tp`) an own property of the answer?
  const canonicalPresent = hasOwn(record, canonicalKey);

  // Neither name is there: the server did not confirm the value we sent.
  if (!currentPresent && !canonicalPresent) {
    // Throw an ambiguous-outcome error because the touched field was not echoed.
    throw new AmbiguousModifyPositionOutcomeError(
      `Modify Position acknowledgement is missing ${currentKey}/${canonicalKey}.`,
      200,
    );

  // End of presence check.
  }

  // Read the echoed value under the short name (`undefined` when missing).
  const current = record[currentKey];

  // Read the echoed value under the canonical name (`undefined` when missing).
  const canonical = record[canonicalKey];

  // ----- Case A: we asked to REMOVE the value (we sent 0 or null) -----
  if (submitted === 0 || submitted === null) {
    // Every name that is present must hold exactly null.
    if (
      // Short name is present and not `null` ...
      (currentPresent && current !== null) ||
      // ... or canonical name is present and not `null`.
      (canonicalPresent && canonical !== null)
    ) {
      // Reject non-null clear echoes (including numeric `0`).
      throw new AmbiguousModifyPositionOutcomeError(
        `Modify Position clear acknowledgement has an impossible ${currentKey}/${canonicalKey} echo.`,
        200,
      );

    // End of clear-echo check.
    }

    // Confirmed: the value is removed (`null`).
    return null;

  // End of Case A.
  }

  // ----- Case B: we asked to SET a value -----
  // Refuse the answer when any of these is true:
  if (
    // 1) Short name is present, but is not a finite number equal to `submitted`;
    (currentPresent && (
      typeof current !== 'number' ||
      !Number.isFinite(current) ||
      Math.abs(current - submitted) > 1e-9
    )) ||
    // 2) Canonical name is present, but is not a finite number matching `submitted`;
    (canonicalPresent && (
      typeof canonical !== 'number' ||
      !Number.isFinite(canonical) ||
      Math.abs(canonical - submitted) > 1e-9
    )) ||
    // 3) Both names are present, but hold different values from each other.
    (currentPresent && canonicalPresent && typeof current === 'number' && typeof canonical === 'number' && Math.abs(current - canonical) > 1e-9)
  ) {
    // Throw an ambiguous-outcome error when the echoed price does not match `submitted`.
    throw new AmbiguousModifyPositionOutcomeError(
      `Modify Position acknowledgement does not exactly echo ${currentKey}/${canonicalKey}.`,
      200,
    );

  // End of set-echo check.
  }

  // Confirmed: the server repeated exactly the value we sent.
  return submitted;

// End of `parseEcho`.
};

/**
 * Checks the server's "OK, changed" answer (HTTP 200) very strictly.
 *
 *   value    : the answer body from the server (not trusted yet).
 *   expected : what we sent - the ticket, the symbol and the request.
 *
 * Every check below must pass, otherwise an AmbiguousModifyPositionOutcomeError
 * (status 200) is thrown, which means "the result is unclear, reload the
 * trades". When all checks pass, a clean, locked copy of the answer is
 * given back.
 */
// Strictly validates an HTTP 200 modify-position response body against `expected`.
export const parseModifyPositionAck = (
  // Untrusted parsed JSON body from the HTTP 200 response.
  value: unknown,

  // Expected ticket, symbol, and request fields that were submitted.
  expected: Readonly<{
    // Submitted position ticket.
    ticket: string | number;

    // Expected symbol of the position.
    symbol: string;

    // Submitted SL/TP request object.
    request: ModifyPositionRequest;
  }>,

// Returns a frozen, validated `ModifyPositionAckWire`.
): ModifyPositionAckWire => {
  // Check 1: the answer must be a plain object (not empty, not a list).
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    // Reject null, primitives, and arrays.
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position returned a non-object acknowledgement.',
      200,
    );

  // End of Check 1.
  }

  // From here on, treat the answer as an object with text keys.
  const record = value as Record<string, unknown>;

  // The four fields that every valid answer must have.
  const requiredKeys = [
    // Position ticket number.
    'ticket',

    // Instrument symbol string.
    'symbol',

    // Status string (`'modified'`).
    'status',

    // Modification timestamp in Unix seconds.
    'time',
  ] as const;

  // Check 2: all four must be the answer's OWN fields.
  // (`.some(...)` is true when at least one of them is missing.)
  if (requiredKeys.some((key) => !hasOwn(record, key))) {
    // Reject objects missing any required own property.
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement is missing required fields.',
      200,
    );

  // End of Check 2.
  }

  // Clean versions of what we sent (these also re-check our own input).
  const expectedTicket = normalizePositiveSafeIntegerPathSegment(expected.ticket, 'Position ticket');

  // Validate and normalize the expected request object.
  const request = normalizeModifyPositionRequest(expected.request);

  // Check 3: the ticket must be a whole number above 0 that fits exactly in
  // JavaScript, and it must be the SAME ticket that we sent.
  if (
    // Must be a number ...
    typeof record.ticket !== 'number' ||
    // ... must be a safe integer ...
    !Number.isSafeInteger(record.ticket) ||
    // ... must be positive ...
    record.ticket <= 0 ||
    // ... and must match the submitted ticket.
    record.ticket !== expectedTicket.numeric
  ) {
    // Reject mismatched or invalid tickets.
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement ticket does not match the submitted ticket.',
      200,
    );

  // End of Check 3.
  }

  // Check 4: the symbol must be the same as the trade's symbol.
  // Both sides are brought to the standard form first, so "EUR/USD" and
  // "eurusd" both count as "EURUSD". A symbol that is not text becomes "".
  const expectedSymbol = normalizeSymbol(expected.symbol);

  // Normalize the symbol returned by the server (or `''` if not a string).
  const actualSymbol = typeof record.symbol === 'string'
    ? normalizeSymbol(record.symbol)
    : '';

  // Refuse when either symbol is empty, or when they are different.
  if (!expectedSymbol || !actualSymbol || actualSymbol !== expectedSymbol) {
    // Reject mismatched or empty symbols.
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement symbol does not match the selected position.',
      200,
    );

  // End of Check 4.
  }

  // Check 5: the status must be exactly the word "modified".
  if (record.status !== 'modified') {
    // Reject any status other than `'modified'`.
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement status is not modified.',
      200,
    );

  // End of Check 5.
  }

  // Check 6: the time must be a whole number above 0, in SECONDS (not
  // milliseconds), and not later than the year 9999.
  if (
    // Must be a number ...
    typeof record.time !== 'number' ||
    // ... must be a safe integer ...
    !Number.isSafeInteger(record.time) ||
    // ... must be positive ...
    record.time <= 0 ||
    // ... and must not exceed `MAX_SUPPORTED_UNIX_SECONDS` (rejects millisecond timestamps).
    record.time > MAX_SUPPORTED_UNIX_SECONDS
  ) {
    // Reject invalid or millisecond-epoch timestamps.
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement time is not a valid Unix-seconds value.',
      200,
    );

  // End of Check 6.
  }

  // v3 (contract 6.2) echoes ONLY the fields that were sent. A field that was
  // not sent is never required (and never read); a sent field must match.
  //
  // Check 7: for each SL/TP field that WE SENT, the echo must match
  // (see parseEcho above). A field we did not send stays `undefined` here.
  // (`request.price_sl ?? null` turns a missing value into null.)
  const sl = hasOwn(request as unknown as Record<string, unknown>, 'price_sl')

    // Verify `sl` / `price_sl` echo when `price_sl` was submitted.
    ? parseEcho(record, 'sl', 'price_sl', request.price_sl ?? null)

    // Leave `undefined` when `price_sl` was not part of the request.
    : undefined;

  const tp = hasOwn(request as unknown as Record<string, unknown>, 'price_tp')

    // Verify `tp` / `price_tp` echo when `price_tp` was submitted.
    ? parseEcho(record, 'tp', 'price_tp', request.price_tp ?? null)

    // Leave `undefined` when `price_tp` was not part of the request.
    : undefined;

  // All checks passed. Build a clean answer and lock it against changes.
  return Object.freeze({
    // The confirmed ticket.
    ticket: record.ticket,

    // The symbol exactly as the server wrote it.
    symbol: record.symbol as string,

    // Always "modified" here.
    status: 'modified',

    // When the change happened (seconds).
    time: record.time,

    // Add the SL under both names, but only when we sent an SL.
    ...(sl !== undefined ? { sl, price_sl: sl } : {}),

    // Add the TP under both names, but only when we sent a TP.
    ...(tp !== undefined ? { tp, price_tp: tp } : {}),

    // Pass the change counter along as text, when the server sent one.
    ...(record.state_version !== undefined && record.state_version !== null
      ? { state_version: String(record.state_version) }
      : {}),

  // End of frozen acknowledgement object.
  });

// End of `parseModifyPositionAck`.
};

// ---------------------------------------------------------------------------
// STEP 3 - READ THE ERROR ANSWER
// ---------------------------------------------------------------------------

/**
 * Reads the server's error answer in a safe way.
 *
 * Gives back a clean, locked copy when the answer has a non-empty `error`
 * text AND a non-empty `message` text (spaces around both are removed, and
 * any extra fields are kept). Gives back `null` for anything else, so the
 * caller can fall back to a general error.
 */
// Parses a structured `{ error, message, ... }` error response or returns `null` if malformed.
export const parseModifyPositionError = (
  // Untrusted error response body.
  value: unknown,

// Returns a frozen `ModifyPositionErrorWire` or `null`.
): ModifyPositionErrorWire | null => {
  // Not a plain object -> it is not an error answer we understand.
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    // Return `null` for non-objects.
    return null;

  // End of plain-object check.
  }

  // Treat it as an object with text keys.
  const record = value as Record<string, unknown>;

  // `error` and `message` must both be texts that are not empty
  // (a text with only spaces also counts as empty).
  if (
    // `error` must be a string ...
    typeof record.error !== 'string' ||
    // ... and non-empty after trimming ...
    !record.error.trim() ||
    // ... `message` must be a string ...
    typeof record.message !== 'string' ||
    // ... and non-empty after trimming.
    !record.message.trim()
  ) {
    // Return `null` when either `error` or `message` is missing or blank.
    return null;

  // End of `error`/`message` check.
  }

  // Copy every field, then replace `error` and `message` with trimmed versions.
  return Object.freeze({
    // Preserve any additional fields sent by the backend (e.g., `request_id`, `details`, `retryable`).
    ...record,

    // Trimmed error code string.
    error: record.error.trim() as ModifyPositionErrorWire['error'],

    // Trimmed human-readable message string.
    message: record.message.trim(),

  // End of frozen error object.
  });

// End of `parseModifyPositionError`.
};

// ---------------------------------------------------------------------------
// STEP 4 - READ SL/TP FROM THE FRESH LIST OF TRADES (RECONCILIATION)
// ---------------------------------------------------------------------------

/**
 * Reads one SL or TP value from the fresh list of open trades.
 * The modify coordinator uses it to compare the server's real value with
 * the value the user asked for.
 *
 *   null or missing -> 0  (0 means "no SL/TP")
 *   a number >= 0   -> that number
 *   anything else   -> throws AmbiguousModifyPositionOutcomeError
 *                      (for example text, a negative number, NaN or Infinity)
 */
// Normalizes a reconciled SL/TP field from `GET /positions/{login}` into a non-negative number (`0` = unset).
export const normalizeReconciledProtectionValue = (value: unknown): number => {
  // No value -> no SL/TP, which the app writes as 0.
  if (value === null || value === undefined) {
    // Map `null` and `undefined` to `0`.
    return 0;

  // End of null/undefined check.
  }

  // A normal number that is 0 or more -> use it as it is.
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    // Return the valid non-negative price number.
    return value;

  // End of valid-number check.
  }

  // Anything else is broken data: we cannot tell what the real value is.
  throw new AmbiguousModifyPositionOutcomeError(
    'Modify Position reconciliation returned a malformed SL/TP value.',
  );

// End of `normalizeReconciledProtectionValue`.
};

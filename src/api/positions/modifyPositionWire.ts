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
 * `ModifyPositionRequest` type below and checks that it holds exactly the two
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
export type ModifyPositionRequest = Readonly<{
  price_sl?: number | null;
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
export type ModifyPositionAckWire = Readonly<{
  ticket: number; // Ticket of the trade that was changed.
  symbol: string; // Symbol of that trade, for example "EURUSD".
  status: 'modified'; // A valid answer always says exactly "modified".
  time: number; // When the change happened, in Unix time (SECONDS).
  sl?: number | null; // New Stop Loss (short name). null = removed.
  price_sl?: number | null; // New Stop Loss (standard name). null = removed.
  tp?: number | null; // New Take Profit (short name). null = removed.
  price_tp?: number | null; // New Take Profit (standard name). null = removed.
  /**
   * v3 optimistic-concurrency counter, passed through when present.
   * (A counter the server raises on every change of the trade; it is only
   * passed along, the app makes no decision with it.)
   */
  state_version?: string;
}>;

/**
 * The error codes the server is known to send for an SL/TP change.
 * (The user-facing texts for these codes live in ../tradingErrors.ts.)
 */
export type KnownModifyPositionErrorCode =
  | 'INVALID_INPUT' // The request was not valid.
  | 'UNAUTHORIZED' // The login session is not valid any more.
  | 'NOT_FOUND' // The trade (or the account) was not found.
  | 'STALE_QUOTE' // The market price is too old.
  | 'RATE_LIMITED' // Too many requests in a short time.
  | 'DATABASE_ERROR' // The server could not save the change.
  | 'NO_FRESH_QUOTE' // No fresh market price is available yet.
  | 'SOURCE_MISMATCH' // The broker price feed is temporarily unavailable.
  | 'POSITION_STATE_CHANGED' // The trade changed while the request was processed.
  | 'TRIGGER_CAPTURE_UNAVAILABLE'; // SL/TP protection is temporarily unavailable.

/**
 * The error answer of the server when an SL/TP change fails, for example:
 *   { "error": "STALE_QUOTE", "message": "Quote is stale." }
 */
export type ModifyPositionErrorWire = Readonly<{
  // The error code: one of the known codes above, or any other text.
  // `(string & {})` is a TypeScript trick: it allows ANY text, while the
  // editor still suggests the known codes when you type.
  error: KnownModifyPositionErrorCode | (string & {});
  message: string; // A human-readable text that explains the error.
  // Any extra field the server adds in the future is allowed and kept.
  [futureField: string]: unknown;
}>;

/**
 * "Any position type, PLUS a guarantee that it has a ticket number and the
 * SL/TP fields."
 *
 * `<TExistingPosition>` is a placeholder (a "generic") for the position type
 * that the caller already uses, and `&` joins the two types together.
 * ("Reconciliable" = can be compared with the fresh list of trades.)
 */
export type ReconciliablePosition<TExistingPosition> =
  TExistingPosition & Readonly<{
    ticket: number;
    price_sl?: number | null;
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
const hasOwn = (value: Record<string, unknown>, key: string): boolean =>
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
export class AmbiguousModifyPositionOutcomeError extends Error {
  // A fixed code text, so other code can recognise this kind of error.
  public readonly code = 'AMBIGUOUS_MODIFY_POSITION_OUTCOME';
  // The HTTP status of the answer that caused the error, when it is known.
  public readonly status?: number;

  constructor(message: string, status?: number) {
    super(message); // Let the normal Error class keep the message text.
    this.name = 'AmbiguousModifyPositionOutcomeError'; // The name shown in logs.
    this.status = status; // Remember the HTTP status (may be undefined).
  }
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
export const normalizePositiveSafeIntegerPathSegment = (
  value: string | number,
  label: string,
): Readonly<{ numeric: number; path: string }> => {
  // Work with text: a number is turned into text, a text loses its outer spaces.
  const raw = typeof value === 'number' ? String(value) : value.trim();
  // The text must be digits only, and the first digit must be 1-9
  // (so there is no sign, no dot, no letter and no leading zero).
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new TypeError(`${label} must be a positive decimal integer.`);
  }

  // Turn the text into a number.
  const numeric = Number(raw);
  // The number must fit exactly in JavaScript (a "safe integer").
  // Above 9,007,199,254,740,991 JavaScript numbers lose their last digits.
  if (!Number.isSafeInteger(numeric) || numeric <= 0) {
    throw new TypeError(`${label} must be a positive JavaScript-safe integer.`);
  }

  // Valid: give back the number and its clean text form, locked against changes.
  return Object.freeze({ numeric, path: String(numeric) });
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
export const normalizeModifyPositionRequest = (
  value: ModifyPositionRequest,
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
      normalized[key] = null;
      continue;
    }
    // Anything else must be a normal number (not NaN, not Infinity) of 0 or
    // more. Text such as "1.08", undefined and negative numbers are refused.
    if (
      typeof candidate !== 'number' ||
      !Number.isFinite(candidate) ||
      candidate < 0
    ) {
      throw new TypeError(
        `Modify Position ${key} must be null or a finite non-negative number.`,
      );
    }
    // A valid number (0 is kept as 0, it means "remove"). Copy it.
    normalized[key] = candidate;
  }
  // Neither field was present: there is nothing to change. Refuse.
  if (touched === 0) {
    throw new TypeError('Modify Position requires at least one changed SL/TP field.');
  }

  // Build the wire object explicitly so extra identity/concurrency fields can
  // never leak from an untyped caller.
  // (Simple words: because we copied only the two allowed fields, extra
  // fields such as a login or a symbol can never be sent by accident.)
  // `Object.freeze` locks the result so nobody can change it later.
  return Object.freeze(normalized);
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
const parseEcho = (
  record: Record<string, unknown>,
  currentKey: 'sl' | 'tp',
  canonicalKey: 'price_sl' | 'price_tp',
  submitted: number | null,
): number | null => {
  // Is each of the two names present in the answer?
  const currentPresent = hasOwn(record, currentKey);
  const canonicalPresent = hasOwn(record, canonicalKey);
  // Neither name is there: the server did not confirm the value we sent.
  if (!currentPresent && !canonicalPresent) {
    throw new AmbiguousModifyPositionOutcomeError(
      `Modify Position acknowledgement is missing ${currentKey}/${canonicalKey}.`,
      200,
    );
  }

  // The echoed values under both names (undefined when a name is missing).
  const current = record[currentKey];
  const canonical = record[canonicalKey];
  // ----- Case A: we asked to REMOVE the value (we sent 0 or null) -----
  if (submitted === 0 || submitted === null) {
    // Every name that is present must hold exactly null.
    if (
      (currentPresent && current !== null) ||
      (canonicalPresent && canonical !== null)
    ) {
      throw new AmbiguousModifyPositionOutcomeError(
        `Modify Position clear acknowledgement has an impossible ${currentKey}/${canonicalKey} echo.`,
        200,
      );
    }
    // Confirmed: the value is removed.
    return null;
  }

  // ----- Case B: we asked to SET a value -----
  // Refuse the answer when any of these is true:
  //  - the short name is present but is not a normal number equal to what we sent;
  //  - the standard name is present but is not a normal number equal to what we sent;
  //  - both names are present but hold different values.
  if (
    (currentPresent && (
      typeof current !== 'number' ||
      !Number.isFinite(current) ||
      current !== submitted
    )) ||
    (canonicalPresent && (
      typeof canonical !== 'number' ||
      !Number.isFinite(canonical) ||
      canonical !== submitted
    )) ||
    (currentPresent && canonicalPresent && current !== canonical)
  ) {
    throw new AmbiguousModifyPositionOutcomeError(
      `Modify Position acknowledgement does not exactly echo ${currentKey}/${canonicalKey}.`,
      200,
    );
  }

  // Confirmed: the server repeated exactly the value we sent.
  return submitted;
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
export const parseModifyPositionAck = (
  value: unknown,
  expected: Readonly<{
    ticket: string | number;
    symbol: string;
    request: ModifyPositionRequest;
  }>,
): ModifyPositionAckWire => {
  // Check 1: the answer must be a plain object (not empty, not a list).
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position returned a non-object acknowledgement.',
      200,
    );
  }

  // From here on, treat the answer as an object with text keys.
  const record = value as Record<string, unknown>;
  // The four fields that every valid answer must have.
  const requiredKeys = [
    'ticket',
    'symbol',
    'status',
    'time',
  ] as const;
  // Check 2: all four must be the answer's OWN fields.
  // (`.some(...)` is true when at least one of them is missing.)
  if (requiredKeys.some((key) => !hasOwn(record, key))) {
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement is missing required fields.',
      200,
    );
  }

  // Clean versions of what we sent (these also re-check our own input).
  const expectedTicket = normalizePositiveSafeIntegerPathSegment(expected.ticket, 'Position ticket');
  const request = normalizeModifyPositionRequest(expected.request);
  // Check 3: the ticket must be a whole number above 0 that fits exactly in
  // JavaScript, and it must be the SAME ticket that we sent.
  if (
    typeof record.ticket !== 'number' ||
    !Number.isSafeInteger(record.ticket) ||
    record.ticket <= 0 ||
    record.ticket !== expectedTicket.numeric
  ) {
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement ticket does not match the submitted ticket.',
      200,
    );
  }

  // Check 4: the symbol must be the same as the trade's symbol.
  // Both sides are brought to the standard form first, so "EUR/USD" and
  // "eurusd" both count as "EURUSD". A symbol that is not text becomes "".
  const expectedSymbol = normalizeSymbol(expected.symbol);
  const actualSymbol = typeof record.symbol === 'string'
    ? normalizeSymbol(record.symbol)
    : '';
  // Refuse when either symbol is empty, or when they are different.
  if (!expectedSymbol || !actualSymbol || actualSymbol !== expectedSymbol) {
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement symbol does not match the selected position.',
      200,
    );
  }
  // Check 5: the status must be exactly the word "modified".
  if (record.status !== 'modified') {
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement status is not modified.',
      200,
    );
  }
  // Check 6: the time must be a whole number above 0, in SECONDS (not
  // milliseconds), and not later than the year 9999.
  if (
    typeof record.time !== 'number' ||
    !Number.isSafeInteger(record.time) ||
    record.time <= 0 ||
    record.time > MAX_SUPPORTED_UNIX_SECONDS
  ) {
    throw new AmbiguousModifyPositionOutcomeError(
      'Modify Position acknowledgement time is not a valid Unix-seconds value.',
      200,
    );
  }

  // v3 (contract 6.2) echoes ONLY the fields that were sent. A field that was
  // not sent is never required (and never read); a sent field must match.
  //
  // Check 7: for each SL/TP field that WE SENT, the echo must match
  // (see parseEcho above). A field we did not send stays `undefined` here.
  // (`request.price_sl ?? null` turns a missing value into null.)
  const sl = hasOwn(request as unknown as Record<string, unknown>, 'price_sl')
    ? parseEcho(record, 'sl', 'price_sl', request.price_sl ?? null)
    : undefined;
  const tp = hasOwn(request as unknown as Record<string, unknown>, 'price_tp')
    ? parseEcho(record, 'tp', 'price_tp', request.price_tp ?? null)
    : undefined;
  // All checks passed. Build a clean answer and lock it against changes.
  return Object.freeze({
    ticket: record.ticket, // The confirmed ticket.
    symbol: record.symbol as string, // The symbol exactly as the server wrote it.
    status: 'modified', // Always "modified" here.
    time: record.time, // When the change happened (seconds).
    // Add the SL under both names, but only when we sent an SL.
    ...(sl !== undefined ? { sl, price_sl: sl } : {}),
    // Add the TP under both names, but only when we sent a TP.
    ...(tp !== undefined ? { tp, price_tp: tp } : {}),
    // Pass the change counter along as text, when the server sent one.
    ...(record.state_version !== undefined && record.state_version !== null
      ? { state_version: String(record.state_version) }
      : {}),
  });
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
export const parseModifyPositionError = (
  value: unknown,
): ModifyPositionErrorWire | null => {
  // Not a plain object -> it is not an error answer we understand.
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  // Treat it as an object with text keys.
  const record = value as Record<string, unknown>;
  // `error` and `message` must both be texts that are not empty
  // (a text with only spaces also counts as empty).
  if (
    typeof record.error !== 'string' ||
    !record.error.trim() ||
    typeof record.message !== 'string' ||
    !record.message.trim()
  ) {
    return null;
  }
  // Copy every field, then replace `error` and `message` with trimmed versions.
  return Object.freeze({
    ...record,
    error: record.error.trim() as ModifyPositionErrorWire['error'],
    message: record.message.trim(),
  });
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
export const normalizeReconciledProtectionValue = (value: unknown): number => {
  // No value -> no SL/TP, which the app writes as 0.
  if (value === null || value === undefined) {
    return 0;
  }
  // A normal number that is 0 or more -> use it as it is.
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  // Anything else is broken data: we cannot tell what the real value is.
  throw new AmbiguousModifyPositionOutcomeError(
    'Modify Position reconciliation returned a malformed SL/TP value.',
  );
};

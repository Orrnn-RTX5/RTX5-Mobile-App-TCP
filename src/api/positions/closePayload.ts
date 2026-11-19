/**
 * ============================================================================
 * FILE: closePayload.ts
 * ============================================================================
 *
 * Wire bodies for POST /positions/{ticket}/close (backend contract v3, 6.2).
 *
 * WHAT THIS FILE DOES (in simple words)
 * -------------------------------------
 * When the user closes a trade, the app must send a request to the server.
 * This file PREPARES that request: the address, the method and the exact data
 * ("body") that will be sent.
 *
 * It does NOT send anything by itself:
 *   - sending is done in index.ts,
 *   - reading the server's answer is done in closeSubmission.ts.
 *
 * ("Wire body" = the exact data that travels over the network.)
 *
 * THE TWO KINDS OF CLOSE
 * ----------------------
 * - Full close (close the whole trade):
 *       {"client_order_id":"cls-<ticket>-<random>"}
 *   (the old "mode" field is ignored by the server and is not sent any more)
 *
 * - Partial close (close only a part, for example 0.01 lot):
 *       {"client_order_id":"...","volume":0.01}
 *   `volume` MUST be a JSON number; the text "0.01" returns error 400.
 *
 * WHAT IS client_order_id?
 * ------------------------
 * A unique id that the app creates for every close action. It protects the
 * user from closing twice by mistake. If the very same request reaches the
 * server two times, the server sees the same id and acts only once. The
 * technical word for this protection is "idempotency".
 *
 * `client_order_id` is the only idempotency the gateway honours. One id is
 * generated per user close action and reused only for exact resends of the
 * same body (the brokerApi replay after a 401 refresh).
 *
 * The id is created in ../tradeIdempotency.ts and looks like
 *   cls-<last 8 digits of the ticket>-<24 random characters 0-9 a-f>
 *
 * HOW THE PIECES FIT TOGETHER
 * ---------------------------
 *   Step 1  buildFullClosePositionRequestPayload()        -> body of a full close
 *      or   buildPartialClosePositionRequestPayload(size) -> body of a partial close
 *   Step 2  buildClosePositionRequestDescriptor(ticket, body)
 *             -> the complete "descriptor": ticket, address, method, unique id
 *                and the final JSON text that is sent.
 *
 * This file imports nothing from React Native, so its functions can be tested
 * in plain Node.js, without a phone.
 *
 * NOTE FOR FUTURE EDITS
 * ---------------------
 * src/api/positions/closePositionContract.test.ts reads the TEXT of this file
 * and fails when certain old field names of the close request appear anywhere
 * in it, even inside a comment.
 */

// Creates the unique id for one close action (see "WHAT IS client_order_id?").
import { createClosePositionClientOrderId } from '../tradeIdempotency';

// ---------------------------------------------------------------------------
// TYPES - the shapes of the data used in this file
// ---------------------------------------------------------------------------

/** The size to close may be given as a number (0.01) or as text ("0.01"). */
// Caller input type for partial-close volume before it is converted into a strict JSON number.
export type ClosePositionVolume = number | string;

/**
 * Body of a FULL close: an object that is always empty, `{}`.
 * `Record<string, never>` means "no fields are allowed".
 * `Readonly` means "this object cannot be changed after it is made".
 */
// Type representing an empty freeze-locked object `{}` for a full position close.
export type FullClosePositionBody = Readonly<Record<string, never>>;

/** Body of a PARTIAL close: only the size to close, always as a number. */
// Type representing `{ volume: number }` for a partial position close.
export type PartialClosePositionBody = Readonly<{ volume: number }>;

/**
 * A close request that is "prepared", but does not know its ticket and its
 * unique id yet. Those two are added in `buildClosePositionRequestDescriptor`.
 */
// Intermediate payload produced by Step 1 (`buildFull...` or `buildPartial...`).
export type PreparedClosePositionRequest = Readonly<{
  // The data for the server (`{}` for full close, `{ volume }` for partial close).
  body: FullClosePositionBody | PartialClosePositionBody;

  // Extra info for the in-app Journal (present on partial close only).
  journalPayload?: Readonly<{ volume: number }>;

// End of `PreparedClosePositionRequest`.
}>;

/**
 * The complete description of one close request: everything that is needed
 * to send it. ("Descriptor" = an object that describes something.)
 */
// Final transport-ready request object produced by Step 2 (`buildClosePositionRequestDescriptor`).
export type ClosePositionRequestDescriptor = Readonly<{
  // Broker ticket of the trade, kept as text so 64-bit integers never lose precision.
  ticket: string;

  // Address path on the server, for example "/positions/2002/close".
  endpoint: string;

  // HTTP method. A close is always sent as POST.
  method: 'POST';

  // The unique id of this close action (`client_order_id`).
  clientOrderId: string;

  // The final JSON text that is sent to the server.
  body: string;

  // Extra info for the Journal (present on partial close only).
  journalPayload?: Readonly<{ volume: number }>;

// End of `ClosePositionRequestDescriptor`.
}>;

// ---------------------------------------------------------------------------
// CONSTANTS - fixed values used below
// ---------------------------------------------------------------------------

// One shared empty body for every full close. `Object.freeze` locks the
// object, so no code can add a field to it by accident.
const FULL_CLOSE_BODY: FullClosePositionBody = Object.freeze({});

// A pattern that describes a plain positive decimal number written as text.
// Accepted: "1", "1.", "1.5" and ".5".
// Not accepted: a minus sign, letters, spaces, or short forms like "1e3".
const DECIMAL_VOLUME_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

// ---------------------------------------------------------------------------
// STEP 0 - check the ticket
// ---------------------------------------------------------------------------

/**
 * Position mutations must use the broker ticket, never a generated UI row id.
 * Numeric strings are preserved so 64-bit ticket values are not rounded by JS.
 *
 * Simple words: checks that the ticket is a real, positive broker ticket and
 * returns it as TEXT. ("Mutation" = an action that changes something on the
 * server, such as closing a trade.)
 *
 * Why text? JavaScript numbers stop being exact above 9,007,199,254,740,991.
 * Some tickets are bigger than that. Keeping the ticket as text keeps every
 * digit correct.
 *
 * Throws a TypeError (stops with an error) when the ticket is not valid.
 */
// Validates `ticket` as a positive integer and returns its exact decimal string representation.
export const normalizeClosePositionTicket = (ticket: string | number): string => {
  // ----- The ticket was given as a NUMBER -----
  if (typeof ticket === 'number') {
    // It must be a whole number that JavaScript can hold exactly (a "safe
    // integer"), and it must be greater than 0.
    if (!Number.isSafeInteger(ticket) || ticket <= 0) {
      // Reject zero, negative, fractional, NaN, or unsafe number tickets.
      throw new TypeError('Position close requires a positive broker ticket.');

    // End of numeric validity check.
    }

    // Valid -> return it as text.
    return String(ticket);

  // End of number branch.
  }

  // ----- The ticket was given as TEXT -----
  // Remove spaces at the start and at the end.
  const normalized = ticket.trim();

  // Test 1: the text has digits only (so "abc", "1.5", "-1" and "" fail).
  // Test 2: at least one digit is not zero (so "0" and "000" fail).
  if (!/^\d+$/.test(normalized) || !/[1-9]/.test(normalized)) {
    // Reject non-numeric or all-zero ticket strings.
    throw new TypeError('Position close requires a positive broker ticket.');

  // End of string validity check.
  }

  // Valid -> return the text as it is, so no digit is lost (even for 64-bit tickets).
  return normalized;

// End of `normalizeClosePositionTicket`.
};

// ---------------------------------------------------------------------------
// STEP 1 - prepare the body (full close or partial close)
// ---------------------------------------------------------------------------

/**
 * Builds the full-close body. The descriptor adds `client_order_id`.
 *
 * Simple words: a full close needs no extra data, so the body is the shared
 * empty object. The unique id is added later, in
 * `buildClosePositionRequestDescriptor`.
 */
// Returns the prepared request object for closing an entire position.
export const buildFullClosePositionRequestPayload = (): PreparedClosePositionRequest => ({
  // Always use the same locked, empty object `{}`.
  body: FULL_CLOSE_BODY,

// End of `buildFullClosePositionRequestPayload`.
});

/**
 * Builds the strict partial-close alternative. Decimal-string input is
 * accepted from callers but always serialized as a JSON number.
 *
 * Simple words: prepares the body for closing only a PART of a trade.
 * The size may come in as a number (0.01) or as text ("0.01"), but it is
 * always sent to the server as a number.
 *
 * Throws a TypeError when the size is not a positive number. It never
 * switches to a full close by itself, because closing more than the user
 * asked for would be a serious mistake.
 */
// Validates `volume` and returns the prepared request object for closing part of a position.
export const buildPartialClosePositionRequestPayload = (
  // Requested lot size to close (either a number or a decimal string).
  volume: ClosePositionVolume,

// Returns the frozen partial-close body and matching journal payload.
): PreparedClosePositionRequest => {
  // When the size is text, remove the spaces around it. A number stays as it is.
  const normalizedVolume = typeof volume === 'string' ? volume.trim() : volume;

  // Refuse the value when:
  if (
    // 1) It is text, but does not look like a plain positive decimal number; or
    (typeof normalizedVolume === 'string' && !DECIMAL_VOLUME_PATTERN.test(normalizedVolume)) ||
    // 2) It is neither text nor a number (for example null or an object).
    (typeof normalizedVolume !== 'string' && typeof normalizedVolume !== 'number')
  ) {
    // Throw a TypeError instead of ever falling back to a full close.
    throw new TypeError('Partial close volume must be a positive number or decimal string.');

  // End of format/type check.
  }

  // Turn the value into a real number (the text "0.0100" becomes 0.01).
  const parsedVolume = Number(normalizedVolume);

  // It must be a normal number (not NaN, not Infinity) and greater than 0.
  if (!Number.isFinite(parsedVolume) || parsedVolume <= 0) {
    // Reject 0, negative numbers, NaN, and Infinity.
    throw new TypeError('Partial close volume must be a positive number or decimal string.');

  // End of numeric range check.
  }

  // Strip binary float noise (0.1 + 0.2) without changing a real lot value.
  // Simple words: a computer sometimes stores 0.3 as 0.30000000000000004.
  // Rounding to 8 decimal places removes that tiny error and leaves a real
  // lot size exactly as it was.
  const numericVolume = Number(parsedVolume.toFixed(8));

  // Return the prepared request. Both objects are locked with Object.freeze.
  return {
    // Goes into the JSON body sent to the server.
    body: Object.freeze({ volume: numericVolume }),

    // Goes into the in-app Journal row for this partial close.
    journalPayload: Object.freeze({ volume: numericVolume }),

  // End of returned object.
  };

// End of `buildPartialClosePositionRequestPayload`.
};

// ---------------------------------------------------------------------------
// STEP 2 - put everything together into one descriptor
// ---------------------------------------------------------------------------

/**
 * Produces the complete RN-free request contract consumed by positionsApi.
 *
 * Simple words: joins the ticket, the address, the unique id and the body
 * into ONE object (the "descriptor") that index.ts can send.
 * ("RN-free" = it uses nothing from React Native.)
 *
 *   ticketId      : the broker ticket of the trade to close.
 *   request       : the prepared body (from Step 1, full or partial close).
 *   clientOrderId : optional ready-made unique id. Normally it is left out and
 *                   a new id is created here. Tests pass in a fixed id.
 */
// Combines the validated ticket, idempotency key, and prepared body into a complete request descriptor.
export const buildClosePositionRequestDescriptor = (
  // Broker ticket of the position to close (number or numeric string).
  ticketId: string | number,

  // Prepared full-close or partial-close payload from Step 1.
  request: PreparedClosePositionRequest,

  // Optional pre-generated `client_order_id` (used by deterministic tests).
  clientOrderId?: string,

// Returns an immutable `ClosePositionRequestDescriptor`.
): ClosePositionRequestDescriptor => {
  // Check the ticket and get it as text (this throws when it is not valid).
  const ticket = normalizeClosePositionTicket(ticketId);

  // Use the id that was passed in. When none was passed, create a new one.
  // (`a ?? b` means: use `a`, but when `a` is null or undefined use `b`.)
  const resolvedClientOrderId = clientOrderId ?? createClosePositionClientOrderId(ticket);

  // Build the descriptor and lock it, so it cannot be changed afterwards.
  return Object.freeze({
    // The checked ticket, as text.
    ticket,

    // Address path of the close request.
    endpoint: `/positions/${ticket}/close`,

    // HTTP method is always POST for closing a position.
    method: 'POST',

    // The unique id of this close action.
    clientOrderId: resolvedClientOrderId,

    // The final JSON text. The id is written first. `...request.body` then
    // adds the fields of the prepared body: nothing for a full close, and
    // `volume` for a partial close.
    body: JSON.stringify({ client_order_id: resolvedClientOrderId, ...request.body }),

    // Add `journalPayload` only when the request has one (a partial close).
    // For a full close an empty object is spread here, which adds nothing.
    ...(request.journalPayload ? { journalPayload: request.journalPayload } : {}),

  // End of frozen descriptor object.
  });

// End of `buildClosePositionRequestDescriptor`.
};

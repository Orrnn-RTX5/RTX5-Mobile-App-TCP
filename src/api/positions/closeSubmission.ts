/**
 * ============================================================================
 * FILE: closeSubmission.ts
 * ============================================================================
 *
 * Outcome handling for POST /positions/{ticket}/close (contract v3, 6.2).
 *
 * WHAT THIS FILE DOES (in simple words)
 * -------------------------------------
 * After the app asks the server to close a trade, the server can answer in
 * several different ways. This file reads the answer and decides:
 *   - "The trade is closed"     -> give back a success result.
 *   - "The close was refused"   -> throw an error (stop with an error).
 *   - "We do not know yet"      -> check again, then decide.
 *
 * THE DECISION TABLE (server answer -> what the app does)
 * -------------------------------------------------------
 * - 200: `{status:"closed"|"partial_closed", order_ticket:"1003",
 *   deal_ticket:"5005", state_version:"4", ...}`; the tickets are STRINGS.
 *     Simple words: the trade is closed. Tidy up the answer and return it.
 *
 * - 202 `order_accepted`: poll /order-commands like a market order; if not
 *   final after 30 s, reconcile through GET /positions/{login}.
 *     Simple words: the server took the request but has not finished it yet.
 *     The app asks "is it done?" again and again (this is called "polling")
 *     for up to 30 seconds. If there is still no final answer, the app loads
 *     the list of open trades (this is called "reconciling"). When the trade
 *     is no longer in that list, it was closed. Otherwise the user is told
 *     "Confirmation Pending".
 *
 * - 409 POSITION_ALREADY_CLOSED: the close is done; callers refresh.
 *     Simple words: the trade was already closed before. That is what the
 *     user wanted, so it counts as success.
 *
 * - 503 ENGINE_CLOSE_UNAVAILABLE: surfaced once, never retried here.
 *     Simple words: the server cannot close trades right now. The error is
 *     shown one time and this file does not try again by itself.
 *
 * - Any other "success" status (2xx): the result is unknown, so the user is
 *   told "Confirmation Pending".
 * - Any other status: a normal trading error with the server's message.
 *
 * WHY THE HELPERS ARE PASSED IN FROM OUTSIDE
 * ------------------------------------------
 * Dependencies are injected so the whole decision table is unit-testable
 * without a live broker session.
 *
 * Simple words: three actions need a real server - sending the request,
 * polling the command, and reading the open trades. They are NOT written in
 * this file. The caller hands them in as the `deps` argument:
 *   - the real app hands in the real functions (see index.ts);
 *   - a test hands in small fake functions.
 * So every row of the table above can be tested without any server.
 */

// Tools for building and reading trading errors.
import {
  // Makes an error object from an HTTP status and the server's body.
  createTradingApiError,

  // Reads the error code text, for example "POSITION_ALREADY_CLOSED".
  getTradingErrorCode,

  // The type of such an error object.
  type TradingApiError,

// Import from ../tradingErrors.
} from '../tradingErrors';

// Tools for the "202 accepted, the result comes later" flow.
import {
  // Makes the error for "the server refused the command".
  createOrderCommandRejectedError,

  // Makes the "Confirmation Pending" error.
  createOrderConfirmationPendingError,

  // Answers: "is this the 202 order_accepted answer?"
  isOrderAcceptedResponse,

  // Result of polling: filled, rejected or pending.
  type PollOrderCommandOutcome,

// Import from ../orders/orderCommands.
} from '../orders/orderCommands';

// The prepared close request (see closePayload.ts).
import type { ClosePositionRequestDescriptor } from './closePayload';

// The shape of the success result (see types.ts).
import type { ClosePositionResponse } from './types';

// ---------------------------------------------------------------------------
// TYPES
// ---------------------------------------------------------------------------

/**
 * A simplified server answer: only the three things this file needs.
 * ("Transport" = the layer that carries the request to the server.)
 */
// Transport-level response returned by `deps.send`.
export type CloseTransportResponse = Readonly<{
  // HTTP status code, for example 200, 202, 409 or 503.
  status: number;

  // The answer data, already read from JSON. Its shape is not trusted yet.
  body: unknown;

  // The "retry-after" header: how long the server asks us to wait after a 429.
  retryAfter?: string | null;

// End of `CloseTransportResponse`.
}>;

/**
 * The three outside actions this file needs (its "dependencies").
 * The caller passes them in - see the file header for the reason.
 */
// Injected side-effect callbacks used by `executeClosePositionRequest`.
export type OpenPositionReconciliationSnapshot = Readonly<{
  ticket: string;
  volume: number;
  stateVersion?: number;
}>;

export type ClosePositionExecutionDeps = Readonly<{
  // Sends the close request and gives back the server's answer.
  send: (descriptor: ClosePositionRequestDescriptor) => Promise<CloseTransportResponse>;

  /**
   * Optional sleep used between `503 NO_FRESH_QUOTE` retries. Tests inject an
   * instant recorder; production defaults to a real timer.
   */
  sleep?: (ms: number) => Promise<void>;

  // Keeps asking the server for the final result of one command (found by its id).
  pollCommand: (clientOrderId: string) => Promise<PollOrderCommandOutcome>;

  /**
   * Authoritative open-positions read used when a 202 never becomes final.
   *
   * Simple words: loads the tickets of all trades that are open right now.
   * "Authoritative" means: the server's list is the truth that we trust.
   */
  // Fetches the list of currently open position ticket strings from the server.
  readOpenTickets: () => Promise<readonly string[]>;

  /**
   * Optional richer open-positions snapshot read so partial-close 202 timeouts
   * can confirm when the position's remaining volume dropped (or version bumped)
   * without the ticket disappearing completely.
   */
  readOpenPositions?: () => Promise<readonly OpenPositionReconciliationSnapshot[]>;

  /** Pre-submit open volume and state_version captured before sending a partial close. */
  baselinePosition?: Readonly<{ volume?: number; stateVersion?: number }>;

// End of `ClosePositionExecutionDeps`.
}>;

// ---------------------------------------------------------------------------
// SMALL PRIVATE HELPERS (used only inside this file)
// ---------------------------------------------------------------------------

/**
 * Gives back `value` as a plain object when it is one, otherwise `null`.
 * (null, lists, texts and numbers all give `null`.)
 */
// Narrowing helper that returns `value` as a key-value record or `null`.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  // "condition ? A : B" means: when the condition is true use A, otherwise B.
  value && typeof value === 'object' && !Array.isArray(value)

    // `value` is a non-null, non-array object -> cast to `Record<string, unknown>`.
    ? (value as Record<string, unknown>)

    // Otherwise return `null`.
    : null;

/**
 * Turns a ticket value into TEXT, or gives `undefined` when it is not a ticket.
 *
 *   the number 1003    -> "1003"
 *   the text "1003"    -> "1003"
 *   the text " 1003 "  -> "1003"
 *   the numbers 0, -5 and 1.5, the text "abc", null  -> undefined
 */
// Converts a positive integer or digit string into a trimmed ticket string (or `undefined`).
const toTicketString = (value: unknown): string | undefined => {
  // A whole number that JavaScript holds exactly and that is above 0 -> text.
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);

  // A text made of digits only (spaces around it are ignored) -> the trimmed text.
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim();

  // Anything else is not a ticket.
  return undefined;

// End of `toTicketString`.
};

// ---------------------------------------------------------------------------
// TIDY UP A SUCCESS ANSWER
// ---------------------------------------------------------------------------

/**
 * Accepts the contract 200 body (string order/deal tickets, string
 * state_version) and legacy numeric variants without throwing.
 *
 * Simple words: takes whatever the server sent after a successful close and
 * gives it back in ONE tidy, predictable shape:
 *   - order_ticket / deal_ticket are text (when they are valid tickets);
 *   - state_version is text;
 *   - ticket is always filled in;
 *   - status is always filled in ("closed" or "partial_closed").
 * It never throws, even when the server sent something strange.
 *
 *   value          : the raw answer body from the server.
 *   fallbackTicket : the ticket we asked to close. It is used when the server
 *                    did not send a ticket back.
 */
// Normalizes a raw 200 or filled close payload into a consistent `ClosePositionResponse`.
export const normalizeClosePositionResponse = (
  // Raw response payload from the server or order-command poll.
  value: unknown,

  // Ticket string from the close request descriptor, used if `value.ticket` is missing.
  fallbackTicket: string,

// Returns the normalized `ClosePositionResponse`.
): ClosePositionResponse => {
  // Use the answer when it is an object; otherwise start from an empty object.
  const record = asRecord(value) ?? {};

  // Make a copy, so the original answer object is never changed.
  const normalized: Record<string, unknown> = { ...record };

  // Read `order_ticket` as text (`undefined` when missing or not valid).
  const orderTicket = toTicketString(record.order_ticket);

  // Read `deal_ticket` as text (`undefined` when missing or not valid).
  const dealTicket = toTicketString(record.deal_ticket);

  // Store the text form of `order_ticket` when a valid ticket was found.
  if (orderTicket !== undefined) normalized.order_ticket = orderTicket;

  // Store the text form of `deal_ticket` when a valid ticket was found.
  if (dealTicket !== undefined) normalized.deal_ticket = dealTicket;

  // The change counter: when the server sent one, store it as text.
  if (record.state_version !== undefined && record.state_version !== null) {
    // Convert `state_version` to a string.
    normalized.state_version = String(record.state_version);

  // End of `state_version` normalization.
  }

  // The server sent no ticket -> use the ticket we asked to close.
  if (normalized.ticket === undefined || normalized.ticket === null) {
    // Try converting `fallbackTicket` into a JavaScript number.
    const numeric = Number(fallbackTicket);

    // Store it as a number when it fits safely; a very large 64-bit ticket stays text.
    normalized.ticket = Number.isSafeInteger(numeric) ? numeric : fallbackTicket;

  // End of `ticket` fallback.
  }

  // The server sent no usable status text -> work it out here:
  // "partial_closed" when the answer says `partial` is true, else "closed".
  if (typeof normalized.status !== 'string' || !normalized.status.trim()) {
    // Derive `'partial_closed'` or `'closed'` from `record.partial`.
    normalized.status = record.partial === true ? 'partial_closed' : 'closed';

  // End of `status` fallback.
  }

  // Tell TypeScript that the tidy object now has the ClosePositionResponse shape.
  return normalized as ClosePositionResponse;

// End of `normalizeClosePositionResponse`.
};

/**
 * Builds a small success result for the case "the trade is already closed".
 * The server gave no deal details in this case, so the result holds only the
 * few things the app knows by itself.
 */
// Synthesizes a completed `ClosePositionResponse` when the server reports `POSITION_ALREADY_CLOSED`.
const alreadyClosedResponse = (descriptor: ClosePositionRequestDescriptor): ClosePositionResponse => {
  // The ticket is text inside the descriptor; try to get it as a number.
  const numeric = Number(descriptor.ticket);

  // Return the minimal synthetic close response.
  return {
    // A number when it fits safely in JS, else left `undefined`.
    ticket: Number.isSafeInteger(numeric) ? numeric : undefined,

    // The trade is closed.
    status: 'closed',

    // The unique id of our close action.
    client_order_id: descriptor.clientOrderId,

    // Marks: "it was closed already, before this request".
    already_closed: true,

  // End of synthetic response object.
  };

// End of `alreadyClosedResponse`.
};

/**
 * Answers: "Did the server say that this trade is ALREADY closed?"
 * True only when the status is 409 AND the error code in the body is
 * POSITION_ALREADY_CLOSED. (409 means "conflict": the request does not fit
 * the current state on the server.)
 */
// Returns `true` when the response is HTTP 409 with error code `POSITION_ALREADY_CLOSED`.
const isPositionAlreadyClosed = (status: number, body: unknown): boolean =>
  // Check both HTTP status 409 and extracted trading error code `'POSITION_ALREADY_CLOSED'`.
  status === 409 && getTradingErrorCode({ status, data: body }) === 'POSITION_ALREADY_CLOSED';

/**
 * Bounded retry budget for transient `503 NO_FRESH_QUOTE` close failures:
 * wait 600 ms, resend once; wait 1200 ms, resend once more (3 sends total).
 * Every retry reuses the EXACT same descriptor, hence the exact same
 * `client_order_id` idempotency key, so the gateway can never double-close.
 */
export const CLOSE_NO_FRESH_QUOTE_RETRY_DELAYS_MS: readonly number[] = [600, 1200];

// Default real-timer sleep between NO_FRESH_QUOTE retries.
const defaultCloseRetrySleep = (ms: number): Promise<void> =>
  new Promise((resolve) => { setTimeout(resolve, ms); });

// True only for the transient "no fresh broker quote yet" close failure.
const isNoFreshQuote503 = (response: CloseTransportResponse): boolean =>
  response.status === 503
  && getTradingErrorCode({ status: response.status, data: response.body }) === 'NO_FRESH_QUOTE';

// ---------------------------------------------------------------------------
// MAIN FUNCTION
// ---------------------------------------------------------------------------

/**
 * Sends one close request and works out its final result.
 * This is the decision table from the top of the file, written as code.
 *
 *   descriptor : the prepared request (made in closePayload.ts).
 *   deps       : the three outside actions (send, pollCommand, readOpenTickets).
 *
 * Gives back the success result, or throws an error when the close failed or
 * could not be confirmed.
 */
// Executes the close request and resolves/rejects according to the contract v3 6.2 decision table.
export const executeClosePositionRequest = async (
  // Complete close request descriptor (ticket, endpoint, method, clientOrderId, body).
  descriptor: ClosePositionRequestDescriptor,

  // Injected transport, polling, and open-positions reconciliation callbacks.
  deps: ClosePositionExecutionDeps,

// Resolves to a normalized `ClosePositionResponse` or throws a trading/order error.
): Promise<ClosePositionResponse> => {
  // Send the request and wait for the server's first answer. A transient
  // `503 NO_FRESH_QUOTE` is retried with bounded backoff (600 ms, then
  // 1200 ms) reusing the exact same descriptor/client_order_id, so a retry
  // can never double-close; every other failure follows the table below.
  const sleep = deps.sleep ?? defaultCloseRetrySleep;
  let response = await deps.send(descriptor);
  for (
    let retryIndex = 0;
    retryIndex < CLOSE_NO_FRESH_QUOTE_RETRY_DELAYS_MS.length && isNoFreshQuote503(response);
    retryIndex += 1
  ) {
    await sleep(CLOSE_NO_FRESH_QUOTE_RETRY_DELAYS_MS[retryIndex] as number);
    response = await deps.send(descriptor);
  }

  // ----- CASE 1: status 200 = the trade was closed right away -----
  if (response.status === 200) {
    // Tidy up the answer and return it. Finished.
    return normalizeClosePositionResponse(response.body, descriptor.ticket);

  // End of Case 1.
  }

  // ----- CASE 2: "accepted" = the final result comes later -----
  // True when the status is a success code (200 to 299) AND the answer is the
  // "order accepted" one (status 202, or a body that says "accepted").
  if (
    // HTTP status is at least 200 ...
    response.status >= 200 &&
    // ... and below 300 (a 2xx status) ...
    response.status < 300 &&
    // ... and matches the `order_accepted` envelope.
    isOrderAcceptedResponse(response.status, response.body)
  ) {
    // Ask the server again and again for the final result of this command.
    // This can take up to about 30 seconds.
    const outcome = await deps.pollCommand(descriptor.clientOrderId);

    // "filled" = the close was carried out. Tidy up the result and return it.
    if (outcome.kind === 'filled') {
      // Normalize the filled command payload and return it.
      return normalizeClosePositionResponse(outcome.data, descriptor.ticket);

    // End of `filled` branch.
    }

    // "rejected" = the server refused the close.
    if (outcome.kind === 'rejected') {
      // Refused only because the trade is already closed -> that is a success.
      if (outcome.code === 'POSITION_ALREADY_CLOSED') return alreadyClosedResponse(descriptor);

      // Refused for any other reason -> stop with an error for the user.
      throw createOrderCommandRejectedError(outcome);

    // End of `rejected` branch.
    }

    // Not final after 30 s: reconcile against the authoritative open list.
    // For partial closes, the ticket remains open with a smaller volume and bumped
    // state_version; check both disappearance and reduced volume when available.
    if (deps.readOpenPositions) {
      let openPositions: readonly OpenPositionReconciliationSnapshot[] | null = null;
      try {
        openPositions = await deps.readOpenPositions();
      } catch {
        openPositions = null;
      }

      if (openPositions) {
        const currentPosition = openPositions.find((p) => p.ticket === descriptor.ticket);
        if (!currentPosition) {
          return {
            ...alreadyClosedResponse(descriptor),
            already_closed: false,
            confirmed_by: 'reconciliation',
          };
        }

        const isPartialClose =
          typeof descriptor.journalPayload?.volume === 'number' &&
          Number.isFinite(descriptor.journalPayload.volume) &&
          descriptor.journalPayload.volume > 0;
        if (isPartialClose) {
          const baselineVol = deps.baselinePosition?.volume;
          const baselineVer = deps.baselinePosition?.stateVersion;
          const volumeDecreased =
            typeof baselineVol === 'number' &&
            Number.isFinite(baselineVol) &&
            baselineVol > 0 &&
            Number.isFinite(currentPosition.volume) &&
            currentPosition.volume < baselineVol - 1e-6;
          const versionAdvanced =
            typeof baselineVer === 'number' &&
            Number.isFinite(baselineVer) &&
            typeof currentPosition.stateVersion === 'number' &&
            Number.isFinite(currentPosition.stateVersion) &&
            currentPosition.stateVersion > baselineVer;

          if (volumeDecreased || (versionAdvanced && baselineVol === undefined)) {
            return {
              ...alreadyClosedResponse(descriptor),
              status: 'partial_closed',
              already_closed: false,
              confirmed_by: 'reconciliation',
            };
          }
        }
      }
    } else {
      let openTickets: readonly string[] | null = null;

      // Try fetching the current list of open position tickets.
      try {
        // Read the authoritative open tickets from the server.
        openTickets = await deps.readOpenTickets();

      // If reading open positions fails for any reason ...
      } catch {
        // ... leave `openTickets` as `null` so we fall through to Confirmation Pending.
        openTickets = null;

      // End of reconciliation `try / catch`.
      }

      // The list was loaded AND our ticket is not in it -> the trade is closed.
      if (openTickets && !openTickets.includes(descriptor.ticket)) {
        // Return a synthetic closed response confirmed by open-positions reconciliation.
        return {
          // Start from the small synthetic success result ...
          ...alreadyClosedResponse(descriptor),

          // ... but mark `already_closed: false` because this request closed it ...
          already_closed: false,

          // ... and record that the open-trades list confirmed the close.
          confirmed_by: 'reconciliation',

        // End of reconciled response object.
        };

      // End of reconciliation-confirmed branch.
      }
    }

    // The trade is still open, or the list could not be loaded. We cannot say
    // "closed" and we cannot say "failed" -> the "Confirmation Pending" error.
    throw createOrderConfirmationPendingError(descriptor.clientOrderId);

  // End of Case 2.
  }

  // ----- CASE 3: 409 "position already closed" = success -----
  if (isPositionAlreadyClosed(response.status, response.body)) {
    // Return the synthetic `already_closed: true` success response.
    return alreadyClosedResponse(descriptor);

  // End of Case 3.
  }

  // ----- CASE 4: another success code that we do not understand -----
  if (response.status >= 200 && response.status < 300) {
    // Unknown 2xx: never a rejection, but not a confirmed close either.
    throw createOrderConfirmationPendingError(descriptor.clientOrderId);

  // End of Case 4.
  }

  // ----- CASE 5: everything else is a failure (400, 404, 429, 503 ...) -----
  // Extra headers that are attached to the error.
  const headers: Record<string, string> = {};

  // 429 means "too many requests". Keep the server's "retry-after" value, so
  // the app knows how long to wait before trying again.
  if (response.status === 429) headers['retry-after'] = response.retryAfter || '';

  // Build the error from the status, the server's body (an empty object when
  // there is no body) and the headers.
  const error: TradingApiError = createTradingApiError(
    // HTTP failure status code.
    response.status,

    // Parsed response body (or `{}` if null/undefined).
    response.body ?? {},

    // Optional response headers (such as `retry-after`).
    headers,

  // End of `createTradingApiError`.
  );

  // Stop here and hand the error to the caller.
  throw error;

// End of `executeClosePositionRequest`.
};

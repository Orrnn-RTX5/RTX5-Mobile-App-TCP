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
  createTradingApiError, // Makes an error object from an HTTP status and the server's body.
  getTradingErrorCode, // Reads the error code text, for example "POSITION_ALREADY_CLOSED".
  type TradingApiError, // The type of such an error object.
} from '../tradingErrors';
// Tools for the "202 accepted, the result comes later" flow.
import {
  createOrderCommandRejectedError, // Makes the error for "the server refused the command".
  createOrderConfirmationPendingError, // Makes the "Confirmation Pending" error.
  isOrderAcceptedResponse, // Answers: "is this the 202 order_accepted answer?"
  type PollOrderCommandOutcome, // Result of polling: filled, rejected or pending.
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
export type CloseTransportResponse = Readonly<{
  status: number; // HTTP status code, for example 200, 202, 409 or 503.
  body: unknown; // The answer data, already read from JSON. Its shape is not trusted yet.
  retryAfter?: string | null; // The "retry-after" header: how long the server asks us to wait.
}>;

/**
 * The three outside actions this file needs (its "dependencies").
 * The caller passes them in - see the file header for the reason.
 */
export type ClosePositionExecutionDeps = Readonly<{
  // Sends the close request and gives back the server's answer.
  send: (descriptor: ClosePositionRequestDescriptor) => Promise<CloseTransportResponse>;
  // Keeps asking the server for the final result of one command (found by its id).
  pollCommand: (clientOrderId: string) => Promise<PollOrderCommandOutcome>;
  /**
   * Authoritative open-positions read used when a 202 never becomes final.
   *
   * Simple words: loads the tickets of all trades that are open right now.
   * "Authoritative" means: the server's list is the truth that we trust.
   */
  readOpenTickets: () => Promise<readonly string[]>;
}>;

// ---------------------------------------------------------------------------
// SMALL PRIVATE HELPERS (used only inside this file)
// ---------------------------------------------------------------------------

/**
 * Gives back `value` as a plain object when it is one, otherwise `null`.
 * (null, lists, texts and numbers all give `null`.)
 */
const asRecord = (value: unknown): Record<string, unknown> | null =>
  // "condition ? A : B" means: when the condition is true use A, otherwise B.
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * Turns a ticket value into TEXT, or gives `undefined` when it is not a ticket.
 *
 *   the number 1003    -> "1003"
 *   the text "1003"    -> "1003"
 *   the text " 1003 "  -> "1003"
 *   the numbers 0, -5 and 1.5, the text "abc", null  -> undefined
 */
const toTicketString = (value: unknown): string | undefined => {
  // A whole number that JavaScript holds exactly and that is above 0 -> text.
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  // A text made of digits only (spaces around it are ignored) -> the trimmed text.
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim();
  // Anything else is not a ticket.
  return undefined;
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
export const normalizeClosePositionResponse = (
  value: unknown,
  fallbackTicket: string,
): ClosePositionResponse => {
  // Use the answer when it is an object; otherwise start from an empty object.
  const record = asRecord(value) ?? {};
  // Make a copy, so the original answer object is never changed.
  const normalized: Record<string, unknown> = { ...record };
  // Read the two ticket ids as text (undefined when missing or not valid).
  const orderTicket = toTicketString(record.order_ticket);
  const dealTicket = toTicketString(record.deal_ticket);
  // Store the text form, but only when a valid ticket was found. Otherwise
  // the copied original value stays as it is.
  if (orderTicket !== undefined) normalized.order_ticket = orderTicket;
  if (dealTicket !== undefined) normalized.deal_ticket = dealTicket;
  // The change counter: when the server sent one, store it as text.
  if (record.state_version !== undefined && record.state_version !== null) {
    normalized.state_version = String(record.state_version);
  }
  // The server sent no ticket -> use the ticket we asked to close.
  if (normalized.ticket === undefined || normalized.ticket === null) {
    const numeric = Number(fallbackTicket);
    // Store it as a number when it fits exactly; a very large ticket stays text.
    normalized.ticket = Number.isSafeInteger(numeric) ? numeric : fallbackTicket;
  }
  // The server sent no usable status text -> work it out here:
  // "partial_closed" when the answer says `partial` is true, else "closed".
  if (typeof normalized.status !== 'string' || !normalized.status.trim()) {
    normalized.status = record.partial === true ? 'partial_closed' : 'closed';
  }
  // Tell TypeScript that the tidy object now has the ClosePositionResponse shape.
  return normalized as ClosePositionResponse;
};

/**
 * Builds a small success result for the case "the trade is already closed".
 * The server gave no deal details in this case, so the result holds only the
 * few things the app knows by itself.
 */
const alreadyClosedResponse = (descriptor: ClosePositionRequestDescriptor): ClosePositionResponse => {
  // The ticket is text inside the descriptor; try to get it as a number.
  const numeric = Number(descriptor.ticket);
  return {
    ticket: Number.isSafeInteger(numeric) ? numeric : undefined, // A number when it fits exactly, else left out.
    status: 'closed', // The trade is closed.
    client_order_id: descriptor.clientOrderId, // The unique id of our close action.
    already_closed: true, // Marks: "it was closed already, before this request".
  };
};

/**
 * Answers: "Did the server say that this trade is ALREADY closed?"
 * True only when the status is 409 AND the error code in the body is
 * POSITION_ALREADY_CLOSED. (409 means "conflict": the request does not fit
 * the current state on the server.)
 */
const isPositionAlreadyClosed = (status: number, body: unknown): boolean =>
  status === 409 && getTradingErrorCode({ status, data: body }) === 'POSITION_ALREADY_CLOSED';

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
export const executeClosePositionRequest = async (
  descriptor: ClosePositionRequestDescriptor,
  deps: ClosePositionExecutionDeps,
): Promise<ClosePositionResponse> => {
  // Send the request and wait for the server's first answer.
  const response = await deps.send(descriptor);

  // ----- CASE 1: status 200 = the trade was closed right away -----
  if (response.status === 200) {
    // Tidy up the answer and return it. Finished.
    return normalizeClosePositionResponse(response.body, descriptor.ticket);
  }

  // ----- CASE 2: "accepted" = the final result comes later -----
  // True when the status is a success code (200 to 299) AND the answer is the
  // "order accepted" one (status 202, or a body that says "accepted").
  if (
    response.status >= 200 &&
    response.status < 300 &&
    isOrderAcceptedResponse(response.status, response.body)
  ) {
    // Ask the server again and again for the final result of this command.
    // This can take up to about 30 seconds.
    const outcome = await deps.pollCommand(descriptor.clientOrderId);
    // "filled" = the close was carried out. Tidy up the result and return it.
    if (outcome.kind === 'filled') {
      return normalizeClosePositionResponse(outcome.data, descriptor.ticket);
    }
    // "rejected" = the server refused the close.
    if (outcome.kind === 'rejected') {
      // Refused only because the trade is already closed -> that is a success.
      if (outcome.code === 'POSITION_ALREADY_CLOSED') return alreadyClosedResponse(descriptor);
      // Refused for any other reason -> stop with an error for the user.
      throw createOrderCommandRejectedError(outcome);
    }
    // Not final after 30 s: reconcile against the authoritative open list.
    // Simple words: we still do not know the result, so load the tickets of
    // all open trades and look whether our trade is still among them.
    let openTickets: readonly string[] | null = null;
    try {
      openTickets = await deps.readOpenTickets();
    } catch {
      // Loading the list failed -> we still know nothing.
      openTickets = null;
    }
    // The list was loaded AND our ticket is not in it -> the trade is closed.
    if (openTickets && !openTickets.includes(descriptor.ticket)) {
      return {
        ...alreadyClosedResponse(descriptor), // Start from the small success result ...
        already_closed: false, // ... but do not mark it as "already closed".
        confirmed_by: 'reconciliation', // Remember that the open-trades list confirmed it.
      };
    }
    // The trade is still open, or the list could not be loaded. We cannot say
    // "closed" and we cannot say "failed" -> the "Confirmation Pending" error.
    throw createOrderConfirmationPendingError(descriptor.clientOrderId);
  }

  // ----- CASE 3: 409 "position already closed" = success -----
  if (isPositionAlreadyClosed(response.status, response.body)) {
    return alreadyClosedResponse(descriptor);
  }

  // ----- CASE 4: another success code that we do not understand -----
  if (response.status >= 200 && response.status < 300) {
    // Unknown 2xx: never a rejection, but not a confirmed close either.
    throw createOrderConfirmationPendingError(descriptor.clientOrderId);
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
    response.status,
    response.body ?? {},
    headers,
  );
  // Stop here and hand the error to the caller.
  throw error;
};

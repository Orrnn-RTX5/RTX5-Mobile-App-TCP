/**
 * ============================================================================
 * FILE: index.ts  (the "front door" of the positions API)
 * ============================================================================
 *
 * Trading Positions & History API (V2).
 *
 * Endpoints:
 *  GET  /api/v2/positions/{login}             — ALL open positions (no paging)
 *  GET  /api/v2/positions/{login}/history     — closed-trade history (time windows)
 *  POST /api/v2/positions/{ticket}/close      — close a single position
 *  PUT  /api/v2/positions/{ticket}            — modify SL/TP on an open position
 *
 * All calls routed through `apiClient` which auto-injects Bearer token and
 * handles 401 refresh loops. Originally a single 514-line file; split for the
 * 500-line ceiling into:
 *   - `types.ts`           — request/response shapes
 *   - `payloadHelpers.ts`  — wire-shape coercion helpers
 *   - `closedHistory.ts`   — paginated history loader
 *
 * WHAT THIS FILE DOES (in simple words)
 * -------------------------------------
 * Every part of the app that works with trades imports `positionsApi` from
 * this file. It offers these actions:
 *
 *   positionsApi.getPositions(login)          load all OPEN trades
 *   positionsApi.getPositionsForReconciliation(login)
 *                                             reload the open trades, strictly
 *   positionsApi.getPositionHistory(login)    load the FINISHED trades
 *   positionsApi.closePosition(ticket)        close a whole trade
 *   positionsApi.closePositionPartial(ticket, volume)
 *                                             close only a part of a trade
 *   positionsApi.modifyPosition(ticket, sltp, options)
 *                                             change Stop Loss / Take Profit
 *
 * It also re-exports the types and helpers of the other files, so the rest of
 * the app can import everything from one place: '../../api/positions'.
 *
 * HOW THE REQUESTS TRAVEL
 * -----------------------
 *  - Loading trades always uses `apiClient`, a normal HTTPS request.
 *    apiClient adds the login token ("Bearer token"), and when the server
 *    answers 401 ("login expired") it renews the login.
 *  - Closing and modifying FIRST try a fast lane: a local bridge inside the
 *    app on the phone (127.0.0.1:18404) that sends the order as a small
 *    binary message over an encrypted TCP connection (see
 *    ../binaryTcpOrderClient.ts). When the fast lane is not available, they
 *    fall back to apiClient.
 *
 * ALL FILES IN THIS FOLDER
 * ------------------------
 *   types.ts              the shapes of the data
 *   payloadHelpers.ts     helpers that read messy server data
 *   closedHistory.ts      loads the finished trades, window by window
 *   closePayload.ts       prepares a close request
 *   closeSubmission.ts    reads the server's answer to a close request
 *   modifyPositionWire.ts the strict rules for SL/TP changes
 *   *.test.ts             automatic tests for the files above
 *
 * THE IN-APP JOURNAL
 * ------------------
 * Close and modify write rows into the in-app Journal (Settings > Journal):
 * one row when the request starts, and one row for the success or the
 * failure, together with the time the server took ("latency").
 * See ../../state/terminalJournalState.ts.
 *
 * NOTE FOR FUTURE EDITS
 * ---------------------
 * Several tests read the TEXT of this file and look for exact pieces of code.
 * Comments count as text too. After any change here, run:
 *   src/api/positions/closePositionContract.test.ts
 *   src/api/positions/modifyPositionContract.test.ts
 *   src/api/sltpCapabilityGuardSource.test.ts
 *   src/features/settings/JournalScreen/mt5JournalLogSource.test.ts
 *   src/state/terminalJournalLatency.test.ts
 *   src/utils/hiddenScreenWorkContract.test.ts
 *   src/utils/tradeDiagnosticsSecuritySource.test.ts
 * Two easy traps: inside the open-trades loader (getPositions) the words
 * limit and offset must not appear at all, and no comment may sit between
 * the "apiClient(" line of the SL/TP request and its "method: 'PUT'" line.
 */

// apiClient sends a normal HTTPS request to the trading server. It adds the
// login token, and renews the login when the server answers 401.
import { apiClient } from '../apiClient';
// The binary "fast lane" for trade actions (see the file header).
import {
  BIN_ACTION_CLOSE_POSITION, // Action number that means "close a position".
  BIN_ACTION_MODIFY_POSITION, // Action number that means "change SL/TP".
  BIN_FLAG_CLEAR_SL, // A switch (one bit) that means "remove the Stop Loss".
  BIN_FLAG_CLEAR_TP, // A switch (one bit) that means "remove the Take Profit".
  BIN_FLAG_PARTIAL_CLOSE, // A switch (one bit) that means "close only a part".
  executeBinaryOrderAsHttpResponse, // Sends through the fast lane; gives back null when it is not available.
} from '../binaryTcpOrderClient';
// Turns an HTTP error answer into the app's standard trading error.
import { createTradingApiError } from '../tradingErrors';
// Functions that write rows into the in-app Journal (see the file header).
import {
  recordClosePositionGatewayLatency, // Saves how long the server took for a close.
  recordClosePositionJournalFailure, // Writes the "close ... failed" row.
  recordClosePositionJournalRequest, // Writes the "close position #ticket" row.
  recordClosePositionJournalSuccess, // Writes the "position ... closed" row.
  recordModifyPositionGatewayLatency, // Saves how long the server took for an SL/TP change.
  recordModifyPositionJournalFailure, // Writes the "modify ... failed" row.
  recordModifyPositionJournalRequest, // Writes the "modify position #ticket" row.
  recordModifyPositionJournalSuccess, // Writes the "position ... modified" row.
  watchClosePositionExecution, // Waits for the server's live "closed" event, to write the "executed" row.
} from '../../state/terminalJournalState';
// A precise clock in milliseconds, used to measure how long requests take.
import { getApiLatencyNow } from '../../utils/apiLatency';
// The loader for finished trades (closedHistory.ts).
import { getPositionHistory } from './closedHistory';
// Builders for the close request (closePayload.ts).
import {
  buildFullClosePositionRequestPayload, // The body of a full close.
  buildPartialClosePositionRequestPayload, // The body of a partial close.
  buildClosePositionRequestDescriptor, // The complete request: address, unique id and body.
  type ClosePositionVolume, // The size to close: a number or a decimal text.
  type PreparedClosePositionRequest, // A prepared body, before the ticket and the id are added.
} from './closePayload';
// The shapes of the data (types.ts).
import type {
  ClosePositionResponse,
  ModifyPositionPayload,
  Position,
} from './types';
// The strict rules for SL/TP changes (modifyPositionWire.ts).
import {
  AmbiguousModifyPositionOutcomeError, // The "result is unclear" error.
  normalizeModifyPositionRequest, // Checks and cleans the SL/TP request.
  normalizePositiveSafeIntegerPathSegment, // Checks a ticket or an account number.
  parseModifyPositionAck, // Checks the server's "OK, changed" answer.
  type ModifyPositionAckWire, // The shape of that answer.
} from './modifyPositionWire';
// Hides secrets (such as login tokens) before something is printed to the log.
import { redactDiagnosticValue } from '../../utils/securityRedaction';
// Refuses an SL/TP change when the active broker does not allow it.
import { assertActiveExistingPositionSltpAllowed } from '../sltpCapabilityGuard';
// Takes a "stamp" of the logged-in account (broker, account number, session).
import { captureActiveBrokerSessionOwnerStamp } from '../../state/activeBrokerSession';
// The error for "the logged-in account changed, or logged out, during the action".
import { StaleBrokerSessionError } from '../brokerApi';
// Asks the server again and again for the final result of a command.
import { pollOrderCommand } from '../orders/orderCommands';
// Reads the server's answer to a close request (closeSubmission.ts).
import { executeClosePositionRequest } from './closeSubmission';

/**
 * Contract 6.1/6.2: close can be held like a market order; wait >= 30 s.
 *
 * Simple words: the server may hold a close request for up to 30 seconds
 * before it answers (just like a market order), so the app waits up to
 * 35 seconds (35,000 milliseconds) before it gives up.
 */
export const CLOSE_POSITION_HTTP_TIMEOUT_MS = 35_000;

// ---------------------------------------------------------------------------
// DEBUG LOGGING (off unless switched on)
// ---------------------------------------------------------------------------

// The debug switch. It is on only when the app is bundled with the setting
// EXPO_PUBLIC_DEBUG_POSITIONS_API set to true. (The `typeof process` check
// avoids a crash where `process` does not exist.)
const DEBUG_POSITIONS_API =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_POSITIONS_API === 'true';

/**
 * Prints a debug line, but only when the debug switch above is on.
 * Every value first goes through `redactDiagnosticValue`, which hides secrets
 * such as tokens. `Parameters<typeof console.log>` means "the same arguments
 * that console.log accepts".
 */
const logPositionsApiDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (DEBUG_POSITIONS_API) {
    console.log(...args.map(redactDiagnosticValue));
  }
};

/** The same as above, used for problems. Despite its name it also prints with console.log. */
const warnPositionsApiDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (DEBUG_POSITIONS_API) {
    console.log(...args.map(redactDiagnosticValue));
  }
};

// ---------------------------------------------------------------------------
// CLOSE A TRADE - the shared path for a full close and a partial close
// ---------------------------------------------------------------------------

/**
 * Sends one close request and gives back its final result.
 * Both positionsApi.closePosition and positionsApi.closePositionPartial use it.
 *
 *   ticketId : the broker ticket of the trade to close.
 *   request  : the prepared body (a full close or a partial close).
 *
 * The steps:
 *   1. Build the complete request (address, unique id, body).
 *   2. Make sure an account is logged in, and remember which one.
 *   3. Write the "close position #ticket" row into the Journal.
 *   4. Let closeSubmission.ts send the request and read the answer. It gets
 *      three helpers from here: send, pollCommand and readOpenTickets.
 *   5. Write the success row (or the failure row) into the Journal.
 */
const submitClosePositionRequest = async (
  ticketId: string | number,
  request: PreparedClosePositionRequest,
): Promise<ClosePositionResponse> => {
  // One client_order_id per user close action (cls-<ticket tail>-<random hex>,
  // made in ../tradeIdempotency.ts). The only resend of these exact bytes is
  // brokerApi's replay after a 401 refresh, which the gateway deduplicates by
  // this id.
  // (Simple words: when the login has expired, the request is sent once more
  // with the renewed login; the server sees the same id and closes only once.)
  const descriptor = buildClosePositionRequestDescriptor(ticketId, request);
  // A "stamp" of the account that is logged in right now.
  const owner = captureActiveBrokerSessionOwnerStamp();
  // Nobody is logged in (or the login is not complete): stop with an error.
  if (!owner) throw new StaleBrokerSessionError();
  // Journal row: "close position #<ticket>" (plus the volume for a partial close).
  recordClosePositionJournalRequest(descriptor.ticket, descriptor.journalPayload);
  try {
    // Hand the request to closeSubmission.ts, together with three helpers.
    const data = await executeClosePositionRequest(descriptor, {
      // HELPER 1 - send the request once, and give back the server's answer.
      send: async (prepared) => {
        // Start the stopwatch.
        const sentAtMs = getApiLatencyNow();
        // Ask the Journal to wait for the server's live "closed" event that
        // carries this client_order_id (it then writes the "executed" row).
        watchClosePositionExecution(prepared.clientOrderId, descriptor.ticket, sentAtMs);
        // Read the body back from its JSON text, to see whether it holds a
        // `volume` (a partial close). When the text cannot be read, use {}.
        // (`(() => { ... })()` is a small function that runs immediately.)
        const parsedCloseBody = (() => {
          try {
            return JSON.parse(prepared.body) as { volume?: string | number };
          } catch {
            return {};
          }
        })();
        // A partial close = the body holds a volume greater than 0.
        const isPartialClose =
          parsedCloseBody.volume !== undefined && Number(parsedCloseBody.volume) > 0;
        // Send the request:
        //  1st choice: the binary fast lane. It gives back null when it is
        //              not available for this account.
        //  2nd choice (`??` means "when the left side is null"): a normal
        //              HTTPS request through apiClient.
        const response =
          (await executeBinaryOrderAsHttpResponse(
            {
              action: BIN_ACTION_CLOSE_POSITION, // "Close a position".
              flags: isPartialClose ? BIN_FLAG_PARTIAL_CLOSE : 0, // Switch "partial" on when needed.
              login: owner.accountLogin, // The account that owns the trade.
              ticket: descriptor.ticket, // The trade to close.
              volume: isPartialClose ? parsedCloseBody.volume : 0, // The size to close (0 for a full close).
              clientOrderId: prepared.clientOrderId, // The unique id of this close action.
            },
            { timeoutMs: CLOSE_POSITION_HTTP_TIMEOUT_MS }, // Wait up to 35 seconds.
          )) ??
          (await apiClient(prepared.endpoint, {
            method: prepared.method, // POST.
            // Optional mirror of the body id; the gateway ignores this header.
            headers: { 'Idempotency-Key': prepared.clientOrderId },
            body: prepared.body, // The JSON text with client_order_id (and the volume).
            timeoutMs: CLOSE_POSITION_HTTP_TIMEOUT_MS, // Wait up to 35 seconds.
          }));
        // Read the answer body as JSON; when that fails, use {}.
        const body = await response.json().catch(() => ({}));
        // Stop the stopwatch and save the time for the Journal's LATENCY column.
        recordClosePositionGatewayLatency(descriptor.ticket, getApiLatencyNow() - sentAtMs);
        // Give closeSubmission.ts the three things it needs.
        return {
          status: response.status, // The HTTP status, for example 200 or 202.
          body, // The answer data.
          retryAfter: response.headers.get('retry-after'), // How long to wait after a 429, when sent.
        };
      },
      // HELPER 2 - after a 202 "accepted" answer: ask the server again and
      // again (every 500 ms, for up to 30 s) for the final result of this close.
      pollCommand: (clientOrderId) => pollOrderCommand({
        clientOrderId,
        accountLogin: owner.accountLogin,
      }),
      // HELPER 3 - when polling found no final result: load the tickets of all
      // open trades. When our ticket is gone, the close worked.
      // (`positionsApi` is defined further down in this file. That is fine,
      // because this code only runs later, while a close is in progress.)
      readOpenTickets: async () => {
        const positions = await positionsApi.getPositionsForReconciliation(owner.accountLogin);
        return positions.map((position) => String(position.ticket));
      },
    });
    // Success: write the "position ... closed" row into the Journal ...
    recordClosePositionJournalSuccess(descriptor.ticket, data);
    // ... and give the result back to the caller.
    return data;
  } catch (error) {
    // Failure: write the "close ... failed" row into the Journal ...
    recordClosePositionJournalFailure(descriptor.ticket, error);
    // ... and pass the same error on to the caller.
    throw error;
  }
};

// ---------------------------------------------------------------------------
// RE-EXPORTS - so the rest of the app can import everything from this file
// ---------------------------------------------------------------------------

// The data shapes from types.ts. (`export type` = types only, no code.)
export type {
  Position,
  ClosedPosition,
  ClosePositionResponse,
  ModifyPositionPayload,
} from './types';
// The data shapes from modifyPositionWire.ts.
export type {
  KnownModifyPositionErrorCode,
  ModifyPositionAckWire,
  ModifyPositionErrorWire,
  ModifyPositionRequest,
  ReconciliablePosition,
} from './modifyPositionWire';
// The functions and the error class from modifyPositionWire.ts.
export {
  AmbiguousModifyPositionOutcomeError,
  normalizeModifyPositionRequest,
  normalizePositiveSafeIntegerPathSegment,
  normalizeReconciledProtectionValue,
  parseModifyPositionAck,
  parseModifyPositionError,
} from './modifyPositionWire';

// ---------------------------------------------------------------------------
// positionsApi - THE PUBLIC ACTIONS
// ---------------------------------------------------------------------------

/**
 * The object that the rest of the app uses, for example:
 *   const openTrades = await positionsApi.getPositions(200074);
 */
export const positionsApi = {
  /**
   * Fetch ALL open positions for a trading account.
   *
   * GET /api/v2/positions/{login}
   *
   * The v3 gateway returns every open position as a bare array and ignores
   * limit/offset, so no paging parameters are sent (a limit=50 default used
   * to hide positions beyond the first page).
   *
   * Simple words: loads every open trade of the account with ONE request.
   * It is used for the normal refresh of the trade list (see
   * src/state/positionsState.ts and src/query/positions.ts).
   *
   * @param login   - The trading account login number (e.g. 200074)
   * @returns Array of open Position objects from the live trading server
   */
  getPositions: async (login: number): Promise<Position[]> => {
    // The address, for example "/positions/200074".
    const url = `/positions/${login}`;
    // Debug line (printed only when debug logging is switched on).
    logPositionsApiDiagnostic('[PositionsAPI] GET', url);

    // Send the request and wait for the answer.
    const response = await apiClient(url);
    logPositionsApiDiagnostic('[PositionsAPI] Response status:', response.status);

    // The server answered with an error status (not 200-299).
    if (!response.ok) {
      // Try to read the error details; use an empty object when that fails.
      const errorData = await response.json().catch(() => ({}));
      warnPositionsApiDiagnostic('[PositionsAPI] Error response:', JSON.stringify(errorData));
      // Extra headers that are attached to the error.
      const headers: Record<string, string> = {};
      // 429 = too many requests: keep "retry-after" (how long to wait).
      if (response.status === 429) headers['retry-after'] = response.headers.get('retry-after') || '';
      // Stop with a trading error.
      throw createTradingApiError(response.status, errorData, headers);
    }

    // Read the answer body as JSON.
    const json = await response.json();
    logPositionsApiDiagnostic('[PositionsAPI] Response type:', typeof json, Array.isArray(json) ? `array[${json.length}]` : 'not-array');

    // The authenticated gateway source contract is an authoritative unwrapped
    // array. Do not reinterpret an unknown object as an empty ledger because
    // that could erase valid positions and their chart lines.
    // (Simple words: the server must send a plain list. When it sends anything
    // else, we must NOT treat that as "no open trades", because the app would
    // then remove real trades and their lines on the chart.)
    if (Array.isArray(json)) return json;
    // Not a list: print the first 200 characters (debug only) ...
    warnPositionsApiDiagnostic('[PositionsAPI] Unexpected response shape:', JSON.stringify(json).slice(0, 200));
    // ... and stop with an error. Status 502 is used here to say "the
    // server's answer was not valid".
    throw createTradingApiError(502, {
      error: 'INVALID_RESPONSE',
      message: 'Positions endpoint returned an unexpected non-array response.',
    });
  },

  /**
   * Strict authoritative read used after every existing-position SL/TP PUT.
   *
   * The current gateway contract is an unwrapped array. Unlike the general
   * polling compatibility method above, an ambiguous wrapper or invalid JSON
   * must fail closed because treating it as an empty ledger could delete a
   * still-open position.
   *
   * Simple words: loads the open trades again, in a STRICT way. It is used
   * whenever the app must know the truth: after every SL/TP change, and after
   * a close or a market order whose result was not confirmed.
   * "Fail closed" means: when in doubt, stop with an error instead of
   * guessing that the list is empty.
   *
   *   login          : the trading account number (a number or a text).
   *   requestOptions : an optional `signal` (lets the caller cancel the
   *                    request) and `timeoutMs` (how long to wait).
   */
  getPositionsForReconciliation: async (
    login: string | number,
    requestOptions: Readonly<{ signal?: AbortSignal; timeoutMs?: number }> = {},
  ): Promise<Position[]> => {
    // Check the account number (this throws for "", "0", "abc" ...).
    const normalizedLogin = normalizePositiveSafeIntegerPathSegment(login, 'Account login');
    // Send GET /positions/<login> and ask for a JSON answer.
    const response = await apiClient(`/positions/${normalizedLogin.path}`, {
      method: 'GET',
      signal: requestOptions.signal, // Lets the caller cancel the request.
      timeoutMs: requestOptions.timeoutMs, // How long to wait for the answer.
      headers: { accept: 'application/json' }, // "Please answer in JSON."
    });

    // An error status: build and throw a trading error (as in getPositions).
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const headers: Record<string, string> = {};
      // 429 = too many requests: keep "retry-after" (how long to wait).
      if (response.status === 429) headers['retry-after'] = response.headers.get('retry-after') || '';
      throw createTradingApiError(response.status, errorData, headers);
    }

    // Read the answer body as JSON.
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      // The body is not valid JSON, so the real list is unknown: unclear result.
      throw new AmbiguousModifyPositionOutcomeError(
        'Positions reconciliation returned an unreadable JSON body.',
        response.status,
      );
    }
    // The body must be a plain list. Anything else is an unclear result.
    if (!Array.isArray(data)) {
      throw new AmbiguousModifyPositionOutcomeError(
        'Positions reconciliation returned an unexpected wrapped response.',
        response.status,
      );
    }
    // A valid list of open trades.
    return data as Position[];
  },

  /**
   * Fetch closed position history for a trading account.
   *
   * GET /api/v2/positions/{login}/history?from={unix s}&to={unix s}
   *
   * The endpoint ignores limit/offset and returns at most 500 rows, so the
   * loader walks backwards in from/to time windows (see closedHistory.ts).
   *
   * Simple words: loads the FINISHED trades. The real work is done in
   * closedHistory.ts. (Newer gateways, TCP gateway v1.7.0 and later, do
   * honour a limit and give up to 1000 rows per request; closedHistory.ts
   * handles both kinds.)
   * Writing just `getPositionHistory,` is short for
   * `getPositionHistory: getPositionHistory,`.
   */
  getPositionHistory,

  /**
   * Close an open position by its ticket ID.
   *
   * POST /api/v2/positions/{ticketId}/close
   *
   * The position must belong to an account owned by the authenticated user.
   * Uses a DB transaction for atomicity. Rejected if market data returns
   * zero or negative prices.
   *
   * Error responses:
   * - 404: Position not found
   * - 429: Rate limited — check Retry-After header
   *
   * Simple words: closes the WHOLE trade. The server saves the close in one
   * step (all or nothing), and refuses it when it has no valid market price.
   * The shared close path above (submitClosePositionRequest) does the work.
   */
  closePosition: async (ticketId: string | number): Promise<ClosePositionResponse> =>
    submitClosePositionRequest(ticketId, buildFullClosePositionRequestPayload()),

  /**
   * Partial close is intentionally a separate method so the wire body contains
   * volume only and can never be combined with the full-close mode.
   *
   * Simple words: closes only a PART of a trade, for example 0.01 lot of a
   * 0.05 lot trade. `volume` may be a number (0.01) or a text ("0.01").
   * An invalid volume throws an error; it never turns into a full close.
   */
  closePositionPartial: async (
    ticketId: string | number,
    volume: ClosePositionVolume,
  ): Promise<ClosePositionResponse> =>
    submitClosePositionRequest(ticketId, buildPartialClosePositionRequestPayload(volume)),

  /**
   * Modify an open position's SL/TP values.
   *
   * PUT /api/v2/positions/{ticketId}
   *
   * SL/TP values are validated against the current market price on the server.
   *
   * Simple words: changes the Stop Loss and/or the Take Profit of an open
   * trade. The server answers with a short confirmation, which is checked
   * very strictly (see modifyPositionWire.ts). The caller (the modify
   * coordinator) then reloads the open trades to learn the real values.
   *
   * @param ticketId - The position ticket number to modify
   * @param payload  - New SL/TP values
   *                   ({ price_sl?, price_tp? }; 0 or null = remove it)
   * @param requestOptions - expectedSymbol: the trade's symbol (the answer
   *                   must match it); signal: lets the caller cancel;
   *                   timeoutMs: how long to wait; onResponseMetadata: an
   *                   optional function that receives the HTTP status, the
   *                   server's request id and its timing header.
   * @returns Strict partial database acknowledgement; authoritative state comes
   *          only from the mandatory positions-list reconciliation.
   */
  modifyPosition: async (
    ticketId: string | number,
    payload: ModifyPositionPayload,
    requestOptions: Readonly<{
      expectedSymbol: string; // The trade's symbol; the server's answer must match it.
      signal?: AbortSignal; // Lets the caller cancel the request.
      timeoutMs?: number; // How long to wait for the answer.
      // An optional function that receives facts about the answer (for logs).
      onResponseMetadata?: (metadata: Readonly<{
        status: number; // The HTTP status.
        requestId?: string; // The server's id for this request ("x-request-id").
        serverTiming?: string; // How long the server worked ("server-timing").
      }>) => void;
    }>,
  ): Promise<ModifyPositionAckWire> => {
    // Defense in depth: direct/programmatic callers must not bypass the UI
    // capability gate. This throws before journaling or any network request.
    // (Simple words: the screen already blocks SL/TP changes for brokers that
    // do not allow them; this check makes sure no other code can skip that
    // rule.)
    assertActiveExistingPositionSltpAllowed();
    // Check the ticket ("123456" becomes { numeric: 123456, path: "123456" }).
    const normalizedTicket = normalizePositiveSafeIntegerPathSegment(ticketId, 'Position ticket');
    // Check and clean the SL/TP values (only price_sl and price_tp are kept).
    const normalizedPayload = normalizeModifyPositionRequest(payload);
    // Journal row: "modify position #<ticket>, sl: ..., tp: ...".
    recordModifyPositionJournalRequest(normalizedTicket.path, normalizedPayload);
    // Becomes true once a failure row was written, so it is never written twice.
    let failureRecorded = false;
    // Start the stopwatch.
    const sentAtMs = getApiLatencyNow();
    try {
      // ----- The flags for the binary fast lane -----
      // Each flag is one "switch" (one bit) inside a single number.
      // `|=` switches one more bit on and keeps the others as they are.
      let modifyFlags = 0;
      // price_sl was sent as null or 0: switch on "remove the Stop Loss".
      if (
        Object.prototype.hasOwnProperty.call(normalizedPayload, 'price_sl') &&
        (normalizedPayload.price_sl === null || normalizedPayload.price_sl === 0)
      ) {
        modifyFlags |= BIN_FLAG_CLEAR_SL;
      }
      // price_tp was sent as null or 0: switch on "remove the Take Profit".
      if (
        Object.prototype.hasOwnProperty.call(normalizedPayload, 'price_tp') &&
        (normalizedPayload.price_tp === null || normalizedPayload.price_tp === 0)
      ) {
        modifyFlags |= BIN_FLAG_CLEAR_TP;
      }
      // A stamp of the logged-in account (it may be null).
      const activeModifyOwner = captureActiveBrokerSessionOwnerStamp();
      // Send the request:
      //  1st choice: the binary fast lane (it gives back null when it is not
      //              available);
      //  2nd choice (`??`): a normal HTTPS PUT request through apiClient.
      const response =
        (await executeBinaryOrderAsHttpResponse(
          {
            action: BIN_ACTION_MODIFY_POSITION, // "Change SL/TP".
            flags: modifyFlags, // Which values to remove.
            login: activeModifyOwner?.accountLogin ?? 0, // The account (0 when unknown).
            ticket: normalizedTicket.numeric, // The trade to change.
            sl: normalizedPayload.price_sl ?? 0, // The new Stop Loss (0 = none or not sent).
            tp: normalizedPayload.price_tp ?? 0, // The new Take Profit (0 = none or not sent).
            symbol: requestOptions.expectedSymbol, // The trade's symbol.
          },
          {
            signal: requestOptions.signal, // Lets the caller cancel.
            timeoutMs: requestOptions.timeoutMs, // How long to wait.
            // What we sent, so that the fast lane can build its answer in the
            // same shape as the normal server answer.
            expectedModifyEcho: normalizedPayload,
          },
        )) ??
        // The HTTPS request. Note: no comment may sit between the next line
        // and its "method" line (a test checks those two lines together).
        (await apiClient(`/positions/${normalizedTicket.path}`, {
          method: 'PUT',
          headers: {
            accept: 'application/json', // "Please answer in JSON."
            'Content-Type': 'application/json', // "The body is JSON."
          },
          body: JSON.stringify(normalizedPayload), // The clean SL/TP values as JSON text.
          signal: requestOptions.signal, // Lets the caller cancel.
          timeoutMs: requestOptions.timeoutMs, // How long to wait.
          // When the login has expired (401), renew the login but do NOT send
          // this change again by itself: the server has no duplicate
          // protection for it, so the 401 answer is handed back instead.
          replayAfterAuthRefresh: false,
        }));
      recordModifyPositionGatewayLatency(normalizedTicket.path, getApiLatencyNow() - sentAtMs); // Stop the stopwatch; save the time for the Journal's LATENCY column.
      // Pass facts about the answer to the caller, when it asked for them.
      try {
        // The server's id for this request and its timing header (both may be missing).
        const requestId = response.headers.get('x-request-id')?.trim();
        const serverTiming = response.headers.get('server-timing')?.trim();
        // `?.(` calls the function only when the caller gave one.
        requestOptions.onResponseMetadata?.(Object.freeze({
          status: response.status,
          ...(requestId ? { requestId } : {}), // Added only when present.
          ...(serverTiming ? { serverTiming } : {}), // Added only when present.
        }));
      } catch {
        // Observability is best-effort and must never alter mutation handling.
        // (Simple words: this is only for logs. When it fails, ignore the
        // problem and carry on with the SL/TP change as normal.)
      }

      // ----- The answer is not 200 -----
      if (response.status !== 200) {
        // Another success code (201-299): we cannot tell whether the change
        // was saved, so this is an "unclear result" error.
        if (response.status >= 200 && response.status < 300) {
          const error = new AmbiguousModifyPositionOutcomeError(
            `Modify Position returned ambiguous HTTP ${response.status}.`,
            response.status,
          );
          // Journal row "modify ... failed", then stop with the error.
          failureRecorded = true;
          recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);
          throw error;
        }
        // A real error code (400, 404, 429, 503 ...): read the details and
        // build a normal trading error.
        const errorData = await response.json().catch(() => ({}));
        const headers: Record<string, string> = {};
        // 429 = too many requests: keep "retry-after" (how long to wait).
        if (response.status === 429) headers['retry-after'] = response.headers.get('retry-after') || '';
        const error = createTradingApiError(response.status, errorData, headers);
        // Journal row "modify ... failed", then stop with the error.
        failureRecorded = true;
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);
        throw error;
      }

      // ----- The answer is 200: read the body -----
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        // A 200 answer whose body cannot be read: an "unclear result" error.
        const error = new AmbiguousModifyPositionOutcomeError(
          'Modify Position returned an unreadable HTTP 200 body.',
          response.status,
        );
        failureRecorded = true;
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);
        throw error;
      }
      // ----- Check the "OK, changed" answer very strictly -----
      let acknowledgement: ModifyPositionAckWire;
      try {
        acknowledgement = parseModifyPositionAck(data, {
          ticket: normalizedTicket.path, // The ticket we sent.
          symbol: requestOptions.expectedSymbol, // The trade's symbol.
          request: normalizedPayload, // The SL/TP values we sent.
        });
      } catch (error) {
        // The answer does not match what we sent: Journal row, then stop.
        failureRecorded = true;
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);
        throw error;
      }
      // Success: Journal row "position ... modified", then give back the answer.
      recordModifyPositionJournalSuccess(normalizedTicket.path, normalizedPayload, acknowledgement);
      return acknowledgement;
    } catch (error) {
      // Any error that has no Journal row yet (for example a network failure
      // or a cancelled request) gets its failure row here.
      if (!failureRecorded) {
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);
      }
      // Pass the error on to the caller.
      throw error;
    }
  },
};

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
import { assertLiveOrdersAllowed } from '../../features/bar-replay/liveOrderGuard';

// The binary "fast lane" for trade actions (see the file header).
import {
  // Action number that means "close a position".
  BIN_ACTION_CLOSE_POSITION,

  // Action number that means "change SL/TP".
  BIN_ACTION_MODIFY_POSITION,

  // A switch (one bit) that means "remove the Stop Loss".
  BIN_FLAG_CLEAR_SL,

  // A switch (one bit) that means "remove the Take Profit".
  BIN_FLAG_CLEAR_TP,

  // A switch (one bit) that means "close only a part".
  BIN_FLAG_PARTIAL_CLOSE,

  // Maps a decoded 0x39 binary reply directly into the JSON body shape.
  buildBinaryOrderResponseBody,

  // Sends through the fast lane; gives back null when it is not available.
  executeBinaryOrderAsHttpResponse,

  // Executes a direct 0x38 -> 0x39 binary fast-lane request without JSON/Response wrapping.
  executeBinaryOrderFast,

  // Maps a 0x39 status code to its HTTP status code.
  resolveBinaryOrderHttpStatus,

// Import from ../binaryTcpOrderClient.
} from '../binaryTcpOrderClient';

// Turns an HTTP error answer into the app's standard trading error.
import { createTradingApiError } from '../tradingErrors';

// Functions that write rows into the in-app Journal (see the file header).
import {
  // Saves how long the server took for a close.
  recordClosePositionGatewayLatency,

  // Writes the "close ... failed" row.
  recordClosePositionJournalFailure,

  // Writes the "close position #ticket" row.
  recordClosePositionJournalRequest,

  // Writes the "position ... closed" row.
  recordClosePositionJournalSuccess,

  // Saves how long the server took for an SL/TP change.
  recordModifyPositionGatewayLatency,

  // Writes the "modify ... failed" row.
  recordModifyPositionJournalFailure,

  // Writes the "modify position #ticket" row.
  recordModifyPositionJournalRequest,

  // Writes the "position ... modified" row.
  recordModifyPositionJournalSuccess,

  // Waits for the server's live "closed" event, to write the "executed" row.
  watchClosePositionExecution,

// Import from ../../state/terminalJournalState.
} from '../../state/terminalJournalState';

// A precise clock in milliseconds, used to measure how long requests take.
import { getApiLatencyNow } from '../../utils/apiLatency';

// The loader for finished trades (closedHistory.ts).
import { getPositionHistory } from './closedHistory';
import { executeCloseBy, executeCloseByMultiple } from './closeBy';

// Builders for the close request (closePayload.ts).
import {
  // The body of a full close.
  buildFullClosePositionRequestPayload,

  // The body of a partial close.
  buildPartialClosePositionRequestPayload,

  // The complete request: address, unique id and body.
  buildClosePositionRequestDescriptor,

  // The size to close: a number or a decimal text.
  type ClosePositionVolume,

  // A prepared body, before the ticket and the id are added.
  type PreparedClosePositionRequest,

// Import from ./closePayload.
} from './closePayload';

// The shapes of the data (types.ts).
import type {
  // Shape of paired close-by request/response.
  CloseByMultiplePayload,
  CloseByMultipleResponse,
  CloseByPayload,
  CloseByResponse,

  // Shape of the server's close-position response.
  ClosePositionResponse,

  // Shape of the SL/TP modification request payload.
  ModifyPositionPayload,

  // Shape of an open position record.
  Position,

// Import from ./types.
} from './types';

// The strict rules for SL/TP changes (modifyPositionWire.ts).
import {
  // The "result is unclear" error.
  AmbiguousModifyPositionOutcomeError,

  // Checks and cleans the SL/TP request.
  normalizeModifyPositionRequest,

  // Checks a ticket or an account number.
  normalizePositiveSafeIntegerPathSegment,

  // Checks the server's "OK, changed" answer.
  parseModifyPositionAck,

  // The shape of that answer.
  type ModifyPositionAckWire,

// Import from ./modifyPositionWire.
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

// Cross-platform trade execution sound confirmation (Android, iOS, Web).
import { playTradeSound } from '../../services/tradeSoundEngine';

/**
 * Contract 6.1/6.2: close can be held like a market order; wait >= 30 s.
 *
 * Simple words: the server may hold a close request for up to 30 seconds
 * before it answers (just like a market order), so the app waits up to
 * 35 seconds (35,000 milliseconds) before it gives up.
 */
// HTTP/TCP timeout budget in milliseconds for a position close request (35 seconds).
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
// Logs redacted diagnostic arguments when `DEBUG_POSITIONS_API` is enabled.
const logPositionsApiDiagnostic = (...args: Parameters<typeof console.log>) => {
  // Only log if the opt-in debug environment flag is `'true'`.
  if (DEBUG_POSITIONS_API) {
    // Redact sensitive values before passing them to `console.log`.
    console.log(...args.map(redactDiagnosticValue));

  // End of debug check.
  }

// End of `logPositionsApiDiagnostic`.
};

/** The same as above, used for problems. Despite its name it also prints with console.log. */
// Logs redacted warning/error diagnostic arguments when `DEBUG_POSITIONS_API` is enabled.
const warnPositionsApiDiagnostic = (...args: Parameters<typeof console.log>) => {
  // Only log if the opt-in debug environment flag is `'true'`.
  if (DEBUG_POSITIONS_API) {
    // Redact sensitive values before passing them to `console.log`.
    console.log(...args.map(redactDiagnosticValue));

  // End of debug check.
  }

// End of `warnPositionsApiDiagnostic`.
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
// Shared submitter for both full-close and partial-close position mutations.
const submitClosePositionRequest = async (
  // Broker ticket of the position to close (number or numeric string).
  ticketId: string | number,

  // Prepared full or partial close payload from `closePayload.ts`.
  request: PreparedClosePositionRequest,

  // Optional pre-submit baseline snapshot for partial-close 202 timeout reconciliation.
  baselinePosition?: Readonly<{ volume?: number; stateVersion?: number }>,

// Resolves to the normalized `ClosePositionResponse` or throws on failure.
): Promise<ClosePositionResponse> => {
  assertLiveOrdersAllowed('positions:closePosition');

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

  // Run the close submission and record either success or failure in the Journal.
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
          // Attempt to parse the JSON request body.
          try {
            // Return the parsed object typed with optional `volume`.
            return JSON.parse(prepared.body) as { volume?: string | number };

          // If JSON parsing fails for any reason ...
          } catch {
            // ... fall back to an empty object.
            return {};

          // End of `try / catch`.
          }

        // Invoke the helper immediately.
        })();

        // A partial close = the body holds a volume greater than 0.
        const isPartialClose =
          parsedCloseBody.volume !== undefined && Number(parsedCloseBody.volume) > 0;

        // Send the request:
        //  1st choice: direct binary fast lane (zero JSON/Response wrapper overhead).
        //  2nd choice: normal HTTPS request through apiClient.
        const binaryCloseInput = {
          // Binary action code for closing a position.
          action: BIN_ACTION_CLOSE_POSITION,

          // Set `BIN_FLAG_PARTIAL_CLOSE` when closing only part of the position.
          flags: isPartialClose ? BIN_FLAG_PARTIAL_CLOSE : 0,

          // The account login that owns the trade.
          login: owner.accountLogin,

          // The position ticket to close.
          ticket: descriptor.ticket,

          // The size to close (0 for a full close).
          volume: isPartialClose ? parsedCloseBody.volume : 0,

          // The unique id of this close action.
          clientOrderId: prepared.clientOrderId,
        };

        const binResp = await executeBinaryOrderFast(
          binaryCloseInput,
          {
            timeoutMs: CLOSE_POSITION_HTTP_TIMEOUT_MS,
            allowAmbiguousFallback: false,
          },
        );

        if (binResp) {
          const binStatus = resolveBinaryOrderHttpStatus(binResp.status);
          const binBody = buildBinaryOrderResponseBody(binResp, binaryCloseInput);
          const gatewayLatencyMs =
            binResp.execMicros > 0
              ? Number((binResp.execMicros / 1000).toFixed(3))
              : getApiLatencyNow() - sentAtMs;
          recordClosePositionGatewayLatency(descriptor.ticket, gatewayLatencyMs);

          return {
            status: binStatus,
            body: binBody,
            retryAfter: null,
          };
        }

        const response = await apiClient(prepared.endpoint, {
          // HTTP method (`'POST'`).
          method: prepared.method,

          // Optional mirror of the body id; the gateway ignores this header.
          headers: { 'Idempotency-Key': prepared.clientOrderId },

          // The JSON text with `client_order_id` (and `volume` for partial closes).
          body: prepared.body,

          // Wait up to 35 seconds (`CLOSE_POSITION_HTTP_TIMEOUT_MS`).
          timeoutMs: CLOSE_POSITION_HTTP_TIMEOUT_MS,
        });

        // Read the answer body as JSON; when that fails, use {}.
        const body = await response.json().catch(() => ({}));

        // Stop the stopwatch and save the time for the Journal's LATENCY column.
        recordClosePositionGatewayLatency(descriptor.ticket, getApiLatencyNow() - sentAtMs);

        // Give closeSubmission.ts the three things it needs.
        return {
          // The HTTP status, for example 200 or 202.
          status: response.status,

          // The answer data.
          body,

          // How long to wait after a 429, when sent.
          retryAfter: response.headers.get('retry-after'),

        // End of transport response object.
        };

      // End of `send` helper.
      },

      // HELPER 2 - after a 202 "accepted" answer: ask the server again and
      // again (every 500 ms, for up to 30 s) for the final result of this close.
      pollCommand: (clientOrderId) => pollOrderCommand({
        // Unique idempotency key of the close command to poll.
        clientOrderId,

        // Account login owning the command.
        accountLogin: owner.accountLogin,

      // End of `pollOrderCommand` call.
      }),

      // HELPER 3 - when polling found no final result: load the tickets of all
      // open trades. When our ticket is gone, the close worked.
      // (`positionsApi` is defined further down in this file. That is fine,
      // because this code only runs later, while a close is in progress.)
      readOpenTickets: async () => {
        // Strictly fetch all currently open positions for the active account.
        const positions = await positionsApi.getPositionsForReconciliation(owner.accountLogin);

        // Map each open position to its string ticket.
        return positions.map((position) => String(position.ticket));

      // End of `readOpenTickets` helper.
      },

      // Richer open-positions snapshot so partial-close 202 timeouts can confirm reduced volume.
      readOpenPositions: async () => {
        const positions = await positionsApi.getPositionsForReconciliation(owner.accountLogin);
        return positions.map((position) => ({
          ticket: String(position.ticket),
          volume: Number(position.volume),
          stateVersion: typeof (position as { state_version?: unknown }).state_version === 'number'
            ? (position as { state_version?: number }).state_version
            : undefined,
        }));
      },

      baselinePosition,

    // End of `executeClosePositionRequest` call.
    });

    // Success: write the "position ... closed" row into the Journal ...
    recordClosePositionJournalSuccess(descriptor.ticket, data);

    // Play the crisp close-trade confirmation chime across Android, iOS, and Web.
    try {
      playTradeSound('close', {
        dedupeKey: `close:${descriptor.ticket}:${data?.deal_ticket ?? data?.order_ticket ?? ''}`,
      });
    } catch {
      // Sound feedback must never disrupt close settlement.
    }

    // ... and give the result back to the caller.
    return data;

  // If any step threw an error ...
  } catch (error) {
    // Failure: write the "close ... failed" row into the Journal ...
    recordClosePositionJournalFailure(descriptor.ticket, error);

    // ... and pass the same error on to the caller.
    throw error;

  // End of `try / catch`.
  }

// End of `submitClosePositionRequest`.
};

// ---------------------------------------------------------------------------
// RE-EXPORTS - so the rest of the app can import everything from this file
// ---------------------------------------------------------------------------

// The data shapes from types.ts. (`export type` = types only, no code.)
export type {
  // Open trade record type.
  Position,

  // Closed trade history record type.
  ClosedPosition,

  // Close-position response payload type.
  ClosePositionResponse,

  // Modify-position request payload type.
  ModifyPositionPayload,

// Re-export from ./types.
} from './types';

// The data shapes from modifyPositionWire.ts.
export type {
  // Union of known backend error codes for SL/TP modification.
  KnownModifyPositionErrorCode,

  // Validated 200 acknowledgement shape for SL/TP modification.
  ModifyPositionAckWire,

  // Validated structured error shape for SL/TP modification.
  ModifyPositionErrorWire,

  // Strict request body shape (`{ price_sl?, price_tp? }`).
  ModifyPositionRequest,

  // Generic position type guaranteed to include `ticket`, `price_sl`, and `price_tp`.
  ReconciliablePosition,

// Re-export types from ./modifyPositionWire.
} from './modifyPositionWire';

// The functions and the error class from modifyPositionWire.ts.
export {
  // Error thrown when an SL/TP modification response is ambiguous and requires reconciliation.
  AmbiguousModifyPositionOutcomeError,

  // Validates and strips an SL/TP modification request object.
  normalizeModifyPositionRequest,

  // Validates a positive safe integer URL path segment (ticket or account login).
  normalizePositiveSafeIntegerPathSegment,

  // Normalizes a reconciled SL/TP value (`null`/`undefined`/`0` -> `0`).
  normalizeReconciledProtectionValue,

  // Strictly validates the HTTP 200 acknowledgement of an SL/TP modification.
  parseModifyPositionAck,

  // Safely parses a structured error body from a failed SL/TP modification.
  parseModifyPositionError,

// Re-export runtime values from ./modifyPositionWire.
} from './modifyPositionWire';

// ---------------------------------------------------------------------------
// positionsApi - THE PUBLIC ACTIONS
// ---------------------------------------------------------------------------

/**
 * The object that the rest of the app uses, for example:
 *   const openTrades = await positionsApi.getPositions(200074);
 */
// Public API facade for open positions, closed history, closing, and SL/TP modification.
export const positionsApi = {
  /**
   * Fetch ALL open positions for a trading account.
   *
   * GET /api/v2/positions/{login}
   *
   * The v3 gateway returns every open position as a bare array and ignores
   * paging parameters, so no query parameters are sent (a 50-row default used
   * to hide positions beyond the first page).
   *
   * Simple words: loads every open trade of the account with ONE request.
   * It is used for the normal refresh of the trade list (see
   * src/state/positionsState.ts and src/query/positions.ts).
   *
   * @param login   - The trading account login number (e.g. 200074)
   * @returns Array of open Position objects from the live trading server
   */
  // Fetches the complete unwrapped array of open positions for `login`.
  // (NOTE: Do not use the two forbidden paging words inside `getPositions` — checked by source test.)
  getPositions: async (login: number): Promise<Position[]> => {
    // The address, for example "/positions/200074".
    const url = `/positions/${login}`;

    // Debug line (printed only when debug logging is switched on).
    logPositionsApiDiagnostic('[PositionsAPI] GET', url);

    // Send the request and wait for the answer.
    const response = await apiClient(url);

    // Log the HTTP status code when diagnostics are enabled.
    logPositionsApiDiagnostic('[PositionsAPI] Response status:', response.status);

    // The server answered with an error status (not 200-299).
    if (!response.ok) {
      // Try to read the error details; use an empty object when that fails.
      const errorData = await response.json().catch(() => ({}));

      // Log the error payload when diagnostics are enabled (avoid eager JSON.stringify in prod).
      if (DEBUG_POSITIONS_API) {
        warnPositionsApiDiagnostic('[PositionsAPI] Error response:', JSON.stringify(errorData));
      }

      // Extra headers that are attached to the error.
      const headers: Record<string, string> = {};

      // 429 = too many requests: keep "retry-after" (how long to wait).
      if (response.status === 429) headers['retry-after'] = response.headers.get('retry-after') || '';

      // Stop with a trading error.
      throw createTradingApiError(response.status, errorData, headers);

    // End of error-status check.
    }

    // Read the answer body as JSON.
    const json = await response.json();

    // Log whether the parsed JSON is an array and its length when diagnostics are enabled.
    logPositionsApiDiagnostic('[PositionsAPI] Response type:', typeof json, Array.isArray(json) ? `array[${json.length}]` : 'not-array');

    // The authenticated gateway source contract is an authoritative unwrapped
    // array. Do not reinterpret an unknown object as an empty ledger because
    // that could erase valid positions and their chart lines.
    // (Simple words: the server must send a plain list. When it sends anything
    // else, we must NOT treat that as "no open trades", because the app would
    // then remove real trades and their lines on the chart.)
    if (Array.isArray(json)) return json;

    // Not a list: print the first 200 characters (debug only; avoid eager JSON.stringify in prod) ...
    if (DEBUG_POSITIONS_API) {
      warnPositionsApiDiagnostic('[PositionsAPI] Unexpected response shape:', JSON.stringify(json).slice(0, 200));
    }

    // ... and stop with an error. Status 502 is used here to say "the
    // server's answer was not valid".
    throw createTradingApiError(502, {
      // Machine-readable error code for an invalid upstream response shape.
      error: 'INVALID_RESPONSE',

      // Human-readable explanation.
      message: 'Positions endpoint returned an unexpected non-array response.',

    // End of 502 error details.
    });

  // End of `getPositions`.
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
  // Performs a strict fail-closed read of open positions for post-mutation reconciliation.
  getPositionsForReconciliation: async (
    // Trading account login number (number or numeric string).
    login: string | number,

    // Optional abort signal and timeout budget for the reconciliation request.
    requestOptions: Readonly<{ signal?: AbortSignal; timeoutMs?: number }> = {},

  // Resolves to the verified array of open `Position` records.
  ): Promise<Position[]> => {
    // Check the account number (this throws for "", "0", "abc" ...).
    const normalizedLogin = normalizePositiveSafeIntegerPathSegment(login, 'Account login');

    // Send GET /positions/<login> and ask for a JSON answer.
    const response = await apiClient(`/positions/${normalizedLogin.path}`, {
      // HTTP method is GET.
      method: 'GET',

      // Lets the caller cancel the request.
      signal: requestOptions.signal,

      // How long to wait for the answer.
      timeoutMs: requestOptions.timeoutMs,

      // "Please answer in JSON."
      headers: { accept: 'application/json' },

    // End of `apiClient` call.
    });

    // An error status: build and throw a trading error (as in getPositions).
    if (!response.ok) {
      // Try parsing the JSON error body, or fall back to `{}`.
      const errorData = await response.json().catch(() => ({}));

      // Extra headers to attach to the trading error.
      const headers: Record<string, string> = {};

      // 429 = too many requests: keep "retry-after" (how long to wait).
      if (response.status === 429) headers['retry-after'] = response.headers.get('retry-after') || '';

      // Throw the standardized `TradingApiError`.
      throw createTradingApiError(response.status, errorData, headers);

    // End of error-status check.
    }

    // Read the answer body as JSON.
    let data: unknown;

    // Parse JSON inside `try / catch` so invalid JSON fails closed with `AmbiguousModifyPositionOutcomeError`.
    try {
      // Parse the HTTP response body as JSON.
      data = await response.json();

    // If the body is not valid JSON ...
    } catch {
      // The body is not valid JSON, so the real list is unknown: unclear result.
      throw new AmbiguousModifyPositionOutcomeError(
        // Error message explaining why reconciliation failed.
        'Positions reconciliation returned an unreadable JSON body.',

        // Attach the HTTP status code.
        response.status,

      // End of `AmbiguousModifyPositionOutcomeError`.
      );

    // End of JSON parse `try / catch`.
    }

    // The body must be a plain list. Anything else is an unclear result.
    if (!Array.isArray(data)) {
      // Fail closed if the gateway returned a wrapper object instead of a bare array.
      throw new AmbiguousModifyPositionOutcomeError(
        // Error message explaining the unexpected non-array body.
        'Positions reconciliation returned an unexpected wrapped response.',

        // Attach the HTTP status code.
        response.status,

      // End of `AmbiguousModifyPositionOutcomeError`.
      );

    // End of array check.
    }

    // A valid list of open trades.
    return data as Position[];

  // End of `getPositionsForReconciliation`.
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
  // Expose `getPositionHistory` from `./closedHistory`.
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
  // Closes the entire position for `ticketId`.
  closePosition: async (ticketId: string | number): Promise<ClosePositionResponse> =>
    // Build a full-close payload and submit it through the shared close pipeline.
    submitClosePositionRequest(ticketId, buildFullClosePositionRequestPayload()),

  /**
   * Partial close is intentionally a separate method so the wire body contains
   * volume only and can never be combined with the full-close mode.
   *
   * Simple words: closes only a PART of a trade, for example 0.01 lot of a
   * 0.05 lot trade. `volume` may be a number (0.01) or a text ("0.01").
   * An invalid volume throws an error; it never turns into a full close.
   */
  // Closes `volume` lots of the open position identified by `ticketId`.
  closePositionPartial: async (
    // Broker ticket of the position to partially close.
    ticketId: string | number,

    // Lot size to close (positive number or decimal string).
    volume: ClosePositionVolume,

    // Optional baseline snapshot (`volume`, `stateVersion`) for 202 reconciliation.
    baseline?: Readonly<{ volume?: number; stateVersion?: number }>,

  // Resolves to the normalized `ClosePositionResponse`.
  ): Promise<ClosePositionResponse> =>
    // Build a partial-close payload with `volume` and submit it through the shared close pipeline.
    submitClosePositionRequest(ticketId, buildPartialClosePositionRequestPayload(volume), baseline),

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
  // Modifies Stop Loss and/or Take Profit on open position `ticketId`.
  modifyPosition: async (
    // Broker ticket of the open position to modify.
    ticketId: string | number,

    // Requested `price_sl` and/or `price_tp` changes (`0` or `null` clears the level).
    payload: ModifyPositionPayload,

    // Required `expectedSymbol` plus optional abort signal, timeout, and metadata callback.
    requestOptions: Readonly<{
      // The trade's symbol; the server's answer must match it.
      expectedSymbol: string;

      // Lets the caller cancel the request.
      signal?: AbortSignal;

      // How long to wait for the answer.
      timeoutMs?: number;

      // An optional function that receives facts about the answer (for logs).
      onResponseMetadata?: (metadata: Readonly<{
        // The HTTP status.
        status: number;

        // The server's id for this request ("x-request-id").
        requestId?: string;

        // How long the server worked ("server-timing").
        serverTiming?: string;
      }>) => void;
    }>,

  // Resolves to the validated `ModifyPositionAckWire` acknowledgement.
  ): Promise<ModifyPositionAckWire> => {
    assertLiveOrdersAllowed('positions:modifyPosition');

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

    // Execute the transport request and validate the response inside `try / catch`.
    try {
      // ----- The flags for the binary fast lane -----
      // Each flag is one "switch" (one bit) inside a single number.
      // `|=` switches one more bit on and keeps the others as they are.
      let modifyFlags = 0;

      // price_sl was sent as null or 0: switch on "remove the Stop Loss".
      if (
        // `price_sl` was explicitly included in the request ...
        Object.prototype.hasOwnProperty.call(normalizedPayload, 'price_sl') &&
        // ... and its value is `null` or `0` (clear SL).
        (normalizedPayload.price_sl === null || normalizedPayload.price_sl === 0)
      ) {
        // Turn on the `BIN_FLAG_CLEAR_SL` bit.
        modifyFlags |= BIN_FLAG_CLEAR_SL;

      // End of clear-SL flag check.
      }

      // price_tp was sent as null or 0: switch on "remove the Take Profit".
      if (
        // `price_tp` was explicitly included in the request ...
        Object.prototype.hasOwnProperty.call(normalizedPayload, 'price_tp') &&
        // ... and its value is `null` or `0` (clear TP).
        (normalizedPayload.price_tp === null || normalizedPayload.price_tp === 0)
      ) {
        // Turn on the `BIN_FLAG_CLEAR_TP` bit.
        modifyFlags |= BIN_FLAG_CLEAR_TP;

      // End of clear-TP flag check.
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
            // Binary action code for modifying SL/TP on a position.
            action: BIN_ACTION_MODIFY_POSITION,

            // Bitmask indicating which levels (SL/TP) are being cleared.
            flags: modifyFlags,

            // The account login (0 when unknown).
            login: activeModifyOwner?.accountLogin ?? 0,

            // The numeric trade ticket to modify.
            ticket: normalizedTicket.numeric,

            // The new Stop Loss (0 = none or not sent).
            sl: normalizedPayload.price_sl ?? 0,

            // The new Take Profit (0 = none or not sent).
            tp: normalizedPayload.price_tp ?? 0,

            // The trade's symbol.
            symbol: requestOptions.expectedSymbol,
          },
          {
            // Lets the caller cancel.
            signal: requestOptions.signal,

            // How long to wait.
            timeoutMs: requestOptions.timeoutMs,

            // Never blindly resubmit a dispatched non-idempotent PUT across fallback transports.
            allowAmbiguousFallback: false,

            // What we sent, so that the fast lane can build its answer in the
            // same shape as the normal server answer.
            expectedModifyEcho: normalizedPayload,
          },
        )) ??
        // The HTTPS request. Note: no comment may sit between the `apiClient` line
        // and its `method: 'PUT'` line, nor between `replayAfterAuthRefresh: false, }));`
        // and `recordModifyPositionGatewayLatency(...)` (source tests check both).
        (await apiClient(`/positions/${normalizedTicket.path}`, {
          method: 'PUT',
          headers: {
            // "Please answer in JSON."
            accept: 'application/json',

            // "The body is JSON."
            'Content-Type': 'application/json',
          },

          // The clean SL/TP values as JSON text.
          body: JSON.stringify(normalizedPayload),

          // Lets the caller cancel.
          signal: requestOptions.signal,

          // How long to wait.
          timeoutMs: requestOptions.timeoutMs,

          // When the login has expired (401), renew the login but do NOT send
          // this change again by itself: the server has no duplicate
          // protection for it, so the 401 answer is handed back instead.
          replayAfterAuthRefresh: false,
        }));

      recordModifyPositionGatewayLatency(normalizedTicket.path, getApiLatencyNow() - sentAtMs); // Stop the stopwatch; save the time for the Journal's LATENCY column.

      // Pass facts about the answer to the caller, when it asked for them.
      try {
        // The server's id for this request (`x-request-id`), trimmed if present.
        const requestId = response.headers.get('x-request-id')?.trim();

        // The server's timing header (`server-timing`), trimmed if present.
        const serverTiming = response.headers.get('server-timing')?.trim();

        // `?.(` calls the function only when the caller gave one.
        requestOptions.onResponseMetadata?.(Object.freeze({
          // HTTP response status code.
          status: response.status,

          // Include `requestId` only when non-empty.
          ...(requestId ? { requestId } : {}),

          // Include `serverTiming` only when non-empty.
          ...(serverTiming ? { serverTiming } : {}),

        // End of frozen metadata object.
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
          // Create an `AmbiguousModifyPositionOutcomeError` for unexpected 2xx statuses.
          const error = new AmbiguousModifyPositionOutcomeError(
            // Explain which HTTP status arrived.
            `Modify Position returned ambiguous HTTP ${response.status}.`,

            // Attach the HTTP status code.
            response.status,

          // End of `AmbiguousModifyPositionOutcomeError`.
          );

          // Mark that the failure row is being recorded now.
          failureRecorded = true;

          // Write the "modify ... failed" row to the Journal.
          recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);

          // Throw the ambiguous-outcome error so the coordinator reconciles.
          throw error;

        // End of unexpected-2xx branch.
        }

        // A real error code (400, 404, 429, 503 ...): read the details and
        // build a normal trading error.
        const errorData = await response.json().catch(() => ({}));

        // Extra headers to attach to the trading error.
        const headers: Record<string, string> = {};

        // 429 = too many requests: keep "retry-after" (how long to wait).
        if (response.status === 429) headers['retry-after'] = response.headers.get('retry-after') || '';

        // Build the standardized `TradingApiError`.
        const error = createTradingApiError(response.status, errorData, headers);

        // Mark that the failure row is being recorded now.
        failureRecorded = true;

        // Write the "modify ... failed" row to the Journal.
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);

        // Throw the trading error.
        throw error;

      // End of non-200 handling.
      }

      // ----- The answer is 200: read the body -----
      let data: unknown;

      // Parse the HTTP 200 JSON body inside `try / catch`.
      try {
        // Parse the response JSON.
        data = await response.json();

      // If the HTTP 200 body is not valid JSON ...
      } catch {
        // A 200 answer whose body cannot be read: an "unclear result" error.
        const error = new AmbiguousModifyPositionOutcomeError(
          // Explain that the HTTP 200 body could not be parsed as JSON.
          'Modify Position returned an unreadable HTTP 200 body.',

          // Attach HTTP status 200.
          response.status,

        // End of `AmbiguousModifyPositionOutcomeError`.
        );

        // Mark that the failure row is being recorded now.
        failureRecorded = true;

        // Write the "modify ... failed" row to the Journal.
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);

        // Throw the ambiguous-outcome error.
        throw error;

      // End of JSON parse `try / catch`.
      }

      // ----- Check the "OK, changed" answer very strictly -----
      let acknowledgement: ModifyPositionAckWire;

      // Validate the parsed acknowledgement against the submitted ticket, symbol, and SL/TP fields.
      try {
        // Run strict acknowledgement validation (`parseModifyPositionAck`).
        acknowledgement = parseModifyPositionAck(data, {
          // The ticket we sent.
          ticket: normalizedTicket.path,

          // The trade's symbol.
          symbol: requestOptions.expectedSymbol,

          // The SL/TP values we sent.
          request: normalizedPayload,

        // End of `parseModifyPositionAck`.
        });

      // If the acknowledgement fails any strict check ...
      } catch (error) {
        // The answer does not match what we sent: mark failure recorded ...
        failureRecorded = true;

        // ... write the "modify ... failed" row to the Journal ...
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);

        // ... and rethrow the error so the coordinator reconciles.
        throw error;

      // End of acknowledgement validation `try / catch`.
      }

      // Success: Journal row "position ... modified", then give back the answer.
      recordModifyPositionJournalSuccess(normalizedTicket.path, normalizedPayload, acknowledgement);

      // Return the verified acknowledgement to the caller.
      return acknowledgement;

    // Catch any error from transport, parsing, or validation.
    } catch (error) {
      // Any error that has no Journal row yet (for example a network failure
      // or a cancelled request) gets its failure row here.
      if (!failureRecorded) {
        // Record the failure in the Journal once.
        recordModifyPositionJournalFailure(normalizedTicket.path, normalizedPayload, error);

      // End of `!failureRecorded` check.
      }

      // Pass the error on to the caller.
      throw error;

    // End of outer `try / catch`.
    }

  // End of `modifyPosition`.
  },

  /**
   * Close two opposite positions on the same hedged symbol (`POST /positions/close-by`).
   */
  closeBy: async (
    payload: CloseByPayload,
    options?: { signal?: AbortSignal },
  ): Promise<CloseByResponse> => executeCloseBy(payload, options),

  /**
   * Close all opposite position pairs on a symbol (`POST /positions/close-by-multiple`).
   */
  closeByMultiple: async (
    payload: CloseByMultiplePayload,
    options?: { signal?: AbortSignal },
  ): Promise<CloseByMultipleResponse> => executeCloseByMultiple(payload, options),

// End of `positionsApi`.
};

// =================================================================================================
// FILE: placeMarketOrder.ts
//
// WHAT THIS FILE DOES (in simple words)
// It places a MARKET order: buy or sell right now, at the current price. It runs when the user
// places a market order, for example by tapping BUY or SELL on the chart or in the order ticket.
//
// THE MAIN STEPS
//   1. Check the order and the session: somebody is logged in, the order is for that account, the
//      tap ID is valid, and Stop Loss / Take Profit are allowed for this broker.
//   2. Build the request body with exact values (volume and prices as decimal text, the symbol at
//      most 20 bytes).
//   3. Send it. The fast binary TCP connection is tried first; when it is not available, the normal
//      HTTPS request (POST /orders) is used.
//   4. If the server does not know the symbol spelling, try another spelling of the SAME
//      instrument.
//   5. Read the answer: 200 = filled. 202 = accepted, so poll until it is final (see
//      orderCommands.ts).
//   6. Fill in fields that are missing in the answer, write the journal rows, and show a confirmed
//      new position at once.
//   7. In the background, read the real positions list again ("reconciliation"), so the screen
//      matches the broker exactly.
//
// IMPORTANT SAFETY RULES
//   - One tap = one request ID ("client_order_id"). A repeat of the same request keeps its ID, so
//     the server never executes it twice. A different body (another symbol spelling) gets a new ID.
//   - If the user switches account or logs out while the order is running, the order stops with
//     StaleBrokerSessionError and never touches the new account.
//   - An order whose result is unknown (for example the network broke) is NEVER sent again
//     automatically, because it may already have been executed.
//
// NOTE FOR THE FUTURE
// Several test files read THIS file as plain text and search for exact pieces of code (see
// placeMarketOrder.test.ts). Comments are part of that text, so do not write code examples inside
// comments here (for example a function name directly followed by an opening bracket), or those
// tests can break.
// =================================================================================================

/**
 * Place a market order on the trading server.
 *
 * POST /api/v2/orders (backend contract v3, sections 6.0 and 6.1)
 *
 * - Idempotency is the body field `client_order_id` (`order-<uuidv4>`).
 *   The `Idempotency-Key` header is ignored by the gateway and is kept only
 *   as a harmless mirror of the same id.
 * - The server can hold the request for up to 25 s, so the HTTP budget is
 *   MARKET_ORDER_HTTP_TIMEOUT_MS (>= 30 s).
 * - 200 is always a fill ({order_ticket, position_ticket, price, status:
 *   "filled", action}). A 200 never means "rejected"; rejections are 4xx/5xx
 *   `{"error","message"}` envelopes (including a generic ORDER_REJECTED).
 * - 202 `order_accepted` is confirmed by polling /order-commands; if it is
 *   not final within 30 s the caller gets "Confirmation Pending" and the
 *   captured-owner reconciliation below re-reads GET /positions/{login}.
 */
// apiClient sends a normal HTTPS request to the trading server. It adds the server address and the
// login token for us.
import { apiClient } from '../apiClient';
import { assertLiveOrdersAllowed } from '../../features/bar-replay/liveOrderGuard';

// The fast binary TCP order connection: the action number for "place market order", the numbers for
// buy / sell and for "market", and the function that sends the order and returns an HTTP-like
// answer (or null when the fast connection is not available).
import {
  // Binary TCP action code for placing a market order.
  BIN_ACTION_PLACE_MARKET,

  // Binary TCP side code for a buy order.
  BIN_SIDE_BUY,

  // Binary TCP side code for a sell order.
  BIN_SIDE_SELL,

  // Binary TCP subtype code for market execution.
  BIN_SUBTYPE_MARKET,

  // Maps a decoded 0x39 response directly into the JSON body shape without wrapping in Response.
  buildBinaryOrderResponseBody,

  // Validates whether optional comment / trailing extras fit in Binary TCP `0x38` TLV tags.
  canEncodeBinaryOrderComment,
  canEncodeBinaryOrderTrailing,

  // Sends a binary TCP order frame and wraps the reply as an HTTP `Response` (or null).
  executeBinaryOrderAsHttpResponse,

  // Executes a direct 0x38 -> 0x39 Binary TCP order over persistent WS / local HTTP bridge.
  executeBinaryOrderFast,

  // Maps 0x39 status codes to REST HTTP status codes.
  resolveBinaryOrderHttpStatus,
} from '../binaryTcpOrderClient';

// The error used when the login session changed.
import { StaleBrokerSessionError } from '../brokerApi';

// Checks that the side is "buy" or "sell".
import { assertTradeSide } from '../../domain/tradeSide';

// Error helpers: build the normal app error, read its code, and the error class itself.
import { createTradingApiError, getTradingErrorCode, TradingApiError } from '../tradingErrors';

// Polling helpers for "202 accepted" answers (see orderCommands.ts).
import {
  // Converts a final `/order-commands` rejection into a `TradingApiError`.
  createOrderCommandRejectedError,

  // Builds the 30-second timeout "Confirmation Pending" error.
  createOrderConfirmationPendingError,

  // Checks whether a response is a `202 order_accepted` acknowledgement.
  isOrderAcceptedResponse,

  // Polls `/order-commands/{client_order_id}` until filled, rejected, or timed out.
  pollOrderCommand,
} from './orderCommands';

// Journal helpers: write the "trade started", "filled" and "failed" rows, record the server
// round-trip time, and watch for the server's realtime "order executed" event.
import {
  // Records the gateway HTTP/TCP round-trip duration in the Terminal Journal.
  recordMarketOrderGatewayLatency,

  // Writes a failed market-order entry to the Terminal Journal.
  recordMarketOrderJournalFailure,

  // Writes an initial market-order request entry to the Terminal Journal.
  recordMarketOrderJournalRequest,

  // Writes a filled market-order entry to the Terminal Journal.
  recordMarketOrderJournalSuccess,

  // Subscribes to the realtime WebSocket execution event for this `client_order_id`.
  watchMarketOrderExecution,
} from '../../state/terminalJournalState';

// Session helpers: take a snapshot ("owner stamp") of the logged-in session, check that this exact
// session is still active, and the type of the snapshot.
import {
  // Captures an immutable snapshot of the active broker session.
  captureActiveBrokerSessionOwnerStamp,

  // Verifies that the captured session snapshot is still current.
  isActiveBrokerSessionOwnerStampCurrent,

  // Type of the immutable broker session snapshot.
  type ActiveBrokerSessionOwnerStamp,
} from '../../state/activeBrokerSession';

// The app's store of open positions.
import { usePositionsState } from '../../state/positionsState';

// A clock for timing requests, and the function that records how long a request took.
import { getApiLatencyNow, recordApiLatency } from '../../utils/apiLatency';

// Gives the moment the user tapped BUY / SELL (the screen saves it at the tap).
import { takeTradeIntentStartedAt } from '../../utils/tradeIntent';

// Stores one timing sample (tap -> final result) for the diagnostics.
import { recordOrderLatencySample, type OrderTerminalStatus } from '../../state/orderLatencyTelemetry';

// Builds a key that tells which session a journal row belongs to.
import { buildJournalSessionScopeKey } from '../../state/journalSessionScope';

// Find the broker's exact symbol spelling: from the network, or only from memory.
import { resolveBrokerSymbol, resolveBrokerSymbolFromCache } from './symbolResolver';

// Build the list of symbol spellings to try, and the key used to remember the accepted spelling.
import { buildMarketOrderSymbolCandidates, getAcceptedSymbolCacheKey } from './placeMarketOrderCandidates';

// The request and answer types of a market order.
import type { PlaceOrderPayload, PlaceOrderResponse } from './types';

// Fill-policy normalization and binary protocol codes (`FOK`, `IOC`, `RETURN`, `BOC`).
import {
  normalizeOrderFillPolicy,
  ORDER_FILL_POLICY_CODES,
} from '../../features/trade/fillPolicy';

// Hides private values (such as tokens) before something is written to the log.
import { redactDiagnosticValue } from '../../utils/securityRedaction';

// Stops the order when it sets Stop Loss / Take Profit (or a trailing stop) but this broker does
// not allow that.
import { assertActiveMarketProtectionAllowed } from '../sltpCapabilityGuard';

// Creates a new request ID ("ord-" + a random UUID), and checks the shape of a request ID.
import { createMarketOrderClientOrderId, isValidClientOrderId } from '../tradeIdempotency';

// The positions API; used to read the real positions list.
import { positionsApi } from '../positions';

// Starts a "positions barrier": while it is held, an unrelated positions refresh that started
// earlier cannot overwrite the list.
import { beginProtectedPositionsMutation } from '../../state/positionsMutationBarrier';

// Reads the positions list until it agrees with the order result (see
// marketPositionReconciliation.ts).
import { reconcileMarketOrderPositions } from './marketPositionReconciliation';

// Turns a confirmed "opened" fill into a position row (see confirmedPositionFill.ts).
import { confirmedPositionFill } from './confirmedPositionFill';

// The registry that merges duplicate deliveries of the same tap, and its key builder (see
// marketOrderInFlight.ts).
import { marketOrderRequests, marketOrderRequestKey } from './marketOrderInFlight';

// Cross-platform trade execution sound confirmation (Android, iOS, Web).
import { playTradeSound } from '../../services/tradeSoundEngine';

// Groups the positions reads of many fast orders into one (see
// marketOrderReconciliationCoordinator.ts).
import {
  beginCoalescedMarketOrderReconciliation,
  resetMarketOrderReconciliationCoordinatorForTests,
} from './marketOrderReconciliationCoordinator';

// Remembers which symbol spelling the server accepted last time. Map: session + symbol key ->
// accepted spelling.
const acceptedOrderSymbolCache = new Map<string, string>();

// The time limit for one order request: 35 seconds. The server may hold an order up to 25 seconds
// before it answers.
/** Contract 6.1: at least 30 s; the gateway may wait 25 s for the fill. */
export const MARKET_ORDER_HTTP_TIMEOUT_MS = 35_000;

// Extra log lines are written only when the chart-trade debug setting (it is read just below) is
// "true".
const ORDER_DIAGNOSTICS_ENABLED =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_CHART_TRADE === 'true';

// Writes a log line (with private values hidden), but only when diagnostics are switched on.
const logOrderDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (ORDER_DIAGNOSTICS_ENABLED) {
    console.log(...args.map(redactDiagnosticValue));
  }
};

// The same, used for warnings.
const warnOrderDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (ORDER_DIAGNOSTICS_ENABLED) {
    console.log(...args.map(redactDiagnosticValue));
  }
};

// Turns a volume or price into exact decimal text, for example 0.01 -> "0.01". It must be a number
// above 0 with at most 8 decimals; otherwise it throws an "invalid input" error.
const toCanonicalDecimalString = (
  value: number | string,
  label: string,
): string => {
  // Text is trimmed and turned into a number.
  const numeric = typeof value === 'number' ? value : Number(value.trim());

  // Not a real number, zero or negative: invalid.
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: `${label} must be a positive decimal.`,
    });
  }

  // Write it with 8 decimals and remove the zeros at the end.
  const normalized = numeric.toFixed(8).replace(/(?:\.0+|(\.\d+?)0+)$/, '$1');

  // If that text is not exactly the same number, it had more than 8 decimals: invalid.
  if (!normalized || Number(normalized) !== numeric) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: `${label} supports at most 8 fractional digits.`,
    });
  }

  return normalized;
};

// Helper: does the object really have this field (even when its value is undefined)?
const hasOwn = (value: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

// Helper: counts the BYTES a text needs in UTF-8 (the server limits are in bytes, not letters).
// Normal letters need 1 byte; other characters need 2, 3 or 4 bytes.
const utf8ByteLength = (value: string): number => {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    bytes += codePoint <= 0x7f
      ? 1
      : codePoint <= 0x7ff
        ? 2
        : codePoint <= 0xffff
          ? 3
          : 4;
  }

  return bytes;
};

// Cleans one symbol spelling: spaces around it are removed (the letter case is kept), it must not
// be empty, and it must be at most 20 bytes.
const normalizeMarketOrderSymbol = (value: unknown): string => {
  const symbol = String(value ?? '').trim();
  if (!symbol) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: 'Order symbol is required.',
    });
  }

  if (utf8ByteLength(symbol) > 20) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: 'Order symbol must not exceed 20 bytes.',
    });
  }

  return symbol;
};

// -------------------------------------------------------------------------------------------------
// Request IDs
// -------------------------------------------------------------------------------------------------
// Creates the request-ID picker for ONE tap. Simple rules:
//   - the same body -> the same ID (the server recognises a retry and does not execute it twice),
//   - a different body -> a new ID,
//   - the first body uses the tap ID from the screen, when there is one.
/**
 * One `client_order_id` per distinct wire body, for the lifetime of ONE user
 * action (one placeMarketOrder call).
 *
 * - Identical body (an exact retry of the same user action, including the
 *   brokerApi replay after a 401 refresh, which resends these exact bytes)
 *   => the SAME id, so the gateway deduplicates it.
 * - Different body (the symbol-candidate retry sends another symbol) => a NEW
 *   id. Reusing the id with a different body would be rejected with
 *   409 IDEMPOTENCY_CONFLICT. A candidate retry only happens after the server
 *   answered with a symbol/market-data miss, i.e. nothing was executed.
 * - A new tap is a new user action and always gets a new id.
 */
const createPayloadBoundClientOrderIdResolver = (frontendIntentId?: string) => {
  // Map: exact body text -> request ID.
  const idsBySerializedBody = new Map<string, string>();

  return (serializedBody: string): string => {
    // This exact body already has an ID: reuse it.
    const existing = idsBySerializedBody.get(serializedBody);
    if (existing) return existing;

    // A new body: the first one gets the tap ID (if given); every other body gets a new random ID.
    const created = idsBySerializedBody.size === 0 && frontendIntentId
      ? frontendIntentId
      : createMarketOrderClientOrderId();

    // Remember it and return it.
    idsBySerializedBody.set(serializedBody, created);

    return created;
  };
};

// Small notes about the last send, used for the timing sample: the request ID and the symbol that
// were sent.
type MarketOrderAttemptTrace = {
  /** client_order_id of the latest attempt sent (the accepted one on success). */
  clientOrderId?: string;
  symbol?: string;

  /** Backend-measured execution latency in ms (`0x39.execMicros / 1000` or server header/body), when reported. */
  backendLatencyMs?: number;
};

const toPositiveFiniteLatencyNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(num) && num > 0 ? num : undefined;
};

const parseServerTimingDurMs = (headerValue: string | null | undefined): number | undefined => {
  if (!headerValue) return undefined;
  const match = headerValue.match(/(?:^|[;,\s])dur=([0-9]+(?:\.[0-9]+)?)/i);
  if (!match) return undefined;

  return toPositiveFiniteLatencyNumber(match[1]);
};

const extractBackendLatencyMs = (
  headers: Headers | null | undefined,
  body: any,
  binaryExecMicros?: number,
): number | undefined => {
  const safeMicros = toPositiveFiniteLatencyNumber(binaryExecMicros);
  if (safeMicros !== undefined) {
    return Number((safeMicros / 1000).toFixed(3));
  }

  if (headers && typeof headers.get === 'function') {
    const serverTimingMs = parseServerTimingDurMs(headers.get('server-timing'));
    if (serverTimingMs !== undefined) return serverTimingMs;
    const headerMicros = toPositiveFiniteLatencyNumber(headers.get('x-exec-micros'));
    if (headerMicros !== undefined) return Number((headerMicros / 1000).toFixed(3));
    const headerMs =
      toPositiveFiniteLatencyNumber(headers.get('x-execution-time-ms')) ??
      toPositiveFiniteLatencyNumber(headers.get('x-latency-ms'));

    if (headerMs !== undefined) return headerMs;
  }

  if (body && typeof body === 'object') {
    const bodyMicros =
      toPositiveFiniteLatencyNumber(body.exec_micros) ??
      toPositiveFiniteLatencyNumber(body.execution_micros);

    if (bodyMicros !== undefined) return Number((bodyMicros / 1000).toFixed(3));
    const bodyMs =
      toPositiveFiniteLatencyNumber(body.exec_ms) ??
      toPositiveFiniteLatencyNumber(body.execution_time_ms) ??
      toPositiveFiniteLatencyNumber(body.backend_latency_ms) ??
      toPositiveFiniteLatencyNumber(body.latency_ms);

    if (bodyMs !== undefined) return bodyMs;
  }

  return undefined;
};

// -------------------------------------------------------------------------------------------------
// The main work: one market order
// -------------------------------------------------------------------------------------------------
// Places one market order and returns the server's fill. "payload" is the order from the screen;
// "trace" collects notes for the timing sample.
const placeMarketOrderAttempt = async (
  payload: PlaceOrderPayload,
  trace: MarketOrderAttemptTrace,
): Promise<PlaceOrderResponse> => {
  assertLiveOrdersAllowed('orders:placeMarketOrder');

  // STEP 1: take a snapshot of who is logged in. Stop when nobody is.
  const initialOwner = captureActiveBrokerSessionOwnerStamp();
  if (!initialOwner) throw new StaleBrokerSessionError();

  // The session snapshot that this order belongs to.
  let owner: ActiveBrokerSessionOwnerStamp = initialOwner;

  // A tap ID, when given, must have a valid request-ID shape.
  if (payload.frontendIntentId !== undefined && !isValidClientOrderId(payload.frontendIntentId)) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: 'Order click identity is invalid.',
    });
  }

  // Stop when Stop Loss / Take Profit (or a trailing stop) is set but not allowed for this broker.
  // This happens BEFORE anything is built or sent.
  assertActiveMarketProtectionAllowed(payload as unknown as Record<string, unknown>);

  // The session label (used for the symbol memory).
  const cacheNamespace = owner.cacheNamespace;

  // Helper: throw an error when the logged-in session is not exactly the same as this order's
  // session.
  const assertOrderSessionCurrent = () => {
    if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
      throw new StaleBrokerSessionError();
    }
  };

  // Helper used after the answer arrives. The login tokens may have been refreshed during the
  // request. That is fine ONLY when broker, account, server address, session label and session
  // number are all unchanged; then the new snapshot is used. Anything else means the user switched
  // account or logged in again, so stop.
  const adoptCurrentCredentialOwner = () => {
    const currentOwner = captureActiveBrokerSessionOwnerStamp();
    if (
      !currentOwner ||
      currentOwner.brokerId !== owner.brokerId ||
      currentOwner.accountLogin !== owner.accountLogin ||
      currentOwner.apiBase !== owner.apiBase ||
      currentOwner.cacheNamespace !== owner.cacheNamespace ||
      currentOwner.sessionEpoch !== owner.sessionEpoch
    ) {
      throw new StaleBrokerSessionError();
    }

    // brokerApi may causally rotate credentials during preflight refresh. Its
    // bound response reader already rejects unrelated/stale response owners,
    // so adopting the still-current same-session owner is safe here.
    owner = currentOwner;
  };

  // The gateway's canonical market-order field is `account_login`. Keep the
  // caller-facing value flexible for persisted sessions, but put an integer on
  // the wire and never send both account aliases.
  // Take the account number out of the order. It may come as text or as a number; it is turned into
  // a whole number.
  const { account_login, ...rest } = payload;
  const loginInt =
    typeof account_login === 'string' ? Number(account_login.trim()) : account_login;

  // It must be a whole number above 0...
  if (!Number.isSafeInteger(loginInt) || loginInt <= 0) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: 'A valid trading account login is required to place an order.',
    });
  }

  // ...and it must be the account of the logged-in session; otherwise the order is refused (403).
  if (String(loginInt) !== owner.accountLogin) {
    throw createTradingApiError(403, {
      error: 'BROKER_REQUIRED',
      message: 'Order account does not match the active broker session.',
    });
  }

  // Symbol routing must stay out of the tap-to-POST critical path. The first
  // attempt uses already-known local data. A network /instruments lookup is
  // only performed after the server reports a market-data/symbol miss.
  // The symbol from the screen, cleaned. No network lookup happens here, so the tap is not slowed
  // down.
  const callerSymbol = normalizeMarketOrderSymbol(payload.symbol);

  // Remove broker_id from the body. The server resolves broker context from
  // the JWT claim; apiClient owns token refresh and broker-context recovery.
  // Drop the broker field: the server knows the broker from the login token.
  const { broker_id: _ignored, ...restWithoutBroker } = rest;

  // STEP 2: build the request body. The side must be "buy" or "sell".
  const requestedSide = assertTradeSide(restWithoutBroker.side);

  // The body fields: account number, symbol, side, volume as exact decimal text, and the order type
  // "market".
  const orderBody: Record<string, unknown> = {
    account_login: loginInt,
    symbol: callerSymbol,
    side: requestedSide,
    volume: toCanonicalDecimalString(restWithoutBroker.volume, 'Order volume'),
    type: 'market',
  };

  // Caller-facing legacy names are translated into the gateway's one
  // canonical field family. The API-level capability guard above prevents
  // these fields from reaching transport while the broker runtime is locked.
  // Stop Loss and Take Profit. The screen may use the official names ("sl", "tp") or the older
  // names ("price_sl", "price_tp"); the body always uses the official names.
  for (const family of [
    ['sl', 'price_sl', 'Stop Loss'],
    ['tp', 'price_tp', 'Take Profit'],
  ] as const) {
    // The official name, the older name, and the label for error messages.
    const [canonicalKey, legacyKey, label] = family;

    // Giving both names at once is an error.
    if (hasOwn(restWithoutBroker, canonicalKey) && hasOwn(restWithoutBroker, legacyKey)) {
      throw createTradingApiError(400, {
        error: 'INVALID_INPUT',
        message: `Use only the canonical market ${label} field.`,
      });
    }

    // Was the official name used?
    const usesCanonical = hasOwn(restWithoutBroker, canonicalKey);

    // Take the value that was given.
    const value = usesCanonical
      ? restWithoutBroker[canonicalKey]
      : restWithoutBroker[legacyKey];

    // Not given (or null): skip it.
    if (value === undefined || value === null) continue;

    // 0 in an OLDER name means "not set", so it is skipped. 0 in an official name is NOT skipped;
    // it fails below as invalid input.
    // Compatibility-only price_sl/price_tp historically use literal zero as
    // "unset". Canonical sl/tp zero is submitted input and remains invalid.
    if (!usesCanonical && Number(value) === 0) continue;

    // Send the value as exact decimal text under the official name.
    orderBody[canonicalKey] = toCanonicalDecimalString(
      value as number | string,
      label,
    );
  }

  // `fill_mode` is ignored by the gateway (contract 6.1) and is never sent.
  // Canonical execution / fill policy (`FOK`, `IOC`, `RETURN`, `BOC`).
  const rawExecutionPolicy = restWithoutBroker.execution_policy ?? restWithoutBroker.fill_policy;
  const normalizedExecutionPolicy =
    rawExecutionPolicy !== undefined && rawExecutionPolicy !== null && String(rawExecutionPolicy).trim() !== ''
      ? normalizeOrderFillPolicy(rawExecutionPolicy)
      : null;

  if (rawExecutionPolicy !== undefined && rawExecutionPolicy !== null && String(rawExecutionPolicy).trim() !== '' && !normalizedExecutionPolicy) {
    throw createTradingApiError(400, {
      error: 'UNSUPPORTED_EXECUTION_POLICY',
      message: 'Market execution_policy must be FOK, IOC, RETURN, or BOC.',
    });
  }

  if (normalizedExecutionPolicy) {
    orderBody.execution_policy = normalizedExecutionPolicy;
  }

  // An optional comment, at most 1024 bytes.
  if (typeof restWithoutBroker.comment === 'string' && restWithoutBroker.comment.length > 0) {
    if (utf8ByteLength(restWithoutBroker.comment) > 1024) {
      throw createTradingApiError(400, {
        error: 'INVALID_INPUT',
        message: 'Order comment must not exceed 1024 bytes.',
      });
    }

    orderBody.comment = restWithoutBroker.comment;
  }

  // An optional trailing stop distance and trailing step, sent only when above 0.
  if (typeof restWithoutBroker.trailing_stop === 'number' && restWithoutBroker.trailing_stop > 0) {
    orderBody.trailing_stop = restWithoutBroker.trailing_stop;
  }

  if (typeof restWithoutBroker.trailing_step === 'number' && restWithoutBroker.trailing_step > 0) {
    orderBody.trailing_step = restWithoutBroker.trailing_step;
  }

  // The robot number field ("magic") is never sent, because the server refuses it.
  // `magic` is intentionally never copied. The trader gateway strictly
  // rejects that manager/EA-only field as unknown input.

  // Write diagnostic log lines (only when diagnostics are on).
  logOrderDiagnostic('[RTX5 Order] active broker session:', owner.brokerId);
  logOrderDiagnostic('[TRADE-PAYLOAD]', {
    symbol: callerSymbol,
    side: requestedSide,
    action: requestedSide,
    orderType: 'market',
    command: requestedSide,
    tradeType: 'market',
    volume: restWithoutBroker.volume,
    priceSource: requestedSide === 'buy' ? 'ask' : 'bid',
    rawPayload: orderBody,
  });

  // The data for the journal rows: account, symbol, side, volume, Stop Loss, Take Profit and the
  // start time. Right after it, the "trade started" row is written.
  const journalPayload = {
    account_login: loginInt,
    symbol: callerSymbol,
    side: requestedSide,
    volume: restWithoutBroker.volume,
    price_sl: restWithoutBroker.price_sl,
    price_tp: restWithoutBroker.price_tp,
    started_at_ms: Date.now(),
  };

  recordMarketOrderJournalRequest(journalPayload);

  // The request-ID picker for this tap.
  const resolveClientOrderId = createPayloadBoundClientOrderIdResolver(payload.frontendIntentId);

  // Becomes true as soon as the first request may have reached the server.
  let createRequestStarted = false;

  // The handle of the shared positions reconciliation (it is set further below).
  let reconciliationHandle: ReturnType<
    typeof beginCoalescedMarketOrderReconciliation
  > | null = null;

  // The final answer, handed to the reconciliation at the end (null when the result is unknown).
  let reconciliationResponse: PlaceOrderResponse | null = null;

  // The result of one send attempt: the symbol, the request ID, the HTTP status, the body, the raw
  // answer, and two flags:
  type Attempt = {
    symbol: string;
    clientOrderId: string;
    status: number;
    body: any;
    response: Response;

    // "ok" = status 200: the body is the fill.
    /** 200: the body is the fill. */
    ok: boolean;

    // "acceptedAsync" = status 202 "order accepted": the result must be confirmed by polling.
    /** 202 order_accepted: confirm through /order-commands. */
    acceptedAsync: boolean;
  };

  // Helper: the server may wrap the real answer in "data" or "result", or send a list. This returns
  // the real answer object.
  const unwrap = (json: any): any => {
    if (!json || typeof json !== 'object') return json;
    if (json.data && !Array.isArray(json.data)) return json.data;
    if (json.result && !Array.isArray(json.result)) return json.result;
    if (Array.isArray(json) && json.length > 0) return json[0];
    if (Array.isArray(json.data) && json.data.length > 0) return json.data[0];

    return json;
  };

  // -----------------------------------------------------------------------------------------------
  // STEP 3: sending one attempt
  // -----------------------------------------------------------------------------------------------
  // Sends the order once with the given symbol spelling and returns the attempt result.
  const sendOrder = async (symbolToSend: string): Promise<Attempt> => {
    // Stop when the session changed.
    assertOrderSessionCurrent();

    // Clean the spelling.
    const canonicalSymbol = normalizeMarketOrderSymbol(symbolToSend);

    // The body with this spelling.
    const body = { ...orderBody, symbol: canonicalSymbol };

    // The body as text...
    const serializedBody = JSON.stringify(body);

    // ...and its request ID (the same text always gets the same ID).
    const clientOrderId = resolveClientOrderId(serializedBody);

    // Note the ID and the symbol for the timing sample.
    trace.clientOrderId = clientOrderId;
    trace.symbol = canonicalSymbol;

    // Start the timer, and tell the journal to watch for the server's realtime "order executed"
    // event for this request ID.
    const startedAtMs = getApiLatencyNow();

    // The backend echoes this id on its realtime execution event, which
    // writes the journal's Terminal "Order executed" row.
    watchMarketOrderExecution(clientOrderId, { ...journalPayload, symbol: canonicalSymbol }, startedAtMs);

    // The answer (none yet).
    let response: Response | null = null;

    try {
      // For the FIRST send only: tell the reconciliation that a request is going out.
      if (!createRequestStarted) {
        reconciliationHandle?.markTransportStarted();
      }

      // From here on the request may reach the server.
      createRequestStarted = true;
      const isLocalBridgeUrl =
        /^https?:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2)(?::\d+)?(?:\/|$)/i.test(owner.apiBase);
      // Fall back to REST only when `comment` (>64 UTF-8 bytes or NUL) or `trailing_stop`/`trailing_step`
      // cannot be represented losslessly via Binary TCP `0x38` TLV extras (`0x01`/`0x03`/`0x04`).
      const hasBinaryUnsupportedExtras =
        !canEncodeBinaryOrderComment(orderBody.comment) ||
        !canEncodeBinaryOrderTrailing(orderBody.trailing_stop, orderBody.trailing_step);
      const canUseDirectBinaryFastLane =
        isLocalBridgeUrl &&
        !hasBinaryUnsupportedExtras &&
        typeof executeBinaryOrderFast === 'function' &&
        typeof buildBinaryOrderResponseBody === 'function' &&
        typeof resolveBinaryOrderHttpStatus === 'function';

      const isInstantExecution = restWithoutBroker.executionMode === 'instant';
      const parsedInstantPrice =
        typeof restWithoutBroker.price === 'number'
          ? restWithoutBroker.price
          : typeof restWithoutBroker.price === 'string' && restWithoutBroker.price.trim() !== ''
            ? Number(restWithoutBroker.price.trim())
            : Number.NaN;
      const instantReferencePrice =
        isInstantExecution && Number.isFinite(parsedInstantPrice) && parsedInstantPrice > 0
          ? parsedInstantPrice
          : undefined;
      const instantPriceDeviation =
        isInstantExecution &&
        typeof restWithoutBroker.deviation === 'number' &&
        Number.isFinite(restWithoutBroker.deviation) &&
        restWithoutBroker.deviation >= 0
          ? Math.min(10_000, Math.trunc(restWithoutBroker.deviation))
          : undefined;
      const binaryComment =
        typeof orderBody.comment === 'string' && orderBody.comment.trim().length > 0
          ? orderBody.comment.trim()
          : undefined;
      const parsedBinaryTrailingStop =
        orderBody.trailing_stop !== undefined && orderBody.trailing_stop !== null
          ? Number(orderBody.trailing_stop)
          : undefined;
      const binaryTrailingStop =
        parsedBinaryTrailingStop !== undefined && Number.isInteger(parsedBinaryTrailingStop) && parsedBinaryTrailingStop > 0
          ? parsedBinaryTrailingStop
          : undefined;
      const parsedBinaryTrailingStep =
        orderBody.trailing_step !== undefined && orderBody.trailing_step !== null
          ? Number(orderBody.trailing_step)
          : undefined;
      const binaryTrailingStep =
        binaryTrailingStop !== undefined && parsedBinaryTrailingStep !== undefined && Number.isInteger(parsedBinaryTrailingStep) && parsedBinaryTrailingStep >= 0
          ? parsedBinaryTrailingStep
          : undefined;

      const buildBinaryInput = () => ({
        action: BIN_ACTION_PLACE_MARKET,
        side: requestedSide === 'sell' ? BIN_SIDE_SELL : BIN_SIDE_BUY,
        subType: BIN_SUBTYPE_MARKET,
        login: loginInt,
        volume: orderBody.volume as string,
        ...(instantReferencePrice !== undefined ? { price: instantReferencePrice } : {}),
        ...(instantPriceDeviation !== undefined ? { priceDeviation: instantPriceDeviation } : {}),
        sl: orderBody.sl as string | undefined,
        tp: orderBody.tp as string | undefined,
        symbol: canonicalSymbol,
        clientOrderId,
        ...(binaryComment !== undefined ? { comment: binaryComment } : {}),
        ...(binaryTrailingStop !== undefined ? { trailingStop: binaryTrailingStop } : {}),
        ...(binaryTrailingStep !== undefined ? { trailingStep: binaryTrailingStep } : {}),
        ...(normalizedExecutionPolicy ? { fillPolicyCode: ORDER_FILL_POLICY_CODES[normalizedExecutionPolicy] } : {}),
      });

      const binaryOrderInput = canUseDirectBinaryFastLane ? buildBinaryInput() : null;

      // Direct 0x38 -> 0x39 binary fast-lane: avoid wrapping decoded frames in JSON string + Response + .json().
      const binResp = binaryOrderInput
        ? await executeBinaryOrderFast(binaryOrderInput, { timeoutMs: MARKET_ORDER_HTTP_TIMEOUT_MS })
        : null;

      let raw: any;
      let backendLatencyMs: number | undefined;
      if (binResp && binaryOrderInput) {
        const binStatus = resolveBinaryOrderHttpStatus(binResp.status);
        raw = buildBinaryOrderResponseBody(binResp, binaryOrderInput);
        backendLatencyMs = extractBackendLatencyMs(null, raw, binResp.execMicros);
        response = {
          status: binStatus,
          headers: { get: () => '' },
        } as unknown as Response;

        adoptCurrentCredentialOwner();
        assertOrderSessionCurrent();
      } else {
        // Only serialize the HTTP JSON body when falling back off the direct binary fast-lane.
        const wireBody = JSON.stringify({ client_order_id: clientOrderId, ...body });
        logOrderDiagnostic('[RTX5 Order] POST /orders body:', wireBody);
        // Never invoke the binary fast-lane a second time if `executeBinaryOrderFast` already ran and returned null.
        const canUseLegacyBinaryWrapper =
          !canUseDirectBinaryFastLane &&
          !hasBinaryUnsupportedExtras &&
          isLocalBridgeUrl &&
          typeof executeBinaryOrderAsHttpResponse === 'function';
        response =
          (canUseLegacyBinaryWrapper
            ? await executeBinaryOrderAsHttpResponse(buildBinaryInput(), {
              timeoutMs: MARKET_ORDER_HTTP_TIMEOUT_MS,
            })
            : null) ??
          // ...when it is not available (null), send the normal HTTPS request POST /orders, with the
          // 35-second time limit.
          (await apiClient('/orders', {
            method: 'POST',

            // Optional mirror of the body id; the gateway ignores this header.
            headers: { 'Idempotency-Key': clientOrderId },
            body: wireBody,
            timeoutMs: MARKET_ORDER_HTTP_TIMEOUT_MS,
          }));

        // Read the answer body. If it is not JSON, use an empty object; but a session-change error is
        // passed on.
        try {
          raw = await response.json();
        } catch (error) {
          if (error instanceof StaleBrokerSessionError) throw error;
          raw = {};
        }

        // Accept a token refresh that happened during the request (only within the same session),
        // then check the session.
        adoptCurrentCredentialOwner();
        assertOrderSessionCurrent();
        backendLatencyMs = extractBackendLatencyMs(response.headers, raw);
      }

      if (backendLatencyMs !== undefined) {
        trace.backendLatencyMs = backendLatencyMs;
      }

      // 200 = filled.
      const ok = response.status === 200;

      // Another 2xx status whose body says "order accepted" = accepted; it must be polled.
      const acceptedAsync = response.status >= 200 &&
        response.status < 300 &&
        !ok &&
        isOrderAcceptedResponse(response.status, raw);

      // Prefer the backend-reported execution time when present, falling back to gateway RTT.
      const transportDurationMs = getApiLatencyNow() - startedAtMs;
      const durationMs = backendLatencyMs ?? transportDurationMs;
      recordApiLatency({
        label: `trade.placeMarketOrder.${requestedSide}`,
        method: 'POST',
        endpoint: '/orders',
        source: 'trade',
        status: response.status,
        ok: ok || acceptedAsync,
        durationMs: transportDurationMs,
      });

      recordMarketOrderGatewayLatency(journalPayload, durationMs);

      // Return the attempt result.
      return {
        symbol: canonicalSymbol,
        clientOrderId,
        status: response.status,
        body: raw,
        response,
        ok,
        acceptedAsync,
      };
    } catch (error) {
      // The request failed (for example there is no network): record the time and a "failed"
      // journal row, then pass the error on. The order is NOT sent again, because it may already
      // have been executed.
      const durationMs = getApiLatencyNow() - startedAtMs;
      recordApiLatency({
        label: `trade.placeMarketOrder.${requestedSide}`,
        method: 'POST',
        endpoint: '/orders',
        source: 'trade',
        status: response?.status ?? null,
        ok: false,
        durationMs,
        error,
      });

      recordMarketOrderGatewayLatency(journalPayload, durationMs);
      recordMarketOrderJournalFailure(journalPayload, error);
      throw error;
    }
  };

  // Decides if a refusal means "the server does not know this symbol spelling, or has no price for
  // it". Only then is another spelling tried.
  const isMarketDataMiss = (attempt: Attempt): boolean => {
    // Only a 400 or 404 status can be such a miss.
    const isHttpError = attempt.status === 400 || attempt.status === 404;
    if (!isHttpError) return false;

    // Read the message text (from "message", "comment" or "error") in lower-case.
    const inner = unwrap(attempt.body);
    const msg = String(
      inner?.message ?? inner?.comment ?? inner?.error ?? attempt.body?.message ?? '',
    ).toLowerCase();

    // It is a miss when the text mentions one of these phrases.
    return (
      msg.includes('market data') ||
      msg.includes('no quote') ||
      msg.includes('symbol not found') ||
      msg.includes('unknown symbol') ||
      msg.includes('not available') ||
      msg.includes('zero or negative market price') ||
      msg.includes('zero market price')
    );
  };

  // STEP 4: the spellings to try. First the key under which the accepted spelling is remembered for
  // this session.
  const brokerCacheKey = getAcceptedSymbolCacheKey(cacheNamespace, callerSymbol);

  // The list of spellings: the one accepted last time, the caller's own, and the one from the saved
  // instrument list (only spellings of the SAME instrument).
  const candidates = buildMarketOrderSymbolCandidates({
    callerSymbol,
    acceptedSymbol: acceptedOrderSymbolCache.get(brokerCacheKey) ?? null,
    cachedCatalogSymbol: resolveBrokerSymbolFromCache(callerSymbol, cacheNamespace),
  });

  // The accepted attempt and the last refused attempt (none yet).
  let accepted: Attempt | null = null;
  let lastBad: Attempt | null = null;

  // The account whose positions are read later. It is saved now, so a later account switch cannot
  // change it.
  const reconciliationAccountLogin = owner.accountLogin;

  // Is the session label still the same? A token refresh keeps the same label.
  const isReconciliationSessionCurrent = () => (
    captureActiveBrokerSessionOwnerStamp()?.cacheNamespace === cacheNamespace
  );

  // -----------------------------------------------------------------------------------------------
  // STEP 7 is prepared here, before the first send: the shared positions reconciliation
  // -----------------------------------------------------------------------------------------------
  // Join the shared positions reconciliation BEFORE the first send. Many fast orders of the same
  // session share ONE positions read after the last of them has finished. Sending is never delayed
  // by this.
  // Block unrelated full-ledger polls before the first POST. Overlapping order
  // transports remain fully concurrent; their trailing authoritative read is
  // coalesced by immutable broker owner so a burst cannot spawn 50 workers.
  reconciliationHandle = beginCoalescedMarketOrderReconciliation({
    // Group by the session label, so a token refresh stays in the same group.
    // cacheNamespace already includes account identity and session epoch. Keep
    // causal credential refreshes inside the same reconciliation batch.
    ownerKey: owner.cacheNamespace,

    // Is the session still the same?
    isOwnerCurrent: isReconciliationSessionCurrent,

    // Hold a positions barrier now; it is released when the shared read is done.
    releaseBarrier: beginProtectedPositionsMutation(),

    // The shared read: read the positions of the saved account until they agree with the order
    // results...
    reconcile: async (reconciliationEvidence, isBatchCurrent) => {
      await reconcileMarketOrderPositions(reconciliationEvidence, {
        // ...read them from the server...
        readPositions: () => positionsApi.getPositionsForReconciliation(reconciliationAccountLogin),

        // ...stop when this read is not the newest one any more, or when the session changed...
        isOwnerCurrent: () => (
          isBatchCurrent() && isReconciliationSessionCurrent()
        ),

        // ...and save the list into the positions store only while both are still true.
        commitPositions: (positions) => {
          if (
            !isBatchCurrent() ||
            !isReconciliationSessionCurrent()
          ) return;

          usePositionsState.getState().applyPositionsSnapshot(
            positions,
            reconciliationAccountLogin,
          );
        },
      });
    },

    // A failed read is only logged.
    onReconcileError: (error) => {
      warnOrderDiagnostic('[RTX5 Order] captured-owner reconciliation failed', error);
    },
  });

  // Everything below runs inside "try", so the "finally" part at the end always runs.
  try {
    // Try the spellings one after the other.
    for (const candidate of candidates) {
      // Send with this spelling.
      const attempt = await sendOrder(candidate);

      // Filled or accepted: stop trying.
      if (attempt.ok || attempt.acceptedAsync) {
        accepted = attempt;
        if (candidate !== callerSymbol) {
          logOrderDiagnostic('[RTX5 Order] symbol accepted after fallback:', candidate);
        }

        break;
      }

      // Refused: log it (only serialize when diagnostics are enabled) and remember it.
      if (ORDER_DIAGNOSTICS_ENABLED) {
        logOrderDiagnostic(
          '[RTX5 Order] attempt failed',
          JSON.stringify({
            symbol: candidate,
            status: attempt.status,
            body: attempt.body,
          }),
        );
      }

      lastBad = attempt;

      // A refusal for any other reason (login, account, too many requests, Stop Loss / Take Profit
      // and so on) is final. Trying another spelling would only hide the real reason.
      // Auth, ownership, rate-limit, and SL/TP errors are real failures; retrying
      // another symbol would only hide the actual rejection reason.
      if (!isMarketDataMiss(attempt)) break;
    }

    // Every known spelling was refused as a symbol miss: download the broker's instrument list and
    // try its exact spelling once, if it was not tried yet.
    if (!accepted && lastBad && isMarketDataMiss(lastBad)) {
      const catalogSymbol = await resolveBrokerSymbol(callerSymbol, cacheNamespace);

      // Stop when the session changed during the download.
      assertOrderSessionCurrent();
      if (catalogSymbol && !candidates.includes(catalogSymbol)) {
        const attempt = await sendOrder(catalogSymbol);
        if (attempt.ok || attempt.acceptedAsync) {
          accepted = attempt;
          logOrderDiagnostic('[RTX5 Order] symbol accepted after /instruments fallback:', catalogSymbol);
        } else {
          if (ORDER_DIAGNOSTICS_ENABLED) {
            logOrderDiagnostic(
              '[RTX5 Order] /instruments fallback failed',
              JSON.stringify({
                symbol: catalogSymbol,
                status: attempt.status,
                body: attempt.body,
              }),
            );
          }

          lastBad = attempt;
        }
      }
    }

    // Nothing was filled or accepted: build the error from the last refusal and throw it.
    if (!accepted) {
      // Every rejection is a 4xx/5xx {"error","message"} envelope. An
      // unexpected 2xx that is neither a fill nor order_accepted is treated
      // as an unconfirmed outcome, never as a rejection.
      // The status of the last refusal (400 when nothing could be sent).
      const rawStatus = lastBad?.status ?? 400;

      // A 2xx status that is neither "filled" nor "accepted" is NOT treated as a refusal: the
      // result is unknown, so it becomes "Confirmation Pending" (202).
      const unexpectedSuccess = rawStatus >= 200 && rawStatus < 300;
      const status = unexpectedSuccess ? 202 : rawStatus;
      const body = unexpectedSuccess
        ? createOrderConfirmationPendingError(lastBad?.clientOrderId ?? '').data
        : (lastBad?.body ?? { message: 'Order rejected before a valid symbol candidate was available.' });

      // For "429 too many requests", keep the "retry-after" header, so the screen can tell the user
      // when to try again.
      const headers: Record<string, string> = {};
      if (status === 429 && lastBad?.response) {
        headers['retry-after'] = lastBad.response.headers.get('retry-after') || '';
      }

      // Write the "failed" journal row and throw the error.
      const error = createTradingApiError(status, body, headers);
      recordMarketOrderJournalFailure(journalPayload, error);
      throw error;
    }

    // STEP 5: there is a good answer. Check the session again...
    assertOrderSessionCurrent();

    // ...and remember the accepted spelling for the next order.
    acceptedOrderSymbolCache.set(brokerCacheKey, accepted.symbol);

    // The final answer (the fill).
    let finalData: PlaceOrderResponse;

    // "202 accepted": poll until the order is final (at most 30 seconds).
    if (accepted.acceptedAsync) {
      const outcome = await pollOrderCommand({
        clientOrderId: accepted.clientOrderId,
        accountLogin: loginInt,
        assertCurrent: assertOrderSessionCurrent,
      });

      // Refused in the end: write a "failed" journal row and throw the error.
      if (outcome.kind === 'rejected') {
        const error = createOrderCommandRejectedError(outcome);
        recordMarketOrderJournalFailure(journalPayload, error);
        throw error;
      }

      // Still not final after 30 seconds: throw "Confirmation Pending". The positions
      // reconciliation will find out what happened.
      if (outcome.kind === 'pending') {
        // Not final after 30 s: "Confirmation Pending". The finally block
        // hands null evidence to the coalesced GET /positions reconciliation.
        const error = createOrderConfirmationPendingError(accepted.clientOrderId);
        recordMarketOrderJournalFailure(journalPayload, error);
        throw error;
      }

      // Filled: the fill comes from the polling answer...
      finalData = unwrap(outcome.data) as PlaceOrderResponse;
    } else {
      // ...or, for a direct 200 answer, from that answer.
      finalData = unwrap(accepted.body) as PlaceOrderResponse;
    }

    // STEP 6: fill in fields that are missing in the answer (older servers send fewer fields).
    // The handler's canonical execution response already contains
    // order_ticket, position_ticket, and price. Preserve only safe aliases for
    // older Position-shaped broker deployments: a legacy `ticket` can identify
    // a position, but an order ticket must never be promoted to position ID.
    if (finalData && typeof finalData === 'object') {
      // No position ticket: use the older "ticket" field. The ORDER ticket is never used as a
      // position ticket.
      if (finalData.position_ticket == null && finalData.ticket != null) {
        finalData.position_ticket = finalData.ticket;
      }

      // No fill price: use "price_open".
      if (finalData.price == null && finalData.price_open != null) {
        finalData.price = finalData.price_open;
      }

      // No symbol: use the spelling that was accepted.
      if (typeof finalData.symbol !== 'string' || !finalData.symbol.trim()) {
        finalData.symbol = accepted.symbol || callerSymbol;
      }

      // No valid side: use the side that was sent.
      if (finalData.side !== 'buy' && finalData.side !== 'sell') {
        finalData.side = requestedSide;
      }

      // No valid volume: use the volume that was sent.
      if (
        finalData.volume == null ||
        !Number.isFinite(Number(finalData.volume)) ||
        Number(finalData.volume) <= 0
      ) {
        finalData.volume = Number(restWithoutBroker.volume);
      }

      // No Stop Loss in the answer: show the requested one.
      const requestedSl = Number(restWithoutBroker.sl ?? restWithoutBroker.price_sl);
      if (finalData.price_sl == null && Number.isFinite(requestedSl) && requestedSl > 0) {
        finalData.price_sl = requestedSl;
      }

      // No Take Profit in the answer: show the requested one.
      const requestedTp = Number(restWithoutBroker.tp ?? restWithoutBroker.price_tp);
      if (finalData.price_tp == null && Number.isFinite(requestedTp) && requestedTp > 0) {
        finalData.price_tp = requestedTp;
      }

      // No status: "filled" (a 200 answer always means filled).
      if (typeof finalData.status !== 'string' || !finalData.status.trim()) {
        finalData.status = 'filled';
      }

      // No action, but there is a position ticket and nothing was closed: if the app does not know
      // this position yet, the order "opened" it.
      if (
        (typeof finalData.action !== 'string' ||
          !finalData.action.trim() ||
          finalData.action === 'buy' ||
          finalData.action === 'sell') &&
        finalData.position_ticket != null &&
        finalData.closed_volume == null
      ) {
        const existingTicket = String(finalData.position_ticket).trim();
        const hasExistingPosition =
          usePositionsState
            .getState()
            .positions?.some((position) => String(position.id).trim() === existingTicket) ?? false;

        if (!hasExistingPosition) {
          finalData.action = 'opened';
        } else {
          delete (finalData as unknown as Record<string, unknown>).action;
        }
      }
    }

    // Log the result, and warn when the server's side differs from the requested side.
    logOrderDiagnostic('[TRADE-RESPONSE]', {
      requestSide: requestedSide,
      result: finalData?.status ?? accepted.status,
      backendSide: finalData?.side ?? null,
      rawResponse: finalData,
    });

    if (finalData?.side && finalData.side !== requestedSide) {
      warnOrderDiagnostic('[TRADE-RESPONSE] backend side differs from request', {
        requestSide: requestedSide,
        backendSide: finalData.side,
        symbol: finalData.symbol ?? accepted.symbol ?? callerSymbol,
      });
    }

    // Write the "filled" journal row.
    recordMarketOrderJournalSuccess(
      { ...journalPayload, symbol: accepted.symbol || callerSymbol },
      finalData,
    );

    // Check the session one last time. If the fill is a confirmed NEW position, add it to the
    // positions store at once, so the user sees it immediately.
    assertOrderSessionCurrent();
    const confirmedPosition = confirmedPositionFill(finalData);
    if (confirmedPosition) usePositionsState.getState().upsertPosition(confirmedPosition);

    // Hand the fill to the reconciliation, and return it to the caller.
    reconciliationResponse = finalData;

    return finalData;
  } finally {
    // This part runs in every case: hand the result (or null when it is unknown) to the shared
    // positions reconciliation. Nobody waits for it.
    // The primary response/error never waits for reconciliation. Finishing only
    // admits this transport outcome to the owner's shared trailing worker.
    reconciliationHandle?.finish(reconciliationResponse);
  }
};

// -------------------------------------------------------------------------------------------------
// Timing sample helpers
// -------------------------------------------------------------------------------------------------
// Sorts a failed order into a result kind for the timing sample:
//   - "expired": no final answer within 30 seconds (Confirmation Pending),
//   - "rejected": the server clearly refused the order (a 4xx status except 401, 408 and 429),
//   - "failed": everything else (network, time-out, login problems, too many requests).
const classifyPlacementFailure = (error: unknown, reachedServer: boolean): {
  status: OrderTerminalStatus;
  errorCode?: string;
  errorMessage?: string;
} => {
  // The error code, the HTTP status and the message of the error.
  const code = getTradingErrorCode(error) ?? undefined;
  const httpStatus = error instanceof TradingApiError ? error.status : undefined;
  const errorMessage = error instanceof Error && error.message.trim() ? error.message.trim() : undefined;

  // No final answer within 30 seconds.
  if (code === 'ORDER_CONFIRMATION_PENDING') {
    return { status: 'expired', errorCode: code, errorMessage };
  }

  // An explicit gateway/terminal refusal; auth, timeout and rate limits are
  // transport-level failures instead.
  // A clear refusal needs a request that reached the server and a 4xx status other than 401, 408
  // and 429.
  const explicitRejection = reachedServer
    && httpStatus !== undefined
    && httpStatus >= 400
    && httpStatus < 500
    && httpStatus !== 401
    && httpStatus !== 408
    && httpStatus !== 429;

  // Return the kind, the code (or "HTTP_" + the status) and the message.
  return {
    status: explicitRejection ? 'rejected' : 'failed',
    errorCode: code ?? (httpStatus !== undefined ? `HTTP_${httpStatus}` : undefined),
    errorMessage,
  };
};

// Places a market order and records exactly ONE timing sample (from the tap to the final result)
// for the Journal.
/**
 * Places a market order and records exactly one `placement_terminal` latency
 * sample (tap -> final outcome, monotonic clock) for the Journal.
 */
const executeMarketOrder = async (payload: PlaceOrderPayload): Promise<PlaceOrderResponse> => {
  // The moment of the tap.
  const intentAtMs = takeTradeIntentStartedAt();

  // Which session the sample belongs to.
  const owner = captureActiveBrokerSessionOwnerStamp();
  const sessionScope = owner ? buildJournalSessionScopeKey(owner) : undefined;

  // Notes from the order code (request ID and symbol).
  const trace: MarketOrderAttemptTrace = {};

  // Helper: store the timing sample. An error here is ignored, so diagnostics can never change the
  // order result.
  const record = (outcome: { status: OrderTerminalStatus; errorCode?: string; errorMessage?: string }) => {
    try {
      recordOrderLatencySample({
        phase: 'placement_terminal',
        transport: 'rest',
        clientOrderId: trace.clientOrderId,
        sessionScope,
        symbol: trace.symbol ?? payload.symbol,
        side: payload.side === 'sell' ? 'sell' : 'buy',
        volume: payload.volume,
        terminalStatus: outcome.status,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
        ...(trace.backendLatencyMs !== undefined ? { backendLatencyMs: trace.backendLatencyMs } : {}),
        totalMs: Math.max(0, getApiLatencyNow() - intentAtMs),
      });
    } catch {
      // Telemetry must never change the order outcome.
    }
  };

  // Place the order, then record "filled"...
  try {
    const result = await placeMarketOrderAttempt(payload, trace);
    record({ status: 'filled' });
    try {
      const executedSide = result?.side === 'sell' || payload.side === 'sell' ? 'sell' : 'buy';
      playTradeSound(executedSide, {
        dedupeKey: trace.clientOrderId ?? result?.order_ticket ?? result?.position_ticket,
      });
    } catch {
      // Trade sound playback must never alter order outcomes.
    }
    return result;
  } catch (error) {
    // ...or, on an error, record the kind of failure ("reached the server" = a request ID was used)
    // and pass the error on.
    // Local validation throws before any client_order_id is sent.
    record(classifyPlacementFailure(error, trace.clientOrderId !== undefined));
    throw error;
  }
};

// -------------------------------------------------------------------------------------------------
// The public entry point
// -------------------------------------------------------------------------------------------------
// The function the screens call. When the same tap is delivered twice at the same moment, both
// calls share ONE order (see marketOrderInFlight.ts). Different taps are always separate orders.
export const placeMarketOrder = (payload: PlaceOrderPayload): Promise<PlaceOrderResponse> => {
  try {
    // Who is logged in? Without a session the order runs directly (and fails with the session
    // error).
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!owner) return executeMarketOrder(payload);

    // Run the order through the duplicate registry, keyed by session + order details + tap ID.
    return marketOrderRequests.run(marketOrderRequestKey(owner.cacheNamespace, payload), () => executeMarketOrder(payload));

    // An error thrown at once is returned as a failed promise.
  } catch (error) { return Promise.reject(error); }
};

// Forgets every remembered symbol spelling and clears all reconciliation groups. It is called when
// the login session changes.
export function resetAcceptedMarketOrderSymbolCache(): void {
  acceptedOrderSymbolCache.clear();
  resetMarketOrderReconciliationCoordinatorForTests();
}

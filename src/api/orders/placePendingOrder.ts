// =================================================================================================
// FILE: placePendingOrder.ts
//
// WHAT THIS FILE DOES (in simple words)
// It places a PENDING order: an order that waits on the server until the market reaches a chosen
// price (Buy Limit, Sell Limit, Buy Stop, Sell Stop, Buy Stop Limit, Sell Stop Limit).
//
// THE STEPS
//   1. Safety checks: pending orders are switched on, somebody is logged in, Stop Loss / Take
//      Profit are allowed for this broker, and the order is for the logged-in account.
//   2. Build and check the request body (see pendingOrderPayload.ts).
//   3. Send the order. The fast binary TCP connection is tried first; when it is not available, the
//      normal HTTPS request (POST /orders/pending) is used.
//   4. If the server does not know the symbol spelling, try the broker's exact spelling.
//   5. On success, put the new order into the app's pending list at once, so the user sees it
//      immediately.
//   6. Whenever a request was sent, read the real pending list from the server afterwards (in the
//      background), because that list is the final truth.
//
// USED BY: index.ts (ordersApi) and the order screens.
// =================================================================================================

/**
 * Place a pending order on the trading server.
 *
 * POST /api/v2/orders/pending
 */
// apiClient sends a normal HTTPS request to the trading server. It adds the server address and the
// login token for us.
import { apiClient } from '../apiClient';
import { assertLiveOrdersAllowed } from '../../features/bar-replay/liveOrderGuard';

// The fast binary TCP order connection: the action number for "place pending order", a helper that
// turns the order type into the two numbers the binary format uses, and the function that sends the
// order and returns an HTTP-like answer (or null when the fast connection is not available).
import {
  // Binary TCP action code for placing a pending order.
  BIN_ACTION_PLACE_PENDING,

  // Validates whether optional comment / trailing extras fit in Binary TCP `0x38` TLV tags.
  canEncodeBinaryOrderComment,
  canEncodeBinaryOrderTrailing,

  // Encodes a pending order type string into binary `side` and `subType` numbers.
  encodePendingOrderSubType,

  // Sends a binary TCP order frame and wraps the reply as an HTTP `Response` (or null).
  executeBinaryOrderAsHttpResponse,
} from '../binaryTcpOrderClient';

// The error used when the login session changed.
import { StaleBrokerSessionError } from '../brokerApi';

// Checks that the side is "buy" or "sell".
import { assertTradeSide } from '../../domain/tradeSide';

// Builds the normal app error from an HTTP status and an error body.
import { createTradingApiError } from '../tradingErrors';

// Session helpers: take a snapshot ("owner stamp") of the logged-in session, and later check that
// this exact session is still the active one (same account, same login, same tokens).
import {
  // Captures an immutable snapshot of the currently active broker session.
  captureActiveBrokerSessionOwnerStamp,

  // Verifies that the captured session snapshot is still the active one.
  isActiveBrokerSessionOwnerStampCurrent,
} from '../../state/activeBrokerSession';

// A clock for timing requests, and the function that records how long a request took.
import { getApiLatencyNow, recordApiLatency } from '../../utils/apiLatency';

// Find the broker's exact symbol spelling: from the network, or only from memory.
import { resolveBrokerSymbol, resolveBrokerSymbolFromCache } from './symbolResolver';

// Build the list of symbol spellings to try, and the key used to remember the accepted spelling.
import { buildMarketOrderSymbolCandidates, getAcceptedSymbolCacheKey } from './placeMarketOrderCandidates';

// The pending-order body builder and its error class.
import {
  // Validation error class thrown when pending order payload fields are invalid.
  PendingOrderPayloadError,

  // Validates a pending order payload and constructs the canonical wire request body.
  buildPendingOrderRequestBody,
} from './pendingOrderPayload';

// The request and answer types of a pending order.
import type { PlacePendingOrderPayload, PlacePendingOrderResponse } from './types';

import { pendingTimeTypeCode, type PendingTimeInForce } from '../../domain/pendingOrders';
import { ORDER_FILL_POLICY_CODES, type OrderFillPolicy } from '../../features/trade/fillPolicy';

// Hides private values (such as tokens) before something is written to the log.
import { redactDiagnosticValue } from '../../utils/securityRedaction';

// Stops the order when it sets Stop Loss / Take Profit but this broker does not allow that.
import { assertActivePendingProtectionAllowed } from '../sltpCapabilityGuard';

// Creates a new random unique ID.
import { createUuidV4 } from '../tradeIdempotency';

// Creates a registry that merges duplicate requests (see marketOrderInFlight.ts).
import { createOrderRequestRegistry } from './marketOrderInFlight';

// Reads the pending list for a fixed (saved) session.
import { listPendingOrdersForCapturedOwner } from './pendingOrders';

// Cleans one pending order row into the app's shape.
import { normalizePendingOrderDto } from './pendingOrders';

// Adds or updates one row in the app's pending list.
import { upsertPendingOrder } from '../../state/pendingOrdersState';

// A switch that turns pending order placement on or off, and the message shown when it is off.
import {
  PENDING_ORDER_PLACEMENT_AVAILABLE,
  PENDING_ORDER_PREVIEW_MESSAGE,
} from '../../config/pendingOrderAvailability';

// Remembers which symbol spelling the server accepted last time. Map: session + symbol key ->
// accepted spelling.
const acceptedPendingOrderSymbolCache = new Map<string, string>();

// The registry of pending orders that are being sent right now. It merges duplicates.
const pendingOrderRequests = createOrderRequestRegistry<PlacePendingOrderResponse>();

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

// Checks the Stop Loss / Take Profit permission for a NEW pending order.
const assertActivePendingCreateProtectionAllowed = (
  payload: PlacePendingOrderPayload,
): void => {
  // Work on a copy, so the caller's object is not changed.
  const createIntent = {
    ...payload,
  } as unknown as Record<string, unknown>;

  // For a new order, null means "not set", so the null fields are removed before the check.
  // For pending POST only, explicit null means "unset". Pending PUT keeps null
  // in its body and uses the shared assertion as an explicitly gated clear.
  for (const key of ['sl', 'tp', 'price_sl', 'price_tp'] as const) {
    if (createIntent[key] === null) delete createIntent[key];
  }

  // Throws an error when Stop Loss / Take Profit is set but not allowed.
  assertActivePendingProtectionAllowed(createIntent);
};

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

// Cleans one symbol spelling before it is sent: no spaces around it, capital letters, and 1 to 20
// bytes long. Otherwise it throws an "invalid input" error.
const normalizePendingOrderSymbolCandidate = (value: unknown): string => {
  const symbol = String(value ?? '').trim().toUpperCase();
  if (!symbol || utf8ByteLength(symbol) > 20) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: !symbol
        ? 'Pending order symbol is required.'
        : 'Pending order symbol must not exceed 20 bytes.',
    });
  }

  return symbol;
};

// -------------------------------------------------------------------------------------------------
// The main function: place a pending order
// -------------------------------------------------------------------------------------------------
export const placePendingOrder = async (
  payload: PlacePendingOrderPayload,
): Promise<PlacePendingOrderResponse> => {
  assertLiveOrdersAllowed('orders:placePendingOrder');

  // STEP 1: safety checks. First: stop at once when pending order placement is switched off.
  // Guard the shared boundary as well as the UI. Drafts must never reach the
  // network or reconciliation through a retained or programmatic caller.
  if (!PENDING_ORDER_PLACEMENT_AVAILABLE) {
    throw createTradingApiError(503, {
      error: 'PENDING_ORDER_PLACEMENT_UNAVAILABLE',
      message: PENDING_ORDER_PREVIEW_MESSAGE,
    });
  }

  // Take a snapshot of who is logged in. Stop when nobody is.
  const owner = captureActiveBrokerSessionOwnerStamp();
  if (!owner) throw new StaleBrokerSessionError();

  // Stop when Stop Loss / Take Profit is set but not allowed for this broker.
  assertActivePendingCreateProtectionAllowed(payload);

  // The session label (used for the symbol memory).
  const cacheNamespace = owner.cacheNamespace;

  // Helper: throw an error when the logged-in session is not exactly the same as at the start
  // (another account, a new login, or new tokens).
  const assertOrderSessionCurrent = () => {
    if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
      throw new StaleBrokerSessionError();
    }
  };

  // The side must be "buy" or "sell".
  const requestedSide = assertTradeSide(payload.side);

  // STEP 2: build and check the request body. A PendingOrderPayloadError (bad input) is turned into
  // a normal "400 bad request" app error.
  let orderBody: Record<string, unknown>;
  try {
    orderBody = buildPendingOrderRequestBody(payload);
  } catch (error) {
    if (error instanceof PendingOrderPayloadError) {
      throw createTradingApiError(400, { message: error.message });
    }

    throw error;
  }

  // The symbol as the screen gave it (after cleaning).
  const callerSymbol = String(orderBody.symbol ?? '').trim();

  // The order must be for the account of the logged-in session.
  if (String(orderBody.account_login ?? '') !== owner.accountLogin) {
    throw createTradingApiError(403, {
      message: 'Pending-order account does not match the active broker session.',
    });
  }

  // Take the new request ID out of the body. The other fields describe the order itself.
  const { client_order_id: initialClientOrderId, ...orderFields } = orderBody;

  // Native callback redelivery must share one in-flight POST. A later explicit
  // submission, or any changed price/protection, receives its own request ID.
  // A key for this exact order in this exact session. If the same order is delivered twice at the
  // same moment (for example a double callback from the phone), both share ONE request. A later
  // tap, or any change of price or protection, makes a new request.
  const requestKey = JSON.stringify([owner.cacheNamespace, owner.sessionEpoch, owner.credentialGeneration, orderFields]);

  // Run the order through the duplicate registry. Everything below runs only once per key.
  return pendingOrderRequests.run(requestKey, async () => {
    // The result of one send attempt:
    type Attempt = {
      // the symbol spelling that was sent,
      symbol: string;

      // the HTTP status code,
      status: number;

      // the answer body,
      body: any;

      // the raw answer,
      response: Response;

      // true = the order was accepted,
      ok: boolean;

      // true = the server answered 200 but the body says "rejected" (a refusal hidden inside a
      // success status).
      graceful: boolean;
    };

    // Remembers the request ID used for each exact body. An identical body keeps its ID; a changed
    // body needs a new ID.
    const clientOrderIdsBySerializedBody = new Map<string, string>();

    // Becomes true as soon as a request may have reached the server.
    let createRequestStarted = false;

    // Helper: the server may wrap the real answer in "data" or "result", or send a list. This
    // returns the real answer object.
    const unwrap = (json: any): any => {
      if (!json || typeof json !== 'object') return json;
      if (json.data && !Array.isArray(json.data)) return json.data;
      if (json.result && !Array.isArray(json.result)) return json.result;
      if (Array.isArray(json) && json.length > 0) return json[0];
      if (Array.isArray(json.data) && json.data.length > 0) return json.data[0];

      return json;
    };

    // ---------------------------------------------------------------------------------------------
    // Sending one attempt
    // ---------------------------------------------------------------------------------------------
    // Sends the order once with the given symbol spelling and returns the attempt result.
    const sendOrder = async (symbolToSend: string): Promise<Attempt> => {
      // Stop when the session changed.
      assertOrderSessionCurrent();

      // Clean the spelling.
      const canonicalSymbol = normalizePendingOrderSymbolCandidate(symbolToSend);

      // The order fields with this spelling.
      const fields = { ...orderFields, symbol: canonicalSymbol };

      // The fields as text, used as the memory key for the request ID.
      const serializedFields = JSON.stringify(fields);

      // Pick the request ID: the same ID for the same body. The first body uses the ID made by the
      // body builder; every other body gets a new random ID.
      // The gateway binds the body ID as well as the optional header key.
      // Correcting a rejected symbol changes the body and needs a fresh ID;
      // an identical request within this submission retains its original ID.
      let clientOrderId = clientOrderIdsBySerializedBody.get(serializedFields);
      if (!clientOrderId) {
        clientOrderId = clientOrderIdsBySerializedBody.size === 0 ? String(initialClientOrderId) : createUuidV4();
        clientOrderIdsBySerializedBody.set(serializedFields, clientOrderId);
      }

      // The final body: request ID + order fields.
      const body = { client_order_id: clientOrderId, ...fields };

      // Start the timer.
      const startedAtMs = getApiLatencyNow();

      // The answer (none yet).
      let response: Response | null = null;

      try {
        // From here on the request may reach the server.
        createRequestStarted = true;

        // The fields as a plain object.
        const fieldsRecord = fields as Record<string, unknown>;

        // Turn the order type into the two numbers the binary format uses.
        const { side: binSide, subType: binSubType } = encodePendingOrderSubType(
          String(fieldsRecord.type ?? ''),
        );

        // Fall back to REST only when `comment` (>64 UTF-8 bytes or NUL) or `trailing_stop`/`trailing_step`
        // cannot be represented losslessly via Binary TCP `0x38` TLV extras (`0x01`/`0x03`/`0x04`).
        const hasBinaryUnsupportedExtras =
          !canEncodeBinaryOrderComment(fieldsRecord.comment) ||
          !canEncodeBinaryOrderTrailing(fieldsRecord.trailing_stop, fieldsRecord.trailing_step);
        const binaryComment =
          typeof fieldsRecord.comment === 'string' && fieldsRecord.comment.trim().length > 0
            ? fieldsRecord.comment.trim()
            : undefined;
        const parsedBinaryTrailingStop =
          fieldsRecord.trailing_stop !== undefined && fieldsRecord.trailing_stop !== null
            ? Number(fieldsRecord.trailing_stop)
            : undefined;
        const binaryTrailingStop =
          parsedBinaryTrailingStop !== undefined && Number.isInteger(parsedBinaryTrailingStop) && parsedBinaryTrailingStop > 0
            ? parsedBinaryTrailingStop
            : undefined;
        const parsedBinaryTrailingStep =
          fieldsRecord.trailing_step !== undefined && fieldsRecord.trailing_step !== null
            ? Number(fieldsRecord.trailing_step)
            : undefined;
        const binaryTrailingStep =
          binaryTrailingStop !== undefined && parsedBinaryTrailingStep !== undefined && Number.isInteger(parsedBinaryTrailingStep) && parsedBinaryTrailingStep >= 0
            ? parsedBinaryTrailingStep
            : undefined;

        // STEP 3: try the fast binary TCP connection first...
        response = !hasBinaryUnsupportedExtras
          ? await executeBinaryOrderAsHttpResponse(
              {
                action: BIN_ACTION_PLACE_PENDING,
                side: binSide,
                subType: binSubType,
                login: fieldsRecord.account_login as number | string,
                volume: fieldsRecord.volume as number | string,
                price: fieldsRecord.price as number | string,
                stopLimitPrice: fieldsRecord.price_limit as number | string | undefined,
                sl: fieldsRecord.sl as number | string | null | undefined,
                tp: fieldsRecord.tp as number | string | null | undefined,
                expiration: (fieldsRecord.expiry as number | null | undefined) ?? 0,
                symbol: canonicalSymbol,
                clientOrderId,
                ...(binaryComment !== undefined ? { comment: binaryComment } : {}),
                ...(binaryTrailingStop !== undefined ? { trailingStop: binaryTrailingStop } : {}),
                ...(binaryTrailingStep !== undefined ? { trailingStep: binaryTrailingStep } : {}),
                timeType: pendingTimeTypeCode(fieldsRecord.time_in_force as PendingTimeInForce | undefined),
                ...(typeof fieldsRecord.execution_policy === 'string' && fieldsRecord.execution_policy in ORDER_FILL_POLICY_CODES
                  ? { fillPolicyCode: ORDER_FILL_POLICY_CODES[fieldsRecord.execution_policy as OrderFillPolicy] }
                  : {}),
              },
              {
                timeoutMs: 35_000,
                allowAmbiguousFallback: false,
              },
            )
          : null;

        if (!response) {
          // ...when the binary fast lane is not available, serialize the JSON body and send HTTPS.
          // The "Idempotency-Key" header holds the same request ID. The request is not sent again
          // automatically after a token refresh, because the order may already have been placed.
          const serializedBody = JSON.stringify(body);
          if (ORDER_DIAGNOSTICS_ENABLED) {
            logOrderDiagnostic('[RTX5 Pending Order] POST /orders/pending body:', serializedBody);
          }
          response = await apiClient('/orders/pending', {
            method: 'POST',
            headers: { 'Idempotency-Key': clientOrderId },
            body: serializedBody,
            timeoutMs: 35_000,
            replayAfterAuthRefresh: false,
          });
        } else if (ORDER_DIAGNOSTICS_ENABLED) {
          logOrderDiagnostic('[RTX5 Pending Order] binary TCP pending order body:', JSON.stringify(body));
        }

        // Read the answer body (an empty object when it is not JSON).
        const raw = await response.json().catch(() => ({}));

        // Stop when the session changed while waiting.
        assertOrderSessionCurrent();

        // The real answer object.
        const inner = unwrap(raw);

        // The status text inside the body, in lower-case.
        const bodyStatus = typeof inner?.status === 'string' ? inner.status.toLowerCase() : '';

        // A 200 answer whose body says "rejected", "failed" or "error" is a refusal.
        const graceful = response.status === 200 && ['rejected', 'failed', 'error'].includes(bodyStatus);

        // Accepted = status 200 and not such a refusal.
        const ok = response.status === 200 && !graceful;

        // Record how long the request took (for the latency diagnostics).
        recordApiLatency({
          label: `trade.placePendingOrder.${requestedSide}`,
          method: 'POST',
          endpoint: '/orders/pending',
          source: 'trade',
          status: response.status,
          ok,
          durationMs: getApiLatencyNow() - startedAtMs,
        });

        // Return the attempt result.
        return {
          symbol: canonicalSymbol,
          status: response.status,
          body: raw,
          response,
          ok,
          graceful,
        };
      } catch (error) {
        // The request failed (for example there is no network): record the time together with the
        // error, then pass the error on.
        recordApiLatency({
          label: `trade.placePendingOrder.${requestedSide}`,
          method: 'POST',
          endpoint: '/orders/pending',
          source: 'trade',
          status: response?.status ?? null,
          ok: false,
          durationMs: getApiLatencyNow() - startedAtMs,
          error,
        });

        throw error;
      }
    };

    // Decides if a refusal means "the server does not know this symbol spelling". Only then is
    // another spelling tried.
    const isSymbolMiss = (attempt: Attempt): boolean => {
      // Only a 400 / 404 status, or a refusal inside a 200 answer, can be a symbol miss.
      const isHttpError = attempt.status === 400 || attempt.status === 404;
      if (!isHttpError && !attempt.graceful) return false;

      // Read the message text (from "message", "comment" or "error") in lower-case.
      const inner = unwrap(attempt.body);
      const msg = String(
        inner?.message ?? inner?.comment ?? inner?.error ?? attempt.body?.message ?? '',
      ).toLowerCase();

      // It is a symbol miss when the text mentions one of these phrases.
      return (
        msg.includes('market data') ||
        msg.includes('no quote') ||
        msg.includes('symbol not found') ||
        msg.includes('unknown symbol') ||
        msg.includes('instrument not found') ||
        msg.includes('not available')
      );
    };

    // STEP 4: the spellings to try. First the key under which the accepted spelling is remembered
    // for this session.
    const brokerCacheKey = getAcceptedSymbolCacheKey(cacheNamespace, callerSymbol);

    // The list of spellings: the one accepted last time, the caller's own, and the one from the
    // saved instrument list (only spellings of the SAME instrument).
    const candidates = buildMarketOrderSymbolCandidates({
      callerSymbol,
      acceptedSymbol: acceptedPendingOrderSymbolCache.get(brokerCacheKey) ?? null,
      cachedCatalogSymbol: resolveBrokerSymbolFromCache(callerSymbol, cacheNamespace),
    });

    // The accepted attempt (none yet).
    let accepted: Attempt | null = null;

    // The last refused attempt (none yet).
    let lastBad: Attempt | null = null;

    try {
      // Try the spellings one after the other.
      for (const candidate of candidates) {
        // Send with this spelling.
        const attempt = await sendOrder(candidate);

        // Accepted: stop trying.
        if (attempt.ok) {
          accepted = attempt;
          break;
        }

        // Refused: remember it.
        lastBad = attempt;

        // A refusal for any other reason (margin, market closed and so on) is final. Trying another
        // spelling would only hide the real reason.
        if (!isSymbolMiss(attempt)) break;
      }

      // Every known spelling was refused as "unknown symbol": download the broker's instrument list
      // and try its exact spelling once.
      if (!accepted && lastBad && isSymbolMiss(lastBad)) {
        const catalogSymbol = await resolveBrokerSymbol(callerSymbol, cacheNamespace);

        // Stop when the session changed during the download.
        assertOrderSessionCurrent();

        // Try it only when it is a spelling that was not tried yet.
        if (catalogSymbol && !candidates.includes(catalogSymbol)) {
          const attempt = await sendOrder(catalogSymbol);
          if (attempt.ok) {
            accepted = attempt;
          } else {
            lastBad = attempt;
          }
        }
      }

      // Nothing was accepted: build the error from the last refusal and throw it.
      if (!accepted) {
        // The status of the last refusal (400 when nothing could be sent).
        const status = lastBad?.status ?? 400;

        // For a refusal inside a 200 answer, use the server's comment or message. Otherwise use the
        // error body of the last refusal.
        const body = lastBad?.graceful
          ? {
            message: unwrap(lastBad.body)?.comment
              || unwrap(lastBad.body)?.message
              || 'Pending order rejected by the trading server.',
          }
          : (lastBad?.body ?? { message: 'Pending order rejected before a valid symbol candidate was available.' });

        // For "429 too many requests", keep the "retry-after" header, so the screen can tell the
        // user when to try again.
        const headers: Record<string, string> = {};
        if (status === 429 && lastBad?.response) {
          headers['retry-after'] = lastBad.response.headers.get('retry-after') || '';
        }

        // Throw the error. A refusal inside a 200 answer is reported as status 400.
        throw createTradingApiError(lastBad?.graceful ? 400 : status, body, headers);
      }

      // STEP 5: success. Check the session one more time.
      assertOrderSessionCurrent();

      // Remember the accepted spelling for the next order.
      acceptedPendingOrderSymbolCache.set(brokerCacheKey, accepted.symbol);

      // The real answer object.
      const finalData = unwrap(accepted.body);

      // The ticket of the new order (under any of its names).
      const ticket = finalData?.ticket ?? finalData?.order_ticket ?? finalData?.id;

      // If there is a ticket and the order is still waiting (not already filled, cancelled, expired
      // or rejected)...
      if (ticket && !['filled', 'cancelled', 'expired', 'rejected'].includes(String(finalData?.status).toLowerCase())) {
        // ...add it to the app's pending list at once, built from the request body plus the answer.
        // If that fails, nothing is lost: the pending list read below fixes it.
        try {
          upsertPendingOrder(owner, normalizePendingOrderDto({
            ...orderBody,
            ...finalData,
            ticket,
            account_login: Number(owner.accountLogin),
            symbol: accepted.symbol,
            status: 'PENDING',
            created_at: finalData.created_at ?? new Date().toISOString(),
          }, owner.accountLogin));
        } catch { /* The captured-account pending list remains authoritative. */ }
      }

      // Old screens read "price_open": copy the price into it when it is missing.
      if (finalData && typeof finalData === 'object' && finalData.price_open == null && finalData.price != null) {
        finalData.price_open = finalData.price;
      }

      // Return the answer to the caller.
      return finalData;
    } finally {
      // STEP 6: this part runs in every case (success or error).
      // Pending-create responses and failures are hints only. A captured-owner
      // list is authoritative, including timeout/abort/network unknown outcomes.
      // Start it without delaying or replacing the primary result.
      // If a request may have reached the server and the session is still the same, read the
      // server's pending list in the background (nobody waits for it). A failure there is only
      // logged.
      if (createRequestStarted && isActiveBrokerSessionOwnerStampCurrent(owner)) {
        void listPendingOrdersForCapturedOwner(owner).catch((error) => {
          warnOrderDiagnostic(
            '[RTX5 Pending Order] captured-owner reconciliation failed',
            error,
          );
        });
      }
    }
  });
};

// Forgets every remembered symbol spelling. It is called when the login session changes.
export function resetAcceptedPendingOrderSymbolCache(): void {
  acceptedPendingOrderSymbolCache.clear();
}

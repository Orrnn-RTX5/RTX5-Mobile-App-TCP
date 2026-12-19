// =================================================================================================
// FILE: orderCommands.ts
//
// WHAT THIS FILE DOES (in simple words)
// Sometimes the server does not finish a market order at once. Instead it answers "202 order
// accepted" together with an ID (the "client_order_id"). The app must then ask the server again and
// again: "is this order finished yet?". Asking again and again is called "polling". This file does
// that polling and reads the final answer: the order was filled, or it was rejected.
//
// THE RULES (from the backend contract, section 6.1)
//   - Ask every 500 ms.
//   - Stop after 30 seconds. If the order is still not final, the app shows "Confirmation Pending"
//     and checks the positions list instead.
//   - One single question may take at most 10 seconds.
//
// USED BY: placeMarketOrder.ts.
// =================================================================================================

/**
 * Asynchronous trade-command confirmation (backend contract v3, section 6.1).
 *
 * `POST /orders` and `POST /positions/{ticket}/close` can answer `202`:
 *   {"type":"order_accepted","status":"accepted","success":true,
 *    "client_order_id":"order-...","accepted_at":1790241500123}
 *
 * The client then polls
 *   GET /order-commands/{client_order_id}?account_login={login}
 * every 500 ms for up to 30 s. A final poll answer is
 *   {type:"order_filled", data:<fill>}  or
 *   {type:"order_rejected", error:{code,message,retryable}}.
 * If nothing is final after 30 s the caller shows "Confirmation Pending" and
 * reconciles through `GET /positions/{login}`.
 */
// apiClient sends a request to the trading server. It adds the server address and the login token
// for us.
import { apiClient } from '../apiClient';

// Error helpers: the special "confirmation pending" error code, the function that builds the normal
// app error, and the type of that error.
import {
  ORDER_CONFIRMATION_PENDING_CODE,
  createTradingApiError,
  type TradingApiError,
} from '../tradingErrors';

// Wait 500 ms between two questions (deterministic fallback interval).
export const ORDER_COMMAND_POLL_INTERVAL_MS = 500;

// Adaptive exponential backoff bounds (250 ms -> 2 s with jitter) for live HTTP polling.
const ORDER_COMMAND_POLL_INITIAL_BACKOFF_MS = 250;
const ORDER_COMMAND_POLL_MAX_BACKOFF_MS = 2_000;

const computeAdaptivePollDelayMs = (attempt: number): number => {
  const base = Math.min(
    ORDER_COMMAND_POLL_MAX_BACKOFF_MS,
    ORDER_COMMAND_POLL_INITIAL_BACKOFF_MS * (2 ** Math.min(attempt, 4)),
  );
  const jitterFactor = 0.75 + Math.random() * 0.5;
  return Math.max(
    ORDER_COMMAND_POLL_INITIAL_BACKOFF_MS,
    Math.min(ORDER_COMMAND_POLL_MAX_BACKOFF_MS, Math.round(base * jitterFactor)),
  );
};

// Stop asking after 30 seconds (30_000 ms; the "_" only makes the number easier to read).
export const ORDER_COMMAND_POLL_TIMEOUT_MS = 30_000;

// One single question may take at most 10 seconds. This stops one slow answer from using up the
// whole 30 seconds.
/** Per-poll HTTP budget; a single slow poll must not eat the whole window. */
export const ORDER_COMMAND_POLL_REQUEST_TIMEOUT_MS = 10_000;

// A plain object whose fields are not known yet ("field name -> any value").
type UnknownRecord = Record<string, unknown>;

// Helper: return the value as an object when it is a real object (not empty and not a list).
// Otherwise return null.
const asRecord = (value: unknown): UnknownRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;

// Helper: return text without spaces around it and in lower-case letters. Anything that is not text
// becomes empty text.
const lower = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';

// Is this the "order accepted, still working on it" answer? Yes when the HTTP status is 202, or
// when the body says type "order_accepted" or status "accepted".
/** True for the `202 order_accepted` envelope (status code or body shape). */
export const isOrderAcceptedResponse = (httpStatus: number, body: unknown): boolean => {
  // Status 202 alone is enough.
  if (httpStatus === 202) return true;

  // Otherwise look inside the body.
  const record = asRecord(body);

  // No body object: it is not the "accepted" answer.
  if (!record) return false;

  // Check the two body fields.
  return lower(record.type) === 'order_accepted' || lower(record.status) === 'accepted';
};

// The final result of an order. It is one of two shapes:
export type OrderCommandFinalResult =
  // "filled": the order was executed. "data" holds the fill details from the server.
  | Readonly<{ kind: 'filled'; data: UnknownRecord }>

  // "rejected": the order was refused. It holds the error code, the message, and "retryable" (true
  // when trying again may work).
  | Readonly<{
    kind: 'rejected';
    code: string;
    message: string;
    retryable: boolean;
  }>;

// Reads ONE polling answer. It returns the final result, or null when the order is not final yet.
/**
 * Parses one poll body. Returns null while the command is not final yet
 * (accepted / queued / unknown shape).
 */
export const parseOrderCommandResult = (value: unknown): OrderCommandFinalResult | null => {
  // The answer must be an object. Otherwise it is not final.
  const record = asRecord(value);
  if (!record) return null;

  // Read the answer type in lower-case.
  const type = lower(record.type);

  // The order was executed.
  if (type === 'order_filled') {
    // Take the fill details. Use an empty object when they are missing.
    const data = asRecord(record.data) ?? {};

    // Return a frozen (read-only) "filled" result.
    return Object.freeze({ kind: 'filled', data });
  }

  // The order was refused.
  if (type === 'order_rejected') {
    // Take the error details. Use an empty object when they are missing.
    const error = asRecord(record.error) ?? {};

    // The error code: the code inside the error details first; if there is none, the "error" field
    // when it is text; otherwise "ORDER_REJECTED". It is always written in capital letters.
    const code = typeof error.code === 'string' && error.code.trim()
      ? error.code.trim().toUpperCase()
      : typeof record.error === 'string' && record.error.trim()
        ? record.error.trim().toUpperCase()
        : 'ORDER_REJECTED';

    // The message: the message inside the error details first, then the top-level message,
    // otherwise a standard sentence.
    const message = typeof error.message === 'string' && error.message.trim()
      ? error.message.trim()
      : typeof record.message === 'string' && record.message.trim()
        ? record.message.trim()
        : 'The order was rejected by the trading server.';

    // Return a frozen "rejected" result. "retryable" is true only when the server said exactly
    // true.
    return Object.freeze({
      kind: 'rejected',
      code,
      message,
      retryable: error.retryable === true,
    });
  }

  // Any other type (for example "order_accepted") means: not final yet.
  return null;
};

// TTL and capacity bounds for recent realtime execution outcomes that arrive just
// before `pollOrderCommand` begins after a `202 order_accepted` HTTP response.
const REALTIME_OUTCOME_TTL_MS = 60_000;
const REALTIME_OUTCOME_MAX_ENTRIES = 200;

type RealtimeOrderOutcomeEntry = Readonly<{
  outcome: OrderCommandFinalResult;
  expiresAtMs: number;
}>;

const recentRealtimeOutcomes = new Map<string, RealtimeOrderOutcomeEntry>();
const realtimeOrderWaiters = new Map<string, Set<(outcome: OrderCommandFinalResult) => void>>();

const buildRealtimeOrderKey = (
  accountLogin: string | number | undefined,
  clientOrderId: string | undefined,
): string => {
  const login = String(accountLogin ?? '').trim();
  const id = String(clientOrderId ?? '').trim();
  return login && id ? `${login}\0${id}` : '';
};

const normalizeRealtimeEventName = (value: unknown): string =>
  lower(value).replace(/[_-]+/g, '.');

const toPositiveFiniteNumber = (value: unknown): number | undefined => {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
};

const parseValidTicket = (value: unknown): string | number | undefined => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return /^\d+$/.test(trimmed) && !/^0+$/.test(trimmed) ? trimmed : undefined;
  }

  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
};

const REALTIME_POSITION_EVENT_ACTIONS: Record<string, string> = {
  'position.opened': 'opened',
  'position.increased': 'increased',
  'position.decreased': 'decreased',
  'position.reversed': 'reversed',
  'position.closed': 'closed',
  'position.partial.close': 'partial_close',
};

const pruneRecentRealtimeOutcomes = (nowMs: number): void => {
  for (const [key, entry] of recentRealtimeOutcomes) {
    if (entry.expiresAtMs <= nowMs) recentRealtimeOutcomes.delete(key);
  }

  while (recentRealtimeOutcomes.size > REALTIME_OUTCOME_MAX_ENTRIES) {
    const oldestKey = recentRealtimeOutcomes.keys().next().value;
    if (oldestKey === undefined) break;
    recentRealtimeOutcomes.delete(oldestKey);
  }
};

const parseRealtimeOrderCommandOutcome = (
  clientOrderId: string,
  eventName: string,
  payload: unknown,
  envelope?: unknown,
): OrderCommandFinalResult | null => {
  const direct = parseOrderCommandResult(envelope) ?? parseOrderCommandResult(payload);
  if (direct) return direct;

  const normalizedEvent = normalizeRealtimeEventName(eventName);
  const row = asRecord(payload) ?? {};
  const env = asRecord(envelope);

  if (normalizedEvent === 'order.filled' || normalizedEvent === 'filled') {
    const data = asRecord(env?.data) ?? row;
    return Object.freeze({ kind: 'filled', data });
  }

  if (normalizedEvent === 'order.rejected' || normalizedEvent === 'rejected') {
    return parseOrderCommandResult({
      type: 'order_rejected',
      error: env?.error ?? row.error,
      message: env?.message ?? row.message,
    });
  }

  const mappedAction = REALTIME_POSITION_EVENT_ACTIONS[normalizedEvent];
  if (!mappedAction) return null;

  const ticket = parseValidTicket(row.position_ticket ?? row.ticket ?? row.id);
  const priceOpen = toPositiveFiniteNumber(row.price_open ?? row.price);
  const priceClose = toPositiveFiniteNumber(row.price_close);
  const executionPrice = priceOpen ?? priceClose;
  if (ticket === undefined || executionPrice === undefined) return null;

  const symbol = typeof row.symbol === 'string' ? row.symbol.trim() : '';
  const sideRaw = lower(row.side);
  const side = sideRaw === 'buy' || sideRaw === 'sell' ? sideRaw : undefined;
  const volume = toPositiveFiniteNumber(row.opened_volume ?? row.volume);

  // `position.opened` must satisfy `confirmedPositionFill` when converting to a position row.
  if (mappedAction === 'opened' && (!symbol || !side || volume === undefined)) {
    return null;
  }

  const orderTicket = parseValidTicket(row.order_ticket);
  const timeValue = row.time ?? row.open_time ?? row.time_create ?? row.closed_at;

  // Unversioned WS position events must not leak unconfirmed SL/TP onto the receipt/fill.
  const data: UnknownRecord = {
    status: 'filled',
    action: mappedAction,
    position_ticket: ticket,
    ticket,
    price: executionPrice,
    ...(priceOpen !== undefined ? { price_open: priceOpen } : {}),
    ...(priceClose !== undefined ? { price_close: priceClose } : {}),
    ...(orderTicket !== undefined ? { order_ticket: orderTicket } : {}),
    ...(symbol ? { symbol } : {}),
    ...(side ? { side } : {}),
    ...(volume !== undefined ? { volume } : {}),
    ...(typeof row.profit === 'number' && Number.isFinite(row.profit) ? { profit: row.profit } : {}),
    ...(typeof row.commission === 'number' && Number.isFinite(row.commission) ? { commission: row.commission } : {}),
    ...(timeValue !== undefined && timeValue !== null ? { time: timeValue } : {}),
    client_order_id: clientOrderId,
  };

  return Object.freeze({ kind: 'filled', data });
};

/**
 * Notifies pending `pollOrderCommand` waiters when the authenticated trade
 * WebSocket pushes an execution confirmation carrying `client_order_id`,
 * avoiding 500ms HTTP poll delays and Android per-host HTTP queueing.
 */
export const notifyOrderCommandRealtimeEvent = (input: Readonly<{
  clientOrderId?: string;
  accountLogin?: string | number;
  eventName: string;
  payload: unknown;
  envelope?: unknown;
  nowMs?: number;
}>): boolean => {
  const key = buildRealtimeOrderKey(input.accountLogin, input.clientOrderId);
  if (!key) return false;
  const clientOrderId = String(input.clientOrderId).trim();
  const outcome = parseRealtimeOrderCommandOutcome(
    clientOrderId,
    input.eventName,
    input.payload,
    input.envelope,
  );

  if (!outcome) return false;

  const nowMs = input.nowMs ?? Date.now();
  const waiters = realtimeOrderWaiters.get(key);
  if (waiters && waiters.size > 0) {
    realtimeOrderWaiters.delete(key);
    for (const resolve of waiters) {
      try {
        resolve(outcome);
      } catch {
        // Ignore waiter errors so remaining waiters still settle cleanly.
      }
    }

    return true;
  }

  pruneRecentRealtimeOutcomes(nowMs);
  recentRealtimeOutcomes.delete(key);
  recentRealtimeOutcomes.set(key, Object.freeze({
    outcome,
    expiresAtMs: nowMs + REALTIME_OUTCOME_TTL_MS,
  }));

  return true;
};

/** Clears buffered realtime order outcomes and pending waiters across session resets. */
export const resetOrderCommandRealtimeCache = (): void => {
  recentRealtimeOutcomes.clear();
  realtimeOrderWaiters.clear();
};

const consumeRealtimeOrderCommandOutcome = (
  accountLogin: string | number,
  clientOrderId: string,
  nowMs: number,
): OrderCommandFinalResult | null => {
  const key = buildRealtimeOrderKey(accountLogin, clientOrderId);
  if (!key) return null;
  const entry = recentRealtimeOutcomes.get(key);
  if (!entry) return null;
  recentRealtimeOutcomes.delete(key);

  return entry.expiresAtMs > nowMs ? entry.outcome : null;
};

const createRealtimeOrderCommandWaiter = (
  accountLogin: string | number,
  clientOrderId: string,
) => {
  const key = buildRealtimeOrderKey(accountLogin, clientOrderId);
  let listener: ((outcome: OrderCommandFinalResult) => void) | null = null;
  const promise = new Promise<OrderCommandFinalResult>((resolve) => {
    if (!key) return;
    listener = resolve;
    const set = realtimeOrderWaiters.get(key) ?? new Set();
    set.add(resolve);
    realtimeOrderWaiters.set(key, set);
  });

  const dispose = () => {
    if (!key || !listener) return;
    const set = realtimeOrderWaiters.get(key);
    if (set) {
      set.delete(listener);
      if (set.size === 0) realtimeOrderWaiters.delete(key);
    }

    listener = null;
  };

  return { promise, dispose };
};

// Turns a "rejected" result into the normal app error (HTTP status 400), so the screens can show it
// like any other order error.
/** Converts a final rejection into the shared trading error type. */
export const createOrderCommandRejectedError = (
  result: Extract<OrderCommandFinalResult, { kind: 'rejected' }>,
): TradingApiError => createTradingApiError(400, {
  // Pass the normalized uppercase error code.
  error: result.code,

  // Pass the human-readable rejection message.
  message: result.message,

  // Pass whether the server marked this rejection as retryable.
  retryable: result.retryable,
});

// Builds the error used when 30 seconds have passed without a final answer. The screens show it as
// "Confirmation Pending". It keeps the order ID, so the order can still be found later.
/** App-local error surfaced as "Confirmation Pending" by classifyTradingError. */
export const createOrderConfirmationPendingError = (
  clientOrderId: string,
): TradingApiError => createTradingApiError(202, {
  // Special error code recognized by `classifyTradingError` as "Confirmation Pending".
  error: ORDER_CONFIRMATION_PENDING_CODE,

  // Explanation message when polling reaches the 30-second deadline without a final status.
  message: 'The server accepted the request but did not confirm it within 30 seconds.',

  // Preserve the `client_order_id` for diagnostics and follow-up tracking.
  client_order_id: clientOrderId,
});

// What one polling request gives back: the HTTP status and the body.
export type OrderCommandPollResponse = Readonly<{ status: number; body: unknown }>;

// The settings for polling. Only the first two are needed; the others have default values (tests
// pass their own).
export type PollOrderCommandOptions = Readonly<{
  // The order ID from the server's "accepted" answer.
  clientOrderId: string;

  // The trading account number.
  accountLogin: string | number;

  // Optional check that runs between the steps. It throws an error to stop polling (for example
  // when the user logged out).
  /** Throws (for example StaleBrokerSessionError) to abort polling. */
  assertCurrent?: () => void;

  // Optional: a custom function that does one polling request.
  fetchCommand?: (path: string, signal?: AbortSignal) => Promise<OrderCommandPollResponse>;

  // Optional: a custom "wait" function.
  sleep?: (ms: number) => Promise<void>;

  // Optional: a custom clock that returns the time in milliseconds.
  now?: () => number;

  // Optional: a different waiting time between questions.
  intervalMs?: number;

  // Optional: a different total time limit.
  timeoutMs?: number;
}>;

// The polling result: "filled", "rejected", or "pending" (no final answer before the time limit).
export type PollOrderCommandOutcome =
  | OrderCommandFinalResult
  | Readonly<{ kind: 'pending' }>;

// Builds the address to ask, for example "/order-commands/order-abc?account_login=200074".
// encodeURIComponent makes the values safe to use inside an address.
export const buildOrderCommandPath = (
  clientOrderId: string,
  accountLogin: string | number,
): string =>
  `/order-commands/${encodeURIComponent(clientOrderId)}?account_login=${encodeURIComponent(String(accountLogin))}`;

// The normal way to ask the server once.
const defaultFetchCommand = async (
  path: string,
  signal?: AbortSignal,
): Promise<OrderCommandPollResponse> => {
  // Send a GET request with the 10-second limit.
  const response = await apiClient(path, {
    method: 'GET',
    headers: { accept: 'application/json' },
    timeoutMs: ORDER_COMMAND_POLL_REQUEST_TIMEOUT_MS,
    ...(signal ? { signal } : {}),
  });

  // Read the body as JSON. If the body is not valid JSON, use null.
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  // Give back the status and the body.
  return { status: response.status, body };
};

// The normal "wait": a promise that finishes after "ms" milliseconds.
const defaultSleep = (ms: number) => new Promise<void>((resolve) => {
  setTimeout(resolve, ms);
});

// -------------------------------------------------------------------------------------------------
// The polling loop
// -------------------------------------------------------------------------------------------------
// Keeps asking until there is a final answer or the time is up. Network errors, "404 not found yet"
// and "not final" answers do not stop it. Only the "assertCurrent" check can stop it early.
/**
 * Polls until the command is final or the window closes. Transport errors,
 * `404 ORDER_COMMAND_NOT_FOUND` (not yet visible) and non-final bodies keep
 * polling; only `assertCurrent` can abort early.
 */
export const pollOrderCommand = async (
  options: PollOrderCommandOptions,
): Promise<PollOrderCommandOutcome> => {
  // Use the given helpers, or the normal ones.
  const fetchCommand = options.fetchCommand ?? defaultFetchCommand;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const intervalMs = options.intervalMs ?? ORDER_COMMAND_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? ORDER_COMMAND_POLL_TIMEOUT_MS;
  const useAdaptiveBackoff =
    options.intervalMs === undefined && !options.sleep && !options.now;
  let pollAttempt = 0;
  let activeRequestController: AbortController | null = null;
  const nextPollDelayMs = (): number => {
    const delay = useAdaptiveBackoff ? computeAdaptivePollDelayMs(pollAttempt) : intervalMs;
    pollAttempt += 1;
    return delay;
  };

  // The address to ask.
  const path = buildOrderCommandPath(options.clientOrderId, options.accountLogin);

  // The moment polling must stop: now + time limit.
  const deadline = now() + timeoutMs;

  options.assertCurrent?.();
  const initialRealtime = consumeRealtimeOrderCommandOutcome(
    options.accountLogin,
    options.clientOrderId,
    Date.now(),
  );

  if (initialRealtime) {
    return initialRealtime;
  }

  const realtimeWaiter = createRealtimeOrderCommandWaiter(
    options.accountLogin,
    options.clientOrderId,
  );

  try {
    // Repeat until the deadline or instant WebSocket execution confirmation.
    while (now() < deadline) {
      // Stop at once when the session is not current any more.
      options.assertCurrent?.();

      const cachedRealtime = consumeRealtimeOrderCommandOutcome(
        options.accountLogin,
        options.clientOrderId,
        Date.now(),
      );

      if (cachedRealtime) {
        return cachedRealtime;
      }

      const requestController =
        typeof AbortController !== 'undefined' ? new AbortController() : null;
      activeRequestController = requestController;
      const fetchPromise = requestController
        ? fetchCommand(path, requestController.signal)
        : fetchCommand(path);

      // Ignore late rejection if the WebSocket confirms the order first.
      fetchPromise.catch(() => undefined);

      let settled:
        | { source: 'http'; response: OrderCommandPollResponse }
        | { source: 'realtime'; outcome: OrderCommandFinalResult };

      try {
        settled = await Promise.race([
          fetchPromise.then((response) => ({ source: 'http' as const, response })),
          realtimeWaiter.promise.then((outcome) => ({ source: 'realtime' as const, outcome })),
        ]);
      } catch (error) {
        activeRequestController = null;
        // The request failed (for example there is no network). First check the session again...
        options.assertCurrent?.();

        // ...stop polling when the error says that the login session changed...
        if (error && typeof error === 'object' && (error as { name?: string }).name === 'StaleBrokerSessionError') {
          throw error;
        }

        // ...otherwise wait (waking immediately if WebSocket confirms first) and try again.
        const remaining = deadline - now();
        if (remaining > 0) {
          const sleepOutcome = await Promise.race([
            sleep(Math.min(nextPollDelayMs(), remaining)).then(() => null),
            realtimeWaiter.promise,
          ]);

          if (sleepOutcome) {
            options.assertCurrent?.();
            return sleepOutcome;
          }
        }

        continue;
      }

      // There is an answer. Check the session again first.
      if (settled.source === 'realtime') {
        requestController?.abort();
        activeRequestController = null;
        options.assertCurrent?.();
        return settled.outcome;
      }
      activeRequestController = null;
      options.assertCurrent?.();

      // Only an explicit order_filled / order_rejected body is final, whatever
      // the HTTP status; everything else (404 not yet visible, 5xx) keeps polling.
      const result = parseOrderCommandResult(settled.response.body);
      if (result) return result;

      // Wait (waking immediately on WebSocket execution confirmation) and ask again.
      const remaining = deadline - now();
      if (remaining > 0) {
        const sleepOutcome = await Promise.race([
          sleep(Math.min(nextPollDelayMs(), remaining)).then(() => null),
          realtimeWaiter.promise,
        ]);

        if (sleepOutcome) {
          options.assertCurrent?.();
          return sleepOutcome;
        }
      }
    }

    // Time is up without a final answer: return "pending".
    return Object.freeze({ kind: 'pending' });
  } finally {
    activeRequestController?.abort();
    activeRequestController = null;
    realtimeWaiter.dispose();
  }
};

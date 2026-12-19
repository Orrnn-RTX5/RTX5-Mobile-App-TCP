// =================================================================================================
// FILE: pendingOrders.ts
//
// WHAT THIS FILE DOES (in simple words)
// Everything for pending orders that ALREADY exist on the server:
//   - READ the list of pending orders of the logged-in account,
//   - MODIFY a pending order (price, limit price, Stop Loss, Take Profit, expiry),
//   - CANCEL a pending order,
//   - clean ("normalize") the order rows that the server sends.
// Placing a NEW pending order is done in placePendingOrder.ts.
//
// SAFETY RULES USED EVERYWHERE IN THIS FILE
//   - Every action saves the logged-in session (the "owner") at the start and checks it again after
//     every wait. If the user switched account or logged out, the action stops with
//     StaleBrokerSessionError, so an old answer can never change the new account.
//   - Every change gets one request ID ("client_order_id"). A retry of the same change sends the
//     SAME ID, so the server sees that it is a repeat and does not do the change twice.
//   - After every change the real list is read again from the server ("reconciliation"), because
//     that list is the final truth.
//   - Prices are sent as exact decimal text (for example "1.0845"), never as rounded floating point
//     numbers.
//
// WORDS USED IN THIS FILE
//   - owner: the saved snapshot of the logged-in session (broker, account, login, tokens).
//   - ticket: the ID number of the pending order.
//   - 202 accepted: the server received the change but has not finished it yet.
//   - 503: the server is busy for a moment; the app waits and tries again (1 s, 2 s, 4 s).
// =================================================================================================

// Session helpers: take a snapshot ("owner stamp") of the logged-in session, check that this exact
// session is still active, and the type of the snapshot.
import {
  // Captures an immutable snapshot of the currently logged-in broker session.
  captureActiveBrokerSessionOwnerStamp,

  // Checks whether a captured session snapshot is still the active one.
  isActiveBrokerSessionOwnerStampCurrent,

  // Type of the immutable broker session snapshot.
  type ActiveBrokerSessionOwnerStamp,
} from '../../state/activeBrokerSession';

// apiClient sends a normal HTTPS request to the trading server. It adds the server address and the
// login token for us.
import { apiClient } from '../apiClient';
import { assertLiveOrdersAllowed } from '../../features/bar-replay/liveOrderGuard';

// The fast binary TCP order connection: the action numbers for "cancel pending" and "modify
// pending", the flags that mean "clear Stop Loss" and "clear Take Profit", and the function that
// sends a binary order and returns an HTTP-like answer (or null when the fast connection is not
// available).
import {
  // Binary TCP action code for cancelling a pending order.
  BIN_ACTION_CANCEL_PENDING,

  // Binary TCP action code for modifying a pending order.
  BIN_ACTION_MODIFY_PENDING,

  // Binary TCP bit-flag indicating that Stop Loss should be cleared.
  BIN_FLAG_CLEAR_SL,

  // Binary TCP bit-flag indicating that Take Profit should be cleared.
  BIN_FLAG_CLEAR_TP,

  // Sends a binary TCP order frame and wraps the reply as an HTTP `Response` (or null).
  executeBinaryOrderAsHttpResponse,
} from '../binaryTcpOrderClient';

// The error used when the login session changed.
import { StaleBrokerSessionError } from '../brokerApi';

// Stops the change when it sets or clears Stop Loss / Take Profit but this broker does not allow
// that.
import { assertActivePendingProtectionAllowed } from '../sltpCapabilityGuard';

// Creates a new random unique ID.
import { createUuidV4 } from '../tradeIdempotency';

// Computes the expiry time for DAY / GTD / SPECIFIED_DAY orders; and the type of the expiry mode.
import {
  ORDER_TIME_SPECIFIED_DAY,
  pendingExpiry,
  pendingTimeTypeCode,
  type PendingTimeInForce,
} from '../../domain/pendingOrders';

// The app's pending-orders store: replace the whole list, remove one order, add or update one
// order, and read the store.
import { publishPendingOrdersSnapshot, removePendingOrder, upsertPendingOrder, usePendingOrdersState } from '../../state/pendingOrdersState';

// Builds the normal app error from an HTTP status and an error body.
import { createTradingApiError } from '../tradingErrors';

// Checks that a value is a whole number above 0, and gives it back both as a number and as text for
// the web address.
import { normalizePositiveSafeIntegerPathSegment } from '../positions/modifyPositionWire';

// Turns a type label into one of the six official pending types.
import { normalizePendingOrderReadType } from './pendingOrderPayload';

// The type that lists the six pending order types.
import type { PendingOrderType } from './types';

// A plain object whose fields are not known yet ("field name -> any value").
type UnknownRecord = Record<string, unknown>;

// -------------------------------------------------------------------------------------------------
// Time settings
// -------------------------------------------------------------------------------------------------
// The server may take up to 25 seconds for a change, so the app waits up to 35 seconds.
/** The server waits up to 25 s for pending mutations; client timeout must be >= 30 s. */
export const PENDING_ORDER_MUTATION_TIMEOUT_MS = 35_000;

// When the server answers "503 busy", try again after 1 s, then 2 s, then 4 s (at most 3 times).
/** 503 temporary server condition retry schedule (1 s, 2 s, 4 s, max 3 retries). */
export const PENDING_ORDER_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

// After a "202 accepted" answer, wait 1.5 s before reading the list, so the server has time to
// finish the change.
/** HTTP 202 accepted follow-up list refresh delay (1-2 s). */
export const PENDING_ORDER_ACCEPTED_RECONCILE_DELAY_MS = 1_500;

// -------------------------------------------------------------------------------------------------
// Data shapes
// -------------------------------------------------------------------------------------------------
// One pending order as the app keeps it. Prices and volume are exact decimal text, or null when not
// set. Times are Unix seconds.
/**
 * Pending list row (contract 6.3): `ticket, account_login, symbol, type,
 * volume, price, status, time_setup, state_version, price_limit,
 * trigger_phase` plus optional `price_sl, price_tp, time_expiry, time_done,
 * comment`. Stop-limit rows are readable (placing them stays locked).
 */
export type PendingOrderReadModel = Readonly<{
  // The order ID.
  ticket: number;

  // The trading account number.
  accountLogin: number;

  // The instrument, in capital letters.
  symbol: string;

  // One of the six pending types.
  type: PendingOrderType;

  // For example "pending".
  status: string;

  // When the order was created.
  timeSetup: number;

  // The size in lots.
  volume: string | null;

  // The trigger price.
  price: string | null;

  // The limit price (stop-limit orders only).
  priceLimit: string | null;

  // Stop Loss price.
  sl: string | null;

  // Take Profit price.
  tp: string | null;

  // When the order expires (null = never).
  expiry: number | null;

  // When the order was finished (filled, cancelled and so on).
  timeDone: number | null;

  // Free text.
  comment: string | null;

  // A version number from the server that goes up with every change of the order.
  stateVersion: string | null;

  // The trigger state that the server reports, for example "armed".
  triggerPhase: string | null;

  // How long the order stays: GTC, DAY or GTD.
  timeInForce: PendingTimeInForce;
}>;

// What a screen may change on a pending order. Every field is optional; only the given fields are
// changed.
export type ModifyPendingOrderInput = Readonly<{
  // A new trigger price.
  price?: number | string;

  // A new limit price (stop-limit orders only).
  price_limit?: number | string;

  // A new Stop Loss; null, "" or 0 removes it.
  sl?: number | string | null;

  // A new Take Profit; null, "" or 0 removes it.
  tp?: number | string | null;

  // A new expiry time in Unix seconds; null removes it.
  expiry?: number | null;

  // A new expiry mode.
  time_in_force?: PendingTimeInForce;

  // Optional safety check: change the order only if it still has this version number.
  expected_version?: number | string | null;
}>;

// Optional settings for modify and cancel.
export type PendingOrderMutationOptions = Readonly<{
  // clientOrderId / idempotencyKey: pass the same ID again only to retry the exact same change;
  // leave it out for a new change.
  /**
   * Reuse only for an exact retry of the same ticket and canonical payload.
   * Omit for a genuinely new user intent.
   */
  clientOrderId?: string;
  idempotencyKey?: string;

  // Lets the caller cancel the request.
  signal?: AbortSignal;

  // The time limit and the waiting times. The defaults are the values above (tests pass small
  // ones).
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
  acceptedRetryDelayMs?: number;
}>;

// The result of modify and cancel:
export type PendingOrderReconciliationResult = Readonly<{
  // the order ID,
  ticket: number;

  // "present" (the order is still in the server list) or "absent" (it is gone),
  outcome: 'present' | 'absent';

  // the order row from the server list (or null),
  order: PendingOrderReadModel | null;

  // and the request ID that was used.
  idempotencyKey: string;
  clientOrderId?: string;
}>;

// A short name for the session snapshot type.
type PendingOrderOwner = ActiveBrokerSessionOwnerStamp;

// Fields that can NOT be changed on a pending order. Sending one of them is an error.
const REFUSED_MODIFY_FIELDS = [
  'volume',
  'symbol',
  'side',
  'comment',
  'trailing_stop',
  'trailing_step',
  'magic',
] as const;

// Helper: does the object really have this field (even when its value is undefined)?
const hasOwn = (value: UnknownRecord, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

// Helper: return the value as an object when it is a real object (not empty and not a list).
// Otherwise null.
const asRecord = (value: unknown): UnknownRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;

// -------------------------------------------------------------------------------------------------
// Small helpers
// -------------------------------------------------------------------------------------------------
// Waits "ms" milliseconds. After the wait it checks that the session is still the same (otherwise
// it fails). The caller can stop the wait early with "signal".
const sleepWithOwner = (
  ms: number,
  owner: PendingOrderOwner,
  signal?: AbortSignal,
): Promise<void> =>
  new Promise((resolve, reject) => {
    // Already stopped before the start: fail at once.
    if (signal?.aborted) {
      reject(new Error('Pending-order request aborted.'));
      return;
    }

    // Start the timer. When it ends: check the session, then finish.
    const timer = setTimeout(() => {
      try {
        assertPendingOrderOwnerCurrent(owner);
        resolve();
      } catch (error) {
        reject(error);
      }
    }, Math.max(0, ms));

    // When the caller stops the request: cancel the timer and fail.
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new Error('Pending-order request aborted.'));
        },
        { once: true },
      );
    }
  });

// The allowed shape of a request ID: 8 to 64 characters; letters, digits and . _ : - only; it must
// start with a letter or a digit.
const CLIENT_ORDER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/;

// Picks the request ID for a change: the given clientOrderId, else the given idempotencyKey, else a
// new random ID. A wrong shape is an error.
const resolvePendingMutationClientOrderId = (
  options: PendingOrderMutationOptions,
): string => {
  const candidate =
    options.clientOrderId?.trim() ||
    options.idempotencyKey?.trim() ||
    createUuidV4();

  if (!CLIENT_ORDER_ID_PATTERN.test(candidate)) {
    throw createTradingApiError(400, {
      error: 'CLIENT_ORDER_ID_REQUIRED',
      message: 'Pending-order client_order_id must be 8 to 64 allowed characters.',
    });
  }

  return candidate;
};

// Reads the error code (in capital letters) from an error, wherever it is stored. Returns null when
// there is none.
const extractPendingErrorCode = (error: unknown): string | null => {
  const rec = asRecord(error);
  if (!rec) return null;
  if (typeof rec.code === 'string' && rec.code.trim()) return rec.code.trim().toUpperCase();
  const data = asRecord(rec.data) ?? asRecord(rec.payload);
  if (typeof data?.error === 'string' && data.error.trim()) return data.error.trim().toUpperCase();
  if (typeof data?.code === 'string' && data.code.trim()) return data.code.trim().toUpperCase();

  return null;
};

// Is this error a network problem or a time-out, so that the result of the request is UNKNOWN?
const isNetworkOrTimeoutError = (
  error: unknown,
  signal?: AbortSignal,
): boolean => {
  // No error, or the caller stopped the request: no.
  if (!error || signal?.aborted) return false;

  // A session change: no.
  if (error instanceof StaleBrokerSessionError) {
    return false;
  }

  // The server answered with a status code: no (the result is known).
  if (typeof error === 'object' && 'status' in error && typeof (error as { status?: unknown }).status === 'number') {
    return false;
  }

  // Anything else: yes, a network or time-out problem.
  return true;
};

// Takes the snapshot of the logged-in session. Fails when nobody is logged in.
const capturePendingOrderOwner = (): PendingOrderOwner => {
  const owner = captureActiveBrokerSessionOwnerStamp();
  if (!owner) {
    throw new StaleBrokerSessionError();
  }

  return owner;
};

// Is this exact session still the active one?
const isPendingOrderOwnerCurrent = (owner: PendingOrderOwner): boolean =>
  isActiveBrokerSessionOwnerStampCurrent(owner);

// The same check, but it throws StaleBrokerSessionError when the session changed.
const assertPendingOrderOwnerCurrent = (owner: PendingOrderOwner): void => {
  if (!isPendingOrderOwnerCurrent(owner)) {
    throw new StaleBrokerSessionError();
  }
};

// -------------------------------------------------------------------------------------------------
// Exact decimal text
// -------------------------------------------------------------------------------------------------
// Turns a price or volume into exact decimal text, for example 1.0845 -> "1.0845" and "1.08000" ->
// "1.08". It must be above 0 and may have at most 8 decimals; otherwise it throws an "invalid
// input" error.
const toCanonicalDecimalString = (
  value: number | string,
  label: string,
): string => {
  let raw: string;

  // A number: write it with 8 decimals and remove the zeros at the end. If that text is not exactly
  // the same number (it had more than 8 decimals), it is invalid.
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      raw = '';
    } else {
      raw = value.toFixed(8).replace(/(?:\.0+|(\.\d+?)0+)$/, '$1');
      if (Number(raw) !== value) raw = '';
    }
  } else {
    // Text: only remove the spaces around it.
    raw = value.trim();
  }

  // The text must be digits with an optional "." and 1 to 8 decimals, and it must not be zero.
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,8})?$/.test(raw) || !/[1-9]/.test(raw)) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: `${label} must be a positive decimal with at most 8 fractional digits.`,
    });
  }

  // Remove extra zeros at the start and at the end.
  return raw.replace(/^0+(?=\d)/, '').replace(/(?:\.0+|(\.\d+?)0+)$/, '$1');
};

// Turns a price or volume FROM THE SERVER into exact decimal text. A bad value means the server
// answer is broken (error 502).
const normalizeResponseDecimal = (
  value: unknown,
  label: string,
): string => {
  if (typeof value === 'string') {
    return toCanonicalDecimalString(value, label);
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const fixed = value.toFixed(8).replace(/(?:\.0+|(\.\d+?)0+)$/, '$1');
    return toCanonicalDecimalString(fixed, label);
  }

  throw createTradingApiError(502, {
    error: 'INVALID_RESPONSE',
    message: `Pending-order ${label} is malformed.`,
  });
};

// Reads a decimal value that the server may send under several field names. The first name that
// exists wins. null, a missing value or 0 means "not set".
const readDecimalFamily = (
  record: UnknownRecord,
  keys: readonly string[],
  label: string,
): string | null => {
  for (const key of keys) {
    if (!hasOwn(record, key)) continue;
    const value = record[key];
    if (value === null || value === undefined || Number(value) === 0) return null;

    return normalizeResponseDecimal(value, label);
  }

  return null;
};

// Reads a time that the server may send under several field names: Unix seconds, or a date text.
// null means "not set". A bad time means the server answer is broken (error 502).
const readOptionalUnixSeconds = (
  record: UnknownRecord,
  keys: readonly string[],
  label: string,
): number | null => {
  for (const key of keys) {
    if (!hasOwn(record, key)) continue;
    const value = record[key];
    if (value === null || value === undefined) return null;
    const numeric = typeof value === 'string' && !/^\d+$/.test(value)
      ? Math.floor(Date.parse(value) / 1000) : Number(value);
    if (!Number.isSafeInteger(numeric) || numeric <= 0 || numeric >= 1e11) {
      throw createTradingApiError(502, {
        error: 'INVALID_RESPONSE',
        message: `Pending-order ${label} is malformed.`,
      });
    }

    return numeric;
  }

  return null;
};

// -------------------------------------------------------------------------------------------------
// Cleaning one pending order row from the server
// -------------------------------------------------------------------------------------------------
// Turns one raw row into the PendingOrderReadModel shape above. If an important field is missing or
// broken, the whole answer is treated as invalid (error 502), so wrong data is never shown.
export const normalizePendingOrderDto = (
  value: unknown,
  fallbackAccountLogin?: string | number,
): PendingOrderReadModel => {
  // The row can be the order itself or wrapped in "data".
  const record = asRecord(asRecord(value)?.data) ?? asRecord(value);
  if (!record) {
    throw createTradingApiError(502, {
      error: 'INVALID_RESPONSE',
      message: 'Pending-order list contains a non-object row.',
    });
  }

  // The ticket ("ticket", "id" or "order_ticket") and the account number must be whole numbers
  // above 0. When the row has no account number, the logged-in account is used.
  let ticket: number;
  let accountLogin: number;
  try {
    ticket = normalizePositiveSafeIntegerPathSegment(
      (record.ticket ?? record.id ?? record.order_ticket) as string | number,
      'Pending-order ticket',
    ).numeric;

    accountLogin = normalizePositiveSafeIntegerPathSegment(
      (record.account_login ?? fallbackAccountLogin) as string | number,
      'Pending-order account login',
    ).numeric;
  } catch {
    throw createTradingApiError(502, {
      error: 'INVALID_RESPONSE',
      message: 'Pending-order ticket or account identity is malformed.',
    });
  }

  // The symbol in capital letters.
  const symbol = typeof record.symbol === 'string'
    ? record.symbol.trim().toUpperCase()
    : '';

  // One of the six pending types.
  const type = normalizePendingOrderReadType(record.type);

  // The status text.
  const status = typeof record.status === 'string' ? record.status.trim() : '';

  // When the order was created.
  const timeSetup = readOptionalUnixSeconds(record, ['time_setup', 'created_at', 'time_create'], 'setup time');

  // All four of these are needed.
  if (!symbol || !type || !status || timeSetup === null) {
    throw createTradingApiError(502, {
      error: 'INVALID_RESPONSE',
      message: 'Pending-order identity or lifecycle fields are malformed.',
    });
  }

  // The expiry time (under any of its three names).
  const expiry = readOptionalUnixSeconds(
    record,
    ['time_expiry', 'expiry', 'expiration'],
    'expiry',
  );

  // The expiry mode: honour explicit time_in_force or wire time_type (0..3), and when
  // time_in_force is missing with a non-null expiry and time_type !== 3, derive GTD (not GTC)
  // so editing SL/TP on an existing expiring order preserves its expiration.
  const explicitTimeInForce = String(record.time_in_force ?? '').trim().toUpperCase();
  const numericTimeType =
    record.time_type !== undefined && record.time_type !== null && record.time_type !== ''
      ? Number(record.time_type)
      : NaN;
  const derivedTimeInForce: PendingTimeInForce =
    ['GTC', 'DAY', 'GTD', 'SPECIFIED_DAY'].includes(explicitTimeInForce)
      ? (explicitTimeInForce as PendingTimeInForce)
      : numericTimeType === ORDER_TIME_SPECIFIED_DAY
        ? 'SPECIFIED_DAY'
        : numericTimeType === 1
          ? 'DAY'
          : numericTimeType === 2
            ? 'GTD'
            : expiry !== null
              ? 'GTD'
              : 'GTC';

  // Build the clean, read-only row.
  return Object.freeze({
    ticket,
    accountLogin,
    symbol,
    type,
    status,
    timeSetup,

    // Decimal values: the most exact field name comes first (for example "price_decimal" before
    // "price").
    volume: readDecimalFamily(record, ['volume_decimal', 'volume_exact', 'volume'], 'volume'),
    price: readDecimalFamily(record, ['price_decimal', 'price_exact', 'price'], 'trigger price'),
    priceLimit: readDecimalFamily(record, ['price_limit_decimal', 'price_limit_exact', 'price_limit'], 'limit price'),
    sl: readDecimalFamily(
      record,
      ['sl_decimal', 'sl_exact', 'price_sl_exact', 'sl', 'price_sl'],
      'Stop Loss',
    ),
    tp: readDecimalFamily(
      record,
      ['tp_decimal', 'tp_exact', 'price_tp_exact', 'tp', 'price_tp'],
      'Take Profit',
    ),

    // The expiry, the finish time, the comment, the version number and the trigger state.
    expiry,
    timeDone: readOptionalUnixSeconds(record, ['time_done', 'filled_at', 'cancelled_at', 'updated_at'], 'completion time'),
    comment: typeof record.comment === 'string' ? record.comment : null,
    stateVersion: record.state_version === undefined || record.state_version === null
      ? null
      : String(record.state_version),
    triggerPhase: typeof record.trigger_phase === 'string' ? record.trigger_phase : null,

    timeInForce: derivedTimeInForce,
  });
};

// -------------------------------------------------------------------------------------------------
// Building the body of a MODIFY request
// -------------------------------------------------------------------------------------------------
// Checks the change and builds the body. Prices become exact decimal text; removing Stop Loss /
// Take Profit is sent as null.
export const buildModifyPendingOrderRequestBody = (
  input: ModifyPendingOrderInput,
  nowUnixSeconds = Math.floor(Date.now() / 1000),
): Readonly<Record<string, string | number | null>> => {
  // The input as a plain object, and the new, empty body.
  const source = input as UnknownRecord;
  const body: Record<string, string | number | null> = {};

  // Fields that cannot be changed (volume, symbol, side and so on) are refused.
  for (const refused of REFUSED_MODIFY_FIELDS) {
    if (hasOwn(source, refused) && source[refused] !== undefined) {
      throw createTradingApiError(400, {
        error: 'INVALID_INPUT',
        message: `Pending-order field "${refused}" cannot be modified.`,
      });
    }
  }

  // A new trigger price must be a real value. It is sent as exact decimal text.
  if (hasOwn(source, 'price')) {
    if (input.price === null || input.price === undefined) {
      throw createTradingApiError(400, {
        error: 'INVALID_INPUT',
        message: 'Pending trigger price cannot be null.',
      });
    }

    body.price = toCanonicalDecimalString(input.price, 'Pending trigger price');
  }

  // A new limit price must be a real value. It is sent as exact decimal text.
  if (hasOwn(source, 'price_limit')) {
    if (input.price_limit === null || input.price_limit === undefined) {
      throw createTradingApiError(400, {
        error: 'INVALID_INPUT',
        message: 'Pending limit price cannot be null.',
      });
    }

    body.price_limit = toCanonicalDecimalString(input.price_limit, 'Pending limit price');
  }

  // Stop Loss and Take Profit:
  for (const key of ['sl', 'tp'] as const) {
    if (!hasOwn(source, key)) continue;
    const value = input[key];

    // Contract: clearing SL/TP is `null`, never 0; values are decimal strings.
    // null, empty text or 0 means "remove it", which is sent as null...
    const clears = value === null ||
      (typeof value === 'string' && value.trim() === '') ||
      Number(value) === 0;

    // ...any other value is sent as exact decimal text.
    body[key] = clears
      ? null
      : toCanonicalDecimalString(
        value as number | string,
        key === 'sl' ? 'Pending Stop Loss' : 'Pending Take Profit',
      );
  }

  // A new expiry mode was given:
  if (input.time_in_force !== undefined) {
    // GTC, DAY, GTD, and SPECIFIED_DAY are allowed...
    if (!['GTC', 'DAY', 'GTD', 'SPECIFIED_DAY'].includes(input.time_in_force)) {
      throw createTradingApiError(400, { message: 'Invalid pending expiration mode.' });
    }

    // ...compute the expiry time for it (GTC has none)...
    let resolvedExpiry: number | null;
    try { resolvedExpiry = pendingExpiry(input.time_in_force, input.expiry, nowUnixSeconds * 1000); }
    catch (error) { throw createTradingApiError(400, { message: (error as Error).message }); }

    // ...send DAY / SPECIFIED_DAY explicitly; GTC and GTD are told apart by the expiry alone...
    if (input.time_in_force === 'DAY' || input.time_in_force === 'SPECIFIED_DAY') {
      body.time_in_force = input.time_in_force;
    }
    if (input.time_in_force === 'SPECIFIED_DAY') {
      body.time_type = ORDER_TIME_SPECIFIED_DAY;
    }

    // ...and send the expiry (null for GTC).
    body.expiry = resolvedExpiry;
  } else if (hasOwn(source, 'expiry')) {
    // Only an expiry was given (no mode): it must be null or at least one minute in the future (Unix seconds).
    const expiry = input.expiry;
    if (expiry === null) {
      body.expiry = null;
    } else if (
      typeof expiry !== 'number' ||
      !Number.isSafeInteger(expiry) ||
      expiry >= 1e11 ||
      expiry < nowUnixSeconds + 60
    ) {
      throw createTradingApiError(400, {
        error: 'INVALID_INPUT',
        message: 'Pending expiry must be at least one minute in the future (Unix seconds) or null.',
      });
    } else {
      body.expiry = expiry;
    }
  }

  // An optional version check is sent as whole-number text.
  if (hasOwn(source, 'expected_version') && input.expected_version !== undefined && input.expected_version !== null) {
    try {
      body.expected_version = normalizePositiveSafeIntegerPathSegment(
        input.expected_version,
        'Pending expected_version',
      ).path;
    } catch {
      throw createTradingApiError(400, {
        error: 'INVALID_INPUT',
        message: 'Pending expected_version must be a positive integer string.',
      });
    }
  }

  // A change with no fields at all is an error.
  if (Object.keys(body).length === 0) {
    throw createTradingApiError(400, {
      error: 'INVALID_INPUT',
      message: 'Pending-order modification requires at least one changed field.',
    });
  }

  // The finished, read-only body.
  return Object.freeze(body);
};

// Reads the error body of a failed answer. When the body is not JSON, a standard "request failed"
// error is used.
const readError = async (response: Response): Promise<unknown> =>
  response.json().catch(() => ({
    error: 'REQUEST_FAILED',
    message: `Pending-order request failed with HTTP ${response.status}.`,
  }));

// -------------------------------------------------------------------------------------------------
// Reading the list of pending orders
// -------------------------------------------------------------------------------------------------
// Single-flight coalescing map for concurrent GET /orders/pending/{account} reads,
// keyed by `${cacheNamespace}:${authoritative ? 'auth' : 'std'}` so simultaneous callers
// (e.g. React Query poll + focus refresh + post-create reconciliation) share one HTTP request.
const inFlightPendingOrderLists = new Map<string, Promise<PendingOrderReadModel[]>>();

// Reads the pending list for a saved session ("owner") and saves it into the app's store.
// "authoritative" = true is used after a change; then this result always replaces the store.
const listPendingOrdersForOwner = async (
  owner: PendingOrderOwner,
  authoritative = false,
): Promise<PendingOrderReadModel[]> => {
  // The session must still be the same.
  assertPendingOrderOwnerCurrent(owner);

  const inFlightKey = `${owner.cacheNamespace}:${authoritative ? 'auth' : 'std'}`;
  const existingInFlight = inFlightPendingOrderLists.get(inFlightKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const requestPromise = (async (): Promise<PendingOrderReadModel[]> => {
    // The account number, checked and ready for the address.
    const login = normalizePositiveSafeIntegerPathSegment(
      owner.accountLogin,
      'Pending-order account login',
    );

    // For a normal read: remember the store's version now. If an order event changes the store while
    // the read is running, this older result is not saved over it.
    const startedRevision = authoritative ? undefined : usePendingOrdersState.getState().revision;

    // Ask the server: GET /orders/pending/{account}.
    const response = await apiClient(`/orders/pending/${login.path}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });

    // Check the session again after the wait.
    assertPendingOrderOwnerCurrent(owner);

    // Anything other than 200 is an error.
    if (response.status !== 200) {
      throw createTradingApiError(response.status, await readError(response));
    }

    // Read the body, and check the session again.
    const value = await response.json();
    assertPendingOrderOwnerCurrent(owner);

    // The answer must be a list.
    if (!Array.isArray(value)) {
      throw createTradingApiError(502, {
        error: 'INVALID_RESPONSE',
        message: 'Pending-order list response must be an array.',
      });
    }

    // Clean every row.
    const orders = value.map(row => normalizePendingOrderDto(row, owner.accountLogin));

    // A row of ANOTHER account means the answer is wrong: stop with an error.
    if (orders.some((order) => String(order.accountLogin) !== owner.accountLogin)) {
      throw createTradingApiError(502, {
        error: 'INVALID_RESPONSE',
        message: 'Pending-order list returned a row for another account.',
      });
    }

    // Save the list into the app's store (only for the same session).
    publishPendingOrdersSnapshot(owner, orders, startedRevision);

    // Return the list (read-only).
    return Object.freeze(orders) as PendingOrderReadModel[];
  })();

  inFlightPendingOrderLists.set(inFlightKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    if (inFlightPendingOrderLists.get(inFlightKey) === requestPromise) {
      inFlightPendingOrderLists.delete(inFlightKey);
    }
  }
};

// Reads the pending list of the session that is logged in right now.
export const listPendingOrders = async (): Promise<PendingOrderReadModel[]> =>
  listPendingOrdersForOwner(capturePendingOrderOwner());

// Reads the pending list of a session that was saved earlier. If that session is not active any
// more, it fails instead of reading the list of the new account.
/**
 * Owner-bound read used by mutation reconciliation. The supplied immutable
 * stamp is checked before transport, after transport, and after parsing, so a
 * late callback can never fall through to the newly selected broker/account.
 */
export const listPendingOrdersForCapturedOwner = async (
  owner: ActiveBrokerSessionOwnerStamp,
): Promise<PendingOrderReadModel[]> =>
  listPendingOrdersForOwner(owner);

// After a change: read the server list and look for the order. "present" = it is still pending,
// "absent" = it is gone.
const reconcilePendingMutation = async (
  owner: PendingOrderOwner,
  ticket: number,
): Promise<Readonly<{
  outcome: 'present' | 'absent';
  order: PendingOrderReadModel | null;
}>> => {
  assertPendingOrderOwnerCurrent(owner);
  const orders = await listPendingOrdersForOwner(owner, true);
  const order = orders.find((candidate) => candidate.ticket === ticket) ?? null;

  return Object.freeze({
    outcome: order ? 'present' : 'absent',
    order,
  });
};

// -------------------------------------------------------------------------------------------------
// MODIFY a pending order
// -------------------------------------------------------------------------------------------------
// Changes the price, limit price, Stop Loss, Take Profit or expiry of a pending order.
export const modifyPendingOrder = async (
  ticketValue: string | number,
  input: ModifyPendingOrderInput,
  options: PendingOrderMutationOptions = {},
): Promise<PendingOrderReconciliationResult> => {
  assertLiveOrdersAllowed('orders:modifyPendingOrder');

  // Save the logged-in session.
  const owner = capturePendingOrderOwner();

  // The order ticket must be a whole number above 0.
  const ticket = normalizePositiveSafeIntegerPathSegment(
    ticketValue,
    'Pending-order ticket',
  );

  // Check the change and build the body fields.
  const fields = buildModifyPendingOrderRequestBody(input);

  // The request ID for this change.
  const clientOrderId = resolvePendingMutationClientOrderId(options);

  // The full body: the fields, the request ID and the account number.
  const body = {
    ...fields,
    client_order_id: clientOrderId,
    account_login: Number(owner.accountLogin),
  };

  // Find the order in the app's store (only when the store belongs to this session).
  const snapshot = usePendingOrdersState.getState();
  const previous = snapshot.cacheNamespace === owner.cacheNamespace
    ? snapshot.orders.find(row => row.ticket === ticket.numeric) : undefined;

  // A limit price may only be changed on a stop-limit order.
  if (input.price_limit !== undefined && previous && !previous.type.endsWith('_stop_limit')) {
    throw createTradingApiError(400, { message: 'Stop Limit price is only allowed for stop-limit orders.' });
  }

  // Stop when the change sets or removes Stop Loss / Take Profit but this broker does not allow
  // that.
  assertActivePendingProtectionAllowed(body);

  // The waiting times and the time limit (the defaults, or the caller's values).
  const retryDelays = options.retryDelaysMs ?? PENDING_ORDER_RETRY_DELAYS_MS;
  const acceptedDelayMs = options.acceptedRetryDelayMs ?? PENDING_ORDER_ACCEPTED_RECONCILE_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? PENDING_ORDER_MUTATION_TIMEOUT_MS;

  // The body as JSON text.
  const serializedBody = JSON.stringify(body);

  // The error of the change itself (if any).
  let primaryError: unknown;

  // true when the server answered "202 accepted".
  let accepted202 = false;

  const hasExpiryField = 'expiry' in fields;
  const clearingExpiry = hasExpiryField && (fields.expiry === null || Number(fields.expiry) === 0);
  const settingExpiry = hasExpiryField && typeof fields.expiry === 'number' && fields.expiry > 0;
  const modifyTimeType = clearingExpiry
    ? 0
    : settingExpiry
      ? (typeof fields.time_type === 'number'
        ? fields.time_type
        : pendingTimeTypeCode(input.time_in_force ?? 'GTD'))
      : undefined;

  // Sends the change once.
  const sendModify = async (): Promise<Response> => {
    // For the binary connection, removing is sent as flags: "clear Stop Loss" and / or "clear Take
    // Profit".
    let modFlags = 0;
    if ('sl' in fields && (fields.sl === null || Number(fields.sl) === 0)) {
      modFlags |= BIN_FLAG_CLEAR_SL;
    }

    if ('tp' in fields && (fields.tp === null || Number(fields.tp) === 0)) {
      modFlags |= BIN_FLAG_CLEAR_TP;
    }

    // Try the fast binary TCP connection first...
    const binResp = await executeBinaryOrderAsHttpResponse(
      {
        action: BIN_ACTION_MODIFY_PENDING,
        flags: modFlags,
        login: owner.accountLogin,
        ticket: ticket.numeric,
        price: fields.price as number | string | undefined,
        stopLimitPrice: fields.price_limit as number | string | undefined,
        sl: fields.sl as number | string | null | undefined,
        tp: fields.tp as number | string | null | undefined,
        // Set `BIN_FLAG_HAS_EXPIRATION` whenever `expiry` is explicitly present (including `null` -> 0)
        // so the RAM engine clears `TimeExpiry` when changing GTD back to GTC (`ram_mt5_engine.go:5329-5339`).
        hasExpiration: hasExpiryField ? true : undefined,
        expiration: clearingExpiry ? 0 : ((fields.expiry as number | null | undefined) ?? 0),
        timeType: modifyTimeType,
        symbol: previous?.symbol ?? '',
        clientOrderId,
      },
      { signal: options.signal, timeoutMs },
    );

    // ...use its answer when it worked...
    if (binResp) return binResp;

    // ...otherwise send the normal HTTPS request: PUT
    // /orders/pending/{ticket}?account_login={account}. The "Idempotency-Key" header holds the same
    // request ID as the body.
    return apiClient(
      `/orders/pending/${ticket.path}?account_login=${encodeURIComponent(owner.accountLogin)}`,
      {
        method: 'PUT',
        headers: {
          accept: 'application/json',
          'Content-Type': 'application/json',
          'Idempotency-Key': clientOrderId,
        },
        body: serializedBody,
        signal: options.signal,
        timeoutMs,
      },
    );
  };

  try {
    // The answer, and two counters: was the network retry used, and how many "503 busy" retries
    // were done.
    let response: Response | null = null;
    let networkRetried = false;
    let retryIndex = 0;

    // Send until there is a usable answer:
    while (true) {
      // Stop when the session changed.
      assertPendingOrderOwnerCurrent(owner);
      try {
        // Send the change.
        response = await sendModify();
      } catch (transportError) {
        // The network broke, so the result is UNKNOWN. Only once:
        if (!networkRetried && isNetworkOrTimeoutError(transportError, options.signal)) {
          networkRetried = true;

          // read the server list to find out what happened...
          const check = await reconcilePendingMutation(owner, ticket.numeric).catch(() => null);

          // ...if the order is gone, it was filled or cancelled in the meantime: report "409
          // already processed"...
          if (check && check.outcome === 'absent') {
            throw createTradingApiError(409, {
              error: 'ORDER_ALREADY_PROCESSED',
              message: 'Order is no longer pending.',
            });
          }

          // ...otherwise send the same change again, with the SAME request ID, so it cannot be done
          // twice.
          continue;
        }

        // Any other error: stop.
        throw transportError;
      }

      // There is an answer. Check the session again.
      assertPendingOrderOwnerCurrent(owner);

      // "503 busy": wait (1 s, 2 s, 4 s) and send again, at most 3 times.
      if (response.status === 503 && retryIndex < retryDelays.length) {
        await sleepWithOwner(retryDelays[retryIndex], owner, options.signal);
        retryIndex += 1;
        continue;
      }

      // A usable answer: leave the loop.
      break;
    }

    let clean200UpsertedOrder: PendingOrderReadModel | null = null;
    // "202 accepted": wait 1.5 s; the list read below shows the result.
    if (response.status === 202) {
      accepted202 = true;
      await sleepWithOwner(acceptedDelayMs, owner, options.signal);
    } else if (response.status !== 200) {
      // Any status other than 200 or 202 is an error.
      throw createTradingApiError(response.status, await readError(response));
    } else {
      // 200 = done.
      // v3 answers with a PARTIAL row: {ticket, status:"modified",
      // state_version, price_limit, ...sent fields}. Check identity and apply
      // directly to the store when the existing order row is already cached.
      // Check that the answer is about this ticket and is not a refusal.
      parseModifyPendingOrderResponse(await response.json(), ticket.numeric);

      // Check the session again.
      assertPendingOrderOwnerCurrent(owner);

      // Update the order in the app's store at once with the new values, so the screen shows them
      // immediately.
      if (previous) {
        const upsertedOrder = Object.freeze({
          ...previous,
          ...(input.price !== undefined ? { price: String(fields.price) } : {}),
          ...(input.price_limit !== undefined ? { priceLimit: String(fields.price_limit) } : {}),
          ...('sl' in fields ? { sl: fields.sl === null ? null : String(fields.sl) } : {}),
          ...('tp' in fields ? { tp: fields.tp === null ? null : String(fields.tp) } : {}),
          ...('expiry' in fields ? { expiry: fields.expiry as number | null } : {}),
          ...(input.time_in_force
            ? { timeInForce: input.time_in_force }
            : clearingExpiry
              ? { timeInForce: 'GTC' as PendingTimeInForce }
              : {}),
        });
        upsertPendingOrder(owner, upsertedOrder);
        clean200UpsertedOrder = upsertedOrder;
      }
    }
    if (clean200UpsertedOrder) {
      // Store upserted cleanly on an explicit 200-ack; skip redundant trailing full-list GET.
      return Object.freeze({
        ticket: ticket.numeric,
        outcome: 'present' as const,
        order: clean200UpsertedOrder,
        idempotencyKey: clientOrderId,
        clientOrderId,
      });
    }
  } catch (error) {
    // Remember the error. The list is still read below before the error is reported.
    primaryError = error;
  }

  // The session changed: stop.
  if (!isPendingOrderOwnerCurrent(owner)) {
    throw new StaleBrokerSessionError();
  }

  // Read the real list from the server (the final truth).
  let reconciliation;
  try {
    reconciliation = await reconcilePendingMutation(owner, ticket.numeric);
  } catch {
    // The list read failed. If the change also failed, report the change error.
    if (primaryError !== undefined) throw primaryError;

    // Otherwise the change was confirmed, so it still counts as successful: take the order from the
    // app's store instead of the server list.
    assertPendingOrderOwnerCurrent(owner);

    // An acknowledged write remains successful when the follow-up GET is offline.
    const state = usePendingOrdersState.getState();
    const order = state.cacheNamespace === owner.cacheNamespace
      ? state.orders.find(row => row.ticket === ticket.numeric) ?? null : null;
    reconciliation = { outcome: order ? 'present' as const : 'absent' as const, order };
  }

  // The change failed: report its error.
  if (primaryError !== undefined) throw primaryError;

  // Success: the ticket, "present" or "absent", the order row, and the request ID.
  return Object.freeze({
    ticket: ticket.numeric,
    ...(accepted202 ? reconciliation : reconciliation),
    idempotencyKey: clientOrderId,
    clientOrderId,
  });
};

// Helper: is the ticket in the answer the expected ticket? A number or text both work.
const responseTicketMatches = (value: unknown, expectedTicket: number): boolean =>
  (typeof value === 'number' || typeof value === 'string') &&
  String(value).trim() === String(expectedTicket);

// Checks the answer of a MODIFY: it must be an object; a ticket in it must be ours; its status must
// not be "rejected", "failed" or "error"; and "success" must not be false. Otherwise the answer is
// broken (error 502). Extra fields are fine.
/** Partial modify acknowledgement; extra fields are allowed and ignored. */
export const parseModifyPendingOrderResponse = (
  value: unknown,
  expectedTicket: number,
): void => {
  const record = asRecord(asRecord(value)?.data) ?? asRecord(value);
  if (
    !record ||
    (record.ticket !== undefined && !responseTicketMatches(record.ticket, expectedTicket)) ||
    ['rejected', 'failed', 'error'].includes(String(record.status).toLowerCase()) ||
    record.success === false
  ) {
    throw createTradingApiError(502, {
      error: 'INVALID_RESPONSE',
      message: 'Pending-order modification acknowledgement is malformed.',
    });
  }
};

// Checks the answer of a CANCEL in the same way. Its status, when present, must say that the order
// was cancelled or deleted (or "success" / "ok").
/** `{ticket,status:"cancelled",time,state_version}`; extra keys allowed. */
export const parseCancelPendingOrderResponse = (
  value: unknown,
  expectedTicket: number,
): void => {
  const record = asRecord(asRecord(value)?.data) ?? asRecord(value);
  if (
    !record ||
    (record.ticket !== undefined && !responseTicketMatches(record.ticket, expectedTicket)) ||
    (record.status !== undefined && !['cancelled', 'canceled', 'deleted', 'success', 'ok'].includes(String(record.status).toLowerCase())) ||
    record.success === false
  ) {
    throw createTradingApiError(502, {
      error: 'INVALID_RESPONSE',
      message: 'Pending-order cancellation acknowledgement is malformed.',
    });
  }
};

// -------------------------------------------------------------------------------------------------
// CANCEL a pending order
// -------------------------------------------------------------------------------------------------
// Cancels (deletes) a pending order. It works the same way as modify above.
export const cancelPendingOrder = async (
  ticketValue: string | number,
  options: PendingOrderMutationOptions = {},
): Promise<PendingOrderReconciliationResult> => {
  assertLiveOrdersAllowed('orders:cancelPendingOrder');

  // Save the logged-in session.
  const owner = capturePendingOrderOwner();

  // The order ticket must be a whole number above 0.
  const ticket = normalizePositiveSafeIntegerPathSegment(
    ticketValue,
    'Pending-order ticket',
  );

  // The request ID for this cancel.
  const clientOrderId = resolvePendingMutationClientOrderId(options);

  // The waiting times and the time limit (the defaults, or the caller's values).
  const retryDelays = options.retryDelaysMs ?? PENDING_ORDER_RETRY_DELAYS_MS;
  const acceptedDelayMs = options.acceptedRetryDelayMs ?? PENDING_ORDER_ACCEPTED_RECONCILE_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? PENDING_ORDER_MUTATION_TIMEOUT_MS;

  // The body: only the request ID and the account number.
  const serializedBody = JSON.stringify({
    client_order_id: clientOrderId,
    account_login: Number(owner.accountLogin),
  });

  // The error of the cancel itself (if any).
  let primaryError: unknown;

  // Sends the cancel once: the fast binary TCP connection first; otherwise the normal HTTPS request
  // DELETE /orders/pending/{ticket}?account_login={account}, with the same request ID in the header
  // and in the body.
  const sendCancel = async (): Promise<Response> => {
    const binResp = await executeBinaryOrderAsHttpResponse(
      {
        action: BIN_ACTION_CANCEL_PENDING,
        login: owner.accountLogin,
        ticket: ticket.numeric,
        clientOrderId,
      },
      { signal: options.signal, timeoutMs },
    );

    if (binResp) return binResp;

    return apiClient(
      `/orders/pending/${ticket.path}?account_login=${encodeURIComponent(owner.accountLogin)}`,
      {
        method: 'DELETE',
        headers: {
          accept: 'application/json',
          'Idempotency-Key': clientOrderId,
          'Content-Type': 'application/json',
        },
        body: serializedBody,
        signal: options.signal,
        timeoutMs,
      },
    );
  };

  try {
    // The answer, and the two retry counters.
    let response: Response | null = null;
    let networkRetried = false;
    let retryIndex = 0;

    // Send until there is a usable answer:
    while (true) {
      // Stop when the session changed.
      assertPendingOrderOwnerCurrent(owner);
      try {
        // Send the cancel.
        response = await sendCancel();
      } catch (transportError) {
        // The network broke, so the result is UNKNOWN. Only once:
        if (!networkRetried && isNetworkOrTimeoutError(transportError, options.signal)) {
          networkRetried = true;

          // read the server list...
          const check = await reconcilePendingMutation(owner, ticket.numeric).catch(() => null);

          // ...if the order is already gone, the cancel worked: remove it from the app's store and
          // report "absent"...
          if (check && check.outcome === 'absent') {
            removePendingOrder(owner, ticket.numeric);

            return Object.freeze({
              ticket: ticket.numeric,
              outcome: 'absent' as const,
              order: null,
              idempotencyKey: clientOrderId,
              clientOrderId,
            });
          }

          // ...otherwise send the same cancel again, with the SAME request ID.
          continue;
        }

        // Any other error: stop.
        throw transportError;
      }

      // There is an answer. Check the session again.
      assertPendingOrderOwnerCurrent(owner);

      // "503 busy": wait (1 s, 2 s, 4 s) and send again, at most 3 times.
      if (response.status === 503 && retryIndex < retryDelays.length) {
        await sleepWithOwner(retryDelays[retryIndex], owner, options.signal);
        retryIndex += 1;
        continue;
      }

      // A usable answer: leave the loop.
      break;
    }

    // "202 accepted": wait 1.5 s; the list read below shows the result.
    if (response.status === 202) {
      await sleepWithOwner(acceptedDelayMs, owner, options.signal);
    } else if (response.status !== 200) {
      // Any status other than 200 or 202 is an error.
      throw createTradingApiError(response.status, await readError(response));
    } else {
      // 200 = done. Check the answer, check the session, and remove the order from the app's store.
      parseCancelPendingOrderResponse(await response.json(), ticket.numeric);
      assertPendingOrderOwnerCurrent(owner);
      removePendingOrder(owner, ticket.numeric);

      // Explicit 200-ack already removed the ticket from store; skip redundant trailing full-list GET.
      return Object.freeze({
        ticket: ticket.numeric,
        outcome: 'absent' as const,
        order: null,
        idempotencyKey: clientOrderId,
        clientOrderId,
      });
    }
  } catch (error) {
    // Remember the error. The list is still read below before the error is reported.
    primaryError = error;
  }

  // The session changed: stop.
  if (!isPendingOrderOwnerCurrent(owner)) {
    throw new StaleBrokerSessionError();
  }

  // Read the real list from the server. If the order is gone, also remove it from the app's store.
  let reconciliation: Readonly<{ outcome: 'present' | 'absent'; order: PendingOrderReadModel | null }> | null = null;
  try {
    reconciliation = await reconcilePendingMutation(owner, ticket.numeric);
    if (reconciliation.outcome === 'absent') {
      removePendingOrder(owner, ticket.numeric);
    }
  } catch {
    // The list read failed. If the cancel also failed, report the cancel error.
    if (primaryError !== undefined) throw primaryError;

    // Otherwise the cancel was confirmed and still counts as successful.
    assertPendingOrderOwnerCurrent(owner);

    // The broker has acknowledged cancellation; reconciliation can retry later.
  }

  // The cancel failed...
  if (primaryError !== undefined) {
    // ...but some accounts answer "409 LP_COMMAND_UNSUPPORTED" when the order is not pending any
    // more. If the server list confirms that the order is gone, the cancel counts as done.
    // Contract: 409 LP_COMMAND_UNSUPPORTED can mean "the order is no longer pending"
    // on some accounts; if the re-fetched list shows it is gone, treat as done.
    if (
      extractPendingErrorCode(primaryError) === 'LP_COMMAND_UNSUPPORTED' &&
      reconciliation?.outcome === 'absent'
    ) {
      return Object.freeze({
        ticket: ticket.numeric,
        outcome: 'absent' as const,
        order: null,
        idempotencyKey: clientOrderId,
        clientOrderId,
      });
    }

    // Any other failure: report it.
    throw primaryError;
  }

  // Success: the ticket, "present" or "absent" (normally "absent"), the order row, and the request
  // ID.
  return Object.freeze({
    ticket: ticket.numeric,
    outcome: reconciliation?.outcome ?? ('absent' as const),
    order: reconciliation?.order ?? null,
    idempotencyKey: clientOrderId,
    clientOrderId,
  });
};

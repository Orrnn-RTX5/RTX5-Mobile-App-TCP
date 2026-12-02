// =================================================================================================
// FILE: pendingOrderPayload.ts
//
// WHAT THIS FILE DOES (in simple words)
// It checks a pending order that a screen wants to place, and builds the exact request body that is
// sent to the server. If anything is wrong (bad price, wrong side, bad expiry and so on), it stops
// with a clear error message BEFORE anything is sent.
//
// WORDS USED IN THIS FILE
//   - pending order: an order that waits until the market reaches a chosen price.
//   - trigger price ("price"): the price that activates the order.
//   - stop-limit order: when the trigger price is reached, a limit order is placed at a second
//     price, the "limit price" (price_limit).
//   - SL / TP: Stop Loss / Take Profit prices.
//   - GTC / DAY / GTD: how long the order stays: until cancelled / until the end of today / until a
//     chosen date.
//   - official (canonical) field: the one official field name, for example "sl". Older names, for
//     example "price_sl", are still accepted from old screen code, but only one of the two may be
//     given.
//
// USED BY: placePendingOrder.ts.
// =================================================================================================

// The shapes of a pending order request (see types.ts).
import type { PendingOrderType, PlacePendingOrderPayload } from './types';

// Creates a new random unique ID (a UUID).
import { createUuidV4 } from '../tradeIdempotency';

// Pending-order rules from the domain folder: is the type a stop-limit type, compute the expiry
// time, which side belongs to a type, and round a price to the symbol's price step.
import {
  isStopLimitPendingType,
  ORDER_TIME_SPECIFIED_DAY,
  pendingExpiry,
  pendingOrderSide,
  roundPendingPrice,
} from '../../domain/pendingOrders';

import { normalizeOrderFillPolicy } from '../../features/trade/fillPolicy';

// The six pending order types that the server supports.
const PENDING_ORDER_TYPES = new Set<PendingOrderType>([
  'buy_limit', 'sell_limit', 'buy_stop', 'sell_stop', 'buy_stop_limit', 'sell_stop_limit',
]);

// The error thrown when the input is not valid. It has its own name, so other code can tell it
// apart from other errors.
export class PendingOrderPayloadError extends Error {
  // Construct the error with the validation message and set its class name.
  constructor(message: string) {
    // Pass the validation message to the base `Error` constructor.
    super(message);

    // Tag the error instance with `PendingOrderPayloadError`.
    this.name = 'PendingOrderPayloadError';
  }
}

// Turns a type label into the official form, for example "Buy Stop Limit" or "BUY-STOP-LIMIT" ->
// "buy_stop_limit". Returns null for an unknown type.
export const normalizePendingOrderType = (value: unknown): PendingOrderType | null => {
  // Lower-case letters, no spaces around it, and every group of spaces or "-" becomes "_".
  const normalized = typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';

  // Accept it only when it is one of the six types.
  return PENDING_ORDER_TYPES.has(normalized as PendingOrderType) ? normalized as PendingOrderType : null;
};

// Another name for the same function, used when reading orders from the server.
export const normalizePendingOrderReadType = normalizePendingOrderType;

// Gets the trigger price as a number: "price" first, then the older "price_open".
export const resolvePendingOrderTriggerPrice = (payload: PlacePendingOrderPayload): number =>
  // Prefer `payload.price` and fall back to legacy `payload.price_open`.
  Number(payload.price ?? payload.price_open);

// Gets the limit price of a stop-limit order: "price_limit" first, then its two older names.
export const resolvePendingOrderStopLimitPrice = (payload: PlacePendingOrderPayload): number =>
  // Prefer `price_limit` and fall back to `stopLimitPrice` or `stop_limit_price`.
  Number(payload.price_limit ?? payload.stopLimitPrice ?? payload.stop_limit_price);

// Helper: turn a value into a number and make sure it is above 0. Otherwise throw an error that
// uses the given label.
const positive = (value: unknown, label: string): number => {
  // Convert the input to a number.
  const numeric = Number(value);

  // Throw a validation error when the number is NaN, infinite, zero, or negative.
  if (!Number.isFinite(numeric) || numeric <= 0) throw new PendingOrderPayloadError(label + ' must be greater than 0.');

  // Return the validated positive number.
  return numeric;
};

// Helper: counts the BYTES a text needs in UTF-8 (the server limits are in bytes, not letters).
// Normal letters need 1 byte; other characters need 2, 3 or 4 bytes.
const byteLength = (value: string): number => {
  // Running total of UTF-8 bytes.
  let length = 0;

  // Iterate over each Unicode code point in the string.
  for (const char of value) {
    // Get the numeric Unicode code point of the character.
    const code = char.codePointAt(0) ?? 0;

    // Add 1, 2, 3, or 4 bytes depending on the UTF-8 range of the code point.
    length += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }

  // Return the total byte length.
  return length;
};

// -------------------------------------------------------------------------------------------------
// The main function: check the input and build the request body
// -------------------------------------------------------------------------------------------------
export function buildPendingOrderRequestBody(payload: PlacePendingOrderPayload): Record<string, unknown> {
  // Convert the account login to a number.
  const login = Number(payload.account_login);

  // The account number must be a whole number above 0.
  if (!Number.isSafeInteger(login) || login <= 0) throw new PendingOrderPayloadError('Invalid account login for pending order.');

  // Convert the symbol to trimmed uppercase text.
  const symbol = String(payload.symbol ?? '').trim().toUpperCase();

  // The symbol must be non-empty and at most 20 UTF-8 bytes long.
  if (!symbol || byteLength(symbol) > 20) throw new PendingOrderPayloadError('Pending order symbol must contain 1 to 20 bytes.');

  // Normalize the pending order type string.
  const type = normalizePendingOrderType(payload.type);

  // The pending type must be one of the six supported types.
  if (!type) throw new PendingOrderPayloadError('This pending order type is not supported by the trading API.');

  // The side must match the type (for example "buy_limit" must be a buy).
  if (String(payload.side).toLowerCase() !== pendingOrderSide(type)) {
    // Throw when the caller's side conflicts with the pending order type's side.
    throw new PendingOrderPayloadError('Pending order side does not match the selected order type.');
  }

  // Helper for every price in this order: it must be above 0, and it is rounded.
  const price = (value: unknown, label: string) => {
    // First validate that the raw price is a positive finite number.
    const numeric = positive(value, label);

    // Round to the symbol's tick size/digits when provided, or to 8 decimal places otherwise.
    const rounded = payload.digits !== undefined || payload.tickSize !== undefined
      ? roundPendingPrice(numeric, payload) : Number(numeric.toFixed(8));

    // Ensure the rounded price is still greater than 0.
    return positive(rounded, label);
  };

  // How long the order stays. When no mode is given: GTD if an expiry time was given, otherwise
  // GTC.
  const timeInForce = payload.time_in_force ?? (payload.expiry != null || payload.expiration != null ? 'GTD' : 'GTC');

  // Only GTC, DAY, GTD, and SPECIFIED_DAY are allowed.
  if (!['GTC', 'DAY', 'GTD', 'SPECIFIED_DAY'].includes(timeInForce)) throw new PendingOrderPayloadError('Invalid pending order expiration mode.');

  // "expiry" and the older "expiration" must not both be given.
  if (payload.expiry !== undefined && payload.expiration !== undefined) throw new PendingOrderPayloadError('Use only the canonical pending expiry field.');

  // Validate that the volume is greater than 0.
  const volume = positive(payload.volume, 'Pending order volume');

  // The volume may have at most 8 fractional digits.
  if (Number(volume.toFixed(8)) !== volume) throw new PendingOrderPayloadError('Pending volume supports at most 8 fractional digits.');

  // Optional execution/fill policy for pending limit/stop-limit orders.
  const rawExecutionPolicy = payload.execution_policy ?? payload.fill_policy;
  const executionPolicy =
    rawExecutionPolicy !== undefined && rawExecutionPolicy !== null && String(rawExecutionPolicy).trim() !== ''
      ? normalizeOrderFillPolicy(rawExecutionPolicy)
      : null;
  if (rawExecutionPolicy !== undefined && rawExecutionPolicy !== null && String(rawExecutionPolicy).trim() !== '' && !executionPolicy) {
    throw new PendingOrderPayloadError('Pending execution_policy must be FOK, IOC, RETURN, or BOC.');
  }

  // The request body that is sent to the server:
  const body: Record<string, unknown> = {
    // A new unique ID for this request (so the server can recognise a repeated request).
    client_order_id: createUuidV4(),

    // The validated trading account login number.
    account_login: login,

    // The uppercase validated instrument symbol.
    symbol,

    // The trade side in capital letters ("BUY" or "SELL").
    side: pendingOrderSide(type).toUpperCase(),

    // The canonical pending order type.
    type,

    // The validated order volume in lots.
    volume,

    // The checked and rounded trigger price.
    price: price(resolvePendingOrderTriggerPrice(payload), 'Pending trigger price'),

    // How long the order stays active ("GTC", "DAY", "GTD", or "SPECIFIED_DAY").
    time_in_force: timeInForce,
  };

  if (timeInForce === 'SPECIFIED_DAY') {
    body.time_type = ORDER_TIME_SPECIFIED_DAY;
  }

  if (executionPolicy) {
    body.execution_policy = executionPolicy;
  }

  // Stop-limit orders also need the limit price.
  if (isStopLimitPendingType(type)) body.price_limit = price(resolvePendingOrderStopLimitPrice(payload), 'Stop Limit price');

  // Stop Loss and Take Profit, each under its official name ("sl", "tp") or its older name
  // ("price_sl", "price_tp"):
  for (const [key, alias] of [['sl', 'price_sl'], ['tp', 'price_tp']] as const) {
    // giving both names at once is an error...
    if (payload[key] !== undefined && payload[alias] !== undefined) throw new PendingOrderPayloadError('Use only the canonical pending ' + key.toUpperCase() + ' field.');

    // ...take the value that was given...
    const value = payload[key] ?? payload[alias];

    // ...an empty value, null or 0 means "not set", so it is left out...
    if (value === undefined || value === null || String(value).trim() === '' || Number(value) === 0) continue;

    // ...otherwise check and round it, and add it under the official name.
    body[key] = price(value, key === 'sl' ? 'Stop Loss' : 'Take Profit');
  }

  // The entry price: the limit price for stop-limit orders, otherwise the trigger price.
  const entry = Number(isStopLimitPendingType(type) ? body.price_limit : body.price);

  // Is this a buy order?
  const buy = pendingOrderSide(type) === 'buy';

  // The Stop Loss must be BELOW the entry for a buy, and ABOVE the entry for a sell.
  if (body.sl !== undefined && (buy ? Number(body.sl) >= entry : Number(body.sl) <= entry)) {
    throw new PendingOrderPayloadError('Stop Loss must be ' + (buy ? 'below' : 'above') + ' the pending entry price.');
  }

  // The Take Profit must be ABOVE the entry for a buy, and BELOW the entry for a sell.
  if (body.tp !== undefined && (buy ? Number(body.tp) <= entry : Number(body.tp) >= entry)) {
    throw new PendingOrderPayloadError('Take Profit must be ' + (buy ? 'above' : 'below') + ' the pending entry price.');
  }

  // For DAY and GTD, compute the expiry time (in Unix seconds). A bad expiry becomes a
  // PendingOrderPayloadError.
  if (timeInForce !== 'GTC') {
    try { body.expiry = pendingExpiry(timeInForce, payload.expiry ?? payload.expiration); }
    catch (error) { throw new PendingOrderPayloadError((error as Error).message); }
  }

  // An optional comment, at most 1024 bytes.
  if (typeof payload.comment === 'string' && payload.comment.length > 0) {
    if (byteLength(payload.comment) > 1024) throw new PendingOrderPayloadError('Pending comment must not exceed 1024 bytes.');
    body.comment = payload.comment;
  }

  // The finished request body.
  return body;
}

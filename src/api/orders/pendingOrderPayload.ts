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
import { isStopLimitPendingType, pendingExpiry, pendingOrderSide, roundPendingPrice } from '../../domain/pendingOrders';

// The six pending order types that the server supports.
const PENDING_ORDER_TYPES = new Set<PendingOrderType>([
  'buy_limit', 'sell_limit', 'buy_stop', 'sell_stop', 'buy_stop_limit', 'sell_stop_limit',
]);

// The error thrown when the input is not valid. It has its own name, so other code can tell it
// apart from other errors.
export class PendingOrderPayloadError extends Error {
  constructor(message: string) { super(message); this.name = 'PendingOrderPayloadError'; }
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
  Number(payload.price ?? payload.price_open);
// Gets the limit price of a stop-limit order: "price_limit" first, then its two older names.
export const resolvePendingOrderStopLimitPrice = (payload: PlacePendingOrderPayload): number =>
  Number(payload.price_limit ?? payload.stopLimitPrice ?? payload.stop_limit_price);

// Helper: turn a value into a number and make sure it is above 0. Otherwise throw an error that
// uses the given label.
const positive = (value: unknown, label: string): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) throw new PendingOrderPayloadError(label + ' must be greater than 0.');
  return numeric;
};

// Helper: counts the BYTES a text needs in UTF-8 (the server limits are in bytes, not letters).
// Normal letters need 1 byte; other characters need 2, 3 or 4 bytes.
const byteLength = (value: string): number => {
  let length = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    length += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return length;
};

// -------------------------------------------------------------------------------------------------
// The main function: check the input and build the request body
// -------------------------------------------------------------------------------------------------
export function buildPendingOrderRequestBody(payload: PlacePendingOrderPayload): Record<string, unknown> {
  // The account number must be a whole number above 0.
  const login = Number(payload.account_login);
  if (!Number.isSafeInteger(login) || login <= 0) throw new PendingOrderPayloadError('Invalid account login for pending order.');
  // The symbol in capital letters, without spaces around it, 1 to 20 bytes long.
  const symbol = String(payload.symbol ?? '').trim().toUpperCase();
  if (!symbol || byteLength(symbol) > 20) throw new PendingOrderPayloadError('Pending order symbol must contain 1 to 20 bytes.');
  // The pending type must be one of the six supported types.
  const type = normalizePendingOrderType(payload.type);
  if (!type) throw new PendingOrderPayloadError('This pending order type is not supported by the trading API.');
  // The side must match the type (for example "buy_limit" must be a buy).
  if (String(payload.side).toLowerCase() !== pendingOrderSide(type)) {
    throw new PendingOrderPayloadError('Pending order side does not match the selected order type.');
  }
  // Helper for every price in this order: it must be above 0, and it is rounded. With known digits
  // or tick size it is rounded to the symbol's price step; otherwise to 8 decimals. The rounded
  // price must still be above 0.
  const price = (value: unknown, label: string) => {
    const numeric = positive(value, label);
    const rounded = payload.digits !== undefined || payload.tickSize !== undefined
      ? roundPendingPrice(numeric, payload) : Number(numeric.toFixed(8));
    return positive(rounded, label);
  };
  // How long the order stays. When no mode is given: GTD if an expiry time was given, otherwise
  // GTC.
  const timeInForce = payload.time_in_force ?? (payload.expiry != null || payload.expiration != null ? 'GTD' : 'GTC');
  // Only GTC, DAY and GTD are allowed.
  if (!['GTC', 'DAY', 'GTD'].includes(timeInForce)) throw new PendingOrderPayloadError('Invalid pending order expiration mode.');
  // "expiry" and the older "expiration" must not both be given.
  if (payload.expiry !== undefined && payload.expiration !== undefined) throw new PendingOrderPayloadError('Use only the canonical pending expiry field.');
  // The volume must be above 0 and may have at most 8 decimals.
  const volume = positive(payload.volume, 'Pending order volume');
  if (Number(volume.toFixed(8)) !== volume) throw new PendingOrderPayloadError('Pending volume supports at most 8 fractional digits.');
  // The request body that is sent to the server:
  const body: Record<string, unknown> = {
    // a new unique ID for this request (so the server can recognise a repeated request)...
    client_order_id: createUuidV4(),
    // ...the account number, the symbol...
    account_login: login,
    symbol,
    // ...the side in capital letters ("BUY" or "SELL")...
    side: pendingOrderSide(type).toUpperCase(),
    // ...the type, the volume...
    type,
    volume,
    // ...the checked and rounded trigger price...
    price: price(resolvePendingOrderTriggerPrice(payload), 'Pending trigger price'),
    // ...and how long the order stays.
    time_in_force: timeInForce,
  };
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

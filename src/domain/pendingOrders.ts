// =============================================================================
// FILE: src/domain/pendingOrders.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides all price math, rounding, default-price generation, expiry handling,
// and validation rules for pending trading orders (orders that wait to open
// automatically once the market reaches a user-chosen trigger price).
//
// WORDS USED:
// - Pending order types: Limit orders (buy lower / sell higher), Stop orders
//   (buy higher / sell lower), and Stop Limit orders (when price hits the stop
//   trigger, place a limit order at `priceLimit`).
// - `digits` / `tickSize` / `stopsLevel`: Broker instrument rules — how many
//   decimal places a price has, the smallest allowed price increment, and the
//   minimum distance (in points) an order or SL/TP must sit away from market.
// - SL / TP: Stop Loss (auto-close to cap loss) and Take Profit (auto-close to
//   lock in profit).
// - Time-in-force (`GTC`, `DAY`, `GTD`, `SPECIFIED_DAY`): How long a pending
//   order stays active — Good-Til-Cancelled, end of today, Good-Til-Date, or
//   end of a user-specified day.
// =============================================================================

import type { PendingOrderType } from '../api/orders/types';

export const ORDER_TIME_GTC = 0;
export const ORDER_TIME_DAY = 1;
export const ORDER_TIME_SPECIFIED = 2;
export const ORDER_TIME_SPECIFIED_DAY = 3;

export type PendingTimeInForce = 'GTC' | 'DAY' | 'GTD' | 'SPECIFIED_DAY';

export function pendingTimeTypeCode(timeInForce: PendingTimeInForce | string | undefined): number {
  switch (String(timeInForce ?? '').toUpperCase()) {
    case 'DAY':
      return ORDER_TIME_DAY;
    case 'GTD':
      return ORDER_TIME_SPECIFIED;
    case 'SPECIFIED_DAY':
      return ORDER_TIME_SPECIFIED_DAY;
    default:
      return ORDER_TIME_GTC;
  }
}

export type PendingPriceRules = {
  digits?: number;
  tickSize?: number;
  stopsLevel?: string | number;
};

export const pendingPriceRulesReady = (rules: PendingPriceRules): boolean =>
  Number.isInteger(rules.digits) && Number(rules.digits) >= 0 && Number(rules.digits) <= 10
  && rules.stopsLevel !== undefined && Number.isFinite(Number(rules.stopsLevel)) && Number(rules.stopsLevel) >= 0;

export const isStopLimitPendingType = (type: string): boolean => /_stop_limit$/.test(type);
export const pendingOrderSide = (type: string): 'buy' | 'sell' => type.startsWith('sell') ? 'sell' : 'buy';

export const pendingPoint = (rules: PendingPriceRules): number =>
  Math.pow(10, -Math.max(0, Math.min(10, rules.digits ?? 5)));

export const pendingMinimumDistance = (rules: PendingPriceRules): number =>
  Math.max(0, Number(rules.stopsLevel) || 0) * pendingPoint(rules);

export const roundPendingPrice = (value: number, rules: PendingPriceRules): number => {
  const tick = rules.tickSize && rules.tickSize > 0 ? rules.tickSize : pendingPoint(rules);
  return Number((Math.round(value / tick) * tick).toFixed(rules.digits ?? 8));
};

export const defaultPendingPrice = (
  type: PendingOrderType, bid: number, ask: number, rules: PendingPriceRules,
): number => {
  const tick = rules.tickSize && rules.tickSize > 0 ? rules.tickSize : pendingPoint(rules);

  // One extra tick keeps the rounded default strictly on the permitted side.
  const offset = Math.max(pendingMinimumDistance(rules), tick * 10) + tick;
  const reference = pendingOrderSide(type) === 'buy' ? ask : bid;
  const above = type === 'sell_limit' || type === 'buy_stop' || type === 'buy_stop_limit';

  return roundPendingPrice(reference + (above ? offset : -offset), rules);
};

export const pendingEntryPrice = (type: string, price: number, priceLimit?: number): number =>
  isStopLimitPendingType(type) ? Number(priceLimit) : price;

// Validates a pending order's trigger price, optional stop-limit price, and
// Stop Loss / Take Profit levels against live Bid/Ask and broker stopsLevel.
// Returns a plain-English error message if invalid, or `null` when valid.
export function validatePendingOrder(input: PendingPriceRules & {
  type: PendingOrderType;
  price: number;
  priceLimit?: number;
  sl?: number | null;
  tp?: number | null;
  bid?: number;
  ask?: number;

  /** A protection/expiry-only modification need not revalidate an unchanged trigger. */
  validateTrigger?: boolean;
}): string | null {
  const { type, price, priceLimit, sl, tp } = input;
  const buy = pendingOrderSide(type) === 'buy';
  const distance = pendingMinimumDistance(input);
  const epsilon = Math.max(pendingPoint(input) * 1e-5, Number.EPSILON * Math.max(price, 1) * 8);
  if (!Number.isFinite(price) || price <= 0) return 'Trigger price must be greater than 0.';
  if (isStopLimitPendingType(type)) {
    if (!Number.isFinite(priceLimit) || Number(priceLimit) <= 0) {
      return 'Stop Limit price must be greater than 0.';
    }
    if (type === 'buy_stop_limit' && Number(priceLimit) >= price) {
      return 'Stop Limit price must be below Trigger price for Buy Stop Limit.';
    }
    if (type === 'sell_stop_limit' && Number(priceLimit) <= price) {
      return 'Stop Limit price must be above Trigger price for Sell Stop Limit.';
    }
  }

  if (input.validateTrigger !== false) {
    const reference = buy ? input.ask : input.bid;
    if (!Number.isFinite(reference) || Number(reference) <= 0) return `Wait for a live ${buy ? 'Ask' : 'Bid'} price.`;
    const above = type === 'sell_limit' || type === 'buy_stop' || type === 'buy_stop_limit';
    const delta = above ? price - Number(reference) : Number(reference) - price;
    if (delta <= epsilon || delta + epsilon < distance) {
      return `Trigger price must be ${above ? 'above' : 'below'} ${buy ? 'Ask' : 'Bid'}${distance > 0 ? ` by at least ${distance.toFixed(input.digits ?? 8)}` : ''}.`;
    }
  }

  const entry = pendingEntryPrice(type, price, priceLimit);
  for (const [label, value, below] of [['Stop Loss', sl, buy], ['Take Profit', tp, !buy]] as const) {
    if (value === null || value === undefined || value === 0) continue;
    if (!Number.isFinite(value) || value < 0) return `${label} must be a positive price or blank.`;
    const delta = below ? entry - value : value - entry;
    if (delta <= epsilon || delta + epsilon < distance) {
      return `${label} must be ${below ? 'below' : 'above'} the pending entry price${distance > 0 ? ` by at least ${distance.toFixed(input.digits ?? 8)}` : ''}.`;
    }
  }

  return null;
}

export const endOfLocalDaySeconds = (now = new Date()): number => {
  const end = new Date(now);
  end.setHours(23, 59, 59, 0);
  return Math.floor(end.getTime() / 1000);
};

// Matches gateway `pendingUTCEndOfDay`: 23:59:59 UTC of the target UTC calendar day.
export const endOfUtcDaySeconds = (tsOrDate: number | Date = new Date()): number => {
  const tsSeconds =
    tsOrDate instanceof Date
      ? Math.floor(tsOrDate.getTime() / 1000)
      : Math.trunc(tsOrDate);
  if (!Number.isFinite(tsSeconds) || tsSeconds <= 0) {
    return 0;
  }
  return Math.floor(tsSeconds / 86400) * 86400 + 86399;
};

// Resolves the order expiration timestamp in Unix seconds (`null` for GTC,
// 23:59:59 UTC of today for DAY, 23:59:59 UTC of the chosen UTC day for SPECIFIED_DAY,
// or a validated future timestamp at least 60s ahead for GTD).
export function pendingExpiry(
  timeInForce: PendingTimeInForce, value?: number | null, nowMs = Date.now(),
): number | null {
  if (timeInForce === 'GTC') return null;

  const nowSec = Math.floor(nowMs / 1000);
  let expiry: number | null | undefined;
  if (timeInForce === 'DAY') {
    expiry = endOfUtcDaySeconds(nowSec);
  } else if (timeInForce === 'SPECIFIED_DAY') {
    if (!Number.isSafeInteger(value) || Number(value) <= 0 || Number(value) >= 1e11) {
      throw new Error('Expiration must be a future date and time in Unix seconds.');
    }
    expiry = endOfUtcDaySeconds(Number(value));
  } else {
    expiry = value;
  }

  const minExpirySec = timeInForce === 'DAY' ? nowSec + 1 : nowSec + 60;
  if (!Number.isSafeInteger(expiry) || Number(expiry) < minExpirySec || Number(expiry) >= 1e11) {
    throw new Error(
      timeInForce === 'DAY'
        ? 'Expiration must be a future date and time in Unix seconds.'
        : 'Expiration must be at least 1 minute in the future in Unix seconds.',
    );
  }

  return Number(expiry);
}

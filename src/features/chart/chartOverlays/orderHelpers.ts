// =============================================================================
// FILE: orderHelpers.ts
//
// What this file does:
// Small helpers for the chart lines of trades and orders: label text, rough profit maths and
// cleaning of order type/status text sent by the server.
//
// Trading words used here: a position is an open trade; volume is its size in lots; P/L is
// profit/loss; SL/TP are stop loss and take profit prices; a pending order is an order waiting for
// a price (limit or stop order); bid/ask are the sell/buy prices; swap is the overnight fee and
// commission is the broker fee; a point is the smallest price step.
//
// Main pieces, in order:
// 1. Label formatters for volume, money and the open trade line ("BUY 0.10, +12.50 USD").
// 2. calculateOpenPositionLivePnl: live profit/loss of an open trade from the current price.
// 3. calculatePositionTargetPnl: profit/loss the trade would have if price reached a target.
// 4. SL/TP label text ("TP, + 25.00, 250 points").
// 5. Order type/status cleaners and the pending order checks and label.
//
// Used by the overlay builders in this folder and by the chart screen.
// =============================================================================

/**
 * Helpers for normalising order types/statuses and formatting overlay labels.
 */
import type { LoginOrder } from '../../../api/orders';
import type { PositionItem } from '../../../domain/tradingModels';
import {
  inferSymbolBaseCurrency,
  inferSymbolProfitCurrency,
  normalizeCurrencyCode,
  resolvePositionPriceToAccountPnlFactor,
  resolveSymbolPointSize,
  type ConversionQuoteLike,
  type ConversionQuotesMap,
} from '../../../utils/currencyConversion';
import { TERMINAL_ORDER_STATUSES } from './types';

/**
 * Optional conversion & broker-spec context for SL/TP and open-position P&L
 * projection helpers. Keeps every caller backward-compatible while allowing
 * exact quote-to-account currency conversion and broker point precision.
 */
export type TpSlProjectionOptions = {
  accountCurrency?: string | null;
  position?: PositionItem | null;
  quote?: ConversionQuoteLike | null;
  digits?: number | null;
  point?: number | null;
  contractSize?: number | null;
  profitCurrency?: string | null;
  conversionQuotes?: ConversionQuotesMap;
  explicitPriceToPnlFactor?: number | null;
};

/**
 * Trims spaces and makes the text upper case.
 */
export const toUpper = (value: string): string => value.trim().toUpperCase();

/**
 * Volume as text with 2 decimals, for example "0.10". A bad number shows "0.00".
 */
export const formatPositionVolumeLabel = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(2) : '0.00';

/**
 * Money as text with a sign and account currency (default "USD"), for example "+12.50 USD" or "-3.00 EUR".
 */
export const formatSignedUsdOverlayLabel = (
  value: number,
  currency?: string | null,
): string => {
  const safeValue = Number.isFinite(value) ? value : 0;

  // Treat minus zero as zero so it never shows as "-0.00".
  const normalizedValue = Object.is(safeValue, -0) ? 0 : safeValue;
  const sign = normalizedValue > 0 ? '+' : normalizedValue < 0 ? '-' : '';
  const unit = normalizeCurrencyCode(currency) || 'USD';

  return `${sign}${Math.abs(normalizedValue).toFixed(2)} ${unit}`;
};

/**
 * Label for the line of an open trade, for example "BUY 0.10, +12.50 USD".
 */
export const formatOpenPositionOverlayLabel = (
  side: 'buy' | 'sell',
  volume: number,
  pnl: number,
  currency?: string | null,
): string =>
  `${side === 'sell' ? 'SELL' : 'BUY'} ${formatPositionVolumeLabel(volume)}, ${formatSignedUsdOverlayLabel(pnl, currency)}`;

// What the live profit maths needs: the trade and the latest bid/ask prices.
type OpenPositionLivePnlInput = {
  symbol: string;
  side: 'buy' | 'sell';
  volume: number;
  openPrice: number;
  bid?: number | null;
  ask?: number | null;
  swap?: number | null;
  commission?: number | null;
  accountCurrency?: string | null;
  position?: PositionItem | null;
  quote?: ConversionQuoteLike | null;
  conversionQuotes?: ConversionQuotesMap;
  contractSize?: number | null;
  profitCurrency?: string | null;
};

// A real number, or 0 when missing.
const toFiniteOrZero = (value: number | null | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/**
 * Estimates the live profit/loss of an open trade in account currency, including
 * swap and commission. Returns null when a price or the volume is missing.
 */
export const calculateOpenPositionLivePnl = ({
  symbol,
  side,
  volume,
  openPrice,
  bid,
  ask,
  swap,
  commission,
  accountCurrency,
  position,
  quote,
  conversionQuotes,
  contractSize,
  profitCurrency,
}: OpenPositionLivePnlInput): number | null => {
  const safeOpenPrice = Number(openPrice);
  const safeVolume = Number(volume);

  // The price the trade would close at now: a buy closes at the bid (sell price), a sell closes at
  // the ask (buy price). If one is missing, the other is used.
  const closePrice = Number(side === 'sell' ? ask ?? bid : bid ?? ask);

  // No usable open price, volume or current price: we cannot calculate.
  if (
    !Number.isFinite(safeOpenPrice) ||
    safeOpenPrice <= 0 ||
    !Number.isFinite(safeVolume) ||
    safeVolume <= 0 ||
    !Number.isFinite(closePrice) ||
    closePrice <= 0
  ) {
    return null;
  }

  const effectiveQuote: ConversionQuoteLike | null =
    quote || contractSize || profitCurrency
      ? {
          ...(quote ?? {}),
          ...(contractSize ? { contractSize } : {}),
          ...(profitCurrency ? { profitCurrency } : {}),
        }
      : null;

  const resolvedFactor = resolvePositionPriceToAccountPnlFactor({
    symbol,
    volume: safeVolume,
    accountCurrency,
    position,
    quote: effectiveQuote,
    entryPrice: safeOpenPrice,
    targetPrice: closePrice,
    conversionQuotes,
  });

  if (!resolvedFactor || !resolvedFactor.converted) {
    return null;
  }

  const directionMultiplier = side === 'sell' ? -1 : 1;
  const grossPnl = (closePrice - safeOpenPrice) * directionMultiplier * resolvedFactor.factor;

  // Add swap and commission (costs come as negative numbers).
  return grossPnl + toFiniteOrZero(swap) + toFiniteOrZero(commission);
};

// What the target profit maths needs.
type PositionTargetPnlInput = {
  symbol: string;
  side: 'buy' | 'sell';
  volume: number;
  entryPrice: number;
  targetPrice: number;
  accountCurrency?: string | null;
  position?: PositionItem | null;
  quote?: ConversionQuoteLike | null;
  digits?: number | null;
  point?: number | null;
  contractSize?: number | null;
  profitCurrency?: string | null;
  conversionQuotes?: ConversionQuotesMap;
  explicitPriceToPnlFactor?: number | null;
};

export type PositionTargetPnlResult = {
  pnl: number;
  currency: string;
  converted: boolean;
  factor: number;
  pointSize: number;
  pointDistance: number;
  referencePrice: number;
  selfConverted: boolean;
};

/**
 * Detailed target-price projection including converted account currency, factor,
 * point size, and integer point distance. Used by both overlay labels and 60fps
 * WebView drag metadata.
 */
export const calculatePositionTargetPnlDetails = ({
  symbol,
  side,
  volume,
  entryPrice,
  targetPrice,
  accountCurrency,
  position,
  quote,
  digits,
  point,
  contractSize,
  profitCurrency,
  conversionQuotes,
  explicitPriceToPnlFactor,
}: PositionTargetPnlInput): PositionTargetPnlResult | null => {
  const safeEntryPrice = Number(entryPrice);
  const safeTargetPrice = Number(targetPrice);
  const safeVolume = Number(volume);

  if (
    !Number.isFinite(safeEntryPrice) ||
    safeEntryPrice <= 0 ||
    !Number.isFinite(safeTargetPrice) ||
    safeTargetPrice <= 0 ||
    !Number.isFinite(safeVolume) ||
    safeVolume <= 0
  ) {
    return null;
  }

  const effectiveQuote: ConversionQuoteLike | null =
    quote || contractSize || profitCurrency || digits != null || point != null
      ? {
          ...(quote ?? {}),
          ...(contractSize ? { contractSize } : {}),
          ...(profitCurrency ? { profitCurrency } : {}),
          ...(digits != null ? { digits } : {}),
          ...(point != null ? { point } : {}),
        }
      : null;

  const resolvedFactor = resolvePositionPriceToAccountPnlFactor({
    symbol,
    volume: safeVolume,
    accountCurrency,
    position,
    quote: effectiveQuote,
    entryPrice: safeEntryPrice,
    targetPrice: safeTargetPrice,
    conversionQuotes,
    explicitPriceToPnlFactor,
  });

  if (!resolvedFactor) {
    return null;
  }

  const directionMultiplier = side === 'sell' ? -1 : 1;
  const pnl = (safeTargetPrice - safeEntryPrice) * directionMultiplier * resolvedFactor.factor;
  const pointSize = resolveSymbolPointSize(
    symbol,
    digits ?? quote?.digits,
    point ?? quote?.point,
  );
  const pointDistance = Math.max(
    1,
    Math.round(Math.abs(safeTargetPrice - safeEntryPrice) / pointSize),
  );

  const normalizedTargetCurrency = normalizeCurrencyCode(accountCurrency) || 'USD';
  const baseCurrency = inferSymbolBaseCurrency(symbol, quote?.baseCurrency);
  const inferredProfitCurrency = inferSymbolProfitCurrency(symbol, profitCurrency ?? quote?.profitCurrency);
  const selfConverted = Boolean(
    resolvedFactor.converted
    && baseCurrency
    && inferredProfitCurrency
    && baseCurrency === normalizedTargetCurrency
    && inferredProfitCurrency !== normalizedTargetCurrency,
  );

  return {
    pnl,
    currency: resolvedFactor.currency,
    converted: resolvedFactor.converted,
    factor: resolvedFactor.factor,
    pointSize,
    pointDistance,
    referencePrice: safeTargetPrice,
    selfConverted,
  };
};

/**
 * Profit/loss the trade would make if price moved from the entry price to the target price (for
 * example to its SL or TP), converted into `accountCurrency` whenever a live rate or broker
 * position calibration is available. Returns null when a number is missing.
 */
export const calculatePositionTargetPnl = (
  input: PositionTargetPnlInput,
): number | null => {
  const result = calculatePositionTargetPnlDetails(input);
  return result ? result.pnl : null;
};

/**
 * The value part of an SL/TP label: projected money WITH currency unit and distance in points,
 * for example "+327.00 USD, 764 points" or "-195.60 USD, 457 points". Empty text when it cannot
 * be calculated.
 */
export const formatTpSlOverlayValueLabel = (
  symbol: string,
  side: 'buy' | 'sell',
  entryPrice: number,
  targetPrice: number,
  volume: number,
  options?: TpSlProjectionOptions,
): string => {
  const projection = calculatePositionTargetPnlDetails({
    symbol,
    side,
    volume,
    entryPrice,
    targetPrice,
    ...options,
  });

  // Not enough data to calculate: show no value.
  if (!projection) {
    return '';
  }

  const normalizedPnl = Object.is(projection.pnl, -0) ? 0 : projection.pnl;
  const sign = normalizedPnl > 0 ? '+' : normalizedPnl < 0 ? '-' : '';
  const signedAmount = `${sign}${Math.abs(normalizedPnl).toFixed(2)} ${projection.currency}`;

  return `${signedAmount}, ${projection.pointDistance} points`;
};

/**
 * Full SL/TP label, for example "TP, +327.00 USD, 764 points". Only "TP" or "SL" when no value
 * can be calculated.
 */
export const formatTpSlOverlayLabel = (
  kind: 'tp' | 'sl',
  symbol: string,
  side: 'buy' | 'sell',
  entryPrice: number,
  targetPrice: number,
  volume: number,
  options?: TpSlProjectionOptions,
): string => {
  // Build the value part first.
  const valueLabel = formatTpSlOverlayValueLabel(
    symbol,
    side,
    entryPrice,
    targetPrice,
    volume,
    options,
  );

  // No value could be calculated (for example the volume is missing): show only "TP" or "SL".
  if (!valueLabel) {
    return kind.toUpperCase();
  }

  return `${kind.toUpperCase()}, ${valueLabel}`;
};

/**
 * Cleans an order type to lower case words, for example "BUY_LIMIT" becomes "buy limit".
 */
export const normalizeOrderType = (value: string | undefined): string =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

/**
 * Cleans an order status to upper case words, for example "partially_filled" becomes "PARTIALLY
 * FILLED".
 */
export const normalizeOrderStatus = (value: string | undefined): string =>
  toUpper(
    String(value ?? '')
      .trim()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' '),
  );

/**
 * True for limit and stop orders (orders that wait for a price).
 */
export const isPendingOrderType = (value: string): boolean =>
  value.includes('limit') || value.includes('stop');

/**
 * True when the order is a pending order that is still waiting (not filled, cancelled, etc.). Only
 * these get a line on the chart.
 */
export const isActivePendingOrder = (order: LoginOrder): boolean => {
  const normalizedType = normalizeOrderType(order.type);
  if (!isPendingOrderType(normalizedType)) return false;

  const normalizedStatus = normalizeOrderStatus(order.status);

  return !TERMINAL_ORDER_STATUSES.has(normalizedStatus);
};

/**
 * Label for a pending order line, for example "#123 BUY LIMIT 0.10 @ 1.0850".
 */
export const buildPendingOrderLabel = (order: LoginOrder): string => {
  const normalizedType = normalizeOrderType(order.type);
  const upperType = toUpper(normalizedType);
  const side = toUpper(order.side);

  // Use the type as it is when it already says buy or sell; otherwise put the side in front.
  const typeLabel =
    upperType.includes('BUY') || upperType.includes('SELL')
      ? upperType
      : `${side} ${upperType || 'ORDER'}`;

  return `#${order.ticket} ${typeLabel} ${formatPositionVolumeLabel(Number(order.volume))} @ ${order.price_open}`.trim();
};

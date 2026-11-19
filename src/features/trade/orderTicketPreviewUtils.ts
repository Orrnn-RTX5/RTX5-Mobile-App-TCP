// =============================================================================
// FILE: src/features/trade/orderTicketPreviewUtils.ts
//
// WHAT THIS FILE DOES (in simple words):
// Math and chart-prep utilities for the Order Ticket's price preview card:
// determines price decimal places, snaps prices to the symbol's tick size,
// calculates sensible default trigger prices for pending orders (Buy/Sell
// Limit, Stop, and Stop Limit), and builds a smooth Bid/Ask line series from
// recent candle close prices so the mini preview chart renders immediately.
//
// WORDS USED:
// - Tick size / Point size: The smallest allowed price increment for a symbol
//   (e.g., `0.00001` for 5-digit forex or `0.01` for gold/indices).
// - Spread: The gap between the Ask (buy) price and Bid (sell) price.
// - Pending offset: Default distance away from current Bid/Ask used to pre-fill
//   a valid trigger price when the user switches to a pending order type.
// =============================================================================

import type { CandleParams } from '../../domain/candles/hooks/useLiveCandles';
import type { ChartOrderType } from '../chart/chartTradeOrderUtils';

// Single historical/live Bid & Ask point plotted in the Order Ticket preview chart.
export type OrderTicketPreviewPoint = {
  bid: number;
  ask: number;
};

// Number of points rendered across the horizontal preview graph.
const DEFAULT_SAMPLE_SIZE = 36;

// Determines how many decimal places to show for a symbol based on tick size, live spread, or price scale.
export const resolveOrderTicketPriceDecimals = (
  tickSize: number | undefined,
  bid: number,
  ask: number,
) => {
  const liveSpread = Number.isFinite(ask) && Number.isFinite(bid) ? Math.abs(ask - bid) : 0;
  const fallbackStep =
    Math.max(Math.abs(bid), Math.abs(ask)) >= 100 ? 0.01 : 0.0001;
  const candidateStep =
    typeof tickSize === 'number' && Number.isFinite(tickSize) && tickSize > 0
      ? tickSize
      : liveSpread > 0
        ? liveSpread / 10
        : fallbackStep;

  const normalized = candidateStep.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
  const dotIndex = normalized.indexOf('.');

  return dotIndex === -1 ? 0 : normalized.length - dotIndex - 1;
};

// Snaps a price value to the nearest valid broker tick increment and rounds to `decimals`.
export const roundOrderTicketPrice = (
  value: number,
  tickSize: number | undefined,
  decimals: number,
) => {
  if (!Number.isFinite(value)) {
    return 0;
  }

  if (typeof tickSize === 'number' && Number.isFinite(tickSize) && tickSize > 0) {
    return Number((Math.round(value / tickSize) * tickSize).toFixed(decimals));
  }

  return Number(value.toFixed(decimals));
};

// Picks a sensible default price distance from current Bid/Ask when switching to a pending order type.
export const resolveOrderTicketPendingOffset = (
  baseSymbol: string,
  pointSize: number,
) => {
  if (baseSymbol.includes('BTC')) return 350;
  if (baseSymbol.includes('XAU') || baseSymbol.includes('XAG')) return 2;
  return pointSize * 90;
};

// Picks the default distance between the stop trigger price and limit price for Stop Limit orders.
export const resolveOrderTicketStopLimitOffset = (
  baseSymbol: string,
  pointSize: number,
  pendingOffset: number,
) => {
  if (baseSymbol.includes('BTC')) return 125;
  if (baseSymbol.includes('XAU') || baseSymbol.includes('XAG')) return 0.75;
  return Math.max(pointSize * 35, pendingOffset / 2);
};

// Calculates a valid initial pending entry price on the right side of Bid/Ask for the chosen order type.
export const resolveOrderTicketDefaultPendingPrice = ({
  orderType,
  bid,
  ask,
  pendingOffset,
  roundPrice,
}: {
  orderType: ChartOrderType;
  bid: number;
  ask: number;
  pendingOffset: number;
  roundPrice: (value: number) => number;
}) => {
  const safeBid = Number.isFinite(bid) && bid > 0 ? bid : Number.isFinite(ask) && ask > 0 ? ask : 0;
  const safeAsk = Number.isFinite(ask) && ask > 0 ? ask : safeBid;

  // Buy Limit & Sell Stop sit below market; Sell Limit & Buy Stop sit above market.
  switch (orderType) {
    case 'Buy Limit':
      return roundPrice(Math.max(0, safeAsk - pendingOffset));
    case 'Sell Limit':
      return roundPrice(safeBid + pendingOffset);
    case 'Buy Stop':
    case 'Buy Stop Limit':
      return roundPrice(safeAsk + pendingOffset);
    case 'Sell Stop':
    case 'Sell Stop Limit':
      return roundPrice(Math.max(0, safeBid - pendingOffset));
    default:
      return roundPrice(safeAsk);
  }
};

// Builds a fixed-length Bid/Ask series from recent candle closes, anchored to the live Bid/Ask at the right edge.
export const buildOrderTicketPreviewSeries = ({
  candles,
  bid,
  ask,
  sampleSize = DEFAULT_SAMPLE_SIZE,
}: {
  candles: Pick<CandleParams, 'close'>[];
  bid: number;
  ask: number;
  sampleSize?: number;
}): OrderTicketPreviewPoint[] => {
  const safeBid = Number.isFinite(bid) && bid > 0 ? bid : Number.isFinite(ask) && ask > 0 ? ask : 0;
  const safeAsk = Number.isFinite(ask) && ask > 0 ? ask : safeBid;
  const spread = safeAsk > 0 && safeBid > 0 ? Math.max(safeAsk - safeBid, 0) : 0;
  const halfSpread = spread / 2;

  // Convert recent candle close prices into synthetic historical Bid/Ask pairs using the current spread.
  const seedSeries = candles
    .filter((candle) => Number.isFinite(candle.close) && candle.close > 0)
    .slice(-sampleSize)
    .map((candle) => ({
      bid: Math.max(0, candle.close - halfSpread),
      ask: candle.close + halfSpread,
    }));

  // Pad the left edge if fewer than `sampleSize` candles exist, then pin the final point to live Bid/Ask.
  const filledSeries =
    seedSeries.length > 0
      ? [...seedSeries]
      : Array.from({ length: sampleSize }, () => ({ bid: safeBid, ask: safeAsk }));

  const firstPoint = filledSeries[0] ?? { bid: safeBid, ask: safeAsk };
  while (filledSeries.length < sampleSize) {
    filledSeries.unshift(firstPoint);
  }

  if (filledSeries.length > 0) {
    filledSeries[filledSeries.length - 1] = { bid: safeBid, ask: safeAsk };
  }

  return filledSeries;
};

// =============================================================================
// FILE: src/domain/tradingModels.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines the two foundational TypeScript data shapes shared across the whole
// app:
// 1. `QuoteItem` — the latest live market price snapshot for one symbol
//    (Bid = sell price, Ask = buy price, spread, daily high/low, contract rules,
//    and freshness flags telling the UI whether it is safe to trade on).
// 2. `PositionItem` — one currently open (active) trade in the user's account
//    (ticket `id`, `symbol`, `side` buy/sell, `volume` in lots, `openPrice`,
//    `currentPrice`, floating `pnl`, `swap`, `commission`, `sl` Stop Loss, and
//    `tp` Take Profit).
//
// For plain-English definitions of trading terms, see JUNIOR_DEVELOPER_GUIDE.md.
// =============================================================================

/** Shared live trading models; no simulation data or side effects. */
export type QuoteItem = {
  // Core live prices (Bid = sell price, Ask = buy price) and tick timestamps.
  symbol: string;
  bid: number;
  ask: number;
  /** Raw feed Bid/Ask prior to per-group account spread shaping (idempotent re-shaping). */
  rawBid?: number;
  rawAsk?: number;
  /** Applied broker `spread_markup` points for the current authenticated account group. */
  spreadMarkup?: number;
  feedTickAt?: number;
  lastTickAt?: number;
  lastReceivedAt?: number;
  lastPriceChangedAt?: number;

  // Feed provenance, transport channel, and freshness/tradability safety flags.
  source?: string;
  authority?: string;
  sourceRevision?: number;
  sourceMismatch?: boolean;
  staleReason?: string;
  transport?: 'websocket' | 'rest_snapshot';
  stale?: boolean;
  tradable?: boolean;
  marketState?: string;
  degraded?: boolean;
  degradationReason?: 'missing_ask';
  /** True when the broker returned explicit null/dead quotes (e.g. bid: null, ask: null). */
  quoteUnavailable?: boolean;
  quoteUnavailableReason?: string;
  sequence?: string | number;
  tickId?: string;
  ageMs?: number;
  ageSec?: number;

  // Previous tick prices (for flash color direction) and daily OHLC + volume summary.
  prevBid?: number;
  prevAsk?: number;
  changePct: number;
  high: number;
  low: number;
  open?: number;
  close?: number;
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
  volumeSource?: 'backend';

  // Instrument contract rules: price decimal digits, contract size, lot limits,
  // tick step/value, overnight swap rates, margin requirements, and spread.
  digits?: number;
  digitsSource?: 'backend';
  contractSize: number;
  minVolume?: number;
  maxVolume?: number;
  stepVolume?: number;
  point?: number;
  tickSize?: number;
  tickValue?: number;
  swapLong: number;
  swapShort: number;
  marginInitial?: number;
  marginMaintenance?: number;
  baseCurrency?: string;
  profitCurrency?: string;
  tradeAllowed?: boolean;
  spread: number;
  volatilityClass?: 'high' | 'medium' | 'low'; // Used by simulation engine
};

// Snapshot of one open trade in the user's trading account.
export type PositionItem = {
  // Ticket identity, direction (buy/sell), lot volume, entry/live price, and floating P&L.
  id: string;
  symbol: string;
  side: 'buy' | 'sell';
  volume: number;
  openPrice: number;
  currentPrice: number;
  pnl: number;

  /** False while a confirmed fill has not supplied broker floating profit yet. */
  pnlReported?: boolean;

  // Carrying costs (overnight swap, commission, locked margin) and protective SL/TP levels.
  swap: number;
  commission?: number;
  margin?: number;
  contractSize?: number;
  openTime: string;
  sl?: number;
  tp?: number;

  // Broker reconciliation metadata and local timestamps for optimistic updates.
  stateVersion?: string;
  priceTimeMsc?: number;
  timeUpdate?: number;
  /** Local device timestamp (ms) when the server last pushed `currentPrice`/`pnl` for last-arrival-wins handshake. */
  snapshotReceivedAt?: number;
  updateKind?: string;
  pnl_available?: boolean;
  hasBackendProfit?: boolean;
  hasBackendMargin?: boolean;
  hasBackendCurrentPrice?: boolean;
  clientCreatedAt?: number;
  clientModifiedAt?: number;
};

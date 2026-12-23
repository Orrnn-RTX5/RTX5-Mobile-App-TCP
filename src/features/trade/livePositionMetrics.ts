// =============================================================================
// FILE: src/features/trade/livePositionMetrics.ts
//
// WHAT THIS FILE DOES (in simple words):
// Calculates and formats live Profit/Loss (P/L), live close prices, margin
// usage, points moved, and combined open-position totals for every open trade
// shown across the Trade list, charts, and account summary header.
//
// HOW IT WORKS:
// - Has two closely related calculation paths:
//   1. Strict backend-verified helpers (`readBackendPositionProfit`,
//      `calculateLivePositionProfit`, `resolveTradeProfit`,
//      `calculateOpenPositionsTotals`) that never guess contract sizes and only
//      use extra precision when our formula matches the broker's rounded P/L
//      within `BACKEND_PROFIT_ROUNDING_TOLERANCE` (~half a cent).
//   2. Live tick-by-tick estimation helpers (`resolveLivePositionPrice`,
//      `resolveLivePositionPnl`, `resolveLivePositionMargin`) that keep UI rows
//      and charts moving smoothly on every Bid/Ask quote tick by calibrating a
//      per-position price-to-P/L factor from the latest broker snapshot (cached
//      in a `WeakMap` so each tick is fast and automatically resets on update).
//
// WORDS USED:
// - P/L (or PnL): Profit and Loss on a trade.
// - Bid / Ask: Current market Sell price (Bid) and Buy price (Ask). A BUY
//   position closes at the Bid price; a SELL position closes at the Ask price.
// - Contract size: Units per 1.00 lot (e.g., 100,000 for FX, 100 for gold,
//   1 for crypto).
// - Swap (Storage): Overnight financing fee/credit charged for holding a trade
//   past market rollover.
// - Commission: Broker transaction fee charged for opening/closing a trade.
// - Margin: Collateral locked to hold an open position.
// - Leverage: Ratio used to compute required margin (`notional / leverage`).
// - Points (`pts`): Price movement counted in the smallest price tick unit
//   (`10^-digits`), scaled by lot size relative to minimum volume.
// - Stale quote: A market price older than `MARKET_QUOTE_STALE_AFTER_MS`,
//   ignored so outdated ticks do not corrupt live P/L.
// - WeakMap cache: A JavaScript map keyed by object reference that garbage-
//   collects automatically when a position object is replaced by a fresh one.
// =============================================================================

import type { PositionItem, QuoteItem } from '../../domain/tradingModels';
import { normalizeSymbol } from '../../domain/symbols.ts';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../../market/quotePolicy.ts';
import { formatAccountAmount, readBackendNumber } from '../../utils/accountCurrency';
import { resolvePositionPriceToAccountPnlFactor, type ConversionQuotesMap } from '../../utils/currencyConversion';

// Optional partial quote shape accepted by live price/P&L calculators.
export type QuoteLike = Partial<QuoteItem> | undefined;

// Maximum age (in ms) before a live quote is considered stale and ignored.
const LIVE_QUOTE_STALE_MS = MARKET_QUOTE_STALE_AFTER_MS;

// Allowed half-cent difference when checking if our unrounded P/L agrees with the broker's rounded P/L.
export const BACKEND_PROFIT_ROUNDING_TOLERANCE = 0.005 + 1e-9;

// Always displays 2 decimal places for live changing P/L values across all magnitudes.
export function resolveLivePositionPnlDecimals(_value: number): number {
  return 2;
}

// Formats a live P/L number with a leading "+" for gains and avoids "-0".
export function formatLivePositionPnl(value: number, fixedDecimals?: number): string {
  const finiteValue = Number.isFinite(value) ? value : 0;
  const safeValue = Object.is(finiteValue, -0) ? 0 : finiteValue;
  const decimals =
    typeof fixedDecimals === 'number' && Number.isInteger(fixedDecimals) && fixedDecimals >= 0
      ? fixedDecimals
      : resolveLivePositionPnlDecimals(safeValue);

  return `${safeValue >= 0 ? '+' : ''}${safeValue.toFixed(decimals)}`;
}

// Parses a backend field into a finite number, or undefined if absent/invalid.
function toFiniteNumber(value: unknown): number | undefined {
  return readBackendNumber(value);
}

// Normalizes broker timestamps (seconds, milliseconds, microseconds, or nanoseconds) into milliseconds.
function toTimestampMs(value: unknown): number | undefined {
  const numeric = toFiniteNumber(value);
  if (numeric === undefined || numeric <= 0) {
    return undefined;
  }

  if (numeric > 4.2e16) return Math.floor(numeric / 1_000_000);
  if (numeric > 4.2e13) return Math.floor(numeric / 1_000);
  if (numeric > 4.2e10) return Math.floor(numeric);

  return Math.floor(numeric * 1000);
}

// Reads every timestamp field a quote may carry and returns the latest valid
// one (in ms). `present` tells whether any timestamp field was set at all, so
// callers can tell "no date given" (undated, gated upstream) apart from an
// explicit zero/invalid date, which is never live.
function readLiveQuoteTimestamps(quote: QuoteLike): { present: boolean; latestMs: number | undefined } {
  const loose = quote as unknown as Record<string, unknown> | undefined;
  const fields: unknown[] = [
    quote?.lastReceivedAt,
    quote?.lastTickAt,
    quote?.feedTickAt,
    quote?.lastPriceChangedAt,
    loose?.receivedAt,
    loose?.updatedAt,
    loose?.quoteTime,
  ];
  let present = false;
  let latestMs: number | undefined;
  for (const field of fields) {
    if (field === undefined || field === null) continue;
    present = true;
    const ms = toTimestampMs(field);
    if (ms !== undefined && (latestMs === undefined || ms > latestMs)) {
      latestMs = ms;
    }
  }
  return { present, latestMs };
}

// Returns true when the quote is tradable and non-stale. A dated quote is live
// only when its latest valid timestamp is recent; explicit zero/invalid or too
// old timestamps are never live. A quote carrying no timestamp at all is
// undated: callers such as the chart overlay builder only pass those from the
// current tick, so they are accepted here and still blocked when the quote
// flags itself stale or untradable.
function isUsableLiveQuote(quote: QuoteLike, now = Date.now()): boolean {
  if (!quote || quote.stale === true || quote.tradable === false) {
    return false;
  }

  const { present, latestMs } = readLiveQuoteTimestamps(quote);
  if (!present) {
    return true;
  }
  if (latestMs === undefined) {
    return false;
  }

  return now - latestMs <= LIVE_QUOTE_STALE_MS;
}

// Reads the broker-reported profit on a position, or null when unavailable.
export const readBackendPositionProfit = (position: any): number | null => {
  if (position?.hasBackendProfit === false || position?.pnl_available === false) return null;
  const value = readBackendNumber(
    position?.profit ?? position?.unrealizedPnL ?? position?.unrealized_pl ?? position?.pnl,
  );

  return value ?? null;
};

// Reads the broker-reported used margin on a position, or null when unavailable.
export const readBackendPositionMargin = (position: any): number | null => {
  if (position?.hasBackendMargin === false || position?.margin_available === false) return null;
  const value = readBackendNumber(position?.margin ?? position?.used_margin);
  return value !== undefined && value >= 0 ? value : null;
};

// Calculates raw position profit from (currentPrice - openPrice) * direction *
// volume * contractSize, strictly requiring an explicit broker contract size.
export const calculateLivePositionProfit = (
  position: any,
  contractSizesBySymbol?: ReadonlyMap<string, number>,
): number | null => {
  const openPrice = readBackendNumber(
    position?.openPrice ?? position?.open_price ?? position?.price_open,
  );

  const currentPrice = readBackendNumber(
    position?.currentPrice ?? position?.current_price ?? position?.price_current,
  );

  const volume = readBackendNumber(
    position?.volume ?? position?.volume_lots ?? position?.quantity,
  );

  if (openPrice === undefined || currentPrice === undefined || volume === undefined) return null;
  if (openPrice <= 0 || currentPrice <= 0 || volume <= 0) return null;
  const symbolKey = String(position?.symbol || '').trim().toUpperCase();
  const explicitContractSize = readBackendNumber(
    position?.contractSize ?? position?.contract_size,
  );

  const catalogContractSize = symbolKey ? contractSizesBySymbol?.get(symbolKey) : undefined;
  const contractSize =
    explicitContractSize !== undefined && explicitContractSize > 0
      ? explicitContractSize
      : catalogContractSize !== undefined && catalogContractSize > 0
        ? catalogContractSize
        : null;

  // White-label rule: NEVER fall back to 100,000 or symbol-name heuristics.
  if (contractSize === null) return null;
  const side = String(position?.side ?? '').toUpperCase();
  const direction = side === 'SELL' || side === 'SHORT' || Number(position?.action) === 1 ? -1 : 1;
  const profit = (currentPrice - openPrice) * direction * volume * contractSize;

  return Number.isFinite(profit) ? profit : null;
};

// Returns the authoritative position profit: uses the higher-precision formula
// only when it agrees with the broker's rounded profit within half a cent.
export const resolveTradeProfit = (
  position: any,
  contractSizesBySymbol?: ReadonlyMap<string, number>,
): { value: number | null; precise: boolean } => {
  const backend = readBackendPositionProfit(position);
  if (backend === null) {
    return { value: null, precise: false };
  }

  const precise = calculateLivePositionProfit(position, contractSizesBySymbol);
  if (precise !== null && Math.abs(precise - backend) <= BACKEND_PROFIT_ROUNDING_TOLERANCE) {
    return {
      value: precise,
      precise: Math.abs(Math.round(precise * 100) - precise * 100) > 1e-6,
    };
  }

  return { value: backend, precise: false };
};

// Computes favorable price change for the trade direction (+ for BUY rising or SELL falling).
function getSignedPriceDelta(position: PositionItem, price: number): number {
  return position.side === 'buy' ? price - position.openPrice : position.openPrice - price;
}

// Estimates contract size for live tick-by-tick UI animation when the position omits one.
function inferContractSize(position: PositionItem, quote?: QuoteLike): number {
  const explicitContractSize = toFiniteNumber(
    (position as any)?.contractSize ?? (position as any)?.contract_size,
  );

  if (explicitContractSize && explicitContractSize > 0) {
    return explicitContractSize;
  }

  const normalizedSymbol = normalizeSymbol(position.symbol);
  const isCryptoSymbol =
    normalizedSymbol.startsWith('BTC') ||
    normalizedSymbol.startsWith('ETH') ||
    normalizedSymbol.startsWith('MBT');

  const quoteContractSize = toFiniteNumber(quote?.contractSize);
  if (quoteContractSize && quoteContractSize > 0) {
    // Crypto contracts are 1 coin (or a sub-unit). Some backend quote
    // payloads carry a generic default (100/100000) here, which inflated the
    // chart's live P/L label 100x+ on BTC. Trust the symbol class over an
    // implausibly large metadata value; smaller values (mBTC-style) pass.
    if (!isCryptoSymbol || quoteContractSize <= 1) {
      return quoteContractSize;
    }
  }

  // Metals (Gold/Silver) use 100 oz per standard lot.
  if (normalizedSymbol.startsWith('XAU') || normalizedSymbol.startsWith('XAG')) {
    return 100;
  }

  // Major crypto CFDs use 1 coin per lot.
  if (isCryptoSymbol) {
    return 1;
  }

  // Equity indices and energy/industrial commodities typically use 10 units per lot.
  if (
    normalizedSymbol.startsWith('US30') ||
    normalizedSymbol.startsWith('SPX') ||
    normalizedSymbol.startsWith('NAS') ||
    normalizedSymbol.startsWith('GER') ||
    normalizedSymbol.startsWith('UK') ||
    normalizedSymbol.startsWith('FRA') ||
    normalizedSymbol.startsWith('JP') ||
    normalizedSymbol.startsWith('USOIL') ||
    normalizedSymbol.startsWith('UKOIL') ||
    normalizedSymbol.startsWith('NGAS') ||
    normalizedSymbol.startsWith('COPPER')
  ) {
    return 10;
  }

  // Default forex standard lot size (100,000 units of base currency).
  return 100000;
}

// The calibrated factor depends only on the position snapshot (pnl, swap,
// commission, currentPrice, openPrice) — NOT on the live quote — so it is stable
// across every quote tick until the broker pushes a new position object. Caching
// by object identity turns the per-tick cost into a cheap map lookup and
// auto-invalidates when positionsState replaces the position on update. Only the
// calibrated branch is cached; the contract-size fallback depends on the quote.
const calibratedFactorCache = new WeakMap<PositionItem, number>();

// Derives dollars-of-profit per 1.0 price move, calibrated from the broker's latest snapshot.
function derivePriceToPnlFactor(
  position: PositionItem,
  quote?: QuoteLike,
  accountCurrency?: string | null,
  conversionQuotes?: ConversionQuotesMap,
): number {
  const cached = calibratedFactorCache.get(position);
  if (cached !== undefined) {
    return cached;
  }

  const swap = toFiniteNumber(position.swap) ?? 0;
  const commission = toFiniteNumber(position.commission) ?? 0;
  const baseProfit = (toFiniteNumber(position.pnl) ?? 0) - swap - commission;
  const snapshotDelta = getSignedPriceDelta(
    position,
    toFiniteNumber(position.currentPrice) ?? position.openPrice,
  );

  // Theoretical converted factor (`volume * contractSize * crossRate`), computed
  // lazily only when a sanity bound or the zero-delta fallback needs it.
  const resolveTheoreticalFactor = (): number | null => {
    const volume = toFiniteNumber(position.volume) ?? 0;
    if (volume <= 0) {
      return null;
    }
    const resolved = resolvePositionPriceToAccountPnlFactor({
      symbol: position.symbol,
      volume,
      accountCurrency,
      quote: {
        bid: quote?.bid,
        ask: quote?.ask,
        contractSize: position.contractSize ?? quote?.contractSize,
        profitCurrency: quote?.profitCurrency,
        baseCurrency: quote?.baseCurrency,
        digits: quote?.digits,
        point: quote?.point,
      },
      entryPrice: position.openPrice,
      targetPrice: toFiniteNumber(position.side === 'sell' ? quote?.ask ?? quote?.bid : quote?.bid ?? quote?.ask) ?? position.openPrice,
      conversionQuotes,
    });
    return resolved && resolved.converted && Number.isFinite(resolved.factor) && resolved.factor > 0
      ? resolved.factor
      : null;
  };

  // A `'pnl'` fast-path snapshot whose price was not refreshed alongside its
  // profit (positionsMapper clears `priceTimeMsc` for that pairing) must never
  // calibrate: pairing fresh profit with a stale snapshot price near entry is
  // exactly how inflated 6x+ factors were produced.
  const calibrationPairTrusted = !(
    position.updateKind === 'pnl' && position.priceTimeMsc === undefined
  );

  // If the trade has moved away from openPrice, calibrate the exact positive multiplier from broker P/L.
  if (calibrationPairTrusted && Math.abs(snapshotDelta) > Number.EPSILON) {
    const calibratedFactor = baseProfit / snapshotDelta;
    if (Number.isFinite(calibratedFactor) && calibratedFactor > 0) {
      // Sanity bound (mirrors currencyConversion.ts): when an explicit contract
      // size and a live conversion rate are both known, a calibrated factor more
      // than 25% away from the theoretical factor means the snapshot price and
      // profit are out of sync — fall back to the theoretical factor instead.
      const explicitContractSize = toFiniteNumber(position.contractSize ?? quote?.contractSize);
      if (explicitContractSize !== undefined && explicitContractSize > 0) {
        const theoreticalFactor = resolveTheoreticalFactor();
        if (
          theoreticalFactor !== null
          && (calibratedFactor < theoreticalFactor * 0.75 || calibratedFactor > theoreticalFactor * 1.25)
        ) {
          calibratedFactorCache.set(position, theoreticalFactor);
          return theoreticalFactor;
        }
      }
      calibratedFactorCache.set(position, calibratedFactor);
      return calibratedFactor;
    }
  }

  // Otherwise fall back to quote-to-account converted `volume * contractSize * crossRate`
  // while the trade sits right at its entry price (0-delta before first broker tick),
  // preventing unconverted ~1.87x (EURNZD) or ~155x (USDJPY) spikes on the opening tick.
  // Never silently treat unconverted quote-currency units as account currency.
  return resolveTheoreticalFactor() ?? 0;
}

// Returns the live closing price for a position (Bid for BUY, Ask for SELL),
// falling back to the position's last known price if the quote is missing/stale.
export function resolveLivePositionPrice(
  position: PositionItem,
  quote?: QuoteLike,
  now = Date.now(),
): number {
  const fallbackPrice = toFiniteNumber(position.currentPrice) ?? toFiniteNumber(position.openPrice) ?? 0;
  const liveQuote = isUsableLiveQuote(quote, now) ? quote : undefined;
  const bid = toFiniteNumber(liveQuote?.bid) ?? fallbackPrice;
  const ask = toFiniteNumber(liveQuote?.ask) ?? fallbackPrice;

  return position.side === 'buy' ? bid : ask;
}

// Estimates real-time tick-by-tick P/L (including swap & commission) for an
// open position using the calibrated price-to-P/L factor and latest live quote.
export function resolveLivePositionPnl(
  position: PositionItem,
  quote?: QuoteLike,
  now = Date.now(),
  accountCurrency?: string | null,
  conversionQuotes?: ConversionQuotesMap,
): number {
  const liveQuote = isUsableLiveQuote(quote, now) ? quote : undefined;
  const rawLiveSidePrice = toFiniteNumber(position.side === 'buy' ? liveQuote?.bid : liveQuote?.ask);
  const hasLiveSidePrice = rawLiveSidePrice !== undefined && rawLiveSidePrice > 0;
  if (!hasLiveSidePrice) {
    return toFiniteNumber(position.pnl) ?? 0;
  }

  const livePrice = resolveLivePositionPrice(position, quote, now);
  if (!Number.isFinite(livePrice) || livePrice <= 0) {
    return toFiniteNumber(position.pnl) ?? 0;
  }

  // If the live liquidation price matches the broker's latest position snapshot price
  // and the broker reported a finite P/L, return that exact snapshot P/L without drift.
  const snapshotPrice = toFiniteNumber(position.currentPrice);
  const reportedPnl = toFiniteNumber(position.pnl);
  if (
    position.pnlReported !== false &&
    reportedPnl !== undefined &&
    snapshotPrice !== undefined &&
    snapshotPrice > 0 &&
    livePrice === snapshotPrice
  ) {
    return reportedPnl;
  }

  const swap = toFiniteNumber(position.swap) ?? 0;
  const commission = toFiniteNumber(position.commission) ?? 0;
  const factor = derivePriceToPnlFactor(position, quote, accountCurrency, conversionQuotes);
  if (factor <= 0) {
    return toFiniteNumber(position.pnl) ?? 0;
  }
  const liveBaseProfit = getSignedPriceDelta(position, livePrice) * factor;
  const livePnl = liveBaseProfit + swap + commission;

  return Number.isFinite(livePnl) ? livePnl : (toFiniteNumber(position.pnl) ?? 0);
}

// Sums live tick-by-tick P/L across an array of open positions.
export function sumLivePositionPnl(
  positions: PositionItem[],
  quotesBySymbol: Record<string, Partial<QuoteItem> | undefined> = {},
  accountCurrency?: string | null,
  conversionQuotes?: ConversionQuotesMap,
): number {
  const now = Date.now();
  return positions.reduce(
    (total, position) => total + resolveLivePositionPnl(position, quotesBySymbol[position.symbol], now, accountCurrency, conversionQuotes),
    0,
  );
}

/**
 * Computes a position's live contribution to Account Equity (`profit + swap`,
 * excluding entry `commission`).
 *
 * Backend contract (`ram_mt5_engine.go:3060`, `metrics.go:663`): entry
 * commission is already deducted from settled `balance` when a position opens,
 * so `Equity = Balance + Credit + FloatingPnL + TotalSwap`. Adding `commission`
 * into Equity again would double-count entry commission and understate Equity
 * and Free Margin.
 */
export function resolveLivePositionEquityPnl(
  position: PositionItem,
  quote?: QuoteLike,
  now = Date.now(),
  accountCurrency?: string | null,
  conversionQuotes?: ConversionQuotesMap,
): number {
  const commission = toFiniteNumber(position.commission) ?? 0;
  const liveNetPnl = resolveLivePositionPnl(position, quote, now, accountCurrency, conversionQuotes);
  if (!Number.isFinite(liveNetPnl)) {
    return 0;
  }
  const equityContribution = liveNetPnl - commission;
  return Number.isFinite(equityContribution) ? equityContribution : liveNetPnl;
}

// Sums live equity-basis floating P/L (`profit + swap`, excluding entry commission) across open positions.
export function sumLivePositionEquityPnl(
  positions: PositionItem[],
  quotesBySymbol: Record<string, Partial<QuoteItem> | undefined> = {},
  accountCurrency?: string | null,
  conversionQuotes?: ConversionQuotesMap,
): number {
  const now = Date.now();
  return positions.reduce(
    (total, position) => total + resolveLivePositionEquityPnl(position, quotesBySymbol[position.symbol], now, accountCurrency, conversionQuotes),
    0,
  );
}

// Resolves margin required for a single open position: prefers backend margin,
// or estimates `(volume * contractSize * price) / leverage` only when backend leverage is known.
export function resolveLivePositionMargin(
  position: PositionItem,
  quote?: QuoteLike,
  leverage?: number,
): number {
  const backendMargin = readBackendPositionMargin(position);
  if (backendMargin !== null && backendMargin > 0) {
    return backendMargin;
  }

  const volume = toFiniteNumber(position.volume) ?? 0;
  if (volume <= 0) {
    return 0;
  }

  const effectiveLeverage = toFiniteNumber(leverage);
  if (effectiveLeverage === undefined || effectiveLeverage <= 0) {
    return 0;
  }

  const openPrice = toFiniteNumber(position.openPrice);
  const price =
    openPrice !== undefined && openPrice > 0
      ? openPrice
      : resolveLivePositionPrice(position, quote);

  if (!Number.isFinite(price) || price <= 0) {
    return 0;
  }

  const contractSize = inferContractSize(position, quote);
  const margin = (volume * contractSize * price) / effectiveLeverage;

  return Number.isFinite(margin) && margin > 0 ? margin : 0;
}

// Sums resolved margin across all open positions (never fabricates margin without backend leverage).
export function sumLivePositionMargin(
  positions: PositionItem[],
  quotesBySymbol: Record<string, Partial<QuoteItem> | undefined> = {},
  leverage?: number,
): number {
  return positions.reduce(
    (total, position) =>
      total + resolveLivePositionMargin(position, quotesBySymbol[position.symbol], leverage),
    0,
  );
}

// Formats a position's price movement as signed points (e.g., "+42 pts").
export const formatPositionProfitPoints = (
  position: any,
  options?: {
    symbolDigits?: number | null;
    minVolume?: number | null;
  },
): string => {
  const openPrice = readBackendNumber(
    position?.openPrice ?? position?.open_price ?? position?.price_open,
  );

  const currentPrice = readBackendNumber(
    position?.currentPrice ?? position?.current_price ?? position?.price_current,
  );

  if (
    openPrice === undefined ||
    currentPrice === undefined ||
    openPrice <= 0 ||
    currentPrice <= 0
  ) {
    return '';
  }

  const rawDigits = readBackendNumber(
    options?.symbolDigits ?? position?.digits ?? position?.symbol_digits,
  );

  if (rawDigits === undefined || !Number.isInteger(rawDigits) || rawDigits < 0 || rawDigits > 18) {
    return '';
  }

  const rawMinVol = readBackendNumber(
    options?.minVolume ?? position?.minVolume ?? position?.min_volume ?? position?.volume_min,
  );

  const minVolume = rawMinVol !== undefined && rawMinVol > 0 ? rawMinVol : 0.01;
  const rawVolume = readBackendNumber(
    position?.volume ?? position?.volume_lots ?? position?.quantity,
  );

  const volume = rawVolume !== undefined && rawVolume > 0 ? rawVolume : minVolume;

  // Convert symbol precision digits into one point step (e.g., 5 digits -> 0.00001) and scale by lot size.
  const pointSize = Math.pow(10, -rawDigits);
  if (!Number.isFinite(pointSize) || pointSize <= 0) {
    return '';
  }

  const side = String(position?.side ?? '').toUpperCase();
  const direction = side === 'SELL' || side === 'SHORT' || Number(position?.action) === 1 ? -1 : 1;
  const priceDiff = (currentPrice - openPrice) * direction;
  const lotMultiplier = (volume || minVolume) / minVolume;
  const points = Math.round((priceDiff / pointSize) * lotMultiplier);
  if (!Number.isFinite(points)) {
    return '';
  }

  return `${points >= 0 ? '+' : ''}${points} pts`;
};

// Formats a position's profit either in account money or in points for UI rows.
export const formatPositionProfitDisplay = (
  position: any,
  options?: {
    mode?: 'money' | 'points';
    currencyDigits?: number | null;
    symbolDigits?: number | null;
    minVolume?: number | null;
    contractSizesBySymbol?: ReadonlyMap<string, number>;
    showSign?: boolean;
  },
): string => {
  if (options?.mode === 'points') {
    return formatPositionProfitPoints(position, {
      symbolDigits: options.symbolDigits,
      minVolume: options.minVolume,
    });
  }

  const resolved = resolveTradeProfit(position, options?.contractSizesBySymbol);
  if (resolved.value === null) {
    return '';
  }

  const baseDigits = options?.currencyDigits ?? 2;
  if (baseDigits === null) {
    return '';
  }

  const digits = 2;

  return formatAccountAmount(resolved.value, digits, options?.showSign ?? true);
};

// Computes combined gross profit, net profit (after swap & commission), total
// swap, and total commission across all open positions.
export const calculateOpenPositionsTotals = (
  positions: readonly any[] | null | undefined,
  contractSizesBySymbol?: ReadonlyMap<string, number>,
): {
  totalProfit: number | null;
  totalNetProfit: number | null;
  totalSwap: number;
  totalCommission: number;
} => {
  if (!Array.isArray(positions) || positions.length === 0) {
    return {
      totalProfit: Array.isArray(positions) ? 0 : null,
      totalNetProfit: Array.isArray(positions) ? 0 : null,
      totalSwap: 0,
      totalCommission: 0,
    };
  }

  let totalProfit: number | null = 0;
  let totalNetProfit: number | null = 0;
  let totalSwap = 0;
  let totalCommission = 0;

  for (const pos of positions) {
    const swap = readBackendNumber(pos?.storage ?? pos?.swap) ?? 0;
    const commission = readBackendNumber(pos?.commission) ?? 0;
    totalSwap += swap;
    totalCommission += commission;

    if (totalProfit !== null && totalNetProfit !== null) {
      const resolved = resolveTradeProfit(pos, contractSizesBySymbol);
      if (resolved.value === null) {
        totalProfit = null;
        totalNetProfit = null;
      } else {
        // Mapped `PositionItem` objects store `pnl = profit + swap + commission` without a
        // separate raw `profit` field; avoid adding swap + commission a second time.
        const isMappedNetPnl =
          pos?.profit === undefined &&
          pos?.unrealizedPnL === undefined &&
          pos?.unrealized_pl === undefined &&
          typeof pos?.pnl === 'number' &&
          typeof pos?.pnlReported === 'boolean';
        if (isMappedNetPnl) {
          totalProfit += resolved.value - swap - commission;
          totalNetProfit += resolved.value;
        } else {
          totalProfit += resolved.value;
          totalNetProfit += resolved.value + swap + commission;
        }
      }
    }
  }

  return {
    totalProfit,
    totalNetProfit,
    totalSwap,
    totalCommission,
  };
};

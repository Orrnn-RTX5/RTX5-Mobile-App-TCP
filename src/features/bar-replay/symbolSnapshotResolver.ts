/**
 * Frozen Symbol & Account Snapshot Resolver for Phase-2 Simulated Paper Trading.
 *
 * Captures an immutable snapshot of instrument & account metadata at replay start:
 * - digits, tickSize, contractSize (always inherited), minVolume, maxVolume, volumeStep,
 *   stopsLevel, spreadPoints (5-tier waterfall), commissionPerLot, leverage,
 *   accountCurrency, lotDivisor, and quoteToAccountRate for FX crosses.
 */

import { getCachedInstrumentMeta } from '../../api/instruments';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { useLiveAccountState } from '../../state/liveAccountState';
import { useTradingState } from '../../state/tradingState';
import { getCurrentLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import {
  createDefaultReplayOverrides,
  DEFAULT_REPLAY_INITIAL_BALANCE,
  DEFAULT_REPLAY_LEVERAGE,
  DEFAULT_REPLAY_SPREAD_POINTS,
  isCurrencyEquivalent,
  parseSymbolBaseQuote,
} from './symbolMath';
import type { ReplaySymbolSnapshot } from './types';

export {
  createDefaultReplayOverrides,
  DEFAULT_REPLAY_INITIAL_BALANCE,
  DEFAULT_REPLAY_LEVERAGE,
  DEFAULT_REPLAY_SPREAD_POINTS,
  isCurrencyEquivalent,
  parseSymbolBaseQuote,
};

function inferDefaultContractSize(symbol: string): number {
  const upper = symbol.trim().toUpperCase();
  if (upper.startsWith('XAU') || upper.startsWith('GOLD')) return 100;
  if (upper.startsWith('XAG') || upper.startsWith('SILVER')) return 5_000;
  if (upper.startsWith('BTC') || upper.startsWith('ETH') || upper.startsWith('SOL')) return 1;
  return 100_000;
}

function positiveFinite(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function nonNegativeFinite(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function resolveSpreadPoints(params: {
  digits: number;
  tickBid?: number | null;
  tickAsk?: number | null;
  tickSpread?: number | null;
  instBid?: number | null;
  instAsk?: number | null;
  explicitSpreadPoints?: number | null;
  genericSpread?: number | null;
}): number {
  const pointSize = 10 ** -params.digits;

  // Tier 1: live tick (ask - bid) / pt
  if (
    params.tickBid !== null &&
    params.tickBid !== undefined &&
    params.tickAsk !== null &&
    params.tickAsk !== undefined &&
    params.tickBid > 0 &&
    params.tickAsk >= params.tickBid
  ) {
    return Math.max(0, Math.round((params.tickAsk - params.tickBid) / pointSize));
  }

  // Tier 2: instrument bid/ask
  if (
    params.instBid !== null &&
    params.instBid !== undefined &&
    params.instAsk !== null &&
    params.instAsk !== undefined &&
    params.instBid > 0 &&
    params.instAsk >= params.instBid
  ) {
    return Math.max(0, Math.round((params.instAsk - params.instBid) / pointSize));
  }

  // Tier 3: explicit spreadPoints field
  if (params.explicitSpreadPoints !== null && params.explicitSpreadPoints !== undefined) {
    return Math.max(0, Math.round(params.explicitSpreadPoints));
  }

  // Tier 4: generic `spread` field on instrument
  if (params.genericSpread !== null && params.genericSpread !== undefined) {
    if (params.genericSpread === 0) return 0;
    if (params.digits > 0 && params.genericSpread < 1 && !Number.isInteger(params.genericSpread)) {
      return Math.max(0, Math.round(params.genericSpread / pointSize));
    }
    return Math.max(0, Math.round(params.genericSpread));
  }

  // Tier 5: tick.spread (price units)
  if (params.tickSpread !== null && params.tickSpread !== undefined) {
    return Math.max(0, Math.round(params.tickSpread / pointSize));
  }

  // Default fallback: 10 points
  return DEFAULT_REPLAY_SPREAD_POINTS;
}

function lookupQuoteBid(
  symbolName: string,
  quotesMap: Record<string, { bid?: number; ask?: number } | undefined>,
): number | null {
  const upper = symbolName.toUpperCase();
  const direct = quotesMap[upper];
  if (direct && typeof direct.bid === 'number' && direct.bid > 0) {
    return direct.bid;
  }
  const snap = getCurrentLiveQuoteSnapshot(upper);
  if (snap && typeof snap.bid === 'number' && snap.bid > 0) {
    return snap.bid;
  }
  for (const [key, val] of Object.entries(quotesMap)) {
    if (!val || typeof val.bid !== 'number' || val.bid <= 0) continue;
    const cleanKey = key.toUpperCase().replace(/[^A-Z]/g, '');
    if (cleanKey.startsWith(upper)) {
      return val.bid;
    }
  }
  return null;
}

export function resolveCrossQuoteToAccountRate(
  symbol: string,
  accountCurrency: string,
  quotesMap: Record<string, { bid?: number; ask?: number } | undefined>,
): number | undefined {
  const parsed = parseSymbolBaseQuote(symbol);
  if (!parsed) return undefined;

  if (
    isCurrencyEquivalent(parsed.quote, accountCurrency) ||
    isCurrencyEquivalent(parsed.base, accountCurrency)
  ) {
    return undefined;
  }

  // Direct pair: e.g. GBPUSD for EURGBP on USD account
  const directBid = lookupQuoteBid(`${parsed.quote}${accountCurrency}`, quotesMap);
  if (directBid !== null && directBid > 0) {
    return directBid;
  }

  // Inverse pair: e.g. USDJPY for EURJPY on USD account
  const inverseBid = lookupQuoteBid(`${accountCurrency}${parsed.quote}`, quotesMap);
  if (inverseBid !== null && inverseBid > 0) {
    return 1 / inverseBid;
  }

  return undefined;
}

export interface ResolveReplaySymbolSnapshotOverrides {
  digits?: number;
  contractSize?: number;
  spreadPoints?: number;
  leverage?: number;
  accountCurrency?: string;
}

export function resolveReplaySymbolSnapshot(
  symbol: string,
  fallbackOverrides?: ResolveReplaySymbolSnapshotOverrides,
): ReplaySymbolSnapshot {
  const normalizedSymbol = symbol.trim();
  const capture = captureActiveBrokerSession();
  const cacheNamespace = capture?.session?.cacheNamespace;

  const meta = getCachedInstrumentMeta(normalizedSymbol, cacheNamespace);
  const liveQuote = getCurrentLiveQuoteSnapshot(normalizedSymbol);
  const tradingQuotes = useTradingState.getState().quotes ?? {};
  const fallbackQuote = tradingQuotes[normalizedSymbol] ?? tradingQuotes[normalizedSymbol.toUpperCase()];
  const account = useLiveAccountState.getState();

  const rawMeta = (meta ?? {}) as Record<string, unknown>;

  const digitsRaw =
    positiveFinite(meta?.digits) ??
    (meta?.digits === 0 ? 0 : null) ??
    positiveFinite(liveQuote?.digits) ??
    positiveFinite(fallbackQuote?.digits) ??
    (fallbackOverrides?.digits !== undefined ? fallbackOverrides.digits : null) ??
    5;
  const digits = Math.max(0, Math.min(12, Math.floor(digitsRaw)));

  const pointSize = Number((10 ** -digits).toFixed(digits));
  const tickSize =
    positiveFinite(meta?.tickSize) ??
    positiveFinite(meta?.point) ??
    positiveFinite(rawMeta.point_size) ??
    positiveFinite(rawMeta.tick_size) ??
    pointSize;

  const contractSize =
    positiveFinite(meta?.contractSize) ??
    positiveFinite(rawMeta.contract_size) ??
    positiveFinite(rawMeta.trade_contract_size) ??
    fallbackOverrides?.contractSize ??
    inferDefaultContractSize(normalizedSymbol);

  const volumeStep =
    positiveFinite(meta?.stepVolume) ??
    positiveFinite(rawMeta.volume_step) ??
    positiveFinite(rawMeta.volumeStep) ??
    positiveFinite(rawMeta.lot_step) ??
    0.01;

  const minVolume =
    positiveFinite(meta?.minVolume) ??
    positiveFinite(rawMeta.min_volume) ??
    positiveFinite(rawMeta.volume_min) ??
    volumeStep;

  const maxVolume =
    positiveFinite(meta?.maxVolume) ??
    positiveFinite(rawMeta.max_volume) ??
    positiveFinite(rawMeta.volume_max) ??
    undefined;

  const stopsLevel =
    nonNegativeFinite(meta?.stopsLevel) ??
    nonNegativeFinite(rawMeta.stops_level) ??
    nonNegativeFinite(rawMeta.trade_stops_level) ??
    0;

  const commissionPerLot =
    nonNegativeFinite(meta?.commission) ??
    nonNegativeFinite(rawMeta.commissionPerLot) ??
    nonNegativeFinite(rawMeta.commission_per_lot) ??
    0;

  const leverage =
    positiveFinite(account.leverage) ??
    fallbackOverrides?.leverage ??
    DEFAULT_REPLAY_LEVERAGE;

  const accountCurrency =
    (typeof account.currency === 'string' && account.currency.trim()
      ? account.currency.trim().toUpperCase()
      : null) ??
    fallbackOverrides?.accountCurrency?.trim().toUpperCase() ??
    'USD';

  const lotDivisor =
    positiveFinite(rawMeta.lotDivisor) ?? positiveFinite(rawMeta.lot_divisor) ?? 1;

  const tickBid = positiveFinite(liveQuote?.bid ?? fallbackQuote?.bid);
  const tickAsk = positiveFinite(liveQuote?.ask ?? fallbackQuote?.ask);
  const tickSpread = nonNegativeFinite(
    (liveQuote as Record<string, unknown> | undefined)?.spread ??
      (fallbackQuote as Record<string, unknown> | undefined)?.spread,
  );
  const instBid = positiveFinite(rawMeta.bid);
  const instAsk = positiveFinite(rawMeta.ask);
  const explicitSpreadPoints =
    nonNegativeFinite(rawMeta.spreadPoints) ??
    nonNegativeFinite(rawMeta.spread_points) ??
    nonNegativeFinite(rawMeta.fixedSpreadPoints) ??
    nonNegativeFinite(rawMeta.fixed_spread_points);
  const genericSpread = nonNegativeFinite(meta?.spread ?? rawMeta.spread);

  const spreadPoints =
    fallbackOverrides?.spreadPoints !== undefined
      ? Math.max(0, Math.round(fallbackOverrides.spreadPoints))
      : resolveSpreadPoints({
          digits,
          tickBid,
          tickAsk,
          tickSpread,
          instBid,
          instAsk,
          explicitSpreadPoints,
          genericSpread,
        });

  const quoteToAccountRate = resolveCrossQuoteToAccountRate(
    normalizedSymbol,
    accountCurrency,
    tradingQuotes,
  );

  return {
    symbol: normalizedSymbol,
    digits,
    tickSize,
    contractSize,
    minVolume,
    maxVolume,
    volumeStep,
    stopsLevel,
    spreadPoints,
    commissionPerLot,
    leverage,
    accountCurrency,
    lotDivisor,
    ...(quoteToAccountRate !== undefined ? { quoteToAccountRate } : {}),
  };
}

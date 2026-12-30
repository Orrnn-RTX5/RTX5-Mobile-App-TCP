// =============================================================================
// FILE: src/utils/currencyConversion.ts
//
// Universal quote-currency -> account-currency conversion engine for all chart
// SL/TP projections, live open-position fallback P&L, and stop-out estimation.
//
// Never hardcodes symbol-specific rates or JPY hacks. Always resolves in order:
//   1. Exact broker-calibrated factor from an open position's reported P&L
//      (already denominated in account currency by the trading engine).
//   2. Live cross-currency FX conversion (direct pair, inverse pair, self-pair
//      target price, or 2-hop USD/EUR triangulation) using live market quotes.
//   3. Honest quote-currency fallback explicitly tagged with `profitCurrency`
//      when a cross rate is genuinely unavailable — never unlabeled or falsely
//      labeled as USD.
// =============================================================================

import type { PositionItem } from '../domain/tradingModels';
import { normalizeChartOverlaySymbol } from '../features/chart/chartOverlays/symbolUtils';

export type ConversionQuoteLike = {
  symbol?: string;
  bid?: number | null;
  ask?: number | null;
  close?: number | null;
  contractSize?: number | null;
  digits?: number | null;
  point?: number | null;
  tickSize?: number | null;
  tickValue?: number | null;
  baseCurrency?: string | null;
  profitCurrency?: string | null;
};

export type ConversionQuotesMap = Readonly<Record<string, ConversionQuoteLike | undefined>>;

export type ConversionQuotesReader = () => ConversionQuotesMap;
export type SingleLiveQuoteReader = (symbol: string) => ConversionQuoteLike | undefined;

export type InstrumentMetaConversionLike = {
  symbol?: string;
  contractSize?: number | null;
  digits?: number | null;
  point?: number | null;
  tickSize?: number | null;
  tickValue?: number | null;
  baseCurrency?: string | null;
  profitCurrency?: string | null;
};

export type InstrumentMetaReader = (symbol: string) => InstrumentMetaConversionLike | undefined;

let registeredConversionQuotesReader: ConversionQuotesReader | null = null;
let registeredSecondaryConversionQuotesReader: ConversionQuotesReader | null = null;
let registeredSingleLiveQuoteReader: SingleLiveQuoteReader | null = null;
let registeredInstrumentMetaReader: InstrumentMetaReader | null = null;

const readConversionQuoteFreshnessMs = (quote: ConversionQuoteLike | undefined): number => {
  if (!quote) return -1;
  const loose = quote as Record<string, unknown>;
  let best = -1;
  for (const field of [loose.lastReceivedAt, loose.lastTickAt, loose.feedTickAt]) {
    const num = Number(field);
    if (Number.isFinite(num) && num > best) {
      best = num;
    }
  }
  return best;
};

/**
 * Registers a zero-allocation runtime reader (wired by `useLiveQuotes.ts`) so
 * pure helpers like `formatTpSlOverlayValueLabel` and `derivePriceToPnlFactor`
 * can access live cross-currency quotes without React/Zustand circular imports.
 */
export function registerConversionQuotesReader(
  reader: ConversionQuotesReader | null,
  singleQuoteReader?: SingleLiveQuoteReader | null,
): void {
  registeredConversionQuotesReader = reader;
  if (singleQuoteReader !== undefined) {
    registeredSingleLiveQuoteReader = singleQuoteReader;
  } else if (reader === null) {
    registeredSingleLiveQuoteReader = null;
  }
}

/**
 * Registers a secondary runtime quote map reader (wired by `src/query/websocket.ts`
 * for `latestMergedLiveQuotesBySymbol`) so cross-currency conversion quotes subscribed
 * via `useLiveSymbolQuotes` are immediately visible to Trade rows, Chart overlays, and
 * Close Position screens alongside `useLiveQuotes.ts` snapshots.
 */
export function registerSecondaryConversionQuotesReader(
  reader: ConversionQuotesReader | null,
): void {
  registeredSecondaryConversionQuotesReader = reader;
}

/**
 * O(1) lookup for a single live quote snapshot from the primary live quote store
 * (`useLiveQuotes.ts`), used by `useLiveSymbolQuote` / `useLiveSymbolQuotes` for
 * instant 0ms initial seeding across tab switches without circular imports.
 */
export function getRegisteredSingleLiveQuote(
  symbol: string,
): ConversionQuoteLike | undefined {
  if (!symbol || !registeredSingleLiveQuoteReader) {
    return undefined;
  }
  try {
    return registeredSingleLiveQuoteReader(symbol);
  } catch {
    return undefined;
  }
}

export function getRegisteredConversionQuotes(): ConversionQuotesMap {
  let primary: ConversionQuotesMap = {};
  try {
    primary = registeredConversionQuotesReader ? registeredConversionQuotesReader() : {};
  } catch {
    primary = {};
  }

  let secondary: ConversionQuotesMap | null = null;
  if (registeredSecondaryConversionQuotesReader) {
    try {
      secondary = registeredSecondaryConversionQuotesReader();
    } catch {
      secondary = null;
    }
  }

  if (!secondary) {
    return primary;
  }

  const secondaryEntries = Object.entries(secondary);
  if (secondaryEntries.length === 0) {
    return primary;
  }

  const merged: Record<string, ConversionQuoteLike | undefined> = { ...primary };
  for (let i = 0; i < secondaryEntries.length; i += 1) {
    const [sym, secQuote] = secondaryEntries[i];
    if (!secQuote) continue;
    const existing = merged[sym];
    if (
      !existing ||
      readConversionQuoteFreshnessMs(secQuote) >= readConversionQuoteFreshnessMs(existing)
    ) {
      merged[sym] = secQuote;
    }
  }
  return merged;
}

/**
 * Registers a synchronous broker instrument-catalog metadata reader (wired by
 * `instrumentMeta.ts`) so tick-1 P&L calculation uses exact broker `contractSize`,
 * `profitCurrency`, `baseCurrency`, `digits`, and `point` before backend calibration
 * snapshots arrive, without introducing circular imports.
 */
export function registerInstrumentMetaReader(reader: InstrumentMetaReader | null): void {
  registeredInstrumentMetaReader = reader;
}

export function getRegisteredInstrumentMeta(
  symbol: string,
): InstrumentMetaConversionLike | undefined {
  if (!symbol || !registeredInstrumentMetaReader) {
    return undefined;
  }
  try {
    return registeredInstrumentMetaReader(symbol);
  } catch {
    return undefined;
  }
}

const KNOWN_CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD',
  'SGD', 'HKD', 'CNH', 'CNY', 'SEK', 'NOK', 'DKK', 'PLN',
  'TRY', 'ZAR', 'MXN', 'CZK', 'HUF', 'ILS', 'RUB', 'THB',
  'KRW', 'INR', 'BRL', 'USDT', 'USDC', 'BUSD',
]);

const USD_PEGGED_STABLECOINS = new Set(['USDT', 'USDC', 'BUSD', 'TUSD', 'USDP']);

// Regional equity indices & commodities whose quote/profit currency is fixed.
const KNOWN_NON_FX_PROFIT_CURRENCY: Readonly<Record<string, string>> = {
  // EUR indices
  GER40: 'EUR',
  GER30: 'EUR',
  DE40: 'EUR',
  DE30: 'EUR',
  DAX40: 'EUR',
  DAX: 'EUR',
  FRA40: 'EUR',
  CAC40: 'EUR',
  EU50: 'EUR',
  STOXX50: 'EUR',
  ESP35: 'EUR',
  IT40: 'EUR',
  NL25: 'EUR',
  // GBP indices
  UK100: 'GBP',
  FTSE100: 'GBP',
  FTSE: 'GBP',
  // JPY indices
  JP225: 'JPY',
  JPN225: 'JPY',
  NIKKEI: 'JPY',
  NIKKEI225: 'JPY',
  // HKD indices
  HK50: 'HKD',
  HSI: 'HKD',
  HSI50: 'HKD',
  // AUD indices
  AU200: 'AUD',
  AUS200: 'AUD',
  ASX200: 'AUD',
  // CHF indices
  CH20: 'CHF',
  SMI20: 'CHF',
  // USD indices
  US30: 'USD',
  DJ30: 'USD',
  WS30: 'USD',
  US100: 'USD',
  NAS100: 'USD',
  USTEC: 'USD',
  NDX: 'USD',
  US500: 'USD',
  SPX500: 'USD',
  SP500: 'USD',
  US2000: 'USD',
  RUS2000: 'USD',
  VIX: 'USD',
  // Energy & industrial commodities
  USOIL: 'USD',
  WTI: 'USD',
  WTIUSD: 'USD',
  XTIUSD: 'USD',
  UKOIL: 'USD',
  BRENT: 'USD',
  XBRUSD: 'USD',
  NGAS: 'USD',
  XNGUSD: 'USD',
  COPPER: 'USD',
  XCUUSD: 'USD',
};

const CRYPTO_PREFIXES = [
  'BTC', 'ETH', 'SOL', 'XRP', 'LTC', 'BNB', 'ADA', 'DOGE',
  'DOT', 'AVAX', 'LINK', 'MATIC', 'UNI', 'BCH', 'TON', 'TRX',
];

const INDEX_AND_ENERGY_PREFIXES = [
  'US30', 'DJ30', 'WS30', 'SPX', 'US500', 'SP500', 'NAS', 'US100', 'USTEC',
  'US2000', 'GER', 'DAX', 'DE30', 'DE40', 'UK100', 'FTSE', 'FRA', 'CAC',
  'EU50', 'JP225', 'JPN225', 'HK50', 'AU200', 'AUS200', 'USOIL', 'UKOIL',
  'WTI', 'BRENT', 'NGAS', 'COPPER',
];

const toPositiveFinite = (value: unknown): number | null => {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
};

const toFiniteNumber = (value: unknown): number | null => {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

export function normalizeCurrencyCode(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (cleaned.length < 3 || cleaned.length > 5) return null;
  return cleaned;
}

const canonicalFxCurrency = (currency: string): string =>
  USD_PEGGED_STABLECOINS.has(currency) ? 'USD' : currency;

const normalizeSymbolUpper = (symbol: string): string =>
  normalizeChartOverlaySymbol(symbol || '').trim().toUpperCase();

/**
 * Resolves the base currency of a symbol (e.g., `'EUR'` for `'EURNZD'`, `'USD'`
 * for `'USDJPY'`). Returns `null` for non-FX symbols without explicit metadata.
 */
export function inferSymbolBaseCurrency(
  symbol: string,
  explicitBaseCurrency?: string | null,
): string | null {
  const explicit = normalizeCurrencyCode(explicitBaseCurrency);
  if (explicit) return explicit;

  const base = normalizeSymbolUpper(symbol);
  if (base.length === 6) {
    const ccy1 = base.slice(0, 3);
    const ccy2 = base.slice(3, 6);
    if (KNOWN_CURRENCIES.has(ccy1) && KNOWN_CURRENCIES.has(ccy2)) {
      return ccy1;
    }
  }
  return null;
}

/**
 * Resolves the quote / profit currency in which `(priceDelta * contractSize * volume)`
 * is natively denominated before conversion to account currency.
 */
export function inferSymbolProfitCurrency(
  symbol: string,
  explicitProfitCurrency?: string | null,
): string | null {
  const explicit = normalizeCurrencyCode(explicitProfitCurrency);
  if (explicit) return canonicalFxCurrency(explicit);

  const rawUpper = String(symbol ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const base = normalizeSymbolUpper(symbol);

  if (KNOWN_NON_FX_PROFIT_CURRENCY[base]) {
    return KNOWN_NON_FX_PROFIT_CURRENCY[base];
  }
  if (KNOWN_NON_FX_PROFIT_CURRENCY[rawUpper]) {
    return KNOWN_NON_FX_PROFIT_CURRENCY[rawUpper];
  }

  // Crypto pairs with 4-letter stablecoin suffix (e.g. BTCUSDT, ETHUSDC).
  for (const stable of USD_PEGGED_STABLECOINS) {
    if (rawUpper.endsWith(stable) && rawUpper.length > stable.length) {
      return 'USD';
    }
  }

  // Precious metals (XAUUSD, XAUEUR, XAUGBP, XAGUSD, XPTUSD, XPDUSD).
  if (
    (base.startsWith('XAU') || base.startsWith('XAG') || base.startsWith('XPT') || base.startsWith('XPD'))
    && base.length === 6
  ) {
    const quote = base.slice(3, 6);
    if (KNOWN_CURRENCIES.has(quote)) return canonicalFxCurrency(quote);
    return 'USD';
  }

  // Crypto quoted in fiat (BTCUSD, ETHUSD, BTCEUR, BTCGBP, BTCJPY, SOLUSD...).
  for (const crypto of CRYPTO_PREFIXES) {
    if (base.startsWith(crypto) && base.length > crypto.length) {
      const rest = base.slice(crypto.length);
      if (KNOWN_CURRENCIES.has(rest)) return canonicalFxCurrency(rest);
    }
  }

  // Standard 6-letter FX pairs (EURNZD -> NZD, USDJPY -> JPY, EURGBP -> GBP, AUDCAD -> CAD...).
  if (base.length === 6) {
    const quote = base.slice(3, 6);
    if (KNOWN_CURRENCIES.has(quote)) {
      return canonicalFxCurrency(quote);
    }
  }

  // Fallback for indices/commodities with broker suffixes that didn't match exact map keys.
  for (const [key, currency] of Object.entries(KNOWN_NON_FX_PROFIT_CURRENCY)) {
    if (base.startsWith(key)) return currency;
  }

  if (base.endsWith('USD')) return 'USD';

  return null;
}

/**
 * Standard contract size in quote-currency units per 1.00 lot.
 * Unlike legacy heuristics, ALL FX pairs including *JPY pairs use 100,000 units
 * because currency conversion (`JPY -> accountCurrency`) is applied explicitly.
 */
export function inferSymbolContractSize(
  symbol: string,
  explicitContractSize?: number | null,
): number {
  const base = normalizeSymbolUpper(symbol);
  const isCrypto = CRYPTO_PREFIXES.some((prefix) => base.startsWith(prefix));
  const explicit = toPositiveFinite(explicitContractSize);

  if (explicit !== null) {
    // Crypto contracts are 1 coin (or a sub-unit like 0.1 mBTC). Some backend quote
    // payloads carry generic defaults (100 / 100,000) which inflate BTC/ETH P/L 100x+.
    if (isCrypto && explicit > 1) {
      return 1;
    }
    return explicit;
  }

  if (base.startsWith('XAU')) return 100;
  if (base.startsWith('XAG')) return 5_000;
  if (isCrypto) return 1;
  if (INDEX_AND_ENERGY_PREFIXES.some((prefix) => base.startsWith(prefix))) {
    return 10;
  }

  // Standard FX lot size (100,000 units of base currency) — including all *JPY pairs.
  return 100_000;
}

const extractQuoteMid = (quote: ConversionQuoteLike | undefined): number | null => {
  if (!quote) return null;
  const bid = toPositiveFinite(quote.bid);
  const ask = toPositiveFinite(quote.ask);
  if (bid !== null && ask !== null) return (bid + ask) / 2;
  return bid ?? ask ?? toPositiveFinite(quote.close);
};

const lookupPairMidPrice = (
  pairBase6: string,
  quotesMap: ConversionQuotesMap,
  context?: { symbol?: string; price?: number | null },
): number | null => {
  // Self-pair shortcut: e.g., converting JPY -> USD while trading USDJPY at `targetPrice`.
  if (context?.symbol) {
    const contextBase = normalizeSymbolUpper(context.symbol);
    const contextPrice = toPositiveFinite(context.price);
    if (contextBase === pairBase6 && contextPrice !== null) {
      return contextPrice;
    }
  }

  // Direct exact-key lookup (fast path).
  const exact = extractQuoteMid(quotesMap[pairBase6]);
  if (exact !== null) return exact;

  // Scan broker suffix variants (e.g., NZDUSDm, NZDUSD.pro, NZD/USD, USDJPY_raw).
  for (const [key, quote] of Object.entries(quotesMap)) {
    if (!quote) continue;
    if (normalizeSymbolUpper(quote.symbol || key) === pairBase6) {
      const mid = extractQuoteMid(quote);
      if (mid !== null) return mid;
    }
  }

  return null;
};

const resolveDirectOrInverseRate = (
  from: string,
  to: string,
  quotesMap: ConversionQuotesMap,
  context?: { symbol?: string; price?: number | null },
): number | null => {
  if (from === to) return 1;

  // Direct pair: e.g. from=NZD, to=USD -> look up NZDUSD (1 NZD = X USD).
  const direct = lookupPairMidPrice(`${from}${to}`, quotesMap, context);
  if (direct !== null && direct > 0) {
    return direct;
  }

  // Inverse pair: e.g. from=JPY, to=USD -> look up USDJPY (1 USD = X JPY => 1 JPY = 1/X USD).
  const inverse = lookupPairMidPrice(`${to}${from}`, quotesMap, context);
  if (inverse !== null && inverse > 0) {
    return 1 / inverse;
  }

  return null;
};

/**
 * Resolves live FX conversion multiplier `1 unit of fromCurrency = rate units of toCurrency`.
 * Supports identity, stablecoin USD parity, direct pair, inverse pair, self-pair target price,
 * and 2-hop triangulation through USD or EUR. Returns `null` if no live rate is available.
 */
export function resolveCurrencyConversionRate(
  fromCurrency: string | null | undefined,
  toCurrency: string | null | undefined,
  quotesMap?: ConversionQuotesMap,
  context?: { symbol?: string; price?: number | null },
): number | null {
  const rawFrom = normalizeCurrencyCode(fromCurrency);
  const rawTo = normalizeCurrencyCode(toCurrency);
  if (!rawFrom || !rawTo) return null;

  const from = canonicalFxCurrency(rawFrom);
  const to = canonicalFxCurrency(rawTo);
  if (from === to) return 1;

  const effectiveQuotes = quotesMap ?? getRegisteredConversionQuotes();

  const direct = resolveDirectOrInverseRate(from, to, effectiveQuotes, context);
  if (direct !== null) return direct;

  // 2-hop triangulation via USD (covers e.g. EURNZD on GBP/EUR/JPY accounts, UK100 on EUR, etc.).
  if (from !== 'USD' && to !== 'USD') {
    const leg1 = resolveDirectOrInverseRate(from, 'USD', effectiveQuotes, context);
    const leg2 = resolveDirectOrInverseRate('USD', to, effectiveQuotes, context);
    if (leg1 !== null && leg2 !== null) {
      return leg1 * leg2;
    }
  }

  // 2-hop triangulation via EUR as secondary bridge.
  if (from !== 'EUR' && to !== 'EUR') {
    const leg1 = resolveDirectOrInverseRate(from, 'EUR', effectiveQuotes, context);
    const leg2 = resolveDirectOrInverseRate('EUR', to, effectiveQuotes, context);
    if (leg1 !== null && leg2 !== null) {
      return leg1 * leg2;
    }
  }

  return null;
}

// Pairs commonly quoted as XXXUSD (vs USDXXX) when picking canonical subscription symbols.
const DIRECT_USD_BASE_CURRENCIES = new Set(['EUR', 'GBP', 'AUD', 'NZD']);

const pickBrokerMatchedSymbol = (
  canonicalPair: string,
  referenceSymbol: string,
  availableSymbols?: readonly string[],
): string => {
  if (availableSymbols && availableSymbols.length > 0) {
    // Prefer a symbol matching the exact same prefix/suffix style as `referenceSymbol` when multiple exist.
    const refBase = normalizeSymbolUpper(referenceSymbol);
    const refRaw = referenceSymbol.trim();
    const refPrefix = refRaw.match(/^[^A-Za-z0-9]+/)?.[0] ?? '';
    const refWithoutPrefix = refRaw.slice(refPrefix.length);
    const refSuffix = refWithoutPrefix.toUpperCase().startsWith(refBase)
      ? refWithoutPrefix.slice(refBase.length)
      : '';
    const refSuffixUpper = refSuffix.toUpperCase();

    let firstMatch: string | null = null;
    let suffixMatch: string | null = null;
    let prefixMatch: string | null = null;
    for (const candidate of availableSymbols) {
      if (normalizeSymbolUpper(candidate) !== canonicalPair) continue;
      const candTrimmed = candidate.trim();
      const candUpper = candTrimmed.toUpperCase();
      const candPrefix = candTrimmed.match(/^[^A-Za-z0-9]+/)?.[0] ?? '';
      const matchesPrefix = candPrefix === refPrefix;
      const matchesSuffix = Boolean(refSuffixUpper && candUpper.endsWith(refSuffixUpper));
      if (matchesSuffix && matchesPrefix) {
        return candidate;
      }
      if (matchesSuffix && !suffixMatch) suffixMatch = candidate;
      if (refPrefix && matchesPrefix && !prefixMatch) prefixMatch = candidate;
      if (!firstMatch) firstMatch = candidate;
    }
    if (suffixMatch) return suffixMatch;
    if (prefixMatch) return prefixMatch;
    if (firstMatch) return firstMatch;
  }
  return canonicalPair;
};

/**
 * Returns the minimal set of cross-currency symbols (0–3 symbols) that a screen
 * viewing `symbol` on an `accountCurrency` account should subscribe to so live
 * SL/TP projections always have an up-to-date conversion rate.
 */
export function resolveRequiredConversionSymbols(
  symbol: string,
  accountCurrency?: string | null,
  explicitProfitCurrency?: string | null,
  availableSymbols?: readonly string[],
): string[] {
  const targetCurrency = canonicalFxCurrency(normalizeCurrencyCode(accountCurrency) || 'USD');
  const profitCurrency = inferSymbolProfitCurrency(symbol, explicitProfitCurrency);
  if (!profitCurrency || profitCurrency === targetCurrency) {
    return [];
  }

  // Self-pair: e.g., USDJPY / USDCAD / USDCHF on a USD account, or EURNZD on a EUR account.
  // The symbol's own live/target price IS the inverse conversion rate — zero extra subscriptions.
  const baseCurrency = inferSymbolBaseCurrency(symbol);
  if (baseCurrency === targetCurrency) {
    return [];
  }

  const canonicalUsdPair = (currency: string): string =>
    DIRECT_USD_BASE_CURRENCIES.has(currency) ? `${currency}USD` : `USD${currency}`;

  const neededBases: string[] = [];
  let directAvailable: string | undefined;
  if (targetCurrency === 'USD') {
    neededBases.push(canonicalUsdPair(profitCurrency));
  } else if (profitCurrency === 'USD') {
    neededBases.push(canonicalUsdPair(targetCurrency));
  } else {
    // Cross account currency (e.g., EUR account trading EURJPY or GBPJPY):
    // Include direct cross pair if present in broker catalog, plus USD triangulation
    // fallback legs so live rates still work even if the direct cross has no ticks.
    const directCandidates = [`${profitCurrency}${targetCurrency}`, `${targetCurrency}${profitCurrency}`];
    directAvailable = directCandidates
      .filter((pair) => availableSymbols?.some((candidate) => normalizeSymbolUpper(candidate) === pair))
      .map((pair) => pickBrokerMatchedSymbol(pair, symbol, availableSymbols))[0];
    neededBases.push(canonicalUsdPair(profitCurrency), canonicalUsdPair(targetCurrency));
  }

  const unique = new Set<string>();
  if (directAvailable) {
    unique.add(directAvailable);
  }
  for (const basePair of neededBases) {
    unique.add(pickBrokerMatchedSymbol(basePair, symbol, availableSymbols));
  }
  return Array.from(unique);
}

export type ResolvedPositionPnlFactor = {
  /** Multiplier such that `(targetPrice - entryPrice) * direction * factor` equals projected P&L in `currency`. */
  factor: number;
  /** Currency code the projected P&L is denominated in (`accountCurrency` when `converted === true`). */
  currency: string;
  /** True when the factor is accurately denominated in `accountCurrency`. */
  converted: boolean;
  /** Provenance for diagnostics & testing. */
  source: 'calibrated' | 'identity' | 'cross_rate' | 'quote_currency';
};

export type ResolvePositionPnlFactorInput = {
  symbol: string;
  volume: number;
  accountCurrency?: string | null;
  position?: PositionItem | null;
  quote?: ConversionQuoteLike | null;
  entryPrice?: number | null;
  targetPrice?: number | null;
  conversionQuotes?: ConversionQuotesMap;
  /** Explicit override when caller already computed a calibrated factor. */
  explicitPriceToPnlFactor?: number | null;
};

// Minimum absolute gross profit (in account currency) required before trusting
// `baseProfit / snapshotDelta` over live cross-rate math. At >= $1.00, 2-decimal
// cent rounding introduces at most 0.5% error while capturing exact broker rates
// and non-standard contract sizes (cent lots, 5000-oz silver, 1000-bbl oil).
const CALIBRATION_HIGH_CONFIDENCE_PNL_THRESHOLD = 1.0;

/**
 * Resolves the exact price-delta -> P&L multiplier for a symbol/position in
 * account currency (or explicitly labeled quote currency if no cross rate exists).
 */
export function resolvePositionPriceToAccountPnlFactor({
  symbol,
  volume,
  accountCurrency,
  position,
  quote,
  entryPrice,
  targetPrice,
  conversionQuotes,
  explicitPriceToPnlFactor,
}: ResolvePositionPnlFactorInput): ResolvedPositionPnlFactor | null {
  const safeVolume = toPositiveFinite(volume);
  if (safeVolume === null) return null;

  const targetCurrency = canonicalFxCurrency(normalizeCurrencyCode(accountCurrency) || 'USD');

  const explicitFactor = toPositiveFinite(explicitPriceToPnlFactor);
  if (explicitFactor !== null) {
    return {
      factor: explicitFactor,
      currency: targetCurrency,
      converted: true,
      source: 'calibrated',
    };
  }

  const catalogMeta = getRegisteredInstrumentMeta(symbol);
  const profitCurrency = inferSymbolProfitCurrency(
    symbol,
    quote?.profitCurrency ?? catalogMeta?.profitCurrency,
  );
  const effectiveContractSizeInput =
    position?.contractSize ?? quote?.contractSize ?? catalogMeta?.contractSize;
  const contractSize = inferSymbolContractSize(symbol, effectiveContractSizeInput);
  const isSameCurrency = profitCurrency !== null && profitCurrency === targetCurrency;

  // Compute Tier 1 candidate from open position's broker-reported P&L when available.
  const explicitContractSize = toPositiveFinite(effectiveContractSizeInput);
  const symbolPointSize = resolveSymbolPointSize(
    symbol,
    quote?.digits ?? catalogMeta?.digits,
    quote?.point ?? catalogMeta?.point,
  );
  let calibratedFactor: number | null = null;
  let calibratedHighConfidence = false;
  if (position && position.pnlReported !== false) {
    const posOpen = toPositiveFinite(position.openPrice);
    const posCurrent = toPositiveFinite(position.currentPrice);
    const reportedPnl = toFiniteNumber(position.pnl);
    if (posOpen !== null && posCurrent !== null && reportedPnl !== null) {
      const swap = toFiniteNumber(position.swap) ?? 0;
      const commission = toFiniteNumber(position.commission) ?? 0;
      const baseProfit = reportedPnl - swap - commission;
      const snapshotDelta = position.side === 'sell'
        ? posOpen - posCurrent
        : posCurrent - posOpen;

      if (Math.abs(snapshotDelta) > Number.EPSILON) {
        const rawCalibrated = baseProfit / snapshotDelta;
        if (Number.isFinite(rawCalibrated) && rawCalibrated > 0) {
          // Account for convexity on direct-base pairs (e.g. USDJPY on USD account)
          // when projecting far from the snapshot price.
          const baseCurrency = inferSymbolBaseCurrency(
            symbol,
            quote?.baseCurrency ?? catalogMeta?.baseCurrency,
          );
          const safeTarget = toPositiveFinite(targetPrice);
          const adjustedCalibrated =
            !isSameCurrency && baseCurrency === targetCurrency && safeTarget !== null
              ? rawCalibrated * (posCurrent / safeTarget)
              : rawCalibrated;

          if (Number.isFinite(adjustedCalibrated) && adjustedCalibrated > 0) {
            calibratedFactor = adjustedCalibrated;
            const movedEnoughPoints = Math.abs(snapshotDelta) >= symbolPointSize * 10;
            calibratedHighConfidence =
              movedEnoughPoints && Math.abs(baseProfit) >= CALIBRATION_HIGH_CONFIDENCE_PNL_THRESHOLD;
          }
        }
      }
    }
  }

  // Merge runtime live quotes with caller-provided quotes (caller takes precedence).
  const runtimeQuotes = getRegisteredConversionQuotes();
  const hasExplicitQuotes = Boolean(conversionQuotes && Object.keys(conversionQuotes).length > 0);
  const mergedQuotes: ConversionQuotesMap = hasExplicitQuotes || quote
    ? {
        ...runtimeQuotes,
        ...(conversionQuotes ?? {}),
        ...(quote ? { [symbol]: quote } : {}),
      }
    : runtimeQuotes;

  const referencePrice =
    toPositiveFinite(targetPrice)
    ?? toPositiveFinite(entryPrice)
    ?? extractQuoteMid(quote ?? undefined)
    ?? toPositiveFinite(position?.currentPrice)
    ?? toPositiveFinite(position?.openPrice);

  const liveConversionRate = isSameCurrency
    ? 1
    : profitCurrency !== null
      ? resolveCurrencyConversionRate(
          profitCurrency,
          targetCurrency,
          mergedQuotes,
          { symbol, price: referencePrice },
        )
      : null;

  const theoreticalFactor =
    liveConversionRate !== null && liveConversionRate > 0
      ? safeVolume * contractSize * liveConversionRate
      : null;

  // When high-confidence broker calibration exists on an open position, prefer it
  // so projected SL/TP P&L matches the live open-position line to the exact cent
  // (including custom broker contract sizes and exact broker FX conversion rate).
  // If explicit contract size AND live rate are both known, guard against a transient
  // out-of-sync `currentPrice` vs `pnl` snapshot by requiring calibration within ±25%.
  const calibrationIsSaneAgainstKnownSpec =
    theoreticalFactor === null
    || explicitContractSize === null
    || (calibratedFactor !== null
      && calibratedFactor >= theoreticalFactor * 0.75
      && calibratedFactor <= theoreticalFactor * 1.25);

  if (calibratedFactor !== null && calibratedHighConfidence && calibrationIsSaneAgainstKnownSpec) {
    return {
      factor: calibratedFactor,
      currency: targetCurrency,
      converted: true,
      source: 'calibrated',
    };
  }

  // Tier 2: exact same-currency or live cross-currency FX conversion.
  if (theoreticalFactor !== null) {
    return {
      factor: theoreticalFactor,
      currency: targetCurrency,
      converted: true,
      source: isSameCurrency ? 'identity' : 'cross_rate',
    };
  }

  // Fallback to lower-confidence calibration if live cross quote hasn't arrived yet.
  if (calibratedFactor !== null) {
    return {
      factor: calibratedFactor,
      currency: targetCurrency,
      converted: true,
      source: 'calibrated',
    };
  }

  // Tier 3: Honest quote-currency fallback — NEVER silently claim USD!
  if (profitCurrency === null) {
    return null;
  }
  return {
    factor: safeVolume * contractSize,
    currency: profitCurrency,
    converted: false,
    source: 'quote_currency',
  };
}

/**
 * Resolves the exact price step (point size) for a symbol, preferring broker
 * `point` or `digits` over symbol-name heuristics.
 */
export function resolveSymbolPointSize(
  symbol: string,
  digits?: number | null,
  point?: number | null,
): number {
  const safePoint = toPositiveFinite(point);
  if (safePoint !== null) return safePoint;

  if (typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 && digits <= 10) {
    return Math.pow(10, -digits);
  }

  const base = normalizeSymbolUpper(symbol);
  if (base.includes('JPY')) return 0.001;
  if (
    base.startsWith('XAU')
    || base.startsWith('XAG')
    || CRYPTO_PREFIXES.some((prefix) => base.startsWith(prefix))
    || INDEX_AND_ENERGY_PREFIXES.some((prefix) => base.startsWith(prefix))
  ) {
    return 0.01;
  }

  return 0.00001;
}

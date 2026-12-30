// ============================================================================
// FILE: src/api/instrumentMeta.ts
// PURPOSE: Normalizes and caches broker instrument metadata (`InstrumentMetaDTO`)
//          from `/instruments` catalog payloads across diverse backend field aliases
//          (Contract v3 snake_case, camelCase, and PascalCase).
//
// WHAT IT DOES IN THE UI:
//   - Powers price decimal precision (`digits`, `point`, `tickSize`) on Watchlist rows,
//     Chart axes/crosshairs, Order Tickets, and Open Position / Deal cards.
//   - Supplies lot-sizing constraints (`minVolume`, `maxVolume`, `stepVolume`,
//     `contractSize`) so the Order Screen volume stepper validates lot sizes.
//   - Supplies `stopsLevel` and `freezeLevel` so SL/TP inputs on the Order Screen and
//     Position Modify modal enforce the broker's minimum stop distance.
//   - Supplies `swapLong`, `swapShort`, `marginInitial`, `marginMaintenance`,
//     `baseCurrency`, `profitCurrency`, `spreadMode`, `calculation`, and `chartMode`
//     displayed in the Symbol Specification Screen (`src/api/specification.ts`).
// ============================================================================

// Import symbol normalization helper for canonical uppercase symbol cache keys.
import { normalizeSymbol } from '../domain/symbols';

// Import price precision helpers to validate digit counts and derive decimals from step sizes.
import { normalizePriceDigits, resolveDecimalsFromPriceStep } from '../utils/pricePrecision';

// Import helper to derive the 10^-digits quote point from broker digits.
import { derivePointFromDigits } from '../utils/pricePoint';
import { registerMemoryPressureListener } from '../utils/memoryPressure';
import { getMemoryBudgetScale } from '../utils/devicePerformanceTier';
import {
  buildSpreadMarkupMap,
  readNonNegativeSpreadPoints,
  readSignedSpreadPoints,
  readSpreadMarkupPoints,
  type SpreadMarkupMap,
} from '../market/spreadMarkup';
import {
  clearAccountSpreadMarkups,
  isAccountSpreadMarkupOwner,
  setAccountSpreadMarkups,
} from '../market/accountSpreadMarkup';
import { registerInstrumentMetaReader } from '../utils/currencyConversion';

/**
 * Normalized symbol execution mode (`request`, `instant`, `market`, `exchange`, or `unsupported`).
 */
export type SymbolExecutionMode = 'request' | 'instant' | 'market' | 'exchange' | 'unsupported';

/**
 * Normalized metadata DTO for a single trading instrument.
 * Consumed by quote formatters, order ticket validators, profit/margin calculators,
 * and the Symbol Specification screen.
 */
export interface InstrumentMetaDTO {
  // Canonical broker symbol identifier (e.g., "EURUSD", "BTCUSDm").
  symbol: string;

  // Normalized execution mode (request, instant, market, exchange, or unsupported).
  executionMode?: SymbolExecutionMode;

  // Broker trade mode (e.g., Full, CloseOnly, Disabled, or numeric server enum).
  tradeMode?: string | number;

  // Whether the symbol is marked visible in the broker's Market Watch.
  visible?: boolean;

  // Whether trading/quoting is enabled for this symbol on the server.
  enabled?: boolean;

  // Human-readable instrument description or full name.
  name?: string;

  // Asset class or category grouping (e.g., "Forex", "Metals", "Crypto").
  category?: string;

  // Industry sector classification when provided by the broker.
  sector?: string;

  // Spread mode label for the Specification screen (e.g., "Floating" or "Fixed").
  spreadMode?: string;

  // Minimum distance (in points) required for Stop Loss / Take Profit placement.
  stopsLevel?: string;

  // Minimum distance (in points) within which orders/positions cannot be modified or closed.
  freezeLevel?: number;

  // Margin/profit calculation mode (e.g., "Forex", "CFD", "Futures").
  calculation?: string;

  // Chart price source mode (e.g., "By Bid" or "By Last").
  chartMode?: string;

  // Standard 1.0-lot contract size (e.g., 100,000 for standard FX).
  contractSize?: number;

  // Minimum tradable lot volume (e.g., 0.01).
  minVolume?: number;

  // Maximum tradable lot volume per order (e.g., 500).
  maxVolume?: number;

  // Lot volume increment step (e.g., 0.01).
  stepVolume?: number;

  // Value of 1 broker point (`10^-digits`), used for stops_level and pip/point math.
  point?: number;

  // Minimum price movement increment for trading ticks.
  tickSize?: number;

  // Monetary value of a single tick movement for 1.0 lot in profit currency.
  tickValue?: number;

  // Number of decimal places used to format prices in the UI (e.g., 5 for EURUSD, 2 for XAUUSD).
  digits?: number;

  // Reference or current spread in points from the instrument catalog.
  spread?: number;

  // Broker per-group / per-symbol spread shaping terms from `GET /api/v2/instruments`.
  spreadMarkup?: number;
  fixedSpreadPoints?: number;
  spreadBalancePoints?: number;
  symbolSpreadDiffPoints?: number;
  symbolSpreadDiffBalancePoints?: number;
  spreadDiffPoints?: number;
  spreadDiffBalancePoints?: number;

  // Standard commission rate when reported by the catalog.
  commission?: number;

  // Initial margin requirement per lot or percentage.
  marginInitial?: number;

  // Maintenance margin requirement per lot or percentage.
  marginMaintenance?: number;

  // Overnight roll/swap rate for long positions.
  swapLong?: number;

  // Overnight roll/swap rate for short positions.
  swapShort?: number;

  // Base / margin currency code (e.g., "EUR" in EURUSD).
  baseCurrency?: string;

  // Profit / quote currency code (e.g., "USD" in EURUSD).
  profitCurrency?: string;

  // Optional array of trading session [open, close] time tuples.
  sessions?: Array<[string, string]>;
}

// Bounded LRU map storing normalized InstrumentMetaDTO objects keyed by `<sessionScope>:<CANONICAL_SYMBOL>`.
const MAX_INSTRUMENT_META_CACHE_ENTRIES = 600;
const instrumentMetaCache = new Map<string, InstrumentMetaDTO>();
let activeInstrumentMetaScope: string | undefined;
let cachedScopeSymbolsVersion = 0;
let cachedScopeSymbolsCache: { scope: string | undefined; version: number; symbols: string[] } | null = null;

const getEffectiveMaxInstrumentMetaEntries = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) {
    return MAX_INSTRUMENT_META_CACHE_ENTRIES;
  }
  return Math.min(
    MAX_INSTRUMENT_META_CACHE_ENTRIES,
    Math.max(150, Math.round(MAX_INSTRUMENT_META_CACHE_ENTRIES * scale)),
  );
};

registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' || reason === 'manual') {
    instrumentMetaCache.clear();
    return;
  }
  if (instrumentMetaCache.size <= 60) {
    return;
  }
  const maxBackgroundEntries = Math.max(60, Math.round(200 * getMemoryBudgetScale()));
  while (instrumentMetaCache.size > maxBackgroundEntries) {
    const oldestKey = instrumentMetaCache.keys().next().value;
    if (oldestKey === undefined) break;
    instrumentMetaCache.delete(oldestKey);
  }
});

// Bootstrap, symbol discovery and metadata queries can consume the same parsed
// response. Normalize it once without retaining response objects after their
// owning request/query is collected. A fresh response always normalizes again.
let normalizedCatalogs = new WeakMap<object, readonly InstrumentMetaDTO[]>();
let catalogSpreadMarkupMaps = new WeakMap<object, SpreadMarkupMap>();

/**
 * Clears all cached instrument metadata and weak catalog normalization caches.
 * Called during broker/account session teardown so no stale metadata leaks across sessions.
 */
export const resetInstrumentMetaCache = (): void => {
  // Clear all session-scoped symbol metadata entries.
  instrumentMetaCache.clear();
  activeInstrumentMetaScope = undefined;
  cachedScopeSymbolsVersion += 1;
  cachedScopeSymbolsCache = null;

  // Reset the WeakMap of pre-normalized catalog response objects.
  normalizedCatalogs = new WeakMap();
  catalogSpreadMarkupMaps = new WeakMap();

  // Clear session-scoped account spread shaping map on teardown.
  clearAccountSpreadMarkups();
};

// Candidate property names that can wrap an array of instruments in backend responses.
const INSTRUMENT_LIST_KEYS = [
  'instruments',
  'symbols',
  'data',
  'items',
  'results',
  'result',
  'records',
] as const;

// Candidate property names for the symbol ticker string on a raw instrument record.
const INSTRUMENT_FIELD_KEYS = [
  'symbol',
  'Symbol',
  'SYMBOL',
  'instrument',
  'instrumentSymbol',
  'code',
  'ticker',
] as const;

// Candidate property names for price decimal precision (`digits`) on a raw instrument record.
const DIGITS_FIELD_KEYS = [
  'digits',
  'Digits',
  'DIGITS',
  'precision',
  'pricePrecision',
  'price_precision',
  'symbolDigits',
  'symbol_digits',
  'priceDigits',
  'price_digits',
  'quoteDigits',
  'quote_digits',
  'quotePrecision',
  'quote_precision',
  'decimalPlaces',
  'decimal_places',
] as const;

// Candidate property names for the broker quote `point` value on a raw instrument record.
const POINT_FIELD_KEYS = [
  'point',
  'Point',
  'POINT',
  'pricePoint',
  'price_point',
] as const;

// Candidate property names for the minimum price increment (`tickSize`) on a raw instrument record.
const TICK_SIZE_FIELD_KEYS = [
  'tick_size',
  'tickSize',
  'TickSize',
  'TICK_SIZE',
  'tick-size',
  'priceTickSize',
  'price_tick_size',
  'minimumPriceIncrement',
  'minimum_price_increment',
] as const;

// Candidate property names for `tickValue` on a raw instrument record.
const TICK_VALUE_FIELD_KEYS = [
  'tickValue',
  'TickValue',
  'TICK_VALUE',
  'tick_value',
] as const;

// Candidate property names for `contractSize` on a raw instrument record.
const CONTRACT_SIZE_FIELD_KEYS = [
  'contractSize',
  'ContractSize',
  'CONTRACT_SIZE',
  'contract_size',
  'tradeContractSize',
  'trade_contract_size',
  'contract',
] as const;

// Candidate property names for `spread` on a raw instrument record.
const SPREAD_FIELD_KEYS = [
  'spread',
  'Spread',
  'SPREAD',
] as const;

// Candidate property names for `commission` on a raw instrument record.
const COMMISSION_FIELD_KEYS = [
  'commission',
  'Commission',
  'COMMISSION',
] as const;

// Candidate property names for minimum lot volume (`minVolume`) on a raw instrument record.
const MIN_VOLUME_FIELD_KEYS = [
  'minVolume',
  'MinVolume',
  'MIN_VOLUME',
  'min_volume',
  'volumeMin',
  'volume_min',
  'minLot',
  'min_lot',
] as const;

// Candidate property names for maximum lot volume (`maxVolume`) on a raw instrument record.
const MAX_VOLUME_FIELD_KEYS = [
  'maxVolume',
  'MaxVolume',
  'MAX_VOLUME',
  'max_volume',
  'volumeMax',
  'volume_max',
  'maxLot',
  'max_lot',
] as const;

// Candidate property names for lot volume step increment (`stepVolume`) on a raw instrument record.
const STEP_VOLUME_FIELD_KEYS = [
  'stepVolume',
  'StepVolume',
  'STEP_VOLUME',
  'step_volume',
  'volumeStep',
  'volume_step',
  'lotStep',
  'lot_step',
] as const;

// Candidate property names for minimum SL/TP stop distance (`stopsLevel`) on a raw instrument record.
const STOPS_LEVEL_FIELD_KEYS = [
  'stopsLevel',
  'StopsLevel',
  'STOPS_LEVEL',
  'stops_level',
  'stopLevel',
  'stop_level',
  'tradeStopsLevel',
  'trade_stops_level',
] as const;

// Candidate property names for long position overnight swap (`swapLong`) on a raw instrument record.
const SWAP_LONG_FIELD_KEYS = [
  'swapLong',
  'SwapLong',
  'SWAP_LONG',
  'swap_long',
] as const;

// Candidate property names for short position overnight swap (`swapShort`) on a raw instrument record.
const SWAP_SHORT_FIELD_KEYS = [
  'swapShort',
  'SwapShort',
  'SWAP_SHORT',
  'swap_short',
] as const;

// Candidate property names for initial margin (`marginInitial`) on a raw instrument record.
const MARGIN_INITIAL_FIELD_KEYS = [
  'marginInitial',
  'MarginInitial',
  'MARGIN_INITIAL',
  'margin_initial',
] as const;

// Candidate property names for maintenance margin (`marginMaintenance`) on a raw instrument record.
const MARGIN_MAINTENANCE_FIELD_KEYS = [
  'marginMaintenance',
  'MarginMaintenance',
  'MARGIN_MAINTENANCE',
  'margin_maintenance',
] as const;

// Candidate property names for the base currency (`baseCurrency`) on a raw instrument record.
const BASE_CURRENCY_FIELD_KEYS = [
  'baseCurrency',
  'BaseCurrency',
  'BASE_CURRENCY',
  'base_currency',
  'currencyBase',
  'currency_base',
] as const;

// Candidate property names for the margin currency (used as fallback for baseCurrency in Contract v3).
const MARGIN_CURRENCY_FIELD_KEYS = [
  'marginCurrency',
  'MarginCurrency',
  'margin_currency',
  'currencyMargin',
  'currency_margin',
] as const;

// Candidate property names for the profit currency (`profitCurrency`) on a raw instrument record.
const PROFIT_CURRENCY_FIELD_KEYS = [
  'profitCurrency',
  'ProfitCurrency',
  'PROFIT_CURRENCY',
  'profit_currency',
  'currencyProfit',
  'currency_profit',
] as const;

// Candidate property names for `spreadMode` on a raw instrument record.
const SPREAD_MODE_FIELD_KEYS = [
  'spreadMode',
  'SpreadMode',
  'SPREAD_MODE',
  'spread_mode',
] as const;

// Candidate property names for trade calculation mode (`calculation`) on a raw instrument record.
const CALCULATION_FIELD_KEYS = [
  'calculation',
  'Calculation',
  'CALCULATION',
  'calcMode',
  'calc_mode',
  'tradeCalcMode',
  'trade_calc_mode',
] as const;

// Candidate property names for `chartMode` on a raw instrument record.
const CHART_MODE_FIELD_KEYS = [
  'chartMode',
  'ChartMode',
  'CHART_MODE',
  'chart_mode',
] as const;

// Candidate property names for symbol execution mode on a raw instrument record.
const EXECUTION_MODE_FIELD_KEYS = [
  'execution_mode',
  'executionMode',
  'trade_exemode',
  'tradeExeMode',
  'trade_execution',
  'tradeExecution',
] as const;

/**
 * Normalizes a raw symbol execution mode value across numeric (`0..3`) and string aliases.
 * Empty/omitted values default to `'market'`; non-empty unknown values map to `'unsupported'`.
 */
export const normalizeInstrumentExecutionModeValue = (value: unknown): SymbolExecutionMode => {
  if (value === undefined || value === null) {
    return 'market';
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return 'unsupported';
    }
    const code = Math.trunc(value);
    if (code === 0) return 'request';
    if (code === 1) return 'instant';
    if (code === 2) return 'market';
    if (code === 3) return 'exchange';
    return 'unsupported';
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (!normalized) {
      return 'market';
    }
    if (
      normalized === '0' ||
      normalized === 'request' ||
      normalized === 'request_execution' ||
      normalized === 'execution_request'
    ) {
      return 'request';
    }
    if (
      normalized === '1' ||
      normalized === 'instant' ||
      normalized === 'instant_execution' ||
      normalized === 'execution_instant'
    ) {
      return 'instant';
    }
    if (
      normalized === '2' ||
      normalized === 'market' ||
      normalized === 'market_override' ||
      normalized === 'market_execution' ||
      normalized === 'execution_market'
    ) {
      return 'market';
    }
    if (
      normalized === '3' ||
      normalized === 'exchange' ||
      normalized === 'exchange_execution' ||
      normalized === 'execution_exchange'
    ) {
      return 'exchange';
    }
    return 'unsupported';
  }

  return 'unsupported';
};

// Narrow an unknown value to a plain non-array object record, or return null.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

// Coerce a number or numeric string into a finite number, or return undefined.
const toFiniteNumber = (value: unknown): number | undefined => {
  // Return immediately if the value is already a finite number.
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  // Parse non-empty strings into numbers if they represent a finite numeric value.
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  // All other values cannot be represented as a finite number.
  return undefined;
};

// Validate and normalize a price decimal digit count via the shared precision utility.
const normalizeDigits = (value: unknown): number | undefined => {
  return normalizePriceDigits(value);
};

// Coerce a value to a strictly positive finite number (> 0), or return undefined.
const normalizePositiveNumber = (value: unknown): number | undefined => {
  const parsed = toFiniteNumber(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
};

// Return the first non-empty trimmed string value found among the candidate keys on `record`.
const pickStringField = (record: Record<string, unknown>, keys: readonly string[]): string | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }

  return undefined;
};

// Return the first non-empty string or finite number (converted to string) found among `keys`.
const pickStringLikeField = (record: Record<string, unknown>, keys: readonly string[]): string | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }

  return undefined;
};

// Extract the first valid price decimal digit count from `DIGITS_FIELD_KEYS` on `record`.
const pickDigits = (record: Record<string, unknown>): number | undefined => {
  for (const key of DIGITS_FIELD_KEYS) {
    const digits = normalizeDigits(record[key]);
    if (digits !== undefined) {
      return digits;
    }
  }

  return undefined;
};

// Extract the first strictly positive number (> 0) from the given candidate `keys` on `record`.
const pickPositiveNumber = (record: Record<string, unknown>, keys: readonly string[]): number | undefined => {
  for (const key of keys) {
    const value = normalizePositiveNumber(record[key]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
};

// Extract the first finite number (including 0 or negative numbers like swaps) from `keys` on `record`.
const pickFiniteNumber = (record: Record<string, unknown>, keys: readonly string[]): number | undefined => {
  for (const key of keys) {
    const value = toFiniteNumber(record[key]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
};

// Derive decimal digits from `point` or `tickSize` step values when explicit `digits` is absent.
const pickStepDerivedDigits = (record: Record<string, unknown>): number | undefined => {
  // First check explicit point fields (e.g., 0.01 -> 2 digits).
  for (const key of POINT_FIELD_KEYS) {
    const digits = resolveDecimalsFromPriceStep(record[key]);
    if (digits !== undefined) {
      return digits;
    }
  }

  // Fall back to tick_size fields (e.g., 0.00001 -> 5 digits).
  for (const key of TICK_SIZE_FIELD_KEYS) {
    const digits = resolveDecimalsFromPriceStep(record[key]);
    if (digits !== undefined) {
      return digits;
    }
  }

  return undefined;
};

// Unwrap common single-instrument response envelopes (`instrument`, `data`, `result`, `item`).
const unwrapInstrumentRecord = (payload: unknown): Record<string, unknown> | null => {
  const record = asRecord(payload);
  if (!record) {
    return null;
  }

  for (const key of ['instrument', 'data', 'result', 'item'] as const) {
    const nested = asRecord(record[key]);
    if (nested) {
      return nested;
    }
  }

  return record;
};

// Build a session-scoped cache key so different broker/account sessions never collide.
const getScopedCacheKey = (scope: string | undefined, symbol: string) =>
  `${scope ?? 'default'}:${symbol}`;

/**
 * Stores a normalized `InstrumentMetaDTO` in the in-memory cache under a single
 * canonical uppercase symbol key for the given session scope (avoiding 2x mixed-case duplication).
 */
const setBoundedInstrumentMeta = (cacheKey: string, meta: InstrumentMetaDTO) => {
  const maxEntries = getEffectiveMaxInstrumentMetaEntries();
  instrumentMetaCache.delete(cacheKey);
  instrumentMetaCache.set(cacheKey, meta);
  while (instrumentMetaCache.size > maxEntries) {
    const oldestKey = instrumentMetaCache.keys().next().value;
    if (oldestKey === undefined) break;
    instrumentMetaCache.delete(oldestKey);
  }
};

export const cacheInstrumentMeta = (meta: InstrumentMetaDTO, scope?: string) => {
  const canonicalKey = normalizeSymbol(meta.symbol);
  if (canonicalKey) {
    setBoundedInstrumentMeta(getScopedCacheKey(scope, canonicalKey), meta);
    cachedScopeSymbolsVersion += 1;
    if (scope && isAccountSpreadMarkupOwner(scope)) {
      activeInstrumentMetaScope = scope;
    }
  }
};

/**
 * Retrieves cached `InstrumentMetaDTO` for `symbol` within the given session `scope`.
 * Used synchronously by UI price formatters, chart views, and order tickets when metadata is already primed.
 */
export const getCachedInstrumentMeta = (symbol: string, scope?: string): InstrumentMetaDTO | undefined => {
  const canonicalKey = normalizeSymbol(symbol);
  if (!canonicalKey) {
    return undefined;
  }
  return instrumentMetaCache.get(getScopedCacheKey(scope, canonicalKey));
};

/**
 * Returns cached broker catalog symbol names for the active (or specified) session scope.
 * Memoized by cache mutation version so Trade/Chart conversion-pair lookup does zero work per tick.
 */
export const getCachedInstrumentSymbols = (scope?: string): readonly string[] => {
  const effectiveScope = scope ?? activeInstrumentMetaScope;
  if (!effectiveScope) {
    return [];
  }
  if (
    cachedScopeSymbolsCache &&
    cachedScopeSymbolsCache.scope === effectiveScope &&
    cachedScopeSymbolsCache.version === cachedScopeSymbolsVersion
  ) {
    return cachedScopeSymbolsCache.symbols;
  }
  const prefix = `${effectiveScope}:`;
  const symbols: string[] = [];
  for (const [key, meta] of instrumentMetaCache.entries()) {
    if (key.startsWith(prefix) && meta.symbol) {
      symbols.push(meta.symbol);
    }
  }
  cachedScopeSymbolsCache = {
    scope: effectiveScope,
    version: cachedScopeSymbolsVersion,
    symbols,
  };
  return symbols;
};

registerInstrumentMetaReader((symbol) => {
  if (!activeInstrumentMetaScope) {
    return undefined;
  }
  if (!isAccountSpreadMarkupOwner(activeInstrumentMetaScope)) {
    activeInstrumentMetaScope = undefined;
    return undefined;
  }
  return getCachedInstrumentMeta(symbol, activeInstrumentMetaScope);
});

/**
 * Normalizes a raw backend instrument object into a clean `InstrumentMetaDTO`.
 * Maps snake_case, camelCase, and PascalCase backend aliases into canonical fields
 * required by the Order Screen, Watchlist, Chart, and Specification UI.
 */
export const normalizeInstrumentMetaPayload = (
  payload: unknown,
  fallbackSymbol?: string,
): InstrumentMetaDTO => {
  // Unwrap any outer envelope object.
  const record = unwrapInstrumentRecord(payload) ?? {};

  // Resolve the canonical symbol name or fall back to caller-supplied symbol.
  const symbol = pickStringField(record, INSTRUMENT_FIELD_KEYS) ?? fallbackSymbol ?? '';

  // Extract explicit price decimal digits if present.
  const digits = pickDigits(record);

  // Extract explicit positive point value if present.
  const point = pickPositiveNumber(record, POINT_FIELD_KEYS);

  // Extract positive tick size, defaulting to `point` when tick_size is omitted.
  const tickSize = pickPositiveNumber(record, TICK_SIZE_FIELD_KEYS) ?? point;

  // Extract positive tick value for P&L calculations.
  const tickValue = pickPositiveNumber(record, TICK_VALUE_FIELD_KEYS);

  // Extract positive contract size (e.g., 100,000).
  const contractSize = pickPositiveNumber(record, CONTRACT_SIZE_FIELD_KEYS);

  // Extract reference spread in points.
  const spread = pickFiniteNumber(record, SPREAD_FIELD_KEYS);

  // Extract broker two-layer visible spread shaping parameters (broker-backend v1.35.38).
  const spreadMarkup = readSpreadMarkupPoints(record);
  const fixedSpreadPoints = readNonNegativeSpreadPoints(record, ['fixed_spread_points', 'fixedSpreadPoints']);
  const spreadBalancePoints = readSignedSpreadPoints(record, ['spread_balance_points', 'spreadBalancePoints']);
  const symbolSpreadDiffPoints = readSignedSpreadPoints(record, ['symbol_spread_diff_points', 'symbolSpreadDiffPoints']);
  const symbolSpreadDiffBalancePoints = readSignedSpreadPoints(record, ['symbol_spread_diff_balance_points', 'symbolSpreadDiffBalancePoints']);
  const spreadDiffPoints = readSignedSpreadPoints(record, ['spread_diff_points', 'spreadDiffPoints']);
  const spreadDiffBalancePoints = readSignedSpreadPoints(record, ['spread_diff_balance_points', 'spreadDiffBalancePoints']);

  // Extract commission value.
  const commission = pickFiniteNumber(record, COMMISSION_FIELD_KEYS);

  // Extract lot volume constraints for the Order Ticket volume input.
  const minVolume = pickPositiveNumber(record, MIN_VOLUME_FIELD_KEYS);
  const maxVolume = pickPositiveNumber(record, MAX_VOLUME_FIELD_KEYS);
  const stepVolume = pickPositiveNumber(record, STEP_VOLUME_FIELD_KEYS);

  // Extract minimum SL/TP stop distance and freeze level in points.
  const stopsLevel = pickStringLikeField(record, STOPS_LEVEL_FIELD_KEYS);
  const freezeLevel = pickFiniteNumber(record, ['freeze_level', 'freezeLevel', 'trade_freeze_level', 'FreezeLevel']);

  // Extract long and short swap rates for the Specification screen.
  const swapLong = pickFiniteNumber(record, SWAP_LONG_FIELD_KEYS);
  const swapShort = pickFiniteNumber(record, SWAP_SHORT_FIELD_KEYS);

  // Extract initial and maintenance margin values.
  const marginInitial = pickFiniteNumber(record, MARGIN_INITIAL_FIELD_KEYS);
  const marginMaintenance = pickFiniteNumber(record, MARGIN_MAINTENANCE_FIELD_KEYS);

  // Contract v3 has no base_currency; margin_currency is the base for FX.
  const baseCurrency = pickStringField(record, BASE_CURRENCY_FIELD_KEYS)
    ?? pickStringField(record, MARGIN_CURRENCY_FIELD_KEYS);

  // Extract profit currency, spread mode, calculation mode, and chart mode strings.
  const profitCurrency = pickStringField(record, PROFIT_CURRENCY_FIELD_KEYS);
  const spreadMode = pickStringField(record, SPREAD_MODE_FIELD_KEYS);
  const calculation = pickStringField(record, CALCULATION_FIELD_KEYS);
  const chartMode = pickStringField(record, CHART_MODE_FIELD_KEYS);

  let hasExecutionModeField = false;
  let rawExecutionMode: unknown;
  for (const key of EXECUTION_MODE_FIELD_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined) {
      hasExecutionModeField = true;
      rawExecutionMode = record[key];
      break;
    }
  }
  const executionMode = hasExecutionModeField
    ? normalizeInstrumentExecutionModeValue(rawExecutionMode)
    : undefined;

  // Construct the DTO explicitly with only known InstrumentMetaDTO fields and
  // lightweight scalar compatibility aliases (avoid blindly spreading arbitrary
  // huge raw backend catalog properties into the 600-entry Hermes cache).
  const meta: InstrumentMetaDTO = { symbol };
  const rawMeta = meta as unknown as Record<string, unknown>;

  if (typeof record.Symbol === 'string') rawMeta.Symbol = record.Symbol;
  if (typeof record.Digits === 'string' || typeof record.Digits === 'number') rawMeta.Digits = record.Digits;
  if (typeof record.tick_size === 'string' || typeof record.tick_size === 'number') rawMeta.tick_size = record.tick_size;
  if (typeof record.tick_value === 'string' || typeof record.tick_value === 'number') rawMeta.tick_value = record.tick_value;
  if (typeof record.contract_size === 'string' || typeof record.contract_size === 'number') rawMeta.contract_size = record.contract_size;
  if (typeof record.point_size === 'string' || typeof record.point_size === 'number') rawMeta.point_size = record.point_size;
  if (typeof record.lotDivisor === 'string' || typeof record.lotDivisor === 'number') rawMeta.lotDivisor = record.lotDivisor;
  if (typeof record.lot_divisor === 'string' || typeof record.lot_divisor === 'number') rawMeta.lot_divisor = record.lot_divisor;
  if (typeof record.spreadPoints === 'string' || typeof record.spreadPoints === 'number') rawMeta.spreadPoints = record.spreadPoints;
  if (typeof record.spread_points === 'string' || typeof record.spread_points === 'number') rawMeta.spread_points = record.spread_points;
  if (typeof record.fixedSpreadPoints === 'string' || typeof record.fixedSpreadPoints === 'number') rawMeta.fixedSpreadPoints = record.fixedSpreadPoints;
  if (typeof record.fixed_spread_points === 'string' || typeof record.fixed_spread_points === 'number') rawMeta.fixed_spread_points = record.fixed_spread_points;
  if (typeof record.commissionPerLot === 'string' || typeof record.commissionPerLot === 'number') rawMeta.commissionPerLot = record.commissionPerLot;
  if (typeof record.commission_per_lot === 'string' || typeof record.commission_per_lot === 'number') rawMeta.commission_per_lot = record.commission_per_lot;
  if (typeof record.bid === 'number' || typeof record.bid === 'string') rawMeta.bid = record.bid;
  if (typeof record.ask === 'number' || typeof record.ask === 'string') rawMeta.ask = record.ask;

  const rawTradeMode = record.tradeMode ?? record.trade_mode;
  if (typeof rawTradeMode === 'string' || typeof rawTradeMode === 'number') {
    meta.tradeMode = rawTradeMode;
  }
  if (typeof record.visible === 'boolean') {
    meta.visible = record.visible;
  }
  if (typeof record.enabled === 'boolean') {
    meta.enabled = record.enabled;
  }
  if (typeof record.name === 'string') {
    meta.name = record.name;
  }
  if (typeof record.category === 'string') {
    meta.category = record.category;
  }
  if (typeof record.sector === 'string') {
    meta.sector = record.sector;
  }
  if (Array.isArray(record.sessions)) {
    meta.sessions = record.sessions as Array<[string, string]>;
  }

  // Assign normalized numeric and string properties only when defined.
  if (point !== undefined) {
    meta.point = point;
  }

  if (tickSize !== undefined) {
    meta.tickSize = tickSize;
  }

  if (tickValue !== undefined) {
    meta.tickValue = tickValue;
  }

  if (contractSize !== undefined) {
    meta.contractSize = contractSize;
  }

  if (spread !== undefined) {
    meta.spread = spread;
  }

  if (spreadMarkup !== undefined) {
    meta.spreadMarkup = spreadMarkup;
  }

  if (fixedSpreadPoints !== undefined) {
    meta.fixedSpreadPoints = fixedSpreadPoints;
  }

  if (spreadBalancePoints !== undefined) {
    meta.spreadBalancePoints = spreadBalancePoints;
  }

  if (symbolSpreadDiffPoints !== undefined) {
    meta.symbolSpreadDiffPoints = symbolSpreadDiffPoints;
  }

  if (symbolSpreadDiffBalancePoints !== undefined) {
    meta.symbolSpreadDiffBalancePoints = symbolSpreadDiffBalancePoints;
  }

  if (spreadDiffPoints !== undefined) {
    meta.spreadDiffPoints = spreadDiffPoints;
  }

  if (spreadDiffBalancePoints !== undefined) {
    meta.spreadDiffBalancePoints = spreadDiffBalancePoints;
  }

  if (commission !== undefined) {
    meta.commission = commission;
  }

  if (minVolume !== undefined) {
    meta.minVolume = minVolume;
  }

  if (maxVolume !== undefined) {
    meta.maxVolume = maxVolume;
  }

  if (stepVolume !== undefined) {
    meta.stepVolume = stepVolume;
  }

  if (stopsLevel !== undefined) {
    meta.stopsLevel = stopsLevel;
  }

  if (freezeLevel !== undefined && freezeLevel >= 0) meta.freezeLevel = freezeLevel;

  if (swapLong !== undefined) {
    meta.swapLong = swapLong;
  }

  if (swapShort !== undefined) {
    meta.swapShort = swapShort;
  }

  if (marginInitial !== undefined) {
    meta.marginInitial = marginInitial;
  }

  if (marginMaintenance !== undefined) {
    meta.marginMaintenance = marginMaintenance;
  }

  if (baseCurrency !== undefined) {
    meta.baseCurrency = baseCurrency;
  }

  if (profitCurrency !== undefined) {
    meta.profitCurrency = profitCurrency;
  }

  if (spreadMode !== undefined) {
    meta.spreadMode = spreadMode;
  }

  if (calculation !== undefined) {
    meta.calculation = calculation;
  }

  if (chartMode !== undefined) {
    meta.chartMode = chartMode;
  }

  if (executionMode !== undefined) {
    meta.executionMode = executionMode;
  }

  // Resolve decimal digits from explicit fields first, falling back to point/tickSize step decimals.
  const resolvedDigits = digits ?? pickStepDerivedDigits(record);
  if (resolvedDigits !== undefined) {
    meta.digits = resolvedDigits;
  }

  // Point is the quote unit (10^-broker digits), distinct from the trading tick.
  // Tick size alone does not establish broker quote precision. Keep an unknown
  // point absent rather than inventing it from the symbol or a trading step.
  if (!(typeof meta.point === 'number' && Number.isFinite(meta.point) && meta.point > 0)) {
    const derivedPoint = derivePointFromDigits(digits);
    if (derivedPoint !== undefined) {
      meta.point = derivedPoint;
    }
  }

  // Default stopsLevel to '0' when a valid symbol record omits stops_level (as in Contract v3).
  if (meta.stopsLevel === undefined && meta.symbol) {
    meta.stopsLevel = '0';
  }

  return meta;
};

/** Returns read-only diagnostics about the instrument metadata cache size. */
export const getInstrumentMetaCacheStats = (): { entryCount: number } => {
  return { entryCount: instrumentMetaCache.size };
};

// Recursively traverse arrays and nested list keys (`instruments`, `data`, etc.) to collect raw instrument rows.
const collectInstrumentItems = (value: unknown, items: unknown[], visited: Set<unknown>): void => {
  // Guard against null/primitives and cyclic object references.
  if (!value || visited.has(value)) {
    return;
  }

  // If the current node is an array, collect its elements and inspect any nested list containers.
  if (Array.isArray(value)) {
    visited.add(value);
    for (const item of value) {
      items.push(item);
      const itemRecord = asRecord(item);
      if (!itemRecord) {
        continue;
      }

      for (const key of INSTRUMENT_LIST_KEYS) {
        collectInstrumentItems(itemRecord[key], items, visited);
      }
    }

    return;
  }

  // If the current node is an object, recursively inspect known list container keys.
  const record = asRecord(value);
  if (!record) {
    return;
  }

  visited.add(value);
  for (const key of INSTRUMENT_LIST_KEYS) {
    collectInstrumentItems(record[key], items, visited);
  }
};

const getNormalizedCatalogItems = (payload: unknown): readonly InstrumentMetaDTO[] => {
  if (!payload || typeof payload !== 'object') {
    return [];
  }

  let normalized = normalizedCatalogs.get(payload);
  if (!normalized) {
    const items: unknown[] = [];
    collectInstrumentItems(payload, items, new Set());
    normalized = items.map((item) => normalizeInstrumentMetaPayload(item)).filter((meta) => Boolean(meta.symbol));
    normalizedCatalogs.set(payload, normalized);
  }

  return normalized;
};

/**
 * Primes the in-memory `instrumentMetaCache` for `scope` from a raw `/instruments` catalog payload.
 * Uses a `WeakMap` keyed by `payload` so multiple consumers of the same response object
 * normalize the catalog only once and share identical `InstrumentMetaDTO` references.
 */
export const primeInstrumentMetaCacheFromCatalogPayload = (payload: unknown, scope?: string): void => {
  const normalized = getNormalizedCatalogItems(payload);

  // Populate the session-scoped lookup map with each normalized instrument.
  for (const meta of normalized) {
    cacheInstrumentMeta(meta, scope);
  }

  // Publish authenticated per-group spread shaping terms whenever `scope` owns
  // the current active broker session (guest / stale scopes are ignored).
  if (scope && isAccountSpreadMarkupOwner(scope)) {
    activeInstrumentMetaScope = scope;
    let spreadMap = payload && typeof payload === 'object'
      ? catalogSpreadMarkupMaps.get(payload)
      : undefined;
    if (!spreadMap) {
      spreadMap = buildSpreadMarkupMap(normalized);
      if (payload && typeof payload === 'object') {
        catalogSpreadMarkupMaps.set(payload, spreadMap);
      }
    }
    setAccountSpreadMarkups(scope, spreadMap);
  }
};

/**
 * Searches a raw `/instruments` catalog payload for a specific `symbol` without requiring prior cache priming.
 * Reuses the `normalizedCatalogs` WeakMap so repeated lookups on the same payload avoid re-walking and
 * re-normalizing every catalog row from scratch.
 * Prefers an exact case-sensitive match on the quote symbol key and falls back to case-insensitive matching.
 * Never strips or invents broker suffixes (e.g., `BTCUSD` will not match `BTCUSDm`).
 */
export const findInstrumentMetaInCatalogPayload = (
  payload: unknown,
  symbol: string,
): InstrumentMetaDTO | undefined => {
  const trimmedTarget = symbol.trim();
  const targetNormalizedKey = normalizeSymbol(symbol);
  if (!targetNormalizedKey) {
    return undefined;
  }

  const normalized = getNormalizedCatalogItems(payload);
  let normalizedMatch: InstrumentMetaDTO | undefined;

  for (let i = 0; i < normalized.length; i += 1) {
    const meta = normalized[i];
    if (trimmedTarget && meta.symbol.trim() === trimmedTarget) {
      return meta;
    }

    if (!normalizedMatch && normalizeSymbol(meta.symbol) === targetNormalizedKey) {
      normalizedMatch = meta;
    }
  }

  return normalizedMatch;
};

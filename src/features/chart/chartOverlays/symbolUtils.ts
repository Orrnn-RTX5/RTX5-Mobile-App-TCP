// =============================================================================
// FILE: symbolUtils.ts
//
// What this file does:
// Small helpers about symbol names (a symbol is a traded market such as EURUSD or XAUUSD).
//
// Brokers often add extra letters to a symbol, for example "EURUSDm", "GBPUSD.pro" or "US30m". The
// chart compares trades and orders with the chart's symbol, so both sides must first be cleaned to
// the same base name. This file does that cleaning and also guesses, from the base name, how many
// decimals a price has, how big one lot is (contract size) and the size of one price step (point).
//
// Main pieces, in order:
// 1. normalizeChartOverlaySymbol: cleans a broker symbol to its base name.
// 2. resolveDisplayPrecision: number of decimals to show for a price.
// 3. inferContractSize: units in one lot (used for rough profit maths).
// 4. resolvePointSize: the smallest price step.
//
// Used by the other overlay builders in this folder.
// =============================================================================

/**
 * Chart-overlay symbol helpers. Normalize broker-specific suffixes to a
 * canonical base symbol and infer display precision / contract size / point
 * size from that base.
 */
import { normalizeSymbol } from '../../../domain/symbols.ts';

// Index and commodity symbols whose base name is not 6 letters.
// Known base symbols that are NOT 6 characters (the standard XXXYYY forex
// format). Everything else is assumed to be 6-char forex (EURUSD, GBPUSD…).
const KNOWN_BASE_SYMBOLS = new Set([
  'US30', 'SPX500', 'NAS100', 'GER40', 'UK100', 'FRA40', 'JP225',
  'USOIL', 'UKOIL', 'NGAS',
]);

// The same names, longest first, so a longer name wins when two could match.
const KNOWN_BASE_SYMBOLS_BY_LENGTH = [...KNOWN_BASE_SYMBOLS]
  .sort((left, right) => right.length - left.length);

// Finds a broker ending at the end of a name.
// Common MT5 broker suffixes that get concatenated without a separator.
// e.g. GBPUSDpro, EURUSDecn, XAUUSDmicro, BTCUSDstd
const BROKER_SUFFIXES_RE = /(?:PRO|ECN|STD|STP|RAW|ZERO|CENT|MICRO|MINI|NANO|FIX|VAR|SWAP|NDD|PRIME|CLASSIC|STANDARD|M|C|E|X|S|R|B|F|K)$/;

// True only when the whole text is one broker ending and nothing else.
const BROKER_SUFFIX_ONLY_RE = /^(?:PRO|ECN|STD|STP|RAW|ZERO|CENT|MICRO|MINI|NANO|FIX|VAR|SWAP|NDD|PRIME|CLASSIC|STANDARD|M|C|E|X|S|R|B|F|K)$/;

/**
 * Cleans a broker symbol to its base name in capitals, for example "GBPUSDpro" becomes "GBPUSD"
 * and "US30m" becomes "US30". Two symbols are "the same market" when their cleaned names match.
 */
export const normalizeChartOverlaySymbol = (symbol: string): string => {
  // Use the app's general symbol cleaner first (missing symbol becomes empty text).
  const normalized = normalizeSymbol(symbol ?? '');

  // Step 1: strip leading non-alphanumeric broker prefixes (e.g. #EURNZD, $EURUSD, @GBPUSD)
  // and everything after a separator (., _, -)
  const strippedLeadingPrefix = normalized.replace(/^[^A-Z0-9]+/, '');
  const strippedTransportSuffix = strippedLeadingPrefix.replace(/[._-].*$/, '');
  const upper = strippedTransportSuffix.toUpperCase();

  // Already a known index or commodity name: nothing more to do.
  // Step 2: if already a known non-6-char base symbol, return it
  if (KNOWN_BASE_SYMBOLS.has(upper)) return upper;

  // Indices and commodities can be shorter than a forex pair, so remove a
  // broker suffix from their complete known base before applying the generic
  // six-character rule. For example: US30m -> US30, GER40m -> GER40, and
  // USOILm -> USOIL. Requiring the entire remainder to be a known suffix keeps
  // genuine symbols that merely start with the same letters distinct.
  const knownSuffixedBase = KNOWN_BASE_SYMBOLS_BY_LENGTH.find((base) => (
    upper.startsWith(base)
    && upper.length > base.length
    && BROKER_SUFFIX_ONLY_RE.test(upper.slice(base.length))
  ));

  // A known index or commodity name with a broker ending: return the known name.
  if (knownSuffixedBase) return knownSuffixedBase;

  // Exactly 6 letters: a normal forex pair, keep it.
  // Step 3: for 6-char symbols (standard forex pair), return as-is
  if (upper.length === 6) return upper;

  // Step 4: for longer symbols, strip known broker suffixes
  // e.g. GBPUSDPRO → GBPUSD, XAUUSDMICRO → XAUUSD, BTCUSDM → BTCUSD
  if (upper.length > 6) {
    // Longer than 6 letters: try to cut one broker ending off the end.
    const stripped = upper.replace(BROKER_SUFFIXES_RE, '');

    // Only accept the stripping if we end up with a reasonable base (≥5 chars)
    if (stripped.length >= 5 && stripped.length <= 6) return stripped;

    // Fallback: take the first 6 characters (covers GBPUSDPRO → GBPUSD etc.)
    return upper.slice(0, 6);
  }

  // Step 5: shorter symbols (US30, NGAS, etc.) — return as-is
  return upper;
};

/**
 * How many decimals to show for prices of this symbol: 3 for yen pairs, 2 for gold, silver and
 * crypto, 5 for other forex.
 */
export const resolveDisplayPrecision = (symbol: string): number => {
  const normalized = normalizeChartOverlaySymbol(symbol);
  if (normalized.includes('JPY')) return 3;
  if (normalized.includes('XAU') || normalized.includes('XAG')) return 2;
  if (normalized.includes('BTC') || normalized.includes('ETH')) return 2;
  if (
    normalized.includes('US30') ||
    normalized.includes('SPX') ||
    normalized.includes('NAS') ||
    normalized.includes('GER') ||
    normalized.includes('UK100') ||
    normalized.includes('FRA') ||
    normalized.includes('JP225') ||
    normalized.includes('USOIL') ||
    normalized.includes('UKOIL') ||
    normalized.includes('NGAS')
  ) {
    return 2;
  }

  return 5;
};

/**
 * A rough guess of how many units one lot holds in quote currency (100 ounces for gold, 1 coin for
 * crypto, 10 for indices, 100,000 for ALL forex pairs including JPY). Quote-to-account currency
 * conversion is applied explicitly by `src/utils/currencyConversion.ts`.
 */
export const inferContractSize = (symbol: string): number => {
  const normalized = normalizeChartOverlaySymbol(symbol);
  if (normalized.includes('XAU') || normalized.includes('XAG')) return 100;
  if (normalized.includes('BTC') || normalized.includes('ETH')) return 1;

  // Stock indices and energy commodities (Dow, S&P, Nasdaq, DAX, UK, Oil).
  if (
    normalized.includes('US30') ||
    normalized.includes('SPX') ||
    normalized.includes('NAS') ||
    normalized.includes('GER') ||
    normalized.includes('UK') ||
    normalized.includes('FRA') ||
    normalized.includes('JP225') ||
    normalized.includes('USOIL') ||
    normalized.includes('NGAS')
  ) {
    return 10;
  }

  return 100000;
};

/**
 * The smallest price step for this symbol, for example 0.00001 for a 5-decimal pair.
 */
export const resolvePointSize = (symbol: string): number => {
  const precision = resolveDisplayPrecision(symbol);

  // No usable decimals: use a step of 1.
  if (!Number.isFinite(precision) || precision <= 0) return 1;
  return Math.pow(10, -precision);
};

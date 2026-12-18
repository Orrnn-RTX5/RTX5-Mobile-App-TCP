/**
 * ============================================================================
 * FILE: src/utils/quoteSpread.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file calculates the Bid-Ask spread in integer "points" (MT5 Market Watch
 * style) and resolves the display decimal digits for any quote row on the
 * Quotes screen (`QuotesScreen.tsx`).
 *
 * How it works in the UI:
 *   1. `resolveQuoteDisplayDigits(symbol, bid, digits, point)` determines how
 *      many decimal places (`0..8`) to display for a symbol's price (using
 *      explicit `digits`, `point`, or symbol conventions like 3 for JPY pairs,
 *      2 for metals/crypto/indices >= 100, and 5 for standard FX pairs).
 *   2. `calculateQuoteSpreadPoints(bid, ask, digits)` rounds both `bid` and `ask`
 *      to the displayed decimal precision first and returns `askPoints - bidPoints`
 *      so the spread number shown on each Quotes row always matches the visible
 *      Bid and Ask numbers on screen.
 * ============================================================================
 */

// Parses a number or non-empty numeric string into a finite number, or returns `undefined`.
const toFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
};

// Floors a numeric `digits` input and clamps it to `0..8`, or returns `undefined`.
const resolveDigits = (digits: unknown): number | undefined => {
  const parsed = toFiniteNumber(digits);
  if (parsed === undefined) {
    return undefined;
  }

  return Math.max(0, Math.min(8, Math.floor(parsed)));
};

// Bounded cache mapping symbol string -> fallback digit rule:
//   3 = JPY pair, 2 = metal/crypto prefix, 0 = bid-threshold fallback (bid >= 100 ? 2 : 5).
// Eliminates repeated `.trim().toUpperCase().replace(/\//g, '')` + 2 regex checks per tick.
const MAX_FALLBACK_DIGITS_CACHE_SIZE = 1024;
const fallbackDigitsRuleCache = new Map<string, 0 | 2 | 3>();
const JPY_PAIR_REGEX = /^[A-Z]{3}JPY(?:$|[._A-Z0-9])/;
const METAL_OR_CRYPTO_REGEX = /^(?:XAU|XAG|BTC|ETH)/;

const getFallbackDigitsRule = (symbol: string): 0 | 2 | 3 => {
  const cached = fallbackDigitsRuleCache.get(symbol);
  if (cached !== undefined) {
    return cached;
  }

  const normalizedSymbol = symbol.trim().toUpperCase().replace(/\//g, '');
  const rule: 0 | 2 | 3 = JPY_PAIR_REGEX.test(normalizedSymbol)
    ? 3
    : METAL_OR_CRYPTO_REGEX.test(normalizedSymbol)
      ? 2
      : 0;

  if (fallbackDigitsRuleCache.size >= MAX_FALLBACK_DIGITS_CACHE_SIZE) {
    fallbackDigitsRuleCache.clear();
  }
  fallbackDigitsRuleCache.set(symbol, rule);
  return rule;
};

// Resolves how many decimal places (`0..8`) a quote row should use when formatting Bid/Ask and Spread.
export const resolveQuoteDisplayDigits = (
  symbol: string,
  bid: unknown,
  digits?: unknown,
  point?: unknown,
): number => {
  // 1. Prefer an explicit `digits` field when provided.
  const explicitDigits = resolveDigits(digits);
  if (explicitDigits !== undefined) return explicitDigits;

  // 2. Otherwise derive digits from a positive power-of-ten `point` size (e.g., `0.00001` -> `5`).
  const pointValue = toFiniteNumber(point);
  if (pointValue !== undefined && pointValue > 0) {
    const pointDigits = -Math.log10(pointValue);
    if (Number.isInteger(pointDigits) && pointDigits >= 0 && pointDigits <= 8) {
      return pointDigits;
    }
  }

  // 3. Fallback to cached symbol market conventions when metadata hasn't arrived yet.
  const rule = getFallbackDigitsRule(symbol);
  if (rule !== 0) return rule;

  // Prices >= 100 default to 2 decimal places; standard forex pairs (< 100) default to 5.
  const bidValue = toFiniteNumber(bid);

  return bidValue !== undefined && bidValue >= 100 ? 2 : 5;
};

// Computes the Market Watch spread in integer display points (`round(ask * 10^digits) - round(bid * 10^digits)`).
export const calculateQuoteSpreadPoints = (
  bid: unknown,
  ask: unknown,
  digits: unknown,
): number | undefined => {
  const safeBid = toFiniteNumber(bid);
  const safeAsk = toFiniteNumber(ask);
  const safeDigits = resolveDigits(digits);

  // Reject missing values or inverted/crossed quotes (`ask < bid`).
  if (safeBid === undefined || safeAsk === undefined || safeDigits === undefined || safeAsk < safeBid) {
    return undefined;
  }

  // Market Watch style spread: ask minus bid converted to display points.
  // Round both prices first so the spread matches what the user sees on screen.
  const scale = 10 ** safeDigits;
  const bidPoints = Math.round(safeBid * scale);
  const askPoints = Math.round(safeAsk * scale);

  return Math.max(0, askPoints - bidPoints);
};

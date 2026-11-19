/**
 * ============================================================================
 * FILE: src/utils/symbolDescription.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file generates clean, human-readable instrument descriptions shown under
 * each symbol ticker on the Quotes, Chart, Order Ticket, and Symbol Specification
 * screens (for example turning `'EURUSD'` or `'EUR/USD'` into `'Euro vs US Dollar'`,
 * `'XAUUSD'` into `'Gold vs US Dollar'`, and `'US30-F'` into `'US 30 Index Futures'`).
 *
 * How it works in the UI:
 *   - If the backend provides a real human-readable description (not just a
 *     repeat of the ticker like `'EURUSD'` or `'EUR/USD'`), `resolveSymbolDescription`
 *     normalizes `' / '` to `' vs '` and displays it.
 *   - If the backend description is empty or just repeats the ticker, it falls
 *     back to `getFallbackSymbolDescription(symbol)` using built-in currency,
 *     metal, crypto, commodity, and index lookup tables.
 * ============================================================================
 */

// Lookup table mapping 3- and 4-letter currency, metal, and crypto codes to full human-readable names.
const ASSET_NAMES: Record<string, string> = {
  ADA: 'Cardano',
  AUD: 'Australian Dollar',
  AVAX: 'Avalanche',
  BCH: 'Bitcoin Cash',
  BNB: 'BNB',
  BTC: 'Bitcoin',
  CAD: 'Canadian Dollar',
  CHF: 'Swiss Franc',
  CNH: 'Offshore Chinese Yuan',
  CNY: 'Chinese Yuan',
  DKK: 'Danish Krone',
  DOGE: 'Dogecoin',
  DOT: 'Polkadot',
  ETH: 'Ethereum',
  EUR: 'Euro',
  GBP: 'British Pound',
  HKD: 'Hong Kong Dollar',
  HUF: 'Hungarian Forint',
  JPY: 'Japanese Yen',
  LINK: 'Chainlink',
  LTC: 'Litecoin',
  MXN: 'Mexican Peso',
  NOK: 'Norwegian Krone',
  NZD: 'New Zealand Dollar',
  PLN: 'Polish Zloty',
  SEK: 'Swedish Krona',
  SGD: 'Singapore Dollar',
  SOL: 'Solana',
  THB: 'Thai Baht',
  TRY: 'Turkish Lira',
  USD: 'US Dollar',
  XAG: 'Silver',
  XAU: 'Gold',
  XRP: 'XRP',
  ZAR: 'South African Rand',
};

// Lookup table mapping exact commodity and index symbols (and their `-F` futures variants) to display names.
const EXACT_SYMBOL_NAMES: Record<string, string> = {
  COCOA: 'Cocoa',
  COFFEE: 'Coffee',
  CORN: 'Corn',
  GER40: 'Germany 40 Index',
  'GER40-F': 'Germany 40 Index Futures',
  JPN225: 'Japan 225 Index',
  'JPN225-F': 'Japan 225 Index Futures',
  NAS100: 'Nasdaq 100 Index',
  'NAS100-F': 'Nasdaq 100 Index Futures',
  NATGAS: 'Natural Gas',
  SPX500: 'S&P 500 Index',
  'SPX500-F': 'S&P 500 Index Futures',
  UK100: 'UK 100 Index',
  'UK100-F': 'UK 100 Index Futures',
  US30: 'US 30 Index',
  'US30-F': 'US 30 Index Futures',
  WHEAT: 'Wheat',
};

// Synthesizes a human-readable description from a symbol ticker (e.g. `'EURUSD.m'` -> `'Euro vs US Dollar'`).
export const getFallbackSymbolDescription = (symbol: string): string => {
  const normalized = String(symbol ?? '').trim().toUpperCase();
  if (!normalized) return '';

  // 1. Check if the full normalized ticker matches a known commodity/index name directly.
  const exact = EXACT_SYMBOL_NAMES[normalized];
  if (exact) return exact;

  // 2. Detect and strip `-F` (Futures) or `-PERP` (Perpetual) derivative suffixes.
  const suffixMatch = normalized.match(/-(F|PERP)$/);
  const suffix =
    suffixMatch?.[1] === 'F'
      ? ' Futures'
      : suffixMatch?.[1] === 'PERP'
        ? ' Perpetual'
        : '';

  const withoutDerivativeSuffix = suffixMatch
    ? normalized.slice(0, -suffixMatch[0].length)
    : normalized;

  // Strip broker suffixes after `.` or `_` (e.g. `'EURUSD.pro'` -> `'EURUSD'`) and trailing micro `'M'`.
  const rawBrokerRoot = withoutDerivativeSuffix.split(/[._]/)[0] ?? withoutDerivativeSuffix;
  const brokerRoot = /^[A-Z]{6}M$/.test(rawBrokerRoot)
    ? rawBrokerRoot.slice(0, -1)
    : rawBrokerRoot;

  // Normalize `'EUROUSD'` alias and remove pair delimiters (`/`, `-`, `:`).
  const root =
    brokerRoot === 'EUROUSD'
      ? 'EURUSD'
      : brokerRoot.replace(/^([A-Z]{3,4})[/\-:]([A-Z]{3,4})$/, '$1$2');

  // 3. Check if the stripped root matches an exact index/commodity name.
  const exactRoot = EXACT_SYMBOL_NAMES[root];
  if (exactRoot) return `${exactRoot}${suffix}`;

  // 4. Split `root` into a 3- or 4-letter base asset code and quote asset code (`<Base> vs <Quote>`).
  for (const baseLength of [3, 4]) {
    const baseCode = root.slice(0, baseLength);
    const quoteCode = root.slice(baseLength);
    if (!/^[A-Z]{3,4}$/.test(baseCode) || !/^[A-Z]{3,4}$/.test(quoteCode)) continue;
    const base = ASSET_NAMES[baseCode];
    const quote = ASSET_NAMES[quoteCode];
    if (base && quote) return `${base} vs ${quote}${suffix}`;
  }

  return '';
};

// Strips all non-alphanumeric characters and uppercases the string for loose ticker comparisons.
const compactAlphanumeric = (value: string): string =>
  value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

// Returns `true` if `candidate` is empty or merely repeats the raw symbol ticker (e.g. `'EUR/USD'` for `'EURUSD'`).
export const isTickerOnlyDescription = (symbol: string, candidate: string): boolean => {
  const trimmedCandidate = String(candidate ?? '').trim();
  if (!trimmedCandidate) return true;

  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  if (normalizedSymbol && trimmedCandidate.toUpperCase() === normalizedSymbol) return true;

  const compactCandidate = compactAlphanumeric(trimmedCandidate);
  const compactSymbol = compactAlphanumeric(normalizedSymbol);
  if (compactSymbol && compactCandidate === compactSymbol) return true;

  const rawBrokerRoot = normalizedSymbol.split(/[._]/)[0] ?? '';
  const compactBrokerRoot = compactAlphanumeric(
    /^[A-Z]{6}M$/.test(rawBrokerRoot) ? rawBrokerRoot.slice(0, -1) : rawBrokerRoot,
  );

  if (compactBrokerRoot && compactCandidate === compactBrokerRoot) return true;

  // Also treat short slash/dash code pairs like `'EUR/USD'` as ticker-only when a rich fallback exists.
  if (/^[A-Z0-9]{2,5}\s*[/\-:]\s*[A-Z0-9]{2,5}$/i.test(trimmedCandidate)) {
    return Boolean(
      getFallbackSymbolDescription(trimmedCandidate) ||
        getFallbackSymbolDescription(normalizedSymbol),
    );
  }

  return false;
};

// Cleans an explicit backend description, rejecting ticker-only strings and normalizing `' / '` to `' vs '`.
export const normalizeSymbolDescriptionText = (symbol: string, candidate: string): string => {
  const trimmed = String(candidate ?? '').trim();
  if (!trimmed || isTickerOnlyDescription(symbol, trimmed)) return '';

  // Convert `'Euro / US Dollar'` into `'Euro vs US Dollar'` for consistent UI styling.
  if (/^[A-Za-z][A-Za-z0-9 &.'()-]*\s+\/\s+[A-Za-z][A-Za-z0-9 &.'()-]*$/.test(trimmed)) {
    return trimmed.replace(/\s+\/\s+/g, ' vs ');
  }

  return trimmed;
};

// Resolves the final symbol description to display in the UI: explicit backend text first, then fallback lookup.
export const resolveSymbolDescription = (
  symbol: string,
  rawDescription?: string | null,
): string => {
  const normalizedExplicit = normalizeSymbolDescriptionText(symbol, String(rawDescription ?? ''));
  if (normalizedExplicit) return normalizedExplicit;
  return getFallbackSymbolDescription(symbol);
};

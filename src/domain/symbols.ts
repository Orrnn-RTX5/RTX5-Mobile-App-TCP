// =============================================================================
// FILE: src/domain/symbols.ts
//
// WHAT THIS FILE DOES (in simple words):
// Standardizes market symbol names (like `" eur/usd "` -> `"EURUSD"`) for quote
// subscriptions, caches, and trade orders, and provides a classifier
// (`isCryptoSymbol`) that checks whether a symbol is a cryptocurrency pair
// (such as `BTCUSD`, `ETHUSDT`, or a broker-suffixed name like `BTCUSD.pro`).
//
// HOW IT WORKS:
// - `normalizeSymbol` trims whitespace, removes slashes, and uppercases the
//   string while KEEPING broker suffixes (so `EURUSD` and `EURUSD.pro` stay
//   strictly separate in caches and orders). Results are memoized in a bounded
//   cache (max 1,024 entries) for fast lookup on hot quote ticks.
// - `computeSymbolFamily` strips broker suffixes (like `.pro`, `ECN`, `m`) ONLY
//   internally for `isCryptoSymbol` classification, never for cache/order keys.
// =============================================================================

const EXPLICIT_SYMBOL_ALIASES: Record<string, string> = {
  BTCUSDM: 'BTCUSD',
  ETHUSDM: 'ETHUSD',
  XAUUSDM: 'XAUUSD',
  XAGUSDM: 'XAGUSD',
  MBTUSDM: 'MBTUSD',
};

const LEGACY_SUFFIX_BASES = new Set([
  'BTCUSD',
  'ETHUSD',
  'XAUUSD',
  'XAGUSD',
  'MBTUSD',
]);

const CRYPTO_BASE_ASSETS = new Set([
  '1INCH',
  'AAVE',
  'ADA',
  'ALGO',
  'APE',
  'APT',
  'ARB',
  'ATOM',
  'AVAX',
  'AXS',
  'BAT',
  'BCH',
  'BNB',
  'BONK',
  'BTC',
  'CAKE',
  'CHZ',
  'COMP',
  'CRV',
  'DASH',
  'DOGE',
  'DOT',
  'EGLD',
  'ENJ',
  'EOS',
  'ETC',
  'ETH',
  'FET',
  'FIL',
  'FLOKI',
  'FLOW',
  'FTM',
  'GALA',
  'GRT',
  'HBAR',
  'ICP',
  'IMX',
  'INJ',
  'IOTA',
  'JUP',
  'KAS',
  'KAVA',
  'KSM',
  'LDO',
  'LINK',
  'LTC',
  'MANA',
  'MATIC',
  'MBT',
  'MKR',
  'NEAR',
  'NEO',
  'OP',
  'PEPE',
  'POL',
  'RENDER',
  'RNDR',
  'RUNE',
  'SAND',
  'SEI',
  'SHIB',
  'SNX',
  'SOL',
  'STX',
  'SUI',
  'SUSHI',
  'TAO',
  'THETA',
  'TON',
  'TRX',
  'UNI',
  'VET',
  'WAVES',
  'WIF',
  'XLM',
  'XMR',
  'XRP',
  'XTZ',
  'YFI',
  'ZEC',
  'ZIL',
  'ZRX',
]);

const CRYPTO_QUOTE_ASSETS = ['USDT', 'USDC', 'USD', 'EUR', 'GBP', 'JPY', 'BTC', 'ETH'] as const;

const KNOWN_BASE_SYMBOLS = new Set([
  'US30', 'SPX500', 'NAS100', 'GER40', 'UK100', 'FRA40', 'JP225',
  'USOIL', 'UKOIL', 'NGAS',
]);

const BROKER_SUFFIXES_RE = /(?:PRO|ECN|STD|STP|RAW|ZERO|CENT|MICRO|MINI|NANO|FIX|VAR|SWAP|NDD|PRIME|CLASSIC|STANDARD|M|C|E|X|S|R|B|F|K)$/;

export const normalizeQuoteSymbolKey = (symbol: string): string =>
  symbol.trim().toUpperCase().replace(/[\/\s]+/g, '');

// normalizeSymbol is the canonical identity key used by quote, cache, and order
// paths. Broker suffixes are part of that identity: EURUSD, EURUSD.pro, and
// EURUSDm must never share state. The set of distinct raw symbols is tiny and
// bounded, so memoizing on the raw input string keeps this safe on hot paths.
const NORMALIZE_SYMBOL_CACHE = new Map<string, string>();
const NORMALIZE_SYMBOL_CACHE_LIMIT = 1024;

export const normalizeSymbol = (symbol: string): string => {
  const cached = NORMALIZE_SYMBOL_CACHE.get(symbol);
  if (cached !== undefined) {
    return cached;
  }

  const result = normalizeQuoteSymbolKey(symbol);

  // Bounded guard: symbols are a small fixed universe, but never let an
  // unexpected flood of inputs grow the cache without limit.
  if (NORMALIZE_SYMBOL_CACHE.size >= NORMALIZE_SYMBOL_CACHE_LIMIT) {
    NORMALIZE_SYMBOL_CACHE.clear();
  }

  NORMALIZE_SYMBOL_CACHE.set(symbol, result);

  return result;
};

const matchesCryptoPair = (candidate: string): boolean => {
  if (!candidate) {
    return false;
  }

  for (const quote of CRYPTO_QUOTE_ASSETS) {
    if (!candidate.endsWith(quote) || candidate.length <= quote.length) {
      continue;
    }

    const base = candidate.slice(0, -quote.length);
    if (CRYPTO_BASE_ASSETS.has(base)) {
      return true;
    }
  }

  return false;
};

// Returns true if the symbol represents a cryptocurrency trading pair (even
// when wrapped with broker-specific suffixes like `.pro` or `m`).
export const isCryptoSymbol = (symbol: string): boolean => {
  // Family normalization is deliberately display/classification-only. It must
  // not leak into quote/cache/order identity, where broker suffixes are exact.
  const rawNormalized = normalizeQuoteSymbolKey(symbol);
  if (!rawNormalized) {
    return false;
  }

  const strippedTransportSuffix = rawNormalized.replace(/[._-].*$/, '');
  const strippedBrokerSuffix = strippedTransportSuffix.replace(BROKER_SUFFIXES_RE, '');
  const family = computeSymbolFamily(symbol);

  return (
    matchesCryptoPair(strippedTransportSuffix) ||
    (strippedBrokerSuffix !== strippedTransportSuffix && matchesCryptoPair(strippedBrokerSuffix)) ||
    matchesCryptoPair(family)
  );
};

const computeSymbolFamily = (symbol: string): string => {
  const normalized = normalizeQuoteSymbolKey(symbol);
  if (!normalized) return '';

  const strippedTransportSuffix = normalized.replace(/[._-].*$/, '');

  if (EXPLICIT_SYMBOL_ALIASES[strippedTransportSuffix]) {
    return EXPLICIT_SYMBOL_ALIASES[strippedTransportSuffix];
  }

  if (strippedTransportSuffix.endsWith('M')) {
    const withoutSuffix = strippedTransportSuffix.slice(0, -1);
    if (LEGACY_SUFFIX_BASES.has(withoutSuffix)) {
      return withoutSuffix;
    }
  }

  if (KNOWN_BASE_SYMBOLS.has(strippedTransportSuffix)) {
    return strippedTransportSuffix;
  }

  if (strippedTransportSuffix.length === 6) {
    return strippedTransportSuffix;
  }

  if (strippedTransportSuffix.length > 6) {
    const strippedBrokerSuffix = strippedTransportSuffix.replace(BROKER_SUFFIXES_RE, '');
    if (strippedBrokerSuffix.length >= 5 && strippedBrokerSuffix.length <= 6) {
      return strippedBrokerSuffix;
    }

    return strippedTransportSuffix.slice(0, 6);
  }

  return strippedTransportSuffix;
};
